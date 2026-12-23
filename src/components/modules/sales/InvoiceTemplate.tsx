import React from 'react';
import type { Company, InvoiceThemeId, SalesInvoice } from '../../../types/erp.ts';
import { resolveInvoiceTheme, SalesDocType } from '../../../types/erp.ts';
import {
  formatDateDDMMMYYYY,
  formatNumberIN,
  getActiveCurrencyCode,
  getActiveCurrencySymbol,
  numberToIndianWords,
} from '../../../lib/format.ts';

const DOC_TITLES: Record<SalesDocType, string> = {
  [SalesDocType.TAX_INVOICE]: 'TAX INVOICE',
  [SalesDocType.BILL_OF_SUPPLY]: 'BILL OF SUPPLY',
  [SalesDocType.CREDIT_NOTE]: 'CREDIT NOTE',
  [SalesDocType.DEBIT_NOTE]: 'DEBIT NOTE',
};

const THEME_CLASSES: Record<
  InvoiceThemeId,
  {
    border: string;
    borderB: string;
    borderT: string;
    headerBg: string;
    headerDivider: string;
    tintBg: string;
    text: string;
  }
> = {
  NAVY: {
    border: 'border-[#16325B]',
    borderB: 'border-b-[#16325B]',
    borderT: 'border-t-[#16325B]',
    headerBg: 'bg-[#16325B]',
    headerDivider: 'border-[#2B4B7A]',
    tintBg: 'bg-[#F2F6FB]',
    text: 'text-[#16325B]',
  },
  EMERALD: {
    border: 'border-[#14532D]',
    borderB: 'border-b-[#14532D]',
    borderT: 'border-t-[#14532D]',
    headerBg: 'bg-[#14532D]',
    headerDivider: 'border-[#1F6F3F]',
    tintBg: 'bg-[#F0F9F3]',
    text: 'text-[#14532D]',
  },
  BURGUNDY: {
    border: 'border-[#6B1D2A]',
    borderB: 'border-b-[#6B1D2A]',
    borderT: 'border-t-[#6B1D2A]',
    headerBg: 'bg-[#6B1D2A]',
    headerDivider: 'border-[#8A2E3D]',
    tintBg: 'bg-[#FBF2F3]',
    text: 'text-[#6B1D2A]',
  },
  TEAL: {
    border: 'border-[#0B5D6B]',
    borderB: 'border-b-[#0B5D6B]',
    borderT: 'border-t-[#0B5D6B]',
    headerBg: 'bg-[#0B5D6B]',
    headerDivider: 'border-[#147586]',
    tintBg: 'bg-[#EFF7F8]',
    text: 'text-[#0B5D6B]',
  },
};

const MIN_TABLE_ROWS = 3;

function fmtQty(q: number): string {
  const n = Number(q || 0);
  if (!Number.isFinite(n)) return '0';
  return Number.isInteger(n) ? String(n) : formatNumberIN(n, 2);
}

