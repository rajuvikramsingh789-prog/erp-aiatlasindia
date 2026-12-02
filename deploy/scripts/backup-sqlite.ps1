param(
  [string]$DatabasePath = $(if ($env:DATABASE_PATH) { $env:DATABASE_PATH } else { "C:\erp-aiatlasindia\data\erp_atlas.db" }),
  [string]$BackupDir = $(if ($env:BACKUP_DIR) { $env:BACKUP_DIR } else { "C:\erp-aiatlasindia\backups" }),
  [int]$RetentionDays = 14,
  [string]$RestoreFrom = ""
)

$ErrorActionPreference = "Stop"

if ($RestoreFrom) {
  if (-not (Test-Path -LiteralPath $RestoreFrom)) {
    throw "Backup file not found: $RestoreFrom"
  }
  $DestDir = Split-Path -Parent $DatabasePath
  if ($DestDir -and -not (Test-Path -LiteralPath $DestDir)) {
    New-Item -ItemType Directory -Path $DestDir -Force | Out-Null
  }
  foreach ($Suffix in @("", "-wal", "-shm")) {
    $Candidate = "$DatabasePath$Suffix"
    if (Test-Path -LiteralPath $Candidate) {
      Remove-Item -LiteralPath $Candidate -Force
    }
  }
  Copy-Item -LiteralPath $RestoreFrom -Destination $DatabasePath -Force
  $env:ERP_RESTORE_PATH = $DatabasePath
  try {
    $RestoreScript = @'
import { DatabaseSync } from 'node:sqlite';
const restoredPath = process.env.ERP_RESTORE_PATH;
const check = new DatabaseSync(restoredPath, { readOnly: true });
const integrity = check.prepare('PRAGMA integrity_check').get();
const tables = check.prepare("SELECT COUNT(*) as cnt FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").get();
check.close();
if (!integrity || Object.values(integrity)[0] !== 'ok') {
  throw new Error('Restored database integrity_check failed');
}
console.log('Verified SQLite restore:', restoredPath, 'tables=' + tables.cnt);
'@
    $RestoreScript | node --input-type=module -
    if ($LASTEXITCODE -ne 0) { throw "Restore integrity verification failed" }
  } finally {
    Remove-Item Env:\ERP_RESTORE_PATH -ErrorAction SilentlyContinue
  }
  exit 0
}

if (-not (Test-Path -LiteralPath $DatabasePath)) {
  throw "Database file not found: $DatabasePath"
}

if (-not (Test-Path -LiteralPath $BackupDir)) {
  New-Item -ItemType Directory -Path $BackupDir -Force | Out-Null
}

$Timestamp = (Get-Date).ToUniversalTime().ToString("yyyyMMddTHHmmssZ")
$TargetFile = Join-Path $BackupDir "erp_atlas_$Timestamp.db"

$env:ERP_BACKUP_SRC = $DatabasePath
$env:ERP_BACKUP_DST = $TargetFile
try {
  $BackupScript = @'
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
'@
  $BackupScript | node --input-type=module -
  if ($LASTEXITCODE -ne 0) { throw "Backup creation failed" }
} finally {
  Remove-Item Env:\ERP_BACKUP_SRC -ErrorAction SilentlyContinue
  Remove-Item Env:\ERP_BACKUP_DST -ErrorAction SilentlyContinue
}

$Cutoff = (Get-Date).AddDays(-$RetentionDays)
Get-ChildItem -Path $BackupDir -Filter "erp_atlas_*.db" |
  Where-Object { $_.LastWriteTime -lt $Cutoff } |
  Remove-Item -Force
