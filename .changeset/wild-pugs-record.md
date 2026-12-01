---
"everything-dev": patch
---

Dev session: unit children are recorded in the pid registry as they start, not once at boot — dev-adopt swaps and crash-restart replacements were invisible to startup adoption and `bos kill`, so a session killed after a swap left its replacement child and watchers alive holding ports, untracked. Closing the terminal (SIGHUP) now tears the stack down gracefully instead of bypassing finalizers.
