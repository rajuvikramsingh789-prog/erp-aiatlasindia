import React, { useState } from 'react';
import {
  Database,
  ExternalLink,
  Menu,
  X,
  ShieldCheck,
  ArrowRight,
  KeyRound,
  Sparkles,
  History,
} from 'lucide-react';
import { APP_DOMAIN, PORTAL_URL } from '../config/env';
import type { AuthUser } from '../utils/api';

interface NavbarProps {
  activeSection: string;
  onNavigate: (sectionId: string) => void;
  onOpenAuditTrail: () => void;
  onOpenAuditModal: () => void;
  onOpenAuthModal: () => void;
  authUser?: AuthUser | null;
  authRequired?: boolean;
  backendConnected?: boolean;
  databaseConnected?: boolean;
  databaseDialect?: 'sqlite' | 'postgres';
}

export const Navbar: React.FC<NavbarProps> = ({
  activeSection,
  onNavigate,
  onOpenAuditTrail,
  onOpenAuditModal,
  onOpenAuthModal,
  authUser = null,
  authRequired = false,
  backendConnected = false,
  databaseConnected = backendConnected,
  databaseDialect,
}) => {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const navItems = [
    { id: 'overview', label: 'Overview' },
    { id: 'masters', label: 'Masters' },
    { id: 'vouchers', label: 'Vouchers' },
    { id: 'reports', label: 'Reports' },
    { id: 'sandbox', label: 'AI & Tally' },
    { id: 'workflows', label: 'Blueprints' },
  ];

  const handleNavClick = (id: string) => {
    onNavigate(id);
    setMobileMenuOpen(false);
  };

  return (
    <header className="sticky top-0 z-50 bg-[#FAF9F6]/95 backdrop-blur-md border-b border-border-subtle transition-all duration-200">
      {/* Top Executive Context & Connection Strip */}
      <div className="bg-charcoal-deep text-slate-300 text-xs px-4 py-1.5 border-b border-slate-800">
        <div className="max-w-7xl mx-auto flex items-center justify-between gap-2">
          <div className="flex items-center space-x-2 min-w-0">
            <span
              className={`inline-block w-2 h-2 rounded-full flex-shrink-0 ${
                backendConnected ? 'bg-emerald-400 animate-pulse' : 'bg-amber-400'
              }`}
            />
            <span className="text-slate-400 font-medium hidden sm:inline">Part of</span>
            <a
              href={PORTAL_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="text-white hover:text-emerald-300 font-semibold inline-flex items-center gap-1 transition-colors truncate"
            >
              AI Atlas India
              <ExternalLink className="w-3 h-3 flex-shrink-0" />
            </a>
            <span className="text-slate-500 hidden md:inline">| Enterprise Accounting &amp; Inventory AI</span>
          </div>
          <div className="flex items-center gap-3 sm:gap-4 text-[11px] font-mono text-slate-300 flex-shrink-0">
            <span
              className={`inline-flex items-center gap-1 ${
                backendConnected ? 'text-emerald-400' : 'text-amber-300'
              }`}
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">
                {backendConnected && databaseConnected
                  ? databaseDialect === 'postgres'
                    ? 'API + PostgreSQL Active'
                    : 'API + SQLite WAL Active'
                  : backendConnected
                  ? 'API Online • DB Disconnected'
                  : 'Backend Offline'}
              </span>
            </span>
            <span className="text-slate-400 hidden sm:inline">|</span>
            <span className="text-slate-200">{APP_DOMAIN}</span>
          </div>
        </div>
      </div>

      {/* Main Navigation Bar */}
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex items-center justify-between h-16 sm:h-18 gap-3">
          <button
            type="button"
            onClick={() => handleNavClick('overview')}
            className="flex items-center gap-3 text-left flex-shrink-0"
          >
            <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-gradient-to-br from-emerald to-emerald-dark flex items-center justify-center text-white shadow-sm border border-emerald-light/30">
              <Database className="w-5 h-5 text-amber-subtle" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="font-extrabold text-base sm:text-lg tracking-tight text-charcoal-deep">
                  AI Atlas <span className="text-emerald">ERP</span>
                </span>
                <span className="hidden sm:inline-block px-2 py-0.5 text-[10px] uppercase font-mono font-bold tracking-wider rounded bg-emerald-tint text-emerald-deep border border-emerald/25">
                  India Suite
                </span>
              </div>
              <p className="text-[11px] text-charcoal-muted font-medium tracking-tight hidden sm:block">
                TallyPrime • GST • ACID ERP Ledgers
              </p>
            </div>
          </button>

          <nav className="hidden xl:flex items-center space-x-1" aria-label="Primary sections">
            {navItems.map((item) => {
              const isActive = activeSection === item.id;
              return (
                <button
                  key={item.id}
                  onClick={() => handleNavClick(item.id)}
                  className={`px-3 py-2 rounded-lg text-xs font-bold transition-all duration-150 ${
                    isActive
                      ? 'bg-white text-emerald-deep shadow-sm border border-border-subtle'
                      : 'text-charcoal-muted hover:text-charcoal-deep hover:bg-slate-100/80'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>

          <div className="hidden md:flex items-center space-x-2 flex-shrink-0">
            <button
              type="button"
              onClick={onOpenAuditTrail}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold text-charcoal-deep bg-white border border-border-subtle hover:border-emerald/40 hover:text-emerald-deep transition-colors"
              title="Inspect live AI & Tally audit logs"
            >
              <History className="w-3.5 h-3.5 text-emerald" />
              <span>Audit Trail</span>
            </button>
            <button
              type="button"
              onClick={onOpenAuthModal}
              className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold border transition-colors ${
                authUser
                  ? 'text-emerald-deep bg-emerald-tint border-emerald/25 hover:bg-emerald-subtle/40'
                  : authRequired
                  ? 'text-amber-900 bg-amber-50 border-amber-300 hover:bg-amber-100'
                  : 'text-charcoal-muted bg-white border-border-subtle hover:bg-slate-50'
              }`}
              title={authUser ? `${authUser.fullName} (${authUser.role})` : 'Sign in / Setup Admin'}
            >
              <KeyRound className="w-3.5 h-3.5" />
              <span>{authUser ? authUser.role : authRequired ? 'Sign In' : 'Auth'}</span>
            </button>
            <button
              type="button"
              onClick={() => handleNavClick('sandbox')}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-bold text-emerald-deep bg-emerald-tint hover:bg-emerald-subtle/50 border border-emerald/25 transition-colors"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>AI Workspace</span>
            </button>
            <button
              type="button"
              onClick={onOpenAuditModal}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-bold bg-emerald text-white hover:bg-emerald-deep shadow-sm transition-all duration-150"
            >
              <span>Book Audit</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="flex xl:hidden">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
              className="p-2 rounded-lg text-charcoal-muted hover:text-charcoal-deep hover:bg-slate-100 focus:outline-none"
              aria-label="Toggle navigation menu"
            >
              {mobileMenuOpen ? <X className="w-6 h-6" /> : <Menu className="w-6 h-6" />}
            </button>
          </div>
        </div>
      </div>

      {mobileMenuOpen && (
        <div className="xl:hidden bg-white border-b border-border-subtle px-4 pt-3 pb-6 space-y-2 shadow-lg">
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
            {navItems.map((item) => (
              <button
                key={item.id}
                onClick={() => handleNavClick(item.id)}
                className={`text-left px-3 py-2 rounded-lg text-xs font-semibold ${
                  activeSection === item.id
                    ? 'bg-emerald-tint text-emerald-deep border border-emerald/20'
                    : 'text-charcoal-muted hover:bg-slate-50 border border-transparent'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
          <div className="pt-3 border-t border-border-subtle grid grid-cols-1 sm:grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => {
                setMobileMenuOpen(false);
                onOpenAuditTrail();
              }}
              className="flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg text-xs font-bold text-charcoal-deep bg-slate-100 border border-border-subtle"
            >
              <History className="w-4 h-4 text-emerald" />
              Live Audit Trail
            </button>
            <button
              type="button"
              onClick={() => {
                setMobileMenuOpen(false);
                onOpenAuthModal();
              }}
              className="flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg text-xs font-bold text-charcoal-deep bg-slate-100 border border-border-subtle"
            >
              <KeyRound className="w-4 h-4" />
              {authUser ? `Session: ${authUser.role}` : 'Sign In / Setup Admin'}
            </button>
            <button
              type="button"
              onClick={() => handleNavClick('sandbox')}
              className="flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg text-xs font-bold text-emerald-deep bg-emerald-tint border border-emerald/25"
            >
              <Sparkles className="w-4 h-4" />
              AI Workspace
            </button>
            <button
              type="button"
              onClick={() => {
                setMobileMenuOpen(false);
                onOpenAuditModal();
              }}
              className="flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg text-xs font-bold bg-emerald text-white hover:bg-emerald-deep"
            >
              Book ERP AI Audit
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}
    </header>
  );
};
