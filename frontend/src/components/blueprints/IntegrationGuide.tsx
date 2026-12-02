import React, { useState } from 'react';
import {
  Layers,
  Filter,
  Server,
  ShieldCheck,
  CheckCircle2,
  Cpu,
  FileCheck,
  Scale,
  Network,
  TrendingUp,
  Store,
  AlertTriangle,
  Truck,
  Receipt,
  Code2,
} from 'lucide-react';
import { INTEGRATION_BLUEPRINTS } from '../../data/integrationBlueprints';
import type { IntegrationBlueprint } from '../../types/erp';

export const IntegrationGuide: React.FC = () => {
  const [sizeFilter, setSizeFilter] = useState<'all' | 'micro_sme' | 'mid_market'>('all');
  const [useCaseFilter, setUseCaseFilter] = useState<
    'all' | 'accounting_gst' | 'warehouse_stock' | 'procurement'
  >('all');
  const [selectedBlueprint, setSelectedBlueprint] = useState<IntegrationBlueprint | null>(null);

  const filteredBlueprints = INTEGRATION_BLUEPRINTS.filter((bp) => {
    const sizeMatch = sizeFilter === 'all' || bp.businessSize.includes(sizeFilter);
    const useCaseMatch = useCaseFilter === 'all' || bp.useCases.includes(useCaseFilter);
    return sizeMatch && useCaseMatch;
  });

  const getStepIcon = (iconName: string) => {
    switch (iconName) {
      case 'FileCheck':
        return <FileCheck className="w-4 h-4 text-emerald" />;
      case 'ShieldCheck':
        return <ShieldCheck className="w-4 h-4 text-emerald" />;
      case 'Server':
        return <Server className="w-4 h-4 text-emerald" />;
      case 'CheckCircle2':
        return <CheckCircle2 className="w-4 h-4 text-emerald" />;
      case 'Layers':
        return <Layers className="w-4 h-4 text-emerald" />;
      case 'Scale':
        return <Scale className="w-4 h-4 text-emerald" />;
      case 'Network':
        return <Network className="w-4 h-4 text-emerald" />;
      case 'TrendingUp':
        return <TrendingUp className="w-4 h-4 text-emerald" />;
      case 'Store':
        return <Store className="w-4 h-4 text-emerald" />;
      case 'AlertTriangle':
        return <AlertTriangle className="w-4 h-4 text-amber" />;
      case 'Truck':
        return <Truck className="w-4 h-4 text-emerald" />;
      case 'Receipt':
        return <Receipt className="w-4 h-4 text-emerald" />;
      default:
        return <Cpu className="w-4 h-4 text-emerald" />;
    }
  };

  return (
    <section id="workflows" className="py-14 lg:py-20 bg-canvas-light">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="text-center max-w-3xl mx-auto mb-12">
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-tint text-emerald-deep text-xs font-semibold border border-emerald/20 mb-3 shadow-sm">
            <Server className="w-3.5 h-3.5 text-emerald" />
            <span className="font-mono uppercase text-[11px] tracking-wider">
              Enterprise Architecture Directory
            </span>
          </div>
          <h2 className="text-2xl sm:text-3xl md:text-4xl font-extrabold text-charcoal-deep tracking-tight">
            Curated AI + ERP Integration Blueprints
          </h2>
          <p className="text-sm sm:text-base text-charcoal-muted mt-2.5">
            Connectivity patterns designed to keep your core financial records secure, air-gapped, and
            audit-ready across Indian ERP stacks.
          </p>
        </div>

        <div className="bg-white rounded-2xl p-4 sm:p-5 border border-border-subtle shadow-card mb-8 space-y-4 sm:space-y-0 sm:flex sm:items-center sm:justify-between sm:gap-6">
          <div className="space-y-1.5">
            <span className="text-[11px] font-mono uppercase text-charcoal-light font-bold flex items-center gap-1">
              <Filter className="w-3 h-3 text-emerald" /> Filter by Business Scale:
            </span>
            <div className="flex flex-wrap gap-1.5">
              <button
                onClick={() => setSizeFilter('all')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                  sizeFilter === 'all'
                    ? 'bg-charcoal-deep text-white shadow-sm'
                    : 'bg-slate-100 text-charcoal-muted hover:text-charcoal-deep'
                }`}
              >
                All Scales
              </button>
              <button
                onClick={() => setSizeFilter('micro_sme')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                  sizeFilter === 'micro_sme'
                    ? 'bg-charcoal-deep text-white shadow-sm'
                    : 'bg-slate-100 text-charcoal-muted hover:text-charcoal-deep'
                }`}
              >
                Micro &amp; SME (₹1 Cr - ₹50 Cr)
              </button>
              <button
                onClick={() => setSizeFilter('mid_market')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                  sizeFilter === 'mid_market'
                    ? 'bg-charcoal-deep text-white shadow-sm'
                    : 'bg-slate-100 text-charcoal-muted hover:text-charcoal-deep'
                }`}
              >
                Mid-Market (₹50 Cr - ₹500 Cr)
              </button>
            </div>
          </div>

          <div className="space-y-1.5 sm:border-l sm:border-slate-200 sm:pl-6">
            <span className="text-[11px] font-mono uppercase text-charcoal-light font-bold flex items-center gap-1">
              <Layers className="w-3 h-3 text-emerald" /> Filter by Core Use Case:
            </span>
            <div className="flex flex-wrap gap-1.5">
              <button
                onClick={() => setUseCaseFilter('all')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                  useCaseFilter === 'all'
                    ? 'bg-emerald text-white shadow-sm'
                    : 'bg-slate-100 text-charcoal-muted hover:text-charcoal-deep'
                }`}
              >
                All Use Cases
              </button>
              <button
                onClick={() => setUseCaseFilter('accounting_gst')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                  useCaseFilter === 'accounting_gst'
                    ? 'bg-emerald text-white shadow-sm'
                    : 'bg-slate-100 text-charcoal-muted hover:text-charcoal-deep'
                }`}
              >
                Accounting &amp; GST
              </button>
              <button
                onClick={() => setUseCaseFilter('warehouse_stock')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                  useCaseFilter === 'warehouse_stock'
                    ? 'bg-emerald text-white shadow-sm'
                    : 'bg-slate-100 text-charcoal-muted hover:text-charcoal-deep'
                }`}
              >
                Warehouse &amp; Stock
              </button>
              <button
                onClick={() => setUseCaseFilter('procurement')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                  useCaseFilter === 'procurement'
                    ? 'bg-emerald text-white shadow-sm'
                    : 'bg-slate-100 text-charcoal-muted hover:text-charcoal-deep'
                }`}
              >
                Procurement
              </button>
            </div>
          </div>
        </div>

        <div className="space-y-8">
          {filteredBlueprints.length === 0 ? (
            <div className="bg-white rounded-2xl p-10 text-center border border-border-subtle text-charcoal-muted">
              <p>No architectures match your selected combination. Try clearing some filters.</p>
            </div>
          ) : (
            filteredBlueprints.map((bp) => (
              <div
                key={bp.id}
                className="bg-white rounded-2xl border border-border-subtle shadow-card hover:shadow-card-hover transition-all duration-300 overflow-hidden"
              >
                <div className="p-5 sm:p-6 border-b border-border-subtle bg-slate-50/60 flex flex-col md:flex-row md:items-center justify-between gap-4">
                  <div>
                    <div className="flex flex-wrap items-center gap-2 mb-1.5">
                      <span className="px-2.5 py-0.5 rounded text-[10px] font-mono font-bold uppercase bg-emerald-tint text-emerald-deep border border-emerald/20">
                        {bp.connectorType}
                      </span>
                      <span className="px-2 py-0.5 rounded text-[10px] font-mono text-charcoal-light bg-white border border-slate-200">
                        Latency: {bp.latency}
                      </span>
                      <span className="px-2 py-0.5 rounded text-[10px] font-mono text-emerald-deep bg-white border border-slate-200">
                        {bp.compatibilityVersion}
                      </span>
                    </div>

                    <h3 className="text-lg sm:text-xl font-bold text-charcoal-deep">{bp.name}</h3>
                    <p className="text-xs sm:text-sm text-charcoal-muted mt-0.5">{bp.tagline}</p>
                  </div>

                  <button
                    onClick={() => setSelectedBlueprint(bp)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold text-charcoal-deep hover:text-emerald bg-white hover:bg-slate-50 border border-slate-200 shadow-sm transition-all whitespace-nowrap self-start md:self-auto"
                  >
                    <Code2 className="w-3.5 h-3.5 text-emerald" />
                    Inspect Technical Blueprint
                  </button>
                </div>

                <div className="p-5 sm:p-6 border-b border-border-subtle">
                  <span className="text-[11px] font-mono uppercase text-charcoal-light font-bold block mb-3">
                    Four-Stage Autonomous Data Pipeline:
                  </span>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 relative">
                    {bp.architectureSteps.map((step, sIdx) => (
                      <div
                        key={sIdx}
                        className="p-4 rounded-xl bg-slate-50 border border-slate-200/80 hover:bg-white hover:border-emerald/40 hover:shadow-sm transition-all duration-200 relative group"
                      >
                        <div className="flex items-center justify-between mb-2">
                          <span className="w-6 h-6 rounded-full bg-emerald-tint text-emerald font-mono font-bold text-xs flex items-center justify-center border border-emerald/20">
                            {step.step}
                          </span>
                          <div className="p-1 rounded-lg bg-white border border-slate-200 group-hover:border-emerald/30">
                            {getStepIcon(step.icon)}
                          </div>
                        </div>

                        <h4 className="font-bold text-xs text-charcoal-deep mb-1 font-sans">
                          {step.title}
                        </h4>
                        <p className="text-[11px] text-charcoal-light leading-relaxed">{step.desc}</p>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="p-5 sm:p-6 bg-[#FCFBFA] flex flex-col md:flex-row items-start md:items-center justify-between gap-4 text-xs">
                  <div className="space-y-1.5">
                    <span className="font-bold text-charcoal-deep font-mono text-[11px] block">
                      Core Enterprise Capabilities:
                    </span>
                    <ul className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1 text-charcoal-muted text-[11px]">
                      {bp.highlights.map((h, hIdx) => (
                        <li key={hIdx} className="flex items-center gap-1.5">
                          <CheckCircle2 className="w-3 h-3 text-emerald flex-shrink-0" />
                          <span>{h}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <div className="bg-white p-3 rounded-xl border border-slate-200 max-w-sm flex-shrink-0 text-[11px] text-charcoal-deep font-mono shadow-sm">
                    <div className="flex items-center gap-1.5 text-emerald-deep font-bold mb-1">
                      <ShieldCheck className="w-3.5 h-3.5 text-emerald" />
                      Security &amp; Compliance Policy:
                    </div>
                    <p className="text-charcoal-light text-[10px] leading-tight">
                      {bp.securityArchitecture}
                    </p>
                  </div>
                </div>
              </div>
            ))
          )}
        </div>
      </div>

      {selectedBlueprint && (
        <div className="fixed inset-0 z-50 bg-charcoal-deep/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-2xl w-full p-6 shadow-2xl border border-slate-200 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between pb-3 border-b border-border-subtle">
              <div>
                <span className="text-[10px] font-mono uppercase px-2 py-0.5 rounded bg-emerald-tint text-emerald font-bold">
                  Technical Architecture Specification
                </span>
                <h3 className="font-bold text-base sm:text-lg text-charcoal-deep mt-1">
                  {selectedBlueprint.name}
                </h3>
              </div>
              <button
                onClick={() => setSelectedBlueprint(null)}
                className="text-slate-400 hover:text-charcoal-deep font-bold text-base px-2 py-1 rounded"
              >
                ✕
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-1 font-mono text-[11px]">
                <div className="flex justify-between">
                  <span className="text-slate-400">Connector Interface:</span>
                  <span className="font-bold text-charcoal-deep">{selectedBlueprint.connectorType}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">Response Latency:</span>
                  <span className="font-bold text-emerald">{selectedBlueprint.latency}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">Compatible Releases:</span>
                  <span className="font-bold text-charcoal-deep">{selectedBlueprint.compatibilityVersion}</span>
                </div>
              </div>

              <div>
                <h4 className="font-bold text-charcoal-deep mb-2 font-mono uppercase text-[11px]">
                  Local Network Topology &amp; Sync Protocol
                </h4>
                <div className="rounded-xl bg-charcoal-deep text-slate-100 p-4 font-mono text-[11px] leading-relaxed">
                  <pre className="text-emerald-300">
{`+-----------------------+        +--------------------------+
|  Vendor PDF / JSON    | -----> |  Backend Parsing Engine  |
|  or API Inbound       |        |  (GSTIN & HSN Validator) |
+-----------------------+        +--------------------------+
                                              |
                                              v (XML)
+-----------------------+        +--------------------------+
|  TallyPrime Port 9000 | <====  | tally-connector Bridge   |
|  (Air-gapped on LAN)  | (POST) | (Builds Voucher Envelope)|
+-----------------------+        +--------------------------+
         |
         v
[Tally Purchase Voucher Created & Reconciled with GSTR-2B]`}
                  </pre>
                </div>
              </div>

              <div className="p-3 rounded-xl bg-emerald-tint/50 border border-emerald/20 text-emerald-deep">
                <p className="font-semibold text-[11px]">
                  No changes to your existing accounting database schema or Tally license are required. All
                  connections use native Tally XML Request standards on configured Port 9000.
                </p>
              </div>
            </div>

            <div className="flex justify-end pt-2 border-t border-border-subtle">
              <button
                onClick={() => setSelectedBlueprint(null)}
                className="px-4 py-2 rounded-xl text-xs font-bold bg-charcoal-deep text-white hover:bg-black"
              >
                Close Specification
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
