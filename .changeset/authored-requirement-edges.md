---
"everything-dev": minor
---

Authored requirement edges completed (plan 082 phase 5) — on the existing `plugins.<id>.dependsOn` field, not a new name: unknown requirements now **fail loud at resolve time** (BREAKING for configs that named a slot that was silently ignored — typos and never-composed targets now refuse to resolve, listing known slots); the runtime map records each declared requirement with its satisfier (`backends[].requires: [{key, satisfiedBy}]`), and a declared-but-shadowed requirement is a named `requirement-shadowed` declined claim. Explicit edges already won over the implicit everything-feeds-api edge and cycle detection already fired — both now covered by tests. Still not cross-plugin *type* dependencies: the published manifest remains the only type channel.
