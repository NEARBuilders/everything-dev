import { Data, Duration, Effect } from "effect";
import type { PhaseTiming } from "../../contract";
import { formatUnknownError } from "../../utils/errors";
import { formatDuration, timePhase } from "../../utils/timing";

export type UpgradePhase =
  | "resolve"
  | "packages"
  | "report"
  | "preflight"
  | "apply"
  | "install"
  | "approve"
  | "migrate"
  | "sync"
  | "realign"
  | "v1"
  | "prepare";

export const renderCause = (cause: unknown): string =>
  cause instanceof Error ? cause.message : formatUnknownError(cause);

/**
 * The one parameterized phase failure: `phase` is data, the cause is carried
 * verbatim and rendered through `renderCause`. Phases are not distinguishable
 * by type — attribute failures with the `phase` field (the shape
 * `UpgradeDeadlineError` already proved).
 */
export class UpgradePhaseFailure extends Data.TaggedError("UpgradePhaseFailure")<{
  readonly phase: UpgradePhase;
  readonly cause: unknown;
}> {
  get message(): string {
    return renderCause(this.cause);
  }
  override toString(): string {
    return this.message;
  }
}

const CANCELLED_PHASES = new Set<UpgradePhase>(["install", "approve"]);

export class UpgradeDeadlineError extends Data.TaggedError("UpgradeDeadlineError")<{
  readonly phase: UpgradePhase;
  readonly duration: Duration.Input;
}> {
  get message(): string {
    const window = formatDuration(Duration.toMillis(this.duration));
    if (CANCELLED_PHASES.has(this.phase)) {
      return (
        `the upgrade ${this.phase} phase did not finish within ${window} — ` +
        "the leg was cancelled at its deadline and its child process was terminated; " +
        "re-run `bos upgrade` to resume"
      );
    }
    return (
      `the upgrade ${this.phase} phase did not finish within ${window} — ` +
      "the leg was abandoned at its deadline (this phase performs reads or a blocking " +
      "publish only, so nothing was left half-applied); re-run `bos upgrade` to resume"
    );
  }
  override toString(): string {
    return this.message;
  }
}

export type UpgradePhaseError = UpgradePhaseFailure | UpgradeDeadlineError;

const PHASE_TAGS = new Set<string>(["UpgradePhaseFailure", "UpgradeDeadlineError"]);

export const isUpgradePhaseError = (value: unknown): value is UpgradePhaseError =>
  typeof value === "object" &&
  value !== null &&
  "_tag" in value &&
  PHASE_TAGS.has((value as { _tag: string })._tag);

export const upgradePhaseFailure = (phase: UpgradePhase, cause: unknown): UpgradePhaseError => {
  if (isUpgradePhaseError(cause)) return cause;
  return new UpgradePhaseFailure({ phase, cause });
};

export const runUpgradePhase = <A>(
  phase: UpgradePhase,
  body: () => Promise<A>,
): Effect.Effect<A, UpgradePhaseError> =>
  Effect.tryPromise({ try: body, catch: (cause) => upgradePhaseFailure(phase, cause) });

export const runUpgradeSyncPhase = <A>(
  phase: UpgradePhase,
  body: () => A,
): Effect.Effect<A, UpgradePhaseError> =>
  Effect.try({ try: body, catch: (cause) => upgradePhaseFailure(phase, cause) });

export const runTimedPhase = <A>(
  phase: UpgradePhase,
  timings: PhaseTiming[],
  name: string,
  body: () => Promise<A>,
): Effect.Effect<A, UpgradePhaseError> =>
  Effect.tryPromise({
    try: () => timePhase(timings, name, body),
    catch: (cause) => upgradePhaseFailure(phase, cause),
  });

// KEEP (issue #1113): the deadline aborts the leg's signal, so a leg that
// spawned a child (pnpm install/approve via execa's cancelSignal) has its
// child terminated at the deadline instead of running on with live stdio
// pipes after UpgradeDeadlineError fires. Read-only legs (resolve/report)
// and the realign leg (a blocking spawnSync publish, which cancellation
// would only ever cut mid-publish) ignore the signal and are abandoned.
const deadlineLeg = <A>(
  phase: UpgradePhase,
  duration: Duration.Input,
  leg: (signal: AbortSignal) => Promise<A>,
): Effect.Effect<A, UpgradePhaseError> =>
  Effect.tryPromise({
    try: (signal) => leg(signal),
    catch: (cause) => upgradePhaseFailure(phase, cause),
  }).pipe(
    Effect.timeoutOrElse({
      duration,
      orElse: () => Effect.fail(new UpgradeDeadlineError({ phase, duration })),
    }),
  );

export const runDeadlinePhase = <A>(
  phase: UpgradePhase,
  duration: Duration.Input,
  leg: (signal: AbortSignal) => Promise<A>,
): Effect.Effect<A, UpgradePhaseError> =>
  Effect.tryPromise({
    try: () => Effect.runPromise(deadlineLeg(phase, duration, leg)),
    catch: (cause) => upgradePhaseFailure(phase, cause),
  });

export const runTimedDeadlinePhase = <A>(
  phase: UpgradePhase,
  timings: PhaseTiming[],
  name: string,
  duration: Duration.Input,
  leg: (signal: AbortSignal) => Promise<A>,
): Effect.Effect<A, UpgradePhaseError> =>
  Effect.tryPromise({
    try: () => timePhase(timings, name, () => Effect.runPromise(deadlineLeg(phase, duration, leg))),
    catch: (cause) => upgradePhaseFailure(phase, cause),
  });

export interface UpgradePhaseDeadlines {
  resolve: Duration.Input;
  report: Duration.Input;
  install: Duration.Input;
  approve: Duration.Input;
  realign: Duration.Input;
}

export const DEFAULT_UPGRADE_PHASE_DEADLINES: UpgradePhaseDeadlines = {
  resolve: "2 minutes",
  report: "1 minute",
  install: "10 minutes",
  approve: "5 minutes",
  realign: "5 minutes",
};
