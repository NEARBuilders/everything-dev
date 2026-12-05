---
"everything-dev": patch
---

Close the dev loop (#1346, #1347): `bos dev` fails the boot loud when a local plugin UI workspace resolves shared singletons (react, react-dom, …) at versions the serving core UI does not embed, and browser failures (window errors, unhandled rejections, console.error) reach the dev session's log pipeline over the host's composition-events SSE stream — dev sessions stamp `BOS_DEV_ERROR_INGEST=1` to enable the host's dev-only `POST /__bos/dev-errors` ingest and shell injection; production hosts serve neither.
