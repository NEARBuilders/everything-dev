---
"everything-dev": minor
---

Authored requirement edges — the attachment field is now **`requires: string[]`** (renamed from `dependsOn`; BREAKING for authored configs — rename the field in `bos.app.ts`), with the semantics plan 082 phase 5 specced: unknown requirements **fail loud at resolve time** naming the declared edge and the known slots; explicit edges already won over the implicit everything-feeds-api edge; cycle detection unchanged — both locked by tests. The runtime map records `backends[].requires: string[]` plus `requirementStates: [{key, satisfiedBy}]`, and a declared-but-shadowed requirement is a named `requirement-shadowed` declined claim. Still not cross-plugin *type* dependencies: the published manifest remains the only type channel. The legacy-JSON migration renames `dependsOn` → `requires` during v1→v2 translation.
