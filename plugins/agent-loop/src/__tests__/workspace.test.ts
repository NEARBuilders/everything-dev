import { execSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as Effect from "effect/Effect";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dockerWorkspaceProvider } from "../workspace";

let dockerUp = false;
let rootDir = "";

beforeAll(() => {
  try {
    execSync("docker info --format ok", { stdio: "pipe", timeout: 10_000 });
    dockerUp = true;
    rootDir = mkdtempSync(join(tmpdir(), "agent-loop-ws-"));
  } catch {
    dockerUp = false;
  }
});

afterAll(() => {
  if (rootDir !== "") rmSync(rootDir, { recursive: true, force: true });
});

describe.skipIf(!dockerUp)("docker workspace provider", () => {
  it("provisions, execs, reads, writes, rejects escapes, and disposes", async () => {
    const provider = dockerWorkspaceProvider({ rootDir });
    const run = async <A>(effect: Effect.Effect<A, unknown>) => {
      const exit = await Effect.runPromiseExit(effect);
      if (exit._tag === "Failure") throw new Error(String(exit.cause).slice(0, 300));
      return exit.value;
    };

    const handle = await run(provider.provision({ sessionId: "test-ws-1" }));

    const exec = await run(handle.exec("echo hello-from-workspace"));
    expect(exec.exitCode).toBe(0);
    expect(exec.stdout).toContain("hello-from-workspace");

    await run(handle.write("notes/hello.txt", "written from the host side"));
    const read = await run(handle.read("notes/hello.txt"));
    expect(read).toBe("written from the host side");

    const escaped = await Effect.runPromiseExit(handle.read("../outside.txt"));
    expect(escaped._tag).toBe("Failure");

    const missing = await run(handle.exec("node -e 'process.exit(3)'"));
    expect(missing.exitCode).toBe(3);

    await run(handle.dispose());
    const gone = await run(handle.exec("echo still-alive"));
    expect(gone.exitCode).not.toBe(0);
  }, 120_000);
});
