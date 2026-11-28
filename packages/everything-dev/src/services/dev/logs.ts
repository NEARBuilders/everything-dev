import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { appendFile, mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";

const ESC = "\x1b";
const BEL = "\x07";
const ANSI_RE = new RegExp(`${ESC}\\[[0-?]*[ -/]*[@-~]|${ESC}\\][^${BEL}]*${BEL}`, "g");

export const stripAnsi = (input: string): string => input.replace(ANSI_RE, "");

type LogLevel = "error" | "warn" | "info" | "debug";

type LogCategory = "banner" | "build" | "db" | "mf" | "lifecycle" | "shutdown" | "other";

export interface RawLogLine {
  source: string;
  line: string;
  isError?: boolean;
  timestamp?: number;
  /** Explicit level override — session-authored lines (not child stdout)
   * set it so the default display level shows them. */
  level?: LogLevel;
}

export interface LogEvent {
  timestamp: number;
  source: string;
  line: string;
  isError: boolean;
  level: LogLevel;
  category: LogCategory;
}

const LEVEL_RANK: Record<LogLevel, number> = { error: 0, warn: 1, info: 2, debug: 3 };

const LOG_LEVELS: readonly LogLevel[] = ["error", "warn", "info", "debug"];

export interface LogLevelEnv {
  BOS_LOG_LEVEL?: string;
  DEBUG?: string;
}

export function isDebug(value: string | undefined): boolean {
  return value === "true" || value === "1";
}

export function resolveLogLevel(
  env: LogLevelEnv = process.env as LogLevelEnv,
  flag?: string,
): LogLevel {
  if (flag && (LOG_LEVELS as readonly string[]).includes(flag)) return flag as LogLevel;
  if (env.BOS_LOG_LEVEL && (LOG_LEVELS as readonly string[]).includes(env.BOS_LOG_LEVEL)) {
    return env.BOS_LOG_LEVEL as LogLevel;
  }
  if (isDebug(env.DEBUG)) return "debug";
  return "warn";
}

export type EffectLogLevel = "Error" | "Warn" | "Info" | "Debug";

export function toEffectLogLevel(level: LogLevel): EffectLogLevel {
  switch (level) {
    case "error":
      return "Error";
    case "warn":
      return "Warn";
    case "info":
      return "Info";
    case "debug":
      return "Debug";
  }
}

const STACK_FRAME_RE = /^\s+at\s/;

const countBraces = (line: string): number => {
  let count = 0;
  for (const ch of line) {
    if (ch === "{") count += 1;
    else if (ch === "}") count -= 1;
  }
  return count;
};

interface PendingMeta {
  source: string;
  isError?: boolean;
  level?: LogLevel;
  timestamp?: number;
}

interface NormalizerState {
  pending: string[];
  openBraces: number;
  meta?: PendingMeta;
}

const makeNormalizerState = (): NormalizerState => ({ pending: [], openBraces: 0 });

const pushLine = (state: NormalizerState, line: string) => {
  state.pending.push(line);
  state.openBraces = Math.max(0, state.openBraces + countBraces(line));
};

const resetState = (state: NormalizerState) => {
  state.pending = [];
  state.openBraces = 0;
};

interface CompletedEvent {
  text: string;
  meta: PendingMeta;
}

const feedLine = (
  state: NormalizerState,
  line: string,
  meta: PendingMeta,
): CompletedEvent | null => {
  if (state.pending.length === 0) {
    state.meta = meta;
    pushLine(state, line);
    return null;
  }

  const isContinuation = state.openBraces > 0 || STACK_FRAME_RE.test(line) || /^\s*\{/.test(line);

  if (isContinuation) {
    const closeOnBalance = state.openBraces > 0;
    pushLine(state, line);
    if (closeOnBalance && state.openBraces === 0) {
      const completed = { text: state.pending.join("\n"), meta: state.meta! };
      resetState(state);
      return completed;
    }
    return null;
  }

  const completed = { text: state.pending.join("\n"), meta: state.meta! };
  resetState(state);
  state.meta = meta;
  pushLine(state, line);
  return completed;
};

const drainState = (state: NormalizerState): CompletedEvent | null => {
  if (state.pending.length === 0) return null;
  const completed = { text: state.pending.join("\n"), meta: state.meta! };
  resetState(state);
  return completed;
};

export function normalizeLines(lines: string[]): string[] {
  const state = makeNormalizerState();
  const events: string[] = [];
  for (const line of lines) {
    const completed = feedLine(state, line, { source: "" });
    if (completed !== null) events.push(completed.text);
  }
  const last = drainState(state);
  if (last !== null) events.push(last.text);
  return events;
}

const WARN_RE = /(?:^|\s)WARN\b|\[WARN\]|(?:^|\s)\w*Warning:/i;
const DEBUG_RE = /(?:^|\s)DEBUG\b|\[DEBUG\]/i;

// rspack/rsbuild write the "Build error:" title to stderr with an empty
// message and the actual diagnostics (`File: …`, `× …`) to stdout. Promote
// those diagnostic lines so they pass the default warn display filter.
const BUILD_DIAGNOSTIC_RE = /^(?:File: |\s*[×✖]\s)/;

const EXIT_LINE_RE =
  /^Process exited (?:after|before) ready \((?:exit code: (\d+)|signal: ([A-Z]+))\)/;

const CLEAN_SIGNALS = new Set(["SIGTERM", "SIGINT"]);

const CATEGORY_PATTERNS: Array<{ category: LogCategory; patterns: RegExp[] }> = [
  {
    category: "shutdown",
    patterns: [EXIT_LINE_RE, /\[SIGTERM\]/i, /shutting down/i, /graceful shutdown/i],
  },
  {
    category: "mf",
    patterns: [
      /\[ ?Federation Runtime ?\]/,
      /\[MF\]/,
      /Module Federation/i,
      /Executing an Effect versioned/,
      /you may want to dedupe the effect dependencies/,
      /\[IntegrityMonitor\]/,
      /\[Plugins\]/,
    ],
  },
  {
    category: "db",
    patterns: [/\[Database\]/i, /\bpostgres\b/i, /\bdrizzle\b/i, /\bpglite\b/i],
  },
  {
    category: "banner",
    patterns: [/🚀|📡|📖|💚/, /➜/, /^[┌┐└┘│─┬┴├┤╔╗╚╝║═]/],
  },
  {
    category: "build",
    patterns: [
      /rspack\.config\.js not found/,
      /rspack|rsbuild/i,
      /compiled (?:success|with|in)/i,
      /built in \d+/i,
      /webpack/i,
      /\bHMR\b/,
      /building for production/i,
      BUILD_DIAGNOSTIC_RE,
    ],
  },
  {
    category: "lifecycle",
    patterns: [/\bready in\b/i, /listening (?:on|at)/i, /server (?:is )?running/i],
  },
];

const classifyCategory = (text: string): LogCategory => {
  for (const { category, patterns } of CATEGORY_PATTERNS) {
    if (patterns.some((pattern) => pattern.test(text))) return category;
  }
  return "other";
};

export function classifyEvent(raw: RawLogLine): LogEvent {
  const text = stripAnsi(raw.line);
  const exitMatch = text.match(EXIT_LINE_RE);
  const category = classifyCategory(text);

  let level: LogLevel;
  let isError = raw.isError === true;

  if (raw.level) {
    level = raw.level;
    isError = raw.isError === true || raw.level === "error";
  } else if (exitMatch) {
    if (exitMatch[2]) {
      level = CLEAN_SIGNALS.has(exitMatch[2]) ? "info" : "error";
    } else {
      level = exitMatch[1] === "0" ? "info" : "error";
    }
    isError = level === "error";
  } else if (BUILD_DIAGNOSTIC_RE.test(text)) {
    level = "error";
    isError = true;
  } else if (WARN_RE.test(text)) {
    level = "warn";
    isError = false;
  } else if (DEBUG_RE.test(text)) {
    level = "debug";
    isError = false;
  } else if (isError) {
    level = "error";
  } else {
    level = "info";
  }

  return {
    timestamp: raw.timestamp ?? Date.now(),
    source: raw.source,
    line: text,
    isError,
    level,
    category,
  };
}

function passesLevel(event: LogEvent, level: LogLevel): boolean {
  return LEVEL_RANK[event.level] <= LEVEL_RANK[level];
}

interface CollapsedDbEvent extends LogEvent {
  collapsed: boolean;
}

class DbCollapser {
  private runs = new Set<string>();

  feed(event: LogEvent): CollapsedDbEvent | null {
    if (event.category === "db" && event.level !== "error") {
      if (!this.runs.has(event.source)) {
        this.runs.add(event.source);
        return { ...event, line: "db ready", isError: false, level: "info", collapsed: true };
      }
      return null;
    }
    this.runs.delete(event.source);
    return { ...event, collapsed: false };
  }
}

interface LogPipelineSinks {
  display: (event: LogEvent) => void;
  file: (event: LogEvent) => void;
  export: (event: LogEvent) => void;
}

export interface LogPipeline {
  ingest: (raw: RawLogLine) => void;
  /** Drain one source's pending multi-line buffer immediately — the last
   * event before a failure must never be lost to the one-line delay. */
  flushSource: (source: string) => void;
  flush: () => void;
}

export function createLogPipeline(options: {
  level?: LogLevel;
  sinks: LogPipelineSinks;
}): LogPipeline {
  const level = options.level ?? resolveLogLevel();
  const sinks = options.sinks;
  const normalizers = new Map<string, NormalizerState>();
  const collapser = new DbCollapser();

  const stateFor = (source: string): NormalizerState => {
    let state = normalizers.get(source);
    if (!state) {
      state = makeNormalizerState();
      normalizers.set(source, state);
    }
    return state;
  };

  const emit = (meta: PendingMeta, text: string) => {
    const event = classifyEvent({
      source: meta.source,
      line: text,
      isError: meta.isError,
      level: meta.level,
      timestamp: meta.timestamp,
    });
    sinks.file(event);
    if (!passesLevel(event, level)) return;
    const collapsed = collapser.feed(event);
    if (!collapsed) return;
    sinks.export(collapsed);
    sinks.display(collapsed);
  };

  return {
    ingest: (raw) => {
      const clean = stripAnsi(raw.line);
      if (!clean.trim()) return;
      const state = stateFor(raw.source);
      const completed = feedLine(state, clean, {
        source: raw.source,
        isError: raw.isError,
        level: raw.level,
        timestamp: raw.timestamp,
      });
      if (completed !== null) emit(completed.meta, completed.text);
    },
    flushSource: (source) => {
      const state = normalizers.get(source);
      if (!state) return;
      const completed = drainState(state);
      if (completed !== null) emit(completed.meta, completed.text);
    },
    flush: () => {
      for (const state of normalizers.values()) {
        const completed = drainState(state);
        if (completed !== null) emit(completed.meta, completed.text);
      }
    },
  };
}

interface LogEntry {
  timestamp: number;
  source: string;
  line: string;
  isError?: boolean;
}

interface DevLogger {
  logFile: string;
  latestFile: string;
  write: (entry: LogEntry) => Promise<void>;
  drain: () => Promise<void>;
  readLatest: (opts?: { tail?: number }) => Promise<string>;
}

function getBosDir(configDir: string): string {
  return join(configDir, ".bos");
}

function getLogsDir(configDir: string): string {
  return join(getBosDir(configDir), "logs");
}

export function formatLogLine(entry: LogEntry): string {
  const ts = new Date(entry.timestamp).toISOString();
  const prefix = entry.isError ? "ERR" : "OUT";
  const clean = stripAnsi(entry.line);
  const head = `[${ts}] [${entry.source}] [${prefix}] `;
  const pad = " ".repeat(head.length);
  const [first, ...rest] = clean.split("\n");
  return [`${head}${first}`, ...rest.map((line) => `${pad}${line}`)].join("\n");
}

const DATED_LOG_RE = /^dev-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}(-\d+)?\.log$/;
const LATEST_PID_RE = /^dev-latest-\d+\.log$/;
const LATEST_LEGACY_RE = /^dev-latest\.log$/;
const FRAMEWORK_LOG_RE = /^framework-\d+\.log$/;
const REGRESSION_LOG_RE = /^regression-[\w-]+\.log$/;

/** Dated session logs beyond the newest KEEP are pruned each boot, as is
 * anything older than MAX_AGE — bounded sediment, never unbounded growth.
 * The patterns cover every writer that lands in .bos/logs: the dev logger's
 * PID-suffixed names and its pre-#476 PID-less legacy names, the legacy
 * PID-less dev-latest.log, and the regression stack's framework-<port> /
 * regression-<mode> wrappers. */
const PRUNE_KEEP = 20;
const PRUNE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
/** Files touched within this window are never pruned — a concurrent live
 * session may still be appending to its dated log. */
const PRUNE_SKIP_MS = 24 * 60 * 60 * 1000;

export async function pruneDatedLogs(dir: string): Promise<void> {
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return;
  }
  const now = Date.now();
  const prunable: Array<{ name: string; mtimeMs: number }> = [];
  for (const name of names) {
    if (
      !DATED_LOG_RE.test(name) &&
      !LATEST_PID_RE.test(name) &&
      !LATEST_LEGACY_RE.test(name) &&
      !FRAMEWORK_LOG_RE.test(name) &&
      !REGRESSION_LOG_RE.test(name)
    ) {
      continue;
    }
    try {
      const mtimeMs = statSync(join(dir, name)).mtimeMs;
      if (now - mtimeMs > PRUNE_SKIP_MS) prunable.push({ name, mtimeMs });
    } catch {
      // vanished concurrently — nothing to prune
    }
  }
  prunable.sort((a, b) => a.mtimeMs - b.mtimeMs);
  const victims = new Set(
    prunable.slice(0, Math.max(0, prunable.length - PRUNE_KEEP)).map((c) => c.name),
  );
  for (const { name, mtimeMs } of prunable) {
    if (now - mtimeMs > PRUNE_MAX_AGE_MS) victims.add(name);
  }
  for (const name of victims) {
    await unlink(join(dir, name)).catch(() => {});
  }
}

