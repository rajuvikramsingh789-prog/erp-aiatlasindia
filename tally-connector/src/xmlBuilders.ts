const GST_STATE_CODES: Record<string, string> = {
  '01': 'Jammu and Kashmir',
  '02': 'Himachal Pradesh',
  '03': 'Punjab',
  '04': 'Chandigarh',
  '05': 'Uttarakhand',
  '06': 'Haryana',
  '07': 'Delhi',
  '08': 'Rajasthan',
  '09': 'Uttar Pradesh',
  '10': 'Bihar',
  '11': 'Sikkim',
  '12': 'Arunachal Pradesh',
  '13': 'Nagaland',
  '14': 'Manipur',
  '15': 'Mizoram',
  '16': 'Tripura',
  '17': 'Meghalaya',
  '18': 'Assam',
  '19': 'West Bengal',
  '20': 'Jharkhand',
  '21': 'Odisha',
  '22': 'Chhattisgarh',
  '23': 'Madhya Pradesh',
  '24': 'Gujarat',
  '26': 'Dadra and Nagar Haveli and Daman and Diu',
  '27': 'Maharashtra',
  '29': 'Karnataka',
  '30': 'Goa',
  '31': 'Lakshadweep',
  '32': 'Kerala',
  '33': 'Tamil Nadu',
  '34': 'Puducherry',
  '35': 'Andaman and Nicobar Islands',
  '36': 'Telangana',
  '37': 'Andhra Pradesh',
  '38': 'Ladakh',
};

export interface GstinValidationResult {
  valid: boolean;
  stateCode: string;
  stateName: string;
  pan: string;
  reason: string;
}

export function validateIndianGSTIN(gstin: string): GstinValidationResult {
  const normalized = gstin.trim().toUpperCase();
  const regex = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/;
  const valid = regex.test(normalized);
  const stateCode = normalized.slice(0, 2);
  const stateName = GST_STATE_CODES[stateCode] ?? `State Code ${stateCode || 'Unknown'}`;
  const pan = normalized.slice(2, 12);

  return {
    valid,
    stateCode,
    stateName,
    pan,
    reason: valid
      ? `Active 15-digit GSTIN format verified for ${stateName} (${stateCode})`
      : 'Invalid 15-character GSTIN format',
  };
}

export function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function formatTallyDate(dateStr: string): string {
  const trimmed = dateStr.trim();
  if (/^\d{8}$/.test(trimmed)) return trimmed;
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed.replace(/-/g, '');
  const parsed = new Date(trimmed);
  if (!Number.isNaN(parsed.getTime())) {
    const yyyy = parsed.getFullYear();
    const mm = String(parsed.getMonth() + 1).padStart(2, '0');
    const dd = String(parsed.getDate()).padStart(2, '0');
    return `${yyyy}${mm}${dd}`;
  }
  const now = new Date();
  return `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`;
}

export interface InvoiceLineItemPayload {
  description: string;
  skuCode: string;
  hsn: string;
  quantity: number;
  unit: string;
  rate: number;
  taxableValue: number;
  cgstRate: number;
  cgstAmount: number;
  sgstRate: number;
  sgstAmount: number;
  igstRate?: number;
  igstAmount?: number;
  totalAmount: number;
  godownName?: string;
  movementType?: 'IN' | 'OUT' | 'TRANSFER' | 'ADJUSTMENT';
  sourceGodownName?: string;
  destinationGodownName?: string;
}

export interface InvoicePayload {
  id?: string;
  label?: string;
  invoiceNumber: string;
  invoiceDate: string;
  poReference: string;
  vendorName: string;
  vendorGstin: string;
  vendorAddress: string;
  vendorState: string;
  buyerName: string;
  buyerGstin: string;
  buyerAddress: string;
  buyerState: string;
  placeOfSupply: string;
  taxType?: 'CGST_SGST' | 'IGST';
  lineItems: InvoiceLineItemPayload[];
  taxableTotal: number;
  totalCgst: number;
  totalSgst: number;
  totalIgst: number;
  grandTotal: number;
  paymentTerms: string;
}

export type TallyVoucherTypeName = 'Sales' | 'Purchase' | 'Payment' | 'Receipt' | 'Stock Journal';

