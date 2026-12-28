import React, { useMemo } from 'react';
import { FileDown, Printer } from 'lucide-react';
import { useErp } from '../../contexts/ErpContext.tsx';
import { computeFinancialStatements } from '../../lib/accounting.ts';
import { exportFinancialStatementPdf, exportRowsToExcel } from '../../lib/exportUtils.ts';
import { formatINR, formatPeriodLabel } from '../../lib/format.ts';
import { btnPrimary, btnSecondary, KpiTile, PageHeader, SectionCard, StatusText } from '../ui/ErpPrimitives.tsx';

const SUBTABS = [
  { key: 'balance-sheet', label: 'Balance Sheet' },
  { key: 'pnl', label: 'Profit & Loss Account' },
  { key: 'cashflow', label: 'Cash Flow Statement' },
  { key: 'schedules', label: 'Schedules' },
  { key: 'ratios', label: 'Financial Ratios' },
];

export function StatementsModule() {
  const {
    activeCompany,
    activeSubtab,
    data,
    financialYear,
    reportingMonth,
    customDateFrom,
    customDateTo,
    setReportingMonth,
    setCustomDateFrom,
    setCustomDateTo,
    currencyCode,
    navigate,
    notify,
  } = useErp();
  const periodLabel = formatPeriodLabel(financialYear, reportingMonth, customDateFrom, customDateTo);
  const fs = useMemo(
    () => computeFinancialStatements(data, financialYear, reportingMonth),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [data, financialYear, reportingMonth, customDateFrom, customDateTo]
  );

  const handleExportPdf = async () => {
    try {
      if (activeSubtab === 'balance-sheet') {
        await exportFinancialStatementPdf(
          activeCompany,
          {
            kind: 'BALANCE_SHEET',
            title: 'BALANCE SHEET',
            periodLabel,
            financialYear,
            isBalanced: fs.isBalanced,
            bsDiff: fs.bsDiff,
            equityRows: fs.equityRows.map((r) => ({ code: r.code, name: r.name, netBalance: r.netBalance })),
            liabilityRows: fs.liabilityRows.map((r) => ({ code: r.code, name: r.name, netBalance: r.netBalance })),
            assetRows: fs.assetRows.map((r) => ({ code: r.code, name: r.name, netBalance: r.netBalance })),
            netProfit: fs.netProfit,
            totalLiabilitiesAndEquity: fs.totalLiabilitiesAndEquity,
            totalAssets: fs.totalAssets,
            workingCapital: fs.workingCapital,
            currentRatio: fs.ratios.currentRatio,
          },
          `Balance_Sheet_${financialYear}`
        );
      } else if (activeSubtab === 'pnl') {
        await exportFinancialStatementPdf(
          activeCompany,
          {
            kind: 'PNL',
            title: 'STATEMENT OF PROFIT & LOSS',
            periodLabel,
            financialYear,
            incomeRows: fs.incomeRows.map((r) => ({ code: r.code, name: r.name, netBalance: r.netBalance })),
            directExpenseRows: fs.directExpenseRows.map((r) => ({ code: r.code, name: r.name, netBalance: r.netBalance })),
            indirectExpenseRows: fs.indirectExpenseRows.map((r) => ({ code: r.code, name: r.name, netBalance: r.netBalance })),
            totalRevenue: fs.totalRevenue,
            totalDirectExpenses: fs.totalDirectExpenses,
            grossProfit: fs.grossProfit,
            totalIndirectExpenses: fs.totalIndirectExpenses,
            netProfit: fs.netProfit,
            grossMargin: fs.ratios.grossMargin,
            netMargin: fs.ratios.netMargin,
          },
          `Profit_Loss_${financialYear}`
        );
      } else if (activeSubtab === 'cashflow') {
        await exportFinancialStatementPdf(
          activeCompany,
          {
            kind: 'CASH_FLOW',
            title: 'CASH FLOW STATEMENT',
            periodLabel,
            financialYear,
            operatingIn: fs.cashFlow.operatingIn,
            operatingOut: fs.cashFlow.operatingOut,
            operatingNet: fs.cashFlow.operatingNet,
            investingNet: fs.cashFlow.investingNet,
            financingNet: fs.cashFlow.financingNet,
            netChange: fs.cashFlow.netChange,
            cashBalance: fs.cashBalance,
            bankBalance: fs.bankBalance,
          },
          `Cash_Flow_${financialYear}`
        );
      } else if (activeSubtab === 'schedules') {
        await exportFinancialStatementPdf(
          activeCompany,
          {
            kind: 'SCHEDULES',
            title: 'Account Group Schedules',
            subtitle: `Ledger-wise Balances by Group  ·  ${periodLabel}`,
            periodLabel,
            financialYear,
            isBalanced: fs.tb.isBalanced,
            columns: [
              { header: 'Code', key: 'code' },
              { header: 'Group', key: 'group' },
              { header: 'Nature', key: 'nature' },
              { header: 'Ledger Account', key: 'name' },
              { header: `Net Balance (${currencyCode})`, key: 'netBalance', align: 'right' },
            ],
            rows: fs.tb.rows.map((r) => ({
              code: r.code,
              group: r.group,
              nature: r.nature,
              name: r.name,
              netBalance: r.netBalance,
            })),
            summaryPairs: [
              ['Total Debits (Closing)', formatINR(fs.tb.totalClosingDr), 'primary'],
              ['Total Credits (Closing)', formatINR(fs.tb.totalClosingCr), 'primary'],
              ['Ledgers Reported', String(fs.tb.rows.length), 'default'],
            ],
          },
          `Schedules_${financialYear}`
        );
      } else {
        await exportFinancialStatementPdf(
          activeCompany,
          {
            kind: 'RATIOS',
            title: 'FINANCIAL RATIOS & ANALYSIS',
            periodLabel,
            financialYear,
            summaryPairs: [
              ['Current Ratio', fs.ratios.currentRatio !== null ? `${fs.ratios.currentRatio}x` : 'N/A', 'primary'],
              ['Gross Margin', `${fs.ratios.grossMargin}%`, fs.ratios.grossMargin >= 0 ? 'positive' : 'negative'],
              ['Net Margin', `${fs.ratios.netMargin}%`, fs.ratios.netMargin >= 0 ? 'positive' : 'negative'],
              ['Working Capital', formatINR(fs.workingCapital), fs.workingCapital >= 0 ? 'default' : 'negative'],
            ],
            ratios: [
              {
                name: 'Current Ratio',
                value: fs.ratios.currentRatio !== null ? `${fs.ratios.currentRatio}x` : 'N/A',
                formula: 'Current Assets ÷ Current Liabilities',
                benchmark: '1.5x – 2.5x',
                interpretation: fs.ratios.currentRatio === null ? 'No current liabilities recorded' : fs.ratios.currentRatio >= 1.5 ? 'Comfortable short-term liquidity' : 'Monitor short-term obligations',
              },
              {
                name: 'Gross Profit Margin',
                value: `${fs.ratios.grossMargin}%`,
                formula: '(Gross Profit ÷ Revenue) × 100',
                benchmark: 'Industry dependent',
                interpretation: fs.ratios.grossMargin >= 0 ? 'Positive direct trading margin' : 'Direct costs exceed revenue',
              },
              {
                name: 'Net Profit Margin',
                value: `${fs.ratios.netMargin}%`,
                formula: '(Net Profit ÷ Revenue) × 100',
                benchmark: '> 8% – 15%',
                interpretation: fs.ratios.netMargin >= 0 ? 'Net profitable period' : 'Operating loss for period',
              },
              {
                name: 'Debt-to-Equity Ratio',
                value: fs.ratios.debtToEquity !== null ? `${fs.ratios.debtToEquity}x` : 'N/A',
                formula: 'Total Liabilities ÷ Equity',
                benchmark: '< 2.0x',
                interpretation: fs.ratios.debtToEquity === null ? 'Equity base not positive' : fs.ratios.debtToEquity <= 2 ? 'Conservative leverage' : 'High external leverage',
              },
              {
                name: 'Working Capital',
                value: formatINR(fs.workingCapital),
                formula: 'Current Assets − Current Liabilities',
                benchmark: 'Positive',
                interpretation: fs.workingCapital >= 0 ? 'Positive operational buffer' : 'Negative working capital',
              },
              {
                name: 'Cash & Bank Liquidity',
                value: formatINR(fs.cashBalance + fs.bankBalance),
                formula: 'Cash in Hand + Bank Balances',
                benchmark: 'Positive reserve',
                interpretation: 'Immediately available liquid funds',
              },
            ],
          },
          `Financial_Ratios_${financialYear}`
        );
      }
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to generate financial statement PDF.');
    }
  };

  const handleExportExcel = () => {
    if (activeSubtab === 'pnl') {
      const rows = [
        ...fs.incomeRows.map((r) => ({ section: 'Revenue', name: r.name, amount: r.netBalance })),
        ...fs.directExpenseRows.map((r) => ({ section: 'Direct Costs / Purchases', name: r.name, amount: r.netBalance })),
        { section: 'Summary', name: 'Gross Profit', amount: fs.grossProfit },
        ...fs.indirectExpenseRows.map((r) => ({ section: 'Indirect Expenses', name: r.name, amount: r.netBalance })),
        { section: 'Summary', name: 'Net Profit / (Loss)', amount: fs.netProfit },
      ];
      exportRowsToExcel(`Profit_Loss_${financialYear}`, 'PnL', [
        { header: 'Section', key: 'section' },
        { header: 'Particulars', key: 'name' },
        { header: `Amount (${currencyCode})`, key: 'amount' },
      ], rows);
    } else if (activeSubtab === 'balance-sheet') {
      const rows = [
        ...fs.equityRows.map((r) => ({ section: 'Equity', code: r.code, name: r.name, amount: r.netBalance })),
        { section: 'Equity', code: 'NP', name: 'Current Period Net Profit / (Loss)', amount: fs.netProfit },
        ...fs.liabilityRows.map((r) => ({ section: 'Liabilities', code: r.code, name: r.name, amount: r.netBalance })),
        { section: 'TOTAL', code: '', name: 'Total Equity & Liabilities', amount: fs.totalLiabilitiesAndEquity },
        ...fs.assetRows.map((r) => ({ section: 'Assets', code: r.code, name: r.name, amount: r.netBalance })),
        { section: 'TOTAL', code: '', name: 'Total Assets', amount: fs.totalAssets },
      ];
      exportRowsToExcel(`Balance_Sheet_${financialYear}`, 'BalanceSheet', [
        { header: 'Section', key: 'section' },
        { header: 'Code', key: 'code' },
        { header: 'Particulars', key: 'name' },
        { header: `Amount (${currencyCode})`, key: 'amount' },
      ], rows);
    } else if (activeSubtab === 'cashflow') {
      exportRowsToExcel(`Cash_Flow_${financialYear}`, 'CashFlow', [
        { header: 'Component', key: 'name' },
        { header: `Amount (${currencyCode})`, key: 'amount' },
      ], [
        { name: 'Cash Inflows from Operating Activities', amount: fs.cashFlow.operatingIn },
        { name: 'Cash Outflows from Operating Activities', amount: fs.cashFlow.operatingOut },
        { name: 'Net Cash from Operating Activities (A)', amount: fs.cashFlow.operatingNet },
        { name: 'Net Cash from Investing Activities (B)', amount: fs.cashFlow.investingNet },
        { name: 'Net Cash from Financing Activities (C)', amount: fs.cashFlow.financingNet },
        { name: 'Net Change in Cash & Bank (A+B+C)', amount: fs.cashFlow.netChange },
      ]);
    } else {
      exportRowsToExcel(`Schedules_${financialYear}`, 'Schedules', [
        { header: 'Group', key: 'group' },
        { header: 'Nature', key: 'nature' },
        { header: 'Ledger', key: 'name' },
        { header: `Net Balance (${currencyCode})`, key: 'netBalance' },
      ], fs.tb.rows);
    }
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="Financial Statements"
        subtitle={`${activeCompany?.legalName || ''} · ${periodLabel} · Schedule III Presentation`}
        actions={
          <div className="flex flex-wrap items-center gap-2 no-print">
            <div className="flex items-center gap-1.5 text-[11.5px] text-slate-600">
              <span>From</span>
              <input
                type="date"
                value={customDateFrom}
                onChange={(e) => {
                  setCustomDateFrom(e.target.value);
                  setReportingMonth('CUSTOM');
                }}
                className="px-2 py-1 border border-slate-300 rounded font-mono text-[11.5px] bg-white"
              />
              <span>to</span>
              <input
                type="date"
                value={customDateTo}
                onChange={(e) => {
                  setCustomDateTo(e.target.value);
                  setReportingMonth('CUSTOM');
                }}
                className="px-2 py-1 border border-slate-300 rounded font-mono text-[11.5px] bg-white"
              />
            </div>
            <button type="button" onClick={() => window.print()} className={btnSecondary}>
              <Printer className="w-3.5 h-3.5" /> Print
            </button>
            <button type="button" onClick={handleExportExcel} className={btnSecondary}>
              Excel
            </button>
            <button type="button" onClick={handleExportPdf} className={btnPrimary}>
              <FileDown className="w-3.5 h-3.5" /> Export PDF
            </button>
          </div>
        }
      />

      <div className="flex items-center gap-1 overflow-x-auto pb-1 border-b border-slate-200 no-print">
        {SUBTABS.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => navigate('statements', t.key)}
            className={`px-3 py-2 text-[12.5px] font-medium whitespace-nowrap shrink-0 border-b-2 ${
              activeSubtab === t.key ? 'border-[#0B5D6B] text-[#0B5D6B]' : 'border-transparent text-slate-600'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {activeSubtab === 'balance-sheet' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between text-[12.5px]">
            <span className="text-slate-600">Accounting Equation Check: Assets = Equity + Liabilities</span>
            <StatusText status={fs.isBalanced ? 'BALANCED' : `UNBALANCED (DIFF: ${formatINR(fs.bsDiff)})`} />
          </div>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <SectionCard title="Equity & Liabilities" noPad>
              <table className="w-full text-[12.5px]">
                <tbody className="divide-y divide-slate-100">
                  <tr className="bg-slate-50 font-semibold text-slate-600"><td colSpan={2} className="px-4 py-2">Shareholders' / Owner's Funds</td></tr>
                  {fs.equityRows.map((r) => (
                    <tr key={r.ledgerId}><td className="px-4 py-2">{r.name}</td><td className="px-4 py-2 text-right font-mono tabular-nums">{formatINR(r.netBalance)}</td></tr>
                  ))}
                  <tr><td className="px-4 py-2">Current Period Net Profit / (Loss)</td><td className="px-4 py-2 text-right font-mono tabular-nums">{formatINR(fs.netProfit)}</td></tr>
                  <tr className="bg-slate-50 font-semibold text-slate-600"><td colSpan={2} className="px-4 py-2">Liabilities</td></tr>
                  {fs.liabilityRows.map((r) => (
                    <tr key={r.ledgerId}><td className="px-4 py-2">{r.name}</td><td className="px-4 py-2 text-right font-mono tabular-nums">{formatINR(r.netBalance)}</td></tr>
                  ))}
                  <tr className="bg-slate-100 font-bold border-t-2 border-slate-300">
                    <td className="px-4 py-2.5">TOTAL EQUITY &amp; LIABILITIES</td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums">{formatINR(fs.totalLiabilitiesAndEquity)}</td>
                  </tr>
                </tbody>
              </table>
            </SectionCard>

            <SectionCard title="Assets" noPad>
              <table className="w-full text-[12.5px]">
                <tbody className="divide-y divide-slate-100">
                  <tr className="bg-slate-50 font-semibold text-slate-600"><td colSpan={2} className="px-4 py-2">Application of Funds / Assets</td></tr>
                  {fs.assetRows.map((r) => (
                    <tr key={r.ledgerId}><td className="px-4 py-2">{r.name}</td><td className="px-4 py-2 text-right font-mono tabular-nums">{formatINR(r.netBalance)}</td></tr>
                  ))}
                  <tr className="bg-slate-100 font-bold border-t-2 border-slate-300">
                    <td className="px-4 py-2.5">TOTAL ASSETS</td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums">{formatINR(fs.totalAssets)}</td>
                  </tr>
                </tbody>
              </table>
            </SectionCard>
          </div>
        </div>
      )}

      {activeSubtab === 'pnl' && (
        <SectionCard title="Statement of Profit & Loss" meta={`FY ${financialYear}`} noPad>
          <table className="w-full text-[12.5px]">
            <tbody className="divide-y divide-slate-100">
              <tr className="bg-slate-50 font-semibold text-slate-600"><td colSpan={2} className="px-4 py-2">I. Revenue / Income</td></tr>
              {fs.incomeRows.map((r) => (
                <tr key={r.ledgerId}><td className="px-4 py-2">{r.name}</td><td className="px-4 py-2 text-right font-mono tabular-nums">{formatINR(r.netBalance)}</td></tr>
              ))}
              <tr className="font-semibold bg-slate-50/60"><td className="px-4 py-2">Total Revenue</td><td className="px-4 py-2 text-right font-mono tabular-nums">{formatINR(fs.totalRevenue)}</td></tr>
              <tr className="bg-slate-50 font-semibold text-slate-600"><td colSpan={2} className="px-4 py-2">II. Direct Costs / Purchases</td></tr>
              {fs.directExpenseRows.map((r) => (
                <tr key={r.ledgerId}><td className="px-4 py-2">{r.name}</td><td className="px-4 py-2 text-right font-mono tabular-nums">{formatINR(r.netBalance)}</td></tr>
              ))}
              <tr className="font-bold bg-emerald-50/60 text-emerald-900">
                <td className="px-4 py-2">Gross Profit</td>
                <td className="px-4 py-2 text-right font-mono tabular-nums">{formatINR(fs.grossProfit)}</td>
              </tr>
              <tr className="bg-slate-50 font-semibold text-slate-600"><td colSpan={2} className="px-4 py-2">III. Indirect Expenses</td></tr>
              {fs.indirectExpenseRows.map((r) => (
                <tr key={r.ledgerId}><td className="px-4 py-2">{r.name}</td><td className="px-4 py-2 text-right font-mono tabular-nums">{formatINR(r.netBalance)}</td></tr>
              ))}
              <tr className="bg-slate-100 font-bold text-[13.5px] border-t-2 border-slate-300">
                <td className="px-4 py-3">NET PROFIT / (LOSS)</td>
                <td className={`px-4 py-3 text-right font-mono tabular-nums ${fs.netProfit >= 0 ? 'text-emerald-700' : 'text-red-700'}`}>{formatINR(fs.netProfit)}</td>
              </tr>
            </tbody>
          </table>
        </SectionCard>
      )}

      {activeSubtab === 'cashflow' && (
        <SectionCard title="Cash Flow Statement (Direct Method Summary)">
          <div className="space-y-2.5 max-w-xl text-[13px]">
            <div className="flex justify-between py-2 border-b border-slate-100"><span>Cash Inflows from Operating Activities</span><span className="font-mono text-emerald-700">{formatINR(fs.cashFlow.operatingIn)}</span></div>
            <div className="flex justify-between py-2 border-b border-slate-100"><span>Cash Outflows from Operating Activities</span><span className="font-mono text-red-700">({formatINR(fs.cashFlow.operatingOut)})</span></div>
            <div className="flex justify-between py-2 border-b border-slate-200 font-semibold"><span>Net Cash from Operating Activities (A)</span><span className="font-mono">{formatINR(fs.cashFlow.operatingNet)}</span></div>
            <div className="flex justify-between py-2 border-b border-slate-100"><span>Net Cash from Investing Activities (B)</span><span className="font-mono">{formatINR(fs.cashFlow.investingNet)}</span></div>
            <div className="flex justify-between py-2 border-b border-slate-200"><span>Net Cash from Financing Activities (C)</span><span className="font-mono">{formatINR(fs.cashFlow.financingNet)}</span></div>
            <div className="flex justify-between py-2.5 font-bold text-[14px] text-[#0B5D6B]"><span>Net Change in Cash &amp; Bank (A+B+C)</span><span className="font-mono">{formatINR(fs.cashFlow.netChange)}</span></div>
          </div>
        </SectionCard>
      )}

      {activeSubtab === 'schedules' && (
        <SectionCard title="Account Group Schedules" noPad>
          <table className="w-full text-[12.5px]">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="px-4 py-2 text-left">Group</th>
                <th className="px-3 py-2 text-left">Nature</th>
                <th className="px-3 py-2 text-left">Ledger</th>
                <th className="px-4 py-2 text-right">Net Balance</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {fs.tb.rows.map((r) => (
                <tr key={r.ledgerId}>
                  <td className="px-4 py-2 text-slate-600">{r.group}</td>
                  <td className="px-3 py-2 text-slate-500">{r.nature}</td>
                  <td className="px-3 py-2 font-medium">{r.name}</td>
                  <td className="px-4 py-2 text-right font-mono tabular-nums">{formatINR(r.netBalance)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </SectionCard>
      )}

      {activeSubtab === 'ratios' && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <KpiTile label="Current Ratio" value={fs.ratios.currentRatio !== null ? `${fs.ratios.currentRatio}x` : 'N/A'} subtext="Current Assets / Liabilities" />
          <KpiTile label="Gross Profit Margin" value={`${fs.ratios.grossMargin}%`} tone={fs.ratios.grossMargin >= 0 ? 'positive' : 'negative'} />
          <KpiTile label="Net Profit Margin" value={`${fs.ratios.netMargin}%`} tone={fs.ratios.netMargin >= 0 ? 'positive' : 'negative'} />
          <KpiTile label="Debt-to-Equity" value={fs.ratios.debtToEquity !== null ? `${fs.ratios.debtToEquity}x` : 'N/A'} />
          <KpiTile label="Working Capital" value={formatINR(fs.workingCapital)} tone="accent" />
          <KpiTile label="Cash & Bank Liquidity" value={formatINR(fs.cashBalance + fs.bankBalance)} />
        </div>
      )}
    </div>
  );
}
