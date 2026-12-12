# API image: the Express host (server.mjs) + the /api/* handler (../index.mjs).
# Also runs scripts/mock-backend.mjs for the local demo (docker-compose.yml
# overrides the command) — it is a single zero-dependency file.
#
# Build context is the repository root; the root .dockerignore limits it to
# exactly the files copied below.
#   docker build -f frontend/server/Dockerfile .
#
# Multi-arch base (linux/amd64 + linux/arm64): builds natively on an Ampere
# A1 (arm64) VM. Express is pure JavaScript, so nothing here is compiled.
FROM node:22-alpine

ENV NODE_ENV=production
WORKDIR /app

COPY frontend/server/package.json frontend/server/package-lock.json ./frontend/server/
RUN cd frontend/server && npm ci --omit=dev && npm cache clean --force

COPY scripts/lib/env.mjs ./scripts/lib/env.mjs
COPY scripts/mock-backend.mjs ./scripts/mock-backend.mjs
COPY frontend/index.mjs ./frontend/index.mjs
# Human-review layer (pure ES modules) and the threshold provenance it reports.
COPY review/ ./review/
COPY config/underwriting-config.json ./config/underwriting-config.json
# Synthetic draft the demo mock returns for a finished job (fictional borrower).
COPY examples/cypress-ridge.draft-memo.json ./examples/cypress-ridge.draft-memo.json
COPY frontend/server/server.mjs ./frontend/server/server.mjs

USER node
EXPOSE 8787
# No HEALTHCHECK here: the mock backend shares this image on another port.
# The compose files check the API's /healthz themselves.
CMD ["node", "frontend/server/server.mjs"]
