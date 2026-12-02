# Production Deployment Guide — `erp.aiatlasindia.com`

Complete step-by-step guide to deploy **AI Atlas India ERP** (`frontend`, `backend`, `database`, and on-premise `tally-connector`) on Ubuntu/Debian Linux (and Windows for the on-premise TallyPrime Sync Bridge).

---

## 1. Architecture & Requirements

- **Domain**: `https://erp.aiatlasindia.com`
- **Runtime**: **Node.js >= 24** (native TypeScript execution + built-in `node:sqlite` + built-in `node:crypto`/`node:http`). Verify with `node -v`.
- **Reverse Proxy**: Nginx + Let's Encrypt Certbot TLS 1.2/1.3.
- **Database**: SQLite in WAL mode (single-instance backend process only so write locks remain serialized).
- **On-Premise Tally Bridge**: Runs on the Windows machine hosting TallyPrime XML Server (`http://127.0.0.1:9000`) and pushes/pulls over HTTPS to `https://erp.aiatlasindia.com/api/tally/sync/*` using shared token authentication.

---

## 2. Server Preparation & Code Checkout

```bash
sudo adduser --system --group --home /opt/erp-aiatlasindia erp
sudo mkdir -p /opt/erp-aiatlasindia /var/lib/erp-aiatlasindia /var/log/erp-aiatlasindia /var/backups/erp-aiatlasindia /etc/erp-aiatlasindia
sudo chown -R erp:erp /opt/erp-aiatlasindia /var/lib/erp-aiatlasindia /var/log/erp-aiatlasindia /var/backups/erp-aiatlasindia

# Deploy application source under /opt/erp-aiatlasindia and install dependencies
cd /opt/erp-aiatlasindia
npm ci --workspaces --if-present
```

---

## 3. Environment Configuration (Secrets & CORS)

Generate cryptographically random secrets for JWT session signing and Tally Sync Bridge authentication:

```bash
node -e "console.log('AUTH_JWT_SECRET=' + require('crypto').randomBytes(48).toString('hex'))"
node -e "console.log('TALLY_SYNC_SECRET=' + require('crypto').randomBytes(32).toString('hex'))"
```

Create `/etc/erp-aiatlasindia/backend.env` (mode `0600`, owned by `erp:erp`):

```ini
NODE_ENV=production
HOST=127.0.0.1
PORT=3001
PUBLIC_DOMAIN=https://erp.aiatlasindia.com
API_BASE_URL=https://erp.aiatlasindia.com
CORS_ALLOWED_ORIGINS=https://erp.aiatlasindia.com,https://www.erp.aiatlasindia.com,https://erp-aiatlasindia.vercel.app
DATABASE_PATH=/var/lib/erp-aiatlasindia/erp_atlas.db
FRONTEND_DIST_DIR=/opt/erp-aiatlasindia/frontend/dist

# Security & Rate Limiting
AUTH_JWT_SECRET=<paste-96-char-hex-secret>
AUTH_REQUIRED=true
RATE_LIMIT_WINDOW_MS=60000
RATE_LIMIT_MAX=300
RATE_LIMIT_AUTH_MAX=20

# Tally Sync Bridge Shared Secret (must match on-premise Tally Sync Bridge)
TALLY_SYNC_SECRET=<paste-64-char-hex-secret>
```

> **Note**: When `NODE_ENV=production`, the backend refuses to start if `AUTH_JWT_SECRET` is missing or shorter than 32 characters.

Create `/opt/erp-aiatlasindia/frontend/.env.production` before building static assets:

```ini
VITE_API_BASE_URL=https://erp.aiatlasindia.com
VITE_APP_DOMAIN=erp.aiatlasindia.com
VITE_PORTAL_URL=https://aiatlasindia.com
```

---

## 4. Database Migrations, Build & Verification

Run migrations against `/var/lib/erp-aiatlasindia/erp_atlas.db`, type-check all packages, build the Vite frontend bundle, and run all automated tests:

```bash
cd /opt/erp-aiatlasindia
DATABASE_PATH=/var/lib/erp-aiatlasindia/erp_atlas.db npm run db:migrate
npm run lint
npm run build
npm test
```

Ensure all workspace ownership remains on `erp:erp`:

```bash
sudo chown -R erp:erp /opt/erp-aiatlasindia /var/lib/erp-aiatlasindia
```

---

## 5. Process Manager Setup (systemd OR PM2 OR Docker / Render Persistent Disk)

Choose **either** `systemd` (recommended on Ubuntu/Debian VPS), **PM2**, **Docker**, or the **Render Blueprint** (`render.yaml`, which mounts a persistent disk at `/var/lib/erp-aiatlasindia` and sets `HOST=0.0.0.0`).

### Option C: Render / Docker Container (Persistent Volume + Separate Vercel Frontend)

If deploying the frontend separately on **Vercel** (`https://erp-aiatlasindia.vercel.app`) and the persistent backend on **Render** (`render.yaml`) or any Docker host:

1. Deploy `render.yaml` (single Web Service instance `numInstances: 1` with persistent disk `/var/lib/erp-aiatlasindia` and `HOST=0.0.0.0`), or run Docker with a named persistent volume:
   ```bash
   docker build -t erp-aiatlasindia .
   docker run -d --name erp-aiatlasindia-api -p 3001:3001 \
     -v erp_sqlite_data:/var/lib/erp-aiatlasindia \
     -e AUTH_JWT_SECRET="<96-hex>" -e TALLY_SYNC_SECRET="<64-hex>" \
     -e CORS_ALLOWED_ORIGINS="https://erp.aiatlasindia.com,https://www.erp.aiatlasindia.com,https://erp-aiatlasindia.vercel.app" \
     erp-aiatlasindia
   ```
2. Point `erp.aiatlasindia.com` CNAME/A record to the deployed backend service (or set `VITE_API_BASE_URL` in **Vercel Project Settings -> Environment Variables -> Production** to your backend HTTPS URL and redeploy Vercel).
3. Copy your existing `database/data/erp_atlas.db` to `/var/lib/erp-aiatlasindia/erp_atlas.db` (preserving `Av Hardware` records) or import via authenticated `POST /api/ingest`.

### Option A: systemd Service (Recommended on VPS)

```bash
sudo cp /opt/erp-aiatlasindia/deploy/systemd/erp-aiatlasindia.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now erp-aiatlasindia.service
sudo systemctl status erp-aiatlasindia.service
sudo journalctl -u erp-aiatlasindia.service -f
```

### Option B: PM2 Process Manager

```bash
sudo npm install -g pm2
sudo -u erp pm2 start /opt/erp-aiatlasindia/deploy/ecosystem.config.cjs --env production
sudo -u erp pm2 save
sudo env PATH=$PATH:/usr/bin pm2 startup systemd -u erp --hp /opt/erp-aiatlasindia
```

Verify the local API responds before configuring Nginx:

```bash
curl -fsS http://127.0.0.1:3001/api/health
```

---

## 6. Nginx Reverse Proxy & Certbot SSL Certificate

1. Install Nginx & Certbot, issue the SSL certificate for `erp.aiatlasindia.com` and `www.erp.aiatlasindia.com`:

```bash
sudo apt update && sudo apt install -y nginx certbot python3-certbot-nginx
sudo mkdir -p /var/www/certbot
sudo certbot certonly --nginx -d erp.aiatlasindia.com -d www.erp.aiatlasindia.com
```

2. Install the site configuration from `deploy/nginx/erp.aiatlasindia.com.conf`:

```bash
sudo cp /opt/erp-aiatlasindia/deploy/nginx/erp.aiatlasindia.com.conf /etc/nginx/sites-available/erp.aiatlasindia.com.conf
sudo ln -sf /etc/nginx/sites-available/erp.aiatlasindia.com.conf /etc/nginx/sites-enabled/erp.aiatlasindia.com.conf
sudo rm -f /etc/nginx/sites-enabled/default
sudo nginx -t
sudo systemctl reload nginx
```

3. Test public HTTPS & Certbot auto-renewal:

```bash
curl -fsS https://erp.aiatlasindia.com/api/health
sudo certbot renew --dry-run
```

---

## 7. Initial Admin Bootstrap & Importing Real Business Data

1. Open `https://erp.aiatlasindia.com` in your browser and click **Auth / Admin** -> **Create Admin & Sign In** (calls `POST /api/auth/bootstrap`).
   - Provision additional **Accountant** and **Inventory Manager** users via `POST /api/users`.
2. Import real Tally XML, CSV, or JSON masters and transactions using `POST /api/ingest` (Admin token required) or the CLI ingestion script:

```bash
DATABASE_PATH=/var/lib/erp-aiatlasindia/erp_atlas.db npm run db:ingest -- --format tally-xml --file /path/to/MasterAndVouchers.xml
```

---

## 8. Automated SQLite Backups & Restore Verification

1. Configure daily online WAL-safe backups (`VACUUM INTO` + `PRAGMA integrity_check`) via `deploy/scripts/backup-sqlite.sh`:

```bash
sudo chmod +x /opt/erp-aiatlasindia/deploy/scripts/backup-sqlite.sh
sudo -u erp DATABASE_PATH=/var/lib/erp-aiatlasindia/erp_atlas.db /opt/erp-aiatlasindia/deploy/scripts/backup-sqlite.sh
```

2. Add a daily cron job (`crontab -u erp -e`) at `02:15 UTC`:

```cron
15 2 * * * DATABASE_PATH=/var/lib/erp-aiatlasindia/erp_atlas.db BACKUP_DIR=/var/backups/erp-aiatlasindia RETENTION_DAYS=14 /opt/erp-aiatlasindia/deploy/scripts/backup-sqlite.sh >> /var/log/erp-aiatlasindia/backup.log 2>&1
```

3. **Restore procedure**:

```bash
sudo systemctl stop erp-aiatlasindia.service
gunzip -c /var/backups/erp-aiatlasindia/erp_atlas_<TIMESTAMP>.db.gz > /var/lib/erp-aiatlasindia/erp_atlas.db
rm -f /var/lib/erp-aiatlasindia/erp_atlas.db-wal /var/lib/erp-aiatlasindia/erp_atlas.db-shm
sudo chown erp:erp /var/lib/erp-aiatlasindia/erp_atlas.db
sudo systemctl start erp-aiatlasindia.service
```

---

## 9. On-Premise TallyPrime Sync Bridge Setup (Windows Host)

Run this agent on the Windows workstation/server where TallyPrime is running with **F12 / Connectivity -> Client/Server** enabled on **Port 9000**.

1. Verify TallyPrime port `9000` locally and set environment variables on Windows:

```powershell
$env:BACKEND_API_URL = "https://erp.aiatlasindia.com"
$env:TALLY_SYNC_TOKEN = "<same-secret-as-TALLY_SYNC_SECRET>"
$env:TALLY_HOST = "127.0.0.1"
$env:TALLY_PORT = "9000"
$env:TALLY_COMPANY_NAME = "<Exact Company Name in TallyPrime>"
```

2. Run a one-shot connectivity probe & bidirectional sync test:

```powershell
node tally-connector/src/index.ts
node tally-connector/src/index.ts --sync
```

3. Start the continuous polling agent (60-second interval, or register with Windows Task Scheduler / NSSM):

```powershell
node tally-connector/src/index.ts --watch --interval 60
```

4. Monitor sync status, pending push queue, conflicts, and retry logs in the web UI under **AI & Tally** or via `GET /api/tally/sync/dashboard`.
