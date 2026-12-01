---
"everything-dev": minor
---

New `everything-dev/ui/theme.css` subpath: the one `@theme inline` name-to-variable mapping the ui workspaces consume. The core sheet and the plugin sheets (auth, ai, docs) replace their hand-copied 74-line mapping blocks with a single import, so the mapping can no longer drift from the utilities it serves and inherits into new sheets with one line. Emitted CSS is byte-identical except one intended inheritance effect: `ease-out`/`ease-in-out` utilities in plugin sheets now resolve to the platform's easing curve (from the core theme) instead of Tailwind's default — three component sites affected (auth checkbox, docs nav-tree and docs-reader carets, ai chat). Plan 073 §5 item for #1136.
