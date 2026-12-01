---
"everything-dev": minor
---

Repository-scoped docs content (ADR 0054 §4 + the sequenced-next deploy-train content leg, #1025): a composing runtime can declare `content: "repository"` on a remote plugin entry (e.g. the docs plugin) and its own checkout's markdown corpus — the `docs/` tree, `GLOSSARY.md`, and `plugins/*/docs/**` under ADR 0053's conventions — compiles during its own deploy, uploads as a content-addressed artifact under the plugin's bundle slot, and the artifact URL is wired into the plugin's `sources` variable. The plugin bundle itself stays inherited; compiling requires velite in the composing repository's devDependencies (fail-loud guidance when missing), and any compile/upload failure fails the deploy at build time, never the runtime boot.
