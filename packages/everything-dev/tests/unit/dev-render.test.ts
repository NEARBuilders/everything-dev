import { EventEmitter } from "node:events";
import chalk from "chalk";
import { describe, expect, it, vi } from "vitest";
import {
  clipLine,
  createDevRenderer,
  type DevProcessState,
  displayWidth,
  renderDevState,
} from "../../src/cli/render/dev-render";

import { stripAnsi } from "../../src/services/dev/logs";

const proc = (
  name: string,
  status: DevProcessState["status"],
  port = 0,
  source?: string,
): DevProcessState => ({ name, status, port, source });

const baseState = {
  description: "dev session",
  processes: [
    proc("plugin:apps", "ready", 3010, "local"),
    proc("host", "ready", 3000),
    proc("api", "starting", 3001),
    proc("ui", "pending", 3003),
  ],
  logs: [],
};

describe("renderDevState", () => {
  it("renders the boxed banner with the uppercased description", () => {
    const out = stripAnsi(renderDevState(baseState));
    expect(out).toContain("┌");
    expect(out).toContain("└");
    expect(out).toContain("DEV SESSION");
  });

  it("groups plugins under PLUGINS and core services under SERVICES", () => {
    const out = stripAnsi(renderDevState(baseState));
    const pluginsIdx = out.indexOf("PLUGINS");
    const servicesIdx = out.indexOf("SERVICES");
    expect(pluginsIdx).toBeGreaterThanOrEqual(0);
    expect(servicesIdx).toBeGreaterThan(pluginsIdx);
    expect(out).toContain("APPS");
    expect(out).toContain("HOST");
    const appsPos = out.indexOf("APPS");
    const hostPos = out.indexOf("HOST");
    expect(appsPos).toBeGreaterThan(pluginsIdx);
    expect(hostPos).toBeGreaterThan(servicesIdx);
  });

  it("shows APP READY with the host port only when every process is ready", () => {
    const notReady = stripAnsi(renderDevState(baseState));
    expect(notReady).not.toContain("APP READY");
    expect(notReady).toContain("2/4 ready");

    const allReady = stripAnsi(
      renderDevState({
        ...baseState,
        processes: baseState.processes.map((p) => ({ ...p, status: "ready" as const })),
      }),
    );
    expect(allReady).toContain("APP READY");
    expect(allReady).toContain("http://localhost:3000");
    expect(allReady).toContain("All 4 services running");
  });

  it("renders the API PROXY line when configured", () => {
    const out = stripAnsi(
      renderDevState({
        ...baseState,
        proxyTarget: "https://gw.example.com/api",
      }),
    );
    expect(out).toContain("API PROXY");
    expect(out).toContain("gw.example.com");
  });

  it("truncates long proxy targets", () => {
    const out = stripAnsi(
      renderDevState({
        ...baseState,
        proxyTarget: "https://an-extremely-long-proxy-hostname.example.com/api",
      }),
    );
    expect(out).toContain("…");
  });

  it("renders only the last 12 log lines", () => {
    const logs = Array.from({ length: 20 }, (_, i) => ({
      source: "api",
      line: `log line ${i + 1}`,
      isError: false,
    }));
    const out = stripAnsi(renderDevState({ ...baseState, logs }));
    expect(out).not.toContain("log line 8");
    expect(out).toContain("log line 9");
    expect(out).toContain("log line 20");
  });

  it("always renders the key hints", () => {
    const out = stripAnsi(renderDevState(baseState));
    expect(out).toContain("q quit");
    expect(out).toContain("l logs");
  });

  it("marks error log lines", () => {
    const prevLevel = chalk.level;
    chalk.level = 3;
    try {
      const out = renderDevState({
        ...baseState,
        logs: [{ source: "api", line: "boom", isError: true }],
      });
      expect(out).toContain("boom");
      expect(out).toContain("\x1b[38;2;255;51;102m");
    } finally {
      chalk.level = prevLevel;
    }
  });

  it("shows failed status for error processes", () => {
    const out = stripAnsi(
      renderDevState({
        ...baseState,
        processes: [proc("host", "error", 3000)],
      }),
    );
    expect(out).toContain("failed");
  });

  it("merges plugin-ui companion rows into the parent plugin row", () => {
    const out = stripAnsi(
      renderDevState({
        ...baseState,
        processes: [...baseState.processes, proc("plugin-ui:apps", "ready", 3011, "local")],
      }),
    );
    expect(out).toContain("ui :3011");
    expect(out).not.toContain("PLUGIN-UI");
    expect(out.match(/APPS/g)?.length).toBe(1);
  });

  it("merges plugin-ui:auth into the auth app-slot row", () => {
    const out = stripAnsi(
      renderDevState({
        description: "dev session",
        processes: [
          proc("auth", "ready", 3002, "local"),
          proc("plugin-ui:auth", "ready", 3011, "local"),
          proc("host", "ready", 3000),
          proc("api", "ready", 3001),
          proc("ui", "ready", 3003),
        ],
        logs: [],
      }),
    );
    expect(out).toContain("AUTH");
    expect(out).toContain("ui :3011");
    const authIdx = out.indexOf("AUTH");
    const pluginsIdx = out.indexOf("PLUGINS");
    const servicesIdx = out.indexOf("SERVICES");
    expect(authIdx).toBeGreaterThan(pluginsIdx);
    expect(authIdx).toBeLessThan(servicesIdx);
  });

  it("annotates folder-form ui ports (uiPort, no companion service) on the plugin row", () => {
    const out = stripAnsi(
      renderDevState({
        description: "dev session",
        processes: [
          proc("auth", "ready", 3002, "local"),
          proc("host", "ready", 3000),
          proc("api", "ready", 3001),
          proc("ui", "ready", 3003),
        ].map((p) => (p.name === "auth" ? { ...p, uiPort: 3011 } : p)),
        logs: [],
      }),
    );
    expect(out).toContain("ui :3011");
    expect(out).not.toContain("PLUGIN-UI");
    expect(out.match(/AUTH/g)?.length).toBe(1);
  });

  it("shows only host, api, ui in SERVICES", () => {
    const out = stripAnsi(
      renderDevState({
        description: "dev session",
        processes: [
          proc("auth", "ready", 3002, "local"),
          proc("plugin:votes", "ready", 3012, "local"),
          proc("host", "ready", 3000),
          proc("api", "ready", 3001),
          proc("ui", "ready", 3003),
        ],
        logs: [],
      }),
    );
    const servicesIdx = out.indexOf("SERVICES");
    const tail = out.slice(servicesIdx);
    expect(tail).toContain("HOST");
    expect(tail).toContain("API");
    expect(tail).toContain("UI");
    expect(tail).not.toContain("AUTH");
    expect(tail).not.toContain("VOTES");
  });

  it("counts a merged plugin row as ready only when its ui is ready too", () => {
    const out = stripAnsi(
      renderDevState({
        description: "dev session",
        processes: [
          proc("plugin:apps", "ready", 3010, "local"),
          proc("plugin-ui:apps", "starting", 3011, "local"),
          proc("host", "ready", 3000),
        ],
        logs: [],
      }),
    );
    expect(out).not.toContain("All 2 services running");
    expect(out).toContain("1/2 ready");
  });

  it("shows a failed ui as a failed merged row", () => {
    const out = stripAnsi(
      renderDevState({
        description: "dev session",
        processes: [
          proc("plugin:apps", "ready", 3010, "local"),
          proc("plugin-ui:apps", "error", 3011, "local"),
          proc("host", "ready", 3000),
        ],
        logs: [],
      }),
    );
    expect(out).toContain("failed");
  });
});

