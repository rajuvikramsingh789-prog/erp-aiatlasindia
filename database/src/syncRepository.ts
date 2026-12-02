import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import {
  createTallySyncLog,
  getActiveCompany,
  recordAiAuditLog,
  upsertCompany,
  upsertGodown,
  upsertInventoryItem,
  upsertLedger,
  upsertVoucherWithItems,
  type CompanyInput,
  type GodownInput,
  type InventoryItemInput,
  type LedgerInput,
  type VoucherInput,
} from './repositories.ts';

export type SyncStatus = 'pending' | 'synced' | 'conflict' | 'failed';

export interface UnitInput {
  companyId: number;
  symbol: string;
  formalName?: string;
  decimalPlaces?: number;
  tallyGuid?: string;
  tallyAlterId?: string;
}

export function upsertUnit(db: DatabaseSync, input: UnitInput): { id: number } {
  const symbol = input.symbol.trim().toUpperCase();
  if (!symbol) throw new Error('Unit symbol is required');

  db.prepare(`
    INSERT INTO units (
      company_id, symbol, formal_name, decimal_places, tally_guid, tally_alter_id, sync_status, last_synced_at
    ) VALUES (?, ?, ?, ?, ?, ?, 'synced', datetime('now'))
    ON CONFLICT(company_id, symbol) DO UPDATE SET
      formal_name = CASE WHEN excluded.formal_name != '' THEN excluded.formal_name ELSE units.formal_name END,
      decimal_places = excluded.decimal_places,
      tally_guid = CASE WHEN excluded.tally_guid != '' THEN excluded.tally_guid ELSE units.tally_guid END,
      tally_alter_id = CASE WHEN excluded.tally_alter_id != '' THEN excluded.tally_alter_id ELSE units.tally_alter_id END,
      sync_status = 'synced',
      last_synced_at = datetime('now')
  `).run(
    input.companyId,
    symbol,
    (input.formalName || '').trim(),
    Number(input.decimalPlaces ?? 0),
    (input.tallyGuid || '').trim(),
    (input.tallyAlterId || '').trim()
  );

  return db
    .prepare('SELECT id FROM units WHERE company_id = ? AND symbol = ?')
    .get(input.companyId, symbol) as { id: number };
}

function hashPayload(value: unknown): string {
  return crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 16);
}

function upsertSyncRecord(
  db: DatabaseSync,
  input: {
    companyId: number;
    syncLogId: number;
    entityType: 'unit' | 'godown' | 'ledger' | 'stock_item' | 'voucher';
    localEntityId: number | null;
    entityKey: string;
    tallyGuid?: string;
    tallyVoucherNumber?: string;
    tallyAlterId?: string;
    direction: 'PULL_FROM_TALLY' | 'PUSH_TO_TALLY';
    syncStatus: SyncStatus;
    payloadHash: string;
    errorMessage?: string;
  }
): void {
  db.prepare(`
    INSERT INTO tally_sync_records (
      company_id, sync_log_id, entity_type, local_entity_id, entity_key,
      tally_guid, tally_voucher_number, tally_alter_id, direction, sync_status,
      payload_hash, error_message, synced_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), datetime('now'))
    ON CONFLICT(company_id, entity_type, entity_key) DO UPDATE SET
      sync_log_id = excluded.sync_log_id,
      local_entity_id = COALESCE(excluded.local_entity_id, tally_sync_records.local_entity_id),
      tally_guid = CASE WHEN excluded.tally_guid != '' THEN excluded.tally_guid ELSE tally_sync_records.tally_guid END,
      tally_voucher_number = CASE WHEN excluded.tally_voucher_number != '' THEN excluded.tally_voucher_number ELSE tally_sync_records.tally_voucher_number END,
      tally_alter_id = CASE WHEN excluded.tally_alter_id != '' THEN excluded.tally_alter_id ELSE tally_sync_records.tally_alter_id END,
      direction = excluded.direction,
      sync_status = excluded.sync_status,
      payload_hash = excluded.payload_hash,
      error_message = excluded.error_message,
      synced_at = CASE WHEN excluded.sync_status = 'synced' THEN datetime('now') ELSE tally_sync_records.synced_at END,
      updated_at = datetime('now')
  `).run(
    input.companyId,
    input.syncLogId,
    input.entityType,
    input.localEntityId,
    input.entityKey,
    (input.tallyGuid || '').trim(),
    (input.tallyVoucherNumber || '').trim(),
    (input.tallyAlterId || '').trim(),
    input.direction,
    input.syncStatus,
    input.payloadHash,
    input.errorMessage || ''
  );
}

