---
"every-plugin": patch
---

Dev generation-ready signal replaces remote-entry sniff-and-poll (#1067)

Plugin dev-server builds now write a generation marker — `dev-generation.json` beside `remoteEntry.js`, `{ status: "ready" | "building", fingerprint, builtAt }` — flipped to `building` when a watch rebuild starts and to `ready` only after a successful compilation completes. The marker plugin is gated on `BOS_DEV_SERVER=1`; deploy/CDN builds never emit the file.

The loader consults the marker for fixed-name `remoteEntry.js` targets: the entry is requested once the marker reports `ready` (no more blind ~300ms polling of the entry itself), with a fallback to the legacy entry poll when no marker is served (older framework serving sides, production/CDN targets). Production retry/backoff behavior is unchanged.

The HTML body sniff (`isRemoteEntryBody`) is deleted — dev has a real readiness signal and production serves real 404s with byte verification. `purgeRemoteEntryCache` remains as belt-and-braces only: @module-federation/runtime ≥ 2.9.1 (we pin 2.9.4) auto-evicts rejected remote-entry promises upstream (mf#5006), so it survives as version-drift insurance for child runtimes pinning older MF.
