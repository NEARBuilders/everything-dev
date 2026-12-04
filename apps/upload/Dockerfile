# The upload service's own image — thin on purpose (ADR 0027 phase 0).
# It runs the standalone every-plugin direct host (apps/upload/server.ts) on a
# plain Node base; it does not stage bundles or boot the gateway host (that is
# the universal image's job). Deploy target: Railway service `upload`.
#
# Layer-cache layout (the universal image's filtered install, ADR 0026): the
# first install runs against the root package.json + lockfile and the
# manifests of the filtered importers only — pnpm's frozen check tolerates
# importers missing from disk when they sit outside the filter, so a new
# plugin never touches this file. `COPY . .` then lands the sources and a
# second full frozen install re-links everything; the first pass's
# node_modules trees are dropped first — they sit in a lower image layer and
# the reshaping install's rename() of them answers EXDEV on OverlayFS (the
# store cache mount keeps the re-link cheap). The workspace context comes
# from the repo root: docker build -f apps/upload/Dockerfile .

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
# framework-packages:begin (rendered — scripts/render-framework-packages.mjs)
COPY packages/better-near-auth/package.json packages/better-near-auth/
COPY packages/every-plugin/package.json packages/every-plugin/
COPY packages/everything-dev/package.json packages/everything-dev/
# framework-packages:end
COPY apps/upload/package.json apps/upload/

RUN --mount=type=cache,id=pnpm-store,target=/root/.local/share/pnpm/store \
    pnpm install --frozen-lockfile --ignore-scripts \
      --filter "./packages/**" --filter ./apps/upload

COPY . .

RUN --mount=type=cache,id=pnpm-store,target=/root/.local/share/pnpm/store \
    find . -type d -name node_modules -prune -exec rm -rf {} + && \
    pnpm install --frozen-lockfile --ignore-scripts

# Required in production:
#   BOS_STORAGE_ENDPOINT/BUCKET/ACCESS_KEY_ID/SECRET_ACCESS_KEY/REGION
#   BOS_STORAGE_AUTH_ORIGIN (the auth service that verifies API keys)
# Optional: BOS_STORAGE_BOOTSTRAP_API_KEY/_ACCOUNT/_GATEWAY (break-glass),
#           BOS_MAX_BUNDLE_UPLOAD_BYTES, BOS_STORAGE_UPLOAD_TIMEOUT_MS, PORT
CMD ["node", "--import", "tsx", "--conditions=development", "apps/upload/server.ts"]
