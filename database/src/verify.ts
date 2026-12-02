import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import {
  calculateVoucherGst,
  computeStockLedgerBalance,
  ingestCsvContent,
  ingestJsonPayload,
  ingestTallyXml,
  ingestXlsxWorkbook,
  listUserTables,
  normalizeExcelDate,
  openDatabase,
  parseExcelAmount,
  postVoucherTransaction,
  recordAiAuditLog,
  recordStockMovement,
  resolveIndianGstRegime,
  runMigrations,
  translateSqlForPostgres,
  upsertCompany,
  upsertLedger,
  validateGstinFormat,
} from './index.ts';

// Verify SQL translation helpers for PostgreSQL dialect parity
assert.equal(
  translateSqlForPostgres("SELECT * FROM ledgers WHERE name = '?' AND id = ? AND company_id = ?"),
  "SELECT * FROM ledgers WHERE name = '?' AND id = $1 AND company_id = $2"
);
assert.ok(
  translateSqlForPostgres("UPDATE units SET last_synced_at = datetime('now') WHERE id = ?").includes(
    "to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')"
  )
);

const { db, dialect, migrations } = await openDatabase(':memory:');
assert.equal(dialect, 'sqlite');
assert.equal(migrations.applied.length, 4);

try {
  // Re-running migrations must be idempotent
  const secondRun = await runMigrations(db);
  assert.equal(secondRun.applied.length, 0);
  assert.equal(secondRun.skipped.length, 4);

  const tables = await listUserTables(db);

  const expectedTables = [
    'ai_audit_logs',
    'audit_bookings',
    'companies',
    'godowns',
    'inventory_items',
    'ledgers',
    'roi_assessments',
    'roles',
    'schema_migrations',
    'stock_movements',
    'tally_sync_logs',
    'tally_sync_records',
    'units',
    'users',
    'voucher_items',
    'vouchers',
  ];

  assert.deepEqual(tables, expectedTables);

  // Roles must contain exact 3 RBAC roles
  const roleRows = await db.queryAll<{ name: string }>('SELECT name FROM roles ORDER BY id');
  assert.deepEqual(
    roleRows.map((r) => r.name),
    ['Admin', 'Accountant', 'Inventory Manager']
  );

  // All business/tenant tables must start with 0 rows (no fake/dummy business data)
  for (const table of expectedTables.filter((t) => t !== 'roles' && t !== 'schema_migrations')) {
    const row = await db.queryOne<{ cnt: number }>(`SELECT COUNT(*) as cnt FROM ${table}`);
    assert.equal(row?.cnt ?? -1, 0, `Expected empty table ${table}, found ${row?.cnt} rows`);
  }

  // Test JSON ingestion (company + user + godown + ledger + inventory + GST voucher)
  const jsonSummary = await ingestJsonPayload(db, {
    company: {
      companyCode: 'UNIT-TEST-CO',
      name: 'Unit Test Manufacturing Co',
      gstin: '27AABCU9603R1ZM',
      stateName: 'Maharashtra',
    },
    users: [
      {
        roleName: 'Admin',
        fullName: 'Test Admin',
        email: 'admin@unit-test.local',
      },
      {
        roleName: 'Inventory Manager',
        fullName: 'Test Store Lead',
        email: 'store@unit-test.local',
      },
    ],
    godowns: [
      { godownCode: 'MAIN', name: 'Main Warehouse', isPrimary: true },
      { godownCode: 'PLANT-2', name: 'Plant 2 Store' },
    ],
    ledgers: [
      {
        ledgerName: 'Test Sundry Debtor',
        ledgerGroup: 'Sundry Debtors',
        gstin: '27AABCT1111F1Z5',
        overdueAmount: 65000,
        daysOverdue: 50,
      },
      {
        ledgerName: 'Test GST Input Ledger',
        ledgerGroup: 'Tax/GST',
      },
    ],
    inventory_items: [
      {
        sku: 'SKU-UT-100',
        itemName: 'Industrial Relay Unit',
        hsnSac: '85364900',
        uom: 'PCS',
        taxRate: 18,
        unitCost: 400,
        reorderLevel: 25,
        openingStock: 50,
        currentStock: 50,
        godownName: 'Main Warehouse',
      },
    ],
    vouchers: [
      {
        voucherType: 'Purchase',
        voucherNumber: 'PUR/001',
        voucherDate: '2026-12-01',
        partyName: 'Test Supplier',
        partyGstin: '24AAKFK8214M1Z8',
        taxRegime: 'IGST',
        items: [
          {
            sku: 'SKU-UT-100',
            description: 'Industrial Relay Unit',
            hsnSac: '85364900',
            quantity: 10,
            uom: 'PCS',
            rate: 400,
            gstRate: 18,
          },
        ],
      },
    ],
  });

  assert.equal(jsonSummary.counts.companies, 1);
  assert.equal(jsonSummary.counts.users, 2);
  assert.equal(jsonSummary.counts.vouchers, 1);

  const voucherRow = await db.queryOne<{
    taxable_amount: number;
    igst_amount: number;
    grand_total: number;
  }>("SELECT * FROM vouchers WHERE voucher_number = 'PUR/001'");
  assert.ok(voucherRow);
  assert.equal(voucherRow.taxable_amount, 4000);
  assert.equal(voucherRow.igst_amount, 720);
  assert.equal(voucherRow.grand_total, 4720);

  // Test stock movements (IN, OUT, TRANSFER, ADJUSTMENT)
  const companyId = jsonSummary.companyId!;
  const inMove = await recordStockMovement(db, {
    companyId,
    sku: 'SKU-UT-100',
    movementType: 'IN',
    quantity: 10,
    destinationGodownName: 'Main Warehouse',
    referenceType: 'VOUCHER',
    referenceId: 'PUR/001',
  });
  assert.equal(inMove.newStock, 60);

  const transferMove = await recordStockMovement(db, {
    companyId,
    sku: 'SKU-UT-100',
    movementType: 'TRANSFER',
    quantity: 15,
    sourceGodownName: 'Main Warehouse',
    destinationGodownName: 'Plant 2 Store',
    referenceType: 'VOUCHER',
    referenceId: 'SJ/001',
  });
  assert.equal(transferMove.newStock, 60);

  const outMove = await recordStockMovement(db, {
    companyId,
    sku: 'SKU-UT-100',
    movementType: 'OUT',
    quantity: 5,
    sourceGodownName: 'Plant 2 Store',
  });
  assert.equal(outMove.newStock, 55);

  const adjMove = await recordStockMovement(db, {
    companyId,
    sku: 'SKU-UT-100',
    movementType: 'ADJUSTMENT',
    quantity: -5,
  });
  assert.equal(adjMove.newStock, 50);

  // Test CSV ingestion for inventory_items
  const csvSummary = await ingestCsvContent(
    db,
    'inventory_items',
    `sku,item_name,category,hsn_sac,uom,tax_rate,unit_cost,reorder_level,opening_stock,current_stock,monthly_velocity
"SKU-UT-200","Copper Busbar, 10mm",Electrical,74071010,MTR,18,250,30,100,100,40`,
    { companyCode: 'UNIT-TEST-CO', sourceRef: 'test-items.csv' }
  );
  assert.equal(csvSummary.counts.inventory_items, 1);

  // Test Tally XML ingestion
  const xmlSummary = await ingestTallyXml(
    db,
    `<ENVELOPE>
      <BODY>
        <IMPORTDATA>
          <REQUESTDESC><STATICVARIABLES><SVCURRENTCOMPANY>Unit Test Manufacturing Co</SVCURRENTCOMPANY></STATICVARIABLES></REQUESTDESC>
          <REQUESTDATA>
            <TALLYMESSAGE>
              <LEDGER NAME="Cash In Hand"><PARENT>Cash-in-Hand</PARENT><OPENINGBALANCE>-15000</OPENINGBALANCE></LEDGER>
              <GODOWN NAME="Staging Bay"></GODOWN>
              <VOUCHER VCHTYPE="Sales" ACTION="Create">
                <DATE>20261201</DATE>
                <VOUCHERTYPENAME>Sales</VOUCHERTYPENAME>
                <VOUCHERNUMBER>SLS/001</VOUCHERNUMBER>
                <PARTYLEDGERNAME>Test Sundry Debtor</PARTYLEDGERNAME>
                <ALLLEDGERENTRIES.LIST><LEDGERNAME>Test Sundry Debtor</LEDGERNAME><AMOUNT>-1180.00</AMOUNT></ALLLEDGERENTRIES.LIST>
                <ALLLEDGERENTRIES.LIST><LEDGERNAME>Sales @ 18%</LEDGERNAME><AMOUNT>1000.00</AMOUNT></ALLLEDGERENTRIES.LIST>
                <ALLLEDGERENTRIES.LIST><LEDGERNAME>Output CGST @ 9%</LEDGERNAME><AMOUNT>90.00</AMOUNT></ALLLEDGERENTRIES.LIST>
                <ALLLEDGERENTRIES.LIST><LEDGERNAME>Output SGST @ 9%</LEDGERNAME><AMOUNT>90.00</AMOUNT></ALLLEDGERENTRIES.LIST>
              </VOUCHER>
            </TALLYMESSAGE>
          </REQUESTDATA>
        </IMPORTDATA>
      </BODY>
    </ENVELOPE>`,
    { companyCode: 'UNIT-TEST-CO', sourceRef: 'tally-export.xml' }
  );
  assert.equal(xmlSummary.counts.ledgers, 1);
  assert.equal(xmlSummary.counts.godowns, 1);
  assert.equal(xmlSummary.counts.vouchers, 1);

  // Test GST helper across CGST_SGST, IGST with discount, and EXEMPT regimes + round-off
  const gst = calculateVoucherGst(
    [{ description: 'Item', quantity: 2, rate: 500, gstRate: 18 }],
    'CGST_SGST'
  );
  assert.equal(gst.cgstAmount, 90);
  assert.equal(gst.sgstAmount, 90);
  assert.equal(gst.grandTotal, 1180);

  const igstDiscount = calculateVoucherGst(
    [
      { description: 'Valve', quantity: 3, rate: 400, discountAmount: 120, gstRate: 18 },
      { description: 'Seal', quantity: 2, rate: 150, gstRate: 12 },
    ],
    'IGST',
    -0.4
  );
  assert.equal(igstDiscount.taxableAmount, 1380);
  assert.equal(igstDiscount.cgstAmount, 0);
  assert.equal(igstDiscount.sgstAmount, 0);
  assert.equal(igstDiscount.igstAmount, 230.4);
  assert.equal(igstDiscount.totalTaxAmount, 230.4);
  assert.equal(igstDiscount.grandTotal, 1610);

  const exemptGst = calculateVoucherGst(
    [{ description: 'Exempt Goods', quantity: 5, rate: 200, gstRate: 18 }],
    'EXEMPT'
  );
  assert.equal(exemptGst.taxableAmount, 1000);
  assert.equal(exemptGst.cgstAmount, 0);
  assert.equal(exemptGst.sgstAmount, 0);
  assert.equal(exemptGst.igstAmount, 0);
  assert.equal(exemptGst.grandTotal, 1000);

  // Test negative stock blocking and atomic voucher rollback
  await assert.rejects(
    async () =>
      recordStockMovement(db, {
        companyId,
        sku: 'SKU-UT-100',
        movementType: 'OUT',
        quantity: 999,
      }),
    /Insufficient stock/
  );

  await upsertLedger(db, {
    companyId,
    ledgerName: 'Rollback Debtor Ltd',
    ledgerGroup: 'Sundry Debtors',
    stateName: 'Maharashtra',
  });

  await assert.rejects(
    async () =>
      postVoucherTransaction(db, {
        companyId,
        voucherType: 'Sales',
        voucherNumber: 'SLS-ROLLBACK-001',
        voucherDate: '2026-12-01',
        partyName: 'Rollback Debtor Ltd',
        taxRegime: 'CGST_SGST',
        items: [
          { sku: 'SKU-UT-100', description: 'SKU 100', quantity: 2, rate: 100, gstRate: 18 },
          { sku: 'SKU-UT-200', description: 'SKU 200', quantity: 9999, rate: 250, gstRate: 18 },
        ],
      }),
    /Insufficient stock/
  );
  const rolledBackVoucher = await db.queryOne("SELECT id FROM vouchers WHERE voucher_number = 'SLS-ROLLBACK-001'");
  assert.equal(rolledBackVoucher, undefined);
  const intactRow = await db.queryOne<{ current_stock: number }>(
    "SELECT current_stock FROM inventory_items WHERE sku = 'SKU-UT-100'"
  );
  assert.equal(intactRow?.current_stock, 50);

  // Test explicit negative stock override via company policy
  await upsertCompany(db, {
    companyCode: 'UNIT-TEST-CO',
    name: 'Unit Test Manufacturing Co',
    allowNegativeStock: true,
  });
  const negativeMove = await recordStockMovement(db, {
    companyId,
    sku: 'SKU-UT-100',
    movementType: 'OUT',
    quantity: 60,
  });
  assert.equal(negativeMove.newStock, -10);

  const auditId = await recordAiAuditLog(db, {
    companyId,
    module: 'copilot',
    action: 'verify',
    outputSummary: 'Verified relational schema, GST math, stock atomicity, and ingestion',
  });
  assert.ok(auditId > 0);

  const syncLogRow = await db.queryOne<{ cnt: number }>('SELECT COUNT(*) as cnt FROM tally_sync_logs');
  assert.equal(syncLogRow?.cnt, 3);

  // Test inventory reconciliation math (openingStock + IN - OUT + ADJUSTMENT === currentStock)
  const sku100Row = await db.queryOne<{ id: number; current_stock: number }>(
    "SELECT id, current_stock FROM inventory_items WHERE sku = 'SKU-UT-100'"
  );
  assert.ok(sku100Row);
  const reconciled = await computeStockLedgerBalance(db, sku100Row.id);
  assert.ok(reconciled);
  assert.equal(reconciled.reconciledStock, sku100Row.current_stock);

  // Test GSTIN format validator & Indian state regime resolution
  assert.equal(validateGstinFormat('27AABCU9603R1ZM').valid, true);
  assert.equal(validateGstinFormat('BADGSTIN').valid, false);
  assert.equal(
    resolveIndianGstRegime({ companyStateOrGstin: '27AABCU9603R1ZM', partyStateOrGstin: 'Maharashtra' }),
    'CGST_SGST'
  );
  assert.equal(
    resolveIndianGstRegime({ companyStateOrGstin: '27AABCU9603R1ZM', partyStateOrGstin: '24AAKFK8214M1Z8' }),
    'IGST'
  );

  // Test ingestion validation errors for malformed CSV/GSTIN/numeric fields/XML
  await assert.rejects(
    async () => ingestCsvContent(db, 'inventory_items', 'sku,item_name\n"UNCLOSED,Name', { companyCode: 'UNIT-TEST-CO' }),
    /Malformed CSV: unclosed quoted value/
  );
  await assert.rejects(
    async () =>
      ingestCsvContent(db, 'inventory_items', 'sku,item_name,unit_cost\nSKU-BAD,Widget,not_a_number', {
        companyCode: 'UNIT-TEST-CO',
      }),
    /invalid numeric value for 'unit_cost'/
  );
  await assert.rejects(
    async () =>
      ingestCsvContent(db, 'ledgers', 'ledger_name,ledger_group,gstin\nParty X,Sundry Debtors,INVALID123', {
        companyCode: 'UNIT-TEST-CO',
      }),
    /Invalid 15-character GSTIN format/
  );
  await assert.rejects(
    async () => ingestTallyXml(db, '<NOTTALLY>hello</NOTTALLY>', { companyCode: 'UNIT-TEST-CO' }),
    /Malformed Tally XML/
  );

  const failedLogsRow = await db.queryOne<{ cnt: number }>(
    "SELECT COUNT(*) as cnt FROM tally_sync_logs WHERE status = 'FAILED'"
  );
  assert.equal(failedLogsRow?.cnt, 2);

  // Test XLSX date/currency normalizers & end-to-end OOXML XLSX workbook ingestion + idempotency
  assert.equal(normalizeExcelDate('45017'), '2023-04-01');
  assert.equal(normalizeExcelDate('45342'), '2024-02-20');
  assert.equal(normalizeExcelDate(''), '');
  const fxAmt = parseExcelAmount('35.40$=3540');
  assert.equal(fxAmt.amount, 3540);
  assert.equal(fxAmt.foreignExpression, '35.40$');
  assert.equal(parseExcelAmount('-1000').signedAmount, -1000);

function buildStoredZipBuffer(entries: Array<{ name: string; content: string }>): Buffer {
  const localParts: Buffer[] = [];
  const cdParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf-8');
    const dataBuf = Buffer.from(entry.content, 'utf-8');
    const crc = zlib.crc32(dataBuf) >>> 0;

    const localHdr = Buffer.alloc(30);
    localHdr.writeUInt32LE(0x04034b50, 0);
    localHdr.writeUInt16LE(20, 4);
    localHdr.writeUInt16LE(0, 8); // stored
    localHdr.writeUInt32LE(crc, 14);
    localHdr.writeUInt32LE(dataBuf.length, 18);
    localHdr.writeUInt32LE(dataBuf.length, 22);
    localHdr.writeUInt16LE(nameBuf.length, 26);
    localParts.push(localHdr, nameBuf, dataBuf);

    const cdHdr = Buffer.alloc(46);
    cdHdr.writeUInt32LE(0x02014b50, 0);
    cdHdr.writeUInt16LE(20, 4);
    cdHdr.writeUInt16LE(20, 6);
    cdHdr.writeUInt16LE(0, 10); // stored
    cdHdr.writeUInt32LE(crc, 16);
    cdHdr.writeUInt32LE(dataBuf.length, 20);
    cdHdr.writeUInt32LE(dataBuf.length, 24);
    cdHdr.writeUInt16LE(nameBuf.length, 28);
    cdHdr.writeUInt32LE(offset, 42);
    cdParts.push(cdHdr, nameBuf);

    offset += 30 + nameBuf.length + dataBuf.length;
  }

  const cdBuf = Buffer.concat(cdParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...localParts, cdBuf, eocd]);
}

