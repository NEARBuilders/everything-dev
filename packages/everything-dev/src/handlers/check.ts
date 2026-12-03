import { Effect } from "effect";
import { MISSING_CONFIG_MESSAGE, readAuthoredConfigInput } from "../config";
import type { CheckGateResult, CheckResult } from "../contract";
import {
  checkConsumerUiCapabilities,
  checkFederationCompat,
  checkUiCapabilities,
  checkUiCompositionCompat,
} from "../services/federation/service";
import { readInstalledFrameworkVersion } from "../services/framework-version";
import { lockfileOf, writeLockfile } from "../services/lockfile/schema";
import { ManifestService } from "../services/platform/manifest";
import { ResolutionSessionService } from "../services/resolution/session";
import { readWorkspaceCatalog } from "../services/workspace/catalog";
import { installWorkspace } from "../services/workspace/install";
import type { BosConfig } from "../types";
import type { BosBuilder } from "./shared";

const messageOf = (cause: unknown): string =>
  cause instanceof Error ? cause.message : String(cause);

export function registerCheck(builder: BosBuilder) {
  return {
    check: builder.check.effect(function* (_opts, input) {
      const session = yield* ResolutionSessionService;
      const manifestService = yield* ManifestService;
      if (!session?.config) {
        return {
          status: "error" as const,
          gates: [],
          error: MISSING_CONFIG_MESSAGE,
        } satisfies CheckResult;
      }
      const config = session.config;
      const root = session.root;

      const gates = yield* Effect.promise(async (): Promise<CheckGateResult[]> => {
        const results: CheckGateResult[] = [];

        results.push(
          await installWorkspace({ configDir: root, mode: "check" })
            .then(
              (result): CheckGateResult => ({
                gate: "install",
                status: result.drift.length > 0 ? "red" : "ok",
                ...(result.drift.length > 0
                  ? { detail: result.drift.map((entry) => `${entry.surface}: ${entry.detail}`) }
                  : {}),
              }),
            )
            .catch(
              (cause): CheckGateResult => ({
                gate: "install",
                status: "error",
                detail: [messageOf(cause)],
              }),
            ),
        );

        if (!config.domain) {
          results.push({
            gate: "lock",
            status: "red",
            detail: [
              `authored config for ${config.account} has no domain — the lockfile freezes a runtime ref (bos://<account>/<gateway>)`,
            ],
          });
        } else {
          results.push(
            await writeLockfile(
              lockfileOf({
                account: config.account,
                gateway: config.domain,
                config,
                release: config.release ?? null,
              }),
              root,
              { check: true },
            )
              .then(
                (result): CheckGateResult => ({
                  gate: "lock",
                  status: result.status === "drift" ? "red" : "ok",
                  ...(result.drift.length > 0 ? { detail: result.drift } : {}),
                }),
              )
              .catch(
                (cause): CheckGateResult => ({
                  gate: "lock",
                  status: "error",
                  detail: [messageOf(cause)],
                }),
              ),
          );
        }

        const authored = await readAuthoredConfigInput()
          .then((value) => value as BosConfig | null)
          .catch(() => null);

        if (!authored) {
          results.push({
            gate: "manifest",
            status: "red",
            detail: ["no authored config to resolve the release manifest against"],
          });
        } else {
          results.push(
            await manifestService
              .resolvePlatformManifest({
                configDir: root,
                localConfig: authored as Record<string, unknown>,
                platformVersion: readInstalledFrameworkVersion(root, "everything-dev"),
              })
              .then((resolved): CheckGateResult => {
                if (!resolved) {
                  return {
                    gate: "manifest",
                    status: "ok",
                    detail: ["no release manifest resolves — compat gate not applicable"],
                  };
                }
                const violations = manifestService.checkPlatformCompat(resolved.manifest, {
                  platformVersion: readInstalledFrameworkVersion(root, "everything-dev"),
                  catalog: readWorkspaceCatalog(root),
                });
                return {
                  gate: "manifest",
                  status: violations.length === 0 ? "ok" : "red",
                  ...(violations.length > 0
                    ? { detail: violations.map((v) => `${v.kind}: ${v.message}`) }
                    : {}),
                };
              })
              .catch(
                (cause): CheckGateResult => ({
                  gate: "manifest",
                  status: "error",
                  detail: [`release manifest resolution failed: ${messageOf(cause)}`],
                }),
              ),
          );
        }

        results.push(
          await (async (): Promise<CheckGateResult> => {
            if (!authored) {
              return {
                gate: "mf",
                status: "red",
                detail: ["no authored config to check the federation composition against"],
              };
            }
            const report = await checkFederationCompat(authored, {
              timeoutMs: input.timeoutMs,
            });
            const ui = await checkUiCompositionCompat(authored, { timeoutMs: input.timeoutMs });
            const capabilities = await checkUiCapabilities(authored, {
              timeoutMs: input.timeoutMs,
            });
            const consumerCapabilities = checkConsumerUiCapabilities(root, authored);
            const detail: string[] = [];
            if (!report.hostReachable) detail.push(report.hostReason ?? "host unreachable");
            for (const remote of report.remotes) {
              if (!remote.ok) {
                detail.push(`${remote.role} ${remote.url}: ${remote.reason ?? "incompatible"}`);
              }
            }
            for (const remote of ui.remotes) {
              if (!remote.ok) detail.push(`ui ${remote.url}: ${remote.reason ?? "singleton skew"}`);
            }
            const ok =
              report.ok &&
              ui.ok &&
              (capabilities?.ok ?? true) &&
              (consumerCapabilities?.ok ?? true);
            return {
              gate: "mf",
              status: ok ? "ok" : "red",
              ...(detail.length > 0 ? { detail } : {}),
            };
          })().catch(
            (cause): CheckGateResult => ({
              gate: "mf",
              status: "error",
              detail: [messageOf(cause)],
            }),
          ),
        );

        return results;
      });

      const red = gates.some((gate) => gate.status !== "ok");
      return { status: red ? ("red" as const) : ("ok" as const), gates } satisfies CheckResult;
    }),
  };
}
