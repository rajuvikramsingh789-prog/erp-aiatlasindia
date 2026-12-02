import type { DbClient } from '../../../../database/src/index.ts';
import {
  computeDateBounds,
  extractAmountThreshold,
  extractDateRange,
  extractDaysThreshold,
  formatInrServer,
  type ActiveCompany,
  type DraftPayload,
} from './types.ts';

export async function handleReminderDraft(
  db: DbClient,
  company: ActiveCompany,
  queryText: string
): Promise<DraftPayload> {
  const lower = queryText.toLowerCase();
  const queryPlan =
    "SELECT id, ledger_name, gstin, contact_person, phone, overdue_amount, oldest_bill_ref, oldest_bill_date, days_overdue FROM ledgers WHERE company_id = ? AND ledger_group = 'Sundry Debtors' ORDER BY days_overdue DESC";
  const queryParams: (string | number)[] = [company.id];
  const debtors = await db.queryAll<{
    id: number;
    ledger_name: string;
    gstin: string;
    contact_person: string;
    phone: string;
    overdue_amount: number;
    oldest_bill_ref: string;
    oldest_bill_date: string;
    days_overdue: number;
  }>(queryPlan, queryParams);

  const specificMention = debtors.find((d) =>
    lower.includes(d.ledger_name.toLowerCase().split(' (')[0])
  );
  const asksSpecific = /(?:for|to)\s+([a-z0-9\s]+)$/i.exec(queryText.trim());
  const target =
    specificMention ??
    (asksSpecific && !lower.includes('highest') && !lower.includes('overdue') ? undefined : debtors[0]);

  if (!target) {
    return {
      query: queryText,
      pillLabel: 'Payment Reminder Draft',
      category: 'recovery',
      timestamp: new Date().toISOString(),
      aiSummary:
        debtors.length === 0
          ? 'No matching Sundry Debtor records exist in the database.'
          : 'No matching Sundry Debtor record was found for the specified party name in the database.',
      type: 'empty',
      queryPlan,
      queryParams,
      sourceTables: ['ledgers'],
      sourceRecordCount: 0,
      dateRange: { minDate: null, maxDate: null },
      aggregates: [],
      citations: [],
    };
  }

  const amtFormatted = formatInrServer(target.overdue_amount);
  const bankSection = company.bank_account_no
    ? `\n\nBank Payment Details:\nBank: ${company.bank_name}\nA/C Name: ${company.name}\nA/C No: ${company.bank_account_no}\nIFSC: ${company.bank_ifsc}${company.upi_id ? `\nUPI: ${company.upi_id}` : ''}`
    : '\n\n[Configure company bank/UPI details in Company Master before sending]';

  return {
    query: queryText,
    pillLabel: `Payment Reminder: ${target.ledger_name}`,
    category: 'recovery',
    timestamp: new Date().toISOString(),
    aiSummary: `Drafted payment reminder from ledger #${target.id} (${target.ledger_name}) for ${amtFormatted} (${target.days_overdue} days overdue, bill #${target.oldest_bill_ref || 'N/A'} dated ${target.oldest_bill_date || 'N/A'}).`,
    type: 'action_card',
    queryPlan,
    queryParams,
    sourceTables: ['ledgers'],
    sourceRecordCount: 1,
    dateRange: computeDateBounds([target.oldest_bill_date]),
    aggregates: [
      { label: 'Overdue Exposure', value: amtFormatted, rawValue: target.overdue_amount },
      { label: 'Aging', value: `${target.days_overdue} days`, rawValue: target.days_overdue },
    ],
    citations: [
      {
        entityType: 'ledgers',
        id: target.id,
        label: `${target.ledger_name} (Bill #${target.oldest_bill_ref || 'N/A'})`,
        date: target.oldest_bill_date || undefined,
        amount: target.overdue_amount,
      },
    ],
    actionTemplate: {
      channel: 'whatsapp',
      recipient: `${target.ledger_name}${target.contact_person || target.phone ? ` (Attn: ${target.contact_person || 'Accounts'} / ${target.phone || 'N/A'})` : ''}`,
      phone: target.phone,
      subject: `Pending Payment Reminder: Inv #${target.oldest_bill_ref || 'Pending'} (${amtFormatted}) - ${company.name}`,
      body: `Dear ${target.contact_person || 'Accounts Team'},\n\nGreetings from ${company.name}.\n\nWe are writing regarding pending invoice #${target.oldest_bill_ref || 'N/A'}${target.oldest_bill_date ? ` dated ${target.oldest_bill_date}` : ''} for ${amtFormatted} (${target.days_overdue} days overdue).\n\nWe kindly request you to clear this invoice at your earliest convenience.${bankSection}\n\nPlease share the UTR or payment reference once transferred.\n\nWarm regards,\nAccounts Team\n${company.name}`,
      targetLedger: `${target.ledger_name} - Sundry Debtors`,
      amount: target.overdue_amount,
      daysOverdue: target.days_overdue,
    },
  };
}

