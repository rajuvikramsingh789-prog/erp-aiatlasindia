#!/usr/bin/env bash
set -euo pipefail

# Consistent online SQLite WAL backup using Node.js built-in node:sqlite (VACUUM INTO)
DB_PATH="${DATABASE_PATH:-/var/lib/erp-aiatlasindia/erp_atlas.db}"
BACKUP_DIR="${BACKUP_DIR:-/var/backups/erp-aiatlasindia}"
RETENTION_DAYS="${RETENTION_DAYS:-14}"
TIMESTAMP="$(date -u +%Y%m%dT%H%M%SZ)"
TARGET_FILE="${BACKUP_DIR}/erp_atlas_${TIMESTAMP}.db"

if [ ! -f "$DB_PATH" ]; then
  echo "Database file not found: $DB_PATH" >&2
  exit 1
fi

mkdir -p "$BACKUP_DIR"

ERP_BACKUP_SRC="$DB_PATH" ERP_BACKUP_DST="$TARGET_FILE" node --input-type=module - <<'EOF'
import { DatabaseSync } from 'node:sqlite';
const src = process.env.ERP_BACKUP_SRC;
const dst = process.env.ERP_BACKUP_DST;
const db = new DatabaseSync(src, { readOnly: false });
db.exec('PRAGMA busy_timeout = 5000;');
const escapedDst = dst.replace(/'/g, "''");
db.exec(`VACUUM INTO '${escapedDst}'`);
const check = new DatabaseSync(dst, { readOnly: true });
const integrity = check.prepare('PRAGMA integrity_check').get();
check.close();
db.close();
if (!integrity || Object.values(integrity)[0] !== 'ok') {
  throw new Error('Backup integrity_check failed');
}
console.log('Verified SQLite backup created:', dst);
EOF

gzip -f "$TARGET_FILE"
find "$BACKUP_DIR" -name 'erp_atlas_*.db.gz' -type f -mtime +"$RETENTION_DAYS" -delete
echo "Backup archived: ${TARGET_FILE}.gz (retention=${RETENTION_DAYS}d)"
