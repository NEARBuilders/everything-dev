---
"everything-dev": minor
---

Runtime map records plugin origin — the placement taxonomy becomes inspectable (ADR 0057)

Plugin records in the runtime map (`sources` and `backends` in `.bos/generated/runtime-map.json` and the typed `ui/src/lib/runtime-map.gen.ts`) carry `origin`: `"app"` for entries beside `host`/`ui`/`api` (the app-level `auth` slot — flows to children through ordinary app-section inheritance, exactly as `app.ui`/`app.api` do) and `"declared"` for entries in the `plugins` map (the declaring runtime's composition). Host, api, and the core ui are not plugins and carry no origin. The descriptor schema (`AppDescriptorSchema.auth`/`plugins` and the mirrored `BosConfigSchema` shapes) now states the placement rule — per ADR 0057 rule 1, placement is the taxonomy, no marker flag. This is the inspection surface; the merge enforcement (`extends` never contributing plugin entries across the map) ships alongside it — plugins maps never inherit across extends, with the `bos upgrade` migration preserving existing children's compositions (ADR 0057). Docs: the runtime-map guide gains an origin lookup, and the `extends-config` skill documents the placement taxonomy.
