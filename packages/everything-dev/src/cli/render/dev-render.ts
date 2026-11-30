import chalk from "chalk";
import { Layer } from "effect";
import { DEFAULT_HOST_PORT } from "../../infra/ports";
import {
  type DevLogLine,
  type DevProcessState,
  type DevProcessStatus,
  DevRenderer,
  type DevRendererHandle,
  type DevRendererOutput,
  type DevSessionState,
} from "../../services/dev/render";
import { linkify } from "../../utils/linkify";
import { colors, divider, frames, gradients, icons } from "../../utils/theme";
import { formatTimingLines } from "./dev";

export type {
  DevLogLine,
  DevProcessState,
  DevProcessStatus,
  DevRendererHandle,
  DevRendererOutput,
  DevSessionState,
};

const PLUGIN_PREFIX = "plugin:";
const VIEW_WIDTH = 52;
const LOG_TAIL = 12;

const ZERO_WIDTH_RANGES: Array<readonly [start: number, end: number]> = [
  [0x0300, 0x036f],
  [0x1160, 0x11ff],
  [0x1ab0, 0x1aff],
  [0x1dc0, 0x1dff],
  [0x200b, 0x200f],
  [0x2060, 0x2064],
  [0x20d0, 0x20ff],
  [0xfe00, 0xfe0f],
  [0xfe20, 0xfe2f],
  [0x1f3fb, 0x1f3ff],
  [0xe0100, 0xe01ef],
];

const WIDE_RANGES: Array<readonly [start: number, end: number]> = [
  [0x1100, 0x115f],
  [0x2e80, 0x303e],
  [0x3041, 0x33ff],
  [0x3400, 0x4dbf],
  [0x4e00, 0x9fff],
  [0xa000, 0xa4cf],
  [0xa960, 0xa97f],
  [0xac00, 0xd7a3],
  [0xf900, 0xfaff],
  [0xfe10, 0xfe19],
  [0xfe30, 0xfe6f],
  [0xff00, 0xff60],
  [0xffe0, 0xffe6],
  [0x26a0, 0x26a1],
  [0x1f300, 0x1f64f],
  [0x1f680, 0x1f6ff],
  [0x1f900, 0x1f9ff],
  [0x1fa70, 0x1faff],
  [0x20000, 0x2fffd],
  [0x30000, 0x3fffd],
];

const inRanges = (cp: number, ranges: Array<readonly [number, number]>): boolean => {
  for (const [start, end] of ranges) {
    if (cp >= start && cp <= end) return true;
  }
  return false;
};

const codePointWidth = (cp: number): 0 | 1 | 2 => {
  if (cp < 0x300) return 1;
  if (inRanges(cp, ZERO_WIDTH_RANGES)) return 0;
  if (inRanges(cp, WIDE_RANGES)) return 2;
  return 1;
};

const skipAnsiEscape = (line: string, i: number): number => {
  const next = line[i + 1];
  if (next === "[") {
    let j = i + 2;
    while (j < line.length && !(line.charCodeAt(j) >= 64 && line.charCodeAt(j) <= 126)) j++;
    return j + 1;
  }
  if (next === "]") {
    const bel = line.indexOf("\x07", i + 2);
    return bel === -1 ? line.length : bel + 1;
  }
  return i + 2;
};

export const displayWidth = (line: string): number => {
  let width = 0;
  let i = 0;
  while (i < line.length) {
    if (line[i] === "\x1b") {
      i = skipAnsiEscape(line, i);
      continue;
    }
    const cp = line.codePointAt(i)!;
    width += codePointWidth(cp);
    i += cp > 0xffff ? 2 : 1;
  }
  return width;
};

export const clipLine = (line: string, cols: number): string => {
  if (displayWidth(line) <= cols) return line;
  const budget = cols - 1;
  let consumed = 0;
  let cut = line.length;
  let i = 0;
  while (i < line.length) {
    if (line[i] === "\x1b") {
      i = skipAnsiEscape(line, i);
      continue;
    }
    const cp = line.codePointAt(i)!;
    const width = codePointWidth(cp);
    if (consumed + width > budget) {
      cut = i;
      break;
    }
    consumed += width;
    i += cp > 0xffff ? 2 : 1;
  }
  return `${line.slice(0, cut)}\u2026`;
};

