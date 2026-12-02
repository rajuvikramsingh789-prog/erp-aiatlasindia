import type { DbClient } from '../../../database/src/index.ts';
import { getActiveCompany } from '../../../database/src/index.ts';

export interface StockSummaryItem {
  id: number;
  sku: string;
  itemName: string;
  category: string;
  hsnSac: string;
  uom: string;
  taxRate: number;
  unitCost: number;
  sellingPrice: number;
  openingStock: number;
  totalIn: number;
  totalOut: number;
  currentStock: number;
  reorderLevel: number;
  safetyStock: number;
  godownName: string;
  storageBin: string;
  stockValue: number;
  isLowStock: boolean;
}

export async function getCurrentStockSummaryReport(
  db: DbClient,
  filters?: { category?: string; search?: string }
) {
  const company = await getActiveCompany(db);
  if (!company) {
    return {
      company: null,
      items: [] as StockSummaryItem[],
      summary: { totalItems: 0, totalUnits: 0, totalStockValue: 0, lowStockCount: 0 },
    };
  }

  const clauses = ['i.company_id = ?'];
  const params: (string | number)[] = [company.id];

  if (filters?.category && filters.category !== 'All') {
    clauses.push('i.category = ?');
    params.push(filters.category);
  }
  if (filters?.search?.trim()) {
    const q = `%${filters.search.trim().toLowerCase()}%`;
    clauses.push('(LOWER(i.sku) LIKE ? OR LOWER(i.item_name) LIKE ? OR LOWER(i.hsn_sac) LIKE ?)');
    params.push(q, q, q);
  }

  const rows = await db.queryAll<{
    id: number;
    sku: string;
    item_name: string;
    category: string;
    hsn_sac: string;
    uom: string;
    tax_rate: number;
    unit_cost: number;
    selling_price: number;
    opening_stock: number;
    current_stock: number;
    reorder_level: number;
    safety_stock: number;
    storage_bin: string;
    godown_name: string;
    total_in: number;
    total_out: number;
  }>(
    `
      SELECT
        i.id, i.sku, i.item_name, i.category, i.hsn_sac, i.uom, i.tax_rate,
        i.unit_cost, i.selling_price, i.opening_stock, i.current_stock,
        i.reorder_level, i.safety_stock, i.storage_bin,
        COALESCE(MAX(g.name), '') as godown_name,
        COALESCE(SUM(CASE WHEN sm.movement_type = 'IN' THEN sm.quantity ELSE 0 END), 0) as total_in,
        COALESCE(SUM(CASE WHEN sm.movement_type = 'OUT' THEN sm.quantity ELSE 0 END), 0) as total_out
      FROM inventory_items i
      LEFT JOIN godowns g ON g.id = i.primary_godown_id
      LEFT JOIN stock_movements sm ON sm.item_id = i.id
      WHERE ${clauses.join(' AND ')}
      GROUP BY i.id, i.sku, i.item_name, i.category, i.hsn_sac, i.uom, i.tax_rate,
               i.unit_cost, i.selling_price, i.opening_stock, i.current_stock,
               i.reorder_level, i.safety_stock, i.storage_bin
      ORDER BY i.sku ASC
    `,
    params
  );

  const items: StockSummaryItem[] = rows.map((r) => ({
    id: r.id,
    sku: r.sku,
    itemName: r.item_name,
    category: r.category,
    hsnSac: r.hsn_sac,
    uom: r.uom,
    taxRate: r.tax_rate,
    unitCost: r.unit_cost,
    sellingPrice: r.selling_price,
    openingStock: r.opening_stock,
    totalIn: r.total_in,
    totalOut: r.total_out,
    currentStock: r.current_stock,
    reorderLevel: r.reorder_level,
    safetyStock: r.safety_stock,
    godownName: r.godown_name,
    storageBin: r.storage_bin,
    stockValue: Math.round(r.current_stock * r.unit_cost * 100) / 100,
    isLowStock: r.current_stock <= r.reorder_level,
  }));

  return {
    company: { id: company.id, name: company.name, gstin: company.gstin },
    items,
    summary: {
      totalItems: items.length,
      totalUnits: items.reduce((s, i) => s + i.currentStock, 0),
      totalStockValue: Math.round(items.reduce((s, i) => s + i.stockValue, 0) * 100) / 100,
      lowStockCount: items.filter((i) => i.isLowStock).length,
    },
  };
}

