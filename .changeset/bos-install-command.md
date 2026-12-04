---
"everything-dev": minor
---

`bos install` — the checkout front door: renders the bos-owned package surfaces (authored shared pins re-stamped from the workspace catalog, catalog fill-ins from the render), runs `pnpm install` and the workspace `prepare` script, and regenerates types — the setup-correct superset of a bare `pnpm install`, which skips lifecycle scripts under the workspace's ignoreScripts config. `--check` verifies the render is clean — reports hand-edited drift per surface and exits 1 without installing (the package-plane companion to `bos lock --check`).
