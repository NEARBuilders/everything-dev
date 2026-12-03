---
"everything-dev": minor
---

Composition events: `everything-dev/ui/composition-events` — a typed EventClient (`composition-events` pluginId, dev-only — the production entry folds to a no-op) with `generation-joined`, `generation-retired`, `remote-dropped`, and `skew-refusal`. The client compose seam (`ui/hydrate.tsx`) emits at the seams that already exist: per-remote registration, per-source drops, digest-parity refusal, and core-only fallback. A devtools panel ("Composition events") lists the latest 50 events next to the router and query panels.
