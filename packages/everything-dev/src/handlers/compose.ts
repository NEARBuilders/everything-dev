import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Effect } from "effect";
import { MISSING_CONFIG_MESSAGE } from "../config";
import type { ComposeExplainResult, ComposeLogResult, ComposeStatusResult } from "../contract";
import {
  composeStatusVerdict,
  explainSubject,
  pairSlots,
  summarizeConfigChange,
} from "../services/compose/report";
import {
  type CompositionLockfile,
  lockfilePath,
  lockfilePointerDigest,
  parseLockfile,
} from "../services/lockfile/schema";
import { fetchConfigHistory } from "../services/registry/fastkv";
import { ResolutionSessionService } from "../services/resolution/session";
import type { HealthPayload, VersionPayload } from "../ui/inspect";
import type { BosBuilder } from "./shared";

const nsToIso = (ns: string): string => {
  try {
    return new Date(Number(BigInt(ns) / 1_000_000n)).toISOString();
  } catch {
    return ns;
  }
};

const fetchJson = async <T>(url: string, timeoutMs: number): Promise<T | null> => {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
};

const readLockfile = (root: string): CompositionLockfile | null => {
  const path = lockfilePath(root);
  if (!existsSync(path)) return null;
  return parseLockfile(readFileSync(path, "utf8"));
};

const readRuntimeMap = (
  root: string,
): {
  routes: Array<{ path: string | null; owner: string; mount: string }>;
  declined: Array<{ owner: string; id: string; cause: string; detail: string }>;
} | null => {
  const path = join(root, ".bos", "generated", "runtime-map.json");
  if (!existsSync(path)) return null;
  try {
    const map = JSON.parse(readFileSync(path, "utf8")) as {
      routes?: Array<{ path: string | null; owner: string; mount: string }>;
      declined?: Array<{ owner: string; id: string; cause: string; detail: string }>;
    };
    return { routes: map.routes ?? [], declined: map.declined ?? [] };
  } catch {
    return null;
  }
};

const targetUrlOf = (domain: string | undefined, url?: string): string | null => {
  if (url) return url.replace(/\/$/, "");
  if (!domain) return null;
  return domain.startsWith("http") ? domain.replace(/\/$/, "") : `https://${domain}`;
};

export function registerCompose(builder: BosBuilder) {
  return {
    composeStatus: builder.composeStatus.effect(function* (_opts, input) {
      const session = yield* ResolutionSessionService;
      if (!session?.config) {
        return {
          status: "error" as const,
          target: "",
          pointerDigest: null,
          lockPointerDigest: null,
          slots: [],
          error: MISSING_CONFIG_MESSAGE,
        } satisfies ComposeStatusResult;
      }
      const target = targetUrlOf(session.config.domain, input.url);
      if (!target) {
        return {
          status: "error" as const,
          target: "",
          pointerDigest: null,
          lockPointerDigest: null,
          slots: [],
          error: "no target — the authored config has no domain and no --url was given",
        } satisfies ComposeStatusResult;
      }
      const lock = readLockfile(session.root);
      const version = yield* Effect.promise(() =>
        fetchJson<VersionPayload>(`${target}/.well-known/version`, input.timeoutMs),
      );
      if (!version) {
        return {
          status: "error" as const,
          target,
          pointerDigest: null,
          lockPointerDigest: lock ? lockfilePointerDigest(lock) : null,
          slots: [],
          error: `/.well-known/version unreachable at ${target}`,
        } satisfies ComposeStatusResult;
      }
      const slots = pairSlots(lock, version);
      return {
        status: composeStatusVerdict(slots, version, lock),
        target,
        pointerDigest: version.pointerDigest ?? null,
        lockPointerDigest: lock ? lockfilePointerDigest(lock) : null,
        slots,
      } satisfies ComposeStatusResult;
    }),

    composeLog: builder.composeLog.effect(function* (_opts, input) {
      const session = yield* ResolutionSessionService;
      if (!session?.config) {
        return {
          status: "error" as const,
          account: "",
          gateway: "",
          entries: [],
          error: MISSING_CONFIG_MESSAGE,
        } satisfies ComposeLogResult;
      }
      const account = input.account ?? session.config.account;
      const gateway = input.gateway ?? session.config.domain;
      if (!account || !gateway) {
        return {
          status: "error" as const,
          account: account ?? "",
          gateway: gateway ?? "",
          entries: [],
          error: "no target — pass --account/--gateway or author a domain",
        } satisfies ComposeLogResult;
      }
      const entries = yield* Effect.promise(() =>
        fetchConfigHistory({ accountId: account, gatewayId: gateway, limit: input.limit }).catch(
          () => null,
        ),
      );
      if (!entries) {
        return {
          status: "error" as const,
          account,
          gateway,
          entries: [],
          error: "the publish ledger is unreachable for this runtime",
        } satisfies ComposeLogResult;
      }
      return {
        status: "listed" as const,
        account,
        gateway,
        entries: entries.map((entry, index) => {
          const value = entry.value as { deploymentDigest?: string } | null;
          const older = entries[index + 1]?.value ?? null;
          return {
            blockHeight: entry.blockHeight,
            timestamp: nsToIso(entry.blockTimestampNs),
            txHash: entry.txHash ?? null,
            digest: value?.deploymentDigest ?? null,
            change: summarizeConfigChange(older, entry.value),
          };
        }),
      } satisfies ComposeLogResult;
    }),

    composeExplain: builder.composeExplain.effect(function* (_opts, input) {
      const session = yield* ResolutionSessionService;
      if (!session?.config) {
        return {
          status: "error" as const,
          subject: input.subject,
          kind: null,
          lines: [],
          error: MISSING_CONFIG_MESSAGE,
        } satisfies ComposeExplainResult;
      }
      const target = targetUrlOf(session.config.domain);
      const lock = readLockfile(session.root);
      const [version, health] = yield* Effect.promise(async () => {
        if (!target) return [null, null] as const;
        return Promise.all([
          fetchJson<VersionPayload>(`${target}/.well-known/version`, input.timeoutMs),
          fetchJson<HealthPayload>(`${target}/health`, input.timeoutMs),
        ] as const);
      });
      const result = explainSubject({
        subject: input.subject,
        lock,
        lockPointerDigest: lock ? lockfilePointerDigest(lock) : null,
        version,
        runtimeMap: readRuntimeMap(session.root),
        health,
      });
      return {
        status: "explained" as const,
        subject: input.subject,
        kind: result.kind,
        lines: result.lines,
      } satisfies ComposeExplainResult;
    }),
  };
}
