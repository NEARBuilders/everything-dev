---
"everything-dev": minor
---

Registry-layer consolidation (plan 090, ADR 0040's one-parser/one-derivation rule restored): `parseBosRef` now delegates to `parseRuntimeRef` — `bos://` refs strip fragments, percent-decode segments, and cut gateways at the first path segment everywhere (previously the walkers' parser kept the raw remainder). The pointer plane derives through `keyPathOf` (byte-identical wire keys; the stale pre-cutover header is gone) with a `versionsPrefixOf` helper replacing the hand-built versions list prefix. New `appMetadata` key kind — the registry plugin's directory metadata now lives at `apps/<a>/<g>/meta.json`, written there and read exactly, falling back to the legacy untyped `…/manifest` key whose prefix collided with the release thin tag. The npm-packaging `manifest-normalizer` module moved from `services/registry/` to `services/release/`; the registry plugin drops its vestigial drizzle devDependency and virtual-module declaration.
