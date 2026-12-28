import React, { useMemo, useState } from 'react';
import {
  BarChart3,
  Bell,
  BookOpen,
  Building2,
  ChevronDown,
  ChevronRight,
  Database,
  FileSpreadsheet,
  FileText,
  Landmark,
  LayoutDashboard,
  LogOut,
  Menu,
  Package,
  Plus,
  RefreshCw,
  Search,
  Settings,
  ShoppingCart,
  Users,
  X,
} from 'lucide-react';
import {
  DocStatus,
  ERP_NAVIGATION,
  FINANCIAL_YEARS,
  FY_MONTHS,
  type ModuleKey,
} from '../types/erp.ts';
import { useErp } from '../contexts/ErpContext.tsx';
import { signOutUser } from '../lib/firebase.ts';
import { CompanyOnboardingModal } from './AuthGate.tsx';

const MODULE_ICONS: Record<ModuleKey, React.FC<{ className?: string }>> = {
  dashboard: LayoutDashboard,
  sales: FileText,
  purchases: ShoppingCart,
  inventory: Package,
  parties: Users,
  accounting: BookOpen,
  banking: Landmark,
  gst: FileSpreadsheet,
  statements: BarChart3,
  reports: BarChart3,
  masters: Database,
  settings: Settings,
};

export function ErpShell({ children }: { children: React.ReactNode }) {
  const {
    user,
    companies,
    activeCompany,
    activeRole,
    financialYear,
    reportingMonth,
    customDateFrom,
    customDateTo,
    activeModule,
    activeSubtab,
    data,
    loadingData,
    globalSearch,
    setGlobalSearch,
    setFinancialYear,
    setReportingMonth,
    setCustomDateFrom,
    setCustomDateTo,
    navigate,
    selectCompany,
    refreshData,
    can,
  } = useErp();

  const [expanded, setExpanded] = useState<Record<string, boolean>>({
    sales: true,
    gst: false,
  });
  const [mobileOpen, setMobileOpen] = useState(false);
  const [showNotif, setShowNotif] = useState(false);
  const [showProfile, setShowProfile] = useState(false);
  const [showNewCompany, setShowNewCompany] = useState(false);

  const alerts = useMemo(() => {
    const list: { label: string; count: number; module: ModuleKey; subtab: string }[] = [];
    const lowStock = data.items.filter(
      (i) => i.itemType === 'GOODS' && i.currentStock <= i.reorderLevel
    ).length;
    if (lowStock > 0)
      list.push({ label: 'Low stock items below reorder level', count: lowStock, module: 'inventory', subtab: 'overview' });
    const draftInv = data.salesInvoices.filter((i) => i.status === DocStatus.DRAFT).length;
    if (draftInv > 0)
      list.push({ label: 'Draft sales invoices awaiting finalisation', count: draftInv, module: 'sales', subtab: 'register' });
    const unmatchedBank = data.bankTransactions.filter((t) => t.matchStatus !== 'MATCHED').length;
    if (unmatchedBank > 0)
      list.push({ label: 'Unreconciled bank statement lines', count: unmatchedBank, module: 'banking', subtab: 'reconciliation' });
    const today = new Date().toISOString().slice(0, 10);
    const overdue = data.salesInvoices.filter(
      (i) =>
        i.status !== DocStatus.DRAFT &&
        i.status !== DocStatus.CANCELLED &&
        i.grandTotal - (i.paidAmount || 0) > 0.01 &&
        i.dueDate &&
        i.dueDate < today
    ).length;
    if (overdue > 0)
      list.push({ label: 'Overdue customer invoices', count: overdue, module: 'sales', subtab: 'outstanding' });
    return list;
  }, [data]);

  const totalAlertCount = alerts.reduce((s, a) => s + a.count, 0);

  const toggleExpand = (key: ModuleKey) => {
    setExpanded((prev) => {
      const currentlyExpanded = key in prev ? prev[key] : activeModule === key;
      return { ...prev, [key]: !currentlyExpanded };
    });
  };

  const renderSidebarContent = () => (
    <div className="flex flex-col h-full bg-[#0F1F2E] text-slate-200 select-none">
      {/* Brand */}
      <div className="h-14 px-4 flex items-center justify-between border-b border-white/10 shrink-0">
        <button
          type="button"
          onClick={() => {
            navigate('dashboard');
            setMobileOpen(false);
          }}
          className="flex items-center gap-2.5 text-left"
        >
          <div className="w-7 h-7 rounded bg-[#0E7485] text-white flex items-center justify-center font-bold text-[12px] tracking-tight">
            LB
          </div>
          <span className="text-[15px] font-semibold text-white tracking-tight whitespace-nowrap">
            LekhaBooks ERP
          </span>
        </button>
        <button
          type="button"
          onClick={() => setMobileOpen(false)}
          className="lg:hidden p-1 text-slate-400 hover:text-white"
          aria-label="Close navigation"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Navigation */}
      <nav className="flex-1 overflow-y-auto sidebar-scroll py-3 px-2 space-y-0.5">
        {ERP_NAVIGATION.map((item) => {
          const allowed = can(item.key, 'view');
          const Icon = MODULE_ICONS[item.key];
          const isActive = activeModule === item.key;
          const isExp = item.key in expanded ? expanded[item.key] : isActive;
          const hasSub = item.subtabs.length > 0;

          return (
            <div key={item.key}>
              <div
                className={`w-full flex items-center justify-between gap-1 rounded-md text-[12.5px] font-medium transition-colors ${
                  isActive
                    ? 'bg-[#0B5D6B] text-white'
                    : allowed
                      ? 'text-slate-300 hover:bg-[#172B3F] hover:text-white'
                      : 'text-slate-600'
                }`}
              >
                <button
                  type="button"
                  disabled={!allowed}
                  aria-expanded={hasSub ? isExp : undefined}
                  onClick={() => {
                    if (!allowed) return;
                    if (hasSub) {
                      if (isActive) {
                        toggleExpand(item.key);
                      } else {
                        setExpanded((prev) => ({ ...prev, [item.key]: true }));
                        navigate(item.key, item.subtabs[0].key);
                        setMobileOpen(false);
                      }
                    } else {
                      navigate(item.key);
                      setMobileOpen(false);
                    }
                  }}
                  className={`flex-1 flex items-center gap-2.5 min-w-0 px-2.5 py-2 text-left ${
                    allowed ? '' : 'cursor-not-allowed'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0 opacity-85" />
                  <span className="truncate">{item.label}</span>
                </button>
                {hasSub && (
                  <button
                    type="button"
                    disabled={!allowed}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (!allowed) return;
                      toggleExpand(item.key);
                    }}
                    aria-label={`${isExp ? 'Minimise' : 'Expand'} ${item.label} menu`}
                    title={isExp ? `Minimise ${item.label}` : `Expand ${item.label}`}
                    className={`p-2 mr-0.5 rounded transition-colors shrink-0 ${
                      allowed ? 'opacity-80 hover:opacity-100 hover:bg-white/10' : 'opacity-40 cursor-not-allowed'
                    }`}
                  >
                    {isExp ? (
                      <ChevronDown className="w-3.5 h-3.5" />
                    ) : (
                      <ChevronRight className="w-3.5 h-3.5" />
                    )}
                  </button>
                )}
              </div>

              {hasSub && isExp && allowed && (
                <div className="mt-0.5 ml-6 pl-2.5 border-l border-white/10 space-y-0.5 pb-1">
                  {item.subtabs.map((st) => {
                    const subActive = isActive && activeSubtab === st.key;
                    return (
                      <button
                        key={st.key}
                        type="button"
                        onClick={() => {
                          navigate(item.key, st.key);
                          setMobileOpen(false);
                        }}
                        className={`w-full text-left px-2 py-1.5 rounded text-[12px] transition-colors truncate ${
                          subActive
                            ? 'text-white font-semibold bg-white/10'
                            : 'text-slate-400 hover:text-white hover:bg-white/5'
                        }`}
                      >
                        {st.label}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </nav>

      {/* Footer role indicator */}
      <div className="px-4 py-3 border-t border-white/10 text-[11px] text-slate-400 shrink-0">
        <div className="truncate text-slate-200 font-medium">
          {activeCompany?.legalName || 'No Company Selected'}
        </div>
        <div className="mt-0.5 flex items-center gap-1.5">
          <span>{activeCompany?.state || '—'}</span>
          <span aria-hidden="true">·</span>
          <span>Role: {activeRole.replace('_', ' ')}</span>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-[#F4F6F9]">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-[252px] shrink-0 sticky top-0 h-screen no-print">
        {renderSidebarContent()}
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden no-print">
          <div className="w-[260px] h-full shadow-2xl">{renderSidebarContent()}</div>
          <div
            className="flex-1 bg-slate-900/50"
            onClick={() => setMobileOpen(false)}
          />
        </div>
      )}

      {/* Main Column */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Navigation Bar */}
        <header className="sticky top-0 z-30 h-14 bg-white border-b border-slate-200 px-3 lg:px-5 flex items-center justify-between gap-3 no-print">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="lg:hidden p-1.5 text-slate-600 hover:text-[#0F1F2E] rounded hover:bg-slate-100"
              aria-label="Open menu"
            >
              <Menu className="w-5 h-5" />
            </button>

            {/* Company Selector */}
            <div className="flex items-center gap-1.5 min-w-0">
              <Building2 className="w-4 h-4 text-slate-400 shrink-0 hidden sm:block" />
              <select
                value={activeCompany?.id || ''}
                onChange={(e) => {
                  if (e.target.value === '__NEW__') {
                    setShowNewCompany(true);
                  } else if (e.target.value) {
                    selectCompany(e.target.value);
                  }
                }}
                aria-label="Select Company"
                className="max-w-[180px] sm:max-w-[240px] px-2 py-1.5 text-[12.5px] font-semibold text-[#0F1F2E] bg-slate-50 border border-slate-200 rounded-md focus:outline-none focus:border-[#0B5D6B] truncate"
              >
                {companies.map((c) => (
                  <option key={c.companyId} value={c.companyId}>
                    {c.companyName}
                  </option>
                ))}
                <option value="__NEW__">+ Add New Company</option>
              </select>
            </div>

            {/* Financial Year Selector */}
            <select
              value={financialYear}
              onChange={(e) => setFinancialYear(e.target.value)}
              aria-label="Select Financial Year"
              className="hidden sm:block px-2 py-1.5 text-[12px] font-medium text-slate-700 bg-slate-50 border border-slate-200 rounded-md focus:outline-none focus:border-[#0B5D6B]"
            >
              {FINANCIAL_YEARS.map((y) => (
                <option key={y} value={y}>
                  FY {y}
                </option>
              ))}
            </select>

            {/* Reporting Period Selector */}
            <select
              value={reportingMonth}
              onChange={(e) => setReportingMonth(e.target.value)}
              aria-label="Select Reporting Period"
              className="hidden md:block px-2 py-1.5 text-[12px] font-medium text-slate-700 bg-slate-50 border border-slate-200 rounded-md focus:outline-none focus:border-[#0B5D6B]"
            >
              <option value="ALL">Full Year</option>
              {FY_MONTHS.map((m) => (
                <option key={m.key} value={m.key}>
                  {m.name}
                </option>
              ))}
              <option value="CUSTOM">Custom Range...</option>
            </select>

            {reportingMonth === 'CUSTOM' && (
              <div className="hidden md:flex items-center gap-1.5">
                <input
                  type="date"
                  value={customDateFrom}
                  onChange={(e) => setCustomDateFrom(e.target.value)}
                  aria-label="Period From Date"
                  className="px-2 py-1 text-[11.5px] font-mono text-slate-700 bg-white border border-[#0B5D6B]/40 rounded-md focus:outline-none focus:border-[#0B5D6B]"
                />
                <span className="text-[11px] text-slate-400">to</span>
                <input
                  type="date"
                  value={customDateTo}
                  onChange={(e) => setCustomDateTo(e.target.value)}
                  aria-label="Period To Date"
                  className="px-2 py-1 text-[11.5px] font-mono text-slate-700 bg-white border border-[#0B5D6B]/40 rounded-md focus:outline-none focus:border-[#0B5D6B]"
                />
              </div>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {/* Global Search */}
            <div className="relative hidden xl:block">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={globalSearch}
                onChange={(e) => setGlobalSearch(e.target.value)}
                placeholder="Search invoice, party, HSN..."
                className="w-56 pl-8 pr-3 py-1.5 text-[12px] bg-slate-50 border border-slate-200 rounded-md focus:outline-none focus:bg-white focus:border-[#0B5D6B]"
              />
            </div>

            {/* Refresh button */}
            <button
              type="button"
              onClick={() => refreshData()}
              disabled={loadingData}
              title="Refresh records from cloud database"
              className="p-2 text-slate-500 hover:text-[#0F1F2E] hover:bg-slate-100 rounded-md"
            >
              <RefreshCw className={`w-4 h-4 ${loadingData ? 'animate-spin' : ''}`} />
            </button>

            {/* Notifications */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setShowNotif((v) => !v);
                  setShowProfile(false);
                }}
                aria-label="Notifications"
                className="relative p-2 text-slate-500 hover:text-[#0F1F2E] hover:bg-slate-100 rounded-md"
              >
                <Bell className="w-4 h-4" />
                {totalAlertCount > 0 && (
                  <span className="absolute top-1 right-1 min-w-[15px] h-[15px] px-1 flex items-center justify-center rounded-full bg-amber-600 text-white text-[9.5px] font-bold">
                    {totalAlertCount > 99 ? '99+' : totalAlertCount}
                  </span>
                )}
              </button>
              {showNotif && (
                <div className="absolute right-0 mt-1.5 w-80 bg-white border border-slate-200 rounded-md shadow-lg z-40">
                  <div className="px-3.5 py-2.5 border-b border-slate-200 flex items-center justify-between">
                    <span className="text-[12.5px] font-semibold text-[#0F1F2E]">Pending Actions</span>
                    <button
                      type="button"
                      onClick={() => setShowNotif(false)}
                      className="text-slate-400 hover:text-slate-700"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <div className="divide-y divide-slate-100 max-h-72 overflow-y-auto">
                    {alerts.length === 0 ? (
                      <div className="px-4 py-6 text-center text-[12px] text-slate-500">
                        All caught up. No pending alerts.
                      </div>
                    ) : (
                      alerts.map((a, idx) => (
                        <button
                          key={idx}
                          type="button"
                          onClick={() => {
                            navigate(a.module, a.subtab);
                            setShowNotif(false);
                          }}
                          className="w-full text-left px-3.5 py-2.5 hover:bg-slate-50 flex items-center justify-between gap-3"
                        >
                          <span className="text-[12px] text-slate-700">{a.label}</span>
                          <span className="text-[12px] font-mono font-semibold text-amber-700 shrink-0">
                            {a.count}
                          </span>
                        </button>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Profile dropdown */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setShowProfile((v) => !v);
                  setShowNotif(false);
                }}
                className="flex items-center gap-2 pl-2 pr-2.5 py-1 rounded-md hover:bg-slate-100 text-left"
              >
                <div className="w-7 h-7 rounded-full bg-[#0F1F2E] text-white text-[11px] font-semibold flex items-center justify-center shrink-0">
                  {(user?.displayName || user?.email || 'U').slice(0, 1).toUpperCase()}
                </div>
                <div className="hidden sm:block max-w-[130px] leading-tight">
                  <div className="text-[12px] font-medium text-[#0F1F2E] truncate">
                    {user?.displayName || user?.email?.split('@')[0]}
                  </div>
                  <div className="text-[10.5px] text-slate-500 truncate">{activeRole}</div>
                </div>
              </button>
              {showProfile && (
                <div className="absolute right-0 mt-1.5 w-60 bg-white border border-slate-200 rounded-md shadow-lg z-40 py-1">
                  <div className="px-3.5 py-2 border-b border-slate-100">
                    <div className="text-[12px] font-semibold text-[#0F1F2E] truncate">
                      {user?.displayName || 'User'}
                    </div>
                    <div className="text-[11px] text-slate-500 truncate">{user?.email}</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setShowNewCompany(true);
                      setShowProfile(false);
                    }}
                    className="w-full text-left px-3.5 py-2 text-[12.5px] text-slate-700 hover:bg-slate-50 flex items-center gap-2"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    New Company Workspace
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      navigate('settings', 'app');
                      setShowProfile(false);
                    }}
                    className="w-full text-left px-3.5 py-2 text-[12.5px] text-slate-700 hover:bg-slate-50 flex items-center gap-2"
                  >
                    <Settings className="w-3.5 h-3.5" />
                    Settings &amp; Users
                  </button>
                  <button
                    type="button"
                    onClick={() => signOutUser()}
                    className="w-full text-left px-3.5 py-2 text-[12.5px] text-red-700 hover:bg-red-50 flex items-center gap-2 border-t border-slate-100"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    Sign out
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>

        {/* Main Working Area */}
        <main className="flex-1 p-4 lg:p-6 max-w-[1600px] w-full mx-auto min-w-0">
          {children}
        </main>
      </div>

      {showNewCompany && (
        <CompanyOnboardingModal isModal onClose={() => setShowNewCompany(false)} />
      )}
    </div>
  );
}
