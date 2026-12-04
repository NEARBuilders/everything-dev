# The upload service's own image — thin on purpose (ADR 0027 phase 0).
# It runs the standalone every-plugin direct host (apps/upload/server.ts) on a
# plain Node base; it does not stage bundles or boot the gateway host (that is
# the universal image's job). Deploy target: Railway service `upload`.
#
# Layer-cache layout: the dependency install runs against manifests only
# (root package.json, pnpm-workspace.yaml, pnpm-lock.yaml and every lockfile
# importer's package.json — pnpm 12 needs all of them on disk for a frozen
# check), so a source-only change never re-resolves the tree. `COPY . .`
# then lands the sources over the manifests-only workspace dirs and a second
# incremental install re-links them (store and node_modules warm — a fast
# verify, not a re-resolution). Keep the COPY list in sync with the
# pnpm-workspace.yaml importers. The workspace context comes from the repo
# root: docker build -f apps/upload/Dockerfile .

FROM public.ecr.aws/docker/library/node:24-alpine@sha256:6a1c190e17215d844926b0677f4bf87273ff7d5e54db06d3b5b5863ab0b09a3d

WORKDIR /app

ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
ENV NODE_ENV=production

# pnpm comes from Corepack (ADR 0026); the warm-up run resolves the pinned
# version into its own layer keyed on the root package.json alone, so
# manifest-list bumps never re-download it (the universal Dockerfile does
# the same).
COPY package.json ./
RUN corepack enable && pnpm --version

COPY pnpm-workspace.yaml pnpm-lock.yaml ./
COPY api/package.json api/package.json
COPY ui/package.json ui/package.json
COPY host/package.json host/package.json
COPY plugins/_template/package.json plugins/_template/package.json
COPY plugins/agent-connect/package.json plugins/agent-connect/package.json
COPY plugins/agent-loop/package.json plugins/agent-loop/package.json
COPY plugins/ai/package.json plugins/ai/package.json
COPY plugins/auth/package.json plugins/auth/package.json
COPY plugins/deployments/package.json plugins/deployments/package.json
COPY plugins/docs/package.json plugins/docs/package.json
COPY plugins/proposals/package.json plugins/proposals/package.json
COPY plugins/registry/package.json plugins/registry/package.json
COPY plugins/runtime-map/package.json plugins/runtime-map/package.json
COPY plugins/votes/package.json plugins/votes/package.json
COPY packages/better-near-auth/package.json packages/better-near-auth/package.json
COPY packages/every-plugin/package.json packages/every-plugin/package.json
COPY packages/everything-dev/package.json packages/everything-dev/package.json
COPY apps/upload/package.json apps/upload/package.json

RUN --mount=type=cache,id=pnpm-store,target=/root/.local/share/pnpm/store \
    pnpm install --frozen-lockfile --ignore-scripts

COPY . .

RUN --mount=type=cache,id=pnpm-store,target=/root/.local/share/pnpm/store \
    pnpm install --frozen-lockfile --ignore-scripts

# Required in production:
#   BOS_STORAGE_ENDPOINT/BUCKET/ACCESS_KEY_ID/SECRET_ACCESS_KEY/REGION
#   BOS_STORAGE_AUTH_ORIGIN (the auth service that verifies API keys)
# Optional: BOS_STORAGE_BOOTSTRAP_API_KEY/_ACCOUNT/_GATEWAY (break-glass),
#           BOS_MAX_BUNDLE_UPLOAD_BYTES, BOS_STORAGE_UPLOAD_TIMEOUT_MS, PORT
CMD ["node", "--import", "tsx", "--conditions=development", "apps/upload/server.ts"]
