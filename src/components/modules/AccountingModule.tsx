import React, { useMemo, useState } from 'react';
import { deleteDoc, doc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { Download, FileDown, Pencil, Plus, Trash2, X } from 'lucide-react';
import { LedgerNature, VoucherType, type Ledger, type Voucher, type VoucherLine } from '../../types/erp.ts';
import { useErp } from '../../contexts/ErpContext.tsx';
import { db } from '../../lib/firebase.ts';
import {
  computeFinancialStatements,
  computeLedgerStatement,
  computeTrialBalance,
} from '../../lib/accounting.ts';
import {
  exportAccountingLedgerPdf,
  exportFinancialStatementPdf,
  exportRowsToCsv,
  exportRowsToExcel,
  type TableExportColumn,
} from '../../lib/exportUtils.ts';
import {
  formatDateDDMMMYYYY,
  formatINR,
  formatPeriodLabel,
  isDateInPeriod,
  round2,
  todayISO,
} from '../../lib/format.ts';
import {
  deleteVoucherWithAudit,
  logAudit,
  postVoucher,
  updateVoucherWithAudit,
} from '../../lib/postingEngine.ts';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  btnPrimary,
  btnSecondary,
  ConfirmModal,
  inputCls,
  KpiTile,
  labelCls,
  PageHeader,
  SectionCard,
  StatusText,
} from '../ui/ErpPrimitives.tsx';
import { DocRefLink, PartyLink } from '../ui/EntityLinks.tsx';

const SUBTABS = [
  { key: 'overview', label: 'Overview' },
  { key: 'coa', label: 'Chart of Accounts' },
  { key: 'ledger', label: 'General Ledger' },
  { key: 'journals', label: 'Journal Entries' },
  { key: 'cashbook', label: 'Cash Book' },
  { key: 'bankbook', label: 'Bank Book' },
  { key: 'trialbalance', label: 'Trial Balance' },
  { key: 'daybook', label: 'Day Book' },
  { key: 'reports', label: 'Reports' },
];

type AccountingReportKind =
  | 'group_summary'
  | 'nature_summary'
  | 'voucher_summary'
  | 'income_expense'
  | 'cash_bank'
  | 'audit_exceptions';

const NATURE_COLORS: Record<string, string> = {
  ASSET: '#0B5D6B',
  LIABILITY: '#B45309',
  EQUITY: '#1E3A5F',
  INCOME: '#15803D',
  EXPENSE: '#DC2626',
};

