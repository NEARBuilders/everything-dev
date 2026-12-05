import { type ClientRequest, request as httpRequest } from "node:http";
import { Effect, type Scope } from "effect";
import type { RuntimeConfig } from "../../types";
import type { LogPipeline } from "./logs";
import type { AppOrchestrator, ServiceDescriptor } from "./service-descriptor";

const DEFAULT_BACKLOG = 5;
const DEFAULT_RECONNECT_MS = 2_000;
const DEFAULT_HEARTBEAT_MS = 30_000;

export interface BrowserErrorReport {
  url: string;
  message: string;
  count?: number;
}

export const formatBrowserErrorLine = (report: BrowserErrorReport): string => {
  let pathname = report.url;
  try {
    pathname = new URL(report.url).pathname || "/";
  } catch {}
  const count = report.count && report.count > 1 ? ` (x${report.count})` : "";
  return `[browser] ${pathname}: ${report.message}${count}`;
};

export interface BrowserErrorFeed {
  stop: () => void;
}

export interface BrowserErrorFeedOptions {
  port: number;
  onLine: (line: string, level: "error" | "warn") => void;
  backlog?: number;
  reconnectDelayMs?: number;
  heartbeatTimeoutMs?: number;
}

interface SseFrame {
  event: string;
  data: string;
}

const parseFrame = (frame: SseFrame): { report: BrowserErrorReport } | "ready" | null => {
  if (frame.event === "composition-events-ready") return "ready";
  if (frame.event !== "composition-event") return null;
  try {
    const parsed = JSON.parse(frame.data) as {
      type?: string;
      subject?: string;
      detail?: string;
      devError?: BrowserErrorReport;
    };
    if (parsed.type !== "dev-error") return null;
    return {
      report: parsed.devError ?? {
        url: parsed.subject ?? "",
        message: parsed.detail ?? "",
      },
    };
  } catch {
    return null;
  }
};

export function startBrowserErrorFeed(options: BrowserErrorFeedOptions): BrowserErrorFeed {
  const backlog = options.backlog ?? DEFAULT_BACKLOG;
  const reconnectDelayMs = options.reconnectDelayMs ?? DEFAULT_RECONNECT_MS;
  const heartbeatTimeoutMs = options.heartbeatTimeoutMs ?? DEFAULT_HEARTBEAT_MS;
  let stopped = false;
  let lastEventId: number | null = null;
  let request: ClientRequest | null = null;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let heartbeatTimer: ReturnType<typeof setTimeout> | null = null;
  let warnedDisconnect = false;
  let everLive = false;

  const clearHeartbeat = () => {
    if (heartbeatTimer !== null) {
      clearTimeout(heartbeatTimer);
      heartbeatTimer = null;
    }
  };

  const armHeartbeat = () => {
    clearHeartbeat();
    heartbeatTimer = setTimeout(() => {
      request?.destroy(new Error("composition-events heartbeat timeout"));
    }, heartbeatTimeoutMs);
    heartbeatTimer.unref?.();
  };

  const scheduleReconnect = () => {
    clearHeartbeat();
    if (stopped) return;
    if (reconnectTimer !== null) return;
    if (everLive && !warnedDisconnect) {
      warnedDisconnect = true;
      options.onLine("[browser] error feed disconnected — retrying", "warn");
    }
    reconnectTimer = setTimeout(connect, reconnectDelayMs);
    reconnectTimer.unref?.();
  };

  const connect = () => {
    if (stopped) return;
    if (reconnectTimer !== null) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    const req = httpRequest(
      {
        host: "127.0.0.1",
        port: options.port,
        path: "/composition-events",
        headers: {
          accept: "text/event-stream",
          ...(lastEventId !== null ? { "last-event-id": String(lastEventId) } : {}),
        },
      },
      (res) => {
        if (res.statusCode !== 200) {
          res.resume();
          scheduleReconnect();
          return;
        }
        res.setEncoding("utf8");
        let carry = "";
        let event = "";
        let data = "";
        let live = false;
        let replayed: string[] = [];
        const dispatch = () => {
          if (!event && !data) return;
          const parsed = parseFrame({ event, data });
          event = "";
          data = "";
          if (parsed === "ready") {
            live = true;
            everLive = true;
            const tail = replayed.slice(-backlog);
            replayed = [];
            for (const line of tail) options.onLine(line, "error");
            return;
          }
          if (!parsed) return;
          const line = formatBrowserErrorLine(parsed.report);
          if (live) options.onLine(line, "error");
          else replayed.push(line);
        };
        res.on("data", (chunk: string) => {
          armHeartbeat();
          const lines = (carry + chunk).split("\n");
          carry = lines.pop() ?? "";
          for (const rawLine of lines) {
            const line = rawLine.replace(/\r$/, "");
            if (line === "") {
              dispatch();
              continue;
            }
            if (line.startsWith(":")) continue;
            const colon = line.indexOf(":");
            const field = colon === -1 ? line : line.slice(0, colon);
            const value = colon === -1 ? "" : line.slice(colon + 1).replace(/^ /, "");
            if (field === "event") event = value;
            else if (field === "data") data = data ? `${data}\n${value}` : value;
            else if (field === "id") {
              const parsedId = Number.parseInt(value, 10);
              if (Number.isFinite(parsedId)) lastEventId = parsedId;
            }
          }
        });
        res.on("end", () => scheduleReconnect());
        res.on("close", () => {
          if (!res.complete) scheduleReconnect();
        });
        res.on("error", () => scheduleReconnect());
      },
    );
    req.on("error", () => scheduleReconnect());
    request = req;
    req.end();
  };

  connect();

  return {
    stop: () => {
      stopped = true;
      clearHeartbeat();
      if (reconnectTimer !== null) clearTimeout(reconnectTimer);
      request?.destroy();
      request = null;
    },
  };
}

export const attachBrowserErrorFeed = (input: {
  services: Map<string, ServiceDescriptor>;
  runtimeConfig: RuntimeConfig;
  orchestrator: AppOrchestrator;
  pipeline: LogPipeline;
}): Effect.Effect<void, never, Scope.Scope> =>
  Effect.acquireRelease(
    Effect.sync(() => {
      if (input.runtimeConfig.env !== "development") return null;
      const host = input.services.get("host");
      if (!host || host.source !== "local") return null;
      const port = input.orchestrator.port ?? host.port ?? host.defaultPort;
      if (!port) return null;
      return startBrowserErrorFeed({
        port,
        onLine: (line, level) => {
          input.pipeline.ingest({ source: "dev", line, level });
          input.pipeline.flushSource("dev");
        },
      });
    }),
    (feed) => Effect.sync(() => feed?.stop()),
  ).pipe(Effect.asVoid);