export async function createDevLogger(configDir: string, description: string): Promise<DevLogger> {
  const dir = getLogsDir(configDir);
  if (!existsSync(dir)) {
    await mkdir(dir, { recursive: true });
  }
  await pruneDatedLogs(dir);

  const now = new Date();
  const ts = now.toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const logFile = join(dir, `dev-${ts}-${process.pid}.log`);
  const latestFile = join(dir, `dev-latest-${process.pid}.log`);

  const header =
    `# everything-dev dev session: ${description}\n` + `# Started: ${now.toISOString()}\n\n`;
  // Overwrite each run so dev-latest.log is always actionable.
  await writeFile(logFile, header, "utf8");
  await writeFile(latestFile, header, "utf8");

  let chain = Promise.resolve();
  const enqueue = (fn: () => Promise<void>) => {
    const next = chain.then(fn, fn).catch(() => {});
    chain = next;
    return next;
  };

  const isEnoent = (error: unknown): boolean =>
    typeof error === "object" && error !== null && (error as { code?: string }).code === "ENOENT";
  const appendRecovered = async (file: string, line: string) => {
    try {
      await appendFile(file, line);
    } catch (error) {
      if (!isEnoent(error)) throw error;
      await mkdir(dir, { recursive: true });
      await appendFile(file, line);
    }
  };
  let dropping = false;

  return {
    logFile,
    latestFile,
    write: (entry) =>
      enqueue(async () => {
        const line = `${formatLogLine(entry)}\n`;
        try {
          await appendRecovered(logFile, line);
          await appendRecovered(latestFile, line);
          dropping = false;
        } catch {
          if (dropping) return;
          dropping = true;
          console.warn(`[Dev] log file unavailable (${dir}) — dropping entries until it returns`);
        }
      }),
    drain: async () => {
      await chain;
    },
    readLatest: async (opts) => {
      const text = await readFile(latestFile, "utf8").catch(() => "");
      const tail = opts?.tail;
      if (!tail || tail <= 0) return text;
      const lines = text.split("\n");
      return lines.slice(Math.max(0, lines.length - tail)).join("\n");
    },
  };
}