export interface TallyVoucherImportInput {
  voucherType: TallyVoucherTypeName;
  voucherNumber: string;
  voucherDate: string;
  referenceNumber?: string;
  companyName: string;
  partyName?: string;
  partyGstin?: string;
  cashOrBankLedger?: string;
  placeOfSupply?: string;
  narration?: string;
  taxRegime?: 'CGST_SGST' | 'IGST' | 'EXEMPT' | 'NONE';
  taxableAmount: number;
  cgstAmount: number;
  sgstAmount: number;
  igstAmount: number;
  grandTotal: number;
  items?: Array<{
    sku?: string;
    description: string;
    quantity: number;
    uom: string;
    rate: number;
    taxableValue: number;
    godownName?: string;
    movementType?: 'IN' | 'OUT' | 'TRANSFER' | 'ADJUSTMENT';
    sourceGodownName?: string;
    destinationGodownName?: string;
  }>;
}

function buildCompanyStaticVar(companyName?: string): string {
  return companyName?.trim()
    ? `<SVCURRENTCOMPANY>${escapeXml(companyName.trim())}</SVCURRENTCOMPANY>`
    : '';
}

function buildCollectionExportXML(
  collectionId: string,
  tallyType: string,
  fetchFields: string[],
  options?: { companyName?: string; childOf?: string; belongsTo?: boolean; extraStaticVars?: string }
): string {
  const childOfTag = options?.childOf
    ? `<CHILDOF>${escapeXml(options.childOf)}</CHILDOF>${options.belongsTo ? '<BELONGSTO>Yes</BELONGSTO>' : ''}`
    : '';
  return `<ENVELOPE>
  <HEADER>
    <VERSION>1</VERSION>
    <TALLYREQUEST>Export</TALLYREQUEST>
    <TYPE>Collection</TYPE>
    <ID>${escapeXml(collectionId)}</ID>
  </HEADER>
  <BODY>
    <DESC>
      <STATICVARIABLES>
        <SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
        ${buildCompanyStaticVar(options?.companyName)}
        ${options?.extraStaticVars || ''}
      </STATICVARIABLES>
      <TDL>
        <TDLMESSAGE>
          <COLLECTION NAME="${escapeXml(collectionId)}" ISMODIFY="No">
            <TYPE>${escapeXml(tallyType)}</TYPE>
            ${childOfTag}
            <FETCH>${fetchFields.join(',')}</FETCH>
          </COLLECTION>
        </TDLMESSAGE>
      </TDL>
    </DESC>
  </BODY>
</ENVELOPE>`;
}

export function buildCompanyListRequestXML(): string {
  return buildCollectionExportXML('List of Companies', 'Company', [
    'NAME',
    'GSTIN',
    'STATENAME',
    'STARTINGFROM',
    'BOOKSFROM',
    'GUID',
  ]);
}

export function buildUnitsExportRequestXML(companyName?: string): string {
  return buildCollectionExportXML(
    'Units Export',
    'Unit',
    ['NAME', 'SYMBOL', 'FORMALNAME', 'DECIMALPLACES', 'GUID', 'ALTERID'],
    { companyName }
  );
}

export function buildGodownsExportRequestXML(companyName?: string): string {
  return buildCollectionExportXML(
    'Godowns Export',
    'Godown',
    ['NAME', 'PARENT', 'ADDRESS', 'GUID', 'ALTERID'],
    { companyName }
  );
}

export function buildLedgersExportRequestXML(companyName?: string, groupFilter?: string): string {
  return buildCollectionExportXML(
    'Ledgers Export',
    'Ledger',
    [
      'NAME',
      'PARENT',
      'PARTYGSTIN',
      'LEDSTATENAME',
      'LEDGERPHONE',
      'EMAIL',
      'CREDITLIMIT',
      'OPENINGBALANCE',
      'CLOSINGBALANCE',
      'GUID',
      'ALTERID',
    ],
    {
      companyName,
      childOf: groupFilter,
      belongsTo: Boolean(groupFilter),
    }
  );
}

export function buildSundryDebtorsRequestXML(companyName?: string): string {
  return buildLedgersExportRequestXML(companyName, 'Sundry Debtors');
}

