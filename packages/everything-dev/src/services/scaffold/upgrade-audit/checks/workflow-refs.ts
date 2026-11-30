import { Effect } from "effect";
import { releaseRefCandidates } from "../../../resolution/init-source";
import { readAuthoredOrLegacyJsonConfig } from "../../json-config-migration";
import { WORKFLOW_USES_PREFIX_SOURCE } from "../../sync";
import { AuditFileError, Finding } from "../domain";
import { fileExists, listFiles, readText } from "../fs";

export type WorkflowRefState = "pinned-ok" | "drift" | "absent";

export interface WorkflowWrapperRefs {
  readonly path: string;
  readonly refs: readonly string[];
}

// KEEP: composed from sync.ts's shared pattern source — the stamp rewriter and
// this detector must never drift apart on the workflow path shape.
export const FRAMEWORK_WORKFLOW_REF_RE = new RegExp(WORKFLOW_USES_PREFIX_SOURCE + "(\\S+)", "g");

// KEEP: resolveWorkflowReleasePin's fallback stamps the resolved commit sha
// when no tag resolved (local/branch sources) — a framework-stamped sha pin is
// not drift; only the expected `v<release>` tag counts as the canonical shape.
const isFrameworkShaPin = (ref: string): boolean => /^[0-9a-f]{40}$/i.test(ref);

export const extractWorkflowRefs = (content: string): string[] =>
  [...content.matchAll(FRAMEWORK_WORKFLOW_REF_RE)].map((match) => match[2]);

export const detectWorkflowRefState = (
  wrappers: readonly WorkflowWrapperRefs[],
  expectedPin: string | undefined,
): WorkflowRefState => {
  if (expectedPin === undefined) return "absent";
  const refs = wrappers.flatMap((wrapper) => wrapper.refs);
  if (refs.length === 0) return "absent";
  return refs.every((ref) => ref === expectedPin || isFrameworkShaPin(ref)) ? "pinned-ok" : "drift";
};

export const workflowPinFromAuthoredConfig = (
  config: Record<string, unknown> | null,
): string | undefined => {
  const release = config?.release;
  return typeof release === "string" && release.trim().length > 0
    ? releaseRefCandidates(release)
    : undefined;
};

const readWrapperRefs = (
  projectDir: string,
  path: string,
): Effect.Effect<WorkflowWrapperRefs, Error> =>
  Effect.gen(function* () {
    const exists = yield* fileExists(projectDir, path);
    if (!exists) return { path, refs: [] };
    return { path, refs: extractWorkflowRefs(yield* readText(projectDir, path)) };
  });

export const readWorkflowWrapperRefs = (
  projectDir: string,
): Effect.Effect<WorkflowWrapperRefs[], Error> =>
  Effect.gen(function* () {
    const paths = yield* listFiles(projectDir, ".github/workflows/*.yml");
    return yield* Effect.forEach(paths, (path) => readWrapperRefs(projectDir, path));
  });

export const checkWorkflowRefs = (
  projectDir: string,
  expectedPin?: string,
): Effect.Effect<Finding[], Error> =>
  Effect.gen(function* () {
    const pin =
      expectedPin ??
      workflowPinFromAuthoredConfig(
        yield* Effect.tryPromise({
          try: () => readAuthoredOrLegacyJsonConfig(projectDir),
          catch: (cause) => new AuditFileError({ op: "read", target: "authored config", cause }),
        }),
      );
    const wrappers = yield* readWorkflowWrapperRefs(projectDir);
    if (detectWorkflowRefState(wrappers, pin) !== "drift") return [];
    return wrappers.flatMap((wrapper) => {
      const drifted = wrapper.refs.filter((ref) => ref !== pin);
      if (drifted.length === 0) return [];
      return [
        new Finding({
          check: "workflow-refs",
          path: wrapper.path,
          severity: "warn",
          message:
            `pins the framework workflow at ${drifted.map((ref) => `@${ref}`).join(", ")} — ` +
            `the authored release pin expects @${pin}; the wrapper is framework-owned surface, and ` +
            "`bos upgrade` re-stamps it when the release moves (conflict resolution takes the template)",
        }),
      ];
    });
  });
