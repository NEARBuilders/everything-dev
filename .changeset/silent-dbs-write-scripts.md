---
"everything-dev": patch
---

Fix the scaffolded `db:studio`, `db:doctor` and `db:repair` scripts. They invoked `bos db:studio` and friends, which the CLI reports as unknown commands; they now run `bos db studio`, `bos db doctor` and `bos db repair`. Existing apps pick the fix up on the next `bos upgrade` (`package.json` is framework-owned).
