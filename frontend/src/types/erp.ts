// Canonical ERP Domain Unions (aligned with database/src & backend/src)
export type UserRoleName = 'Admin' | 'Accountant' | 'Inventory Manager';

export type LedgerGroupType =
  | 'Sundry Debtors'
  | 'Sundry Creditors'
  | 'Sales'
  | 'Purchase'
  | 'Tax/GST'
  | 'Cash/Bank';

export type VoucherType = 'Sales' | 'Purchase' | 'Payment' | 'Receipt' | 'Stock Journal';
export type TaxRegime = 'CGST_SGST' | 'IGST' | 'EXEMPT' | 'NONE';
export type MovementType = 'IN' | 'OUT' | 'TRANSFER' | 'ADJUSTMENT';
export type BalanceType = 'Dr' | 'Cr';
export type TallySyncStatus = 'pending' | 'synced' | 'conflict' | 'failed';

// Master & Company Entities
export interface CompanyHealthInfo {
  id?: number;
  companyCode?: string;
  companyName: string;
  gstin: string;
  stateName: string;
  tallyVersion: string;
  allowNegativeStock?: boolean;
  lastSyncedAt: string;
}

export interface CompanyMaster {
  id: number;
  company_code: string;
  name: string;
  gstin: string;
  pan: string;
  address: string;
  city: string;
  state_name: string;
  state_code: string;
  bank_name: string;
  bank_account_no: string;
  bank_ifsc: string;
  upi_id: string;
  tally_version: string;
  allow_negative_stock: number;
  is_active: number;
  updated_at: string;
}

export interface LedgerMaster {
  id: number;
  company_id: number;
  ledger_name: string;
  ledger_group: LedgerGroupType;
  gstin: string;
  state_name: string;
  city: string;
  contact_person: string;
  phone: string;
  email: string;
  credit_limit: number;
  credit_days: number;
  opening_balance: number;
  opening_balance_type: BalanceType;
  current_balance: number;
  overdue_amount: number;
  days_overdue: number;
  status: string;
}

export interface GodownMaster {
  id: number;
  company_id: number;
  godown_code: string;
  name: string;
  address: string;
  city: string;
  state_name: string;
  is_primary: number;
}

export interface InventoryItemMaster {
  id: number;
  company_id: number;
  sku: string;
  item_name: string;
  category: string;
  hsn_sac: string;
  uom: string;
  tax_rate: number;
  unit_cost: number;
  selling_price: number;
  reorder_level: number;
  safety_stock: number;
  lead_time_days: number;
  opening_stock: number;
  current_stock: number;
  monthly_velocity: number;
  godown_name: string;
  storage_bin: string;
}

export interface VoucherRecord {
  id: number;
  voucher_type: VoucherType;
  voucher_number: string;
  voucher_date: string;
  reference_number: string;
  party_name: string;
  party_gstin: string;
  tax_regime: TaxRegime;
  taxable_amount: number;
  cgst_amount: number;
  sgst_amount: number;
  igst_amount: number;
  total_tax_amount: number;
  grand_total: number;
  item_count?: number;
  tally_sync_status: string;
}

// Report Payloads
export interface StockSummaryReportResponse {
  company: { id: number; name: string; gstin: string } | null;
  items: Array<{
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
  }>;
  summary: {
    totalItems: number;
    totalUnits: number;
    totalStockValue: number;
    lowStockCount: number;
  };
}

export interface LowStockReportResponse {
  company: { id: number; name: string } | null;
  items: Array<{
    id: number;
    sku: string;
    itemName: string;
    category: string;
    hsnSac: string;
    uom: string;
    unitCost: number;
    currentStock: number;
    reorderLevel: number;
    safetyStock: number;
    leadTimeDays: number;
    godownName: string;
    shortfall: number;
    suggestedOrderQty: number;
    estimatedOrderValue: number;
    severity: 'OUT_OF_STOCK' | 'CRITICAL' | 'REORDER';
  }>;
  summary: {
    outOfStockCount: number;
    criticalCount: number;
    totalEstimatedOrderValue: number;
  };
}

