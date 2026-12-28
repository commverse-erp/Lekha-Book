import React, { useMemo } from 'react';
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
  ArrowUpRight,
  Download,
  ExternalLink,
  Package,
  Printer,
  Users,
  X,
} from 'lucide-react';
import {
  DocStatus,
  FY_MONTHS,
  PurchaseDocType,
  resolveInvoiceTheme,
  SalesDocType,
  type PurchaseRecord,
  type SalesInvoice,
  type Voucher,
} from '../../types/erp.ts';
import { useErp } from '../../contexts/ErpContext.tsx';
import {
  exportInvoiceToPdf,
  exportPartyLedgerPdf,
  exportPurchaseToPdf,
  exportReportToPdf,
  exportRowsToExcel,
  exportVoucherToPdf,
} from '../../lib/exportUtils.ts';
import { formatDateDDMMMYYYY, formatINR, formatNumberIN, numberToIndianWords, round2 } from '../../lib/format.ts';
import { btnPrimary, btnSecondary, KpiTile, StatusText } from './ErpPrimitives.tsx';
import { InvoiceTemplate } from '../modules/sales/InvoiceTemplate.tsx';

function normalizeRef(ref: string): string {
  return ref
    .trim()
    .toUpperCase()
    .replace(/^(PV-|SI-|REV-|CANCEL-)+/, '');
}

