---
"everything-dev": minor
---

The dev adopt loop arms from the builder's done-signal instead of the 3s settle window (#1103): the rspack watch builders (plugins and the api/auth host-path slots) already publish `dist/dev-generation.json` (`status: ready|building`), so a content change under a ready marker adopts immediately — cutting settle's fixed 3s from the edit→serving loop — while a building marker defers until the flip's own fs.watch event wakes the next tick. A pre-commit re-verify re-samples the slot and defers when the signal flipped building (or the content moved on) between the tick's sample and the commit, so a rebuild that races the adopt still never serves a half-written generation. Slots whose builder publishes no marker keep the settle heuristic unchanged. New exports on `everything-dev/dev-adopt`: `DevBuildSignal`, `readDevBuildSignal`; `AdoptObservation` gains optional `buildReady`.
