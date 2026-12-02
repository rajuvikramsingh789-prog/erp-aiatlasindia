import React, { useState } from 'react';
import { KeyRound, ShieldCheck, UserCheck, X, LogOut } from 'lucide-react';
import {
  bootstrapAdminUser,
  loginUserSession,
  logoutUserSession,
  type AuthStatusResponse,
  type AuthUser,
} from '../../utils/api';
import { ErrorAlert } from './ErpUi';

interface AuthModalProps {
  isOpen: boolean;
  onClose: () => void;
  authStatus: AuthStatusResponse | null;
  hasActiveCompany: boolean;
  onSessionUpdated: (user: AuthUser | null) => void;
}

export const AuthModal: React.FC<AuthModalProps> = ({
  isOpen,
  onClose,
  authStatus,
  hasActiveCompany,
  onSessionUpdated,
}) => {
  const requiresBootstrap = authStatus?.requiresBootstrap ?? false;
  const activeUser = authStatus?.user ?? null;

  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [companyName, setCompanyName] = useState('');
  const [gstin, setGstin] = useState('');
  const [stateName, setStateName] = useState('Maharashtra');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      if (requiresBootstrap) {
        const res = await bootstrapAdminUser({
          fullName: fullName.trim(),
          email: email.trim(),
          password,
          companyName: !hasActiveCompany ? companyName.trim() : undefined,
          gstin: !hasActiveCompany && gstin.trim() ? gstin.trim() : undefined,
          stateName: !hasActiveCompany && stateName.trim() ? stateName.trim() : undefined,
        });
        onSessionUpdated(res.user);
      } else {
        const res = await loginUserSession({
          email: email.trim(),
          password,
        });
        onSessionUpdated(res.user);
      }
      setPassword('');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed');
    } finally {
      setSubmitting(false);
    }
  };

  const handleLogout = async () => {
    setError(null);
    setSubmitting(true);
    try {
      await logoutUserSession();
      onSessionUpdated(null);
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-charcoal-deep/60 backdrop-blur-sm px-4">
      <div className="bg-white rounded-2xl border border-border-subtle shadow-2xl max-w-md w-full overflow-hidden">
        <div className="bg-charcoal-deep text-white px-6 py-4 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <KeyRound className="w-5 h-5 text-emerald-400" />
            <div>
              <h3 className="font-bold text-base">
                {activeUser
                  ? 'Active ERP Session'
                  : requiresBootstrap
                  ? 'Initialize Production Admin'
                  : 'Sign In to AI Atlas ERP'}
              </h3>
              <p className="text-[11px] text-slate-400 font-mono">
                RBAC JWT Session • Admin / Accountant / Inventory Manager
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-400 hover:text-white p-1 rounded-lg transition-colors"
            aria-label="Close modal"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6">
          {error && (
            <div className="mb-4">
              <ErrorAlert title="Authentication Error" message={error} />
            </div>
          )}

          {activeUser ? (
            <div className="space-y-4">
              <div className="rounded-xl border border-emerald/25 bg-emerald-tint/40 p-4 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-charcoal-muted uppercase">Signed In User</span>
                  <span className="px-2 py-0.5 rounded bg-emerald text-white text-[11px] font-bold">
                    {activeUser.role}
                  </span>
                </div>
                <div className="text-sm font-bold text-charcoal-deep flex items-center gap-2">
                  <UserCheck className="w-4 h-4 text-emerald" />
                  <span>{activeUser.fullName}</span>
                </div>
                <div className="text-xs font-mono text-charcoal-light">{activeUser.email}</div>
              </div>

              <button
                type="button"
                disabled={submitting}
                onClick={handleLogout}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-sm font-bold bg-rose-600 text-white hover:bg-rose-700 disabled:opacity-60 transition-colors"
              >
                <LogOut className="w-4 h-4" />
                {submitting ? 'Signing out...' : 'Sign Out'}
              </button>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              {requiresBootstrap && (
                <div className="rounded-xl bg-amber-50 border border-amber-200 px-3.5 py-2.5 text-xs text-amber-800">
                  No ERP users exist yet. Create the initial <strong>Admin</strong> account to lock down API write
                  operations and enable RBAC authentication.
                </div>
              )}

              {requiresBootstrap && (
                <div>
                  <label className="block text-xs font-semibold text-charcoal mb-1">Full Name</label>
                  <input
                    type="text"
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Admin user full name"
                    className="w-full px-3.5 py-2 rounded-xl border border-border-subtle text-sm focus:outline-none focus:ring-2 focus:ring-emerald/30"
                  />
                </div>
              )}

              {requiresBootstrap && !hasActiveCompany && (
                <div className="space-y-3 pt-1 border-t border-border-subtle">
                  <div>
                    <label className="block text-xs font-semibold text-charcoal mb-1">Company Legal Name</label>
                    <input
                      type="text"
                      required
                      value={companyName}
                      onChange={(e) => setCompanyName(e.target.value)}
                      placeholder="Registered company entity name"
                      className="w-full px-3.5 py-2 rounded-xl border border-border-subtle text-sm focus:outline-none focus:ring-2 focus:ring-emerald/30"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-charcoal mb-1">GSTIN (Optional)</label>
                      <input
                        type="text"
                        value={gstin}
                        onChange={(e) => setGstin(e.target.value)}
                        placeholder="15-char GSTIN"
                        className="w-full px-3 py-2 rounded-xl border border-border-subtle text-xs font-mono focus:outline-none focus:ring-2 focus:ring-emerald/30"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-charcoal mb-1">State</label>
                      <input
                        type="text"
                        value={stateName}
                        onChange={(e) => setStateName(e.target.value)}
                        className="w-full px-3 py-2 rounded-xl border border-border-subtle text-xs focus:outline-none focus:ring-2 focus:ring-emerald/30"
                      />
                    </div>
                  </div>
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-charcoal mb-1">Work Email</label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@company.com"
                  className="w-full px-3.5 py-2 rounded-xl border border-border-subtle text-sm focus:outline-none focus:ring-2 focus:ring-emerald/30"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-charcoal mb-1">
                  Password {requiresBootstrap ? '(min 8 chars)' : ''}
                </label>
                <input
                  type="password"
                  required
                  minLength={requiresBootstrap ? 8 : 1}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter password"
                  className="w-full px-3.5 py-2 rounded-xl border border-border-subtle text-sm focus:outline-none focus:ring-2 focus:ring-emerald/30"
                />
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-sm font-bold bg-emerald text-white hover:bg-emerald-deep disabled:opacity-60 transition-colors"
              >
                <ShieldCheck className="w-4 h-4" />
                {submitting
                  ? 'Authenticating...'
                  : requiresBootstrap
                  ? 'Create Admin & Sign In'
                  : 'Sign In with JWT'}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
