import React from 'react';
import { ErpProvider, useErp } from './contexts/ErpContext.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { CompanyOnboardingModal, SignInScreen } from './components/AuthGate.tsx';
import { ErpShell } from './components/ErpShell.tsx';
import { ToastBanner } from './components/ui/ErpPrimitives.tsx';
import { DrilldownModals } from './components/ui/DrilldownModals.tsx';
import { DashboardModule } from './components/modules/DashboardModule.tsx';
import { SalesModule } from './components/modules/SalesModule.tsx';
import { PurchasesModule } from './components/modules/PurchasesModule.tsx';
import { InventoryModule } from './components/modules/InventoryModule.tsx';
import { PartiesModule } from './components/modules/PartiesModule.tsx';
import { AccountingModule } from './components/modules/AccountingModule.tsx';
import { BankingModule } from './components/modules/BankingModule.tsx';
import { GstModule } from './components/modules/GstModule.tsx';
import { StatementsModule } from './components/modules/StatementsModule.tsx';
import { ReportsModule } from './components/modules/ReportsModule.tsx';
import { MastersModule } from './components/modules/MastersModule.tsx';
import { SettingsModule } from './components/modules/SettingsModule.tsx';

function ErpRouter() {
  const { authReady, user, loadingCompanies, activeCompany, activeModule, toast, clearToast } = useErp();

  if (!authReady || loadingCompanies) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F4F6F9] text-[13px] text-slate-600">
        Loading LekhaBooks ERP...
      </div>
    );
  }

  if (!user) {
    return <SignInScreen />;
  }

  if (!activeCompany) {
    return (
      <>
        <CompanyOnboardingModal />
        <ToastBanner toast={toast} onClose={clearToast} />
      </>
    );
  }

  const renderModule = () => {
    switch (activeModule) {
      case 'dashboard':
        return <DashboardModule />;
      case 'sales':
        return <SalesModule />;
      case 'purchases':
        return <PurchasesModule />;
      case 'inventory':
        return <InventoryModule />;
      case 'parties':
        return <PartiesModule />;
      case 'accounting':
        return <AccountingModule />;
      case 'banking':
        return <BankingModule />;
      case 'gst':
        return <GstModule />;
      case 'statements':
        return <StatementsModule />;
      case 'reports':
        return <ReportsModule />;
      case 'masters':
        return <MastersModule />;
      case 'settings':
        return <SettingsModule />;
      default:
        return <DashboardModule />;
    }
  };

  return (
    <ErpShell>
      {renderModule()}
      <DrilldownModals />
      <ToastBanner toast={toast} onClose={clearToast} />
    </ErpShell>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <ErpProvider>
        <ErpRouter />
      </ErpProvider>
    </ErrorBoundary>
  );
}
