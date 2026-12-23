import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Award,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  FileText,
  TrendingUp,
} from 'lucide-react';
import {
  Area,
  AreaChart,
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
  DocStatus,
  ItcEligibility,
  PurchaseDocType,
  ReconStatus,
  SalesChannel,
  SalesDocType,
  VoucherType,
} from '../../types/erp.ts';
import { useErp } from '../../contexts/ErpContext.tsx';
import {
  computeFinancialStatements,
  computePartyAgeing,
  computePurchaseSummary,
  computeSalesSummary,
  computeTrialBalance,
  reconcileGstr2bAgainstPurchases,
} from '../../lib/accounting.ts';
import {
  exportBusinessOverviewPdf,
  exportReportToPdf,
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
  btnPrimary,
  btnSecondary,
  KpiTile,
  PageHeader,
  SectionCard,
  StatusText,
} from '../ui/ErpPrimitives.tsx';

const SUBTABS = [
  { key: 'overview', label: 'Business Overview' },
  { key: 'sales', label: 'Sales Analysis' },
  { key: 'purchases', label: 'Purchases & Expenses' },
  { key: 'audit', label: 'CA & Audit Pack' },
  { key: 'inventory', label: 'Inventory & Stock' },
];

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const CHART_COLORS = ['#0B5D6B', '#15803D', '#B45309', '#1E3A5F', '#0284C7', '#9333EA', '#DC2626'];

function getWeekdayName(isoDate: string): string {
  if (!isoDate) return 'Unknown';
  const d = new Date(`${isoDate.slice(0, 10)}T00:00:00`);
  if (Number.isNaN(d.getTime())) return 'Unknown';
  return WEEKDAYS[d.getDay()] || 'Unknown';
}

