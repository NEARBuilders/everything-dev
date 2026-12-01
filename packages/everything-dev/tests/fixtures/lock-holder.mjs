import { ftruncateSync, openSync, writeSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

// usage: node lock-holder.mjs <data-dir> <lock-file-name>
// Takes the cross-process lock on <data-dir>/<lock-file-name> and holds it
// until killed — a real second flock holder for the parent's refusal and
// kernel-release-on-death assertions. Writes the same diagnostics record
// the real take does.
const require2 = createRequire(import.meta.url);
const FDLock = require2("fd-lock");

const dataDir = process.argv[2];
const lockFileName = process.argv[3] || ".pglite-lock";
if (!dataDir) {
  console.error("usage: node lock-holder.mjs <data-dir> <lock-file-name>");
  process.exit(1);
}

const fd = openSync(join(dataDir, lockFileName), "a+");
const lock = new FDLock(fd);
await lock.ready();
ftruncateSync(fd);
writeSync(
  fd,
  `${JSON.stringify({
    pid: process.pid,
    token: "holder-fixture",
    host: "fixture-host",
    acquiredAt: new Date().toISOString(),
  })}\n`,
);
console.log(`held ${process.pid}`);
setInterval(() => {}, 1000);
