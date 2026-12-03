---
"everything-dev": minor
---

`bos check` — every local gate in one pass: install (package-surface drift, the `bos install --check` render probe), lock (bos.lock.json vs the resolved composition), manifest (release compat floor + strict-singleton pins), mf (federation compat + the per-consumer facade capability gates). One report, exit 1 on any red. Serving parity stays `bos compose status`; served-byte drift stays `bos verify`.