export function ReportsModule() {
  const {
    activeCompany,
    activeSubtab,
    data,
    financialYear,
    reportingMonth,
    customDateFrom,
    customDateTo,
    currencyCode,
    navigate,
    notify,
  } = useErp();

  const periodLabel = formatPeriodLabel(financialYear, reportingMonth, customDateFrom, customDateTo);
  const curCode = currencyCode || 'INR';
  const effectiveSubtab = SUBTABS.some((t) => t.key === activeSubtab) ? activeSubtab : 'overview';

  const [managementNote, setManagementNote] = useState('');
  const [exportingExecPdf, setExportingExecPdf] = useState(false);
  const [salesChannelFilter, setSalesChannelFilter] = useState<string>('ALL');
  const [salesTableView, setSalesTableView] = useState<'channel' | 'hsn' | 'state' | 'customer'>('channel');
  const [purchaseTableView, setPurchaseTableView] = useState<'expense' | 'vendor' | 'itc_audit'>('expense');
  const [inventoryTableView, setInventoryTableView] = useState<'valuation' | 'movement'>('valuation');

  // --- CORE FINANCIAL AGGREGATES ---
  const salesSum = useMemo(
    () => computeSalesSummary(data.salesInvoices, data.ecoTransactions, financialYear, reportingMonth),
    [data.salesInvoices, data.ecoTransactions, financialYear, reportingMonth, customDateFrom, customDateTo]
  );
  const purSum = useMemo(
    () => computePurchaseSummary(data.purchases, financialYear, reportingMonth),
    [data.purchases, financialYear, reportingMonth, customDateFrom, customDateTo]
  );
  const fs = useMemo(
    () => computeFinancialStatements(data, financialYear, reportingMonth),
    [data, financialYear, reportingMonth, customDateFrom, customDateTo]
  );
  const tb = useMemo(
    () => computeTrialBalance(data.ledgers, data.vouchers, financialYear, reportingMonth),
    [data.ledgers, data.vouchers, financialYear, reportingMonth, customDateFrom, customDateTo]
  );

  // Period-filtered records
  const periodInvoices = useMemo(
    () =>
      data.salesInvoices.filter(
        (i) =>
          i.status !== DocStatus.DRAFT &&
          i.status !== DocStatus.CANCELLED &&
          isDateInPeriod(i.invoiceDate, financialYear, reportingMonth)
      ),
    [data.salesInvoices, financialYear, reportingMonth, customDateFrom, customDateTo]
  );
  const periodEco = useMemo(
    () => data.ecoTransactions.filter((t) => isDateInPeriod(t.orderDate, financialYear, reportingMonth)),
    [data.ecoTransactions, financialYear, reportingMonth, customDateFrom, customDateTo]
  );
  const periodPurchases = useMemo(
    () =>
      data.purchases.filter(
        (p) =>
          p.status !== DocStatus.DRAFT &&
          p.status !== DocStatus.CANCELLED &&
          isDateInPeriod(p.invoiceDate, financialYear, reportingMonth)
      ),
    [data.purchases, financialYear, reportingMonth, customDateFrom, customDateTo]
  );
  const periodVouchers = useMemo(
    () =>
      data.vouchers.filter(
        (v) => v.status === 'POSTED' && isDateInPeriod(v.voucherDate, financialYear, reportingMonth)
      ),
    [data.vouchers, financialYear, reportingMonth, customDateFrom, customDateTo]
  );
  const periodMovements = useMemo(
    () => data.stockMovements.filter((m) => isDateInPeriod(m.movementDate, financialYear, reportingMonth)),
    [data.stockMovements, financialYear, reportingMonth, customDateFrom, customDateTo]
  );

  // Available channels for filter
  const availableChannels = useMemo(() => {
    const set = new Set<string>();
    periodInvoices.forEach((i) => set.add(i.channel === SalesChannel.B2B ? 'B2B / Direct' : 'Direct B2C'));
    periodEco.forEach((t) => set.add(t.eco || 'E-Commerce'));
    return Array.from(set).sort();
  }, [periodInvoices, periodEco]);

  // Unified Sales Analytics (works globally for Business Overview & filtered for Sales Analysis)
  const buildSalesAnalytics = (channelFilter: string) => {
    const channelMap = new Map<string, { channel: string; orders: number; gross: number; returns: number; netTaxable: number; gst: number }>();
    const hsnMap = new Map<string, { hsn: string; qty: number; gross: number; returns: number; netTaxable: number; tax: number }>();
    const stateMap = new Map<string, { state: string; orders: number; gross: number; returns: number; netTaxable: number; gst: number }>();
    const customerMap = new Map<string, { customer: string; gstin: string; docs: number; taxable: number; gst: number; total: number; paid: number; pending: number }>();
    const dayMap = new Map<string, { date: string; gross: number; returns: number; net: number }>();
    const weekdayMap = new Map<string, { day: string; orders: number; revenue: number; returns: number }>();
    WEEKDAYS.forEach((d) => weekdayMap.set(d, { day: d, orders: 0, revenue: 0, returns: 0 }));

    const addDay = (date: string, gross: number, returns: number) => {
      const k = (date || '').slice(0, 10);
      if (!k) return;
      const cur = dayMap.get(k) || { date: k, gross: 0, returns: 0, net: 0 };
      cur.gross = round2(cur.gross + gross);
      cur.returns = round2(cur.returns + returns);
      cur.net = round2(cur.gross - cur.returns);
      dayMap.set(k, cur);

      const wd = getWeekdayName(k);
      const wc = weekdayMap.get(wd);
      if (wc) {
        if (gross > 0) wc.orders += 1;
        wc.revenue = round2(wc.revenue + gross - returns);
        wc.returns = round2(wc.returns + returns);
      }
    };

    periodInvoices.forEach((inv) => {
      const ch = inv.channel === SalesChannel.B2B ? 'B2B / Direct' : 'Direct B2C';
      if (channelFilter !== 'ALL' && ch !== channelFilter) return;
      const isRet = inv.docType === SalesDocType.CREDIT_NOTE;
      const sign = isRet ? -1 : 1;

      const cRec = channelMap.get(ch) || { channel: ch, orders: 0, gross: 0, returns: 0, netTaxable: 0, gst: 0 };
      if (!isRet) {
        cRec.orders += 1;
        cRec.gross = round2(cRec.gross + inv.totalTaxable);
      } else {
        cRec.returns = round2(cRec.returns + Math.abs(inv.totalTaxable));
      }
      cRec.netTaxable = round2(cRec.gross - cRec.returns);
      cRec.gst = round2(cRec.gst + sign * inv.totalGst);
      channelMap.set(ch, cRec);

      const stName = inv.placeOfSupply || 'Unspecified';
      const sRec = stateMap.get(stName) || { state: stName, orders: 0, gross: 0, returns: 0, netTaxable: 0, gst: 0 };
      if (!isRet) {
        sRec.orders += 1;
        sRec.gross = round2(sRec.gross + inv.totalTaxable);
      } else {
        sRec.returns = round2(sRec.returns + Math.abs(inv.totalTaxable));
      }
      sRec.netTaxable = round2(sRec.gross - sRec.returns);
      sRec.gst = round2(sRec.gst + sign * inv.totalGst);
      stateMap.set(stName, sRec);

      (inv.items || []).forEach((ln) => {
        const hsn = (ln.hsnSac || 'UNSPECIFIED').trim();
        const hRec = hsnMap.get(hsn) || { hsn, qty: 0, gross: 0, returns: 0, netTaxable: 0, tax: 0 };
        const amt = Math.abs(Number(ln.taxableValue || 0));
        const tx = Math.abs(Number(ln.cgst || 0) + Number(ln.sgst || 0) + Number(ln.igst || 0));
        hRec.qty = round2(hRec.qty + sign * Number(ln.qty || 0));
        if (!isRet) hRec.gross = round2(hRec.gross + amt);
        else hRec.returns = round2(hRec.returns + amt);
        hRec.netTaxable = round2(hRec.gross - hRec.returns);
        hRec.tax = round2(hRec.tax + sign * tx);
        hsnMap.set(hsn, hRec);
      });

      const custKey = (inv.customerGstin || inv.customerName || 'Walk-in').toUpperCase();
      const cust = customerMap.get(custKey) || {
        customer: inv.customerName || 'Walk-in Customer',
        gstin: inv.customerGstin || '—',
        docs: 0,
        taxable: 0,
        gst: 0,
        total: 0,
        paid: 0,
        pending: 0,
      };
      cust.docs += 1;
      cust.taxable = round2(cust.taxable + sign * inv.totalTaxable);
      cust.gst = round2(cust.gst + sign * inv.totalGst);
      cust.total = round2(cust.total + sign * inv.grandTotal);
      if (!isRet) {
        const paid = Number(inv.paidAmount || 0);
        cust.paid = round2(cust.paid + paid);
        cust.pending = round2(cust.pending + Math.max(0, inv.grandTotal - paid));
      }
      customerMap.set(custKey, cust);

      addDay(inv.invoiceDate, isRet ? 0 : inv.totalTaxable, isRet ? Math.abs(inv.totalTaxable) : 0);
    });

    periodEco.forEach((tx) => {
      const ch = tx.eco || 'E-Commerce';
      if (channelFilter !== 'ALL' && ch !== channelFilter) return;
      const isRet = tx.transactionType === 'SALES RETURN';
      const amt = Math.abs(Number(tx.taxableValue || 0));
      const gst = Math.abs(Number(tx.gst || 0));
      const sign = isRet ? -1 : 1;

      const cRec = channelMap.get(ch) || { channel: ch, orders: 0, gross: 0, returns: 0, netTaxable: 0, gst: 0 };
      if (!isRet) {
        cRec.orders += 1;
        cRec.gross = round2(cRec.gross + amt);
      } else {
        cRec.returns = round2(cRec.returns + amt);
      }
      cRec.netTaxable = round2(cRec.gross - cRec.returns);
      cRec.gst = round2(cRec.gst + sign * gst);
      channelMap.set(ch, cRec);

      const hsn = (tx.hsn || 'UNSPECIFIED').trim();
      const hRec = hsnMap.get(hsn) || { hsn, qty: 0, gross: 0, returns: 0, netTaxable: 0, tax: 0 };
      hRec.qty = round2(hRec.qty + sign * Math.abs(Number(tx.qty || 0)));
      if (!isRet) hRec.gross = round2(hRec.gross + amt);
      else hRec.returns = round2(hRec.returns + amt);
      hRec.netTaxable = round2(hRec.gross - hRec.returns);
      hRec.tax = round2(hRec.tax + sign * gst);
      hsnMap.set(hsn, hRec);

      const stName = tx.state || 'Unspecified';
      const sRec = stateMap.get(stName) || { state: stName, orders: 0, gross: 0, returns: 0, netTaxable: 0, gst: 0 };
      if (!isRet) {
        sRec.orders += 1;
        sRec.gross = round2(sRec.gross + amt);
      } else {
        sRec.returns = round2(sRec.returns + amt);
      }
      sRec.netTaxable = round2(sRec.gross - sRec.returns);
      sRec.gst = round2(sRec.gst + sign * gst);
      stateMap.set(stName, sRec);

      addDay(tx.orderDate, isRet ? 0 : amt, isRet ? amt : 0);
    });

    const channelRows = Array.from(channelMap.values())
      .map((c) => ({
        ...c,
        returnRate: c.gross > 0 ? round2((c.returns / c.gross) * 100) : 0,
        avgOrder: c.orders > 0 ? round2(c.gross / c.orders) : 0,
      }))
      .sort((a, b) => b.netTaxable - a.netTaxable);

    const totalNetHsn = Array.from(hsnMap.values()).reduce((s, h) => s + Math.max(0, h.netTaxable), 0) || 1;
    const hsnRows = Array.from(hsnMap.values())
      .map((h) => ({
        ...h,
        returnRate: h.gross > 0 ? round2((h.returns / h.gross) * 100) : 0,
        sharePct: round2((Math.max(0, h.netTaxable) / totalNetHsn) * 100),
      }))
      .sort((a, b) => b.netTaxable - a.netTaxable);

    const stateRows = Array.from(stateMap.values())
      .map((s) => ({
        ...s,
        returnRate: s.gross > 0 ? round2((s.returns / s.gross) * 100) : 0,
      }))
      .sort((a, b) => b.netTaxable - a.netTaxable);

    const customerRows = Array.from(customerMap.values()).sort((a, b) => b.total - a.total);
    const dailyRows = Array.from(dayMap.values()).sort((a, b) => a.date.localeCompare(b.date));
    const weekdayOrder = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
    const weekdayRows = weekdayOrder.map((d) => {
      const rec = weekdayMap.get(d) || { day: d, orders: 0, revenue: 0, returns: 0 };
      return {
        ...rec,
        avgOrder: rec.orders > 0 ? round2(rec.revenue / rec.orders) : 0,
      };
    });

    const grossTotal = round2(channelRows.reduce((s, c) => s + c.gross, 0));
    const returnsTotal = round2(channelRows.reduce((s, c) => s + c.returns, 0));
    const netTotal = round2(channelRows.reduce((s, c) => s + c.netTaxable, 0));
    const overallReturnRate = grossTotal > 0 ? round2((returnsTotal / grossTotal) * 100) : 0;
    const totalOrders = channelRows.reduce((s, c) => s + c.orders, 0);
    const bestWeekday = [...weekdayRows].sort((a, b) => b.revenue - a.revenue)[0];

    return {
      channelRows,
      hsnRows,
      stateRows,
      customerRows,
      dailyRows,
      weekdayRows,
      grossTotal,
      returnsTotal,
      netTotal,
      overallReturnRate,
      totalOrders,
      bestWeekday,
    };
  };

  const allSales = useMemo(() => buildSalesAnalytics('ALL'), [periodInvoices, periodEco]);
  const filteredSales = useMemo(
    () => (salesChannelFilter === 'ALL' ? allSales : buildSalesAnalytics(salesChannelFilter)),
    [salesChannelFilter, allSales, periodInvoices, periodEco]
  );

  // --- GST & PAYMENT SNAPSHOT ---
  const gstCashBalance = useMemo(() => {
    const doc = data.gstFilings.find(
      (f) => f.status === 'CASH_LEDGER' && f.financialYear === financialYear && f.month === reportingMonth
    );
    return round2(
      Number(doc?.cashLedgerTds || 0) +
        Number(doc?.cashLedgerTcs || 0) +
        Number(doc?.cashLedgerOther || 0)
    );
  }, [data.gstFilings, financialYear, reportingMonth]);

  const gstPaymentsPaid = useMemo(() => {
    return round2(
      periodVouchers
        .filter((v) => {
          const isPay = v.voucherType === VoucherType.PAYMENT;
          const hay = `${v.narration} ${v.lines.map((l) => l.ledgerName).join(' ')}`.toLowerCase();
          return isPay && (hay.includes('gst') || hay.includes('cgst') || hay.includes('sgst') || hay.includes('igst') || hay.includes('challan'));
        })
        .reduce((s, v) => s + Number(v.totalDebit || 0), 0)
    );
  }, [periodVouchers]);

  const netGstPayableAfterItc = round2(Math.max(0, salesSum.outputGstCollected - purSum.eligibleItc));
  const netCashChallanDue = round2(Math.max(0, netGstPayableAfterItc - gstCashBalance));

  const overdueReturns = useMemo(() => {
    const today = new Date(`${todayISO()}T00:00:00`).getTime();
    return data.gstFilings.filter((f) => {
      if (f.status === 'CASH_LEDGER' || f.financialYear !== financialYear) return false;
      const st = f.filingStatus || (f.portalStatus === 'MANUALLY_RECORDED_FILED' ? 'FILED' : 'PENDING');
      if (st !== 'PENDING' || !f.dueDate) return false;
      return new Date(`${f.dueDate}T00:00:00`).getTime() < today;
    });
  }, [data.gstFilings, financialYear]);

  // --- PURCHASE & EXPENSE ANALYTICS ---
  const purchaseAnalytics = useMemo(() => {
    const expMap = new Map<string, { category: string; bills: number; taxable: number; gst: number; total: number }>();
    const vendorMap = new Map<string, { vendor: string; gstin: string; bills: number; taxable: number; gst: number; total: number; eligibleItc: number }>();
    const itcMap = new Map<string, { status: string; amount: number }>([
      ['ELIGIBLE', { status: 'ELIGIBLE', amount: 0 }],
      ['BLOCKED', { status: 'BLOCKED', amount: 0 }],
      ['INELIGIBLE', { status: 'INELIGIBLE', amount: 0 }],
      ['PENDING_RECON', { status: 'PENDING_RECON', amount: 0 }],
    ]);

    periodPurchases.forEach((p) => {
      const isRet = p.docType === PurchaseDocType.PURCHASE_RETURN || p.docType === PurchaseDocType.DEBIT_NOTE;
      const sign = isRet ? -1 : 1;
      const cat = p.expenseCategory || (p.docType === PurchaseDocType.EXPENSE_BILL ? 'General Expense' : 'Inventory / Stock Purchases');
      const er = expMap.get(cat) || { category: cat, bills: 0, taxable: 0, gst: 0, total: 0 };
      er.bills += 1;
      er.taxable = round2(er.taxable + sign * p.totalTaxable);
      er.gst = round2(er.gst + sign * p.totalGst);
      er.total = round2(er.total + sign * p.grandTotal);
      expMap.set(cat, er);

      const vk = (p.supplierGstin || p.supplierName || 'Vendor').toUpperCase();
      const vr = vendorMap.get(vk) || { vendor: p.supplierName, gstin: p.supplierGstin || '—', bills: 0, taxable: 0, gst: 0, total: 0, eligibleItc: 0 };
      vr.bills += 1;
      vr.taxable = round2(vr.taxable + sign * p.totalTaxable);
      vr.gst = round2(vr.gst + sign * p.totalGst);
      vr.total = round2(vr.total + sign * p.grandTotal);
      if ((p.itcEligibility || ItcEligibility.ELIGIBLE) === ItcEligibility.ELIGIBLE) {
        vr.eligibleItc = round2(vr.eligibleItc + sign * p.totalGst);
      }
      vendorMap.set(vk, vr);

      if (p.totalGst > 0) {
        const itcKey = p.itcEligibility || ItcEligibility.ELIGIBLE;
        const ir = itcMap.get(itcKey) || { status: itcKey, amount: 0 };
        ir.amount = round2(ir.amount + sign * p.totalGst);
        itcMap.set(itcKey, ir);
      }
    });

    const totalExp = Array.from(expMap.values()).reduce((s, x) => s + Math.max(0, x.total), 0) || 1;
    const expenseRows = Array.from(expMap.values())
      .map((x) => ({ ...x, sharePct: round2((Math.max(0, x.total) / totalExp) * 100) }))
      .sort((a, b) => b.total - a.total);
    const vendorRows = Array.from(vendorMap.values()).sort((a, b) => b.total - a.total);
    const itcPie = Array.from(itcMap.values()).filter((x) => x.amount > 0).map((x) => ({ name: x.status.replace('_', ' '), value: x.amount }));
    return { expenseRows, vendorRows, itcPie };
  }, [periodPurchases]);

  // --- INVENTORY ANALYTICS ---
  const inventoryAnalytics = useMemo(() => {
    const valuationRows = data.items.map((item) => {
      const rate = Number(item.avgCost || item.purchasePrice || 0);
      const val = round2(Math.max(0, Number(item.currentStock || 0)) * rate);
      const status =
        item.currentStock <= 0
          ? 'OUT OF STOCK'
          : item.currentStock <= (item.reorderLevel || 5)
            ? 'LOW STOCK'
            : 'HEALTHY';
      return {
        code: item.code,
        name: item.name,
        hsn: item.hsnSac || '—',
        qty: round2(item.currentStock || 0),
        reorderLevel: item.reorderLevel || 0,
        avgCost: round2(rate),
        stockValue: val,
        status,
      };
    });

    const mvMap = new Map<string, { code: string; name: string; qtyIn: number; qtyOut: number; net: number; valueIn: number; valueOut: number }>();
    periodMovements.forEach((mv) => {
      const cur = mvMap.get(mv.itemId) || { code: mv.itemCode, name: mv.itemName, qtyIn: 0, qtyOut: 0, net: 0, valueIn: 0, valueOut: 0 };
      cur.qtyIn = round2(cur.qtyIn + Number(mv.qtyIn || 0));
      cur.qtyOut = round2(cur.qtyOut + Number(mv.qtyOut || 0));
      cur.net = round2(cur.qtyIn - cur.qtyOut);
      if (mv.qtyIn > 0) cur.valueIn = round2(cur.valueIn + Number(mv.value || 0));
      if (mv.qtyOut > 0) cur.valueOut = round2(cur.valueOut + Number(mv.value || 0));
      mvMap.set(mv.itemId, cur);
    });
    const movementRows = Array.from(mvMap.values()).sort((a, b) => b.qtyOut - a.qtyOut);

    const lowStock = valuationRows.filter((i) => i.status === 'LOW STOCK' || i.status === 'OUT OF STOCK');
    const outOfStockCount = valuationRows.filter((i) => i.status === 'OUT OF STOCK').length;
    const totalValue = round2(valuationRows.reduce((s, i) => s + i.stockValue, 0));
    const topValueChart = [...valuationRows]
      .sort((a, b) => b.stockValue - a.stockValue)
      .slice(0, 7)
      .map((i) => ({ name: i.name.length > 16 ? `${i.name.slice(0, 15)}…` : i.name, Value: i.stockValue }));
    return { valuationRows, movementRows, lowStock, outOfStockCount, totalValue, topValueChart };
  }, [data.items, periodMovements]);

  // --- CA & AUDIT CONTROLS ---
  const reconRows = useMemo(
    () => reconcileGstr2bAgainstPurchases(data.gstr2bRecords, data.purchases),
    [data.gstr2bRecords, data.purchases]
  );
  const reconMismatchCount = reconRows.filter(
    (r) => r.status !== ReconStatus.EXACT_MATCH && r.status !== ReconStatus.MANUALLY_MATCHED
  ).length;
  const voucherExceptions = useMemo(
    () =>
      periodVouchers.filter(
        (v) => Math.abs(v.totalDebit - v.totalCredit) > 0.02 || !v.narration?.trim() || (v.totalDebit === 0 && v.totalCredit === 0)
      ),
    [periodVouchers]
  );
  const receivableAgeing = useMemo(
    () =>
      computePartyAgeing('CUSTOMER', data.parties, data.salesInvoices, data.purchases).map((r) => ({
        ...r,
        partyName: r.party.name,
      })),
    [data.parties, data.salesInvoices, data.purchases]
  );
  const payableAgeing = useMemo(
    () =>
      computePartyAgeing('VENDOR', data.parties, data.salesInvoices, data.purchases).map((r) => ({
        ...r,
        partyName: r.party.name,
      })),
    [data.parties, data.salesInvoices, data.purchases]
  );
  const overdue90Receivables = round2(receivableAgeing.reduce((s, r) => s + r.b61_90 + r.b90plus, 0));
  const auditChecks = useMemo(() => {
    const revDiff = round2(fs.totalRevenue - salesSum.netTaxableSales);
    const purLedgerTotal = round2(
      tb.rows
        .filter((r) => r.group.toLowerCase().includes('purchase'))
        .reduce((s, r) => s + r.periodDr - r.periodCr, 0)
    );
    const purDiff = round2(purLedgerTotal - purSum.netPurchases);
    return [
      {
        control: 'Trial Balance Equilibrium (Dr = Cr)',
        status: tb.isBalanced ? 'PASS' : 'FAIL',
        detail: tb.isBalanced
          ? `Balanced at ${formatINR(tb.totalClosingDr)}`
          : `Imbalance of ${formatINR(tb.difference)} — review vouchers`,
      },
      {
        control: 'Balance Sheet Check (Assets = L + E)',
        status: Math.abs(fs.bsDiff) <= 1 ? 'PASS' : 'WARN',
        detail:
          Math.abs(fs.bsDiff) <= 1
            ? 'Balance Sheet tallies accurately'
            : `Difference of ${formatINR(fs.bsDiff)}`,
      },
      {
        control: 'Voucher Hygiene (Balanced / Narrated / Non-zero)',
        status: voucherExceptions.length === 0 ? 'PASS' : 'WARN',
        detail:
          voucherExceptions.length === 0
            ? `All ${periodVouchers.length} vouchers pass audit hygiene`
            : `${voucherExceptions.length} voucher(s) flagged for review`,
      },
      {
        control: 'GSTR-2B vs Purchase Register Reconciliation',
        status: reconMismatchCount === 0 ? 'PASS' : 'WARN',
        detail:
          reconRows.length === 0
            ? 'No GSTR-2B imported yet for cross-check'
            : reconMismatchCount === 0
              ? 'All imported 2B entries match books'
              : `${reconMismatchCount} mismatch / missing record(s) require action`,
      },
      {
        control: 'Sales Register vs Books Revenue Tie-Out',
        status: Math.abs(revDiff) <= 5 ? 'PASS' : 'REVIEW',
        detail: `Register: ${formatINR(salesSum.netTaxableSales)} · Books: ${formatINR(fs.totalRevenue)} (Diff: ${formatINR(revDiff)})`,
      },
      {
        control: 'Purchase Register vs Purchase Ledger Tie-Out',
        status: Math.abs(purDiff) <= 5 ? 'PASS' : 'REVIEW',
        detail: `Register: ${formatINR(purSum.netPurchases)} · Ledger: ${formatINR(purLedgerTotal)} (Diff: ${formatINR(purDiff)})`,
      },
    ];
  }, [tb, fs, voucherExceptions, periodVouchers.length, reconRows.length, reconMismatchCount, salesSum.netTaxableSales, purSum.netPurchases]);

  // --- AUTOMATIC EXECUTIVE INSIGHTS (WHAT WENT WELL vs REQUIRES ATTENTION) ---
  const grossMarginPct = salesSum.netTaxableSales > 0 ? round2((fs.grossProfit / salesSum.netTaxableSales) * 100) : 0;
  const netMarginPct = salesSum.netTaxableSales > 0 ? round2((fs.netProfit / salesSum.netTaxableSales) * 100) : 0;

  const executiveInsights = useMemo(() => {
    const good: string[] = [];
    const attention: string[] = [];

    if (allSales.channelRows.length > 0) {
      const topCh = allSales.channelRows[0];
      good.push(`Top sales channel: ${topCh.channel} generated ${formatINR(topCh.netTaxable)} net taxable revenue (${topCh.orders} orders/docs).`);
      const lowRet = allSales.channelRows.find((c) => c.gross > 0 && c.returnRate <= 5);
      if (lowRet) good.push(`Healthy retention on ${lowRet.channel}: return rate is just ${lowRet.returnRate.toFixed(1)}%.`);
    }
    if (allSales.bestWeekday && allSales.bestWeekday.revenue > 0) {
      good.push(`Best weekday for sales: ${allSales.bestWeekday.day} (${formatINR(allSales.bestWeekday.revenue)} net, avg ${formatINR(allSales.bestWeekday.avgOrder)}/order).`);
    }
    if (allSales.stateRows.length > 0) {
      const topSt = allSales.stateRows[0];
      good.push(`Top market state: ${topSt.state} with ${formatINR(topSt.netTaxable)} net revenue across ${topSt.orders} order(s).`);
    }
    if (allSales.hsnRows.length > 0) {
      const topH = allSales.hsnRows[0];
      good.push(`Best-performing HSN/product group: ${topH.hsn} (${formatINR(topH.netTaxable)} net, ${topH.sharePct.toFixed(1)}% share).`);
    }
    if (fs.netProfit > 0) {
      good.push(`Profitable period with Net Profit of ${formatINR(fs.netProfit)} (${netMarginPct.toFixed(1)}% net margin).`);
    }
    if (tb.isBalanced) {
      good.push(`Accounting books are fully balanced (Trial Balance Dr = Cr at ${formatINR(tb.totalClosingDr)}).`);
    }

    // Attention points
    if (allSales.overallReturnRate > 12) {
      attention.push(`High overall sales return rate of ${allSales.overallReturnRate.toFixed(1)}% (${formatINR(allSales.returnsTotal)}). Investigate quality/sizing & courier RTO.`);
    }
    const highRetHsn = allSales.hsnRows.find((h) => h.gross > 1000 && h.returnRate > 15);
    if (highRetHsn) {
      attention.push(`HSN ${highRetHsn.hsn} has an elevated return rate of ${highRetHsn.returnRate.toFixed(1)}% (${formatINR(highRetHsn.returns)} returned).`);
    }
    const highRetState = allSales.stateRows.find((s) => s.gross > 1000 && s.returnRate > 18);
    if (highRetState) {
      attention.push(`State ${highRetState.state} shows ${highRetState.returnRate.toFixed(1)}% returns — review delivery SLA/COD risk.`);
    }
    if (fs.netProfit < 0) {
      attention.push(`Operating at a net loss of ${formatINR(Math.abs(fs.netProfit))} this period — review top indirect expenses and margins.`);
    }
    if (netCashChallanDue > 0) {
      attention.push(`Estimated net GST cash challan payable: ${formatINR(netCashChallanDue)} after ITC & cash ledger credits.`);
    }
    if (overdueReturns.length > 0) {
      attention.push(`${overdueReturns.length} GST return/reminder item(s) are overdue — check GST Overview Compliance Tracker.`);
    }
    if (reconMismatchCount > 0) {
      attention.push(`${reconMismatchCount} GSTR-2B mismatch / missing record(s) need follow-up to protect ITC claims.`);
    }
    if (inventoryAnalytics.lowStock.length > 0) {
      attention.push(`${inventoryAnalytics.lowStock.length} inventory item(s) are low or out of stock (${inventoryAnalytics.outOfStockCount} out of stock).`);
    }
    if (overdue90Receivables > 0) {
      attention.push(`${formatINR(overdue90Receivables)} in customer receivables is aged 60+ days — prioritize collections.`);
    }
    if (!tb.isBalanced) {
      attention.push(`Trial Balance is out of balance by ${formatINR(tb.difference)} — CA audit check required.`);
    }

    return { good, attention };
  }, [
    allSales,
    fs.netProfit,
    netMarginPct,
    tb,
    netCashChallanDue,
    overdueReturns.length,
    reconMismatchCount,
    inventoryAnalytics.lowStock.length,
    inventoryAnalytics.outOfStockCount,
    overdue90Receivables,
  ]);

  const handleDownloadExecutivePdf = async () => {
    setExportingExecPdf(true);
    try {
      await exportBusinessOverviewPdf(
        activeCompany,
        {
          periodLabel,
          financialYear,
          kpis: [
            { label: 'Net Taxable Sales', value: formatINR(salesSum.netTaxableSales), sub: `${allSales.totalOrders} orders/docs` },
            { label: 'Sales Returns', value: formatINR(allSales.returnsTotal), sub: `${allSales.overallReturnRate.toFixed(1)}% return rate` },
            { label: 'Purchases & Expenses', value: formatINR(purSum.netPurchases + purSum.totalExpenses), sub: `${periodPurchases.length} bills` },
            { label: 'Net Profit / (Loss)', value: formatINR(fs.netProfit), sub: `${netMarginPct.toFixed(1)}% margin` },
            { label: 'Output GST', value: formatINR(salesSum.outputGstCollected), sub: `Net tax on sales` },
            { label: 'Eligible ITC', value: formatINR(purSum.eligibleItc), sub: `Input tax credit` },
            { label: 'Net GST Cash Due', value: formatINR(netCashChallanDue), sub: `Paid: ${formatINR(gstPaymentsPaid)}` },
            { label: 'Cash & Bank Balance', value: formatINR(fs.cashBalance + fs.bankBalance), sub: `Working Cap: ${formatINR(fs.workingCapital)}` },
          ],
          channelRows: allSales.channelRows,
          topHsnRows: allSales.hsnRows,
          topStateRows: allSales.stateRows,
          weekdayRows: allSales.weekdayRows,
          financialSummaryPairs: [
            ['Gross Taxable Sales', formatINR(allSales.grossTotal)],
            ['Less: Sales Returns / CN', `- ${formatINR(allSales.returnsTotal)}`],
            ['Net Taxable Revenue', formatINR(salesSum.netTaxableSales)],
            ['Net Stock Purchases', formatINR(purSum.netPurchases)],
            ['Operating Expenses', formatINR(purSum.totalExpenses)],
            ['Gross Profit', `${formatINR(fs.grossProfit)} (${grossMarginPct.toFixed(1)}%)`],
            ['Net Profit / (Loss)', `${formatINR(fs.netProfit)} (${netMarginPct.toFixed(1)}%)`],
          ],
          gstSummaryPairs: [
            ['Output GST Collected', formatINR(salesSum.outputGstCollected)],
            ['Less: Eligible Input Tax Credit', `- ${formatINR(purSum.eligibleItc)}`],
            ['Reverse Charge Liability (RCM)', formatINR(purSum.rcmLiability)],
            ['Cash Ledger (TDS / TCS / Other)', formatINR(gstCashBalance)],
            ['GST Payments Posted (Period)', formatINR(gstPaymentsPaid)],
            ['Ineligible / Blocked ITC', formatINR(purSum.ineligibleItc + purSum.blockedItc)],
            ['Net Cash Challan Required', formatINR(netCashChallanDue)],
          ],
          highlightsGood: executiveInsights.good,
          highlightsAttention: executiveInsights.attention,
          managementNote,
        },
        `Business_Overview_${periodLabel.replace(/[^a-zA-Z0-9_-]/g, '_')}`
      );
      notify('success', 'Executive Business Overview PDF downloaded.');
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to generate Business Overview PDF.');
    } finally {
      setExportingExecPdf(false);
    }
  };

  // --- STATUTORY CA EXPORT PACK ITEMS ---
  const auditExportPack = [
    {
      title: 'Trial Balance (Audit Format)',
      desc: 'Opening, period Dr/Cr movements, and closing balances for every active ledger.',
      cols: [
        { header: 'Code', key: 'code' },
        { header: 'Ledger', key: 'name' },
        { header: 'Group', key: 'group' },
        { header: 'Period Dr', key: 'periodDr', align: 'right' as const },
        { header: 'Period Cr', key: 'periodCr', align: 'right' as const },
        { header: 'Closing Dr', key: 'closingDr', align: 'right' as const },
        { header: 'Closing Cr', key: 'closingCr', align: 'right' as const },
      ],
      rows: tb.rows,
      file: `Audit_Trial_Balance_${financialYear}`,
    },
    {
      title: 'Journal / Day Book Register',
      desc: 'Complete posted double-entry vouchers for audit vouching & verification.',
      cols: [
        { header: 'Date', key: 'date' },
        { header: 'Voucher No.', key: 'voucherNumber' },
        { header: 'Type', key: 'voucherType' },
        { header: 'Party', key: 'partyName' },
        { header: 'Narration', key: 'narration' },
        { header: 'Debit', key: 'totalDebit', align: 'right' as const },
        { header: 'Credit', key: 'totalCredit', align: 'right' as const },
      ],
      rows: periodVouchers.map((v) => ({ ...v, date: formatDateDDMMMYYYY(v.voucherDate), partyName: v.partyName || '' })),
      file: `Audit_Day_Book_${financialYear}`,
    },
    {
      title: 'Debtors Ageing (Receivables)',
      desc: 'Customer-wise overdue ageing buckets (0–30, 31–60, 61–90, 90+ days).',
      cols: [
        { header: 'Customer', key: 'partyName' },
        { header: '0-30 Days', key: 'b0_30', align: 'right' as const },
        { header: '31-60 Days', key: 'b31_60', align: 'right' as const },
        { header: '61-90 Days', key: 'b61_90', align: 'right' as const },
        { header: '90+ Days', key: 'b90plus', align: 'right' as const },
        { header: 'Total Pending', key: 'total', align: 'right' as const },
      ],
      rows: receivableAgeing,
      file: `Audit_Debtors_Ageing_${financialYear}`,
    },
    {
      title: 'Creditors Ageing (Payables)',
      desc: 'Supplier-wise outstanding ageing buckets for statutory balance confirmation.',
      cols: [
        { header: 'Supplier', key: 'partyName' },
        { header: '0-30 Days', key: 'b0_30', align: 'right' as const },
        { header: '31-60 Days', key: 'b31_60', align: 'right' as const },
        { header: '61-90 Days', key: 'b61_90', align: 'right' as const },
        { header: '90+ Days', key: 'b90plus', align: 'right' as const },
        { header: 'Total Pending', key: 'total', align: 'right' as const },
      ],
      rows: payableAgeing,
      file: `Audit_Creditors_Ageing_${financialYear}`,
    },
    {
      title: 'Complete Sales Register (B2B + B2C + ECO)',
      desc: 'All finalised invoices, credit notes, and e-commerce orders for tax audit.',
      cols: [
        { header: 'Date', key: 'date' },
        { header: 'Doc No', key: 'docNo' },
        { header: 'Channel', key: 'channel' },
        { header: 'Party / State', key: 'party' },
        { header: 'Taxable', key: 'taxable', align: 'right' as const },
        { header: 'GST', key: 'gst', align: 'right' as const },
      ],
      rows: [
        ...periodInvoices.map((i) => ({
          date: formatDateDDMMMYYYY(i.invoiceDate),
          docNo: i.invoiceNumber,
          channel: i.channel,
          party: i.customerName,
          taxable: i.docType === SalesDocType.CREDIT_NOTE ? -i.totalTaxable : i.totalTaxable,
          gst: i.docType === SalesDocType.CREDIT_NOTE ? -i.totalGst : i.totalGst,
        })),
        ...periodEco.map((t) => ({
          date: formatDateDDMMMYYYY(t.orderDate),
          docNo: t.orderNumber,
          channel: t.eco,
          party: t.state,
          taxable: t.transactionType === 'SALES RETURN' ? -Math.abs(t.taxableValue) : t.taxableValue,
          gst: t.transactionType === 'SALES RETURN' ? -Math.abs(t.gst) : t.gst,
        })),
      ],
      file: `Audit_Sales_Register_${financialYear}`,
    },
    {
      title: 'System Audit Trail Log',
      desc: 'Timestamped log of every create, edit, cancel, and delete action by user.',
      cols: [
        { header: 'Module', key: 'module' },
        { header: 'Action', key: 'action' },
        { header: 'User', key: 'userEmail' },
        { header: 'Summary', key: 'summary' },
      ],
      rows: data.auditLogs,
      file: `Audit_Trail_Log_${financialYear}`,
    },
  ];

  // Dynamic Sales Table definition
  const salesActiveTable: { title: string; cols: TableExportColumn[]; rows: Record<string, unknown>[] } =
    salesTableView === 'channel'
      ? {
          title: 'Channel & E-Commerce Performance',
          cols: [
            { header: 'Channel', key: 'channel' },
            { header: 'Orders / Docs', key: 'orders', align: 'right' },
            { header: 'Gross Sales', key: 'gross', align: 'right' },
            { header: 'Returns', key: 'returns', align: 'right' },
            { header: 'Return %', key: 'returnRate', align: 'right' },
            { header: 'Avg Order', key: 'avgOrder', align: 'right' },
            { header: 'Net Taxable', key: 'netTaxable', align: 'right' },
            { header: 'GST', key: 'gst', align: 'right' },
          ],
          rows: filteredSales.channelRows,
        }
      : salesTableView === 'hsn'
        ? {
            title: 'HSN / Product Sales & Return Summary',
            cols: [
              { header: 'HSN / SAC', key: 'hsn' },
              { header: 'Net Qty', key: 'qty', align: 'right' },
              { header: 'Gross Sales', key: 'gross', align: 'right' },
              { header: 'Returns', key: 'returns', align: 'right' },
              { header: 'Return %', key: 'returnRate', align: 'right' },
              { header: 'Net Taxable', key: 'netTaxable', align: 'right' },
              { header: 'GST', key: 'tax', align: 'right' },
              { header: 'Share %', key: 'sharePct', align: 'right' },
            ],
            rows: filteredSales.hsnRows,
          }
        : salesTableView === 'state'
          ? {
              title: 'State-Wise Sales & Returns',
              cols: [
                { header: 'State', key: 'state' },
                { header: 'Orders / Docs', key: 'orders', align: 'right' },
                { header: 'Gross Sales', key: 'gross', align: 'right' },
                { header: 'Returns', key: 'returns', align: 'right' },
                { header: 'Return %', key: 'returnRate', align: 'right' },
                { header: 'Net Taxable', key: 'netTaxable', align: 'right' },
                { header: 'GST', key: 'gst', align: 'right' },
              ],
              rows: filteredSales.stateRows,
            }
          : {
              title: 'Customer-Wise Sales Register',
              cols: [
                { header: 'Customer', key: 'customer' },
                { header: 'GSTIN', key: 'gstin' },
                { header: 'Docs', key: 'docs', align: 'right' },
                { header: 'Taxable', key: 'taxable', align: 'right' },
                { header: 'GST', key: 'gst', align: 'right' },
                { header: 'Total', key: 'total', align: 'right' },
                { header: 'Paid', key: 'paid', align: 'right' },
                { header: 'Pending', key: 'pending', align: 'right' },
              ],
              rows: filteredSales.customerRows,
            };

  return (
    <div className="space-y-4">
      <PageHeader
        title="Reports & MIS"
        subtitle={`Executive Business Intelligence, Sales Analytics & CA Audit Pack · ${periodLabel}`}
        actions={
          effectiveSubtab === 'overview' ? (
            <button
              type="button"
              onClick={handleDownloadExecutivePdf}
              disabled={exportingExecPdf}
              className={btnPrimary}
            >
              <Download className="w-3.5 h-3.5" />
              {exportingExecPdf ? 'Generating PDF...' : 'Download Executive PDF'}
            </button>
          ) : undefined
        }
      />

      <div className="flex items-center gap-1 overflow-x-auto pb-1 border-b border-slate-200">
        {SUBTABS.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => navigate('reports', t.key)}
            className={`px-3 py-2 text-[12.5px] font-medium whitespace-nowrap shrink-0 border-b-2 ${
              effectiveSubtab === t.key ? 'border-[#0B5D6B] text-[#0B5D6B]' : 'border-transparent text-slate-600'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* ================= TAB 1: EXECUTIVE BUSINESS OVERVIEW ================= */}
      {effectiveSubtab === 'overview' && (
        <div className="space-y-4">
          {/* Executive KPI Flash Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <KpiTile
              label="Net Taxable Revenue"
              value={formatINR(salesSum.netTaxableSales)}
              subtext={`Gross: ${formatINR(allSales.grossTotal)} · ${allSales.totalOrders} orders/docs`}
              tone="accent"
            />
            <KpiTile
              label="Sales Returns"
              value={formatINR(allSales.returnsTotal)}
              subtext={`Return Rate: ${allSales.overallReturnRate.toFixed(1)}%`}
              tone={allSales.overallReturnRate > 12 ? 'negative' : 'positive'}
            />
            <KpiTile
              label="Purchases & Expenses"
              value={formatINR(purSum.netPurchases + purSum.totalExpenses)}
              subtext={`Stock: ${formatINR(purSum.netPurchases)} · Exp: ${formatINR(purSum.totalExpenses)}`}
            />
            <KpiTile
              label="Net Profit / (Loss)"
              value={formatINR(fs.netProfit)}
              subtext={`Gross: ${grossMarginPct.toFixed(1)}% · Net: ${netMarginPct.toFixed(1)}%`}
              tone={fs.netProfit >= 0 ? 'positive' : 'negative'}
            />
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <KpiTile
              label="Output GST Collected"
              value={formatINR(salesSum.outputGstCollected)}
              subtext={`RCM: ${formatINR(purSum.rcmLiability)}`}
            />
            <KpiTile
              label="Eligible ITC & Cash Credit"
              value={formatINR(purSum.eligibleItc + gstCashBalance)}
              subtext={`ITC: ${formatINR(purSum.eligibleItc)} · Cash: ${formatINR(gstCashBalance)}`}
              tone="positive"
            />
            <KpiTile
              label="Net GST Cash Due"
              value={formatINR(netCashChallanDue)}
              subtext={`GST Paid in period: ${formatINR(gstPaymentsPaid)}`}
              tone={netCashChallanDue > 0 ? 'warning' : 'positive'}
            />
            <KpiTile
              label="Cash & Bank Balance"
              value={formatINR(fs.cashBalance + fs.bankBalance)}
              subtext={`Working Capital: ${formatINR(fs.workingCapital)}`}
              tone="accent"
            />
          </div>

          {/* Highlight Badges Row: Best Weekday, Top State, Top HSN, Top Channel */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="p-3 bg-white border border-slate-200 rounded-md flex items-center gap-3">
              <div className="p-2 rounded bg-[#0B5D6B]/10 text-[#0B5D6B]"><TrendingUp className="w-4 h-4" /></div>
              <div className="min-w-0">
                <div className="text-[11px] text-slate-500">Top Sales Channel</div>
                <div className="text-[13.5px] font-semibold text-[#0F1F2E] truncate">{allSales.channelRows[0]?.channel || '—'}</div>
                <div className="text-[11px] font-mono text-slate-500">{allSales.channelRows[0] ? formatINR(allSales.channelRows[0].netTaxable) : '—'}</div>
              </div>
            </div>
            <div className="p-3 bg-white border border-slate-200 rounded-md flex items-center gap-3">
              <div className="p-2 rounded bg-emerald-50 text-emerald-700"><Award className="w-4 h-4" /></div>
              <div className="min-w-0">
                <div className="text-[11px] text-slate-500">Best Weekday for Sale</div>
                <div className="text-[13.5px] font-semibold text-[#0F1F2E] truncate">{allSales.bestWeekday && allSales.bestWeekday.revenue > 0 ? allSales.bestWeekday.day : '—'}</div>
                <div className="text-[11px] font-mono text-slate-500">{allSales.bestWeekday && allSales.bestWeekday.revenue > 0 ? formatINR(allSales.bestWeekday.revenue) : '—'}</div>
              </div>
            </div>
            <div className="p-3 bg-white border border-slate-200 rounded-md flex items-center gap-3">
              <div className="p-2 rounded bg-sky-50 text-sky-700"><Award className="w-4 h-4" /></div>
              <div className="min-w-0">
                <div className="text-[11px] text-slate-500">Top State (POS)</div>
                <div className="text-[13.5px] font-semibold text-[#0F1F2E] truncate">{allSales.stateRows[0]?.state || '—'}</div>
                <div className="text-[11px] font-mono text-slate-500">{allSales.stateRows[0] ? formatINR(allSales.stateRows[0].netTaxable) : '—'}</div>
              </div>
            </div>
            <div className="p-3 bg-white border border-slate-200 rounded-md flex items-center gap-3">
              <div className="p-2 rounded bg-amber-50 text-amber-700"><Award className="w-4 h-4" /></div>
              <div className="min-w-0">
                <div className="text-[11px] text-slate-500">Top Product / HSN</div>
                <div className="text-[13.5px] font-semibold text-[#0F1F2E] truncate font-mono">{allSales.hsnRows[0]?.hsn || '—'}</div>
                <div className="text-[11px] font-mono text-slate-500">{allSales.hsnRows[0] ? formatINR(allSales.hsnRows[0].netTaxable) : '—'}</div>
              </div>
            </div>
          </div>

          {/* Primary Charts Grid */}
          <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
            <SectionCard title="Daily Sales & Returns Trend" meta={periodLabel} className="xl:col-span-2">
              <div className="h-[240px]">
                {allSales.dailyRows.length === 0 ? (
                  <div className="h-full flex items-center justify-center text-[12.5px] text-slate-500">No sales recorded in this period.</div>
                ) : (
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={allSales.dailyRows}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                      <XAxis dataKey="date" tickFormatter={(d) => formatDateDDMMMYYYY(String(d)).slice(0, 6)} tick={{ fontSize: 10.5, fill: '#526275' }} />
                      <YAxis tick={{ fontSize: 10.5, fill: '#526275' }} width={64} />
                      <Tooltip formatter={(val: unknown) => formatINR(Number(val))} labelFormatter={(d) => formatDateDDMMMYYYY(String(d))} />
                      <Legend wrapperStyle={{ fontSize: 11 }} />
                      <Area type="monotone" dataKey="gross" name="Gross Sales" stroke="#0B5D6B" fill="#0B5D6B" fillOpacity={0.18} />
                      <Area type="monotone" dataKey="returns" name="Returns" stroke="#DC2626" fill="#DC2626" fillOpacity={0.12} />
                    </AreaChart>
                  </ResponsiveContainer>
                )}
              </div>
            </SectionCard>

            <SectionCard title="Revenue Share by Channel" meta="B2B, B2C, Meesho & ECOs">
              <div className="h-[240px]">
                {allSales.channelRows.filter((c) => c.netTaxable > 0).length === 0 ? (
                  <div className="h-full flex items-center justify-center text-[12.5px] text-slate-500">No channel data.</div>
                ) : (
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie
                        data={allSales.channelRows.filter((c) => c.netTaxable > 0)}
                        dataKey="netTaxable"
                        nameKey="channel"
                        cx="50%"
                        cy="50%"
                        innerRadius={48}
                        outerRadius={78}
                        paddingAngle={2}
                      >
                        {allSales.channelRows.filter((c) => c.netTaxable > 0).map((c, idx) => (
                          <Cell key={c.channel} fill={CHART_COLORS[idx % CHART_COLORS.length]} />
                        ))}
                      </Pie>
                      <Tooltip formatter={(val: unknown) => formatINR(Number(val))} />
                      <Legend wrapperStyle={{ fontSize: 11 }} />
                    </PieChart>
                  </ResponsiveContainer>
                )}
              </div>
            </SectionCard>
          </div>

          {/* Weekday + Top States Charts */}
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
            <SectionCard title="Best Weekday for Sales" meta="Net revenue by day of week (Mon–Sun)">
              <div className="h-[220px]">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={allSales.weekdayRows}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                    <XAxis dataKey="day" tickFormatter={(d) => String(d).slice(0, 3)} tick={{ fontSize: 10.5, fill: '#526275' }} />
                    <YAxis tick={{ fontSize: 10.5, fill: '#526275' }} width={64} />
                    <Tooltip formatter={(val: unknown) => formatINR(Number(val))} />
                    <Bar dataKey="revenue" name="Net Revenue" radius={[3, 3, 0, 0]}>
                      {allSales.weekdayRows.map((d) => (
                        <Cell
                          key={d.day}
                          fill={allSales.bestWeekday && d.day === allSales.bestWeekday.day && d.revenue > 0 ? '#15803D' : '#0B5D6B'}
                        />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </SectionCard>

            <SectionCard title="Top States by Net Revenue" meta="Top 7 markets">
              <div className="h-[220px]">
                {allSales.stateRows.length === 0 ? (
                  <div className="h-full flex items-center justify-center text-[12.5px] text-slate-500">No state data recorded.</div>
                ) : (
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={allSales.stateRows.slice(0, 7)} layout="vertical" margin={{ left: 10 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                      <XAxis type="number" tick={{ fontSize: 10.5, fill: '#526275' }} />
                      <YAxis type="category" dataKey="state" width={110} tick={{ fontSize: 10.5, fill: '#0F1F2E' }} />
                      <Tooltip formatter={(val: unknown) => formatINR(Number(val))} />
                      <Bar dataKey="netTaxable" name="Net Sales" fill="#0284C7" radius={[0, 3, 3, 0]} barSize={16} />
                    </BarChart>
                  </ResponsiveContainer>
                )}
              </div>
            </SectionCard>
          </div>

          {/* What Went Well vs Requires Attention */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="p-4 rounded-md border border-emerald-200 bg-emerald-50/70 space-y-2">
              <div className="flex items-center gap-2 text-[13px] font-semibold text-emerald-800">
                <CheckCircle2 className="w-4 h-4" />
                What Went Well This Period
              </div>
              <ul className="space-y-1.5 text-[12.5px] text-emerald-950 list-disc pl-5">
                {executiveInsights.good.length > 0 ? (
                  executiveInsights.good.map((txt, idx) => <li key={idx}>{txt}</li>)
                ) : (
                  <li>Record more sales and expenses to unlock automated strengths insights.</li>
                )}
              </ul>
            </div>
            <div className="p-4 rounded-md border border-amber-200 bg-amber-50/70 space-y-2">
              <div className="flex items-center gap-2 text-[13px] font-semibold text-amber-800">
                <AlertTriangle className="w-4 h-4" />
                Requires Attention / Action Items
              </div>
              <ul className="space-y-1.5 text-[12.5px] text-amber-950 list-disc pl-5">
                {executiveInsights.attention.length > 0 ? (
                  executiveInsights.attention.map((txt, idx) => <li key={idx}>{txt}</li>)
                ) : (
                  <li>No critical operational or compliance risks flagged for this period.</li>
                )}
              </ul>
            </div>
          </div>

          {/* Top Products / HSN + Optional Management Commentary for PDF */}
          <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
            <SectionCard title="Top Products / HSN Performance" meta="Click Sales Analysis for full breakdown" className="xl:col-span-2" noPad>
              <div className="overflow-x-auto">
                <table className="w-full text-[12px]">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <tr>
                      <th className="px-4 py-2 text-left font-medium">HSN / SAC</th>
                      <th className="px-3 py-2 text-right font-medium">Net Qty</th>
                      <th className="px-3 py-2 text-right font-medium">Gross Sales</th>
                      <th className="px-3 py-2 text-right font-medium">Returns</th>
                      <th className="px-3 py-2 text-right font-medium">Return %</th>
                      <th className="px-4 py-2 text-right font-medium">Net Taxable</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {allSales.hsnRows.slice(0, 8).map((h) => (
                      <tr key={h.hsn} className="hover:bg-slate-50">
                        <td className="px-4 py-2 font-mono font-medium">{h.hsn}</td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums">{round2(h.qty)}</td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums">{formatINR(h.gross)}</td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums text-red-700">{formatINR(h.returns)}</td>
                        <td className={`px-3 py-2 text-right font-mono tabular-nums ${h.returnRate > 15 ? 'text-red-700 font-semibold' : ''}`}>{h.returnRate.toFixed(1)}%</td>
                        <td className="px-4 py-2 text-right font-mono font-semibold tabular-nums">{formatINR(h.netTaxable)}</td>
                      </tr>
                    ))}
                    {allSales.hsnRows.length === 0 && (
                      <tr><td colSpan={6} className="px-4 py-6 text-center text-slate-500">No HSN sales data in this period.</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
            </SectionCard>

            <SectionCard title="Management Note (Included in PDF)" meta="Optional executive summary for client/owner">
              <div className="space-y-3">
                <textarea
                  rows={5}
                  value={managementNote}
                  onChange={(e) => setManagementNote(e.target.value)}
                  placeholder="Write commentary to attach inside the downloaded Executive PDF (e.g. key wins, seasonal plan, next month target, ad spend notes)..."
                  className="w-full px-3 py-2 text-[12.5px] border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0B5D6B]/30 focus:border-[#0B5D6B]"
                />
                <button
                  type="button"
                  onClick={handleDownloadExecutivePdf}
                  disabled={exportingExecPdf}
                  className={`${btnPrimary} w-full justify-center`}
                >
                  <FileText className="w-3.5 h-3.5" />
                  {exportingExecPdf ? 'Generating PDF...' : 'Download Senior Mgmt PDF'}
                </button>
              </div>
            </SectionCard>
          </div>
        </div>
      )}

      {/* ================= TAB 2: DEEP SALES ANALYSIS ================= */}
      {effectiveSubtab === 'sales' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 bg-white border border-slate-200 rounded-md px-4 py-2.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[12px] font-medium text-slate-600 mr-1">Channel Filter:</span>
              <button
                type="button"
                onClick={() => setSalesChannelFilter('ALL')}
                className={`px-2.5 py-1 text-[11.5px] font-medium rounded border ${salesChannelFilter === 'ALL' ? 'bg-[#0B5D6B] text-white border-[#0B5D6B]' : 'bg-white text-slate-600 border-slate-300'}`}
              >
                All Channels
              </button>
              {availableChannels.map((ch) => (
                <button
                  key={ch}
                  type="button"
                  onClick={() => setSalesChannelFilter(ch)}
                  className={`px-2.5 py-1 text-[11.5px] font-medium rounded border ${salesChannelFilter === ch ? 'bg-[#0B5D6B] text-white border-[#0B5D6B]' : 'bg-white text-slate-600 border-slate-300'}`}
                >
                  {ch}
                </button>
              ))}
            </div>
            <div className="text-[12px] font-mono text-slate-600">
              Net: <strong>{formatINR(filteredSales.netTotal)}</strong> · Return Rate: <strong className={filteredSales.overallReturnRate > 12 ? 'text-red-700' : 'text-emerald-700'}>{filteredSales.overallReturnRate.toFixed(1)}%</strong>
            </div>
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
            <SectionCard title="Gross Sales vs Returns by Channel" meta={salesChannelFilter === 'ALL' ? 'All Channels' : salesChannelFilter}>
              <div className="h-[230px]">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={filteredSales.channelRows}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                    <XAxis dataKey="channel" tick={{ fontSize: 10.5, fill: '#526275' }} />
                    <YAxis tick={{ fontSize: 10.5, fill: '#526275' }} width={64} />
                    <Tooltip formatter={(val: unknown) => formatINR(Number(val))} />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                    <Bar dataKey="gross" name="Gross Sales" fill="#0B5D6B" radius={[3, 3, 0, 0]} />
                    <Bar dataKey="returns" name="Returns" fill="#DC2626" radius={[3, 3, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </SectionCard>

            <SectionCard title="Top HSN Codes by Net Revenue" meta="Top 8 HSN/SAC groups">
              <div className="h-[230px]">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={filteredSales.hsnRows.slice(0, 8)} layout="vertical" margin={{ left: 10 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                    <XAxis type="number" tick={{ fontSize: 10.5, fill: '#526275' }} />
                    <YAxis type="category" dataKey="hsn" width={76} tick={{ fontSize: 10.5, fill: '#0F1F2E' }} />
                    <Tooltip formatter={(val: unknown) => formatINR(Number(val))} />
                    <Bar dataKey="netTaxable" name="Net Revenue" fill="#15803D" radius={[0, 3, 3, 0]} barSize={16} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </SectionCard>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {([
              { key: 'channel', label: 'By Channel / ECO' },
              { key: 'hsn', label: 'By Product / HSN' },
              { key: 'state', label: 'By State (POS)' },
              { key: 'customer', label: 'By Customer' },
            ] as const).map((v) => (
              <button
                key={v.key}
                type="button"
                onClick={() => setSalesTableView(v.key)}
                className={`px-3 py-1.5 text-[12px] font-medium rounded-md border ${salesTableView === v.key ? 'bg-[#0B5D6B] text-white border-[#0B5D6B]' : 'bg-white text-slate-700 border-slate-300'}`}
              >
                {v.label}
              </button>
            ))}
          </div>

          <SectionCard
            title={`${salesActiveTable.title} (${salesActiveTable.rows.length})`}
            meta={`${periodLabel} · Filter: ${salesChannelFilter}`}
            actions={
              <div className="flex items-center gap-1.5">
                <button type="button" onClick={() => exportRowsToExcel(`Sales_${salesTableView}_${financialYear}`, salesTableView, salesActiveTable.cols, salesActiveTable.rows)} className={btnSecondary}>
                  <FileSpreadsheet className="w-3.5 h-3.5" /> Excel
                </button>
                <button type="button" onClick={() => exportRowsToCsv(`Sales_${salesTableView}_${financialYear}`, salesActiveTable.cols, salesActiveTable.rows)} className={btnSecondary}>
                  CSV
                </button>
                <button type="button" onClick={() => exportReportToPdf(salesActiveTable.title, `${periodLabel} · ${salesChannelFilter}`, activeCompany, salesActiveTable.cols, salesActiveTable.rows, `Sales_${salesTableView}_${financialYear}`, salesActiveTable.cols.length >= 7 ? 'landscape' : 'portrait', { includeSignature: true })} className={btnPrimary}>
                  PDF
                </button>
              </div>
            }
            noPad
          >
            <div className="overflow-x-auto">
              <table className="w-full text-[12.5px]">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    {salesActiveTable.cols.map((c) => (
                      <th key={c.key} className={`px-3.5 py-2 font-medium ${c.align === 'right' ? 'text-right' : 'text-left'}`}>{c.header}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {salesActiveTable.rows.map((row, idx) => (
                    <tr key={idx} className="hover:bg-slate-50">
                      {salesActiveTable.cols.map((c) => {
                        const raw = row[c.key];
                        if (c.key === 'returnRate' || c.key === 'sharePct') {
                          return <td key={c.key} className={`px-3.5 py-2 text-right font-mono tabular-nums ${c.key === 'returnRate' && Number(raw) > 15 ? 'text-red-700 font-semibold' : ''}`}>{Number(raw || 0).toFixed(1)}%</td>;
                        }
                        if (c.align === 'right' && typeof raw === 'number' && c.key !== 'orders' && c.key !== 'docs' && c.key !== 'qty') {
                          return <td key={c.key} className="px-3.5 py-2 text-right font-mono tabular-nums">{formatINR(raw)}</td>;
                        }
                        return <td key={c.key} className={`px-3.5 py-2 ${c.align === 'right' ? 'text-right font-mono tabular-nums' : ''}`}>{String(raw ?? '—')}</td>;
                      })}
                    </tr>
                  ))}
                  {salesActiveTable.rows.length === 0 && (
                    <tr><td colSpan={salesActiveTable.cols.length} className="px-4 py-8 text-center text-slate-500">No sales records match the current period/channel filter.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </SectionCard>
        </div>
      )}

      {/* ================= TAB 3: PURCHASES & EXPENSES ================= */}
      {effectiveSubtab === 'purchases' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <KpiTile label="Net Purchases" value={formatINR(purSum.netPurchases)} tone="accent" />
            <KpiTile label="Operating Expenses" value={formatINR(purSum.totalExpenses)} />
            <KpiTile label="Eligible ITC" value={formatINR(purSum.eligibleItc)} tone="positive" />
            <KpiTile label="Blocked / Ineligible ITC" value={formatINR(purSum.blockedItc + purSum.ineligibleItc)} tone={purSum.blockedItc > 0 ? 'warning' : 'neutral'} />
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
            <SectionCard title="Spend by Category" meta={periodLabel}>
              <div className="h-[230px]">
                {purchaseAnalytics.expenseRows.length === 0 ? (
                  <div className="h-full flex items-center justify-center text-[12.5px] text-slate-500">No purchases or expenses in this period.</div>
                ) : (
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={purchaseAnalytics.expenseRows.slice(0, 7)} layout="vertical" margin={{ left: 10 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                      <XAxis type="number" tick={{ fontSize: 10.5, fill: '#526275' }} />
                      <YAxis type="category" dataKey="category" width={135} tick={{ fontSize: 10.5, fill: '#0F1F2E' }} />
                      <Tooltip formatter={(val: unknown) => formatINR(Number(val))} />
                      <Bar dataKey="total" name="Spend" fill="#B45309" radius={[0, 3, 3, 0]} barSize={16} />
                    </BarChart>
                  </ResponsiveContainer>
                )}
              </div>
            </SectionCard>

            <SectionCard title="ITC Eligibility Distribution" meta="Input tax credit classification">
              <div className="h-[230px]">
                {purchaseAnalytics.itcPie.length === 0 ? (
                  <div className="h-full flex items-center justify-center text-[12.5px] text-slate-500">No GST input tax recorded.</div>
                ) : (
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie data={purchaseAnalytics.itcPie} dataKey="value" nameKey="name" cx="50%" cy="50%" innerRadius={48} outerRadius={78} paddingAngle={2}>
                        {purchaseAnalytics.itcPie.map((x, idx) => (
                          <Cell key={x.name} fill={CHART_COLORS[idx % CHART_COLORS.length]} />
                        ))}
                      </Pie>
                      <Tooltip formatter={(val: unknown) => formatINR(Number(val))} />
                      <Legend wrapperStyle={{ fontSize: 11 }} />
                    </PieChart>
                  </ResponsiveContainer>
                )}
              </div>
            </SectionCard>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {([
              { key: 'expense', label: 'Expense Category Summary' },
              { key: 'vendor', label: 'Supplier Spend Summary' },
              { key: 'itc_audit', label: 'ITC & RCM Audit Register' },
            ] as const).map((v) => (
              <button
                key={v.key}
                type="button"
                onClick={() => setPurchaseTableView(v.key)}
                className={`px-3 py-1.5 text-[12px] font-medium rounded-md border ${purchaseTableView === v.key ? 'bg-[#0B5D6B] text-white border-[#0B5D6B]' : 'bg-white text-slate-700 border-slate-300'}`}
              >
                {v.label}
              </button>
            ))}
          </div>

          {(() => {
            const pDef: { title: string; cols: TableExportColumn[]; rows: Record<string, unknown>[] } =
              purchaseTableView === 'expense'
                ? {
                    title: 'Expense & Purchase Category Summary',
                    cols: [
                      { header: 'Category', key: 'category' },
                      { header: 'Bills', key: 'bills', align: 'right' },
                      { header: 'Taxable', key: 'taxable', align: 'right' },
                      { header: 'GST', key: 'gst', align: 'right' },
                      { header: 'Total Spend', key: 'total', align: 'right' },
                      { header: 'Share %', key: 'sharePct', align: 'right' },
                    ],
                    rows: purchaseAnalytics.expenseRows,
                  }
                : purchaseTableView === 'vendor'
                  ? {
                      title: 'Supplier / Vendor Spend Summary',
                      cols: [
                        { header: 'Supplier', key: 'vendor' },
                        { header: 'GSTIN', key: 'gstin' },
                        { header: 'Bills', key: 'bills', align: 'right' },
                        { header: 'Taxable', key: 'taxable', align: 'right' },
                        { header: 'GST', key: 'gst', align: 'right' },
                        { header: 'Eligible ITC', key: 'eligibleItc', align: 'right' },
                        { header: 'Total Spend', key: 'total', align: 'right' },
                      ],
                      rows: purchaseAnalytics.vendorRows,
                    }
                  : {
                      title: 'ITC & RCM Audit Register',
                      cols: [
                        { header: 'Date', key: 'date' },
                        { header: 'Invoice No.', key: 'invoiceNumber' },
                        { header: 'Supplier', key: 'supplierName' },
                        { header: 'GSTIN', key: 'supplierGstin' },
                        { header: 'Taxable', key: 'totalTaxable', align: 'right' },
                        { header: 'GST', key: 'totalGst', align: 'right' },
                        { header: 'ITC Status', key: 'itcEligibility' },
                        { header: 'RCM', key: 'rcm' },
                      ],
                      rows: periodPurchases.map((p) => ({ ...p, date: formatDateDDMMMYYYY(p.invoiceDate), rcm: p.reverseCharge ? 'YES' : 'NO' })),
                    };

            return (
              <SectionCard
                title={`${pDef.title} (${pDef.rows.length})`}
                meta={periodLabel}
                actions={
                  <div className="flex items-center gap-1.5">
                    <button type="button" onClick={() => exportRowsToExcel(`Purchases_${purchaseTableView}_${financialYear}`, purchaseTableView, pDef.cols, pDef.rows)} className={btnSecondary}>
                      <FileSpreadsheet className="w-3.5 h-3.5" /> Excel
                    </button>
                    <button type="button" onClick={() => exportRowsToCsv(`Purchases_${purchaseTableView}_${financialYear}`, pDef.cols, pDef.rows)} className={btnSecondary}>
                      CSV
                    </button>
                    <button type="button" onClick={() => exportReportToPdf(pDef.title, periodLabel, activeCompany, pDef.cols, pDef.rows, `Purchases_${purchaseTableView}_${financialYear}`, pDef.cols.length >= 7 ? 'landscape' : 'portrait', { includeSignature: true })} className={btnPrimary}>
                      PDF
                    </button>
                  </div>
                }
                noPad
              >
                <div className="overflow-x-auto">
                  <table className="w-full text-[12.5px]">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                      <tr>{pDef.cols.map((c) => <th key={c.key} className={`px-3.5 py-2 font-medium ${c.align === 'right' ? 'text-right' : 'text-left'}`}>{c.header}</th>)}</tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {pDef.rows.map((row, idx) => (
                        <tr key={idx} className="hover:bg-slate-50">
                          {pDef.cols.map((c) => {
                            const raw = row[c.key];
                            if (c.key === 'sharePct') return <td key={c.key} className="px-3.5 py-2 text-right font-mono tabular-nums">{Number(raw || 0).toFixed(1)}%</td>;
                            if (c.align === 'right' && typeof raw === 'number' && c.key !== 'bills') return <td key={c.key} className="px-3.5 py-2 text-right font-mono tabular-nums">{formatINR(raw)}</td>;
                            if (c.key === 'itcEligibility') return <td key={c.key} className="px-3.5 py-2"><StatusText status={String(raw || 'ELIGIBLE')} /></td>;
                            return <td key={c.key} className={`px-3.5 py-2 ${c.align === 'right' ? 'text-right font-mono tabular-nums' : ''}`}>{String(raw ?? '—')}</td>;
                          })}
                        </tr>
                      ))}
                      {pDef.rows.length === 0 && (
                        <tr><td colSpan={pDef.cols.length} className="px-4 py-8 text-center text-slate-500">No purchase or expense entries found for this period.</td></tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </SectionCard>
            );
          })()}
        </div>
      )}

      {/* ================= TAB 4: CA & AUDIT PACK ================= */}
      {effectiveSubtab === 'audit' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <KpiTile label="Trial Balance" value={tb.isBalanced ? 'BALANCED' : 'DIFF'} subtext={`Diff: ${formatINR(tb.difference)}`} tone={tb.isBalanced ? 'positive' : 'negative'} />
            <KpiTile label="Voucher Exceptions" value={String(voucherExceptions.length)} subtext={`of ${periodVouchers.length} vouchers`} tone={voucherExceptions.length === 0 ? 'positive' : 'warning'} />
            <KpiTile label="GSTR-2B Mismatches" value={String(reconMismatchCount)} subtext={`of ${reconRows.length} recon rows`} tone={reconMismatchCount === 0 ? 'positive' : 'warning'} />
            <KpiTile label="Audit Log Events" value={String(data.auditLogs.length)} subtext="Tracked actions" tone="accent" />
          </div>

          <SectionCard title="Automated Statutory & CA Audit Controls" meta={`Real-time cross-verification across Books, Sales, Purchases & GST · ${periodLabel}`} noPad>
            <table className="w-full text-[12.5px]">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="px-4 py-2 text-left font-medium">Audit Control</th>
                  <th className="px-3 py-2 text-left font-medium">Result</th>
                  <th className="px-4 py-2 text-left font-medium">Verification Detail</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {auditChecks.map((c) => (
                  <tr key={c.control} className="hover:bg-slate-50">
                    <td className="px-4 py-2.5 font-medium">{c.control}</td>
                    <td className="px-3 py-2.5">
                      <span className={`inline-block px-2 py-0.5 text-[10.5px] font-semibold rounded border ${
                        c.status === 'PASS'
                          ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                          : c.status === 'FAIL'
                            ? 'bg-red-50 text-red-700 border-red-200'
                            : 'bg-amber-50 text-amber-800 border-amber-200'
                      }`}>
                        {c.status}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-slate-600">{c.detail}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </SectionCard>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {auditExportPack.map((item) => (
              <SectionCard key={item.title} title={item.title} meta={`${item.desc} (${item.rows.length} rows)`}>
                <div className="flex flex-wrap gap-2">
                  <button type="button" onClick={() => exportRowsToExcel(item.file, 'Audit', item.cols, item.rows)} className={btnSecondary}>
                    <FileSpreadsheet className="w-3.5 h-3.5" /> Excel
                  </button>
                  <button type="button" onClick={() => exportRowsToCsv(item.file, item.cols, item.rows)} className={btnSecondary}>
                    CSV
                  </button>
                  <button
                    type="button"
                    onClick={() => exportReportToPdf(item.title, periodLabel, activeCompany, item.cols, item.rows, item.file, item.cols.length >= 7 ? 'landscape' : 'portrait', { includeSignature: true })}
                    className={btnPrimary}
                  >
                    <Download className="w-3.5 h-3.5" /> PDF
                  </button>
                </div>
              </SectionCard>
            ))}
          </div>
        </div>
      )}

      {/* ================= TAB 5: INVENTORY & STOCK ================= */}
      {effectiveSubtab === 'inventory' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <KpiTile label="Total Stock Items" value={String(data.items.length)} />
            <KpiTile label="Total Stock Value" value={formatINR(inventoryAnalytics.totalValue)} tone="accent" />
            <KpiTile label="Low / Out of Stock" value={String(inventoryAnalytics.lowStock.length)} tone={inventoryAnalytics.lowStock.length > 0 ? 'warning' : 'positive'} subtext={`${inventoryAnalytics.outOfStockCount} out of stock`} />
            <KpiTile label="Stock Movements" value={String(periodMovements.length)} subtext={periodLabel} />
          </div>

          <SectionCard title="Top Inventory Items by Valuation" meta="Weighted average cost valuation">
            <div className="h-[230px]">
              {inventoryAnalytics.topValueChart.length === 0 ? (
                <div className="h-full flex items-center justify-center text-[12.5px] text-slate-500">No stock valuation items found.</div>
              ) : (
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={inventoryAnalytics.topValueChart} layout="vertical" margin={{ left: 10 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                    <XAxis type="number" tick={{ fontSize: 10.5, fill: '#526275' }} />
                    <YAxis type="category" dataKey="name" width={135} tick={{ fontSize: 10.5, fill: '#0F1F2E' }} />
                    <Tooltip formatter={(val: unknown) => formatINR(Number(val))} />
                    <Bar dataKey="Value" fill="#0B5D6B" radius={[0, 3, 3, 0]} barSize={16} />
                  </BarChart>
                </ResponsiveContainer>
              )}
            </div>
          </SectionCard>

          <div className="flex items-center gap-1.5">
            <button type="button" onClick={() => setInventoryTableView('valuation')} className={`px-3 py-1.5 text-[12px] font-medium rounded-md border ${inventoryTableView === 'valuation' ? 'bg-[#0B5D6B] text-white border-[#0B5D6B]' : 'bg-white text-slate-700 border-slate-300'}`}>
              Valuation &amp; Reorder Report
            </button>
            <button type="button" onClick={() => setInventoryTableView('movement')} className={`px-3 py-1.5 text-[12px] font-medium rounded-md border ${inventoryTableView === 'movement' ? 'bg-[#0B5D6B] text-white border-[#0B5D6B]' : 'bg-white text-slate-700 border-slate-300'}`}>
              Stock Movement Summary (In vs Out)
            </button>
          </div>

          {(() => {
            const iDef: { title: string; cols: TableExportColumn[]; rows: Record<string, unknown>[] } =
              inventoryTableView === 'valuation'
                ? {
                    title: 'Stock Valuation & Reorder Status',
                    cols: [
                      { header: 'Code', key: 'code' },
                      { header: 'Item', key: 'name' },
                      { header: 'HSN', key: 'hsn' },
                      { header: 'Qty', key: 'qty', align: 'right' },
                      { header: 'Reorder At', key: 'reorderLevel', align: 'right' },
                      { header: 'Avg Cost', key: 'avgCost', align: 'right' },
                      { header: 'Stock Value', key: 'stockValue', align: 'right' },
                      { header: 'Status', key: 'status' },
                    ],
                    rows: inventoryAnalytics.valuationRows,
                  }
                : {
                    title: 'Stock Movement Summary (In vs Out)',
                    cols: [
                      { header: 'Code', key: 'code' },
                      { header: 'Item', key: 'name' },
                      { header: 'Qty In', key: 'qtyIn', align: 'right' },
                      { header: 'Qty Out', key: 'qtyOut', align: 'right' },
                      { header: 'Net Change', key: 'net', align: 'right' },
                      { header: 'Value In', key: 'valueIn', align: 'right' },
                      { header: 'Value Out', key: 'valueOut', align: 'right' },
                    ],
                    rows: inventoryAnalytics.movementRows,
                  };
            return (
              <SectionCard
                title={`${iDef.title} (${iDef.rows.length})`}
                meta={periodLabel}
                actions={
                  <div className="flex items-center gap-1.5">
                    <button type="button" onClick={() => exportRowsToExcel(`Inventory_${inventoryTableView}_${financialYear}`, inventoryTableView, iDef.cols, iDef.rows)} className={btnSecondary}>
                      <FileSpreadsheet className="w-3.5 h-3.5" /> Excel
                    </button>
                    <button type="button" onClick={() => exportRowsToCsv(`Inventory_${inventoryTableView}_${financialYear}`, iDef.cols, iDef.rows)} className={btnSecondary}>
                      CSV
                    </button>
                    <button type="button" onClick={() => exportReportToPdf(iDef.title, periodLabel, activeCompany, iDef.cols, iDef.rows, `Inventory_${inventoryTableView}_${financialYear}`, iDef.cols.length >= 7 ? 'landscape' : 'portrait', { includeSignature: true })} className={btnPrimary}>
                      PDF
                    </button>
                  </div>
                }
                noPad
              >
                <div className="overflow-x-auto">
                  <table className="w-full text-[12.5px]">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                      <tr>{iDef.cols.map((c) => <th key={c.key} className={`px-3.5 py-2 font-medium ${c.align === 'right' ? 'text-right' : 'text-left'}`}>{c.header}</th>)}</tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {iDef.rows.map((row, idx) => (
                        <tr key={idx} className="hover:bg-slate-50">
                          {iDef.cols.map((c) => {
                            const raw = row[c.key];
                            if (c.key === 'status') return <td key={c.key} className="px-3.5 py-2"><StatusText status={String(raw)} /></td>;
                            if (c.align === 'right' && typeof raw === 'number' && !['qty', 'reorderLevel', 'qtyIn', 'qtyOut', 'net'].includes(c.key)) {
                              return <td key={c.key} className="px-3.5 py-2 text-right font-mono tabular-nums">{formatINR(raw)}</td>;
                            }
                            return <td key={c.key} className={`px-3.5 py-2 ${c.align === 'right' ? 'text-right font-mono tabular-nums' : ''}`}>{String(raw ?? '—')}</td>;
                          })}
                        </tr>
                      ))}
                      {iDef.rows.length === 0 && (
                        <tr><td colSpan={iDef.cols.length} className="px-4 py-8 text-center text-slate-500">No inventory data recorded for this view.</td></tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </SectionCard>
            );
          })()}
        </div>
      )}
    </div>
  );
}