const sampleXlsxBuf = buildStoredZipBuffer([
  {
    name: 'xl/workbook.xml',
    content:
      '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Unit" r:id="rId1"/><sheet name="Sales Voucher" r:id="rId2"/><sheet name="Sales Order" r:id="rId3"/></sheets></workbook>',
  },
  {
    name: 'xl/_rels/workbook.xml.rels',
    content:
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Target="worksheets/sheet2.xml"/><Relationship Id="rId3" Target="worksheets/sheet3.xml"/></Relationships>',
  },
  {
    name: 'xl/worksheets/sheet1.xml',
    content:
      '<worksheet><sheetData><row><c r="A1" t="inlineStr"><is><t>Symbol</t></is></c><c r="B1" t="inlineStr"><is><t>Type of Unit</t></is></c><c r="C1" t="inlineStr"><is><t>Formal name</t></is></c></row><row><c r="A2" t="inlineStr"><is><t>Nos</t></is></c><c r="B2" t="inlineStr"><is><t>Simple</t></is></c><c r="C2" t="inlineStr"><is><t>Numbers</t></is></c></row></sheetData></worksheet>',
  },
  {
    name: 'xl/worksheets/sheet2.xml',
    content:
      '<worksheet><sheetData><row><c r="A1" t="inlineStr"><is><t>Date</t></is></c><c r="B1" t="inlineStr"><is><t>Voucher Type</t></is></c><c r="C1" t="inlineStr"><is><t>Invoice Number</t></is></c><c r="D1" t="inlineStr"><is><t>Party Name</t></is></c><c r="E1" t="inlineStr"><is><t>Invoice Value</t></is></c><c r="F1" t="inlineStr"><is><t>Item Name</t></is></c><c r="G1" t="inlineStr"><is><t>Quantity</t></is></c><c r="H1" t="inlineStr"><is><t>Item Rate</t></is></c><c r="I1" t="inlineStr"><is><t>Item Amount</t></is></c><c r="J1" t="inlineStr"><is><t>SGST</t></is></c><c r="K1" t="inlineStr"><is><t>CGST</t></is></c></row><row><c r="A2"><v>45342</v></c><c r="B2" t="inlineStr"><is><t>Sales</t></is></c><c r="C2" t="inlineStr"><is><t>XLSX-INV-1</t></is></c><c r="D2" t="inlineStr"><is><t>Xlsx Customer Ltd</t></is></c><c r="E2"><v>1180</v></c><c r="F2" t="inlineStr"><is><t>Widget A</t></is></c><c r="G2"><v>10</v></c><c r="H2"><v>100</v></c><c r="I2"><v>1000</v></c><c r="J2"><v>90</v></c><c r="K2"><v>90</v></c></row></sheetData></worksheet>',
  },
  {
    name: 'xl/worksheets/sheet3.xml',
    content:
      '<worksheet><sheetData><row><c r="A1" t="inlineStr"><is><t>Order No.</t></is></c></row><row><c r="A2" t="inlineStr"><is><t>SO-1</t></is></c></row></sheetData></worksheet>',
  },
]);

  const xlsxRep1 = await ingestXlsxWorkbook(db, sampleXlsxBuf, { companyCode: 'UNIT-TEST-CO', sourceRef: 'unit_test.xlsx' });
  const xlsxRep2 = await ingestXlsxWorkbook(db, sampleXlsxBuf, { companyCode: 'UNIT-TEST-CO', sourceRef: 'unit_test.xlsx' });
  assert.equal(xlsxRep1.counts.units, 1);
  assert.equal(xlsxRep1.counts.vouchers, 1);
  assert.equal(xlsxRep1.skippedSheets.length, 1);
  assert.equal(xlsxRep1.skippedSheets[0].sheetName, 'Sales Order');
  const xlsxVchCountRow = await db.queryOne<{ cnt: number }>(
    "SELECT COUNT(*) as cnt FROM vouchers WHERE voucher_number = 'XLSX-INV-1'"
  );
  assert.equal(xlsxVchCountRow?.cnt, 1);
  assert.equal(xlsxRep2.status, 'PARTIAL');

  const totalSyncLogsRow = await db.queryOne<{ cnt: number }>('SELECT COUNT(*) as cnt FROM tally_sync_logs');
  console.log('DATABASE MIGRATIONS, SCHEMA & INGESTION VERIFICATIONS PASSED:', {
    tables: expectedTables.length,
    syncLogs: totalSyncLogsRow?.cnt ?? 0,
  });
} finally {
  await db.close();
}