export async function handleExecutiveOverview(
  db: DbClient,
  company: ActiveCompany,
  queryText: string
): Promise<DraftPayload> {
  const queryPlan =
    'SELECT voucher_type, COUNT(*) as cnt, MIN(voucher_date) as min_date, MAX(voucher_date) as max_date, COALESCE(SUM(taxable_amount),0) as taxable, COALESCE(SUM(total_tax_amount),0) as tax, COALESCE(SUM(grand_total),0) as total FROM vouchers WHERE company_id = ? GROUP BY voucher_type';
  const queryParams: (string | number)[] = [company.id];

  const vchGroups = await db.queryAll<{
    voucher_type: string;
    cnt: number;
    min_date: string;
    max_date: string;
    taxable: number;
    tax: number;
    total: number;
  }>(queryPlan, queryParams);

  const ledgerGroups = await db.queryAll<{
    ledger_group: string;
    cnt: number;
    bal: number;
    overdue: number;
  }>(
    'SELECT ledger_group, COUNT(*) as cnt, COALESCE(SUM(current_balance),0) as bal, COALESCE(SUM(overdue_amount),0) as overdue FROM ledgers WHERE company_id = ? GROUP BY ledger_group ORDER BY ledger_group ASC',
    [company.id]
  );

  const invAgg = (await db.queryOne<{ sku_cnt: number; total_units: number; stock_val: number }>(
    'SELECT COUNT(*) as sku_cnt, COALESCE(SUM(current_stock),0) as total_units, COALESCE(SUM(current_stock * unit_cost),0) as stock_val FROM inventory_items WHERE company_id = ?',
    [company.id]
  )) ?? { sku_cnt: 0, total_units: 0, stock_val: 0 };

  const moveAgg = (await db.queryOne<{ move_cnt: number; min_moved: string | null; max_moved: string | null }>(
    'SELECT COUNT(*) as move_cnt, MIN(moved_at) as min_moved, MAX(moved_at) as max_moved FROM stock_movements WHERE company_id = ?',
    [company.id]
  )) ?? { move_cnt: 0, min_moved: null, max_moved: null };

  const recentVouchers = await db.queryAll<{
    id: number;
    voucher_type: string;
    voucher_number: string;
    voucher_date: string;
    grand_total: number;
  }>(
    'SELECT id, voucher_type, voucher_number, voucher_date, grand_total FROM vouchers WHERE company_id = ? ORDER BY voucher_date DESC, id DESC LIMIT 12',
    [company.id]
  );

  const totalVouchers = vchGroups.reduce((s, r) => s + r.cnt, 0);
  const totalLedgers = ledgerGroups.reduce((s, r) => s + r.cnt, 0);
  const totalRecords = totalVouchers + totalLedgers + invAgg.sku_cnt + moveAgg.move_cnt;

  if (totalRecords === 0) {
    return {
      query: queryText,
      pillLabel: 'Company ERP Snapshot',
      category: 'overview',
      timestamp: new Date().toISOString(),
      aiSummary:
        'Database contains no ledgers, vouchers, inventory items, or stock movements for the active company yet.',
      type: 'empty',
      queryPlan,
      queryParams,
      sourceTables: ['vouchers', 'ledgers', 'inventory_items', 'stock_movements'],
      sourceRecordCount: 0,
      dateRange: { minDate: null, maxDate: null },
      aggregates: [],
      citations: [],
    };
  }

  const salesTotal = vchGroups.find((v) => v.voucher_type === 'Sales')?.total ?? 0;
  const purchaseTotal = vchGroups.find((v) => v.voucher_type === 'Purchase')?.total ?? 0;
  const debtorOverdue = ledgerGroups.find((l) => l.ledger_group === 'Sundry Debtors')?.overdue ?? 0;

  const bounds = computeDateBounds([
    ...vchGroups.map((v) => v.min_date),
    ...vchGroups.map((v) => v.max_date),
    moveAgg.min_moved,
    moveAgg.max_moved,
  ]);

  const rows: (string | number)[][] = [
    ...vchGroups.map((v) => [
      `Vouchers: ${v.voucher_type}`,
      `${v.cnt} doc(s)`,
      `${v.min_date} to ${v.max_date}`,
      formatInrServer(v.taxable),
      formatInrServer(v.tax),
      formatInrServer(v.total),
    ]),
    ...ledgerGroups.map((l) => [
      `Ledgers: ${l.ledger_group}`,
      `${l.cnt} account(s)`,
      'Current Master',
      '—',
      `Overdue: ${formatInrServer(l.overdue)}`,
      formatInrServer(l.bal),
    ]),
    [
      'Inventory Valuation',
      `${invAgg.sku_cnt} SKU(s) / ${invAgg.total_units} units`,
      moveAgg.max_moved ? `Last move ${moveAgg.max_moved.slice(0, 10)}` : 'No movements',
      `${moveAgg.move_cnt} movements`,
      '—',
      formatInrServer(invAgg.stock_val),
    ],
  ];

  return {
    query: queryText,
    pillLabel: `Executive Snapshot (${company.name})`,
    category: 'overview',
    timestamp: new Date().toISOString(),
    aiSummary: `Aggregated ${totalRecords} database records across vouchers (${totalVouchers}), ledgers (${totalLedgers}), SKUs (${invAgg.sku_cnt}), and stock movements (${moveAgg.move_cnt})${bounds.minDate ? ` spanning ${bounds.minDate} to ${bounds.maxDate}` : ''}. Sales: ${formatInrServer(salesTotal)}, Purchases: ${formatInrServer(purchaseTotal)}, Stock Valuation: ${formatInrServer(invAgg.stock_val)}.`,
    type: 'table',
    queryPlan,
    queryParams,
    sourceTables: ['vouchers', 'ledgers', 'inventory_items', 'stock_movements'],
    sourceRecordCount: totalRecords,
    dateRange: bounds,
    aggregates: [
      { label: 'Sales Total', value: formatInrServer(salesTotal), rawValue: salesTotal },
      { label: 'Purchase Total', value: formatInrServer(purchaseTotal), rawValue: purchaseTotal },
      { label: 'Stock Capital', value: formatInrServer(invAgg.stock_val), rawValue: invAgg.stock_val },
      { label: 'Debtor Overdue', value: formatInrServer(debtorOverdue), rawValue: debtorOverdue },
    ],
    citations: recentVouchers.map((v) => ({
      entityType: 'vouchers',
      id: v.id,
      label: `${v.voucher_type} #${v.voucher_number}`,
      date: v.voucher_date,
      amount: v.grand_total,
    })),
    tableData: {
      headers: ['ERP Domain', 'Count / Volume', 'Date Window', 'Taxable / Moves', 'Tax / Overdue', 'Total Value'],
      rows,
      totalRow: [
        'Verified DB Totals',
        `${totalRecords} records`,
        bounds.minDate ? `${bounds.minDate}..${bounds.maxDate}` : '—',
        '',
        '',
        formatInrServer(salesTotal + invAgg.stock_val),
      ],
    },
  };
}

