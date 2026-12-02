# AI Atlas India ERP (`erp.aiatlasindia.com`)

Monorepo for **AI Atlas India ERP** — autonomous AI workflows for **TallyPrime / Tally.ERP 9**, **GST Reconciliation**, and **Inventory Reorder Forecasting**.

## Folder Structure

```text
erp-aiatlasindia/
├── frontend/          # React + TypeScript + Vite + Tailwind UI
├── backend/           # Node.js HTTP API server with strict CORS & SQLite persistence
├── tally-connector/   # TallyPrime / Tally.ERP 9 XML Port 9000 bridge & GSTIN/XML builders
├── database/          # SQLite schema (schema.sql), WAL connection manager & migrations
├── .env.example       # Root environment configuration template
├── .gitignore         # Excludes node_modules, dist, runtime DBs, .env files, OS binaries
├── .gitattributes     # Line endings and archive (export-ignore) exclusions
└── .dockerignore      # Excludes build, dependency, and runtime artifacts from containers
```

## Environment Setup

Copy the environment templates before running locally or deploying to `https://erp.aiatlasindia.com`:

- Root template: [`.env.example`](.env.example)
- Frontend: [`frontend/.env.example`](frontend/.env.example)
- Backend: [`backend/.env.example`](backend/.env.example)
- Tally Connector: [`tally-connector/.env.example`](tally-connector/.env.example)

### Production (`https://erp.aiatlasindia.com`) vs Local Development

| Setting | Local Development | Production (`erp.aiatlasindia.com`) |
| --- | --- | --- |
| `VITE_API_BASE_URL` | `http://localhost:3001` (or empty with Vite proxy) | `https://erp.aiatlasindia.com` |
| `API_BASE_URL` | `http://localhost:3001` | `https://erp.aiatlasindia.com` |
| `CORS_ALLOWED_ORIGINS` | `http://localhost:5173,http://127.0.0.1:5173` | `https://erp.aiatlasindia.com,https://www.erp.aiatlasindia.com` |
| `TALLY_HOST` / `TALLY_PORT` | `127.0.0.1` / `9000` | On-premise LAN Tally bridge host / `9000` |

## Commands

```bash
# Install workspace dependencies (requires Node.js >= 24)
npm install

# Initialize / run versioned SQLite migrations (starts empty, zero dummy business data)
npm run db:migrate

# Import real business records (CSV, JSON, or Tally XML)
npm run db:ingest -- --format json --file path/to/erp-data.json
npm run db:ingest -- --format csv --entity ledgers --company-code YOUR_CO --file path/to/ledgers.csv
npm run db:ingest -- --format csv --entity inventory_items --company-code YOUR_CO --file path/to/items.csv
npm run db:ingest -- --format tally-xml --file path/to/tally-export.xml

# Run backend API server (default port 3001)
npm run dev:backend

# Run frontend Vite dev server (default port 5173)
npm run dev:frontend

# Probe local TallyPrime XML Server on Port 9000
npm run dev:connector

# Run one bidirectional Tally Sync Bridge cycle (local TallyPort 9000 <-> Backend API)
npm run dev:connector -- --sync

# Run continuous Tally Sync Bridge polling every 60 seconds
npm run dev:connector -- --watch --interval 60

# Lint, typecheck, and build all workspaces
npm run lint
npm run build

# Run database, tally-connector, and backend verification suites
npm test
```

## Data & Sync Policy

No fake or hardcoded business data is seeded into the database. Populate records by:
1. Connecting `tally-connector` to your local TallyPrime / Tally.ERP 9 XML Server (Port 9000) and pushing to `POST /api/tally/sync`, or
2. Adding your company profile, SKUs, and invoices directly in the workspace UI.
