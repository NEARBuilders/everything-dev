---
"every-plugin": minor
---

The ui build now emits the CSS layer convention — `every-plugin build ui` injects the canonical `@layer properties, theme, base, components, plugins, utilities;` order statement and, for plugin ui sources, wraps the sheet's bare `tailwindcss/utilities` import in `layer(plugins.<id>)` derived from the composition key. The four stylesheets (core, auth, ai, docs) drop their hand-copied preambles and hand-written layer wrappings; authored drift can no longer survive a build, and vendor css modules are never touched. Emitted CSS is byte-identical to the previous scheme. Closes #1118 (item 3); one #1136 slice-3 line.
