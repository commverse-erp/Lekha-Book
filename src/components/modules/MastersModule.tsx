import React, { useState } from 'react';
import { deleteDoc, doc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { Check, Pencil, Plus, Trash2, Upload, X } from 'lucide-react';
import {
  CURRENCY_OPTIONS,
  INDIAN_STATES,
  INVOICE_THEME_LIST,
  SalesDocType,
  type InvoiceThemeId,
  type InvoiceThemesByDoc,
  type MasterItem,
  type MasterType,
} from '../../types/erp.ts';
import { useErp } from '../../contexts/ErpContext.tsx';
import { db } from '../../lib/firebase.ts';
import { logAudit } from '../../lib/postingEngine.ts';
import { formatINR } from '../../lib/format.ts';
import {
  btnPrimary,
  btnSecondary,
  ConfirmModal,
  inputCls,
  labelCls,
  PageHeader,
  SectionCard,
  StatusText,
} from '../ui/ErpPrimitives.tsx';

const SUBTABS = [
  { key: 'company', label: 'Company Master' },
  { key: 'fy', label: 'Financial Years' },
  { key: 'units', label: 'Units & HSN/SAC' },
  { key: 'gst-rates', label: 'GST Rates' },
  { key: 'categories', label: 'Expense Categories' },
  { key: 'series', label: 'Invoice Series' },
  { key: 'eco', label: 'ECO Operators' },
  { key: 'terms', label: 'Payment Terms' },
];

export function MastersModule() {
  const { activeCompany, activeSubtab, data, financialYear, user, navigate, refreshData, notify, can } = useErp();

  const [legalName, setLegalName] = useState(activeCompany?.legalName || '');
  const [gstin, setGstin] = useState(activeCompany?.gstin || '');
  const [pan, setPan] = useState(activeCompany?.pan || '');
  const [address, setAddress] = useState(activeCompany?.address || '');
  const [stateCode, setStateCode] = useState(activeCompany?.stateCode || '27');
  const [bankName, setBankName] = useState(activeCompany?.bankName || '');
  const [bankAccountNo, setBankAccountNo] = useState(activeCompany?.bankAccountNo || '');
  const [bankIfsc, setBankIfsc] = useState(activeCompany?.bankIfsc || '');
  const [bankBranch, setBankBranch] = useState(activeCompany?.bankBranch || '');
  const [signatoryName, setSignatoryName] = useState(activeCompany?.signatoryName || '');
  const [invoicePrefix, setInvoicePrefix] = useState(activeCompany?.invoicePrefix || 'INV');
  const [valuationMethod, setValuationMethod] = useState<'FIFO' | 'WEIGHTED_AVG'>(activeCompany?.valuationMethod || 'WEIGHTED_AVG');
  const [allowNegativeStock, setAllowNegativeStock] = useState(Boolean(activeCompany?.allowNegativeStock));
  const [currencyCode, setCurrencyCode] = useState(activeCompany?.currencyCode || 'INR');
  const [currencySymbol, setCurrencySymbol] = useState(activeCompany?.currencySymbol || '₹');
  const [invoiceThemeMode, setInvoiceThemeMode] = useState<'COMMON' | 'PER_DOC'>(activeCompany?.invoiceThemeMode || 'COMMON');
  const [invoiceThemeCommon, setInvoiceThemeCommon] = useState<InvoiceThemeId>(activeCompany?.invoiceThemeCommon || 'NAVY');
  const [invoiceThemesByDoc, setInvoiceThemesByDoc] = useState<InvoiceThemesByDoc>(() => ({
    [SalesDocType.TAX_INVOICE]: activeCompany?.invoiceThemesByDoc?.[SalesDocType.TAX_INVOICE] || activeCompany?.invoiceThemeCommon || 'NAVY',
    [SalesDocType.BILL_OF_SUPPLY]: activeCompany?.invoiceThemesByDoc?.[SalesDocType.BILL_OF_SUPPLY] || activeCompany?.invoiceThemeCommon || 'EMERALD',
    [SalesDocType.CREDIT_NOTE]: activeCompany?.invoiceThemesByDoc?.[SalesDocType.CREDIT_NOTE] || activeCompany?.invoiceThemeCommon || 'BURGUNDY',
    [SalesDocType.DEBIT_NOTE]: activeCompany?.invoiceThemesByDoc?.[SalesDocType.DEBIT_NOTE] || activeCompany?.invoiceThemeCommon || 'TEAL',
  }));

  const [editingMasterId, setEditingMasterId] = useState<string | null>(null);
  const [mCode, setMCode] = useState('');
  const [mName, setMName] = useState('');
  const [mStatus, setMStatus] = useState<'ACTIVE' | 'INACTIVE'>('ACTIVE');
  const [deleteMasterTarget, setDeleteMasterTarget] = useState<MasterItem | null>(null);

  React.useEffect(() => {
    if (!activeCompany) return;
    setLegalName(activeCompany.legalName);
    setGstin(activeCompany.gstin || '');
    setPan(activeCompany.pan || '');
    setAddress(activeCompany.address || '');
    setStateCode(activeCompany.stateCode);
    setBankName(activeCompany.bankName || '');
    setBankAccountNo(activeCompany.bankAccountNo || '');
    setBankIfsc(activeCompany.bankIfsc || '');
    setBankBranch(activeCompany.bankBranch || '');
    setSignatoryName(activeCompany.signatoryName || '');
    setInvoicePrefix(activeCompany.invoicePrefix || 'INV');
    setValuationMethod(activeCompany.valuationMethod || 'WEIGHTED_AVG');
    setAllowNegativeStock(Boolean(activeCompany.allowNegativeStock));
    setCurrencyCode(activeCompany.currencyCode || 'INR');
    setCurrencySymbol(activeCompany.currencySymbol || '₹');
    setInvoiceThemeMode(activeCompany.invoiceThemeMode || 'COMMON');
    setInvoiceThemeCommon(activeCompany.invoiceThemeCommon || 'NAVY');
    setInvoiceThemesByDoc({
      [SalesDocType.TAX_INVOICE]: activeCompany.invoiceThemesByDoc?.[SalesDocType.TAX_INVOICE] || activeCompany.invoiceThemeCommon || 'NAVY',
      [SalesDocType.BILL_OF_SUPPLY]: activeCompany.invoiceThemesByDoc?.[SalesDocType.BILL_OF_SUPPLY] || activeCompany.invoiceThemeCommon || 'EMERALD',
      [SalesDocType.CREDIT_NOTE]: activeCompany.invoiceThemesByDoc?.[SalesDocType.CREDIT_NOTE] || activeCompany.invoiceThemeCommon || 'BURGUNDY',
      [SalesDocType.DEBIT_NOTE]: activeCompany.invoiceThemesByDoc?.[SalesDocType.DEBIT_NOTE] || activeCompany.invoiceThemeCommon || 'TEAL',
    });
  }, [activeCompany]);

  const handleSaveCompany = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeCompany) return;
    const st = INDIAN_STATES.find((s) => s.code === stateCode) || { code: '27', name: 'Maharashtra' };
    await updateDoc(doc(db, 'companies', activeCompany.id), {
      legalName: legalName.trim(),
      gstin: gstin.trim().toUpperCase(),
      pan: pan.trim().toUpperCase(),
      address: address.trim(),
      state: st.name,
      stateCode: st.code,
      bankName,
      bankAccountNo,
      bankIfsc: bankIfsc.toUpperCase(),
      bankBranch,
      signatoryName,
      invoicePrefix: invoicePrefix.toUpperCase(),
      valuationMethod,
      allowNegativeStock,
      currencyCode: currencyCode.trim().toUpperCase() || 'INR',
      currencySymbol: currencySymbol || '₹',
      invoiceThemeMode,
      invoiceThemeCommon,
      invoiceThemesByDoc,
      updatedAt: serverTimestamp(),
    });
    if (user) {
      await logAudit(
        activeCompany.id,
        financialYear,
        'Masters',
        'COMPANY_UPDATED',
        activeCompany.id,
        `Updated company profile "${legalName.trim()}" (Currency: ${currencyCode.trim().toUpperCase() || 'INR'} ${currencySymbol || '₹'}, Series: ${invoicePrefix.toUpperCase()}).`,
        user.uid,
        user.email || ''
      );
    }
    await refreshData();
    notify('success', 'Company master settings updated.');
  };

  const themeSwatchClasses: Record<InvoiceThemeId, { primary: string; tint: string; ring: string }> = {
    NAVY: { primary: 'bg-[#16325B]', tint: 'bg-[#F2F6FB]', ring: 'border-[#16325B] ring-[#16325B]/20' },
    EMERALD: { primary: 'bg-[#14532D]', tint: 'bg-[#F0F9F3]', ring: 'border-[#14532D] ring-[#14532D]/20' },
    BURGUNDY: { primary: 'bg-[#6B1D2A]', tint: 'bg-[#FBF2F3]', ring: 'border-[#6B1D2A] ring-[#6B1D2A]/20' },
    TEAL: { primary: 'bg-[#0B5D6B]', tint: 'bg-[#EFF7F8]', ring: 'border-[#0B5D6B] ring-[#0B5D6B]/20' },
  };

  const DOC_THEME_LABELS: { key: SalesDocType; label: string }[] = [
    { key: SalesDocType.TAX_INVOICE, label: 'Tax Invoice' },
    { key: SalesDocType.BILL_OF_SUPPLY, label: 'Bill of Supply' },
    { key: SalesDocType.CREDIT_NOTE, label: 'Credit Note' },
    { key: SalesDocType.DEBIT_NOTE, label: 'Debit Note' },
  ];

  const handleImageUpload = (field: 'logoDataUrl' | 'signatureDataUrl') => async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !activeCompany) return;
    if (file.size > 120 * 1024) {
      notify('error', 'Please upload an image smaller than 120 KB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = async () => {
      await updateDoc(doc(db, 'companies', activeCompany.id), {
        [field]: String(reader.result || ''),
        updatedAt: serverTimestamp(),
      });
      if (user) {
        await logAudit(
          activeCompany.id,
          financialYear,
          'Masters',
          field === 'logoDataUrl' ? 'LOGO_UPDATED' : 'SIGNATURE_UPDATED',
          activeCompany.id,
          `Updated company ${field === 'logoDataUrl' ? 'logo' : 'authorised signature'} image.`,
          user.uid,
          user.email || ''
        );
      }
      await refreshData();
      notify('success', field === 'logoDataUrl' ? 'Company logo updated.' : 'Signature image updated.');
    };
    reader.readAsDataURL(file);
  };

  const masterTypeMap: Record<string, MasterType> = {
    fy: 'FINANCIAL_YEAR',
    units: 'UNIT',
    'gst-rates': 'GST_RATE',
    categories: 'EXPENSE_CATEGORY',
    series: 'INVOICE_SERIES',
    eco: 'ECO_OPERATOR',
    terms: 'PAYMENT_TERM',
  };
  const currentMasterType = masterTypeMap[activeSubtab];

  const resetMasterForm = () => {
    setEditingMasterId(null);
    setMCode('');
    setMName('');
    setMStatus('ACTIVE');
  };

  const startEditMaster = (m: MasterItem) => {
    setEditingMasterId(m.id);
    setMCode(m.code);
    setMName(m.name);
    setMStatus(m.status === 'INACTIVE' ? 'INACTIVE' : 'ACTIVE');
  };

  const handleSaveMaster = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeCompany || !user || !currentMasterType || !mCode.trim() || !mName.trim()) return;
    const codeUpper = mCode.trim().toUpperCase();
    const nameTrim = mName.trim();
    if (editingMasterId) {
      await updateDoc(doc(db, 'companies', activeCompany.id, 'masters', editingMasterId), {
        code: codeUpper,
        name: nameTrim,
        status: mStatus,
        updatedAt: serverTimestamp(),
      });
      await logAudit(
        activeCompany.id,
        financialYear,
        'Masters',
        'MASTER_UPDATED',
        editingMasterId,
        `Updated ${currentMasterType} master "${codeUpper} — ${nameTrim}" (Status: ${mStatus}).`,
        user.uid,
        user.email || ''
      );
      notify('success', `Updated "${nameTrim}".`);
    } else {
      const id = `mst_${currentMasterType}_${Date.now().toString(36)}`;
      await setDoc(doc(db, 'companies', activeCompany.id, 'masters', id), {
        companyId: activeCompany.id,
        masterType: currentMasterType,
        code: codeUpper,
        name: nameTrim,
        status: mStatus,
        createdBy: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await logAudit(
        activeCompany.id,
        financialYear,
        'Masters',
        'MASTER_CREATED',
        id,
        `Added ${currentMasterType} master "${codeUpper} — ${nameTrim}".`,
        user.uid,
        user.email || ''
      );
      notify('success', `Added "${nameTrim}" to master list.`);
    }
    resetMasterForm();
    await refreshData();
  };

  const handleDeleteMaster = async () => {
    if (!activeCompany || !user || !deleteMasterTarget) return;
    try {
      await deleteDoc(doc(db, 'companies', activeCompany.id, 'masters', deleteMasterTarget.id));
      await logAudit(
        activeCompany.id,
        financialYear,
        'Masters',
        'MASTER_DELETED',
        deleteMasterTarget.id,
        `Deleted ${deleteMasterTarget.masterType} master "${deleteMasterTarget.code} — ${deleteMasterTarget.name}".`,
        user.uid,
        user.email || ''
      );
      const nm = deleteMasterTarget.name;
      setDeleteMasterTarget(null);
      if (editingMasterId === deleteMasterTarget.id) resetMasterForm();
      await refreshData();
      notify('success', `Deleted master entry "${nm}".`);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to delete master entry.');
    }
  };

  return (
    <div className="space-y-4">
      <PageHeader title="Masters" subtitle="Central configuration for company, GST, units, numbering series, and e-commerce operators" />
      <div className="flex items-center gap-1 overflow-x-auto pb-1 border-b border-slate-200">
        {SUBTABS.map((t) => (
          <button key={t.key} type="button" onClick={() => navigate('masters', t.key)} className={`px-3 py-2 text-[12.5px] font-medium whitespace-nowrap shrink-0 border-b-2 ${activeSubtab === t.key ? 'border-[#0B5D6B] text-[#0B5D6B]' : 'border-transparent text-slate-600'}`}>
            {t.label}
          </button>
        ))}
      </div>

      {activeSubtab === 'company' ? (
        <SectionCard title="Company Profile, Banking & Signatory">
          <form onSubmit={handleSaveCompany} className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="md:col-span-2"><label className={labelCls}>Legal Name</label><input className={inputCls} value={legalName} onChange={(e) => setLegalName(e.target.value)} /></div>
            <div><label className={labelCls}>Invoice Series Prefix</label><input className={`${inputCls} font-mono uppercase`} value={invoicePrefix} onChange={(e) => setInvoicePrefix(e.target.value)} /></div>
            <div><label className={labelCls}>GSTIN</label><input className={`${inputCls} font-mono uppercase`} value={gstin} onChange={(e) => setGstin(e.target.value)} /></div>
            <div><label className={labelCls}>PAN</label><input className={`${inputCls} font-mono uppercase`} value={pan} onChange={(e) => setPan(e.target.value)} /></div>
            <div><label className={labelCls}>State</label><select className={inputCls} value={stateCode} onChange={(e) => setStateCode(e.target.value)}>{INDIAN_STATES.map((s) => <option key={s.code} value={s.code}>{s.code} — {s.name}</option>)}</select></div>
            <div className="md:col-span-3"><label className={labelCls}>Registered Address</label><input className={inputCls} value={address} onChange={(e) => setAddress(e.target.value)} /></div>
            <div><label className={labelCls}>Bank Name</label><input className={inputCls} value={bankName} onChange={(e) => setBankName(e.target.value)} /></div>
            <div><label className={labelCls}>Account Number</label><input className={`${inputCls} font-mono`} value={bankAccountNo} onChange={(e) => setBankAccountNo(e.target.value)} /></div>
            <div><label className={labelCls}>IFSC Code</label><input className={`${inputCls} font-mono uppercase`} value={bankIfsc} onChange={(e) => setBankIfsc(e.target.value)} /></div>
            <div><label className={labelCls}>Bank Branch</label><input className={inputCls} value={bankBranch} onChange={(e) => setBankBranch(e.target.value)} /></div>
            <div><label className={labelCls}>Authorised Signatory Name</label><input className={inputCls} value={signatoryName} onChange={(e) => setSignatoryName(e.target.value)} /></div>
            <div>
              <label className={labelCls}>Inventory Valuation Method</label>
              <select className={inputCls} value={valuationMethod} onChange={(e) => setValuationMethod(e.target.value as 'FIFO' | 'WEIGHTED_AVG')}>
                <option value="WEIGHTED_AVG">Weighted Average</option>
                <option value="FIFO">FIFO</option>
              </select>
            </div>
            <div>
              <label className={labelCls}>Currency</label>
              <select
                className={inputCls}
                value={CURRENCY_OPTIONS.some((c) => c.code === currencyCode) ? currencyCode : 'CUSTOM'}
                onChange={(e) => {
                  const opt = CURRENCY_OPTIONS.find((c) => c.code === e.target.value);
                  if (opt) {
                    setCurrencyCode(opt.code);
                    setCurrencySymbol(opt.symbol);
                  }
                }}
              >
                {CURRENCY_OPTIONS.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.label}
                  </option>
                ))}
                {!CURRENCY_OPTIONS.some((c) => c.code === currencyCode) && (
                  <option value="CUSTOM">Custom ({currencyCode})</option>
                )}
              </select>
            </div>
            <div>
              <label className={labelCls}>Currency Symbol (Used Site-Wide &amp; PDFs)</label>
              <input
                className={inputCls}
                value={currencySymbol}
                onChange={(e) => setCurrencySymbol(e.target.value)}
                placeholder="₹"
                maxLength={8}
              />
            </div>
            <div className="flex items-end pb-1.5 text-[12px] text-slate-600">
              Preview:{' '}
              <span className="ml-1.5 font-mono font-semibold text-[#0B5D6B]">
                {formatINR(123456.78, true, currencySymbol || '₹')}
              </span>
            </div>
            {/* Invoice Color Theme Configuration */}
            <div className="md:col-span-3 pt-4 mt-1 border-t border-slate-200 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-[13px] font-semibold text-[#0F1F2E]">Invoice Color Themes</div>
                  <div className="text-[11.5px] text-slate-500">
                    Choose a single color theme for all documents or assign a distinct theme per document type.
                  </div>
                </div>
                <div className="inline-flex items-center p-0.5 bg-slate-100 rounded-md text-[12px]">
                  <button
                    type="button"
                    onClick={() => setInvoiceThemeMode('COMMON')}
                    className={`px-3 py-1.5 rounded font-medium ${invoiceThemeMode === 'COMMON' ? 'bg-white text-[#0F1F2E] shadow-sm' : 'text-slate-600 hover:text-[#0F1F2E]'}`}
                  >
                    Common for All
                  </button>
                  <button
                    type="button"
                    onClick={() => setInvoiceThemeMode('PER_DOC')}
                    className={`px-3 py-1.5 rounded font-medium ${invoiceThemeMode === 'PER_DOC' ? 'bg-white text-[#0F1F2E] shadow-sm' : 'text-slate-600 hover:text-[#0F1F2E]'}`}
                  >
                    Per Document Type
                  </button>
                </div>
              </div>

              {invoiceThemeMode === 'COMMON' ? (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  {INVOICE_THEME_LIST.map((t) => {
                    const selected = invoiceThemeCommon === t.id;
                    const sc = themeSwatchClasses[t.id];
                    return (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => setInvoiceThemeCommon(t.id)}
                        className={`text-left border rounded-md overflow-hidden transition-all ${
                          selected ? `${sc.ring} ring-2` : 'border-slate-200 hover:border-slate-300'
                        }`}
                      >
                        <div className={`h-5 ${sc.primary} flex items-center justify-end px-2`}>
                          {selected && <Check className="w-3.5 h-3.5 text-white" />}
                        </div>
                        <div className={`${sc.tint} px-3 py-2 flex items-center justify-between`}>
                          <span className="text-[12px] font-semibold text-[#0F1F2E]">{t.label}</span>
                          <span className="text-[10px] font-mono text-slate-500">{t.primary}</span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {DOC_THEME_LABELS.map((docItem) => {
                    const activeId = invoiceThemesByDoc[docItem.key] || invoiceThemeCommon;
                    return (
                      <div key={docItem.key} className="border border-slate-200 rounded-md p-3 bg-slate-50/50 space-y-2">
                        <div className="text-[12px] font-semibold text-[#0F1F2E]">{docItem.label}</div>
                        <div className="grid grid-cols-2 gap-2">
                          {INVOICE_THEME_LIST.map((t) => {
                            const selected = activeId === t.id;
                            const sc = themeSwatchClasses[t.id];
                            return (
                              <button
                                key={t.id}
                                type="button"
                                onClick={() =>
                                  setInvoiceThemesByDoc((prev) => ({ ...prev, [docItem.key]: t.id }))
                                }
                                className={`flex items-center gap-2 px-2.5 py-1.5 rounded border text-left bg-white transition-all ${
                                  selected ? `${sc.ring} ring-2` : 'border-slate-200 hover:border-slate-300'
                                }`}
                              >
                                <span className={`w-4 h-4 rounded-sm shrink-0 flex items-center justify-center ${sc.primary}`}>
                                  {selected && <Check className="w-2.5 h-2.5 text-white" />}
                                </span>
                                <span className="text-[11.5px] font-medium text-[#0F1F2E] truncate">{t.label}</span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="md:col-span-3 flex flex-wrap items-center gap-4 pt-2">
              <label className="flex items-center gap-2 text-[12.5px] cursor-pointer">
                <input type="checkbox" checked={allowNegativeStock} onChange={(e) => setAllowNegativeStock(e.target.checked)} className="accent-[#0B5D6B]" />
                Allow negative stock levels
              </label>
              <label className={`${btnSecondary} cursor-pointer`}>
                <Upload className="w-3.5 h-3.5" /> Upload Logo
                <input type="file" accept="image/png,image/jpeg" onChange={handleImageUpload('logoDataUrl')} className="sr-only" />
              </label>
              <label className={`${btnSecondary} cursor-pointer`}>
                <Upload className="w-3.5 h-3.5" /> Upload Signature
                <input type="file" accept="image/png,image/jpeg" onChange={handleImageUpload('signatureDataUrl')} className="sr-only" />
              </label>
              {can('masters', 'edit') && <button type="submit" className={btnPrimary}>Save Company Profile</button>}
            </div>
          </form>
        </SectionCard>
      ) : (
        <div className="space-y-4">
          {(can('masters', 'create') || (editingMasterId && can('masters', 'edit'))) && (
            <SectionCard
              title={editingMasterId ? `Edit Master Entry — ${mName}` : 'Add Master Entry'}
              actions={
                editingMasterId ? (
                  <button type="button" onClick={resetMasterForm} className={btnSecondary}>
                    <X className="w-3.5 h-3.5" /> Cancel
                  </button>
                ) : undefined
              }
            >
              <form onSubmit={handleSaveMaster} className="flex flex-wrap items-end gap-3">
                <div className="w-40"><label className={labelCls}>Code *</label><input className={`${inputCls} font-mono uppercase`} value={mCode} onChange={(e) => setMCode(e.target.value)} required /></div>
                <div className="flex-1 min-w-[200px]"><label className={labelCls}>Display Name *</label><input className={inputCls} value={mName} onChange={(e) => setMName(e.target.value)} required /></div>
                <div className="w-32">
                  <label className={labelCls}>Status</label>
                  <select className={inputCls} value={mStatus} onChange={(e) => setMStatus(e.target.value as 'ACTIVE' | 'INACTIVE')}>
                    <option value="ACTIVE">Active</option>
                    <option value="INACTIVE">Inactive</option>
                  </select>
                </div>
                <button type="submit" className={btnPrimary}>
                  {editingMasterId ? <Pencil className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
                  {editingMasterId ? 'Update' : 'Add'}
                </button>
              </form>
            </SectionCard>
          )}
          <SectionCard title={`${SUBTABS.find((t) => t.key === activeSubtab)?.label || 'Masters'} List`} noPad>
            <table className="w-full text-[12.5px]">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="px-4 py-2 text-left">Code</th>
                  <th className="px-3 py-2 text-left">Name</th>
                  <th className="px-3 py-2 text-left">Status</th>
                  <th className="px-4 py-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.masters.filter((m) => m.masterType === currentMasterType).map((m) => (
                  <tr key={m.id} className="hover:bg-slate-50">
                    <td className="px-4 py-2 font-mono">{m.code}</td>
                    <td className="px-3 py-2 font-medium">{m.name}</td>
                    <td className="px-3 py-2"><StatusText status={m.status} /></td>
                    <td className="px-4 py-2 text-right">
                      <div className="inline-flex items-center gap-0.5">
                        {can('masters', 'edit') && (
                          <button
                            type="button"
                            onClick={() => startEditMaster(m)}
                            className="p-1.5 text-slate-500 hover:text-[#0B5D6B] hover:bg-slate-100 rounded"
                            title="Edit Master Entry"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {can('masters', 'delete') && (
                          <button
                            type="button"
                            onClick={() => setDeleteMasterTarget(m)}
                            className="p-1.5 text-slate-500 hover:text-red-700 hover:bg-red-50 rounded"
                            title="Delete Master Entry"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
                {data.masters.filter((m) => m.masterType === currentMasterType).length === 0 && (
                  <tr>
                    <td colSpan={4} className="px-4 py-6 text-center text-slate-500">
                      No entries yet. Add one above.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </SectionCard>
        </div>
      )}

      <ConfirmModal
        open={Boolean(deleteMasterTarget)}
        title={`Delete Master Entry "${deleteMasterTarget?.name}"?`}
        message="This will permanently remove this master record from the dropdown lists. Existing transactions referencing it will retain their saved text. This action is recorded in the Audit Log."
        confirmLabel="Delete Entry"
        destructive
        onCancel={() => setDeleteMasterTarget(null)}
        onConfirm={handleDeleteMaster}
      />
    </div>
  );
}
