import type { DatabaseSync } from 'node:sqlite';
import { computeInventoryIntelligence } from '../inventoryIntelligence.ts';
import {
  computeDateBounds,
  extractDateRange,
  extractLookbackDays,
  formatInrServer,
  type ActiveCompany,
  type AiCitation,
  type DraftPayload,
} from './types.ts';

export function handleSkuMarginQuery(
  db: DatabaseSync,
  company: ActiveCompany,
  queryText: string
): DraftPayload {
  const skuMatch = queryText.match(/SKU-[A-Z0-9-]+/i);
  const queryPlan = skuMatch
    ? 'SELECT id, sku, item_name, uom, current_stock, q3_revenue, q4_revenue, q3_cogs, q4_cogs, q3_units, q4_units FROM inventory_items WHERE company_id = ? AND UPPER(sku) = ?'
    : 'SELECT id, sku, item_name, uom, current_stock, q3_revenue, q4_revenue, q3_cogs, q4_cogs, q3_units, q4_units FROM inventory_items WHERE company_id = ? ORDER BY q4_revenue DESC LIMIT 1';
  const queryParams: (string | number)[] = skuMatch ? [company.id, skuMatch[0].toUpperCase()] : [company.id];

  const sku = db.prepare(queryPlan).get(...queryParams) as
    | {
        id: number;
        sku: string;
        item_name: string;
        uom: string;
        current_stock: number;
        q3_revenue: number;
        q4_revenue: number;
        q3_cogs: number;
        q4_cogs: number;
        q3_units: number;
        q4_units: number;
      }
    | undefined;

  if (!sku) {
    return {
      query: queryText,
      pillLabel: 'SKU Margin Analysis',
      category: 'margin',
      timestamp: new Date().toISOString(),
      aiSummary: skuMatch
        ? `No matching inventory record exists in the database for ${skuMatch[0].toUpperCase()}.`
        : 'No inventory records exist in the database yet.',
      type: 'empty',
      queryPlan,
      queryParams,
      sourceTables: ['inventory_items'],
      sourceRecordCount: 0,
      dateRange: { minDate: null, maxDate: null },
      aggregates: [],
      citations: [],
    };
  }

  if (sku.q3_revenue === 0 && sku.q4_revenue === 0) {
    const voucherLines = db
      .prepare(
        `SELECT v.id as voucher_id, v.voucher_type, v.voucher_number, v.voucher_date,
                vi.quantity, vi.rate, vi.taxable_value, vi.line_total
         FROM voucher_items vi
         JOIN vouchers v ON v.id = vi.voucher_id
         WHERE v.company_id = ? AND (vi.item_id = ? OR UPPER(vi.sku) = ?)
         ORDER BY v.voucher_date DESC`
      )
      .all(company.id, sku.id, sku.sku.toUpperCase()) as Array<{
      voucher_id: number;
      voucher_type: string;
      voucher_number: string;
      voucher_date: string;
      quantity: number;
      rate: number;
      taxable_value: number;
      line_total: number;
    }>;

    if (voucherLines.length === 0) {
      return {
        query: queryText,
        pillLabel: `SKU Margin (${sku.sku})`,
        category: 'margin',
        timestamp: new Date().toISOString(),
        aiSummary: `Record ${sku.sku} (${sku.item_name}) exists in the database with ${sku.current_stock} ${sku.uom} on hand, but has ₹0 recorded Q3/Q4 revenue or linked voucher transactions.`,
        type: 'empty',
        queryPlan,
        queryParams,
        sourceTables: ['inventory_items', 'voucher_items', 'vouchers'],
        sourceRecordCount: 1,
        dateRange: { minDate: null, maxDate: null },
        aggregates: [{ label: 'Current Stock', value: `${sku.current_stock} ${sku.uom}`, rawValue: sku.current_stock }],
        citations: [{ entityType: 'inventory_items', id: sku.id, label: sku.sku }],
      };
    }

    const salesLines = voucherLines.filter((l) => l.voucher_type === 'Sales');
    const purchaseLines = voucherLines.filter((l) => l.voucher_type === 'Purchase');
    const salesRev = salesLines.reduce((s, l) => s + l.taxable_value, 0);
    const salesQty = salesLines.reduce((s, l) => s + l.quantity, 0);
    const purchCost = purchaseLines.reduce((s, l) => s + l.taxable_value, 0);
    const purchQty = purchaseLines.reduce((s, l) => s + l.quantity, 0);
    const avgCost = purchQty > 0 ? purchCost / purchQty : 0;
    const estCogs = avgCost * salesQty;
    const grossMargin = salesRev - estCogs;
    const bounds = computeDateBounds(voucherLines.map((v) => v.voucher_date));

    return {
      query: queryText,
      pillLabel: `SKU Real Transaction Margin (${sku.sku})`,
      category: 'margin',
      timestamp: new Date().toISOString(),
      aiSummary: `Computed from ${voucherLines.length} posted voucher line(s) for ${sku.sku} (${bounds.minDate} to ${bounds.maxDate}): Sales taxable revenue ${formatInrServer(salesRev)} (${salesQty} ${sku.uom}), weighted purchase cost ${formatInrServer(estCogs)}, gross margin ${formatInrServer(grossMargin)}.`,
      type: 'table',
      queryPlan:
        'SELECT v.id, v.voucher_type, v.voucher_number, v.voucher_date, vi.quantity, vi.rate, vi.taxable_value FROM voucher_items vi JOIN vouchers v ON v.id = vi.voucher_id WHERE v.company_id = ? AND (vi.item_id = ? OR UPPER(vi.sku) = ?)',
      queryParams: [company.id, sku.id, sku.sku.toUpperCase()],
      sourceTables: ['inventory_items', 'voucher_items', 'vouchers'],
      sourceRecordCount: voucherLines.length,
      dateRange: bounds,
      aggregates: [
        { label: 'Sales Revenue', value: formatInrServer(salesRev), rawValue: salesRev },
        { label: 'Gross Margin', value: formatInrServer(grossMargin), rawValue: grossMargin },
        { label: 'Units Sold', value: `${salesQty} ${sku.uom}`, rawValue: salesQty },
      ],
      citations: voucherLines.map((v) => ({
        entityType: 'vouchers',
        id: v.voucher_id,
        label: `${v.voucher_type} #${v.voucher_number} (${v.quantity} ${sku.uom})`,
        date: v.voucher_date,
        amount: v.taxable_value,
      })),
      tableData: {
        headers: ['Voucher No', 'Type', 'Date', 'Qty', 'Unit Rate', 'Taxable Value'],
        rows: voucherLines.map((v) => [
          v.voucher_number,
          v.voucher_type,
          v.voucher_date,
          `${v.quantity} ${sku.uom}`,
          formatInrServer(v.rate),
          formatInrServer(v.taxable_value),
        ]),
        totalRow: [
          `Margin: ${salesRev > 0 ? ((grossMargin / salesRev) * 100).toFixed(1) : '0.0'}%`,
          `${voucherLines.length} lines`,
          `${bounds.minDate}..${bounds.maxDate}`,
          `Sold ${salesQty}`,
          `Bought ${purchQty}`,
          formatInrServer(grossMargin),
        ],
      },
    };
  }

  const q3Profit = sku.q3_revenue - sku.q3_cogs;
  const q4Profit = sku.q4_revenue - sku.q4_cogs;
  const q3MarginPct = sku.q3_revenue > 0 ? Number(((q3Profit / sku.q3_revenue) * 100).toFixed(1)) : 0;
  const q4MarginPct = sku.q4_revenue > 0 ? Number(((q4Profit / sku.q4_revenue) * 100).toFixed(1)) : 0;
  const marginDelta = (q4MarginPct - q3MarginPct).toFixed(1);

  return {
    query: queryText,
    pillLabel: `Q3 vs Q4 Gross Margin (${sku.sku})`,
    category: 'margin',
    timestamp: new Date().toISOString(),
    aiSummary: `From inventory_items #${sku.id} (${sku.sku}): Gross Margin shifted by ${Number(marginDelta) >= 0 ? '+' : ''}${marginDelta}% in Q4 (${q3MarginPct}% → ${q4MarginPct}%). Q4 revenue: ${formatInrServer(sku.q4_revenue)}, Q4 profit: ${formatInrServer(q4Profit)}.`,
    type: 'chart',
    queryPlan,
    queryParams,
    sourceTables: ['inventory_items'],
    sourceRecordCount: 1,
    dateRange: { minDate: null, maxDate: null },
    aggregates: [
      { label: 'Q4 Revenue', value: formatInrServer(sku.q4_revenue), rawValue: sku.q4_revenue },
      { label: 'Q4 Gross Profit', value: formatInrServer(q4Profit), rawValue: q4Profit },
      { label: 'Q4 Margin %', value: `${q4MarginPct}%`, rawValue: q4MarginPct },
    ],
    citations: [
      {
        entityType: 'inventory_items',
        id: sku.id,
        label: `${sku.sku} (${sku.item_name})`,
        amount: sku.q4_revenue,
      },
    ],
    chartData: {
      title: `Quarterly Performance: ${sku.sku} (${sku.item_name})`,
      metrics: [
        { label: 'Gross Sales Revenue', q3: sku.q3_revenue, q4: sku.q4_revenue, unit: '₹' },
        { label: 'Cost of Goods Sold (COGS)', q3: sku.q3_cogs, q4: sku.q4_cogs, unit: '₹' },
        { label: 'Gross Profit Margin', q3: q3Profit, q4: q4Profit, unit: '₹' },
        { label: 'Gross Margin %', q3: q3MarginPct, q4: q4MarginPct, unit: '%' },
        { label: 'Volume Units Sold', q3: sku.q3_units, q4: sku.q4_units, unit: sku.uom },
      ],
      notes: `Current stock on hand: ${sku.current_stock} ${sku.uom}.`,
    },
  };
}