export async function getLowStockReorderReport(db: DbClient) {
  const company = await getActiveCompany(db);
  if (!company) {
    return {
      company: null,
      items: [],
      summary: { outOfStockCount: 0, criticalCount: 0, totalEstimatedOrderValue: 0 },
    };
  }

  const rows = await db.queryAll<{
    id: number;
    sku: string;
    item_name: string;
    category: string;
    hsn_sac: string;
    uom: string;
    unit_cost: number;
    current_stock: number;
    reorder_level: number;
    safety_stock: number;
    lead_time_days: number;
    monthly_velocity: number;
    godown_name: string;
  }>(
    `
      SELECT i.*, COALESCE(g.name, '') as godown_name
      FROM inventory_items i
      LEFT JOIN godowns g ON g.id = i.primary_godown_id
      WHERE i.company_id = ? AND (i.current_stock <= i.reorder_level OR i.current_stock <= 0)
      ORDER BY (i.current_stock - i.reorder_level) ASC, i.sku ASC
    `,
    [company.id]
  );

  const items = rows.map((r) => {
    const shortfall = Math.max(0, r.reorder_level - r.current_stock);
    const targetBuffer = r.reorder_level + r.safety_stock;
    const suggestedOrderQty = Math.max(1, Math.ceil(targetBuffer - r.current_stock));
    const estimatedOrderValue = Math.round(suggestedOrderQty * r.unit_cost * 100) / 100;
    const severity =
      r.current_stock <= 0
        ? 'OUT_OF_STOCK'
        : r.current_stock <= r.reorder_level * 0.5
        ? 'CRITICAL'
        : 'REORDER';

    return {
      id: r.id,
      sku: r.sku,
      itemName: r.item_name,
      category: r.category,
      hsnSac: r.hsn_sac,
      uom: r.uom,
      unitCost: r.unit_cost,
      currentStock: r.current_stock,
      reorderLevel: r.reorder_level,
      safetyStock: r.safety_stock,
      leadTimeDays: r.lead_time_days,
      godownName: r.godown_name,
      shortfall,
      suggestedOrderQty,
      estimatedOrderValue,
      severity,
    };
  });

  return {
    company: { id: company.id, name: company.name },
    items,
    summary: {
      outOfStockCount: items.filter((i) => i.severity === 'OUT_OF_STOCK').length,
      criticalCount: items.filter((i) => i.severity === 'CRITICAL').length,
      totalEstimatedOrderValue: Math.round(items.reduce((s, i) => s + i.estimatedOrderValue, 0) * 100) / 100,
    },
  };
}

export async function getStockMovementLedgerReport(
  db: DbClient,
  filters?: { sku?: string; movementType?: string; limit?: number }
) {
  const company = await getActiveCompany(db);
  if (!company) {
    return { company: null, movements: [] };
  }

  const clauses = ['sm.company_id = ?'];
  const params: (string | number)[] = [company.id];

  if (filters?.sku?.trim()) {
    clauses.push('UPPER(i.sku) = ?');
    params.push(filters.sku.trim().toUpperCase());
  }
  if (filters?.movementType && filters.movementType !== 'ALL') {
    clauses.push('sm.movement_type = ?');
    params.push(filters.movementType);
  }

  const limit = Math.min(200, Math.max(1, Number(filters?.limit || 100)));
  params.push(limit);

  const movements = await db.queryAll(
    `
      SELECT
        sm.id, sm.movement_type, sm.quantity, sm.unit_rate,
        sm.reference_type, sm.reference_id, sm.narration, sm.moved_at,
        i.sku, i.item_name, i.uom,
        COALESCE(sg.name, '') as source_godown_name,
        COALESCE(dg.name, '') as destination_godown_name
      FROM stock_movements sm
      JOIN inventory_items i ON i.id = sm.item_id
      LEFT JOIN godowns sg ON sg.id = sm.source_godown_id
      LEFT JOIN godowns dg ON dg.id = sm.destination_godown_id
      WHERE ${clauses.join(' AND ')}
      ORDER BY sm.moved_at DESC, sm.id DESC
      LIMIT ?
    `,
    params
  );

  return {
    company: { id: company.id, name: company.name },
    movements,
  };
}