export async function handleVoucherAggregationQuery(
  db: DbClient,
  company: ActiveCompany,
  queryText: string
): Promise<DraftPayload> {
  const lower = queryText.toLowerCase();
  const hasSales = lower.includes('sales') || lower.includes('revenue') || lower.includes('turnover');
  const hasPurchase = lower.includes('purchase') || lower.includes('vendor bill');
  const requestedType =
    hasSales && hasPurchase
      ? null
      : hasSales
      ? 'Sales'
      : hasPurchase
      ? 'Purchase'
      : lower.includes('payment')
      ? 'Payment'
      : lower.includes('receipt')
      ? 'Receipt'
      : lower.includes('journal')
      ? 'Stock Journal'
      : null;

  const { fromDate, toDate } = extractDateRange(queryText);
  const minAmount = extractAmountThreshold(queryText);
  const clauses = ['company_id = ?'];
  const queryParams: (string | number)[] = [company.id];
  if (requestedType) {
    clauses.push('voucher_type = ?');
    queryParams.push(requestedType);
  }
  if (fromDate && toDate) {
    clauses.push('voucher_date BETWEEN ? AND ?');
    queryParams.push(fromDate, toDate);
  }
  if (minAmount > 0) {
    clauses.push('grand_total >= ?');
    queryParams.push(minAmount);
  }

  const queryPlan = `SELECT id, voucher_type, voucher_number, voucher_date, party_name, taxable_amount, total_tax_amount, grand_total FROM vouchers WHERE ${clauses.join(' AND ')} ORDER BY voucher_date DESC, id DESC`;
  const rows = await db.queryAll<{
    id: number;
    voucher_type: string;
    voucher_number: string;
    voucher_date: string;
    party_name: string;
    taxable_amount: number;
    total_tax_amount: number;
    grand_total: number;
  }>(queryPlan, queryParams);

  if (rows.length === 0) {
    return {
      query: queryText,
      pillLabel: requestedType ? `${requestedType} Summary` : 'Voucher Summary',
      category: 'vouchers',
      timestamp: new Date().toISOString(),
      aiSummary: `No matching ${requestedType || 'voucher'} records exist in the database${fromDate ? ` between ${fromDate} and ${toDate}` : ''}${minAmount > 0 ? ` with total >= ${formatInrServer(minAmount)}` : ''}.`,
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

  const totalTaxable = rows.reduce((s, r) => s + r.taxable_amount, 0);
  const totalTax = rows.reduce((s, r) => s + r.total_tax_amount, 0);
  const totalGrand = rows.reduce((s, r) => s + r.grand_total, 0);
  const bounds = computeDateBounds(rows.map((r) => r.voucher_date));

  return {
    query: queryText,
    pillLabel: requestedType ? `${requestedType} Vouchers (${rows.length})` : `Vouchers (${rows.length})`,
    category: 'vouchers',
    timestamp: new Date().toISOString(),
    aiSummary: `Found ${rows.length} ${requestedType || ''} voucher(s) from ${bounds.minDate} to ${bounds.maxDate}. Taxable: ${formatInrServer(totalTaxable)}, GST: ${formatInrServer(totalTax)}, Grand Total: ${formatInrServer(totalGrand)}.`,
    type: 'table',
    queryPlan,
    queryParams,
    sourceTables: ['vouchers'],
    sourceRecordCount: rows.length,
    dateRange: bounds,
    aggregates: [
      { label: 'Voucher Count', value: String(rows.length), rawValue: rows.length },
      { label: 'Taxable Base', value: formatInrServer(totalTaxable), rawValue: totalTaxable },
      { label: 'Total GST', value: formatInrServer(totalTax), rawValue: totalTax },
      { label: 'Grand Total', value: formatInrServer(totalGrand), rawValue: totalGrand },
    ],
    citations: rows.map((r) => ({
      entityType: 'vouchers',
      id: r.id,
      label: `${r.voucher_type} #${r.voucher_number}${r.party_name ? ` (${r.party_name})` : ''}`,
      date: r.voucher_date,
      amount: r.grand_total,
    })),
    tableData: {
      headers: ['Voucher No', 'Type', 'Date', 'Party', 'Taxable', 'GST', 'Grand Total'],
      rows: rows.map((r) => [
        r.voucher_number,
        r.voucher_type,
        r.voucher_date,
        r.party_name || 'Internal',
        formatInrServer(r.taxable_amount),
        formatInrServer(r.total_tax_amount),
        formatInrServer(r.grand_total),
      ]),
      totalRow: [
        'Total',
        `${rows.length} docs`,
        `${bounds.minDate}..${bounds.maxDate}`,
        '',
        formatInrServer(totalTaxable),
        formatInrServer(totalTax),
        formatInrServer(totalGrand),
      ],
    },
  };
}

export async function handleLedgerQuery(
  db: DbClient,
  company: ActiveCompany,
  queryText: string
): Promise<DraftPayload> {
  const lower = queryText.toLowerCase();
  const isCashBank = lower.includes('cash') || lower.includes('bank');
  const isPayables = lower.includes('creditor') || lower.includes('payable') || lower.includes('vendor') || lower.includes('supplier');
  const isDebtors = lower.includes('debtor') || lower.includes('receivable') || lower.includes('overdue') || lower.includes('customer');

  if (isCashBank) {
    const queryPlan =
      "SELECT id, ledger_name, ledger_group, opening_balance, opening_balance_type, current_balance, status, updated_at FROM ledgers WHERE company_id = ? AND ledger_group = 'Cash/Bank' ORDER BY ABS(current_balance) DESC";
    const queryParams: (string | number)[] = [company.id];
    const rows = await db.queryAll<{
      id: number;
      ledger_name: string;
      ledger_group: string;
      opening_balance: number;
      opening_balance_type: string;
      current_balance: number;
      status: string;
      updated_at: string;
    }>(queryPlan, queryParams);

    if (rows.length === 0) {
      return {
        query: queryText,
        pillLabel: 'Cash & Bank Ledgers',
        category: 'ledgers',
        timestamp: new Date().toISOString(),
        aiSummary: 'No Cash/Bank ledger accounts exist in the database for the active company.',
        type: 'empty',
        queryPlan,
        queryParams,
        sourceTables: ['ledgers'],
        sourceRecordCount: 0,
        dateRange: { minDate: null, maxDate: null },
        aggregates: [],
        citations: [],
      };
    }

    const totalCashBank = rows.reduce((s, r) => s + r.current_balance, 0);
    const bounds = computeDateBounds(rows.map((r) => r.updated_at));
    return {
      query: queryText,
      pillLabel: `Cash & Bank Balances (${rows.length})`,
      category: 'ledgers',
      timestamp: new Date().toISOString(),
      aiSummary: `Retrieved ${rows.length} Cash/Bank ledger(s) totaling ${formatInrServer(totalCashBank)}.`,
      type: 'table',
      queryPlan,
      queryParams,
      sourceTables: ['ledgers'],
      sourceRecordCount: rows.length,
      dateRange: bounds,
      aggregates: [{ label: 'Total Cash/Bank Balance', value: formatInrServer(totalCashBank), rawValue: totalCashBank }],
      citations: rows.map((r) => ({
        entityType: 'ledgers',
        id: r.id,
        label: r.ledger_name,
        date: r.updated_at.slice(0, 10),
        amount: r.current_balance,
      })),
      tableData: {
        headers: ['Account Name', 'Group', 'Opening Balance', 'Current Balance', 'Updated', 'Status'],
        rows: rows.map((r) => [
          r.ledger_name,
          r.ledger_group,
          `${formatInrServer(r.opening_balance)} ${r.opening_balance_type}`,
          formatInrServer(r.current_balance),
          r.updated_at.slice(0, 10),
          r.status,
        ]),
        totalRow: ['Total Cash/Bank', `${rows.length} accts`, '', formatInrServer(totalCashBank), '', ''],
      },
    };
  }

  const ledgerGroup = isPayables ? 'Sundry Creditors' : isDebtors ? 'Sundry Debtors' : null;
  const minAmount = extractAmountThreshold(queryText);
  const minDays = extractDaysThreshold(queryText);

  if (ledgerGroup) {
    const queryPlan =
      'SELECT id, ledger_name, gstin, overdue_amount, current_balance, oldest_bill_ref, oldest_bill_date, days_overdue, credit_limit, status FROM ledgers WHERE company_id = ? AND ledger_group = ? AND overdue_amount >= ? AND days_overdue >= ? ORDER BY days_overdue DESC, overdue_amount DESC';
    const queryParams: (string | number)[] = [company.id, ledgerGroup, minAmount, minDays];
    const rows = await db.queryAll<{
      id: number;
      ledger_name: string;
      gstin: string;
      overdue_amount: number;
      current_balance: number;
      oldest_bill_ref: string;
      oldest_bill_date: string;
      days_overdue: number;
      credit_limit: number;
      status: string;
    }>(queryPlan, queryParams);

    if (rows.length === 0) {
      return {
        query: queryText,
        pillLabel: `${ledgerGroup} Query`,
        category: 'receivables',
        timestamp: new Date().toISOString(),
        aiSummary: `No matching ${ledgerGroup} records exist in the database with overdue >= ${formatInrServer(minAmount)} and days >= ${minDays}.`,
        type: 'empty',
        queryPlan,
        queryParams,
        sourceTables: ['ledgers'],
        sourceRecordCount: 0,
        dateRange: { minDate: null, maxDate: null },
        aggregates: [],
        citations: [],
      };
    }

    const totalOverdue = rows.reduce((sum, d) => sum + d.overdue_amount, 0);
    const avgDays = (rows.reduce((sum, d) => sum + d.days_overdue, 0) / rows.length).toFixed(1);
    const bounds = computeDateBounds(rows.map((r) => r.oldest_bill_date));

    return {
      query: queryText,
      pillLabel: `${ledgerGroup} (${rows.length})`,
      category: 'receivables',
      timestamp: new Date().toISOString(),
      aiSummary: `Matched ${rows.length} ${ledgerGroup} ledger(s) (overdue >= ${formatInrServer(minAmount)}, days >= ${minDays}). Total overdue exposure: ${formatInrServer(totalOverdue)} (avg ${avgDays} days).`,
      type: 'table',
      queryPlan,
      queryParams,
      sourceTables: ['ledgers'],
      sourceRecordCount: rows.length,
      dateRange: bounds,
      aggregates: [
        { label: 'Accounts Matched', value: String(rows.length), rawValue: rows.length },
        { label: 'Total Overdue', value: formatInrServer(totalOverdue), rawValue: totalOverdue },
        { label: 'Average Aging', value: `${avgDays} days`, rawValue: Number(avgDays) },
      ],
      citations: rows.map((d) => ({
        entityType: 'ledgers',
        id: d.id,
        label: d.ledger_name,
        date: d.oldest_bill_date || undefined,
        amount: d.overdue_amount,
      })),
      tableData: {
        headers: ['Ledger Account', 'GSTIN', 'Total Overdue', 'Oldest Bill', 'Days Overdue', 'Credit Limit', 'Action'],
        rows: rows.map((d) => [
          d.ledger_name,
          d.gstin || 'N/A',
          formatInrServer(d.overdue_amount),
          d.oldest_bill_ref || 'N/A',
          `${d.days_overdue} days`,
          `${formatInrServer(d.credit_limit)} (${d.credit_limit > 0 && d.overdue_amount > d.credit_limit ? 'Exceeded' : 'Normal'})`,
          d.status,
        ]),
        totalRow: ['Total Exposure', '', formatInrServer(totalOverdue), '', `Avg ${avgDays} days`, '', ''],
      },
    };
  }

  const queryPlan =
    'SELECT id, ledger_name, ledger_group, gstin, current_balance, overdue_amount, updated_at, status FROM ledgers WHERE company_id = ? ORDER BY ABS(current_balance) DESC LIMIT 50';
  const queryParams: (string | number)[] = [company.id];
  const rows = await db.queryAll<{
    id: number;
    ledger_name: string;
    ledger_group: string;
    gstin: string;
    current_balance: number;
    overdue_amount: number;
    updated_at: string;
    status: string;
  }>(queryPlan, queryParams);

  if (rows.length === 0) {
    return {
      query: queryText,
      pillLabel: 'Ledgers Balance Query',
      category: 'ledgers',
      timestamp: new Date().toISOString(),
      aiSummary: 'No ledger accounts exist in the database for the active company.',
      type: 'empty',
      queryPlan,
      queryParams,
      sourceTables: ['ledgers'],
      sourceRecordCount: 0,
      dateRange: { minDate: null, maxDate: null },
      aggregates: [],
      citations: [],
    };
  }

  const totalBal = rows.reduce((s, r) => s + r.current_balance, 0);
  const bounds = computeDateBounds(rows.map((r) => r.updated_at));
  return {
    query: queryText,
    pillLabel: `Chart of Accounts (${rows.length})`,
    category: 'ledgers',
    timestamp: new Date().toISOString(),
    aiSummary: `Retrieved ${rows.length} ledger account(s) across Tally groups totaling ${formatInrServer(totalBal)} in net balance.`,
    type: 'table',
    queryPlan,
    queryParams,
    sourceTables: ['ledgers'],
    sourceRecordCount: rows.length,
    dateRange: bounds,
    aggregates: [{ label: 'Net Ledger Balance', value: formatInrServer(totalBal), rawValue: totalBal }],
    citations: rows.map((r) => ({
      entityType: 'ledgers',
      id: r.id,
      label: `${r.ledger_name} (${r.ledger_group})`,
      date: r.updated_at.slice(0, 10),
      amount: r.current_balance,
    })),
    tableData: {
      headers: ['Ledger Account', 'Group', 'Current Balance', 'GSTIN', 'Overdue', 'Status'],
      rows: rows.map((r) => [
        r.ledger_name,
        r.ledger_group,
        formatInrServer(r.current_balance),
        r.gstin || 'N/A',
        formatInrServer(r.overdue_amount),
        r.status,
      ]),
      totalRow: ['Total', `${rows.length} ledgers`, formatInrServer(totalBal), '', '', ''],
    },
  };
}