export function InvoiceTemplate({
  company,
  invoice,
}: {
  company: Company;
  invoice: Omit<SalesInvoice, 'id' | 'companyId' | 'createdBy' | 'createdAt' | 'updatedAt'>;
}) {
  const isInter = invoice.isInterState;
  const isBos = invoice.docType === SalesDocType.BILL_OF_SUPPLY;
  const theme = resolveInvoiceTheme(company, invoice.docType);
  const tc = THEME_CLASSES[theme.id];
  const curSym = company.currencySymbol || getActiveCurrencySymbol() || '₹';
  const curCode = company.currencyCode || getActiveCurrencyCode() || 'INR';
  const hsnMap = new Map<
    string,
    { hsn: string; rate: number; qty: number; taxable: number; cgst: number; sgst: number; igst: number }
  >();
  invoice.items.forEach((it) => {
    const k = `${it.hsnSac || '—'}_${it.gstRate}`;
    const cur = hsnMap.get(k) || {
      hsn: it.hsnSac || '—',
      rate: it.gstRate,
      qty: 0,
      taxable: 0,
      cgst: 0,
      sgst: 0,
      igst: 0,
    };
    cur.qty += Number(it.qty || 0);
    cur.taxable += it.taxableValue;
    cur.cgst += it.cgst;
    cur.sgst += it.sgst;
    cur.igst += it.igst;
    hsnMap.set(k, cur);
  });

  const hsnList = Array.from(hsnMap.values());
  const hsnTotals = hsnList.reduce(
    (acc, h) => ({
      qty: acc.qty + h.qty,
      taxable: acc.taxable + h.taxable,
      cgst: acc.cgst + h.cgst,
      sgst: acc.sgst + h.sgst,
      igst: acc.igst + h.igst,
    }),
    { qty: 0, taxable: 0, cgst: 0, sgst: 0, igst: 0 }
  );

  const totalQty = invoice.items.reduce((s, it) => s + Number(it.qty || 0), 0);
  const blankItemRows = Math.max(0, MIN_TABLE_ROWS - invoice.items.length);
  const blankHsnRows = Math.max(0, MIN_TABLE_ROWS - hsnList.length);

  const declarationContent =
    invoice.declaration !== undefined && invoice.declaration.trim() !== ''
      ? invoice.declaration
      : company.declarationText ||
        'We declare that this invoice shows the actual price of the goods described and that all particulars are true and correct.';

  const docTitle = DOC_TITLES[invoice.docType] || 'TAX INVOICE';

  return (
    <div className="print-sheet bg-white text-[#0F1F2E] text-[11px] leading-relaxed max-w-[820px] mx-auto font-sans">
      {/* Main Framed Sheet */}
      <div className={`border-[1.5px] ${tc.border}`}>
        {/* 1. TOP STRIP + CENTERED COMPANY HEADER */}
        <div className={`px-5 pt-3 pb-4 border-b-[1.5px] ${tc.borderB} bg-white`}>
          <div className="flex items-center justify-between gap-2 text-[10px] mb-1.5">
            <div className="text-[#0F1F2E]">
              <span className={`font-bold ${tc.text}`}>GSTIN:</span>{' '}
              <span className="font-mono font-semibold">{company.gstin || 'Unregistered'}</span>
            </div>
            <div className={`px-2.5 py-0.5 border ${tc.border} ${tc.text} text-[9px] font-bold tracking-wider uppercase`}>
              Original for Recipient
            </div>
          </div>

          <div className="text-center">
            <div className={`inline-block text-[11px] font-bold tracking-[0.18em] ${tc.text} uppercase border-b ${tc.borderB} pb-0.5 mb-2`}>
              {docTitle}
              {invoice.status === 'CANCELLED' && ' — CANCELLED'}
            </div>

            <div className="flex items-center justify-center gap-3">
              {company.logoDataUrl && (
                <img
                  src={company.logoDataUrl}
                  alt={company.legalName}
                  className="w-12 h-12 object-contain shrink-0"
                />
              )}
              <div className="text-[22px] font-extrabold tracking-wide text-[#0F1F2E] uppercase leading-tight">
                {company.legalName}
              </div>
            </div>

            {company.address && (
              <div className="text-[11px] text-slate-700 mt-1.5 max-w-[620px] mx-auto leading-snug">
                {company.address}
              </div>
            )}

            <div className="text-[10.5px] text-slate-600 mt-1">
              <span className={`font-semibold ${tc.text}`}>State:</span> {company.state} (Code:{' '}
              {company.stateCode})
              {(company.phone || company.email) && (
                <>
                  <span className="mx-2 text-slate-300">|</span>
                  {[company.phone && `Ph: ${company.phone}`, company.email]
                    .filter(Boolean)
                    .join('  ·  ')}
                </>
              )}
            </div>
          </div>
        </div>

        {/* 2. DOCUMENT DETAILS STRIP */}
        <div className={`border-b ${tc.borderB} ${tc.tintBg}`}>
          <div className={`px-5 py-1 border-b border-slate-300 text-center text-[9.5px] font-bold tracking-[0.1em] ${tc.text} uppercase`}>
            Document Details
          </div>
          <div className="grid grid-cols-12">
            <div className="col-span-6 px-5 py-2.5 border-r border-slate-300 space-y-1.5 text-[11px]">
              <div className="flex items-center justify-between gap-3">
                <span className="font-semibold text-slate-600">Document No.:</span>
                <span className="font-mono font-bold text-[#0F1F2E]">
                  {invoice.invoiceNumber || '—'}
                </span>
              </div>
              <div className="flex items-center justify-between gap-3">
                <span className="font-semibold text-slate-600">Invoice Date:</span>
                <span className="font-mono font-medium">
                  {formatDateDDMMMYYYY(invoice.invoiceDate)}
                </span>
              </div>
              {(invoice.docType === SalesDocType.CREDIT_NOTE ||
                invoice.docType === SalesDocType.DEBIT_NOTE) && (
                <div className="flex items-center justify-between gap-3">
                  <span className="font-semibold text-slate-600">Original Invoice No.:</span>
                  <span className="font-mono font-medium">
                    {invoice.originalInvoiceNumber || '—'}
                  </span>
                </div>
              )}
            </div>
            <div className="col-span-6 px-5 py-2.5 space-y-1.5 text-[11px]">
              <div className="flex items-center justify-between gap-3">
                <span className="font-semibold text-slate-600">Place of Supply:</span>
                <span className="font-medium text-right">
                  {invoice.placeOfSupply} ({invoice.placeOfSupplyCode})
                </span>
              </div>
              <div className="flex items-center justify-between gap-3">
                <span className="font-semibold text-slate-600">Reverse Charge:</span>
                <span className="font-medium">{invoice.reverseCharge ? 'Yes' : 'No'}</span>
              </div>
              {(invoice.docType === SalesDocType.CREDIT_NOTE ||
                invoice.docType === SalesDocType.DEBIT_NOTE) && (
                <div className="flex items-center justify-between gap-3">
                  <span className="font-semibold text-slate-600">Original Invoice Date:</span>
                  <span className="font-mono font-medium">
                    {invoice.originalInvoiceDate
                      ? formatDateDDMMMYYYY(invoice.originalInvoiceDate)
                      : '—'}
                  </span>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* 3. BILL TO & SHIP TO */}
        <div className={`grid grid-cols-12 border-b ${tc.borderB}`}>
          <div className="col-span-6 px-5 py-3 border-r border-slate-300 space-y-1">
            <div className={`text-[9.5px] font-bold tracking-[0.1em] ${tc.text} uppercase mb-1`}>
              Billed To (Recipient Details)
            </div>
            <div className="text-[12.5px] font-bold text-[#0F1F2E]">
              {invoice.customerName || '—'}
            </div>
            <div className="text-[10.5px] text-slate-700 leading-snug">
              {invoice.billingAddress || invoice.placeOfSupply}
            </div>
            <div className="text-[10.5px] pt-0.5">
              <span className={`font-semibold ${tc.text}`}>GSTIN:</span>{' '}
              <span className="font-mono">{invoice.customerGstin || 'Unregistered / B2C'}</span>
            </div>
            <div className="text-[10.5px]">
              <span className={`font-semibold ${tc.text}`}>State:</span> {invoice.placeOfSupply}{' '}
              (Code: {invoice.placeOfSupplyCode})
            </div>
          </div>
          <div className="col-span-6 px-5 py-3 space-y-1">
            <div className={`text-[9.5px] font-bold tracking-[0.1em] ${tc.text} uppercase mb-1`}>
              Shipped To (Consignee Details)
            </div>
            <div className="text-[12.5px] font-bold text-[#0F1F2E]">
              {invoice.customerName || '—'}
            </div>
            <div className="text-[10.5px] text-slate-700 leading-snug">
              {invoice.shippingAddress || invoice.billingAddress || invoice.placeOfSupply}
            </div>
            <div className="text-[10.5px] pt-0.5">
              <span className={`font-semibold ${tc.text}`}>GSTIN:</span>{' '}
              <span className="font-mono">{invoice.customerGstin || 'Unregistered / B2C'}</span>
            </div>
            <div className="text-[10.5px]">
              <span className={`font-semibold ${tc.text}`}>State:</span> {invoice.placeOfSupply}{' '}
              (Code: {invoice.placeOfSupplyCode})
            </div>
          </div>
        </div>

        {/* 4. LINE ITEMS TABLE (NO DISCOUNT COLUMN, MIN 3 ROWS, NO GST COLS FOR BOS) */}
        <table className="w-full border-collapse text-[10.5px]">
          <thead>
            <tr className={`${tc.headerBg} text-white`}>
              <th className={`border-r ${tc.headerDivider} px-2 py-2.5 text-center w-9 font-semibold`}>
                S.No
              </th>
              <th className={`border-r ${tc.headerDivider} px-2.5 py-2.5 text-left font-semibold`}>
                Description of Goods / Services
              </th>
              <th className={`border-r ${tc.headerDivider} px-2 py-2.5 text-center w-[70px] font-semibold`}>
                HSN/SAC
              </th>
              <th className={`border-r ${tc.headerDivider} px-2 py-2.5 text-right w-14 font-semibold`}>
                Qty
              </th>
              <th className={`border-r ${tc.headerDivider} px-1.5 py-2.5 text-center w-12 font-semibold`}>
                Unit
              </th>
              <th className={`border-r ${tc.headerDivider} px-2 py-2.5 text-right w-[70px] font-semibold`}>
                Rate
              </th>
              {!isBos && (
                <>
                  <th className={`border-r ${tc.headerDivider} px-2 py-2.5 text-right w-[82px] font-semibold`}>
                    Taxable
                  </th>
                  <th className={`border-r ${tc.headerDivider} px-1.5 py-2.5 text-right w-12 font-semibold`}>
                    GST%
                  </th>
                  {isInter ? (
                    <th className={`border-r ${tc.headerDivider} px-2 py-2.5 text-right w-[72px] font-semibold`}>
                      IGST
                    </th>
                  ) : (
                    <>
                      <th className={`border-r ${tc.headerDivider} px-2 py-2.5 text-right w-[68px] font-semibold`}>
                        CGST
                      </th>
                      <th className={`border-r ${tc.headerDivider} px-2 py-2.5 text-right w-[68px] font-semibold`}>
                        SGST
                      </th>
                    </>
                  )}
                </>
              )}
              <th className="px-2.5 py-2.5 text-right w-[90px] font-semibold">
                {isBos ? 'Amount' : 'Total'}
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            {invoice.items.map((it, idx) => (
              <tr key={it.id || idx} className="align-middle">
                <td className="border-r border-slate-200 px-2 py-2.5 text-center text-slate-600">
                  {idx + 1}
                </td>
                <td className="border-r border-slate-200 px-2.5 py-2.5 font-medium text-[#0F1F2E]">
                  {it.description || '—'}
                </td>
                <td className="border-r border-slate-200 px-2 py-2.5 text-center font-mono text-slate-700">
                  {it.hsnSac}
                </td>
                <td className="border-r border-slate-200 px-2 py-2.5 text-right font-mono tabular-nums">
                  {fmtQty(it.qty)}
                </td>
                <td className="border-r border-slate-200 px-1.5 py-2.5 text-center text-slate-700">
                  {it.unit}
                </td>
                <td className="border-r border-slate-200 px-2 py-2.5 text-right font-mono tabular-nums">
                  {formatNumberIN(it.rate)}
                </td>
                {!isBos && (
                  <>
                    <td className="border-r border-slate-200 px-2 py-2.5 text-right font-mono tabular-nums">
                      {formatNumberIN(it.taxableValue)}
                    </td>
                    <td className="border-r border-slate-200 px-1.5 py-2.5 text-right font-mono tabular-nums">
                      {it.gstRate}%
                    </td>
                    {isInter ? (
                      <td className="border-r border-slate-200 px-2 py-2.5 text-right font-mono tabular-nums">
                        {formatNumberIN(it.igst)}
                      </td>
                    ) : (
                      <>
                        <td className="border-r border-slate-200 px-2 py-2.5 text-right font-mono tabular-nums">
                          {formatNumberIN(it.cgst)}
                        </td>
                        <td className="border-r border-slate-200 px-2 py-2.5 text-right font-mono tabular-nums">
                          {formatNumberIN(it.sgst)}
                        </td>
                      </>
                    )}
                  </>
                )}
                <td className="px-2.5 py-2.5 text-right font-mono font-semibold tabular-nums text-[#0F1F2E]">
                  {formatNumberIN(isBos ? it.taxableValue : it.lineTotal)}
                </td>
              </tr>
            ))}
            {Array.from({ length: blankItemRows }).map((_, idx) => (
              <tr key={`blank-item-${idx}`} className="h-9">
                <td className="border-r border-slate-200">&nbsp;</td>
                <td className="border-r border-slate-200">&nbsp;</td>
                <td className="border-r border-slate-200">&nbsp;</td>
                <td className="border-r border-slate-200">&nbsp;</td>
                <td className="border-r border-slate-200">&nbsp;</td>
                <td className="border-r border-slate-200">&nbsp;</td>
                {!isBos && (
                  <>
                    <td className="border-r border-slate-200">&nbsp;</td>
                    <td className="border-r border-slate-200">&nbsp;</td>
                    {isInter ? (
                      <td className="border-r border-slate-200">&nbsp;</td>
                    ) : (
                      <>
                        <td className="border-r border-slate-200">&nbsp;</td>
                        <td className="border-r border-slate-200">&nbsp;</td>
                      </>
                    )}
                  </>
                )}
                <td>&nbsp;</td>
              </tr>
            ))}
            {/* Subtotal row */}
            <tr className={`${tc.tintBg} border-t border-b ${tc.border} font-semibold ${tc.text}`}>
              <td colSpan={3} className="border-r border-slate-300 px-2.5 py-2 text-right uppercase text-[9.5px] tracking-wider">
                {isBos ? 'Total Quantity & Subtotal' : 'Total Quantity & Subtotals'}
              </td>
              <td className="border-r border-slate-300 px-2 py-2 text-right font-mono tabular-nums">
                {fmtQty(totalQty)}
              </td>
              <td colSpan={2} className="border-r border-slate-300" />
              {!isBos && (
                <>
                  <td className="border-r border-slate-300 px-2 py-2 text-right font-mono tabular-nums">
                    {formatNumberIN(invoice.totalTaxable)}
                  </td>
                  <td className="border-r border-slate-300" />
                  {isInter ? (
                    <td className="border-r border-slate-300 px-2 py-2 text-right font-mono tabular-nums">
                      {formatNumberIN(invoice.totalIgst)}
                    </td>
                  ) : (
                    <>
                      <td className="border-r border-slate-300 px-2 py-2 text-right font-mono tabular-nums">
                        {formatNumberIN(invoice.totalCgst)}
                      </td>
                      <td className="border-r border-slate-300 px-2 py-2 text-right font-mono tabular-nums">
                        {formatNumberIN(invoice.totalSgst)}
                      </td>
                    </>
                  )}
                </>
              )}
              <td className="px-2.5 py-2 text-right font-mono tabular-nums">
                {formatNumberIN(isBos ? invoice.totalTaxable : invoice.totalTaxable + invoice.totalGst)}
              </td>
            </tr>
          </tbody>
        </table>

        {/* 5. AMOUNT IN WORDS + BANK DETAILS CARD | TOTALS */}
        <div className={`grid grid-cols-12 border-b ${tc.borderB}`}>
          <div className="col-span-7 px-5 py-3.5 border-r border-slate-300 flex flex-col justify-between gap-3">
            <div>
              <div className={`text-[9.5px] font-bold tracking-[0.08em] ${tc.text} uppercase`}>
                Total Invoice Amount in Words
              </div>
              <div className="text-[11.5px] font-bold text-[#0F1F2E] mt-1">
                {numberToIndianWords(invoice.grandTotal, curCode)}
              </div>
            </div>

            <div className={`${tc.tintBg} border border-slate-300 px-3.5 py-2.5 text-[10px] space-y-0.5`}>
              <div className={`text-[9.5px] font-bold tracking-[0.08em] ${tc.text} uppercase mb-1`}>
                Bank Details for Remittance
              </div>
              <div>
                <span className="font-semibold">Bank:</span> {company.bankName || '—'}
                {company.bankBranch && (
                  <>
                    <span className="mx-1.5 text-slate-300">|</span>
                    <span className="font-semibold">Branch:</span> {company.bankBranch}
                  </>
                )}
              </div>
              <div>
                <span className="font-semibold">A/c Name:</span> {company.legalName}
              </div>
              <div>
                <span className="font-semibold">A/c No.:</span>{' '}
                <span className="font-mono font-medium">{company.bankAccountNo || '—'}</span>
                <span className="mx-1.5 text-slate-300">|</span>
                <span className="font-semibold">IFSC:</span>{' '}
                <span className="font-mono font-medium">{company.bankIfsc || '—'}</span>
              </div>
            </div>
          </div>

          <div className="col-span-5 px-5 py-3.5 flex flex-col justify-between">
            <div className="space-y-2 text-[11px]">
              <div className="flex justify-between">
                <span className="text-slate-600">{isBos ? 'Subtotal:' : 'Total Taxable Value:'}</span>
                <span className="font-mono tabular-nums font-medium">
                  {curSym}{formatNumberIN(invoice.totalTaxable)}
                </span>
              </div>
              {!isBos && (
                isInter ? (
                  <div className="flex justify-between">
                    <span className="text-slate-600">Add: IGST:</span>
                    <span className="font-mono tabular-nums font-medium">
                      {curSym}{formatNumberIN(invoice.totalIgst)}
                    </span>
                  </div>
                ) : (
                  <>
                    <div className="flex justify-between">
                      <span className="text-slate-600">Add: CGST:</span>
                      <span className="font-mono tabular-nums font-medium">
                        {curSym}{formatNumberIN(invoice.totalCgst)}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-600">Add: SGST / UTGST:</span>
                      <span className="font-mono tabular-nums font-medium">
                        {curSym}{formatNumberIN(invoice.totalSgst)}
                      </span>
                    </div>
                  </>
                )
              )}
              {invoice.additionalCharges !== 0 && (
                <div className="flex justify-between">
                  <span className="text-slate-600">
                    Add: {invoice.additionalChargesLabel || 'Additional Charges'}:
                  </span>
                  <span className="font-mono tabular-nums font-medium">
                    {curSym}{formatNumberIN(invoice.additionalCharges)}
                  </span>
                </div>
              )}
              <div className="flex justify-between">
                <span className="text-slate-600">Round Off:</span>
                <span className="font-mono tabular-nums">
                  {invoice.roundOff >= 0 ? '+' : ''}
                  {formatNumberIN(invoice.roundOff)}
                </span>
              </div>
            </div>

            <div className={`mt-3 pt-2.5 pb-2 px-3 ${tc.tintBg} border-t-2 border-b ${tc.border} flex justify-between items-baseline`}>
              <span className={`text-[12px] font-bold tracking-wide ${tc.text} uppercase`}>
                Grand Total:
              </span>
              <span className="text-[14.5px] font-extrabold font-mono tabular-nums text-[#0F1F2E]">
                {curSym}{formatNumberIN(invoice.grandTotal)}
              </span>
            </div>
          </div>
        </div>

        {/* 6. HSN / SAC GST SUMMARY TABLE (HIDDEN FOR BILL OF SUPPLY) */}
        {!isBos && (
          <table className={`w-full border-collapse text-[10px] border-b ${tc.borderB}`}>
            <thead>
              <tr className={`${tc.headerBg} text-white`}>
                <th className={`border-r ${tc.headerDivider} px-3 py-2 text-left font-semibold`}>
                  HSN / SAC
                </th>
                <th className={`border-r ${tc.headerDivider} px-2.5 py-2 text-right font-semibold w-16`}>
                  Qty
                </th>
                <th className={`border-r ${tc.headerDivider} px-2.5 py-2 text-right font-semibold w-28`}>
                  Taxable Value
                </th>
                <th className={`border-r ${tc.headerDivider} px-2.5 py-2 text-right font-semibold w-20`}>
                  GST Rate
                </th>
                <th className={`border-r ${tc.headerDivider} px-2.5 py-2 text-right font-semibold w-24`}>
                  CGST
                </th>
                <th className={`border-r ${tc.headerDivider} px-2.5 py-2 text-right font-semibold w-24`}>
                  SGST
                </th>
                <th className={`border-r ${tc.headerDivider} px-2.5 py-2 text-right font-semibold w-24`}>
                  IGST
                </th>
                <th className="px-3 py-2 text-right font-semibold w-28">Total Tax</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {hsnList.map((h) => (
                <tr key={`${h.hsn}_${h.rate}`}>
                  <td className="border-r border-slate-200 px-3 py-2 font-mono font-medium">
                    {h.hsn}
                  </td>
                  <td className="border-r border-slate-200 px-2.5 py-2 text-right font-mono tabular-nums">
                    {fmtQty(h.qty)}
                  </td>
                  <td className="border-r border-slate-200 px-2.5 py-2 text-right font-mono tabular-nums">
                    {formatNumberIN(h.taxable)}
                  </td>
                  <td className="border-r border-slate-200 px-2.5 py-2 text-right font-mono tabular-nums">
                    {h.rate}%
                  </td>
                  <td className="border-r border-slate-200 px-2.5 py-2 text-right font-mono tabular-nums">
                    {formatNumberIN(h.cgst)}
                  </td>
                  <td className="border-r border-slate-200 px-2.5 py-2 text-right font-mono tabular-nums">
                    {formatNumberIN(h.sgst)}
                  </td>
                  <td className="border-r border-slate-200 px-2.5 py-2 text-right font-mono tabular-nums">
                    {formatNumberIN(h.igst)}
                  </td>
                  <td className="px-3 py-2 text-right font-mono font-medium tabular-nums">
                    {formatNumberIN(h.cgst + h.sgst + h.igst)}
                  </td>
                </tr>
              ))}
              {Array.from({ length: blankHsnRows }).map((_, idx) => (
                <tr key={`blank-hsn-${idx}`} className="h-7">
                  <td className="border-r border-slate-200">&nbsp;</td>
                  <td className="border-r border-slate-200">&nbsp;</td>
                  <td className="border-r border-slate-200">&nbsp;</td>
                  <td className="border-r border-slate-200">&nbsp;</td>
                  <td className="border-r border-slate-200">&nbsp;</td>
                  <td className="border-r border-slate-200">&nbsp;</td>
                  <td className="border-r border-slate-200">&nbsp;</td>
                  <td>&nbsp;</td>
                </tr>
              ))}
              <tr className={`${tc.tintBg} border-t border-slate-300 font-bold ${tc.text}`}>
                <td className="border-r border-slate-300 px-3 py-2">Total</td>
                <td className="border-r border-slate-300 px-2.5 py-2 text-right font-mono tabular-nums">
                  {fmtQty(hsnTotals.qty)}
                </td>
                <td className="border-r border-slate-300 px-2.5 py-2 text-right font-mono tabular-nums">
                  {formatNumberIN(hsnTotals.taxable)}
                </td>
                <td className="border-r border-slate-300 px-2.5 py-2" />
                <td className="border-r border-slate-300 px-2.5 py-2 text-right font-mono tabular-nums">
                  {formatNumberIN(hsnTotals.cgst)}
                </td>
                <td className="border-r border-slate-300 px-2.5 py-2 text-right font-mono tabular-nums">
                  {formatNumberIN(hsnTotals.sgst)}
                </td>
                <td className="border-r border-slate-300 px-2.5 py-2 text-right font-mono tabular-nums">
                  {formatNumberIN(hsnTotals.igst)}
                </td>
                <td className="px-3 py-2 text-right font-mono tabular-nums">
                  {formatNumberIN(hsnTotals.cgst + hsnTotals.sgst + hsnTotals.igst)}
                </td>
              </tr>
            </tbody>
          </table>
        )}

        {/* 7. DECLARATION, TERMS & NOTES + AUTHORISED SIGNATORY */}
        <div className="grid grid-cols-12">
          <div className="col-span-7 px-5 py-3.5 border-r border-slate-300 space-y-2.5 text-[10px]">
            <div>
              <div className={`text-[9.5px] font-bold tracking-[0.08em] ${tc.text} uppercase mb-1`}>
                Declaration
              </div>
              <p className="text-slate-700 leading-snug whitespace-pre-line">
                {declarationContent}
              </p>
            </div>
            {invoice.notes && (
              <div>
                <div className={`text-[9.5px] font-bold tracking-[0.08em] ${tc.text} uppercase mb-0.5`}>
                  Terms &amp; Conditions
                </div>
                <p className="text-slate-700 leading-snug whitespace-pre-line">{invoice.notes}</p>
              </div>
            )}
          </div>
          <div className="col-span-5 px-5 py-3.5 flex flex-col justify-between items-end text-right min-h-[126px]">
            <div className="font-bold text-[11px] text-[#0F1F2E]">For {company.legalName}</div>
            <div className="my-2 h-14 flex items-center justify-end">
              {company.signatureDataUrl ? (
                <img
                  src={company.signatureDataUrl}
                  alt="Authorised Signature"
                  className="max-h-14 object-contain"
                />
              ) : (
                <span className="text-[10px] text-slate-400 italic">Authorised Signature</span>
              )}
            </div>
            <div className={`text-[10.5px] font-bold ${tc.text} border-t ${tc.borderT} pt-1 px-4 min-w-[140px]`}>
              {company.signatoryName || 'Authorised Signatory'}
            </div>
          </div>
        </div>
      </div>

      {/* Computer-Generated Footer */}
      <div className="text-center pt-2 text-[9.5px] italic text-slate-500">
        This is a computer-generated invoice.
      </div>
    </div>
  );
}
