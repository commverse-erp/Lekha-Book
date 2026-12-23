import React, { useMemo, useState } from 'react';
import {
  Ban,
  Copy,
  Download,
  Eye,
  Pencil,
  Plus,
  Search,
  Trash2,
  Upload,
  X,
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
  DocStatus,
  FY_MONTHS,
  GST_RATES,
  INDIAN_STATES,
  ItcEligibility,
  PurchaseDocType,
  type InvoiceLineItem,
  type PurchaseRecord,
} from '../../types/erp.ts';
import { useErp } from '../../contexts/ErpContext.tsx';
import { computePartyAgeing, computePurchaseSummary } from '../../lib/accounting.ts';
import {
  exportReportToPdf,
  exportRowsToCsv,
  exportRowsToExcel,
  type TableExportColumn,
} from '../../lib/exportUtils.ts';
import {
  calculateInvoiceLine,
  formatDateDDMMMYYYY,
  formatINR,
  isDateInPeriod,
  round2,
  todayISO,
} from '../../lib/format.ts';
import {
  cancelPurchase,
  deletePurchaseDraft,
  saveOrFinalisePurchase,
} from '../../lib/postingEngine.ts';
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
import { PurchaseDetailModal } from './purchases/PurchaseDetailModal.tsx';
import { PurchaseImportTab } from './purchases/PurchaseImportTab.tsx';
import { DocRefLink, PartyLink } from '../ui/EntityLinks.tsx';

const SUBTABS = [
  { key: 'overview', label: 'Purchase Overview' },
  { key: 'entry', label: 'Purchase Invoice Entry' },
  { key: 'register', label: 'Purchase Register' },
  { key: 'expenses', label: 'Expense Management' },
  { key: 'returns', label: 'Returns & Debit Notes' },
  { key: 'import', label: 'Excel Import' },
  { key: 'outstanding', label: 'Supplier Outstanding' },
  { key: 'reports', label: 'Purchase Reports' },
];

const EXPENSE_CATS = [
  'Rent',
  'Salary',
  'Electricity',
  'Professional Fees',
  'Travelling',
  'Office Expenses',
  'Repairs & Maintenance',
  'Advertising',
  'Bank Charges',
  'Other Expenses',
];

type RegisterTypeFilter = 'ALL' | 'INVOICES' | 'EXPENSES' | 'DEBIT_NOTES' | 'RETURNS' | 'CANCELLED';
type ReportMode = 'SUPPLIER' | 'CATEGORY' | 'HSN' | 'GST_RATE' | 'ITC';

const DOC_TYPE_LABELS: Record<PurchaseDocType, string> = {
  [PurchaseDocType.PURCHASE_INVOICE]: 'Purchase Invoice',
  [PurchaseDocType.EXPENSE_BILL]: 'Expense Bill',
  [PurchaseDocType.DEBIT_NOTE]: 'Debit Note',
  [PurchaseDocType.PURCHASE_RETURN]: 'Purchase Return',
};

function makeBlankLine(isInterState: boolean): InvoiceLineItem {
  return calculateInvoiceLine(
    { description: '', hsnSac: '', qty: 1, unit: 'PCS', rate: 0, discountPercent: 0, gstRate: 18 },
    isInterState,
    false
  );
}

