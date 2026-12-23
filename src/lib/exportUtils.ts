import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import * as XLSX from 'xlsx';
import type { Company, PurchaseRecord, SalesInvoice, Voucher } from '../types/erp.ts';
import { PurchaseDocType, resolveInvoiceTheme } from '../types/erp.ts';
import {
  formatDateDDMMMYYYY,
  formatNumberIN,
  getActiveCurrencyCode,
  getActiveCurrencySymbol,
  numberToIndianWords,
  sanitizePdfFilename,
} from './format.ts';

const PDF_FONT = 'DejaVuSans';

interface LoadedFontPair {
  regularB64: string;
  boldB64: string;
}

let _cachedPdfFonts: Promise<LoadedFontPair | null> | null = null;

function arrayBufferToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  const chunkSize = 0x8000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const sub = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    parts.push(String.fromCharCode(...sub));
  }
  return btoa(parts.join(''));
}

function loadUnicodeFonts(): Promise<LoadedFontPair | null> {
  if (_cachedPdfFonts) return _cachedPdfFonts;
  _cachedPdfFonts = (async () => {
    try {
      const [regRes, boldRes] = await Promise.all([
        fetch(`${import.meta.env.BASE_URL}fonts/DejaVuSans.ttf`),
        fetch(`${import.meta.env.BASE_URL}fonts/DejaVuSans-Bold.ttf`),
      ]);
      if (!regRes.ok || !boldRes.ok) return null;
      const [regBuf, boldBuf] = await Promise.all([regRes.arrayBuffer(), boldRes.arrayBuffer()]);
      return {
        regularB64: arrayBufferToBase64(regBuf),
        boldB64: arrayBufferToBase64(boldBuf),
      };
    } catch {
      return null;
    }
  })();
  return _cachedPdfFonts;
}

function registerUnicodeFont(pdf: jsPDF, fonts: LoadedFontPair | null): string {
  if (!fonts) return 'helvetica';
  pdf.addFileToVFS('DejaVuSans.ttf', fonts.regularB64);
  pdf.addFileToVFS('DejaVuSans-Bold.ttf', fonts.boldB64);
  pdf.addFont('DejaVuSans.ttf', PDF_FONT, 'normal');
  pdf.addFont('DejaVuSans-Bold.ttf', PDF_FONT, 'bold');
  pdf.addFont('DejaVuSans.ttf', PDF_FONT, 'italic');
  pdf.addFont('DejaVuSans-Bold.ttf', PDF_FONT, 'bolditalic');
  pdf.setFont(PDF_FONT, 'normal');
  return PDF_FONT;
}

function getPdfCurrency(company: Company | null): { symbol: string; code: string } {
  const symbol = company?.currencySymbol || getActiveCurrencySymbol() || '₹';
  const code = (company?.currencyCode || getActiveCurrencyCode() || 'INR').trim().toUpperCase();
  return { symbol, code };
}

function normalizeCellText(val: unknown, symbol: string): string {
  const s = String(val ?? '');
  if (symbol !== '₹' && s.includes('₹')) return s.replaceAll('₹', symbol);
  return s;
}

export interface TableExportColumn {
  header: string;
  key: string;
  align?: 'left' | 'right' | 'center';
}

export function exportRowsToExcel(
  fileName: string,
  sheetName: string,
  columns: TableExportColumn[],
  rows: readonly object[]
): void {
  const data = rows.map((row) => {
    const rec = row as Record<string, unknown>;
    const obj: Record<string, unknown> = {};
    columns.forEach((col) => {
      obj[col.header] = rec[col.key] ?? '';
    });
    return obj;
  });
  const ws = XLSX.utils.json_to_sheet(data);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, sheetName.slice(0, 31));
  XLSX.writeFile(wb, fileName.endsWith('.xlsx') ? fileName : `${fileName}.xlsx`);
}

