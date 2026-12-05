---
"everything-dev": patch
"every-plugin": patch
---

Close the dev loop (#1346, #1347): `bos dev` fails the boot loud when a local plugin UI workspace resolves shared singletons (react, react-dom, …) at versions the serving core UI does not embed — the gate names the package, both versions, and the fix; and browser failures (window errors, unhandled rejections, console.error) reach the dev session's log pipeline over the host's composition-events SSE stream. Dev sessions stamp `BOS_DEV_ERROR_INGEST=1` to arm the host's dev-only `POST /__bos/dev-errors` ingest and shell injection; production hosts serve neither. every-plugin gains `resolvedUiSharedVersions` and `firstUiSingletonSkew` so the dev gate compares exactly what the ui build embeds.
