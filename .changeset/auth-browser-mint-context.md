---
"everything-dev": patch
---

The browser auth-client mint honors the first caller's context again (#1144): `authClientFromContext` on the browser seeds the singleton with the page's runtime config and CSP nonce (falling back to the page nonce) instead of minting bare from `window.__RUNTIME_CONFIG__` — under a nonce-based CSP the wallet connector's injected frame keeps its nonce, and an embed/test config override feeds the right `hostUrl`/SIWN recipient instead of throwing (config absent) or silently targeting the outer host's auth (config present-but-different). First caller wins; bare `authClient()` callers share the seeded singleton.