export function PurchasesModule() {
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
    can,
  } = useErp();
  const curSymTrim = (currencySymbol || '₹').trim();

  const compState = activeCompany?.stateCode || '27';
  const canCreate = can('purchases', 'create');
  const canEditPurchases = can('purchases', 'edit');
  const canEditFinance = can('accounting', 'edit');

  // Entry / Edit form state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingRecord, setEditingRecord] = useState<PurchaseRecord | null>(null);
  const [docType, setDocType] = useState<PurchaseDocType>(PurchaseDocType.PURCHASE_INVOICE);
  const [supplierId, setSupplierId] = useState('');
  const [supplierName, setSupplierName] = useState('');
  const [supplierGstin, setSupplierGstin] = useState('');
  const [stateCode, setStateCode] = useState(compState);
  const [invoiceNumber, setInvoiceNumber] = useState('');
  const [invoiceDate, setInvoiceDate] = useState(todayISO());
  const [dueDate, setDueDate] = useState('');
  const [itcEligibility, setItcEligibility] = useState<ItcEligibility>(ItcEligibility.ELIGIBLE);
  const [reverseCharge, setReverseCharge] = useState(false);
  const [expenseCategory, setExpenseCategory] = useState('Office Expenses');
  const [isRecurring, setIsRecurring] = useState(false);
  const [simpleAmount, setSimpleAmount] = useState(0);
  const [simpleGstRate, setSimpleGstRate] = useState(18);
  const [additionalCharges, setAdditionalCharges] = useState(0);
  const [autoRoundOff, setAutoRoundOff] = useState(true);
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<InvoiceLineItem[]>(() => [makeBlankLine(false)]);
  const [saving, setSaving] = useState(false);

  // Register filters
  const [typeFilter, setTypeFilter] = useState<RegisterTypeFilter>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [itcFilter, setItcFilter] = useState<string>('ALL');

  // Reports mode
  const [reportMode, setReportMode] = useState<ReportMode>('SUPPLIER');

  // Modals
  const [viewPurchase, setViewPurchase] = useState<PurchaseRecord | null>(null);
  const [cancelTarget, setCancelTarget] = useState<PurchaseRecord | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<PurchaseRecord | null>(null);

  const isInterState = stateCode !== compState;
  const stObj =
    INDIAN_STATES.find((s) => s.code === stateCode) || {
      code: compState,
      name: activeCompany?.state || 'Maharashtra',
    };
  const vendors = useMemo(
    () => data.parties.filter((p) => p.partyType === 'VENDOR' || p.partyType === 'BOTH'),
    [data.parties]
  );

  const purSum = useMemo(
    () => computePurchaseSummary(data.purchases, financialYear, reportingMonth),
    [data.purchases, financialYear, reportingMonth, customDateFrom, customDateTo]
  );

  const periodPurchases = useMemo(
    () =>
      data.purchases
        .filter((p) => isDateInPeriod(p.invoiceDate, financialYear, reportingMonth))
        .sort((a, b) => b.invoiceDate.localeCompare(a.invoiceDate)),
    [data.purchases, financialYear, reportingMonth, customDateFrom, customDateTo]
  );

  const ageing = useMemo(
    () => computePartyAgeing('VENDOR', data.parties, data.salesInvoices, data.purchases),
    [data.parties, data.salesInvoices, data.purchases]
  );

  const hasDetailedItems = useMemo(() => {
    if (docType === PurchaseDocType.EXPENSE_BILL) return false;
    // When editing a summary/imported purchase with no items, allow switching or editing summary amount
    if (editingId && lines.length === 0) return false;
    return true;
  }, [docType, editingId, lines.length]);

  const totals = useMemo(() => {
    const addl = round2(Number(additionalCharges || 0));
    if (!hasDetailedItems) {
      const taxable = round2(Number(simpleAmount || 0));
      const gst = round2((taxable * simpleGstRate) / 100);
      const cgst = isInterState ? 0 : round2(gst / 2);
      const sgst = isInterState ? 0 : round2(gst - cgst);
      const igst = isInterState ? gst : 0;
      const rawTotal = round2(taxable + gst + addl);
      const grandTotal = autoRoundOff ? Math.round(rawTotal) : rawTotal;
      return {
        recalc: [] as InvoiceLineItem[],
        taxable,
        cgst,
        sgst,
        igst,
        gst,
        addl,
        roundOff: round2(grandTotal - rawTotal),
        grandTotal,
      };
    }
    const recalc = lines.map((l) => calculateInvoiceLine(l, isInterState, false));
    const taxable = round2(recalc.reduce((s, l) => s + l.taxableValue, 0));
    const cgst = round2(recalc.reduce((s, l) => s + l.cgst, 0));
    const sgst = round2(recalc.reduce((s, l) => s + l.sgst, 0));
    const igst = round2(recalc.reduce((s, l) => s + l.igst, 0));
    const gst = round2(cgst + sgst + igst);
    const rawTotal = round2(taxable + gst + addl);
    const grandTotal = autoRoundOff ? Math.round(rawTotal) : rawTotal;
    return {
      recalc,
      taxable,
      cgst,
      sgst,
      igst,
      gst,
      addl,
      roundOff: round2(grandTotal - rawTotal),
      grandTotal,
    };
  }, [hasDetailedItems, simpleAmount, simpleGstRate, isInterState, lines, additionalCharges, autoRoundOff]);

  const resetForm = (nextDocType: PurchaseDocType = PurchaseDocType.PURCHASE_INVOICE) => {
    setEditingId(null);
    setEditingRecord(null);
    setDocType(nextDocType);
    setSupplierId('');
    setSupplierName('');
    setSupplierGstin('');
    setStateCode(compState);
    setInvoiceNumber('');
    setInvoiceDate(todayISO());
    setDueDate('');
    setItcEligibility(ItcEligibility.ELIGIBLE);
    setReverseCharge(false);
    setExpenseCategory('Office Expenses');
    setIsRecurring(false);
    setSimpleAmount(0);
    setSimpleGstRate(18);
    setAdditionalCharges(0);
    setAutoRoundOff(true);
    setNotes('');
    setLines([makeBlankLine(false)]);
  };

  const loadIntoForm = (p: PurchaseRecord, duplicate = false) => {
    setEditingId(duplicate ? null : p.id);
    setEditingRecord(duplicate ? null : p);
    setDocType(p.docType);
    setSupplierId(p.supplierId || '');
    setSupplierName(p.supplierName);
    setSupplierGstin(p.supplierGstin || '');
    setStateCode(p.supplierStateCode || compState);
    setInvoiceNumber(duplicate ? `${p.invoiceNumber}-COPY` : p.invoiceNumber);
    setInvoiceDate(duplicate ? todayISO() : p.invoiceDate);
    setDueDate(duplicate ? '' : p.dueDate || '');
    setItcEligibility(p.itcEligibility);
    setReverseCharge(Boolean(p.reverseCharge));
    setExpenseCategory(p.expenseCategory || 'Office Expenses');
    setIsRecurring(Boolean(p.isRecurring));
    setAdditionalCharges(Number(p.additionalCharges || 0));
    setAutoRoundOff(Math.abs(p.roundOff || 0) > 0 || Number.isInteger(p.grandTotal));
    setNotes(duplicate ? p.notes || '' : p.notes || '');

    if (p.docType === PurchaseDocType.EXPENSE_BILL || p.items.length === 0) {
      setSimpleAmount(p.totalTaxable);
      const inferredRate =
        p.totalTaxable > 0 ? Math.round((p.totalGst / p.totalTaxable) * 10000) / 100 : 0;
      const closest = GST_RATES.reduce((best, r) =>
        Math.abs(r - inferredRate) < Math.abs(best - inferredRate) ? r : best
      );
      setSimpleGstRate(closest);
      setLines(duplicate && p.docType !== PurchaseDocType.EXPENSE_BILL ? [makeBlankLine(p.isInterState)] : []);
    } else {
      setSimpleAmount(0);
      setSimpleGstRate(18);
      setLines(p.items.map((l) => ({ ...l, id: l.id || `ln_${Math.random().toString(36).slice(2, 8)}` })));
    }
    navigate('purchases', 'entry');
  };

  const createDebitNoteFromPurchase = (p: PurchaseRecord) => {
    setEditingId(null);
    setEditingRecord(null);
    setDocType(PurchaseDocType.DEBIT_NOTE);
    setSupplierId(p.supplierId || '');
    setSupplierName(p.supplierName);
    setSupplierGstin(p.supplierGstin || '');
    setStateCode(p.supplierStateCode || compState);
    setInvoiceNumber(`DN-${p.invoiceNumber}`);
    setInvoiceDate(todayISO());
    setDueDate('');
    setItcEligibility(p.itcEligibility);
    setReverseCharge(Boolean(p.reverseCharge));
    setAdditionalCharges(0);
    setAutoRoundOff(true);
    setNotes(`Debit Note against Invoice No. ${p.invoiceNumber} dated ${formatDateDDMMMYYYY(p.invoiceDate)}`);
    if (p.items.length > 0) {
      setLines(p.items.map((l) => ({ ...l, id: `ln_${Math.random().toString(36).slice(2, 8)}` })));
    } else {
      setLines([
        calculateInvoiceLine(
          {
            description: `Return / Adjustment against ${p.invoiceNumber}`,
            hsnSac: '',
            qty: 1,
            unit: 'NOS',
            rate: p.totalTaxable,
            discountPercent: 0,
            gstRate:
              p.totalTaxable > 0
                ? GST_RATES.reduce((best, r) => {
                    const rate = (p.totalGst / p.totalTaxable) * 100;
                    return Math.abs(r - rate) < Math.abs(best - rate) ? r : best;
                  })
                : 0,
          },
          p.isInterState,
          false
        ),
      ]);
    }
    navigate('purchases', 'entry');
  };

  const handleSelectVendor = (id: string) => {
    setSupplierId(id);
    const v = vendors.find((x) => x.id === id);
    if (!v) return;
    setSupplierName(v.name);
    setSupplierGstin(v.gstin || '');
    setStateCode(v.stateCode || compState);
  };

  const handleSave = async (status: DocStatus) => {
    if (!activeCompany || !user) return;
    if (!supplierName.trim() || !invoiceNumber.trim()) {
      notify('error', 'Supplier name and invoice number are required.');
      return;
    }
    if (totals.grandTotal <= 0) {
      notify('error', 'Grand total must be greater than zero.');
      return;
    }
    setSaving(true);
    try {
      await saveOrFinalisePurchase(
        activeCompany,
        {
          financialYear: editingRecord?.financialYear || financialYear,
          docType,
          invoiceNumber: invoiceNumber.trim(),
          invoiceDate,
          dueDate: dueDate || undefined,
          supplierId: supplierId || undefined,
          supplierName: supplierName.trim(),
          supplierGstin: supplierGstin.trim().toUpperCase(),
          supplierState: stObj.name,
          supplierStateCode: stObj.code,
          isInterState,
          reverseCharge,
          itcEligibility,
          expenseCategory: docType === PurchaseDocType.EXPENSE_BILL ? expenseCategory : undefined,
          isRecurring: docType === PurchaseDocType.EXPENSE_BILL ? isRecurring : false,
          items: totals.recalc,
          totalTaxable: totals.taxable,
          totalCgst: totals.cgst,
          totalSgst: totals.sgst,
          totalIgst: totals.igst,
          totalGst: totals.gst,
          additionalCharges: totals.addl,
          roundOff: totals.roundOff,
          grandTotal: totals.grandTotal,
          paidAmount: editingRecord?.paidAmount || 0,
          notes: notes.trim() || undefined,
          batchId: editingRecord?.batchId,
          reconStatus: editingRecord?.reconStatus,
          status,
        },
        user.uid,
        user.email || '',
        data.items,
        editingId || undefined,
        editingRecord || undefined
      );
      const savedNo = invoiceNumber.trim();
      const targetTab =
        docType === PurchaseDocType.EXPENSE_BILL
          ? 'expenses'
          : docType === PurchaseDocType.DEBIT_NOTE || docType === PurchaseDocType.PURCHASE_RETURN
            ? 'returns'
            : 'register';
      const wasEditing = Boolean(editingId);
      resetForm(docType);
      await refreshData();
      notify(
        'success',
        `${wasEditing ? 'Updated' : 'Saved'} ${DOC_TYPE_LABELS[docType]} ${savedNo}${status === DocStatus.FINALISED ? ' and updated ledger & ITC registers.' : ' as draft.'}`
      );
      navigate('purchases', targetTab);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to save purchase.');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmCancel = async (reason: string) => {
    if (!activeCompany || !user || !cancelTarget) return;
    try {
      await cancelPurchase(
        activeCompany,
        cancelTarget,
        data.vouchers,
        data.items,
        user.uid,
        user.email || '',
        reason
      );
      const no = cancelTarget.invoiceNumber;
      setCancelTarget(null);
      await refreshData();
      notify('success', `Cancelled ${no} and posted a reversal journal voucher.`);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to cancel purchase.');
    }
  };

  const handleConfirmDelete = async () => {
    if (!activeCompany || !user || !deleteTarget) return;
    try {
      await deletePurchaseDraft(activeCompany.id, deleteTarget, user.uid, user.email || '');
      const no = deleteTarget.invoiceNumber;
      setDeleteTarget(null);
      await refreshData();
      notify('success', `Deleted draft ${no}.`);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to delete draft.');
    }
  };

  // Filtered list for Register / Expenses / Returns
  const displayedPurchases = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return periodPurchases.filter((p) => {
      if (activeSubtab === 'expenses' && p.docType !== PurchaseDocType.EXPENSE_BILL) return false;
      if (
        activeSubtab === 'returns' &&
        p.docType !== PurchaseDocType.PURCHASE_RETURN &&
        p.docType !== PurchaseDocType.DEBIT_NOTE
      ) {
        return false;
      }
      if (activeSubtab === 'register') {
        if (typeFilter === 'INVOICES' && p.docType !== PurchaseDocType.PURCHASE_INVOICE) return false;
        if (typeFilter === 'EXPENSES' && p.docType !== PurchaseDocType.EXPENSE_BILL) return false;
        if (typeFilter === 'DEBIT_NOTES' && p.docType !== PurchaseDocType.DEBIT_NOTE) return false;
        if (typeFilter === 'RETURNS' && p.docType !== PurchaseDocType.PURCHASE_RETURN) return false;
        if (typeFilter === 'CANCELLED' && p.status !== DocStatus.CANCELLED) return false;
      }
      if (statusFilter !== 'ALL' && p.status !== statusFilter) return false;
      if (itcFilter !== 'ALL' && p.itcEligibility !== itcFilter) return false;
      if (q) {
        const hay = [
          p.invoiceNumber,
          p.supplierName,
          p.supplierGstin || '',
          p.expenseCategory || '',
          p.docType.replace(/_/g, ' '),
          String(p.grandTotal),
          p.notes || '',
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [periodPurchases, activeSubtab, typeFilter, statusFilter, itcFilter, searchQuery]);

  // Register export helpers
  const registerExportCols: TableExportColumn[] = [
    { header: 'Date', key: 'date' },
    { header: 'Invoice No', key: 'invoiceNumber' },
    { header: 'Type', key: 'docTypeLabel' },
    { header: 'Category', key: 'category' },
    { header: 'Supplier', key: 'supplierName' },
    { header: 'GSTIN', key: 'supplierGstin' },
    { header: 'State', key: 'supplierState' },
    { header: 'Taxable', key: 'totalTaxable', align: 'right' },
    { header: 'CGST', key: 'totalCgst', align: 'right' },
    { header: 'SGST', key: 'totalSgst', align: 'right' },
    { header: 'IGST', key: 'totalIgst', align: 'right' },
    { header: 'Total GST', key: 'totalGst', align: 'right' },
    { header: 'Grand Total', key: 'grandTotal', align: 'right' },
    { header: 'ITC', key: 'itcEligibility' },
    { header: 'Status', key: 'status' },
  ];

  const registerExportRows = useMemo(
    () =>
      displayedPurchases.map((p) => ({
        ...p,
        date: formatDateDDMMMYYYY(p.invoiceDate),
        docTypeLabel: DOC_TYPE_LABELS[p.docType],
        category: p.expenseCategory || '—',
      })),
    [displayedPurchases]
  );

  // Reports aggregations (exclude cancelled)
  const activePeriodPurchases = useMemo(
    () => periodPurchases.filter((p) => p.status !== DocStatus.CANCELLED),
    [periodPurchases]
  );

  const reportData = useMemo(() => {
    const signOf = (p: PurchaseRecord) =>
      p.docType === PurchaseDocType.PURCHASE_RETURN || p.docType === PurchaseDocType.DEBIT_NOTE ? -1 : 1;

    if (reportMode === 'SUPPLIER') {
      const map = new Map<
        string,
        { label: string; gstin: string; count: number; taxable: number; cgst: number; sgst: number; igst: number; gst: number; total: number }
      >();
      activePeriodPurchases.forEach((p) => {
        const key = `${p.supplierName.toLowerCase()}__${(p.supplierGstin || '').toLowerCase()}`;
        const cur = map.get(key) || {
          label: p.supplierName,
          gstin: p.supplierGstin || 'Unregistered',
          count: 0,
          taxable: 0,
          cgst: 0,
          sgst: 0,
          igst: 0,
          gst: 0,
          total: 0,
        };
        const s = signOf(p);
        cur.count += 1;
        cur.taxable = round2(cur.taxable + s * p.totalTaxable);
        cur.cgst = round2(cur.cgst + s * p.totalCgst);
        cur.sgst = round2(cur.sgst + s * p.totalSgst);
        cur.igst = round2(cur.igst + s * p.totalIgst);
        cur.gst = round2(cur.gst + s * p.totalGst);
        cur.total = round2(cur.total + s * p.grandTotal);
        map.set(key, cur);
      });
      const rows = Array.from(map.values()).sort((a, b) => b.total - a.total);
      const cols: TableExportColumn[] = [
        { header: 'Supplier Name', key: 'label' },
        { header: 'GSTIN', key: 'gstin' },
        { header: 'Docs', key: 'count', align: 'right' },
        { header: 'Taxable', key: 'taxable', align: 'right' },
        { header: 'CGST', key: 'cgst', align: 'right' },
        { header: 'SGST', key: 'sgst', align: 'right' },
        { header: 'IGST', key: 'igst', align: 'right' },
        { header: 'Total GST', key: 'gst', align: 'right' },
        { header: 'Net Total', key: 'total', align: 'right' },
      ];
      return { title: 'Purchase Summary by Supplier', cols, rows };
    }

    if (reportMode === 'CATEGORY') {
      const map = new Map<
        string,
        { label: string; count: number; taxable: number; gst: number; total: number }
      >();
      activePeriodPurchases.forEach((p) => {
        const label =
          p.docType === PurchaseDocType.EXPENSE_BILL
            ? `Expense: ${p.expenseCategory || 'Other Expenses'}`
            : DOC_TYPE_LABELS[p.docType];
        const cur = map.get(label) || { label, count: 0, taxable: 0, gst: 0, total: 0 };
        const s = signOf(p);
        cur.count += 1;
        cur.taxable = round2(cur.taxable + s * p.totalTaxable);
        cur.gst = round2(cur.gst + s * p.totalGst);
        cur.total = round2(cur.total + s * p.grandTotal);
        map.set(label, cur);
      });
      const rows = Array.from(map.values()).sort((a, b) => Math.abs(b.total) - Math.abs(a.total));
      const cols: TableExportColumn[] = [
        { header: 'Category / Document Type', key: 'label' },
        { header: 'Docs', key: 'count', align: 'right' },
        { header: 'Taxable', key: 'taxable', align: 'right' },
        { header: 'Total GST', key: 'gst', align: 'right' },
        { header: 'Net Total', key: 'total', align: 'right' },
      ];
      return { title: 'Purchase Summary by Category / Type', cols, rows };
    }

    if (reportMode === 'HSN') {
      const map = new Map<
        string,
        { label: string; qty: number; taxable: number; cgst: number; sgst: number; igst: number; gst: number; total: number }
      >();
      activePeriodPurchases.forEach((p) => {
        const s = signOf(p);
        if (p.items.length === 0) {
          const key = p.expenseCategory ? `SAC / ${p.expenseCategory}` : 'UNSPECIFIED';
          const cur = map.get(key) || { label: key, qty: 0, taxable: 0, cgst: 0, sgst: 0, igst: 0, gst: 0, total: 0 };
          cur.qty += s * 1;
          cur.taxable = round2(cur.taxable + s * p.totalTaxable);
          cur.cgst = round2(cur.cgst + s * p.totalCgst);
          cur.sgst = round2(cur.sgst + s * p.totalSgst);
          cur.igst = round2(cur.igst + s * p.totalIgst);
          cur.gst = round2(cur.gst + s * p.totalGst);
          cur.total = round2(cur.total + s * p.grandTotal);
          map.set(key, cur);
        } else {
          p.items.forEach((it) => {
            const key = it.hsnSac || 'UNSPECIFIED';
            const cur = map.get(key) || { label: key, qty: 0, taxable: 0, cgst: 0, sgst: 0, igst: 0, gst: 0, total: 0 };
            const lineGst = round2(it.cgst + it.sgst + it.igst);
            cur.qty = round2(cur.qty + s * it.qty);
            cur.taxable = round2(cur.taxable + s * it.taxableValue);
            cur.cgst = round2(cur.cgst + s * it.cgst);
            cur.sgst = round2(cur.sgst + s * it.sgst);
            cur.igst = round2(cur.igst + s * it.igst);
            cur.gst = round2(cur.gst + s * lineGst);
            cur.total = round2(cur.total + s * it.lineTotal);
            map.set(key, cur);
          });
        }
      });
      const rows = Array.from(map.values()).sort((a, b) => b.taxable - a.taxable);
      const cols: TableExportColumn[] = [
        { header: 'HSN / SAC', key: 'label' },
        { header: 'Qty', key: 'qty', align: 'right' },
        { header: 'Taxable', key: 'taxable', align: 'right' },
        { header: 'CGST', key: 'cgst', align: 'right' },
        { header: 'SGST', key: 'sgst', align: 'right' },
        { header: 'IGST', key: 'igst', align: 'right' },
        { header: 'Total GST', key: 'gst', align: 'right' },
        { header: 'Total', key: 'total', align: 'right' },
      ];
      return { title: 'Purchase HSN / SAC Summary', cols, rows };
    }

    if (reportMode === 'GST_RATE') {
      const map = new Map<
        string,
        { label: string; count: number; taxable: number; cgst: number; sgst: number; igst: number; gst: number; total: number }
      >();
      activePeriodPurchases.forEach((p) => {
        const s = signOf(p);
        if (p.items.length === 0) {
          const inferred = p.totalTaxable > 0 ? Math.round((p.totalGst / p.totalTaxable) * 100) : 0;
          const label = `${inferred}%`;
          const cur = map.get(label) || { label, count: 0, taxable: 0, cgst: 0, sgst: 0, igst: 0, gst: 0, total: 0 };
          cur.count += 1;
          cur.taxable = round2(cur.taxable + s * p.totalTaxable);
          cur.cgst = round2(cur.cgst + s * p.totalCgst);
          cur.sgst = round2(cur.sgst + s * p.totalSgst);
          cur.igst = round2(cur.igst + s * p.totalIgst);
          cur.gst = round2(cur.gst + s * p.totalGst);
          cur.total = round2(cur.total + s * p.grandTotal);
          map.set(label, cur);
        } else {
          p.items.forEach((it) => {
            const label = `${it.gstRate}%`;
            const cur = map.get(label) || { label, count: 0, taxable: 0, cgst: 0, sgst: 0, igst: 0, gst: 0, total: 0 };
            const lineGst = round2(it.cgst + it.sgst + it.igst);
            cur.count += 1;
            cur.taxable = round2(cur.taxable + s * it.taxableValue);
            cur.cgst = round2(cur.cgst + s * it.cgst);
            cur.sgst = round2(cur.sgst + s * it.sgst);
            cur.igst = round2(cur.igst + s * it.igst);
            cur.gst = round2(cur.gst + s * lineGst);
            cur.total = round2(cur.total + s * it.lineTotal);
            map.set(label, cur);
          });
        }
      });
      const rows = Array.from(map.values()).sort(
        (a, b) => parseFloat(a.label) - parseFloat(b.label)
      );
      const cols: TableExportColumn[] = [
        { header: 'GST Rate', key: 'label' },
        { header: 'Lines / Docs', key: 'count', align: 'right' },
        { header: 'Taxable', key: 'taxable', align: 'right' },
        { header: 'CGST', key: 'cgst', align: 'right' },
        { header: 'SGST', key: 'sgst', align: 'right' },
        { header: 'IGST', key: 'igst', align: 'right' },
        { header: 'Total GST', key: 'gst', align: 'right' },
        { header: 'Total', key: 'total', align: 'right' },
      ];
      return { title: 'Purchase Summary by GST Rate', cols, rows };
    }

    // ITC
    const map = new Map<
      string,
      { label: string; count: number; taxable: number; cgst: number; sgst: number; igst: number; gst: number; total: number }
    >();
    activePeriodPurchases.forEach((p) => {
      const label = p.itcEligibility.replace(/_/g, ' ');
      const cur = map.get(label) || { label, count: 0, taxable: 0, cgst: 0, sgst: 0, igst: 0, gst: 0, total: 0 };
      const s = signOf(p);
      cur.count += 1;
      cur.taxable = round2(cur.taxable + s * p.totalTaxable);
      cur.cgst = round2(cur.cgst + s * p.totalCgst);
      cur.sgst = round2(cur.sgst + s * p.totalSgst);
      cur.igst = round2(cur.igst + s * p.totalIgst);
      cur.gst = round2(cur.gst + s * p.totalGst);
      cur.total = round2(cur.total + s * p.grandTotal);
      map.set(label, cur);
    });
    const rows = Array.from(map.values());
    const cols: TableExportColumn[] = [
      { header: 'ITC Eligibility', key: 'label' },
      { header: 'Docs', key: 'count', align: 'right' },
      { header: 'Taxable', key: 'taxable', align: 'right' },
      { header: 'CGST', key: 'cgst', align: 'right' },
      { header: 'SGST', key: 'sgst', align: 'right' },
      { header: 'IGST', key: 'igst', align: 'right' },
      { header: 'Total GST', key: 'gst', align: 'right' },
      { header: 'Total', key: 'total', align: 'right' },
    ];
    return { title: 'Input Tax Credit (ITC) Eligibility Summary', cols, rows };
  }, [reportMode, activePeriodPurchases]);

  const outstandingCols: TableExportColumn[] = [
    { header: 'Vendor', key: 'vendorName' },
    { header: 'GSTIN', key: 'gstin' },
    { header: '0-30 Days', key: 'b0_30', align: 'right' },
    { header: '31-60 Days', key: 'b31_60', align: 'right' },
    { header: '61-90 Days', key: 'b61_90', align: 'right' },
    { header: '90+ Days', key: 'b90plus', align: 'right' },
    { header: 'Total Payable', key: 'total', align: 'right' },
  ];

  const outstandingRows = useMemo(
    () =>
      ageing.map((r) => ({
        vendorName: r.party.name,
        gstin: r.party.gstin || 'Unregistered',
        b0_30: r.b0_30,
        b31_60: r.b31_60,
        b61_90: r.b61_90,
        b90plus: r.b90plus,
        total: r.total,
      })),
    [ageing]
  );

  const canEditRow = (p: PurchaseRecord) => {
    if (p.status === DocStatus.CANCELLED) return false;
    if (p.status === DocStatus.DRAFT) return canEditPurchases || canCreate;
    return canEditFinance;
  };

  const canDeleteRow = (p: PurchaseRecord) =>
    p.status === DocStatus.DRAFT && (canEditPurchases || canEditFinance || canCreate);

  const canCancelRow = (p: PurchaseRecord) =>
    p.status !== DocStatus.DRAFT && p.status !== DocStatus.CANCELLED && canEditFinance;

  const isRegisterView =
    activeSubtab === 'register' || activeSubtab === 'expenses' || activeSubtab === 'returns';

  return (
    <div className="space-y-4">
      <PageHeader
        title="Purchases & Expenses"
        subtitle={`${activeCompany?.legalName || ''} · FY ${financialYear}${reportingMonth !== 'ALL' ? ` · ${reportingMonth}` : ''}`}
        actions={
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => navigate('purchases', 'import')}
              className={btnSecondary}
            >
              <Upload className="w-3.5 h-3.5" />
              Excel Import
            </button>
            <button
              type="button"
              onClick={() => {
                resetForm(
                  activeSubtab === 'expenses'
                    ? PurchaseDocType.EXPENSE_BILL
                    : activeSubtab === 'returns'
                      ? PurchaseDocType.DEBIT_NOTE
                      : PurchaseDocType.PURCHASE_INVOICE
                );
                navigate('purchases', 'entry');
              }}
              className={btnPrimary}
            >
              <Plus className="w-3.5 h-3.5" />
              Record Purchase
            </button>
          </div>
        }
      />

      {/* Subtab strip */}
      <div className="flex items-center gap-1 overflow-x-auto pb-1 border-b border-slate-200">
        {SUBTABS.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => navigate('purchases', t.key)}
            className={`px-3 py-2 text-[12.5px] font-medium whitespace-nowrap shrink-0 border-b-2 ${
              activeSubtab === t.key
                ? 'border-[#0B5D6B] text-[#0B5D6B]'
                : 'border-transparent text-slate-600 hover:text-[#0F1F2E]'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* OVERVIEW */}
      {activeSubtab === 'overview' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <KpiTile label="Net Purchases (Taxable)" value={formatINR(purSum.netPurchases)} tone="accent" />
            <KpiTile label="Expense Bills" value={formatINR(purSum.totalExpenses)} onClick={() => navigate('purchases', 'expenses')} />
            <KpiTile label="Eligible Input Tax Credit" value={formatINR(purSum.eligibleItc)} tone="positive" />
            <KpiTile
              label="Accounts Payable"
              value={formatINR(purSum.accountsPayable)}
              tone={purSum.accountsPayable > 0 ? 'warning' : 'neutral'}
              onClick={() => navigate('purchases', 'outstanding')}
            />
            <KpiTile label="Purchase Returns" value={formatINR(purSum.totalReturns)} onClick={() => navigate('purchases', 'returns')} />
            <KpiTile label="Ineligible / Blocked ITC" value={formatINR(purSum.ineligibleItc + purSum.blockedItc)} />
            <KpiTile label="Pending Recon ITC" value={formatINR(purSum.pendingReconItc)} />
            <KpiTile label="RCM Liability" value={formatINR(purSum.rcmLiability)} />
          </div>

          <SectionCard title="Monthly Purchases vs Expenses" meta={`FY ${financialYear} (Taxable Value)`}>
            <div className="h-[220px]">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={FY_MONTHS.map((m) => {
                    const ps = computePurchaseSummary(data.purchases, financialYear, m.key);
                    return {
                      month: m.label,
                      Purchases: ps.netPurchases,
                      Expenses: ps.totalExpenses,
                    };
                  })}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                  <XAxis dataKey="month" tick={{ fontSize: 11, fill: '#526275' }} />
                  <YAxis tick={{ fontSize: 11, fill: '#526275' }} width={60} />
                  <Tooltip formatter={(val: unknown) => formatINR(Number(val))} />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                  <Bar dataKey="Purchases" fill="#0B5D6B" radius={[2, 2, 0, 0]} />
                  <Bar dataKey="Expenses" fill="#B45309" radius={[2, 2, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </SectionCard>

          <SectionCard
            title="Recent Purchases & Expenses"
            meta={`Showing latest ${Math.min(8, periodPurchases.length)} of ${periodPurchases.length} records in selected period`}
            actions={
              <button
                type="button"
                onClick={() => navigate('purchases', 'register')}
                className={btnSecondary}
              >
                Open Full Register
              </button>
            }
            noPad
          >
            <div className="overflow-x-auto">
              <table className="w-full text-[12.5px]">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="px-4 py-2 text-left font-medium">Date</th>
                    <th className="px-3 py-2 text-left font-medium">Invoice No.</th>
                    <th className="px-3 py-2 text-left font-medium">Supplier</th>
                    <th className="px-3 py-2 text-left font-medium">Type</th>
                    <th className="px-3 py-2 text-right font-medium">Total</th>
                    <th className="px-3 py-2 text-left font-medium">Status</th>
                    <th className="px-4 py-2 text-right font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {periodPurchases.slice(0, 8).map((p) => (
                    <tr key={p.id} className="hover:bg-slate-50">
                      <td className="px-4 py-2 font-mono whitespace-nowrap">{formatDateDDMMMYYYY(p.invoiceDate)}</td>
                      <td className="px-3 py-2"><DocRefLink label={p.invoiceNumber} target={{ kind: 'PURCHASE', id: p.id }} /></td>
                      <td className="px-3 py-2"><PartyLink partyId={p.supplierId} name={p.supplierName} /></td>
                      <td className="px-3 py-2 text-slate-600">{p.expenseCategory || DOC_TYPE_LABELS[p.docType]}</td>
                      <td className="px-3 py-2 text-right font-mono font-medium tabular-nums">{formatINR(p.grandTotal)}</td>
                      <td className="px-3 py-2"><StatusText status={p.status} /></td>
                      <td className="px-4 py-2 text-right">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => setViewPurchase(p)}
                            className="p-1.5 text-slate-500 hover:text-[#0B5D6B] hover:bg-slate-100 rounded"
                            title="View Details"
                          >
                            <Eye className="w-3.5 h-3.5" />
                          </button>
                          {canEditRow(p) && (
                            <button
                              type="button"
                              onClick={() => loadIntoForm(p)}
                              className="p-1.5 text-slate-500 hover:text-[#0B5D6B] hover:bg-slate-100 rounded"
                              title="Edit"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                  {periodPurchases.length === 0 && (
                    <tr>
                      <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                        No purchase or expense entries in this period yet. Record a purchase or import an Excel sheet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </SectionCard>
        </div>
      )}

      {/* ENTRY / EDIT FORM */}
      {activeSubtab === 'entry' && (
        <SectionCard
          title={
            editingId
              ? `Edit ${DOC_TYPE_LABELS[docType]} — ${editingRecord?.invoiceNumber}`
              : 'Record Purchase Invoice / Expense Bill / Debit Note'
          }
          meta="Automatically posts double-entry voucher, updates ITC register, and adjusts stock inward/outward for goods"
          actions={
            editingId ? (
              <button
                type="button"
                onClick={() => resetForm(PurchaseDocType.PURCHASE_INVOICE)}
                className={btnSecondary}
              >
                <X className="w-3.5 h-3.5" />
                Cancel Edit
              </button>
            ) : undefined
          }
        >
          {editingId && editingRecord?.status === DocStatus.FINALISED && (
            <div className="mb-4 px-3.5 py-2.5 bg-amber-50 border border-amber-200 rounded-md text-[12px] text-amber-900">
              You are editing a <strong>finalised</strong> transaction. Saving will update the linked accounting voucher, ITC register, and inventory quantity deltas automatically.
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className={labelCls}>Document Type</label>
              <select
                className={inputCls}
                value={docType}
                onChange={(e) => {
                  const next = e.target.value as PurchaseDocType;
                  setDocType(next);
                  if (next !== PurchaseDocType.EXPENSE_BILL && lines.length === 0 && !editingId) {
                    setLines([makeBlankLine(isInterState)]);
                  }
                }}
              >
                <option value={PurchaseDocType.PURCHASE_INVOICE}>Purchase Invoice</option>
                <option value={PurchaseDocType.EXPENSE_BILL}>Expense Bill</option>
                <option value={PurchaseDocType.DEBIT_NOTE}>Debit Note</option>
                <option value={PurchaseDocType.PURCHASE_RETURN}>Purchase Return</option>
              </select>
            </div>
            <div>
              <label className={labelCls}>Supplier Invoice No. *</label>
              <input
                className={`${inputCls} font-mono`}
                value={invoiceNumber}
                onChange={(e) => setInvoiceNumber(e.target.value)}
                placeholder="e.g. SUP/26-27/041"
              />
            </div>
            <div>
              <label className={labelCls}>Invoice Date</label>
              <input
                type="date"
                className={inputCls}
                value={invoiceDate}
                onChange={(e) => setInvoiceDate(e.target.value)}
              />
            </div>
            <div>
              <label className={labelCls}>Select Vendor</label>
              <select className={inputCls} value={supplierId} onChange={(e) => handleSelectVendor(e.target.value)}>
                <option value="">— Enter manually —</option>
                {vendors.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className={labelCls}>Supplier Name *</label>
              <input
                className={inputCls}
                value={supplierName}
                onChange={(e) => setSupplierName(e.target.value)}
              />
            </div>
            <div>
              <label className={labelCls}>Supplier GSTIN</label>
              <input
                className={`${inputCls} font-mono uppercase`}
                maxLength={15}
                value={supplierGstin}
                onChange={(e) => setSupplierGstin(e.target.value.toUpperCase())}
              />
            </div>
            <div>
              <label className={labelCls}>Supplier State ({isInterState ? 'IGST' : 'CGST+SGST'})</label>
              <select className={inputCls} value={stateCode} onChange={(e) => setStateCode(e.target.value)}>
                {INDIAN_STATES.map((s) => (
                  <option key={s.code} value={s.code}>
                    {s.code} — {s.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className={labelCls}>ITC Eligibility</label>
              <select
                className={inputCls}
                value={itcEligibility}
                onChange={(e) => setItcEligibility(e.target.value as ItcEligibility)}
              >
                <option value={ItcEligibility.ELIGIBLE}>Eligible ITC</option>
                <option value={ItcEligibility.INELIGIBLE}>Ineligible (Add to Cost)</option>
                <option value={ItcEligibility.BLOCKED}>Blocked Credit (Sec 17(5))</option>
                <option value={ItcEligibility.PENDING_RECON}>Pending GSTR-2B Recon</option>
              </select>
            </div>
            <div>
              <label className={labelCls}>Due Date (Optional)</label>
              <input
                type="date"
                className={inputCls}
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
              />
            </div>
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-5 text-[12.5px]">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={reverseCharge}
                onChange={(e) => setReverseCharge(e.target.checked)}
                className="accent-[#0B5D6B]"
              />
              Reverse Charge Mechanism (RCM)
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={autoRoundOff}
                onChange={(e) => setAutoRoundOff(e.target.checked)}
                className="accent-[#0B5D6B]"
              />
              Auto Round Off
            </label>
            {docType === PurchaseDocType.EXPENSE_BILL && (
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={isRecurring}
                  onChange={(e) => setIsRecurring(e.target.checked)}
                  className="accent-[#0B5D6B]"
                />
                Recurring Monthly Expense
              </label>
            )}
            {docType !== PurchaseDocType.EXPENSE_BILL && editingId && !hasDetailedItems && (
              <button
                type="button"
                onClick={() => setLines([makeBlankLine(isInterState)])}
                className="text-[#0B5D6B] font-medium hover:underline"
              >
                + Convert to Itemised Lines
              </button>
            )}
          </div>

          {!hasDetailedItems ? (
            <div className="mt-4 pt-4 border-t border-slate-200 grid grid-cols-1 sm:grid-cols-4 gap-3">
              {docType === PurchaseDocType.EXPENSE_BILL && (
                <div>
                  <label className={labelCls}>Expense Category</label>
                  <select
                    className={inputCls}
                    value={expenseCategory}
                    onChange={(e) => setExpenseCategory(e.target.value)}
                  >
                    {EXPENSE_CATS.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              <div>
                <label className={labelCls}>Taxable Amount ({curSymTrim})</label>
                <input
                  type="number"
                  className={`${inputCls} font-mono`}
                  value={simpleAmount}
                  onChange={(e) => setSimpleAmount(Number(e.target.value))}
                />
              </div>
              <div>
                <label className={labelCls}>GST Rate (%)</label>
                <select
                  className={inputCls}
                  value={simpleGstRate}
                  onChange={(e) => setSimpleGstRate(Number(e.target.value))}
                >
                  {GST_RATES.map((r) => (
                    <option key={r} value={r}>
                      {r}%
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className={labelCls}>Additional Charges ({curSymTrim})</label>
                <input
                  type="number"
                  className={`${inputCls} font-mono`}
                  value={additionalCharges}
                  onChange={(e) => setAdditionalCharges(Number(e.target.value))}
                />
              </div>
            </div>
          ) : (
            <div className="mt-4 pt-4 border-t border-slate-200 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-[12.5px] font-semibold">Item Details</span>
                <button
                  type="button"
                  onClick={() => setLines((p) => [...p, makeBlankLine(isInterState)])}
                  className={btnSecondary}
                >
                  <Plus className="w-3.5 h-3.5" /> Add Row
                </button>
              </div>
              <div className="overflow-x-auto border border-slate-200 rounded-md">
                <table className="w-full text-[12px]">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <tr>
                      <th className="px-2 py-2 text-left">Item / Description</th>
                      <th className="px-2 py-2 text-left w-24">HSN</th>
                      <th className="px-2 py-2 text-right w-16">Qty</th>
                      <th className="px-2 py-2 text-right w-24">Rate</th>
                      <th className="px-2 py-2 text-right w-16">Disc%</th>
                      <th className="px-2 py-2 text-right w-16">GST%</th>
                      <th className="px-2 py-2 text-right w-28">Total</th>
                      <th className="w-8" />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {lines.map((l, idx) => (
                      <tr key={l.id}>
                        <td className="px-2 py-2 space-y-1">
                          <select
                            className="w-full px-1.5 py-1 text-[11.5px] border border-slate-200 rounded"
                            value={l.itemId || ''}
                            onChange={(e) => {
                              const it = data.items.find((x) => x.id === e.target.value);
                              if (!it) {
                                setLines((p) =>
                                  p.map((x, i) => (i === idx ? { ...x, itemId: undefined } : x))
                                );
                                return;
                              }
                              setLines((p) =>
                                p.map((x, i) =>
                                  i === idx
                                    ? calculateInvoiceLine(
                                        {
                                          ...x,
                                          itemId: it.id,
                                          description: it.name,
                                          hsnSac: it.hsnSac,
                                          unit: it.unit,
                                          rate: it.purchasePrice,
                                          gstRate: it.gstRate,
                                        },
                                        isInterState
                                      )
                                    : x
                                )
                              );
                            }}
                          >
                            <option value="">— Custom / Non-stock —</option>
                            {data.items.map((it) => (
                              <option key={it.id} value={it.id}>
                                {it.name}
                              </option>
                            ))}
                          </select>
                          <input
                            className="w-full px-2 py-1 text-[12px] border border-slate-300 rounded"
                            placeholder="Description..."
                            value={l.description}
                            onChange={(e) =>
                              setLines((p) =>
                                p.map((x, i) => (i === idx ? { ...x, description: e.target.value } : x))
                              )
                            }
                          />
                        </td>
                        <td className="px-2 py-2">
                          <input
                            className="w-full px-1.5 py-1 font-mono border border-slate-300 rounded"
                            value={l.hsnSac}
                            onChange={(e) =>
                              setLines((p) =>
                                p.map((x, i) => (i === idx ? { ...x, hsnSac: e.target.value } : x))
                              )
                            }
                          />
                        </td>
                        <td className="px-2 py-2">
                          <input
                            type="number"
                            className="w-full px-1.5 py-1 font-mono text-right border border-slate-300 rounded"
                            value={l.qty}
                            onChange={(e) =>
                              setLines((p) =>
                                p.map((x, i) => (i === idx ? { ...x, qty: Number(e.target.value) } : x))
                              )
                            }
                          />
                        </td>
                        <td className="px-2 py-2">
                          <input
                            type="number"
                            className="w-full px-1.5 py-1 font-mono text-right border border-slate-300 rounded"
                            value={l.rate}
                            onChange={(e) =>
                              setLines((p) =>
                                p.map((x, i) => (i === idx ? { ...x, rate: Number(e.target.value) } : x))
                              )
                            }
                          />
                        </td>
                        <td className="px-2 py-2">
                          <input
                            type="number"
                            className="w-full px-1.5 py-1 font-mono text-right border border-slate-300 rounded"
                            value={l.discountPercent}
                            onChange={(e) =>
                              setLines((p) =>
                                p.map((x, i) =>
                                  i === idx ? { ...x, discountPercent: Number(e.target.value) } : x
                                )
                              )
                            }
                          />
                        </td>
                        <td className="px-2 py-2">
                          <select
                            className="w-full px-1 py-1 font-mono border border-slate-300 rounded"
                            value={l.gstRate}
                            onChange={(e) =>
                              setLines((p) =>
                                p.map((x, i) => (i === idx ? { ...x, gstRate: Number(e.target.value) } : x))
                              )
                            }
                          >
                            {GST_RATES.map((r) => (
                              <option key={r} value={r}>
                                {r}%
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="px-2 py-2 text-right font-mono tabular-nums">
                          {formatINR(totals.recalc[idx]?.lineTotal || 0)}
                        </td>
                        <td className="px-2 text-center">
                          {lines.length > 1 && (
                            <button
                              type="button"
                              onClick={() => setLines((p) => p.filter((_, i) => i !== idx))}
                              className="text-slate-400 hover:text-red-600"
                              aria-label="Remove row"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 pt-1">
                <div>
                  <label className={labelCls}>Additional Charges / Freight ({curSymTrim})</label>
                  <input
                    type="number"
                    className={`${inputCls} font-mono`}
                    value={additionalCharges}
                    onChange={(e) => setAdditionalCharges(Number(e.target.value))}
                  />
                </div>
                <div className="sm:col-span-3">
                  <label className={labelCls}>Notes / Narration</label>
                  <input
                    className={inputCls}
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Optional notes, reference invoice details, or remarks..."
                  />
                </div>
              </div>
            </div>
          )}

          {!hasDetailedItems && (
            <div className="mt-3">
              <label className={labelCls}>Notes / Narration</label>
              <input
                className={inputCls}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Optional notes, billing period, or remarks..."
              />
            </div>
          )}

          <div className="mt-4 pt-4 border-t border-slate-200 flex flex-wrap items-center justify-between gap-4">
            <div className="flex flex-wrap gap-5 text-[12.5px]">
              <span>
                Taxable: <strong className="font-mono">{formatINR(totals.taxable)}</strong>
              </span>
              {isInterState ? (
                <span>
                  IGST: <strong className="font-mono">{formatINR(totals.igst)}</strong>
                </span>
              ) : (
                <>
                  <span>
                    CGST: <strong className="font-mono">{formatINR(totals.cgst)}</strong>
                  </span>
                  <span>
                    SGST: <strong className="font-mono">{formatINR(totals.sgst)}</strong>
                  </span>
                </>
              )}
              {totals.addl !== 0 && (
                <span>
                  Charges: <strong className="font-mono">{formatINR(totals.addl)}</strong>
                </span>
              )}
              <span>
                Round Off:{' '}
                <strong className="font-mono">
                  {totals.roundOff >= 0 ? '+' : ''}
                  {formatINR(totals.roundOff)}
                </strong>
              </span>
              <span>
                Grand Total:{' '}
                <strong className="font-mono text-[#0B5D6B]">{formatINR(totals.grandTotal)}</strong>
              </span>
            </div>

            {(canCreate || (editingId && canEditPurchases)) && (
              <div className="flex gap-2">
                {(!editingId || editingRecord?.status === DocStatus.DRAFT) && (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => handleSave(DocStatus.DRAFT)}
                    className={btnSecondary}
                  >
                    Save Draft
                  </button>
                )}
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => handleSave(DocStatus.FINALISED)}
                  className={btnPrimary}
                >
                  {saving ? 'Saving...' : editingId ? 'Update & Post' : 'Finalise & Post'}
                </button>
              </div>
            )}
          </div>
        </SectionCard>
      )}

      {/* REGISTER / EXPENSES / RETURNS */}
      {isRegisterView && (
        <SectionCard
          title={
            activeSubtab === 'expenses'
              ? `Expense Management Register (${displayedPurchases.length})`
              : activeSubtab === 'returns'
                ? `Purchase Returns & Debit Notes (${displayedPurchases.length})`
                : `Purchase Register (${displayedPurchases.length})`
          }
          meta="View, edit, duplicate, raise debit notes, cancel with reversal journal, or export registers"
          actions={
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() =>
                  exportRowsToExcel(
                    `Purchase_Register_${activeSubtab}_${financialYear}`,
                    'Purchases',
                    registerExportCols,
                    registerExportRows
                  )
                }
                className={btnSecondary}
              >
                <Download className="w-3.5 h-3.5" />
                Excel
              </button>
              <button
                type="button"
                onClick={() =>
                  exportRowsToCsv(
                    `Purchase_Register_${activeSubtab}_${financialYear}`,
                    registerExportCols,
                    registerExportRows
                  )
                }
                className={btnSecondary}
              >
                CSV
              </button>
              <button
                type="button"
                onClick={() =>
                  exportReportToPdf(
                    activeSubtab === 'expenses'
                      ? 'Expense Management Register'
                      : activeSubtab === 'returns'
                        ? 'Purchase Returns & Debit Notes'
                        : 'Purchase Register',
                    `FY ${financialYear}${reportingMonth !== 'ALL' ? ` · ${reportingMonth}` : ''} · ${displayedPurchases.length} records`,
                    activeCompany,
                    registerExportCols.slice(0, 13),
                    registerExportRows,
                    `Purchase_Register_${activeSubtab}_${financialYear}`
                  )
                }
                className={btnSecondary}
              >
                PDF
              </button>
            </div>
          }
          noPad
        >
          {/* Filter bar */}
          <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-col gap-2.5">
            {activeSubtab === 'register' && (
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    { key: 'ALL', label: 'All' },
                    { key: 'INVOICES', label: 'Purchase Invoices' },
                    { key: 'EXPENSES', label: 'Expense Bills' },
                    { key: 'DEBIT_NOTES', label: 'Debit Notes' },
                    { key: 'RETURNS', label: 'Returns' },
                    { key: 'CANCELLED', label: 'Cancelled' },
                  ] as const
                ).map((pill) => (
                  <button
                    key={pill.key}
                    type="button"
                    onClick={() => setTypeFilter(pill.key)}
                    className={`px-2.5 py-1 text-[11.5px] font-medium rounded border transition-colors ${
                      typeFilter === pill.key
                        ? 'bg-[#0B5D6B] text-white border-[#0B5D6B]'
                        : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-100'
                    }`}
                  >
                    {pill.label}
                  </button>
                ))}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative flex-1 min-w-[220px]">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search invoice no., supplier, GSTIN, category, amount..."
                  className="w-full pl-8 pr-7 py-1.5 text-[12.5px] bg-white border border-slate-300 rounded-md focus:outline-none focus:border-[#0B5D6B]"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                    aria-label="Clear search"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="px-2.5 py-1.5 text-[12px] bg-white border border-slate-300 rounded-md focus:outline-none focus:border-[#0B5D6B]"
              >
                <option value="ALL">All Statuses</option>
                <option value={DocStatus.DRAFT}>Draft</option>
                <option value={DocStatus.FINALISED}>Finalised</option>
                <option value={DocStatus.PARTIALLY_PAID}>Partially Paid</option>
                <option value={DocStatus.PAID}>Paid</option>
                <option value={DocStatus.CANCELLED}>Cancelled</option>
              </select>

              <select
                value={itcFilter}
                onChange={(e) => setItcFilter(e.target.value)}
                className="px-2.5 py-1.5 text-[12px] bg-white border border-slate-300 rounded-md focus:outline-none focus:border-[#0B5D6B]"
              >
                <option value="ALL">All ITC</option>
                <option value={ItcEligibility.ELIGIBLE}>Eligible</option>
                <option value={ItcEligibility.INELIGIBLE}>Ineligible</option>
                <option value={ItcEligibility.BLOCKED}>Blocked</option>
                <option value={ItcEligibility.PENDING_RECON}>Pending Recon</option>
              </select>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-[12.5px]">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="px-4 py-2 text-left font-medium">Date</th>
                  <th className="px-3 py-2 text-left font-medium">Invoice No.</th>
                  <th className="px-3 py-2 text-left font-medium">Supplier</th>
                  <th className="px-3 py-2 text-left font-medium">Category / Type</th>
                  <th className="px-3 py-2 text-right font-medium">Taxable</th>
                  <th className="px-3 py-2 text-right font-medium">GST</th>
                  <th className="px-3 py-2 text-right font-medium">Total</th>
                  <th className="px-3 py-2 text-left font-medium">ITC</th>
                  <th className="px-3 py-2 text-left font-medium">Status</th>
                  <th className="px-4 py-2 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {displayedPurchases.map((p) => (
                  <tr key={p.id} className="hover:bg-slate-50">
                    <td className="px-4 py-2 font-mono whitespace-nowrap">
                      {formatDateDDMMMYYYY(p.invoiceDate)}
                    </td>
                    <td className="px-3 py-2">
                      <DocRefLink label={p.invoiceNumber} target={{ kind: 'PURCHASE', id: p.id }} />
                    </td>
                    <td className="px-3 py-2">
                      <div><PartyLink partyId={p.supplierId} name={p.supplierName} /></div>
                      {p.supplierGstin && (
                        <div className="text-[10.5px] font-mono text-slate-500">{p.supplierGstin}</div>
                      )}
                    </td>
                    <td className="px-3 py-2 text-slate-600 whitespace-nowrap">
                      {p.expenseCategory || DOC_TYPE_LABELS[p.docType]}
                    </td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums">
                      {formatINR(p.totalTaxable)}
                    </td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums">
                      {formatINR(p.totalGst)}
                    </td>
                    <td className="px-3 py-2 text-right font-mono font-medium tabular-nums">
                      {formatINR(p.grandTotal)}
                    </td>
                    <td className="px-3 py-2">
                      <StatusText status={p.itcEligibility} />
                    </td>
                    <td className="px-3 py-2">
                      <StatusText status={p.status} />
                    </td>
                    <td className="px-4 py-2 text-right">
                      <div className="inline-flex items-center gap-0.5">
                        <button
                          type="button"
                          onClick={() => setViewPurchase(p)}
                          className="p-1.5 text-slate-500 hover:text-[#0B5D6B] hover:bg-slate-100 rounded"
                          title="View Details / Print"
                        >
                          <Eye className="w-3.5 h-3.5" />
                        </button>
                        {canEditRow(p) && (
                          <button
                            type="button"
                            onClick={() => loadIntoForm(p)}
                            className="p-1.5 text-slate-500 hover:text-[#0B5D6B] hover:bg-slate-100 rounded"
                            title="Edit Transaction"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {canCreate && (
                          <button
                            type="button"
                            onClick={() => loadIntoForm(p, true)}
                            className="p-1.5 text-slate-500 hover:text-[#0B5D6B] hover:bg-slate-100 rounded"
                            title="Duplicate"
                          >
                            <Copy className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {canCreate &&
                          p.docType === PurchaseDocType.PURCHASE_INVOICE &&
                          p.status !== DocStatus.DRAFT &&
                          p.status !== DocStatus.CANCELLED && (
                            <button
                              type="button"
                              onClick={() => createDebitNoteFromPurchase(p)}
                              className="px-1.5 py-0.5 text-[10.5px] font-semibold text-[#0B5D6B] border border-[#0B5D6B]/30 rounded hover:bg-[#0B5D6B]/10 ml-0.5"
                              title="Raise Debit Note / Return"
                            >
                              DN
                            </button>
                          )}
                        {canCancelRow(p) && (
                          <button
                            type="button"
                            onClick={() => setCancelTarget(p)}
                            className="p-1.5 text-slate-500 hover:text-amber-700 hover:bg-amber-50 rounded"
                            title="Cancel & Post Reversal"
                          >
                            <Ban className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {canDeleteRow(p) && (
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(p)}
                            className="p-1.5 text-slate-500 hover:text-red-700 hover:bg-red-50 rounded"
                            title="Delete Draft"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
                {displayedPurchases.length === 0 && (
                  <tr>
                    <td colSpan={10} className="px-4 py-8 text-center text-slate-500">
                      No matching purchase or expense records found.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </SectionCard>
      )}

      {/* EXCEL IMPORT */}
      {activeSubtab === 'import' && <PurchaseImportTab />}

      {/* SUPPLIER OUTSTANDING */}
      {activeSubtab === 'outstanding' && (
        <SectionCard
          title="Supplier Outstanding & Ageing"
          actions={
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() =>
                  exportRowsToExcel(
                    `Supplier_Outstanding_${financialYear}`,
                    'Outstanding',
                    outstandingCols,
                    outstandingRows
                  )
                }
                className={btnSecondary}
              >
                <Download className="w-3.5 h-3.5" />
                Excel
              </button>
              <button
                type="button"
                onClick={() =>
                  exportRowsToCsv(
                    `Supplier_Outstanding_${financialYear}`,
                    outstandingCols,
                    outstandingRows
                  )
                }
                className={btnSecondary}
              >
                CSV
              </button>
              <button
                type="button"
                onClick={() =>
                  exportReportToPdf(
                    'Supplier Outstanding & Ageing',
                    `FY ${financialYear}`,
                    activeCompany,
                    outstandingCols,
                    outstandingRows,
                    `Supplier_Outstanding_${financialYear}`,
                    'portrait'
                  )
                }
                className={btnSecondary}
              >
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
                  <th className="px-4 py-2 text-left font-medium">Vendor</th>
                  <th className="px-3 py-2 text-right font-medium">0–30 Days</th>
                  <th className="px-3 py-2 text-right font-medium">31–60 Days</th>
                  <th className="px-3 py-2 text-right font-medium">61–90 Days</th>
                  <th className="px-3 py-2 text-right font-medium">90+ Days</th>
                  <th className="px-4 py-2 text-right font-medium">Total Payable</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {ageing.map((r) => (
                  <tr key={r.party.id} className="hover:bg-slate-50">
                    <td className="px-4 py-2"><PartyLink partyId={r.party.id} name={r.party.name} /></td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums">{formatINR(r.b0_30)}</td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums">{formatINR(r.b31_60)}</td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums">{formatINR(r.b61_90)}</td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums text-red-700">{formatINR(r.b90plus)}</td>
                    <td className="px-4 py-2 text-right font-mono font-semibold tabular-nums">{formatINR(r.total)}</td>
                  </tr>
                ))}
                {ageing.length === 0 && (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                      No supplier outstanding balances recorded.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </SectionCard>
      )}

      {/* PURCHASE REPORTS */}
      {activeSubtab === 'reports' && (
        <SectionCard
          title={reportData.title}
          meta={`FY ${financialYear}${reportingMonth !== 'ALL' ? ` · ${reportingMonth}` : ''} · Excludes cancelled documents`}
          actions={
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() =>
                  exportRowsToExcel(
                    `Purchase_Report_${reportMode}_${financialYear}`,
                    reportMode,
                    reportData.cols,
                    reportData.rows
                  )
                }
                className={btnSecondary}
              >
                <Download className="w-3.5 h-3.5" />
                Excel
              </button>
              <button
                type="button"
                onClick={() =>
                  exportRowsToCsv(
                    `Purchase_Report_${reportMode}_${financialYear}`,
                    reportData.cols,
                    reportData.rows
                  )
                }
                className={btnSecondary}
              >
                CSV
              </button>
              <button
                type="button"
                onClick={() =>
                  exportReportToPdf(
                    reportData.title,
                    `FY ${financialYear}${reportingMonth !== 'ALL' ? ` · ${reportingMonth}` : ''}`,
                    activeCompany,
                    reportData.cols,
                    reportData.rows,
                    `Purchase_Report_${reportMode}_${financialYear}`
                  )
                }
                className={btnSecondary}
              >
                PDF
              </button>
            </div>
          }
          noPad
        >
          <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center gap-1.5">
            {(
              [
                { key: 'SUPPLIER', label: 'By Supplier' },
                { key: 'CATEGORY', label: 'By Category / Type' },
                { key: 'HSN', label: 'By HSN / SAC' },
                { key: 'GST_RATE', label: 'By GST Rate' },
                { key: 'ITC', label: 'By ITC Status' },
              ] as const
            ).map((m) => (
              <button
                key={m.key}
                type="button"
                onClick={() => setReportMode(m.key)}
                className={`px-3 py-1.5 text-[12px] font-medium rounded border transition-colors ${
                  reportMode === m.key
                    ? 'bg-[#0B5D6B] text-white border-[#0B5D6B]'
                    : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-100'
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-[12.5px]">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  {reportData.cols.map((c) => (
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
                {reportData.rows.map((row, idx) => {
                  const rec = row as Record<string, string | number>;
                  return (
                    <tr key={idx} className="hover:bg-slate-50">
                      {reportData.cols.map((c) => {
                        const val = rec[c.key];
                        const isMoney = ['taxable', 'cgst', 'sgst', 'igst', 'gst', 'total'].includes(c.key);
                        return (
                          <td
                            key={c.key}
                            className={`px-3.5 py-2 ${c.align === 'right' ? 'text-right font-mono tabular-nums' : ''} ${
                              c.key === 'total' ? 'font-semibold text-[#0F1F2E]' : ''
                            } ${c.key === 'label' ? 'font-medium text-[#0F1F2E]' : ''}`}
                          >
                            {isMoney ? (
                              formatINR(Number(val || 0))
                            ) : c.key === 'label' && reportMode === 'SUPPLIER' ? (
                              <PartyLink name={String(val ?? '')} />
                            ) : (
                              String(val ?? '—')
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
                {reportData.rows.length === 0 && (
                  <tr>
                    <td colSpan={reportData.cols.length} className="px-4 py-8 text-center text-slate-500">
                      No active purchase or expense transactions to summarise in this period.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </SectionCard>
      )}

      {/* Detail / Print Modal */}
      <PurchaseDetailModal
        purchase={viewPurchase}
        company={activeCompany}
        canEdit={viewPurchase ? canEditRow(viewPurchase) : false}
        onClose={() => setViewPurchase(null)}
        onEdit={(p) => loadIntoForm(p)}
        onDuplicate={(p) => loadIntoForm(p, true)}
        onRaiseDebitNote={(p) => createDebitNoteFromPurchase(p)}
      />

      {/* Cancel with Reversal Modal */}
      <ConfirmModal
        open={Boolean(cancelTarget)}
        title={`Cancel ${cancelTarget?.invoiceNumber || 'Purchase'}?`}
        message={`This will mark ${cancelTarget?.invoiceNumber} (${cancelTarget?.supplierName}) as CANCELLED, post a balancing reversal journal voucher, and restore stock for any goods line items.`}
        confirmLabel="Cancel & Post Reversal"
        destructive
        withReason
        reasonPlaceholder="e.g. Duplicate entry or supplier invoice revised"
        onCancel={() => setCancelTarget(null)}
        onConfirm={handleConfirmCancel}
      />

      {/* Delete Draft Modal */}
      <ConfirmModal
        open={Boolean(deleteTarget)}
        title="Delete Draft Purchase?"
        message={`Permanently delete draft ${deleteTarget?.invoiceNumber} (${deleteTarget?.supplierName})?`}
        confirmLabel="Delete Draft"
        destructive
        onCancel={() => setDeleteTarget(null)}
        onConfirm={handleConfirmDelete}
      />
    </div>
  );
}
