import React from 'react';
import { Copy, Download, Pencil, Printer, X } from 'lucide-react';
import { DocStatus, PurchaseDocType, resolveInvoiceTheme, type Company, type PurchaseRecord } from '../../../types/erp.ts';
import { exportPurchaseToPdf } from '../../../lib/exportUtils.ts';
import {
  formatDateDDMMMYYYY,
  formatNumberIN,
  getActiveCurrencyCode,
  getActiveCurrencySymbol,
  numberToIndianWords,
} from '../../../lib/format.ts';
import { btnPrimary, btnSecondary, StatusText } from '../../ui/ErpPrimitives.tsx';

interface PurchaseDetailModalProps {
  purchase: PurchaseRecord | null;
  company: Company | null;
  canEdit: boolean;
  onClose: () => void;
  onEdit: (p: PurchaseRecord) => void;
  onDuplicate: (p: PurchaseRecord) => void;
  onRaiseDebitNote: (p: PurchaseRecord) => void;
}

const DOC_LABELS: Record<PurchaseDocType, string> = {
  [PurchaseDocType.PURCHASE_INVOICE]: 'Purchase Invoice',
  [PurchaseDocType.EXPENSE_BILL]: 'Expense Bill',
  [PurchaseDocType.DEBIT_NOTE]: 'Debit Note',
  [PurchaseDocType.PURCHASE_RETURN]: 'Purchase Return',
};

