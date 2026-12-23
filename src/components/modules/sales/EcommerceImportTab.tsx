import React, { useMemo, useState } from 'react';
import { Download, Eye, Pencil, Search, Trash2, Upload, X } from 'lucide-react';
import { useErp } from '../../../contexts/ErpContext.tsx';
import { FY_MONTHS, INDIAN_STATES, type EcoBatch, type EcoTransaction } from '../../../types/erp.ts';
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
  simpleHash,
} from '../../../lib/format.ts';
import { deleteEcoBatch, importEcoBatch, updateEcoTransaction } from '../../../lib/postingEngine.ts';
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
  { key: 'eco', label: 'ECO', aliases: ['eco', 'operator', 'platform', 'channel', 'marketplace'] },
  { key: 'transactionType', label: 'TRANSACTION', aliases: ['transaction', 'type', 'txntype', 'event', 'saletype', 'status'] },
  { key: 'orderNumber', label: 'Order Number', aliases: ['ordernumber', 'orderno', 'orderid', 'suborderno', 'invoice', 'invoiceno'] },
  { key: 'orderDate', label: 'Order Date', aliases: ['orderdate', 'date', 'invoicedate', 'txndate'] },
  { key: 'hsn', label: 'HSN', aliases: ['hsn', 'hsncode', 'hsnsac', 'sac'] },
  { key: 'qty', label: 'Qty', aliases: ['qty', 'quantity', 'units', 'count'] },
  { key: 'gstRate', label: 'GST %', aliases: ['gst%', 'gstrate', 'taxrate', 'rate%', 'igstrate', 'tax%'] },
  { key: 'taxableValue', label: 'Taxable Value', aliases: ['taxablevalue', 'taxable', 'taxableamount', 'netsale', 'basevalue'] },
  { key: 'gst', label: 'GST', aliases: ['gst', 'gstamount', 'taxamount', 'totaltax', 'tax'] },
  { key: 'invoiceValue', label: 'Invoice Value', aliases: ['invoicevalue', 'totalvalue', 'grossvalue', 'amount', 'totalamount', 'total'] },
  { key: 'state', label: 'State', aliases: ['state', 'placeofsupply', 'customerstate', 'endcustomerstate', 'pos', 'shiptostate'] },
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

