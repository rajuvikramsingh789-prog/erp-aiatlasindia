# Production Container for AI Atlas India ERP Backend + Built SPA
# Requires Node.js >= 24 (built-in node:sqlite + native TypeScript execution).
# IMPORTANT: Deploy as a single instance (replicas = 1) with a persistent volume at /var/lib/erp-aiatlasindia.

FROM node:24-bookworm-slim AS builder
WORKDIR /app

COPY package.json ./
COPY backend/package.json ./backend/
COPY database/package.json ./database/
COPY tally-connector/package.json ./tally-connector/
COPY frontend/package.json ./frontend/

# Install frontend build dependencies when building static SPA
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
ENV DATABASE_PATH=/var/lib/erp-aiatlasindia/erp_atlas.db
ENV FRONTEND_DIST_DIR=/app/frontend/dist
ENV AUTH_REQUIRED=true

COPY --from=builder /app/package.json ./package.json
COPY --from=builder /app/backend ./backend
COPY --from=builder /app/database ./database
COPY --from=builder /app/tally-connector ./tally-connector
COPY --from=builder /app/frontend/dist ./frontend/dist

RUN mkdir -p /var/lib/erp-aiatlasindia && chown -R node:node /app /var/lib/erp-aiatlasindia
USER node

EXPOSE 3001

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3001) + '/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "backend/src/index.ts"]
