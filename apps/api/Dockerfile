# syntax=docker/dockerfile:1.7
#
# Multi-stage build for apps/api (INFRA.md §3).
#
# Build context is the repo root, because the API depends on packages/shared:
#   docker build -f apps/api/Dockerfile -t dapurjaga-api .
#
# Node 24 matches engines, CI and .nvmrc. The image runs as a non-root user and
# contains no secret: every credential arrives at runtime from Secret Manager.

# ----------------------------------------------------------------- base
FROM node:24-slim AS base
ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
# corepack reads packageManager from package.json, so the pnpm version is the
# one the lockfile was built with.
RUN corepack enable
WORKDIR /app

# ----------------------------------------------------------------- deps
# Manifests first: a source-only change then reuses this layer.
FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
COPY apps/api/package.json ./apps/api/
COPY packages/shared/package.json ./packages/shared/
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm install --frozen-lockfile

# ---------------------------------------------------------------- build
FROM deps AS build
COPY tsconfig.base.json ./
COPY packages/shared ./packages/shared
COPY apps/api ./apps/api

# prisma generate reads the schema only; it opens no database connection.
RUN pnpm --filter @dapurjaga/shared run build \
 && pnpm --filter @dapurjaga/api exec prisma generate \
 && pnpm --filter @dapurjaga/api run build

# Drop devDependencies so no compiler or test runner reaches the image.
RUN pnpm prune --prod --ignore-scripts

# -------------------------------------------------------------- runtime
FROM node:24-slim AS runtime

# Baked in so /api/v1/health can report which commit is serving (INFRA.md §7).
ARG COMMIT_SHA=unknown
ENV COMMIT_SHA=$COMMIT_SHA
ENV NODE_ENV=production
ENV PORT=8080

# Prisma's engine needs OpenSSL. Nothing else is installed.
RUN apt-get update \
 && apt-get install -y --no-install-recommends openssl ca-certificates \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# uid 1000 `node` already exists in the base image; no new user is minted and
# the process never runs as root (INFRA.md §3).
COPY --chown=node:node --from=build /app/node_modules ./node_modules
COPY --chown=node:node --from=build /app/package.json ./package.json
COPY --chown=node:node --from=build /app/packages/shared/package.json ./packages/shared/package.json
COPY --chown=node:node --from=build /app/packages/shared/dist ./packages/shared/dist
COPY --chown=node:node --from=build /app/packages/shared/node_modules ./packages/shared/node_modules
COPY --chown=node:node --from=build /app/apps/api/package.json ./apps/api/package.json
COPY --chown=node:node --from=build /app/apps/api/node_modules ./apps/api/node_modules
# dist carries the compiled server and, as a build asset, the generated Prisma
# client (see nest-cli.json).
COPY --chown=node:node --from=build /app/apps/api/dist ./apps/api/dist
# Schema and migrations travel with the image so a migration can be applied
# from this exact artifact if it ever has to be.
COPY --chown=node:node --from=build /app/apps/api/prisma ./apps/api/prisma
COPY --chown=node:node --from=build /app/apps/api/prisma.config.ts ./apps/api/prisma.config.ts

USER node
EXPOSE 8080
WORKDIR /app/apps/api

# Cloud Run sends SIGTERM; node is PID 1 and main.ts registers shutdown hooks,
# so no init shim is needed.
CMD ["node", "dist/main.js"]