export function handleGstQuery(
  db: DatabaseSync,
  company: ActiveCompany,
  queryText: string
): DraftPayload {
  const lower = queryText.toLowerCase();
  const isGstr2bOnly =
    lower.includes('2b') || lower.includes('itc') || lower.includes('mismatch') || lower.includes('vendor');

  if (isGstr2bOnly) {
    const queryPlan =
      "SELECT id, party_name, voucher_number, voucher_date, total_tax_amount, gstr2b_status, gstr2b_action FROM vouchers WHERE company_id = ? AND voucher_type = 'Purchase' ORDER BY voucher_date DESC, id DESC";
    const queryParams: (string | number)[] = [company.id];
    const rows = db.prepare(queryPlan).all(...queryParams) as Array<{
      id: number;
      party_name: string;
      voucher_number: string;
      voucher_date: string;
      total_tax_amount: number;
      gstr2b_status: string;
      gstr2b_action: string;
    }>;

    if (rows.length === 0) {
      return {
        query: queryText,
        pillLabel: 'GSTR-2B ITC Reconciliation',
        category: 'tax',
        timestamp: new Date().toISOString(),
        aiSummary: 'No Purchase voucher records exist in the database for GSTR-2B ITC analysis.',
        type: 'empty',
        queryPlan,
        queryParams,
        sourceTables: ['vouchers'],
        sourceRecordCount: 0,
        dateRange: { minDate: null, maxDate: null },
        aggregates: [],
        citations: [],
      };
    }

    const totalItc = rows.reduce((s, r) => s + r.total_tax_amount, 0);
    const claimableItc = rows
      .filter((r) => r.gstr2b_status.toLowerCase().includes('match'))
      .reduce((s, r) => s + r.total_tax_amount, 0);
    const unverifiedItc = totalItc - claimableItc;
    const bounds = computeDateBounds(rows.map((r) => r.voucher_date));

    return {
      query: queryText,
      pillLabel: 'GSTR-2B ITC Match Analysis',
      category: 'tax',
      timestamp: new Date().toISOString(),
      aiSummary: `Evaluated ${rows.length} Purchase vouchers (${bounds.minDate} to ${bounds.maxDate}). Total Purchase GST: ${formatInrServer(totalItc)}; Matched in GSTR-2B: ${formatInrServer(claimableItc)}; Pending/Mismatch: ${formatInrServer(unverifiedItc)}.`,
      type: 'table',
      queryPlan,
      queryParams,
      sourceTables: ['vouchers'],
      sourceRecordCount: rows.length,
      dateRange: bounds,
      aggregates: [
        { label: 'Total Purchase ITC', value: formatInrServer(totalItc), rawValue: totalItc },
        { label: 'Matched in 2B', value: formatInrServer(claimableItc), rawValue: claimableItc },
        { label: 'Unmatched / Pending', value: formatInrServer(unverifiedItc), rawValue: unverifiedItc },
      ],
      citations: rows.map((r) => ({
        entityType: 'vouchers',
        id: r.id,
        label: `${r.voucher_number} (${r.party_name || 'Vendor'})`,
        date: r.voucher_date,
        amount: r.total_tax_amount,
      })),
      tableData: {
        headers: ['Vendor Name', 'Voucher No', 'Voucher Date', 'Tally ITC', 'GSTR-2B Status', 'Action'],
        rows: rows.map((r) => [
          r.party_name || 'Unknown Vendor',
          r.voucher_number,
          r.voucher_date,
          formatInrServer(r.total_tax_amount),
          r.gstr2b_status,
          r.gstr2b_action || (r.gstr2b_status.toLowerCase().includes('match') ? 'ITC Approved' : 'Verify in 2B'),
        ]),
        totalRow: [
          'Total Purchase ITC',
          `${rows.length} bills`,
          `${bounds.minDate}..${bounds.maxDate}`,
          formatInrServer(totalItc),
          `${formatInrServer(claimableItc)} Matched`,
          `${formatInrServer(unverifiedItc)} Pending`,
        ],
      },
    };
  }

  const { fromDate, toDate } = extractDateRange(queryText);
  const clauses = ["company_id = ? AND voucher_type IN ('Sales', 'Purchase')"];
  const queryParams: (string | number)[] = [company.id];
  if (fromDate && toDate) {
    clauses.push('voucher_date BETWEEN ? AND ?');
    queryParams.push(fromDate, toDate);
  }
  const queryPlan = `SELECT id, voucher_type, voucher_number, voucher_date, party_name, tax_regime, taxable_amount, cgst_amount, sgst_amount, igst_amount, total_tax_amount FROM vouchers WHERE ${clauses.join(' AND ')} ORDER BY voucher_date DESC, id DESC`;
  const rows = db.prepare(queryPlan).all(...queryParams) as Array<{
    id: number;
    voucher_type: string;
    voucher_number: string;
    voucher_date: string;
    party_name: string;
    tax_regime: string;
    taxable_amount: number;
    cgst_amount: number;
    sgst_amount: number;
    igst_amount: number;
    total_tax_amount: number;
  }>;

  if (rows.length === 0) {
    return {
      query: queryText,
      pillLabel: 'GST Liability & ITC Summary',
      category: 'tax',
      timestamp: new Date().toISOString(),
      aiSummary: `No Sales or Purchase vouchers exist in the database${fromDate ? ` between ${fromDate} and ${toDate}` : ''} for GST computation.`,
      type: 'empty',
      queryPlan,
      queryParams,
      sourceTables: ['vouchers'],
      sourceRecordCount: 0,
      dateRange: { minDate: null, maxDate: null },
      aggregates: [],
      citations: [],
    };
  }

  const outputTax = rows.filter((r) => r.voucher_type === 'Sales').reduce((s, r) => s + r.total_tax_amount, 0);
  const inputItc = rows.filter((r) => r.voucher_type === 'Purchase').reduce((s, r) => s + r.total_tax_amount, 0);
  const netGstPayable = outputTax - inputItc;
  const bounds = computeDateBounds(rows.map((r) => r.voucher_date));

  return {
    query: queryText,
    pillLabel: `GST Output vs Input (${rows.length} Docs)`,
    category: 'tax',
    timestamp: new Date().toISOString(),
    aiSummary: `Computed GST across ${rows.length} vouchers (${bounds.minDate} to ${bounds.maxDate}): Output GST = ${formatInrServer(outputTax)}, Input Purchase GST = ${formatInrServer(inputItc)}, Net GST ${netGstPayable >= 0 ? 'Payable' : 'ITC Credit'} = ${formatInrServer(Math.abs(netGstPayable))}.`,
    type: 'table',
    queryPlan,
    queryParams,
    sourceTables: ['vouchers'],
    sourceRecordCount: rows.length,
    dateRange: bounds,
    aggregates: [
      { label: 'Output GST (Sales)', value: formatInrServer(outputTax), rawValue: outputTax },
      { label: 'Input GST (Purchase)', value: formatInrServer(inputItc), rawValue: inputItc },
      { label: 'Net GST Position', value: formatInrServer(netGstPayable), rawValue: netGstPayable },
    ],
    citations: rows.map((r) => ({
      entityType: 'vouchers',
      id: r.id,
      label: `${r.voucher_type} #${r.voucher_number} (${r.tax_regime})`,
      date: r.voucher_date,
      amount: r.total_tax_amount,
    })),
    tableData: {
      headers: ['Voucher No', 'Type', 'Date', 'Party', 'Taxable', 'CGST+SGST / IGST', 'Total GST'],
      rows: rows.map((r) => [
        r.voucher_number,
        r.voucher_type,
        r.voucher_date,
        r.party_name || 'N/A',
        formatInrServer(r.taxable_amount),
        r.tax_regime === 'IGST'
          ? `IGST ${formatInrServer(r.igst_amount)}`
          : `C:${formatInrServer(r.cgst_amount)} S:${formatInrServer(r.sgst_amount)}`,
        formatInrServer(r.total_tax_amount),
      ]),
      totalRow: [
        'Net GST',
        `${rows.length} docs`,
        `${bounds.minDate}..${bounds.maxDate}`,
        `Out: ${formatInrServer(outputTax)}`,
        `In: ${formatInrServer(inputItc)}`,
        '',
        formatInrServer(netGstPayable),
      ],
    },
  };
}

