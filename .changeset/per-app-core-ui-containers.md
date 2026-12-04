---
"everything-dev": patch
---

Give each app's core UI a per-app container name when it is pulled into another host (#1036). A plugin entry that extends an app attaches that app's core UI; resolution now derives its container name from the pulling entry's key (sanitized, never a provider-reported name that can repeat across providers), and the composition keys the pulled UI under that same per-app key instead of dropping it or colliding with the consumer's own `ui` container. The snapshot watch verifies a pulled UI against the extended app's `app.ui` pin, so an upstream republish is noticed without a restart.