interface DevRendererInput {
  setRawMode?: (mode: boolean) => void;
  resume?: () => void;
  pause?: () => void;
  on: (event: string, listener: (...args: unknown[]) => void) => unknown;
  removeListener: (event: string, listener: (...args: unknown[]) => void) => unknown;
}

export const getDisplayName = (name: string): string =>
  name.startsWith(PLUGIN_PREFIX)
    ? name.slice(PLUGIN_PREFIX.length).toUpperCase()
    : name.toUpperCase();

const isPlugin = (name: string): boolean => name.startsWith(PLUGIN_PREFIX);

const CORE_SERVICES = new Set(["host", "api", "ui"]);

const UI_PREFIX = "plugin-ui:";

export interface MergedProcess extends DevProcessState {
  ui?: DevProcessState;
}

const STATUS_RANK: Record<DevProcessStatus, number> = {
  ready: 0,
  pending: 1,
  starting: 2,
  error: 3,
};

const worstStatus = (a: DevProcessStatus, b: DevProcessStatus): DevProcessStatus =>
  STATUS_RANK[a] >= STATUS_RANK[b] ? a : b;

/**
 * One row per plugin: `plugin-ui:<id>` companions merge into their parent
 * (`plugin:<id>`, or the `auth` app remote for the auth mirror) as an inline
 * ui-port annotation. Orphan ui rows (no parent process) render as-is.
 * Folder-form plugin UIs never get a companion service — their UI build is a
 * child of the parent's dev process — so their `uiPort` synthesizes the same
 * annotation.
 */
export const mergePluginUiRows = (processes: DevProcessState[]): MergedProcess[] => {
  const byName = new Map(processes.map((p) => [p.name, p]));
  const consumed = new Set<string>();
  const merged: MergedProcess[] = [];

  for (const proc of processes) {
    if (proc.name.startsWith(UI_PREFIX)) continue;
    const row: MergedProcess = { ...proc };
    const pluginId = isPlugin(proc.name) ? proc.name.slice(PLUGIN_PREFIX.length) : proc.name;
    const ui = byName.get(`${UI_PREFIX}${pluginId}`);
    if (ui) {
      row.ui = ui;
      row.status = worstStatus(proc.status, ui.status);
      consumed.add(ui.name);
    } else if (proc.uiPort && proc.uiPort > 0) {
      row.ui = { ...proc, port: proc.uiPort };
    }
    merged.push(row);
  }

  for (const proc of processes) {
    if (!consumed.has(proc.name) && proc.name.startsWith(UI_PREFIX)) merged.push({ ...proc });
  }
  return merged;
};

const getServiceColor = (name: string): ((text: string) => string) => {
  if (name === "host") return colors.cyan;
  if (name === "ui") return colors.magenta;
  if (CORE_SERVICES.has(name)) return colors.blue;
  return colors.orange;
};

const getStatusText = (proc: DevProcessState): string => {
  switch (proc.status) {
    case "pending":
      return "waiting";
    case "starting":
      return "starting";
    case "ready":
      return proc.source === "remote" && proc.name !== "host" ? "loaded" : "running";
    case "error":
      return "failed";
  }
};

const getStatusIcon = (status: DevProcessStatus): string => {
  switch (status) {
    case "pending":
      return colors.gray(icons.pending);
    case "starting":
      return colors.cyan(icons.scan);
    case "ready":
      return colors.green(icons.ok);
    case "error":
      return colors.error(icons.err);
  }
};