describe("createDevRenderer (non-TTY incremental)", () => {
  const makeRenderer = () => {
    const chunks: string[] = [];
    const output = { write: (s: string) => chunks.push(s) };
    const renderer = createDevRenderer(
      baseState.processes,
      "dev session",
      {},
      undefined,
      undefined,
      {
        output,
        interactive: false,
      },
    );
    return { renderer, chunks, text: () => stripAnsi(chunks.join("")) };
  };

  it("prints the header once, then process rows incrementally", () => {
    const { renderer, text } = makeRenderer();
    expect(text()).toContain("DEV SESSION");
    expect(text()).toContain("HOST");
    const before = text();
    renderer.updateProcess("api", "ready");
    expect(text()).toContain("running");
    expect(text().length).toBeGreaterThan(before.length);
  });

  it("prints log lines as they arrive and dedupes repeats", () => {
    const { renderer, chunks, text } = makeRenderer();
    renderer.addLog("api", "ready in 412 ms", false);
    const count = chunks.length;
    renderer.addLog("api", "ready in 412 ms", false);
    expect(chunks.length).toBe(count);
    expect(text()).toContain("ready in 412 ms");
  });

  it("keeps printing logs past the 100-event cap (seq-based, no freeze)", () => {
    const { renderer, text } = makeRenderer();
    for (let i = 1; i <= 150; i++) {
      renderer.addLog("api", `log line ${i}`, false);
    }
    expect(text()).toContain("log line 150");
    expect(text()).toContain("log line 101");
    expect(text()).toContain("log line 100");
  });

  it("prints the all-ready block exactly once", () => {
    const { renderer, text } = makeRenderer();
    for (const p of baseState.processes) {
      renderer.updateProcess(p.name, "ready");
    }
    expect(text().match(/APP READY/g)?.length).toBe(1);
  });

  it("unmount is a no-op without output changes", () => {
    const { renderer, text } = makeRenderer();
    renderer.unmount();
    expect(text()).toContain("DEV SESSION");
  });
});

