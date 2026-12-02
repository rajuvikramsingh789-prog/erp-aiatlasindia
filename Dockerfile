# Production Container for AI Atlas India ERP Backend + Built SPA
# Requires Node.js >= 24 (PostgreSQL via `pg` when DATABASE_URL is set, or built-in `node:sqlite`).

FROM node:24-bookworm-slim AS builder
WORKDIR /app

COPY package.json ./
COPY backend/package.json ./backend/
COPY database/package.json ./database/
COPY tally-connector/package.json ./tally-connector/
COPY frontend/package.json ./frontend/

# Install workspace dependencies (frontend Vite/TS build + database `pg` driver)
RUN npm install --workspaces --if-present

COPY tsconfig.base.json ./
COPY backend ./backend
COPY database ./database
COPY tally-connector ./tally-connector
COPY frontend ./frontend

RUN npm run build --workspace=frontend

FROM node:24-bookworm-slim AS runtime
WORKDIR /app

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=3001
ENV TRUST_PROXY=true
ENV FRONTEND_DIST_DIR=/app/frontend/dist
ENV AUTH_REQUIRED=true

COPY --from=builder /app/package.json ./package.json
COPY --from=builder /app/backend/package.json ./backend/package.json
COPY --from=builder /app/database/package.json ./database/package.json
COPY --from=builder /app/tally-connector/package.json ./tally-connector/package.json

# Install production runtime dependencies (such as `pg` in @erp-aiatlasindia/database)
RUN npm install --omit=dev --workspaces --if-present && npm cache clean --force

COPY --from=builder /app/backend ./backend
COPY --from=builder /app/database ./database
COPY --from=builder /app/tally-connector ./tally-connector
COPY --from=builder /app/frontend/dist ./frontend/dist

RUN mkdir -p /app/database/data && chown -R node:node /app
USER node

EXPOSE 3001

HEALTHCHECK --interval=30s --timeout=10s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3001) + '/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "backend/src/index.ts"]
