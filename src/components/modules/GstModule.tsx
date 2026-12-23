import React, { useEffect, useMemo, useState } from 'react';
import { deleteDoc, doc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import {
  Bell,
  CalendarCheck2,
  Check,
  CheckCircle2,
  Clock,
  Download,
  Pencil,
  Search,
  StickyNote,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  FY_MONTHS,
  ItcEligibility,
  ReconStatus,
  VoucherType,
  type GstFiling,
  type Gstr2bRecord,
} from '../../types/erp.ts';
import { useErp } from '../../contexts/ErpContext.tsx';
import { db } from '../../lib/firebase.ts';
import {
  computeGstr1Summary,
  computePurchaseSummary,
  computeSalesSummary,
  reconcileGstr2bAgainstPurchases,
} from '../../lib/accounting.ts';
import {
  exportReportToPdf,
  exportRowsToCsv,
  exportRowsToExcel,
  parseSpreadsheetFile,
  type TableExportColumn,
} from '../../lib/exportUtils.ts';
import {
  formatDateDDMMMYYYY,
  formatINR,
  formatPeriodLabel,
  getStateCodeFromName,
  isDateInPeriod,
  parseDateToISO,
  round2,
  todayISO,
} from '../../lib/format.ts';
import { logAudit } from '../../lib/postingEngine.ts';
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
import { DocRefLink } from '../ui/EntityLinks.tsx';

const SUBTABS = [
  { key: 'overview', label: 'GST Overview' },
  { key: 'gstr1', label: 'GSTR-1 Preparation' },
  { key: 'gstr3b', label: 'GSTR-3B Preparation' },
  { key: 'gstr2b', label: 'GSTR-2B Reconciliation' },
  { key: 'itc', label: 'ITC Management' },
  { key: 'liability', label: 'Liability & Payment' },
  { key: 'reports', label: 'GST Reports' },
];

const TRACKED_RETURNS = ['GSTR-1', 'GSTR-3B', 'TDS/TCS Claim', 'GSTR-2B Check'] as const;

const GSTR2B_TEMPLATE_COLUMNS = [
  { header: 'Supplier GSTIN', key: 'supplierGstin' },
  { header: 'Supplier Name', key: 'supplierName' },
  { header: 'Invoice Number', key: 'invoiceNumber' },
  { header: 'Invoice Date', key: 'invoiceDate' },
  { header: 'Taxable Value', key: 'taxableValue' },
  { header: 'GST %', key: 'gstRate' },
  { header: 'CGST', key: 'cgst' },
  { header: 'SGST', key: 'sgst' },
  { header: 'IGST', key: 'igst' },
  { header: 'Total GST', key: 'totalGst' },
  { header: 'Invoice Value', key: 'invoiceValue' },
  { header: 'ITC Available', key: 'itcAvailable' },
  { header: 'Notes', key: 'notes' },
];

type ReconFilter = 'ALL' | 'MISMATCH' | 'MISSING_IN_BOOKS' | 'MISSING_IN_2B' | 'MATCHED';
type GstReportKind = 'monthly_summary' | 'rate_summary' | 'state_summary' | 'supplier_itc' | 'filing_log';

function parseNum(val: unknown): number {
  if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
  return Number(String(val ?? 0).replace(/[₹$€£,\s]/g, '')) || 0;
}

function getRowVal(row: Record<string, unknown>, aliases: string[]): unknown {
  const keys = Object.keys(row);
  for (const alias of aliases) {
    const target = alias.toLowerCase().replace(/[^a-z0-9%]/g, '');
    const matchKey = keys.find((k) => k.toLowerCase().replace(/[^a-z0-9%]/g, '') === target);
    if (matchKey !== undefined && row[matchKey] !== undefined && String(row[matchKey]).trim() !== '') {
      return row[matchKey];
    }
  }
  return undefined;
}

function getDefaultDueDate(financialYear: string, monthCode: string, returnType: string): string {
  const startYr = parseInt(financialYear.slice(0, 4), 10) || new Date().getFullYear();
  const m = parseInt(monthCode, 10);
  if (!Number.isFinite(m) || m < 1 || m > 12) return todayISO();
  const yr = m >= 4 ? startYr : startYr + 1;
  // Next month
  const nextM = m === 12 ? 1 : m + 1;
  const nextYr = m === 12 ? yr + 1 : yr;
  const day =
    returnType === 'GSTR-1'
      ? 11
      : returnType === 'GSTR-3B'
        ? 20
        : returnType === 'GSTR-2B Check'
          ? 14
          : 10; // TDS/TCS Claim
  return `${nextYr}-${String(nextM).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function getFyMonthLabel(monthCode: string): string {
  return FY_MONTHS.find((m) => m.key === monthCode)?.label || monthCode;
}

function getReminderBadge(dueDate: string | undefined, filingStatus: string): {
  label: string;
  cls: string;
} {
  if (filingStatus === 'FILED') {
    return { label: 'FILED', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' };
  }
  if (filingStatus === 'NOT_APPLICABLE') {
    return { label: 'N/A', cls: 'bg-slate-100 text-slate-600 border-slate-200' };
  }
  if (!dueDate) {
    return { label: 'PENDING', cls: 'bg-slate-100 text-slate-700 border-slate-200' };
  }
  const today = new Date(`${todayISO()}T00:00:00`).getTime();
  const due = new Date(`${dueDate}T00:00:00`).getTime();
  const diffDays = Math.round((due - today) / 86400000);
  if (diffDays < 0) {
    return { label: `OVERDUE (${Math.abs(diffDays)}d)`, cls: 'bg-red-50 text-red-700 border-red-200' };
  }
  if (diffDays === 0) {
    return { label: 'DUE TODAY', cls: 'bg-amber-50 text-amber-800 border-amber-300' };
  }
  if (diffDays <= 7) {
    return { label: `DUE IN ${diffDays}d`, cls: 'bg-amber-50 text-amber-700 border-amber-200' };
  }
  return { label: 'UPCOMING', cls: 'bg-sky-50 text-sky-700 border-sky-200' };
}

function safeDocSlug(s: string): string {
  return s.replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_|_$/g, '').toLowerCase() || 'return';
}

export function GstModule() {
  const {
    activeCompany,
    activeSubtab,
    data,
    financialYear,
    reportingMonth,
    customDateFrom,
    customDateTo,
    currencySymbol,
    user,
    navigate,
    refreshData,
    notify,
  } = useErp();

  const curSym = (currencySymbol || '₹').trim();
  const periodLabel = formatPeriodLabel(financialYear, reportingMonth, customDateFrom, customDateTo);
  const fyMonthsOnly = useMemo(() => FY_MONTHS.filter((m) => m.key !== 'ALL'), []);

  // Return Filing Reminder & Date Recorder state (replaces old ARN form)
  const [trackerMonth, setTrackerMonth] = useState<string>(
    reportingMonth !== 'ALL' ? reportingMonth : String(new Date().getMonth() + 1).padStart(2, '0')
  );
  const [trackerReturnType, setTrackerReturnType] = useState<string>('GSTR-1');
  const [customReturnName, setCustomReturnName] = useState('');
  const [trackerStatus, setTrackerStatus] = useState<'PENDING' | 'FILED' | 'NOT_APPLICABLE'>('FILED');
  const [trackerDueDate, setTrackerDueDate] = useState<string>(() =>
    getDefaultDueDate(financialYear, reportingMonth !== 'ALL' ? reportingMonth : String(new Date().getMonth() + 1).padStart(2, '0'), 'GSTR-1')
  );
  const [trackerFiledDate, setTrackerFiledDate] = useState<string>(todayISO());
  const [trackerNotes, setTrackerNotes] = useState<string>('');
  const [savingTracker, setSavingTracker] = useState(false);
  const [trackerMonthFilter, setTrackerMonthFilter] = useState<string>('ALL');
  const [deleteFilingTarget, setDeleteFilingTarget] = useState<GstFiling | null>(null);
  const [delete2bTarget, setDelete2bTarget] = useState<Gstr2bRecord | null>(null);

  // Sync trackerMonth when header month filter changes
  useEffect(() => {
    if (reportingMonth !== 'ALL') {
      setTrackerMonth(reportingMonth);
    }
  }, [reportingMonth]);

  // GSTR-3B Cash Ledger & TCS Calculator state
  const cashDocId = `cash_${financialYear}_${reportingMonth}`;
  const savedCashDoc = useMemo(
    () =>
      data.gstFilings.find(
        (f) =>
          f.id === cashDocId ||
          (f.status === 'CASH_LEDGER' && f.financialYear === financialYear && f.month === reportingMonth)
      ),
    [data.gstFilings, cashDocId, financialYear, reportingMonth]
  );
  const [cashTds, setCashTds] = useState<number>(0);
  const [cashTcs, setCashTcs] = useState<number>(0);
  const [cashOther, setCashOther] = useState<number>(0);
  const [cashNotes, setCashNotes] = useState<string>('');
  const [tcsRatePct, setTcsRatePct] = useState<number>(0.5);
  const [savingCash, setSavingCash] = useState(false);

  useEffect(() => {
    setCashTds(Number(savedCashDoc?.cashLedgerTds || 0));
    setCashTcs(Number(savedCashDoc?.cashLedgerTcs || 0));
    setCashOther(Number(savedCashDoc?.cashLedgerOther || 0));
    setCashNotes(savedCashDoc?.notes || '');
    setTcsRatePct(savedCashDoc?.tcsRatePct !== undefined ? Number(savedCashDoc.tcsRatePct) : 0.5);
  }, [savedCashDoc]);

  // GSTR-2B search & filter
  const [reconFilter, setReconFilter] = useState<ReconFilter>('ALL');
  const [reconSearch, setReconSearch] = useState('');

  // GST Reports selector
  const [reportKind, setReportKind] = useState<GstReportKind>('monthly_summary');

  const effectiveSubtab = SUBTABS.some((t) => t.key === activeSubtab) ? activeSubtab : 'overview';

  const gstr1 = useMemo(
    () => computeGstr1Summary(data.salesInvoices, data.ecoTransactions, financialYear, reportingMonth),
    [data.salesInvoices, data.ecoTransactions, financialYear, reportingMonth, customDateFrom, customDateTo]
  );
  const salesSum = useMemo(
    () => computeSalesSummary(data.salesInvoices, data.ecoTransactions, financialYear, reportingMonth),
    [data.salesInvoices, data.ecoTransactions, financialYear, reportingMonth, customDateFrom, customDateTo]
  );
  const purSum = useMemo(
    () => computePurchaseSummary(data.purchases, financialYear, reportingMonth),
    [data.purchases, financialYear, reportingMonth, customDateFrom, customDateTo]
  );
  const reconRows = useMemo(
    () => reconcileGstr2bAgainstPurchases(data.gstr2bRecords, data.purchases),
    [data.gstr2bRecords, data.purchases]
  );

  // Saved filing tracker entries (exclude internal cash ledger records)
  const filedReturns = useMemo(
    () =>
      data.gstFilings
        .filter((f) => f.status !== 'CASH_LEDGER' && f.financialYear === financialYear)
        .sort((a, b) => (a.month || '').localeCompare(b.month || '') || a.returnType.localeCompare(b.returnType)),
    [data.gstFilings, financialYear]
  );

  const findTrackerRecord = (monthCode: string, returnType: string): GstFiling | undefined =>
    filedReturns.find((f) => f.month === monthCode && f.returnType.toLowerCase() === returnType.toLowerCase());

  const effectiveTrackerReturnType =
    trackerReturnType === 'CUSTOM' ? customReturnName.trim() || 'Custom Return' : trackerReturnType;

  const loadTrackerIntoForm = (monthCode: string, returnType: string) => {
    setTrackerMonth(monthCode);
    const isStandard = (TRACKED_RETURNS as readonly string[]).includes(returnType);
    if (isStandard) {
      setTrackerReturnType(returnType);
      setCustomReturnName('');
    } else {
      setTrackerReturnType('CUSTOM');
      setCustomReturnName(returnType);
    }
    const existing = findTrackerRecord(monthCode, returnType);
    if (existing) {
      const fStatus =
        existing.filingStatus ||
        (existing.portalStatus === 'MANUALLY_RECORDED_FILED' || existing.status === 'FILED' ? 'FILED' : 'PENDING');
      setTrackerStatus(fStatus);
      setTrackerDueDate(existing.dueDate || getDefaultDueDate(financialYear, monthCode, returnType));
      setTrackerFiledDate(existing.filedDate || todayISO());
      setTrackerNotes(existing.notes || '');
    } else {
      setTrackerStatus('FILED');
      setTrackerDueDate(getDefaultDueDate(financialYear, monthCode, returnType));
      setTrackerFiledDate(todayISO());
      setTrackerNotes('');
    }
  };

  // Approximate TCS calculation helper (reusable per month or active period)
  const computeEcoTcsForPeriod = (monthFilter: string) => {
    const companyState = activeCompany?.stateCode || getStateCodeFromName(activeCompany?.state || '').code;
    const periodTxs = data.ecoTransactions.filter((t) =>
      isDateInPeriod(t.orderDate, financialYear, monthFilter)
    );
    let grossTaxable = 0;
    let returnTaxable = 0;
    let intraNetTaxable = 0;
    let interNetTaxable = 0;
    const byEco = new Map<string, { eco: string; gross: number; returns: number; net: number }>();

    periodTxs.forEach((tx) => {
      const isRet = tx.transactionType === 'SALES RETURN';
      const amt = Math.abs(Number(tx.taxableValue || 0));
      const signed = isRet ? -amt : amt;
      if (isRet) returnTaxable += amt;
      else grossTaxable += amt;

      const txState = tx.stateCode || getStateCodeFromName(tx.state || '').code;
      if (companyState && txState && txState === companyState) {
        intraNetTaxable += signed;
      } else {
        interNetTaxable += signed;
      }

      const ecoName = tx.eco || 'E-Commerce';
      const cur = byEco.get(ecoName) || { eco: ecoName, gross: 0, returns: 0, net: 0 };
      if (isRet) cur.returns += amt;
      else cur.gross += amt;
      cur.net = round2(cur.gross - cur.returns);
      byEco.set(ecoName, cur);
    });

    const netTaxable = round2(Math.max(0, grossTaxable - returnTaxable));
    const rate = Math.max(0, Number(tcsRatePct || 0));
    const estTotalTcs = round2((netTaxable * rate) / 100);
    const estIntra = round2((Math.max(0, intraNetTaxable) * rate) / 100);
    const estCgstTcs = round2(estIntra / 2);
    const estSgstTcs = round2(estIntra - estCgstTcs);
    const estIgstTcs = round2(Math.max(0, estTotalTcs - estIntra));

    return {
      txCount: periodTxs.length,
      grossTaxable: round2(grossTaxable),
      returnTaxable: round2(returnTaxable),
      netTaxable,
      estTotalTcs,
      estCgstTcs,
      estSgstTcs,
      estIgstTcs,
      operators: Array.from(byEco.values())
        .map((op) => ({
          ...op,
          gross: round2(op.gross),
          returns: round2(op.returns),
          estTcs: round2((Math.max(0, op.net) * rate) / 100),
        }))
        .sort((a, b) => b.net - a.net),
    };
  };

  const ecoTcsSummary = useMemo(
    () => computeEcoTcsForPeriod(reportingMonth),
    [data.ecoTransactions, activeCompany, financialYear, reportingMonth, customDateFrom, customDateTo, tcsRatePct]
  );

  // Month-by-month GST data for Overview chart, Liability schedule, and Reports
  const monthlyGstRows = useMemo(() => {
    return fyMonthsOnly.map((m) => {
      const s = computeSalesSummary(data.salesInvoices, data.ecoTransactions, financialYear, m.key);
      const p = computePurchaseSummary(data.purchases, financialYear, m.key);
      const tcs = computeEcoTcsForPeriod(m.key);
      const cashDoc = data.gstFilings.find(
        (f) => f.status === 'CASH_LEDGER' && f.financialYear === financialYear && f.month === m.key
      );
      const cashBal = round2(
        Number(cashDoc?.cashLedgerTds || 0) +
          Number(cashDoc?.cashLedgerTcs || 0) +
          Number(cashDoc?.cashLedgerOther || 0)
      );
      const afterItc = round2(s.outputGstCollected - p.eligibleItc);
      const netCash = round2(Math.max(0, Math.max(0, afterItc) - cashBal));
      const r1 = findTrackerRecord(m.key, 'GSTR-1');
      const r3b = findTrackerRecord(m.key, 'GSTR-3B');
      const tdsTcs = findTrackerRecord(m.key, 'TDS/TCS Claim');
      const statusOf = (rec?: GstFiling) =>
        rec
          ? rec.filingStatus || (rec.portalStatus === 'MANUALLY_RECORDED_FILED' ? 'FILED' : 'PENDING')
          : 'PENDING';
      return {
        monthCode: m.key,
        monthLabel: m.label,
        outputTaxable: s.netTaxableSales,
        outputGst: s.outputGstCollected,
        purchaseTaxable: p.netPurchases,
        eligibleItc: p.eligibleItc,
        rcm: p.rcmLiability,
        estTcs: tcs.estTotalTcs,
        cashLedger: cashBal,
        afterItc: Math.max(0, afterItc),
        netCashPayable: netCash,
        r1Status: statusOf(r1),
        r1Date: r1?.filedDate || '',
        r3bStatus: statusOf(r3b),
        r3bDate: r3b?.filedDate || '',
        tdsTcsStatus: statusOf(tdsTcs),
        tdsTcsDate: tdsTcs?.filedDate || '',
      };
    });
  }, [
    fyMonthsOnly,
    data.salesInvoices,
    data.ecoTransactions,
    data.purchases,
    data.gstFilings,
    financialYear,
    tcsRatePct,
    activeCompany,
  ]);

  // Head-wise CGST / SGST / IGST breakdown for Liability & Payment tab
  const headWiseLiability = useMemo(() => {
    let outCgst = 0;
    let outSgst = 0;
    let outIgst = 0;
    gstr1.b2b.forEach((i) => {
      outCgst += Number(i.totalCgst || 0);
      outSgst += Number(i.totalSgst || 0);
      outIgst += Number(i.totalIgst || 0);
    });
    gstr1.b2cs.forEach((r) => {
      outCgst += Number(r.cgst || 0);
      outSgst += Number(r.sgst || 0);
      outIgst += Number(r.igst || 0);
    });

    let itcCgst = 0;
    let itcSgst = 0;
    let itcIgst = 0;
    data.purchases
      .filter(
        (p) =>
          p.status !== 'DRAFT' &&
          p.status !== 'CANCELLED' &&
          (p.itcEligibility || ItcEligibility.ELIGIBLE) === ItcEligibility.ELIGIBLE &&
          isDateInPeriod(p.invoiceDate, financialYear, reportingMonth)
      )
      .forEach((p) => {
        const sign = p.docType === 'PURCHASE_RETURN' || p.docType === 'DEBIT_NOTE' ? -1 : 1;
        itcCgst += sign * Number(p.totalCgst || 0);
        itcSgst += sign * Number(p.totalSgst || 0);
        itcIgst += sign * Number(p.totalIgst || 0);
      });

    const rows = [
      { head: 'CGST', output: round2(outCgst), itc: round2(itcCgst), net: round2(Math.max(0, outCgst - itcCgst)) },
      { head: 'SGST / UTGST', output: round2(outSgst), itc: round2(itcSgst), net: round2(Math.max(0, outSgst - itcSgst)) },
      { head: 'IGST', output: round2(outIgst), itc: round2(itcIgst), net: round2(Math.max(0, outIgst - itcIgst)) },
      { head: 'Reverse Charge (RCM)', output: round2(purSum.rcmLiability), itc: 0, net: round2(purSum.rcmLiability) },
    ];
    return rows;
  }, [gstr1, data.purchases, purSum.rcmLiability, financialYear, reportingMonth, customDateFrom, customDateTo]);

  // Posted GST Payment vouchers (for Liability & Payment tab)
  const gstPaymentVouchers = useMemo(
    () =>
      data.vouchers
        .filter((v) => {
          if (!isDateInPeriod(v.voucherDate, financialYear, reportingMonth)) return false;
          const isPay = v.voucherType === VoucherType.PAYMENT || v.voucherType === VoucherType.JOURNAL;
          const hay = `${v.narration} ${v.lines.map((l) => l.ledgerName).join(' ')}`.toLowerCase();
          return isPay && (hay.includes('gst') || hay.includes('cgst') || hay.includes('sgst') || hay.includes('igst') || hay.includes('challan'));
        })
        .sort((a, b) => b.voucherDate.localeCompare(a.voucherDate)),
    [data.vouchers, financialYear, reportingMonth, customDateFrom, customDateTo]
  );

  // Reports analytics (distinct aggregations)
  const rateWiseSummary = useMemo(() => {
    const map = new Map<number, { rate: number; taxable: number; cgst: number; sgst: number; igst: number; totalTax: number }>();
    gstr1.hsnSummary.forEach((h) => {
      const rate = Number(h.rate || 0);
      const cur = map.get(rate) || { rate, taxable: 0, cgst: 0, sgst: 0, igst: 0, totalTax: 0 };
      cur.taxable = round2(cur.taxable + h.taxable);
      cur.cgst = round2(cur.cgst + h.cgst);
      cur.sgst = round2(cur.sgst + h.sgst);
      cur.igst = round2(cur.igst + h.igst);
      cur.totalTax = round2(cur.cgst + cur.sgst + cur.igst);
      map.set(rate, cur);
    });
    const arr = Array.from(map.values()).sort((a, b) => a.rate - b.rate);
    const totalAll = arr.reduce((s, r) => s + r.totalTax, 0) || 1;
    return arr.map((r) => ({ ...r, sharePct: round2((r.totalTax / totalAll) * 100) }));
  }, [gstr1.hsnSummary]);

  const stateWiseSummary = useMemo(() => {
    const companyState = activeCompany?.stateCode || getStateCodeFromName(activeCompany?.state || '').code;
    const map = new Map<string, { state: string; stateCode: string; supplyType: string; taxable: number; cgst: number; sgst: number; igst: number; totalTax: number }>();
    const add = (stateName: string, code: string, taxable: number, cgst: number, sgst: number, igst: number) => {
      const key = code || stateName || 'NA';
      const cur = map.get(key) || {
        state: stateName || key,
        stateCode: code || '',
        supplyType: companyState && code === companyState ? 'Intra-State' : 'Inter-State',
        taxable: 0,
        cgst: 0,
        sgst: 0,
        igst: 0,
        totalTax: 0,
      };
      cur.taxable = round2(cur.taxable + taxable);
      cur.cgst = round2(cur.cgst + cgst);
      cur.sgst = round2(cur.sgst + sgst);
      cur.igst = round2(cur.igst + igst);
      cur.totalTax = round2(cur.cgst + cur.sgst + cur.igst);
      map.set(key, cur);
    };
    gstr1.b2b.forEach((i) =>
      add(i.placeOfSupply || '', i.placeOfSupplyCode || getStateCodeFromName(i.placeOfSupply || '').code, i.totalTaxable, i.totalCgst, i.totalSgst, i.totalIgst)
    );
    gstr1.b2cs.forEach((r) => add(r.state, r.stateCode, r.taxable, r.cgst, r.sgst, r.igst));
    return Array.from(map.values()).sort((a, b) => b.taxable - a.taxable);
  }, [gstr1, activeCompany]);

  const supplierItcSummary = useMemo(() => {
    const map = new Map<string, { gstin: string; supplierName: string; invoices: number; taxable: number; eligibleItc: number; blockedItc: number }>();
    data.purchases
      .filter(
        (p) =>
          p.status !== 'DRAFT' &&
          p.status !== 'CANCELLED' &&
          p.totalGst > 0 &&
          isDateInPeriod(p.invoiceDate, financialYear, reportingMonth)
      )
      .forEach((p) => {
        const key = (p.supplierGstin || p.supplierName || 'UNKNOWN').toUpperCase();
        const cur = map.get(key) || {
          gstin: p.supplierGstin || '—',
          supplierName: p.supplierName,
          invoices: 0,
          taxable: 0,
          eligibleItc: 0,
          blockedItc: 0,
        };
        const sign = p.docType === 'PURCHASE_RETURN' || p.docType === 'DEBIT_NOTE' ? -1 : 1;
        cur.invoices += 1;
        cur.taxable = round2(cur.taxable + sign * p.totalTaxable);
        if ((p.itcEligibility || ItcEligibility.ELIGIBLE) === ItcEligibility.ELIGIBLE) {
          cur.eligibleItc = round2(cur.eligibleItc + sign * p.totalGst);
        } else {
          cur.blockedItc = round2(cur.blockedItc + sign * p.totalGst);
        }
        map.set(key, cur);
      });
    return Array.from(map.values()).sort((a, b) => b.eligibleItc - a.eligibleItc);
  }, [data.purchases, financialYear, reportingMonth, customDateFrom, customDateTo]);

  const netPayableAfterItc = round2(salesSum.outputGstCollected - purSum.eligibleItc);
  const grossCashNeededBeforeLedger = Math.max(0, netPayableAfterItc);
  const totalCashLedgerBalance = round2(Number(cashTds || 0) + Number(cashTcs || 0) + Number(cashOther || 0));
  const netCashChallanPayable = round2(Math.max(0, grossCashNeededBeforeLedger - totalCashLedgerBalance));
  const carryForwardCashBalance = round2(Math.max(0, totalCashLedgerBalance - grossCashNeededBeforeLedger));

  // Count overdue / pending reminders
  const reminderCounts = useMemo(() => {
    let filed = 0;
    let overdue = 0;
    let upcoming = 0;
    filedReturns.forEach((f) => {
      const st = f.filingStatus || (f.portalStatus === 'MANUALLY_RECORDED_FILED' ? 'FILED' : 'PENDING');
      const badge = getReminderBadge(f.dueDate, st);
      if (st === 'FILED') filed++;
      else if (badge.label.startsWith('OVERDUE') || badge.label === 'DUE TODAY') overdue++;
      else if (st === 'PENDING') upcoming++;
    });
    return { filed, overdue, upcoming, total: filedReturns.length };
  }, [filedReturns]);

  // GSTR-2B Stats & Filtered rows
  const reconStats = useMemo(() => {
    let matched = 0;
    let mismatches = 0;
    let missingInBooks = 0;
    let missingIn2b = 0;
    reconRows.forEach((r) => {
      if (r.status === ReconStatus.EXACT_MATCH || r.status === ReconStatus.MANUALLY_MATCHED) matched++;
      else if (r.status === ReconStatus.MISSING_IN_BOOKS) missingInBooks++;
      else if (r.status === ReconStatus.MISSING_IN_2B) missingIn2b++;
      else mismatches++;
    });
    return { total: reconRows.length, matched, mismatches, missingInBooks, missingIn2b };
  }, [reconRows]);

  const filteredReconRows = useMemo(() => {
    const q = reconSearch.trim().toLowerCase();
    return reconRows.filter((r) => {
      if (reconFilter === 'MATCHED' && r.status !== ReconStatus.EXACT_MATCH && r.status !== ReconStatus.MANUALLY_MATCHED) {
        return false;
      }
      if (
        reconFilter === 'MISMATCH' &&
        (r.status === ReconStatus.EXACT_MATCH ||
          r.status === ReconStatus.MANUALLY_MATCHED ||
          r.status === ReconStatus.MISSING_IN_BOOKS ||
          r.status === ReconStatus.MISSING_IN_2B)
      ) {
        return false;
      }
      if (reconFilter === 'MISSING_IN_BOOKS' && r.status !== ReconStatus.MISSING_IN_BOOKS) return false;
      if (reconFilter === 'MISSING_IN_2B' && r.status !== ReconStatus.MISSING_IN_2B) return false;
      if (!q) return true;
      const hay = [
        r.record?.supplierGstin,
        r.record?.supplierName,
        r.record?.invoiceNumber,
        r.purchase?.supplierGstin,
        r.purchase?.supplierName,
        r.purchase?.invoiceNumber,
        r.status,
        r.issueSummary,
        ...r.issueDetails,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [reconRows, reconFilter, reconSearch]);

  const handleSaveTracker = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeCompany || !user) return;
    if (trackerReturnType === 'CUSTOM' && !customReturnName.trim()) {
      notify('error', 'Please enter a name for the custom return or reminder.');
      return;
    }
    setSavingTracker(true);
    try {
      const rType = effectiveTrackerReturnType;
      const id = `trk_${safeDocSlug(rType)}_${financialYear}_${trackerMonth}`;
      const existing = data.gstFilings.find((f) => f.id === id) || findTrackerRecord(trackerMonth, rType);
      const docRef = doc(db, 'companies', activeCompany.id, 'gstFilings', existing?.id || id);
      const payload = {
        companyId: activeCompany.id,
        financialYear,
        month: trackerMonth,
        returnType: rType,
        filingStatus: trackerStatus,
        portalStatus:
          trackerStatus === 'FILED' ? ('MANUALLY_RECORDED_FILED' as const) : ('INTERNAL_DRAFT' as const),
        dueDate: trackerDueDate || getDefaultDueDate(financialYear, trackerMonth, rType),
        filedDate: trackerStatus === 'FILED' ? trackerFiledDate || todayISO() : '',
        notes: trackerNotes.trim(),
        status: trackerStatus,
        updatedAt: serverTimestamp(),
      };
      if (existing) {
        await updateDoc(docRef, payload);
      } else {
        await setDoc(docRef, {
          ...payload,
          createdBy: user.uid,
          createdAt: serverTimestamp(),
        });
      }
      await logAudit(
        activeCompany.id,
        financialYear,
        'GST & Compliance',
        existing ? 'GST_FILING_UPDATED' : 'GST_FILING_RECORDED',
        existing?.id || id,
        `${existing ? 'Updated' : 'Saved'} ${rType} tracker for ${getFyMonthLabel(trackerMonth)} FY ${financialYear}: ${trackerStatus}${payload.filedDate ? ` (Filed: ${payload.filedDate})` : ''}${payload.dueDate ? ` · Due: ${payload.dueDate}` : ''}${payload.notes ? ` · Note: ${payload.notes.slice(0, 80)}` : ''}`,
        user.uid,
        user.email || ''
      );
      await refreshData();
      notify('success', `Saved ${rType} status for ${getFyMonthLabel(trackerMonth)}.`);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to save return tracker.');
    } finally {
      setSavingTracker(false);
    }
  };

  const handleQuickMarkFiled = async (rec: GstFiling) => {
    if (!activeCompany || !user) return;
    try {
      const today = todayISO();
      await updateDoc(doc(db, 'companies', activeCompany.id, 'gstFilings', rec.id), {
        filingStatus: 'FILED',
        portalStatus: 'MANUALLY_RECORDED_FILED',
        filedDate: today,
        status: 'FILED',
        updatedAt: serverTimestamp(),
      });
      await logAudit(
        activeCompany.id,
        financialYear,
        'GST & Compliance',
        'GST_FILING_UPDATED',
        rec.id,
        `Marked ${rec.returnType} for ${getFyMonthLabel(rec.month)} FY ${financialYear} as FILED on ${today}.`,
        user.uid,
        user.email || ''
      );
      await refreshData();
      notify('success', `Marked ${rec.returnType} (${getFyMonthLabel(rec.month)}) as filed today.`);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to update filing status.');
    }
  };

  const handleDeleteFiling = async () => {
    if (!activeCompany || !user || !deleteFilingTarget) return;
    const target = deleteFilingTarget;
    try {
      await deleteDoc(doc(db, 'companies', activeCompany.id, 'gstFilings', target.id));
      await logAudit(
        activeCompany.id,
        financialYear,
        'GST & Compliance',
        'GST_FILING_DELETED',
        target.id,
        `Deleted ${target.returnType} tracker for ${target.financialYear} (${getFyMonthLabel(target.month)}).`,
        user.uid,
        user.email || ''
      );
      setDeleteFilingTarget(null);
      await refreshData();
      notify('success', `Deleted ${target.returnType} entry.`);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to delete filing entry.');
    }
  };

  const handleSaveCashLedger = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeCompany || !user) return;
    setSavingCash(true);
    try {
      const tds = round2(Math.max(0, Number(cashTds || 0)));
      const tcs = round2(Math.max(0, Number(cashTcs || 0)));
      const other = round2(Math.max(0, Number(cashOther || 0)));
      const total = round2(tds + tcs + other);
      const docRef = doc(db, 'companies', activeCompany.id, 'gstFilings', cashDocId);
      const payload = {
        companyId: activeCompany.id,
        financialYear,
        month: reportingMonth,
        returnType: 'GSTR-3B',
        portalStatus: 'INTERNAL_DRAFT' as const,
        taxLiability: salesSum.outputGstCollected,
        itcClaimed: purSum.eligibleItc,
        netPayable: round2(Math.max(0, grossCashNeededBeforeLedger - total)),
        cashLedgerTds: tds,
        cashLedgerTcs: tcs,
        cashLedgerOther: other,
        tcsRatePct: round2(Math.max(0, Number(tcsRatePct || 0))),
        notes: cashNotes.trim(),
        status: 'CASH_LEDGER',
        updatedAt: serverTimestamp(),
      };
      if (savedCashDoc) {
        await updateDoc(docRef, payload);
      } else {
        await setDoc(docRef, {
          ...payload,
          createdBy: user.uid,
          createdAt: serverTimestamp(),
        });
      }
      await logAudit(
        activeCompany.id,
        financialYear,
        'GST & Compliance',
        'GST_CASH_LEDGER_UPDATED',
        cashDocId,
        `Updated GSTR-3B Cash Ledger balance for ${periodLabel}: TDS ${tds.toFixed(2)}, TCS ${tcs.toFixed(2)}, Other ${other.toFixed(2)} (Total: ${total.toFixed(2)}).`,
        user.uid,
        user.email || ''
      );
      await refreshData();
      notify('success', `Saved Cash Ledger balance (${formatINR(total)}) for GSTR-3B.`);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to save Cash Ledger balance.');
    } finally {
      setSavingCash(false);
    }
  };

  const handleDownload2bTemplate = () => {
    const yr = financialYear.slice(0, 4);
    exportRowsToExcel('LekhaBooks_GSTR2B_Import_Template', 'GSTR2B', GSTR2B_TEMPLATE_COLUMNS, [
      {
        supplierGstin: '27AAACA1234A1Z5',
        supplierName: 'Apex Raw Materials Pvt Ltd',
        invoiceNumber: 'SUP/26-27/101',
        invoiceDate: `${yr}-06-05`,
        taxableValue: 45000,
        gstRate: 18,
        cgst: 4050,
        sgst: 4050,
        igst: 0,
        totalGst: 8100,
        invoiceValue: 53100,
        itcAvailable: 'YES',
        notes: 'Intra-state supply (CGST + SGST)',
      },
      {
        supplierGstin: '07AABCS5678C1Z9',
        supplierName: 'North Logistics Solutions',
        invoiceNumber: 'NLS/2026/048',
        invoiceDate: `${yr}-06-12`,
        taxableValue: 18000,
        gstRate: 18,
        cgst: 0,
        sgst: 0,
        igst: 3240,
        totalGst: 3240,
        invoiceValue: 21240,
        itcAvailable: 'YES',
        notes: 'Inter-state freight invoice (IGST)',
      },
      {
        supplierGstin: '09BBBCM9876B1Z2',
        supplierName: 'City Motors & Catering',
        invoiceNumber: 'CMC/26-27/019',
        invoiceDate: `${yr}-06-18`,
        taxableValue: 6000,
        gstRate: 5,
        cgst: 150,
        sgst: 150,
        igst: 0,
        totalGst: 300,
        invoiceValue: 6300,
        itcAvailable: 'NO',
        notes: 'Blocked credit u/s 17(5)',
      },
    ]);
    notify('success', 'Downloaded GSTR-2B sample Excel template.');
  };

  const handleImport2B = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !activeCompany || !user) return;
    try {
      const parsed = await parseSpreadsheetFile(file);
      const batchId = `g2b_${Date.now().toString(36)}`;
      const companyState = activeCompany.stateCode || getStateCodeFromName(activeCompany.state || '').code;
      let count = 0;
      for (const row of parsed.rows) {
        const gstin = String(
          getRowVal(row, ['Supplier GSTIN', 'GSTIN', 'CTIN', 'Vendor GSTIN', 'GST No']) || ''
        )
          .trim()
          .toUpperCase();
        const invNo = String(
          getRowVal(row, ['Invoice Number', 'Invoice No', 'INV', 'Bill No', 'Doc No']) || ''
        ).trim();
        if (!gstin || !invNo) continue;

        const taxable = round2(parseNum(getRowVal(row, ['Taxable Value', 'Taxable', 'Taxable Amount', 'Base Amount'])));
        const gstRate = parseNum(getRowVal(row, ['GST %', 'GST Rate', 'Tax Rate', 'Rate %']));
        let cgst = round2(parseNum(getRowVal(row, ['CGST', 'Central Tax'])));
        let sgst = round2(parseNum(getRowVal(row, ['SGST', 'UTGST', 'State Tax'])));
        let igst = round2(parseNum(getRowVal(row, ['IGST', 'Integrated Tax'])));
        const rawTotalGst = round2(parseNum(getRowVal(row, ['Total GST', 'GST Amount', 'GST', 'Total Tax', 'Tax Amount'])));
        let totalGst = round2(cgst + sgst + igst);
        if (totalGst === 0 && (rawTotalGst > 0 || gstRate > 0)) {
          totalGst = rawTotalGst > 0 ? rawTotalGst : round2((taxable * gstRate) / 100);
          const supplierState = gstin.slice(0, 2);
          if (companyState && supplierState === companyState) {
            cgst = round2(totalGst / 2);
            sgst = round2(totalGst - cgst);
          } else {
            igst = totalGst;
          }
        }
        const invoiceValue = round2(
          parseNum(getRowVal(row, ['Invoice Value', 'Total Value', 'Grand Total'])) || taxable + totalGst
        );
        const itcRaw = String(getRowVal(row, ['ITC Available', 'ITC Eligibility', 'ITC']) || 'YES')
          .trim()
          .toUpperCase();
        const itcAvailable: 'YES' | 'NO' =
          itcRaw.includes('NO') || itcRaw.includes('INELIGIBLE') || itcRaw.includes('BLOCKED') ? 'NO' : 'YES';
        const notes = String(getRowVal(row, ['Notes', 'Remarks', 'Narration']) || '').trim();

        await setDoc(doc(db, 'companies', activeCompany.id, 'gstr2bRecords', `${batchId}_${count}`), {
          companyId: activeCompany.id,
          financialYear,
          month:
            reportingMonth === 'ALL'
              ? `${financialYear.slice(0, 4)}-06`
              : `${financialYear.slice(0, 4)}-${reportingMonth}`,
          batchId,
          supplierGstin: gstin,
          supplierName: String(
            getRowVal(row, ['Supplier Name', 'Trade Name', 'Vendor Name', 'Party Name', 'Supplier']) || gstin
          ).trim(),
          invoiceNumber: invNo,
          invoiceDate: parseDateToISO(getRowVal(row, ['Invoice Date', 'Date', 'Bill Date'])),
          taxableValue: taxable,
          cgst,
          sgst,
          igst,
          totalGst,
          invoiceValue,
          itcAvailable,
          notes,
          reconStatus: ReconStatus.UNMATCHED,
          status: 'IMPORTED',
          createdBy: user.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        count++;
      }
      await logAudit(
        activeCompany.id,
        financialYear,
        'GST & Compliance',
        'GSTR2B_IMPORTED',
        batchId,
        `Imported ${count} GSTR-2B row(s) from "${file.name}" for reconciliation.`,
        user.uid,
        user.email || ''
      );
      await refreshData();
      notify('success', `Imported ${count} GSTR-2B rows for reconciliation.`);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'GSTR-2B import failed.');
    }
    e.target.value = '';
  };

  const handleExportRecon = () => {
    exportRowsToExcel(
      `GSTR2B_Recon_${financialYear}_${reportingMonth}`,
      'Reconciliation',
      [
        { header: 'Supplier GSTIN', key: 'supplierGstin' },
        { header: 'Supplier Name', key: 'supplierName' },
        { header: '2B Invoice No', key: 'inv2b' },
        { header: 'Books Invoice No', key: 'invBooks' },
        { header: '2B Taxable', key: 'taxable2b' },
        { header: 'Books Taxable', key: 'taxableBooks' },
        { header: 'Taxable Diff', key: 'taxableDiff' },
        { header: '2B Tax', key: 'tax2b' },
        { header: 'Books Tax', key: 'taxBooks' },
        { header: 'Tax Diff', key: 'taxDiff' },
        { header: 'Recon Status', key: 'status' },
        { header: 'Issue Details', key: 'issues' },
      ],
      filteredReconRows.map((r) => ({
        supplierGstin: r.record?.supplierGstin || r.purchase?.supplierGstin || '',
        supplierName: r.record?.supplierName || r.purchase?.supplierName || '',
        inv2b: r.record?.invoiceNumber || '',
        invBooks: r.purchase?.invoiceNumber || '',
        taxable2b: r.record ? r.record.taxableValue : 0,
        taxableBooks: r.purchase ? r.purchase.totalTaxable : 0,
        taxableDiff: r.taxableDiff,
        tax2b: r.record ? r.record.totalGst : 0,
        taxBooks: r.purchase ? r.purchase.totalGst : 0,
        taxDiff: r.taxDiff,
        status: r.status,
        issues: r.issueDetails.length ? r.issueDetails.join(' | ') : r.issueSummary,
      }))
    );
  };

  const handleManualMatch2B = async (recId: string, purchaseId?: string) => {
    if (!activeCompany || !user) return;
    await updateDoc(doc(db, 'companies', activeCompany.id, 'gstr2bRecords', recId), {
      reconStatus: ReconStatus.MANUALLY_MATCHED,
      matchedPurchaseId: purchaseId || '',
      updatedAt: serverTimestamp(),
    });
    await logAudit(
      activeCompany.id,
      financialYear,
      'GST & Compliance',
      'GSTR2B_MATCHED',
      recId,
      `Manually matched GSTR-2B record ${recId}${purchaseId ? ` with purchase ${purchaseId}` : ''}.`,
      user.uid,
      user.email || ''
    );
    await refreshData();
    notify('success', 'Marked GSTR-2B record as manually matched.');
  };

  const handleDelete2bRecord = async () => {
    if (!activeCompany || !user || !delete2bTarget) return;
    const target = delete2bTarget;
    try {
      await deleteDoc(doc(db, 'companies', activeCompany.id, 'gstr2bRecords', target.id));
      await logAudit(
        activeCompany.id,
        financialYear,
        'GST & Compliance',
        'GSTR2B_DELETED',
        target.id,
        `Deleted GSTR-2B record ${target.invoiceNumber} (${target.supplierGstin}, Tax: ${target.totalGst.toFixed(2)}).`,
        user.uid,
        user.email || ''
      );
      setDelete2bTarget(null);
      await refreshData();
      notify('success', `Deleted GSTR-2B record ${target.invoiceNumber}.`);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to delete GSTR-2B record.');
    }
  };

  const filteredTrackerEntries = useMemo(
    () =>
      trackerMonthFilter === 'ALL'
        ? filedReturns
        : filedReturns.filter((f) => f.month === trackerMonthFilter),
    [filedReturns, trackerMonthFilter]
  );

  return (
    <div className="space-y-4">
      <PageHeader
        title="GST Management & Compliance"
        subtitle={`Period: ${periodLabel} · Config Version: ${activeCompany?.gstConfigVersion || 'GST-2026.1'}`}
      />

      <div className="flex items-center gap-1 overflow-x-auto pb-1 border-b border-slate-200">
        {SUBTABS.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => navigate('gst', t.key)}
            className={`px-3 py-2 text-[12.5px] font-medium whitespace-nowrap shrink-0 border-b-2 ${
              effectiveSubtab === t.key ? 'border-[#0B5D6B] text-[#0B5D6B]' : 'border-transparent text-slate-600'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* 1. GST OVERVIEW — Executive KPIs + Chart + Filing Reminder & Date Recorder */}
      {effectiveSubtab === 'overview' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
            <KpiTile label="Output GST Liability" value={formatINR(salesSum.outputGstCollected)} tone="accent" />
            <KpiTile label="Eligible ITC" value={formatINR(purSum.eligibleItc)} tone="positive" />
            <KpiTile label="Cash Ledger (TDS/TCS)" value={formatINR(totalCashLedgerBalance)} subtext={`Est. ECO TCS: ${formatINR(ecoTcsSummary.estTotalTcs)}`} />
            <KpiTile label="Net Cash Challan" value={formatINR(netCashChallanPayable)} tone={netCashChallanPayable > 0 ? 'warning' : 'positive'} />
            <KpiTile
              label="Compliance Tracker"
              value={`${reminderCounts.filed} Filed`}
              subtext={reminderCounts.overdue > 0 ? `${reminderCounts.overdue} overdue/due today` : `${reminderCounts.upcoming} pending`}
              tone={reminderCounts.overdue > 0 ? 'negative' : 'positive'}
            />
          </div>

          {/* 12-month Output GST vs Eligible ITC Chart */}
          <SectionCard title={`Monthly Output GST vs Eligible ITC — FY ${financialYear}`} meta="Visual overview across April to March">
            <div className="h-[220px]">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={monthlyGstRows}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                  <XAxis dataKey="monthLabel" tick={{ fontSize: 10.5, fill: '#526275' }} />
                  <YAxis tick={{ fontSize: 10.5, fill: '#526275' }} width={64} />
                  <Tooltip formatter={(val: unknown) => formatINR(Number(val))} />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                  <Bar dataKey="outputGst" name="Output GST" fill="#0B5D6B" radius={[3, 3, 0, 0]} />
                  <Bar dataKey="eligibleItc" name="Eligible ITC" fill="#15803D" radius={[3, 3, 0, 0]} />
                  <Bar dataKey="netCashPayable" name="Net Cash Due" fill="#B45309" radius={[3, 3, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </SectionCard>

          {/* Filing Reminder & Date Recorder (replaces old ARN box) */}
          <SectionCard
            title={`GST Return Filing Reminders & Date Recorder — FY ${financialYear}`}
            meta="Track due dates, filed dates, and notes for GSTR-1, GSTR-3B, TDS/TCS Claims, and custom compliance items"
            actions={<CalendarCheck2 className="w-4 h-4 text-[#0B5D6B]" />}
          >
            <div className="space-y-4">
              {/* Interactive 12-Month Compliance Grid */}
              <div className="overflow-x-auto border border-slate-200 rounded-md">
                <table className="w-full text-[11.5px]">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <tr>
                      <th className="px-3 py-2 text-left font-medium whitespace-nowrap">Return / Claim</th>
                      {fyMonthsOnly.map((m) => (
                        <th key={m.key} className="px-2 py-2 text-center font-medium whitespace-nowrap">
                          {m.label.slice(0, 3)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {TRACKED_RETURNS.map((rType) => (
                      <tr key={rType}>
                        <td className="px-3 py-2 font-medium text-slate-700 whitespace-nowrap">{rType}</td>
                        {fyMonthsOnly.map((m) => {
                          const rec = findTrackerRecord(m.key, rType);
                          const st = rec
                            ? rec.filingStatus || (rec.portalStatus === 'MANUALLY_RECORDED_FILED' ? 'FILED' : 'PENDING')
                            : '';
                          const isSelected = trackerMonth === m.key && trackerReturnType === rType;
                          const badge = rec ? getReminderBadge(rec.dueDate, st) : null;
                          const isOverdue = badge?.label.startsWith('OVERDUE') || badge?.label === 'DUE TODAY';
                          return (
                            <td key={m.key} className="px-1 py-1.5 text-center">
                              <button
                                type="button"
                                onClick={() => loadTrackerIntoForm(m.key, rType)}
                                title={
                                  rec
                                    ? `${rType} (${m.label}): ${st}${rec.filedDate ? ` on ${formatDateDDMMMYYYY(rec.filedDate)}` : ''}${rec.notes ? ` — ${rec.notes}` : ''}`
                                    : `Click to record ${rType} for ${m.label}`
                                }
                                className={`w-full min-w-[56px] px-1.5 py-1 rounded border text-[10.5px] font-medium transition-colors ${
                                  isSelected ? 'ring-2 ring-[#0B5D6B] ring-offset-1' : ''
                                } ${
                                  st === 'FILED'
                                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                    : st === 'NOT_APPLICABLE'
                                      ? 'bg-slate-100 text-slate-500 border-slate-200'
                                      : isOverdue
                                        ? 'bg-red-50 text-red-700 border-red-200'
                                        : rec
                                          ? 'bg-amber-50 text-amber-700 border-amber-200'
                                          : 'bg-white text-slate-400 border-dashed border-slate-200 hover:bg-slate-50'
                                }`}
                              >
                                <div className="flex items-center justify-center gap-0.5">
                                  {st === 'FILED' ? (
                                    <CheckCircle2 className="w-3 h-3" />
                                  ) : isOverdue ? (
                                    <Bell className="w-3 h-3" />
                                  ) : rec ? (
                                    <Clock className="w-3 h-3" />
                                  ) : (
                                    <span>—</span>
                                  )}
                                  {rec?.notes && <StickyNote className="w-2.5 h-2.5 opacity-80" />}
                                </div>
                                {st === 'FILED' && rec?.filedDate && (
                                  <div className="font-mono text-[9.5px] leading-tight mt-0.5">
                                    {formatDateDDMMMYYYY(rec.filedDate).slice(0, 6)}
                                  </div>
                                )}
                              </button>
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Recorder & Reminder Form */}
              <form onSubmit={handleSaveTracker} className="p-4 bg-slate-50/80 border border-slate-200 rounded-md space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
                  <div>
                    <label className={labelCls}>Return Month</label>
                    <select
                      className={inputCls}
                      value={trackerMonth}
                      onChange={(e) => {
                        const m = e.target.value;
                        setTrackerMonth(m);
                        const r = trackerReturnType === 'CUSTOM' ? customReturnName.trim() || 'Custom Return' : trackerReturnType;
                        const existing = findTrackerRecord(m, r);
                        if (existing) {
                          setTrackerDueDate(existing.dueDate || getDefaultDueDate(financialYear, m, r));
                          setTrackerFiledDate(existing.filedDate || todayISO());
                          setTrackerStatus(
                            existing.filingStatus ||
                              (existing.portalStatus === 'MANUALLY_RECORDED_FILED' ? 'FILED' : 'PENDING')
                          );
                          setTrackerNotes(existing.notes || '');
                        } else {
                          setTrackerDueDate(getDefaultDueDate(financialYear, m, r));
                          setTrackerNotes('');
                        }
                      }}
                    >
                      {fyMonthsOnly.map((m) => (
                        <option key={m.key} value={m.key}>{m.label} ({financialYear})</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className={labelCls}>Return / Compliance Type</label>
                    <select
                      className={inputCls}
                      value={trackerReturnType}
                      onChange={(e) => {
                        const val = e.target.value;
                        setTrackerReturnType(val);
                        if (val !== 'CUSTOM') {
                          const existing = findTrackerRecord(trackerMonth, val);
                          setTrackerDueDate(existing?.dueDate || getDefaultDueDate(financialYear, trackerMonth, val));
                          setTrackerFiledDate(existing?.filedDate || todayISO());
                          setTrackerStatus(
                            existing?.filingStatus ||
                              (existing?.portalStatus === 'MANUALLY_RECORDED_FILED' ? 'FILED' : 'FILED')
                          );
                          setTrackerNotes(existing?.notes || '');
                        }
                      }}
                    >
                      {TRACKED_RETURNS.map((r) => (
                        <option key={r} value={r}>{r}</option>
                      ))}
                      <option value="CUSTOM">Custom Return / Reminder...</option>
                    </select>
                  </div>
                  <div>
                    <label className={labelCls}>Status</label>
                    <select
                      className={inputCls}
                      value={trackerStatus}
                      onChange={(e) => setTrackerStatus(e.target.value as 'PENDING' | 'FILED' | 'NOT_APPLICABLE')}
                    >
                      <option value="FILED">Filed</option>
                      <option value="PENDING">Pending / Reminder</option>
                      <option value="NOT_APPLICABLE">Not Applicable</option>
                    </select>
                  </div>
                  <div>
                    <label className={labelCls}>Due Date (Reminder)</label>
                    <input
                      type="date"
                      className={inputCls}
                      value={trackerDueDate}
                      onChange={(e) => setTrackerDueDate(e.target.value)}
                    />
                  </div>
                  <div>
                    <label className={labelCls}>Filed Date</label>
                    <input
                      type="date"
                      className={inputCls}
                      value={trackerFiledDate}
                      onChange={(e) => setTrackerFiledDate(e.target.value)}
                      disabled={trackerStatus !== 'FILED'}
                    />
                  </div>
                </div>

                {trackerReturnType === 'CUSTOM' && (
                  <div className="max-w-sm">
                    <label className={labelCls}>Custom Return / Task Name *</label>
                    <input
                      className={inputCls}
                      value={customReturnName}
                      onChange={(e) => setCustomReturnName(e.target.value)}
                      placeholder="e.g. GSTR-9 Annual, LUT Renewal, PMT-06"
                      required
                    />
                  </div>
                )}

                <div>
                  <label className={labelCls}>Comment / Note Box (to remember for this return)</label>
                  <textarea
                    rows={2}
                    className={inputCls}
                    value={trackerNotes}
                    onChange={(e) => setTrackerNotes(e.target.value)}
                    placeholder="Write any reminder or comment for this return (e.g. verify Meesho TCS credit, hold ITC on pending bill, notice ref...)"
                  />
                </div>

                <div className="flex flex-wrap items-center justify-end gap-2">
                  <button type="submit" disabled={savingTracker} className={btnPrimary}>
                    {savingTracker ? 'Saving...' : 'Save Filing / Reminder'}
                  </button>
                </div>
              </form>

              {/* Saved Reminders & Filing Log Table */}
              <div className="border border-slate-200 rounded-md overflow-hidden">
                <div className="px-3.5 py-2 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[12px] font-semibold text-slate-700">
                    Recorded Filings &amp; Reminders ({filteredTrackerEntries.length})
                  </span>
                  <select
                    className="px-2.5 py-1 text-[12px] border border-slate-300 rounded bg-white"
                    value={trackerMonthFilter}
                    onChange={(e) => setTrackerMonthFilter(e.target.value)}
                  >
                    <option value="ALL">All Months</option>
                    {fyMonthsOnly.map((m) => (
                      <option key={m.key} value={m.key}>{m.label}</option>
                    ))}
                  </select>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-[12px]">
                    <thead className="bg-slate-50/60 border-b border-slate-200 text-slate-600">
                      <tr>
                        <th className="px-3 py-2 text-left font-medium">Month</th>
                        <th className="px-3 py-2 text-left font-medium">Return / Claim</th>
                        <th className="px-3 py-2 text-left font-medium">Due Date</th>
                        <th className="px-3 py-2 text-left font-medium">Filed Date</th>
                        <th className="px-3 py-2 text-left font-medium">Status</th>
                        <th className="px-3 py-2 text-left font-medium min-w-[220px]">Notes / Reminder</th>
                        <th className="px-3 py-2 text-right font-medium">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredTrackerEntries.map((f) => {
                        const st = f.filingStatus || (f.portalStatus === 'MANUALLY_RECORDED_FILED' ? 'FILED' : 'PENDING');
                        const badge = getReminderBadge(f.dueDate, st);
                        return (
                          <tr key={f.id} className="hover:bg-slate-50 align-top">
                            <td className="px-3 py-2 font-medium whitespace-nowrap">{getFyMonthLabel(f.month)}</td>
                            <td className="px-3 py-2 font-medium whitespace-nowrap">{f.returnType}</td>
                            <td className="px-3 py-2 font-mono whitespace-nowrap">{f.dueDate ? formatDateDDMMMYYYY(f.dueDate) : '—'}</td>
                            <td className="px-3 py-2 font-mono whitespace-nowrap">{f.filedDate ? formatDateDDMMMYYYY(f.filedDate) : '—'}</td>
                            <td className="px-3 py-2 whitespace-nowrap">
                              <span className={`inline-block px-2 py-0.5 text-[10.5px] font-semibold rounded border ${badge.cls}`}>
                                {badge.label}
                              </span>
                            </td>
                            <td className="px-3 py-2 text-slate-600 max-w-sm whitespace-pre-wrap">{f.notes || '—'}</td>
                            <td className="px-3 py-2 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-1">
                                {st !== 'FILED' && (
                                  <button
                                    type="button"
                                    onClick={() => handleQuickMarkFiled(f)}
                                    className="px-2 py-1 text-[11px] font-medium border border-emerald-300 text-emerald-700 rounded hover:bg-emerald-50"
                                  >
                                    Mark Filed
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => loadTrackerIntoForm(f.month, f.returnType)}
                                  title="Edit entry"
                                  className="p-1.5 rounded text-slate-500 hover:text-[#0B5D6B] hover:bg-slate-100"
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setDeleteFilingTarget(f)}
                                  title="Delete entry"
                                  className="p-1.5 rounded text-slate-500 hover:text-red-600 hover:bg-red-50"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                      {filteredTrackerEntries.length === 0 && (
                        <tr>
                          <td colSpan={7} className="px-4 py-6 text-center text-slate-500">
                            No filing dates or reminders saved yet. Click any month cell above or fill the form to add your first return reminder.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          </SectionCard>
        </div>
      )}

      {/* 2. GSTR-1 PREPARATION */}
      {effectiveSubtab === 'gstr1' && (
        <div className="space-y-4">
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() =>
                exportRowsToExcel(
                  `GSTR1_Working_${financialYear}_${reportingMonth}`,
                  'B2B',
                  [
                    { header: 'Invoice No', key: 'invoiceNumber' },
                    { header: 'Date', key: 'date' },
                    { header: 'Customer', key: 'customerName' },
                    { header: 'GSTIN', key: 'customerGstin' },
                    { header: 'POS', key: 'placeOfSupply' },
                    { header: 'Taxable', key: 'totalTaxable' },
                    { header: 'CGST', key: 'totalCgst' },
                    { header: 'SGST', key: 'totalSgst' },
                    { header: 'IGST', key: 'totalIgst' },
                  ],
                  gstr1.b2b.map((i) => ({ ...i, date: formatDateDDMMMYYYY(i.invoiceDate) }))
                )
              }
              className={btnSecondary}
            >
              Export GSTR-1 Working (.xlsx)
            </button>
          </div>
          <SectionCard title={`Table 4 — B2B Invoices (${gstr1.b2b.length})`} noPad>
            <table className="w-full text-[12px]">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="px-4 py-2 text-left">GSTIN</th>
                  <th className="px-3 py-2 text-left">Party</th>
                  <th className="px-3 py-2 text-left">Inv. No.</th>
                  <th className="px-3 py-2 text-left">Date</th>
                  <th className="px-3 py-2 text-right">Taxable</th>
                  <th className="px-3 py-2 text-right">CGST</th>
                  <th className="px-3 py-2 text-right">SGST</th>
                  <th className="px-4 py-2 text-right">IGST</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {gstr1.b2b.map((i) => (
                  <tr key={i.id}>
                    <td className="px-4 py-2 font-mono">{i.customerGstin || '—'}</td>
                    <td className="px-3 py-2">{i.customerName}</td>
                    <td className="px-3 py-2 font-mono">{i.invoiceNumber}</td>
                    <td className="px-3 py-2 font-mono">{formatDateDDMMMYYYY(i.invoiceDate)}</td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums">{formatINR(i.totalTaxable)}</td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums">{formatINR(i.totalCgst)}</td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums">{formatINR(i.totalSgst)}</td>
                    <td className="px-4 py-2 text-right font-mono tabular-nums">{formatINR(i.totalIgst)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </SectionCard>

          <SectionCard title={`Table 7 — B2C Small & E-Commerce Summary (${gstr1.b2cs.length} rows)`} noPad>
            <table className="w-full text-[12px]">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="px-4 py-2 text-left">Source</th>
                  <th className="px-3 py-2 text-left">Place of Supply</th>
                  <th className="px-3 py-2 text-right">GST Rate</th>
                  <th className="px-3 py-2 text-right">Net Taxable</th>
                  <th className="px-3 py-2 text-right">CGST</th>
                  <th className="px-3 py-2 text-right">SGST</th>
                  <th className="px-4 py-2 text-right">IGST</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {gstr1.b2cs.map((r, i) => (
                  <tr key={i}>
                    <td className="px-4 py-2 font-medium">{r.source}</td>
                    <td className="px-3 py-2">{r.state} ({r.stateCode})</td>
                    <td className="px-3 py-2 text-right font-mono">{r.rate}%</td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums">{formatINR(r.taxable)}</td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums">{formatINR(r.cgst)}</td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums">{formatINR(r.sgst)}</td>
                    <td className="px-4 py-2 text-right font-mono tabular-nums">{formatINR(r.igst)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </SectionCard>

          <SectionCard title={`Table 12 — HSN Summary (${gstr1.hsnSummary.length} rows)`} noPad>
            <table className="w-full text-[12px]">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="px-4 py-2 text-left">HSN/SAC</th>
                  <th className="px-3 py-2 text-right">Qty</th>
                  <th className="px-3 py-2 text-right">Rate</th>
                  <th className="px-3 py-2 text-right">Taxable</th>
                  <th className="px-4 py-2 text-right">Total Tax</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {gstr1.hsnSummary.map((h, i) => (
                  <tr key={i}>
                    <td className="px-4 py-2 font-mono">{h.hsn}</td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums">{round2(h.qty)}</td>
                    <td className="px-3 py-2 text-right font-mono">{h.rate}%</td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums">{formatINR(h.taxable)}</td>
                    <td className="px-4 py-2 text-right font-mono tabular-nums">{formatINR(h.cgst + h.sgst + h.igst)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </SectionCard>
        </div>
      )}

      {/* 3. GSTR-3B PREPARATION */}
      {effectiveSubtab === 'gstr3b' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
            <SectionCard title={`GSTR-3B Working Summary — ${periodLabel}`}>
              <div className="space-y-4 text-[13px]">
                <div>
                  <h3 className="font-semibold text-[#0F1F2E] mb-2">3.1 Outward Supplies &amp; Inward Reverse Charge</h3>
                  <div className="divide-y divide-slate-100 border border-slate-200 rounded-md">
                    <div className="px-4 py-2 flex justify-between gap-2">
                      <span>(a) Outward Taxable Supplies (Net of Returns)</span>
                      <span className="font-mono text-right">{formatINR(salesSum.netTaxableSales)} <span className="text-slate-500">(Tax: {formatINR(salesSum.outputGstCollected)})</span></span>
                    </div>
                    <div className="px-4 py-2 flex justify-between gap-2">
                      <span>(b) Outward Zero-Rated Supplies</span>
                      <span className="font-mono">{formatINR(0)}</span>
                    </div>
                    <div className="px-4 py-2 flex justify-between gap-2">
                      <span>(c) Exempt / Nil-Rated Supplies</span>
                      <span className="font-mono">{formatINR(0)}</span>
                    </div>
                    <div className="px-4 py-2 flex justify-between gap-2">
                      <span>(d) Inward Supplies Liable to Reverse Charge</span>
                      <span className="font-mono">{formatINR(purSum.rcmLiability)}</span>
                    </div>
                  </div>
                </div>

                <div>
                  <h3 className="font-semibold text-[#0F1F2E] mb-2">4.0 Eligible Input Tax Credit (ITC)</h3>
                  <div className="divide-y divide-slate-100 border border-slate-200 rounded-md">
                    <div className="px-4 py-2 flex justify-between gap-2">
                      <span>All Other Eligible ITC</span>
                      <span className="font-mono text-emerald-700">{formatINR(purSum.eligibleItc)}</span>
                    </div>
                    <div className="px-4 py-2 flex justify-between gap-2">
                      <span>Ineligible / Blocked Credit (Sec 17(5))</span>
                      <span className="font-mono text-red-700">{formatINR(purSum.ineligibleItc + purSum.blockedItc)}</span>
                    </div>
                    <div className="px-4 py-2 flex justify-between gap-2">
                      <span>ITC Pending GSTR-2B Reconciliation</span>
                      <span className="font-mono text-amber-700">{formatINR(purSum.pendingReconItc)}</span>
                    </div>
                  </div>
                </div>

                <div>
                  <h3 className="font-semibold text-[#0F1F2E] mb-2">6.1 Final Cash Liability Calculation</h3>
                  <div className="divide-y divide-slate-100 border border-slate-200 rounded-md">
                    <div className="px-4 py-2 flex justify-between gap-2">
                      <span>Tax Payable After ITC Offset (Output − Eligible ITC)</span>
                      <span className="font-mono font-medium">{formatINR(grossCashNeededBeforeLedger)}</span>
                    </div>
                    <div className="px-4 py-2 flex justify-between gap-2 text-emerald-700">
                      <span>Less: Electronic Cash Ledger Balance (TDS + TCS + Other)</span>
                      <span className="font-mono">− {formatINR(totalCashLedgerBalance)}</span>
                    </div>
                    <div className="px-4 py-3 bg-slate-100 flex justify-between gap-2 font-bold text-[14px]">
                      <span>Net Additional Cash Challan Required</span>
                      <span className="font-mono text-[#0B5D6B]">{formatINR(netCashChallanPayable)}</span>
                    </div>
                    {carryForwardCashBalance > 0 && (
                      <div className="px-4 py-2 flex justify-between gap-2 text-[12px] text-emerald-700 bg-emerald-50">
                        <span>Estimated Closing Cash Ledger Balance (Carry Forward)</span>
                        <span className="font-mono font-medium">{formatINR(carryForwardCashBalance)}</span>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </SectionCard>

            <div className="space-y-4">
              <SectionCard
                title="Electronic Cash Ledger Balance (Manual Entry)"
                meta={`Enter available TDS, TCS & challan cash balances for ${periodLabel}`}
              >
                <form onSubmit={handleSaveCashLedger} className="space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className={labelCls}>TDS Credit ({curSym})</label>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        className={`${inputCls} font-mono text-right`}
                        value={cashTds}
                        onChange={(e) => setCashTds(Number(e.target.value))}
                      />
                    </div>
                    <div>
                      <label className={labelCls}>TCS Credit ({curSym})</label>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        className={`${inputCls} font-mono text-right`}
                        value={cashTcs}
                        onChange={(e) => setCashTcs(Number(e.target.value))}
                      />
                    </div>
                    <div>
                      <label className={labelCls}>Other Cash / Challan ({curSym})</label>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        className={`${inputCls} font-mono text-right`}
                        value={cashOther}
                        onChange={(e) => setCashOther(Number(e.target.value))}
                      />
                    </div>
                  </div>
                  <div>
                    <label className={labelCls}>Notes / Reference (optional)</label>
                    <input
                      className={inputCls}
                      value={cashNotes}
                      onChange={(e) => setCashNotes(e.target.value)}
                      placeholder="e.g. Verified from GST portal Cash Ledger statement"
                    />
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <span className="text-[12.5px] text-slate-600">
                      Total Cash Ledger Credit:{' '}
                      <strong className="font-mono text-[#0B5D6B]">{formatINR(totalCashLedgerBalance)}</strong>
                    </span>
                    <button type="submit" disabled={savingCash} className={btnPrimary}>
                      {savingCash ? 'Saving...' : 'Save Cash Ledger Balance'}
                    </button>
                  </div>
                </form>
              </SectionCard>

              <SectionCard
                title="Approximate ECO TCS Calculator (Sec. 52)"
                meta={`${ecoTcsSummary.txCount} ECO transaction(s) in ${periodLabel}`}
                actions={
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setTcsRatePct(0.5)}
                      className={`px-2 py-1 text-[11px] font-medium rounded border ${
                        tcsRatePct === 0.5 ? 'bg-[#0B5D6B] text-white border-[#0B5D6B]' : 'bg-white text-slate-600 border-slate-300'
                      }`}
                    >
                      0.5%
                    </button>
                    <button
                      type="button"
                      onClick={() => setTcsRatePct(1)}
                      className={`px-2 py-1 text-[11px] font-medium rounded border ${
                        tcsRatePct === 1 ? 'bg-[#0B5D6B] text-white border-[#0B5D6B]' : 'bg-white text-slate-600 border-slate-300'
                      }`}
                    >
                      1.0%
                    </button>
                  </div>
                }
              >
                <div className="space-y-3 text-[12.5px]">
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                    <div className="p-2.5 rounded border border-slate-200 bg-slate-50">
                      <div className="text-[11px] text-slate-500">Gross ECO Taxable</div>
                      <div className="font-mono font-semibold mt-0.5">{formatINR(ecoTcsSummary.grossTaxable)}</div>
                    </div>
                    <div className="p-2.5 rounded border border-slate-200 bg-slate-50">
                      <div className="text-[11px] text-slate-500">ECO Returns</div>
                      <div className="font-mono font-semibold text-red-700 mt-0.5">{formatINR(ecoTcsSummary.returnTaxable)}</div>
                    </div>
                    <div className="p-2.5 rounded border border-slate-200 bg-slate-50">
                      <div className="text-[11px] text-slate-500">Net Taxable Base</div>
                      <div className="font-mono font-semibold mt-0.5">{formatINR(ecoTcsSummary.netTaxable)}</div>
                    </div>
                    <div className="p-2.5 rounded border border-[#0B5D6B]/30 bg-[#0B5D6B]/5">
                      <div className="text-[11px] text-[#0B5D6B] font-medium">Est. TCS ({tcsRatePct}%)</div>
                      <div className="font-mono font-bold text-[#0B5D6B] mt-0.5">{formatINR(ecoTcsSummary.estTotalTcs)}</div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-slate-600 px-1">
                    <div className="flex items-center gap-2">
                      <label className="text-slate-600 whitespace-nowrap">TCS Rate %</label>
                      <input
                        type="number"
                        min="0"
                        max="5"
                        step="0.05"
                        className="w-20 px-2 py-1 text-[12px] border border-slate-300 rounded font-mono text-right"
                        value={tcsRatePct}
                        onChange={(e) => setTcsRatePct(Number(e.target.value))}
                      />
                    </div>
                    <span className="font-mono">
                      Split: CGST {formatINR(ecoTcsSummary.estCgstTcs)} · SGST {formatINR(ecoTcsSummary.estSgstTcs)} · IGST {formatINR(ecoTcsSummary.estIgstTcs)}
                    </span>
                  </div>

                  {ecoTcsSummary.operators.length > 0 && (
                    <div className="border border-slate-200 rounded overflow-hidden">
                      <table className="w-full text-[12px]">
                        <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                          <tr>
                            <th className="px-3 py-1.5 text-left font-medium">Operator</th>
                            <th className="px-3 py-1.5 text-right font-medium">Net Taxable</th>
                            <th className="px-3 py-1.5 text-right font-medium">Est. TCS</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {ecoTcsSummary.operators.map((op) => (
                            <tr key={op.eco}>
                              <td className="px-3 py-1.5 font-medium">{op.eco}</td>
                              <td className="px-3 py-1.5 text-right font-mono">{formatINR(op.net)}</td>
                              <td className="px-3 py-1.5 text-right font-mono font-medium text-[#0B5D6B]">{formatINR(op.estTcs)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}

                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={() => {
                        setCashTcs(ecoTcsSummary.estTotalTcs);
                        notify('info', `Applied estimated TCS (${formatINR(ecoTcsSummary.estTotalTcs)}) to the TCS Credit field. Click "Save Cash Ledger Balance" to persist.`);
                      }}
                      className={btnSecondary}
                    >
                      Apply Estimated TCS to Cash Ledger
                    </button>
                  </div>
                </div>
              </SectionCard>
            </div>
          </div>
        </div>
      )}

      {/* 4. GSTR-2B RECONCILIATION */}
      {effectiveSubtab === 'gstr2b' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
            <KpiTile label="Total Recon Rows" value={String(reconStats.total)} />
            <KpiTile label="Matched" value={String(reconStats.matched)} tone="positive" />
            <KpiTile label="Mismatches" value={String(reconStats.mismatches)} tone={reconStats.mismatches > 0 ? 'warning' : 'positive'} />
            <KpiTile label="Missing in Books" value={String(reconStats.missingInBooks)} tone={reconStats.missingInBooks > 0 ? 'negative' : 'neutral'} />
            <KpiTile label="Missing in 2B" value={String(reconStats.missingIn2b)} tone={reconStats.missingIn2b > 0 ? 'warning' : 'neutral'} />
          </div>

          <SectionCard
            title="GSTR-2B Import & Purchase Reconciliation"
            meta="Download the sample template matching the Purchase Import layout, upload GSTR-2B Excel/CSV, and review exact mismatch reasons"
            actions={
              <div className="flex flex-wrap items-center gap-1.5">
                <button type="button" onClick={handleDownload2bTemplate} className={btnSecondary}>
                  <Download className="w-3.5 h-3.5" />
                  Sample Template (.xlsx)
                </button>
                <button type="button" onClick={handleExportRecon} className={btnSecondary} disabled={filteredReconRows.length === 0}>
                  Export Recon (.xlsx)
                </button>
                <label className={`${btnPrimary} cursor-pointer`}>
                  <Upload className="w-3.5 h-3.5" />
                  Import GSTR-2B (.xlsx/.csv)
                  <input type="file" accept=".xlsx,.xls,.csv" onChange={handleImport2B} className="sr-only" />
                </label>
              </div>
            }
            noPad
          >
            <div className="px-4 py-2.5 border-b border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                {([
                  { key: 'ALL', label: `All (${reconStats.total})` },
                  { key: 'MISMATCH', label: `Mismatches (${reconStats.mismatches})` },
                  { key: 'MISSING_IN_BOOKS', label: `Missing in Books (${reconStats.missingInBooks})` },
                  { key: 'MISSING_IN_2B', label: `Missing in 2B (${reconStats.missingIn2b})` },
                  { key: 'MATCHED', label: `Matched (${reconStats.matched})` },
                ] as const).map((f) => (
                  <button
                    key={f.key}
                    type="button"
                    onClick={() => setReconFilter(f.key)}
                    className={`px-2.5 py-1 text-[11.5px] font-medium rounded border transition-colors ${
                      reconFilter === f.key
                        ? 'bg-[#0B5D6B] text-white border-[#0B5D6B]'
                        : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-50'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
              <div className="relative min-w-[220px]">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  className="w-full pl-8 pr-3 py-1 text-[12px] border border-slate-300 rounded bg-white"
                  placeholder="Search GSTIN, supplier, invoice, issue..."
                  value={reconSearch}
                  onChange={(e) => setReconSearch(e.target.value)}
                />
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-[12px]">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="px-4 py-2 text-left font-medium">Supplier GSTIN</th>
                    <th className="px-3 py-2 text-left font-medium">Invoice No.</th>
                    <th className="px-3 py-2 text-right font-medium">2B Tax</th>
                    <th className="px-3 py-2 text-right font-medium">Books Tax</th>
                    <th className="px-3 py-2 text-right font-medium">Tax Diff</th>
                    <th className="px-3 py-2 text-left font-medium">Recon Status</th>
                    <th className="px-3 py-2 text-left font-medium min-w-[260px]">Issue / Mismatch Details</th>
                    <th className="px-4 py-2 text-right font-medium">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredReconRows.map((r, i) => {
                    const isExact = r.status === ReconStatus.EXACT_MATCH || r.status === ReconStatus.MANUALLY_MATCHED;
                    return (
                      <tr key={r.record?.id || r.purchase?.id || i} className="hover:bg-slate-50 align-top">
                        <td className="px-4 py-2 font-mono">
                          <div>{r.record?.supplierGstin || r.purchase?.supplierGstin || '—'}</div>
                          <div className="text-[11px] font-sans text-slate-500">
                            {r.record?.supplierName || r.purchase?.supplierName || ''}
                          </div>
                        </td>
                        <td className="px-3 py-2 font-mono">
                          <div>{r.record?.invoiceNumber || r.purchase?.invoiceNumber || '—'}</div>
                          {r.record?.invoiceNumber && r.purchase?.invoiceNumber && r.record.invoiceNumber !== r.purchase.invoiceNumber && (
                            <div className="text-[11px] text-amber-700">Books: {r.purchase.invoiceNumber}</div>
                          )}
                          <div className="text-[11px] text-slate-500">
                            {formatDateDDMMMYYYY(r.record?.invoiceDate || r.purchase?.invoiceDate)}
                          </div>
                        </td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums whitespace-nowrap">
                          {r.record ? formatINR(r.record.totalGst) : '—'}
                          {r.record && <div className="text-[11px] text-slate-500">Taxable: {formatINR(r.record.taxableValue)}</div>}
                        </td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums whitespace-nowrap">
                          {r.purchase ? formatINR(r.purchase.totalGst) : '—'}
                          {r.purchase && <div className="text-[11px] text-slate-500">Taxable: {formatINR(r.purchase.totalTaxable)}</div>}
                        </td>
                        <td className={`px-3 py-2 text-right font-mono tabular-nums whitespace-nowrap ${Math.abs(r.taxDiff) > 2 ? 'text-red-700 font-medium' : 'text-slate-600'}`}>
                          {formatINR(r.taxDiff)}
                        </td>
                        <td className="px-3 py-2 whitespace-nowrap"><StatusText status={r.status} /></td>
                        <td className="px-3 py-2 max-w-sm">
                          {isExact && r.issueDetails.length === 0 ? (
                            <span className="text-emerald-700">{r.issueSummary}</span>
                          ) : (
                            <ul className="space-y-0.5 text-[11.5px] leading-snug text-slate-700">
                              {(r.issueDetails.length > 0 ? r.issueDetails : [r.issueSummary]).map((msg, j) => (
                                <li key={j} className={isExact ? 'text-emerald-700' : 'text-amber-900'}>
                                  {r.issueDetails.length > 1 ? `• ${msg}` : msg}
                                </li>
                              ))}
                            </ul>
                          )}
                        </td>
                        <td className="px-4 py-2 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            {r.record && !isExact && (
                              <button
                                type="button"
                                onClick={() => handleManualMatch2B(r.record!.id, r.purchase?.id)}
                                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] border border-slate-300 rounded hover:bg-slate-100"
                              >
                                <Check className="w-3 h-3" /> Accept Match
                              </button>
                            )}
                            {r.record && (
                              <button
                                type="button"
                                onClick={() => setDelete2bTarget(r.record!)}
                                title="Delete imported GSTR-2B row"
                                className="p-1.5 rounded text-slate-500 hover:text-red-600 hover:bg-red-50"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                  {filteredReconRows.length === 0 && (
                    <tr>
                      <td colSpan={8} className="px-4 py-8 text-center text-slate-500">
                        {reconRows.length === 0
                          ? 'Download the Sample Template (.xlsx) and upload a GSTR-2B file, or record GST purchases to reconcile.'
                          : 'No reconciliation rows match the selected filter/search.'}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </SectionCard>
        </div>
      )}

      {/* 5. ITC MANAGEMENT */}
      {effectiveSubtab === 'itc' && (
        <SectionCard title="Input Tax Credit (ITC) Classification Register" noPad>
          <table className="w-full text-[12.5px]">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="px-4 py-2 text-left">Invoice No.</th>
                <th className="px-3 py-2 text-left">Supplier</th>
                <th className="px-3 py-2 text-right">Taxable</th>
                <th className="px-3 py-2 text-right">Total GST</th>
                <th className="px-4 py-2 text-left">ITC Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.purchases.filter((p) => p.totalGst > 0).map((p) => (
                <tr key={p.id}>
                  <td className="px-4 py-2 font-mono">{p.invoiceNumber}</td>
                  <td className="px-3 py-2">{p.supplierName}</td>
                  <td className="px-3 py-2 text-right font-mono tabular-nums">{formatINR(p.totalTaxable)}</td>
                  <td className="px-3 py-2 text-right font-mono tabular-nums">{formatINR(p.totalGst)}</td>
                  <td className="px-4 py-2"><StatusText status={p.itcEligibility || ItcEligibility.ELIGIBLE} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </SectionCard>
      )}

      {/* 6. LIABILITY & PAYMENT — Distinct head-wise offset, 12-month cash schedule & GST payment vouchers */}
      {effectiveSubtab === 'liability' && (
        <div className="space-y-4">
          <SectionCard
            title={`Tax-Head Liability & ITC Offset — ${periodLabel}`}
            meta="Breakdown across CGST, SGST/UTGST, IGST, and Reverse Charge (RCM)"
            noPad
          >
            <div className="overflow-x-auto">
              <table className="w-full text-[12.5px]">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="px-4 py-2 text-left font-medium">Tax Head</th>
                    <th className="px-3 py-2 text-right font-medium">Output Liability</th>
                    <th className="px-3 py-2 text-right font-medium">Eligible ITC</th>
                    <th className="px-4 py-2 text-right font-medium">Net Before Cash Ledger</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {headWiseLiability.map((row) => (
                    <tr key={row.head} className="hover:bg-slate-50">
                      <td className="px-4 py-2 font-medium">{row.head}</td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums">{formatINR(row.output)}</td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums text-emerald-700">{formatINR(row.itc)}</td>
                      <td className="px-4 py-2 text-right font-mono font-semibold tabular-nums">{formatINR(row.net)}</td>
                    </tr>
                  ))}
                  <tr className="bg-slate-100 font-semibold border-t border-slate-300">
                    <td className="px-4 py-2">TOTAL (Less Cash Ledger: {formatINR(totalCashLedgerBalance)})</td>
                    <td className="px-3 py-2 text-right font-mono">{formatINR(headWiseLiability.reduce((s, r) => s + r.output, 0))}</td>
                    <td className="px-3 py-2 text-right font-mono text-emerald-700">{formatINR(headWiseLiability.reduce((s, r) => s + r.itc, 0))}</td>
                    <td className="px-4 py-2 text-right font-mono text-[#0B5D6B]">{formatINR(netCashChallanPayable)}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </SectionCard>

          <SectionCard
            title={`Month-by-Month Liability & Filing Schedule — FY ${financialYear}`}
            meta="Monthly payable position alongside GSTR-1, GSTR-3B, and TDS/TCS claim status"
            noPad
          >
            <div className="overflow-x-auto">
              <table className="w-full text-[12px]">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="px-3.5 py-2 text-left font-medium">Month</th>
                    <th className="px-3 py-2 text-right font-medium">Output GST</th>
                    <th className="px-3 py-2 text-right font-medium">Eligible ITC</th>
                    <th className="px-3 py-2 text-right font-medium">Est. ECO TCS</th>
                    <th className="px-3 py-2 text-right font-medium">Cash Ledger</th>
                    <th className="px-3 py-2 text-right font-medium">Net Cash Due</th>
                    <th className="px-3 py-2 text-center font-medium">GSTR-1</th>
                    <th className="px-3 py-2 text-center font-medium">GSTR-3B</th>
                    <th className="px-3.5 py-2 text-center font-medium">TDS/TCS</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {monthlyGstRows.map((m) => (
                    <tr key={m.monthCode} className="hover:bg-slate-50">
                      <td className="px-3.5 py-2 font-medium">{m.monthLabel}</td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums">{formatINR(m.outputGst)}</td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums text-emerald-700">{formatINR(m.eligibleItc)}</td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-600">{formatINR(m.estTcs)}</td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums">{formatINR(m.cashLedger)}</td>
                      <td className={`px-3 py-2 text-right font-mono font-semibold tabular-nums ${m.netCashPayable > 0 ? 'text-amber-800' : 'text-emerald-700'}`}>
                        {formatINR(m.netCashPayable)}
                      </td>
                      <td className="px-3 py-2 text-center"><StatusText status={m.r1Status} /></td>
                      <td className="px-3 py-2 text-center"><StatusText status={m.r3bStatus} /></td>
                      <td className="px-3.5 py-2 text-center"><StatusText status={m.tdsTcsStatus} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </SectionCard>

          <SectionCard
            title={`GST Payment Vouchers Posted (${gstPaymentVouchers.length})`}
            meta="Accounting payment/journal entries referencing GST, CGST, SGST, IGST, or Challan"
            noPad
          >
            <div className="overflow-x-auto">
              <table className="w-full text-[12px]">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="px-4 py-2 text-left font-medium">Date</th>
                    <th className="px-3 py-2 text-left font-medium">Voucher No.</th>
                    <th className="px-3 py-2 text-left font-medium">Type</th>
                    <th className="px-3 py-2 text-left font-medium">Narration</th>
                    <th className="px-4 py-2 text-right font-medium">Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {gstPaymentVouchers.map((v) => (
                    <tr key={v.id} className="hover:bg-slate-50">
                      <td className="px-4 py-2 font-mono whitespace-nowrap">{formatDateDDMMMYYYY(v.voucherDate)}</td>
                      <td className="px-3 py-2">
                        <DocRefLink label={v.voucherNumber} target={{ kind: 'VOUCHER', id: v.id }} />
                      </td>
                      <td className="px-3 py-2 text-slate-600">{v.voucherType}</td>
                      <td className="px-3 py-2 max-w-md truncate">{v.narration}</td>
                      <td className="px-4 py-2 text-right font-mono tabular-nums font-medium">{formatINR(v.totalDebit)}</td>
                    </tr>
                  ))}
                  {gstPaymentVouchers.length === 0 && (
                    <tr>
                      <td colSpan={5} className="px-4 py-6 text-center text-slate-500">
                        No GST payment or challan vouchers recorded in this period. Post a Payment Voucher in Accounting to see it here.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </SectionCard>
        </div>
      )}

      {/* 7. GST REPORTS — Distinct Analytical & Export Hub */}
      {effectiveSubtab === 'reports' && (() => {
        const REPORT_DEFS: {
          key: GstReportKind;
          label: string;
          title: string;
          desc: string;
          cols: TableExportColumn[];
          rows: Record<string, unknown>[];
        }[] = [
          {
            key: 'monthly_summary',
            label: 'Monthly GST Summary',
            title: `Monthly GST Summary — FY ${financialYear}`,
            desc: 'Month-wise taxable sales, output GST, eligible ITC, estimated ECO TCS, and net cash payable.',
            cols: [
              { header: 'Month', key: 'monthLabel' },
              { header: 'Sales Taxable', key: 'outputTaxable', align: 'right' },
              { header: 'Output GST', key: 'outputGst', align: 'right' },
              { header: 'Purchase Taxable', key: 'purchaseTaxable', align: 'right' },
              { header: 'Eligible ITC', key: 'eligibleItc', align: 'right' },
              { header: 'Est. ECO TCS', key: 'estTcs', align: 'right' },
              { header: 'Net Cash Due', key: 'netCashPayable', align: 'right' },
            ],
            rows: monthlyGstRows,
          },
          {
            key: 'rate_summary',
            label: 'Rate-Wise Outward Tax',
            title: `Rate-Wise Outward Tax Summary — ${periodLabel}`,
            desc: 'Outward taxable value and CGST/SGST/IGST grouped by GST slab.',
            cols: [
              { header: 'GST Rate %', key: 'rate', align: 'right' },
              { header: 'Taxable Value', key: 'taxable', align: 'right' },
              { header: 'CGST', key: 'cgst', align: 'right' },
              { header: 'SGST', key: 'sgst', align: 'right' },
              { header: 'IGST', key: 'igst', align: 'right' },
              { header: 'Total Tax', key: 'totalTax', align: 'right' },
              { header: 'Share %', key: 'sharePct', align: 'right' },
            ],
            rows: rateWiseSummary,
          },
          {
            key: 'state_summary',
            label: 'State-Wise POS Summary',
            title: `State-Wise Place of Supply Summary — ${periodLabel}`,
            desc: 'Outward supplies grouped by Place of Supply state (intra-state vs inter-state).',
            cols: [
              { header: 'State', key: 'state' },
              { header: 'Code', key: 'stateCode' },
              { header: 'Supply Type', key: 'supplyType' },
              { header: 'Taxable', key: 'taxable', align: 'right' },
              { header: 'CGST', key: 'cgst', align: 'right' },
              { header: 'SGST', key: 'sgst', align: 'right' },
              { header: 'IGST', key: 'igst', align: 'right' },
              { header: 'Total Tax', key: 'totalTax', align: 'right' },
            ],
            rows: stateWiseSummary,
          },
          {
            key: 'supplier_itc',
            label: 'Supplier ITC Summary',
            title: `Supplier-Wise ITC Summary — ${periodLabel}`,
            desc: 'Input tax credit aggregated by vendor GSTIN (eligible vs ineligible/blocked).',
            cols: [
              { header: 'GSTIN', key: 'gstin' },
              { header: 'Supplier', key: 'supplierName' },
              { header: 'Bills', key: 'invoices', align: 'right' },
              { header: 'Taxable', key: 'taxable', align: 'right' },
              { header: 'Eligible ITC', key: 'eligibleItc', align: 'right' },
              { header: 'Blocked / Ineligible', key: 'blockedItc', align: 'right' },
            ],
            rows: supplierItcSummary,
          },
          {
            key: 'filing_log',
            label: 'Compliance Filing Log',
            title: `GST Compliance Filing & Reminder Log — FY ${financialYear}`,
            desc: 'Recorded filing dates, due dates, statuses, and notes across all returns and TDS/TCS claims.',
            cols: [
              { header: 'Month', key: 'monthLabel' },
              { header: 'Return / Claim', key: 'returnType' },
              { header: 'Due Date', key: 'dueDateFmt' },
              { header: 'Filed Date', key: 'filedDateFmt' },
              { header: 'Status', key: 'filingStatus' },
              { header: 'Notes / Reminder', key: 'notes' },
            ],
            rows: filedReturns.map((f) => ({
              monthLabel: getFyMonthLabel(f.month),
              returnType: f.returnType,
              dueDateFmt: f.dueDate ? formatDateDDMMMYYYY(f.dueDate) : '—',
              filedDateFmt: f.filedDate ? formatDateDDMMMYYYY(f.filedDate) : '—',
              filingStatus: f.filingStatus || (f.portalStatus === 'MANUALLY_RECORDED_FILED' ? 'FILED' : 'PENDING'),
              notes: f.notes || '',
            })),
          },
        ];

        const activeDef = REPORT_DEFS.find((d) => d.key === reportKind) || REPORT_DEFS[0];
        const fileBase = `GST_${activeDef.key}_${financialYear}`;

        return (
          <div className="space-y-4">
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
                </button>
              ))}
            </div>

            <SectionCard
              title={`${activeDef.title} (${activeDef.rows.length})`}
              meta={activeDef.desc}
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
                      exportReportToPdf(
                        activeDef.title,
                        periodLabel,
                        activeCompany,
                        activeDef.cols,
                        activeDef.rows,
                        fileBase,
                        activeDef.cols.length >= 7 ? 'landscape' : 'portrait',
                        { includeSignature: true }
                      )
                    }
                    className={btnPrimary}
                  >
                    PDF Report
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
                          if (c.key === 'sharePct') {
                            return (
                              <td key={c.key} className="px-3.5 py-2 text-right font-mono tabular-nums">
                                {Number(raw || 0).toFixed(1)}%
                              </td>
                            );
                          }
                          if (c.key === 'rate') {
                            return (
                              <td key={c.key} className="px-3.5 py-2 text-right font-mono tabular-nums">
                                {Number(raw || 0)}%
                              </td>
                            );
                          }
                          if (c.align === 'right' && typeof raw === 'number' && c.key !== 'invoices') {
                            return (
                              <td key={c.key} className="px-3.5 py-2 text-right font-mono tabular-nums">
                                {formatINR(raw)}
                              </td>
                            );
                          }
                          return (
                            <td
                              key={c.key}
                              className={`px-3.5 py-2 ${c.align === 'right' ? 'text-right font-mono tabular-nums' : ''}`}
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
                          No records available for this GST report in the selected period.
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
        open={!!deleteFilingTarget}
        title="Delete Filing / Reminder Entry"
        message={`Warning: Are you sure you want to delete the ${deleteFilingTarget?.returnType} entry for ${deleteFilingTarget ? getFyMonthLabel(deleteFilingTarget.month) : ''} (${deleteFilingTarget?.financialYear})? This action cannot be undone and will be recorded in the Audit Log.`}
        confirmLabel="Delete Entry"
        destructive
        onConfirm={handleDeleteFiling}
        onCancel={() => setDeleteFilingTarget(null)}
      />

      <ConfirmModal
        open={!!delete2bTarget}
        title="Delete GSTR-2B Record"
        message={`Warning: Permanently delete imported GSTR-2B row "${delete2bTarget?.invoiceNumber}" from ${delete2bTarget?.supplierName} (${delete2bTarget?.supplierGstin})? This action cannot be undone and will be recorded in the Audit Log.`}
        confirmLabel="Delete Record"
        destructive
        onConfirm={handleDelete2bRecord}
        onCancel={() => setDelete2bTarget(null)}
      />
    </div>
  );
}