export interface StockMovementLedgerResponse {
  company: { id: number; name: string } | null;
  movements: Array<{
    id: number;
    movement_type: MovementType;
    quantity: number;
    unit_rate: number;
    reference_type: string;
    reference_id: string;
    narration: string;
    moved_at: string;
    sku: string;
    item_name: string;
    uom: string;
    source_godown_name: string;
    destination_godown_name: string;
  }>;
}

export interface PartyLedgerStatementResponse {
  company: { id: number; name: string; gstin: string };
  ledger: {
    id: number;
    ledgerName: string;
    ledgerGroup: string;
    gstin: string;
    stateName: string;
    city: string;
    openingBalance: number;
    openingBalanceType: BalanceType;
    currentBalance: number;
    creditLimit: number;
    creditDays: number;
  };
  entries: Array<{
    voucherId: number;
    voucherDate: string;
    voucherType: string;
    voucherNumber: string;
    referenceNumber: string;
    narration: string;
    debit: number;
    credit: number;
    balanceAmount: number;
    balanceType: BalanceType;
    tallySyncStatus: string;
  }>;
  summary: {
    openingBalance: number;
    openingBalanceType: BalanceType;
    totalDebit: number;
    totalCredit: number;
    closingBalance: number;
    closingBalanceType: BalanceType;
  };
}

// Auth, Health, Tally & AI Payloads
export interface AuthUser {
  id: number;
  companyId: number;
  role: UserRoleName;
  email: string;
  fullName: string;
}

export interface AuthStatusResponse {
  authEnabled: boolean;
  hasUsers: boolean;
  requiresBootstrap: boolean;
  user: AuthUser | null;
}

export interface AuthSessionResponse {
  token: string;
  user: AuthUser;
  company?: CompanyMaster;
}

export interface BackendHealth {
  status: string;
  service: string;
  environment: string;
  publicDomain: string;
  database: string;
  databaseDialect?: 'sqlite' | 'postgres';
  databaseConnected?: boolean;
  databaseFile?: string;
  copilotReady?: boolean;
  tallyEndpoint: string;
  authRequired?: boolean;
  hasUsers?: boolean;
  error?: string;
  company: CompanyHealthInfo | null;
  counts: {
    skuCount: number;
    debtorCount: number;
    invoiceCount: number;
    gstrCount: number;
    godownCount?: number;
    movementCount?: number;
    auditCount: number;
    roiCount: number;
  } | null;
  timestamp: string;
}

export interface TallyStatusResponse {
  connected: boolean;
  status?: 'online' | 'offline' | 'timeout';
  endpoint: string;
  companies: string[];
  latencyMs?: number;
  error?: string;
}

export interface GstinValidationResult {
  valid: boolean;
  stateCode: string;
  stateName: string;
  pan: string;
  reason: string;
}

export interface MappedLedgerItem {
  role: string;
  ledgerName: string;
  amount: number;
  badge: string;
}

export interface InvoiceLineItem {
  description: string;
  skuCode: string;
  hsn: string;
  quantity: number;
  unit: string;
  rate: number;
  gstRate?: number;
  taxableValue: number;
  cgstRate: number;
  cgstAmount: number;
  sgstRate: number;
  sgstAmount: number;
  igstRate?: number;
  igstAmount?: number;
  totalAmount: number;
}

export interface InvoiceRecord {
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
  lineItems: InvoiceLineItem[];
  taxableTotal: number;
  totalCgst: number;
  totalSgst: number;
  totalIgst: number;
  grandTotal: number;
  paymentTerms: string;
}

export interface FieldConfidence {
  field: string;
  label: string;
  confidence: number;
  source: 'database_master' | 'explicit_input' | 'inferred_rule' | 'missing';
  detail: string;
}