export function handleStockMovementsQuery(
  db: DatabaseSync,
  company: ActiveCompany,
  queryText: string
): DraftPayload {
  const skuMatch = queryText.match(/SKU-[A-Z0-9-]+/i);
  const { fromDate, toDate } = extractDateRange(queryText);
  const clauses = ['m.company_id = ?'];
  const queryParams: (string | number)[] = [company.id];
  if (skuMatch) {
    clauses.push('UPPER(i.sku) = ?');
    queryParams.push(skuMatch[0].toUpperCase());
  }
  if (fromDate && toDate) {
    clauses.push('substr(m.moved_at, 1, 10) BETWEEN ? AND ?');
    queryParams.push(fromDate, toDate);
  }

  const queryPlan = `SELECT m.id, m.movement_type, m.quantity, m.unit_rate, m.reference_type, m.reference_id, m.moved_at, i.sku, i.item_name, i.uom, COALESCE(sg.name, '') as src_godown, COALESCE(dg.name, '') as dst_godown FROM stock_movements m JOIN inventory_items i ON i.id = m.item_id LEFT JOIN godowns sg ON sg.id = m.source_godown_id LEFT JOIN godowns dg ON dg.id = m.destination_godown_id WHERE ${clauses.join(' AND ')} ORDER BY m.moved_at DESC, m.id DESC LIMIT 100`;
  const rows = db.prepare(queryPlan).all(...queryParams) as Array<{
    id: number;
    movement_type: string;
    quantity: number;
    unit_rate: number;
    reference_type: string;
    reference_id: string;
    moved_at: string;
    sku: string;
    item_name: string;
    uom: string;
    src_godown: string;
    dst_godown: string;
  }>;

  if (rows.length === 0) {
    return {
      query: queryText,
      pillLabel: 'Stock Movement Ledger',
      category: 'inventory_movements',
      timestamp: new Date().toISOString(),
      aiSummary: `No stock_movements records found${skuMatch ? ` for ${skuMatch[0].toUpperCase()}` : ''}${fromDate ? ` between ${fromDate} and ${toDate}` : ''}.`,
      type: 'empty',
      queryPlan,
      queryParams,
      sourceTables: ['stock_movements', 'inventory_items', 'godowns'],
      sourceRecordCount: 0,
      dateRange: { minDate: null, maxDate: null },
      aggregates: [],
      citations: [],
    };
  }

  const totalIn = rows.filter((r) => r.movement_type === 'IN').reduce((s, r) => s + r.quantity, 0);
  const totalOut = rows.filter((r) => r.movement_type === 'OUT').reduce((s, r) => s + r.quantity, 0);
  const bounds = computeDateBounds(rows.map((r) => r.moved_at));

  return {
    query: queryText,
    pillLabel: `Stock Movements (${rows.length})`,
    category: 'inventory_movements',
    timestamp: new Date().toISOString(),
    aiSummary: `Retrieved ${rows.length} stock_movements record(s) (${bounds.minDate} to ${bounds.maxDate}): Total IN = ${totalIn}, Total OUT = ${totalOut}.`,
    type: 'table',
    queryPlan,
    queryParams,
    sourceTables: ['stock_movements', 'inventory_items', 'godowns'],
    sourceRecordCount: rows.length,
    dateRange: bounds,
    aggregates: [
      { label: 'Movements', value: String(rows.length), rawValue: rows.length },
      { label: 'Total IN Qty', value: String(totalIn), rawValue: totalIn },
      { label: 'Total OUT Qty', value: String(totalOut), rawValue: totalOut },
    ],
    citations: rows.map((r) => ({
      entityType: 'stock_movements',
      id: r.id,
      label: `${r.sku} ${r.movement_type} ${r.quantity} ${r.uom} (${r.reference_id || r.reference_type || 'Manual'})`,
      date: r.moved_at.slice(0, 10),
      amount: Number((r.quantity * r.unit_rate).toFixed(2)),
    })),
    tableData: {
      headers: ['Date', 'SKU', 'Type', 'Qty', 'Godown Flow', 'Reference'],
      rows: rows.map((r) => [
        r.moved_at.slice(0, 10),
        `${r.sku} (${r.item_name.slice(0, 18)})`,
        r.movement_type,
        `${r.quantity} ${r.uom}`,
        r.src_godown && r.dst_godown
          ? `${r.src_godown} → ${r.dst_godown}`
          : r.dst_godown || r.src_godown || 'Default',
        r.reference_id ? `${r.reference_type} #${r.reference_id}` : r.reference_type || '—',
      ]),
      totalRow: ['Totals', `${rows.length} entries`, `${bounds.minDate}..${bounds.maxDate}`, `IN ${totalIn} / OUT ${totalOut}`, '', ''],
    },
  };
}

