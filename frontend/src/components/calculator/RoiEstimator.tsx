import React, { useState } from 'react';
import {
  Calculator,
  Clock,
  TrendingUp,
  Cpu,
  ArrowRight,
  Download,
  Check,
  Copy,
  Building,
  ShieldCheck,
  BookmarkCheck,
  AlertCircle,
} from 'lucide-react';
import { APP_DOMAIN } from '../../config/env';
import { saveRoiAssessment } from '../../utils/api';
import { copyToClipboard, formatINR } from '../../utils/formatters';

interface RoiEstimatorProps {
  onOpenAuditModal: () => void;
}

export const RoiEstimator: React.FC<RoiEstimatorProps> = ({ onOpenAuditModal }) => {
  const [monthlyInvoices, setMonthlyInvoices] = useState<number>(850);
  const [activeSKUs, setActiveSKUs] = useState<number>(650);
  const [manualHoursPerWeek, setManualHoursPerWeek] = useState<number>(24);
  const [inventoryHoldingLakhs, setInventoryHoldingLakhs] = useState<number>(180);
  const [copiedSummary, setCopiedSummary] = useState<boolean>(false);
  const [savedRef, setSavedRef] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState<boolean>(false);

  const weeksPerYear = 50;
  const accountantHourlyCost = 480;

  const annualManualHours = manualHoursPerWeek * weeksPerYear;
  const annualHoursSaved = Math.round(annualManualHours * 0.82);
  const directLaborSaved = annualHoursSaved * accountantHourlyCost;

  const deadStockPercent = 0.14;
  const deadStockReduction = 0.30;
  const unlockedCapitalLakhs = Number((inventoryHoldingLakhs * deadStockPercent * deadStockReduction).toFixed(1));
  const unlockedCapitalINR = unlockedCapitalLakhs * 100000;
  const carryingCostSaved = Math.round(unlockedCapitalINR * 0.125);
  const itcLossPrevented = Math.round(monthlyInvoices * 12 * 68);
  const totalAnnualValue = directLaborSaved + carryingCostSaved + itcLossPrevented;

  const estimatedAnnualSoftwareCost =
    monthlyInvoices < 600 ? 54000 : monthlyInvoices < 2500 ? 120000 : 240000;
  const paybackMonths = ((estimatedAnnualSoftwareCost / totalAnnualValue) * 12).toFixed(1);

  const laborPct = Math.round((directLaborSaved / totalAnnualValue) * 100);
  const interestPct = Math.round((carryingCostSaved / totalAnnualValue) * 100);
  const itcPct = Math.max(0, 100 - laborPct - interestPct);

  let recommendedStack = {
    tier: 'Tier 1: Tally XML Autonomous Bot',
    summary: 'Local on-premise XML daemon configured with port 9000 connector.',
    deploymentTime: '48 Hours',
    bestFor: 'Micro & Small Distributors (1-2 Accounting seats)',
  };

  if (monthlyInvoices >= 2500 || inventoryHoldingLakhs >= 600) {
    recommendedStack = {
      tier: 'Tier 3: Enterprise OData & Multi-Branch Cluster',
      summary: 'Distributed Service Layer with real-time webhooks, multi-warehouse sync & SAP/Tally bridge.',
      deploymentTime: '2-3 Weeks',
      bestFor: 'Mid-Market Enterprise (5+ Branches & Regional Hubs)',
    };
  } else if (monthlyInvoices >= 600 || inventoryHoldingLakhs >= 100) {
    recommendedStack = {
      tier: 'Tier 2: Hybrid TDL & OCR Pipeline',
      summary: 'High-speed OCR parser + TDL event listeners with automated GSTR-2B reconciliation.',
      deploymentTime: '5-7 Days',
      bestFor: 'Growing SMEs (10-50 team members, fast SKU churn)',
    };
  }

  const generateReportSummary = (ref?: string | null) => {
    const todayFormatted = new Date().toLocaleDateString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });
    return `AI ATLAS INDIA - ERP & TALLY AI READINESS REPORT
Generated on: ${todayFormatted} | Domain: ${APP_DOMAIN}${ref ? `\nAssessment Ref: ${ref}` : ''}
======================================================
INPUT PROFILE:
- Monthly Invoices Processed: ${monthlyInvoices}
- Active Inventory SKUs: ${activeSKUs}
- Current Manual Data Entry: ${manualHoursPerWeek} hrs/week (${annualManualHours} hrs/yr)
- Average Inventory Holding Value: ₹${inventoryHoldingLakhs} Lakhs (${formatINR(inventoryHoldingLakhs * 100000)})

PROJECTED ANNUAL ROI & IMPACT:
- Annual Accountant Hours Saved: ${annualHoursSaved} hours
- Direct Accountant Labor Savings: ${formatINR(directLaborSaved)}
- Working Capital Unlocked from Dead Stock: ₹${unlockedCapitalLakhs} Lakhs (${formatINR(unlockedCapitalINR)})
- Carrying Cost Interest Savings (at 12.5%): ${formatINR(carryingCostSaved)}
- GSTR-2B Missed ITC Loss Recovered: ${formatINR(itcLossPrevented)}
------------------------------------------------------
TOTAL PROJECTED ANNUAL FINANCIAL VALUE: ${formatINR(totalAnnualValue)}
ESTIMATED PAYBACK PERIOD: ${paybackMonths} Months
RECOMMENDED AI ARCHITECTURE: ${recommendedStack.tier}
Deployment Timeline: ${recommendedStack.deploymentTime}
======================================================
Schedule your pilot audit at https://${APP_DOMAIN}`;
  };

  const handleCopyReport = async () => {
    const ok = await copyToClipboard(generateReportSummary(savedRef));
    if (ok) {
      setCopiedSummary(true);
      setTimeout(() => setCopiedSummary(false), 2000);
    }
  };

  const handleSaveAndDownload = async () => {
    setIsSaving(true);
    setSaveError(null);
    try {
      const saved = await saveRoiAssessment({
        monthlyInvoices,
        activeSKUs,
        manualHoursPerWeek,
        inventoryHoldingLakhs,
      });
      setSavedRef(saved.assessmentRef);

      const blob = new Blob([generateReportSummary(saved.assessmentRef)], {
        type: 'text/plain;charset=utf-8',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `AI_Atlas_ERP_ROI_${saved.assessmentRef}.txt`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Unable to save assessment to backend API');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <section id="roi-calculator" className="py-14 lg:py-20 bg-[#FAF9F6] border-t border-border-subtle">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="text-center max-w-3xl mx-auto mb-12">
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-tint text-emerald-deep text-xs font-semibold border border-emerald/20 mb-3 shadow-sm">
            <Calculator className="w-3.5 h-3.5 text-amber" />
            <span className="font-mono uppercase text-[11px] tracking-wider">Dynamic Financial Calculator</span>
          </div>
          <h2 className="text-2xl sm:text-3xl md:text-4xl font-extrabold text-charcoal-deep tracking-tight">
            ERP AI Readiness &amp; Working Capital ROI Estimator
          </h2>
          <p className="text-sm sm:text-base text-charcoal-muted mt-2.5">
            Adjust the sliders to mirror your Indian distribution or manufacturing operations and compute
            projected hours saved and unlocked cashflow.
          </p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          <div className="lg:col-span-6 bg-white rounded-2xl p-6 sm:p-8 border border-border-subtle shadow-card space-y-7">
            <div className="flex items-center justify-between pb-3 border-b border-border-subtle">
              <span className="font-bold text-sm text-charcoal-deep font-mono uppercase tracking-wider flex items-center gap-2">
                <Building className="w-4 h-4 text-emerald" /> Operational Parameters
              </span>
              <span className="text-xs text-charcoal-light font-mono">Live Recalculation</span>
            </div>

            <div className="space-y-2">
              <div className="flex justify-between items-center text-xs">
                <label htmlFor="slider-invoices" className="font-semibold text-charcoal-deep">
                  Monthly Invoices Processed (Purchases + Sales)
                </label>
                <span className="font-mono font-extrabold text-sm text-emerald-deep bg-emerald-tint px-2.5 py-0.5 rounded border border-emerald/20">
                  {monthlyInvoices.toLocaleString('en-IN')} invoices/mo
                </span>
              </div>
              <input
                id="slider-invoices"
                type="range"
                min="100"
                max="8000"
                step="50"
                value={monthlyInvoices}
                onChange={(e) => {
                  setMonthlyInvoices(Number(e.target.value));
                  setSavedRef(null);
                }}
                className="w-full h-2 bg-slate-200 rounded-lg appearance-none cursor-pointer accent-emerald"
              />
              <div className="flex justify-between text-[10px] text-charcoal-light font-mono">
                <span>100 bills</span>
                <span>4,000 bills</span>
                <span>8,000+ bills</span>
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex justify-between items-center text-xs">
                <label htmlFor="slider-skus" className="font-semibold text-charcoal-deep">
                  Total Active Inventory SKUs
                </label>
                <span className="font-mono font-extrabold text-sm text-emerald-deep bg-emerald-tint px-2.5 py-0.5 rounded border border-emerald/20">
                  {activeSKUs.toLocaleString('en-IN')} SKUs
                </span>
              </div>
              <input
                id="slider-skus"
                type="range"
                min="50"
                max="5000"
                step="50"
                value={activeSKUs}
                onChange={(e) => {
                  setActiveSKUs(Number(e.target.value));
                  setSavedRef(null);
                }}
                className="w-full h-2 bg-slate-200 rounded-lg appearance-none cursor-pointer accent-emerald"
              />
              <div className="flex justify-between text-[10px] text-charcoal-light font-mono">
                <span>50 SKUs</span>
                <span>2,500 SKUs</span>
                <span>5,000+ SKUs</span>
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex justify-between items-center text-xs">
                <label htmlFor="slider-hours" className="font-semibold text-charcoal-deep">
                  Current Manual Data Entry Hours / Week
                </label>
                <span className="font-mono font-extrabold text-sm text-amber-deep bg-amber-tint px-2.5 py-0.5 rounded border border-amber/20">
                  {manualHoursPerWeek} hrs / week
                </span>
              </div>
              <input
                id="slider-hours"
                type="range"
                min="5"
                max="80"
                step="1"
                value={manualHoursPerWeek}
                onChange={(e) => {
                  setManualHoursPerWeek(Number(e.target.value));
                  setSavedRef(null);
                }}
                className="w-full h-2 bg-slate-200 rounded-lg appearance-none cursor-pointer accent-amber"
              />
              <div className="flex justify-between text-[10px] text-charcoal-light font-mono">
                <span>5 hrs (Part-time)</span>
                <span>40 hrs (1 Full-time)</span>
                <span>80 hrs (Multi-team)</span>
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex justify-between items-center text-xs">
                <label htmlFor="slider-inventory" className="font-semibold text-charcoal-deep">
                  Average Inventory Holding Value (₹ Lakhs)
                </label>
                <span className="font-mono font-extrabold text-sm text-emerald-deep bg-emerald-tint px-2.5 py-0.5 rounded border border-emerald/20">
                  ₹{inventoryHoldingLakhs} Lakhs ({formatINR(inventoryHoldingLakhs * 100000, true)})
                </span>
              </div>
              <input
                id="slider-inventory"
                type="range"
                min="10"
                max="1000"
                step="10"
                value={inventoryHoldingLakhs}
                onChange={(e) => {
                  setInventoryHoldingLakhs(Number(e.target.value));
                  setSavedRef(null);
                }}
                className="w-full h-2 bg-slate-200 rounded-lg appearance-none cursor-pointer accent-emerald"
              />
              <div className="flex justify-between text-[10px] text-charcoal-light font-mono">
                <span>₹10 Lakhs</span>
                <span>₹5.0 Crores (500L)</span>
                <span>₹10.0 Crores (1000L)</span>
              </div>
            </div>

            <div className="pt-3 border-t border-slate-100 space-y-2">
              <div className="flex items-center justify-between text-[11px] font-mono text-charcoal-muted">
                <span className="font-bold text-charcoal-deep">Annual Savings Composition</span>
                <span>Deterministic Formula</span>
              </div>
              <svg viewBox="0 0 400 16" className="w-full h-4 rounded-full overflow-hidden" role="img" aria-label="Savings composition bar">
                <rect x="0" y="0" width={laborPct * 4} height="16" fill="#0F766E" />
                <rect x={laborPct * 4} y="0" width={interestPct * 4} height="16" fill="#D97706" />
                <rect x={(laborPct + interestPct) * 4} y="0" width={itcPct * 4} height="16" fill="#334155" />
              </svg>
              <div className="grid grid-cols-3 gap-2 text-[10px] font-mono text-charcoal-muted pt-1">
                <span className="flex items-center gap-1">
                  <span className="w-2.5 h-2.5 rounded-sm bg-emerald inline-block"></span>
                  Labor ({laborPct}%)
                </span>
                <span className="flex items-center gap-1">
                  <span className="w-2.5 h-2.5 rounded-sm bg-amber inline-block"></span>
                  Interest ({interestPct}%)
                </span>
                <span className="flex items-center gap-1">
                  <span className="w-2.5 h-2.5 rounded-sm bg-slate-700 inline-block"></span>
                  ITC Guard ({itcPct}%)
                </span>
              </div>
            </div>
          </div>

          <div className="lg:col-span-6 space-y-5">
            <div className="bg-gradient-to-br from-charcoal-deep to-slate-900 rounded-2xl p-6 sm:p-7 text-white shadow-elevated border border-slate-800 space-y-6">
              <div className="flex items-center justify-between border-b border-slate-800 pb-4">
                <div>
                  <span className="text-[10px] font-mono uppercase tracking-widest text-emerald-400 font-bold block">
                    PROJECTED ANNUAL NET VALUE
                  </span>
                  <div className="text-3xl sm:text-4xl font-extrabold text-white font-mono mt-1 tracking-tight">
                    {formatINR(totalAnnualValue)}
                  </div>
                </div>
                <div className="text-right">
                  <span className="text-[10px] font-mono text-slate-400 block">EST. PAYBACK</span>
                  <span className="text-lg sm:text-xl font-mono font-bold text-amber-400">
                    {paybackMonths} Months
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                <div className="p-3.5 rounded-xl bg-slate-800/80 border border-slate-700/80 space-y-1">
                  <div className="flex items-center gap-1.5 text-emerald-400 text-[11px] font-mono">
                    <Clock className="w-3.5 h-3.5" />
                    <span>Annual Accountant Hours Saved</span>
                  </div>
                  <div className="text-xl font-bold font-mono text-white">
                    {annualHoursSaved.toLocaleString('en-IN')} hrs
                  </div>
                  <p className="text-[10px] text-slate-400">
                    Worth {formatINR(directLaborSaved)} in productive redeployment
                  </p>
                </div>

                <div className="p-3.5 rounded-xl bg-slate-800/80 border border-slate-700/80 space-y-1">
                  <div className="flex items-center gap-1.5 text-amber-400 text-[11px] font-mono">
                    <TrendingUp className="w-3.5 h-3.5" />
                    <span>Working Capital Unlocked</span>
                  </div>
                  <div className="text-xl font-bold font-mono text-white">
                    ₹{unlockedCapitalLakhs} Lakhs
                  </div>
                  <p className="text-[10px] text-slate-400">
                    Saved {formatINR(carryingCostSaved)}/yr + {formatINR(itcLossPrevented)} ITC
                  </p>
                </div>
              </div>

              <div className="p-4 rounded-xl bg-slate-800/50 border border-emerald-500/30 space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-[11px] font-mono uppercase text-emerald-400 font-bold flex items-center gap-1">
                    <Cpu className="w-3.5 h-3.5" /> Recommended AI Stack Tier:
                  </span>
                  <span className="text-[10px] font-mono text-slate-300 bg-slate-700 px-2 py-0.5 rounded">
                    Deploy: {recommendedStack.deploymentTime}
                  </span>
                </div>
                <div className="text-sm font-bold text-white font-sans">{recommendedStack.tier}</div>
                <p className="text-xs text-slate-300">{recommendedStack.summary}</p>
                <div className="text-[10px] text-slate-400 pt-1 font-mono">
                  Target Fit: {recommendedStack.bestFor}
                </div>
              </div>

              {savedRef && (
                <div className="p-2.5 rounded-lg bg-emerald-950/70 border border-emerald-500/40 text-[11px] font-mono text-emerald-300 flex items-center justify-between">
                  <span className="flex items-center gap-1.5">
                    <BookmarkCheck className="w-3.5 h-3.5" />
                    Saved to SQLite &amp; Downloaded
                  </span>
                  <span className="font-bold">{savedRef}</span>
                </div>
              )}

              {saveError && (
                <div className="p-2.5 rounded-lg bg-rose-950/70 border border-rose-500/40 text-[11px] font-mono text-rose-200 flex items-center gap-2">
                  <AlertCircle className="w-3.5 h-3.5 flex-shrink-0" />
                  <span>{saveError}</span>
                </div>
              )}

              <div className="pt-2 flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
                <button
                  onClick={onOpenAuditModal}
                  className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl text-xs sm:text-sm font-bold bg-emerald text-white hover:bg-emerald-deep shadow-md shadow-emerald/30 transition-all"
                >
                  <span>Book Free Pilot Audit</span>
                  <ArrowRight className="w-4 h-4" />
                </button>

                <button
                  onClick={handleSaveAndDownload}
                  disabled={isSaving}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-3 rounded-xl text-xs font-semibold bg-amber text-white hover:bg-amber-deep transition-all"
                >
                  <Download className="w-4 h-4" />
                  <span>{isSaving ? 'Saving...' : 'Export Report'}</span>
                </button>

                <button
                  onClick={handleCopyReport}
                  className="inline-flex items-center justify-center gap-1.5 px-3.5 py-3 rounded-xl text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 transition-all"
                >
                  {copiedSummary ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
                  <span>{copiedSummary ? 'Copied!' : 'Copy'}</span>
                </button>
              </div>
            </div>

            <div className="bg-white rounded-xl p-4 border border-border-subtle shadow-sm flex items-center gap-3 text-xs text-charcoal-deep">
              <ShieldCheck className="w-5 h-5 text-emerald flex-shrink-0" />
              <div>
                <span className="font-bold block">100% Data Sovereignty &amp; DPDP Act 2023 Compliant</span>
                <span className="text-charcoal-light text-[11px]">
                  All Tally voucher transformations occur on your local office network. Financial ledgers
                  are never uploaded to external cloud LLMs.
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};