export function resolveDevLatestFile(configDir: string): string {
  const dir = getLogsDir(configDir);
  const latestFile = join(dir, "dev-latest.log");
  if (existsSync(latestFile)) return latestFile;
  const STARTED_RE = /^# Started: (.+)$/m;
  const startedMsOf = (name: string): number => {
    const header = readFileSync(join(dir, name), "utf8").slice(0, 256);
    const started = STARTED_RE.exec(header)?.[1];
    const parsed = started ? Date.parse(started) : NaN;
    return Number.isNaN(parsed) ? statSync(join(dir, name)).mtimeMs : parsed;
  };
  const pidOf = (name: string): number => Number(/^dev-latest-(\d+)\.log$/.exec(name)?.[1] ?? 0);
  const candidates = readdirSync(dir)
    .filter((name) => /^dev-latest-\d+\.log$/.test(name))
    .map((name) => ({ name, startedMs: startedMsOf(name), pid: pidOf(name) }))
    .sort((a, b) => b.startedMs - a.startedMs || b.pid - a.pid || a.name.localeCompare(b.name));
  return candidates.length > 0 ? join(dir, candidates[0]!.name) : latestFile;
}

export async function readDevLatestLog(
  configDir: string,
  opts?: { tail?: number },
): Promise<string> {
  const latestFile = resolveDevLatestFile(configDir);
  const text = await readFile(latestFile, "utf8").catch(() => "");
  const tail = opts?.tail;
  if (!tail || tail <= 0) return text;
  const lines = text.split("\n");
  return lines.slice(Math.max(0, lines.length - tail)).join("\n");
}
