---
"everything-dev": patch
---
feat(platform): caret- and tilde-tolerant platform pins (manifest resolution v2, phase 1) (#586)

`release:` accepts exact, `^`, and `~` pins. Range pins resolve deterministically to the highest published release in the window that clears the release's own compat floor — exact pins keep today's byte-identical slot-first path; an empty window fails loud listing the candidates seen; the offline cache never satisfies a range miss. Strict singletons, SharedIdentity, and the mf check gate are untouched. Phase 1 of plan 079; per-dep compat windows and drift-alarm semantics follow.
