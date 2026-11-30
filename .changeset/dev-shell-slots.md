---
"every-plugin": minor
"everything-dev": patch
---

Dev shell slots (plan 069 phase 1): `startPluginDevServer` gains `shell?: boolean` — static dist + `/health` delivery with no plugin runtime, DB, or initialize. Opt-in per dev session via `BOS_DEV_SHELL` (`1`/`*`/comma-separated slot keys); unset keeps today's behavior byte-identical.
