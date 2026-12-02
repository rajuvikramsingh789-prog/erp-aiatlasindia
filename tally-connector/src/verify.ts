import assert from 'node:assert/strict';
import {
  buildCompanyListRequestXML,
  buildGodownsExportRequestXML,
  buildLedgersExportRequestXML,
  buildStockItemsExportRequestXML,
  buildUnitsExportRequestXML,
  buildVouchersExportRequestXML,
  extractXmlTagValues,
  generateTallyMasterImportXML,
  generateTallyVoucherImportXML,
  generateTallyVoucherXML,
  parseTallyCompaniesResponse,
  parseTallyGodownsResponse,
  parseTallyImportResponse,
  parseTallyLedgersResponse,
  parseTallyStockItemsResponse,
  parseTallyUnitsResponse,
  parseTallyVouchersResponse,
  TallyConnectorClient,
  TallySyncBridge,
  validateIndianGSTIN,
} from './index.ts';

// 1. Validate Indian GSTIN checks
const mh = validateIndianGSTIN('27AABCU9603R1ZM');
assert.equal(mh.valid, true);
assert.equal(mh.stateCode, '27');
assert.equal(mh.stateName, 'Maharashtra');
assert.equal(validateIndianGSTIN('INVALID_GSTIN').valid, false);

// 2. Verify all Master & Voucher Export Request XML builders
assert.ok(buildCompanyListRequestXML().includes('<TYPE>Company</TYPE>'));
assert.ok(buildUnitsExportRequestXML('Test Co').includes('<TYPE>Unit</TYPE>'));
assert.ok(buildGodownsExportRequestXML('Test Co').includes('<TYPE>Godown</TYPE>'));
assert.ok(buildLedgersExportRequestXML('Test Co').includes('<TYPE>Ledger</TYPE>'));
assert.ok(buildStockItemsExportRequestXML('Test Co').includes('<TYPE>StockItem</TYPE>'));
assert.ok(
  buildVouchersExportRequestXML('Test Co', { fromDate: '2026-04-01', toDate: '2026-12-01' }).includes(
    '<SVFROMDATE>20260401</SVFROMDATE>'
  )
);

// 3. Verify XML parsers for Companies, Units, Godowns, Ledgers, Stock Items, Vouchers, Import Response
const companies = parseTallyCompaniesResponse(
  '<ENVELOPE><BODY><DATA><COLLECTION><COMPANY><NAME>Test Co</NAME><GUID>co-guid-1</GUID><GSTIN>27AABCU9603R1ZM</GSTIN></COMPANY></COLLECTION></DATA></BODY></ENVELOPE>'
);
assert.equal(companies.length, 1);
assert.equal(companies[0].tallyCompanyGuid, 'co-guid-1');

const units = parseTallyUnitsResponse('<UNIT><SYMBOL>PCS</SYMBOL><FORMALNAME>Pieces</FORMALNAME><GUID>u-1</GUID></UNIT>');
assert.equal(units[0].symbol, 'PCS');

const godowns = parseTallyGodownsResponse('<GODOWN><NAME>Main Warehouse</NAME><GUID>g-1</GUID></GODOWN>');
assert.equal(godowns[0].name, 'Main Warehouse');

const ledgers = parseTallyLedgersResponse(
  '<LEDGER><NAME>Test Debtor</NAME><PARENT>Sundry Debtors</PARENT><PARTYGSTIN>27AABCT1111F1Z5</PARTYGSTIN><GUID>l-1</GUID></LEDGER>'
);
assert.equal(ledgers[0].ledgerGroup, 'Sundry Debtors');

const stockItems = parseTallyStockItemsResponse(
  '<STOCKITEM><NAME>Relay 24V</NAME><PARTNO>SKU-01</PARTNO><BASEUNITS>PCS</BASEUNITS><GSTRATE>18</GSTRATE><GUID>s-1</GUID></STOCKITEM>'
);
assert.equal(stockItems[0].sku, 'SKU-01');

const vouchers = parseTallyVouchersResponse(
  `<VOUCHER VCHTYPE="Sales">
    <DATE>20261201</DATE>
    <VOUCHERTYPENAME>Sales</VOUCHERTYPENAME>
    <VOUCHERNUMBER>SLS-01</VOUCHERNUMBER>
    <PARTYLEDGERNAME>Test Debtor</PARTYLEDGERNAME>
    <GUID>v-guid-1</GUID>
    <ALLLEDGERENTRIES.LIST><LEDGERNAME>Test Debtor</LEDGERNAME><AMOUNT>-1180</AMOUNT></ALLLEDGERENTRIES.LIST>
    <ALLLEDGERENTRIES.LIST><LEDGERNAME>Local Sales</LEDGERNAME><AMOUNT>1000</AMOUNT></ALLLEDGERENTRIES.LIST>
    <ALLLEDGERENTRIES.LIST><LEDGERNAME>Output CGST</LEDGERNAME><AMOUNT>90</AMOUNT></ALLLEDGERENTRIES.LIST>
    <ALLLEDGERENTRIES.LIST><LEDGERNAME>Output SGST</LEDGERNAME><AMOUNT>90</AMOUNT></ALLLEDGERENTRIES.LIST>
  </VOUCHER>`
);
assert.equal(vouchers[0].voucherType, 'Sales');
assert.equal(vouchers[0].tallyVoucherGuid, 'v-guid-1');
assert.equal(vouchers[0].cgstAmount, 90);

