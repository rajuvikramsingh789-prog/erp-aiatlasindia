import crypto from 'node:crypto';
import type { DbClient } from './dbClient.ts';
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

export async function upsertUnit(db: DbClient, input: UnitInput): Promise<{ id: number }> {
  const symbol = input.symbol.trim().toUpperCase();
  if (!symbol) throw new Error('Unit symbol is required');

  await db.execute(
    `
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
  `,
    [
      input.companyId,
      symbol,
      (input.formalName || '').trim(),
      Number(input.decimalPlaces ?? 0),
      (input.tallyGuid || '').trim(),
      (input.tallyAlterId || '').trim(),
    ]
  );

  const row = await db.queryOne<{ id: number }>(
    'SELECT id FROM units WHERE company_id = ? AND symbol = ?',
    [input.companyId, symbol]
  );
  if (!row) throw new Error(`Failed to resolve unit "${symbol}"`);
  return row;
}

function hashPayload(value: unknown): string {
  return crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 16);
}

async function upsertSyncRecord(
  db: DbClient,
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
): Promise<void> {
  await db.execute(
    `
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
  `,
    [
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
      input.errorMessage || '',
    ]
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
 * Applies an idempotent TallyPrime pull snapshot into the database, tracking Tally GUIDs,
 * voucher numbers, alter IDs, conflicts, and timestamps.
 */
export async function applyIdempotentTallyPull(
  db: DbClient,
  bundle: TallyPullBundle
): Promise<TallyPullSummary> {
  return db.transaction(async (tx) => {
    const applied = { units: 0, godowns: 0, ledgers: 0, stockItems: 0, vouchers: 0 };
    let skippedIdempotent = 0;
    let conflicts = 0;
    let failed = 0;
    const issueSummaries: string[] = [];

    let companyId = 0;
    if (bundle.company?.name?.trim()) {
      companyId = (await upsertCompany(tx, bundle.company)).id;
    } else {
      const active = await getActiveCompany(tx);
      if (!active) {
        throw new Error('No active company found. Include company metadata in Tally sync pull.');
      }
      companyId = active.id;
    }

    const syncLogId = await createTallySyncLog(tx, {
      companyId,
      syncDirection: 'IMPORT_FROM_TALLY',
      entityType: 'tally_pull_bundle',
      sourceFormat: 'XML',
      sourceRef: bundle.sourceRef || 'tally_sync_bridge',
      status: 'STARTED',
    });

    const getExistingSyncRecord = (entityType: string, entityKey: string) =>
      tx.queryOne<{ tally_guid: string; payload_hash: string; local_entity_id: number | null }>(
        'SELECT tally_guid, payload_hash, local_entity_id FROM tally_sync_records WHERE company_id = ? AND entity_type = ? AND entity_key = ?',
        [companyId, entityType, entityKey]
      );

    // 1. Units
    for (const u of bundle.units || []) {
      const key = u.symbol.trim().toUpperCase();
      const payloadHash = hashPayload(u);
      const existing = await getExistingSyncRecord('unit', key);

      if (existing && existing.payload_hash === payloadHash && (!u.tallyGuid || existing.tally_guid === u.tallyGuid)) {
        skippedIdempotent++;
        await tx.execute("UPDATE units SET last_synced_at = datetime('now') WHERE company_id = ? AND symbol = ?", [
          companyId,
          key,
        ]);
        continue;
      }

      const saved = await upsertUnit(tx, { ...u, companyId });
      await upsertSyncRecord(tx, {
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
      const existing = await getExistingSyncRecord('godown', key);

      if (existing && existing.payload_hash === payloadHash && (!g.tallyGuid || existing.tally_guid === g.tallyGuid)) {
        skippedIdempotent++;
        await tx.execute("UPDATE godowns SET last_synced_at = datetime('now') WHERE company_id = ? AND name = ?", [
          companyId,
          key,
        ]);
        continue;
      }

      const saved = await upsertGodown(tx, { ...g, companyId });
      await tx.execute(
        "UPDATE godowns SET sync_status = 'synced', tally_alter_id = ?, last_synced_at = datetime('now') WHERE id = ?",
        [(g.tallyAlterId || '').trim(), saved.id]
      );
      await upsertSyncRecord(tx, {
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
      const existing = await getExistingSyncRecord('ledger', key);

      if (existing && existing.tally_guid && l.tallyGuid && existing.tally_guid !== l.tallyGuid) {
        conflicts++;
        await upsertSyncRecord(tx, {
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
          await tx.execute("UPDATE ledgers SET sync_status = 'conflict', sync_error = ? WHERE id = ?", [
            `GUID mismatch (${existing.tally_guid} vs ${l.tallyGuid})`,
            existing.local_entity_id,
          ]);
        }
        continue;
      }

      if (existing && existing.payload_hash === payloadHash) {
        skippedIdempotent++;
        await tx.execute("UPDATE ledgers SET last_synced_at = datetime('now') WHERE company_id = ? AND ledger_name = ?", [
          companyId,
          key,
        ]);
        continue;
      }

      const saved = await upsertLedger(tx, { ...l, companyId });
      await tx.execute(
        "UPDATE ledgers SET sync_status = 'synced', tally_alter_id = ?, sync_error = '', last_synced_at = datetime('now') WHERE id = ?",
        [(l.tallyAlterId || '').trim(), saved.id]
      );
      await upsertSyncRecord(tx, {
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
      const existing = await getExistingSyncRecord('stock_item', key);

      if (existing && existing.tally_guid && s.tallyGuid && existing.tally_guid !== s.tallyGuid) {
        conflicts++;
        await upsertSyncRecord(tx, {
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
          await tx.execute("UPDATE inventory_items SET sync_status = 'conflict', sync_error = ? WHERE id = ?", [
            `GUID mismatch (${existing.tally_guid} vs ${s.tallyGuid})`,
            existing.local_entity_id,
          ]);
        }
        continue;
      }

      if (existing && existing.payload_hash === payloadHash) {
        skippedIdempotent++;
        await tx.execute("UPDATE inventory_items SET last_synced_at = datetime('now') WHERE company_id = ? AND sku = ?", [
          companyId,
          key,
        ]);
        continue;
      }

      const saved = await upsertInventoryItem(tx, { ...s, companyId });
      await tx.execute(
        "UPDATE inventory_items SET sync_status = 'synced', tally_alter_id = ?, sync_error = '', last_synced_at = datetime('now') WHERE id = ?",
        [(s.tallyAlterId || '').trim(), saved.id]
      );
      await upsertSyncRecord(tx, {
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
        const existingVoucher = await tx.queryOne<{
          id: number;
          tally_voucher_guid: string;
          sync_status: SyncStatus;
        }>(
          'SELECT id, tally_voucher_guid, sync_status FROM vouchers WHERE company_id = ? AND voucher_type = ? AND voucher_number = ?',
          [companyId, v.voucherType, v.voucherNumber.trim()]
        );

        const existingRecord = await getExistingSyncRecord('voucher', entityKey);

        const existingByGuid =
          !existingVoucher && v.tallyVoucherGuid
            ? await tx.queryOne<{
                id: number;
                voucher_type: string;
                voucher_number: string;
                tally_voucher_guid: string;
                sync_status: SyncStatus;
              }>(
                'SELECT id, voucher_type, voucher_number, tally_voucher_guid, sync_status FROM vouchers WHERE company_id = ? AND tally_voucher_guid = ?',
                [companyId, v.tallyVoucherGuid.trim()]
              )
            : undefined;

        if (existingByGuid) {
          conflicts++;
          const msg = `Tally GUID ${v.tallyVoucherGuid} already linked to ${existingByGuid.voucher_type} #${existingByGuid.voucher_number} (incoming #${v.voucherNumber})`;
          issueSummaries.push(msg);
          await tx.execute("UPDATE vouchers SET sync_status = 'conflict', sync_error = ? WHERE id = ?", [
            msg,
            existingByGuid.id,
          ]);
          await upsertSyncRecord(tx, {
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
          await tx.execute("UPDATE vouchers SET sync_status = 'conflict', sync_error = ? WHERE id = ?", [
            msg,
            existingVoucher.id,
          ]);
          await upsertSyncRecord(tx, {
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
          await tx.execute("UPDATE vouchers SET sync_status = 'conflict', sync_error = ? WHERE id = ?", [
            msg,
            existingVoucher.id,
          ]);
          await upsertSyncRecord(tx, {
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
          await tx.execute("UPDATE vouchers SET last_synced_at = datetime('now') WHERE id = ?", [
            existingRecord.local_entity_id,
          ]);
          continue;
        }

        const saved = await upsertVoucherWithItems(tx, {
          ...v,
          companyId,
          tallySyncStatus: 'Synced',
        });
        await tx.execute(
          "UPDATE vouchers SET sync_status = 'synced', tally_sync_status = 'Synced', tally_alter_id = ?, sync_error = '', last_synced_at = datetime('now') WHERE id = ?",
          [(v.tallyAlterId || '').trim(), saved.voucherId]
        );

        await upsertSyncRecord(tx, {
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
        await upsertSyncRecord(tx, {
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
    await tx.execute(
      `
      UPDATE tally_sync_logs SET
        status = ?,
        records_processed = ?,
        records_failed = ?,
        error_message = ?,
        payload_summary = ?,
        completed_at = datetime('now')
      WHERE id = ?
    `,
      [
        finalStatus,
        totalApplied + skippedIdempotent,
        failed + conflicts,
        issueSummaries.slice(0, 5).join(' | '),
        JSON.stringify({ applied, skippedIdempotent, conflicts, failed }),
        syncLogId,
      ]
    );

    await recordAiAuditLog(tx, {
      companyId,
      module: 'tally_sync',
      action: 'pull_sync',
      outputSummary: `Tally pull ${finalStatus}: applied=${totalApplied}, idempotentSkipped=${skippedIdempotent}, conflicts=${conflicts}, failed=${failed}`,
      referencedEntityType: 'tally_sync_logs',
      referencedEntityId: String(syncLogId),
    });

    return { syncLogId, companyId, applied, skippedIdempotent, conflicts, failed };
  });
}

export async function getPendingVouchersForTallyPush(db: DbClient, limit = 25) {
  const company = await getActiveCompany(db);
  if (!company) return { company: null, vouchers: [] };

  const vouchers = await db.queryAll<Record<string, unknown>>(
    `SELECT * FROM vouchers WHERE company_id = ? AND sync_status = 'pending' ORDER BY voucher_date ASC, id ASC LIMIT ?`,
    [company.id, limit]
  );

  const hydratedVouchers = [];
  for (const v of vouchers) {
    const items = await db.queryAll(
      'SELECT * FROM voucher_items WHERE voucher_id = ? ORDER BY line_no ASC',
      [v.id as number]
    );
    hydratedVouchers.push({ ...v, items });
  }

  return {
    company: { id: company.id, name: company.name, gstin: company.gstin },
    vouchers: hydratedVouchers,
  };
}

export interface VoucherPushAck {
  voucherId: number;
  status: 'synced' | 'conflict' | 'failed';
  tallyGuid?: string;
  tallyAlterId?: string;
  errorMessage?: string;
}

export async function acknowledgeTallyVoucherPushes(db: DbClient, acks: VoucherPushAck[]) {
  const company = await getActiveCompany(db);
  if (!company) throw new Error('No active company found');

  return db.transaction(async (tx) => {
    const syncLogId = await createTallySyncLog(tx, {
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

      const voucher = await tx.queryOne<{
        id: number;
        voucher_type: string;
        voucher_number: string;
        tally_voucher_guid: string;
        sync_status: SyncStatus;
      }>(
        'SELECT id, voucher_type, voucher_number, tally_voucher_guid, sync_status FROM vouchers WHERE id = ? AND company_id = ?',
        [ack.voucherId, company.id]
      );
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

      await tx.execute(
        `
        UPDATE vouchers SET
          sync_status = ?,
          tally_sync_status = ?,
          tally_voucher_guid = CASE WHEN ? != '' THEN ? ELSE tally_voucher_guid END,
          tally_alter_id = CASE WHEN ? != '' THEN ? ELSE tally_alter_id END,
          sync_error = ?,
          last_synced_at = datetime('now'),
          updated_at = datetime('now')
        WHERE id = ?
      `,
        [
          ack.status,
          legacyStatus,
          (ack.tallyGuid || '').trim(),
          (ack.tallyGuid || '').trim(),
          (ack.tallyAlterId || '').trim(),
          (ack.tallyAlterId || '').trim(),
          ack.errorMessage || '',
          voucher.id,
        ]
      );

      await upsertSyncRecord(tx, {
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
    await tx.execute(
      `
      UPDATE tally_sync_logs SET
        status = ?,
        records_processed = ?,
        records_failed = ?,
        error_message = ?,
        completed_at = datetime('now')
      WHERE id = ?
    `,
      [logStatus, syncedCount, failedCount, errorSummaries.slice(0, 5).join(' | '), syncLogId]
    );

    await recordAiAuditLog(tx, {
      companyId: company.id,
      module: 'tally_sync',
      action: 'push_ack',
      outputSummary: `Tally push ack: ${syncedCount} synced, ${failedCount} failed/conflict`,
      referencedEntityType: 'tally_sync_logs',
      referencedEntityId: String(syncLogId),
    });

    return { syncLogId, syncedCount, failedCount };
  });
}

export async function resetVoucherForResync(db: DbClient, voucherId: number) {
  const res = await db.execute(
    "UPDATE vouchers SET sync_status = 'pending', tally_sync_status = 'Pending', sync_error = '', updated_at = datetime('now') WHERE id = ?",
    [voucherId]
  );
  if (res.changes === 0) throw new Error(`Voucher not found: ${voucherId}`);
  return { voucherId, syncStatus: 'pending' as SyncStatus };
}

export async function getTallySyncDashboard(db: DbClient) {
  const company = await getActiveCompany(db);
  if (!company) {
    return {
      company: null,
      counts: { pending: 0, synced: 0, conflict: 0, failed: 0 },
      records: [],
      logs: [],
      unitsCount: 0,
    };
  }

  const voucherStats = await db.queryOne<{
    pending: number | null;
    synced: number | null;
    conflict: number | null;
    failed: number | null;
  }>(
    `
      SELECT
        SUM(CASE WHEN sync_status = 'pending' THEN 1 ELSE 0 END) as pending,
        SUM(CASE WHEN sync_status = 'synced' THEN 1 ELSE 0 END) as synced,
        SUM(CASE WHEN sync_status = 'conflict' THEN 1 ELSE 0 END) as conflict,
        SUM(CASE WHEN sync_status = 'failed' THEN 1 ELSE 0 END) as failed
      FROM vouchers
      WHERE company_id = ?
    `,
    [company.id]
  );

  const records = await db.queryAll(
    'SELECT * FROM tally_sync_records WHERE company_id = ? ORDER BY updated_at DESC, id DESC LIMIT 50',
    [company.id]
  );

  const logs = await db.queryAll(
    'SELECT * FROM tally_sync_logs WHERE company_id = ? ORDER BY id DESC LIMIT 20',
    [company.id]
  );

  const unitsRow = await db.queryOne<{ cnt: number }>(
    'SELECT COUNT(*) as cnt FROM units WHERE company_id = ?',
    [company.id]
  );

  return {
    company: { id: company.id, name: company.name, gstin: company.gstin },
    counts: {
      pending: voucherStats?.pending ?? 0,
      synced: voucherStats?.synced ?? 0,
      conflict: voucherStats?.conflict ?? 0,
      failed: voucherStats?.failed ?? 0,
    },
    records,
    logs,
    unitsCount: unitsRow?.cnt ?? 0,
  };
}
