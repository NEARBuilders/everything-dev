import { describe, expect, it } from "vitest";
import { createHeadScriptInjector } from "../../src/services/head-injector";

const MARKUP = `<script nonce="abc">report();</script>`;

const pipeChunks = async (chunks: string[]): Promise<string> => {
  const stream = createHeadScriptInjector(MARKUP);
  const writer = stream.writable.getWriter();
  const reader = stream.readable.getReader();
  const decoder = new TextDecoder();
  let out = "";
  const writeAll = (async () => {
    for (const chunk of chunks) {
      await writer.write(new TextEncoder().encode(chunk));
    }
    await writer.close();
  })();
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    out += decoder.decode(value, { stream: true });
  }
  await writeAll;
  return out;
};

describe("createHeadScriptInjector", () => {
  it("splices the markup right after the first head open tag", async () => {
    const out = await pipeChunks([
      '<!DOCTYPE html><html><head><meta charset="utf-8" />',
      "<body></body></html>",
    ]);
    expect(out).toBe(
      `<!DOCTYPE html><html><head>${MARKUP}<meta charset="utf-8" /><body></body></html>`,
    );
  });

  it("injects once when the head tag is split across chunks", async () => {
    const out = await pipeChunks(["<!DOCTYPE html><html><he", "ad></head></html>"]);
    expect(out).toBe(`<!DOCTYPE html><html><head>${MARKUP}</head></html>`);
  });

  it("passes a non-HTML payload through untouched", async () => {
    const payload = JSON.stringify({ ok: true, data: "x".repeat(9000) });
    expect(await pipeChunks([payload])).toBe(payload);
  });

  it("flushes a document that ends before the give-up bound without a head tag", async () => {
    const payload = "<html><body>tiny</body></html>";
    expect(await pipeChunks([payload])).toBe(payload);
  });
});