export function handleInventoryIntelQuery(
  db: DatabaseSync,
  company: ActiveCompany,
  queryText: string
): DraftPayload {
  const lower = queryText.toLowerCase();
  const lookbackDays = extractLookbackDays(queryText, 90);
  const queryPlan =
    "SELECT i.*, sm.total_out_qty, sm.movement_count, sm.distinct_days FROM inventory_items i LEFT JOIN stock_movements sm ON sm.item_id = i.id AND sm.movement_type = 'OUT' WHERE i.company_id = ? AND substr(sm.moved_at, 1, 10) >= ?";
  const lookbackStart = new Date(Date.now() - lookbackDays * 86400000).toISOString().slice(0, 10);
  const queryParams: (string | number)[] = [company.id, lookbackStart];
  const items = computeInventoryIntelligence(db, { lookbackDays });

  if (items.length === 0) {
    return {
      query: queryText,
      pillLabel: 'Inventory Intelligence',
      category: 'deadstock',
      timestamp: new Date().toISOString(),
      aiSummary: 'No inventory items exist in the database yet.',
      type: 'empty',
      queryPlan,
      queryParams,
      sourceTables: ['inventory_items', 'stock_movements'],
      sourceRecordCount: 0,
      dateRange: { minDate: null, maxDate: null },
      aggregates: [],
      citations: [],
    };
  }

  const focusInsufficient = lower.includes('insufficient') || lower.includes('no history');
  const sorted = focusInsufficient
    ? [...items].sort((a, b) => Number(a.hasSufficientHistory) - Number(b.hasSufficientHistory))
    : lower.includes('dead') || lower.includes('slow') || lower.includes('overstock')
    ? [...items].sort((a, b) => (b.daysOfInventory ?? -1) - (a.daysOfInventory ?? -1))
    : [...items].sort((a, b) => (a.daysOfInventory ?? 999999) - (b.daysOfInventory ?? 999999));

  const totalCapital = sorted.reduce((s, i) => s + i.capitalTiedUp, 0);
  const reorderItems = sorted.filter((i) => i.recommendedOrderQty > 0);
  const insufficientCount = sorted.filter((i) => !i.hasSufficientHistory).length;
  const bounds = computeDateBounds(
    sorted.flatMap((i) => [i.firstOutDate, i.lastOutDate, i.lastInDate])
  );

  return {
    query: queryText,
    pillLabel: `Stock Burn & Reorder Intelligence (${lookbackDays}d)`,
    category: 'deadstock',
    timestamp: new Date().toISOString(),
    aiSummary: `Analyzed ${sorted.length} SKU(s) using historical OUT records from stock_movements (${lookbackDays}d lookback${bounds.minDate ? `, observed moves ${bounds.minDate} to ${bounds.maxDate}` : ''}). Total stock capital: ${formatInrServer(totalCapital)}. ${reorderItems.length} SKU(s) require reorder; ${insufficientCount} SKU(s) flagged with insufficient history.`,
    type: 'table',
    queryPlan,
    queryParams,
    sourceTables: ['inventory_items', 'stock_movements', 'godowns'],
    sourceRecordCount: sorted.length,
    dateRange: bounds,
    aggregates: [
      { label: 'Total Stock Value', value: formatInrServer(totalCapital), rawValue: totalCapital },
      { label: 'SKUs to Reorder', value: String(reorderItems.length), rawValue: reorderItems.length },
      { label: 'Insufficient History', value: `${insufficientCount} SKU(s)`, rawValue: insufficientCount },
    ],
    citations: sorted.map((i) => ({
      entityType: 'inventory_items',
      id: i.id,
      label: `${i.skuCode} (${i.outMovementCount} OUT / ${i.inMovementCount} IN, ${i.historyConfidence})`,
      date: (i.lastOutDate || i.lastInDate || undefined)?.slice(0, 10),
      amount: i.capitalTiedUp,
    })),
    tableData: {
      headers: ['SKU', 'On Hand', `Hist. OUT (${lookbackDays}d)`, 'Burn/Day', 'Days Cover', 'History Quality', 'Status'],
      rows: sorted.map((i) => [
        `${i.skuCode} (${i.productName.slice(0, 20)})`,
        `${i.currentStock} ${i.unit}`,
        `${i.historicalOutQty} (${i.outMovementCount} tx / ${i.distinctOutDays}d)`,
        i.actualDailyBurnRate > 0 ? `${i.actualDailyBurnRate}/d` : '0/d',
        i.daysOfInventory !== null ? `${i.daysOfInventory}d` : 'No OUT data',
        i.hasSufficientHistory ? `${i.historyConfidence.toUpperCase()} OK` : `LOW (${i.historyConfidence})`,
        i.recommendedOrderQty > 0 ? `${i.statusLabel} (+${i.recommendedOrderQty})` : i.statusLabel,
      ]),
      totalRow: [
        'Total Inventory',
        `${sorted.length} SKUs`,
        `${sorted.reduce((s, i) => s + i.historicalOutQty, 0)} OUT`,
        '',
        '',
        `${insufficientCount} Low History`,
        formatInrServer(totalCapital),
      ],
    },
  };
}

