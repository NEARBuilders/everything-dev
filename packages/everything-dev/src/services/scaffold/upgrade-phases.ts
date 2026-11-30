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

export class UpgradeResolveError extends Data.TaggedError("UpgradeResolveError")<{
  readonly phase: "resolve";
  readonly cause: unknown;
}> {
  get message(): string {
    return renderCause(this.cause);
  }
  override toString(): string {
    return this.message;
  }
}

export class UpgradePackagesError extends Data.TaggedError("UpgradePackagesError")<{
  readonly phase: "packages";
  readonly cause: unknown;
}> {
  get message(): string {
    return renderCause(this.cause);
  }
  override toString(): string {
    return this.message;
  }
}

export class UpgradeReportError extends Data.TaggedError("UpgradeReportError")<{
  readonly phase: "report";
  readonly cause: unknown;
}> {
  get message(): string {
    return renderCause(this.cause);
  }
  override toString(): string {
    return this.message;
  }
}

export class UpgradePreflightError extends Data.TaggedError("UpgradePreflightError")<{
  readonly phase: "preflight";
  readonly cause: unknown;
}> {
  get message(): string {
    return renderCause(this.cause);
  }
  override toString(): string {
    return this.message;
  }
}

export class UpgradeApplyError extends Data.TaggedError("UpgradeApplyError")<{
  readonly phase: "apply";
  readonly cause: unknown;
}> {
  get message(): string {
    return renderCause(this.cause);
  }
  override toString(): string {
    return this.message;
  }
}

export class UpgradeInstallError extends Data.TaggedError("UpgradeInstallError")<{
  readonly phase: "install";
  readonly cause: unknown;
}> {
  get message(): string {
    return renderCause(this.cause);
  }
  override toString(): string {
    return this.message;
  }
}

export class UpgradeApproveError extends Data.TaggedError("UpgradeApproveError")<{
  readonly phase: "approve";
  readonly cause: unknown;
}> {
  get message(): string {
    return renderCause(this.cause);
  }
  override toString(): string {
    return this.message;
  }
}

export class UpgradeMigrateError extends Data.TaggedError("UpgradeMigrateError")<{
  readonly phase: "migrate";
  readonly cause: unknown;
}> {
  get message(): string {
    return renderCause(this.cause);
  }
  override toString(): string {
    return this.message;
  }
}

export class UpgradeSyncError extends Data.TaggedError("UpgradeSyncError")<{
  readonly phase: "sync";
  readonly cause: unknown;
}> {
  get message(): string {
    return renderCause(this.cause);
  }
  override toString(): string {
    return this.message;
  }
}

export class UpgradeRealignError extends Data.TaggedError("UpgradeRealignError")<{
  readonly phase: "realign";
  readonly cause: unknown;
}> {
  get message(): string {
    return renderCause(this.cause);
  }
  override toString(): string {
    return this.message;
  }
}

export class UpgradeV1Error extends Data.TaggedError("UpgradeV1Error")<{
  readonly phase: "v1";
  readonly cause: unknown;
}> {
  get message(): string {
    return renderCause(this.cause);
  }
  override toString(): string {
    return this.message;
  }
}

export class UpgradePrepareError extends Data.TaggedError("UpgradePrepareError")<{
  readonly phase: "prepare";
  readonly cause: unknown;
}> {
  get message(): string {
    return renderCause(this.cause);
  }
  override toString(): string {
    return this.message;
  }
}

export class UpgradeDeadlineError extends Data.TaggedError("UpgradeDeadlineError")<{
  readonly phase: UpgradePhase;
  readonly duration: Duration.Input;
}> {
  get message(): string {
    return (
      `the upgrade ${this.phase} phase did not finish within ${formatDuration(Duration.toMillis(this.duration))} — ` +
      `the network leg was interrupted; re-run \`bos upgrade\` (nothing was left half-applied by this phase)`
    );
  }
  override toString(): string {
    return this.message;
  }
}

export type UpgradePhaseError =
  | UpgradeResolveError
  | UpgradePackagesError
  | UpgradeReportError
  | UpgradePreflightError
  | UpgradeApplyError
  | UpgradeInstallError
  | UpgradeApproveError
  | UpgradeMigrateError
  | UpgradeSyncError
  | UpgradeRealignError
  | UpgradeV1Error
  | UpgradePrepareError
  | UpgradeDeadlineError;

const PHASE_TAGS = new Set<string>([
  "UpgradeResolveError",
  "UpgradePackagesError",
  "UpgradeReportError",
  "UpgradePreflightError",
  "UpgradeApplyError",
  "UpgradeInstallError",
  "UpgradeApproveError",
  "UpgradeMigrateError",
  "UpgradeSyncError",
  "UpgradeRealignError",
  "UpgradeV1Error",
  "UpgradePrepareError",
  "UpgradeDeadlineError",
]);

export const isUpgradePhaseError = (value: unknown): value is UpgradePhaseError =>
  typeof value === "object" &&
  value !== null &&
  "_tag" in value &&
  PHASE_TAGS.has((value as { _tag: string })._tag);

export const upgradePhaseFailure = (phase: UpgradePhase, cause: unknown): UpgradePhaseError => {
  if (isUpgradePhaseError(cause)) return cause;
  switch (phase) {
    case "resolve":
      return new UpgradeResolveError({ phase, cause });
    case "packages":
      return new UpgradePackagesError({ phase, cause });
    case "report":
      return new UpgradeReportError({ phase, cause });
    case "preflight":
      return new UpgradePreflightError({ phase, cause });
    case "apply":
      return new UpgradeApplyError({ phase, cause });
    case "install":
      return new UpgradeInstallError({ phase, cause });
    case "approve":
      return new UpgradeApproveError({ phase, cause });
    case "migrate":
      return new UpgradeMigrateError({ phase, cause });
    case "sync":
      return new UpgradeSyncError({ phase, cause });
    case "realign":
      return new UpgradeRealignError({ phase, cause });
    case "v1":
      return new UpgradeV1Error({ phase, cause });
    case "prepare":
      return new UpgradePrepareError({ phase, cause });
  }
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

const deadlineLeg = <A>(
  phase: UpgradePhase,
  duration: Duration.Input,
  leg: () => Promise<A>,
): Effect.Effect<A, UpgradePhaseError> =>
  Effect.tryPromise({ try: leg, catch: (cause) => upgradePhaseFailure(phase, cause) }).pipe(
    Effect.timeoutOrElse({
      duration,
      orElse: () => Effect.fail(new UpgradeDeadlineError({ phase, duration })),
    }),
  );

export const runDeadlinePhase = <A>(
  phase: UpgradePhase,
  duration: Duration.Input,
  leg: () => Promise<A>,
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
  leg: () => Promise<A>,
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
