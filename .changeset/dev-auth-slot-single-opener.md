---
"everything-dev": patch
"every-plugin": patch
---

Fix #1259: a `bos dev` session double-opened the auth PGlite data dir — the zero-config seed (#1076) handed the auth workspace's absolute dir to every spawned unit and the host alike, so the auth dev child and the host's in-process auth slot both opened it and the kernel flock refused the second, stranding the session with auth permanently unavailable. The auth dev child now runs its runtime against a throwaway in-memory database while the host's in-process load is the session's sole opener of the real dir (ADR 0051: the child is the artifact server), and a new preflight opener check fails `bos dev` loud when any composition would put two live openers on one file-backed pglite dir — opener labels instead of a runtime driver error (ADR 0044 amendment). The ui build's rspack resolve now maps node-style `.js` specifiers onto TS sources (`extensionAlias`) in both the web and the SSR environments, mirroring the plugin backend build — with SSR intent the container resolved `better-near-auth` to its TS source and then failed on `Cannot find module './store.js'`, degrading boot SSR composition to a 503 on every route.
