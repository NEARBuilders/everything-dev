---
"everything-dev": minor
---

The plugin composition policy is enforced (ADR 0057, #1020 + #1022): a runtime's `plugins` map is its composition — entries compose only when declared, and `extends` never contributes plugin entries across the map. A child that declares no map composes zero declared plugins; declaring any map replaces the whole set (child entries verbatim, no parent fill); `null` omits inside a declared map; app-level composition (`app.auth`) still flows through ordinary app-section inheritance with `auth: null` as the omit escape. Chain order never resurrects an omission — tested at merge level and through live resolution across the full grandparent→parent→child matrix.

`bos upgrade` migrates one time: children whose authored config declares no `plugins` map get their pre-policy inherited entries written into `bos.app.ts` (deployed entries as targeted `bos://…#plugins.<key>` refs to the declaring runtime, pipeline state stripped, child-authored fields kept), with a printed notice naming ADR 0057 and the delete-to-slim escape hatch — today's compositions survive the cutover byte-for-byte. `bos upgrade --check` surfaces the pending migration without running it. Re-runs are no-ops; the migration only fires when the authored config lacks an explicit map and the chain would change composition.
