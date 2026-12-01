import { ftruncateSync, openSync, writeSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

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
