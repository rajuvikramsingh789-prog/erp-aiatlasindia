import React, { useCallback, useEffect, useState } from 'react';
import { Navbar } from './components/Navbar';
import { Hero } from './components/Hero';
import { InteractiveSandbox } from './components/sandbox/InteractiveSandbox';
import { MastersConsole } from './components/erp/MastersConsole';
import { VoucherEntryPanel } from './components/erp/VoucherEntryPanel';
import { ReportsConsole } from './components/erp/ReportsConsole';
import { IntegrationGuide } from './components/blueprints/IntegrationGuide';
import { RoiEstimator } from './components/calculator/RoiEstimator';
import { SecurityTrust } from './components/common/SecurityTrust';
import { Footer } from './components/Footer';
import { AuditModal, type AuditModalTab } from './components/common/AuditModal';
import { AuthModal } from './components/common/AuthModal';
import {
  fetchAuthStatus,
  fetchBackendHealthDiagnostic,
  type AuthStatusResponse,
  type AuthUser,
  type BackendHealth,
} from './utils/api';

const SECTION_IDS = ['overview', 'masters', 'vouchers', 'reports', 'sandbox', 'workflows', 'roi-calculator'];

export const App: React.FC = () => {
  const [activeSection, setActiveSection] = useState<string>('overview');
  const [isAuditModalOpen, setIsAuditModalOpen] = useState<boolean>(false);
  const [auditModalTab, setAuditModalTab] = useState<AuditModalTab>('trail');
  const [isAuthModalOpen, setIsAuthModalOpen] = useState<boolean>(false);
  const [backendHealth, setBackendHealth] = useState<BackendHealth | null>(null);
  const [healthError, setHealthError] = useState<string | null>(null);
  const [healthLoading, setHealthLoading] = useState<boolean>(true);
  const [authStatus, setAuthStatus] = useState<AuthStatusResponse | null>(null);

  const openAuditModal = useCallback((tab: AuditModalTab) => {
    setAuditModalTab(tab);
    setIsAuditModalOpen(true);
  }, []);

  const refreshHealth = useCallback(async () => {
    setHealthLoading(true);
    try {
      const [diag, auth] = await Promise.all([
        fetchBackendHealthDiagnostic(),
        fetchAuthStatus().catch(() => null),
      ]);
      setBackendHealth(diag.health);
      setHealthError(diag.error);
      if (auth) setAuthStatus(auth);
    } finally {
      setHealthLoading(false);
    }
  }, []);

  useEffect(() => {
    let mounted = true;
    Promise.all([fetchBackendHealthDiagnostic(), fetchAuthStatus().catch(() => null)])
      .then(([diag, auth]) => {
        if (!mounted) return;
        setBackendHealth(diag.health);
        setHealthError(diag.error);
        if (auth) setAuthStatus(auth);
      })
      .finally(() => {
        if (mounted) setHealthLoading(false);
      });
    return () => {
      mounted = false;
    };
  }, []);

  const handleSessionUpdated = useCallback(
    (_user: AuthUser | null) => {
      void refreshHealth();
    },
    [refreshHealth]
  );

  useEffect(() => {
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((entry) => entry.isIntersecting)
          .sort((a, b) => b.intersectionRatio - a.intersectionRatio);
        if (visible.length > 0 && visible[0].target.id) {
          setActiveSection(visible[0].target.id);
        }
      },
      { rootMargin: '-25% 0px -55% 0px', threshold: [0.1, 0.35] }
    );

    SECTION_IDS.forEach((id) => {
      const el = document.getElementById(id);
      if (el) observer.observe(el);
    });

    return () => observer.disconnect();
  }, []);

  const scrollToSection = (sectionId: string) => {
    setActiveSection(sectionId);
    const element = document.getElementById(sectionId);
    if (element) {
      element.scrollIntoView({ behavior: 'smooth' });
    }
  };

  return (
    <div className="min-h-screen bg-[#FAF9F6] text-charcoal-deep flex flex-col font-sans selection:bg-emerald-subtle selection:text-emerald-deep">
      <Navbar
        activeSection={activeSection}
        onNavigate={scrollToSection}
        onOpenAuditTrail={() => openAuditModal('trail')}
        onOpenAuditModal={() => openAuditModal('book')}
        onOpenAuthModal={() => setIsAuthModalOpen(true)}
        authUser={authStatus?.user ?? null}
        authRequired={authStatus?.authEnabled ?? false}
        backendConnected={Boolean(backendHealth)}
        databaseConnected={Boolean(backendHealth && backendHealth.databaseConnected !== false)}
        databaseDialect={backendHealth?.databaseDialect}
      />

      <main className="flex-1">
        <Hero
          backendHealth={backendHealth}
          healthError={healthError}
          healthLoading={healthLoading}
          onRetryHealth={refreshHealth}
          onNavigate={scrollToSection}
          onExploreSandbox={() => scrollToSection('sandbox')}
          onExploreCalculator={() => scrollToSection('roi-calculator')}
          onOpenAuditTrail={() => openAuditModal('trail')}
          onOpenAuditModal={() => openAuditModal('book')}
        />

        <MastersConsole onDataChanged={refreshHealth} />

        <VoucherEntryPanel backendHealth={backendHealth} onDataChanged={refreshHealth} />

        <ReportsConsole />

        <InteractiveSandbox backendHealth={backendHealth} onRefreshHealth={refreshHealth} />

        <IntegrationGuide />

        <RoiEstimator onOpenAuditModal={() => openAuditModal('book')} />

        <SecurityTrust />
      </main>

      <Footer
        onNavigate={scrollToSection}
        onOpenAuditModal={() => openAuditModal('book')}
      />

      <AuditModal
        key={`${isAuditModalOpen}-${auditModalTab}`}
        isOpen={isAuditModalOpen}
        initialTab={auditModalTab}
        onClose={() => setIsAuditModalOpen(false)}
      />

      <AuthModal
        isOpen={isAuthModalOpen}
        onClose={() => setIsAuthModalOpen(false)}
        authStatus={authStatus}
        hasActiveCompany={Boolean(backendHealth?.company)}
        onSessionUpdated={handleSessionUpdated}
      />
    </div>
  );
};

export default App;
