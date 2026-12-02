export type TaxRegime = 'CGST_SGST' | 'IGST' | 'EXEMPT' | 'NONE';

const GSTIN_REGEX = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

const INDIAN_STATE_CODE_BY_NAME: Record<string, string> = {
  'jammu & kashmir': '01',
  'himachal pradesh': '02',
  punjab: '03',
  chandigarh: '04',
  uttarakhand: '05',
  haryana: '06',
  delhi: '07',
  rajasthan: '08',
  'uttar pradesh': '09',
  bihar: '10',
  sikkim: '11',
  'arunachal pradesh': '12',
  nagaland: '13',
  manipur: '14',
  mizoram: '15',
  tripura: '16',
  meghalaya: '17',
  assam: '18',
  'west bengal': '19',
  jharkhand: '20',
  odisha: '21',
  chhattisgarh: '22',
  'madhya pradesh': '23',
  gujarat: '24',
  maharashtra: '27',
  karnataka: '29',
  goa: '30',
  kerala: '32',
  'tamil nadu': '33',
  puducherry: '34',
  telangana: '36',
  'andhra pradesh': '37',
  ladakh: '38',
};

export function validateGstinFormat(rawGstin: string): {
  valid: boolean;
  gstin: string;
  stateCode: string;
  pan: string;
  reason: string;
} {
  const gstin = rawGstin.trim().toUpperCase();
  if (!gstin) {
    return { valid: false, gstin: '', stateCode: '', pan: '', reason: 'GSTIN is empty' };
  }
  if (!GSTIN_REGEX.test(gstin)) {
    return {
      valid: false,
      gstin,
      stateCode: '',
      pan: '',
      reason: `Invalid 15-character GSTIN format: ${gstin}`,
    };
  }
  return {
    valid: true,
    gstin,
    stateCode: gstin.slice(0, 2),
    pan: gstin.slice(2, 12),
    reason: 'Valid GSTIN format',
  };
}

function extractIndianStateCode(value?: string): string {
  const clean = (value || '').trim();
  if (!clean) return '';
  if (GSTIN_REGEX.test(clean.toUpperCase())) {
    return clean.slice(0, 2);
  }
  const prefixDigits = /^([0-3][0-9])\b/.exec(clean);
  if (prefixDigits) return prefixDigits[1];
  return INDIAN_STATE_CODE_BY_NAME[clean.toLowerCase()] || '';
}

/**
 * Determines CGST+SGST (intra-state) vs IGST (inter-state) from GSTIN/state metadata.
 */
export function resolveIndianGstRegime(params: {
  companyStateOrGstin?: string;
  partyStateOrGstin?: string;
  explicitRegime?: TaxRegime;
  igstAmountHint?: number;
}): TaxRegime {
  if (params.explicitRegime) return params.explicitRegime;
  if ((params.igstAmountHint || 0) > 0) return 'IGST';

  const companyCode = extractIndianStateCode(params.companyStateOrGstin);
  const partyCode = extractIndianStateCode(params.partyStateOrGstin);
  if (companyCode && partyCode) {
    return companyCode === partyCode ? 'CGST_SGST' : 'IGST';
  }
  return 'CGST_SGST';
}

export interface VoucherItemInput {
  lineNo?: number;
  sku?: string;
  description: string;
  hsnSac?: string;
  quantity: number;
  uom?: string;
  rate: number;
  discountAmount?: number;
  gstRate?: number;
  taxableValue?: number;
  cgstRate?: number;
  cgstAmount?: number;
  sgstRate?: number;
  sgstAmount?: number;
  igstRate?: number;
  igstAmount?: number;
  lineTotal?: number;
  godownName?: string;
  ledgerName?: string;
}

export interface CalculatedVoucherItem extends Required<Pick<
  VoucherItemInput,
  | 'lineNo'
  | 'sku'
  | 'description'
  | 'hsnSac'
  | 'quantity'
  | 'uom'
  | 'rate'
  | 'discountAmount'
  | 'taxableValue'
  | 'gstRate'
  | 'cgstRate'
  | 'cgstAmount'
  | 'sgstRate'
  | 'sgstAmount'
  | 'igstRate'
  | 'igstAmount'
  | 'lineTotal'
>> {
  godownName: string;
  ledgerName: string;
}