export interface DraftValidationIssue {
  severity: 'error' | 'warning' | 'info';
  code: string;
  message: string;
}

export interface InvoiceExtractionResponse {
  status?: 'DRAFT_FOR_REVIEW' | 'COMMITTED';
  saved?: boolean;
  requiresUserApproval?: boolean;
  confidenceScore?: number;
  confidenceLevel?: 'high' | 'medium' | 'low';
  fieldConfidences?: FieldConfidence[];
  validationIssues?: DraftValidationIssue[];
  invoice: InvoiceRecord;
  vendorValidation: GstinValidationResult;
  buyerValidation: GstinValidationResult;
  mappedLedgers: MappedLedgerItem[];
  itcClaimable: number;
  xml: string;
  payloadBytes: number;
  tallyPushResult?: { pushed: boolean; ok?: boolean; error?: string };
}

export interface InventorySKU {
  id: string;
  skuCode: string;
  productName: string;
  category: string;
  unit: string;
  unitCost: number;
  currentStock: number;
  monthlyVelocity: number;
  leadTimeDays: number;
  safetyStockBuffer: number;
  storageLocation: string;
}

export type HistoryConfidenceLevel = 'high' | 'moderate' | 'insufficient' | 'none';

export interface PredictedSku extends InventorySKU {
  lookbackDays?: number;
  lookbackStartDate?: string;
  lookbackEndDate?: string;
  observedSpanDays?: number;
  historicalOutQty?: number;
  outMovementCount?: number;
  distinctOutDays?: number;
  historicalInQty?: number;
  inMovementCount?: number;
  firstOutDate?: string | null;
  lastOutDate?: string | null;
  lastInDate?: string | null;
  actualDailyBurnRate?: number;
  effectiveDailyBurnRate?: number;
  dailyDemandStdDev?: number;
  effectiveMonthlyVelocity: number;
  dailyVelocity: number;
  daysOfInventory: number | null;
  dynamicReorderPoint: number;
  historyConfidence?: HistoryConfidenceLevel;
  hasSufficientHistory?: boolean;
  insufficientHistoryReason?: string | null;
  status: 'critical' | 'reorder' | 'healthy' | 'deadstock' | 'no_burn_history';
  statusLabel: string;
  recommendedOrderQty: number;
  stockoutDateFormatted: string;
  capitalTiedUp: number;
}

export interface InventoryPredictionResponse {
  demandSurgeActive: boolean;
  category: string;
  lookbackDays?: number;
  items: PredictedSku[];
  summary: {
    criticalCount: number;
    reorderCount: number;
    deadstockCount: number;
    insufficientHistoryCount?: number;
    noHistoryCount?: number;
    totalDeadCapital: number;
  };
}

export interface AuditBookingResponse {
  bookingRef: string;
  readinessScore: number;
  createdAt: string;
  fullName: string;
  companyName: string;
  erpSystem: string;
  primaryGoal: string;
}

export interface RoiAssessmentResponse {
  assessmentRef: string;
  createdAt: string;
  totalAnnualValue: number;
  paybackMonths: number;
  annualHoursSaved: number;
  unlockedCapitalLakhs: number;
}

export interface TallySyncLogEntry {
  id: number;
  sync_direction: string;
  entity_type: string;
  source_format: string;
  status: string;
  records_processed: number;
  records_failed: number;
  error_message?: string;
  started_at: string;
  completed_at: string | null;
}

export interface AiAuditLogEntry {
  id: number;
  module: string;
  action: string;
  prompt_or_input?: string;
  summary: string;
  referenced_entity_type?: string;
  referenced_entity_id?: string;
  execution_ms?: number | null;
  created_at: string;
}