// 4. Verify Import XML generators for Sales, Purchase, Receipt, Payment, Stock Journal
for (const vt of ['Sales', 'Purchase', 'Receipt', 'Payment', 'Stock Journal'] as const) {
  const xmlOut = generateTallyVoucherImportXML({
    voucherType: vt,
    voucherNumber: `${vt}-1`,
    voucherDate: '2026-12-01',
    companyName: 'Test Co',
    partyName: 'Test Party',
    taxableAmount: 1000,
    cgstAmount: 90,
    sgstAmount: 90,
    igstAmount: 0,
    grandTotal: 1180,
    items: [
      {
        sku: 'SKU-01',
        description: 'Relay',
        quantity: 1,
        uom: 'PCS',
        rate: 1000,
        taxableValue: 1000,
        movementType: 'TRANSFER',
        sourceGodownName: 'A',
        destinationGodownName: 'B',
      },
    ],
  });
  assert.ok(xmlOut.includes(`<VOUCHERTYPENAME>${vt}</VOUCHERTYPENAME>`));
}

// Backward-compatible Purchase XML test
const compatXml = generateTallyVoucherXML({
  invoiceNumber: 'TEST/26-27/001',
  invoiceDate: '2026-12-01',
  poReference: 'PO-001',
  vendorName: 'Supplier & Co',
  vendorGstin: '24AAKFK8214M1Z8',
  vendorAddress: 'Gandhinagar',
  vendorState: 'Gujarat (24)',
  buyerName: 'Buyer Pvt Ltd',
  buyerGstin: '27AABCU9603R1ZM',
  buyerAddress: 'Mumbai',
  buyerState: 'Maharashtra (27)',
  placeOfSupply: '27-Maharashtra',
  taxType: 'IGST',
  lineItems: [
    {
      description: 'Control Relay <24V>',
      skuCode: 'ITEM-01',
      hsn: '85364900',
      quantity: 10,
      unit: 'PCS',
      rate: 100,
      taxableValue: 1000,
      cgstRate: 0,
      cgstAmount: 0,
      sgstRate: 0,
      sgstAmount: 0,
      igstRate: 18,
      igstAmount: 180,
      totalAmount: 1180,
    },
  ],
  taxableTotal: 1000,
  totalCgst: 0,
  totalSgst: 0,
  totalIgst: 180,
  grandTotal: 1180,
  paymentTerms: '30 Days',
});
assert.ok(compatXml.includes('<LEDGERNAME>Supplier &amp; Co</LEDGERNAME>'));
assert.ok(compatXml.includes('<LEDGERNAME>Input IGST @ 18%</LEDGERNAME>'));

const importOk = parseTallyImportResponse('<RESPONSE><CREATED>1</CREATED><GUID>guid-99</GUID></RESPONSE>');
assert.equal(importOk.ok, true);
assert.equal(importOk.guid, 'guid-99');

const importAltered = parseTallyImportResponse('<RESPONSE><ALTERED>1</ALTERED><GUID>guid-alt-100</GUID></RESPONSE>');
assert.equal(importAltered.ok, true);
assert.equal(importAltered.altered, 1);

const importConflict = parseTallyImportResponse(
  '<RESPONSE><ERRORS>1</ERRORS><LINEERROR>Voucher already exists</LINEERROR></RESPONSE>'
);
assert.equal(importConflict.ok, false);
assert.equal(importConflict.conflictDetected, true);