export async function getPartyLedgerStatementReport(db: DbClient, ledgerId: number) {
  const company = await getActiveCompany(db);
  if (!company) {
    return null;
  }

  const ledger = await db.queryOne<{
    id: number;
    ledger_name: string;
    ledger_group: string;
    gstin: string;
    state_name: string;
    city: string;
    opening_balance: number;
    opening_balance_type: 'Dr' | 'Cr';
    current_balance: number;
    credit_limit: number;
    credit_days: number;
  }>('SELECT * FROM ledgers WHERE id = ? AND company_id = ?', [ledgerId, company.id]);

  if (!ledger) {
    return null;
  }

  const vouchers = await db.queryAll<{
    id: number;
    voucher_type: string;
    voucher_number: string;
    voucher_date: string;
    reference_number: string;
    taxable_amount: number;
    total_tax_amount: number;
    grand_total: number;
    narration: string;
    tally_sync_status: string;
  }>(
    `
      SELECT id, voucher_type, voucher_number, voucher_date, reference_number,
             taxable_amount, total_tax_amount, grand_total, narration, tally_sync_status
      FROM vouchers
      WHERE company_id = ? AND party_ledger_id = ?
      ORDER BY voucher_date ASC, id ASC
    `,
    [company.id, ledger.id]
  );

  // Signed running balance: positive = Dr, negative = Cr
  let runningSigned =
    ledger.opening_balance_type === 'Cr' ? -ledger.opening_balance : ledger.opening_balance;
  let totalDebit = 0;
  let totalCredit = 0;

  const entries = vouchers.map((v) => {
    let debit = 0;
    let credit = 0;

    if (v.voucher_type === 'Sales' || v.voucher_type === 'Payment') {
      debit = v.grand_total;
    } else if (v.voucher_type === 'Purchase' || v.voucher_type === 'Receipt') {
      credit = v.grand_total;
    }

    totalDebit += debit;
    totalCredit += credit;
    runningSigned = Math.round((runningSigned + debit - credit + Number.EPSILON) * 100) / 100;

    return {
      voucherId: v.id,
      voucherDate: v.voucher_date,
      voucherType: v.voucher_type,
      voucherNumber: v.voucher_number,
      referenceNumber: v.reference_number,
      narration: v.narration,
      debit,
      credit,
      balanceAmount: Math.abs(runningSigned),
      balanceType: runningSigned >= 0 ? 'Dr' : 'Cr',
      tallySyncStatus: v.tally_sync_status,
    };
  });

  return {
    company: { id: company.id, name: company.name, gstin: company.gstin },
    ledger: {
      id: ledger.id,
      ledgerName: ledger.ledger_name,
      ledgerGroup: ledger.ledger_group,
      gstin: ledger.gstin,
      stateName: ledger.state_name,
      city: ledger.city,
      openingBalance: ledger.opening_balance,
      openingBalanceType: ledger.opening_balance_type,
      currentBalance: ledger.current_balance,
      creditLimit: ledger.credit_limit,
      creditDays: ledger.credit_days,
    },
    entries,
    summary: {
      openingBalance: ledger.opening_balance,
      openingBalanceType: ledger.opening_balance_type,
      totalDebit: Math.round(totalDebit * 100) / 100,
      totalCredit: Math.round(totalCredit * 100) / 100,
      closingBalance: Math.abs(runningSigned),
      closingBalanceType: runningSigned >= 0 ? 'Dr' : 'Cr',
    },
  };
}
