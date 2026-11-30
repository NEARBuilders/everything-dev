---
"everything-dev": patch
---

upgrade-audit codemods begin migrating from regex/string surgery to structural matching (`@ast-grep/napi`): `port-route-guards` and `migrate-route-mounts` first — guard statements and `createFileRoute` path arguments are located as AST nodes and spliced by exact node spans, so formatting variations the literal replace missed now transform; behavior preserved for the shapes the regexes already matched, with the same fallback notes for unrecognized input. `retire-zephyr` joins: the `if (shouldDeploy) { … withZephyr … }` excision and the `shouldDeploy ? withZephyr(…) : base` default-export unwrap are now matched as AST nodes and spliced through the shared `span-edit` helper, while the import/declaration removals keep their usage re-scan guards.
