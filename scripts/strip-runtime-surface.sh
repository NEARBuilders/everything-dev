#!/bin/sh
# Strip /app to the runtime surface the final stages COPY (the strip runs in
# prod-builder only; dist-builder forks before any strip). Workspace sources
# the boot loads from the CDN go away, repo trees no runtime stage reads go
# with them, and each framework package keeps only its runtime surface:
# dist + manifest (banner/version reads). The image resolves dist under every
# condition (ADR 0018). Run AFTER any consumer of the full tree
# (container-build, manifest generation) — before the final stage COPYs.
set -eu
cd /app

rm -rf host api ui plugins apps docs tests
rm -f bos.app.ts bos.dev.ts pnpm-workspace.yaml

rm -rf packages/everything-dev/src packages/everything-dev/skills \
       packages/everything-dev/CHANGELOG.md packages/everything-dev/README.md \
       packages/everything-dev/tsconfig*.json packages/everything-dev/vitest.config.ts \
  packages/every-plugin/src packages/every-plugin/skills \
       packages/every-plugin/CHANGELOG.md packages/every-plugin/README.md \
       packages/every-plugin/tsconfig*.json packages/every-plugin/vitest*.ts \
       packages/every-plugin/bin \
  packages/better-near-auth/src packages/better-near-auth/skills \
       packages/better-near-auth/CHANGELOG.md packages/better-near-auth/README.md \
       packages/better-near-auth/tsconfig.json packages/better-near-auth/vitest.config.ts

# Clean broken workspace symlinks (the stripped workspaces leave dead links)
find node_modules -maxdepth 1 -type l ! -exec test -e {} \; -print -delete 2>/dev/null || true
