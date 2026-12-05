import { type AddressInfo, createServer, type Server } from "node:http";
import { describe, expect, it, vi } from "vitest";
import {
  type BrowserErrorFeed,
  formatBrowserErrorLine,
  startBrowserErrorFeed,
} from "../../src/services/dev/browser-errors";

const listen = (
  handler: (
    req: import("node:http").IncomingMessage,
    res: import("node:http").ServerResponse,
    index: number,
  ) => void,
): Promise<{ server: Server; port: number }> =>
  new Promise((resolve, reject) => {
    let index = 0;
    const server = createServer((req, res) => {
      index += 1;
      handler(req, res, index);
    });
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      resolve({ server, port: (server.address() as AddressInfo).port });
    });
  });

const sseHead = (res: import("node:http").ServerResponse): void => {
  res.writeHead(200, {
    "content-type": "text/event-stream",
    "cache-control": "no-cache",
    connection: "keep-alive",
  });
};

const devErrorEvent = (id: number, message: string, count?: number): string =>
  `event: composition-event\nid: ${id}\ndata: ${JSON.stringify({
    id,
    type: "dev-error",
    subject: "http://localhost:3000/counter",
    detail: message,
    devError: { url: "http://localhost:3000/counter", message, source: "error", count },
  })}\n\n`;

describe("formatBrowserErrorLine", () => {
  it("renders the [browser] unit label with the url path and message", () => {
    expect(
      formatBrowserErrorLine({
        url: "http://localhost:3000/counter?x=1",
        message: "TypeError: nope",
      }),
    ).toBe("[browser] /counter: TypeError: nope");
  });

  it("carries the repeat count and falls back to the raw url when it is not a URL", () => {
    expect(
      formatBrowserErrorLine({ url: "http://localhost:3000/", message: "boom", count: 3 }),
    ).toBe("[browser] /: boom (x3)");
    expect(formatBrowserErrorLine({ url: "not-a-url", message: "boom" })).toBe(
      "[browser] not-a-url: boom",
    );
  });
});

describe("startBrowserErrorFeed", () => {
  it("renders live dev-error events into the pipeline and ignores other event kinds", async () => {
    const { server, port } = await listen((_req, res, index) => {
      if (index > 1) {
        res.destroy();
        return;
      }
      sseHead(res);
      res.write(
        `event: composition-events-ready\ndata: 0\n\n` +
          `event: composition-event\nid: 1\ndata: ${JSON.stringify({
            type: "join",
            subject: "generation 1",
            detail: "2 remote(s)",
          })}\n\n` +
          devErrorEvent(2, "TypeError: dispatcher.getOwner is not a function"),
      );
    });
    const lines: Array<{ line: string; level: string }> = [];
    const feed = startBrowserErrorFeed({
      port,
      onLine: (line, level) => lines.push({ line, level }),
    });
    await vi.waitFor(() => {
      expect(lines).toEqual([
        {
          line: "[browser] /counter: TypeError: dispatcher.getOwner is not a function",
          level: "error",
        },
      ]);
    });
    feed.stop();
    server.close();
  }, 10_000);

  it("caps the rendered replay backlog to the most recent events", async () => {
    const { server, port } = await listen((_req, res, index) => {
      if (index > 1) {
        res.destroy();
        return;
      }
      sseHead(res);
      let text = "";
      for (let id = 1; id <= 8; id += 1) text += devErrorEvent(id, `error ${id}`);
      res.write(`${text}event: composition-events-ready\ndata: 8\n\n`);
    });
    const lines: string[] = [];
    const feed = startBrowserErrorFeed({ port, onLine: (line) => lines.push(line), backlog: 3 });
    await vi.waitFor(() => {
      expect(lines).toEqual([
        "[browser] /counter: error 6",
        "[browser] /counter: error 7",
        "[browser] /counter: error 8",
      ]);
    });
    feed.stop();
    server.close();
  }, 10_000);

  it("reconnects after a connection drop without failing the feed", async () => {
    let closed = false;
    const { server, port } = await listen((_req, res, index) => {
      if (index === 1) {
        sseHead(res);
        res.write(`event: composition-events-ready\ndata: 0\n\n`);
        res.destroy();
        return;
      }
      sseHead(res);
      res.write(
        `event: composition-events-ready\ndata: 9\n\n${devErrorEvent(10, "after reconnect")}`,
      );
      closed = true;
    });
    const lines: string[] = [];
    const feed = startBrowserErrorFeed({
      port,
      onLine: (line, level) => {
        if (!line.includes("disconnected")) lines.push(line);
        expect(level).toBeDefined();
      },
      reconnectDelayMs: 50,
      heartbeatTimeoutMs: 5_000,
    });
    await vi.waitFor(() => {
      expect(closed).toBe(true);
      expect(lines).toContain("[browser] /counter: after reconnect");
    });
    feed.stop();
    server.close();
  }, 10_000);

  it("stop() tears the feed down cleanly", async () => {
    const { server, port } = await listen((_req, res, index) => {
      if (index > 1) {
        res.destroy();
        return;
      }
      sseHead(res);
    });
    const feed: BrowserErrorFeed = startBrowserErrorFeed({ port, onLine: () => {} });
    feed.stop();
    feed.stop();
    server.close();
  });
});