export function handleGeneralSearch(
  db: DatabaseSync,
  company: ActiveCompany,
  queryText: string
): DraftPayload {
  const stopWords = new Set([
    'what',
    'which',
    'show',
    'give',
    'find',
    'list',
    'tell',
    'about',
    'with',
    'from',
    'that',
    'this',
    'there',
    'have',
    'are',
    'the',
    'for',
    'and',
    'our',
    'all',
  ]);
  const tokens = queryText
    .toLowerCase()
    .replace(/[^a-z0-9-_ ]+/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 3 && !stopWords.has(t))
    .slice(0, 3);

  if (tokens.length === 0) {
    return {
      query: queryText,
      pillLabel: 'No Matching Query Scope',
      category: 'search',
      timestamp: new Date().toISOString(),
      aiSummary:
        'Please ask about overdue debtors/creditors, sales/purchase vouchers, GST/GSTR-2B ITC, cash/bank balances, stock burn/reorder, stock movements, or an executive summary.',
      type: 'empty',
      queryPlan: 'SELECT id FROM companies WHERE id = ?',
      queryParams: [company.id],
      sourceTables: ['ledgers', 'vouchers', 'inventory_items'],
      sourceRecordCount: 0,
      dateRange: { minDate: null, maxDate: null },
      aggregates: [],
      citations: [],
    };
  }

  const pattern = `%${tokens[0]}%`;
  const ledgers = db
    .prepare(
      'SELECT id, ledger_name, ledger_group, current_balance, updated_at FROM ledgers WHERE company_id = ? AND (LOWER(ledger_name) LIKE ? OR LOWER(gstin) LIKE ?) LIMIT 15'
    )
    .all(company.id, pattern, pattern) as Array<{
    id: number;
    ledger_name: string;
    ledger_group: string;
    current_balance: number;
    updated_at: string;
  }>;

  const vouchers = db
    .prepare(
      'SELECT id, voucher_type, voucher_number, voucher_date, party_name, grand_total FROM vouchers WHERE company_id = ? AND (LOWER(voucher_number) LIKE ? OR LOWER(party_name) LIKE ?) ORDER BY voucher_date DESC LIMIT 15'
    )
    .all(company.id, pattern, pattern) as Array<{
    id: number;
    voucher_type: string;
    voucher_number: string;
    voucher_date: string;
    party_name: string;
    grand_total: number;
  }>;

  const items = db
    .prepare(
      'SELECT id, sku, item_name, uom, current_stock, unit_cost, updated_at FROM inventory_items WHERE company_id = ? AND (LOWER(sku) LIKE ? OR LOWER(item_name) LIKE ?) LIMIT 15'
    )
    .all(company.id, pattern, pattern) as Array<{
    id: number;
    sku: string;
    item_name: string;
    uom: string;
    current_stock: number;
    unit_cost: number;
    updated_at: string;
  }>;

  const totalFound = ledgers.length + vouchers.length + items.length;
  const queryPlan =
    'SELECT id, ... FROM ledgers/vouchers/inventory_items WHERE company_id = ? AND (LOWER(name/number/sku) LIKE ?)';
  const queryParams: (string | number)[] = [company.id, pattern];

  if (totalFound === 0) {
    return {
      query: queryText,
      pillLabel: `Search: "${tokens[0]}"`,
      category: 'search',
      timestamp: new Date().toISOString(),
      aiSummary: `No matching records exist in ledgers, vouchers, or inventory_items for "${tokens[0]}".`,
      type: 'empty',
      queryPlan,
      queryParams,
      sourceTables: ['ledgers', 'vouchers', 'inventory_items'],
      sourceRecordCount: 0,
      dateRange: { minDate: null, maxDate: null },
      aggregates: [],
      citations: [],
    };
  }

  const citations: AiCitation[] = [
    ...ledgers.map((l) => ({
      entityType: 'ledgers',
      id: l.id,
      label: `${l.ledger_name} (${l.ledger_group})`,
      date: l.updated_at.slice(0, 10),
      amount: l.current_balance,
    })),
    ...vouchers.map((v) => ({
      entityType: 'vouchers',
      id: v.id,
      label: `${v.voucher_type} #${v.voucher_number}`,
      date: v.voucher_date,
      amount: v.grand_total,
    })),
    ...items.map((i) => ({
      entityType: 'inventory_items',
      id: i.id,
      label: `${i.sku} (${i.item_name})`,
      date: i.updated_at.slice(0, 10),
      amount: i.current_stock * i.unit_cost,
    })),
  ];
  const bounds = computeDateBounds(citations.map((c) => c.date));

  const rows: (string | number)[][] = [
    ...ledgers.map((l) => ['Ledger', l.ledger_name, l.updated_at.slice(0, 10), l.ledger_group, formatInrServer(l.current_balance)]),
    ...vouchers.map((v) => ['Voucher', `${v.voucher_type} #${v.voucher_number}`, v.voucher_date, v.party_name || 'Internal', formatInrServer(v.grand_total)]),
    ...items.map((i) => ['Inventory SKU', `${i.sku} (${i.item_name})`, i.updated_at.slice(0, 10), `${i.current_stock} ${i.uom}`, formatInrServer(i.current_stock * i.unit_cost)]),
  ];

  return {
    query: queryText,
    pillLabel: `Matched Records for "${tokens[0]}" (${totalFound})`,
    category: 'search',
    timestamp: new Date().toISOString(),
    aiSummary: `Matched ${totalFound} record(s) for "${tokens[0]}" (${ledgers.length} ledger(s), ${vouchers.length} voucher(s), ${items.length} SKU(s)).`,
    type: 'table',
    queryPlan,
    queryParams,
    sourceTables: ['ledgers', 'vouchers', 'inventory_items'],
    sourceRecordCount: totalFound,
    dateRange: bounds,
    aggregates: [{ label: 'Records Matched', value: String(totalFound), rawValue: totalFound }],
    citations,
    tableData: {
      headers: ['Source Table', 'Record / Label', 'Date', 'Detail', 'Amount / Value'],
      rows,
    },
  };
}
