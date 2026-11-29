---
"everything-dev": patch
---

requireAdmin redirects non-admins to `/` instead of `/dashboard` — the typed `to: "/dashboard"` navigation hard-coded a parent-product route that `simple`-level children strip, failing their typecheck the moment framework `ui` source joins their program