export interface TallySyncDashboardResponse {
  company: { id: number; name: string; gstin: string } | null;
  tallyServer?: TallyStatusResponse;
  counts: {
    pending: number;
    synced: number;
    conflict: number;
    failed: number;
  };
  unitsCount: number;
  records: Array<{
    id: number;
    entity_type: string;
    local_entity_id: number | null;
    entity_key: string;
    tally_guid: string;
    tally_voucher_number: string;
    tally_alter_id: string;
    direction: string;
    sync_status: TallySyncStatus;
    error_message: string;
    synced_at: string;
    updated_at: string;
  }>;
  logs: Array<{
    id: number;
    sync_direction: string;
    entity_type: string;
    source_format: string;
    status: string;
    records_processed: number;
    records_failed: number;
    error_message?: string;
    started_at: string;
    completed_at: string | null;
  }>;
}

export interface AiCitation {
  entityType: string;
  id: string | number;
  label: string;
  date?: string;
  amount?: number;
}

export interface CopilotAggregateMetric {
  label: string;
  value: string;
  rawValue?: number;
}

export interface CopilotQueryResponse {
  query: string;
  pillLabel: string;
  category: string;
  timestamp: string;
  aiSummary: string;
  type: 'table' | 'chart' | 'action_card' | 'empty';
  grounded?: boolean;
  queryPlan?: string;
  queryParams?: (string | number)[];
  sourceTables?: string[];
  sourceRecordCount?: number;
  dateRange?: { minDate: string | null; maxDate: string | null };
  aggregates?: CopilotAggregateMetric[];
  citations?: AiCitation[];
  executionMs?: number;
  tableData?: {
    headers: string[];
    rows: (string | number)[][];
    totalRow?: string[];
  };
  chartData?: {
    title: string;
    metrics: { label: string; q3: number; q4: number; unit: string }[];
    notes: string;
  };
  actionTemplate?: {
    channel: 'whatsapp' | 'email';
    recipient: string;
    phone?: string;
    subject?: string;
    body: string;
    targetLedger: string;
    amount: number;
    daysOverdue: number;
  };
}

export interface VoucherDraftProposal {
  status: 'DRAFT_FOR_REVIEW';
  requiresUserApproval: true;
  instruction: string;
  grounded: true;
  confidenceScore: number;
  confidenceLevel: 'high' | 'medium' | 'low';
  fieldConfidences: FieldConfidence[];
  validationIssues: DraftValidationIssue[];
  citations: AiCitation[];
  warnings: string[];
  suggestedNewLedgers: Array<{
    ledgerName: string;
    ledgerGroup: LedgerGroupType;
    gstin: string;
    reason: string;
  }>;
  doubleEntryPreview: Array<{
    side: BalanceType;
    ledgerName: string;
    amount: number;
    note: string;
    matchedInDb?: boolean;
    ledgerGroup?: LedgerGroupType;
    confidence?: number;
  }>;
  suggestedVoucher: {
    voucherType: VoucherType;
    voucherNumber: string;
    voucherDate: string;
    referenceNumber: string;
    partyName: string;
    partyGstin: string;
    placeOfSupply: string;
    taxRegime: TaxRegime;
    narration: string;
    taxableAmount: number;
    cgstAmount: number;
    sgstAmount: number;
    igstAmount: number;
    totalTaxAmount: number;
    grandTotal: number;
    items: Array<{
      sku: string;
      description: string;
      hsnSac: string;
      quantity: number;
      uom: string;
      rate: number;
      gstRate: number;
      godownName: string;
      movementType?: MovementType;
      sourceGodownName?: string;
      destinationGodownName?: string;
    }>;
  };
}

export interface IntegrationBlueprint {
  id: string;
  name: string;
  tagline: string;
  businessSize: ('micro_sme' | 'mid_market')[];
  useCases: ('accounting_gst' | 'warehouse_stock' | 'procurement')[];
  connectorType: string;
  latency: string;
  securityArchitecture: string;
  highlights: string[];
  architectureSteps: { step: number; title: string; desc: string; icon: string }[];
  compatibilityVersion: string;
}
