FROM artifacts.home.romaine.life/dockerhub/library/node:20-alpine@sha256:fb4cd12c85ee03686f6af5362a0b0d56d50c58a04632e6c0fb8363f609372293 AS frontend-build

WORKDIR /app/frontend

COPY frontend/package*.json ./
ENV NPM_CONFIG_REGISTRY=https://artifacts.home.romaine.life/npm/npm/
RUN npm ci

COPY frontend/ ./
# The release version Settings → About shows; a build by hand shows dev.
ARG APP_VERSION=dev
RUN npm run build

FROM artifacts.home.romaine.life/dockerhub/library/node:20-alpine@sha256:fb4cd12c85ee03686f6af5362a0b0d56d50c58a04632e6c0fb8363f609372293

WORKDIR /app

# @romaine-life/logline comes from Forgejo's npm registry (backend/.npmrc), read with CI's sign-in.
COPY backend/package*.json backend/.npmrc backend/
ARG NPM_CONFIG_REGISTRY=https://artifacts.home.romaine.life/npm/npm/
RUN --mount=type=secret,id=FORGEJO_PACKAGES_TOKEN,env=FORGEJO_PACKAGES_TOKEN cd backend && npm install --omit=dev

COPY backend/ backend/
COPY --from=frontend-build /app/frontend/dist frontend/dist

RUN addgroup -g 1001 -S nodejs && \
    adduser -S nodejs -u 1001 && \
    mkdir -p /var/run/chess-tactics-hot /var/run/chess-tactics-static-override && \
    chown -R nodejs:nodejs /app /var/run/chess-tactics-hot /var/run/chess-tactics-static-override
USER nodejs

ENV HOT_BACKEND_DIR=/var/run/chess-tactics-hot \
    STATIC_FRONTEND_DIR=/var/run/chess-tactics-static-override \
    FRONTEND_DIR=/app/frontend/dist \
    NODE_PATH=/app/backend/node_modules

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=3s --start-period=10s --retries=3 \
  CMD node -e "require('http').get('http://localhost:3000/health', (r) => { process.exit(r.statusCode === 200 ? 0 : 1); }).on('error', () => process.exit(1))"

# An entrypoint, so the image check's `--self-test` reaches the supervisor.
ENTRYPOINT ["node", "backend/supervisor.js"]
