---
"everything-dev": minor
---

Retire the `db-topology` patch step from `bos upgrade --from v1` (#1066): the api db-layer template has emitted `namespace: false` (public-schema topology) since the template fix landed, so the regex-patch that re-spliced the api onto public after every upgrade is obsolete — it stays deleted, along with the `biome-ignore noTemplateCurlyInString` hack its source-splicing required and the stale `pnpm db-topology` pointer (no such script exists). The `checkDbTopology` audit check remains as the verify: trees still carrying the v1-era `plugin_api` layer get a warn finding with the real remediation (replace the layer with the current scaffold form). The `upgrade.maintain` contract enum drops `db-topology` — children pin the framework version they ship with, so no cross-version caller exists.
