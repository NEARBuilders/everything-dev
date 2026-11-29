---
"everything-dev": patch
---

Harden `bos types gen` against stale remote sources. Fetched remote-plugin contract types are now validated before writing: every-plugin-rooted import/export specifiers are checked against the installed every-plugin `exports` map, and a dropped subpath (a v1-era remote advertising `every-plugin/zod`, for example) fails with `ContractTypesImportError` naming the owning remote, the offending specifier, and the redeploy remediation — instead of writing a stub that silently collapses to `any` downstream. Unresolved-source failures in the runtime map are now attributed: the reason names the runtime identity (`bos://account/gateway`), whether the slot was declared by this app or inherited from the provider ref via extends, plus the fetch URL and underlying error, so a rotted preview URL is actionable without a multi-repo investigation.
