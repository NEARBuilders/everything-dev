---
"every-plugin": patch
---

fix(every-plugin): stale dev rspack cache after dependency upgrades (#677)

The dev persistent cache now anchors on `pnpm-lock.yaml`, `pnpm-workspace.yaml` (the catalog), the workspace `package.json`, and the bos config — any `pnpm install` that moves resolved shared-dependency versions invalidates the cache instead of serving bundles built against the old set. Deploy builds stay cacheless. The `SharedIdentity` refusal message gains a dev-only hint naming `node_modules/.cache` and `bos dev` when the refusal fires under the dev server, so the failure no longer reads as a generic API outage.
