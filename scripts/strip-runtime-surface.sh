#!/bin/sh
# Strip /app to the runtime surface the final stages COPY (the strip runs in
# prod-builder only; dist-builder forks before any strip). Workspace sources
# the boot loads from the CDN go away, repo trees no runtime stage reads go
# with them, and every framework package under packages/ keeps only its
# runtime surface: dist + manifest (banner/version reads). The image resolves
# dist under every condition (ADR 0018). Run AFTER any consumer of the full
# tree (container-build, manifest generation) — before the final stage COPYs.
set -eu
cd /app

rm -rf host api ui plugins apps docs tests
rm -f bos.app.ts bos.dev.ts pnpm-workspace.yaml

for pkg in packages/*; do
  [ -d "$pkg" ] || continue
  rm -rf "$pkg"/src "$pkg"/skills "$pkg"/bin \
         "$pkg"/CHANGELOG.md "$pkg"/README.md \
         "$pkg"/tsconfig*.json "$pkg"/vitest*.ts
done

# Clean broken workspace symlinks (the stripped workspaces leave dead links —
# scoped entries at node_modules/@scope/name and per-package trees too)
find node_modules packages/*/node_modules -type l \
  ! -exec test -e {} \; -print -delete 2>/dev/null || true