export interface VoucherGstSummary {
  items: CalculatedVoucherItem[];
  taxableAmount: number;
  cgstAmount: number;
  sgstAmount: number;
  igstAmount: number;
  totalTaxAmount: number;
  grandTotal: number;
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

/**
 * Computes line-item and voucher-level GST breakdown (CGST+SGST vs IGST vs EXEMPT/NONE).
 */
export function calculateVoucherGst(
  items: VoucherItemInput[],
  taxRegime: TaxRegime,
  roundOff = 0
): VoucherGstSummary {
  const calculatedItems: CalculatedVoucherItem[] = items.map((item, idx) => {
    const qty = Number(item.quantity ?? 0);
    const rate = Number(item.rate ?? 0);
    const discount = Number(item.discountAmount ?? 0);
    if (!Number.isFinite(qty) || qty < 0) {
      throw new Error(`Line item #${idx + 1} quantity must be a finite number >= 0`);
    }
    if (!Number.isFinite(rate) || rate < 0) {
      throw new Error(`Line item #${idx + 1} rate must be a finite number >= 0`);
    }
    if (!Number.isFinite(discount) || discount < 0) {
      throw new Error(`Line item #${idx + 1} discountAmount must be a finite number >= 0`);
    }

    const taxableValue =
      item.taxableValue !== undefined ? round2(Number(item.taxableValue)) : round2(Math.max(0, qty * rate - discount));

    const gstRate =
      item.gstRate !== undefined
        ? Number(item.gstRate)
        : Number(item.cgstRate || 0) + Number(item.sgstRate || 0) + Number(item.igstRate || 0);
    if (!Number.isFinite(gstRate) || gstRate < 0 || gstRate > 100) {
      throw new Error(`Line item #${idx + 1} gstRate must be between 0 and 100`);
    }

    let cgstRate = 0;
    let sgstRate = 0;
    let igstRate = 0;
    let cgstAmount = 0;
    let sgstAmount = 0;
    let igstAmount = 0;

    if (taxRegime === 'CGST_SGST') {
      cgstRate = item.cgstRate !== undefined ? Number(item.cgstRate) : round2(gstRate / 2);
      sgstRate = item.sgstRate !== undefined ? Number(item.sgstRate) : round2(gstRate / 2);
      cgstAmount =
        item.cgstAmount !== undefined ? round2(Number(item.cgstAmount)) : round2((taxableValue * cgstRate) / 100);
      sgstAmount =
        item.sgstAmount !== undefined ? round2(Number(item.sgstAmount)) : round2((taxableValue * sgstRate) / 100);
    } else if (taxRegime === 'IGST') {
      igstRate = item.igstRate !== undefined ? Number(item.igstRate) : gstRate;
      igstAmount =
        item.igstAmount !== undefined ? round2(Number(item.igstAmount)) : round2((taxableValue * igstRate) / 100);
    }

    const lineTotal =
      item.lineTotal !== undefined
        ? round2(Number(item.lineTotal))
        : round2(taxableValue + cgstAmount + sgstAmount + igstAmount);

    return {
      lineNo: item.lineNo ?? idx + 1,
      sku: (item.sku || '').trim().toUpperCase(),
      description: item.description.trim(),
      hsnSac: (item.hsnSac || '').trim(),
      quantity: qty,
      uom: (item.uom || 'PCS').trim().toUpperCase(),
      rate,
      discountAmount: discount,
      taxableValue,
      gstRate,
      cgstRate,
      cgstAmount,
      sgstRate,
      sgstAmount,
      igstRate,
      igstAmount,
      lineTotal,
      godownName: (item.godownName || '').trim(),
      ledgerName: (item.ledgerName || '').trim(),
    };
  });

  const taxableAmount = round2(calculatedItems.reduce((s, i) => s + i.taxableValue, 0));
  const cgstAmount = round2(calculatedItems.reduce((s, i) => s + i.cgstAmount, 0));
  const sgstAmount = round2(calculatedItems.reduce((s, i) => s + i.sgstAmount, 0));
  const igstAmount = round2(calculatedItems.reduce((s, i) => s + i.igstAmount, 0));
  const totalTaxAmount = round2(cgstAmount + sgstAmount + igstAmount);
  const grandTotal = round2(taxableAmount + totalTaxAmount + roundOff);

  return {
    items: calculatedItems,
    taxableAmount,
    cgstAmount,
    sgstAmount,
    igstAmount,
    totalTaxAmount,
    grandTotal,
  };
}
