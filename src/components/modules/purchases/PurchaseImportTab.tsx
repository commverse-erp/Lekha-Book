import React, { useMemo, useState } from 'react';
import { Download, Eye, Search, Trash2, Upload, X } from 'lucide-react';
import { useErp } from '../../../contexts/ErpContext.tsx';
import {
  DocStatus,
  FY_MONTHS,
  ItcEligibility,
  PurchaseDocType,
  type PurchaseBatch,
  type PurchaseRecord,
} from '../../../types/erp.ts';
import {
  exportRowsToCsv,
  exportRowsToExcel,
  parseSpreadsheetFile,
} from '../../../lib/exportUtils.ts';
import {
  formatDateDDMMMYYYY,
  formatINR,
  getMonthLabelFromYYYYMM,
  getStateCodeFromName,
  parseDateToISO,
  round2,
} from '../../../lib/format.ts';
import { deletePurchaseBatch, importPurchaseBatch } from '../../../lib/postingEngine.ts';
import {
  btnDanger,
  btnPrimary,
  btnSecondary,
  ConfirmModal,
  inputCls,
  KpiTile,
  labelCls,
  SectionCard,
  StatusText,
} from '../../ui/ErpPrimitives.tsx';

const STANDARD_FIELDS = [
  { key: 'docType', label: 'Document Type', aliases: ['doctype', 'documenttype', 'type', 'category'] },
  { key: 'invoiceNumber', label: 'Invoice Number', aliases: ['invoicenumber', 'invoiceno', 'billno', 'invno', 'docno', 'voucher'] },
  { key: 'invoiceDate', label: 'Invoice Date', aliases: ['invoicedate', 'date', 'billdate', 'docdate'] },
  { key: 'dueDate', label: 'Due Date', aliases: ['duedate', 'paymentdue'] },
  { key: 'supplierName', label: 'Supplier Name', aliases: ['suppliername', 'supplier', 'vendor', 'vendorname', 'party', 'partyname'] },
  { key: 'supplierGstin', label: 'Supplier GSTIN', aliases: ['suppliergstin', 'gstin', 'vendorgstin', 'gstno', 'gstnumber'] },
  { key: 'state', label: 'State', aliases: ['state', 'supplierstate', 'placeofsupply', 'pos'] },
  { key: 'expenseCategory', label: 'Expense Category', aliases: ['expensecategory', 'expense', 'ledger', 'head'] },
  { key: 'taxableValue', label: 'Taxable Value', aliases: ['taxablevalue', 'taxable', 'taxableamount', 'baseamount', 'subtotal', 'amount'] },
  { key: 'gstRate', label: 'GST %', aliases: ['gst%', 'gstrate', 'taxrate', 'rate%'] },
  { key: 'gst', label: 'GST Amount', aliases: ['gst', 'gstamount', 'taxamount', 'totaltax', 'tax'] },
  { key: 'itcEligibility', label: 'ITC Eligibility', aliases: ['itceligibility', 'itc', 'itcstatus'] },
  { key: 'notes', label: 'Notes', aliases: ['notes', 'narration', 'remarks', 'description'] },
] as const;

type StdKey = (typeof STANDARD_FIELDS)[number]['key'];

function autoMapColumns(headers: string[]): Record<StdKey, string> {
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9%]/g, '');
  const map = {} as Record<StdKey, string>;
  STANDARD_FIELDS.forEach((f) => {
    const exact = headers.find((h) => (f.aliases as readonly string[]).includes(norm(h)));
    const partial =
      exact ||
      headers.find((h) => {
        const nh = norm(h);
        return f.aliases.some((a) => nh.includes(a) || a.includes(nh));
      });
    map[f.key] = partial || '';
  });
  return map;
}

function parseDocType(raw: string): PurchaseDocType {
  const u = raw.trim().toUpperCase();
  if (u.includes('EXP')) return PurchaseDocType.EXPENSE_BILL;
  if (u.includes('DEBIT') || u === 'DN') return PurchaseDocType.DEBIT_NOTE;
  if (u.includes('RETURN') || u === 'PR') return PurchaseDocType.PURCHASE_RETURN;
  return PurchaseDocType.PURCHASE_INVOICE;
}

