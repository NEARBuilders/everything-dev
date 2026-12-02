---
"everything-dev": patch
---

ui: `authClientFromContext` returns `undefined` instead of throwing when the runtime config carries no auth variables — the graceful degradation a runtime that omits the auth plugin needs (ADR 0057's `auth: null` omit). Router creation (client, server, hydrate) built the auth client unconditionally, so a ui-only child crashed on first render — `Missing auth runtime configuration` on the server, the same throw in the hydrate path on the client. No composed child ever hit it: every existing child inherited auth at app level. Found by the ejlbraem.com consumer receipt (#1026) — the first ui-only render.