export function exportRowsToCsv(
  fileName: string,
  columns: TableExportColumn[],
  rows: readonly object[]
): void {
  const escape = (val: unknown): string => {
    const s = String(val ?? '');
    if (s.includes(',') || s.includes('"') || s.includes('\n')) {
      return `"${s.replace(/"/g, '""')}"`;
    }
    return s;
  };
  const headerLine = columns.map((c) => escape(c.header)).join(',');
  const lines = rows.map((row) => {
    const rec = row as Record<string, unknown>;
    return columns.map((c) => escape(rec[c.key])).join(',');
  });
  const blob = new Blob([[headerLine, ...lines].join('\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName.endsWith('.csv') ? fileName : `${fileName}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

export interface ReportPdfOptions {
  includeSignature?: boolean;
  summaryPairs?: [string, string][];
}

function isSummaryRowLabel(text: string): boolean {
  const s = text.trim().toUpperCase();
  if (!s) return false;
  return (
    s === 'TOTAL' ||
    s.startsWith('TOTAL ') ||
    s.startsWith('GRAND TOTAL') ||
    s.startsWith('NET PROFIT') ||
    s.startsWith('GROSS PROFIT') ||
    s.startsWith('CLOSING BALANCE') ||
    s.startsWith('NET CHANGE')
  );
}

function buildReportPdfInternal(
  title: string,
  subtitle: string,
  company: Company | null,
  columns: TableExportColumn[],
  rows: readonly object[],
  fileName: string,
  orientation: 'portrait' | 'landscape',
  logoImg: LoadedPdfImage | null,
  sigImg: LoadedPdfImage | null,
  fonts: LoadedFontPair | null,
  options?: ReportPdfOptions
): void {
  const pdf = new jsPDF({ orientation, unit: 'pt', format: 'a4' });
  const fontName = registerUnicodeFont(pdf, fonts);
  const { symbol: curSym, code: curCode } = getPdfCurrency(company);
  const pw = pdf.internal.pageSize.getWidth();
  const ph = pdf.internal.pageSize.getHeight();
  const m = 28;
  const cw = pw - m * 2;

  const theme = resolveInvoiceTheme(company, 'TAX_INVOICE');
  const PRIMARY: [number, number, number] = theme.primaryRgb;
  const DIVIDER: [number, number, number] = theme.dividerRgb;
  const TINT: [number, number, number] = theme.tintRgb;
  const INK: [number, number, number] = [15, 31, 46];
  const BODY: [number, number, number] = [51, 65, 85];
  const MUTED: [number, number, number] = [100, 116, 139];
  const GRID: [number, number, number] = [203, 213, 225];

  let y = m;

  // Header band (framed top header matching preview sheets)
  const compAddr = company?.address || '';
  pdf.setFont(fontName, 'normal');
  pdf.setFontSize(8);
  const addrLines = compAddr ? (pdf.splitTextToSize(compAddr, cw - 60) as string[]) : [];
  const metaLine = [
    company?.gstin ? `GSTIN: ${company.gstin}` : '',
    company?.state ? `State: ${company.state}${company.stateCode ? ` (${company.stateCode})` : ''}` : '',
    company?.phone ? `Ph: ${company.phone}` : '',
    company?.email || '',
  ]
    .filter(Boolean)
    .join('  |  ');
  const metaLines = metaLine ? (pdf.splitTextToSize(metaLine, cw - 60) as string[]) : [];

  const headerH =
    14 +
    (logoImg ? 26 : 18) +
    addrLines.length * 10.5 +
    metaLines.length * 10.5 +
    12;

  drawLineSafe(pdf, m, y, m + cw, y, PRIMARY, 1.8);
  drawLineSafe(pdf, m, y, m, y + headerH, PRIMARY, 1.0);
  drawLineSafe(pdf, m + cw, y, m + cw, y + headerH, PRIMARY, 1.0);

  let hy = y + 18;
  pdf.setFont(fontName, 'bold');
  pdf.setFontSize(14);
  const compUpper = (company?.legalName || 'LekhaBooks ERP').toUpperCase();
  const compNameW = pdf.getTextWidth(compUpper);
  if (logoImg) {
    const dim = fitWithin(logoImg.width, logoImg.height, 26, 22);
    const groupW = dim.w + 8 + compNameW;
    const startX = pw / 2 - groupW / 2;
    pdf.addImage(logoImg.dataUrl, logoImg.format, startX, hy - dim.h / 2 - 4, dim.w, dim.h);
    pdf.setTextColor(INK[0], INK[1], INK[2]);
    pdf.text(compUpper, startX + dim.w + 8, hy);
  } else {
    pdf.setTextColor(INK[0], INK[1], INK[2]);
    pdf.text(compUpper, pw / 2, hy, { align: 'center' });
  }
  hy += 13;

  pdf.setFont(fontName, 'normal');
  pdf.setFontSize(7.8);
  pdf.setTextColor(BODY[0], BODY[1], BODY[2]);
  addrLines.forEach((ln) => {
    pdf.text(ln, pw / 2, hy, { align: 'center' });
    hy += 10.5;
  });
  pdf.setTextColor(MUTED[0], MUTED[1], MUTED[2]);
  metaLines.forEach((ln) => {
    pdf.text(ln, pw / 2, hy, { align: 'center' });
    hy += 10.5;
  });

  y += headerH;

  // Tinted Report Title bar
  pdf.setFont(fontName, 'bold');
  pdf.setFontSize(10.2);
  const titleLines = pdf.splitTextToSize(normalizeCellText(title, curSym).toUpperCase(), cw * 0.68) as string[];
  pdf.setFont(fontName, 'normal');
  pdf.setFontSize(8);
  const subLines = subtitle ? (pdf.splitTextToSize(normalizeCellText(subtitle, curSym), cw * 0.96) as string[]) : [];
  const barH = Math.max(titleLines.length * 12 + subLines.length * 10.5 + 14, 34);

  pdf.setFillColor(TINT[0], TINT[1], TINT[2]);
  pdf.rect(m, y, cw, barH, 'F');
  drawLineSafe(pdf, m, y, m + cw, y, PRIMARY, 0.9);
  drawLineSafe(pdf, m, y + barH, m + cw, y + barH, PRIMARY, 0.9);
  drawLineSafe(pdf, m, y, m, y + barH, PRIMARY, 1.0);
  drawLineSafe(pdf, m + cw, y, m + cw, y + barH, PRIMARY, 1.0);

  let ty = y + 14;
  pdf.setFont(fontName, 'bold');
  pdf.setFontSize(10.2);
  pdf.setTextColor(PRIMARY[0], PRIMARY[1], PRIMARY[2]);
  titleLines.forEach((ln) => {
    pdf.text(ln, m + 10, ty);
    ty += 12;
  });
  pdf.setFont(fontName, 'normal');
  pdf.setFontSize(7.5);
  pdf.setTextColor(MUTED[0], MUTED[1], MUTED[2]);
  pdf.text(`Generated: ${formatDateDDMMMYYYY(new Date())}`, m + cw - 10, y + 14, { align: 'right' });

  if (subLines.length) {
    pdf.setFontSize(7.9);
    pdf.setTextColor(BODY[0], BODY[1], BODY[2]);
    subLines.forEach((ln) => {
      pdf.text(ln, m + 10, ty);
      ty += 10.5;
    });
  }

  y += barH + 8;

  // Optional summary KPI strip
  if (options?.summaryPairs && options.summaryPairs.length > 0) {
    const pairs = options.summaryPairs;
    const boxW = cw / pairs.length;
    const boxH = 32;
    pairs.forEach(([lbl, val], idx) => {
      const bx = m + idx * boxW;
      pdf.setFillColor(248, 250, 252);
      pdf.setDrawColor(GRID[0], GRID[1], GRID[2]);
      pdf.setLineWidth(0.5);
      pdf.rect(bx, y, boxW, boxH, 'FD');
      pdf.setFont(fontName, 'bold');
      pdf.setFontSize(6.6);
      pdf.setTextColor(MUTED[0], MUTED[1], MUTED[2]);
      pdf.text(lbl.toUpperCase(), bx + 8, y + 11);
      pdf.setFontSize(9);
      pdf.setTextColor(INK[0], INK[1], INK[2]);
      pdf.text(normalizeCellText(val, curSym), bx + 8, y + 24);
    });
    y += boxH + 8;
  }

  const head = [columns.map((c) => normalizeCellText(c.header, curSym))];
  const body = rows.map((row) => {
    const rec = row as Record<string, unknown>;
    return columns.map((c) => {
      const v = rec[c.key];
      if (typeof v === 'number') return formatNumberIN(v);
      return normalizeCellText(v, curSym);
    });
  });

  const colCount = Math.max(columns.length, 1);
  const tableFontSize = colCount >= 11 ? 6.2 : colCount >= 9 ? 6.7 : colCount >= 7 ? 7.1 : 7.6;
  const padLR = colCount >= 11 ? 2.5 : colCount >= 9 ? 3.5 : 4.5;
  const colStyles: Record<number, { halign?: 'left' | 'right' | 'center'; cellWidth?: 'auto' | 'wrap' | number }> = {};
  columns.forEach((c, i) => {
    colStyles[i] = c.align ? { halign: c.align } : {};
  });

  const summaryRowIndices = new Set<number>();
  rows.forEach((row, idx) => {
    const rec = row as Record<string, unknown>;
    const firstVal = String(rec[columns[0]?.key] ?? '');
    const secondVal = String(rec[columns[1]?.key] ?? '');
    if (isSummaryRowLabel(firstVal) || isSummaryRowLabel(secondVal)) {
      summaryRowIndices.add(idx);
    }
  });

  autoTable(pdf, {
    startY: y,
    tableWidth: cw,
    head,
    body,
    theme: 'grid',
    showHead: 'everyPage',
    columnStyles: colStyles,
    styles: {
      font: fontName,
      fontSize: tableFontSize,
      cellPadding: { top: 4.5, right: padLR, bottom: 4.5, left: padLR },
      textColor: INK,
      lineColor: GRID,
      lineWidth: 0.45,
      valign: 'middle',
      overflow: 'linebreak',
    },
    headStyles: {
      font: fontName,
      fillColor: PRIMARY,
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      fontSize: Math.max(tableFontSize - 0.1, 6.2),
      cellPadding: { top: 5, right: padLR, bottom: 5, left: padLR },
      lineColor: DIVIDER,
      lineWidth: 0.45,
    },
    alternateRowStyles: {
      fillColor: [250, 251, 253],
    },
    didParseCell: (data) => {
      const colAlign = columns[data.column.index]?.align;
      if (data.section === 'head' && colAlign) {
        data.cell.styles.halign = colAlign;
      }
      if (data.section === 'body' && summaryRowIndices.has(data.row.index)) {
        data.cell.styles.fillColor = TINT;
        data.cell.styles.fontStyle = 'bold';
        data.cell.styles.textColor = PRIMARY;
      }
    },
    didDrawCell: (data) => {
      const { cell, column, section, row } = data;
      if (column.index === 0) {
        drawLineSafe(pdf, cell.x, cell.y, cell.x, cell.y + cell.height, PRIMARY, 1.0);
      }
      if (column.index === columns.length - 1) {
        drawLineSafe(pdf, cell.x + cell.width, cell.y, cell.x + cell.width, cell.y + cell.height, PRIMARY, 1.0);
      }
      if (section === 'body' && summaryRowIndices.has(row.index)) {
        drawLineSafe(pdf, cell.x, cell.y, cell.x + cell.width, cell.y, PRIMARY, 0.75);
        drawLineSafe(pdf, cell.x, cell.y + cell.height, cell.x + cell.width, cell.y + cell.height, PRIMARY, 0.85);
      }
    },
    margin: { left: m, right: m, top: m, bottom: 36 },
  });

  if (options?.includeSignature) {
    let endY = (pdf as jsPDF & { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY || y + 100;
    if (endY + 78 > ph - 32) {
      pdf.addPage();
      endY = m;
    }
    const sigRightX = m + cw;
    const blockY = endY + 18;
    pdf.setFont(fontName, 'bold');
    pdf.setFontSize(8.2);
    pdf.setTextColor(INK[0], INK[1], INK[2]);
    pdf.text(`For ${company?.legalName || 'LekhaBooks ERP'}`, sigRightX, blockY + 10, { align: 'right' });
    const ruleY = blockY + 54;
    if (sigImg) {
      const dim = fitWithin(sigImg.width, sigImg.height, 128, 36);
      pdf.addImage(sigImg.dataUrl, sigImg.format, sigRightX - dim.w, ruleY - dim.h - 4, dim.w, dim.h);
    }
    const sigLabel = company?.signatoryName || 'Authorised Signatory';
    const ruleW = Math.max(pdf.getTextWidth(sigLabel) + 32, 112);
    drawLineSafe(pdf, sigRightX - ruleW, ruleY, sigRightX, ruleY, PRIMARY, 0.8);
    pdf.setFontSize(7.8);
    pdf.setTextColor(PRIMARY[0], PRIMARY[1], PRIMARY[2]);
    pdf.text(sigLabel, sigRightX, ruleY + 11, { align: 'right' });
  }

  // Page X of Y footer across all pages
  const totalPages = pdf.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    pdf.setPage(p);
    drawLineSafe(pdf, m, ph - 28, m + cw, ph - 28, GRID, 0.5);
    pdf.setFont(fontName, 'normal');
    pdf.setFontSize(7.4);
    pdf.setTextColor(MUTED[0], MUTED[1], MUTED[2]);
    pdf.text(`${company?.legalName || 'LekhaBooks ERP'}  |  All amounts in ${curCode} (${curSym.trim()})`, m, ph - 16);
    pdf.text(`Page ${p} of ${totalPages}`, m + cw, ph - 16, { align: 'right' });
  }

  pdf.save(fileName.endsWith('.pdf') ? fileName : `${fileName}.pdf`);
}

export function exportReportToPdf(
  title: string,
  subtitle: string,
  company: Company | null,
  columns: TableExportColumn[],
  rows: readonly object[],
  fileName: string,
  orientation: 'portrait' | 'landscape' = 'landscape',
  options?: ReportPdfOptions
): void {
  const needsLogo = Boolean(company?.logoDataUrl);
  const needsSig = Boolean(options?.includeSignature && company?.signatureDataUrl);
  void Promise.all([
    loadUnicodeFonts(),
    needsLogo ? loadImageForPdf(company?.logoDataUrl) : Promise.resolve(null),
    needsSig ? loadImageForPdf(company?.signatureDataUrl) : Promise.resolve(null),
  ]).then(([fonts, logoImg, sigImg]) => {
    buildReportPdfInternal(title, subtitle, company, columns, rows, fileName, orientation, logoImg, sigImg, fonts, options);
  });
}

export async function parseSpreadsheetFile(
  file: File
): Promise<{ headers: string[]; rows: Record<string, unknown>[] }> {
  const buffer = await file.arrayBuffer();
  const wb = XLSX.read(buffer, { type: 'array', cellDates: false });
  const sheetName = wb.SheetNames[0];
  if (!sheetName) return { headers: [], rows: [] };
  const sheet = wb.Sheets[sheetName];
  const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: '' });
  if (!matrix.length) return { headers: [], rows: [] };

  // Find first non-empty row as header
  let headerIdx = 0;
  for (let i = 0; i < Math.min(10, matrix.length); i++) {
    const nonEmpty = (matrix[i] || []).filter((c) => String(c ?? '').trim() !== '').length;
    if (nonEmpty >= 3) {
      headerIdx = i;
      break;
    }
  }
  const rawHeaders = (matrix[headerIdx] || []).map((h, i) => String(h ?? '').trim() || `Column_${i + 1}`);
  const rows: Record<string, unknown>[] = [];
  for (let r = headerIdx + 1; r < matrix.length; r++) {
    const arr = matrix[r] || [];
    const hasData = arr.some((c) => String(c ?? '').trim() !== '');
    if (!hasData) continue;
    const obj: Record<string, unknown> = {};
    rawHeaders.forEach((h, i) => {
      obj[h] = arr[i] ?? '';
    });
    rows.push(obj);
  }
  return { headers: rawHeaders, rows };
}

function formatQtyClean(qty: number): string {
  const n = Number(qty || 0);
  if (!Number.isFinite(n)) return '0';
  return Number.isInteger(n) ? String(n) : formatNumberIN(n, 2);
}

interface LoadedPdfImage {
  dataUrl: string;
  format: 'PNG' | 'JPEG';
  width: number;
  height: number;
}

function loadImageForPdf(dataUrl?: string): Promise<LoadedPdfImage | null> {
  if (!dataUrl || !dataUrl.startsWith('data:image/')) return Promise.resolve(null);
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const w = img.naturalWidth || img.width || 1;
      const h = img.naturalHeight || img.height || 1;
      const isPng = dataUrl.startsWith('data:image/png');
      const isJpeg = dataUrl.startsWith('data:image/jpeg') || dataUrl.startsWith('data:image/jpg');
      if (isPng || isJpeg) {
        resolve({ dataUrl, format: isPng ? 'PNG' : 'JPEG', width: w, height: h });
        return;
      }
      // Convert WebP or other raster formats to PNG via canvas for jsPDF compatibility
      try {
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(null);
          return;
        }
        ctx.drawImage(img, 0, 0);
        resolve({ dataUrl: canvas.toDataURL('image/png'), format: 'PNG', width: w, height: h });
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = dataUrl;
  });
}

function fitWithin(srcW: number, srcH: number, maxW: number, maxH: number): { w: number; h: number } {
  const ratio = Math.min(maxW / Math.max(srcW, 1), maxH / Math.max(srcH, 1));
  return { w: srcW * ratio, h: srcH * ratio };
}

function drawLineSafe(pdf: jsPDF, x1: number, y1: number, x2: number, y2: number, color: [number, number, number], width = 0.75) {
  pdf.setDrawColor(color[0], color[1], color[2]);
  pdf.setLineWidth(width);
  pdf.line(x1, y1, x2, y2);
}

export async function exportInvoiceToPdf(invoice: SalesInvoice, company: Company): Promise<void> {
  const pdf = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4' });
  const pw = pdf.internal.pageSize.getWidth(); // 595.28
  const ph = pdf.internal.pageSize.getHeight(); // 841.89
  const m = 24;
  const cw = pw - m * 2; // 547.28

  const theme = resolveInvoiceTheme(company, invoice.docType);
  const NAVY: [number, number, number] = theme.primaryRgb;
  const NAVY_DIV: [number, number, number] = theme.dividerRgb;
  const INK: [number, number, number] = [15, 31, 46]; // #0F1F2E
  const BODY: [number, number, number] = [51, 65, 85]; // #334155
  const MUTED: [number, number, number] = [100, 116, 139]; // #64748B
  const GRID: [number, number, number] = [203, 213, 225]; // #CBD5E1
  const TINT: [number, number, number] = theme.tintRgb;

  const [fonts, logoImg, sigImg] = await Promise.all([
    loadUnicodeFonts(),
    loadImageForPdf(company.logoDataUrl),
    loadImageForPdf(company.signatureDataUrl),
  ]);
  const fontName = registerUnicodeFont(pdf, fonts);
  const { symbol: curSym, code: curCode } = getPdfCurrency(company);

  const docTitleMap: Record<string, string> = {
    TAX_INVOICE: 'TAX INVOICE',
    BILL_OF_SUPPLY: 'BILL OF SUPPLY',
    CREDIT_NOTE: 'CREDIT NOTE',
    DEBIT_NOTE: 'DEBIT NOTE',
  };
  let docTitle = docTitleMap[invoice.docType] || 'TAX INVOICE';
  if (invoice.status === 'CANCELLED') docTitle += '  —  CANCELLED';

  const padX = 12;
  const col6X = m + cw / 2;
  const col6W = cw / 2;
  const col7X = m + (cw * 7) / 12;
  const col7W = (cw * 7) / 12;
  const col5W = (cw * 5) / 12;

  let y = m;

  // 1. TOP STRIP + CENTERED COMPANY HEADER
  const topLeftText = `GSTIN: ${company.gstin || 'Unregistered'}`;
  const compAddrMaxW = cw - 90;
  pdf.setFont(fontName, 'normal');
  pdf.setFontSize(8.2);
  const compAddrLines = company.address
    ? (pdf.splitTextToSize(company.address, compAddrMaxW) as string[])
    : [];
  const stateContactText = [
    `State: ${company.state || '—'} (Code: ${company.stateCode || '—'})`,
    company.phone ? `Ph: ${company.phone}` : '',
    company.email || '',
  ]
    .filter(Boolean)
    .join('  |  ');
  const scLines = pdf.splitTextToSize(stateContactText, compAddrMaxW) as string[];

  const logoH = logoImg ? 34 : 0;
  const sec1H =
    22 + // GSTIN & badge strip
    18 + // TAX INVOICE label + underline
    (logoImg ? 2 : 0) +
    Math.max(20, logoH ? logoH - 4 : 20) + // Company Name row
    (compAddrLines.length ? 4 + compAddrLines.length * 10.8 : 0) +
    3 +
    scLines.length * 10.5 +
    12;

  // Draw top bar text
  let hy = y + 14;
  pdf.setFont(fontName, 'bold');
  pdf.setFontSize(7.6);
  pdf.setTextColor(NAVY[0], NAVY[1], NAVY[2]);
  pdf.text(topLeftText, m + padX, hy);

  const badgeText = 'ORIGINAL FOR RECIPIENT';
  pdf.setFont(fontName, 'bold');
  pdf.setFontSize(6.6);
  const badgeW = pdf.getTextWidth(badgeText) + 14;
  pdf.setDrawColor(NAVY[0], NAVY[1], NAVY[2]);
  pdf.setLineWidth(0.7);
  pdf.rect(m + cw - padX - badgeW, hy - 8.5, badgeW, 12);
  pdf.text(badgeText, m + cw - padX - badgeW / 2, hy - 0.5, { align: 'center' });

  // Centered Document Title
  hy += 15;
  pdf.setFont(fontName, 'bold');
  pdf.setFontSize(9);
  pdf.setTextColor(NAVY[0], NAVY[1], NAVY[2]);
  pdf.text(docTitle, pw / 2, hy, { align: 'center' });
  const titleW = pdf.getTextWidth(docTitle);
  drawLineSafe(pdf, pw / 2 - titleW / 2 - 4, hy + 2.5, pw / 2 + titleW / 2 + 4, hy + 2.5, NAVY, 0.8);

  // Centered Company Name (with optional logo inline left of name)
  hy += 20;
  pdf.setFont(fontName, 'bold');
  pdf.setFontSize(16.5);
  const compUpper = (company.legalName || 'COMPANY NAME').toUpperCase();
  const compNameW = pdf.getTextWidth(compUpper);
  if (logoImg) {
    const dim = fitWithin(logoImg.width, logoImg.height, 34, 30);
    const totalGroupW = dim.w + 8 + compNameW;
    const startX = pw / 2 - totalGroupW / 2;
    pdf.addImage(logoImg.dataUrl, logoImg.format, startX, hy - dim.h / 2 - 5, dim.w, dim.h);
    pdf.setTextColor(INK[0], INK[1], INK[2]);
    pdf.text(compUpper, startX + dim.w + 8, hy);
  } else {
    pdf.setTextColor(INK[0], INK[1], INK[2]);
    pdf.text(compUpper, pw / 2, hy, { align: 'center' });
  }

  hy += 13;
  pdf.setFont(fontName, 'normal');
  pdf.setFontSize(8.2);
  pdf.setTextColor(BODY[0], BODY[1], BODY[2]);
  compAddrLines.forEach((ln) => {
    pdf.text(ln, pw / 2, hy, { align: 'center' });
    hy += 10.8;
  });
  hy += 1;
  pdf.setFontSize(7.8);
  pdf.setTextColor(MUTED[0], MUTED[1], MUTED[2]);
  scLines.forEach((ln) => {
    pdf.text(ln, pw / 2, hy, { align: 'center' });
    hy += 10.5;
  });

  // Outer borders for section 1
  drawLineSafe(pdf, m, y, m + cw, y, NAVY, 1.3);
  drawLineSafe(pdf, m, y, m, y + sec1H, NAVY, 1.3);
  drawLineSafe(pdf, m + cw, y, m + cw, y + sec1H, NAVY, 1.3);
  drawLineSafe(pdf, m, y + sec1H, m + cw, y + sec1H, NAVY, 1.2);
  y += sec1H;

  // 2. DOCUMENT DETAILS STRIP (Tinted #F2F6FB)
  const isDrCr = invoice.docType === 'CREDIT_NOTE' || invoice.docType === 'DEBIT_NOTE';
  const docHeaderH = 16;
  const docLeftRows: [string, string, boolean?][] = [
    ['Document No.:', invoice.invoiceNumber || '—', true],
    ['Invoice Date:', formatDateDDMMMYYYY(invoice.invoiceDate)],
  ];
  const docRightRows: [string, string][] = [
    ['Place of Supply:', `${invoice.placeOfSupply || '—'} (${invoice.placeOfSupplyCode || '—'})`],
    ['Reverse Charge:', invoice.reverseCharge ? 'Yes' : 'No'],
  ];
  if (isDrCr) {
    docLeftRows.push(['Original Invoice No.:', invoice.originalInvoiceNumber || '—']);
    docRightRows.push([
      'Original Invoice Date:',
      invoice.originalInvoiceDate ? formatDateDDMMMYYYY(invoice.originalInvoiceDate) : '—',
    ]);
  }
  const docBodyH = (isDrCr ? 3 : 2) * 13.5 + 12;
  const sec2H = docHeaderH + docBodyH;

  pdf.setFillColor(TINT[0], TINT[1], TINT[2]);
  pdf.rect(m, y, cw, sec2H, 'F');
  drawLineSafe(pdf, m, y + docHeaderH, m + cw, y + docHeaderH, GRID, 0.6);

  pdf.setFont(fontName, 'bold');
  pdf.setFontSize(7.1);
  pdf.setTextColor(NAVY[0], NAVY[1], NAVY[2]);
  pdf.text('DOCUMENT DETAILS', pw / 2, y + 10.5, { align: 'center' });

  docLeftRows.forEach(([lbl, val, bold], idx) => {
    const ry = y + docHeaderH + 14 + idx * 13.5;
    pdf.setFont(fontName, 'bold');
    pdf.setFontSize(7.8);
    pdf.setTextColor(BODY[0], BODY[1], BODY[2]);
    pdf.text(lbl, m + padX, ry);
    pdf.setFont(fontName, bold ? 'bold' : 'normal');
    pdf.setTextColor(INK[0], INK[1], INK[2]);
    pdf.text(val, col6X - padX, ry, { align: 'right' });
  });

  docRightRows.forEach(([lbl, val], idx) => {
    const ry = y + docHeaderH + 14 + idx * 13.5;
    pdf.setFont(fontName, 'bold');
    pdf.setFontSize(7.8);
    pdf.setTextColor(BODY[0], BODY[1], BODY[2]);
    pdf.text(lbl, col6X + padX, ry);
    pdf.setFont(fontName, 'normal');
    pdf.setTextColor(INK[0], INK[1], INK[2]);
    pdf.text(val, m + cw - padX, ry, { align: 'right', maxWidth: col6W - padX * 2 - 72 });
  });

  drawLineSafe(pdf, col6X, y + docHeaderH, col6X, y + sec2H, GRID, 0.6);
  drawLineSafe(pdf, m, y, m, y + sec2H, NAVY, 1.3);
  drawLineSafe(pdf, m + cw, y, m + cw, y + sec2H, NAVY, 1.3);
  drawLineSafe(pdf, m, y + sec2H, m + cw, y + sec2H, NAVY, 0.9);
  y += sec2H;

  // 3. BILL TO & SHIP TO
  const partyW = col6W - padX * 2;
  pdf.setFont(fontName, 'bold');
  pdf.setFontSize(9.5);
  const custNameLines = pdf.splitTextToSize(invoice.customerName || '—', partyW) as string[];
  pdf.setFont(fontName, 'normal');
  pdf.setFontSize(7.9);
  const billAddrLines = pdf.splitTextToSize(invoice.billingAddress || invoice.placeOfSupply || '—', partyW) as string[];
  const shipAddrLines = pdf.splitTextToSize(
    invoice.shippingAddress || invoice.billingAddress || invoice.placeOfSupply || '—',
    partyW
  ) as string[];
  const stateDisplay = `State: ${invoice.placeOfSupply || '—'} (Code: ${invoice.placeOfSupplyCode || '—'})`;

  const billH = 12 + custNameLines.length * 12 + billAddrLines.length * 10.6 + 12 + 11.5;
  const shipH = 12 + custNameLines.length * 12 + shipAddrLines.length * 10.6 + 12 + 11.5;
  const sec3H = Math.max(billH, shipH) + 18;

  // Left: BILLED TO
  let by = y + 14;
  pdf.setFont(fontName, 'bold');
  pdf.setFontSize(7);
  pdf.setTextColor(NAVY[0], NAVY[1], NAVY[2]);
  pdf.text('BILLED TO (RECIPIENT DETAILS)', m + padX, by);
  by += 13;
  pdf.setFontSize(9.5);
  pdf.setTextColor(INK[0], INK[1], INK[2]);
  custNameLines.forEach((ln) => {
    pdf.text(ln, m + padX, by);
    by += 12;
  });
  pdf.setFont(fontName, 'normal');
  pdf.setFontSize(7.9);
  pdf.setTextColor(BODY[0], BODY[1], BODY[2]);
  billAddrLines.forEach((ln) => {
    pdf.text(ln, m + padX, by);
    by += 10.6;
  });
  by += 2;
  pdf.setTextColor(INK[0], INK[1], INK[2]);
  pdf.text(`GSTIN: ${invoice.customerGstin || 'Unregistered / B2C'}`, m + padX, by);
  by += 11;
  pdf.text(stateDisplay, m + padX, by);

  // Right: SHIPPED TO
  let sy = y + 14;
  pdf.setFont(fontName, 'bold');
  pdf.setFontSize(7);
  pdf.setTextColor(NAVY[0], NAVY[1], NAVY[2]);
  pdf.text('SHIPPED TO (CONSIGNEE DETAILS)', col6X + padX, sy);
  sy += 13;
  pdf.setFontSize(9.5);
  pdf.setTextColor(INK[0], INK[1], INK[2]);
  custNameLines.forEach((ln) => {
    pdf.text(ln, col6X + padX, sy);
    sy += 12;
  });
  pdf.setFont(fontName, 'normal');
  pdf.setFontSize(7.9);
  pdf.setTextColor(BODY[0], BODY[1], BODY[2]);
  shipAddrLines.forEach((ln) => {
    pdf.text(ln, col6X + padX, sy);
    sy += 10.6;
  });
  sy += 2;
  pdf.setTextColor(INK[0], INK[1], INK[2]);
  pdf.text(`GSTIN: ${invoice.customerGstin || 'Unregistered / B2C'}`, col6X + padX, sy);
  sy += 11;
  pdf.text(stateDisplay, col6X + padX, sy);

  drawLineSafe(pdf, col6X, y, col6X, y + sec3H, GRID, 0.6);
  drawLineSafe(pdf, m, y, m, y + sec3H, NAVY, 1.3);
  drawLineSafe(pdf, m + cw, y, m + cw, y + sec3H, NAVY, 1.3);
  drawLineSafe(pdf, m, y + sec3H, m + cw, y + sec3H, NAVY, 0.9);
  y += sec3H;

  // 4. LINE ITEMS TABLE (NO DISCOUNT COLUMN, MIN 3 ROWS, NO GST COLS FOR BOS)
  const isInter = invoice.isInterState;
  const isBos = invoice.docType === 'BILL_OF_SUPPLY';
  const MIN_ROWS = 3;
  const totalQty = invoice.items.reduce((s, it) => s + Number(it.qty || 0), 0);

  const itemHead = isBos
    ? [['S.No', 'Description of Goods / Services', 'HSN/SAC', 'Qty', 'Unit', 'Rate', 'Amount']]
    : isInter
      ? [['S.No', 'Description of Goods / Services', 'HSN/SAC', 'Qty', 'Unit', 'Rate', 'Taxable', 'GST%', 'IGST', 'Total']]
      : [['S.No', 'Description of Goods / Services', 'HSN/SAC', 'Qty', 'Unit', 'Rate', 'Taxable', 'GST%', 'CGST', 'SGST', 'Total']];

  const itemBody: string[][] = invoice.items.map((it, idx) => {
    if (isBos) {
      return [
        String(idx + 1),
        it.description || '—',
        it.hsnSac || '',
        formatQtyClean(it.qty),
        it.unit || '',
        formatNumberIN(it.rate),
        formatNumberIN(it.taxableValue),
      ];
    }
    const base = [
      String(idx + 1),
      it.description || '—',
      it.hsnSac || '',
      formatQtyClean(it.qty),
      it.unit || '',
      formatNumberIN(it.rate),
      formatNumberIN(it.taxableValue),
      `${it.gstRate}%`,
    ];
    if (isInter) return [...base, formatNumberIN(it.igst), formatNumberIN(it.lineTotal)];
    return [...base, formatNumberIN(it.cgst), formatNumberIN(it.sgst), formatNumberIN(it.lineTotal)];
  });

  const blankItemCount = Math.max(0, MIN_ROWS - invoice.items.length);
  const emptyCols = isBos ? 7 : isInter ? 10 : 11;
  for (let i = 0; i < blankItemCount; i++) {
    itemBody.push(Array(emptyCols).fill(''));
  }

  // Subtotal row
  itemBody.push(
    isBos
      ? [
          '',
          'TOTAL QUANTITY & SUBTOTAL',
          '',
          formatQtyClean(totalQty),
          '',
          '',
          formatNumberIN(invoice.totalTaxable),
        ]
      : isInter
        ? [
            '',
            'TOTAL QUANTITY & SUBTOTALS',
            '',
            formatQtyClean(totalQty),
            '',
            '',
            formatNumberIN(invoice.totalTaxable),
            '',
            formatNumberIN(invoice.totalIgst),
            formatNumberIN(invoice.totalTaxable + invoice.totalGst),
          ]
        : [
            '',
            'TOTAL QUANTITY & SUBTOTALS',
            '',
            formatQtyClean(totalQty),
            '',
            '',
            formatNumberIN(invoice.totalTaxable),
            '',
            formatNumberIN(invoice.totalCgst),
            formatNumberIN(invoice.totalSgst),
            formatNumberIN(invoice.totalTaxable + invoice.totalGst),
          ]
  );

  // Explicit widths summing strictly to cw (547.28 pt)
  const itemColStyles: Parameters<typeof autoTable>[1]['columnStyles'] = isBos
    ? {
        0: { halign: 'center', cellWidth: 28 },
        1: { halign: 'left', cellWidth: 245.28 },
        2: { halign: 'center', cellWidth: 62 },
        3: { halign: 'right', cellWidth: 48 },
        4: { halign: 'center', cellWidth: 40 },
        5: { halign: 'right', cellWidth: 60 },
        6: { halign: 'right', cellWidth: 64, fontStyle: 'bold' },
      }
    : isInter
      ? {
          0: { halign: 'center', cellWidth: 26 },
          1: { halign: 'left', cellWidth: 169.28 },
          2: { halign: 'center', cellWidth: 48 },
          3: { halign: 'right', cellWidth: 36 },
          4: { halign: 'center', cellWidth: 32 },
          5: { halign: 'right', cellWidth: 48 },
          6: { halign: 'right', cellWidth: 56 },
          7: { halign: 'right', cellWidth: 30 },
          8: { halign: 'right', cellWidth: 48 },
          9: { halign: 'right', cellWidth: 54, fontStyle: 'bold' },
        }
      : {
          0: { halign: 'center', cellWidth: 24 },
          1: { halign: 'left', cellWidth: 139.28 },
          2: { halign: 'center', cellWidth: 46 },
          3: { halign: 'right', cellWidth: 32 },
          4: { halign: 'center', cellWidth: 30 },
          5: { halign: 'right', cellWidth: 46 },
          6: { halign: 'right', cellWidth: 54 },
          7: { halign: 'right', cellWidth: 28 },
          8: { halign: 'right', cellWidth: 47 },
          9: { halign: 'right', cellWidth: 47 },
          10: { halign: 'right', cellWidth: 54, fontStyle: 'bold' },
        };

  const subtotalRowIdx = itemBody.length - 1;
  const lastItemColIdx = isBos ? 6 : isInter ? 9 : 10;

  autoTable(pdf, {
    startY: y,
    tableWidth: cw,
    head: itemHead,
    body: itemBody,
    theme: 'grid',
    showHead: 'everyPage',
    styles: {
      font: fontName,
      fontSize: 7.6,
      cellPadding: { top: 6, right: 4.5, bottom: 6, left: 4.5 },
      minCellHeight: 24,
      textColor: INK,
      lineColor: GRID,
      lineWidth: 0.45,
      valign: 'middle',
      overflow: 'linebreak',
    },
    headStyles: {
      font: fontName,
      fillColor: NAVY,
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      fontSize: 7.3,
      minCellHeight: 22,
      lineColor: NAVY_DIV,
      lineWidth: 0.45,
    },
    columnStyles: itemColStyles,
    didParseCell: (data) => {
      if (data.section === 'body' && data.row.index === subtotalRowIdx) {
        data.cell.styles.fillColor = TINT;
        data.cell.styles.fontStyle = 'bold';
        data.cell.styles.textColor = NAVY;
        data.cell.styles.minCellHeight = 20;
        if (data.column.index === 1) {
          data.cell.styles.fontSize = 6.9;
          data.cell.styles.halign = 'right';
        }
      }
    },
    didDrawCell: (data) => {
      const { cell, column, section, row } = data;
      if (column.index === 0) {
        drawLineSafe(pdf, cell.x, cell.y, cell.x, cell.y + cell.height, NAVY, 1.3);
      }
      if (column.index === lastItemColIdx) {
        drawLineSafe(pdf, cell.x + cell.width, cell.y, cell.x + cell.width, cell.y + cell.height, NAVY, 1.3);
      }
      if (section === 'body' && row.index === subtotalRowIdx) {
        drawLineSafe(pdf, cell.x, cell.y, cell.x + cell.width, cell.y, NAVY, 0.8);
        drawLineSafe(pdf, cell.x, cell.y + cell.height, cell.x + cell.width, cell.y + cell.height, NAVY, 0.9);
      }
    },
    margin: { left: m, right: m, top: m, bottom: m + 16 },
  });

  y = (pdf as jsPDF & { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY || y + 120;

  // Build HSN list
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

  // Measure Section 5 (Words + Bank Card | Totals)
  const wordsText = numberToIndianWords(invoice.grandTotal, curCode);
  pdf.setFont(fontName, 'bold');
  pdf.setFontSize(8.4);
  const wordLines = pdf.splitTextToSize(wordsText, col7W - padX * 2) as string[];

  const bankCardW = col7W - padX * 2;
  pdf.setFont(fontName, 'normal');
  pdf.setFontSize(7.5);
  const bankLine1 = `Bank: ${company.bankName || '—'}${company.bankBranch ? `  |  Branch: ${company.bankBranch}` : ''}`;
  const bankLine2 = `A/c Name: ${company.legalName}`;
  const bankLine3 = `A/c No.: ${company.bankAccountNo || '—'}  |  IFSC: ${company.bankIfsc || '—'}`;
  const bankL1 = pdf.splitTextToSize(bankLine1, bankCardW - 16) as string[];
  const bankL2 = pdf.splitTextToSize(bankLine2, bankCardW - 16) as string[];
  const bankL3 = pdf.splitTextToSize(bankLine3, bankCardW - 16) as string[];
  const bankCardH = 18 + (bankL1.length + bankL2.length + bankL3.length) * 10.2 + 8;

  const totalsRows: [string, string][] = [
    [isBos ? 'Subtotal:' : 'Total Taxable Value:', `${curSym}${formatNumberIN(invoice.totalTaxable)}`],
  ];
  if (!isBos) {
    if (isInter) {
      totalsRows.push(['Add: IGST:', `${curSym}${formatNumberIN(invoice.totalIgst)}`]);
    } else {
      totalsRows.push(['Add: CGST:', `${curSym}${formatNumberIN(invoice.totalCgst)}`]);
      totalsRows.push(['Add: SGST / UTGST:', `${curSym}${formatNumberIN(invoice.totalSgst)}`]);
    }
  }
  if (invoice.additionalCharges !== 0) {
    totalsRows.push([
      `Add: ${invoice.additionalChargesLabel || 'Additional Charges'}:`,
      `${curSym}${formatNumberIN(invoice.additionalCharges)}`,
    ]);
  }
  totalsRows.push([
    'Round Off:',
    `${invoice.roundOff >= 0 ? '+' : ''}${formatNumberIN(invoice.roundOff)}`,
  ]);

  const sec5LeftH = 12 + wordLines.length * 11.2 + 12 + bankCardH;
  const sec5RightH = totalsRows.length * 14 + 34;
  const sec5H = Math.max(sec5LeftH, sec5RightH) + 22;

  // Measure Section 7 (Declaration & Terms | Signatory)
  const declarationContent =
    invoice.declaration !== undefined && invoice.declaration.trim() !== ''
      ? invoice.declaration
      : company.declarationText ||
        'We declare that this invoice shows the actual price of the goods described and that all particulars are true and correct.';
  const declW = col7W - padX * 2;
  pdf.setFont(fontName, 'normal');
  pdf.setFontSize(7.6);
  const declLines = pdf.splitTextToSize(declarationContent, declW) as string[];
  const notesLines = invoice.notes ? (pdf.splitTextToSize(invoice.notes, declW) as string[]) : [];

  const sec7LeftH =
    12 +
    declLines.length * 10.4 +
    (notesLines.length ? 14 + notesLines.length * 10.2 : 0);
  const sec7H = Math.max(sec7LeftH + 22, 98);

  const blankHsnCount = Math.max(0, MIN_ROWS - hsnList.length);
  const estHsnH = isBos ? 0 : 22 + (hsnList.length + blankHsnCount) * 18 + 20;
  const footerH = 16;

  // Page-break safety before bottom summary blocks
  if (y + sec5H + estHsnH + sec7H + footerH > ph - m) {
    pdf.addPage();
    y = m;
    drawLineSafe(pdf, m, y, m + cw, y, NAVY, 1.3);
  }

  // 5. AMOUNT IN WORDS + SHADED BANK CARD (7/12) | TOTALS + GRAND TOTAL (5/12)
  let wy = y + 15;
  pdf.setFont(fontName, 'bold');
  pdf.setFontSize(7);
  pdf.setTextColor(NAVY[0], NAVY[1], NAVY[2]);
  pdf.text('TOTAL INVOICE AMOUNT IN WORDS', m + padX, wy);
  wy += 12;
  pdf.setFont(fontName, 'bold');
  pdf.setFontSize(8.4);
  pdf.setTextColor(INK[0], INK[1], INK[2]);
  wordLines.forEach((ln) => {
    pdf.text(ln, m + padX, wy);
    wy += 11.2;
  });

  // Shaded Bank Details Card pinned near bottom-left
  const cardY = y + sec5H - 10 - bankCardH;
  pdf.setFillColor(TINT[0], TINT[1], TINT[2]);
  pdf.setDrawColor(GRID[0], GRID[1], GRID[2]);
  pdf.setLineWidth(0.6);
  pdf.rect(m + padX, cardY, bankCardW, bankCardH, 'FD');

  let bcy = cardY + 12;
  pdf.setFont(fontName, 'bold');
  pdf.setFontSize(6.9);
  pdf.setTextColor(NAVY[0], NAVY[1], NAVY[2]);
  pdf.text('BANK DETAILS FOR REMITTANCE', m + padX + 8, bcy);
  bcy += 11.5;
  pdf.setFont(fontName, 'normal');
  pdf.setFontSize(7.5);
  pdf.setTextColor(INK[0], INK[1], INK[2]);
  [...bankL1, ...bankL2, ...bankL3].forEach((ln) => {
    pdf.text(ln, m + padX + 8, bcy);
    bcy += 10.2;
  });

  // Right: Tax Summary + Grand Total highlight bar
  let ty = y + 16;
  pdf.setFontSize(8);
  totalsRows.forEach(([lbl, val]) => {
    pdf.setFont(fontName, 'normal');
    pdf.setTextColor(BODY[0], BODY[1], BODY[2]);
    pdf.text(lbl, col7X + padX, ty);
    pdf.setTextColor(INK[0], INK[1], INK[2]);
    pdf.text(val, m + cw - padX, ty, { align: 'right' });
    ty += 14;
  });

  const gtBarH = 26;
  const gtBarY = y + sec5H - 10 - gtBarH;
  pdf.setFillColor(TINT[0], TINT[1], TINT[2]);
  pdf.rect(col7X + padX, gtBarY, col5W - padX * 2, gtBarH, 'F');
  drawLineSafe(pdf, col7X + padX, gtBarY, m + cw - padX, gtBarY, NAVY, 1.4);
  drawLineSafe(pdf, col7X + padX, gtBarY + gtBarH, m + cw - padX, gtBarY + gtBarH, NAVY, 0.8);

  pdf.setFont(fontName, 'bold');
  pdf.setFontSize(9);
  pdf.setTextColor(NAVY[0], NAVY[1], NAVY[2]);
  pdf.text('GRAND TOTAL:', col7X + padX + 6, gtBarY + 16.5);
  pdf.setFontSize(10.5);
  pdf.text(`${curSym}${formatNumberIN(invoice.grandTotal)}`, m + cw - padX - 6, gtBarY + 16.5, {
    align: 'right',
  });

  drawLineSafe(pdf, col7X, y, col7X, y + sec5H, GRID, 0.6);
  drawLineSafe(pdf, m, y, m, y + sec5H, NAVY, 1.3);
  drawLineSafe(pdf, m + cw, y, m + cw, y + sec5H, NAVY, 1.3);
  drawLineSafe(pdf, m, y + sec5H, m + cw, y + sec5H, NAVY, 0.9);
  y += sec5H;

  // 6. HSN / SAC GST SUMMARY TABLE (HIDDEN FOR BILL OF SUPPLY)
  if (!isBos) {
    const hsnBody: string[][] = hsnList.map((h) => [
      h.hsn,
      formatQtyClean(h.qty),
      formatNumberIN(h.taxable),
      `${h.rate}%`,
      formatNumberIN(h.cgst),
      formatNumberIN(h.sgst),
      formatNumberIN(h.igst),
      formatNumberIN(h.cgst + h.sgst + h.igst),
    ]);
    for (let i = 0; i < blankHsnCount; i++) {
      hsnBody.push(['', '', '', '', '', '', '', '']);
    }
    hsnBody.push([
      'Total',
      formatQtyClean(hsnTotals.qty),
      formatNumberIN(hsnTotals.taxable),
      '',
      formatNumberIN(hsnTotals.cgst),
      formatNumberIN(hsnTotals.sgst),
      formatNumberIN(hsnTotals.igst),
      formatNumberIN(hsnTotals.cgst + hsnTotals.sgst + hsnTotals.igst),
    ]);

    const hsnTotalIdx = hsnBody.length - 1;
    autoTable(pdf, {
      startY: y,
      tableWidth: cw,
      head: [['HSN / SAC', 'Qty', 'Taxable Value', 'GST Rate', 'CGST', 'SGST', 'IGST', 'Total Tax']],
      body: hsnBody,
      theme: 'grid',
      styles: {
        font: fontName,
        fontSize: 7.4,
        cellPadding: { top: 4.5, right: 5, bottom: 4.5, left: 5 },
        minCellHeight: 18,
        textColor: INK,
        lineColor: GRID,
        lineWidth: 0.45,
        valign: 'middle',
      },
      headStyles: {
        font: fontName,
        fillColor: NAVY,
        textColor: [255, 255, 255],
        fontStyle: 'bold',
        fontSize: 7.2,
        minCellHeight: 20,
        lineColor: NAVY_DIV,
        lineWidth: 0.45,
      },
      columnStyles: {
        0: { halign: 'left', cellWidth: 87.28 },
        1: { halign: 'right', cellWidth: 48 },
        2: { halign: 'right', cellWidth: 86 },
        3: { halign: 'right', cellWidth: 52 },
        4: { halign: 'right', cellWidth: 66 },
        5: { halign: 'right', cellWidth: 66 },
        6: { halign: 'right', cellWidth: 66 },
        7: { halign: 'right', cellWidth: 76 },
      },
      didParseCell: (data) => {
        if (data.section === 'body' && data.row.index === hsnTotalIdx) {
          data.cell.styles.fillColor = TINT;
          data.cell.styles.fontStyle = 'bold';
          data.cell.styles.textColor = NAVY;
          data.cell.styles.minCellHeight = 20;
        }
      },
      didDrawCell: (data) => {
        const { cell, column, section, row } = data;
        if (column.index === 0) {
          drawLineSafe(pdf, cell.x, cell.y, cell.x, cell.y + cell.height, NAVY, 1.3);
        }
        if (column.index === 7) {
          drawLineSafe(pdf, cell.x + cell.width, cell.y, cell.x + cell.width, cell.y + cell.height, NAVY, 1.3);
        }
        if (section === 'body' && row.index === hsnTotalIdx) {
          drawLineSafe(pdf, cell.x, cell.y + cell.height, cell.x + cell.width, cell.y + cell.height, NAVY, 0.9);
        }
      },
      margin: { left: m, right: m },
    });

    y = (pdf as jsPDF & { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY || y + 80;
  }

  // 7. DECLARATION, TERMS & CONDITIONS (7/12) + AUTHORISED SIGNATORY (5/12)
  let dy = y + 14;
  pdf.setFont(fontName, 'bold');
  pdf.setFontSize(7);
  pdf.setTextColor(NAVY[0], NAVY[1], NAVY[2]);
  pdf.text('DECLARATION', m + padX, dy);
  dy += 11;
  pdf.setFont(fontName, 'normal');
  pdf.setFontSize(7.6);
  pdf.setTextColor(BODY[0], BODY[1], BODY[2]);
  declLines.forEach((ln) => {
    pdf.text(ln, m + padX, dy);
    dy += 10.4;
  });

  if (notesLines.length) {
    dy += 5;
    pdf.setFont(fontName, 'bold');
    pdf.setFontSize(7);
    pdf.setTextColor(NAVY[0], NAVY[1], NAVY[2]);
    pdf.text('TERMS & CONDITIONS', m + padX, dy);
    dy += 11;
    pdf.setFont(fontName, 'normal');
    pdf.setFontSize(7.5);
    pdf.setTextColor(BODY[0], BODY[1], BODY[2]);
    notesLines.forEach((ln) => {
      pdf.text(ln, m + padX, dy);
      dy += 10.2;
    });
  }

  // Right: Signatory block with undistorted signature image
  const sigRightX = m + cw - padX;
  pdf.setFont(fontName, 'bold');
  pdf.setFontSize(8.4);
  pdf.setTextColor(INK[0], INK[1], INK[2]);
  pdf.text(`For ${company.legalName || 'Company'}`, sigRightX, y + 15, {
    align: 'right',
    maxWidth: col5W - padX * 2,
  });

  const sigNameY = y + sec7H - 11;
  const sigRuleY = sigNameY - 11;

  if (sigImg) {
    const dim = fitWithin(sigImg.width, sigImg.height, 132, 42);
    pdf.addImage(sigImg.dataUrl, sigImg.format, sigRightX - dim.w, sigRuleY - dim.h - 4, dim.w, dim.h);
  } else {
    pdf.setFont(fontName, 'italic');
    pdf.setFontSize(7.6);
    pdf.setTextColor(148, 163, 184);
    pdf.text('Authorised Signature', sigRightX, sigRuleY - 14, { align: 'right' });
  }

  const sigNameText = company.signatoryName || 'Authorised Signatory';
  pdf.setFont(fontName, 'bold');
  pdf.setFontSize(7.9);
  const sigRuleW = Math.max(pdf.getTextWidth(sigNameText) + 32, 112);
  drawLineSafe(pdf, sigRightX - sigRuleW, sigRuleY, sigRightX, sigRuleY, NAVY, 0.8);
  pdf.setTextColor(NAVY[0], NAVY[1], NAVY[2]);
  pdf.text(sigNameText, sigRightX, sigNameY, { align: 'right' });

  drawLineSafe(pdf, col7X, y, col7X, y + sec7H, GRID, 0.6);
  drawLineSafe(pdf, m, y, m, y + sec7H, NAVY, 1.3);
  drawLineSafe(pdf, m + cw, y, m + cw, y + sec7H, NAVY, 1.3);
  drawLineSafe(pdf, m, y + sec7H, m + cw, y + sec7H, NAVY, 1.3);
  y += sec7H;

  // 8. FOOTER (Outside frame, matching sample)
  pdf.setFont(fontName, 'italic');
  pdf.setFontSize(7.4);
  pdf.setTextColor(MUTED[0], MUTED[1], MUTED[2]);
  pdf.text('This is a computer-generated invoice.', pw / 2, y + 12, { align: 'center' });

  pdf.save(sanitizePdfFilename(company.legalName, invoice.invoiceNumber));
}

export async function exportVoucherToPdf(voucher: Voucher, company: Company | null): Promise<void> {
  const pdf = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4' });
  const pw = pdf.internal.pageSize.getWidth();
  const ph = pdf.internal.pageSize.getHeight();
  const m = 28;
  const cw = pw - m * 2;
  const padX = 12;

  const theme = resolveInvoiceTheme(company, 'TAX_INVOICE');
  const PRIMARY: [number, number, number] = theme.primaryRgb;
  const DIVIDER: [number, number, number] = theme.dividerRgb;
  const TINT: [number, number, number] = theme.tintRgb;
  const INK: [number, number, number] = [15, 31, 46];
  const BODY: [number, number, number] = [51, 65, 85];
  const MUTED: [number, number, number] = [100, 116, 139];
  const GRID: [number, number, number] = [203, 213, 225];

  const [fonts, logoImg, sigImg] = await Promise.all([
    loadUnicodeFonts(),
    loadImageForPdf(company?.logoDataUrl),
    loadImageForPdf(company?.signatureDataUrl),
  ]);
  const fontName = registerUnicodeFont(pdf, fonts);
  const { symbol: curSym, code: curCode } = getPdfCurrency(company);

  let y = m;

  // 1. CENTERED COMPANY & VOUCHER HEADER
  const docTitle = `${voucher.voucherType.replace(/_/g, ' ')} VOUCHER`;
  pdf.setFont(fontName, 'normal');
  pdf.setFontSize(8);
  const compAddrLines = company?.address
    ? (pdf.splitTextToSize(company.address, cw - 72) as string[])
    : [];
  const stateLine = [
    company?.gstin ? `GSTIN: ${company.gstin}` : '',
    company?.state ? `State: ${company.state} (${company.stateCode || '—'})` : '',
    company?.phone ? `Ph: ${company.phone}` : '',
  ]
    .filter(Boolean)
    .join('  |  ');
  const stateLines = stateLine ? (pdf.splitTextToSize(stateLine, cw - 72) as string[]) : [];

  const sec1H =
    24 + // Title + underline
    (logoImg ? 26 : 22) +
    (compAddrLines.length ? compAddrLines.length * 10.6 + 3 : 0) +
    (stateLines.length ? stateLines.length * 10.4 + 2 : 0) +
    12;

  let hy = y + 18;
  pdf.setFont(fontName, 'bold');
  pdf.setFontSize(9);
  pdf.setTextColor(PRIMARY[0], PRIMARY[1], PRIMARY[2]);
  pdf.text(docTitle, pw / 2, hy, { align: 'center' });
  const titleW = pdf.getTextWidth(docTitle);
  drawLineSafe(pdf, pw / 2 - titleW / 2 - 4, hy + 2.5, pw / 2 + titleW / 2 + 4, hy + 2.5, PRIMARY, 0.8);

  hy += 20;
  pdf.setFont(fontName, 'bold');
  pdf.setFontSize(15.5);
  const compUpper = (company?.legalName || 'COMPANY NAME').toUpperCase();
  const compNameW = pdf.getTextWidth(compUpper);
  if (logoImg) {
    const dim = fitWithin(logoImg.width, logoImg.height, 30, 26);
    const startX = pw / 2 - (dim.w + 8 + compNameW) / 2;
    pdf.addImage(logoImg.dataUrl, logoImg.format, startX, hy - dim.h / 2 - 5, dim.w, dim.h);
    pdf.setTextColor(INK[0], INK[1], INK[2]);
    pdf.text(compUpper, startX + dim.w + 8, hy);
  } else {
    pdf.setTextColor(INK[0], INK[1], INK[2]);
    pdf.text(compUpper, pw / 2, hy, { align: 'center' });
  }

  hy += 13;
  pdf.setFont(fontName, 'normal');
  pdf.setFontSize(8);
  pdf.setTextColor(BODY[0], BODY[1], BODY[2]);
  compAddrLines.forEach((ln) => {
    pdf.text(ln, pw / 2, hy, { align: 'center' });
    hy += 10.6;
  });
  pdf.setTextColor(MUTED[0], MUTED[1], MUTED[2]);
  stateLines.forEach((ln) => {
    pdf.text(ln, pw / 2, hy, { align: 'center' });
    hy += 10.4;
  });

  drawLineSafe(pdf, m, y, m + cw, y, PRIMARY, 1.4);
  drawLineSafe(pdf, m, y, m, y + sec1H, PRIMARY, 1.3);
  drawLineSafe(pdf, m + cw, y, m + cw, y + sec1H, PRIMARY, 1.3);
  drawLineSafe(pdf, m, y + sec1H, m + cw, y + sec1H, PRIMARY, 1.0);
  y += sec1H;

  // 2. VOUCHER METADATA STRIP
  const leftMeta: [string, string][] = [['Voucher No.:', voucher.voucherNumber || '—']];
  if (voucher.partyName) leftMeta.push(['Party:', voucher.partyName]);
  const rightMeta: [string, string][] = [['Date:', formatDateDDMMMYYYY(voucher.voucherDate)]];
  if (voucher.referenceDocNumber) rightMeta.push(['Ref Doc:', voucher.referenceDocNumber]);
  const metaRows = Math.max(leftMeta.length, rightMeta.length);
  const sec2H = metaRows * 14 + 16;

  pdf.setFillColor(TINT[0], TINT[1], TINT[2]);
  pdf.rect(m, y, cw, sec2H, 'F');

  const halfX = m + cw / 2;
  leftMeta.forEach(([lbl, val], idx) => {
    const ry = y + 16 + idx * 14;
    pdf.setFont(fontName, 'bold');
    pdf.setFontSize(8);
    pdf.setTextColor(BODY[0], BODY[1], BODY[2]);
    pdf.text(lbl, m + padX, ry);
    pdf.setFont(fontName, idx === 0 ? 'bold' : 'normal');
    pdf.setTextColor(INK[0], INK[1], INK[2]);
    pdf.text(val, m + padX + 64, ry, { maxWidth: cw / 2 - padX * 2 - 68 });
  });
  rightMeta.forEach(([lbl, val], idx) => {
    const ry = y + 16 + idx * 14;
    pdf.setFont(fontName, 'bold');
    pdf.setFontSize(8);
    pdf.setTextColor(BODY[0], BODY[1], BODY[2]);
    pdf.text(lbl, halfX + padX, ry);
    pdf.setFont(fontName, idx === 0 ? 'bold' : 'normal');
    pdf.setTextColor(INK[0], INK[1], INK[2]);
    pdf.text(val, m + cw - padX, ry, { align: 'right', maxWidth: cw / 2 - padX * 2 - 58 });
  });

  drawLineSafe(pdf, halfX, y, halfX, y + sec2H, GRID, 0.5);
  drawLineSafe(pdf, m, y, m, y + sec2H, PRIMARY, 1.3);
  drawLineSafe(pdf, m + cw, y, m + cw, y + sec2H, PRIMARY, 1.3);
  drawLineSafe(pdf, m, y + sec2H, m + cw, y + sec2H, PRIMARY, 0.9);
  y += sec2H;

  // 3. LEDGER ENTRIES TABLE (EXACT PREVIEW COLUMNS)
  const vBody: Array<Array<string | { content: string; colSpan?: number }>> = voucher.lines.map((l) => [
    l.ledgerName || '—',
    l.narration || voucher.narration || '—',
    l.debit ? `${curSym}${formatNumberIN(l.debit)}` : '—',
    l.credit ? `${curSym}${formatNumberIN(l.credit)}` : '—',
  ]);
  const totalIdx = vBody.length;
  vBody.push([
    { content: 'TOTAL', colSpan: 2 },
    `${curSym}${formatNumberIN(voucher.totalDebit)}`,
    `${curSym}${formatNumberIN(voucher.totalCredit)}`,
  ]);

  autoTable(pdf, {
    startY: y,
    tableWidth: cw,
    head: [['Ledger Account', 'Particulars', `Debit (${curSym.trim()})`, `Credit (${curSym.trim()})`]],
    body: vBody,
    theme: 'grid',
    showHead: 'everyPage',
    styles: {
      font: fontName,
      fontSize: 8,
      cellPadding: { top: 6.5, right: 6, bottom: 6.5, left: 6 },
      minCellHeight: 24,
      textColor: INK,
      lineColor: GRID,
      lineWidth: 0.45,
      valign: 'middle',
      overflow: 'linebreak',
    },
    headStyles: {
      font: fontName,
      fillColor: PRIMARY,
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      fontSize: 7.9,
      minCellHeight: 24,
      lineColor: DIVIDER,
      lineWidth: 0.45,
    },
    columnStyles: {
      0: { halign: 'left', cellWidth: 148, fontStyle: 'bold' },
      1: { halign: 'left', cellWidth: cw - 332 },
      2: { halign: 'right', cellWidth: 92 },
      3: { halign: 'right', cellWidth: 92 },
    },
    didParseCell: (data) => {
      if (data.section === 'head' && (data.column.index === 2 || data.column.index === 3)) {
        data.cell.styles.halign = 'right';
      }
      if (data.section === 'body' && data.row.index === totalIdx) {
        data.cell.styles.fillColor = TINT;
        data.cell.styles.fontStyle = 'bold';
        data.cell.styles.textColor = PRIMARY;
        data.cell.styles.minCellHeight = 24;
      }
    },
    didDrawCell: (data) => {
      const { cell, column, section, row } = data;
      if (column.index === 0) {
        drawLineSafe(pdf, cell.x, cell.y, cell.x, cell.y + cell.height, PRIMARY, 1.3);
      }
      if (column.index === 3) {
        drawLineSafe(pdf, cell.x + cell.width, cell.y, cell.x + cell.width, cell.y + cell.height, PRIMARY, 1.3);
      }
      if (section === 'body' && row.index === totalIdx) {
        drawLineSafe(pdf, cell.x, cell.y, cell.x + cell.width, cell.y, PRIMARY, 0.9);
        drawLineSafe(pdf, cell.x, cell.y + cell.height, cell.x + cell.width, cell.y + cell.height, PRIMARY, 0.9);
      }
    },
    margin: { left: m, right: m, top: m, bottom: m + 20 },
  });

  y = (pdf as jsPDF & { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY || y + 120;

  // 4. AMOUNT IN WORDS + NARRATION (7/12) | AUTHORISED SIGNATORY WITH SAVED SIGN (5/12)
  const col7X = m + (cw * 7) / 12;
  const col7W = (cw * 7) / 12;
  const col5W = (cw * 5) / 12;

  const wordsText = numberToIndianWords(voucher.totalDebit, curCode);
  pdf.setFont(fontName, 'bold');
  pdf.setFontSize(8.6);
  const wordLines = pdf.splitTextToSize(wordsText, col7W - padX * 2) as string[];
  pdf.setFont(fontName, 'normal');
  pdf.setFontSize(7.9);
  const narrLines = voucher.narration
    ? (pdf.splitTextToSize(voucher.narration, col7W - padX * 2) as string[])
    : [];

  const leftH = 14 + wordLines.length * 11.5 + (narrLines.length ? 16 + narrLines.length * 10.6 : 0) + 18;
  const sec4H = Math.max(leftH, 108);

  if (y + sec4H + 20 > ph - m) {
    pdf.addPage();
    y = m;
    drawLineSafe(pdf, m, y, m + cw, y, PRIMARY, 1.3);
  }

  let wy = y + 16;
  pdf.setFont(fontName, 'bold');
  pdf.setFontSize(7.1);
  pdf.setTextColor(PRIMARY[0], PRIMARY[1], PRIMARY[2]);
  pdf.text('AMOUNT IN WORDS', m + padX, wy);
  wy += 12.5;
  pdf.setFont(fontName, 'bold');
  pdf.setFontSize(8.6);
  pdf.setTextColor(INK[0], INK[1], INK[2]);
  wordLines.forEach((ln) => {
    pdf.text(ln, m + padX, wy);
    wy += 11.5;
  });

  if (narrLines.length) {
    wy += 6;
    pdf.setFont(fontName, 'bold');
    pdf.setFontSize(7.1);
    pdf.setTextColor(PRIMARY[0], PRIMARY[1], PRIMARY[2]);
    pdf.text('NARRATION', m + padX, wy);
    wy += 11.5;
    pdf.setFont(fontName, 'normal');
    pdf.setFontSize(7.9);
    pdf.setTextColor(BODY[0], BODY[1], BODY[2]);
    narrLines.forEach((ln) => {
      pdf.text(ln, m + padX, wy);
      wy += 10.6;
    });
  }

  // Right: Signatory with saved invoice signature image
  const sigRightX = m + cw - padX;
  pdf.setFont(fontName, 'bold');
  pdf.setFontSize(8.4);
  pdf.setTextColor(INK[0], INK[1], INK[2]);
  pdf.text(`For ${company?.legalName || 'Company'}`, sigRightX, y + 16, {
    align: 'right',
    maxWidth: col5W - padX * 2,
  });

  const sigNameY = y + sec4H - 12;
  const sigRuleY = sigNameY - 12;
  if (sigImg) {
    const dim = fitWithin(sigImg.width, sigImg.height, 132, 42);
    pdf.addImage(sigImg.dataUrl, sigImg.format, sigRightX - dim.w, sigRuleY - dim.h - 4, dim.w, dim.h);
  } else {
    pdf.setFont(fontName, 'italic');
    pdf.setFontSize(7.5);
    pdf.setTextColor(148, 163, 184);
    pdf.text('Authorised Signature', sigRightX, sigRuleY - 14, { align: 'right' });
  }

  const sigNameText = company?.signatoryName || 'Authorised Signatory';
  pdf.setFont(fontName, 'bold');
  pdf.setFontSize(7.9);
  const sigRuleW = Math.max(pdf.getTextWidth(sigNameText) + 32, 118);
  drawLineSafe(pdf, sigRightX - sigRuleW, sigRuleY, sigRightX, sigRuleY, PRIMARY, 0.8);
  pdf.setTextColor(PRIMARY[0], PRIMARY[1], PRIMARY[2]);
  pdf.text(sigNameText, sigRightX, sigNameY, { align: 'right' });

  drawLineSafe(pdf, col7X, y, col7X, y + sec4H, GRID, 0.6);
  drawLineSafe(pdf, m, y, m, y + sec4H, PRIMARY, 1.3);
  drawLineSafe(pdf, m + cw, y, m + cw, y + sec4H, PRIMARY, 1.3);
  drawLineSafe(pdf, m, y + sec4H, m + cw, y + sec4H, PRIMARY, 1.3);
  y += sec4H;

  pdf.setFont(fontName, 'italic');
  pdf.setFontSize(7.5);
  pdf.setTextColor(MUTED[0], MUTED[1], MUTED[2]);
  pdf.text('This is a computer-generated voucher.', pw / 2, y + 14, { align: 'center' });

  const safeNum = (voucher.voucherNumber || 'Voucher').replace(/[^a-zA-Z0-9_-]/g, '_');
  pdf.save(`Voucher_${safeNum}.pdf`);
}

const PURCHASE_DOC_LABELS: Record<PurchaseDocType, string> = {
  [PurchaseDocType.PURCHASE_INVOICE]: 'PURCHASE INVOICE',
  [PurchaseDocType.EXPENSE_BILL]: 'EXPENSE BILL',
  [PurchaseDocType.DEBIT_NOTE]: 'DEBIT NOTE',
  [PurchaseDocType.PURCHASE_RETURN]: 'PURCHASE RETURN',
};

export async function exportPurchaseToPdf(purchase: PurchaseRecord, company: Company | null): Promise<void> {
  const pdf = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4' });
  const pw = pdf.internal.pageSize.getWidth();
  const ph = pdf.internal.pageSize.getHeight();
  const m = 24;
  const cw = pw - m * 2;
  const padX = 12;

  const theme = resolveInvoiceTheme(company, 'TAX_INVOICE');
  const PRIMARY: [number, number, number] = theme.primaryRgb;
  const DIVIDER: [number, number, number] = theme.dividerRgb;
  const TINT: [number, number, number] = theme.tintRgb;
  const INK: [number, number, number] = [15, 31, 46];
  const BODY: [number, number, number] = [51, 65, 85];
  const MUTED: [number, number, number] = [100, 116, 139];
  const GRID: [number, number, number] = [203, 213, 225];

  const [fonts, logoImg, sigImg] = await Promise.all([
    loadUnicodeFonts(),
    loadImageForPdf(company?.logoDataUrl),
    loadImageForPdf(company?.signatureDataUrl),
  ]);
  const fontName = registerUnicodeFont(pdf, fonts);
  const { symbol: curSym, code: curCode } = getPdfCurrency(company);

  let y = m;

  // 1. HEADER
  const docTitle = PURCHASE_DOC_LABELS[purchase.docType] || 'PURCHASE INVOICE';
  pdf.setFont(fontName, 'normal');
  pdf.setFontSize(8);
  const compAddrLines = company?.address
    ? (pdf.splitTextToSize(company.address, cw - 72) as string[])
    : [];
  const stateLine = [
    company?.gstin ? `GSTIN: ${company.gstin}` : '',
    company?.state ? `State: ${company.state} (${company.stateCode || '—'})` : '',
    company?.phone ? `Ph: ${company.phone}` : '',
  ]
    .filter(Boolean)
    .join('  |  ');
  const stateLines = stateLine ? (pdf.splitTextToSize(stateLine, cw - 72) as string[]) : [];

  const sec1H =
    24 +
    (logoImg ? 26 : 22) +
    (compAddrLines.length ? compAddrLines.length * 10.6 + 3 : 0) +
    (stateLines.length ? stateLines.length * 10.4 + 2 : 0) +
    12;

  let hy = y + 18;
  pdf.setFont(fontName, 'bold');
  pdf.setFontSize(9);
  pdf.setTextColor(PRIMARY[0], PRIMARY[1], PRIMARY[2]);
  pdf.text(docTitle, pw / 2, hy, { align: 'center' });
  const titleW = pdf.getTextWidth(docTitle);
  drawLineSafe(pdf, pw / 2 - titleW / 2 - 4, hy + 2.5, pw / 2 + titleW / 2 + 4, hy + 2.5, PRIMARY, 0.8);

  hy += 20;
  pdf.setFont(fontName, 'bold');
  pdf.setFontSize(15.5);
  const compUpper = (company?.legalName || 'COMPANY NAME').toUpperCase();
  const compNameW = pdf.getTextWidth(compUpper);
  if (logoImg) {
    const dim = fitWithin(logoImg.width, logoImg.height, 30, 26);
    const startX = pw / 2 - (dim.w + 8 + compNameW) / 2;
    pdf.addImage(logoImg.dataUrl, logoImg.format, startX, hy - dim.h / 2 - 5, dim.w, dim.h);
    pdf.setTextColor(INK[0], INK[1], INK[2]);
    pdf.text(compUpper, startX + dim.w + 8, hy);
  } else {
    pdf.setTextColor(INK[0], INK[1], INK[2]);
    pdf.text(compUpper, pw / 2, hy, { align: 'center' });
  }

  hy += 13;
  pdf.setFont(fontName, 'normal');
  pdf.setFontSize(8);
  pdf.setTextColor(BODY[0], BODY[1], BODY[2]);
  compAddrLines.forEach((ln) => {
    pdf.text(ln, pw / 2, hy, { align: 'center' });
    hy += 10.6;
  });
  pdf.setTextColor(MUTED[0], MUTED[1], MUTED[2]);
  stateLines.forEach((ln) => {
    pdf.text(ln, pw / 2, hy, { align: 'center' });
    hy += 10.4;
  });

  drawLineSafe(pdf, m, y, m + cw, y, PRIMARY, 1.4);
  drawLineSafe(pdf, m, y, m, y + sec1H, PRIMARY, 1.3);
  drawLineSafe(pdf, m + cw, y, m + cw, y + sec1H, PRIMARY, 1.3);
  drawLineSafe(pdf, m, y + sec1H, m + cw, y + sec1H, PRIMARY, 1.0);
  y += sec1H;

  // 2. SUPPLIER & DOCUMENT DETAILS
  const halfX = m + cw / 2;
  const supW = cw / 2 - padX * 2;
  pdf.setFont(fontName, 'bold');
  pdf.setFontSize(9.5);
  const supNameLines = pdf.splitTextToSize(purchase.supplierName || '—', supW) as string[];
  const detailRows: [string, string][] = [
    ['Invoice No.:', purchase.invoiceNumber || '—'],
    ['Invoice Date:', formatDateDDMMMYYYY(purchase.invoiceDate)],
    ['ITC Eligibility:', purchase.itcEligibility],
    ['Status:', purchase.status],
  ];
  if (purchase.dueDate) detailRows.splice(2, 0, ['Due Date:', formatDateDDMMMYYYY(purchase.dueDate)]);
  if (purchase.reverseCharge) detailRows.push(['Reverse Charge:', 'Yes (RCM)']);

  const leftSec2H = 14 + supNameLines.length * 12 + 28;
  const rightSec2H = 14 + detailRows.length * 12.5;
  const sec2H = Math.max(leftSec2H, rightSec2H) + 12;

  let sy = y + 14;
  pdf.setFont(fontName, 'bold');
  pdf.setFontSize(7);
  pdf.setTextColor(PRIMARY[0], PRIMARY[1], PRIMARY[2]);
  pdf.text('SUPPLIER DETAILS', m + padX, sy);
  sy += 13;
  pdf.setFontSize(9.5);
  pdf.setTextColor(INK[0], INK[1], INK[2]);
  supNameLines.forEach((ln) => {
    pdf.text(ln, m + padX, sy);
    sy += 12;
  });
  pdf.setFont(fontName, 'normal');
  pdf.setFontSize(7.9);
  pdf.setTextColor(BODY[0], BODY[1], BODY[2]);
  pdf.text(`GSTIN: ${purchase.supplierGstin || 'Unregistered'}`, m + padX, sy);
  sy += 11.5;
  pdf.text(`State: ${purchase.supplierState || '—'} (${purchase.supplierStateCode || '—'})`, m + padX, sy);

  let ry = y + 14;
  pdf.setFont(fontName, 'bold');
  pdf.setFontSize(7);
  pdf.setTextColor(PRIMARY[0], PRIMARY[1], PRIMARY[2]);
  pdf.text('VOUCHER PARTICULARS', halfX + padX, ry);
  ry += 12;
  detailRows.forEach(([lbl, val], idx) => {
    pdf.setFont(fontName, 'bold');
    pdf.setFontSize(7.8);
    pdf.setTextColor(BODY[0], BODY[1], BODY[2]);
    pdf.text(lbl, halfX + padX, ry);
    pdf.setFont(fontName, idx === 0 ? 'bold' : 'normal');
    pdf.setTextColor(INK[0], INK[1], INK[2]);
    pdf.text(val, m + cw - padX, ry, { align: 'right' });
    ry += 12.5;
  });

  drawLineSafe(pdf, halfX, y, halfX, y + sec2H, GRID, 0.6);
  drawLineSafe(pdf, m, y, m, y + sec2H, PRIMARY, 1.3);
  drawLineSafe(pdf, m + cw, y, m + cw, y + sec2H, PRIMARY, 1.3);
  drawLineSafe(pdf, m, y + sec2H, m + cw, y + sec2H, PRIMARY, 0.9);
  y += sec2H;

  if (purchase.expenseCategory) {
    const catH = 20;
    pdf.setFillColor(TINT[0], TINT[1], TINT[2]);
    pdf.rect(m, y, cw, catH, 'F');
    pdf.setFont(fontName, 'bold');
    pdf.setFontSize(7.6);
    pdf.setTextColor(BODY[0], BODY[1], BODY[2]);
    pdf.text('Expense Category:', m + padX, y + 13);
    pdf.setTextColor(INK[0], INK[1], INK[2]);
    pdf.text(
      `${purchase.expenseCategory}${purchase.isRecurring ? ' (Recurring Monthly)' : ''}`,
      m + cw - padX,
      y + 13,
      { align: 'right' }
    );
    drawLineSafe(pdf, m, y, m, y + catH, PRIMARY, 1.3);
    drawLineSafe(pdf, m + cw, y, m + cw, y + catH, PRIMARY, 1.3);
    drawLineSafe(pdf, m, y + catH, m + cw, y + catH, GRID, 0.6);
    y += catH;
  }

  // 3. ITEMS TABLE
  const pBody: string[][] =
    purchase.items.length > 0
      ? purchase.items.map((it, idx) => [
          String(idx + 1),
          it.description || '—',
          it.hsnSac || '—',
          `${formatQtyClean(it.qty)}${it.unit ? ` ${it.unit}` : ''}`,
          `${curSym}${formatNumberIN(it.rate)}`,
          `${curSym}${formatNumberIN(it.taxableValue)}`,
          `${it.gstRate}%`,
          `${curSym}${formatNumberIN(it.lineTotal)}`,
        ])
      : [
          [
            '1',
            `${purchase.expenseCategory || docTitle} (Summary Entry)`,
            '—',
            '1',
            `${curSym}${formatNumberIN(purchase.totalTaxable)}`,
            `${curSym}${formatNumberIN(purchase.totalTaxable)}`,
            purchase.totalTaxable > 0
              ? `${Math.round((purchase.totalGst / purchase.totalTaxable) * 100)}%`
              : '0%',
            `${curSym}${formatNumberIN(purchase.totalTaxable + purchase.totalGst)}`,
          ],
        ];

  autoTable(pdf, {
    startY: y,
    tableWidth: cw,
    head: [['#', 'Description', 'HSN/SAC', 'Qty', 'Rate', 'Taxable', 'GST%', 'Line Total']],
    body: pBody,
    theme: 'grid',
    showHead: 'everyPage',
    styles: {
      font: fontName,
      fontSize: 7.7,
      cellPadding: { top: 5.5, right: 4.5, bottom: 5.5, left: 4.5 },
      minCellHeight: 22,
      textColor: INK,
      lineColor: GRID,
      lineWidth: 0.45,
      valign: 'middle',
      overflow: 'linebreak',
    },
    headStyles: {
      font: fontName,
      fillColor: PRIMARY,
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      fontSize: 7.4,
      minCellHeight: 22,
      lineColor: DIVIDER,
      lineWidth: 0.45,
    },
    columnStyles: {
      0: { halign: 'center', cellWidth: 26 },
      1: { halign: 'left', cellWidth: cw - 392 },
      2: { halign: 'center', cellWidth: 56 },
      3: { halign: 'right', cellWidth: 52 },
      4: { halign: 'right', cellWidth: 66 },
      5: { halign: 'right', cellWidth: 72 },
      6: { halign: 'right', cellWidth: 42 },
      7: { halign: 'right', cellWidth: 78, fontStyle: 'bold' },
    },
    didDrawCell: (data) => {
      const { cell, column } = data;
      if (column.index === 0) {
        drawLineSafe(pdf, cell.x, cell.y, cell.x, cell.y + cell.height, PRIMARY, 1.3);
      }
      if (column.index === 7) {
        drawLineSafe(pdf, cell.x + cell.width, cell.y, cell.x + cell.width, cell.y + cell.height, PRIMARY, 1.3);
      }
    },
    margin: { left: m, right: m, top: m, bottom: m + 18 },
  });

  y = (pdf as jsPDF & { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY || y + 90;

  // 4. AMOUNT IN WORDS & NOTES (7/12) | TOTALS BOX (5/12)
  const col7X = m + (cw * 7) / 12;
  const col7W = (cw * 7) / 12;
  const col5W = (cw * 5) / 12;

  const totalsRows: [string, string][] = [
    ['Taxable Value:', `${curSym}${formatNumberIN(purchase.totalTaxable)}`],
  ];
  if (purchase.isInterState) {
    totalsRows.push(['IGST:', `${curSym}${formatNumberIN(purchase.totalIgst)}`]);
  } else {
    totalsRows.push(['CGST:', `${curSym}${formatNumberIN(purchase.totalCgst)}`]);
    totalsRows.push(['SGST / UTGST:', `${curSym}${formatNumberIN(purchase.totalSgst)}`]);
  }
  if (purchase.additionalCharges !== 0) {
    totalsRows.push(['Additional Charges:', `${curSym}${formatNumberIN(purchase.additionalCharges)}`]);
  }
  totalsRows.push([
    'Round Off:',
    `${purchase.roundOff >= 0 ? '+' : ''}${curSym}${formatNumberIN(Math.abs(purchase.roundOff))}`,
  ]);

  const wordsText = numberToIndianWords(purchase.grandTotal, curCode);
  pdf.setFont(fontName, 'bold');
  pdf.setFontSize(8.4);
  const wordLines = pdf.splitTextToSize(wordsText, col7W - padX * 2) as string[];
  pdf.setFont(fontName, 'normal');
  pdf.setFontSize(7.7);
  const noteLines = purchase.notes ? (pdf.splitTextToSize(purchase.notes, col7W - padX * 2) as string[]) : [];

  const sec4LeftH = 14 + wordLines.length * 11 + (noteLines.length ? 16 + noteLines.length * 10.2 : 0) + 14;
  const sec4RightH = totalsRows.length * 13.5 + 42;
  const sec4H = Math.max(sec4LeftH, sec4RightH) + 12;
  const sec5H = 92;

  if (y + sec4H + sec5H + 20 > ph - m) {
    pdf.addPage();
    y = m;
    drawLineSafe(pdf, m, y, m + cw, y, PRIMARY, 1.3);
  }

  let wy = y + 15;
  pdf.setFont(fontName, 'bold');
  pdf.setFontSize(7);
  pdf.setTextColor(PRIMARY[0], PRIMARY[1], PRIMARY[2]);
  pdf.text('AMOUNT IN WORDS', m + padX, wy);
  wy += 12;
  pdf.setFont(fontName, 'bold');
  pdf.setFontSize(8.4);
  pdf.setTextColor(INK[0], INK[1], INK[2]);
  wordLines.forEach((ln) => {
    pdf.text(ln, m + padX, wy);
    wy += 11;
  });
  if (noteLines.length) {
    wy += 6;
    pdf.setFont(fontName, 'bold');
    pdf.setFontSize(7);
    pdf.setTextColor(PRIMARY[0], PRIMARY[1], PRIMARY[2]);
    pdf.text('NOTES', m + padX, wy);
    wy += 11;
    pdf.setFont(fontName, 'normal');
    pdf.setFontSize(7.7);
    pdf.setTextColor(BODY[0], BODY[1], BODY[2]);
    noteLines.forEach((ln) => {
      pdf.text(ln, m + padX, wy);
      wy += 10.2;
    });
  }

  let py = y + 16;
  pdf.setFontSize(8);
  totalsRows.forEach(([lbl, val]) => {
    pdf.setFont(fontName, 'normal');
    pdf.setTextColor(BODY[0], BODY[1], BODY[2]);
    pdf.text(lbl, col7X + padX, py);
    pdf.setTextColor(INK[0], INK[1], INK[2]);
    pdf.text(val, m + cw - padX, py, { align: 'right' });
    py += 13.5;
  });

  const gtBarH = 25;
  const gtBarY = y + sec4H - 10 - gtBarH;
  pdf.setFillColor(TINT[0], TINT[1], TINT[2]);
  pdf.rect(col7X + padX, gtBarY, col5W - padX * 2, gtBarH, 'F');
  drawLineSafe(pdf, col7X + padX, gtBarY, m + cw - padX, gtBarY, PRIMARY, 1.3);
  drawLineSafe(pdf, col7X + padX, gtBarY + gtBarH, m + cw - padX, gtBarY + gtBarH, PRIMARY, 0.8);
  pdf.setFont(fontName, 'bold');
  pdf.setFontSize(9);
  pdf.setTextColor(PRIMARY[0], PRIMARY[1], PRIMARY[2]);
  pdf.text('GRAND TOTAL:', col7X + padX + 6, gtBarY + 16);
  pdf.setFontSize(10);
  pdf.text(`${curSym}${formatNumberIN(purchase.grandTotal)}`, m + cw - padX - 6, gtBarY + 16, { align: 'right' });

  drawLineSafe(pdf, col7X, y, col7X, y + sec4H, GRID, 0.6);
  drawLineSafe(pdf, m, y, m, y + sec4H, PRIMARY, 1.3);
  drawLineSafe(pdf, m + cw, y, m + cw, y + sec4H, PRIMARY, 1.3);
  drawLineSafe(pdf, m, y + sec4H, m + cw, y + sec4H, PRIMARY, 0.9);
  y += sec4H;

  // 5. SIGNATORY BLOCK WITH SAVED SIGNATURE
  pdf.setFont(fontName, 'normal');
  pdf.setFontSize(7.5);
  pdf.setTextColor(MUTED[0], MUTED[1], MUTED[2]);
  pdf.text('Recorded for accounting & GST Input Tax Credit verification.', m + padX, y + 18);

  const sigRightX = m + cw - padX;
  pdf.setFont(fontName, 'bold');
  pdf.setFontSize(8.4);
  pdf.setTextColor(INK[0], INK[1], INK[2]);
  pdf.text(`For ${company?.legalName || 'Company'}`, sigRightX, y + 16, {
    align: 'right',
    maxWidth: col5W - padX * 2,
  });

  const sigNameY = y + sec5H - 11;
  const sigRuleY = sigNameY - 11;
  if (sigImg) {
    const dim = fitWithin(sigImg.width, sigImg.height, 132, 40);
    pdf.addImage(sigImg.dataUrl, sigImg.format, sigRightX - dim.w, sigRuleY - dim.h - 4, dim.w, dim.h);
  }
  const sigNameText = company?.signatoryName || 'Authorised Signatory';
  pdf.setFont(fontName, 'bold');
  pdf.setFontSize(7.9);
  const sigRuleW = Math.max(pdf.getTextWidth(sigNameText) + 32, 118);
  drawLineSafe(pdf, sigRightX - sigRuleW, sigRuleY, sigRightX, sigRuleY, PRIMARY, 0.8);
  pdf.setTextColor(PRIMARY[0], PRIMARY[1], PRIMARY[2]);
  pdf.text(sigNameText, sigRightX, sigNameY, { align: 'right' });

  drawLineSafe(pdf, col7X, y, col7X, y + sec5H, GRID, 0.6);
  drawLineSafe(pdf, m, y, m, y + sec5H, PRIMARY, 1.3);
  drawLineSafe(pdf, m + cw, y, m + cw, y + sec5H, PRIMARY, 1.3);
  drawLineSafe(pdf, m, y + sec5H, m + cw, y + sec5H, PRIMARY, 1.3);
  y += sec5H;

  pdf.setFont(fontName, 'italic');
  pdf.setFontSize(7.4);
  pdf.setTextColor(MUTED[0], MUTED[1], MUTED[2]);
  pdf.text('This is a computer-generated voucher.', pw / 2, y + 13, { align: 'center' });

  const safeNum = (purchase.invoiceNumber || 'Purchase').replace(/[^a-zA-Z0-9_-]/g, '_');
  pdf.save(`Purchase_${safeNum}.pdf`);
}

export interface BusinessOverviewPdfData {
  periodLabel: string;
  financialYear: string;
  kpis: { label: string; value: string; sub?: string }[];
  channelRows: {
    channel: string;
    orders: number;
    gross: number;
    returns: number;
    returnRate: number;
    netTaxable: number;
    gst: number;
  }[];
  topHsnRows: {
    hsn: string;
    qty: number;
    gross: number;
    returns: number;
    returnRate: number;
    netTaxable: number;
    tax: number;
  }[];
  topStateRows: {
    state: string;
    orders: number;
    gross: number;
    returns: number;
    returnRate: number;
    netTaxable: number;
  }[];
  weekdayRows: {
    day: string;
    orders: number;
    revenue: number;
    avgOrder: number;
  }[];
  financialSummaryPairs: [string, string][];
  gstSummaryPairs: [string, string][];
  highlightsGood: string[];
  highlightsAttention: string[];
  managementNote?: string;
}

export async function exportBusinessOverviewPdf(
  company: Company | null,
  payload: BusinessOverviewPdfData,
  fileName: string
): Promise<void> {
  const [fonts, logoImg, sigImg] = await Promise.all([
    loadUnicodeFonts(),
    loadImageForPdf(company?.logoDataUrl),
    loadImageForPdf(company?.signatureDataUrl),
  ]);

  const pdf = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4' });
  const fontName = registerUnicodeFont(pdf, fonts);
  const { symbol: curSym, code: curCode } = getPdfCurrency(company);
  const pw = pdf.internal.pageSize.getWidth();
  const ph = pdf.internal.pageSize.getHeight();
  const m = 28;
  const cw = pw - m * 2;

  const theme = resolveInvoiceTheme(company, 'TAX_INVOICE');
  const PRIMARY: [number, number, number] = theme.primaryRgb;
  const TINT: [number, number, number] = theme.tintRgb;
  const INK: [number, number, number] = [15, 31, 46];
  const BODY: [number, number, number] = [51, 65, 85];
  const MUTED: [number, number, number] = [100, 116, 139];
  const GRID: [number, number, number] = [226, 232, 240];
  const GREEN: [number, number, number] = [21, 128, 61];
  const GREEN_BG: [number, number, number] = [240, 253, 244];
  const AMBER: [number, number, number] = [180, 83, 9];
  const AMBER_BG: [number, number, number] = [255, 251, 235];

  const fmtAmt = (n: number) => `${curSym}${formatNumberIN(n)}`;

  let y = m;

  const ensureSpace = (needed: number) => {
    if (y + needed > ph - 44) {
      pdf.addPage();
      y = m;
    }
  };

  const sectionHeading = (title: string, subtitle?: string) => {
    ensureSpace(34);
    pdf.setFillColor(TINT[0], TINT[1], TINT[2]);
    pdf.rect(m, y, cw, 20, 'F');
    drawLineSafe(pdf, m, y, m, y + 20, PRIMARY, 2.2);
    pdf.setFont(fontName, 'bold');
    pdf.setFontSize(9.2);
    pdf.setTextColor(PRIMARY[0], PRIMARY[1], PRIMARY[2]);
    pdf.text(title.toUpperCase(), m + 8, y + 13.5);
    if (subtitle) {
      pdf.setFont(fontName, 'normal');
      pdf.setFontSize(7.4);
      pdf.setTextColor(MUTED[0], MUTED[1], MUTED[2]);
      pdf.text(subtitle, m + cw - 6, y + 13.2, { align: 'right' });
    }
    y += 26;
  };

  // --- PAGE 1 HEADER BAND ---
  pdf.setFillColor(PRIMARY[0], PRIMARY[1], PRIMARY[2]);
  pdf.rect(m, y, cw, 5, 'F');
  y += 5;

  const compUpper = (company?.legalName || 'LekhaBooks ERP').toUpperCase();
  const compMeta = [
    company?.gstin ? `GSTIN: ${company.gstin}` : '',
    company?.state ? `${company.state}${company.stateCode ? ` (${company.stateCode})` : ''}` : '',
    company?.phone ? `Ph: ${company.phone}` : '',
    company?.email || '',
  ]
    .filter(Boolean)
    .join('  |  ');

  const headerH = 62;
  pdf.setFillColor(255, 255, 255);
  pdf.rect(m, y, cw, headerH, 'F');
  drawLineSafe(pdf, m, y, m, y + headerH, GRID, 0.8);
  drawLineSafe(pdf, m + cw, y, m + cw, y + headerH, GRID, 0.8);
  drawLineSafe(pdf, m, y + headerH, m + cw, y + headerH, PRIMARY, 1.1);

  let textStartX = m + 14;
  if (logoImg) {
    const dim = fitWithin(logoImg.width, logoImg.height, 40, 36);
    pdf.addImage(logoImg.dataUrl, logoImg.format, m + 12, y + (headerH - dim.h) / 2, dim.w, dim.h);
    textStartX = m + 18 + dim.w;
  }

  pdf.setFont(fontName, 'bold');
  pdf.setFontSize(13.5);
  pdf.setTextColor(INK[0], INK[1], INK[2]);
  pdf.text(compUpper, textStartX, y + 23, { maxWidth: cw * 0.62 });

  pdf.setFont(fontName, 'normal');
  pdf.setFontSize(7.4);
  pdf.setTextColor(MUTED[0], MUTED[1], MUTED[2]);
  if (company?.address) {
    const addrLine = pdf.splitTextToSize(company.address, cw * 0.62)[0] || '';
    pdf.text(addrLine, textStartX, y + 36);
  }
  if (compMeta) {
    pdf.text(compMeta, textStartX, y + 48, { maxWidth: cw * 0.66 });
  }

  // Right title badge
  pdf.setFont(fontName, 'bold');
  pdf.setFontSize(10.5);
  pdf.setTextColor(PRIMARY[0], PRIMARY[1], PRIMARY[2]);
  pdf.text('EXECUTIVE BUSINESS OVERVIEW', m + cw - 12, y + 22, { align: 'right' });
  pdf.setFont(fontName, 'normal');
  pdf.setFontSize(8.2);
  pdf.setTextColor(BODY[0], BODY[1], BODY[2]);
  pdf.text(payload.periodLabel, m + cw - 12, y + 36, { align: 'right' });
  pdf.setFontSize(7.2);
  pdf.setTextColor(MUTED[0], MUTED[1], MUTED[2]);
  pdf.text(`Prepared: ${formatDateDDMMMYYYY(new Date().toISOString().slice(0, 10))}  ·  ${curCode}`, m + cw - 12, y + 48, {
    align: 'right',
  });

  y += headerH + 12;

  // --- EXECUTIVE KPI GRID (2 rows x 4 cols) ---
  sectionHeading('Executive Financial Snapshot', `FY ${payload.financialYear}`);
  const cols = 4;
  const gap = 8;
  const tileW = (cw - gap * (cols - 1)) / cols;
  const tileH = 44;
  payload.kpis.slice(0, 8).forEach((kpi, idx) => {
    const r = Math.floor(idx / cols);
    const c = idx % cols;
    const tx = m + c * (tileW + gap);
    const ty = y + r * (tileH + 7);
    pdf.setFillColor(248, 250, 252);
    pdf.roundedRect(tx, ty, tileW, tileH, 3, 3, 'F');
    pdf.setDrawColor(GRID[0], GRID[1], GRID[2]);
    pdf.setLineWidth(0.6);
    pdf.roundedRect(tx, ty, tileW, tileH, 3, 3, 'S');
    drawLineSafe(pdf, tx, ty + 4, tx, ty + tileH - 4, PRIMARY, 1.8);

    pdf.setFont(fontName, 'normal');
    pdf.setFontSize(6.9);
    pdf.setTextColor(MUTED[0], MUTED[1], MUTED[2]);
    pdf.text(kpi.label.toUpperCase(), tx + 8, ty + 13, { maxWidth: tileW - 14 });

    pdf.setFont(fontName, 'bold');
    pdf.setFontSize(10.5);
    pdf.setTextColor(INK[0], INK[1], INK[2]);
    pdf.text(normalizeCellText(kpi.value, curSym), tx + 8, ty + 27, { maxWidth: tileW - 12 });

    if (kpi.sub) {
      pdf.setFont(fontName, 'normal');
      pdf.setFontSize(6.6);
      pdf.setTextColor(MUTED[0], MUTED[1], MUTED[2]);
      pdf.text(normalizeCellText(kpi.sub, curSym), tx + 8, ty + 38, { maxWidth: tileW - 12 });
    }
  });
  const kpiRowsCount = Math.ceil(Math.min(payload.kpis.length, 8) / cols);
  y += kpiRowsCount * (tileH + 7) + 8;

  // --- SIDE-BY-SIDE FINANCIAL & GST SUMMARY BOXES ---
  const halfW = (cw - 10) / 2;
  const maxPairs = Math.max(payload.financialSummaryPairs.length, payload.gstSummaryPairs.length, 1);
  const boxH = 22 + maxPairs * 14 + 8;
  ensureSpace(boxH + 10);

  const drawSummaryBox = (bx: number, heading: string, pairs: [string, string][]) => {
    pdf.setFillColor(255, 255, 255);
    pdf.rect(bx, y, halfW, boxH, 'F');
    pdf.setDrawColor(GRID[0], GRID[1], GRID[2]);
    pdf.setLineWidth(0.7);
    pdf.rect(bx, y, halfW, boxH, 'S');
    pdf.setFillColor(TINT[0], TINT[1], TINT[2]);
    pdf.rect(bx, y, halfW, 18, 'F');
    pdf.setFont(fontName, 'bold');
    pdf.setFontSize(7.8);
    pdf.setTextColor(PRIMARY[0], PRIMARY[1], PRIMARY[2]);
    pdf.text(heading.toUpperCase(), bx + 8, y + 12);

    let py = y + 31;
    pairs.forEach(([label, val], i) => {
      const isLast = i === pairs.length - 1;
      if (isLast) {
        drawLineSafe(pdf, bx + 6, py - 9, bx + halfW - 6, py - 9, GRID, 0.7);
      }
      pdf.setFont(fontName, isLast ? 'bold' : 'normal');
      pdf.setFontSize(7.6);
      pdf.setTextColor(isLast ? INK[0] : BODY[0], isLast ? INK[1] : BODY[1], isLast ? INK[2] : BODY[2]);
      pdf.text(label, bx + 8, py, { maxWidth: halfW * 0.58 });
      pdf.setTextColor(isLast ? PRIMARY[0] : INK[0], isLast ? PRIMARY[1] : INK[1], isLast ? PRIMARY[2] : INK[2]);
      pdf.text(normalizeCellText(val, curSym), bx + halfW - 8, py, { align: 'right' });
      py += 14;
    });
  };

  drawSummaryBox(m, 'Sales, Purchases & Profit Summary', payload.financialSummaryPairs);
  drawSummaryBox(m + halfW + 10, 'GST Liability, ITC & Payments', payload.gstSummaryPairs);
  y += boxH + 14;

  // --- VECTOR CHARTS: CHANNEL SPLIT & WEEKDAY SALES ---
  const chartH = 112;
  ensureSpace(chartH + 34);
  sectionHeading('Visual Sales Performance', 'Channel Revenue & Day-of-Week Velocity');

  // Left vector chart: Top Channels horizontal bar chart
  const chartBoxW = halfW;
  pdf.setDrawColor(GRID[0], GRID[1], GRID[2]);
  pdf.rect(m, y, chartBoxW, chartH, 'S');
  pdf.setFont(fontName, 'bold');
  pdf.setFontSize(7.8);
  pdf.setTextColor(INK[0], INK[1], INK[2]);
  pdf.text('Net Revenue by Channel', m + 8, y + 13);

  const chItems = payload.channelRows.slice(0, 5);
  const maxCh = Math.max(...chItems.map((c) => Math.max(0, c.netTaxable)), 1);
  let cy = y + 26;
  chItems.forEach((c) => {
    const labelW = 74;
    const barAreaW = chartBoxW - labelW - 68;
    const bw = Math.max(2, (Math.max(0, c.netTaxable) / maxCh) * barAreaW);
    pdf.setFont(fontName, 'normal');
    pdf.setFontSize(7);
    pdf.setTextColor(BODY[0], BODY[1], BODY[2]);
    pdf.text(c.channel.slice(0, 14), m + 8, cy + 7.5);
    pdf.setFillColor(241, 245, 249);
    pdf.rect(m + labelW, cy, barAreaW, 9, 'F');
    pdf.setFillColor(PRIMARY[0], PRIMARY[1], PRIMARY[2]);
    pdf.rect(m + labelW, cy, bw, 9, 'F');
    pdf.setFont(fontName, 'bold');
    pdf.setFontSize(6.6);
    pdf.setTextColor(INK[0], INK[1], INK[2]);
    pdf.text(fmtAmt(c.netTaxable), m + chartBoxW - 6, cy + 7.5, { align: 'right' });
    cy += 16;
  });
  if (chItems.length === 0) {
    pdf.setFont(fontName, 'normal');
    pdf.setFontSize(7.5);
    pdf.setTextColor(MUTED[0], MUTED[1], MUTED[2]);
    pdf.text('No channel sales recorded.', m + chartBoxW / 2, y + chartH / 2, { align: 'center' });
  }

  // Right vector chart: Weekday vertical bars
  const wx = m + halfW + 10;
  pdf.setDrawColor(GRID[0], GRID[1], GRID[2]);
  pdf.rect(wx, y, chartBoxW, chartH, 'S');
  pdf.setFont(fontName, 'bold');
  pdf.setFontSize(7.8);
  pdf.setTextColor(INK[0], INK[1], INK[2]);
  pdf.text('Sales by Day of Week', wx + 8, y + 13);

  const wDays = payload.weekdayRows;
  const maxDay = Math.max(...wDays.map((d) => d.revenue), 1);
  const slotW = (chartBoxW - 24) / Math.max(wDays.length, 1);
  const maxBarH = 62;
  const baseLineY = y + chartH - 20;
  drawLineSafe(pdf, wx + 10, baseLineY, wx + chartBoxW - 10, baseLineY, GRID, 0.7);
  wDays.forEach((d, idx) => {
    const bh = d.revenue > 0 ? Math.max(3, (d.revenue / maxDay) * maxBarH) : 0;
    const isBest = d.revenue > 0 && d.revenue === maxDay;
    const bx = wx + 12 + idx * slotW + slotW * 0.18;
    const bw = slotW * 0.64;
    if (bh > 0) {
      pdf.setFillColor(
        isBest ? GREEN[0] : PRIMARY[0],
        isBest ? GREEN[1] : PRIMARY[1],
        isBest ? GREEN[2] : PRIMARY[2]
      );
      pdf.rect(bx, baseLineY - bh, bw, bh, 'F');
    }
    pdf.setFont(fontName, isBest ? 'bold' : 'normal');
    pdf.setFontSize(6.6);
    pdf.setTextColor(isBest ? GREEN[0] : MUTED[0], isBest ? GREEN[1] : MUTED[1], isBest ? GREEN[2] : MUTED[2]);
    pdf.text(d.day.slice(0, 3), bx + bw / 2, baseLineY + 10, { align: 'center' });
  });
  y += chartH + 14;

  // --- CHANNEL PERFORMANCE TABLE ---
  if (payload.channelRows.length > 0) {
    ensureSpace(80);
    sectionHeading('Channel & E-Commerce Performance Breakdown');
    autoTable(pdf, {
      startY: y,
      margin: { left: m, right: m },
      theme: 'grid',
      styles: { font: fontName, fontSize: 7.5, cellPadding: 4, textColor: INK, lineColor: GRID, lineWidth: 0.5 },
      headStyles: { fillColor: PRIMARY, textColor: [255, 255, 255], fontStyle: 'bold', fontSize: 7.4 },
      head: [['Channel', 'Orders/Docs', 'Gross Sales', 'Returns', 'Return %', 'Net Taxable', 'GST']],
      body: payload.channelRows.map((c) => [
        c.channel,
        String(c.orders),
        fmtAmt(c.gross),
        fmtAmt(c.returns),
        `${c.returnRate.toFixed(1)}%`,
        fmtAmt(c.netTaxable),
        fmtAmt(c.gst),
      ]),
      columnStyles: {
        1: { halign: 'right' },
        2: { halign: 'right' },
        3: { halign: 'right' },
        4: { halign: 'right' },
        5: { halign: 'right' },
        6: { halign: 'right' },
      },
    });
    y = ((pdf as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY || y) + 14;
  }

  // --- TOP PRODUCTS / HSN TABLE ---
  if (payload.topHsnRows.length > 0) {
    ensureSpace(90);
    sectionHeading('Top Products / HSN Codes', `Top ${Math.min(payload.topHsnRows.length, 10)} by net revenue`);
    autoTable(pdf, {
      startY: y,
      margin: { left: m, right: m },
      theme: 'grid',
      styles: { font: fontName, fontSize: 7.4, cellPadding: 4, textColor: INK, lineColor: GRID, lineWidth: 0.5 },
      headStyles: { fillColor: PRIMARY, textColor: [255, 255, 255], fontStyle: 'bold', fontSize: 7.3 },
      head: [['HSN / SAC', 'Qty Sold', 'Gross Sales', 'Returns', 'Return %', 'Net Taxable', 'GST']],
      body: payload.topHsnRows.slice(0, 10).map((h) => [
        h.hsn,
        formatQtyClean(h.qty),
        fmtAmt(h.gross),
        fmtAmt(h.returns),
        `${h.returnRate.toFixed(1)}%`,
        fmtAmt(h.netTaxable),
        fmtAmt(h.tax),
      ]),
      columnStyles: {
        1: { halign: 'right' },
        2: { halign: 'right' },
        3: { halign: 'right' },
        4: { halign: 'right' },
        5: { halign: 'right' },
        6: { halign: 'right' },
      },
    });
    y = ((pdf as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY || y) + 14;
  }

  // --- TOP STATES TABLE ---
  if (payload.topStateRows.length > 0) {
    ensureSpace(90);
    sectionHeading('Top States (Place of Supply)', `Top ${Math.min(payload.topStateRows.length, 10)} markets`);
    autoTable(pdf, {
      startY: y,
      margin: { left: m, right: m },
      theme: 'grid',
      styles: { font: fontName, fontSize: 7.4, cellPadding: 4, textColor: INK, lineColor: GRID, lineWidth: 0.5 },
      headStyles: { fillColor: PRIMARY, textColor: [255, 255, 255], fontStyle: 'bold', fontSize: 7.3 },
      head: [['State', 'Orders', 'Gross Sales', 'Returns', 'Return %', 'Net Taxable']],
      body: payload.topStateRows.slice(0, 10).map((s) => [
        s.state,
        String(s.orders),
        fmtAmt(s.gross),
        fmtAmt(s.returns),
        `${s.returnRate.toFixed(1)}%`,
        fmtAmt(s.netTaxable),
      ]),
      columnStyles: {
        1: { halign: 'right' },
        2: { halign: 'right' },
        3: { halign: 'right' },
        4: { halign: 'right' },
        5: { halign: 'right' },
      },
    });
    y = ((pdf as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY || y) + 14;
  }

  // --- MANAGEMENT INSIGHTS: WHAT WENT WELL & REQUIRES ATTENTION ---
  const goodLines = payload.highlightsGood.flatMap((t) =>
    (pdf.splitTextToSize(`• ${normalizeCellText(t, curSym)}`, halfW - 18) as string[])
  );
  const attnLines = payload.highlightsAttention.flatMap((t) =>
    (pdf.splitTextToSize(`• ${normalizeCellText(t, curSym)}`, halfW - 18) as string[])
  );
  const insightH = 26 + Math.max(goodLines.length, attnLines.length, 2) * 11 + 10;
  ensureSpace(insightH + 34);
  sectionHeading('Management Insights & Action Points');

  const drawInsightCard = (
    bx: number,
    heading: string,
    lines: string[],
    bg: [number, number, number],
    accent: [number, number, number]
  ) => {
    pdf.setFillColor(bg[0], bg[1], bg[2]);
    pdf.roundedRect(bx, y, halfW, insightH, 3, 3, 'F');
    pdf.setDrawColor(accent[0], accent[1], accent[2]);
    pdf.setLineWidth(0.7);
    pdf.roundedRect(bx, y, halfW, insightH, 3, 3, 'S');
    pdf.setFont(fontName, 'bold');
    pdf.setFontSize(8);
    pdf.setTextColor(accent[0], accent[1], accent[2]);
    pdf.text(heading.toUpperCase(), bx + 9, y + 15);

    pdf.setFont(fontName, 'normal');
    pdf.setFontSize(7.4);
    pdf.setTextColor(INK[0], INK[1], INK[2]);
    let ly = y + 28;
    lines.forEach((ln) => {
      pdf.text(ln, bx + 9, ly);
      ly += 11;
    });
  };

  drawInsightCard(
    m,
    'What Went Well',
    goodLines.length ? goodLines : ['• Positive operational data is building for this period.'],
    GREEN_BG,
    GREEN
  );
  drawInsightCard(
    m + halfW + 10,
    'Requires Attention',
    attnLines.length ? attnLines : ['• No critical risk flags detected for this period.'],
    AMBER_BG,
    AMBER
  );
  y += insightH + 14;

  // --- OPTIONAL MANAGEMENT NOTE ---
  if (payload.managementNote && payload.managementNote.trim()) {
    const noteLines = pdf.splitTextToSize(normalizeCellText(payload.managementNote.trim(), curSym), cw - 18) as string[];
    const noteH = 24 + noteLines.length * 10.5;
    ensureSpace(noteH + 12);
    pdf.setFillColor(248, 250, 252);
    pdf.rect(m, y, cw, noteH, 'F');
    pdf.setDrawColor(GRID[0], GRID[1], GRID[2]);
    pdf.rect(m, y, cw, noteH, 'S');
    pdf.setFont(fontName, 'bold');
    pdf.setFontSize(7.6);
    pdf.setTextColor(PRIMARY[0], PRIMARY[1], PRIMARY[2]);
    pdf.text('MANAGEMENT COMMENTARY / REMARKS', m + 9, y + 13);
    pdf.setFont(fontName, 'normal');
    pdf.setFontSize(7.5);
    pdf.setTextColor(BODY[0], BODY[1], BODY[2]);
    let ny = y + 24;
    noteLines.forEach((ln) => {
      pdf.text(ln, m + 9, ny);
      ny += 10.5;
    });
    y += noteH + 14;
  }

  // --- SIGNATORY BLOCK ---
  ensureSpace(64);
  const sigRightX = m + cw - 10;
  pdf.setFont(fontName, 'bold');
  pdf.setFontSize(8);
  pdf.setTextColor(INK[0], INK[1], INK[2]);
  pdf.text(`For ${company?.legalName || 'Company'}`, sigRightX, y + 12, { align: 'right' });
  if (sigImg) {
    const dim = fitWithin(sigImg.width, sigImg.height, 120, 32);
    pdf.addImage(sigImg.dataUrl, sigImg.format, sigRightX - dim.w, y + 16, dim.w, dim.h);
  }
  const sigNameText = company?.signatoryName || 'Authorised Signatory';
  drawLineSafe(pdf, sigRightX - 130, y + 50, sigRightX, y + 50, PRIMARY, 0.8);
  pdf.setFont(fontName, 'bold');
  pdf.setFontSize(7.6);
  pdf.setTextColor(PRIMARY[0], PRIMARY[1], PRIMARY[2]);
  pdf.text(sigNameText, sigRightX, y + 60, { align: 'right' });

  // --- FOOTER ON EVERY PAGE ---
  const totalPages = pdf.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    pdf.setPage(p);
    drawLineSafe(pdf, m, ph - 28, m + cw, ph - 28, GRID, 0.6);
    pdf.setFont(fontName, 'normal');
    pdf.setFontSize(7);
    pdf.setTextColor(MUTED[0], MUTED[1], MUTED[2]);
    pdf.text(
      `${company?.legalName || 'LekhaBooks ERP'}  |  Confidential Management Report  |  Amounts in ${curCode}`,
      m,
      ph - 16
    );
    pdf.text(`Page ${p} of ${totalPages}`, m + cw, ph - 16, { align: 'right' });
  }

  pdf.save(sanitizePdfFilename(company?.legalName || 'LekhaBooks', fileName));
}