function parseItc(raw: string): ItcEligibility {
  const u = raw.trim().toUpperCase();
  if (u.includes('BLOCK') || u.includes('17(5)')) return ItcEligibility.BLOCKED;
  if (u.includes('INELIG')) return ItcEligibility.INELIGIBLE;
  if (u.includes('PEND') || u.includes('RECON')) return ItcEligibility.PENDING_RECON;
  return ItcEligibility.ELIGIBLE;
}

export function PurchaseImportTab() {
  const { activeCompany, data, financialYear, user, refreshData, notify, can } = useErp();

  const [selectedMonth, setSelectedMonth] = useState(`${financialYear.slice(0, 4)}-06`);
  const [defaultDocType, setDefaultDocType] = useState<PurchaseDocType>(PurchaseDocType.PURCHASE_INVOICE);
  const [fileName, setFileName] = useState('');
  const [rawHeaders, setRawHeaders] = useState<string[]>([]);
  const [rawRows, setRawRows] = useState<Record<string, unknown>[]>([]);
  const [colMap, setColMap] = useState<Record<StdKey, string>>({} as Record<StdKey, string>);
  const [importing, setImporting] = useState(false);
  const [inspectBatchId, setInspectBatchId] = useState<string | null>(null);
  const [inspectorSearch, setInspectorSearch] = useState('');
  const [batchToDelete, setBatchToDelete] = useState<PurchaseBatch | null>(null);

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const parsed = await parseSpreadsheetFile(file);
      if (!parsed.headers.length || !parsed.rows.length) {
        notify('error', 'The uploaded file appears to be empty or unreadable.');
        return;
      }
      setFileName(file.name);
      setRawHeaders(parsed.headers);
      setRawRows(parsed.rows);
      setColMap(autoMapColumns(parsed.headers));
      notify('info', `Parsed ${parsed.rows.length} rows from "${file.name}". Review column mapping and preview below.`);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to parse spreadsheet.');
    }
    e.target.value = '';
  };

  const handleDownloadTemplate = () => {
    const yr = financialYear.slice(0, 4);
    exportRowsToExcel(
      'LekhaBooks_Purchase_Import_Template',
      'Purchases_Expenses',
      STANDARD_FIELDS.map((f) => ({ header: f.label, key: f.key })),
      [
        {
          docType: 'PURCHASE_INVOICE',
          invoiceNumber: 'SUP/26-27/101',
          invoiceDate: `${yr}-06-05`,
          dueDate: `${yr}-07-05`,
          supplierName: 'Apex Raw Materials Pvt Ltd',
          supplierGstin: '27AAACA1234A1Z5',
          state: 'Maharashtra',
          expenseCategory: '',
          taxableValue: 45000,
          gstRate: 18,
          gst: 8100,
          itcEligibility: 'ELIGIBLE',
          notes: 'Monthly raw material supply',
        },
        {
          docType: 'EXPENSE_BILL',
          invoiceNumber: 'EXP/26-27/014',
          invoiceDate: `${yr}-06-10`,
          dueDate: `${yr}-06-15`,
          supplierName: 'Metro Office Properties',
          supplierGstin: '09BBBCM9876B1Z2',
          state: 'Uttar Pradesh',
          expenseCategory: 'Rent',
          taxableValue: 25000,
          gstRate: 18,
          gst: 4500,
          itcEligibility: 'ELIGIBLE',
          notes: 'June office rent',
        },
        {
          docType: 'DEBIT_NOTE',
          invoiceNumber: 'DN/26-27/003',
          invoiceDate: `${yr}-06-18`,
          dueDate: '',
          supplierName: 'Apex Raw Materials Pvt Ltd',
          supplierGstin: '27AAACA1234A1Z5',
          state: 'Maharashtra',
          expenseCategory: '',
          taxableValue: 5000,
          gstRate: 18,
          gst: 900,
          itcEligibility: 'ELIGIBLE',
          notes: 'Damaged batch return against SUP/26-27/101',
        },
      ]
    );
  };

  const validation = useMemo(() => {
    if (!rawRows.length || !activeCompany) {
      return { valid: [], rejected: [], duplicateCount: 0 };
    }
    const existingKeys = new Set(
      data.purchases.map((p) => `${p.invoiceNumber.toLowerCase()}__${p.supplierName.toLowerCase()}`)
    );
    const valid: Omit<PurchaseRecord, 'id' | 'companyId' | 'batchId' | 'voucherId' | 'createdBy' | 'createdAt' | 'updatedAt'>[] = [];
    const rejected: { rowNumber: number; invoiceNumber: string; reason: string }[] = [];
    let duplicateCount = 0;

    const parseNum = (v: unknown) => {
      if (typeof v === 'number') return v;
      const cleaned = String(v ?? '').replace(/[₹,\s]/g, '');
      const n = Number(cleaned);
      return Number.isFinite(n) ? n : NaN;
    };

    rawRows.forEach((row, idx) => {
      const invoiceNumber = colMap.invoiceNumber ? String(row[colMap.invoiceNumber] ?? '').trim() : '';
      const supplierName = colMap.supplierName ? String(row[colMap.supplierName] ?? '').trim() : '';
      const rawTaxable = colMap.taxableValue ? parseNum(row[colMap.taxableValue]) : NaN;

      if (!invoiceNumber) {
        rejected.push({ rowNumber: idx + 1, invoiceNumber: '—', reason: 'Missing Invoice Number' });
        return;
      }
      if (!supplierName) {
        rejected.push({ rowNumber: idx + 1, invoiceNumber, reason: 'Missing Supplier Name' });
        return;
      }
      if (!Number.isFinite(rawTaxable) || rawTaxable <= 0) {
        rejected.push({ rowNumber: idx + 1, invoiceNumber, reason: 'Invalid Taxable Value (must be > 0)' });
        return;
      }

      if (existingKeys.has(`${invoiceNumber.toLowerCase()}__${supplierName.toLowerCase()}`)) {
        duplicateCount++;
      }

      const rawDocType = colMap.docType ? String(row[colMap.docType] ?? '') : '';
      const docType = rawDocType.trim() ? parseDocType(rawDocType) : defaultDocType;
      const rawDate = colMap.invoiceDate ? row[colMap.invoiceDate] : `${selectedMonth}-15`;
      const rawDueDate = colMap.dueDate ? row[colMap.dueDate] : '';
      const supplierGstin = colMap.supplierGstin ? String(row[colMap.supplierGstin] ?? '').trim().toUpperCase() : '';
      const rawState = colMap.state ? String(row[colMap.state] ?? '').trim() : activeCompany.state;
      const st = getStateCodeFromName(rawState);
      const isInterState = st.code !== activeCompany.stateCode;
      const rawGstRate = colMap.gstRate ? parseNum(row[colMap.gstRate]) : NaN;
      const rawGst = colMap.gst ? parseNum(row[colMap.gst]) : NaN;
      const taxable = round2(rawTaxable);
      const gst = Number.isFinite(rawGst)
        ? round2(Math.max(0, rawGst))
        : Number.isFinite(rawGstRate)
          ? round2((taxable * Math.max(0, rawGstRate)) / 100)
          : 0;
      const cgst = isInterState ? 0 : round2(gst / 2);
      const sgst = isInterState ? 0 : round2(gst - cgst);
      const igst = isInterState ? gst : 0;
      const expenseCategory = colMap.expenseCategory ? String(row[colMap.expenseCategory] ?? '').trim() : '';
      const rawItc = colMap.itcEligibility ? String(row[colMap.itcEligibility] ?? '') : '';
      const itcEligibility = rawItc.trim() ? parseItc(rawItc) : ItcEligibility.ELIGIBLE;
      const notes = colMap.notes ? String(row[colMap.notes] ?? '').trim() : '';
      const rawTotal = round2(taxable + gst);
      const grandTotal = Math.round(rawTotal);

      valid.push({
        financialYear,
        docType,
        invoiceNumber,
        invoiceDate: parseDateToISO(rawDate),
        dueDate: rawDueDate ? parseDateToISO(rawDueDate) : undefined,
        supplierName,
        supplierGstin,
        supplierState: st.name,
        supplierStateCode: st.code,
        isInterState,
        reverseCharge: false,
        itcEligibility,
        expenseCategory: docType === PurchaseDocType.EXPENSE_BILL ? expenseCategory || 'Office Expenses' : expenseCategory || undefined,
        isRecurring: false,
        items: [],
        totalTaxable: taxable,
        totalCgst: cgst,
        totalSgst: sgst,
        totalIgst: igst,
        totalGst: gst,
        additionalCharges: 0,
        roundOff: round2(grandTotal - rawTotal),
        grandTotal,
        paidAmount: 0,
        notes: notes || undefined,
        status: DocStatus.FINALISED,
      });
    });

    return { valid, rejected, duplicateCount };
  }, [rawRows, colMap, activeCompany, defaultDocType, selectedMonth, financialYear, data.purchases]);

  const handleConfirmImport = async () => {
    if (!activeCompany || !user || !validation.valid.length) return;
    setImporting(true);
    try {
      await importPurchaseBatch(
        activeCompany,
        {
          financialYear,
          month: selectedMonth,
          fileName: fileName || `Purchases_${selectedMonth}.xlsx`,
        },
        validation.valid,
        user.uid,
        user.email || ''
      );
      setRawHeaders([]);
      setRawRows([]);
      setFileName('');
      await refreshData();
      notify('success', `Imported ${validation.valid.length} purchase/expense records and posted their vouchers.`);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Purchase import failed.');
    } finally {
      setImporting(false);
    }
  };

  const handleDeleteBatch = async () => {
    if (!activeCompany || !user || !batchToDelete) return;
    try {
      await deletePurchaseBatch(activeCompany.id, batchToDelete, user.uid, user.email || '');
      if (inspectBatchId === batchToDelete.id) setInspectBatchId(null);
      setBatchToDelete(null);
      await refreshData();
      notify('success', `Deleted purchase batch "${batchToDelete.fileName}" and reversed its vouchers.`);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to delete batch.');
    }
  };

  const inspectedBatch = useMemo(
    () => (inspectBatchId ? data.purchaseBatches.find((b) => b.id === inspectBatchId) || null : null),
    [inspectBatchId, data.purchaseBatches]
  );

  const inspectedRows = useMemo(() => {
    if (!inspectBatchId) return [];
    const q = inspectorSearch.trim().toLowerCase();
    return data.purchases
      .filter((p) => p.batchId === inspectBatchId)
      .filter(
        (p) =>
          !q ||
          p.invoiceNumber.toLowerCase().includes(q) ||
          p.supplierName.toLowerCase().includes(q) ||
          (p.supplierGstin || '').toLowerCase().includes(q) ||
          (p.expenseCategory || '').toLowerCase().includes(q) ||
          p.docType.toLowerCase().includes(q)
      );
  }, [inspectBatchId, data.purchases, inspectorSearch]);

  const totalImportedRows = data.purchaseBatches.reduce((s, b) => s + b.recordCount, 0);
  const totalImportedVal = data.purchaseBatches.reduce((s, b) => s + b.totalValue, 0);

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 lg:grid-cols-3 gap-3">
        <KpiTile label="Import Batches" value={String(data.purchaseBatches.length)} tone="accent" />
        <KpiTile label="Imported Purchase Rows" value={String(totalImportedRows)} />
        <KpiTile label="Total Imported Net Value" value={formatINR(totalImportedVal)} tone="positive" />
      </div>

      <SectionCard
        title="Import Purchase & Expense Register (Excel / CSV)"
        meta="Standard 13-column template · Auto-maps columns, validates GST & duplicates, posts double-entry vouchers"
        actions={
          <button type="button" onClick={handleDownloadTemplate} className={btnSecondary}>
            <Download className="w-3.5 h-3.5" />
            Sample Template (.xlsx)
          </button>
        }
      >
        <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
          <div>
            <label className={labelCls}>Default Document Type</label>
            <select className={inputCls} value={defaultDocType} onChange={(e) => setDefaultDocType(e.target.value as PurchaseDocType)}>
              <option value={PurchaseDocType.PURCHASE_INVOICE}>Purchase Invoice</option>
              <option value={PurchaseDocType.EXPENSE_BILL}>Expense Bill</option>
              <option value={PurchaseDocType.DEBIT_NOTE}>Debit Note</option>
              <option value={PurchaseDocType.PURCHASE_RETURN}>Purchase Return</option>
            </select>
          </div>
          <div>
            <label className={labelCls}>Reporting Month</label>
            <select className={inputCls} value={selectedMonth} onChange={(e) => setSelectedMonth(e.target.value)}>
              {FY_MONTHS.map((m) => {
                const startY = Number(financialYear.slice(0, 4));
                const yr = Number(m.key) >= 4 ? startY : startY + 1;
                const val = `${yr}-${m.key}`;
                return (
                  <option key={val} value={val}>
                    {m.name} {yr}
                  </option>
                );
              })}
            </select>
          </div>
          <div className="md:col-span-2">
            <label className={labelCls}>Upload File (.xlsx, .xls, .csv)</label>
            <label className="flex items-center justify-center gap-2 px-4 py-2 border border-dashed border-slate-400 rounded-md bg-slate-50 hover:bg-slate-100 cursor-pointer text-[12.5px] font-medium text-[#0F1F2E]">
              <Upload className="w-4 h-4 text-[#0B5D6B]" />
              <span>{fileName ? `Selected: ${fileName}` : 'Choose Excel or CSV file to map & preview'}</span>
              <input
                type="file"
                accept=".xlsx,.xls,.csv"
                onChange={handleFileUpload}
                className="sr-only"
                disabled={!can('purchases', 'create')}
              />
            </label>
          </div>
        </div>

        {rawHeaders.length > 0 && (
          <div className="mt-5 pt-5 border-t border-slate-200 space-y-4">
            <div className="text-[13px] font-semibold text-[#0F1F2E]">
              Column Mapping ({rawRows.length} rows detected)
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
              {STANDARD_FIELDS.map((f) => (
                <div key={f.key}>
                  <label className={labelCls}>{f.label}</label>
                  <select
                    className={inputCls}
                    value={colMap[f.key] || ''}
                    onChange={(e) => setColMap((prev) => ({ ...prev, [f.key]: e.target.value }))}
                  >
                    <option value="">— Auto / Default —</option>
                    {rawHeaders.map((h) => (
                      <option key={h} value={h}>{h}</option>
                    ))}
                  </select>
                </div>
              ))}
            </div>

            {validation.duplicateCount > 0 && (
              <div className="px-3.5 py-2.5 bg-amber-50 border border-amber-200 rounded-md text-[12.5px] text-amber-900">
                Warning: {validation.duplicateCount} row(s) share an Invoice Number + Supplier Name with an existing purchase record. Please review before confirming.
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-50 border border-slate-200 rounded-md px-4 py-3 text-[12.5px]">
              <div className="flex flex-wrap items-center gap-4">
                <span>Valid Rows: <strong className="text-emerald-700 font-mono">{validation.valid.length}</strong></span>
                <span>Rejected: <strong className={`font-mono ${validation.rejected.length ? 'text-red-700' : ''}`}>{validation.rejected.length}</strong></span>
                <span>
                  Net Value:{' '}
                  <strong className="font-mono text-[#0B5D6B]">
                    {formatINR(
                      validation.valid.reduce((s, r) => {
                        const sign = r.docType === PurchaseDocType.PURCHASE_RETURN || r.docType === PurchaseDocType.DEBIT_NOTE ? -1 : 1;
                        return s + sign * r.grandTotal;
                      }, 0)
                    )}
                  </strong>
                </span>
              </div>
              <div className="flex items-center gap-2">
                {validation.rejected.length > 0 && (
                  <button
                    type="button"
                    onClick={() =>
                      exportRowsToCsv(
                        `Rejected_Purchases_${selectedMonth}`,
                        [
                          { header: 'Row', key: 'rowNumber' },
                          { header: 'Invoice No', key: 'invoiceNumber' },
                          { header: 'Reason', key: 'reason' },
                        ],
                        validation.rejected
                      )
                    }
                    className={btnSecondary}
                  >
                    Download Rejected ({validation.rejected.length})
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setRawHeaders([]);
                    setRawRows([]);
                    setFileName('');
                  }}
                  className={btnSecondary}
                >
                  Clear
                </button>
                <button
                  type="button"
                  disabled={importing || !validation.valid.length}
                  onClick={handleConfirmImport}
                  className={btnPrimary}
                >
                  {importing ? 'Importing...' : `Confirm Import (${validation.valid.length} rows)`}
                </button>
              </div>
            </div>

            <div className="overflow-x-auto border border-slate-200 rounded-md max-h-64">
              <table className="w-full text-[12px]">
                <thead className="bg-slate-100 sticky top-0 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="px-2.5 py-2 text-left">Type</th>
                    <th className="px-2.5 py-2 text-left">Invoice No.</th>
                    <th className="px-2.5 py-2 text-left">Date</th>
                    <th className="px-2.5 py-2 text-left">Supplier</th>
                    <th className="px-2.5 py-2 text-left">GSTIN</th>
                    <th className="px-2.5 py-2 text-left">State</th>
                    <th className="px-2.5 py-2 text-right">Taxable</th>
                    <th className="px-2.5 py-2 text-right">GST</th>
                    <th className="px-2.5 py-2 text-right">Total</th>
                    <th className="px-2.5 py-2 text-left">ITC</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {validation.valid.slice(0, 30).map((r, i) => (
                    <tr key={i} className="hover:bg-slate-50">
                      <td className="px-2.5 py-1.5 font-medium whitespace-nowrap">{r.docType.replace('_', ' ')}</td>
                      <td className="px-2.5 py-1.5 font-mono">{r.invoiceNumber}</td>
                      <td className="px-2.5 py-1.5 font-mono whitespace-nowrap">{formatDateDDMMMYYYY(r.invoiceDate)}</td>
                      <td className="px-2.5 py-1.5">{r.supplierName}</td>
                      <td className="px-2.5 py-1.5 font-mono text-[11px]">{r.supplierGstin || '—'}</td>
                      <td className="px-2.5 py-1.5">{r.supplierState}</td>
                      <td className="px-2.5 py-1.5 text-right font-mono tabular-nums">{formatINR(r.totalTaxable)}</td>
                      <td className="px-2.5 py-1.5 text-right font-mono tabular-nums">{formatINR(r.totalGst)}</td>
                      <td className="px-2.5 py-1.5 text-right font-mono font-semibold tabular-nums">{formatINR(r.grandTotal)}</td>
                      <td className="px-2.5 py-1.5"><StatusText status={r.itcEligibility} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </SectionCard>

      {/* Import History */}
      <SectionCard
        title="Purchase Import History"
        meta="Deleting a batch reverses only that batch's imported bills and linked vouchers"
        noPad
      >
        <div className="overflow-x-auto">
          <table className="w-full text-[12.5px]">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="text-left font-medium px-4 py-2.5">File Name</th>
                <th className="text-left font-medium px-3 py-2.5">Month</th>
                <th className="text-right font-medium px-3 py-2.5">Rows</th>
                <th className="text-right font-medium px-3 py-2.5">Net Taxable</th>
                <th className="text-right font-medium px-3 py-2.5">Net GST</th>
                <th className="text-right font-medium px-3 py-2.5">Net Value</th>
                <th className="text-left font-medium px-3 py-2.5">Status</th>
                <th className="text-right font-medium px-4 py-2.5">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.purchaseBatches.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-8 text-center text-slate-500">
                    No purchase import batches yet. Download the sample template or upload an Excel/CSV file above.
                  </td>
                </tr>
              ) : (
                data.purchaseBatches.map((b) => (
                  <tr key={b.id} className="hover:bg-slate-50">
                    <td className="px-4 py-2.5 font-medium text-[#0F1F2E]">{b.fileName}</td>
                    <td className="px-3 py-2.5 font-mono whitespace-nowrap">{getMonthLabelFromYYYYMM(b.month)}</td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums">{b.recordCount}</td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums">{formatINR(b.totalTaxable)}</td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums">{formatINR(b.totalGst)}</td>
                    <td className="px-3 py-2.5 text-right font-mono font-medium tabular-nums">{formatINR(b.totalValue)}</td>
                    <td className="px-3 py-2.5"><StatusText status={b.status} /></td>
                    <td className="px-4 py-2.5 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setInspectBatchId(inspectBatchId === b.id ? null : b.id);
                            setInspectorSearch('');
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[11.5px] border border-slate-300 rounded hover:bg-slate-100"
                        >
                          <Eye className="w-3 h-3" />
                          Inspect
                        </button>
                        {can('accounting', 'edit') && (
                          <button
                            type="button"
                            onClick={() => setBatchToDelete(b)}
                            className={btnDanger}
                          >
                            <Trash2 className="w-3 h-3" />
                            Delete Batch
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </SectionCard>

      {inspectBatchId && (
        <SectionCard
          title={`Imported Batch Rows (${inspectedRows.length})`}
          meta={inspectedBatch?.fileName}
          actions={
            <div className="flex items-center gap-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={inspectorSearch}
                  onChange={(e) => setInspectorSearch(e.target.value)}
                  placeholder="Search invoice, supplier, GSTIN..."
                  className="pl-8 pr-7 py-1.5 w-60 text-[12px] bg-white border border-slate-300 rounded-md focus:outline-none focus:border-[#0B5D6B]"
                />
                {inspectorSearch && (
                  <button
                    type="button"
                    onClick={() => setInspectorSearch('')}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
              <button type="button" onClick={() => setInspectBatchId(null)} className={btnSecondary}>
                Close
              </button>
            </div>
          }
          noPad
        >
          <div className="overflow-x-auto max-h-80">
            <table className="w-full text-[12px]">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 sticky top-0">
                <tr>
                  <th className="px-3 py-2 text-left">Type</th>
                  <th className="px-3 py-2 text-left">Invoice No.</th>
                  <th className="px-3 py-2 text-left">Date</th>
                  <th className="px-3 py-2 text-left">Supplier</th>
                  <th className="px-3 py-2 text-left">GSTIN</th>
                  <th className="px-3 py-2 text-right">Taxable</th>
                  <th className="px-3 py-2 text-right">GST</th>
                  <th className="px-3 py-2 text-right">Total</th>
                  <th className="px-3 py-2 text-left">ITC</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {inspectedRows.map((p) => (
                  <tr key={p.id} className="hover:bg-slate-50">
                    <td className="px-3 py-1.5 font-medium">{p.docType.replace('_', ' ')}</td>
                    <td className="px-3 py-1.5 font-mono">{p.invoiceNumber}</td>
                    <td className="px-3 py-1.5 font-mono whitespace-nowrap">{formatDateDDMMMYYYY(p.invoiceDate)}</td>
                    <td className="px-3 py-1.5">{p.supplierName}</td>
                    <td className="px-3 py-1.5 font-mono text-[11px]">{p.supplierGstin || '—'}</td>
                    <td className="px-3 py-1.5 text-right font-mono tabular-nums">{formatINR(p.totalTaxable)}</td>
                    <td className="px-3 py-1.5 text-right font-mono tabular-nums">{formatINR(p.totalGst)}</td>
                    <td className="px-3 py-1.5 text-right font-mono font-medium tabular-nums">{formatINR(p.grandTotal)}</td>
                    <td className="px-3 py-1.5"><StatusText status={p.itcEligibility} /></td>
                  </tr>
                ))}
                {inspectedRows.length === 0 && (
                  <tr>
                    <td colSpan={9} className="px-4 py-6 text-center text-slate-500">
                      No rows match your search.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </SectionCard>
      )}

      <ConfirmModal
        open={Boolean(batchToDelete)}
        title="Delete Purchase Import Batch?"
        message={`This will permanently delete "${batchToDelete?.fileName}" (${batchToDelete?.recordCount} rows) and remove its linked vouchers from your ledgers and ITC register.`}
        confirmLabel="Delete Batch"
        destructive
        onCancel={() => setBatchToDelete(null)}
        onConfirm={handleDeleteBatch}
      />
    </div>
  );
}