export function buildStockItemsExportRequestXML(companyName?: string): string {
  return buildCollectionExportXML(
    'Stock Items Export',
    'StockItem',
    [
      'NAME',
      'ALIAS',
      'PARTNO',
      'PARENT',
      'BASEUNITS',
      'HSNCODE',
      'GSTRATE',
      'REORDERLEVEL',
      'OPENINGBALANCE',
      'CLOSINGBALANCE',
      'OPENINGRATE',
      'GODOWNNAME',
      'GUID',
      'ALTERID',
    ],
    { companyName }
  );
}

export function buildVouchersExportRequestXML(
  companyName?: string,
  options?: { fromDate?: string; toDate?: string }
): string {
  const fromVar = options?.fromDate ? `<SVFROMDATE>${formatTallyDate(options.fromDate)}</SVFROMDATE>` : '';
  const toVar = options?.toDate ? `<SVTODATE>${formatTallyDate(options.toDate)}</SVTODATE>` : '';
  return buildCollectionExportXML(
    'Vouchers Export',
    'Voucher',
    [
      'DATE',
      'VOUCHERTYPENAME',
      'VOUCHERNUMBER',
      'REFERENCE',
      'PARTYLEDGERNAME',
      'PARTYGSTIN',
      'PLACEOFSUPPLY',
      'NARRATION',
      'GUID',
      'ALTERID',
      'ALLLEDGERENTRIES.LIST',
      'ALLINVENTORYENTRIES.LIST',
    ],
    {
      companyName,
      extraStaticVars: `${fromVar}${toVar}`,
    }
  );
}

/**
 * Generates a TallyPrime Import XML envelope for Sales, Purchase, Payment, Receipt, or Stock Journal.
 */
