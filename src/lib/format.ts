import { INDIAN_STATES, type InvoiceLineItem } from '../types/erp.ts';

const SHORT_MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

let _activeCurrencySymbol = '₹';
let _activeCurrencyCode = 'INR';
let _activeCustomFrom = '';
let _activeCustomTo = '';

export function setActiveCurrency(symbol?: string, code?: string): void {
  _activeCurrencySymbol = symbol && symbol.length > 0 ? symbol : '₹';
  _activeCurrencyCode = code && code.trim().length > 0 ? code.trim().toUpperCase() : 'INR';
}

export function getActiveCurrencySymbol(): string {
  return _activeCurrencySymbol;
}

export function getActiveCurrencyCode(): string {
  return _activeCurrencyCode;
}

export function setActiveCustomDateRange(from?: string, to?: string): void {
  _activeCustomFrom = (from || '').trim();
  _activeCustomTo = (to || '').trim();
}

export function getActiveCustomDateRange(): { from: string; to: string } {
  return { from: _activeCustomFrom, to: _activeCustomTo };
}

export function formatINR(value: number, showDecimals = true, symbolOverride?: string): string {
  const num = Number.isFinite(value) ? value : 0;
  const sym = symbolOverride !== undefined ? symbolOverride : _activeCurrencySymbol;
  const prefix = num < 0 ? `-${sym}` : sym;
  const digits = showDecimals ? 2 : 0;
  const locale = sym === '₹' || _activeCurrencyCode === 'INR' ? 'en-IN' : 'en-US';
  const body = Math.abs(num).toLocaleString(locale, {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
  return prefix + body;
}

export function formatNumberIN(value: number, decimals = 2): string {
  const num = Number.isFinite(value) ? value : 0;
  return num.toLocaleString('en-IN', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

export function formatDateDDMMMYYYY(dateInput?: string | Date | null): string {
  if (!dateInput) return '—';
  if (typeof dateInput === 'string') {
    const match = dateInput.trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (match) {
      const m = Number(match[2]) - 1;
      const d = Number(match[3]);
      if (m >= 0 && m < 12 && d >= 1 && d <= 31) {
        return `${String(d).padStart(2, '0')}-${SHORT_MONTH_NAMES[m]}-${match[1]}`;
      }
    }
  }
  const dt = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (Number.isNaN(dt.getTime())) return String(dateInput);
  const dd = String(dt.getDate()).padStart(2, '0');
  const mmm = SHORT_MONTH_NAMES[dt.getMonth()];
  return `${dd}-${mmm}-${dt.getFullYear()}`;
}

export function todayISO(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

export function round2(n: number): number {
  return Math.round((Number(n || 0) + Number.EPSILON) * 100) / 100;
}

export function parseDateToISO(raw: unknown): string {
  if (!raw) return todayISO();
  if (typeof raw === 'number') {
    const epoch = Date.UTC(1899, 11, 30);
    const dt = new Date(epoch + raw * 86400000);
    if (!Number.isNaN(dt.getTime())) return dt.toISOString().slice(0, 10);
  }
  const text = String(raw).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(text)) return text.slice(0, 10);
  const dmy = text.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
  if (dmy) return `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
  const dmony = text.match(/^(\d{1,2})[\/\-]([A-Za-z]{3})[\/\-](\d{4})$/);
  if (dmony) {
    const idx = SHORT_MONTH_NAMES.findIndex((m) => m.toLowerCase() === dmony[2].toLowerCase());
    if (idx >= 0) return `${dmony[3]}-${String(idx + 1).padStart(2, '0')}-${dmony[1].padStart(2, '0')}`;
  }
  const parsed = new Date(text);
  return Number.isNaN(parsed.getTime()) ? todayISO() : parsed.toISOString().slice(0, 10);
}

export function getStateCodeFromName(nameOrCode?: string): { code: string; name: string } {
  if (!nameOrCode) return { code: '27', name: 'Maharashtra' };
  const q = nameOrCode.trim().toLowerCase();
  const byCode = INDIAN_STATES.find((s) => s.code === q || s.code === q.padStart(2, '0'));
  if (byCode) return byCode;
  const byName = INDIAN_STATES.find(
    (s) => s.name.toLowerCase() === q || s.name.toLowerCase().includes(q) || q.includes(s.name.toLowerCase())
  );
  if (byName) return byName;
  if (q.includes('orissa')) return { code: '21', name: 'Odisha' };
  if (q.includes('pondicherry')) return { code: '34', name: 'Puducherry' };
  if (q.includes('uttaranchal')) return { code: '05', name: 'Uttarakhand' };
  if (q.includes('daman') || q.includes('dadra')) return { code: '26', name: 'Dadra & Nagar Haveli and Daman & Diu' };
  if (q.includes('jammu')) return { code: '01', name: 'Jammu & Kashmir' };
  if (q.includes('andaman')) return { code: '35', name: 'Andaman & Nicobar Islands' };
  return { code: '99', name: nameOrCode.trim() };
}

export function calculateInvoiceLine(
  line: Partial<InvoiceLineItem>,
  isInterState: boolean,
  isTaxExempt = false
): InvoiceLineItem {
  const qty = Number(line.qty || 0);
  const rate = Number(line.rate || 0);
  const gross = round2(qty * rate);
  const discountPercent = Number(line.discountPercent || 0);
  const discountAmount = line.discountAmount !== undefined && line.discountPercent === undefined
    ? round2(Number(line.discountAmount))
    : round2((gross * discountPercent) / 100);
  const taxableValue = round2(gross - discountAmount);
  const gstRate = isTaxExempt ? 0 : Number(line.gstRate || 0);
  const taxSum = round2((taxableValue * gstRate) / 100);
  const cgst = isInterState ? 0 : round2(taxSum / 2);
  const sgst = isInterState ? 0 : round2(taxSum - cgst);
  const igst = isInterState ? taxSum : 0;
  return {
    id: line.id || crypto.randomUUID(),
    itemId: line.itemId,
    description: line.description || '',
    hsnSac: line.hsnSac || '',
    qty,
    unit: line.unit || 'PCS',
    rate,
    discountPercent,
    discountAmount,
    taxableValue,
    gstRate,
    cgst,
    sgst,
    igst,
    lineTotal: round2(taxableValue + cgst + sgst + igst),
  };
}

export function numberToIndianWords(amount: number, currencyCodeOverride?: string): string {
  const units = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
  const decades = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
  const pairWords = (x: number): string => (x < 20 ? units[x] : `${decades[Math.floor(x / 10)]}${x % 10 ? ' ' + units[x % 10] : ''}`);
  const belowThousand = (x: number): string => {
    const hundreds = Math.floor(x / 100);
    const tail = x % 100;
    return [hundreds ? `${units[hundreds]} Hundred` : '', tail ? pairWords(tail) : ''].filter(Boolean).join(' ');
  };
  const spellInteger = (x: number): string => {
    if (x === 0) return 'Zero';
    const parts: string[] = [];
    const cr = Math.floor(x / 10000000);
    if (cr) parts.push(`${spellInteger(cr)} Crore`);
    const lk = Math.floor((x % 10000000) / 100000);
    if (lk) parts.push(`${pairWords(lk)} Lakh`);
    const th = Math.floor((x % 100000) / 1000);
    if (th) parts.push(`${pairWords(th)} Thousand`);
    const rem = x % 1000;
    if (rem) parts.push(belowThousand(rem));
    return parts.join(' ');
  };
  const code = (currencyCodeOverride || _activeCurrencyCode || 'INR').trim().toUpperCase();
  const unitMap: Record<string, [string, string]> = {
    INR: ['Rupees', 'Paise'],
    USD: ['Dollars', 'Cents'],
    EUR: ['Euros', 'Cents'],
    GBP: ['Pounds', 'Pence'],
    AED: ['Dirhams', 'Fils'],
    SAR: ['Riyals', 'Halalas'],
  };
  const [majorUnit, minorUnit] = unitMap[code] || [code, 'Subunits'];
  const abs = Math.abs(amount);
  const whole = Math.floor(abs);
  const paise = Math.round((abs - whole) * 100);
  const lead = amount < 0 ? 'Minus ' : '';
  const tail = paise > 0 ? ` and ${pairWords(paise)} ${minorUnit}` : '';
  return `${lead}${majorUnit} ${spellInteger(whole)}${tail} Only`;
}

export function sanitizePdfFilename(legalName: string, docNumber: string): string {
  const a = legalName.replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_|_$/g, '');
  const b = docNumber.replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_|_$/g, '');
  return `${a}_${b}.pdf`;
}

export function getFyDateRange(fy: string): { start: string; end: string } {
  const startYear = Number(fy.split('-')[0]) || 2026;
  return { start: `${startYear}-04-01`, end: `${startYear + 1}-03-31` };
}

export function isDateInPeriod(
  dateStr: string,
  fy: string,
  monthFilter: string,
  customFrom?: string,
  customTo?: string
): boolean {
  if (!dateStr) return false;
  if (monthFilter === 'CUSTOM') {
    const from = (customFrom !== undefined ? customFrom : _activeCustomFrom).trim();
    const to = (customTo !== undefined ? customTo : _activeCustomTo).trim();
    if (from && dateStr < from) return false;
    if (to && dateStr > to) return false;
    return true;
  }
  const { start, end } = getFyDateRange(fy);
  if (dateStr < start || dateStr > end) return false;
  if (!monthFilter || monthFilter === 'ALL') return true;
  return dateStr.slice(5, 7) === monthFilter;
}

export function formatPeriodLabel(
  fy: string,
  monthFilter: string,
  customFrom?: string,
  customTo?: string
): string {
  if (monthFilter === 'CUSTOM') {
    const from = (customFrom !== undefined ? customFrom : _activeCustomFrom).trim();
    const to = (customTo !== undefined ? customTo : _activeCustomTo).trim();
    if (from && to) return `${formatDateDDMMMYYYY(from)} to ${formatDateDDMMMYYYY(to)}`;
    if (from) return `From ${formatDateDDMMMYYYY(from)}`;
    if (to) return `Up to ${formatDateDDMMMYYYY(to)}`;
    return `FY ${fy} (Custom)`;
  }
  if (!monthFilter || monthFilter === 'ALL') return `FY ${fy}`;
  const mIdx = Number(monthFilter) - 1;
  const startYr = Number(fy.split('-')[0]) || 2026;
  const yr = Number(monthFilter) >= 4 ? startYr : startYr + 1;
  return `${SHORT_MONTH_NAMES[mIdx] || monthFilter}-${yr} (FY ${fy})`;
}

export function getMonthLabelFromYYYYMM(ym: string): string {
  const match = ym.match(/^(\d{4})-(\d{2})$/);
  if (!match) return ym;
  return `${SHORT_MONTH_NAMES[Number(match[2]) - 1] || match[2]}-${match[1]}`;
}

export function validateGstin(gstin: string): boolean {
  if (!gstin) return true;
  return /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/.test(gstin.trim().toUpperCase());
}

export function simpleHash(input: string): string {
  let hash = 5381;
  for (let i = 0; i < input.length; i++) {
    hash = ((hash << 5) + hash) ^ input.charCodeAt(i);
  }
  return (hash >>> 0).toString(16);
}