export function PurchaseDetailModal({
  purchase,
  company,
  canEdit,
  onClose,
  onEdit,
  onDuplicate,
  onRaiseDebitNote,
}: PurchaseDetailModalProps) {
  if (!purchase) return null;

  const docTheme = resolveInvoiceTheme(company, 'TAX_INVOICE');
  const curSym = company?.currencySymbol || getActiveCurrencySymbol() || '₹';
  const curCode = company?.currencyCode || getActiveCurrencyCode() || 'INR';

  const handleDownloadPdf = async () => {
    await exportPurchaseToPdf(purchase, company);
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4 overflow-y-auto">
      <div className="bg-white border border-slate-200 rounded-lg shadow-xl w-full max-w-4xl max-h-[92vh] flex flex-col overflow-hidden">
        {/* Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 border-b border-slate-200 bg-slate-50 no-print">
          <div className="flex items-center gap-2.5">
            <h3 className="text-[14px] font-semibold text-[#0F1F2E]">
              {DOC_LABELS[purchase.docType]} — <span className="font-mono">{purchase.invoiceNumber}</span>
            </h3>
            <StatusText status={purchase.status} />
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {canEdit && purchase.status !== DocStatus.CANCELLED && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onEdit(purchase);
                }}
                className={btnPrimary}
              >
                <Pencil className="w-3.5 h-3.5" />
                Edit
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                onClose();
                onDuplicate(purchase);
              }}
              className={btnSecondary}
            >
              <Copy className="w-3.5 h-3.5" />
              Duplicate
            </button>
            {purchase.docType === PurchaseDocType.PURCHASE_INVOICE &&
              purchase.status !== DocStatus.CANCELLED &&
              purchase.status !== DocStatus.DRAFT && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onRaiseDebitNote(purchase);
                  }}
                  className={btnSecondary}
                >
                  Raise DN
                </button>
              )}
            <button type="button" onClick={() => void handleDownloadPdf()} className={btnSecondary}>
              <Download className="w-3.5 h-3.5" />
              PDF
            </button>
            <button type="button" onClick={() => window.print()} className={btnSecondary}>
              <Printer className="w-3.5 h-3.5" />
              Print
            </button>
            <button type="button" onClick={onClose} className="p-1.5 text-slate-500 hover:text-slate-800" aria-label="Close">
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="p-6 overflow-y-auto bg-slate-100 print:bg-white print:p-0">
          <div className="print-sheet bg-white text-[12.5px]">
            <div className="border-2 overflow-hidden" style={{ borderColor: docTheme.primary }}>
              {/* Centered Company Header */}
              <div className="px-5 py-4 text-center border-b" style={{ borderColor: docTheme.primary }}>
                <div
                  className="inline-block text-[11px] font-bold uppercase tracking-widest pb-0.5 border-b"
                  style={{ color: docTheme.primary, borderColor: docTheme.primary }}
                >
                  {DOC_LABELS[purchase.docType].toUpperCase()}
                </div>
                <div className="mt-2 flex items-center justify-center gap-2.5">
                  {company?.logoDataUrl && (
                    <img src={company.logoDataUrl} alt="Company logo" className="h-7 w-auto object-contain" />
                  )}
                  <div className="text-[19px] font-bold uppercase tracking-wide text-[#0F1F2E]">
                    {company?.legalName}
                  </div>
                </div>
                {company?.address && <div className="text-[11px] text-slate-600 mt-0.5">{company.address}</div>}
                <div className="text-[10.5px] font-mono text-slate-500 mt-0.5">
                  {[
                    company?.gstin ? `GSTIN: ${company.gstin}` : '',
                    company?.state ? `State: ${company.state} (${company.stateCode || '—'})` : '',
                    company?.phone ? `Ph: ${company.phone}` : '',
                  ]
                    .filter(Boolean)
                    .join('  |  ')}
                </div>
              </div>

              {/* Supplier & Voucher Particulars */}
              <div className="grid grid-cols-1 sm:grid-cols-2 border-b" style={{ borderColor: docTheme.primary }}>
                <div className="p-4 sm:border-r border-slate-200 space-y-0.5">
                  <div className="text-[10px] font-bold uppercase tracking-wider mb-1" style={{ color: docTheme.primary }}>
                    Supplier Details
                  </div>
                  <div className="text-[14.5px] font-bold text-[#0F1F2E]">{purchase.supplierName}</div>
                  <div className="font-mono text-[11.5px] text-slate-700">
                    GSTIN: {purchase.supplierGstin || 'Unregistered'}
                  </div>
                  <div className="text-[11.5px] text-slate-600">
                    State: {purchase.supplierState} ({purchase.supplierStateCode})
                  </div>
                </div>
                <div className="p-4 space-y-1 text-[11.5px]">
                  <div className="text-[10px] font-bold uppercase tracking-wider mb-1" style={{ color: docTheme.primary }}>
                    Voucher Particulars
                  </div>
                  <div className="flex justify-between gap-3">
                    <span className="font-semibold text-slate-600">Invoice No.:</span>
                    <strong className="font-mono text-[#0F1F2E]">{purchase.invoiceNumber}</strong>
                  </div>
                  <div className="flex justify-between gap-3">
                    <span className="font-semibold text-slate-600">Invoice Date:</span>
                    <span className="font-mono">{formatDateDDMMMYYYY(purchase.invoiceDate)}</span>
                  </div>
                  {purchase.dueDate && (
                    <div className="flex justify-between gap-3">
                      <span className="font-semibold text-slate-600">Due Date:</span>
                      <span className="font-mono">{formatDateDDMMMYYYY(purchase.dueDate)}</span>
                    </div>
                  )}
                  <div className="flex justify-between gap-3">
                    <span className="font-semibold text-slate-600">ITC Eligibility:</span>
                    <StatusText status={purchase.itcEligibility} />
                  </div>
                  <div className="flex justify-between gap-3">
                    <span className="font-semibold text-slate-600">Status:</span>
                    <StatusText status={purchase.status} />
                  </div>
                  {purchase.reverseCharge && (
                    <div className="flex justify-between gap-3">
                      <span className="font-semibold text-slate-600">Reverse Charge:</span>
                      <span className="font-semibold text-amber-700">Yes (RCM)</span>
                    </div>
                  )}
                </div>
              </div>

              {purchase.expenseCategory && (
                <div
                  className="px-4 py-1.5 border-b border-slate-200 flex items-center justify-between text-[11.5px]"
                  style={{ backgroundColor: docTheme.tint }}
                >
                  <span className="font-semibold text-slate-600">Expense Category:</span>
                  <span className="font-semibold text-[#0F1F2E]">
                    {purchase.expenseCategory}
                    {purchase.isRecurring ? ' (Recurring Monthly)' : ''}
                  </span>
                </div>
              )}

              {/* Items table or summary row */}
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
                  {purchase.items.length > 0 ? (
                    purchase.items.map((it, idx) => (
                      <tr key={it.id || idx}>
                        <td className="px-2 py-2 text-center border-r border-slate-200 text-slate-600">{idx + 1}</td>
                        <td className="px-2.5 py-2 font-medium border-r border-slate-200 text-[#0F1F2E]">{it.description || '—'}</td>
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
                      <td className="px-2.5 py-2.5 font-medium border-r border-slate-200 text-[#0F1F2E]">
                        {purchase.expenseCategory || DOC_LABELS[purchase.docType]} (Summary Entry)
                      </td>
                      <td className="px-2 py-2.5 text-center font-mono border-r border-slate-200">—</td>
                      <td className="px-2 py-2.5 text-right font-mono border-r border-slate-200">1</td>
                      <td className="px-2 py-2.5 text-right font-mono border-r border-slate-200 tabular-nums">{curSym}{formatNumberIN(purchase.totalTaxable)}</td>
                      <td className="px-2 py-2.5 text-right font-mono border-r border-slate-200 tabular-nums">{curSym}{formatNumberIN(purchase.totalTaxable)}</td>
                      <td className="px-2 py-2.5 text-right font-mono border-r border-slate-200 tabular-nums">
                        {purchase.totalTaxable > 0 ? `${Math.round((purchase.totalGst / purchase.totalTaxable) * 100)}%` : '0%'}
                      </td>
                      <td className="px-2.5 py-2.5 text-right font-mono font-semibold tabular-nums">{curSym}{formatNumberIN(purchase.totalTaxable + purchase.totalGst)}</td>
                    </tr>
                  )}
                </tbody>
              </table>

              {/* Totals */}
              <div className="grid grid-cols-1 sm:grid-cols-12 border-b" style={{ borderColor: docTheme.primary }}>
                <div className="sm:col-span-7 p-4 sm:border-r border-slate-200 space-y-2">
                  <div>
                    <div className="text-[10px] font-bold uppercase tracking-wider" style={{ color: docTheme.primary }}>Amount in Words</div>
                    <div className="font-bold text-[12px] text-[#0F1F2E] mt-0.5">{numberToIndianWords(purchase.grandTotal, curCode)}</div>
                  </div>
                  {purchase.notes && (
                    <div>
                      <div className="text-[10px] font-bold uppercase tracking-wider" style={{ color: docTheme.primary }}>Notes</div>
                      <div className="text-[11.5px] text-slate-700 mt-0.5 whitespace-pre-line">{purchase.notes}</div>
                    </div>
                  )}
                </div>
                <div className="sm:col-span-5 p-4 flex flex-col justify-between gap-2 text-[11.5px]">
                  <div className="space-y-1">
                    <div className="flex justify-between">
                      <span className="text-slate-600">Taxable Value:</span>
                      <span className="font-mono tabular-nums">{curSym}{formatNumberIN(purchase.totalTaxable)}</span>
                    </div>
                    {purchase.isInterState ? (
                      <div className="flex justify-between">
                        <span className="text-slate-600">IGST:</span>
                        <span className="font-mono tabular-nums">{curSym}{formatNumberIN(purchase.totalIgst)}</span>
                      </div>
                    ) : (
                      <>
                        <div className="flex justify-between">
                          <span className="text-slate-600">CGST:</span>
                          <span className="font-mono tabular-nums">{curSym}{formatNumberIN(purchase.totalCgst)}</span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-slate-600">SGST / UTGST:</span>
                          <span className="font-mono tabular-nums">{curSym}{formatNumberIN(purchase.totalSgst)}</span>
                        </div>
                      </>
                    )}
                    {purchase.additionalCharges !== 0 && (
                      <div className="flex justify-between">
                        <span className="text-slate-600">Additional Charges:</span>
                        <span className="font-mono tabular-nums">{curSym}{formatNumberIN(purchase.additionalCharges)}</span>
                      </div>
                    )}
                    <div className="flex justify-between">
                      <span className="text-slate-600">Round Off:</span>
                      <span className="font-mono tabular-nums">
                        {purchase.roundOff >= 0 ? '+' : ''}{curSym}{formatNumberIN(Math.abs(purchase.roundOff))}
                      </span>
                    </div>
                  </div>
                  <div
                    className="flex justify-between items-center px-2.5 py-2 border-t-2 border-b font-bold text-[13px]"
                    style={{ backgroundColor: docTheme.tint, borderColor: docTheme.primary, color: docTheme.primary }}
                  >
                    <span>GRAND TOTAL:</span>
                    <span className="font-mono tabular-nums">{curSym}{formatNumberIN(purchase.grandTotal)}</span>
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
                    For {company?.legalName || 'Company'}
                  </div>
                  <div className="flex flex-col items-end mt-2">
                    {company?.signatureDataUrl ? (
                      <img
                        src={company.signatureDataUrl}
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
                      {company?.signatoryName || 'Authorised Signatory'}
                    </div>
                  </div>
                </div>
              </div>
            </div>
            <div className="text-center text-[10.5px] italic text-slate-500 mt-2">
              This is a computer-generated voucher.
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