export function EcommerceImportTab() {
  const { activeCompany, data, financialYear, currencySymbol, user, refreshData, notify, can } = useErp();
  const curSymTrim = (currencySymbol || '₹').trim();

  const ecoOperators = useMemo(() => {
    const list = data.masters
      .filter((m) => m.masterType === 'ECO_OPERATOR')
      .map((m) => m.name);
    return list.length ? list : ['Meesho', 'Flipkart', 'Amazon India', 'Myntra', 'Other ECO'];
  }, [data.masters]);

  const [selectedEco, setSelectedEco] = useState('Meesho');
  const [selectedMonth, setSelectedMonth] = useState(`${financialYear.slice(0, 4)}-06`);
  const [fileName, setFileName] = useState('');
  const [rawHeaders, setRawHeaders] = useState<string[]>([]);
  const [rawRows, setRawRows] = useState<Record<string, unknown>[]>([]);
  const [colMap, setColMap] = useState<Record<StdKey, string>>({} as Record<StdKey, string>);
  const [gstTreatmentNote, setGstTreatmentNote] = useState(
    'B2C ECO supply — verify Sec 52 TCS / Sec 9(5) classification before GSTR-1 filing.'
  );
  const [importing, setImporting] = useState(false);
  const [inspectBatchId, setInspectBatchId] = useState<string | null>(null);
  const [inspectorSearch, setInspectorSearch] = useState('');
  const [inspectorTypeFilter, setInspectorTypeFilter] = useState<'ALL' | 'SALE' | 'SALES RETURN'>('ALL');
  const [editingTx, setEditingTx] = useState<EcoTransaction | null>(null);
  const [editDraft, setEditDraft] = useState<{
    transactionType: 'SALE' | 'SALES RETURN';
    orderNumber: string;
    orderDate: string;
    hsn: string;
    qty: string;
    gstRate: string;
    taxableValue: string;
    gst: string;
    stateCode: string;
  } | null>(null);
  const [savingTx, setSavingTx] = useState(false);
  const [batchToDelete, setBatchToDelete] = useState<EcoBatch | null>(null);
  const [reportView, setReportView] = useState<'batches' | 'eco' | 'state' | 'hsn' | 'rate'>('batches');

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

  // Validate & transform rawRows based on current column mapping
  const validation = useMemo(() => {
    if (!rawRows.length || !activeCompany) {
      return { valid: [], rejected: [], duplicateWarning: false };
    }
    const valid: Omit<EcoTransaction, 'id' | 'companyId' | 'batchId' | 'createdBy' | 'createdAt' | 'updatedAt'>[] = [];
    const rejected: { rowNumber: number; orderNumber: string; reason: string; raw: Record<string, unknown> }[] = [];

    const parseNum = (v: unknown) => {
      if (typeof v === 'number') return v;
      const cleaned = String(v ?? '').replace(/[₹,\s]/g, '');
      const n = Number(cleaned);
      return Number.isFinite(n) ? n : NaN;
    };

    rawRows.forEach((row, idx) => {
      const rawEco = colMap.eco ? String(row[colMap.eco] ?? '').trim() : '';
      const rawTxn = colMap.transactionType ? String(row[colMap.transactionType] ?? '').trim().toUpperCase() : 'SALE';
      const orderNumber = colMap.orderNumber ? String(row[colMap.orderNumber] ?? '').trim() : '';
      const rawDate = colMap.orderDate ? row[colMap.orderDate] : `${selectedMonth}-15`;
      const hsn = colMap.hsn ? String(row[colMap.hsn] ?? '').trim() : 'NA';
      const qty = colMap.qty ? parseNum(row[colMap.qty]) : 1;
      const gstRate = colMap.gstRate ? parseNum(row[colMap.gstRate]) : 0;
      const taxableValue = colMap.taxableValue ? parseNum(row[colMap.taxableValue]) : NaN;
      const rawGst = colMap.gst ? parseNum(row[colMap.gst]) : NaN;
      const rawInvVal = colMap.invoiceValue ? parseNum(row[colMap.invoiceValue]) : NaN;
      const rawState = colMap.state ? String(row[colMap.state] ?? '').trim() : activeCompany.state;

      if (!orderNumber) {
        rejected.push({ rowNumber: idx + 1, orderNumber: '—', reason: 'Missing Order Number', raw: row });
        return;
      }
      if (!Number.isFinite(taxableValue)) {
        rejected.push({ rowNumber: idx + 1, orderNumber, reason: 'Invalid Taxable Value', raw: row });
        return;
      }

      const isReturn =
        rawTxn.includes('RETURN') ||
        rawTxn.includes('REFUND') ||
        rawTxn.includes('CANCEL') ||
        rawTxn.includes('RTO') ||
        taxableValue < 0;

      const gst = Number.isFinite(rawGst) ? round2(rawGst) : round2((taxableValue * (Number.isFinite(gstRate) ? gstRate : 0)) / 100);
      const invoiceValue = Number.isFinite(rawInvVal) ? round2(rawInvVal) : round2(taxableValue + gst);
      const st = getStateCodeFromName(rawState);
      const isInterState = st.code !== activeCompany.stateCode;
      const cgst = isInterState ? 0 : round2(gst / 2);
      const sgst = isInterState ? 0 : round2(gst - cgst);
      const igst = isInterState ? gst : 0;
      const isoDate = parseDateToISO(rawDate);

      valid.push({
        financialYear,
        eco: rawEco || selectedEco,
        transactionType: isReturn ? 'SALES RETURN' : 'SALE',
        orderNumber,
        orderDate: isoDate,
        month: selectedMonth,
        hsn: hsn || 'NA',
        qty: Number.isFinite(qty) ? qty : isReturn ? -1 : 1,
        gstRate: Number.isFinite(gstRate) ? gstRate : 0,
        taxableValue: round2(taxableValue),
        cgst,
        sgst,
        igst,
        gst,
        invoiceValue,
        state: st.name,
        stateCode: st.code,
        status: 'IMPORTED',
      });
    });

    const hash = simpleHash(
      `${selectedEco}|${selectedMonth}|${valid.length}|${valid.map((r) => `${r.orderNumber}:${r.hsn}:${r.taxableValue}`).join(',')}`
    );
    const duplicateWarning = data.ecoBatches.some((b) => b.fileHash === hash);

    return { valid, rejected, duplicateWarning };
  }, [rawRows, colMap, activeCompany, selectedEco, selectedMonth, financialYear, data.ecoBatches]);

  const handleConfirmImport = async () => {
    if (!activeCompany || !user || !validation.valid.length) return;
    setImporting(true);
    try {
      await importEcoBatch(
        activeCompany,
        {
          financialYear,
          month: selectedMonth,
          eco: selectedEco,
          fileName: fileName || `${selectedEco}_${selectedMonth}.xlsx`,
          rejectedCount: validation.rejected.length,
          gstTreatmentNote,
        },
        validation.valid,
        user.uid,
        user.email || ''
      );
      setRawHeaders([]);
      setRawRows([]);
      setFileName('');
      await refreshData();
      notify('success', `Imported ${validation.valid.length} ${selectedEco} rows and posted summary double-entry voucher.`);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Import failed.');
    } finally {
      setImporting(false);
    }
  };

  const handleDownloadTemplate = () => {
    exportRowsToExcel(
      'LekhaBooks_ECO_Import_Template',
      'ECO_Sales',
      STANDARD_FIELDS.map((f) => ({ header: f.label, key: f.key })),
      [
        { eco: 'Meesho', transactionType: 'SALE', orderNumber: 'MSH-1001', orderDate: `${financialYear.slice(0, 4)}-06-05`, hsn: '6204', qty: 2, gstRate: 12, taxableValue: 1800, gst: 216, invoiceValue: 2016, state: 'Maharashtra' },
        { eco: 'Meesho', transactionType: 'SALE', orderNumber: 'MSH-1001', orderDate: `${financialYear.slice(0, 4)}-06-05`, hsn: '7323', qty: 1, gstRate: 18, taxableValue: 500, gst: 90, invoiceValue: 590, state: 'Maharashtra' },
        { eco: 'Meesho', transactionType: 'SALES RETURN', orderNumber: 'MSH-0998', orderDate: `${financialYear.slice(0, 4)}-06-08`, hsn: '6204', qty: -1, gstRate: 12, taxableValue: -900, gst: -108, invoiceValue: -1008, state: 'Delhi' },
      ]
    );
  };

  const handleDeleteBatch = async () => {
    if (!activeCompany || !user || !batchToDelete) return;
    try {
      await deleteEcoBatch(activeCompany.id, batchToDelete, user.uid, user.email || '');
      setBatchToDelete(null);
      if (inspectBatchId === batchToDelete.id) setInspectBatchId(null);
      await refreshData();
      notify('success', `Deleted batch "${batchToDelete.fileName}" and reversed its linked voucher cleanly.`);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to delete batch.');
    }
  };

  // Aggregate ECO reports
  const ecoMetrics = useMemo(() => {
    const txs = data.ecoTransactions;
    let gross = 0;
    let ret = 0;
    let netGst = 0;
    const byEco = new Map<string, { eco: string; gross: number; ret: number; gst: number; rows: number }>();
    const byState = new Map<string, { state: string; code: string; taxable: number; gst: number; rows: number }>();
    const byHsn = new Map<string, { hsn: string; qty: number; taxable: number; gst: number }>();
    const byRate = new Map<number, { rate: number; taxable: number; gst: number }>();

    txs.forEach((t) => {
      const sign = t.transactionType === 'SALES RETURN' ? -1 : 1;
      const absTax = Math.abs(t.taxableValue);
      const absGst = Math.abs(t.gst);
      if (sign > 0) gross += absTax;
      else ret += absTax;
      netGst += sign * absGst;

      const e = byEco.get(t.eco) || { eco: t.eco, gross: 0, ret: 0, gst: 0, rows: 0 };
      if (sign > 0) e.gross += absTax;
      else e.ret += absTax;
      e.gst += sign * absGst;
      e.rows++;
      byEco.set(t.eco, e);

      const sKey = `${t.stateCode}_${t.state}`;
      const st = byState.get(sKey) || { state: t.state, code: t.stateCode, taxable: 0, gst: 0, rows: 0 };
      st.taxable += sign * absTax;
      st.gst += sign * absGst;
      st.rows++;
      byState.set(sKey, st);

      const h = byHsn.get(t.hsn) || { hsn: t.hsn, qty: 0, taxable: 0, gst: 0 };
      h.qty += sign * Math.abs(t.qty);
      h.taxable += sign * absTax;
      h.gst += sign * absGst;
      byHsn.set(t.hsn, h);

      const r = byRate.get(t.gstRate) || { rate: t.gstRate, taxable: 0, gst: 0 };
      r.taxable += sign * absTax;
      r.gst += sign * absGst;
      byRate.set(t.gstRate, r);
    });

    return {
      gross: round2(gross),
      ret: round2(ret),
      net: round2(gross - ret),
      netGst: round2(netGst),
      byEco: Array.from(byEco.values()),
      byState: Array.from(byState.values()).sort((a, b) => b.taxable - a.taxable),
      byHsn: Array.from(byHsn.values()).sort((a, b) => b.taxable - a.taxable),
      byRate: Array.from(byRate.values()).sort((a, b) => a.rate - b.rate),
    };
  }, [data.ecoTransactions]);

  const inspectedBatch = useMemo(
    () => (inspectBatchId ? data.ecoBatches.find((b) => b.id === inspectBatchId) || null : null),
    [inspectBatchId, data.ecoBatches]
  );

  const inspectedRows = useMemo(
    () => (inspectBatchId ? data.ecoTransactions.filter((t) => t.batchId === inspectBatchId) : []),
    [inspectBatchId, data.ecoTransactions]
  );

  const filteredInspectedRows = useMemo(() => {
    const q = inspectorSearch.trim().toLowerCase();
    return inspectedRows.filter((r) => {
      if (inspectorTypeFilter !== 'ALL' && r.transactionType !== inspectorTypeFilter) return false;
      if (!q) return true;
      return (
        r.orderNumber.toLowerCase().includes(q) ||
        r.hsn.toLowerCase().includes(q) ||
        r.state.toLowerCase().includes(q) ||
        r.stateCode.toLowerCase().includes(q) ||
        r.transactionType.toLowerCase().includes(q) ||
        r.orderDate.toLowerCase().includes(q) ||
        formatDateDDMMMYYYY(r.orderDate).toLowerCase().includes(q) ||
        r.eco.toLowerCase().includes(q) ||
        String(r.taxableValue).includes(q) ||
        String(r.gstRate).includes(q)
      );
    });
  }, [inspectedRows, inspectorSearch, inspectorTypeFilter]);

  const canEditEcoTx = can('accounting', 'edit');

  const openEditTx = (tx: EcoTransaction) => {
    setEditingTx(tx);
    setEditDraft({
      transactionType: tx.transactionType,
      orderNumber: tx.orderNumber,
      orderDate: tx.orderDate,
      hsn: tx.hsn,
      qty: String(tx.qty),
      gstRate: String(tx.gstRate),
      taxableValue: String(tx.taxableValue),
      gst: String(tx.gst),
      stateCode: tx.stateCode || activeCompany?.stateCode || '27',
    });
  };

  const handleSaveEditTx = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeCompany || !user || !inspectedBatch || !editingTx || !editDraft) return;
    const orderNumber = editDraft.orderNumber.trim();
    if (!orderNumber) {
      notify('error', 'Order Number cannot be empty.');
      return;
    }
    const qty = Number(editDraft.qty);
    const gstRate = Number(editDraft.gstRate);
    const taxableValue = Number(editDraft.taxableValue);
    const gst = Number(editDraft.gst);
    if (!Number.isFinite(qty) || !Number.isFinite(gstRate) || !Number.isFinite(taxableValue) || !Number.isFinite(gst)) {
      notify('error', 'Please enter valid numbers for Qty, GST %, Taxable Value, and GST.');
      return;
    }

    const st = INDIAN_STATES.find((s) => s.code === editDraft.stateCode) || {
      code: editingTx.stateCode,
      name: editingTx.state,
    };
    const isInterState = st.code !== activeCompany.stateCode;
    const roundedTaxable = round2(taxableValue);
    const roundedGst = round2(gst);
    const cgst = isInterState ? 0 : round2(roundedGst / 2);
    const sgst = isInterState ? 0 : round2(roundedGst - cgst);
    const igst = isInterState ? roundedGst : 0;

    setSavingTx(true);
    try {
      await updateEcoTransaction(
        activeCompany,
        inspectedBatch,
        editingTx,
        {
          transactionType: editDraft.transactionType,
          orderNumber,
          orderDate: editDraft.orderDate || editingTx.orderDate,
          hsn: editDraft.hsn.trim() || 'NA',
          qty,
          gstRate,
          taxableValue: roundedTaxable,
          cgst,
          sgst,
          igst,
          gst: roundedGst,
          invoiceValue: round2(roundedTaxable + roundedGst),
          state: st.name,
          stateCode: st.code,
        },
        inspectedRows,
        user.uid,
        user.email || ''
      );
      setEditingTx(null);
      setEditDraft(null);
      await refreshData();
      notify('success', `Updated order ${orderNumber} and synced batch totals and voucher.`);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to update ECO row.');
    } finally {
      setSavingTx(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <KpiTile label="ECO Gross Sales (Taxable)" value={formatINR(ecoMetrics.gross)} tone="accent" />
        <KpiTile label="ECO Sales Returns" value={formatINR(ecoMetrics.ret)} tone={ecoMetrics.ret > 0 ? 'warning' : 'neutral'} />
        <KpiTile label="ECO Net Taxable Sales" value={formatINR(ecoMetrics.net)} tone="positive" />
        <KpiTile label="Net ECO GST Liability" value={formatINR(ecoMetrics.netGst)} subtext={`${data.ecoBatches.length} batches · ${data.ecoTransactions.length} rows`} />
      </div>

      {/* Upload Workflow */}
      <SectionCard
        title="Import Monthly E-Commerce Sales & Returns (Excel / CSV)"
        meta="Standard 11-column structure · Allows multiple HSN rows per order number & negative values"
        actions={
          <button type="button" onClick={handleDownloadTemplate} className={btnSecondary}>
            <Download className="w-3.5 h-3.5" />
            Sample Template (.xlsx)
          </button>
        }
      >
        <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
          <div>
            <label className={labelCls}>E-Commerce Operator</label>
            <select className={inputCls} value={selectedEco} onChange={(e) => setSelectedEco(e.target.value)}>
              {ecoOperators.map((op) => (
                <option key={op} value={op}>{op}</option>
              ))}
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
                disabled={!can('sales', 'create')}
              />
            </label>
          </div>
        </div>

        {/* Mapping & Preview */}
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

            <div>
              <label className={labelCls}>GST Classification Note (configurable per operator/period)</label>
              <input
                className={inputCls}
                value={gstTreatmentNote}
                onChange={(e) => setGstTreatmentNote(e.target.value)}
              />
            </div>

            {validation.duplicateWarning && (
              <div className="px-3.5 py-2.5 bg-amber-50 border border-amber-200 rounded-md text-[12.5px] text-amber-900">
                Duplicate import warning: An identical batch hash already exists for {selectedEco} ({getMonthLabelFromYYYYMM(selectedMonth)}). Please verify before confirming.
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-50 border border-slate-200 rounded-md px-4 py-3 text-[12.5px]">
              <div className="flex flex-wrap items-center gap-4">
                <span>Valid Rows: <strong className="text-emerald-700 font-mono">{validation.valid.length}</strong></span>
                <span>Sales: <strong className="font-mono">{validation.valid.filter((r) => r.transactionType === 'SALE').length}</strong></span>
                <span>Returns: <strong className="font-mono">{validation.valid.filter((r) => r.transactionType === 'SALES RETURN').length}</strong></span>
                <span>Rejected: <strong className={`font-mono ${validation.rejected.length ? 'text-red-700' : ''}`}>{validation.rejected.length}</strong></span>
              </div>
              <div className="flex items-center gap-2">
                {validation.rejected.length > 0 && (
                  <button
                    type="button"
                    onClick={() =>
                      exportRowsToCsv(
                        `Rejected_${selectedEco}_${selectedMonth}`,
                        [
                          { header: 'Row', key: 'rowNumber' },
                          { header: 'Order Number', key: 'orderNumber' },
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

            {/* Preview Table */}
            <div className="overflow-x-auto border border-slate-200 rounded-md max-h-64">
              <table className="w-full text-[12px]">
                <thead className="bg-slate-100 sticky top-0 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="px-2.5 py-2 text-left">ECO</th>
                    <th className="px-2.5 py-2 text-left">Type</th>
                    <th className="px-2.5 py-2 text-left">Order No.</th>
                    <th className="px-2.5 py-2 text-left">Date</th>
                    <th className="px-2.5 py-2 text-left">HSN</th>
                    <th className="px-2.5 py-2 text-right">Qty</th>
                    <th className="px-2.5 py-2 text-right">GST%</th>
                    <th className="px-2.5 py-2 text-right">Taxable</th>
                    <th className="px-2.5 py-2 text-right">GST</th>
                    <th className="px-2.5 py-2 text-right">Total</th>
                    <th className="px-2.5 py-2 text-left">State</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {validation.valid.slice(0, 25).map((r, i) => (
                    <tr key={i} className="hover:bg-slate-50">
                      <td className="px-2.5 py-1.5">{r.eco}</td>
                      <td className={`px-2.5 py-1.5 font-semibold ${r.transactionType === 'SALES RETURN' ? 'text-amber-700' : 'text-emerald-700'}`}>{r.transactionType}</td>
                      <td className="px-2.5 py-1.5 font-mono">{r.orderNumber}</td>
                      <td className="px-2.5 py-1.5 font-mono whitespace-nowrap">{formatDateDDMMMYYYY(r.orderDate)}</td>
                      <td className="px-2.5 py-1.5 font-mono">{r.hsn}</td>
                      <td className="px-2.5 py-1.5 text-right font-mono tabular-nums">{r.qty}</td>
                      <td className="px-2.5 py-1.5 text-right font-mono tabular-nums">{r.gstRate}%</td>
                      <td className="px-2.5 py-1.5 text-right font-mono tabular-nums">{formatINR(r.taxableValue)}</td>
                      <td className="px-2.5 py-1.5 text-right font-mono tabular-nums">{formatINR(r.gst)}</td>
                      <td className="px-2.5 py-1.5 text-right font-mono tabular-nums">{formatINR(r.invoiceValue)}</td>
                      <td className="px-2.5 py-1.5">{r.state}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </SectionCard>

      {/* Import History & E-Commerce Reports */}
      <SectionCard
        title="Import History & E-Commerce Reports"
        meta="Deleting a batch reverses only that batch's transactions and summary voucher"
        actions={
          <div className="flex items-center gap-1 p-0.5 bg-slate-100 rounded-md text-[11.5px]">
            {[
              { k: 'batches', l: 'Batches' },
              { k: 'eco', l: 'By ECO' },
              { k: 'state', l: 'By State' },
              { k: 'hsn', l: 'By HSN' },
              { k: 'rate', l: 'By GST %' },
            ].map((t) => (
              <button
                key={t.k}
                type="button"
                onClick={() => setReportView(t.k as typeof reportView)}
                className={`px-2.5 py-1 rounded font-medium ${reportView === t.k ? 'bg-white text-[#0F1F2E] shadow-sm' : 'text-slate-600 hover:text-[#0F1F2E]'}`}
              >
                {t.l}
              </button>
            ))}
          </div>
        }
        noPad
      >
        <div className="overflow-x-auto">
          {reportView === 'batches' && (
            <table className="w-full text-[12.5px]">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="text-left font-medium px-4 py-2.5">File Name</th>
                  <th className="text-left font-medium px-3 py-2.5">ECO</th>
                  <th className="text-left font-medium px-3 py-2.5">Month</th>
                  <th className="text-right font-medium px-3 py-2.5">Rows (S / R)</th>
                  <th className="text-right font-medium px-3 py-2.5">Net Taxable</th>
                  <th className="text-right font-medium px-3 py-2.5">Net GST</th>
                  <th className="text-left font-medium px-3 py-2.5">Status</th>
                  <th className="text-right font-medium px-4 py-2.5">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.ecoBatches.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="px-4 py-8 text-center text-slate-500">
                      No e-commerce batches imported yet. Upload a Meesho, Flipkart, or Amazon Excel/CSV file above.
                    </td>
                  </tr>
                ) : (
                  data.ecoBatches.map((b) => (
                    <tr key={b.id} className="hover:bg-slate-50">
                      <td className="px-4 py-2.5 font-medium text-[#0F1F2E]">{b.fileName}</td>
                      <td className="px-3 py-2.5">{b.eco}</td>
                      <td className="px-3 py-2.5 font-mono whitespace-nowrap">{getMonthLabelFromYYYYMM(b.month)}</td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums">{b.recordCount} ({b.saleCount}/{b.returnCount})</td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums">{formatINR(b.netTaxable)}</td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums">{formatINR(b.netGst)}</td>
                      <td className="px-3 py-2.5"><StatusText status={b.status} /></td>
                      <td className="px-4 py-2.5 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              const nextId = inspectBatchId === b.id ? null : b.id;
                              setInspectBatchId(nextId);
                              setInspectorSearch('');
                              setInspectorTypeFilter('ALL');
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11.5px] border border-slate-300 rounded hover:bg-slate-100"
                          >
                            <Eye className="w-3 h-3" />
                            Inspect
                          </button>
                          {can('sales', 'edit') && (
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
          )}

          {reportView === 'eco' && (
            <table className="w-full text-[12.5px]">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="text-left font-medium px-4 py-2.5">Operator</th>
                  <th className="text-right font-medium px-4 py-2.5">Rows</th>
                  <th className="text-right font-medium px-4 py-2.5">Gross Sales</th>
                  <th className="text-right font-medium px-4 py-2.5">Returns</th>
                  <th className="text-right font-medium px-4 py-2.5">Net Sales</th>
                  <th className="text-right font-medium px-4 py-2.5">Net GST</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {ecoMetrics.byEco.map((r) => (
                  <tr key={r.eco}>
                    <td className="px-4 py-2.5 font-medium">{r.eco}</td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums">{r.rows}</td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums">{formatINR(r.gross)}</td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums text-amber-700">{formatINR(r.ret)}</td>
                    <td className="px-4 py-2.5 text-right font-mono font-semibold tabular-nums">{formatINR(r.gross - r.ret)}</td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums">{formatINR(r.gst)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {reportView === 'state' && (
            <table className="w-full text-[12.5px]">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="text-left font-medium px-4 py-2.5">State (Code)</th>
                  <th className="text-right font-medium px-4 py-2.5">Rows</th>
                  <th className="text-right font-medium px-4 py-2.5">Net Taxable Value</th>
                  <th className="text-right font-medium px-4 py-2.5">Net GST</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {ecoMetrics.byState.map((r) => (
                  <tr key={r.code + r.state}>
                    <td className="px-4 py-2.5">{r.state} ({r.code})</td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums">{r.rows}</td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums">{formatINR(r.taxable)}</td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums">{formatINR(r.gst)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {reportView === 'hsn' && (
            <table className="w-full text-[12.5px]">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="text-left font-medium px-4 py-2.5">HSN Code</th>
                  <th className="text-right font-medium px-4 py-2.5">Net Qty</th>
                  <th className="text-right font-medium px-4 py-2.5">Net Taxable</th>
                  <th className="text-right font-medium px-4 py-2.5">Net GST</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {ecoMetrics.byHsn.map((r) => (
                  <tr key={r.hsn}>
                    <td className="px-4 py-2.5 font-mono">{r.hsn}</td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums">{r.qty}</td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums">{formatINR(r.taxable)}</td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums">{formatINR(r.gst)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {reportView === 'rate' && (
            <table className="w-full text-[12.5px]">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="text-left font-medium px-4 py-2.5">GST Rate</th>
                  <th className="text-right font-medium px-4 py-2.5">Net Taxable</th>
                  <th className="text-right font-medium px-4 py-2.5">Net GST</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {ecoMetrics.byRate.map((r) => (
                  <tr key={r.rate}>
                    <td className="px-4 py-2.5 font-mono">{r.rate}%</td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums">{formatINR(r.taxable)}</td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums">{formatINR(r.gst)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </SectionCard>

      {/* Batch Inspector */}
      {inspectBatchId && (
        <SectionCard
          title={`Batch Transactions (${filteredInspectedRows.length}${filteredInspectedRows.length !== inspectedRows.length ? ` of ${inspectedRows.length}` : ''} rows)`}
          meta={inspectedBatch ? `${inspectedBatch.eco} · ${inspectedBatch.fileName}` : undefined}
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={inspectorSearch}
                  onChange={(e) => setInspectorSearch(e.target.value)}
                  placeholder="Search order no., HSN, state, date, amount..."
                  className="pl-8 pr-7 py-1.5 w-60 sm:w-72 text-[12px] bg-white border border-slate-300 rounded-md focus:outline-none focus:border-[#0B5D6B] focus:ring-2 focus:ring-[#0B5D6B]/15"
                />
                {inspectorSearch && (
                  <button
                    type="button"
                    onClick={() => setInspectorSearch('')}
                    aria-label="Clear search"
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
              <select
                value={inspectorTypeFilter}
                onChange={(e) => setInspectorTypeFilter(e.target.value as 'ALL' | 'SALE' | 'SALES RETURN')}
                className="px-2.5 py-1.5 text-[12px] bg-white border border-slate-300 rounded-md focus:outline-none focus:border-[#0B5D6B]"
                aria-label="Filter by transaction type"
              >
                <option value="ALL">All Types</option>
                <option value="SALE">Sales</option>
                <option value="SALES RETURN">Returns</option>
              </select>
              <button
                type="button"
                onClick={() => {
                  setInspectBatchId(null);
                  setInspectorSearch('');
                  setInspectorTypeFilter('ALL');
                }}
                className={btnSecondary}
              >
                Close
              </button>
            </div>
          }
          noPad
        >
          <div className="overflow-x-auto max-h-96">
            <table className="w-full text-[12px]">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 sticky top-0 z-10">
                <tr>
                  <th className="px-3 py-2 text-left">Type</th>
                  <th className="px-3 py-2 text-left">Order No.</th>
                  <th className="px-3 py-2 text-left">Date</th>
                  <th className="px-3 py-2 text-left">HSN</th>
                  <th className="px-3 py-2 text-right">Qty</th>
                  <th className="px-3 py-2 text-right">GST%</th>
                  <th className="px-3 py-2 text-right">Taxable</th>
                  <th className="px-3 py-2 text-right">CGST</th>
                  <th className="px-3 py-2 text-right">SGST</th>
                  <th className="px-3 py-2 text-right">IGST</th>
                  <th className="px-3 py-2 text-left">State</th>
                  {canEditEcoTx && <th className="px-3 py-2 text-right">Edit</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredInspectedRows.length === 0 ? (
                  <tr>
                    <td colSpan={canEditEcoTx ? 12 : 11} className="px-4 py-8 text-center text-slate-500">
                      No ECO transactions match your search criteria.
                    </td>
                  </tr>
                ) : (
                  filteredInspectedRows.map((r) => (
                    <tr key={r.id} className="hover:bg-slate-50">
                      <td className={`px-3 py-1.5 font-semibold whitespace-nowrap ${r.transactionType === 'SALES RETURN' ? 'text-amber-700' : 'text-emerald-700'}`}>{r.transactionType}</td>
                      <td className="px-3 py-1.5 font-mono">{r.orderNumber}</td>
                      <td className="px-3 py-1.5 font-mono whitespace-nowrap">{formatDateDDMMMYYYY(r.orderDate)}</td>
                      <td className="px-3 py-1.5 font-mono">{r.hsn}</td>
                      <td className="px-3 py-1.5 text-right font-mono tabular-nums">{r.qty}</td>
                      <td className="px-3 py-1.5 text-right font-mono tabular-nums">{r.gstRate}%</td>
                      <td className="px-3 py-1.5 text-right font-mono tabular-nums">{formatINR(r.taxableValue)}</td>
                      <td className="px-3 py-1.5 text-right font-mono tabular-nums">{formatINR(r.cgst)}</td>
                      <td className="px-3 py-1.5 text-right font-mono tabular-nums">{formatINR(r.sgst)}</td>
                      <td className="px-3 py-1.5 text-right font-mono tabular-nums">{formatINR(r.igst)}</td>
                      <td className="px-3 py-1.5">{r.state}</td>
                      {canEditEcoTx && (
                        <td className="px-3 py-1.5 text-right">
                          <button
                            type="button"
                            onClick={() => openEditTx(r)}
                            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium border border-slate-300 rounded hover:bg-slate-100 text-[#0F1F2E]"
                            title="Edit row"
                          >
                            <Pencil className="w-3 h-3" />
                            Edit
                          </button>
                        </td>
                      )}
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </SectionCard>
      )}

      {/* Edit ECO Transaction Modal */}
      {editingTx && editDraft && (
        <div className="fixed inset-0 z-50 bg-slate-900/45 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveEditTx}
            className="bg-white border border-slate-200 rounded-lg shadow-xl w-full max-w-lg overflow-hidden"
          >
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-200">
              <div>
                <h3 className="text-[14px] font-semibold text-[#0F1F2E]">Alter E-Commerce Transaction</h3>
                <p className="text-[11.5px] text-slate-500 mt-0.5">
                  Updates batch totals and the linked summary journal entry automatically.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setEditingTx(null);
                  setEditDraft(null);
                }}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 grid grid-cols-1 sm:grid-cols-2 gap-3 text-[12.5px]">
              <div>
                <label className={labelCls}>Transaction Type</label>
                <select
                  className={inputCls}
                  value={editDraft.transactionType}
                  onChange={(e) =>
                    setEditDraft((prev) =>
                      prev ? { ...prev, transactionType: e.target.value as 'SALE' | 'SALES RETURN' } : prev
                    )
                  }
                >
                  <option value="SALE">SALE</option>
                  <option value="SALES RETURN">SALES RETURN</option>
                </select>
              </div>
              <div>
                <label className={labelCls}>Order Number *</label>
                <input
                  className={`${inputCls} font-mono`}
                  value={editDraft.orderNumber}
                  onChange={(e) => setEditDraft((prev) => (prev ? { ...prev, orderNumber: e.target.value } : prev))}
                  required
                />
              </div>
              <div>
                <label className={labelCls}>Order Date</label>
                <input
                  type="date"
                  className={inputCls}
                  value={editDraft.orderDate}
                  onChange={(e) => setEditDraft((prev) => (prev ? { ...prev, orderDate: e.target.value } : prev))}
                  required
                />
              </div>
              <div>
                <label className={labelCls}>HSN Code</label>
                <input
                  className={`${inputCls} font-mono`}
                  value={editDraft.hsn}
                  onChange={(e) => setEditDraft((prev) => (prev ? { ...prev, hsn: e.target.value } : prev))}
                />
              </div>
              <div>
                <label className={labelCls}>Quantity</label>
                <input
                  type="number"
                  step="0.01"
                  className={`${inputCls} font-mono`}
                  value={editDraft.qty}
                  onChange={(e) => setEditDraft((prev) => (prev ? { ...prev, qty: e.target.value } : prev))}
                />
              </div>
              <div>
                <label className={labelCls}>GST Rate (%)</label>
                <input
                  type="number"
                  step="0.01"
                  className={`${inputCls} font-mono`}
                  value={editDraft.gstRate}
                  onChange={(e) => {
                    const nextRate = e.target.value;
                    setEditDraft((prev) => {
                      if (!prev) return prev;
                      const tVal = Number(prev.taxableValue);
                      const rVal = Number(nextRate);
                      const autoGst =
                        Number.isFinite(tVal) && Number.isFinite(rVal)
                          ? String(round2((tVal * rVal) / 100))
                          : prev.gst;
                      return { ...prev, gstRate: nextRate, gst: autoGst };
                    });
                  }}
                />
              </div>
              <div>
                <label className={labelCls}>Taxable Value ({curSymTrim})</label>
                <input
                  type="number"
                  step="0.01"
                  className={`${inputCls} font-mono`}
                  value={editDraft.taxableValue}
                  onChange={(e) => {
                    const nextTax = e.target.value;
                    setEditDraft((prev) => {
                      if (!prev) return prev;
                      const tVal = Number(nextTax);
                      const rVal = Number(prev.gstRate);
                      const autoGst =
                        Number.isFinite(tVal) && Number.isFinite(rVal)
                          ? String(round2((tVal * rVal) / 100))
                          : prev.gst;
                      return { ...prev, taxableValue: nextTax, gst: autoGst };
                    });
                  }}
                />
              </div>
              <div>
                <label className={labelCls}>GST Amount ({curSymTrim})</label>
                <input
                  type="number"
                  step="0.01"
                  className={`${inputCls} font-mono`}
                  value={editDraft.gst}
                  onChange={(e) => setEditDraft((prev) => (prev ? { ...prev, gst: e.target.value } : prev))}
                />
              </div>
              <div className="sm:col-span-2">
                <label className={labelCls}>Place of Supply (State)</label>
                <select
                  className={inputCls}
                  value={editDraft.stateCode}
                  onChange={(e) => setEditDraft((prev) => (prev ? { ...prev, stateCode: e.target.value } : prev))}
                >
                  {INDIAN_STATES.map((s) => (
                    <option key={s.code} value={s.code}>
                      {s.code} — {s.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setEditingTx(null);
                  setEditDraft(null);
                }}
                className={btnSecondary}
              >
                Cancel
              </button>
              <button type="submit" disabled={savingTx} className={btnPrimary}>
                {savingTx ? 'Saving...' : 'Save Changes'}
              </button>
            </div>
          </form>
        </div>
      )}

      <ConfirmModal
        open={Boolean(batchToDelete)}
        title="Delete E-Commerce Import Batch?"
        message={`This will permanently delete "${batchToDelete?.fileName}" (${batchToDelete?.recordCount} rows) and remove its linked summary journal entry from your ledgers and GST reports. All unrelated invoices, masters, and other batches remain completely untouched.`}
        confirmLabel="Delete & Reverse Batch"
        destructive
        onCancel={() => setBatchToDelete(null)}
        onConfirm={handleDeleteBatch}
      />
    </div>
  );
}