export const sectionProcesses = (
  processes: MergedProcess[],
): Array<{
  key: string;
  title: string;
  processes: MergedProcess[];
}> => {
  const plugins = processes.filter((p) => !CORE_SERVICES.has(p.name));
  const services = processes.filter((p) => CORE_SERVICES.has(p.name));
  const sections: Array<{ key: string; title: string; processes: MergedProcess[] }> = [];
  if (plugins.length > 0) sections.push({ key: "plugins", title: "PLUGINS", processes: plugins });
  if (services.length > 0)
    sections.push({ key: "services", title: "SERVICES", processes: services });
  return sections;
};

const getColumnWidths = (processes: MergedProcess[]): { name: number; source: number } => {
  const name = Math.max(6, ...processes.map((p) => getDisplayName(p.name).length));
  const source = Math.max(10, ...processes.map((p) => (p.source ? ` (${p.source})`.length : 0)));
  return { name, source };
};

export const renderProcessRow = (
  proc: MergedProcess,
  nameWidth: number,
  sourceWidth: number,
): string => {
  const color = getServiceColor(proc.name);
  const isRemote = proc.source === "remote";
  const isHost = proc.name === "host";
  const showPort = proc.port > 0 && (isHost || !isRemote);
  const portStr = showPort ? `:${proc.port}` : "";
  const sourceLabel = proc.source ? ` (${proc.source})` : "";
  const statusColor = proc.status === "ready" ? colors.green : colors.gray;
  const uiAnnotation = proc.ui && proc.ui.port > 0 ? colors.gray(` · ui :${proc.ui.port}`) : "";
  return `  ${getStatusIcon(proc.status)} ${chalk.bold(color(getDisplayName(proc.name).padEnd(nameWidth)))}${colors.gray(sourceLabel.padEnd(sourceWidth))} ${statusColor(getStatusText(proc))}${showPort ? colors.cyan(` ${portStr}`) : ""}${uiAnnotation}`;
};

export const renderLogLine = (entry: DevLogLine): string => {
  const color = getServiceColor(entry.source);
  return `${color(`[${entry.source}]`)} ${entry.isError ? colors.error(linkify(entry.line)) : linkify(entry.line)}`;
};

const truncateUrl = (url: string, maxLen: number): string => {
  if (url.length <= maxLen) return url;
  try {
    const parsed = new URL(url);
    const host = parsed.host;
    if (host.length > maxLen - 10) return `${host.slice(0, maxLen - 13)}…`;
    return `${host}…`;
  } catch {
    return `${url.slice(0, maxLen - 3)}…`;
  }
};

const renderReadyBlock = (hostPort: number): string[] => [
  `  ${colors.green(icons.app)} APP READY`,
  `  ${chalk.bold(colors.green(icons.arrow))} http://localhost:${hostPort}`,
];

const renderProxyLine = (proxyTarget: string): string =>
  `  ${colors.orange(icons.arrow)} API PROXY → ${truncateUrl(proxyTarget, 38)}`;

const renderBanner = (description: string): string[] => [
  colors.cyan(frames.top(VIEW_WIDTH)),
  `  ${icons.run} ${gradients.cyber(description.toUpperCase())}`,
  colors.cyan(frames.bottom(VIEW_WIDTH)),
];

const getHostPort = (processes: DevProcessState[]): number =>
  processes.find((p) => p.name === "host")?.port || DEFAULT_HOST_PORT;

export function renderDevLines(state: DevSessionState): string[] {
  const rows = mergePluginUiRows(state.processes);
  const lines: string[] = renderBanner(state.description);

  const allReady = rows.length > 0 && rows.every((p) => p.status === "ready");
  const hostPort = getHostPort(state.processes);

  if (allReady) {
    lines.push("");
    lines.push(...renderReadyBlock(hostPort));
    if (state.serviceTimings && state.serviceTimings.length > 0) {
      lines.push(...formatTimingLines(state.serviceTimings, { total: false }));
    }
  }

  if (state.proxyTarget) {
    lines.push("");
    lines.push(renderProxyLine(state.proxyTarget));
  }

  lines.push("");
  lines.push(colors.dim(divider(VIEW_WIDTH)));

  const widths = getColumnWidths(rows);
  for (const section of sectionProcesses(rows)) {
    lines.push(`  ${chalk.bold(colors.cyan(section.title))}`);
    for (const proc of section.processes) {
      lines.push(renderProcessRow(proc, widths.name, widths.source));
    }
  }

  lines.push(colors.dim(divider(VIEW_WIDTH)));
  lines.push(
    `  ${allReady ? colors.green(icons.ok) : colors.cyan(icons.scan)} ${
      allReady
        ? `All ${rows.length} services running`
        : `${rows.filter((p) => p.status === "ready").length}/${rows.length} ready`
    }${colors.gray(`   ${icons.dot} q quit ${icons.dot} l logs`)}`,
  );

  if (state.logs.length > 0) {
    lines.push(colors.dim(divider(VIEW_WIDTH)));
    for (const entry of state.logs.slice(-LOG_TAIL)) {
      lines.push(renderLogLine(entry));
    }
  }

  return lines;
}

