import type { IntegrationBlueprint } from '../types/erp';

export const INTEGRATION_BLUEPRINTS: IntegrationBlueprint[] = [
  {
    id: 'tallyprime-xml',
    name: 'TallyPrime & Tally.ERP 9 Autonomous Bridge',
    tagline: 'Air-Gapped XML/ODBC Connector for Indian Micro & SMEs',
    businessSize: ['micro_sme', 'mid_market'],
    useCases: ['accounting_gst', 'warehouse_stock', 'procurement'],
    connectorType: 'Local XML Server (Port 9000) + TDL Daemon',
    latency: '< 400ms Local Loop / Batch sync',
    securityArchitecture:
      '100% On-Premise. Zero financial data stored in public clouds. End-to-end encrypted local bridge.',
    compatibilityVersion: 'TallyPrime Release 1.0 to 5.0+, Tally.ERP 9 Rel 6.x',
    highlights: [
      'No cloud ledger exposure—runs behind SME office firewall',
      'Auto-generates Purchase, Sales & Payment vouchers with GST breakdown',
      'Two-way synchronization for Stock Summaries and Outstanding Bills',
      'TDL event triggers for WhatsApp & email payment reminders',
    ],
    architectureSteps: [
      {
        step: 1,
        title: 'Vendor Invoice / Bill Intake',
        desc: 'Supplier sends tax invoice PDF or JSON. Parser extracts HSN, GSTIN, and taxable figures.',
        icon: 'FileCheck',
      },
      {
        step: 2,
        title: 'GST Portal & Ledger Verification',
        desc: 'GSTIN format check, ITC eligibility tag, and matching to Tally Sundry Creditor masters.',
        icon: 'ShieldCheck',
      },
      {
        step: 3,
        title: 'Local XML Server Push',
        desc: "Connector posts Tally-compliant XML voucher payload to TallyPrime's HTTP listening port 9000.",
        icon: 'Server',
      },
      {
        step: 4,
        title: 'Reconciliation & Audit Log',
        desc: 'Tally confirms voucher status. System marks bill against GSTR-2B with audit logging.',
        icon: 'CheckCircle2',
      },
    ],
  },
  {
    id: 'sap-b1-service-layer',
    name: 'SAP Business One & NetSuite REST Sync',
    tagline: 'Enterprise Service Layer & Webhook Orchestrator for Mid-Market Enterprises',
    businessSize: ['mid_market'],
    useCases: ['accounting_gst', 'warehouse_stock', 'procurement'],
    connectorType: 'SAP B1 Service Layer (OData v4 / REST) + Webhook Pipeline',
    latency: '< 1.2s Real-time Event-driven',
    securityArchitecture:
      'TLS 1.3 mTLS, OAuth2 token rotation, IP whitelisting & Indian ISO 27001 data center routing.',
    compatibilityVersion: 'SAP B1 9.3, 10.0 (HANA & SQL), Oracle NetSuite 2024+',
    highlights: [
      'Autonomous Goods Receipt PO (GRPO) to A/P Invoice matching',
      'Multi-warehouse safety stock balancing and inter-branch transfer recommendations',
      'Automated e-Way Bill and e-Invoice IRN payload dispatch via NIC portal APIs',
      'Three-way matching (PO vs Goods Receipt Note vs Vendor Tax Invoice)',
    ],
    architectureSteps: [
      {
        step: 1,
        title: 'Inbound Document Vectorization',
        desc: 'Multi-page contracts and GRNs are parsed into normalized JSON schemas.',
        icon: 'Layers',
      },
      {
        step: 2,
        title: '3-Way Match Validation Engine',
        desc: 'Compares unit prices, HSN tax classifications, and PO quantities against SAP B1 open lines.',
        icon: 'Scale',
      },
      {
        step: 3,
        title: 'Service Layer OData Patch',
        desc: 'Executes verified transactional post into SAP Business One schema with batch/serial allocation.',
        icon: 'Network',
      },
      {
        step: 4,
        title: 'CFO Executive Dashboard Feed',
        desc: 'Dispatches working capital delta, variance flags, and payment scheduling advice to leadership.',
        icon: 'TrendingUp',
      },
    ],
  },
  {
    id: 'zoho-marg-sync',
    name: 'Zoho Books, Marg ERP & Odoo Hybrid Connector',
    tagline: 'Cloud Webhook + Batch Local Bridge for Pharma & FMCG Wholesalers',
    businessSize: ['micro_sme'],
    useCases: ['accounting_gst', 'warehouse_stock'],
    connectorType: 'REST Webhooks + Marg Sync Agent / Odoo XML-RPC',
    latency: 'Under 5 mins scheduled batch or instant webhooks',
    securityArchitecture: 'AES-256 encrypted at rest, strict DPDP Act 2023 compliance, audit trail logging.',
    compatibilityVersion: 'Zoho Books / Inventory API v3, Marg ERP 9+ (Gold/Diamond), Odoo 16/17/18',
    highlights: [
      'Specialized expiry date & batch tracking for Indian pharma/FMCG distribution',
      'Automated near-expiry stock discounting alerts before goods become non-returnable',
      'Auto-syncs across multiple retail outlets, B2B channels, and central warehouses',
      'Automated GSTR-1 and GSTR-3B variance reports',
    ],
    architectureSteps: [
      {
        step: 1,
        title: 'Retail & Counter Sales Aggregation',
        desc: 'Captures daily register closures, batch distributions, and dispatch manifests.',
        icon: 'Store',
      },
      {
        step: 2,
        title: 'Inventory Expiry Risk Scoring',
        desc: 'Predicts dead stock and batch write-offs based on historical moving velocity.',
        icon: 'AlertTriangle',
      },
      {
        step: 3,
        title: 'Automated Reorder Dispatch',
        desc: 'Pushes calculated purchase requisitions directly to primary manufacturers/C&F agents.',
        icon: 'Truck',
      },
      {
        step: 4,
        title: 'Ledger Reconciliation',
        desc: 'Syncs customer credits and outstanding ledger balances with payment links.',
        icon: 'Receipt',
      },
    ],
  },
];
