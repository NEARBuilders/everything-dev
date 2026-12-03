import { execFileSync } from "node:child_process";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Effect } from "effect";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  BOOT_PORTS_ALT,
  type BootEvidence,
  bootChild,
  buildChild,
  type GateReport,
  gateError,
  installChild,
  linkLocalFramework,
  runLane,
  scaffoldChild,
  typegenChild,
} from "../helpers/child-fixture";

const pendingCleanup: string[] = [];
afterAll(() => {
  if (process.env.BOS_KEEP_INIT_CHILD === "1") return;
  while (pendingCleanup.length > 0) {
    rmSync(pendingCleanup.pop()!, { recursive: true, force: true });
  }
}, 120_000);

const MARKER = "provider-replacement: this ui is the active provider";

const GATES = ["scaffold", "framework-links", "install", "types", "replace", "build", "boot"];

const providerEvidence = {
  distHasMarker: false,
};

describe("provider replacement — a child ui is the active provider (verdict 077 known gap)", () => {
  let reports: GateReport[] = [];
  let booted: BootEvidence | undefined;

  beforeAll(async () => {
    let child!: Scaffolded;
    let evidence: BootEvidence | undefined;
    reports = await Effect.runPromise(
      Effect.scoped(
        runLane([
          {
            gate: "scaffold",
            effect: Effect.gen(function* () {
              child = yield* scaffoldChild({ level: "advanced", composition: "full" });
              pendingCleanup.push(child.dir);
            }),
          },
          {
            gate: "framework-links",
            effect: Effect.gen(function* () {
              yield* linkLocalFramework(child);
            }),
          },
          {
            gate: "install",
            effect: Effect.gen(function* () {
              child = yield* installChild(child);
            }),
          },
          {
            gate: "types",
            effect: Effect.gen(function* () {
              yield* typegenChild(child);
            }),
          },
          {
            gate: "replace",
            effect: Effect.try({
              try: () => {
                const indexPath = join(child.dir, "ui", "src", "routes", "_public", "index.tsx");
                const source = readFileSync(indexPath, "utf8");
                const next = source.replace(
                  'const HEADLINE = "Everything is a starting point.";',
                  `const HEADLINE = ${JSON.stringify(MARKER)};`,
                );
                if (next === source) {
                  throw new Error(
                    `the index headline was not found in ${indexPath} — the scaffold template drifted`,
                  );
                }
                writeFileSync(indexPath, next);
              },
              catch: gateError("replace", "edit the scaffolded landing headline"),
            }),
          },
          {
            gate: "build",
            effect: Effect.gen(function* () {
              yield* buildChild(child);
            }),
          },
          {
            gate: "provider-bundle",
            effect: Effect.sync(() => {
              const jsDir = join(child.dir, "ui", "dist", "static", "js");
              const hits = execFileSync("grep", ["-rl", MARKER, jsDir], {
                encoding: "utf8",
              }).trim();
              providerEvidence.distHasMarker = hits.length > 0;
            }),
          },
          {
            gate: "boot",
            effect: Effect.gen(function* () {
              evidence = yield* bootChild(child, BOOT_PORTS_ALT);
            }),
          },
        ]),
      ),
    );
    booted = evidence;
  }, 1_800_000);

  it.each(GATES)("gate %s", (gate: string) => {
    const report = reports.find((entry) => entry.gate === gate);
    expect(report, `gate ${gate} never reported — the lane stalled`).toBeDefined();
    expect(report?.ok, report?.detail ?? `gate ${gate} failed`).toBe(true);
  });

  it("the replacement edit compiles into the provider's serving bundle", () => {
    expect(providerEvidence.distHasMarker).toBe(true);
  });

  it("boots healthy with the replaced provider and quits cleanly", () => {
    expect(booted?.uiStatus).toBe(200);
    expect(booted?.quitCleanly).toBe(true);
  });
});
