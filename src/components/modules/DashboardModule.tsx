import React, { useMemo } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  ArrowUpRight,
  BookOpen,
  FileText,
  Receipt,
  ShoppingCart,
  Wallet,
} from 'lucide-react';
import {
  DocStatus,
  FY_MONTHS,
  LedgerNature,
  ReconStatus,
  SalesChannel,
  SalesDocType,
} from '../../types/erp.ts';
import { useErp } from '../../contexts/ErpContext.tsx';
import {
  computeFinancialStatements,
  computePurchaseSummary,
  computeSalesSummary,
} from '../../lib/accounting.ts';
import { formatDateDDMMMYYYY, formatINR, formatPeriodLabel, round2 } from '../../lib/format.ts';
import {
  btnPrimary,
  btnSecondary,
  KpiTile,
  PageHeader,
  SectionCard,
  StatusText,
} from '../ui/ErpPrimitives.tsx';
import { ItemLink, PartyLink } from '../ui/EntityLinks.tsx';

const EXPENSE_COLORS = ['#0B5D6B', '#1E3A5F', '#3B82A6', '#64748B', '#94A3B8', '#CBD5E1'];

export function DashboardModule() {
  const { activeCompany, data, financialYear, reportingMonth, customDateFrom, customDateTo, navigate } = useErp();

  const fs = useMemo(
    () => computeFinancialStatements(data, financialYear, reportingMonth),
    [data, financialYear, reportingMonth, customDateFrom, customDateTo]
  );
  const salesSum = useMemo(
    () => computeSalesSummary(data.salesInvoices, data.ecoTransactions, financialYear, reportingMonth),
    [data.salesInvoices, data.ecoTransactions, financialYear, reportingMonth, customDateFrom, customDateTo]
  );
  const purSum = useMemo(
    () => computePurchaseSummary(data.purchases, financialYear, reportingMonth),
    [data.purchases, financialYear, reportingMonth, customDateFrom, customDateTo]
  );

  // Monthly trends across the selected FY
  const monthlySeries = useMemo(() => {
    return FY_MONTHS.map((m) => {
      const s = computeSalesSummary(data.salesInvoices, data.ecoTransactions, financialYear, m.key);
      const p = computePurchaseSummary(data.purchases, financialYear, m.key);
      const f = computeFinancialStatements(data, financialYear, m.key);
      return {
        month: m.label,
        Sales: s.netTaxableSales,
        Purchases: p.netPurchases,
        Expenses: round2(p.totalExpenses + p.netPurchases),
        Income: s.netTaxableSales,
        Profit: f.netProfit,
      };
    });
  }, [data, financialYear]);

  // Expense distribution
  const expensePie = useMemo(() => {
    return fs.indirectExpenseRows
      .filter((r) => r.netBalance > 0)
      .slice(0, 6)
      .map((r) => ({ name: r.name, value: r.netBalance }));
  }, [fs.indirectExpenseRows]);

  // Channel split
  const channelData = useMemo(
    () => [
      { channel: 'B2B', Value: salesSum.b2bTaxable },
      { channel: 'Direct B2C', Value: salesSum.directB2cTaxable },
      { channel: 'E-Commerce (Net)', Value: Math.max(0, salesSum.ecoNetTaxable) },
    ],
    [salesSum]
  );

  // Top customers
  const topCustomers = useMemo(() => {
    const map = new Map<string, number>();
    data.salesInvoices
      .filter((i) => i.status !== DocStatus.DRAFT && i.status !== DocStatus.CANCELLED && i.docType !== SalesDocType.CREDIT_NOTE)
      .forEach((i) => {
        map.set(i.customerName, round2((map.get(i.customerName) || 0) + i.totalTaxable));
      });
    return Array.from(map.entries())
      .map(([name, total]) => ({ name, total }))
      .sort((a, b) => b.total - a.total)
      .slice(0, 5);
  }, [data.salesInvoices]);

  // Top products
  const topProducts = useMemo(() => {
    const map = new Map<string, { qty: number; val: number }>();
    data.salesInvoices
      .filter((i) => i.status !== DocStatus.DRAFT && i.status !== DocStatus.CANCELLED && i.docType !== SalesDocType.CREDIT_NOTE)
      .forEach((i) => {
        i.items.forEach((it) => {
          const cur = map.get(it.description) || { qty: 0, val: 0 };
          cur.qty += it.qty;
          cur.val = round2(cur.val + it.taxableValue);
          map.set(it.description, cur);
        });
      });
    return Array.from(map.entries())
      .map(([name, stats]) => ({ name, ...stats }))
      .sort((a, b) => b.val - a.val)
      .slice(0, 5);
  }, [data.salesInvoices]);

  // GST overview & workbench counts
  const netGstPayable = round2(salesSum.outputGstCollected - purSum.eligibleItc);
  const gstr1Record = data.gstFilings.find((f) => f.financialYear === financialYear && f.returnType === 'GSTR-1');
  const gstr3bRecord = data.gstFilings.find((f) => f.financialYear === financialYear && f.returnType === 'GSTR-3B');
  const pendingReconCount = data.gstr2bRecords.filter(
    (r) => r.reconStatus !== ReconStatus.EXACT_MATCH && r.reconStatus !== ReconStatus.MANUALLY_MATCHED
  ).length;
  const draftCount =
    data.salesInvoices.filter((i) => i.status === DocStatus.DRAFT).length +
    data.purchases.filter((p) => p.status === DocStatus.DRAFT).length;
  const unmatchedBank = data.bankTransactions.filter((t) => t.matchStatus !== 'MATCHED').length;
  const lowStockItems = data.items.filter((i) => i.itemType === 'GOODS' && i.currentStock <= i.reorderLevel);
  const today = new Date().toISOString().slice(0, 10);
  const overdueCust = data.salesInvoices.filter(
    (i) =>
      i.status !== DocStatus.DRAFT &&
      i.status !== DocStatus.CANCELLED &&
      i.docType !== SalesDocType.CREDIT_NOTE &&
      i.grandTotal - (i.paidAmount || 0) > 0.01 &&
      (i.dueDate || i.invoiceDate) < today
  ).length;
  const pendingSuppliers = data.purchases.filter(
    (p) =>
      p.status !== DocStatus.DRAFT &&
      p.status !== DocStatus.CANCELLED &&
      p.grandTotal - (p.paidAmount || 0) > 0.01
  ).length;
  const pendingEInvoice = data.salesInvoices.filter(
    (i) => i.channel === SalesChannel.B2B && i.status !== DocStatus.DRAFT && i.status !== DocStatus.CANCELLED
  ).length;

  const workbenchItems = [
    { label: 'Unposted / Draft Transactions', count: draftCount, module: 'sales' as const, subtab: 'register' },
    { label: 'Bank Reconciliation Pending', count: unmatchedBank, module: 'banking' as const, subtab: 'reconciliation' },
    { label: 'GSTR-2B Mismatches / Pending', count: pendingReconCount, module: 'gst' as const, subtab: 'gstr2b' },
    { label: 'Overdue Customer Invoices', count: overdueCust, module: 'sales' as const, subtab: 'outstanding' },
    { label: 'Pending Supplier Payments', count: pendingSuppliers, module: 'purchases' as const, subtab: 'outstanding' },
    { label: 'Low-Stock Alerts', count: lowStockItems.length, module: 'inventory' as const, subtab: 'overview' },
  ];

  // Suppress unused import warning on LedgerNature
  void LedgerNature;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Financial Dashboard"
        subtitle={`${activeCompany?.legalName || ''} · ${formatPeriodLabel(financialYear, reportingMonth, customDateFrom, customDateTo)} · Updated ${formatDateDDMMMYYYY(new Date())}`}
        actions={
          <>
            <button type="button" onClick={() => navigate('sales', 'create')} className={btnPrimary}>
              <FileText className="w-3.5 h-3.5" />
              Create Invoice
            </button>
            <button type="button" onClick={() => navigate('purchases', 'entry')} className={btnSecondary}>
              <ShoppingCart className="w-3.5 h-3.5" />
              Record Purchase
            </button>
          </>
        }
      />

      {/* Quick Actions Strip */}
      <div className="flex flex-wrap items-center gap-2">
        {[
          { label: 'Create Sales Invoice', icon: FileText, mod: 'sales' as const, sub: 'create' },
          { label: 'Record Purchase', icon: ShoppingCart, mod: 'purchases' as const, sub: 'entry' },
          { label: 'Record Receipt', icon: Receipt, mod: 'banking' as const, sub: 'receipts' },
          { label: 'Record Payment', icon: Wallet, mod: 'banking' as const, sub: 'payments' },
          { label: 'Create Journal Entry', icon: BookOpen, mod: 'accounting' as const, sub: 'journals' },
          { label: 'View Reports', icon: ArrowUpRight, mod: 'reports' as const, sub: 'sales' },
        ].map((q) => (
          <button
            key={q.label}
            type="button"
            onClick={() => navigate(q.mod, q.sub)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[12px] font-medium text-[#0F1F2E] bg-white border border-slate-200 rounded-md hover:border-[#0B5D6B] hover:text-[#0B5D6B] transition-colors"
          >
            <q.icon className="w-3.5 h-3.5 opacity-75" />
            {q.label}
          </button>
        ))}
      </div>

      {/* 10 Financial Overview KPI Cards */}
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-3">
        <KpiTile
          label="Total Sales (Net Taxable)"
          value={formatINR(salesSum.netTaxableSales)}
          subtext={`With GST: ${formatINR(salesSum.netSalesWithGst, false)}`}
          tone="accent"
          onClick={() => navigate('sales', 'overview')}
        />
        <KpiTile
          label="Total Purchases (Net)"
          value={formatINR(purSum.netPurchases)}
          subtext={`Returns: ${formatINR(purSum.totalReturns, false)}`}
          onClick={() => navigate('purchases', 'overview')}
        />
        <KpiTile
          label="Total Indirect Expenses"
          value={formatINR(fs.totalIndirectExpenses)}
          subtext={`Expense bills: ${formatINR(purSum.totalExpenses, false)}`}
          onClick={() => navigate('purchases', 'expenses')}
        />
        <KpiTile
          label="Gross Profit"
          value={formatINR(fs.grossProfit)}
          subtext={`Margin: ${fs.ratios.grossMargin}%`}
          tone={fs.grossProfit >= 0 ? 'positive' : 'negative'}
          onClick={() => navigate('statements', 'pnl')}
        />
        <KpiTile
          label="Net Profit"
          value={formatINR(fs.netProfit)}
          subtext={`Margin: ${fs.ratios.netMargin}%`}
          tone={fs.netProfit >= 0 ? 'positive' : 'negative'}
          onClick={() => navigate('statements', 'pnl')}
        />
        <KpiTile
          label="Accounts Receivable"
          value={formatINR(salesSum.outstandingReceivables)}
          subtext={`${overdueCust} overdue invoices`}
          tone={overdueCust > 0 ? 'warning' : 'neutral'}
          onClick={() => navigate('sales', 'outstanding')}
        />
        <KpiTile
          label="Accounts Payable"
          value={formatINR(purSum.accountsPayable)}
          subtext={`${pendingSuppliers} pending bills`}
          onClick={() => navigate('purchases', 'outstanding')}
        />
        <KpiTile
          label="Cash Balance"
          value={formatINR(fs.cashBalance)}
          subtext="Cash-in-Hand ledger"
          onClick={() => navigate('banking', 'cash')}
        />
        <KpiTile
          label="Bank Balance"
          value={formatINR(fs.bankBalance)}
          subtext={`${unmatchedBank} unreconciled lines`}
          onClick={() => navigate('banking', 'banks')}
        />
        <KpiTile
          label="Inventory Value"
          value={formatINR(fs.inventoryValue)}
          subtext={`${data.items.length} SKUs · ${lowStockItems.length} low stock`}
          tone={lowStockItems.length > 0 ? 'warning' : 'neutral'}
          onClick={() => navigate('inventory', 'valuation')}
        />
      </div>

      {/* GST & Compliance Overview + Accountant's Workbench */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
        <SectionCard
          title="GST & Compliance Overview"
          meta="Internal working estimates — verify before portal filing"
          className="xl:col-span-2"
          actions={
            <button type="button" onClick={() => navigate('gst', 'overview')} className="text-[12px] font-medium text-[#0B5D6B] hover:underline">
              Open GST Module
            </button>
          }
        >
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
            <div>
              <div className="text-[11px] text-slate-500">GSTR-1 Status</div>
              <div className="mt-1"><StatusText status={gstr1Record?.portalStatus || 'INTERNAL_DRAFT'} /></div>
            </div>
            <div>
              <div className="text-[11px] text-slate-500">GSTR-3B Status</div>
              <div className="mt-1"><StatusText status={gstr3bRecord?.portalStatus || 'INTERNAL_DRAFT'} /></div>
            </div>
            <div>
              <div className="text-[11px] text-slate-500">GSTR-2B Recon</div>
              <div className="mt-1 text-[12.5px] font-semibold text-[#0F1F2E] tabular-nums">
                {data.gstr2bRecords.length === 0 ? 'Not Imported' : `${pendingReconCount} pending`}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-slate-500">Available Eligible ITC</div>
              <div className="mt-1 text-[13.5px] font-mono font-semibold text-emerald-700 tabular-nums">
                {formatINR(purSum.eligibleItc)}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-slate-500">Output GST Liability</div>
              <div className="mt-1 text-[13.5px] font-mono font-semibold text-[#0F1F2E] tabular-nums">
                {formatINR(salesSum.outputGstCollected)}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-slate-500">Net Est. GST Payable</div>
              <div className={`mt-1 text-[13.5px] font-mono font-semibold tabular-nums ${netGstPayable > 0 ? 'text-amber-700' : 'text-emerald-700'}`}>
                {formatINR(netGstPayable)}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-slate-500">E-Invoice (GSP Required)</div>
              <div className="mt-1 text-[12.5px] font-medium text-slate-700 tabular-nums">
                {pendingEInvoice} B2B docs
              </div>
            </div>
            <div>
              <div className="text-[11px] text-slate-500">E-Way Bill (API Config)</div>
              <div className="mt-1 text-[12.5px] font-medium text-slate-700">
                Not configured
              </div>
            </div>
          </div>
        </SectionCard>

        <SectionCard title="Accountant's Workbench" meta="Actionable pending items" noPad>
          <div className="divide-y divide-slate-100">
            {workbenchItems.map((item) => (
              <button
                key={item.label}
                type="button"
                onClick={() => navigate(item.module, item.subtab)}
                className="w-full px-4 py-2.5 flex items-center justify-between gap-2 hover:bg-slate-50 text-left transition-colors"
              >
                <span className="text-[12.5px] text-slate-700 truncate">{item.label}</span>
                <span
                  className={`font-mono text-[12.5px] font-semibold tabular-nums shrink-0 ${
                    item.count > 0 ? 'text-amber-700' : 'text-emerald-700'
                  }`}
                >
                  {item.count}
                </span>
              </button>
            ))}
          </div>
        </SectionCard>
      </div>

      {/* Charts Row 1: Monthly Sales vs Purchases & Profit Trend */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <SectionCard title="Monthly Sales vs Purchases" meta={`FY ${financialYear} (INR Taxable Value)`}>
          <div className="h-[260px]">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={monthlySeries}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                <XAxis dataKey="month" tick={{ fontSize: 11, fill: '#526275' }} />
                <YAxis tick={{ fontSize: 11, fill: '#526275' }} width={64} />
                <Tooltip formatter={(val: unknown) => formatINR(Number(val))} />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                <Bar dataKey="Sales" fill="#0B5D6B" radius={[3, 3, 0, 0]} />
                <Bar dataKey="Purchases" fill="#94A3B8" radius={[3, 3, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </SectionCard>

        <SectionCard title="Monthly Profit Trend" meta={`Net Profit / (Loss) · FY ${financialYear}`}>
          <div className="h-[260px]">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={monthlySeries}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                <XAxis dataKey="month" tick={{ fontSize: 11, fill: '#526275' }} />
                <YAxis tick={{ fontSize: 11, fill: '#526275' }} width={64} />
                <Tooltip formatter={(val: unknown) => formatINR(Number(val))} />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                <Line type="monotone" dataKey="Income" stroke="#0B5D6B" strokeWidth={2} dot={{ r: 2.5 }} />
                <Line type="monotone" dataKey="Profit" stroke="#15803D" strokeWidth={2} dot={{ r: 2.5 }} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </SectionCard>
      </div>

      {/* Charts Row 2: B2B vs B2C vs ECO & Expense Distribution */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <SectionCard title="B2B vs Direct B2C vs E-Commerce Sales" meta="Net taxable sales comparison">
          <div className="h-[240px]">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={channelData} layout="vertical" margin={{ left: 20 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                <XAxis type="number" tick={{ fontSize: 11, fill: '#526275' }} />
                <YAxis type="category" dataKey="channel" tick={{ fontSize: 11, fill: '#0F1F2E' }} width={110} />
                <Tooltip formatter={(val: unknown) => formatINR(Number(val))} />
                <Bar dataKey="Value" fill="#0F1F2E" radius={[0, 3, 3, 0]} barSize={28} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </SectionCard>

        <SectionCard title="Indirect Expense Distribution" meta="Ledger-wise indirect expenses">
          <div className="h-[240px]">
            {expensePie.length === 0 ? (
              <div className="h-full flex items-center justify-center text-[12.5px] text-slate-500">
                No indirect expenses recorded for the selected period.
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie data={expensePie} dataKey="value" nameKey="name" cx="50%" cy="50%" outerRadius={80} label={(e) => `${e.name}`}>
                    {expensePie.map((_, i) => (
                      <Cell key={i} fill={EXPENSE_COLORS[i % EXPENSE_COLORS.length]} />
                    ))}
                  </Pie>
                  <Tooltip formatter={(val: unknown) => formatINR(Number(val))} />
                </PieChart>
              </ResponsiveContainer>
            )}
          </div>
        </SectionCard>
      </div>

      {/* Top Customers & Top Products */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <SectionCard title="Top Customers" meta="By taxable invoiced value" noPad>
          <table className="w-full text-[12.5px]">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="text-left font-medium px-4 py-2">Customer</th>
                <th className="text-right font-medium px-4 py-2">Taxable Sales</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {topCustomers.length === 0 ? (
                <tr><td colSpan={2} className="px-4 py-6 text-center text-slate-500">No sales invoices yet.</td></tr>
              ) : (
                topCustomers.map((c) => (
                  <tr key={c.name} className="hover:bg-slate-50">
                    <td className="px-4 py-2"><PartyLink name={c.name} /></td>
                    <td className="px-4 py-2 text-right font-mono tabular-nums">{formatINR(c.total)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </SectionCard>

        <SectionCard title="Top Products" meta="By taxable invoiced value" noPad>
          <table className="w-full text-[12.5px]">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="text-left font-medium px-4 py-2">Product / Service</th>
                <th className="text-right font-medium px-4 py-2">Qty</th>
                <th className="text-right font-medium px-4 py-2">Taxable Value</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {topProducts.length === 0 ? (
                <tr><td colSpan={3} className="px-4 py-6 text-center text-slate-500">No line items invoiced yet.</td></tr>
              ) : (
                topProducts.map((p) => (
                  <tr key={p.name} className="hover:bg-slate-50">
                    <td className="px-4 py-2"><ItemLink name={p.name} /></td>
                    <td className="px-4 py-2 text-right font-mono tabular-nums">{p.qty}</td>
                    <td className="px-4 py-2 text-right font-mono tabular-nums">{formatINR(p.val)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </SectionCard>
      </div>
    </div>
  );
}
