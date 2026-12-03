---
"everything-dev": patch
---

Forced-remote slots (`bos dev --ui remote --api remote --remote-plugins <id>`) adopt the published record's version-manifest pin, not just its production URL. The slot resolved its URL from the published pointer but kept no digest, so the derivation skipped it and the consumer loaded the retired fixed-name `remoteEntry.js` — which 404s on the CDN — and hung the boot for its full 120-second readiness budget before failing permanently. The backcompat consumer shape (`source host/auth + published UI/API/plugin chain`) now resolves immutable hashed entries with SRI integrity, the same treatment a pinned child gets.