export function DrilldownModals() {
  const {
    activeCompany,
    data,
    financialYear,
    drillPartyId,
    drillItemId,
    previewDoc,
    closePartyDrilldown,
    closeItemDrilldown,
    closeDocPreview,
    openDocPreview,
    openPartyDrilldown,
    openItemDrilldown,
    setSelectedPartyFocusId,
    setSelectedItemFocusId,
    navigate,
    notify,
    currencySymbol,
    currencyCode,
  } = useErp();
  const curSym = currencySymbol || '₹';
  const curSymTrim = curSym.trim();
  const curCode = currencyCode || 'INR';

  const docTheme = useMemo(
    () => resolveInvoiceTheme(activeCompany, 'TAX_INVOICE'),
    [activeCompany]
  );

  // Resolve Party Drilldown
  const resolvedParty = useMemo(() => {
    if (!drillPartyId) return null;
    if (drillPartyId.startsWith('name:')) {
      const name = drillPartyId.slice(5);
      return {
        isVirtual: true,
        id: '',
        name,
        partyType: 'CUSTOMER' as const,
        gstin: '',
        state: '',
        stateCode: '',
        email: '',
        phone: '',
        billingAddress: '',
        openingBalance: 0,
        openingBalanceType: 'DR' as const,
        creditLimit: 0,
        paymentTermsDays: 0,
      };
    }
    const found = data.parties.find((p) => p.id === drillPartyId);
    if (!found) return null;
    return { isVirtual: false, ...found };
  }, [drillPartyId, data.parties]);

  const partyStats = useMemo(() => {
    if (!resolvedParty) return null;
    const matchName = resolvedParty.name.toLowerCase();
    const openingSigned =
      resolvedParty.openingBalanceType === 'CR'
        ? -Number(resolvedParty.openingBalance || 0)
        : Number(resolvedParty.openingBalance || 0);

    type StmtRow = {
      date: string;
      ref: string;
      docKind: 'SALES' | 'PURCHASE' | 'VOUCHER';
      docId: string;
      type: string;
      debit: number;
      credit: number;
      status: string;
      running: number;
    };
    const raw: Omit<StmtRow, 'running'>[] = [];

    let totalSales = 0;
    let totalPurchases = 0;
    let totalReceived = 0;
    let totalPaid = 0;

    data.salesInvoices
      .filter((i) => {
        if (i.status === DocStatus.DRAFT || i.status === DocStatus.CANCELLED) return false;
        return (
          (resolvedParty.id && i.customerId === resolvedParty.id) ||
          i.customerName.toLowerCase() === matchName
        );
      })
      .forEach((i) => {
        const isCn = i.docType === SalesDocType.CREDIT_NOTE;
        if (isCn) totalSales -= i.grandTotal;
        else totalSales += i.grandTotal;
        raw.push({
          date: i.invoiceDate,
          ref: i.invoiceNumber,
          docKind: 'SALES',
          docId: i.id,
          type: i.docType.replace(/_/g, ' '),
          debit: isCn ? 0 : i.grandTotal,
          credit: isCn ? i.grandTotal : 0,
          status: i.status,
        });
      });

    data.purchases
      .filter((p) => {
        if (p.status === DocStatus.DRAFT || p.status === DocStatus.CANCELLED) return false;
        return (
          (resolvedParty.id && p.supplierId === resolvedParty.id) ||
          p.supplierName.toLowerCase() === matchName
        );
      })
      .forEach((p) => {
        const isRet =
          p.docType === PurchaseDocType.PURCHASE_RETURN ||
          p.docType === PurchaseDocType.DEBIT_NOTE;
        if (isRet) totalPurchases -= p.grandTotal;
        else totalPurchases += p.grandTotal;
        raw.push({
          date: p.invoiceDate,
          ref: p.invoiceNumber,
          docKind: 'PURCHASE',
          docId: p.id,
          type: p.docType.replace(/_/g, ' '),
          debit: isRet ? p.grandTotal : 0,
          credit: isRet ? 0 : p.grandTotal,
          status: p.status,
        });
      });

    data.vouchers
      .filter((v) => {
        if (v.voucherType !== 'RECEIPT' && v.voucherType !== 'PAYMENT') return false;
        return (
          (resolvedParty.id && v.partyId === resolvedParty.id) ||
          (v.partyName || '').toLowerCase() === matchName
        );
      })
      .forEach((v) => {
        if (v.voucherType === 'RECEIPT') totalReceived += v.totalCredit;
        if (v.voucherType === 'PAYMENT') totalPaid += v.totalDebit;
        raw.push({
          date: v.voucherDate,
          ref: v.voucherNumber,
          docKind: 'VOUCHER',
          docId: v.id,
          type: v.voucherType,
          debit: v.voucherType === 'PAYMENT' ? v.totalDebit : 0,
          credit: v.voucherType === 'RECEIPT' ? v.totalCredit : 0,
          status: v.status,
        });
      });

    raw.sort((a, b) => a.date.localeCompare(b.date) || a.ref.localeCompare(b.ref));
    let running = openingSigned;
    const rows: StmtRow[] = raw.map((r) => {
      running = round2(running + r.debit - r.credit);
      return { ...r, running };
    });

    const monthly = FY_MONTHS.map((m) => {
      const mRows = rows.filter((r) => r.date.slice(5, 7) === m.key);
      return {
        month: m.label,
        Debit: round2(mRows.reduce((s, r) => s + r.debit, 0)),
        Credit: round2(mRows.reduce((s, r) => s + r.credit, 0)),
      };
    });

    return {
      rows,
      openingSigned,
      closingSigned: running,
      totalSales: round2(totalSales),
      totalPurchases: round2(totalPurchases),
      totalReceived: round2(totalReceived),
      totalPaid: round2(totalPaid),
      monthly,
    };
  }, [resolvedParty, data.salesInvoices, data.purchases, data.vouchers]);

  // Resolve Item Drilldown
  const resolvedItem = useMemo(() => {
    if (!drillItemId) return null;
    if (drillItemId.startsWith('name:')) {
      const name = drillItemId.slice(5);
      return {
        isVirtual: true,
        id: '',
        code: '—',
        name,
        itemType: 'GOODS' as const,
        hsnSac: '—',
        unit: 'PCS',
        gstRate: 0,
        salePrice: 0,
        purchasePrice: 0,
        openingStock: 0,
        openingRate: 0,
        currentStock: 0,
        avgCost: 0,
        reorderLevel: 0,
      };
    }
    const found = data.items.find((i) => i.id === drillItemId);
    if (!found) return null;
    return { isVirtual: false, ...found };
  }, [drillItemId, data.items]);

  const itemStats = useMemo(() => {
    if (!resolvedItem) return null;
    const nm = resolvedItem.name.toLowerCase();
    const movements = data.stockMovements
      .filter((m) => (resolvedItem.id && m.itemId === resolvedItem.id) || m.itemName.toLowerCase() === nm)
      .sort((a, b) => a.movementDate.localeCompare(b.movementDate));

    let run = Number(resolvedItem.openingStock || 0);
    let totalIn = 0;
    let totalOut = 0;
    let totalInVal = 0;
    let totalOutVal = 0;
    const rows = movements.map((m) => {
      totalIn = round2(totalIn + (m.qtyIn || 0));
      totalOut = round2(totalOut + (m.qtyOut || 0));
      if (m.qtyIn > 0) totalInVal = round2(totalInVal + (m.value || 0));
      if (m.qtyOut > 0) totalOutVal = round2(totalOutVal + (m.value || 0));
      run = round2(run + (m.qtyIn || 0) - (m.qtyOut || 0));
      return { ...m, runningQty: run };
    });

    // Fallback: also list invoice/purchase references mentioning this item name if no stock movements exist
    const monthly = FY_MONTHS.map((m) => {
      const mRows = rows.filter((r) => r.movementDate.slice(5, 7) === m.key);
      return {
        month: m.label,
        In: round2(mRows.reduce((s, r) => s + (r.qtyIn || 0), 0)),
        Out: round2(mRows.reduce((s, r) => s + (r.qtyOut || 0), 0)),
      };
    });

    const unitCost = resolvedItem.avgCost || resolvedItem.purchasePrice || 0;
    const margin = resolvedItem.salePrice > 0 ? round2(((resolvedItem.salePrice - unitCost) / resolvedItem.salePrice) * 100) : 0;

    return {
      rows: [...rows].reverse(),
      totalIn,
      totalOut,
      totalInVal,
      totalOutVal,
      stockValue: round2((resolvedItem.currentStock || 0) * unitCost),
      margin,
      monthly,
    };
  }, [resolvedItem, data.stockMovements]);

  // Resolve Document Preview
  const resolvedDoc = useMemo(():
    | { kind: 'SALES'; doc: SalesInvoice }
    | { kind: 'PURCHASE'; doc: PurchaseRecord }
    | { kind: 'VOUCHER'; doc: Voucher }
    | { kind: 'MISSING'; ref: string }
    | null => {
    if (!previewDoc) return null;
    if (previewDoc.kind === 'SALES') {
      const found = data.salesInvoices.find((i) => i.id === previewDoc.id || i.invoiceNumber === previewDoc.id);
      return found ? { kind: 'SALES', doc: found } : { kind: 'MISSING', ref: previewDoc.id };
    }
    if (previewDoc.kind === 'PURCHASE') {
      const found = data.purchases.find((p) => p.id === previewDoc.id || p.invoiceNumber === previewDoc.id);
      return found ? { kind: 'PURCHASE', doc: found } : { kind: 'MISSING', ref: previewDoc.id };
    }
    if (previewDoc.kind === 'VOUCHER') {
      const found = data.vouchers.find((v) => v.id === previewDoc.id || v.voucherNumber === previewDoc.id);
      return found ? { kind: 'VOUCHER', doc: found } : { kind: 'MISSING', ref: previewDoc.id };
    }
    // AUTO lookup by ref or id
    const raw = previewDoc.ref.trim();
    const norm = normalizeRef(raw);
    const inv = data.salesInvoices.find(
      (i) =>
        i.id === raw ||
        i.invoiceNumber.toUpperCase() === raw.toUpperCase() ||
        normalizeRef(i.invoiceNumber) === norm
    );
    if (inv) return { kind: 'SALES', doc: inv };
    const pur = data.purchases.find(
      (p) =>
        p.id === raw ||
        p.invoiceNumber.toUpperCase() === raw.toUpperCase() ||
        normalizeRef(p.invoiceNumber) === norm
    );
    if (pur) return { kind: 'PURCHASE', doc: pur };
    const vch = data.vouchers.find(
      (v) =>
        v.id === raw ||
        v.voucherNumber.toUpperCase() === raw.toUpperCase() ||
        (v.referenceDocNumber || '').toUpperCase() === raw.toUpperCase()
    );
    if (vch) return { kind: 'VOUCHER', doc: vch };
    return { kind: 'MISSING', ref: raw };
  }, [previewDoc, data.salesInvoices, data.purchases, data.vouchers]);

  const handleDownloadSalesPdf = async (inv: SalesInvoice) => {
    if (!activeCompany) return;
    try {
      await exportInvoiceToPdf(inv, activeCompany);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to generate invoice PDF.');
    }
  };

  const handleDownloadPurchasePdf = async (p: PurchaseRecord) => {
    try {
      await exportPurchaseToPdf(p, activeCompany);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to generate purchase PDF.');
    }
  };

  const handleDownloadVoucherPdf = async (v: Voucher) => {
    try {
      await exportVoucherToPdf(v, activeCompany);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to generate voucher PDF.');
    }
  };

  return (
    <>
      {/* 1. PARTY DRILLDOWN MODAL */}
      {resolvedParty && partyStats && (
        <div className="fixed inset-0 z-50 bg-slate-900/55 flex items-center justify-center p-3 sm:p-5 overflow-y-auto no-print">
          <div className="bg-white border border-slate-200 rounded-lg shadow-2xl w-full max-w-5xl max-h-[92vh] flex flex-col overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-md bg-[#0B5D6B]/10 text-[#0B5D6B] flex items-center justify-center shrink-0">
                  <Users className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-[15px] font-semibold text-[#0F1F2E] truncate">
                    {resolvedParty.name}
                  </h3>
                  <p className="text-[11.5px] text-slate-500 truncate">
                    {resolvedParty.isVirtual ? 'Party Record (not yet saved in Master)' : resolvedParty.partyType}
                    {resolvedParty.gstin ? ` · GSTIN: ${resolvedParty.gstin}` : ''}
                    {resolvedParty.state ? ` · ${resolvedParty.state}` : ''}
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {!resolvedParty.isVirtual && (
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedPartyFocusId(resolvedParty.id);
                      closePartyDrilldown();
                      navigate('parties', 'statements');
                    }}
                    className={btnSecondary}
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    Full Ledger
                  </button>
                )}
                <button
                  type="button"
                  onClick={() =>
                    exportRowsToExcel(
                      `Party_Statement_${resolvedParty.name.replace(/[^a-zA-Z0-9]/g, '_')}`,
                      'Statement',
                      [
                        { header: 'Date', key: 'date' },
                        { header: 'Ref No', key: 'ref' },
                        { header: 'Type', key: 'type' },
                        { header: 'Debit', key: 'debit' },
                        { header: 'Credit', key: 'credit' },
                        { header: 'Running Balance', key: 'running' },
                        { header: 'Status', key: 'status' },
                      ],
                      partyStats.rows.map((r) => ({ ...r, date: formatDateDDMMMYYYY(r.date) }))
                    )
                  }
                  className={btnSecondary}
                >
                  <Download className="w-3.5 h-3.5" />
                  Excel
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const totDr = partyStats.rows.reduce((s, r) => s + r.debit, 0);
                    const totCr = partyStats.rows.reduce((s, r) => s + r.credit, 0);
                    exportPartyLedgerPdf(
                      activeCompany,
                      {
                        party: {
                          name: resolvedParty.name,
                          legalName: 'legalName' in resolvedParty ? resolvedParty.legalName : undefined,
                          partyType: resolvedParty.partyType,
                          gstin: resolvedParty.gstin,
                          pan: 'pan' in resolvedParty ? resolvedParty.pan : undefined,
                          billingAddress: resolvedParty.billingAddress,
                          state: resolvedParty.state,
                          stateCode: resolvedParty.stateCode,
                          placeOfSupply: 'placeOfSupply' in resolvedParty ? resolvedParty.placeOfSupply : undefined,
                          email: resolvedParty.email,
                          phone: resolvedParty.phone,
                          paymentTermsDays: resolvedParty.paymentTermsDays,
                          creditLimit: resolvedParty.creditLimit,
                        },
                        periodLabel: `FY ${financialYear}`,
                        financialYear,
                        openingSigned: partyStats.openingSigned,
                        totalDr: round2(totDr),
                        totalCr: round2(totCr),
                        closingSigned: partyStats.closingSigned,
                        rows: partyStats.rows.map((r) => ({
                          date: r.date,
                          ref: r.ref,
                          type: r.type,
                          debit: r.debit,
                          credit: r.credit,
                          running: r.running,
                          status: r.status,
                        })),
                      },
                      `Ledger_${resolvedParty.name.replace(/[^a-zA-Z0-9]/g, '_')}_${financialYear}`
                    ).catch((err) => {
                      notify('error', err instanceof Error ? err.message : 'Failed to generate party ledger PDF.');
                    });
                  }}
                  className={btnPrimary}
                >
                  PDF
                </button>
                <button
                  type="button"
                  onClick={closePartyDrilldown}
                  className="p-1.5 text-slate-500 hover:text-slate-800"
                  aria-label="Close"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="p-5 overflow-y-auto space-y-4">
              {/* KPI tiles */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <KpiTile
                  label="Opening Balance"
                  value={`${formatINR(Math.abs(partyStats.openingSigned))} ${partyStats.openingSigned >= 0 ? 'DR' : 'CR'}`}
                />
                <KpiTile
                  label="Total Sales / Receipts"
                  value={formatINR(partyStats.totalSales)}
                  subtext={`Received: ${formatINR(partyStats.totalReceived, false)}`}
                  tone="accent"
                />
                <KpiTile
                  label="Total Purchases / Paid"
                  value={formatINR(partyStats.totalPurchases)}
                  subtext={`Paid: ${formatINR(partyStats.totalPaid, false)}`}
                />
                <KpiTile
                  label="Net Balance"
                  value={`${formatINR(Math.abs(partyStats.closingSigned))} ${partyStats.closingSigned >= 0 ? 'DR' : 'CR'}`}
                  subtext={partyStats.closingSigned >= 0 ? 'Receivable' : 'Payable'}
                  tone={partyStats.closingSigned > 0 ? 'positive' : partyStats.closingSigned < 0 ? 'warning' : 'neutral'}
                />
              </div>

              {/* Contact bar */}
              {(resolvedParty.phone || resolvedParty.email || resolvedParty.billingAddress || (resolvedParty.creditLimit ?? 0) > 0) && (
                <div className="bg-slate-50 border border-slate-200 rounded-md px-4 py-2.5 flex flex-wrap gap-x-6 gap-y-1 text-[12px] text-slate-700">
                  {resolvedParty.phone && <span>Phone: <strong className="font-mono">{resolvedParty.phone}</strong></span>}
                  {resolvedParty.email && <span>Email: <strong>{resolvedParty.email}</strong></span>}
                  {resolvedParty.paymentTermsDays ? <span>Terms: <strong>{resolvedParty.paymentTermsDays} days</strong></span> : null}
                  {resolvedParty.creditLimit ? <span>Credit Limit: <strong className="font-mono">{formatINR(resolvedParty.creditLimit)}</strong></span> : null}
                  {resolvedParty.billingAddress && <span className="truncate max-w-md">Address: {resolvedParty.billingAddress}</span>}
                </div>
              )}

              {/* Monthly chart */}
              <div className="border border-slate-200 rounded-md p-3">
                <div className="text-[12px] font-semibold text-[#0F1F2E] mb-2">
                  Monthly Transaction Activity (Dr vs Cr · FY {financialYear})
                </div>
                <div className="h-[170px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={partyStats.monthly}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                      <XAxis dataKey="month" tick={{ fontSize: 10, fill: '#64748B' }} />
                      <YAxis tick={{ fontSize: 10, fill: '#64748B' }} width={56} />
                      <Tooltip formatter={(val: unknown) => formatINR(Number(val))} />
                      <Legend wrapperStyle={{ fontSize: 10.5 }} />
                      <Bar dataKey="Debit" fill="#0B5D6B" radius={[2, 2, 0, 0]} />
                      <Bar dataKey="Credit" fill="#94A3B8" radius={[2, 2, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>

              {/* Transactions table */}
              <div className="border border-slate-200 rounded-md overflow-hidden">
                <div className="px-4 py-2 bg-slate-50 border-b border-slate-200 text-[12px] font-semibold text-[#0F1F2E]">
                  All Posted Transactions ({partyStats.rows.length}) — Click any reference to preview & download PDF
                </div>
                <div className="overflow-x-auto max-h-72">
                  <table className="w-full text-[12px]">
                    <thead className="bg-slate-50 sticky top-0 border-b border-slate-200 text-slate-600">
                      <tr>
                        <th className="px-3 py-2 text-left font-medium">Date</th>
                        <th className="px-3 py-2 text-left font-medium">Reference</th>
                        <th className="px-3 py-2 text-left font-medium">Type</th>
                        <th className="px-3 py-2 text-right font-medium">Debit</th>
                        <th className="px-3 py-2 text-right font-medium">Credit</th>
                        <th className="px-3 py-2 text-right font-medium">Running Bal</th>
                        <th className="px-3 py-2 text-left font-medium">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {partyStats.rows.map((r, idx) => (
                        <tr key={`${r.docId}_${idx}`} className="hover:bg-slate-50">
                          <td className="px-3 py-2 font-mono whitespace-nowrap">{formatDateDDMMMYYYY(r.date)}</td>
                          <td className="px-3 py-2 font-mono font-medium">
                            <button
                              type="button"
                              onClick={() => openDocPreview({ kind: r.docKind, id: r.docId })}
                              className="text-[#0B5D6B] hover:underline inline-flex items-center gap-0.5"
                            >
                              {r.ref}
                              <ArrowUpRight className="w-3 h-3" />
                            </button>
                          </td>
                          <td className="px-3 py-2 text-slate-600">{r.type}</td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums">{r.debit ? formatINR(r.debit) : '—'}</td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums">{r.credit ? formatINR(r.credit) : '—'}</td>
                          <td className="px-3 py-2 text-right font-mono font-medium tabular-nums">
                            {formatINR(Math.abs(r.running))} {r.running >= 0 ? 'DR' : 'CR'}
                          </td>
                          <td className="px-3 py-2"><StatusText status={r.status} /></td>
                        </tr>
                      ))}
                      {partyStats.rows.length === 0 && (
                        <tr>
                          <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                            No posted transactions found for this party.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 2. ITEM / STOCK DRILLDOWN MODAL */}
      {resolvedItem && itemStats && (
        <div className="fixed inset-0 z-50 bg-slate-900/55 flex items-center justify-center p-3 sm:p-5 overflow-y-auto no-print">
          <div className="bg-white border border-slate-200 rounded-lg shadow-2xl w-full max-w-5xl max-h-[92vh] flex flex-col overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-md bg-[#0B5D6B]/10 text-[#0B5D6B] flex items-center justify-center shrink-0">
                  <Package className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-[15px] font-semibold text-[#0F1F2E] truncate">
                    {resolvedItem.name}
                  </h3>
                  <p className="text-[11.5px] text-slate-500 truncate">
                    SKU: <span className="font-mono">{resolvedItem.code}</span> · HSN/SAC:{' '}
                    <span className="font-mono">{resolvedItem.hsnSac || '—'}</span> · GST: {resolvedItem.gstRate}% · Unit: {resolvedItem.unit}
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {!resolvedItem.isVirtual && (
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedItemFocusId(resolvedItem.id);
                      closeItemDrilldown();
                      navigate('inventory', 'register');
                    }}
                    className={btnSecondary}
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    Stock Register
                  </button>
                )}
                <button
                  type="button"
                  onClick={() =>
                    exportRowsToExcel(
                      `Stock_Ledger_${resolvedItem.code}_${financialYear}`,
                      'Movements',
                      [
                        { header: 'Date', key: 'date' },
                        { header: 'Movement', key: 'movementType' },
                        { header: 'Ref No', key: 'referenceNo' },
                        { header: 'Qty In', key: 'qtyIn' },
                        { header: 'Qty Out', key: 'qtyOut' },
                        { header: 'Running Qty', key: 'runningQty' },
                        { header: 'Rate', key: 'rate' },
                        { header: 'Value', key: 'value' },
                        { header: 'Notes', key: 'notes' },
                      ],
                      itemStats.rows.map((r) => ({ ...r, date: formatDateDDMMMYYYY(r.movementDate) }))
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
                    exportReportToPdf(
                      `Stock Ledger — ${resolvedItem.name} (${resolvedItem.code})`,
                      `On Hand: ${resolvedItem.currentStock} ${resolvedItem.unit} · Avg Cost: ${formatINR(resolvedItem.avgCost || resolvedItem.purchasePrice)} · Value: ${formatINR(itemStats.stockValue)}`,
                      activeCompany,
                      [
                        { header: 'Date', key: 'date' },
                        { header: 'Type', key: 'type' },
                        { header: 'Ref No', key: 'ref' },
                        { header: 'In', key: 'qtyIn', align: 'right' },
                        { header: 'Out', key: 'qtyOut', align: 'right' },
                        { header: 'Bal', key: 'runningQty', align: 'right' },
                        { header: 'Rate', key: 'rate', align: 'right' },
                        { header: 'Value', key: 'value', align: 'right' },
                      ],
                      itemStats.rows.map((r) => ({
                        date: formatDateDDMMMYYYY(r.movementDate),
                        type: r.movementType.replace(/_/g, ' '),
                        ref: r.referenceNo,
                        qtyIn: r.qtyIn,
                        qtyOut: r.qtyOut,
                        runningQty: r.runningQty,
                        rate: r.rate,
                        value: r.value,
                      })),
                      `Stock_${resolvedItem.code}`,
                      'portrait'
                    )
                  }
                  className={btnPrimary}
                >
                  PDF
                </button>
                <button
                  type="button"
                  onClick={closeItemDrilldown}
                  className="p-1.5 text-slate-500 hover:text-slate-800"
                  aria-label="Close"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="p-5 overflow-y-auto space-y-4">
              <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
                <KpiTile
                  label="Current On Hand"
                  value={`${resolvedItem.currentStock} ${resolvedItem.unit}`}
                  tone={resolvedItem.itemType === 'GOODS' && resolvedItem.currentStock <= resolvedItem.reorderLevel ? 'warning' : 'accent'}
                  subtext={`Reorder at: ${resolvedItem.reorderLevel}`}
                />
                <KpiTile
                  label="Total In Qty"
                  value={`${itemStats.totalIn} ${resolvedItem.unit}`}
                  subtext={formatINR(itemStats.totalInVal, false)}
                  tone="positive"
                />
                <KpiTile
                  label="Total Out Qty"
                  value={`${itemStats.totalOut} ${resolvedItem.unit}`}
                  subtext={formatINR(itemStats.totalOutVal, false)}
                />
                <KpiTile
                  label="Stock Value"
                  value={formatINR(itemStats.stockValue)}
                  subtext={`Avg: ${formatINR(resolvedItem.avgCost || resolvedItem.purchasePrice, false)}`}
                />
                <KpiTile
                  label="Sale Price / Margin"
                  value={formatINR(resolvedItem.salePrice)}
                  subtext={`Gross margin: ${itemStats.margin}%`}
                />
              </div>

              <div className="border border-slate-200 rounded-md p-3">
                <div className="text-[12px] font-semibold text-[#0F1F2E] mb-2">
                  Monthly Stock In vs Out ({resolvedItem.unit} · FY {financialYear})
                </div>
                <div className="h-[170px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={itemStats.monthly}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                      <XAxis dataKey="month" tick={{ fontSize: 10, fill: '#64748B' }} />
                      <YAxis tick={{ fontSize: 10, fill: '#64748B' }} width={44} />
                      <Tooltip />
                      <Legend wrapperStyle={{ fontSize: 10.5 }} />
                      <Bar dataKey="In" fill="#15803D" radius={[2, 2, 0, 0]} />
                      <Bar dataKey="Out" fill="#B91C1C" radius={[2, 2, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>

              <div className="border border-slate-200 rounded-md overflow-hidden">
                <div className="px-4 py-2 bg-slate-50 border-b border-slate-200 text-[12px] font-semibold text-[#0F1F2E]">
                  In & Out Movement Details ({itemStats.rows.length}) — Opening Stock: {resolvedItem.openingStock} {resolvedItem.unit}
                </div>
                <div className="overflow-x-auto max-h-72">
                  <table className="w-full text-[12px]">
                    <thead className="bg-slate-50 sticky top-0 border-b border-slate-200 text-slate-600">
                      <tr>
                        <th className="px-3 py-2 text-left font-medium">Date</th>
                        <th className="px-3 py-2 text-left font-medium">Type</th>
                        <th className="px-3 py-2 text-left font-medium">Ref No.</th>
                        <th className="px-3 py-2 text-right font-medium">Qty In</th>
                        <th className="px-3 py-2 text-right font-medium">Qty Out</th>
                        <th className="px-3 py-2 text-right font-medium">Balance</th>
                        <th className="px-3 py-2 text-right font-medium">Rate</th>
                        <th className="px-3 py-2 text-right font-medium">Value</th>
                        <th className="px-3 py-2 text-left font-medium">Notes</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {itemStats.rows.map((m) => (
                        <tr key={m.id} className="hover:bg-slate-50">
                          <td className="px-3 py-2 font-mono whitespace-nowrap">{formatDateDDMMMYYYY(m.movementDate)}</td>
                          <td className="px-3 py-2 text-slate-700 whitespace-nowrap">{m.movementType.replace(/_/g, ' ')}</td>
                          <td className="px-3 py-2 font-mono">
                            <button
                              type="button"
                              onClick={() => openDocPreview({ kind: 'AUTO', ref: m.referenceNo })}
                              className="text-[#0B5D6B] hover:underline inline-flex items-center gap-0.5"
                            >
                              {m.referenceNo}
                              <ArrowUpRight className="w-3 h-3" />
                            </button>
                          </td>
                          <td className="px-3 py-2 text-right font-mono text-emerald-700 tabular-nums">{m.qtyIn || '—'}</td>
                          <td className="px-3 py-2 text-right font-mono text-red-700 tabular-nums">{m.qtyOut || '—'}</td>
                          <td className="px-3 py-2 text-right font-mono font-semibold tabular-nums">{m.runningQty}</td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums">{formatINR(m.rate)}</td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums">{formatINR(m.value)}</td>
                          <td className="px-3 py-2 text-slate-600 max-w-[180px] truncate">{m.notes || '—'}</td>
                        </tr>
                      ))}
                      {itemStats.rows.length === 0 && (
                        <tr>
                          <td colSpan={9} className="px-4 py-8 text-center text-slate-500">
                            No stock movements recorded yet for this item.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 3. UNIFIED DOCUMENT PREVIEW MODAL */}
      {resolvedDoc && (
        <div className="fixed inset-0 z-[60] bg-slate-900/65 flex items-start justify-center overflow-y-auto p-4 sm:p-6 print:static print:bg-white print:p-0 print:overflow-visible">
          <div className="bg-white rounded-lg shadow-2xl border border-slate-200 w-full max-w-[880px] overflow-hidden print:shadow-none print:border-none print:max-w-full print:rounded-none">
            <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 bg-slate-50 no-print">
              <div className="text-[13px] font-semibold text-[#0F1F2E]">
                {resolvedDoc.kind === 'SALES' && `Sales Document — ${resolvedDoc.doc.invoiceNumber}`}
                {resolvedDoc.kind === 'PURCHASE' && `Purchase Document — ${resolvedDoc.doc.invoiceNumber}`}
                {resolvedDoc.kind === 'VOUCHER' && `Accounting Voucher — ${resolvedDoc.doc.voucherNumber}`}
                {resolvedDoc.kind === 'MISSING' && `Reference — ${resolvedDoc.ref}`}
              </div>
              <div className="flex items-center gap-2">
                {resolvedDoc.kind !== 'MISSING' && (
                  <>
                    <button type="button" onClick={() => window.print()} className={btnSecondary}>
                      <Printer className="w-3.5 h-3.5" />
                      Print
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (resolvedDoc.kind === 'SALES') void handleDownloadSalesPdf(resolvedDoc.doc);
                        if (resolvedDoc.kind === 'PURCHASE') void handleDownloadPurchasePdf(resolvedDoc.doc);
                        if (resolvedDoc.kind === 'VOUCHER') void handleDownloadVoucherPdf(resolvedDoc.doc);
                      }}
                      className={btnPrimary}
                    >
                      <Download className="w-3.5 h-3.5" />
                      Download PDF
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={closeDocPreview}
                  aria-label="Close document preview"
                  className="p-1.5 text-slate-500 hover:text-[#0F1F2E] rounded hover:bg-slate-200"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="p-4 sm:p-6 bg-slate-100 print:bg-white print:p-0">
              {resolvedDoc.kind === 'SALES' && activeCompany && (
                <InvoiceTemplate company={activeCompany} invoice={resolvedDoc.doc} />
              )}

              {resolvedDoc.kind === 'PURCHASE' && (
                <div className="print-sheet bg-white text-[12.5px]">
                  <div className="border-2 overflow-hidden" style={{ borderColor: docTheme.primary }}>
                    {/* Centered Header */}
                    <div className="px-5 py-4 text-center border-b" style={{ borderColor: docTheme.primary }}>
                      <div
                        className="inline-block text-[11px] font-bold uppercase tracking-widest pb-0.5 border-b"
                        style={{ color: docTheme.primary, borderColor: docTheme.primary }}
                      >
                        {resolvedDoc.doc.docType.replace(/_/g, ' ')}
                      </div>
                      <div className="mt-2 flex items-center justify-center gap-2.5">
                        {activeCompany?.logoDataUrl && (
                          <img
                            src={activeCompany.logoDataUrl}
                            alt="Company logo"
                            className="h-7 w-auto object-contain"
                          />
                        )}
                        <div className="text-[19px] font-bold uppercase tracking-wide text-[#0F1F2E]">
                          {activeCompany?.legalName}
                        </div>
                      </div>
                      {activeCompany?.address && (
                        <div className="text-[11px] text-slate-600 mt-0.5">{activeCompany.address}</div>
                      )}
                      <div className="text-[10.5px] font-mono text-slate-500 mt-0.5">
                        {[
                          activeCompany?.gstin ? `GSTIN: ${activeCompany.gstin}` : '',
                          activeCompany?.state ? `State: ${activeCompany.state} (${activeCompany.stateCode || '—'})` : '',
                          activeCompany?.phone ? `Ph: ${activeCompany.phone}` : '',
                        ]
                          .filter(Boolean)
                          .join('  |  ')}
                      </div>
                    </div>

                    {/* Supplier & Particulars */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 border-b" style={{ borderColor: docTheme.primary }}>
                      <div className="p-4 sm:border-r border-slate-200 space-y-0.5">
                        <div className="text-[10px] font-bold uppercase tracking-wider mb-1" style={{ color: docTheme.primary }}>
                          Supplier Details
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            closeDocPreview();
                            openPartyDrilldown(resolvedDoc.doc.supplierId || resolvedDoc.doc.supplierName);
                          }}
                          className="text-[14px] font-bold text-[#0B5D6B] hover:underline text-left"
                        >
                          {resolvedDoc.doc.supplierName}
                        </button>
                        <div className="font-mono text-[11px] text-slate-700">
                          GSTIN: {resolvedDoc.doc.supplierGstin || 'Unregistered'}
                        </div>
                        <div className="text-[11.5px] text-slate-600">
                          State: {resolvedDoc.doc.supplierState} ({resolvedDoc.doc.supplierStateCode})
                        </div>
                      </div>
                      <div className="p-4 space-y-1 text-[11.5px]">
                        <div className="text-[10px] font-bold uppercase tracking-wider mb-1" style={{ color: docTheme.primary }}>
                          Voucher Particulars
                        </div>
                        <div className="flex justify-between gap-3">
                          <span className="font-semibold text-slate-600">Invoice No.:</span>
                          <span className="font-mono font-bold text-[#0F1F2E]">{resolvedDoc.doc.invoiceNumber}</span>
                        </div>
                        <div className="flex justify-between gap-3">
                          <span className="font-semibold text-slate-600">Invoice Date:</span>
                          <span className="font-mono">{formatDateDDMMMYYYY(resolvedDoc.doc.invoiceDate)}</span>
                        </div>
                        {resolvedDoc.doc.dueDate && (
                          <div className="flex justify-between gap-3">
                            <span className="font-semibold text-slate-600">Due Date:</span>
                            <span className="font-mono">{formatDateDDMMMYYYY(resolvedDoc.doc.dueDate)}</span>
                          </div>
                        )}
                        <div className="flex justify-between gap-3">
                          <span className="font-semibold text-slate-600">ITC Eligibility:</span>
                          <StatusText status={resolvedDoc.doc.itcEligibility} />
                        </div>
                        <div className="flex justify-between gap-3">
                          <span className="font-semibold text-slate-600">Status:</span>
                          <StatusText status={resolvedDoc.doc.status} />
                        </div>
                        {resolvedDoc.doc.reverseCharge && (
                          <div className="flex justify-between gap-3">
                            <span className="font-semibold text-slate-600">Reverse Charge:</span>
                            <span className="font-semibold text-amber-700">Yes (RCM)</span>
                          </div>
                        )}
                      </div>
                    </div>

                    {resolvedDoc.doc.expenseCategory && (
                      <div
                        className="px-4 py-1.5 border-b border-slate-200 flex items-center justify-between text-[11.5px]"
                        style={{ backgroundColor: docTheme.tint }}
                      >
                        <span className="font-semibold text-slate-600">Expense Category:</span>
                        <span className="font-semibold text-[#0F1F2E]">
                          {resolvedDoc.doc.expenseCategory}
                          {resolvedDoc.doc.isRecurring ? ' (Recurring Monthly)' : ''}
                        </span>
                      </div>
                    )}

                    {/* Line Items Table */}
                    <table className="w-full text-[11.5px] border-collapse">
                      <thead>
                        <tr className="text-white" style={{ backgroundColor: docTheme.primary }}>
                          <th className="px-2 py-2 text-center w-9 font-semibold border-r" style={{ borderColor: docTheme.divider }}>#</th>
                          <th className="px-2.5 py-2 text-left font-semibold border-r" style={{ borderColor: docTheme.divider }}>Description</th>
                          <th className="px-2 py-2 text-center w-20 font-semibold border-r" style={{ borderColor: docTheme.divider }}>HSN/SAC</th>
                          <th className="px-2 py-2 text-right w-20 font-semibold border-r" style={{ borderColor: docTheme.divider }}>Qty</th>
                          <th className="px-2 py-2 text-right w-24 font-semibold border-r" style={{ borderColor: docTheme.divider }}>Rate</th>
                          <th className="px-2 py-2 text-right w-24 font-semibold border-r" style={{ borderColor: docTheme.divider }}>Taxable</th>
                          <th className="px-2 py-2 text-right w-14 font-semibold border-r" style={{ borderColor: docTheme.divider }}>GST%</th>
                          <th className="px-2.5 py-2 text-right w-28 font-semibold">Line Total</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200 border-b" style={{ borderColor: docTheme.primary }}>
                        {resolvedDoc.doc.items.length > 0 ? (
                          resolvedDoc.doc.items.map((it, idx) => (
                            <tr key={it.id || idx}>
                              <td className="px-2 py-2 text-center border-r border-slate-200 text-slate-600">{idx + 1}</td>
                              <td className="px-2.5 py-2 border-r border-slate-200">
                                <button
                                  type="button"
                                  onClick={() => {
                                    closeDocPreview();
                                    openItemDrilldown(it.itemId || it.description);
                                  }}
                                  className="text-[#0B5D6B] hover:underline font-medium text-left"
                                >
                                  {it.description}
                                </button>
                              </td>
                              <td className="px-2 py-2 text-center font-mono border-r border-slate-200">{it.hsnSac || '—'}</td>
                              <td className="px-2 py-2 text-right font-mono border-r border-slate-200 tabular-nums">{it.qty} {it.unit}</td>
                              <td className="px-2 py-2 text-right font-mono border-r border-slate-200 tabular-nums">{curSym}{formatNumberIN(it.rate)}</td>
                              <td className="px-2 py-2 text-right font-mono border-r border-slate-200 tabular-nums">{curSym}{formatNumberIN(it.taxableValue)}</td>
                              <td className="px-2 py-2 text-right font-mono border-r border-slate-200 tabular-nums">{it.gstRate}%</td>
                              <td className="px-2.5 py-2 text-right font-mono font-semibold tabular-nums">{curSym}{formatNumberIN(it.lineTotal)}</td>
                            </tr>
                          ))
                        ) : (
                          <tr>
                            <td className="px-2 py-2.5 text-center border-r border-slate-200 text-slate-600">1</td>
                            <td className="px-2.5 py-2.5 font-medium border-r border-slate-200">
                              {resolvedDoc.doc.expenseCategory || resolvedDoc.doc.docType.replace(/_/g, ' ')} (Summary Entry)
                            </td>
                            <td className="px-2 py-2.5 text-center font-mono border-r border-slate-200">—</td>
                            <td className="px-2 py-2.5 text-right font-mono border-r border-slate-200">1</td>
                            <td className="px-2 py-2.5 text-right font-mono border-r border-slate-200">{curSym}{formatNumberIN(resolvedDoc.doc.totalTaxable)}</td>
                            <td className="px-2 py-2.5 text-right font-mono border-r border-slate-200">{curSym}{formatNumberIN(resolvedDoc.doc.totalTaxable)}</td>
                            <td className="px-2 py-2.5 text-right font-mono border-r border-slate-200">
                              {resolvedDoc.doc.totalTaxable > 0
                                ? `${Math.round((resolvedDoc.doc.totalGst / resolvedDoc.doc.totalTaxable) * 100)}%`
                                : '0%'}
                            </td>
                            <td className="px-2.5 py-2.5 text-right font-mono font-semibold">{curSym}{formatNumberIN(resolvedDoc.doc.totalTaxable + resolvedDoc.doc.totalGst)}</td>
                          </tr>
                        )}
                      </tbody>
                    </table>

                    {/* Words + Totals */}
                    <div className="grid grid-cols-1 sm:grid-cols-12 border-b" style={{ borderColor: docTheme.primary }}>
                      <div className="sm:col-span-7 p-4 sm:border-r border-slate-200 space-y-2">
                        <div>
                          <div className="text-[10px] font-bold uppercase tracking-wider" style={{ color: docTheme.primary }}>
                            Amount in Words
                          </div>
                          <div className="font-bold text-[12px] text-[#0F1F2E] mt-0.5">
                            {numberToIndianWords(resolvedDoc.doc.grandTotal, curCode)}
                          </div>
                        </div>
                        {resolvedDoc.doc.notes && (
                          <div>
                            <div className="text-[10px] font-bold uppercase tracking-wider" style={{ color: docTheme.primary }}>
                              Notes
                            </div>
                            <div className="text-[11.5px] text-slate-700 mt-0.5 whitespace-pre-line">{resolvedDoc.doc.notes}</div>
                          </div>
                        )}
                      </div>
                      <div className="sm:col-span-5 p-4 flex flex-col justify-between gap-2 text-[11.5px]">
                        <div className="space-y-1">
                          <div className="flex justify-between"><span className="text-slate-600">Taxable Value:</span><span className="font-mono">{curSym}{formatNumberIN(resolvedDoc.doc.totalTaxable)}</span></div>
                          {resolvedDoc.doc.isInterState ? (
                            <div className="flex justify-between"><span className="text-slate-600">IGST:</span><span className="font-mono">{curSym}{formatNumberIN(resolvedDoc.doc.totalIgst)}</span></div>
                          ) : (
                            <>
                              <div className="flex justify-between"><span className="text-slate-600">CGST:</span><span className="font-mono">{curSym}{formatNumberIN(resolvedDoc.doc.totalCgst)}</span></div>
                              <div className="flex justify-between"><span className="text-slate-600">SGST / UTGST:</span><span className="font-mono">{curSym}{formatNumberIN(resolvedDoc.doc.totalSgst)}</span></div>
                            </>
                          )}
                          {resolvedDoc.doc.additionalCharges !== 0 && (
                            <div className="flex justify-between"><span className="text-slate-600">Additional Charges:</span><span className="font-mono">{curSym}{formatNumberIN(resolvedDoc.doc.additionalCharges)}</span></div>
                          )}
                          <div className="flex justify-between">
                            <span className="text-slate-600">Round Off:</span>
                            <span className="font-mono">
                              {resolvedDoc.doc.roundOff >= 0 ? '+' : ''}{curSym}{formatNumberIN(Math.abs(resolvedDoc.doc.roundOff))}
                            </span>
                          </div>
                        </div>
                        <div
                          className="flex justify-between items-center px-2.5 py-2 border-t-2 border-b font-bold text-[13px]"
                          style={{ backgroundColor: docTheme.tint, borderColor: docTheme.primary, color: docTheme.primary }}
                        >
                          <span>GRAND TOTAL:</span>
                          <span className="font-mono">{curSym}{formatNumberIN(resolvedDoc.doc.grandTotal)}</span>
                        </div>
                      </div>
                    </div>

                    {/* Signatory Footer */}
                    <div className="grid grid-cols-1 sm:grid-cols-12 min-h-[104px]">
                      <div className="sm:col-span-7 p-4 sm:border-r border-slate-200 text-[11px] text-slate-500">
                        Recorded for accounting &amp; GST Input Tax Credit verification.
                      </div>
                      <div className="sm:col-span-5 p-4 flex flex-col justify-between items-end text-right">
                        <div className="text-[12px] font-bold text-[#0F1F2E]">
                          For {activeCompany?.legalName || 'Company'}
                        </div>
                        <div className="flex flex-col items-end mt-2">
                          {activeCompany?.signatureDataUrl ? (
                            <img
                              src={activeCompany.signatureDataUrl}
                              alt="Authorised Signature"
                              className="h-11 max-w-[160px] object-contain mb-1"
                            />
                          ) : (
                            <div className="h-9 flex items-end text-[11px] italic text-slate-400 mb-1">
                              Authorised Signature
                            </div>
                          )}
                          <div
                            className="border-t pt-1 px-4 text-[11px] font-bold"
                            style={{ borderColor: docTheme.primary, color: docTheme.primary }}
                          >
                            {activeCompany?.signatoryName || 'Authorised Signatory'}
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                  <div className="text-center text-[10.5px] italic text-slate-500 mt-2">
                    This is a computer-generated voucher.
                  </div>
                </div>
              )}

              {resolvedDoc.kind === 'VOUCHER' && (
                <div className="print-sheet bg-white text-[12.5px]">
                  <div className="border-2 overflow-hidden" style={{ borderColor: docTheme.primary }}>
                    {/* Centered Company & Voucher Header */}
                    <div className="px-5 py-4 text-center border-b" style={{ borderColor: docTheme.primary }}>
                      <div
                        className="inline-block text-[11px] font-bold uppercase tracking-widest pb-0.5 border-b"
                        style={{ color: docTheme.primary, borderColor: docTheme.primary }}
                      >
                        {resolvedDoc.doc.voucherType.replace(/_/g, ' ')} VOUCHER
                      </div>
                      <div className="mt-2 flex items-center justify-center gap-2.5">
                        {activeCompany?.logoDataUrl && (
                          <img
                            src={activeCompany.logoDataUrl}
                            alt="Company logo"
                            className="h-7 w-auto object-contain"
                          />
                        )}
                        <div className="text-[19px] font-bold uppercase tracking-wide text-[#0F1F2E]">
                          {activeCompany?.legalName}
                        </div>
                      </div>
                      {activeCompany?.address && (
                        <div className="text-[11px] text-slate-600 mt-0.5">{activeCompany.address}</div>
                      )}
                      <div className="text-[10.5px] font-mono text-slate-500 mt-0.5">
                        {[
                          activeCompany?.gstin ? `GSTIN: ${activeCompany.gstin}` : '',
                          activeCompany?.state ? `State: ${activeCompany.state} (${activeCompany.stateCode || '—'})` : '',
                          activeCompany?.phone ? `Ph: ${activeCompany.phone}` : '',
                        ]
                          .filter(Boolean)
                          .join('  |  ')}
                      </div>
                    </div>

                    {/* Metadata Strip */}
                    <div
                      className="grid grid-cols-1 sm:grid-cols-2 border-b text-[12px]"
                      style={{ backgroundColor: docTheme.tint, borderColor: docTheme.primary }}
                    >
                      <div className="px-4 py-2.5 sm:border-r border-slate-200 space-y-1">
                        <div className="flex gap-2">
                          <span className="font-semibold text-slate-600 w-24 shrink-0">Voucher No.:</span>
                          <strong className="font-mono text-[#0F1F2E]">{resolvedDoc.doc.voucherNumber}</strong>
                        </div>
                        {resolvedDoc.doc.partyName && (
                          <div className="flex gap-2">
                            <span className="font-semibold text-slate-600 w-24 shrink-0">Party:</span>
                            <button
                              type="button"
                              onClick={() => {
                                closeDocPreview();
                                openPartyDrilldown(resolvedDoc.doc.partyId || resolvedDoc.doc.partyName || '');
                              }}
                              className="font-semibold text-[#0B5D6B] hover:underline text-left"
                            >
                              {resolvedDoc.doc.partyName}
                            </button>
                          </div>
                        )}
                      </div>
                      <div className="px-4 py-2.5 space-y-1">
                        <div className="flex justify-between gap-2">
                          <span className="font-semibold text-slate-600">Date:</span>
                          <strong className="font-mono text-[#0F1F2E]">{formatDateDDMMMYYYY(resolvedDoc.doc.voucherDate)}</strong>
                        </div>
                        {resolvedDoc.doc.referenceDocNumber && (
                          <div className="flex justify-between gap-2">
                            <span className="font-semibold text-slate-600">Ref Doc:</span>
                            <button
                              type="button"
                              onClick={() => openDocPreview({ kind: 'AUTO', ref: resolvedDoc.doc.referenceDocNumber || '' })}
                              className="font-mono font-semibold text-[#0B5D6B] hover:underline"
                            >
                              {resolvedDoc.doc.referenceDocNumber}
                            </button>
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Ledger Entries Table */}
                    <table className="w-full text-[12px] border-collapse">
                      <thead>
                        <tr className="text-white" style={{ backgroundColor: docTheme.primary }}>
                          <th className="px-3 py-2.5 text-left font-semibold border-r" style={{ borderColor: docTheme.divider }}>
                            Ledger Account
                          </th>
                          <th className="px-3 py-2.5 text-left font-semibold border-r" style={{ borderColor: docTheme.divider }}>
                            Particulars
                          </th>
                          <th className="px-3 py-2.5 text-right w-32 font-semibold border-r" style={{ borderColor: docTheme.divider }}>
                            Debit ({curSymTrim})
                          </th>
                          <th className="px-3 py-2.5 text-right w-32 font-semibold">
                            Credit ({curSymTrim})
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200 border-b" style={{ borderColor: docTheme.primary }}>
                        {resolvedDoc.doc.lines.map((l, idx) => (
                          <tr key={idx}>
                            <td className="px-3 py-2.5 font-semibold text-[#0F1F2E] border-r border-slate-200">
                              {l.ledgerName}
                            </td>
                            <td className="px-3 py-2.5 text-slate-600 border-r border-slate-200">
                              {l.narration || resolvedDoc.doc.narration}
                            </td>
                            <td className="px-3 py-2.5 text-right font-mono tabular-nums border-r border-slate-200">
                              {l.debit ? formatINR(l.debit) : '—'}
                            </td>
                            <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                              {l.credit ? formatINR(l.credit) : '—'}
                            </td>
                          </tr>
                        ))}
                        <tr
                          className="font-bold border-t-2"
                          style={{ backgroundColor: docTheme.tint, borderColor: docTheme.primary, color: docTheme.primary }}
                        >
                          <td colSpan={2} className="px-3 py-2.5 border-r border-slate-200">TOTAL</td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums border-r border-slate-200">
                            {formatINR(resolvedDoc.doc.totalDebit)}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                            {formatINR(resolvedDoc.doc.totalCredit)}
                          </td>
                        </tr>
                      </tbody>
                    </table>

                    {/* Words, Narration & Saved Signature */}
                    <div className="grid grid-cols-1 sm:grid-cols-12 min-h-[118px]">
                      <div className="sm:col-span-7 p-4 sm:border-r border-slate-200 space-y-2.5 text-[12px]">
                        <div>
                          <div className="text-[10px] font-bold uppercase tracking-wider" style={{ color: docTheme.primary }}>
                            Amount in Words
                          </div>
                          <div className="font-bold text-[#0F1F2E] mt-0.5">
                            {numberToIndianWords(resolvedDoc.doc.totalDebit, curCode)}
                          </div>
                        </div>
                        {resolvedDoc.doc.narration && (
                          <div>
                            <div className="text-[10px] font-bold uppercase tracking-wider" style={{ color: docTheme.primary }}>
                              Narration
                            </div>
                            <div className="text-slate-700 mt-0.5">{resolvedDoc.doc.narration}</div>
                          </div>
                        )}
                      </div>
                      <div className="sm:col-span-5 p-4 flex flex-col justify-between items-end text-right">
                        <div className="text-[12px] font-bold text-[#0F1F2E]">
                          For {activeCompany?.legalName || 'Company'}
                        </div>
                        <div className="flex flex-col items-end mt-2">
                          {activeCompany?.signatureDataUrl ? (
                            <img
                              src={activeCompany.signatureDataUrl}
                              alt="Authorised Signature"
                              className="h-11 max-w-[160px] object-contain mb-1"
                            />
                          ) : (
                            <div className="h-9 flex items-end text-[11px] italic text-slate-400 mb-1">
                              Authorised Signature
                            </div>
                          )}
                          <div
                            className="border-t pt-1 px-4 text-[11px] font-bold"
                            style={{ borderColor: docTheme.primary, color: docTheme.primary }}
                          >
                            {activeCompany?.signatoryName || 'Authorised Signatory'}
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                  <div className="text-center text-[10.5px] italic text-slate-500 mt-2">
                    This is a computer-generated voucher.
                  </div>
                </div>
              )}

              {resolvedDoc.kind === 'MISSING' && (
                <div className="bg-white border border-slate-200 rounded-md p-8 text-center space-y-2">
                  <div className="text-[14px] font-semibold text-[#0F1F2E]">
                    No linked printable document found for "{resolvedDoc.ref}"
                  </div>
                  <p className="text-[12.5px] text-slate-500">
                    This may be a manual stock adjustment reference or an external order number without a separate invoice voucher.
                  </p>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
