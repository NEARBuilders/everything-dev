---
"every-plugin": minor
---

Export the dev-generation contract as `every-plugin/dev-generation` (`DEV_GENERATION_FILENAME`, `DevGeneration`, `DevGenerationStatus`, `parseDevGeneration`) — the builder→consumer marker shape (`status: ready|building`, fingerprint, builtAt) is a cross-package contract and now has one owned home instead of a private module.