// Test XML entity unescaping and multi-item Stock Journal / Receipt / Payment voucher parsing
const parsedComplex = parseTallyVouchersResponse(`
<ENVELOPE>
  <BODY>
    <DATA>
      <COLLECTION>
        <VOUCHER REMOTEID="rem-101" VCHTYPE="Purchase">
          <GUID>guid-vch-101</GUID>
          <DATE>20261201</DATE>
          <VOUCHERTYPENAME>Purchase</VOUCHERTYPENAME>
          <VOUCHERNUMBER>PUR/26-27/101</VOUCHERNUMBER>
          <PARTYLEDGERNAME>A &amp; B Components &lt;India&gt;</PARTYLEDGERNAME>
          <NARRATION>IGST Procurement &quot;Batch A&quot;</NARRATION>
          <ALLLEDGERENTRIES.LIST>
            <LEDGERNAME>A &amp; B Components &lt;India&gt;</LEDGERNAME>
            <AMOUNT>2360.00</AMOUNT>
          </ALLLEDGERENTRIES.LIST>
          <ALLLEDGERENTRIES.LIST>
            <LEDGERNAME>Purchase @ 18%</LEDGERNAME>
            <AMOUNT>-2000.00</AMOUNT>
          </ALLLEDGERENTRIES.LIST>
          <ALLLEDGERENTRIES.LIST>
            <LEDGERNAME>Input IGST @ 18%</LEDGERNAME>
            <AMOUNT>-360.00</AMOUNT>
          </ALLLEDGERENTRIES.LIST>
          <ALLINVENTORYENTRIES.LIST>
            <STOCKITEMNAME>PCB Relay 24V</STOCKITEMNAME>
            <GODOWNNAME>Pune Hub</GODOWNNAME>
            <BILLEDQTY>20 PCS</BILLEDQTY>
            <RATE>100.00/PCS</RATE>
            <AMOUNT>-2000.00</AMOUNT>
          </ALLINVENTORYENTRIES.LIST>
        </VOUCHER>
      </COLLECTION>
    </DATA>
  </BODY>
</ENVELOPE>`);
assert.equal(parsedComplex.length, 1);
assert.equal(parsedComplex[0].voucherNumber, 'PUR/26-27/101');
assert.equal(parsedComplex[0].voucherDate, '2026-12-01');
assert.equal(parsedComplex[0].partyName, 'A & B Components <India>');
assert.equal(parsedComplex[0].narration, 'IGST Procurement "Batch A"');
assert.equal(parsedComplex[0].items.length, 1);
assert.equal(parsedComplex[0].items[0].quantity, 20);
assert.equal(parsedComplex[0].items[0].rate, 100);

assert.deepEqual(extractXmlTagValues('<ROW><NAME>Test Co</NAME></ROW>', 'NAME'), ['Test Co']);

// Master Import XML builder verification (Units, Godowns, Ledgers, Stock Items)
const masterXml = generateTallyMasterImportXML({
  companyName: 'Test Co',
  units: [{ symbol: 'PCS', formalName: 'Pieces', decimalPlaces: 0 }],
  godowns: [{ name: 'Main Hub' }],
  ledgers: [{ ledgerName: 'Buyer A', parentGroup: 'Sundry Debtors', gstin: '27AABCU9603R1ZM' }],
  stockItems: [{ sku: 'SKU-1', itemName: 'Widget', uom: 'PCS', hsnSac: '8482', gstRate: 12 }],
});
assert.ok(masterXml.includes('<REPORTNAME>All Masters</REPORTNAME>'));
assert.ok(masterXml.includes('<UNIT NAME="PCS" ACTION="Create">'));
assert.ok(masterXml.includes('<STOCKITEM NAME="Widget" ACTION="Create">'));
assert.ok(masterXml.includes('<GSTRATE>12</GSTRATE>'));

// Dynamic 5% GST slab verification in voucher XML builder
const fivePctXml = generateTallyVoucherImportXML({
  voucherType: 'Sales',
  voucherNumber: 'SLS-5PCT-1',
  voucherDate: '2026-12-01',
  companyName: 'Test Co',
  partyName: 'Buyer A',
  taxRegime: 'IGST',
  taxableAmount: 1000,
  cgstAmount: 0,
  sgstAmount: 0,
  igstAmount: 50,
  grandTotal: 1050,
});
assert.ok(fivePctXml.includes('<LEDGERNAME>Output IGST @ 5%</LEDGERNAME>'));

// Empty / STATUS=0 import response must fail cleanly (no fake sync ok)
assert.equal(parseTallyImportResponse('').ok, false);
assert.equal(parseTallyImportResponse('<ENVELOPE><HEADER><STATUS>0</STATUS></HEADER></ENVELOPE>').ok, false);

const offlineClient = new TallyConnectorClient({ host: '127.0.0.1', port: 59999, timeoutMs: 300 });
const pingRes = await offlineClient.ping();
assert.equal(pingRes.connected, false);
assert.ok(pingRes.status === 'offline' || pingRes.status === 'timeout');

const offlineBridge = new TallySyncBridge({
  backendApiUrl: 'http://127.0.0.1:59998',
  syncToken: 'test-token',
  tallyConfig: { host: '127.0.0.1', port: 59999, timeoutMs: 250 },
});
const safeCycle = await offlineBridge.runCycleSafe();
assert.equal(safeCycle.connected, false);
assert.equal(safeCycle.pullResult, null);
assert.equal(safeCycle.pushResult, null);

console.log('TALLY CONNECTOR VERIFICATIONS PASSED');