export interface TallyPullBundle {
  company?: CompanyInput;
  units?: Array<Omit<UnitInput, 'companyId'>>;
  godowns?: Array<Omit<GodownInput, 'companyId'> & { tallyAlterId?: string }>;
  ledgers?: Array<Omit<LedgerInput, 'companyId'> & { tallyAlterId?: string }>;
  stockItems?: Array<Omit<InventoryItemInput, 'companyId'> & { tallyAlterId?: string }>;
  vouchers?: Array<Omit<VoucherInput, 'companyId'> & { tallyAlterId?: string }>;
  sourceRef?: string;
}

export interface TallyPullSummary {
  syncLogId: number;
  companyId: number;
  applied: {
    units: number;
    godowns: number;
    ledgers: number;
    stockItems: number;
    vouchers: number;
  };
  skippedIdempotent: number;
  conflicts: number;
  failed: number;
}

/**
 * Applies an idempotent TallyPrime pull snapshot into SQLite, tracking Tally GUIDs,
 * voucher numbers, alter IDs, conflicts, and timestamps.
 */
export function applyIdempotentTallyPull(
  db: DatabaseSync,
  bundle: TallyPullBundle
): TallyPullSummary {
  const applied = { units: 0, godowns: 0, ledgers: 0, stockItems: 0, vouchers: 0 };
  let skippedIdempotent = 0;
  let conflicts = 0;
  let failed = 0;
  const issueSummaries: string[] = [];

  db.exec('BEGIN IMMEDIATE;');
  let companyId = 0;
  try {
    if (bundle.company?.name?.trim()) {
      companyId = upsertCompany(db, bundle.company).id;
    } else {
      const active = getActiveCompany(db);
      if (!active) {
        throw new Error('No active company found. Include company metadata in Tally sync pull.');
      }
      companyId = active.id;
    }

    const syncLogId = createTallySyncLog(db, {
      companyId,
      syncDirection: 'IMPORT_FROM_TALLY',
      entityType: 'tally_pull_bundle',
      sourceFormat: 'XML',
      sourceRef: bundle.sourceRef || 'tally_sync_bridge',
      status: 'STARTED',
    });

    const getExistingSyncRecord = db.prepare(
      'SELECT tally_guid, payload_hash, local_entity_id FROM tally_sync_records WHERE company_id = ? AND entity_type = ? AND entity_key = ?'
    );

    // 1. Units
    for (const u of bundle.units || []) {
      const key = u.symbol.trim().toUpperCase();
      const payloadHash = hashPayload(u);
      const existing = getExistingSyncRecord.get(companyId, 'unit', key) as
        | { tally_guid: string; payload_hash: string; local_entity_id: number | null }
        | undefined;

      if (existing && existing.payload_hash === payloadHash && (!u.tallyGuid || existing.tally_guid === u.tallyGuid)) {
        skippedIdempotent++;
        db.prepare("UPDATE units SET last_synced_at = datetime('now') WHERE company_id = ? AND symbol = ?").run(
          companyId,
          key
        );
        continue;
      }

      const saved = upsertUnit(db, { ...u, companyId });
      upsertSyncRecord(db, {
        companyId,
        syncLogId,
        entityType: 'unit',
        localEntityId: saved.id,
        entityKey: key,
        tallyGuid: u.tallyGuid,
        tallyAlterId: u.tallyAlterId,
        direction: 'PULL_FROM_TALLY',
        syncStatus: 'synced',
        payloadHash,
      });
      applied.units++;
    }

    // 2. Godowns
    for (const g of bundle.godowns || []) {
      const key = g.name.trim();
      const payloadHash = hashPayload(g);
      const existing = getExistingSyncRecord.get(companyId, 'godown', key) as
        | { tally_guid: string; payload_hash: string; local_entity_id: number | null }
        | undefined;

      if (existing && existing.payload_hash === payloadHash && (!g.tallyGuid || existing.tally_guid === g.tallyGuid)) {
        skippedIdempotent++;
        db.prepare("UPDATE godowns SET last_synced_at = datetime('now') WHERE company_id = ? AND name = ?").run(
          companyId,
          key
        );
        continue;
      }

      const saved = upsertGodown(db, { ...g, companyId });
      db.prepare(
        "UPDATE godowns SET sync_status = 'synced', tally_alter_id = ?, last_synced_at = datetime('now') WHERE id = ?"
      ).run((g.tallyAlterId || '').trim(), saved.id);
      upsertSyncRecord(db, {
        companyId,
        syncLogId,
        entityType: 'godown',
        localEntityId: saved.id,
        entityKey: key,
        tallyGuid: g.tallyGuid,
        tallyAlterId: g.tallyAlterId,
        direction: 'PULL_FROM_TALLY',
        syncStatus: 'synced',
        payloadHash,
      });
      applied.godowns++;
    }

    // 3. Ledgers
    for (const l of bundle.ledgers || []) {
      const key = l.ledgerName.trim();
      const payloadHash = hashPayload(l);
      const existing = getExistingSyncRecord.get(companyId, 'ledger', key) as
        | { tally_guid: string; payload_hash: string; local_entity_id: number | null }
        | undefined;

      if (existing && existing.tally_guid && l.tallyGuid && existing.tally_guid !== l.tallyGuid) {
        conflicts++;
        upsertSyncRecord(db, {
          companyId,
          syncLogId,
          entityType: 'ledger',
          localEntityId: existing.local_entity_id,
          entityKey: key,
          tallyGuid: l.tallyGuid,
          tallyAlterId: l.tallyAlterId,
          direction: 'PULL_FROM_TALLY',
          syncStatus: 'conflict',
          payloadHash,
          errorMessage: `Tally GUID mismatch for ledger "${key}": local ${existing.tally_guid} vs incoming ${l.tallyGuid}`,
        });
        if (existing.local_entity_id) {
          db.prepare("UPDATE ledgers SET sync_status = 'conflict', sync_error = ? WHERE id = ?").run(
            `GUID mismatch (${existing.tally_guid} vs ${l.tallyGuid})`,
            existing.local_entity_id
          );
        }
        continue;
      }

      if (existing && existing.payload_hash === payloadHash) {
        skippedIdempotent++;
        db.prepare("UPDATE ledgers SET last_synced_at = datetime('now') WHERE company_id = ? AND ledger_name = ?").run(
          companyId,
          key
        );
        continue;
      }

      const saved = upsertLedger(db, { ...l, companyId });
      db.prepare(
        "UPDATE ledgers SET sync_status = 'synced', tally_alter_id = ?, sync_error = '', last_synced_at = datetime('now') WHERE id = ?"
      ).run((l.tallyAlterId || '').trim(), saved.id);
      upsertSyncRecord(db, {
        companyId,
        syncLogId,
        entityType: 'ledger',
        localEntityId: saved.id,
        entityKey: key,
        tallyGuid: l.tallyGuid,
        tallyAlterId: l.tallyAlterId,
        direction: 'PULL_FROM_TALLY',
        syncStatus: 'synced',
        payloadHash,
      });
      applied.ledgers++;
    }

    // 4. Stock Items
    for (const s of bundle.stockItems || []) {
      const key = s.sku.trim().toUpperCase();
      const payloadHash = hashPayload(s);
      const existing = getExistingSyncRecord.get(companyId, 'stock_item', key) as
        | { tally_guid: string; payload_hash: string; local_entity_id: number | null }
        | undefined;

      if (existing && existing.tally_guid && s.tallyGuid && existing.tally_guid !== s.tallyGuid) {
        conflicts++;
        upsertSyncRecord(db, {
          companyId,
          syncLogId,
          entityType: 'stock_item',
          localEntityId: existing.local_entity_id,
          entityKey: key,
          tallyGuid: s.tallyGuid,
          tallyAlterId: s.tallyAlterId,
          direction: 'PULL_FROM_TALLY',
          syncStatus: 'conflict',
          payloadHash,
          errorMessage: `Tally GUID mismatch for SKU "${key}"`,
        });
        if (existing.local_entity_id) {
          db.prepare("UPDATE inventory_items SET sync_status = 'conflict', sync_error = ? WHERE id = ?").run(
            `GUID mismatch (${existing.tally_guid} vs ${s.tallyGuid})`,
            existing.local_entity_id
          );
        }
        continue;
      }

      if (existing && existing.payload_hash === payloadHash) {
        skippedIdempotent++;
        db.prepare("UPDATE inventory_items SET last_synced_at = datetime('now') WHERE company_id = ? AND sku = ?").run(
          companyId,
          key
        );
        continue;
      }

      const saved = upsertInventoryItem(db, { ...s, companyId });
      db.prepare(
        "UPDATE inventory_items SET sync_status = 'synced', tally_alter_id = ?, sync_error = '', last_synced_at = datetime('now') WHERE id = ?"
      ).run((s.tallyAlterId || '').trim(), saved.id);
      upsertSyncRecord(db, {
        companyId,
        syncLogId,
        entityType: 'stock_item',
        localEntityId: saved.id,
        entityKey: key,
        tallyGuid: s.tallyGuid,
        tallyAlterId: s.tallyAlterId,
        direction: 'PULL_FROM_TALLY',
        syncStatus: 'synced',
        payloadHash,
      });
      applied.stockItems++;
    }

    // 5. Vouchers (GUID + voucher_type + voucher_number idempotency & conflict detection)
    for (const v of bundle.vouchers || []) {
      const entityKey = `${v.voucherType}::${v.voucherNumber.trim()}`;
      const payloadHash = hashPayload(v);

      try {
        const existingVoucher = db
          .prepare(
            'SELECT id, tally_voucher_guid, sync_status FROM vouchers WHERE company_id = ? AND voucher_type = ? AND voucher_number = ?'
          )
          .get(companyId, v.voucherType, v.voucherNumber.trim()) as
          | { id: number; tally_voucher_guid: string; sync_status: SyncStatus }
          | undefined;

        const existingRecord = getExistingSyncRecord.get(companyId, 'voucher', entityKey) as
          | { tally_guid: string; payload_hash: string; local_entity_id: number | null }
          | undefined;

        const existingByGuid =
          !existingVoucher && v.tallyVoucherGuid
            ? (db
                .prepare(
                  'SELECT id, voucher_type, voucher_number, tally_voucher_guid, sync_status FROM vouchers WHERE company_id = ? AND tally_voucher_guid = ?'
                )
                .get(companyId, v.tallyVoucherGuid.trim()) as
                | {
                    id: number;
                    voucher_type: string;
                    voucher_number: string;
                    tally_voucher_guid: string;
                    sync_status: SyncStatus;
                  }
                | undefined)
            : undefined;

        if (existingByGuid) {
          conflicts++;
          const msg = `Tally GUID ${v.tallyVoucherGuid} already linked to ${existingByGuid.voucher_type} #${existingByGuid.voucher_number} (incoming #${v.voucherNumber})`;
          issueSummaries.push(msg);
          db.prepare("UPDATE vouchers SET sync_status = 'conflict', sync_error = ? WHERE id = ?").run(
            msg,
            existingByGuid.id
          );
          upsertSyncRecord(db, {
            companyId,
            syncLogId,
            entityType: 'voucher',
            localEntityId: existingByGuid.id,
            entityKey,
            tallyGuid: v.tallyVoucherGuid,
            tallyVoucherNumber: v.voucherNumber.trim(),
            tallyAlterId: v.tallyAlterId,
            direction: 'PULL_FROM_TALLY',
            syncStatus: 'conflict',
            payloadHash,
            errorMessage: msg,
          });
          continue;
        }

        if (
          existingVoucher &&
          existingVoucher.tally_voucher_guid &&
          v.tallyVoucherGuid &&
          existingVoucher.tally_voucher_guid !== v.tallyVoucherGuid
        ) {
          conflicts++;
          const msg = `Tally GUID conflict (${existingVoucher.tally_voucher_guid} vs ${v.tallyVoucherGuid}) for ${entityKey}`;
          issueSummaries.push(msg);
          db.prepare("UPDATE vouchers SET sync_status = 'conflict', sync_error = ? WHERE id = ?").run(
            msg,
            existingVoucher.id
          );
          upsertSyncRecord(db, {
            companyId,
            syncLogId,
            entityType: 'voucher',
            localEntityId: existingVoucher.id,
            entityKey,
            tallyGuid: v.tallyVoucherGuid,
            tallyVoucherNumber: v.voucherNumber.trim(),
            tallyAlterId: v.tallyAlterId,
            direction: 'PULL_FROM_TALLY',
            syncStatus: 'conflict',
            payloadHash,
            errorMessage: msg,
          });
          continue;
        }

        if (existingVoucher && !existingVoucher.tally_voucher_guid && existingVoucher.sync_status === 'pending') {
          // Local ERP created voucher not yet pushed to Tally, colliding on voucher number!
          conflicts++;
          const msg = `Voucher number ${v.voucherNumber} exists both locally (pending push) and in Tally`;
          issueSummaries.push(msg);
          db.prepare("UPDATE vouchers SET sync_status = 'conflict', sync_error = ? WHERE id = ?").run(
            msg,
            existingVoucher.id
          );
          upsertSyncRecord(db, {
            companyId,
            syncLogId,
            entityType: 'voucher',
            localEntityId: existingVoucher.id,
            entityKey,
            tallyGuid: v.tallyVoucherGuid,
            tallyVoucherNumber: v.voucherNumber.trim(),
            tallyAlterId: v.tallyAlterId,
            direction: 'PULL_FROM_TALLY',
            syncStatus: 'conflict',
            payloadHash,
            errorMessage: msg,
          });
          continue;
        }

        if (existingRecord && existingRecord.payload_hash === payloadHash) {
          skippedIdempotent++;
          db.prepare("UPDATE vouchers SET last_synced_at = datetime('now') WHERE id = ?").run(
            existingRecord.local_entity_id
          );
          continue;
        }

        const saved = upsertVoucherWithItems(db, {
          ...v,
          companyId,
          tallySyncStatus: 'Synced',
        });
        db.prepare(
          "UPDATE vouchers SET sync_status = 'synced', tally_sync_status = 'Synced', tally_alter_id = ?, sync_error = '', last_synced_at = datetime('now') WHERE id = ?"
        ).run((v.tallyAlterId || '').trim(), saved.voucherId);

        upsertSyncRecord(db, {
          companyId,
          syncLogId,
          entityType: 'voucher',
          localEntityId: saved.voucherId,
          entityKey,
          tallyGuid: v.tallyVoucherGuid,
          tallyVoucherNumber: v.voucherNumber.trim(),
          tallyAlterId: v.tallyAlterId,
          direction: 'PULL_FROM_TALLY',
          syncStatus: 'synced',
          payloadHash,
        });
        applied.vouchers++;
      } catch (err) {
        failed++;
        upsertSyncRecord(db, {
          companyId,
          syncLogId,
          entityType: 'voucher',
          localEntityId: null,
          entityKey,
          tallyGuid: v.tallyVoucherGuid,
          tallyVoucherNumber: v.voucherNumber.trim(),
          direction: 'PULL_FROM_TALLY',
          syncStatus: 'failed',
          payloadHash,
          errorMessage: err instanceof Error ? err.message : String(err),
        });
      }
    }

    const totalApplied = Object.values(applied).reduce((a, b) => a + b, 0);
    const finalStatus = failed > 0 || conflicts > 0 ? (totalApplied > 0 ? 'PARTIAL' : 'FAILED') : 'SUCCESS';
    db.prepare(`
      UPDATE tally_sync_logs SET
        status = ?,
        records_processed = ?,
        records_failed = ?,
        error_message = ?,
        payload_summary = ?,
        completed_at = datetime('now')
      WHERE id = ?
    `).run(
      finalStatus,
      totalApplied + skippedIdempotent,
      failed + conflicts,
      issueSummaries.slice(0, 5).join(' | '),
      JSON.stringify({ applied, skippedIdempotent, conflicts, failed }),
      syncLogId
    );

    recordAiAuditLog(db, {
      companyId,
      module: 'tally_sync',
      action: 'pull_sync',
      outputSummary: `Tally pull ${finalStatus}: applied=${totalApplied}, idempotentSkipped=${skippedIdempotent}, conflicts=${conflicts}, failed=${failed}`,
      referencedEntityType: 'tally_sync_logs',
      referencedEntityId: String(syncLogId),
    });

    db.exec('COMMIT;');
    return { syncLogId, companyId, applied, skippedIdempotent, conflicts, failed };
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
}

export function getPendingVouchersForTallyPush(db: DatabaseSync, limit = 25) {
  const company = getActiveCompany(db);
  if (!company) return { company: null, vouchers: [] };

  const vouchers = db
    .prepare(
      `SELECT * FROM vouchers WHERE company_id = ? AND sync_status = 'pending' ORDER BY voucher_date ASC, id ASC LIMIT ?`
    )
    .all(company.id, limit) as Array<Record<string, unknown>>;

  const itemsStmt = db.prepare('SELECT * FROM voucher_items WHERE voucher_id = ? ORDER BY line_no ASC');
  return {
    company: { id: company.id, name: company.name, gstin: company.gstin },
    vouchers: vouchers.map((v) => ({
      ...v,
      items: itemsStmt.all(v.id as number),
    })),
  };
}

export interface VoucherPushAck {
  voucherId: number;
  status: 'synced' | 'conflict' | 'failed';
  tallyGuid?: string;
  tallyAlterId?: string;
  errorMessage?: string;
}

export function acknowledgeTallyVoucherPushes(db: DatabaseSync, acks: VoucherPushAck[]) {
  const company = getActiveCompany(db);
  if (!company) throw new Error('No active company found');

  db.exec('BEGIN IMMEDIATE;');
  try {
    const syncLogId = createTallySyncLog(db, {
      companyId: company.id,
      syncDirection: 'EXPORT_TO_TALLY',
      entityType: 'vouchers',
      sourceFormat: 'XML',
      sourceRef: 'tally_sync_bridge',
      status: 'STARTED',
    });

    let syncedCount = 0;
    let failedCount = 0;
    const errorSummaries: string[] = [];

    for (const ack of acks) {
      if (ack.status === 'synced' && ack.errorMessage?.trim()) {
        throw new Error(`Invalid sync ack for voucher ${ack.voucherId}: cannot report status='synced' with errorMessage`);
      }

      const voucher = db
        .prepare('SELECT id, voucher_type, voucher_number, tally_voucher_guid, sync_status FROM vouchers WHERE id = ? AND company_id = ?')
        .get(ack.voucherId, company.id) as
        | { id: number; voucher_type: string; voucher_number: string; tally_voucher_guid: string; sync_status: SyncStatus }
        | undefined;
      if (!voucher) continue;

      if (
        voucher.sync_status === 'synced' &&
        ack.status === 'synced' &&
        voucher.tally_voucher_guid &&
        ack.tallyGuid &&
        voucher.tally_voucher_guid === ack.tallyGuid.trim()
      ) {
        // Idempotent duplicate ack
        syncedCount++;
        continue;
      }

      const legacyStatus =
        ack.status === 'synced' ? 'Synced' : ack.status === 'failed' ? 'Failed' : 'Pending';

      db.prepare(`
        UPDATE vouchers SET
          sync_status = ?,
          tally_sync_status = ?,
          tally_voucher_guid = CASE WHEN ? != '' THEN ? ELSE tally_voucher_guid END,
          tally_alter_id = CASE WHEN ? != '' THEN ? ELSE tally_alter_id END,
          sync_error = ?,
          last_synced_at = datetime('now'),
          updated_at = datetime('now')
        WHERE id = ?
      `).run(
        ack.status,
        legacyStatus,
        (ack.tallyGuid || '').trim(),
        (ack.tallyGuid || '').trim(),
        (ack.tallyAlterId || '').trim(),
        (ack.tallyAlterId || '').trim(),
        ack.errorMessage || '',
        voucher.id
      );

      upsertSyncRecord(db, {
        companyId: company.id,
        syncLogId,
        entityType: 'voucher',
        localEntityId: voucher.id,
        entityKey: `${voucher.voucher_type}::${voucher.voucher_number}`,
        tallyGuid: ack.tallyGuid,
        tallyVoucherNumber: voucher.voucher_number,
        tallyAlterId: ack.tallyAlterId,
        direction: 'PUSH_TO_TALLY',
        syncStatus: ack.status,
        payloadHash: '',
        errorMessage: ack.errorMessage,
      });

      if (ack.status === 'synced') {
        syncedCount++;
      } else {
        failedCount++;
        if (ack.errorMessage) {
          errorSummaries.push(`${voucher.voucher_type} #${voucher.voucher_number}: ${ack.errorMessage}`);
        }
      }
    }

    const logStatus = failedCount === 0 ? 'SUCCESS' : syncedCount > 0 ? 'PARTIAL' : 'FAILED';
    db.prepare(`
      UPDATE tally_sync_logs SET
        status = ?,
        records_processed = ?,
        records_failed = ?,
        error_message = ?,
        completed_at = datetime('now')
      WHERE id = ?
    `).run(logStatus, syncedCount, failedCount, errorSummaries.slice(0, 5).join(' | '), syncLogId);

    recordAiAuditLog(db, {
      companyId: company.id,
      module: 'tally_sync',
      action: 'push_ack',
      outputSummary: `Tally push ack: ${syncedCount} synced, ${failedCount} failed/conflict`,
      referencedEntityType: 'tally_sync_logs',
      referencedEntityId: String(syncLogId),
    });

    db.exec('COMMIT;');
    return { syncLogId, syncedCount, failedCount };
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
}

export function resetVoucherForResync(db: DatabaseSync, voucherId: number) {
  const res = db
    .prepare(
      "UPDATE vouchers SET sync_status = 'pending', tally_sync_status = 'Pending', sync_error = '', updated_at = datetime('now') WHERE id = ?"
    )
    .run(voucherId);
  if (res.changes === 0) throw new Error(`Voucher not found: ${voucherId}`);
  return { voucherId, syncStatus: 'pending' as SyncStatus };
}

export function getTallySyncDashboard(db: DatabaseSync) {
  const company = getActiveCompany(db);
  if (!company) {
    return {
      company: null,
      counts: { pending: 0, synced: 0, conflict: 0, failed: 0 },
      records: [],
      logs: [],
      unitsCount: 0,
    };
  }

  const voucherStats = db
    .prepare(`
      SELECT
        SUM(CASE WHEN sync_status = 'pending' THEN 1 ELSE 0 END) as pending,
        SUM(CASE WHEN sync_status = 'synced' THEN 1 ELSE 0 END) as synced,
        SUM(CASE WHEN sync_status = 'conflict' THEN 1 ELSE 0 END) as conflict,
        SUM(CASE WHEN sync_status = 'failed' THEN 1 ELSE 0 END) as failed
      FROM vouchers
      WHERE company_id = ?
    `)
    .get(company.id) as {
    pending: number | null;
    synced: number | null;
    conflict: number | null;
    failed: number | null;
  };

  const records = db
    .prepare('SELECT * FROM tally_sync_records WHERE company_id = ? ORDER BY updated_at DESC, id DESC LIMIT 50')
    .all(company.id);

  const logs = db
    .prepare('SELECT * FROM tally_sync_logs WHERE company_id = ? ORDER BY id DESC LIMIT 20')
    .all(company.id);

  const unitsCount = (
    db.prepare('SELECT COUNT(*) as cnt FROM units WHERE company_id = ?').get(company.id) as { cnt: number }
  ).cnt;

  return {
    company: { id: company.id, name: company.name, gstin: company.gstin },
    counts: {
      pending: voucherStats.pending ?? 0,
      synced: voucherStats.synced ?? 0,
      conflict: voucherStats.conflict ?? 0,
      failed: voucherStats.failed ?? 0,
    },
    records,
    logs,
    unitsCount,
  };
}