export function renderDevState(state: DevSessionState): string {
  return `${renderDevLines(state).join("\n")}\n`;
}

export function createDevRenderer(
  initialProcesses: DevProcessState[],
  description: string,
  env: Record<string, string>,
  onExit?: () => Promise<void> | void,
  onExportLogs?: () => Promise<void> | void,
  options?: {
    output?: DevRendererOutput;
    stdin?: DevRendererInput;
    interactive?: boolean;
    onForceExit?: () => void;
  },
): DevRendererHandle {
  const output = options?.output ?? process.stdout;
  const stdinSource = (options?.stdin ?? process.stdin) as DevRendererInput & { isTTY?: boolean };
  const stdoutSource = output as DevRendererOutput & { isTTY?: boolean };
  const isInteractive =
    stdinSource.isTTY === true && stdoutSource.isTTY === true && options?.interactive !== false;

  const state: Omit<DevSessionState, "logs"> & { logs: Array<DevLogLine & { seq: number }> } = {
    description,
    proxyTarget: env.API_PROXY,
    processes: initialProcesses.map((p) => ({ ...p })),
    logs: [],
    serviceTimings: [],
  };

  let nextLogSeq = 0;

  let lastLogKey: string | null = null;
  const listeners: Array<() => void> = [];

  let mounted = true;
  const stopListeners = () => {
    mounted = false;
    listeners.length = 0;
  };

  const setState = (mutate: () => void) => {
    if (!mounted) return;
    mutate();
    for (const listener of listeners) listener();
  };

  const handle: DevRendererHandle = {
    updateProcess: (name, status, message) =>
      setState(() => {
        state.processes = state.processes.map((p) =>
          p.name === name ? { ...p, status, message } : p,
        );
      }),
    addLog: (source, line, isError = false) =>
      setState(() => {
        const nextKey = `${source}:${isError ? "1" : "0"}:${line}`;
        if (nextKey === lastLogKey) return;
        lastLogKey = nextKey;
        state.logs = [...state.logs, { source, line, isError, seq: nextLogSeq++ }];
        if (state.logs.length > 100) state.logs = state.logs.slice(-100);
      }),
    setServiceTimings: (timings) =>
      setState(() => {
        state.serviceTimings = timings;
      }),
    unmount: () => {
      stopListeners();
    },
  };

  if (!isInteractive) {
    let readyPrinted = false;
    let printedLogSeq = -1;
    const printedRows = new Map<string, string>();

    const rowKey = (row: MergedProcess): string => `${row.status}:${row.ui?.port ?? ""}`;

    const printHeader = () => {
      const rows = mergePluginUiRows(state.processes);
      const widths = getColumnWidths(rows);
      const lines = ["", ...renderBanner(description)];
      if (state.proxyTarget) {
        lines.push(renderProxyLine(state.proxyTarget));
      }
      lines.push("");
      for (const section of sectionProcesses(rows)) {
        lines.push(`  ${chalk.bold(colors.cyan(section.title))}`);
        for (const proc of section.processes) {
          lines.push(renderProcessRow(proc, widths.name, widths.source));
          printedRows.set(proc.name, rowKey(proc));
        }
      }
      lines.push("");
      output.write(`${lines.join("\n")}\n`);
    };

    const printChanges = () => {
      const rows = mergePluginUiRows(state.processes);
      const widths = getColumnWidths(rows);
      for (const row of rows) {
        if (printedRows.get(row.name) !== rowKey(row)) {
          printedRows.set(row.name, rowKey(row));
          output.write(`${renderProcessRow(row, widths.name, widths.source)}\n`);
        }
      }
      const ready = rows.length > 0 && rows.every((p) => p.status === "ready");
      if (ready && !readyPrinted) {
        readyPrinted = true;
        const block = renderReadyBlock(getHostPort(state.processes));
        if (state.serviceTimings && state.serviceTimings.length > 0) {
          block.push(...formatTimingLines(state.serviceTimings, { total: false }));
        }
        output.write(`\n${block.join("\n")}\n\n`);
      }
      for (const log of state.logs) {
        if (log.seq <= printedLogSeq) continue;
        output.write(`${renderLogLine(log)}\n`);
        printedLogSeq = log.seq;
      }
    };

    printHeader();
    listeners.push(printChanges);

    return handle;
  }

  output.write("\x1b[?1049h\x1b[?25l");

  const ttyOutput = output as DevRendererOutput & {
    rows?: number;
    columns?: number;
    on?: (event: string, listener: (...args: unknown[]) => void) => unknown;
    removeListener?: (event: string, listener: (...args: unknown[]) => void) => unknown;
  };

  const viewportRows = (): number => Math.max(4, ttyOutput.rows ?? 24);
  const viewportCols = (): number => Math.max(20, ttyOutput.columns ?? 80);

  const repaint = () => {
    const maxRows = viewportRows() - 1;
    const lines = renderDevLines(state).slice(0, maxRows);
    const cols = viewportCols();
    const frame = lines.map((line) => `${clipLine(line, cols)}\x1b[K`).join("\n");
    output.write(`\x1b[H${frame}\x1b[J`);
  };

  repaint();

  listeners.push(repaint);

  const onResize = () => repaint();
  ttyOutput.on?.("resize", onResize);

  const stdin = stdinSource;
  const rawCapable = stdin as DevRendererInput & { setRawMode?: (mode: boolean) => void };

  let quitCount = 0;
  const onKey = (...args: unknown[]) => {
    const data = args[0] as Buffer;
    const key = data.toString();
    if (key === "l") {
      void Promise.resolve(onExportLogs?.());
      return;
    }
    if (key === "q" || key === "\x03") {
      quitCount++;
      if (quitCount > 1) {
        void Promise.resolve(options?.onForceExit?.());
        return;
      }
      void Promise.resolve(onExit?.());
    }
  };

  let rawModeOn = false;
  try {
    rawCapable.setRawMode?.(true);
    // Bun's TTY stdin never enters flowing mode from a bare `data` listener
    // attach, so q/Ctrl-C bytes would never arrive while ISIG is off — the
    // session would be unquittable from its own terminal. resume() starts the
    // stream (a no-op if already flowing).
    rawCapable.resume?.();
    rawModeOn = true;
  } catch {
    // raw mode unavailable: key handling is inert; shutdown stays reachable via SIGTERM and bos kill
  }
  rawCapable.on("data", onKey);
  if (rawModeOn) {
    // Machine-readable pin for regression harnesses: raw mode is on and the
    // key handler is attached, so typed bytes now reach the key path — no
    // ISIG race for senders waiting on the alt-screen mount alone.
    output.write("\x1b]bos;ready\x07");
  }

  let restored = false;
  handle.unmount = () => {
    stopListeners();
    if (restored) return;
    restored = true;
    rawCapable.removeListener("data", onKey);
    ttyOutput.removeListener?.("resize", onResize);
    rawCapable.setRawMode?.(false);
    rawCapable.pause?.();
    output.write("\x1b[?25h\x1b[?1049l");
  };

  return handle;
}

export const DevRendererCliLive = Layer.succeed(DevRenderer, {
  create: createDevRenderer,
});
