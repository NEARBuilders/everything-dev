---
"everything-dev": patch
---

PGlite data dirs now take a cross-process lockfile: a second process opening a held dir fails loud — with the holder's pid, host and acquisition time — instead of corrupting it (the corruption path upstream pglite leaves open, electric-sql/pglite#1106). Stale locks left by dead processes are stolen automatically on take.
