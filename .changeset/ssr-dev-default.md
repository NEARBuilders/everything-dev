---
"everything-dev": patch
---
feat(dev): SSR on by default for ui-local dev sessions (plan 078 phase 3) (#472)

Dev sessions with local ui render through SSR without a flag; remote ui sessions keep the CSR shell with a startup notice (production does the same for unpinned remotes). `--no-ssr` opts a local session out to web-only build + CSR shell; `--ssr` is a compat no-op. Measured per-keystroke cost of the always-node-env build: +0.59s median (tolerance <1s). Serving gate reads supervisor-owned intent; ambient `BOS_SSR` is inert (phase 2).