export function generateTallyVoucherImportXML(v: TallyVoucherImportInput): string {
  const dateFormatted = formatTallyDate(v.voucherDate);
  const items = v.items || [];
  const isIgst = v.igstAmount > 0 || v.taxRegime === 'IGST';

  if (v.voucherType === 'Stock Journal') {
    const inItems = items.filter((i) => i.movementType === 'IN' || i.movementType === 'TRANSFER');
    const outItems = items.filter((i) => i.movementType === 'OUT' || i.movementType === 'TRANSFER');

    const renderStockJournalItem = (
      item: NonNullable<TallyVoucherImportInput['items']>[number],
      isIn: boolean,
      godown: string | undefined
    ) => `            <${isIn ? 'INVENTORYENTRIESIN.LIST' : 'INVENTORYENTRIESOUT.LIST'}>
              <STOCKITEMNAME>${escapeXml(item.sku ? `${item.sku} - ${item.description}` : item.description)}</STOCKITEMNAME>
              <ISDEEMEDPOSITIVE>${isIn ? 'Yes' : 'No'}</ISDEEMEDPOSITIVE>
              <RATE>${item.rate.toFixed(2)}/${escapeXml(item.uom)}</RATE>
              <AMOUNT>${isIn ? '-' : ''}${item.taxableValue.toFixed(2)}</AMOUNT>
              <ACTUALQTY>${item.quantity} ${escapeXml(item.uom)}</ACTUALQTY>
              <BILLEDQTY>${item.quantity} ${escapeXml(item.uom)}</BILLEDQTY>
              ${
                godown
                  ? `<BATCHALLOCATIONS.LIST><GODOWNNAME>${escapeXml(godown)}</GODOWNNAME><BATCHNAME>Primary Batch</BATCHNAME><AMOUNT>${isIn ? '-' : ''}${item.taxableValue.toFixed(2)}</AMOUNT><ACTUALQTY>${item.quantity} ${escapeXml(item.uom)}</ACTUALQTY><BILLEDQTY>${item.quantity} ${escapeXml(item.uom)}</BILLEDQTY></BATCHALLOCATIONS.LIST>`
                  : ''
              }
            </${isIn ? 'INVENTORYENTRIESIN.LIST' : 'INVENTORYENTRIESOUT.LIST'}>`;

    const outXml = outItems.map((i) => renderStockJournalItem(i, false, i.sourceGodownName || i.godownName)).join('\n');
    const inXml = inItems.map((i) => renderStockJournalItem(i, true, i.destinationGodownName || i.godownName)).join('\n');

    return `<ENVELOPE>
  <HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER>
  <BODY>
    <IMPORTDATA>
      <REQUESTDESC>
        <REPORTNAME>Vouchers</REPORTNAME>
        <STATICVARIABLES>${buildCompanyStaticVar(v.companyName)}</STATICVARIABLES>
      </REQUESTDESC>
      <REQUESTDATA>
        <TALLYMESSAGE xmlns:UDF="TallyUDF">
          <VOUCHER VCHTYPE="Stock Journal" ACTION="Create" OBJVIEW="Consumption Voucher View">
            <DATE>${dateFormatted}</DATE>
            <EFFECTIVEDATE>${dateFormatted}</EFFECTIVEDATE>
            <VOUCHERTYPENAME>Stock Journal</VOUCHERTYPENAME>
            <VOUCHERNUMBER>${escapeXml(v.voucherNumber)}</VOUCHERNUMBER>
            <NARRATION>${escapeXml(v.narration || `Stock Journal #${v.voucherNumber}`)}</NARRATION>
${outXml}
${inXml}
          </VOUCHER>
        </TALLYMESSAGE>
      </REQUESTDATA>
    </IMPORTDATA>
  </BODY>
</ENVELOPE>`;
  }

  if (v.voucherType === 'Payment' || v.voucherType === 'Receipt') {
    const isPayment = v.voucherType === 'Payment';
    const partyLedger = v.partyName || 'Sundry Party';
    const bankLedger = v.cashOrBankLedger || 'Cash';
    return `<ENVELOPE>
  <HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER>
  <BODY>
    <IMPORTDATA>
      <REQUESTDESC>
        <REPORTNAME>Vouchers</REPORTNAME>
        <STATICVARIABLES>${buildCompanyStaticVar(v.companyName)}</STATICVARIABLES>
      </REQUESTDESC>
      <REQUESTDATA>
        <TALLYMESSAGE xmlns:UDF="TallyUDF">
          <VOUCHER VCHTYPE="${v.voucherType}" ACTION="Create" OBJVIEW="Accounting Voucher View">
            <DATE>${dateFormatted}</DATE>
            <EFFECTIVEDATE>${dateFormatted}</EFFECTIVEDATE>
            <VOUCHERTYPENAME>${v.voucherType}</VOUCHERTYPENAME>
            <VOUCHERNUMBER>${escapeXml(v.voucherNumber)}</VOUCHERNUMBER>
            <PARTYLEDGERNAME>${escapeXml(partyLedger)}</PARTYLEDGERNAME>
            <NARRATION>${escapeXml(v.narration || `${v.voucherType} #${v.voucherNumber}`)}</NARRATION>
            <ALLLEDGERENTRIES.LIST>
              <LEDGERNAME>${escapeXml(partyLedger)}</LEDGERNAME>
              <ISDEEMEDPOSITIVE>${isPayment ? 'Yes' : 'No'}</ISDEEMEDPOSITIVE>
              <AMOUNT>${isPayment ? '-' : ''}${v.grandTotal.toFixed(2)}</AMOUNT>
            </ALLLEDGERENTRIES.LIST>
            <ALLLEDGERENTRIES.LIST>
              <LEDGERNAME>${escapeXml(bankLedger)}</LEDGERNAME>
              <ISDEEMEDPOSITIVE>${isPayment ? 'No' : 'Yes'}</ISDEEMEDPOSITIVE>
              <AMOUNT>${isPayment ? '' : '-'}${v.grandTotal.toFixed(2)}</AMOUNT>
            </ALLLEDGERENTRIES.LIST>
          </VOUCHER>
        </TALLYMESSAGE>
      </REQUESTDATA>
    </IMPORTDATA>
  </BODY>
</ENVELOPE>`;
  }

  // Sales or Purchase Invoice Voucher
  const isPurchase = v.voucherType === 'Purchase';
  const partyLedger = v.partyName || (isPurchase ? 'Sundry Creditor' : 'Sundry Debtor');
  const totalTax = v.cgstAmount + v.sgstAmount + v.igstAmount;
  const effectiveGstPct =
    v.taxableAmount > 0 && totalTax > 0 ? Math.round((totalTax / v.taxableAmount) * 1000) / 10 : 0;
  const halfPct = Math.round((effectiveGstPct / 2) * 100) / 100;
  const taxSuffix = effectiveGstPct > 0 ? ` @ ${effectiveGstPct}%` : '';

  const expenseOrSalesLedger = isPurchase
    ? isIgst
      ? `Interstate Purchases${taxSuffix}`
      : `Local Purchases${taxSuffix}`
    : isIgst
    ? `Interstate Sales${taxSuffix}`
    : `Local Sales${taxSuffix}`;
  const taxPrefix = isPurchase ? 'Input' : 'Output';

  const taxEntries =
    v.taxRegime === 'EXEMPT' || v.taxRegime === 'NONE' || totalTax === 0
      ? ''
      : isIgst
      ? `            <ALLLEDGERENTRIES.LIST>
              <LEDGERNAME>${taxPrefix} IGST @ ${effectiveGstPct}%</LEDGERNAME>
              <ISDEEMEDPOSITIVE>${isPurchase ? 'Yes' : 'No'}</ISDEEMEDPOSITIVE>
              <AMOUNT>${isPurchase ? '-' : ''}${v.igstAmount.toFixed(2)}</AMOUNT>
            </ALLLEDGERENTRIES.LIST>`
      : `            <ALLLEDGERENTRIES.LIST>
              <LEDGERNAME>${taxPrefix} CGST @ ${halfPct}%</LEDGERNAME>
              <ISDEEMEDPOSITIVE>${isPurchase ? 'Yes' : 'No'}</ISDEEMEDPOSITIVE>
              <AMOUNT>${isPurchase ? '-' : ''}${v.cgstAmount.toFixed(2)}</AMOUNT>
            </ALLLEDGERENTRIES.LIST>
            <ALLLEDGERENTRIES.LIST>
              <LEDGERNAME>${taxPrefix} SGST @ ${halfPct}%</LEDGERNAME>
              <ISDEEMEDPOSITIVE>${isPurchase ? 'Yes' : 'No'}</ISDEEMEDPOSITIVE>
              <AMOUNT>${isPurchase ? '-' : ''}${v.sgstAmount.toFixed(2)}</AMOUNT>
            </ALLLEDGERENTRIES.LIST>`;

  const inventoryXml = items
    .map(
      (item) => `            <ALLINVENTORYENTRIES.LIST>
              <STOCKITEMNAME>${escapeXml(item.sku ? `${item.sku} - ${item.description.slice(0, 34)}` : item.description.slice(0, 40))}</STOCKITEMNAME>
              <ISDEEMEDPOSITIVE>${isPurchase ? 'Yes' : 'No'}</ISDEEMEDPOSITIVE>
              <RATE>${item.rate.toFixed(2)}/${escapeXml(item.uom)}</RATE>
              <AMOUNT>${isPurchase ? '-' : ''}${item.taxableValue.toFixed(2)}</AMOUNT>
              <ACTUALQTY>${item.quantity} ${escapeXml(item.uom)}</ACTUALQTY>
              <BILLEDQTY>${item.quantity} ${escapeXml(item.uom)}</BILLEDQTY>
            </ALLINVENTORYENTRIES.LIST>`
    )
    .join('\n');

  return `<ENVELOPE>
  <HEADER>
    <TALLYREQUEST>Import Data</TALLYREQUEST>
  </HEADER>
  <BODY>
    <IMPORTDATA>
      <REQUESTDESC>
        <REPORTNAME>Vouchers</REPORTNAME>
        <STATICVARIABLES>${buildCompanyStaticVar(v.companyName)}</STATICVARIABLES>
      </REQUESTDESC>
      <REQUESTDATA>
        <TALLYMESSAGE xmlns:UDF="TallyUDF">
          <VOUCHER VCHTYPE="${v.voucherType}" ACTION="Create" OBJVIEW="Invoice Voucher View">
            <DATE>${dateFormatted}</DATE>
            <EFFECTIVEDATE>${dateFormatted}</EFFECTIVEDATE>
            <VOUCHERTYPENAME>${v.voucherType}</VOUCHERTYPENAME>
            <REFERENCE>${escapeXml(v.referenceNumber || v.voucherNumber)}</REFERENCE>
            <VOUCHERNUMBER>${escapeXml(v.voucherNumber)}</VOUCHERNUMBER>
            <PARTYLEDGERNAME>${escapeXml(partyLedger)}</PARTYLEDGERNAME>
            ${v.partyGstin ? `<PARTYGSTIN>${escapeXml(v.partyGstin)}</PARTYGSTIN>` : ''}
            ${v.placeOfSupply ? `<PLACEOFSUPPLY>${escapeXml(v.placeOfSupply)}</PLACEOFSUPPLY>` : ''}
            <NARRATION>${escapeXml(v.narration || `${v.voucherType} Voucher ${v.voucherNumber}`)}</NARRATION>
            <PERSISTEDVIEW>Invoice Voucher View</PERSISTEDVIEW>

            <ALLLEDGERENTRIES.LIST>
              <LEDGERNAME>${escapeXml(partyLedger)}</LEDGERNAME>
              <ISDEEMEDPOSITIVE>${isPurchase ? 'No' : 'Yes'}</ISDEEMEDPOSITIVE>
              <AMOUNT>${isPurchase ? '' : '-'}${v.grandTotal.toFixed(2)}</AMOUNT>
              <BILLALLOCATIONS.LIST>
                <NAME>${escapeXml(v.voucherNumber)}</NAME>
                <BILLTYPE>New Ref</BILLTYPE>
                <AMOUNT>${isPurchase ? '' : '-'}${v.grandTotal.toFixed(2)}</AMOUNT>
              </BILLALLOCATIONS.LIST>
            </ALLLEDGERENTRIES.LIST>

            <ALLLEDGERENTRIES.LIST>
              <LEDGERNAME>${escapeXml(expenseOrSalesLedger)}</LEDGERNAME>
              <ISDEEMEDPOSITIVE>${isPurchase ? 'Yes' : 'No'}</ISDEEMEDPOSITIVE>
              <AMOUNT>${isPurchase ? '-' : ''}${v.taxableAmount.toFixed(2)}</AMOUNT>
            </ALLLEDGERENTRIES.LIST>

${taxEntries}
${inventoryXml}
          </VOUCHER>
        </TALLYMESSAGE>
      </REQUESTDATA>
    </IMPORTDATA>
  </BODY>
</ENVELOPE>`;
}

/**
 * Backward-compatible Purchase Voucher XML builder from InvoicePayload.
 */
export function generateTallyVoucherXML(inv: InvoicePayload): string {
  return generateTallyVoucherImportXML({
    voucherType: 'Purchase',
    voucherNumber: inv.invoiceNumber,
    voucherDate: inv.invoiceDate,
    referenceNumber: inv.poReference || inv.invoiceNumber,
    companyName: inv.buyerName,
    partyName: inv.vendorName,
    partyGstin: inv.vendorGstin,
    placeOfSupply: inv.placeOfSupply,
    taxRegime: inv.totalIgst > 0 || inv.taxType === 'IGST' ? 'IGST' : 'CGST_SGST',
    taxableAmount: inv.taxableTotal,
    cgstAmount: inv.totalCgst,
    sgstAmount: inv.totalSgst,
    igstAmount: inv.totalIgst,
    grandTotal: inv.grandTotal,
    narration: `AI Import: GST purchase bill ${inv.invoiceNumber}${inv.poReference ? ` against PO ${inv.poReference}` : ''}. Validated GSTIN: ${inv.vendorGstin}.`,
    items: inv.lineItems.map((l) => ({
      sku: l.skuCode,
      description: l.description,
      quantity: l.quantity,
      uom: l.unit,
      rate: l.rate,
      taxableValue: l.taxableValue,
      godownName: l.godownName,
    })),
  });
}

export function extractXmlTagValues(xml: string, tagName: string): string[] {
  const regex = new RegExp(`<${tagName}[^>]*>([\\s\\S]*?)</${tagName}>`, 'gi');
  const matches: string[] = [];
  let match: RegExpExecArray | null;
  while ((match = regex.exec(xml)) !== null) {
    const cleaned = match[1].trim();
    if (cleaned) matches.push(cleaned);
  }
  return matches;
}

export interface TallyMasterImportBundle {
  companyName: string;
  units?: Array<{ symbol: string; formalName?: string; decimalPlaces?: number }>;
  godowns?: Array<{ name: string; parent?: string; address?: string }>;
  ledgers?: Array<{
    ledgerName: string;
    parentGroup: string;
    gstin?: string;
    stateName?: string;
    openingBalance?: number;
    openingBalanceType?: 'Dr' | 'Cr';
  }>;
  stockItems?: Array<{
    sku: string;
    itemName: string;
    category?: string;
    uom: string;
    hsnSac?: string;
    gstRate?: number;
    openingStock?: number;
    unitCost?: number;
  }>;
}

/**
 * Generates a TallyPrime Import Data XML envelope for Masters (Units, Godowns, Ledgers, Stock Items).
 */
export function generateTallyMasterImportXML(bundle: TallyMasterImportBundle): string {
  const messages: string[] = [];

  for (const u of bundle.units || []) {
    messages.push(`          <UNIT NAME="${escapeXml(u.symbol)}" ACTION="Create">
            <NAME>${escapeXml(u.symbol)}</NAME>
            <ISSIMPLEUNIT>Yes</ISSIMPLEUNIT>
            <FORMALNAME>${escapeXml(u.formalName || u.symbol)}</FORMALNAME>
            <DECIMALPLACES>${Math.max(0, Math.round(u.decimalPlaces ?? 0))}</DECIMALPLACES>
          </UNIT>`);
  }

  for (const g of bundle.godowns || []) {
    messages.push(`          <GODOWN NAME="${escapeXml(g.name)}" ACTION="Create">
            <NAME>${escapeXml(g.name)}</NAME>
            <PARENT>${escapeXml(g.parent || 'Primary')}</PARENT>
            ${g.address ? `<ADDRESS.LIST><ADDRESS>${escapeXml(g.address)}</ADDRESS></ADDRESS.LIST>` : ''}
          </GODOWN>`);
  }

  for (const l of bundle.ledgers || []) {
    const signedOpening =
      (l.openingBalance || 0) === 0
        ? '0.00'
        : l.openingBalanceType === 'Dr'
        ? `-${Math.abs(l.openingBalance || 0).toFixed(2)}`
        : `${Math.abs(l.openingBalance || 0).toFixed(2)}`;
    messages.push(`          <LEDGER NAME="${escapeXml(l.ledgerName)}" ACTION="Create">
            <NAME>${escapeXml(l.ledgerName)}</NAME>
            <PARENT>${escapeXml(l.parentGroup)}</PARENT>
            ${l.gstin ? `<PARTYGSTIN>${escapeXml(l.gstin)}</PARTYGSTIN>` : ''}
            ${l.stateName ? `<LEDSTATENAME>${escapeXml(l.stateName)}</LEDSTATENAME>` : ''}
            <OPENINGBALANCE>${signedOpening}</OPENINGBALANCE>
          </LEDGER>`);
  }

  for (const s of bundle.stockItems || []) {
    messages.push(`          <STOCKITEM NAME="${escapeXml(s.itemName)}" ACTION="Create">
            <NAME>${escapeXml(s.itemName)}</NAME>
            <ALIAS>${escapeXml(s.sku)}</ALIAS>
            <PARTNO>${escapeXml(s.sku)}</PARTNO>
            <PARENT>${escapeXml(s.category || 'Primary')}</PARENT>
            <BASEUNITS>${escapeXml(s.uom || 'PCS')}</BASEUNITS>
            ${s.hsnSac ? `<HSNCODE>${escapeXml(s.hsnSac)}</HSNCODE>` : ''}
            ${s.gstRate !== undefined ? `<GSTRATE>${Number(s.gstRate)}</GSTRATE>` : ''}
            <OPENINGBALANCE>${Number(s.openingStock || 0)} ${escapeXml(s.uom || 'PCS')}</OPENINGBALANCE>
            <OPENINGRATE>${Number(s.unitCost || 0).toFixed(2)}/${escapeXml(s.uom || 'PCS')}</OPENINGRATE>
          </STOCKITEM>`);
  }

  return `<ENVELOPE>
  <HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER>
  <BODY>
    <IMPORTDATA>
      <REQUESTDESC>
        <REPORTNAME>All Masters</REPORTNAME>
        <STATICVARIABLES>${buildCompanyStaticVar(bundle.companyName)}</STATICVARIABLES>
      </REQUESTDESC>
      <REQUESTDATA>
        <TALLYMESSAGE xmlns:UDF="TallyUDF">
${messages.join('\n')}
        </TALLYMESSAGE>
      </REQUESTDATA>
    </IMPORTDATA>
  </BODY>
</ENVELOPE>`;
}
