import React from 'react';
import { Lock, Server, FileCheck2, CheckCircle } from 'lucide-react';

export const SecurityTrust: React.FC = () => {
  return (
    <section className="py-12 bg-white border-b border-border-subtle">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="bg-canvas-light rounded-2xl p-6 sm:p-8 border border-border-subtle">
          <div className="text-center max-w-2xl mx-auto mb-8">
            <span className="text-[11px] font-mono uppercase tracking-widest text-emerald-deep font-bold bg-emerald-tint px-3 py-1 rounded-full border border-emerald/20">
              Enterprise Governance
            </span>
            <h3 className="text-xl sm:text-2xl font-bold text-charcoal-deep mt-2">
              Engineered for Chartered Accountants &amp; Enterprise Auditability
            </h3>
            <p className="text-xs sm:text-sm text-charcoal-light mt-1">
              Zero compromises on ledger confidentiality. Your company books stay under your sovereign
              control.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            <div className="bg-white p-5 rounded-xl border border-border-subtle shadow-sm space-y-2.5">
              <div className="w-9 h-9 rounded-lg bg-emerald-tint border border-emerald/20 flex items-center justify-center text-emerald">
                <Server className="w-5 h-5" />
              </div>
              <h4 className="font-bold text-sm text-charcoal-deep">Air-Gapped On-Premise Connector</h4>
              <p className="text-xs text-charcoal-light leading-relaxed">
                Connects directly to your local TallyPrime instance over Port 9000 on your LAN. No cloud
                ledger replication and zero external open ports.
              </p>
              <div className="pt-1 flex items-center gap-1.5 text-[11px] text-emerald-deep font-mono font-semibold">
                <CheckCircle className="w-3.5 h-3.5 text-emerald" /> 100% On-Premise Execution
              </div>
            </div>

            <div className="bg-white p-5 rounded-xl border border-border-subtle shadow-sm space-y-2.5">
              <div className="w-9 h-9 rounded-lg bg-emerald-tint border border-emerald/20 flex items-center justify-center text-emerald">
                <FileCheck2 className="w-5 h-5" />
              </div>
              <h4 className="font-bold text-sm text-charcoal-deep">
                GSTN &amp; E-Invoice Standard Validated
              </h4>
              <p className="text-xs text-charcoal-light leading-relaxed">
                Strict adherence to Indian GST schema standards, HSN 6/8-digit requirements, and GSTR-2B
                ITC entitlement cross-verification.
              </p>
              <div className="pt-1 flex items-center gap-1.5 text-[11px] text-emerald-deep font-mono font-semibold">
                <CheckCircle className="w-3.5 h-3.5 text-emerald" /> GST Schema Validation
              </div>
            </div>

            <div className="bg-white p-5 rounded-xl border border-border-subtle shadow-sm space-y-2.5">
              <div className="w-9 h-9 rounded-lg bg-emerald-tint border border-emerald/20 flex items-center justify-center text-emerald">
                <Lock className="w-5 h-5" />
              </div>
              <h4 className="font-bold text-sm text-charcoal-deep">DPDP Act 2023 Data Sovereignty</h4>
              <p className="text-xs text-charcoal-light leading-relaxed">
                Built in alignment with India&apos;s Digital Personal Data Protection Act with strict CORS
                allowlisting and local audit logs.
              </p>
              <div className="pt-1 flex items-center gap-1.5 text-[11px] text-emerald-deep font-mono font-semibold">
                <CheckCircle className="w-3.5 h-3.5 text-emerald" /> Local Audit Logs
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};