export function AccountingModule() {
  const { activeCompany, activeSubtab, data, financialYear, reportingMonth, customDateFrom, customDateTo, currencySymbol, user, navigate, refreshData, notify, can } = useErp();
  const curSymTrim = (currencySymbol || '₹').trim();
  const periodLabel = formatPeriodLabel(financialYear, reportingMonth, customDateFrom, customDateTo);

  const [selectedLedgerId, setSelectedLedgerId] = useState('ldg_1010');
  const [reportKind, setReportKind] = useState<AccountingReportKind>('group_summary');
  const [dayBookTypeFilter, setDayBookTypeFilter] = useState<string>('ALL');
  // Add / Edit / Delete Ledger state
  const [editingLedgerId, setEditingLedgerId] = useState<string | null>(null);
  const [lCode, setLCode] = useState('');
  const [lName, setLName] = useState('');
  const [lGroup, setLGroup] = useState('Indirect Expenses');
  const [lNature, setLNature] = useState<LedgerNature>(LedgerNature.EXPENSE);
  const [lOpening, setLOpening] = useState(0);
  const [lSide, setLSide] = useState<'DR' | 'CR'>('DR');
  const [lStatus, setLStatus] = useState<'ACTIVE' | 'INACTIVE'>('ACTIVE');
  const [deleteLedgerTarget, setDeleteLedgerTarget] = useState<Ledger | null>(null);

  // Journal Voucher builder (create & edit)
  const [editingVoucherId, setEditingVoucherId] = useState<string | null>(null);
  const [editingVoucherPrevNo, setEditingVoucherPrevNo] = useState('');
  const [vNumber, setVNumber] = useState('');
  const [vType, setVType] = useState<VoucherType>(VoucherType.JOURNAL);
  const [vDate, setVDate] = useState(todayISO());
  const [vNarration, setVNarration] = useState('');
  const [vPartyId, setVPartyId] = useState('');
  const [vPartyName, setVPartyName] = useState('');
  const [vLines, setVLines] = useState<{ ledgerId: string; debit: number; credit: number }[]>([
    { ledgerId: 'ldg_5106', debit: 0, credit: 0 },
    { ledgerId: 'ldg_1010', debit: 0, credit: 0 },
  ]);
  const [deleteVoucherTarget, setDeleteVoucherTarget] = useState<Voucher | null>(null);

  const tb = useMemo(
    () => computeTrialBalance(data.ledgers, data.vouchers, financialYear, reportingMonth),
    [data.ledgers, data.vouchers, financialYear, reportingMonth, customDateFrom, customDateTo]
  );

  const fs = useMemo(
    () => computeFinancialStatements(data, financialYear, reportingMonth),
    [data, financialYear, reportingMonth, customDateFrom, customDateTo]
  );

  const cashLedger = data.ledgers.find((l) => l.isCash) || data.ledgers[0];
  const bankLedger = data.ledgers.find((l) => l.isBank) || data.ledgers[0];
  const activeLedger =
    activeSubtab === 'cashbook'
      ? cashLedger
      : activeSubtab === 'bankbook'
        ? bankLedger
        : data.ledgers.find((l) => l.id === selectedLedgerId) || data.ledgers[0];

  const ledgerStmt = useMemo(
    () =>
      activeLedger
        ? computeLedgerStatement(activeLedger, data.vouchers, financialYear, reportingMonth)
        : null,
    [activeLedger, data.vouchers, financialYear, reportingMonth, customDateFrom, customDateTo]
  );

  const dayBookVouchers = useMemo(
    () =>
      data.vouchers
        .filter((v) => isDateInPeriod(v.voucherDate, financialYear, reportingMonth))
        .sort((a, b) => b.voucherDate.localeCompare(a.voucherDate)),
    [data.vouchers, financialYear, reportingMonth, customDateFrom, customDateTo]
  );

  const filteredDayBook = useMemo(
    () =>
      dayBookTypeFilter === 'ALL'
        ? dayBookVouchers
        : dayBookVouchers.filter((v) => v.voucherType === dayBookTypeFilter),
    [dayBookVouchers, dayBookTypeFilter]
  );

  // Analytical Rollups for Accounting Reports tab (distinct from Day Book)
  const groupSummaryRows = useMemo(() => {
    const map = new Map<
      string,
      {
        group: string;
        nature: LedgerNature;
        ledgerCount: number;
        openingDr: number;
        openingCr: number;
        periodDr: number;
        periodCr: number;
        closingDr: number;
        closingCr: number;
        netClosing: number;
      }
    >();
    tb.rows.forEach((r) => {
      const existing = map.get(r.group) || {
        group: r.group,
        nature: r.nature,
        ledgerCount: 0,
        openingDr: 0,
        openingCr: 0,
        periodDr: 0,
        periodCr: 0,
        closingDr: 0,
        closingCr: 0,
        netClosing: 0,
      };
      existing.ledgerCount += 1;
      existing.openingDr = round2(existing.openingDr + r.openingDr);
      existing.openingCr = round2(existing.openingCr + r.openingCr);
      existing.periodDr = round2(existing.periodDr + r.periodDr);
      existing.periodCr = round2(existing.periodCr + r.periodCr);
      existing.closingDr = round2(existing.closingDr + r.closingDr);
      existing.closingCr = round2(existing.closingCr + r.closingCr);
      existing.netClosing = round2(existing.netClosing + r.netBalance);
      map.set(r.group, existing);
    });
    return Array.from(map.values()).sort(
      (a, b) => a.nature.localeCompare(b.nature) || b.netClosing - a.netClosing
    );
  }, [tb.rows]);

  const natureSummaryRows = useMemo(() => {
    const order = [
      LedgerNature.ASSET,
      LedgerNature.LIABILITY,
      LedgerNature.EQUITY,
      LedgerNature.INCOME,
      LedgerNature.EXPENSE,
    ];
    const map = new Map<
      LedgerNature,
      {
        nature: LedgerNature;
        ledgerCount: number;
        periodDr: number;
        periodCr: number;
        closingDr: number;
        closingCr: number;
        netBalance: number;
      }
    >();
    order.forEach((n) =>
      map.set(n, {
        nature: n,
        ledgerCount: 0,
        periodDr: 0,
        periodCr: 0,
        closingDr: 0,
        closingCr: 0,
        netBalance: 0,
      })
    );
    tb.rows.forEach((r) => {
      const entry = map.get(r.nature);
      if (!entry) return;
      entry.ledgerCount += 1;
      entry.periodDr = round2(entry.periodDr + r.periodDr);
      entry.periodCr = round2(entry.periodCr + r.periodCr);
      entry.closingDr = round2(entry.closingDr + r.closingDr);
      entry.closingCr = round2(entry.closingCr + r.closingCr);
      entry.netBalance = round2(entry.netBalance + r.netBalance);
    });
    const arr = Array.from(map.values());
    const grandAbs = arr.reduce((s, x) => s + Math.abs(x.netBalance), 0) || 1;
    return arr.map((x) => ({
      ...x,
      sharePct: round2((Math.abs(x.netBalance) / grandAbs) * 100),
    }));
  }, [tb.rows]);

  const voucherSummaryRows = useMemo(() => {
    const map = new Map<
      string,
      { voucherType: string; count: number; totalDebit: number; totalCredit: number; avgValue: number }
    >();
    dayBookVouchers.forEach((v) => {
      const k = v.voucherType;
      const cur = map.get(k) || { voucherType: k, count: 0, totalDebit: 0, totalCredit: 0, avgValue: 0 };
      cur.count += 1;
      cur.totalDebit = round2(cur.totalDebit + v.totalDebit);
      cur.totalCredit = round2(cur.totalCredit + v.totalCredit);
      map.set(k, cur);
    });
    const totalVol = Array.from(map.values()).reduce((s, x) => s + x.totalDebit, 0) || 1;
    return Array.from(map.values())
      .map((x) => ({
        ...x,
        avgValue: x.count > 0 ? round2(x.totalDebit / x.count) : 0,
        sharePct: round2((x.totalDebit / totalVol) * 100),
      }))
      .sort((a, b) => b.totalDebit - a.totalDebit);
  }, [dayBookVouchers]);

  const incomeExpenseRows = useMemo(() => {
    const rows = tb.rows.filter(
      (r) => (r.nature === LedgerNature.INCOME || r.nature === LedgerNature.EXPENSE) && (Math.abs(r.netBalance) > 0.01 || r.periodDr > 0 || r.periodCr > 0)
    );
    const totalInc = rows
      .filter((r) => r.nature === LedgerNature.INCOME)
      .reduce((s, r) => s + Math.max(0, r.netBalance), 0) || 1;
    const totalExp = rows
      .filter((r) => r.nature === LedgerNature.EXPENSE)
      .reduce((s, r) => s + Math.max(0, r.netBalance), 0) || 1;
    return rows
      .map((r) => ({
        code: r.code,
        name: r.name,
        group: r.group,
        nature: r.nature,
        periodDr: r.periodDr,
        periodCr: r.periodCr,
        netAmount: round2(r.netBalance),
        pctOfGroup: round2(
          (Math.abs(r.netBalance) / (r.nature === LedgerNature.INCOME ? totalInc : totalExp)) * 100
        ),
      }))
      .sort((a, b) => a.nature.localeCompare(b.nature) || Math.abs(b.netAmount) - Math.abs(a.netAmount));
  }, [tb.rows]);

  const cashBankRows = useMemo(() => {
    return data.ledgers
      .filter((l) => l.isCash || l.isBank)
      .map((l) => {
        const stmt = computeLedgerStatement(l, data.vouchers, financialYear, reportingMonth);
        return {
          code: l.code,
          name: l.name,
          accountType: l.isCash ? 'Cash' : 'Bank',
          openingLabel: `${formatINR(stmt.openingAbs, false)} ${stmt.openingSide}`,
          inflows: stmt.totalDebit,
          outflows: stmt.totalCredit,
          netChange: round2(stmt.totalDebit - stmt.totalCredit),
          closingLabel: `${formatINR(stmt.closingAbs, false)} ${stmt.closingSide}`,
          closingAbs: stmt.closingAbs,
          closingSide: stmt.closingSide,
        };
      });
  }, [data.ledgers, data.vouchers, financialYear, reportingMonth, customDateFrom, customDateTo]);

  const auditExceptionRows = useMemo(() => {
    const out: {
      id: string;
      voucherNumber: string;
      voucherDate: string;
      voucherType: string;
      totalDebit: number;
      totalCredit: number;
      difference: number;
      issue: string;
    }[] = [];
    dayBookVouchers.forEach((v) => {
      const diff = round2(v.totalDebit - v.totalCredit);
      const issues: string[] = [];
      if (Math.abs(diff) > 0.02) issues.push(`Unbalanced (Diff ${formatINR(Math.abs(diff))})`);
      if (v.totalDebit === 0 && v.totalCredit === 0) issues.push('Zero-value entry');
      if (!v.narration || !v.narration.trim()) issues.push('Missing narration');
      if (issues.length > 0) {
        out.push({
          id: v.id,
          voucherNumber: v.voucherNumber,
          voucherDate: v.voucherDate,
          voucherType: v.voucherType,
          totalDebit: v.totalDebit,
          totalCredit: v.totalCredit,
          difference: diff,
          issue: issues.join(' · '),
        });
      }
    });
    return out;
  }, [dayBookVouchers]);

  const topExpenseChart = useMemo(
    () =>
      incomeExpenseRows
        .filter((r) => r.nature === LedgerNature.EXPENSE && r.netAmount > 0)
        .sort((a, b) => b.netAmount - a.netAmount)
        .slice(0, 6)
        .map((r) => ({
          name: r.name.length > 18 ? `${r.name.slice(0, 17)}…` : r.name,
          Amount: r.netAmount,
        })),
    [incomeExpenseRows]
  );

  const natureChart = useMemo(
    () =>
      natureSummaryRows
        .filter((r) => Math.abs(r.netBalance) > 0)
        .map((r) => ({
          name: r.nature,
          value: round2(Math.abs(r.netBalance)),
        })),
    [natureSummaryRows]
  );

  const totalDr = round2(vLines.reduce((s, l) => s + Number(l.debit || 0), 0));
  const totalCr = round2(vLines.reduce((s, l) => s + Number(l.credit || 0), 0));
  const isBalanced = totalDr > 0 && Math.abs(totalDr - totalCr) < 0.02;

  const resetLedgerForm = () => {
    setEditingLedgerId(null);
    setLCode('');
    setLName('');
    setLGroup('Indirect Expenses');
    setLNature(LedgerNature.EXPENSE);
    setLOpening(0);
    setLSide('DR');
    setLStatus('ACTIVE');
  };

  const startEditLedger = (l: Ledger) => {
    setEditingLedgerId(l.id);
    setLCode(l.code);
    setLName(l.name);
    setLGroup(l.group);
    setLNature(l.nature);
    setLOpening(Number(l.openingBalance || 0));
    setLSide(l.balanceType);
    setLStatus(l.status === 'INACTIVE' ? 'INACTIVE' : 'ACTIVE');
  };

  const handleSaveLedger = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeCompany || !user || !lCode.trim() || !lName.trim()) return;
    try {
      const code = lCode.trim();
      const name = lName.trim();
      const group = lGroup.trim() || 'Indirect Expenses';
      const opening = round2(Number(lOpening || 0));
      if (editingLedgerId) {
        await updateDoc(doc(db, 'companies', activeCompany.id, 'ledgers', editingLedgerId), {
          code,
          name,
          group,
          nature: lNature,
          openingBalance: opening,
          balanceType: lSide,
          status: lStatus,
          updatedAt: serverTimestamp(),
        });
        await logAudit(
          activeCompany.id,
          financialYear,
          'Accounting',
          'LEDGER_UPDATED',
          editingLedgerId,
          `Updated ledger ${code} — ${name} (${group}, ${lNature}, Opening: ${opening.toFixed(2)} ${lSide}, Status: ${lStatus}).`,
          user.uid,
          user.email || ''
        );
        notify('success', `Updated ledger "${name}".`);
      } else {
        const ledgerId = `ldg_${code}`;
        await setDoc(doc(db, 'companies', activeCompany.id, 'ledgers', ledgerId), {
          companyId: activeCompany.id,
          code,
          name,
          group,
          nature: lNature,
          openingBalance: opening,
          balanceType: lSide,
          isSystem: false,
          status: 'ACTIVE',
          createdBy: user.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        await logAudit(
          activeCompany.id,
          financialYear,
          'Accounting',
          'LEDGER_CREATED',
          ledgerId,
          `Created ledger ${code} — ${name} (${group}, ${lNature}, Opening: ${opening.toFixed(2)} ${lSide}).`,
          user.uid,
          user.email || ''
        );
        notify('success', `Created ledger "${name}".`);
      }
      resetLedgerForm();
      await refreshData();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to save ledger.');
    }
  };

  const handleDeleteLedger = async () => {
    if (!activeCompany || !user || !deleteLedgerTarget) return;
    const target = deleteLedgerTarget;
    if (target.isSystem) {
      notify('error', `"${target.name}" is a system control ledger and cannot be deleted.`);
      setDeleteLedgerTarget(null);
      return;
    }
    const usedCount = data.vouchers.filter((v) => v.lines.some((ln) => ln.ledgerId === target.id)).length;
    if (usedCount > 0) {
      notify(
        'error',
        `Cannot delete "${target.name}" because it is used in ${usedCount} posted voucher(s). Edit or delete those vouchers first.`
      );
      setDeleteLedgerTarget(null);
      return;
    }
    try {
      await deleteDoc(doc(db, 'companies', activeCompany.id, 'ledgers', target.id));
      await logAudit(
        activeCompany.id,
        financialYear,
        'Accounting',
        'LEDGER_DELETED',
        target.id,
        `Deleted ledger ${target.code} — ${target.name} (${target.group}, ${target.nature}).`,
        user.uid,
        user.email || ''
      );
      if (editingLedgerId === target.id) resetLedgerForm();
      setDeleteLedgerTarget(null);
      await refreshData();
      notify('success', `Deleted ledger "${target.name}".`);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to delete ledger.');
    }
  };

  const resetVoucherForm = () => {
    setEditingVoucherId(null);
    setEditingVoucherPrevNo('');
    setVNumber('');
    setVType(VoucherType.JOURNAL);
    setVDate(todayISO());
    setVNarration('');
    setVPartyId('');
    setVPartyName('');
    setVLines([
      { ledgerId: 'ldg_5106', debit: 0, credit: 0 },
      { ledgerId: 'ldg_1010', debit: 0, credit: 0 },
    ]);
  };

  const startEditVoucher = (v: Voucher) => {
    setEditingVoucherId(v.id);
    setEditingVoucherPrevNo(v.voucherNumber);
    setVNumber(v.voucherNumber);
    setVType(v.voucherType);
    setVDate(v.voucherDate);
    setVNarration(v.narration || '');
    setVPartyId(v.partyId || '');
    setVPartyName(v.partyName || '');
    setVLines(
      v.lines.length >= 2
        ? v.lines.map((l) => ({
            ledgerId: l.ledgerId,
            debit: Number(l.debit || 0),
            credit: Number(l.credit || 0),
          }))
        : [
            ...v.lines.map((l) => ({
              ledgerId: l.ledgerId,
              debit: Number(l.debit || 0),
              credit: Number(l.credit || 0),
            })),
            { ledgerId: data.ledgers[0]?.id || '', debit: 0, credit: 0 },
          ]
    );
    navigate('accounting', 'journals');
  };

  const handlePostJournal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeCompany || !user) return;
    if (!isBalanced) {
      notify('error', `Entry is out of balance. Debit (${formatINR(totalDr)}) must equal Credit (${formatINR(totalCr)}).`);
      return;
    }
    const builtLines: VoucherLine[] = vLines
      .filter((l) => l.debit > 0 || l.credit > 0)
      .map((l) => ({
        ledgerId: l.ledgerId,
        ledgerName: data.ledgers.find((x) => x.id === l.ledgerId)?.name || l.ledgerId,
        debit: round2(l.debit),
        credit: round2(l.credit),
      }));
    const finalVoucherNo =
      vNumber.trim() ||
      `${vType.slice(0, 3)}/${financialYear.slice(2, 4)}-${financialYear.slice(5, 7)}/${String(data.vouchers.length + 1).padStart(3, '0')}`;
    try {
      if (editingVoucherId) {
        await updateVoucherWithAudit(
          activeCompany.id,
          financialYear,
          editingVoucherId,
          editingVoucherPrevNo || finalVoucherNo,
          {
            voucherNumber: finalVoucherNo,
            voucherType: vType,
            voucherDate: vDate,
            narration: vNarration.trim() || `${vType} entry`,
            lines: builtLines,
            totalDebit: totalDr,
            totalCredit: totalCr,
            partyId: vPartyId || undefined,
            partyName: vPartyName || undefined,
          },
          user.uid,
          user.email || ''
        );
        resetVoucherForm();
        await refreshData();
        notify('success', `Updated voucher ${finalVoucherNo} (${formatINR(totalDr)}).`);
      } else {
        await postVoucher(
          activeCompany.id,
          {
            financialYear,
            voucherType: vType,
            voucherNumber: finalVoucherNo,
            voucherDate: vDate,
            narration: vNarration.trim() || `${vType} entry`,
            lines: builtLines,
            totalDebit: totalDr,
            totalCredit: totalCr,
            status: 'POSTED',
          },
          user.uid,
          user.email || ''
        );
        resetVoucherForm();
        await refreshData();
        notify('success', `Posted balanced ${vType} voucher ${finalVoucherNo} (${formatINR(totalDr)}).`);
      }
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to save voucher.');
    }
  };

  const handleDeleteVoucher = async () => {
    if (!activeCompany || !user || !deleteVoucherTarget) return;
    const target = deleteVoucherTarget;
    try {
      await deleteVoucherWithAudit(activeCompany.id, financialYear, target, user.uid, user.email || '');
      if (editingVoucherId === target.id) resetVoucherForm();
      setDeleteVoucherTarget(null);
      await refreshData();
      notify('success', `Deleted voucher ${target.voucherNumber}.`);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to delete voucher.');
    }
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="Accounting & Ledgers"
        subtitle={`Double-Entry Books · ${periodLabel} · Trial Balance ${tb.isBalanced ? 'Balanced' : `Diff: ${formatINR(tb.difference)}`}`}
        actions={
          <button type="button" onClick={() => { resetVoucherForm(); navigate('accounting', 'journals'); }} className={btnPrimary}>
            <Plus className="w-3.5 h-3.5" />
            New Journal Voucher
          </button>
        }
      />

      <div className="flex items-center gap-1 overflow-x-auto pb-1 border-b border-slate-200">
        {SUBTABS.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => navigate('accounting', t.key)}
            className={`px-3 py-2 text-[12.5px] font-medium whitespace-nowrap shrink-0 border-b-2 ${
              activeSubtab === t.key ? 'border-[#0B5D6B] text-[#0B5D6B]' : 'border-transparent text-slate-600'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {activeSubtab === 'overview' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <KpiTile label="Total Ledgers" value={String(data.ledgers.length)} />
            <KpiTile label="Posted Vouchers" value={String(dayBookVouchers.length)} />
            <KpiTile label="Trial Balance Dr Total" value={formatINR(tb.totalClosingDr)} tone="accent" />
            <KpiTile label="Trial Balance Status" value={tb.isBalanced ? 'BALANCED' : 'UNBALANCED'} subtext={`Diff: ${formatINR(tb.difference)}`} tone={tb.isBalanced ? 'positive' : 'negative'} />
          </div>
          <SectionCard title="Vouchers Posted by Type" meta={`FY ${financialYear} · Click Day Book to preview & download any voucher PDF`}>
            <div className="h-[230px]">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={Object.entries(
                    dayBookVouchers.reduce<Record<string, number>>((acc, v) => {
                      const k = v.voucherType.replace(/_/g, ' ');
                      acc[k] = round2((acc[k] || 0) + v.totalDebit);
                      return acc;
                    }, {})
                  ).map(([type, Amount]) => ({ type, Amount }))}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                  <XAxis dataKey="type" tick={{ fontSize: 10.5, fill: '#526275' }} />
                  <YAxis tick={{ fontSize: 10.5, fill: '#526275' }} width={64} />
                  <Tooltip formatter={(val: unknown) => formatINR(Number(val))} />
                  <Bar dataKey="Amount" fill="#0B5D6B" radius={[3, 3, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </SectionCard>
        </div>
      )}

      {activeSubtab === 'coa' && (
        <div className="space-y-4">
          {can('accounting', 'create') && (
            <SectionCard
              title={editingLedgerId ? `Edit Ledger Account — ${lName}` : 'Create Ledger Account'}
              actions={
                editingLedgerId ? (
                  <button type="button" onClick={resetLedgerForm} className={btnSecondary}>
                    <X className="w-3.5 h-3.5" /> Cancel Edit
                  </button>
                ) : undefined
              }
            >
              <form onSubmit={handleSaveLedger} className="grid grid-cols-2 md:grid-cols-8 gap-3">
                <div><label className={labelCls}>Code *</label><input className={`${inputCls} font-mono`} value={lCode} onChange={(e) => setLCode(e.target.value)} placeholder="5201" required /></div>
                <div className="col-span-2"><label className={labelCls}>Ledger Name *</label><input className={inputCls} value={lName} onChange={(e) => setLName(e.target.value)} required /></div>
                <div><label className={labelCls}>Group</label><input className={inputCls} value={lGroup} onChange={(e) => setLGroup(e.target.value)} /></div>
                <div>
                  <label className={labelCls}>Nature</label>
                  <select className={inputCls} value={lNature} onChange={(e) => setLNature(e.target.value as LedgerNature)}>
                    {Object.values(LedgerNature).map((n) => <option key={n} value={n}>{n}</option>)}
                  </select>
                </div>
                <div><label className={labelCls}>Opening Bal.</label><input type="number" min="0" step="0.01" className={`${inputCls} font-mono text-right`} value={lOpening} onChange={(e) => setLOpening(Number(e.target.value))} /></div>
                <div>
                  <label className={labelCls}>Dr / Cr</label>
                  <select className={inputCls} value={lSide} onChange={(e) => setLSide(e.target.value as 'DR' | 'CR')}>
                    <option value="DR">DR</option>
                    <option value="CR">CR</option>
                  </select>
                </div>
                <div className="flex items-end gap-2">
                  {editingLedgerId && (
                    <select className={`${inputCls} w-24`} value={lStatus} onChange={(e) => setLStatus(e.target.value as 'ACTIVE' | 'INACTIVE')}>
                      <option value="ACTIVE">Active</option>
                      <option value="INACTIVE">Inactive</option>
                    </select>
                  )}
                  <button type="submit" className={btnPrimary}>{editingLedgerId ? 'Save' : 'Add Ledger'}</button>
                </div>
              </form>
            </SectionCard>
          )}
          <SectionCard
            title="Chart of Accounts"
            meta={`${data.ledgers.length} ledgers · System control accounts cannot be deleted`}
            actions={
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() =>
                    exportRowsToExcel(
                      `Chart_of_Accounts_${financialYear}`,
                      'COA',
                      [
                        { header: 'Code', key: 'code' },
                        { header: 'Ledger Name', key: 'name' },
                        { header: 'Group', key: 'group' },
                        { header: 'Nature', key: 'nature' },
                        { header: 'Status', key: 'status' },
                        { header: 'Opening Balance', key: 'openingBalance' },
                        { header: 'Dr/Cr', key: 'balanceType' },
                      ],
                      [...data.ledgers].sort((a, b) => a.code.localeCompare(b.code))
                    )
                  }
                  className={btnSecondary}
                >
                  <Download className="w-3.5 h-3.5" /> Excel
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const sorted = [...data.ledgers].sort((a, b) => a.code.localeCompare(b.code));
                    exportFinancialStatementPdf(
                      activeCompany,
                      {
                        kind: 'SCHEDULES',
                        title: 'Chart of Accounts',
                        subtitle: `Master Ledger Directory  ·  ${periodLabel}`,
                        periodLabel,
                        financialYear,
                        columns: [
                          { header: 'Code', key: 'code' },
                          { header: 'Ledger Account', key: 'name' },
                          { header: 'Group', key: 'group' },
                          { header: 'Nature', key: 'nature' },
                          { header: 'Status', key: 'status' },
                          { header: 'Opening Bal.', key: 'openingBal', align: 'right' },
                        ],
                        rows: sorted.map((l) => ({
                          code: l.code,
                          name: l.isSystem ? `${l.name} (System)` : l.name,
                          group: l.group,
                          nature: l.nature,
                          status: l.status || 'ACTIVE',
                          openingBal: `${formatINR(l.openingBalance, false)} ${l.balanceType}`,
                        })),
                        summaryPairs: [
                          ['Total Ledgers', String(sorted.length), 'primary'],
                          ['Asset Accounts', String(sorted.filter((l) => l.nature === LedgerNature.ASSET).length), 'default'],
                          ['Income Accounts', String(sorted.filter((l) => l.nature === LedgerNature.INCOME).length), 'positive'],
                          ['Expense Accounts', String(sorted.filter((l) => l.nature === LedgerNature.EXPENSE).length), 'default'],
                        ],
                      },
                      `Chart_of_Accounts_${financialYear}`
                    ).catch((err) => {
                      notify('error', err instanceof Error ? err.message : 'Failed to generate Chart of Accounts PDF.');
                    });
                  }}
                  className={btnPrimary}
                >
                  <FileDown className="w-3.5 h-3.5" /> PDF
                </button>
              </div>
            }
            noPad
          >
            <div className="overflow-x-auto">
              <table className="w-full text-[12.5px]">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="px-4 py-2 text-left font-medium">Code</th>
                    <th className="px-3 py-2 text-left font-medium">Ledger Name</th>
                    <th className="px-3 py-2 text-left font-medium">Group</th>
                    <th className="px-3 py-2 text-left font-medium">Nature</th>
                    <th className="px-3 py-2 text-left font-medium">Status</th>
                    <th className="px-3 py-2 text-right font-medium">Opening Balance</th>
                    <th className="px-4 py-2 text-right font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {[...data.ledgers].sort((a, b) => a.code.localeCompare(b.code)).map((l) => (
                    <tr key={l.id} className="hover:bg-slate-50">
                      <td className="px-4 py-2 font-mono">{l.code}</td>
                      <td className="px-3 py-2 font-medium">
                        {l.name}
                        {l.isSystem && <span className="ml-1.5 text-[10.5px] text-slate-400 font-normal">(System)</span>}
                      </td>
                      <td className="px-3 py-2 text-slate-600">{l.group}</td>
                      <td className="px-3 py-2 text-slate-600">{l.nature}</td>
                      <td className="px-3 py-2"><StatusText status={l.status || 'ACTIVE'} /></td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums">{formatINR(l.openingBalance)} {l.balanceType}</td>
                      <td className="px-4 py-2 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => startEditLedger(l)}
                            title="Edit ledger"
                            className="p-1.5 rounded text-slate-500 hover:text-[#0B5D6B] hover:bg-slate-100"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          {!l.isSystem && (
                            <button
                              type="button"
                              onClick={() => setDeleteLedgerTarget(l)}
                              title="Delete ledger"
                              className="p-1.5 rounded text-slate-500 hover:text-red-600 hover:bg-red-50"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </SectionCard>
        </div>
      )}

      {(activeSubtab === 'ledger' || activeSubtab === 'cashbook' || activeSubtab === 'bankbook') && (
        <SectionCard
          title={activeSubtab === 'cashbook' ? 'Cash Book' : activeSubtab === 'bankbook' ? 'Bank Book' : `General Ledger — ${activeLedger?.name || ''}`}
          actions={
            <div className="flex flex-wrap items-center gap-1.5">
              {activeSubtab === 'ledger' && (
                <select className="px-3 py-1.5 text-[12.5px] border border-slate-300 rounded-md bg-white" value={activeLedger?.id || ''} onChange={(e) => setSelectedLedgerId(e.target.value)}>
                  {data.ledgers.map((l) => <option key={l.id} value={l.id}>{l.code} — {l.name}</option>)}
                </select>
              )}
              {activeLedger && ledgerStmt && (
                <>
                  <button
                    type="button"
                    onClick={() =>
                      exportRowsToExcel(
                        `${activeSubtab === 'cashbook' ? 'Cash_Book' : activeSubtab === 'bankbook' ? 'Bank_Book' : `Ledger_${activeLedger.code}`}_${financialYear}`,
                        activeSubtab === 'cashbook' ? 'CashBook' : activeSubtab === 'bankbook' ? 'BankBook' : 'Ledger',
                        [
                          { header: 'Date', key: 'date' },
                          { header: 'Voucher No.', key: 'voucherNumber' },
                          { header: 'Type', key: 'voucherType' },
                          { header: 'Narration', key: 'narration' },
                          { header: 'Debit', key: 'debit' },
                          { header: 'Credit', key: 'credit' },
                          { header: 'Balance', key: 'bal' },
                        ],
                        ledgerStmt.entries.map((e) => ({
                          date: formatDateDDMMMYYYY(e.date),
                          voucherNumber: e.voucherNumber,
                          voucherType: e.voucherType,
                          narration: e.narration,
                          debit: e.debit,
                          credit: e.credit,
                          bal: `${formatINR(e.runningBalance, false)} ${e.runningSide}`,
                        }))
                      )
                    }
                    className={btnSecondary}
                  >
                    <Download className="w-3.5 h-3.5" /> Excel
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const bookLabel =
                        activeSubtab === 'cashbook'
                          ? 'Cash Book'
                          : activeSubtab === 'bankbook'
                            ? 'Bank Book'
                            : 'General Ledger';
                      exportAccountingLedgerPdf(
                        activeCompany,
                        {
                          bookLabel,
                          ledger: {
                            code: activeLedger.code,
                            name: activeLedger.name,
                            group: activeLedger.group,
                            nature: activeLedger.nature,
                            status: activeLedger.status,
                            isCash: activeLedger.isCash,
                            isBank: activeLedger.isBank,
                            isSystem: activeLedger.isSystem,
                          },
                          periodLabel,
                          financialYear,
                          openingSigned: ledgerStmt.openingSigned,
                          totalDebit: ledgerStmt.totalDebit,
                          totalCredit: ledgerStmt.totalCredit,
                          closingSigned: ledgerStmt.closingSigned,
                          entries: ledgerStmt.entries.map((e) => ({
                            date: e.date,
                            voucherNumber: e.voucherNumber,
                            voucherType: e.voucherType,
                            narration: e.narration,
                            debit: e.debit,
                            credit: e.credit,
                            runningBalance: e.runningBalance,
                            runningSide: e.runningSide,
                          })),
                        },
                        `${bookLabel.replace(/\s+/g, '_')}_${activeLedger.code}_${activeLedger.name.replace(/[^a-zA-Z0-9]/g, '_')}_${financialYear}`
                      ).catch((err) => {
                        notify('error', err instanceof Error ? err.message : 'Failed to generate ledger PDF.');
                      });
                    }}
                    className={btnPrimary}
                  >
                    <FileDown className="w-3.5 h-3.5" /> PDF Statement
                  </button>
                </>
              )}
            </div>
          }
          noPad
        >
          {ledgerStmt && (
            <div className="overflow-x-auto">
              <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap gap-6 text-[12px]">
                <span>Opening: <strong className="font-mono">{formatINR(ledgerStmt.openingAbs)} {ledgerStmt.openingSide}</strong></span>
                <span>Period Dr: <strong className="font-mono">{formatINR(ledgerStmt.totalDebit)}</strong></span>
                <span>Period Cr: <strong className="font-mono">{formatINR(ledgerStmt.totalCredit)}</strong></span>
                <span>Closing: <strong className="font-mono text-[#0B5D6B]">{formatINR(ledgerStmt.closingAbs)} {ledgerStmt.closingSide}</strong></span>
              </div>
              <table className="w-full text-[12.5px]">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="px-4 py-2 text-left font-medium">Date</th>
                    <th className="px-3 py-2 text-left font-medium">Voucher No.</th>
                    <th className="px-3 py-2 text-left font-medium">Type</th>
                    <th className="px-3 py-2 text-left font-medium">Narration</th>
                    <th className="px-3 py-2 text-right font-medium">Debit</th>
                    <th className="px-3 py-2 text-right font-medium">Credit</th>
                    <th className="px-3 py-2 text-right font-medium">Balance</th>
                    <th className="px-4 py-2 text-right font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {ledgerStmt.entries.map((e, i) => {
                    const backingVoucher = data.vouchers.find((v) => v.voucherNumber === e.voucherNumber);
                    return (
                      <tr key={i} className="hover:bg-slate-50">
                        <td className="px-4 py-2 font-mono whitespace-nowrap">{formatDateDDMMMYYYY(e.date)}</td>
                        <td className="px-3 py-2">
                          <DocRefLink label={e.voucherNumber} target={{ kind: 'AUTO', ref: e.voucherNumber }} />
                        </td>
                        <td className="px-3 py-2 text-slate-600">{e.voucherType}</td>
                        <td className="px-3 py-2 max-w-xs truncate">{e.narration}</td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums">{e.debit ? formatINR(e.debit) : '—'}</td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums">{e.credit ? formatINR(e.credit) : '—'}</td>
                        <td className="px-3 py-2 text-right font-mono font-medium tabular-nums">{formatINR(e.runningBalance)} {e.runningSide}</td>
                        <td className="px-4 py-2 text-right whitespace-nowrap">
                          {backingVoucher ? (
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => startEditVoucher(backingVoucher)}
                                title="Edit voucher"
                                className="p-1.5 rounded text-slate-500 hover:text-[#0B5D6B] hover:bg-slate-100"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setDeleteVoucherTarget(backingVoucher)}
                                title="Delete voucher"
                                className="p-1.5 rounded text-slate-500 hover:text-red-600 hover:bg-red-50"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          ) : (
                            '—'
                          )}
                        </td>
                      </tr>
                    );
                  })}
                  {ledgerStmt.entries.length === 0 && (
                    <tr><td colSpan={8} className="px-4 py-8 text-center text-slate-500">No entries posted to this ledger in the selected period.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          )}
        </SectionCard>
      )}

      {activeSubtab === 'journals' && (
        <SectionCard
          title={editingVoucherId ? `Edit Voucher — ${editingVoucherPrevNo}` : 'Post Journal / Contra / Manual Voucher'}
          meta="Double-entry invariant enforced: Total Debit must equal Total Credit · All changes are recorded in Audit Log"
          actions={
            editingVoucherId ? (
              <button type="button" onClick={resetVoucherForm} className={btnSecondary}>
                <X className="w-3.5 h-3.5" /> Cancel Edit
              </button>
            ) : undefined
          }
        >
          <form onSubmit={handlePostJournal} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
              <div>
                <label className={labelCls}>Voucher No. / Name</label>
                <input
                  className={`${inputCls} font-mono`}
                  value={vNumber}
                  onChange={(e) => setVNumber(e.target.value)}
                  placeholder="Auto-generated if blank"
                />
              </div>
              <div>
                <label className={labelCls}>Voucher Type</label>
                <select className={inputCls} value={vType} onChange={(e) => setVType(e.target.value as VoucherType)}>
                  {Object.values(VoucherType).map((t) => (
                    <option key={t} value={t}>{t.replace(/_/g, ' ')}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className={labelCls}>Voucher Date</label>
                <input type="date" className={inputCls} value={vDate} onChange={(e) => setVDate(e.target.value)} />
              </div>
              <div>
                <label className={labelCls}>Narration *</label>
                <input className={inputCls} value={vNarration} onChange={(e) => setVNarration(e.target.value)} placeholder="Describe the entry" required />
              </div>
            </div>

            <div className="border border-slate-200 rounded-md overflow-hidden">
              <table className="w-full text-[12.5px]">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="px-3 py-2 text-left font-medium">Ledger Account</th>
                    <th className="px-3 py-2 text-right font-medium w-40">Debit ({curSymTrim})</th>
                    <th className="px-3 py-2 text-right font-medium w-40">Credit ({curSymTrim})</th>
                    <th className="w-10" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {vLines.map((ln, idx) => (
                    <tr key={idx}>
                      <td className="px-3 py-2">
                        <select className={inputCls} value={ln.ledgerId} onChange={(e) => setVLines((p) => p.map((x, i) => i === idx ? { ...x, ledgerId: e.target.value } : x))}>
                          {data.ledgers.map((l) => <option key={l.id} value={l.id}>{l.code} — {l.name}</option>)}
                        </select>
                      </td>
                      <td className="px-3 py-2"><input type="number" min="0" step="0.01" className={`${inputCls} font-mono text-right`} value={ln.debit} onChange={(e) => setVLines((p) => p.map((x, i) => i === idx ? { ...x, debit: Number(e.target.value), credit: Number(e.target.value) > 0 ? 0 : x.credit } : x))} /></td>
                      <td className="px-3 py-2"><input type="number" min="0" step="0.01" className={`${inputCls} font-mono text-right`} value={ln.credit} onChange={(e) => setVLines((p) => p.map((x, i) => i === idx ? { ...x, credit: Number(e.target.value), debit: Number(e.target.value) > 0 ? 0 : x.debit } : x))} /></td>
                      <td className="px-2 text-center">
                        {vLines.length > 2 && <button type="button" onClick={() => setVLines((p) => p.filter((_, i) => i !== idx))} className="text-slate-400 hover:text-red-600"><Trash2 className="w-3.5 h-3.5" /></button>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <button type="button" onClick={() => setVLines((p) => [...p, { ledgerId: data.ledgers[0]?.id || '', debit: 0, credit: 0 }])} className={btnSecondary}>
                <Plus className="w-3.5 h-3.5" /> Add Line
              </button>
              <div className="flex flex-wrap items-center gap-5 text-[12.5px]">
                <span>Total Dr: <strong className="font-mono">{formatINR(totalDr)}</strong></span>
                <span>Total Cr: <strong className="font-mono">{formatINR(totalCr)}</strong></span>
                <StatusText status={isBalanced ? 'BALANCED' : 'UNBALANCED'} />
                <button type="submit" disabled={!isBalanced || !can('accounting', 'create')} className={btnPrimary}>
                  {editingVoucherId ? 'Save Changes' : 'Post Voucher'}
                </button>
              </div>
            </div>
          </form>
        </SectionCard>
      )}

      {activeSubtab === 'trialbalance' && (
        <SectionCard
          title={`Trial Balance — FY ${financialYear}`}
          meta={`Status: ${tb.isBalanced ? 'Balanced (Dr = Cr)' : `Difference: ${formatINR(tb.difference)}`}`}
          actions={
            <>
              <button
                type="button"
                onClick={() =>
                  exportRowsToExcel(
                    `Trial_Balance_${financialYear}`,
                    'TrialBalance',
                    [
                      { header: 'Code', key: 'code' },
                      { header: 'Ledger', key: 'name' },
                      { header: 'Group', key: 'group' },
                      { header: 'Period Dr', key: 'periodDr' },
                      { header: 'Period Cr', key: 'periodCr' },
                      { header: 'Closing Dr', key: 'closingDr' },
                      { header: 'Closing Cr', key: 'closingCr' },
                    ],
                    tb.rows
                  )
                }
                className={btnSecondary}
              >
                Excel
              </button>
              <button
                type="button"
                onClick={() =>
                  void exportFinancialStatementPdf(
                    activeCompany,
                    {
                      kind: 'SCHEDULES',
                      title: 'Trial Balance',
                      subtitle: `${activeCompany?.legalName || ''}  ·  ${periodLabel}`,
                      periodLabel,
                      financialYear,
                      isBalanced: tb.isBalanced,
                      columns: [
                        { header: 'Code', key: 'code' },
                        { header: 'Ledger Account', key: 'name' },
                        { header: 'Group', key: 'group' },
                        { header: 'Period Dr', key: 'periodDr', align: 'right' },
                        { header: 'Period Cr', key: 'periodCr', align: 'right' },
                        { header: 'Closing Dr', key: 'closingDr', align: 'right' },
                        { header: 'Closing Cr', key: 'closingCr', align: 'right' },
                      ],
                      rows: tb.rows.map((r) => ({
                        code: r.code,
                        name: r.name,
                        group: r.group,
                        periodDr: r.periodDr,
                        periodCr: r.periodCr,
                        closingDr: r.closingDr,
                        closingCr: r.closingCr,
                      })),
                      totalsRow: {
                        code: '',
                        name: 'TOTAL',
                        group: `${tb.rows.length} ledgers`,
                        periodDr: tb.totalPeriodDr,
                        periodCr: tb.totalPeriodCr,
                        closingDr: tb.totalClosingDr,
                        closingCr: tb.totalClosingCr,
                      },
                      summaryPairs: [
                        ['Total Period Dr', formatINR(tb.totalPeriodDr), 'primary'],
                        ['Total Period Cr', formatINR(tb.totalPeriodCr), 'primary'],
                        ['Total Closing Dr', formatINR(tb.totalClosingDr), tb.isBalanced ? 'positive' : 'negative'],
                        ['Total Closing Cr', formatINR(tb.totalClosingCr), tb.isBalanced ? 'positive' : 'negative'],
                      ],
                    },
                    `Trial_Balance_${financialYear}`
                  )
                }
                className={btnSecondary}
              >
                PDF
              </button>
            </>
          }
          noPad
        >
          <table className="w-full text-[12.5px]">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="px-4 py-2 text-left font-medium">Code</th>
                <th className="px-3 py-2 text-left font-medium">Ledger Account</th>
                <th className="px-3 py-2 text-left font-medium">Group</th>
                <th className="px-3 py-2 text-right font-medium">Period Dr</th>
                <th className="px-3 py-2 text-right font-medium">Period Cr</th>
                <th className="px-3 py-2 text-right font-medium">Closing Dr</th>
                <th className="px-4 py-2 text-right font-medium">Closing Cr</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {tb.rows.map((r) => (
                <tr key={r.ledgerId} className="hover:bg-slate-50">
                  <td className="px-4 py-2 font-mono">{r.code}</td>
                  <td className="px-3 py-2 font-medium">{r.name}</td>
                  <td className="px-3 py-2 text-slate-600">{r.group}</td>
                  <td className="px-3 py-2 text-right font-mono tabular-nums">{r.periodDr ? formatINR(r.periodDr) : '—'}</td>
                  <td className="px-3 py-2 text-right font-mono tabular-nums">{r.periodCr ? formatINR(r.periodCr) : '—'}</td>
                  <td className="px-3 py-2 text-right font-mono tabular-nums">{r.closingDr ? formatINR(r.closingDr) : '—'}</td>
                  <td className="px-4 py-2 text-right font-mono tabular-nums">{r.closingCr ? formatINR(r.closingCr) : '—'}</td>
                </tr>
              ))}
              <tr className="bg-slate-100 font-semibold border-t-2 border-slate-300">
                <td colSpan={3} className="px-4 py-2.5">TOTAL</td>
                <td className="px-3 py-2.5 text-right font-mono tabular-nums">{formatINR(tb.totalPeriodDr)}</td>
                <td className="px-3 py-2.5 text-right font-mono tabular-nums">{formatINR(tb.totalPeriodCr)}</td>
                <td className="px-3 py-2.5 text-right font-mono tabular-nums">{formatINR(tb.totalClosingDr)}</td>
                <td className="px-4 py-2.5 text-right font-mono tabular-nums">{formatINR(tb.totalClosingCr)}</td>
              </tr>
            </tbody>
          </table>
        </SectionCard>
      )}

      {activeSubtab === 'daybook' && (
        <SectionCard
          title={`Day Book (${filteredDayBook.length} posted vouchers)`}
          meta={periodLabel}
          actions={
            <div className="flex flex-wrap items-center gap-1.5">
              <select
                value={dayBookTypeFilter}
                onChange={(e) => setDayBookTypeFilter(e.target.value)}
                className="px-2.5 py-1.5 text-[12px] border border-slate-300 rounded-md bg-white"
              >
                <option value="ALL">All Types</option>
                {Array.from(new Set(dayBookVouchers.map((v) => v.voucherType))).map((t) => (
                  <option key={t} value={t}>{t.replace(/_/g, ' ')}</option>
                ))}
              </select>
              <button
                type="button"
                onClick={() =>
                  exportRowsToExcel(
                    `Day_Book_${financialYear}`,
                    'DayBook',
                    [
                      { header: 'Date', key: 'date' },
                      { header: 'Voucher No.', key: 'voucherNumber' },
                      { header: 'Type', key: 'voucherType' },
                      { header: 'Party', key: 'partyName' },
                      { header: 'Narration', key: 'narration' },
                      { header: 'Debit', key: 'totalDebit' },
                      { header: 'Credit', key: 'totalCredit' },
                    ],
                    filteredDayBook.map((v) => ({
                      ...v,
                      date: formatDateDDMMMYYYY(v.voucherDate),
                      partyName: v.partyName || '',
                    }))
                  )
                }
                className={btnSecondary}
              >
                <Download className="w-3.5 h-3.5" /> Excel
              </button>
              <button
                type="button"
                onClick={() => {
                  const totDr = round2(filteredDayBook.reduce((s, v) => s + v.totalDebit, 0));
                  const totCr = round2(filteredDayBook.reduce((s, v) => s + v.totalCredit, 0));
                  exportFinancialStatementPdf(
                    activeCompany,
                    {
                      kind: 'SCHEDULES',
                      title: 'Day Book (Voucher Register)',
                      subtitle: `${dayBookTypeFilter === 'ALL' ? 'All Voucher Types' : dayBookTypeFilter.replace(/_/g, ' ')}  ·  ${periodLabel}`,
                      periodLabel,
                      financialYear,
                      isBalanced: Math.abs(totDr - totCr) < 0.01,
                      columns: [
                        { header: 'Date', key: 'date' },
                        { header: 'Voucher No.', key: 'voucherNumber' },
                        { header: 'Type', key: 'voucherType' },
                        { header: 'Narration', key: 'narration' },
                        { header: 'Debit', key: 'totalDebit', align: 'right' },
                        { header: 'Credit', key: 'totalCredit', align: 'right' },
                      ],
                      rows: filteredDayBook.map((v) => ({
                        date: formatDateDDMMMYYYY(v.voucherDate),
                        voucherNumber: v.voucherNumber,
                        voucherType: v.voucherType.replace(/_/g, ' '),
                        narration: v.narration,
                        totalDebit: v.totalDebit,
                        totalCredit: v.totalCredit,
                      })),
                      totalsRow: {
                        date: 'TOTAL',
                        voucherNumber: '',
                        voucherType: `${filteredDayBook.length} vouchers`,
                        narration: '',
                        totalDebit: totDr,
                        totalCredit: totCr,
                      },
                      summaryPairs: [
                        ['Posted Vouchers', String(filteredDayBook.length), 'primary'],
                        ['Total Debit', formatINR(totDr), 'primary'],
                        ['Total Credit', formatINR(totCr), Math.abs(totDr - totCr) < 0.01 ? 'positive' : 'negative'],
                      ],
                    },
                    `Day_Book_${financialYear}`
                  ).catch((err) => {
                    notify('error', err instanceof Error ? err.message : 'Failed to generate Day Book PDF.');
                  });
                }}
                className={btnPrimary}
              >
                <FileDown className="w-3.5 h-3.5" /> PDF
              </button>
            </div>
          }
          noPad
        >
          <div className="overflow-x-auto">
            <table className="w-full text-[12.5px]">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="px-4 py-2 text-left font-medium">Date</th>
                  <th className="px-3 py-2 text-left font-medium">Voucher No.</th>
                  <th className="px-3 py-2 text-left font-medium">Type</th>
                  <th className="px-3 py-2 text-left font-medium">Narration</th>
                  <th className="px-3 py-2 text-right font-medium">Debit</th>
                  <th className="px-3 py-2 text-right font-medium">Credit</th>
                  <th className="px-4 py-2 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredDayBook.map((v) => (
                  <tr key={v.id} className="hover:bg-slate-50">
                    <td className="px-4 py-2 font-mono whitespace-nowrap">{formatDateDDMMMYYYY(v.voucherDate)}</td>
                    <td className="px-3 py-2">
                      <DocRefLink label={v.voucherNumber} target={{ kind: 'VOUCHER', id: v.id }} />
                    </td>
                    <td className="px-3 py-2 text-slate-600">{v.voucherType}</td>
                    <td className="px-3 py-2 max-w-md truncate">
                      {v.partyName && (
                        <span className="mr-1.5">
                          <PartyLink partyId={v.partyId} name={v.partyName} /> ·
                        </span>
                      )}
                      {v.narration}
                    </td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums">{formatINR(v.totalDebit)}</td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums">{formatINR(v.totalCredit)}</td>
                    <td className="px-4 py-2 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => startEditVoucher(v)}
                          title="Edit voucher"
                          className="p-1.5 rounded text-slate-500 hover:text-[#0B5D6B] hover:bg-slate-100"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteVoucherTarget(v)}
                          title="Delete voucher"
                          className="p-1.5 rounded text-slate-500 hover:text-red-600 hover:bg-red-50"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
                {filteredDayBook.length === 0 && (
                  <tr>
                    <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                      No vouchers match the selected period and type filter.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </SectionCard>
      )}

      {activeSubtab === 'reports' && (() => {
        const REPORT_DEFS: {
          key: AccountingReportKind;
          label: string;
          title: string;
          desc: string;
          cols: TableExportColumn[];
          rows: Record<string, unknown>[];
        }[] = [
          {
            key: 'group_summary',
            label: 'Group Summary',
            title: 'Account Group Summary',
            desc: 'Ledgers rolled up by accounting group with opening, period activity, and closing Dr/Cr totals.',
            cols: [
              { header: 'Group', key: 'group' },
              { header: 'Nature', key: 'nature' },
              { header: 'Ledgers', key: 'ledgerCount', align: 'right' },
              { header: 'Period Dr', key: 'periodDr', align: 'right' },
              { header: 'Period Cr', key: 'periodCr', align: 'right' },
              { header: 'Closing Dr', key: 'closingDr', align: 'right' },
              { header: 'Closing Cr', key: 'closingCr', align: 'right' },
            ],
            rows: groupSummaryRows,
          },
          {
            key: 'nature_summary',
            label: 'Nature Summary',
            title: 'Nature-Wise Balance Analysis',
            desc: 'High-level rollup of Assets, Liabilities, Equity, Income, and Expenses.',
            cols: [
              { header: 'Nature', key: 'nature' },
              { header: 'Ledgers', key: 'ledgerCount', align: 'right' },
              { header: 'Period Dr', key: 'periodDr', align: 'right' },
              { header: 'Period Cr', key: 'periodCr', align: 'right' },
              { header: 'Net Balance', key: 'netBalance', align: 'right' },
              { header: 'Share %', key: 'sharePct', align: 'right' },
            ],
            rows: natureSummaryRows,
          },
          {
            key: 'voucher_summary',
            label: 'Voucher Summary',
            title: 'Voucher Type Summary',
            desc: 'Transaction volume, count, average value, and share by voucher type (instead of raw entries).',
            cols: [
              { header: 'Voucher Type', key: 'voucherType' },
              { header: 'Count', key: 'count', align: 'right' },
              { header: 'Total Debit', key: 'totalDebit', align: 'right' },
              { header: 'Total Credit', key: 'totalCredit', align: 'right' },
              { header: 'Avg Value', key: 'avgValue', align: 'right' },
              { header: 'Share %', key: 'sharePct', align: 'right' },
            ],
            rows: voucherSummaryRows,
          },
          {
            key: 'income_expense',
            label: 'Income & Expense',
            title: 'Income & Expense Ledger Analysis',
            desc: 'Revenue and expense ledgers ranked by magnitude with share of total income or expense.',
            cols: [
              { header: 'Code', key: 'code' },
              { header: 'Ledger', key: 'name' },
              { header: 'Group', key: 'group' },
              { header: 'Nature', key: 'nature' },
              { header: 'Net Amount', key: 'netAmount', align: 'right' },
              { header: 'Share %', key: 'pctOfGroup', align: 'right' },
            ],
            rows: incomeExpenseRows,
          },
          {
            key: 'cash_bank',
            label: 'Cash & Bank',
            title: 'Cash & Bank Movement Summary',
            desc: 'Opening balance, inflows (Dr), outflows (Cr), net movement, and closing position.',
            cols: [
              { header: 'Code', key: 'code' },
              { header: 'Account', key: 'name' },
              { header: 'Type', key: 'accountType' },
              { header: 'Opening', key: 'openingLabel', align: 'right' },
              { header: 'Inflows (Dr)', key: 'inflows', align: 'right' },
              { header: 'Outflows (Cr)', key: 'outflows', align: 'right' },
              { header: 'Net Change', key: 'netChange', align: 'right' },
              { header: 'Closing', key: 'closingLabel', align: 'right' },
            ],
            rows: cashBankRows,
          },
          {
            key: 'audit_exceptions',
            label: 'Audit Checks',
            title: 'Voucher Audit & Exception Report',
            desc: 'Automated scan for unbalanced entries, zero-value postings, or missing narrations.',
            cols: [
              { header: 'Date', key: 'date' },
              { header: 'Voucher No.', key: 'voucherNumber' },
              { header: 'Type', key: 'voucherType' },
              { header: 'Debit', key: 'totalDebit', align: 'right' },
              { header: 'Credit', key: 'totalCredit', align: 'right' },
              { header: 'Issue Flagged', key: 'issue' },
            ],
            rows: auditExceptionRows.map((r) => ({
              ...r,
              date: formatDateDDMMMYYYY(r.voucherDate),
            })),
          },
        ];

        const activeDef = REPORT_DEFS.find((d) => d.key === reportKind) || REPORT_DEFS[0];
        const totalCashBank = round2(
          cashBankRows.reduce(
            (s, r) => s + (r.closingSide === 'Dr' ? r.closingAbs : -r.closingAbs),
            0
          )
        );
        const fileBase = `Accounting_${activeDef.key}_${financialYear}`;

        return (
          <div className="space-y-4">
            {/* Analytical Flash Cards */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <KpiTile
                label="Account Groups"
                value={String(groupSummaryRows.length)}
                subtext={`${data.ledgers.length} active ledgers`}
              />
              <KpiTile
                label="Net Profit / (Loss)"
                value={formatINR(fs.netProfit)}
                tone={fs.netProfit >= 0 ? 'positive' : 'negative'}
                subtext={`Gross Profit: ${formatINR(fs.grossProfit)}`}
              />
              <KpiTile
                label="Cash & Bank Position"
                value={formatINR(totalCashBank)}
                tone="accent"
                subtext={`${cashBankRows.length} liquid accounts`}
              />
              <KpiTile
                label="Audit Exceptions"
                value={String(auditExceptionRows.length)}
                tone={auditExceptionRows.length === 0 ? 'positive' : 'warning'}
                subtext={auditExceptionRows.length === 0 ? 'All vouchers clean' : 'Review flagged entries'}
              />
            </div>

            {/* Distinct Analytical Charts */}
            <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
              <SectionCard title="Balance Distribution by Ledger Nature" meta={periodLabel}>
                <div className="h-[220px]">
                  {natureChart.length === 0 ? (
                    <div className="h-full flex items-center justify-center text-[12.5px] text-slate-500">
                      No ledger balances recorded for this period.
                    </div>
                  ) : (
                    <ResponsiveContainer width="100%" height="100%">
                      <PieChart>
                        <Pie
                          data={natureChart}
                          dataKey="value"
                          nameKey="name"
                          cx="50%"
                          cy="50%"
                          innerRadius={52}
                          outerRadius={82}
                          paddingAngle={2}
                        >
                          {natureChart.map((entry) => (
                            <Cell key={entry.name} fill={NATURE_COLORS[entry.name] || '#64748B'} />
                          ))}
                        </Pie>
                        <Tooltip formatter={(val: unknown) => formatINR(Number(val))} />
                        <Legend wrapperStyle={{ fontSize: 11 }} />
                      </PieChart>
                    </ResponsiveContainer>
                  )}
                </div>
              </SectionCard>

              <SectionCard title="Top Expense Ledgers" meta={periodLabel}>
                <div className="h-[220px]">
                  {topExpenseChart.length === 0 ? (
                    <div className="h-full flex items-center justify-center text-[12.5px] text-slate-500">
                      No expense balances recorded in this period.
                    </div>
                  ) : (
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={topExpenseChart} layout="vertical" margin={{ left: 16 }}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                        <XAxis type="number" tick={{ fontSize: 10.5, fill: '#526275' }} />
                        <YAxis type="category" dataKey="name" tick={{ fontSize: 10.5, fill: '#0F1F2E' }} width={130} />
                        <Tooltip formatter={(val: unknown) => formatINR(Number(val))} />
                        <Bar dataKey="Amount" fill="#B45309" radius={[0, 3, 3, 0]} barSize={20} />
                      </BarChart>
                    </ResponsiveContainer>
                  )}
                </div>
              </SectionCard>
            </div>

            {/* Report Selector Pills */}
            <div className="flex flex-wrap items-center gap-1.5">
              {REPORT_DEFS.map((def) => (
                <button
                  key={def.key}
                  type="button"
                  onClick={() => setReportKind(def.key)}
                  className={`px-3 py-1.5 text-[12px] font-medium rounded-md border transition-colors ${
                    reportKind === def.key
                      ? 'bg-[#0B5D6B] text-white border-[#0B5D6B]'
                      : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                  }`}
                >
                  {def.label}
                  {def.key === 'audit_exceptions' && auditExceptionRows.length > 0 && (
                    <span className="ml-1.5 font-mono text-[11px] opacity-90">({auditExceptionRows.length})</span>
                  )}
                </button>
              ))}
            </div>

            {/* Selected Report Table + Export */}
            <SectionCard
              title={`${activeDef.title} (${activeDef.rows.length})`}
              meta={`${activeDef.desc} · ${periodLabel}`}
              actions={
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => exportRowsToExcel(fileBase, activeDef.label, activeDef.cols, activeDef.rows)}
                    className={btnSecondary}
                  >
                    <Download className="w-3.5 h-3.5" /> Excel
                  </button>
                  <button
                    type="button"
                    onClick={() => exportRowsToCsv(fileBase, activeDef.cols, activeDef.rows)}
                    className={btnSecondary}
                  >
                    CSV
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      exportFinancialStatementPdf(
                        activeCompany,
                        {
                          kind: 'SCHEDULES',
                          title: activeDef.title,
                          subtitle: `${activeDef.desc}  ·  ${periodLabel}`,
                          periodLabel,
                          financialYear,
                          orientation: activeDef.cols.length >= 7 ? 'landscape' : 'portrait',
                          columns: activeDef.cols,
                          rows: activeDef.rows as Array<Record<string, unknown>>,
                          summaryPairs: [['Records', String(activeDef.rows.length), 'primary']],
                        },
                        fileBase
                      ).catch((err) => {
                        notify('error', err instanceof Error ? err.message : 'Failed to generate report PDF.');
                      })
                    }
                    className={btnPrimary}
                  >
                    <FileDown className="w-3.5 h-3.5" /> PDF Report
                  </button>
                </div>
              }
              noPad
            >
              <div className="overflow-x-auto">
                <table className="w-full text-[12.5px]">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <tr>
                      {activeDef.cols.map((c) => (
                        <th
                          key={c.key}
                          className={`px-3.5 py-2 font-medium ${c.align === 'right' ? 'text-right' : 'text-left'}`}
                        >
                          {c.header}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {activeDef.rows.map((row, idx) => (
                      <tr key={idx} className="hover:bg-slate-50">
                        {activeDef.cols.map((c) => {
                          const raw = row[c.key];
                          if (activeDef.key === 'audit_exceptions' && c.key === 'voucherNumber') {
                            return (
                              <td key={c.key} className="px-3.5 py-2">
                                <DocRefLink
                                  label={String(raw ?? '')}
                                  target={{ kind: 'VOUCHER', id: String(row.id || '') }}
                                />
                              </td>
                            );
                          }
                          if (c.key === 'sharePct' || c.key === 'pctOfGroup') {
                            return (
                              <td key={c.key} className="px-3.5 py-2 text-right font-mono tabular-nums">
                                {Number(raw || 0).toFixed(1)}%
                              </td>
                            );
                          }
                          if (c.align === 'right' && typeof raw === 'number' && c.key !== 'ledgerCount' && c.key !== 'count') {
                            return (
                              <td key={c.key} className="px-3.5 py-2 text-right font-mono tabular-nums">
                                {formatINR(raw)}
                              </td>
                            );
                          }
                          return (
                            <td
                              key={c.key}
                              className={`px-3.5 py-2 ${c.align === 'right' ? 'text-right font-mono tabular-nums' : ''} ${
                                c.key === 'issue' ? 'text-amber-700 font-medium' : ''
                              }`}
                            >
                              {String(raw ?? '—')}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                    {activeDef.rows.length === 0 && (
                      <tr>
                        <td colSpan={activeDef.cols.length} className="px-4 py-8 text-center text-slate-500">
                          {activeDef.key === 'audit_exceptions'
                            ? 'No audit exceptions found — all vouchers in this period are balanced and properly narrated.'
                            : 'No records available for this report in the selected period.'}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </SectionCard>
          </div>
        );
      })()}

      <ConfirmModal
        open={!!deleteLedgerTarget}
        title="Delete Ledger Account"
        message={`Warning: Are you sure you want to permanently delete ledger "${deleteLedgerTarget?.code} — ${deleteLedgerTarget?.name}"? This action cannot be undone and will be recorded in the Audit Log.`}
        confirmLabel="Delete Ledger"
        destructive
        onConfirm={handleDeleteLedger}
        onCancel={() => setDeleteLedgerTarget(null)}
      />

      <ConfirmModal
        open={!!deleteVoucherTarget}
        title="Delete Posted Voucher"
        message={`Warning: Permanently deleting voucher "${deleteVoucherTarget?.voucherNumber}" (${deleteVoucherTarget?.voucherType}, ${deleteVoucherTarget ? formatINR(deleteVoucherTarget.totalDebit) : ''}) will immediately change your Trial Balance, Ledgers, and Financial Statements. This action cannot be undone and will be recorded in the Audit Log.`}
        confirmLabel="Delete Voucher"
        destructive
        onConfirm={handleDeleteVoucher}
        onCancel={() => setDeleteVoucherTarget(null)}
      />
    </div>
  );
}
