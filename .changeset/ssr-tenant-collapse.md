---
"everything-dev": patch
---
feat(ssr): tenant SSR collapses to pin presence + policy; the loader never loads an unverified SSR entry (plan 078 phases 4-5)

`allowSsr` is pure policy — capability travels with the artifact (a verified SSR pin in the effective config). `loadRouterModule` refuses a source whose SSR entry lacks an integrity digest instead of silently skipping verification. Records: new ADR for the SSR pin design; book updated.
