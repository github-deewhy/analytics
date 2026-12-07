# syntax=docker/dockerfile:1
FROM node:22-alpine AS base
WORKDIR /app

# ---- server dependencies (incl. dev) ----
FROM base AS server-deps
COPY server/package.json server/package-lock.json ./server/
RUN cd server && npm ci

# ---- test image: `docker compose --profile test run --rm test` ----
FROM server-deps AS test
COPY server ./server
COPY tracker ./tracker
COPY integrations ./integrations
WORKDIR /app/server
CMD ["npm", "test"]

# ---- compile server, then drop dev deps ----
FROM server-deps AS server-build
COPY server/tsconfig.json ./server/
COPY server/src ./server/src
RUN cd server && npm run build && npm prune --omit=dev

# ---- build dashboard ----
FROM base AS dashboard-build
COPY dashboard/package.json dashboard/package-lock.json ./dashboard/
RUN cd dashboard && npm ci
COPY dashboard ./dashboard
RUN cd dashboard && npm run build

# ---- runtime ----
FROM node:22-alpine AS runtime
ENV NODE_ENV=production
WORKDIR /app
COPY --from=server-build /app/server/node_modules ./node_modules
COPY --from=server-build /app/server/dist ./dist
COPY server/package.json ./package.json
COPY server/migrations ./migrations
COPY tracker/script.js ./tracker/script.js
COPY integrations ./integrations
COPY --from=dashboard-build /app/dashboard/dist ./public
USER node
EXPOSE 18741
HEALTHCHECK --interval=30s --timeout=5s --retries=3 CMD node -e "fetch('http://127.0.0.1:18741/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "dist/index.js"]