describe("createDevRenderer (TTY alt-screen)", () => {
  const makeTty = () => {
    const chunks: string[] = [];
    const output = { write: (s: string) => chunks.push(s), isTTY: true, rows: 30, columns: 100 };
    const stdin = new EventEmitter() as EventEmitter & {
      setRawMode: (mode: boolean) => void;
      isTTY: boolean;
      unref?: () => void;
    };
    stdin.isTTY = true;
    stdin.setRawMode = vi.fn();
    return { stdin, chunks, output };
  };

  it("enters alt-screen, hides cursor, and repaints on state change without clearing the screen", () => {
    const { stdin, chunks, output } = makeTty();
    const renderer = createDevRenderer(
      baseState.processes,
      "dev session",
      {},
      undefined,
      undefined,
      {
        output,
        interactive: true,
        stdin,
      },
    );
    expect(chunks.join("")).toContain("\x1b[?1049h");
    expect(chunks.join("")).toContain("\x1b[?25l");
    expect(chunks.join("")).toContain("DEV SESSION");

    renderer.updateProcess("host", "ready");
    expect(chunks.filter((c) => c.includes("\x1b[H")).length).toBeGreaterThanOrEqual(2);
    expect(chunks.join("")).not.toContain("\x1b[2J");
  });

  it("caps the frame to the viewport height and never uses full-screen clear", () => {
    const { stdin, chunks } = makeTty();
    const rows = 8;
    createDevRenderer(baseState.processes, "dev session", {}, undefined, undefined, {
      output: { write: (s: string) => chunks.push(s), isTTY: true, rows, columns: 80 },
      interactive: true,
      stdin,
    });
    const frame = chunks[chunks.length - 1] ?? "";
    const renderedLines = stripAnsi(frame)
      .split("\n")
      .filter((l) => l.length > 0).length;
    expect(renderedLines).toBeLessThanOrEqual(rows - 1);
    expect(frame).not.toContain("\x1b[2J");
  });

  it("repaints on terminal resize", () => {
    const { stdin, chunks } = makeTty();
    const listeners = new Map<string, (...args: unknown[]) => void>();
    const output = {
      write: (s: string) => chunks.push(s),
      isTTY: true,
      rows: 30,
      columns: 100,
      on: (event: string, listener: (...args: unknown[]) => void) => {
        listeners.set(event, listener);
      },
      removeListener: (event: string) => {
        listeners.delete(event);
      },
    };
    const renderer = createDevRenderer(
      baseState.processes,
      "dev session",
      {},
      undefined,
      undefined,
      {
        output,
        interactive: true,
        stdin,
      },
    );
    const repaintsBefore = chunks.length;
    listeners.get("resize")?.();
    expect(chunks.length).toBeGreaterThan(repaintsBefore);

    renderer.unmount();
    expect(listeners.has("resize")).toBe(false);
  });

  it("erases to end of line on every repaint so shrinking rows leave no residue", () => {
    const { stdin, chunks } = makeTty();
    const renderer = createDevRenderer(
      baseState.processes,
      "dev session",
      {},
      undefined,
      undefined,
      {
        output: { write: (s: string) => chunks.push(s), isTTY: true },
        interactive: true,
        stdin,
      },
    );

    renderer.updateProcess("host", "ready");
    const frames = chunks.filter((c) => c.startsWith("\x1b[H"));
    expect(frames.length).toBeGreaterThanOrEqual(2);
    for (const frame of frames) {
      const lines = frame.split("\n");
      expect(lines.length).toBeGreaterThan(1);
      for (const line of lines.slice(0, -1)) expect(line.endsWith("\x1b[K")).toBe(true);
    }
    expect(chunks.join("")).not.toContain("\x1b[2J");
  });

  it("stops painting entirely after unmount", () => {
    const { stdin, chunks } = makeTty();
    const renderer = createDevRenderer(
      baseState.processes,
      "dev session",
      {},
      undefined,
      undefined,
      {
        output: { write: (s: string) => chunks.push(s), isTTY: true },
        interactive: true,
        stdin,
      },
    );

    renderer.unmount();
    const writesAfterUnmount = chunks.length;
    renderer.updateProcess("host", "ready");
    renderer.addLog("host", "late log after unmount", true);
    renderer.unmount();
    expect(chunks.length).toBe(writesAfterUnmount);
  });

  it("q triggers exit; unmount restores the terminal and raw mode", () => {
    const { stdin, chunks, output } = makeTty();
    const onExit = vi.fn();
    const renderer = createDevRenderer(baseState.processes, "dev session", {}, onExit, undefined, {
      output,
      interactive: true,
      stdin,
    });

    stdin.emit("data", Buffer.from("q"));
    expect(onExit).toHaveBeenCalledTimes(1);

    renderer.unmount();
    expect(stdin.setRawMode).toHaveBeenLastCalledWith(false);
    expect(chunks.join("")).toContain("\x1b[?25h");
    expect(chunks.join("")).toContain("\x1b[?1049l");
    expect(stdin.listenerCount("data")).toBe(0);
  });

  it("ctrl+c exits like q", () => {
    const { stdin, output } = makeTty();
    const onExit = vi.fn();
    createDevRenderer(baseState.processes, "dev session", {}, onExit, undefined, {
      output,
      interactive: true,
      stdin,
    });
    stdin.emit("data", Buffer.from("\x03"));
    expect(onExit).toHaveBeenCalledTimes(1);
  });

  it("second ctrl+c escalates to force exit instead of being swallowed", () => {
    const { stdin, output } = makeTty();
    const onExit = vi.fn();
    const onForceExit = vi.fn();
    createDevRenderer(baseState.processes, "dev session", {}, onExit, undefined, {
      output,
      interactive: true,
      stdin,
      onForceExit,
    });
    stdin.emit("data", Buffer.from("\x03"));
    stdin.emit("data", Buffer.from("\x03"));
    expect(onExit).toHaveBeenCalledTimes(1);
    expect(onForceExit).toHaveBeenCalledTimes(1);
  });

  it("q after l still quits gracefully — l does not arm the quit escalation", () => {
    const { stdin, output } = makeTty();
    const onExit = vi.fn();
    const onExportLogs = vi.fn();
    const onForceExit = vi.fn();
    createDevRenderer(baseState.processes, "dev session", {}, onExit, onExportLogs, {
      output,
      interactive: true,
      stdin,
      onForceExit,
    });
    stdin.emit("data", Buffer.from("l"));
    stdin.emit("data", Buffer.from("q"));
    expect(onExportLogs).toHaveBeenCalledTimes(1);
    expect(onExit).toHaveBeenCalledTimes(1);
    expect(onForceExit).not.toHaveBeenCalled();
  });

  it("l triggers export", () => {
    const { stdin, output } = makeTty();
    const onExportLogs = vi.fn();
    createDevRenderer(baseState.processes, "dev session", {}, undefined, onExportLogs, {
      output,
      interactive: true,
      stdin,
    });
    stdin.emit("data", Buffer.from("l"));
    expect(onExportLogs).toHaveBeenCalledTimes(1);
  });
});

