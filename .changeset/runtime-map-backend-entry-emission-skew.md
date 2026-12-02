---
"everything-dev": patch
---

runtime-map: the generated `RuntimeBackendEntry` interface now declares `pluginManifestUrl` and `integrity`, which the generator already wrote into remote backend entries. The emission skew red every spawned child's typecheck — `tsc` rejected the child's own `runtime-map.gen.ts` object literals as unknown properties the moment it composed any remote backend (host/api from the extends chain), so every `--overrides ui` child failed `pnpm run typecheck` on first run. Found by the ejlbraem.com consumer receipt (#1026).
