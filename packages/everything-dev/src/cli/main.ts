import { dirname } from "node:path";
import process from "node:process";
import { Data, Effect, Exit } from "effect";
import { createPluginRuntime } from "every-plugin";
import { findConfigPath } from "../config";
import { secretsRenderers } from "../handlers/secrets";
import bosPlugin from "../plugin";
import { installBundleFetchFromEnv } from "../services/resolution/resolver";
import { printBanner } from "../utils/banner";
import { formatUnknownError } from "../utils/errors";
import { findCommandDescriptor } from "./catalog";
import { checkRenderers } from "./commands/check";
import { cleanRenderers } from "./commands/clean";
import { composeRenderers } from "./commands/compose";
import type { CommandContext } from "./commands/context";
import { dbRenderers } from "./commands/db";
import { runDev, runStart } from "./commands/dev";
import { runInit } from "./commands/init";
import { inspectRenderers, typecheckPreCall } from "./commands/inspect";
import { installRenderers } from "./commands/install";
import { lifecycleRenderers } from "./commands/lifecycle";
import { lockRenderers } from "./commands/lock";
import { publishRenderers, rollbackPreCall } from "./commands/publish";
import { scaffoldRenderers } from "./commands/scaffold";
import { seedPreCall, seedRenderers } from "./commands/seed";
import { stageRenderers } from "./commands/stage";
import { resolveFrameworkPackage } from "./framework-version";
import { printCommandHelp, printHelp } from "./help";
import { parseCommandInput } from "./parse";
import { warnIfOutdated } from "./status";

export class CliError extends Data.TaggedError("CliError")<{ message: string }> {}

const customRunners: Record<string, (ctx: CommandContext) => Promise<void>> = {
  dev: runDev,
  start: runStart,
  init: runInit,
};

const preCalls: Record<string, (ctx: CommandContext) => Promise<void>> = {
  rollback: rollbackPreCall,
  seed: seedPreCall,
  typecheck: typecheckPreCall,
};

const renderers = {
  ...checkRenderers,
  ...cleanRenderers,
  ...composeRenderers,
  ...dbRenderers,
  ...inspectRenderers,
  ...installRenderers,
  ...lifecycleRenderers,
  ...lockRenderers,
  ...publishRenderers,
  ...scaffoldRenderers,
  ...seedRenderers,
  ...stageRenderers,
  ...secretsRenderers,
};

const printError = (message: string): void => {
  console.error(message);
};

const envOf = (name: string): string | undefined => process.env[name];

const cliProgram: Effect.Effect<void, CliError> = Effect.tryPromise({
  try: async (): Promise<void> => {
    const args = process.argv.slice(2);

    const helpIndex = args.indexOf("--help") !== -1 ? args.indexOf("--help") : args.indexOf("-h");
    if (helpIndex !== -1) {
      const helpTarget = findCommandDescriptor(args.slice(0, helpIndex));
      if (helpTarget) {
        printCommandHelp(helpTarget.descriptor);
        return;
      }
      printHelp();
      return;
    }

    const invocationArgs = args.length > 0 ? args : ["dev"];
    const command = invocationArgs[0] ?? "dev";

    const commandMatch = findCommandDescriptor(invocationArgs);
    if (!commandMatch) {
      printError(`Unknown command: ${command}`);
      process.exit(1);
    }

    const { descriptor, consumed } = commandMatch;
    const commandArgs = invocationArgs.slice(consumed);

    // Parse before the plugin boot: `start --config-path` steers the whole CLI,
    // not just the stack — the plugin initialize resolves and pin-validates the
    // boot config, so it must be the config the command will actually run.
    let parsedInput: unknown;
    try {
      parsedInput = parseCommandInput(descriptor, commandArgs);
    } catch (error) {
      throw new CliError({ message: formatUnknownError(error) });
    }
    const bootInput = parsedInput as { configPath?: string };

    const cwdConfigPath = findConfigPath();
    const configPath = bootInput.configPath ?? cwdConfigPath;
    installBundleFetchFromEnv({ configPath });

    const projectDir = cwdConfigPath ? dirname(cwdConfigPath) : undefined;
    const edResolved = projectDir
      ? resolveFrameworkPackage(projectDir, "everything-dev")
      : undefined;
    const displayVersion = edResolved?.installedVersion
      ? `${edResolved.installedVersion}${edResolved.isLinked ? " (linked)" : ""}`
      : undefined;
    // --json promises machine-parseable stdout — the banner would corrupt it.
    const jsonOutput = (parsedInput as { json?: unknown }).json === true;
    if (!jsonOutput && !envOf("BOS_NO_BANNER")) {
      printBanner("everything-dev", displayVersion);
    }

    const runtime = createPluginRuntime({
      registry: {
        bos: { module: bosPlugin },
      },
      secrets: {},
    });

    const pluginRuntime: any = runtime;
    const loadPlugin = pluginRuntime.usePlugin.bind(pluginRuntime);
    const plugin = await loadPlugin("bos", {
      variables: {
        configPath: configPath ?? undefined,
        configDir: cwdConfigPath ? dirname(cwdConfigPath) : undefined,
      },
      secrets: {},
    });

    const client = plugin.createClient();

    const outdatedWarning = warnIfOutdated(client, command);

    try {
      const input = parsedInput;
      const ctx: CommandContext = {
        client,
        input,
        descriptor,
        projectDir,
        configPath,
        outdatedWarning,
      };

      await preCalls[descriptor.key]?.(ctx);

      const custom = customRunners[descriptor.key];
      if (custom) {
        await custom(ctx);
        return;
      }

      const result = await client[descriptor.key](input);

      if (
        result?.status === "error" &&
        descriptor.key !== "publish" &&
        descriptor.key !== "deploy"
      ) {
        printError(`[CLI] ${formatUnknownError(result.error)}`);
        process.exit(1);
      }

      await renderers[descriptor.key]?.(result, ctx);
    } catch (error) {
      throw new CliError({ message: formatUnknownError(error) });
    }
  },
  catch: (error) => new CliError({ message: formatUnknownError(error) }),
});

export const runCli = async (): Promise<void> => {
  const exit = await Effect.runPromiseExit(cliProgram);
  if (Exit.isFailure(exit)) {
    const reasons = exit.cause.reasons ?? [];
    for (const reason of reasons) {
      if (reason?._tag !== "Fail") continue;
      const failure = (reason as { error?: unknown }).error;
      printError(`[CLI] ${formatUnknownError(failure)}`);
    }
    process.exit(1);
  }
};
