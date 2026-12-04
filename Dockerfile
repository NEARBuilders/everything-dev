# Universal runtime image (ADR 0021) — one builder chain, two targets:
#   - regression: browser-suite fixture (ADR 0009), built via `--target regression`
#   - runtime:    default deployment target; loads host/api/ui/plugins from CDN (ADR 0020)

ARG NODE_IMAGE=ghcr.io/nearbuilders/mirror-node:24-alpine@sha256:6a1c190e17215d844926b0677f4bf87273ff7d5e54db06d3b5b5863ab0b09a3d

# ── Builder ──────────────────────────────────────────────────────────────────
FROM ${NODE_IMAGE} AS builder
WORKDIR /app

# Required by pnpm 12 to resolve git-hosted catalog deps (@hot-labs/near-connect)
RUN apk add --no-cache git

ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
COPY package.json ./
RUN corepack enable && pnpm --version

# Pass 1: filtered frozen install for the framework packages — pnpm's frozen
# check tolerates importers missing from disk when they sit outside the filter
# (ADR 0026). The manifest list renders from packages/ (single inventory,
# #1329): a framework package is a directory, not a Dockerfile edit.
COPY pnpm-workspace.yaml pnpm-lock.yaml ./
# framework-packages:begin (rendered — scripts/render-framework-packages.mjs)
COPY packages/better-near-auth/package.json packages/better-near-auth/
COPY packages/every-plugin/package.json packages/every-plugin/
COPY packages/everything-dev/package.json packages/everything-dev/
# framework-packages:end
RUN --mount=type=cache,id=pnpm-store,target=/root/.local/share/pnpm/store \
    pnpm install --frozen-lockfile --ignore-scripts --filter "./packages/**"

# Build framework packages before copying the full repo to maximize layer caching
COPY tsconfig.base.json ./
COPY packages/ packages/
# The upload app is not a framework package, but the everything-dev build
# inlines its src-only client (tsdown deps.alwaysBundle). Without package.json
# + src in the builder, rolldown cannot resolve the import and emits a bare
# specifier the runtime image cannot resolve. Directory sources copy by
# CONTENTS, so the whole dir (context carries only package.json + src,
# .dockerignore) — a `COPY apps/upload/src ./apps/upload/` form would flatten
# src/ and leave the exports map dangling. Runtime stages never carry apps/ —
# the strip removes it after the inline.
COPY apps/upload/ ./apps/upload/
RUN pnpm --filter "./packages/**" run build

# Pass 2: materialize the full workspace closure (context hygiene: .dockerignore)
COPY . .
# Pass 1's filtered node_modules trees sit in a lower image layer; this install
# reshapes them (hoisted cross-importer symlinks), and OverlayFS answers rename()
# of a lower-layer directory with EXDEV. Drop them so every entry links into this
# layer — the store cache mount keeps the re-link cheap.
RUN --mount=type=cache,id=pnpm-store,target=/root/.local/share/pnpm/store \
    find . -type d -name node_modules -prune -exec rm -rf {} + && \
    pnpm install --frozen-lockfile --ignore-scripts && \
    test -e node_modules/.bin/every-plugin \
      || { echo "workspace bin not linked"; exit 1; }

# Platform release manifest (ADR 0034): must run after the full COPY for
# template hashing. ARG is declared here so SHA changes do not bust upstream
# install/build layers.
ARG BOS_GIT_SHA
ENV BOS_GIT_SHA=${BOS_GIT_SHA}
RUN node --import tsx scripts/generate-platform-manifest.ts && \
    node --import tsx scripts/resolve-workspace-refs.ts

# ── Prod prune ───────────────────────────────────────────────────────────────
FROM builder AS prod-builder
# Union prod-closure prune (prune-runtime-node-modules.ts) → the strip drops
# what the CDN serves (strip-runtime-surface.sh) → dist-import verification.
# The verify deliberately runs AFTER the strip: it must judge the surface the
# final stages COPY, so a bare import that only resolves through a workspace
# tree the image drops (apps/, plugins/, …) fails the build here instead of
# the boot.
RUN node --import tsx scripts/prune-runtime-node-modules.ts /app prune && \
    sh scripts/strip-runtime-surface.sh && \
    node --import tsx scripts/prune-runtime-node-modules.ts /app verify

# ── Regression dist build (ADR 0009) ─────────────────────────────────────────
FROM builder AS dist-builder
# Builds every remote from source — needs dev deps, so it forks before any strip
ENV DEPLOY=true
RUN node --import tsx scripts/regression/container-build.ts

# ── Shared runtime base (ADR 0021) ───────────────────────────────────────────
FROM ${NODE_IMAGE} AS runtime-base
WORKDIR /app

RUN addgroup -g 1001 -S appgroup && \
    adduser -S appuser -u 1001 -G appgroup && \
    mkdir -p .bos/generated .bos/logs && \
    chown -R appuser:appgroup /app

ENV NODE_ENV=production \
    HOST=0.0.0.0

COPY --from=prod-builder --chown=appuser:appgroup /app/node_modules ./node_modules
COPY --from=prod-builder --chown=appuser:appgroup /app/package.json ./
COPY --from=prod-builder --chown=appuser:appgroup /app/packages/ ./packages/

HEALTHCHECK --interval=30s --timeout=3s --start-period=120s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

# ── Regression target (ADR 0009) ─────────────────────────────────────────────
FROM runtime-base AS regression

ENV PORT=4100
EXPOSE 4100

# Tighter healthcheck cycling for the suite's boot window
HEALTHCHECK --interval=10s --timeout=3s --start-period=180s --retries=5 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||4100)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

# The fixture is a test harness, not the deployment artifact (ADR 0009): it
# boots the workspace's real install — dev deps included — so plugins whose
# services resolve consumer-provided peers (the deploy-plane hosting adapters
# the deployments plugin imports) load as they do on a checkout. The runtime
# target keeps the pruned tree; #1328's runtime-base consolidation dropped
# this from the fixture and the deployments plugin stopped loading.
COPY --from=dist-builder --chown=appuser:appgroup /app/node_modules ./node_modules

COPY --from=dist-builder --chown=appuser:appgroup /app/scripts/regression ./scripts/regression
COPY --from=dist-builder --chown=appuser:appgroup /app/.bos/regression/image ./.bos/regression/image

USER appuser
ENTRYPOINT ["node", "scripts/regression/container-entrypoint.mjs"]

# ── Production runtime target (default) ──────────────────────────────────────
FROM runtime-base AS runtime

# Identity-driven boot (BOS_ACCOUNT/BOS_GATEWAY → FastKV) or a mounted
# --config-path; set BOS_ENV=staging for the staging gateway domain
ENV PORT=3000
EXPOSE 3000

USER appuser
CMD ["sh", "-c", "node ./node_modules/everything-dev/dist/cli.mjs start --no-interactive --port ${PORT:-3000}"]
