---
"everything-dev": minor
---

Framework-home identity single-sourcing (#1256): the release record stamps `frameworkHome` from the publishing environment, and the platform image ref, upstream issue URLs, FRAMEWORK-OWNED headers, and scaffolded AGENTS copy all derive from it (constant fallback for pre-field records). Authored `repository` now defaults from the repo-root package.json when absent, and `bos init` stamps the child's own package.json instead of claiming the framework home.
