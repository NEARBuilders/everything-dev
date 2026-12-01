---
"every-plugin": minor
"everything-dev": patch
---

Merge-review residue sweep (#1114 — #1099 #1100 #1101 #1106 #1108 #1109):

- **Shell slots tell the truth (every-plugin):** `startDirectModuleHost` gains `shell?: boolean`; a shell slot's `/` reports `status: "shell"` instead of a permanent `"loading"`, and its RPC/API paths answer 501 with an explanation instead of an eternal 503 "Plugin still loading...".
- **`BOS_DEV_SHELL` gate trims to one all-value (everything-dev):** `*` opts every local backend slot in; `1`/`true` are no longer synonyms (a child serve process keeps the internal `BOS_DEV_SHELL=1` handshake). The gate parses once per descriptor-map build and the `plugin:` key strip is one helper.
- **Dev-generation digest is consumed, not just written (every-plugin):** `waitForRemoteEntryReady` returns the ready generation's digest; after a load the marker is re-read and drift (the load raced a rebuild) warns. A transient marker failure (network, 5xx) retries the marker instead of permanently degrading to entry polling — only a 404 or a non-marker body means "no marker here". The marker's field is `digest` (the generation digest — hash over one build's emitted assets), retiring the pre-cutover "fingerprint" wording before it could spread.
- **The digest vocabulary cutover reaches the last live surfaces (everything-dev, host):** the dev-adopt plane renames `BackendDistFingerprint` → `BackendDistSample`, `fingerprintContentOf` → `distDigestOf`, `createBackendFingerprintSampler` → `createBackendDistSampler` (observation/served fields carry the sample); ui-compose's `variantFingerprint` becomes `variantCacheKey` — the name the digest module's species table already records; the agent skill doc reads "deployment digest". Every remaining mention of the retired word is history: ADRs, released changesets, the cutover record in `everything-dev/digest`, and biometric passkey copy.
- **The ast-grep codemod seam hardens (everything-dev):** `applySpanEdits` fails loud on overlapping spans instead of silently corrupting; the withZephyr matchers and the span-start comparator share one module; the retire-zephyr ternary docstring describes what actually matches.
- **`@ast-grep/napi` moves to the workspace catalog** (was direct-pinned in everything-dev).
- **One Standard Schema bridge (every-plugin, ADR 0060 decision 2):** the new `every-plugin/schema` export owns `orpcSchema(...)`; the per-plugin copies in registry and proposals are deleted. Tests pin the ast-grep UTF-16 offset contract, backtick route-path rehoming, and the shell-slot responses.
