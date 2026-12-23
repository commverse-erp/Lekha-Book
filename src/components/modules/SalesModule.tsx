import React, { useMemo, useState } from 'react';
import {
  Copy,
  Download,
  Eye,
  FilePlus2,
  Plus,
  Printer,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { doc, serverTimestamp, updateDoc } from 'firebase/firestore';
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
  SalesChannel,
  SalesDocType,
  type InvoiceLineItem,
  type SalesInvoice,
} from '../../types/erp.ts';
import { useErp } from '../../contexts/ErpContext.tsx';
import { db } from '../../lib/firebase.ts';
import { computePartyAgeing, computeSalesSummary } from '../../lib/accounting.ts';
import {
  exportInvoiceToPdf,
  exportReportToPdf,
  exportRowsToCsv,
  exportRowsToExcel,
} from '../../lib/exportUtils.ts';
import {
  calculateInvoiceLine,
  formatDateDDMMMYYYY,
  formatINR,
  isDateInPeriod,
  round2,
  todayISO,
} from '../../lib/format.ts';
import { cancelSalesInvoice, saveOrFinaliseSalesInvoice } from '../../lib/postingEngine.ts';
import {
  btnDanger,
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
import { EcommerceImportTab } from './sales/EcommerceImportTab.tsx';
import { InvoiceTemplate } from './sales/InvoiceTemplate.tsx';
import { DocRefLink, ItemLink, PartyLink } from '../ui/EntityLinks.tsx';

const SUBTABS = [
  { key: 'overview', label: 'Sales Overview' },
  { key: 'create', label: 'Create Invoice' },
  { key: 'register', label: 'Sales Register' },
  { key: 'ecommerce', label: 'E-Commerce Import' },
  { key: 'outstanding', label: 'Customer Outstanding' },
  { key: 'returns', label: 'Returns & Credit Notes' },
  { key: 'reports', label: 'Sales Reports' },
];

function makeEmptyLine(isInter: boolean): InvoiceLineItem {
  return calculateInvoiceLine(
    { id: crypto.randomUUID(), description: '', hsnSac: '', qty: 1, unit: 'PCS', rate: 0, discountPercent: 0, gstRate: 18 },
    isInter
  );
}

export function SalesModule() {
  const {
    activeCompany,
    activeSubtab,
    data,
    financialYear,
    reportingMonth,
    customDateFrom,
    customDateTo,
    currencySymbol,
    globalSearch,
    user,
    navigate,
    refreshData,
    notify,
    can,
  } = useErp();
  const curSymTrim = (currencySymbol || '₹').trim();

  const companyStateCode = activeCompany?.stateCode || '27';

  // Invoice builder state
  const [editingId, setEditingId] = useState<string | undefined>(undefined);
  const [docType, setDocType] = useState<SalesDocType>(SalesDocType.TAX_INVOICE);
  const [channel, setChannel] = useState<SalesChannel>(SalesChannel.B2B);
  const [invoiceNumber, setInvoiceNumber] = useState('');
  const [invoiceDate, setInvoiceDate] = useState(todayISO());
  const [dueDate, setDueDate] = useState(todayISO());
  const [originalInvoiceId, setOriginalInvoiceId] = useState('');
  const [originalInvoiceNumber, setOriginalInvoiceNumber] = useState('');
  const [originalInvoiceDate, setOriginalInvoiceDate] = useState('');
  const [customerId, setCustomerId] = useState('');
  const [customerName, setCustomerName] = useState('');
  const [customerGstin, setCustomerGstin] = useState('');
  const [billingAddress, setBillingAddress] = useState('');
  const [shippingAddress, setShippingAddress] = useState('');
  const [posCode, setPosCode] = useState(companyStateCode);
  const [reverseCharge, setReverseCharge] = useState(false);
  const [additionalChargesLabel, setAdditionalChargesLabel] = useState('Freight / Packaging');
  const [additionalCharges, setAdditionalCharges] = useState(0);
  const [autoRoundOff, setAutoRoundOff] = useState(true);
  const [paymentTerms, setPaymentTerms] = useState('Net 30 Days');
  const [notes, setNotes] = useState('');
  const [declaration, setDeclaration] = useState(
    () =>
      activeCompany?.declarationText ||
      'We declare that this invoice shows the actual price of the goods described and that all particulars are true and correct.'
  );
  const [lines, setLines] = useState<InvoiceLineItem[]>(() => [makeEmptyLine(false)]);
  const [showPreview, setShowPreview] = useState(true);
  const [saving, setSaving] = useState(false);

  // Register filters
  const [regView, setRegView] = useState<'ALL' | 'B2B' | 'DIRECT_B2C' | 'ECO' | 'BOS' | 'DEBIT' | 'CREDIT' | 'CANCELLED'>('ALL');
  const [regSearch, setRegSearch] = useState('');
  const [regStatus, setRegStatus] = useState('ALL');
  const [cancelTarget, setCancelTarget] = useState<SalesInvoice | null>(null);
  const [previewTarget, setPreviewTarget] = useState<SalesInvoice | null>(null);
  const [reportKind, setReportKind] = useState<'customer' | 'product' | 'hsn' | 'rate'>('customer');

  const handleDownloadPdf = async (inv: SalesInvoice) => {
    if (!activeCompany) return;
    try {
      await exportInvoiceToPdf(inv, activeCompany);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to generate invoice PDF.');
    }
  };

  const nextNumber = (type: SalesDocType) => {
    const prefix =
      type === SalesDocType.CREDIT_NOTE
        ? activeCompany?.creditNotePrefix || 'CN'
        : type === SalesDocType.DEBIT_NOTE
          ? activeCompany?.debitNotePrefix || 'DN'
          : type === SalesDocType.BILL_OF_SUPPLY
            ? activeCompany?.bosPrefix || 'BOS'
            : activeCompany?.invoicePrefix || 'INV';
    const fyShort = `${financialYear.slice(2, 4)}-${financialYear.slice(5, 7)}`;
    const count = data.salesInvoices.filter((i) => i.docType === type).length + 1;
    return `${prefix}/${fyShort}/${String(count).padStart(3, '0')}`;
  };

  const effectiveInvoiceNumber = invoiceNumber || nextNumber(docType);
  const posObj = INDIAN_STATES.find((s) => s.code === posCode) || { code: companyStateCode, name: activeCompany?.state || 'Maharashtra' };
  const isInterState = posCode !== companyStateCode;
  const isTaxExempt = docType === SalesDocType.BILL_OF_SUPPLY;

  const computedInvoice = useMemo(() => {
    const recalc = lines.map((l) => calculateInvoiceLine(l, isInterState, isTaxExempt));
    const subtotal = round2(recalc.reduce((s, l) => s + l.qty * l.rate, 0));
    const totalDiscount = round2(recalc.reduce((s, l) => s + l.discountAmount, 0));
    const totalTaxable = round2(recalc.reduce((s, l) => s + l.taxableValue, 0));
    const totalCgst = round2(recalc.reduce((s, l) => s + l.cgst, 0));
    const totalSgst = round2(recalc.reduce((s, l) => s + l.sgst, 0));
    const totalIgst = round2(recalc.reduce((s, l) => s + l.igst, 0));
    const totalGst = round2(totalCgst + totalSgst + totalIgst);
    const rawTotal = round2(totalTaxable + totalGst + Number(additionalCharges || 0));
    const grandTotal = autoRoundOff ? Math.round(rawTotal) : rawTotal;
    const roundOff = round2(grandTotal - rawTotal);

    return {
      financialYear,
      docType,
      channel,
      invoiceNumber: effectiveInvoiceNumber,
      invoiceDate,
      dueDate,
      originalInvoiceId: originalInvoiceId || undefined,
      originalInvoiceNumber: originalInvoiceNumber || undefined,
      originalInvoiceDate: originalInvoiceDate || undefined,
      customerId: customerId || undefined,
      customerName: customerName.trim(),
      customerGstin: customerGstin.trim().toUpperCase(),
      billingAddress,
      shippingAddress: shippingAddress || billingAddress,
      placeOfSupply: posObj.name,
      placeOfSupplyCode: posObj.code,
      isInterState,
      reverseCharge,
      items: recalc,
      subtotal,
      totalDiscount,
      totalTaxable,
      totalCgst,
      totalSgst,
      totalIgst,
      totalGst,
      additionalChargesLabel,
      additionalCharges: round2(Number(additionalCharges || 0)),
      roundOff,
      grandTotal,
      paidAmount: 0,
      notes,
      declaration,
      paymentTerms,
      status: DocStatus.DRAFT,
    };
  }, [
    lines, isInterState, isTaxExempt, additionalCharges, autoRoundOff, financialYear,
    docType, channel, effectiveInvoiceNumber, invoiceDate, dueDate, originalInvoiceId,
    originalInvoiceNumber, originalInvoiceDate, customerId, customerName, customerGstin, billingAddress,
    shippingAddress, posObj, reverseCharge, additionalChargesLabel, notes, declaration, paymentTerms,
  ]);

  const resetBuilder = (presetDocType: SalesDocType = SalesDocType.TAX_INVOICE) => {
    setEditingId(undefined);
    setDocType(presetDocType);
    setChannel(SalesChannel.B2B);
    setInvoiceNumber('');
    setInvoiceDate(todayISO());
    setDueDate(todayISO());
    setOriginalInvoiceId('');
    setOriginalInvoiceNumber('');
    setOriginalInvoiceDate('');
    setCustomerId('');
    setCustomerName('');
    setCustomerGstin('');
    setBillingAddress('');
    setShippingAddress('');
    setPosCode(companyStateCode);
    setReverseCharge(false);
    setAdditionalCharges(0);
    setNotes('');
    setDeclaration(
      activeCompany?.declarationText ||
        'We declare that this invoice shows the actual price of the goods described and that all particulars are true and correct.'
    );
    setLines([makeEmptyLine(false)]);
  };

  const loadIntoBuilder = (inv: SalesInvoice, duplicate = false) => {
    setEditingId(duplicate ? undefined : inv.id);
    setDocType(inv.docType);
    setChannel(inv.channel);
    setInvoiceNumber(duplicate ? '' : inv.invoiceNumber);
    setInvoiceDate(duplicate ? todayISO() : inv.invoiceDate);
    setDueDate(duplicate ? todayISO() : inv.dueDate || inv.invoiceDate);
    setOriginalInvoiceId(inv.originalInvoiceId || '');
    setOriginalInvoiceNumber(inv.originalInvoiceNumber || '');
    setOriginalInvoiceDate(inv.originalInvoiceDate || '');
    setCustomerId(inv.customerId || '');
    setCustomerName(inv.customerName);
    setCustomerGstin(inv.customerGstin || '');
    setBillingAddress(inv.billingAddress || '');
    setShippingAddress(inv.shippingAddress || '');
    setPosCode(inv.placeOfSupplyCode || companyStateCode);
    setReverseCharge(Boolean(inv.reverseCharge));
    setAdditionalCharges(inv.additionalCharges || 0);
    setAdditionalChargesLabel(inv.additionalChargesLabel || 'Freight / Packaging');
    setPaymentTerms(inv.paymentTerms || 'Net 30 Days');
    setNotes(inv.notes || '');
    setDeclaration(
      inv.declaration ??
        activeCompany?.declarationText ??
        'We declare that this invoice shows the actual price of the goods described and that all particulars are true and correct.'
    );
    setLines(inv.items.length ? inv.items : [makeEmptyLine(inv.isInterState)]);
    navigate('sales', 'create');
  };

  const createCreditNoteFromInvoice = (inv: SalesInvoice) => {
    setEditingId(undefined);
    setDocType(SalesDocType.CREDIT_NOTE);
    setChannel(inv.channel);
    setInvoiceNumber('');
    setInvoiceDate(todayISO());
    setDueDate(todayISO());
    setOriginalInvoiceId(inv.id);
    setOriginalInvoiceNumber(inv.invoiceNumber);
    setOriginalInvoiceDate(inv.invoiceDate || '');
    setCustomerId(inv.customerId || '');
    setCustomerName(inv.customerName);
    setCustomerGstin(inv.customerGstin || '');
    setBillingAddress(inv.billingAddress || '');
    setShippingAddress(inv.shippingAddress || '');
    setPosCode(inv.placeOfSupplyCode || companyStateCode);
    setReverseCharge(false);
    setAdditionalCharges(0);
    setNotes(`Sales return / credit note against ${inv.invoiceNumber}`);
    setLines(inv.items.map((it) => ({ ...it, id: crypto.randomUUID() })));
    navigate('sales', 'create');
  };

  const handleSelectCustomer = (id: string) => {
    setCustomerId(id);
    const p = data.parties.find((x) => x.id === id);
    if (!p) return;
    setCustomerName(p.name);
    setCustomerGstin(p.gstin || '');
    setBillingAddress(p.billingAddress || '');
    setShippingAddress(p.shippingAddress || p.billingAddress || '');
    setPosCode(p.stateCode || companyStateCode);
    setChannel(p.gstin ? SalesChannel.B2B : SalesChannel.DIRECT_B2C);
  };

  const handleSelectItem = (idx: number, itemId: string) => {
    const it = data.items.find((x) => x.id === itemId);
    if (!it) return;
    setLines((prev) =>
      prev.map((l, i) =>
        i === idx
          ? calculateInvoiceLine(
              { ...l, itemId: it.id, description: it.name, hsnSac: it.hsnSac, unit: it.unit, rate: it.salePrice, gstRate: it.gstRate },
              isInterState,
              isTaxExempt
            )
          : l
      )
    );
  };

  const handleSignatureUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !activeCompany) return;
    if (file.size > 120 * 1024) {
      notify('error', 'Signature image must be under 120 KB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = async () => {
      const dataUrl = String(reader.result || '');
      try {
        await updateDoc(doc(db, 'companies', activeCompany.id), {
          signatureDataUrl: dataUrl,
          updatedAt: serverTimestamp(),
        });
        await refreshData();
        notify('success', 'Owner signature image saved to company master.');
      } catch (err) {
        notify('error', err instanceof Error ? err.message : 'Failed to save signature.');
      }
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const handleSave = async (targetStatus: DocStatus) => {
    if (!activeCompany || !user) return;
    if (!computedInvoice.customerName) {
      notify('error', 'Please enter or select a customer name.');
      return;
    }
    if (!computedInvoice.items.length || computedInvoice.grandTotal <= 0) {
      notify('error', 'Please add at least one line item with a positive value.');
      return;
    }
    setSaving(true);
    try {
      await saveOrFinaliseSalesInvoice(
        activeCompany,
        { ...computedInvoice, status: targetStatus },
        editingId,
        user.uid,
        user.email || '',
        data.items
      );
      await refreshData();
      notify(
        'success',
        targetStatus === DocStatus.FINALISED
          ? `${docType.replace('_', ' ')} ${computedInvoice.invoiceNumber} finalised & posted to ledgers, GST, and inventory.`
          : `Saved draft ${computedInvoice.invoiceNumber}.`
      );
      if (targetStatus === DocStatus.FINALISED) {
        resetBuilder();
        navigate('sales', 'register');
      }
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to save invoice.');
    } finally {
      setSaving(false);
    }
  };

  const handleCancelInvoice = async (reason: string) => {
    if (!activeCompany || !user || !cancelTarget) return;
    try {
      await cancelSalesInvoice(activeCompany, cancelTarget, data.vouchers, data.items, user.uid, user.email || '', reason);
      setCancelTarget(null);
      await refreshData();
      notify('success', `Invoice ${cancelTarget.invoiceNumber} cancelled with reversal journal entry.`);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Cancellation failed.');
    }
  };

  // Summaries & Reports
  const salesSum = useMemo(
    () => computeSalesSummary(data.salesInvoices, data.ecoTransactions, financialYear, reportingMonth),
    [data.salesInvoices, data.ecoTransactions, financialYear, reportingMonth, customDateFrom, customDateTo]
  );

  const customers = useMemo(
    () => data.parties.filter((p) => p.partyType === 'CUSTOMER' || p.partyType === 'BOTH'),
    [data.parties]
  );

  const filteredRegister = useMemo(() => {
    const q = (regSearch || globalSearch).trim().toLowerCase();
    return data.salesInvoices
      .filter((inv) => isDateInPeriod(inv.invoiceDate, financialYear, reportingMonth))
      .filter((inv) => {
        if (regView === 'B2B') return inv.channel === SalesChannel.B2B && inv.docType === SalesDocType.TAX_INVOICE;
        if (regView === 'DIRECT_B2C') return inv.channel === SalesChannel.DIRECT_B2C && inv.docType === SalesDocType.TAX_INVOICE;
        if (regView === 'ECO') return inv.channel === SalesChannel.ECOMMERCE;
        if (regView === 'BOS') return inv.docType === SalesDocType.BILL_OF_SUPPLY;
        if (regView === 'DEBIT') return inv.docType === SalesDocType.DEBIT_NOTE;
        if (regView === 'CREDIT') return inv.docType === SalesDocType.CREDIT_NOTE;
        if (regView === 'CANCELLED') return inv.status === DocStatus.CANCELLED;
        return true;
      })
      .filter((inv) => (regStatus === 'ALL' ? true : inv.status === regStatus))
      .filter(
        (inv) =>
          !q ||
          inv.invoiceNumber.toLowerCase().includes(q) ||
          inv.customerName.toLowerCase().includes(q) ||
          (inv.customerGstin || '').toLowerCase().includes(q)
      )
      .sort((a, b) => b.invoiceDate.localeCompare(a.invoiceDate) || b.invoiceNumber.localeCompare(a.invoiceNumber));
  }, [data.salesInvoices, financialYear, reportingMonth, customDateFrom, customDateTo, regView, regStatus, regSearch, globalSearch]);

  const ageingRows = useMemo(
    () => computePartyAgeing('CUSTOMER', data.parties, data.salesInvoices, data.purchases),
    [data.parties, data.salesInvoices, data.purchases]
  );

  const reportData = useMemo(() => {
    const active = data.salesInvoices.filter(
      (i) => i.status !== DocStatus.DRAFT && i.status !== DocStatus.CANCELLED && isDateInPeriod(i.invoiceDate, financialYear, reportingMonth)
    );
    if (reportKind === 'customer') {
      const m = new Map<string, { key: string; label: string; count: number; taxable: number; gst: number; total: number }>();
      active.forEach((i) => {
        const s = i.docType === SalesDocType.CREDIT_NOTE ? -1 : 1;
        const c = m.get(i.customerName) || { key: i.customerName, label: i.customerName, count: 0, taxable: 0, gst: 0, total: 0 };
        c.count++;
        c.taxable += s * i.totalTaxable;
        c.gst += s * i.totalGst;
        c.total += s * i.grandTotal;
        m.set(i.customerName, c);
      });
      return Array.from(m.values());
    }
    if (reportKind === 'product') {
      const m = new Map<string, { key: string; label: string; count: number; taxable: number; gst: number; total: number }>();
      active.forEach((i) => {
        const s = i.docType === SalesDocType.CREDIT_NOTE ? -1 : 1;
        i.items.forEach((it) => {
          const c = m.get(it.description) || { key: it.description, label: it.description, count: 0, taxable: 0, gst: 0, total: 0 };
          c.count += s * it.qty;
          c.taxable += s * it.taxableValue;
          c.gst += s * (it.cgst + it.sgst + it.igst);
          c.total += s * it.lineTotal;
          m.set(it.description, c);
        });
      });
      return Array.from(m.values());
    }
    if (reportKind === 'hsn') {
      const m = new Map<string, { key: string; label: string; count: number; taxable: number; gst: number; total: number }>();
      active.forEach((i) => {
        const s = i.docType === SalesDocType.CREDIT_NOTE ? -1 : 1;
        i.items.forEach((it) => {
          const k = it.hsnSac || 'NA';
          const c = m.get(k) || { key: k, label: k, count: 0, taxable: 0, gst: 0, total: 0 };
          c.count += s * it.qty;
          c.taxable += s * it.taxableValue;
          c.gst += s * (it.cgst + it.sgst + it.igst);
          c.total += s * it.lineTotal;
          m.set(k, c);
        });
      });
      data.ecoTransactions.filter((t) => isDateInPeriod(t.orderDate, financialYear, reportingMonth)).forEach((t) => {
        const s = t.transactionType === 'SALES RETURN' ? -1 : 1;
        const k = t.hsn || 'NA';
        const c = m.get(k) || { key: k, label: k, count: 0, taxable: 0, gst: 0, total: 0 };
        c.count += s * Math.abs(t.qty);
        c.taxable += s * Math.abs(t.taxableValue);
        c.gst += s * Math.abs(t.gst);
        c.total += s * Math.abs(t.invoiceValue);
        m.set(k, c);
      });
      return Array.from(m.values());
    }
    // GST Rate wise
    const m = new Map<string, { key: string; label: string; count: number; taxable: number; gst: number; total: number }>();
    active.forEach((i) => {
      const s = i.docType === SalesDocType.CREDIT_NOTE ? -1 : 1;
      i.items.forEach((it) => {
        const k = `${it.gstRate}%`;
        const c = m.get(k) || { key: k, label: k, count: 0, taxable: 0, gst: 0, total: 0 };
        c.count++;
        c.taxable += s * it.taxableValue;
        c.gst += s * (it.cgst + it.sgst + it.igst);
        c.total += s * it.lineTotal;
        m.set(k, c);
      });
    });
    return Array.from(m.values());
  }, [data.salesInvoices, data.ecoTransactions, financialYear, reportingMonth, customDateFrom, customDateTo, reportKind]);

  return (
    <>
    <div className={`space-y-4 ${previewTarget ? 'no-print' : ''}`}>
      <PageHeader
        title="Sales & Invoicing"
        subtitle={`${activeCompany?.legalName || ''} · FY ${financialYear} · GSTIN: ${activeCompany?.gstin || 'Unregistered'}`}
        actions={
          <button
            type="button"
            onClick={() => {
              resetBuilder(SalesDocType.TAX_INVOICE);
              navigate('sales', 'create');
            }}
            className={btnPrimary}
          >
            <FilePlus2 className="w-3.5 h-3.5" />
            New Tax Invoice
          </button>
        }
      />

      {/* Sub-tabs */}
      <div className="flex items-center gap-1 overflow-x-auto pb-1 border-b border-slate-200 no-print">
        {SUBTABS.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => navigate('sales', t.key)}
            className={`px-3 py-2 text-[12.5px] font-medium whitespace-nowrap shrink-0 border-b-2 transition-colors ${
              activeSubtab === t.key
                ? 'border-[#0B5D6B] text-[#0B5D6B]'
                : 'border-transparent text-slate-600 hover:text-[#0F1F2E]'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* 1. OVERVIEW */}
      {activeSubtab === 'overview' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-3">
            <KpiTile label="Total Gross Sales (Taxable)" value={formatINR(salesSum.grossTaxable)} tone="accent" />
            <KpiTile label="B2B Sales (Taxable)" value={formatINR(salesSum.b2bTaxable)} subtext={`GST: ${formatINR(salesSum.b2bGst, false)}`} />
            <KpiTile label="Direct B2C Sales" value={formatINR(salesSum.directB2cTaxable)} subtext={`GST: ${formatINR(salesSum.directB2cGst, false)}`} />
            <KpiTile label="E-Commerce Sales (Gross)" value={formatINR(salesSum.ecoGrossTaxable)} subtext={`Returns: ${formatINR(salesSum.ecoReturnsTaxable, false)}`} />
            <KpiTile label="Sales Returns / CN" value={formatINR(salesSum.returnsTaxable)} tone={salesSum.returnsTaxable > 0 ? 'warning' : 'neutral'} />
            <KpiTile label="Net Taxable Sales" value={formatINR(salesSum.netTaxableSales)} tone="positive" />
            <KpiTile label="Output GST Collected" value={formatINR(salesSum.outputGstCollected)} />
            <KpiTile label="Net Sales (Incl. GST)" value={formatINR(salesSum.netSalesWithGst)} />
            <KpiTile label="Outstanding Receivables" value={formatINR(salesSum.outstandingReceivables)} tone={salesSum.outstandingReceivables > 0 ? 'warning' : 'neutral'} onClick={() => navigate('sales', 'outstanding')} />
          </div>

          <SectionCard title="Monthly Sales Trend (Taxable)" meta={`B2B, Direct B2C & E-Commerce · FY ${financialYear}`}>
            <div className="h-[220px]">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={FY_MONTHS.map((m) => {
                    const s = computeSalesSummary(data.salesInvoices, data.ecoTransactions, financialYear, m.key);
                    return {
                      month: m.label,
                      B2B: s.b2bTaxable,
                      'Direct B2C': s.directB2cTaxable,
                      'E-Commerce': Math.max(0, s.ecoNetTaxable),
                    };
                  })}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                  <XAxis dataKey="month" tick={{ fontSize: 11, fill: '#526275' }} />
                  <YAxis tick={{ fontSize: 11, fill: '#526275' }} width={60} />
                  <Tooltip formatter={(val: unknown) => formatINR(Number(val))} />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                  <Bar dataKey="B2B" fill="#0B5D6B" stackId="a" />
                  <Bar dataKey="Direct B2C" fill="#1E3A5F" stackId="a" />
                  <Bar dataKey="E-Commerce" fill="#3B82A6" stackId="a" radius={[2, 2, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </SectionCard>

          <SectionCard
            title="Recent Sales Documents"
            meta="Click any invoice number for PDF preview or customer name for party statement"
            actions={
              <button type="button" onClick={() => navigate('sales', 'register')} className="text-[12px] font-medium text-[#0B5D6B] hover:underline">
                View Full Register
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
                    <th className="px-3 py-2 text-left font-medium">Channel</th>
                    <th className="px-3 py-2 text-left font-medium">Customer</th>
                    <th className="px-3 py-2 text-right font-medium">Taxable</th>
                    <th className="px-3 py-2 text-right font-medium">GST</th>
                    <th className="px-3 py-2 text-right font-medium">Total</th>
                    <th className="px-4 py-2 text-left font-medium">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.salesInvoices.slice(0, 8).map((inv) => (
                    <tr key={inv.id} className="hover:bg-slate-50">
                      <td className="px-4 py-2 font-mono whitespace-nowrap">{formatDateDDMMMYYYY(inv.invoiceDate)}</td>
                      <td className="px-3 py-2"><DocRefLink label={inv.invoiceNumber} target={{ kind: 'SALES', id: inv.id }} /></td>
                      <td className="px-3 py-2 text-slate-600">{inv.channel}</td>
                      <td className="px-3 py-2"><PartyLink partyId={inv.customerId} name={inv.customerName} /></td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums">{formatINR(inv.totalTaxable)}</td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums">{formatINR(inv.totalGst)}</td>
                      <td className="px-3 py-2 text-right font-mono font-medium tabular-nums">{formatINR(inv.grandTotal)}</td>
                      <td className="px-4 py-2"><StatusText status={inv.status} /></td>
                    </tr>
                  ))}
                  {data.salesInvoices.length === 0 && (
                    <tr><td colSpan={8} className="px-4 py-8 text-center text-slate-500">No sales invoices created yet.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </SectionCard>
        </div>
      )}

      {/* 2. CREATE INVOICE */}
      {activeSubtab === 'create' && activeCompany && (
        <div className="space-y-4">
          {/* Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-2 no-print">
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" onClick={() => setShowPreview((v) => !v)} className={btnSecondary}>
                {showPreview ? 'Hide Preview' : 'Show Live Preview'}
              </button>
              <label className={`${btnSecondary} cursor-pointer`}>
                <Upload className="w-3.5 h-3.5" />
                Upload Signature
                <input type="file" accept="image/png,image/jpeg" onChange={handleSignatureUpload} className="sr-only" />
              </label>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" onClick={() => window.print()} className={btnSecondary}>
                <Printer className="w-3.5 h-3.5" />
                Print
              </button>
              <button type="button" onClick={() => void handleDownloadPdf(computedInvoice as SalesInvoice)} className={btnSecondary}>
                <Download className="w-3.5 h-3.5" />
                Download PDF
              </button>
              {can('sales', 'create') && (
                <>
                  <button type="button" disabled={saving} onClick={() => handleSave(DocStatus.DRAFT)} className={btnSecondary}>
                    Save Draft
                  </button>
                  <button type="button" disabled={saving} onClick={() => handleSave(DocStatus.FINALISED)} className={btnPrimary}>
                    {saving ? 'Posting...' : 'Finalise & Post'}
                  </button>
                </>
              )}
            </div>
          </div>

          <div className={`grid grid-cols-1 ${showPreview ? '2xl:grid-cols-12' : ''} gap-5 items-start`}>
            {/* Editor Form */}
            <div className={`${showPreview ? '2xl:col-span-6' : ''} space-y-4 no-print`}>
              <SectionCard title="Document & Customer Details">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className={labelCls}>Document Type</label>
                    <select className={inputCls} value={docType} onChange={(e) => setDocType(e.target.value as SalesDocType)}>
                      <option value={SalesDocType.TAX_INVOICE}>Tax Invoice</option>
                      <option value={SalesDocType.BILL_OF_SUPPLY}>Bill of Supply</option>
                      <option value={SalesDocType.CREDIT_NOTE}>Credit Note</option>
                      <option value={SalesDocType.DEBIT_NOTE}>Debit Note</option>
                    </select>
                  </div>
                  <div>
                    <label className={labelCls}>Sales Channel</label>
                    <select className={inputCls} value={channel} onChange={(e) => setChannel(e.target.value as SalesChannel)}>
                      <option value={SalesChannel.B2B}>B2B (Registered)</option>
                      <option value={SalesChannel.DIRECT_B2C}>Direct B2C</option>
                      <option value={SalesChannel.ECOMMERCE}>E-Commerce</option>
                    </select>
                  </div>
                  <div>
                    <label className={labelCls}>Document Number</label>
                    <input className={`${inputCls} font-mono`} placeholder={nextNumber(docType)} value={invoiceNumber} onChange={(e) => setInvoiceNumber(e.target.value)} />
                  </div>
                  <div>
                    <label className={labelCls}>Invoice Date</label>
                    <input type="date" className={inputCls} value={invoiceDate} onChange={(e) => setInvoiceDate(e.target.value)} />
                  </div>
                  <div className="sm:col-span-2">
                    <label className={labelCls}>
                      Place of Supply{!isTaxExempt && ` (${isInterState ? 'IGST' : 'CGST+SGST'})`}
                    </label>
                    <select className={inputCls} value={posCode} onChange={(e) => setPosCode(e.target.value)}>
                      {INDIAN_STATES.map((s) => (
                        <option key={s.code} value={s.code}>{s.code} — {s.name}</option>
                      ))}
                    </select>
                  </div>
                  <div className="sm:col-span-2">
                    <label className={labelCls}>Select Existing Customer</label>
                    <select className={inputCls} value={customerId} onChange={(e) => handleSelectCustomer(e.target.value)}>
                      <option value="">— Walk-in / Enter manually —</option>
                      {customers.map((c) => (
                        <option key={c.id} value={c.id}>{c.name} {c.gstin ? `(${c.gstin})` : ''}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className={labelCls}>Customer GSTIN</label>
                    <input className={`${inputCls} font-mono uppercase`} value={customerGstin} onChange={(e) => setCustomerGstin(e.target.value.toUpperCase())} maxLength={15} />
                  </div>
                  <div className="sm:col-span-3">
                    <label className={labelCls}>Customer Name *</label>
                    <input className={inputCls} value={customerName} onChange={(e) => setCustomerName(e.target.value)} required />
                  </div>
                  <div className="sm:col-span-3 grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className={labelCls}>Billing Address</label>
                      <input className={inputCls} value={billingAddress} onChange={(e) => setBillingAddress(e.target.value)} />
                    </div>
                    <div>
                      <label className={labelCls}>Shipping Address</label>
                      <input className={inputCls} value={shippingAddress} onChange={(e) => setShippingAddress(e.target.value)} />
                    </div>
                  </div>
                  {(docType === SalesDocType.CREDIT_NOTE || docType === SalesDocType.DEBIT_NOTE) && (
                    <div className="sm:col-span-3 grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className={labelCls}>Original Invoice No.</label>
                        <input className={`${inputCls} font-mono`} value={originalInvoiceNumber} onChange={(e) => setOriginalInvoiceNumber(e.target.value)} placeholder="e.g. INV/26-27/001" />
                      </div>
                      <div>
                        <label className={labelCls}>Original Invoice Date</label>
                        <input type="date" className={inputCls} value={originalInvoiceDate} onChange={(e) => setOriginalInvoiceDate(e.target.value)} />
                      </div>
                    </div>
                  )}
                </div>
                <div className="mt-3 flex flex-wrap items-center gap-4 text-[12.5px]">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input type="checkbox" checked={reverseCharge} onChange={(e) => setReverseCharge(e.target.checked)} className="accent-[#0B5D6B]" />
                    Reverse Charge Applicable
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input type="checkbox" checked={autoRoundOff} onChange={(e) => setAutoRoundOff(e.target.checked)} className="accent-[#0B5D6B]" />
                    Auto Round-Off to nearest {curSymTrim}1
                  </label>
                </div>
              </SectionCard>

              {/* Line Items */}
              <SectionCard
                title="Line Items"
                actions={
                  <button type="button" onClick={() => setLines((prev) => [...prev, makeEmptyLine(isInterState)])} className={btnSecondary}>
                    <Plus className="w-3.5 h-3.5" />
                    Add Row
                  </button>
                }
                noPad
              >
                <div className="overflow-x-auto">
                  <table className="w-full text-[12px]">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                      <tr>
                        <th className="px-2 py-2 text-left min-w-[160px]">Item / Description</th>
                        <th className="px-2 py-2 text-left w-20">HSN</th>
                        <th className="px-2 py-2 text-right w-16">Qty</th>
                        <th className="px-2 py-2 text-right w-20">Rate</th>
                        <th className="px-2 py-2 text-right w-16">Disc%</th>
                        {!isTaxExempt && <th className="px-2 py-2 text-right w-16">GST%</th>}
                        <th className="px-2 py-2 text-right w-24">Total</th>
                        <th className="px-2 py-2 w-8" />
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {lines.map((ln, idx) => {
                        const calc = computedInvoice.items[idx];
                        return (
                          <tr key={ln.id}>
                            <td className="px-2 py-2 space-y-1">
                              <select
                                className="w-full px-1.5 py-1 text-[11.5px] border border-slate-200 rounded"
                                value={ln.itemId || ''}
                                onChange={(e) => handleSelectItem(idx, e.target.value)}
                              >
                                <option value="">— Custom line —</option>
                                {data.items.map((it) => (
                                  <option key={it.id} value={it.id}>{it.name} (Stock: {it.currentStock})</option>
                                ))}
                              </select>
                              <input
                                className="w-full px-2 py-1 text-[12px] border border-slate-300 rounded"
                                placeholder="Description"
                                value={ln.description}
                                onChange={(e) =>
                                  setLines((p) => p.map((x, i) => (i === idx ? { ...x, description: e.target.value } : x)))
                                }
                              />
                            </td>
                            <td className="px-2 py-2">
                              <input className="w-full px-1.5 py-1 text-[12px] font-mono border border-slate-300 rounded" value={ln.hsnSac} onChange={(e) => setLines((p) => p.map((x, i) => (i === idx ? { ...x, hsnSac: e.target.value } : x)))} />
                            </td>
                            <td className="px-2 py-2">
                              <input type="number" min="0" step="0.01" className="w-full px-1.5 py-1 text-[12px] font-mono text-right border border-slate-300 rounded" value={ln.qty} onChange={(e) => setLines((p) => p.map((x, i) => (i === idx ? { ...x, qty: Number(e.target.value) } : x)))} />
                            </td>
                            <td className="px-2 py-2">
                              <input type="number" min="0" step="0.01" className="w-full px-1.5 py-1 text-[12px] font-mono text-right border border-slate-300 rounded" value={ln.rate} onChange={(e) => setLines((p) => p.map((x, i) => (i === idx ? { ...x, rate: Number(e.target.value) } : x)))} />
                            </td>
                            <td className="px-2 py-2">
                              <input type="number" min="0" max="100" step="0.1" className="w-full px-1.5 py-1 text-[12px] font-mono text-right border border-slate-300 rounded" value={ln.discountPercent} onChange={(e) => setLines((p) => p.map((x, i) => (i === idx ? { ...x, discountPercent: Number(e.target.value) } : x)))} />
                            </td>
                            {!isTaxExempt && (
                              <td className="px-2 py-2">
                                <select className="w-full px-1 py-1 text-[12px] font-mono border border-slate-300 rounded" value={ln.gstRate} onChange={(e) => setLines((p) => p.map((x, i) => (i === idx ? { ...x, gstRate: Number(e.target.value) } : x)))}>
                                  {GST_RATES.map((r) => (
                                    <option key={r} value={r}>{r}%</option>
                                  ))}
                                </select>
                              </td>
                            )}
                            <td className="px-2 py-2 text-right font-mono font-medium tabular-nums">
                              {formatINR(calc.lineTotal)}
                            </td>
                            <td className="px-2 py-2 text-center">
                              {lines.length > 1 && (
                                <button type="button" onClick={() => setLines((p) => p.filter((_, i) => i !== idx))} className="text-slate-400 hover:text-red-600">
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <div className="p-4 border-t border-slate-200 grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className={labelCls}>Additional Charge Label</label>
                    <input className={inputCls} value={additionalChargesLabel} onChange={(e) => setAdditionalChargesLabel(e.target.value)} />
                  </div>
                  <div>
                    <label className={labelCls}>Additional Charges ({curSymTrim})</label>
                    <input type="number" className={`${inputCls} font-mono`} value={additionalCharges} onChange={(e) => setAdditionalCharges(Number(e.target.value))} />
                  </div>
                  <div className="sm:col-span-2">
                    <label className={labelCls}>Notes / Terms &amp; Conditions</label>
                    <input className={inputCls} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Optional delivery, jurisdiction, or PO reference" />
                  </div>
                  <div className="sm:col-span-2">
                    <label className={labelCls}>Declaration / Invoice Comment (appears on invoice)</label>
                    <textarea
                      rows={3}
                      className={inputCls}
                      value={declaration}
                      onChange={(e) => setDeclaration(e.target.value)}
                      placeholder="We declare that this invoice shows the actual price of the goods described and that all particulars are true and correct."
                    />
                  </div>
                </div>
              </SectionCard>
            </div>

            {/* Live Printable Invoice Preview */}
            {showPreview && (
              <div className="2xl:col-span-6 overflow-x-auto">
                <InvoiceTemplate company={activeCompany} invoice={computedInvoice} />
              </div>
            )}
          </div>
        </div>
      )}

      {/* 3. SALES REGISTER */}
      {activeSubtab === 'register' && (
        <SectionCard
          title="Sales Register"
          meta={`${filteredRegister.length} documents shown · B2B and B2C remain separately identifiable`}
          actions={
            <>
              <button
                type="button"
                onClick={() =>
                  exportRowsToExcel(
                    `Sales_Register_${financialYear}`,
                    'SalesRegister',
                    [
                      { header: 'Date', key: 'date' },
                      { header: 'Invoice No', key: 'invoiceNumber' },
                      { header: 'Type', key: 'docType' },
                      { header: 'Channel', key: 'channel' },
                      { header: 'Customer', key: 'customerName' },
                      { header: 'GSTIN', key: 'customerGstin' },
                      { header: 'Taxable', key: 'totalTaxable' },
                      { header: 'GST', key: 'totalGst' },
                      { header: 'Total', key: 'grandTotal' },
                      { header: 'Status', key: 'status' },
                    ],
                    filteredRegister.map((r) => ({ ...r, date: formatDateDDMMMYYYY(r.invoiceDate) }))
                  )
                }
                className={btnSecondary}
              >
                Excel
              </button>
              <button
                type="button"
                onClick={() =>
                  exportRowsToCsv(
                    `Sales_Register_${financialYear}`,
                    [
                      { header: 'Date', key: 'date' },
                      { header: 'Invoice No', key: 'invoiceNumber' },
                      { header: 'Customer', key: 'customerName' },
                      { header: 'GSTIN', key: 'customerGstin' },
                      { header: 'Taxable', key: 'totalTaxable' },
                      { header: 'GST', key: 'totalGst' },
                      { header: 'Total', key: 'grandTotal' },
                      { header: 'Status', key: 'status' },
                    ],
                    filteredRegister.map((r) => ({ ...r, date: formatDateDDMMMYYYY(r.invoiceDate) }))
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
                    'Sales Register',
                    `FY ${financialYear} · ${regView}`,
                    activeCompany,
                    [
                      { header: 'Date', key: 'date' },
                      { header: 'Invoice No', key: 'invoiceNumber' },
                      { header: 'Channel', key: 'channel' },
                      { header: 'Customer', key: 'customerName' },
                      { header: 'GSTIN', key: 'customerGstin' },
                      { header: 'Taxable', key: 'totalTaxable', align: 'right' },
                      { header: 'GST', key: 'totalGst', align: 'right' },
                      { header: 'Total', key: 'grandTotal', align: 'right' },
                      { header: 'Status', key: 'status' },
                    ],
                    filteredRegister.map((r) => ({ ...r, date: formatDateDDMMMYYYY(r.invoiceDate) })),
                    `Sales_Register_${financialYear}`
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
          {/* Filter Bar */}
          <div className="p-3 border-b border-slate-200 flex flex-wrap items-center gap-2 bg-slate-50">
            <div className="flex flex-wrap items-center gap-1 bg-white border border-slate-200 p-0.5 rounded-md text-[11.5px]">
              {[
                { k: 'ALL', l: 'All' },
                { k: 'B2B', l: 'B2B' },
                { k: 'DIRECT_B2C', l: 'Direct B2C' },
                { k: 'ECO', l: 'ECO B2C' },
                { k: 'BOS', l: 'Bill of Supply' },
                { k: 'CREDIT', l: 'Credit Notes' },
                { k: 'DEBIT', l: 'Debit Notes' },
                { k: 'CANCELLED', l: 'Cancelled' },
              ].map((v) => (
                <button
                  key={v.k}
                  type="button"
                  onClick={() => setRegView(v.k as typeof regView)}
                  className={`px-2 py-1 rounded font-medium ${regView === v.k ? 'bg-[#0F1F2E] text-white' : 'text-slate-600 hover:bg-slate-100'}`}
                >
                  {v.l}
                </button>
              ))}
            </div>
            <input
              type="text"
              placeholder="Filter invoice, customer, GSTIN..."
              value={regSearch}
              onChange={(e) => setRegSearch(e.target.value)}
              className="px-2.5 py-1.5 text-[12px] bg-white border border-slate-300 rounded-md w-56"
            />
            <select
              value={regStatus}
              onChange={(e) => setRegStatus(e.target.value)}
              className="px-2 py-1.5 text-[12px] bg-white border border-slate-300 rounded-md"
            >
              <option value="ALL">All Statuses</option>
              <option value={DocStatus.DRAFT}>Draft</option>
              <option value={DocStatus.FINALISED}>Finalised</option>
              <option value={DocStatus.PARTIALLY_PAID}>Partially Paid</option>
              <option value={DocStatus.PAID}>Paid</option>
              <option value={DocStatus.CANCELLED}>Cancelled</option>
            </select>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-[12.5px]">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="px-4 py-2 text-left font-medium">Date</th>
                  <th className="px-3 py-2 text-left font-medium">Doc No.</th>
                  <th className="px-3 py-2 text-left font-medium">Customer</th>
                  <th className="px-3 py-2 text-left font-medium">GSTIN</th>
                  <th className="px-3 py-2 text-right font-medium">Taxable</th>
                  <th className="px-3 py-2 text-right font-medium">GST</th>
                  <th className="px-3 py-2 text-right font-medium">Value</th>
                  <th className="px-3 py-2 text-left font-medium">Status</th>
                  <th className="px-4 py-2 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredRegister.map((inv) => (
                  <tr key={inv.id} className="hover:bg-slate-50">
                    <td className="px-4 py-2 font-mono whitespace-nowrap">{formatDateDDMMMYYYY(inv.invoiceDate)}</td>
                    <td className="px-3 py-2"><DocRefLink label={inv.invoiceNumber} target={{ kind: 'SALES', id: inv.id }} /></td>
                    <td className="px-3 py-2"><PartyLink partyId={inv.customerId} name={inv.customerName} /></td>
                    <td className="px-3 py-2 font-mono text-[11.5px] text-slate-600">{inv.customerGstin || 'B2C'}</td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums">{formatINR(inv.totalTaxable)}</td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums">{formatINR(inv.totalGst)}</td>
                    <td className="px-3 py-2 text-right font-mono font-medium tabular-nums">{formatINR(inv.grandTotal)}</td>
                    <td className="px-3 py-2"><StatusText status={inv.status} /></td>
                    <td className="px-4 py-2 text-right">
                      <div className="inline-flex items-center gap-1">
                        {activeCompany && (
                          <>
                            <button
                              type="button"
                              onClick={() => setPreviewTarget(inv)}
                              title="Preview Invoice"
                              className="p-1 text-slate-500 hover:text-[#0B5D6B]"
                            >
                              <Eye className="w-3.5 h-3.5" />
                            </button>
                            <button type="button" onClick={() => void handleDownloadPdf(inv)} className="px-2 py-1 text-[11px] border border-slate-300 rounded hover:bg-slate-100">
                              PDF
                            </button>
                          </>
                        )}
                        <button type="button" onClick={() => loadIntoBuilder(inv, true)} title="Duplicate" className="p-1 text-slate-500 hover:text-[#0F1F2E]">
                          <Copy className="w-3.5 h-3.5" />
                        </button>
                        {inv.docType === SalesDocType.TAX_INVOICE && inv.status !== DocStatus.CANCELLED && inv.status !== DocStatus.DRAFT && can('sales', 'create') && (
                          <button type="button" onClick={() => createCreditNoteFromInvoice(inv)} className="px-2 py-1 text-[11px] border border-slate-300 rounded hover:bg-slate-100">
                            CN
                          </button>
                        )}
                        {inv.status !== DocStatus.CANCELLED && inv.status !== DocStatus.DRAFT && can('sales', 'edit') && (
                          <button type="button" onClick={() => setCancelTarget(inv)} className={btnDanger}>
                            Cancel
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
                {filteredRegister.length === 0 && (
                  <tr><td colSpan={9} className="px-4 py-8 text-center text-slate-500">No documents match the current filters.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </SectionCard>
      )}

      {/* 4. E-COMMERCE IMPORT */}
      {activeSubtab === 'ecommerce' && <EcommerceImportTab />}

      {/* 5. CUSTOMER OUTSTANDING */}
      {activeSubtab === 'outstanding' && (
        <SectionCard
          title="Customer Outstanding & Ageing Analysis"
          meta="Buckets based on due date (or invoice date)"
          actions={
            <button type="button" onClick={() => navigate('banking', 'receipts')} className={btnPrimary}>
              Record Receipt
            </button>
          }
          noPad
        >
          <div className="overflow-x-auto">
            <table className="w-full text-[12.5px]">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="px-4 py-2 text-left font-medium">Customer</th>
                  <th className="px-3 py-2 text-left font-medium">GSTIN</th>
                  <th className="px-3 py-2 text-right font-medium">0–30 Days</th>
                  <th className="px-3 py-2 text-right font-medium">31–60 Days</th>
                  <th className="px-3 py-2 text-right font-medium">61–90 Days</th>
                  <th className="px-3 py-2 text-right font-medium">90+ Days</th>
                  <th className="px-4 py-2 text-right font-medium">Total Due</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {ageingRows.map((r) => (
                  <tr key={r.party.id} className="hover:bg-slate-50">
                    <td className="px-4 py-2"><PartyLink partyId={r.party.id} name={r.party.name} /></td>
                    <td className="px-3 py-2 font-mono text-[11.5px] text-slate-600">{r.party.gstin || 'Unregistered'}</td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums">{formatINR(r.b0_30)}</td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums">{formatINR(r.b31_60)}</td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums">{formatINR(r.b61_90)}</td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums text-red-700">{formatINR(r.b90plus)}</td>
                    <td className="px-4 py-2 text-right font-mono font-semibold tabular-nums">{formatINR(r.total)}</td>
                  </tr>
                ))}
                {ageingRows.length === 0 && (
                  <tr><td colSpan={7} className="px-4 py-8 text-center text-slate-500">No customers found.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </SectionCard>
      )}

      {/* 6. RETURNS & CREDIT NOTES */}
      {activeSubtab === 'returns' && (
        <SectionCard
          title="Sales Returns & Credit Notes"
          actions={
            <button
              type="button"
              onClick={() => {
                resetBuilder(SalesDocType.CREDIT_NOTE);
                navigate('sales', 'create');
              }}
              className={btnPrimary}
            >
              Create Credit Note
            </button>
          }
          noPad
        >
          <div className="overflow-x-auto">
            <table className="w-full text-[12.5px]">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="px-4 py-2 text-left font-medium">Date</th>
                  <th className="px-3 py-2 text-left font-medium">CN No.</th>
                  <th className="px-3 py-2 text-left font-medium">Original Inv.</th>
                  <th className="px-3 py-2 text-left font-medium">Customer</th>
                  <th className="px-3 py-2 text-right font-medium">Taxable</th>
                  <th className="px-3 py-2 text-right font-medium">GST Reversed</th>
                  <th className="px-4 py-2 text-right font-medium">Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.salesInvoices.filter((i) => i.docType === SalesDocType.CREDIT_NOTE).map((cn) => (
                  <tr key={cn.id}>
                    <td className="px-4 py-2 font-mono">{formatDateDDMMMYYYY(cn.invoiceDate)}</td>
                    <td className="px-3 py-2"><DocRefLink label={cn.invoiceNumber} target={{ kind: 'SALES', id: cn.id }} /></td>
                    <td className="px-3 py-2">
                      {cn.originalInvoiceNumber ? (
                        <DocRefLink label={cn.originalInvoiceNumber} target={{ kind: 'AUTO', ref: cn.originalInvoiceNumber }} />
                      ) : (
                        '—'
                      )}
                    </td>
                    <td className="px-3 py-2"><PartyLink partyId={cn.customerId} name={cn.customerName} /></td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums">{formatINR(cn.totalTaxable)}</td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums">{formatINR(cn.totalGst)}</td>
                    <td className="px-4 py-2 text-right font-mono font-semibold tabular-nums">{formatINR(cn.grandTotal)}</td>
                  </tr>
                ))}
                {data.salesInvoices.filter((i) => i.docType === SalesDocType.CREDIT_NOTE).length === 0 && (
                  <tr><td colSpan={7} className="px-4 py-8 text-center text-slate-500">No credit notes recorded yet. Use "CN" from the Sales Register or click "Create Credit Note".</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </SectionCard>
      )}

      {/* 7. SALES REPORTS */}
      {activeSubtab === 'reports' && (
        <SectionCard
          title="Sales Analytics Reports"
          actions={
            <div className="flex items-center gap-2">
              <div className="flex items-center gap-1 bg-slate-100 p-0.5 rounded-md text-[11.5px]">
                {[
                  { k: 'customer', l: 'Customer-wise' },
                  { k: 'product', l: 'Product-wise' },
                  { k: 'hsn', l: 'HSN-wise (incl. ECO)' },
                  { k: 'rate', l: 'GST Rate-wise' },
                ].map((r) => (
                  <button
                    key={r.k}
                    type="button"
                    onClick={() => setReportKind(r.k as typeof reportKind)}
                    className={`px-2.5 py-1 rounded font-medium ${reportKind === r.k ? 'bg-white shadow-sm text-[#0F1F2E]' : 'text-slate-600'}`}
                  >
                    {r.l}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() =>
                  exportRowsToExcel(
                    `Sales_Report_${reportKind}_${financialYear}`,
                    'Report',
                    [
                      { header: 'Label', key: 'label' },
                      { header: 'Count / Qty', key: 'count' },
                      { header: 'Taxable', key: 'taxable' },
                      { header: 'GST', key: 'gst' },
                      { header: 'Total', key: 'total' },
                    ],
                    reportData
                  )
                }
                className={btnSecondary}
              >
                Export Excel
              </button>
            </div>
          }
          noPad
        >
          <table className="w-full text-[12.5px]">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="px-4 py-2 text-left font-medium">{reportKind.toUpperCase()}</th>
                <th className="px-3 py-2 text-right font-medium">Count / Qty</th>
                <th className="px-3 py-2 text-right font-medium">Taxable Value</th>
                <th className="px-3 py-2 text-right font-medium">GST Amount</th>
                <th className="px-4 py-2 text-right font-medium">Total Value</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {reportData.map((r) => (
                <tr key={r.key} className="hover:bg-slate-50">
                  <td className="px-4 py-2 font-medium">
                    {reportKind === 'customer' ? (
                      <PartyLink name={r.label} />
                    ) : reportKind === 'product' ? (
                      <ItemLink name={r.label} />
                    ) : (
                      r.label
                    )}
                  </td>
                  <td className="px-3 py-2 text-right font-mono tabular-nums">{round2(r.count)}</td>
                  <td className="px-3 py-2 text-right font-mono tabular-nums">{formatINR(r.taxable)}</td>
                  <td className="px-3 py-2 text-right font-mono tabular-nums">{formatINR(r.gst)}</td>
                  <td className="px-4 py-2 text-right font-mono font-semibold tabular-nums">{formatINR(r.total)}</td>
                </tr>
              ))}
              {reportData.length === 0 && (
                <tr><td colSpan={5} className="px-4 py-8 text-center text-slate-500">No data for the selected period.</td></tr>
              )}
            </tbody>
          </table>
        </SectionCard>
      )}

      <ConfirmModal
        open={Boolean(cancelTarget)}
        title={`Cancel Invoice ${cancelTarget?.invoiceNumber}?`}
        message="Cancelled documents remain permanently in the Sales Register for audit compliance. A balanced reversal journal entry will be posted automatically and stock quantities will be restored."
        confirmLabel="Cancel & Reverse"
        destructive
        withReason
        reasonPlaceholder="e.g. Incorrect GSTIN / Duplicate entry"
        onCancel={() => setCancelTarget(null)}
        onConfirm={handleCancelInvoice}
      />

      </div>

      {previewTarget && activeCompany && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-start justify-center overflow-y-auto p-4 sm:p-6 print:static print:bg-white print:p-0 print:overflow-visible">
          <div className="bg-white rounded-lg shadow-2xl border border-slate-200 w-full max-w-[880px] overflow-hidden print:shadow-none print:border-none print:max-w-full print:rounded-none">
            <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-3 bg-slate-50 no-print">
              <div className="text-[13px] font-semibold text-[#0F1F2E]">
                Invoice Preview — {previewTarget.invoiceNumber}
              </div>
              <div className="flex items-center gap-2">
                <button type="button" onClick={() => window.print()} className={btnSecondary}>
                  <Printer className="w-3.5 h-3.5" />
                  Print
                </button>
                <button type="button" onClick={() => void handleDownloadPdf(previewTarget)} className={btnPrimary}>
                  <Download className="w-3.5 h-3.5" />
                  Download PDF
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewTarget(null)}
                  aria-label="Close preview"
                  className="p-1.5 text-slate-500 hover:text-[#0F1F2E] rounded hover:bg-slate-200"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <div className="p-4 sm:p-6 bg-slate-100 print:bg-white print:p-0">
              <InvoiceTemplate company={activeCompany} invoice={previewTarget} />
            </div>
          </div>
        </div>
      )}
    </>
  );
}
