---
"everything-dev": patch
"every-plugin": patch
---

dev: SSR waits correspond to builds — the session computes its SSR intent per source (a parent SSR pin now turns on local plugin ui node builds even when the core ui is remote; `--no-ssr` opts every source out), the planner stamps the answer onto local ui slots, and the host compose waits for a source's SSR container only when a build was requested — a remote-core-ui child with a local folder-form plugin ui boots instead of hanging for 120s (#1345, #1350)