describe("clipLine", () => {
  it("returns the line unchanged when it fits within cols", () => {
    expect(clipLine("hello world", 20)).toBe("hello world");
  });

  it("truncates a long line and appends ellipsis", () => {
    const longLine = "This is a very long line that should be truncated";
    const clipped = clipLine(longLine, 20);
    expect(clipped).toHaveLength(20);
    expect(clipped.endsWith("…")).toBe(true);
    const visible = stripAnsi(clipped);
    expect(visible.length).toBeLessThanOrEqual(20);
  });

  it("handles ANSI escape sequences correctly", () => {
    const withAnsi = "\x1b[31mHello world\x1b[0m";
    const clipped = clipLine(withAnsi, 10);
    expect(clipped).toContain("…");
  });

  it("clips at the exact column boundary", () => {
    const exactly20 = "12345678901234567890"; // exactly 20 chars
    expect(clipLine(exactly20, 20)).toBe(exactly20);

    const over20 = "123456789012345678901"; // 21 chars
    const clipped = clipLine(over20, 20);
    expect(clipped.endsWith("…")).toBe(true);
  });

  it("ASCII counts one cell per character", () => {
    expect(displayWidth("hello world")).toBe(11);
    expect(clipLine("hello world", 11)).toBe("hello world");
    expect(clipLine("hello world", 10)).toBe("hello wor…");
  });

  it("emoji occupy two cells and never split mid-glyph", () => {
    expect(displayWidth("👍")).toBe(2);
    expect(
      clipLine("👍👍👍", 5),
      "one emoji + ellipsis fits cols=3; cols=2 cannot fit emoji+ellipsis",
    ).toBe("👍👍…");
    expect(clipLine("👍👍👍", 4)).toBe("👍…");
    expect(clipLine("👍", 2)).toBe("👍");
  });

  it("CJK wide glyphs occupy two cells", () => {
    expect(displayWidth("日本語")).toBe(6);
    expect(clipLine("日本語", 7)).toBe("日本語");
    expect(clipLine("日本語", 6)).toBe("日本語");
    expect(
      clipLine("日本語", 5),
      "3 wide glyphs = 6 cells; clip to 5 leaves 2 glyphs + ellipsis",
    ).toBe("日本…");
    expect(clipLine("日本語", 4), "a wide glyph that does not fit is dropped whole").toBe("日…");
  });

  it("combining diacritics take zero cells", () => {
    expect(displayWidth("e\u0301"), "e + combining acute").toBe(1);
    expect(displayWidth("a\u0308b\u0302c")).toBe(3);
    expect(clipLine("e\u0301x\u0302y\u0303z", 4)).toBe("e\u0301x\u0302y\u0303z");
    expect(clipLine("e\u0301x\u0302y\u0303zabcde", 5)).toBe("e\u0301x\u0302y\u0303z…");
  });

  it("mixed ASCII, emoji, and CJK clip by cells with the cols-1 margin", () => {
    const line = "boot 👍 ok 日本 done";
    expect(displayWidth(line)).toBe(20);
    expect(clipLine(line, 20)).toBe(line);
    const clipped = clipLine(line, 10);
    expect(displayWidth(clipped)).toBe(10);
    expect(clipped.endsWith("…")).toBe(true);
  });

  it("variation selectors and ZWJ do not add cells", () => {
    expect(displayWidth("⚠️"), "warning sign + VS16").toBe(2);
    expect(displayWidth("👍\u200d👍"), "ZWJ sequence").toBe(4);
  });
});
