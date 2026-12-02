import React from 'react';
import { Database, ExternalLink, ShieldCheck } from 'lucide-react';
import { APP_DOMAIN, PORTAL_URL } from '../config/env';

const CURRENT_YEAR = new Date().getFullYear();

interface FooterProps {
  onNavigate: (sectionId: string) => void;
  onOpenAuditModal: () => void;
}

export const Footer: React.FC<FooterProps> = ({ onNavigate, onOpenAuditModal }) => {

  return (
    <footer className="bg-charcoal-deep text-slate-300 border-t border-slate-800 pt-14 pb-10">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-12 gap-10 pb-12 border-b border-slate-800">
          <div className="lg:col-span-5 space-y-4">
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-emerald to-emerald-dark flex items-center justify-center text-white shadow-md border border-emerald-light/20">
                <Database className="w-5 h-5 text-amber-subtle" />
              </div>
              <div>
                <span className="font-bold text-lg text-white tracking-tight">
                  AI Atlas <span className="text-emerald-400">ERP</span>
                </span>
                <span className="ml-2 px-2 py-0.5 text-[10px] uppercase font-mono font-bold tracking-wider rounded bg-slate-800 text-emerald-400 border border-emerald/30">
                  {APP_DOMAIN}
                </span>
              </div>
            </div>

            <p className="text-xs text-slate-400 leading-relaxed max-w-sm">
              The autonomous AI ledger &amp; inventory intelligence suite by{' '}
              <strong className="text-slate-200">AI Atlas India</strong>. Built to connect Indian SMEs,
              chartered accountants, and warehouses with air-gapped Tally &amp; ERP workflows.
            </p>

            <div className="pt-1 flex items-center gap-3 text-xs">
              <a
                href={PORTAL_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 text-emerald-400 hover:text-emerald-300 font-semibold transition-colors"
              >
                <span>Visit Main Portal: aiatlasindia.com</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>
          </div>

          <div className="lg:col-span-3 space-y-3 text-xs">
            <h4 className="font-bold text-white uppercase font-mono text-[11px] tracking-wider">
              Platform Modules
            </h4>
            <ul className="space-y-2">
              <li>
                <button
                  onClick={() => onNavigate('overview')}
                  className="text-slate-400 hover:text-white transition-colors"
                >
                  Overview &amp; Capabilities
                </button>
              </li>
              <li>
                <button
                  onClick={() => onNavigate('sandbox')}
                  className="text-slate-400 hover:text-white transition-colors"
                >
                  Ask Your Books (Tally Copilot)
                </button>
              </li>
              <li>
                <button
                  onClick={() => onNavigate('sandbox')}
                  className="text-slate-400 hover:text-white transition-colors"
                >
                  Invoice to Tally XML Voucher
                </button>
              </li>
              <li>
                <button
                  onClick={() => onNavigate('sandbox')}
                  className="text-slate-400 hover:text-white transition-colors"
                >
                  AI Inventory &amp; Reorder Predictor
                </button>
              </li>
              <li>
                <button
                  onClick={() => onNavigate('workflows')}
                  className="text-slate-400 hover:text-white transition-colors"
                >
                  Tally &amp; SAP ERP Blueprints
                </button>
              </li>
              <li>
                <button
                  onClick={() => onNavigate('roi-calculator')}
                  className="text-slate-400 hover:text-white transition-colors"
                >
                  Working Capital ROI Estimator
                </button>
              </li>
            </ul>
          </div>

          <div className="lg:col-span-4 space-y-3 text-xs">
            <h4 className="font-bold text-white uppercase font-mono text-[11px] tracking-wider">
              Native ERP Ecosystem
            </h4>
            <div className="space-y-2 font-mono text-[11px] text-slate-400">
              <div className="p-2.5 rounded-lg bg-slate-800/80 border border-slate-700/80">
                <span className="text-white font-bold block">TallyPrime 4.x &amp; 5.0+</span>
                <span className="text-[10px] text-slate-400">Local XML Server Port 9000 &amp; ODBC Bridge</span>
              </div>
              <div className="p-2.5 rounded-lg bg-slate-800/80 border border-slate-700/80">
                <span className="text-white font-bold block">SAP Business One &amp; NetSuite</span>
                <span className="text-[10px] text-slate-400">Service Layer REST OData &amp; Webhook Sync</span>
              </div>
              <div className="p-2.5 rounded-lg bg-slate-800/80 border border-slate-700/80">
                <span className="text-white font-bold block">Marg ERP 9+ &amp; Zoho Books</span>
                <span className="text-[10px] text-slate-400">Scheduled batch daemons for Pharma/FMCG</span>
              </div>
            </div>

            <div className="pt-1">
              <button
                onClick={onOpenAuditModal}
                className="w-full py-2.5 rounded-xl bg-emerald hover:bg-emerald-deep text-white font-bold text-xs transition-colors shadow-sm"
              >
                Request Custom ERP Connector Spec
              </button>
            </div>
          </div>
        </div>

        <div className="pt-8 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-slate-500 font-mono">
          <div className="flex items-center gap-2">
            <span>© {CURRENT_YEAR} AI Atlas India. All rights reserved.</span>
            <span>•</span>
            <span className="text-emerald-400 font-semibold">{APP_DOMAIN}</span>
          </div>

          <div className="flex items-center gap-4 text-[11px]">
            <span className="flex items-center gap-1 text-slate-400">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
              DPDP Act 2023 Compliant
            </span>
            <span className="hidden sm:inline">•</span>
            <span className="text-slate-400">Air-Gapped Sovereign Deployment</span>
          </div>
        </div>
      </div>
    </footer>
  );
};
