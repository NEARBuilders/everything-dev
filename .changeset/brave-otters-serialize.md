---
"everything-dev": patch
---

The pid registry (pids.json) serializes its read-modify-write mutations on an exclusive kernel flock: concurrent `bos dev` sessions no longer drop each other's registry entries (a lost entry is an orphaned process tree no tool can find or kill), and the shared temporary write path can no longer interleave between writers. The registry lock waits ~250ms under contention and then degrades to an unlocked write with a warning, so a stuck lock never wedges `bos`.
