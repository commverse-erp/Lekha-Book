import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  DocStatus,
  ItcEligibility,
  LedgerNature,
  PurchaseDocType,
  SalesChannel,
  SalesDocType,
  StockMovementType,
  UserRole,
  VoucherType,
  type BankAccount,
  type Company,
  type EcoBatch,
  type EcoTransaction,
  type InventoryItem,
  type Ledger,
  type MasterType,
  type Party,
  type PurchaseRecord,
  type SalesInvoice,
  type UserProfile,
  type Voucher,
  type VoucherLine,
} from '../types/erp.ts';
import {
  db,
  ensureFirestoreOnline,
  handleFirestoreError,
  isFirestoreOfflineError,
  OperationType,
} from './firebase.ts';
import { round2, simpleHash, todayISO } from './format.ts';

const safeId = (prefix: string) =>
  `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;

function companyRef(companyId: string, sub: string, id: string) {
  return doc(db, 'companies', companyId, sub, id);
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  if (!v || typeof v !== 'object') return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}

function stripUndefined<T>(val: T): T {
  if (Array.isArray(val)) {
    return val.map((item) => stripUndefined(item)) as unknown as T;
  }
  if (isPlainObject(val)) {
    const out: Record<string, unknown> = {};
    Object.entries(val).forEach(([k, v]) => {
      if (v !== undefined) {
        out[k] = stripUndefined(v);
      }
    });
    return out as T;
  }
  return val;
}

export async function ensureUserProfile(
  uid: string,
  email: string,
  displayName: string
): Promise<void> {
  const path = `users/${uid}`;
  const ref = doc(db, 'users', uid);
  const resolvedName = displayName || email.split('@')[0];

  const attempt = async () => {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      await updateDoc(ref, {
        displayName: resolvedName,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        uid,
        email,
        displayName: resolvedName,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  };

  try {
    await attempt();
  } catch (error) {
    if (isFirestoreOfflineError(error)) {
      await ensureFirestoreOnline();
      await new Promise((r) => setTimeout(r, 900));
      try {
        await attempt();
        return;
      } catch (retryError) {
        if (isFirestoreOfflineError(retryError)) {
          throw retryError;
        }
        handleFirestoreError(retryError, OperationType.WRITE, path);
      }
    }
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export const DEFAULT_LEDGERS_TEMPLATE: {
  code: string;
  name: string;
  group: string;
  nature: LedgerNature;
  isSystem?: boolean;
  isBank?: boolean;
  isCash?: boolean;
  balanceType: 'DR' | 'CR';
}[] = [
  { code: '1001', name: 'Cash in Hand', group: 'Cash-in-Hand', nature: LedgerNature.ASSET, isSystem: true, isCash: true, balanceType: 'DR' },
  { code: '1010', name: 'Primary Bank Account', group: 'Bank Accounts', nature: LedgerNature.ASSET, isSystem: true, isBank: true, balanceType: 'DR' },
  { code: '1100', name: 'Sundry Debtors (Control)', group: 'Sundry Debtors', nature: LedgerNature.ASSET, isSystem: true, balanceType: 'DR' },
  { code: '1150', name: 'E-Commerce Receivables', group: 'Sundry Debtors', nature: LedgerNature.ASSET, isSystem: true, balanceType: 'DR' },
  { code: '1200', name: 'Inventory / Stock-in-Hand', group: 'Current Assets', nature: LedgerNature.ASSET, isSystem: true, balanceType: 'DR' },
  { code: '1301', name: 'Input CGST A/c', group: 'Duties & Taxes (Input)', nature: LedgerNature.ASSET, isSystem: true, balanceType: 'DR' },
  { code: '1302', name: 'Input SGST A/c', group: 'Duties & Taxes (Input)', nature: LedgerNature.ASSET, isSystem: true, balanceType: 'DR' },
  { code: '1303', name: 'Input IGST A/c', group: 'Duties & Taxes (Input)', nature: LedgerNature.ASSET, isSystem: true, balanceType: 'DR' },
  { code: '1500', name: 'Office Equipment & Computers', group: 'Fixed Assets', nature: LedgerNature.ASSET, balanceType: 'DR' },
  { code: '2001', name: 'Sundry Creditors (Control)', group: 'Sundry Creditors', nature: LedgerNature.LIABILITY, isSystem: true, balanceType: 'CR' },
  { code: '2101', name: 'Output CGST A/c', group: 'Duties & Taxes (Output)', nature: LedgerNature.LIABILITY, isSystem: true, balanceType: 'CR' },
  { code: '2102', name: 'Output SGST A/c', group: 'Duties & Taxes (Output)', nature: LedgerNature.LIABILITY, isSystem: true, balanceType: 'CR' },
  { code: '2103', name: 'Output IGST A/c', group: 'Duties & Taxes (Output)', nature: LedgerNature.LIABILITY, isSystem: true, balanceType: 'CR' },
  { code: '2200', name: 'Business Term Loan', group: 'Secured Loans', nature: LedgerNature.LIABILITY, balanceType: 'CR' },
  { code: '3001', name: 'Owner Capital Account', group: 'Capital Account', nature: LedgerNature.EQUITY, isSystem: true, balanceType: 'CR' },
  { code: '3010', name: 'Retained Earnings', group: 'Reserves & Surplus', nature: LedgerNature.EQUITY, isSystem: true, balanceType: 'CR' },
  { code: '4001', name: 'Sales A/c — B2B / Direct', group: 'Sales Accounts', nature: LedgerNature.INCOME, isSystem: true, balanceType: 'CR' },
  { code: '4002', name: 'Sales A/c — E-Commerce', group: 'Sales Accounts', nature: LedgerNature.INCOME, isSystem: true, balanceType: 'CR' },
  { code: '4003', name: 'Sales Returns A/c', group: 'Sales Accounts', nature: LedgerNature.INCOME, isSystem: true, balanceType: 'CR' },
  { code: '4100', name: 'Freight & Other Charges Recovered', group: 'Indirect Income', nature: LedgerNature.INCOME, isSystem: true, balanceType: 'CR' },
  { code: '4200', name: 'Round Off A/c', group: 'Indirect Income', nature: LedgerNature.INCOME, isSystem: true, balanceType: 'CR' },
  { code: '5001', name: 'Purchases A/c', group: 'Purchase Accounts', nature: LedgerNature.EXPENSE, isSystem: true, balanceType: 'DR' },
  { code: '5002', name: 'Purchase Returns A/c', group: 'Purchase Accounts', nature: LedgerNature.EXPENSE, isSystem: true, balanceType: 'DR' },
  { code: '5101', name: 'Rent Expense', group: 'Indirect Expenses', nature: LedgerNature.EXPENSE, balanceType: 'DR' },
  { code: '5102', name: 'Salary & Wages', group: 'Indirect Expenses', nature: LedgerNature.EXPENSE, balanceType: 'DR' },
  { code: '5103', name: 'Electricity & Utilities', group: 'Indirect Expenses', nature: LedgerNature.EXPENSE, balanceType: 'DR' },
  { code: '5104', name: 'Professional Fees', group: 'Indirect Expenses', nature: LedgerNature.EXPENSE, balanceType: 'DR' },
  { code: '5105', name: 'Travelling & Conveyance', group: 'Indirect Expenses', nature: LedgerNature.EXPENSE, balanceType: 'DR' },
  { code: '5106', name: 'Office Expenses', group: 'Indirect Expenses', nature: LedgerNature.EXPENSE, balanceType: 'DR' },
  { code: '5107', name: 'Repairs & Maintenance', group: 'Indirect Expenses', nature: LedgerNature.EXPENSE, balanceType: 'DR' },
  { code: '5108', name: 'Advertising & Marketing', group: 'Indirect Expenses', nature: LedgerNature.EXPENSE, balanceType: 'DR' },
  { code: '5109', name: 'Bank Charges', group: 'Indirect Expenses', nature: LedgerNature.EXPENSE, balanceType: 'DR' },
  { code: '5110', name: 'Other Expenses', group: 'Indirect Expenses', nature: LedgerNature.EXPENSE, balanceType: 'DR' },
];

export async function createCompanyWithDefaults(
  uid: string,
  email: string,
  displayName: string,
  input: {
    legalName: string;
    tradeName?: string;
    gstin?: string;
    pan?: string;
    address?: string;
    state: string;
    stateCode: string;
    phone?: string;
    bankName?: string;
    bankAccountNo?: string;
    bankIfsc?: string;
    bankBranch?: string;
    signatoryName?: string;
    activeFinancialYear: string;
    invoicePrefix?: string;
  }
): Promise<string> {
  const companyId = safeId('cmp');
  try {
    // Batch 1: Company + Owner member + user access index
    const b1 = writeBatch(db);
    b1.set(doc(db, 'companies', companyId), {
      ownerId: uid,
      legalName: input.legalName.trim(),
      tradeName: (input.tradeName || input.legalName).trim(),
      gstin: (input.gstin || '').trim().toUpperCase(),
      pan: (input.pan || '').trim().toUpperCase(),
      address: (input.address || '').trim(),
      state: input.state,
      stateCode: input.stateCode,
      email,
      phone: (input.phone || '').trim(),
      bankName: (input.bankName || 'HDFC Bank Ltd').trim(),
      bankAccountNo: (input.bankAccountNo || '').trim(),
      bankIfsc: (input.bankIfsc || '').trim().toUpperCase(),
      bankBranch: (input.bankBranch || '').trim(),
      signatoryName: (input.signatoryName || displayName || 'Authorised Signatory').trim(),
      valuationMethod: 'WEIGHTED_AVG',
      allowNegativeStock: false,
      invoicePrefix: (input.invoicePrefix || 'INV').trim().toUpperCase(),
      creditNotePrefix: 'CN',
      debitNotePrefix: 'DN',
      bosPrefix: 'BOS',
      activeFinancialYear: input.activeFinancialYear || '2026-27',
      gstConfigVersion: 'GST-2026.1',
      paymentTermsDefault: 'Payment due within 30 days from invoice date.',
      declarationText: 'We declare that this invoice shows the actual price of the goods described and that all particulars are true and correct.',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    b1.set(companyRef(companyId, 'members', uid), {
      uid,
      email,
      displayName: displayName || email.split('@')[0],
      role: UserRole.OWNER,
      active: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    b1.set(doc(db, 'users', uid, 'companyAccess', companyId), {
      companyId,
      companyName: input.legalName.trim(),
      gstin: (input.gstin || '').trim().toUpperCase(),
      role: UserRole.OWNER,
      userId: uid,
      createdAt: serverTimestamp(),
    });
    await b1.commit();

    // Batch 2: Default Chart of Accounts, Bank/Cash Accounts & Masters
    const b2 = writeBatch(db);
    DEFAULT_LEDGERS_TEMPLATE.forEach((l) => {
      const lid = `ldg_${l.code}`;
      b2.set(companyRef(companyId, 'ledgers', lid), {
        companyId,
        code: l.code,
        name: l.name,
        group: l.group,
        nature: l.nature,
        openingBalance: 0,
        balanceType: l.balanceType,
        isSystem: Boolean(l.isSystem),
        isBank: Boolean(l.isBank),
        isCash: Boolean(l.isCash),
        status: 'ACTIVE',
        createdBy: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    });

    b2.set(companyRef(companyId, 'bankAccounts', 'ba_cash_main'), {
      companyId,
      accountType: 'CASH',
      accountName: 'Main Cash Drawer',
      ledgerId: 'ldg_1001',
      openingBalance: 0,
      status: 'ACTIVE',
      createdBy: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    b2.set(companyRef(companyId, 'bankAccounts', 'ba_bank_main'), {
      companyId,
      accountType: 'BANK',
      accountName: input.bankName ? `${input.bankName} — Current` : 'Primary Bank Account',
      bankName: input.bankName || 'HDFC Bank Ltd',
      accountNumber: input.bankAccountNo || '',
      ifsc: input.bankIfsc || '',
      branch: input.bankBranch || '',
      ledgerId: 'ldg_1010',
      openingBalance: 0,
      status: 'ACTIVE',
      createdBy: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    const defaultMasters: { type: MasterType; code: string; name: string; num?: number }[] = [
      { type: 'UNIT', code: 'PCS', name: 'Pieces (Nos)' },
      { type: 'UNIT', code: 'BOX', name: 'Boxes' },
      { type: 'UNIT', code: 'KG', name: 'Kilograms' },
      { type: 'UNIT', code: 'SET', name: 'Sets' },
      { type: 'UNIT', code: 'HRS', name: 'Hours (Service)' },
      { type: 'GST_RATE', code: 'GST0', name: 'Exempt / 0%', num: 0 },
      { type: 'GST_RATE', code: 'GST5', name: 'GST 5%', num: 5 },
      { type: 'GST_RATE', code: 'GST12', name: 'GST 12%', num: 12 },
      { type: 'GST_RATE', code: 'GST18', name: 'GST 18%', num: 18 },
      { type: 'GST_RATE', code: 'GST28', name: 'GST 28%', num: 28 },
      { type: 'ECO_OPERATOR', code: 'MEESHO', name: 'Meesho' },
      { type: 'ECO_OPERATOR', code: 'FLIPKART', name: 'Flipkart' },
      { type: 'ECO_OPERATOR', code: 'AMAZON', name: 'Amazon India' },
      { type: 'ECO_OPERATOR', code: 'MYNTRA', name: 'Myntra' },
      { type: 'PAYMENT_TERM', code: 'NET0', name: 'Immediate / Due on Receipt', num: 0 },
      { type: 'PAYMENT_TERM', code: 'NET15', name: 'Net 15 Days', num: 15 },
      { type: 'PAYMENT_TERM', code: 'NET30', name: 'Net 30 Days', num: 30 },
      { type: 'PAYMENT_TERM', code: 'NET45', name: 'Net 45 Days', num: 45 },
      { type: 'FINANCIAL_YEAR', code: '2025-26', name: 'FY 2025-26' },
      { type: 'FINANCIAL_YEAR', code: '2026-27', name: 'FY 2026-27' },
      { type: 'EXPENSE_CATEGORY', code: 'RENT', name: 'Rent' },
      { type: 'EXPENSE_CATEGORY', code: 'SALARY', name: 'Salary' },
      { type: 'EXPENSE_CATEGORY', code: 'ELEC', name: 'Electricity' },
      { type: 'EXPENSE_CATEGORY', code: 'PROF', name: 'Professional Fees' },
      { type: 'EXPENSE_CATEGORY', code: 'TRAVEL', name: 'Travelling' },
      { type: 'EXPENSE_CATEGORY', code: 'OFFICE', name: 'Office Expenses' },
      { type: 'EXPENSE_CATEGORY', code: 'MKTG', name: 'Advertising' },
      { type: 'EXPENSE_CATEGORY', code: 'BANK', name: 'Bank Charges' },
      { type: 'COST_CENTRE', code: 'HO', name: 'Head Office' },
      { type: 'COST_CENTRE', code: 'ECOM', name: 'E-Commerce Division' },
      { type: 'COST_CENTRE', code: 'B2B', name: 'B2B Wholesale' },
    ];
    defaultMasters.forEach((m) => {
      const mid = `mst_${m.type}_${m.code}`;
      b2.set(companyRef(companyId, 'masters', mid), {
        companyId,
        masterType: m.type,
        code: m.code,
        name: m.name,
        numericValue: m.num ?? 0,
        status: 'ACTIVE',
        createdBy: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    });

    b2.set(companyRef(companyId, 'auditLogs', safeId('log')), {
      companyId,
      financialYear: input.activeFinancialYear || '2026-27',
      module: 'Masters',
      action: 'COMPANY_CREATED',
      entityId: companyId,
      summary: `Created company "${input.legalName}" with default Indian Chart of Accounts and GST masters.`,
      userEmail: email,
      status: 'RECORDED',
      createdBy: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await b2.commit();
    return companyId;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `companies/${companyId}`);
  }
}

export async function logAudit(
  companyId: string,
  financialYear: string,
  module: string,
  action: string,
  entityId: string,
  summary: string,
  uid: string,
  userEmail: string
): Promise<void> {
  const id = safeId('log');
  await setDoc(companyRef(companyId, 'auditLogs', id), {
    companyId,
    financialYear,
    module,
    action,
    entityId,
    summary: summary.slice(0, 500),
    userEmail,
    status: 'RECORDED',
    createdBy: uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
}

export async function saveOrFinaliseSalesInvoice(
  company: Company,
  invoice: Omit<SalesInvoice, 'id' | 'companyId' | 'createdBy' | 'createdAt' | 'updatedAt'>,
  existingId: string | undefined,
  uid: string,
  userEmail: string,
  allItems: InventoryItem[]
): Promise<string> {
  const invId = existingId || safeId('sinv');
  const isFinal = invoice.status === DocStatus.FINALISED;
  const voucherId = isFinal ? safeId('vch') : undefined;
  const b = writeBatch(db);

  const invRef = companyRef(company.id, 'salesInvoices', invId);
  if (existingId) {
    // Update existing draft without overwriting immutable companyId/createdBy/createdAt
    b.update(
      invRef,
      stripUndefined({
        ...invoice,
        id: invId,
        voucherId: voucherId || '',
        updatedAt: serverTimestamp(),
      })
    );
  } else {
    b.set(
      invRef,
      stripUndefined({
        ...invoice,
        id: invId,
        companyId: company.id,
        voucherId: voucherId || '',
        createdBy: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
  }

  if (isFinal) {
    const isCN = invoice.docType === SalesDocType.CREDIT_NOTE;
    const customerLedgerId = invoice.channel === SalesChannel.ECOMMERCE ? 'ldg_1150' : 'ldg_1100';
    const salesLedgerId = isCN
      ? 'ldg_4003'
      : invoice.channel === SalesChannel.ECOMMERCE
        ? 'ldg_4002'
        : 'ldg_4001';

    const lines: VoucherLine[] = [];
    if (!isCN) {
      // Dr Customer, Cr Sales, Cr Output GST, Cr Additional Charges, Round-off
      lines.push({ ledgerId: customerLedgerId, ledgerName: invoice.customerName || 'Sundry Debtors', debit: invoice.grandTotal, credit: 0, narration: `${invoice.docType} ${invoice.invoiceNumber}` });
      lines.push({ ledgerId: salesLedgerId, ledgerName: isCN ? 'Sales Returns A/c' : invoice.channel === SalesChannel.ECOMMERCE ? 'Sales A/c — E-Commerce' : 'Sales A/c — B2B / Direct', debit: 0, credit: invoice.totalTaxable });
      if (invoice.totalCgst > 0) lines.push({ ledgerId: 'ldg_2101', ledgerName: 'Output CGST A/c', debit: 0, credit: invoice.totalCgst });
      if (invoice.totalSgst > 0) lines.push({ ledgerId: 'ldg_2102', ledgerName: 'Output SGST A/c', debit: 0, credit: invoice.totalSgst });
      if (invoice.totalIgst > 0) lines.push({ ledgerId: 'ldg_2103', ledgerName: 'Output IGST A/c', debit: 0, credit: invoice.totalIgst });
      if (invoice.additionalCharges > 0) lines.push({ ledgerId: 'ldg_4100', ledgerName: 'Freight & Other Charges Recovered', debit: 0, credit: invoice.additionalCharges });
      if (invoice.roundOff > 0) lines.push({ ledgerId: 'ldg_4200', ledgerName: 'Round Off A/c', debit: 0, credit: invoice.roundOff });
      if (invoice.roundOff < 0) lines.push({ ledgerId: 'ldg_4200', ledgerName: 'Round Off A/c', debit: Math.abs(invoice.roundOff), credit: 0 });
    } else {
      // Credit Note: Dr Sales Returns, Dr Output GST, Cr Customer
      lines.push({ ledgerId: 'ldg_4003', ledgerName: 'Sales Returns A/c', debit: invoice.totalTaxable, credit: 0 });
      if (invoice.totalCgst > 0) lines.push({ ledgerId: 'ldg_2101', ledgerName: 'Output CGST A/c', debit: invoice.totalCgst, credit: 0 });
      if (invoice.totalSgst > 0) lines.push({ ledgerId: 'ldg_2102', ledgerName: 'Output SGST A/c', debit: invoice.totalSgst, credit: 0 });
      if (invoice.totalIgst > 0) lines.push({ ledgerId: 'ldg_2103', ledgerName: 'Output IGST A/c', debit: invoice.totalIgst, credit: 0 });
      if (invoice.additionalCharges > 0) lines.push({ ledgerId: 'ldg_4100', ledgerName: 'Freight & Other Charges Recovered', debit: invoice.additionalCharges, credit: 0 });
      if (invoice.roundOff > 0) lines.push({ ledgerId: 'ldg_4200', ledgerName: 'Round Off A/c', debit: invoice.roundOff, credit: 0 });
      if (invoice.roundOff < 0) lines.push({ ledgerId: 'ldg_4200', ledgerName: 'Round Off A/c', debit: 0, credit: Math.abs(invoice.roundOff) });
      lines.push({ ledgerId: customerLedgerId, ledgerName: invoice.customerName || 'Sundry Debtors', debit: 0, credit: invoice.grandTotal });
    }

    const totalDr = round2(lines.reduce((s, l) => s + l.debit, 0));
    const totalCr = round2(lines.reduce((s, l) => s + l.credit, 0));

    b.set(companyRef(company.id, 'vouchers', voucherId!), {
      companyId: company.id,
      financialYear: invoice.financialYear,
      voucherType: isCN ? VoucherType.CREDIT_NOTE : VoucherType.SALES,
      voucherNumber: `JV-${invoice.invoiceNumber}`,
      voucherDate: invoice.invoiceDate,
      narration: `${isCN ? 'Credit Note' : invoice.docType.replace('_', ' ')} ${invoice.invoiceNumber} — ${invoice.customerName}`,
      partyId: invoice.customerId || '',
      partyName: invoice.customerName,
      referenceDocId: invId,
      referenceDocNumber: invoice.invoiceNumber,
      sourceType: 'SALES_INVOICE',
      lines,
      totalDebit: totalDr,
      totalCredit: totalCr,
      status: 'POSTED',
      createdBy: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    // Update inventory for stocked items
    invoice.items.forEach((line) => {
      if (!line.itemId) return;
      const item = allItems.find((i) => i.id === line.itemId);
      if (!item || item.itemType === 'SERVICE') return;
      const newStock = isCN ? item.currentStock + line.qty : item.currentStock - line.qty;
      b.update(companyRef(company.id, 'items', item.id), {
        currentStock: round2(newStock),
        updatedAt: serverTimestamp(),
      });
      b.set(companyRef(company.id, 'stockMovements', safeId('stk')), {
        companyId: company.id,
        financialYear: invoice.financialYear,
        itemId: item.id,
        itemCode: item.code,
        itemName: item.name,
        movementType: isCN ? StockMovementType.SALES_RETURN_IN : StockMovementType.SALE_OUT,
        movementDate: invoice.invoiceDate,
        qtyIn: isCN ? line.qty : 0,
        qtyOut: isCN ? 0 : line.qty,
        rate: item.avgCost || item.purchasePrice || line.rate,
        value: round2(line.qty * (item.avgCost || item.purchasePrice || line.rate)),
        sourceType: 'SALES_INVOICE',
        sourceId: invId,
        referenceNo: invoice.invoiceNumber,
        status: 'POSTED',
        createdBy: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    });

    b.set(companyRef(company.id, 'auditLogs', safeId('log')), {
      companyId: company.id,
      financialYear: invoice.financialYear,
      module: 'Sales & Invoicing',
      action: isCN ? 'CREDIT_NOTE_FINALISED' : 'INVOICE_FINALISED',
      entityId: invId,
      summary: `Finalised ${invoice.docType} ${invoice.invoiceNumber} for ${invoice.customerName} (₹${invoice.grandTotal.toFixed(2)}).`,
      userEmail,
      status: 'RECORDED',
      createdBy: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  try {
    await b.commit();
    return invId;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `companies/${company.id}/salesInvoices/${invId}`);
  }
}

export async function cancelSalesInvoice(
  company: Company,
  inv: SalesInvoice,
  allVouchers: Voucher[],
  allItems: InventoryItem[],
  uid: string,
  userEmail: string,
  reason: string
): Promise<void> {
  const b = writeBatch(db);
  b.update(companyRef(company.id, 'salesInvoices', inv.id), {
    status: DocStatus.CANCELLED,
    notes: `${inv.notes ? inv.notes + ' | ' : ''}Cancelled: ${reason}`,
    updatedAt: serverTimestamp(),
  });

  if (inv.voucherId) {
    const orig = allVouchers.find((v) => v.id === inv.voucherId);
    if (orig) {
      const revLines: VoucherLine[] = orig.lines.map((l) => ({
        ledgerId: l.ledgerId,
        ledgerName: l.ledgerName,
        debit: l.credit,
        credit: l.debit,
        narration: `Reversal of ${orig.voucherNumber}`,
      }));
      b.set(companyRef(company.id, 'vouchers', safeId('vch')), {
        companyId: company.id,
        financialYear: inv.financialYear,
        voucherType: VoucherType.REVERSAL,
        voucherNumber: `REV-${inv.invoiceNumber}`,
        voucherDate: todayISO(),
        narration: `Cancellation reversal for ${inv.invoiceNumber}: ${reason}`,
        referenceDocId: inv.id,
        referenceDocNumber: inv.invoiceNumber,
        sourceType: 'CANCELLATION',
        reversedVoucherId: orig.id,
        isReversal: true,
        lines: revLines,
        totalDebit: orig.totalCredit,
        totalCredit: orig.totalDebit,
        status: 'POSTED',
        createdBy: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  }

  // Restore inventory
  inv.items.forEach((line) => {
    if (!line.itemId) return;
    const item = allItems.find((i) => i.id === line.itemId);
    if (!item || item.itemType === 'SERVICE') return;
    const isCN = inv.docType === SalesDocType.CREDIT_NOTE;
    const restored = isCN ? item.currentStock - line.qty : item.currentStock + line.qty;
    b.update(companyRef(company.id, 'items', item.id), {
      currentStock: round2(restored),
      updatedAt: serverTimestamp(),
    });
    b.set(companyRef(company.id, 'stockMovements', safeId('stk')), {
      companyId: company.id,
      financialYear: inv.financialYear,
      itemId: item.id,
      itemCode: item.code,
      itemName: item.name,
      movementType: StockMovementType.ADJUSTMENT,
      movementDate: todayISO(),
      qtyIn: isCN ? 0 : line.qty,
      qtyOut: isCN ? line.qty : 0,
      rate: item.avgCost || item.purchasePrice || 0,
      value: round2(line.qty * (item.avgCost || item.purchasePrice || 0)),
      sourceType: 'CANCELLATION',
      sourceId: inv.id,
      referenceNo: `CANCEL-${inv.invoiceNumber}`,
      status: 'POSTED',
      createdBy: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  });

  b.set(companyRef(company.id, 'auditLogs', safeId('log')), {
    companyId: company.id,
    financialYear: inv.financialYear,
    module: 'Sales & Invoicing',
    action: 'INVOICE_CANCELLED',
    entityId: inv.id,
    summary: `Cancelled ${inv.invoiceNumber} (${inv.customerName}). Reason: ${reason}. Reversal journal posted.`,
    userEmail,
    status: 'RECORDED',
    createdBy: uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  await b.commit();
}

export async function saveOrFinalisePurchase(
  company: Company,
  purchase: Omit<PurchaseRecord, 'id' | 'companyId' | 'createdBy' | 'createdAt' | 'updatedAt'>,
  uid: string,
  userEmail: string,
  allItems: InventoryItem[],
  existingId?: string,
  existingPurchase?: PurchaseRecord
): Promise<string> {
  const pid = existingId || safeId('pur');
  const isFinal = purchase.status === DocStatus.FINALISED;
  const voucherId = isFinal
    ? existingPurchase?.voucherId || safeId('vch')
    : existingPurchase?.voucherId || '';
  const b = writeBatch(db);

  const purRef = companyRef(company.id, 'purchases', pid);
  if (existingId) {
    b.update(
      purRef,
      stripUndefined({
        ...purchase,
        id: pid,
        voucherId,
        updatedAt: serverTimestamp(),
      })
    );
  } else {
    b.set(
      purRef,
      stripUndefined({
        ...purchase,
        id: pid,
        companyId: company.id,
        voucherId,
        createdBy: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
  }

  if (isFinal) {
    const isReturn =
      purchase.docType === PurchaseDocType.PURCHASE_RETURN ||
      purchase.docType === PurchaseDocType.DEBIT_NOTE;
    const isExpense = purchase.docType === PurchaseDocType.EXPENSE_BILL;
    const expenseLedgerMap: Record<string, { id: string; name: string }> = {
      Rent: { id: 'ldg_5101', name: 'Rent Expense' },
      Salary: { id: 'ldg_5102', name: 'Salary & Wages' },
      Electricity: { id: 'ldg_5103', name: 'Electricity & Utilities' },
      'Professional Fees': { id: 'ldg_5104', name: 'Professional Fees' },
      Travelling: { id: 'ldg_5105', name: 'Travelling & Conveyance' },
      'Office Expenses': { id: 'ldg_5106', name: 'Office Expenses' },
      'Repairs & Maintenance': { id: 'ldg_5107', name: 'Repairs & Maintenance' },
      Advertising: { id: 'ldg_5108', name: 'Advertising & Marketing' },
      'Bank Charges': { id: 'ldg_5109', name: 'Bank Charges' },
    };
    const expLedger =
      (purchase.expenseCategory && expenseLedgerMap[purchase.expenseCategory]) ||
      { id: isExpense ? 'ldg_5110' : 'ldg_5001', name: isExpense ? 'Other Expenses' : 'Purchases A/c' };

    const eligibleItc = purchase.itcEligibility === ItcEligibility.ELIGIBLE;
    const baseDrAmt = eligibleItc ? purchase.totalTaxable : round2(purchase.totalTaxable + purchase.totalGst);
    const lines: VoucherLine[] = [];

    if (!isReturn) {
      lines.push({ ledgerId: expLedger.id, ledgerName: expLedger.name, debit: baseDrAmt, credit: 0 });
      if (eligibleItc) {
        if (purchase.totalCgst > 0) lines.push({ ledgerId: 'ldg_1301', ledgerName: 'Input CGST A/c', debit: purchase.totalCgst, credit: 0 });
        if (purchase.totalSgst > 0) lines.push({ ledgerId: 'ldg_1302', ledgerName: 'Input SGST A/c', debit: purchase.totalSgst, credit: 0 });
        if (purchase.totalIgst > 0) lines.push({ ledgerId: 'ldg_1303', ledgerName: 'Input IGST A/c', debit: purchase.totalIgst, credit: 0 });
      }
      if (purchase.additionalCharges > 0) lines.push({ ledgerId: expLedger.id, ledgerName: expLedger.name, debit: purchase.additionalCharges, credit: 0 });
      if (purchase.roundOff > 0) lines.push({ ledgerId: 'ldg_4200', ledgerName: 'Round Off A/c', debit: purchase.roundOff, credit: 0 });
      if (purchase.roundOff < 0) lines.push({ ledgerId: 'ldg_4200', ledgerName: 'Round Off A/c', debit: 0, credit: Math.abs(purchase.roundOff) });
      lines.push({ ledgerId: 'ldg_2001', ledgerName: purchase.supplierName || 'Sundry Creditors', debit: 0, credit: purchase.grandTotal });
    } else {
      lines.push({ ledgerId: 'ldg_2001', ledgerName: purchase.supplierName || 'Sundry Creditors', debit: purchase.grandTotal, credit: 0 });
      lines.push({ ledgerId: 'ldg_5002', ledgerName: 'Purchase Returns A/c', debit: 0, credit: baseDrAmt });
      if (eligibleItc) {
        if (purchase.totalCgst > 0) lines.push({ ledgerId: 'ldg_1301', ledgerName: 'Input CGST A/c', debit: 0, credit: purchase.totalCgst });
        if (purchase.totalSgst > 0) lines.push({ ledgerId: 'ldg_1302', ledgerName: 'Input SGST A/c', debit: 0, credit: purchase.totalSgst });
        if (purchase.totalIgst > 0) lines.push({ ledgerId: 'ldg_1303', ledgerName: 'Input IGST A/c', debit: 0, credit: purchase.totalIgst });
      }
      if (purchase.additionalCharges > 0) lines.push({ ledgerId: 'ldg_5002', ledgerName: 'Purchase Returns A/c', debit: 0, credit: purchase.additionalCharges });
      if (purchase.roundOff > 0) lines.push({ ledgerId: 'ldg_4200', ledgerName: 'Round Off A/c', debit: 0, credit: purchase.roundOff });
      if (purchase.roundOff < 0) lines.push({ ledgerId: 'ldg_4200', ledgerName: 'Round Off A/c', debit: Math.abs(purchase.roundOff), credit: 0 });
    }

    const totalDr = round2(lines.reduce((s, l) => s + l.debit, 0));
    const totalCr = round2(lines.reduce((s, l) => s + l.credit, 0));
    const vRef = companyRef(company.id, 'vouchers', voucherId);

    if (existingPurchase?.voucherId) {
      b.update(
        vRef,
        stripUndefined({
          financialYear: purchase.financialYear,
          voucherType: isReturn ? VoucherType.DEBIT_NOTE : isExpense ? VoucherType.EXPENSE : VoucherType.PURCHASE,
          voucherNumber: `PV-${purchase.invoiceNumber}`,
          voucherDate: purchase.invoiceDate,
          narration: `${purchase.docType.replace('_', ' ')} ${purchase.invoiceNumber} — ${purchase.supplierName}`,
          partyId: purchase.supplierId || '',
          partyName: purchase.supplierName,
          referenceDocId: pid,
          referenceDocNumber: purchase.invoiceNumber,
          lines,
          totalDebit: totalDr,
          totalCredit: totalCr,
          status: 'POSTED',
          updatedAt: serverTimestamp(),
        })
      );
    } else {
      b.set(
        vRef,
        stripUndefined({
          companyId: company.id,
          financialYear: purchase.financialYear,
          voucherType: isReturn ? VoucherType.DEBIT_NOTE : isExpense ? VoucherType.EXPENSE : VoucherType.PURCHASE,
          voucherNumber: `PV-${purchase.invoiceNumber}`,
          voucherDate: purchase.invoiceDate,
          narration: `${purchase.docType.replace('_', ' ')} ${purchase.invoiceNumber} — ${purchase.supplierName}`,
          partyId: purchase.supplierId || '',
          partyName: purchase.supplierName,
          referenceDocId: pid,
          referenceDocNumber: purchase.invoiceNumber,
          sourceType: 'PURCHASE',
          batchId: purchase.batchId,
          lines,
          totalDebit: totalDr,
          totalCredit: totalCr,
          status: 'POSTED',
          createdBy: uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        })
      );
    }

    // Reconcile inventory delta for stocked goods items
    const wasAlreadyFinal = existingPurchase?.status === DocStatus.FINALISED;
    if (wasAlreadyFinal && existingPurchase) {
      const wasReturn =
        existingPurchase.docType === PurchaseDocType.PURCHASE_RETURN ||
        existingPurchase.docType === PurchaseDocType.DEBIT_NOTE;
      const itemDeltas = new Map<string, { item: InventoryItem; qtyDelta: number; lastRate: number }>();

      existingPurchase.items.forEach((line) => {
        if (!line.itemId) return;
        const item = allItems.find((i) => i.id === line.itemId);
        if (!item || item.itemType === 'SERVICE') return;
        const prev = itemDeltas.get(item.id) || { item, qtyDelta: 0, lastRate: line.rate };
        prev.qtyDelta += wasReturn ? line.qty : -line.qty;
        itemDeltas.set(item.id, prev);
      });

      purchase.items.forEach((line) => {
        if (!line.itemId) return;
        const item = allItems.find((i) => i.id === line.itemId);
        if (!item || item.itemType === 'SERVICE') return;
        const prev = itemDeltas.get(item.id) || { item, qtyDelta: 0, lastRate: line.rate };
        prev.qtyDelta += isReturn ? -line.qty : line.qty;
        prev.lastRate = line.rate;
        itemDeltas.set(item.id, prev);
      });

      itemDeltas.forEach(({ item, qtyDelta, lastRate }) => {
        if (Math.abs(qtyDelta) < 0.0001) return;
        const newStock = round2(item.currentStock + qtyDelta);
        b.update(companyRef(company.id, 'items', item.id), {
          currentStock: newStock,
          updatedAt: serverTimestamp(),
        });
        b.set(companyRef(company.id, 'stockMovements', safeId('stk')), {
          companyId: company.id,
          financialYear: purchase.financialYear,
          itemId: item.id,
          itemCode: item.code,
          itemName: item.name,
          movementType: StockMovementType.ADJUSTMENT,
          movementDate: purchase.invoiceDate,
          qtyIn: qtyDelta > 0 ? round2(qtyDelta) : 0,
          qtyOut: qtyDelta < 0 ? round2(Math.abs(qtyDelta)) : 0,
          rate: lastRate || item.avgCost || item.purchasePrice || 0,
          value: round2(Math.abs(qtyDelta) * (lastRate || item.avgCost || item.purchasePrice || 0)),
          sourceType: 'PURCHASE_EDIT',
          sourceId: pid,
          referenceNo: purchase.invoiceNumber,
          status: 'POSTED',
          createdBy: uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      });
    } else {
      purchase.items.forEach((line) => {
        if (!line.itemId) return;
        const item = allItems.find((i) => i.id === line.itemId);
        if (!item || item.itemType === 'SERVICE') return;
        const delta = isReturn ? -line.qty : line.qty;
        const newStock = round2(item.currentStock + delta);
        const newAvgCost =
          !isReturn && newStock > 0
            ? round2(
                (Math.max(0, item.currentStock) * (item.avgCost || item.purchasePrice) +
                  line.qty * line.rate) /
                  (Math.max(0, item.currentStock) + line.qty)
              )
            : item.avgCost || item.purchasePrice;
        b.update(companyRef(company.id, 'items', item.id), {
          currentStock: newStock,
          avgCost: newAvgCost,
          updatedAt: serverTimestamp(),
        });
        b.set(companyRef(company.id, 'stockMovements', safeId('stk')), {
          companyId: company.id,
          financialYear: purchase.financialYear,
          itemId: item.id,
          itemCode: item.code,
          itemName: item.name,
          movementType: isReturn ? StockMovementType.PURCHASE_RETURN_OUT : StockMovementType.PURCHASE_IN,
          movementDate: purchase.invoiceDate,
          qtyIn: isReturn ? 0 : line.qty,
          qtyOut: isReturn ? line.qty : 0,
          rate: line.rate,
          value: round2(line.qty * line.rate),
          sourceType: 'PURCHASE',
          sourceId: pid,
          referenceNo: purchase.invoiceNumber,
          status: 'POSTED',
          createdBy: uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      });
    }

    b.set(companyRef(company.id, 'auditLogs', safeId('log')), {
      companyId: company.id,
      financialYear: purchase.financialYear,
      module: 'Purchases & Expenses',
      action: existingId ? 'PURCHASE_UPDATED' : 'PURCHASE_FINALISED',
      entityId: pid,
      summary: `${existingId ? 'Updated' : 'Posted'} ${purchase.docType} ${purchase.invoiceNumber} from ${purchase.supplierName} (₹${purchase.grandTotal.toFixed(2)}, ITC: ${purchase.itcEligibility}).`,
      userEmail,
      status: 'RECORDED',
      createdBy: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  try {
    await b.commit();
    return pid;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `companies/${company.id}/purchases/${pid}`);
  }
}

export async function cancelPurchase(
  company: Company,
  purchase: PurchaseRecord,
  allVouchers: Voucher[],
  allItems: InventoryItem[],
  uid: string,
  userEmail: string,
  reason: string
): Promise<void> {
  const b = writeBatch(db);
  b.update(companyRef(company.id, 'purchases', purchase.id), {
    status: DocStatus.CANCELLED,
    notes: `${purchase.notes ? purchase.notes + ' | ' : ''}Cancelled: ${reason}`,
    updatedAt: serverTimestamp(),
  });

  if (purchase.voucherId) {
    const orig = allVouchers.find((v) => v.id === purchase.voucherId);
    if (orig) {
      const revLines: VoucherLine[] = orig.lines.map((l) => ({
        ledgerId: l.ledgerId,
        ledgerName: l.ledgerName,
        debit: l.credit,
        credit: l.debit,
        narration: `Reversal of ${orig.voucherNumber}`,
      }));
      b.set(companyRef(company.id, 'vouchers', safeId('vch')), {
        companyId: company.id,
        financialYear: purchase.financialYear,
        voucherType: VoucherType.REVERSAL,
        voucherNumber: `REV-${purchase.invoiceNumber}`,
        voucherDate: todayISO(),
        narration: `Cancellation reversal for ${purchase.invoiceNumber}: ${reason}`,
        referenceDocId: purchase.id,
        referenceDocNumber: purchase.invoiceNumber,
        sourceType: 'CANCELLATION',
        reversedVoucherId: orig.id,
        isReversal: true,
        lines: revLines,
        totalDebit: orig.totalCredit,
        totalCredit: orig.totalDebit,
        status: 'POSTED',
        createdBy: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  }

  const isReturn =
    purchase.docType === PurchaseDocType.PURCHASE_RETURN ||
    purchase.docType === PurchaseDocType.DEBIT_NOTE;
  purchase.items.forEach((line) => {
    if (!line.itemId) return;
    const item = allItems.find((i) => i.id === line.itemId);
    if (!item || item.itemType === 'SERVICE') return;
    const restored = isReturn ? item.currentStock + line.qty : item.currentStock - line.qty;
    b.update(companyRef(company.id, 'items', item.id), {
      currentStock: round2(restored),
      updatedAt: serverTimestamp(),
    });
    b.set(companyRef(company.id, 'stockMovements', safeId('stk')), {
      companyId: company.id,
      financialYear: purchase.financialYear,
      itemId: item.id,
      itemCode: item.code,
      itemName: item.name,
      movementType: StockMovementType.ADJUSTMENT,
      movementDate: todayISO(),
      qtyIn: isReturn ? line.qty : 0,
      qtyOut: isReturn ? 0 : line.qty,
      rate: item.avgCost || item.purchasePrice || 0,
      value: round2(line.qty * (item.avgCost || item.purchasePrice || 0)),
      sourceType: 'PURCHASE_CANCELLATION',
      sourceId: purchase.id,
      referenceNo: `CANCEL-${purchase.invoiceNumber}`,
      status: 'POSTED',
      createdBy: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  });

  b.set(companyRef(company.id, 'auditLogs', safeId('log')), {
    companyId: company.id,
    financialYear: purchase.financialYear,
    module: 'Purchases & Expenses',
    action: 'PURCHASE_CANCELLED',
    entityId: purchase.id,
    summary: `Cancelled ${purchase.invoiceNumber} (${purchase.supplierName}). Reason: ${reason}. Reversal journal posted.`,
    userEmail,
    status: 'RECORDED',
    createdBy: uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  try {
    await b.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `companies/${company.id}/purchases/${purchase.id}`);
  }
}

export async function deletePurchaseDraft(
  companyId: string,
  purchase: PurchaseRecord,
  uid: string,
  userEmail: string
): Promise<void> {
  const b = writeBatch(db);
  b.delete(companyRef(companyId, 'purchases', purchase.id));
  if (purchase.voucherId) {
    b.delete(companyRef(companyId, 'vouchers', purchase.voucherId));
  }
  b.set(companyRef(companyId, 'auditLogs', safeId('log')), {
    companyId,
    financialYear: purchase.financialYear,
    module: 'Purchases & Expenses',
    action: 'PURCHASE_DELETED',
    entityId: purchase.id,
    summary: `Deleted purchase ${purchase.status.toLowerCase()} ${purchase.invoiceNumber} (${purchase.supplierName}).`,
    userEmail,
    status: 'RECORDED',
    createdBy: uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  try {
    await b.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `companies/${companyId}/purchases/${purchase.id}`);
  }
}

export async function importPurchaseBatch(
  company: Company,
  meta: {
    financialYear: string;
    month: string;
    fileName: string;
  },
  rows: Omit<PurchaseRecord, 'id' | 'companyId' | 'batchId' | 'voucherId' | 'createdBy' | 'createdAt' | 'updatedAt'>[],
  uid: string,
  userEmail: string
): Promise<string> {
  const batchId = safeId('pbt');
  const expenseLedgerMap: Record<string, { id: string; name: string }> = {
    Rent: { id: 'ldg_5101', name: 'Rent Expense' },
    Salary: { id: 'ldg_5102', name: 'Salary & Wages' },
    Electricity: { id: 'ldg_5103', name: 'Electricity & Utilities' },
    'Professional Fees': { id: 'ldg_5104', name: 'Professional Fees' },
    Travelling: { id: 'ldg_5105', name: 'Travelling & Conveyance' },
    'Office Expenses': { id: 'ldg_5106', name: 'Office Expenses' },
    'Repairs & Maintenance': { id: 'ldg_5107', name: 'Repairs & Maintenance' },
    Advertising: { id: 'ldg_5108', name: 'Advertising & Marketing' },
    'Bank Charges': { id: 'ldg_5109', name: 'Bank Charges' },
  };

  let totalTaxable = 0;
  let totalGst = 0;
  let totalValue = 0;

  // Chunk 150 rows per Firestore batch (2 ops per row = 300 ops <= 500)
  const chunkSize = 150;
  for (let i = 0; i < rows.length; i += chunkSize) {
    const chunk = rows.slice(i, i + chunkSize);
    const b = writeBatch(db);
    chunk.forEach((p) => {
      const pid = safeId('pur');
      const voucherId = safeId('vch');
      const isReturn =
        p.docType === PurchaseDocType.PURCHASE_RETURN ||
        p.docType === PurchaseDocType.DEBIT_NOTE;
      const isExpense = p.docType === PurchaseDocType.EXPENSE_BILL;
      const sign = isReturn ? -1 : 1;
      totalTaxable += sign * p.totalTaxable;
      totalGst += sign * p.totalGst;
      totalValue += sign * p.grandTotal;

      b.set(
        companyRef(company.id, 'purchases', pid),
        stripUndefined({
          ...p,
          id: pid,
          companyId: company.id,
          batchId,
          voucherId,
          createdBy: uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        })
      );

      const expLedger =
        (p.expenseCategory && expenseLedgerMap[p.expenseCategory]) ||
        { id: isExpense ? 'ldg_5110' : 'ldg_5001', name: isExpense ? 'Other Expenses' : 'Purchases A/c' };
      const eligibleItc = p.itcEligibility === ItcEligibility.ELIGIBLE;
      const baseDrAmt = eligibleItc ? p.totalTaxable : round2(p.totalTaxable + p.totalGst);
      const lines: VoucherLine[] = [];

      if (!isReturn) {
        lines.push({ ledgerId: expLedger.id, ledgerName: expLedger.name, debit: baseDrAmt, credit: 0 });
        if (eligibleItc) {
          if (p.totalCgst > 0) lines.push({ ledgerId: 'ldg_1301', ledgerName: 'Input CGST A/c', debit: p.totalCgst, credit: 0 });
          if (p.totalSgst > 0) lines.push({ ledgerId: 'ldg_1302', ledgerName: 'Input SGST A/c', debit: p.totalSgst, credit: 0 });
          if (p.totalIgst > 0) lines.push({ ledgerId: 'ldg_1303', ledgerName: 'Input IGST A/c', debit: p.totalIgst, credit: 0 });
        }
        if (p.additionalCharges > 0) lines.push({ ledgerId: expLedger.id, ledgerName: expLedger.name, debit: p.additionalCharges, credit: 0 });
        if (p.roundOff > 0) lines.push({ ledgerId: 'ldg_4200', ledgerName: 'Round Off A/c', debit: p.roundOff, credit: 0 });
        if (p.roundOff < 0) lines.push({ ledgerId: 'ldg_4200', ledgerName: 'Round Off A/c', debit: 0, credit: Math.abs(p.roundOff) });
        lines.push({ ledgerId: 'ldg_2001', ledgerName: p.supplierName || 'Sundry Creditors', debit: 0, credit: p.grandTotal });
      } else {
        lines.push({ ledgerId: 'ldg_2001', ledgerName: p.supplierName || 'Sundry Creditors', debit: p.grandTotal, credit: 0 });
        lines.push({ ledgerId: 'ldg_5002', ledgerName: 'Purchase Returns A/c', debit: 0, credit: baseDrAmt });
        if (eligibleItc) {
          if (p.totalCgst > 0) lines.push({ ledgerId: 'ldg_1301', ledgerName: 'Input CGST A/c', debit: 0, credit: p.totalCgst });
          if (p.totalSgst > 0) lines.push({ ledgerId: 'ldg_1302', ledgerName: 'Input SGST A/c', debit: 0, credit: p.totalSgst });
          if (p.totalIgst > 0) lines.push({ ledgerId: 'ldg_1303', ledgerName: 'Input IGST A/c', debit: 0, credit: p.totalIgst });
        }
        if (p.additionalCharges > 0) lines.push({ ledgerId: 'ldg_5002', ledgerName: 'Purchase Returns A/c', debit: 0, credit: p.additionalCharges });
        if (p.roundOff > 0) lines.push({ ledgerId: 'ldg_4200', ledgerName: 'Round Off A/c', debit: 0, credit: p.roundOff });
        if (p.roundOff < 0) lines.push({ ledgerId: 'ldg_4200', ledgerName: 'Round Off A/c', debit: Math.abs(p.roundOff), credit: 0 });
      }

      const totalDr = round2(lines.reduce((s, l) => s + l.debit, 0));
      const totalCr = round2(lines.reduce((s, l) => s + l.credit, 0));
      if (lines.length >= 2 && totalDr > 0) {
        b.set(
          companyRef(company.id, 'vouchers', voucherId),
          stripUndefined({
            companyId: company.id,
            financialYear: p.financialYear,
            voucherType: isReturn ? VoucherType.DEBIT_NOTE : isExpense ? VoucherType.EXPENSE : VoucherType.PURCHASE,
            voucherNumber: `PV-${p.invoiceNumber}`,
            voucherDate: p.invoiceDate,
            narration: `${p.docType.replace('_', ' ')} ${p.invoiceNumber} — ${p.supplierName} (Excel Import)`,
            partyName: p.supplierName,
            referenceDocId: pid,
            referenceDocNumber: p.invoiceNumber,
            sourceType: 'PURCHASE_IMPORT',
            batchId,
            lines,
            totalDebit: totalDr,
            totalCredit: totalCr,
            status: 'POSTED',
            createdBy: uid,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          })
        );
      }
    });
    await b.commit();
  }

  const bFinal = writeBatch(db);
  bFinal.set(companyRef(company.id, 'purchaseBatches', batchId), {
    companyId: company.id,
    financialYear: meta.financialYear,
    month: meta.month,
    fileName: meta.fileName,
    recordCount: rows.length,
    totalTaxable: round2(totalTaxable),
    totalGst: round2(totalGst),
    totalValue: round2(totalValue),
    status: 'IMPORTED',
    createdBy: uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  bFinal.set(companyRef(company.id, 'auditLogs', safeId('log')), {
    companyId: company.id,
    financialYear: meta.financialYear,
    module: 'Purchases & Expenses',
    action: 'PURCHASE_BATCH_IMPORTED',
    entityId: batchId,
    summary: `Imported ${rows.length} purchase/expense rows from "${meta.fileName}", net value ₹${round2(totalValue).toFixed(2)}.`,
    userEmail,
    status: 'RECORDED',
    createdBy: uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  await bFinal.commit();
  return batchId;
}

export async function deletePurchaseBatch(
  companyId: string,
  batch: { id: string; financialYear: string; fileName: string; recordCount: number },
  uid: string,
  userEmail: string
): Promise<void> {
  const purQ = query(
    collection(db, 'companies', companyId, 'purchases'),
    where('companyId', '==', companyId),
    where('batchId', '==', batch.id)
  );
  const vchQ = query(
    collection(db, 'companies', companyId, 'vouchers'),
    where('companyId', '==', companyId),
    where('batchId', '==', batch.id)
  );
  const [purSnap, vchSnap] = await Promise.all([getDocs(purQ), getDocs(vchQ)]);
  const allRefs = [...purSnap.docs.map((d) => d.ref), ...vchSnap.docs.map((d) => d.ref)];
  const chunkSize = 350;
  for (let i = 0; i < allRefs.length; i += chunkSize) {
    const b = writeBatch(db);
    allRefs.slice(i, i + chunkSize).forEach((ref) => b.delete(ref));
    await b.commit();
  }

  const bFinal = writeBatch(db);
  bFinal.delete(companyRef(companyId, 'purchaseBatches', batch.id));
  bFinal.set(companyRef(companyId, 'auditLogs', safeId('log')), {
    companyId,
    financialYear: batch.financialYear,
    module: 'Purchases & Expenses',
    action: 'PURCHASE_BATCH_DELETED',
    entityId: batch.id,
    summary: `Deleted purchase import batch "${batch.fileName}" (${batch.recordCount} rows) and removed its linked vouchers.`,
    userEmail,
    status: 'RECORDED',
    createdBy: uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  await bFinal.commit();
}

export async function postVoucher(
  companyId: string,
  payload: Omit<Voucher, 'id' | 'companyId' | 'createdBy' | 'createdAt' | 'updatedAt'>,
  uid: string,
  userEmail: string,
  linkedDocUpdate?: { collection: 'salesInvoices' | 'purchases'; id: string; newPaidAmount: number; newStatus: DocStatus }
): Promise<string> {
  const totalDr = round2(payload.lines.reduce((s, l) => s + Number(l.debit || 0), 0));
  const totalCr = round2(payload.lines.reduce((s, l) => s + Number(l.credit || 0), 0));
  if (totalDr <= 0 || Math.abs(totalDr - totalCr) > 0.02) {
    throw new Error(`Voucher is not balanced. Total Debit (₹${totalDr}) must equal Total Credit (₹${totalCr}).`);
  }

  const vid = safeId('vch');
  const b = writeBatch(db);
  b.set(
    companyRef(companyId, 'vouchers', vid),
    stripUndefined({
      ...payload,
      companyId,
      totalDebit: totalDr,
      totalCredit: totalCr,
      status: payload.status || 'POSTED',
      createdBy: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    })
  );

  if (linkedDocUpdate) {
    b.update(companyRef(companyId, linkedDocUpdate.collection, linkedDocUpdate.id), {
      paidAmount: round2(linkedDocUpdate.newPaidAmount),
      status: linkedDocUpdate.newStatus,
      updatedAt: serverTimestamp(),
    });
  }

  b.set(companyRef(companyId, 'auditLogs', safeId('log')), {
    companyId,
    financialYear: payload.financialYear,
    module: 'Accounting & Ledgers',
    action: `${payload.voucherType}_POSTED`,
    entityId: vid,
    summary: `Posted ${payload.voucherType} ${payload.voucherNumber} (₹${totalDr.toFixed(2)}) — ${payload.narration}`,
    userEmail,
    status: 'RECORDED',
    createdBy: uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  await b.commit();
  return vid;
}

export async function importEcoBatch(
  company: Company,
  meta: {
    financialYear: string;
    month: string;
    eco: string;
    fileName: string;
    rejectedCount: number;
    gstTreatmentNote?: string;
  },
  rows: Omit<EcoTransaction, 'id' | 'companyId' | 'batchId' | 'createdBy' | 'createdAt' | 'updatedAt'>[],
  uid: string,
  userEmail: string
): Promise<string> {
  const batchId = safeId('eco');
  const voucherId = safeId('vch');
  let grossTaxable = 0;
  let returnTaxable = 0;
  let grossGst = 0;
  let returnGst = 0;
  let grossCgst = 0;
  let grossSgst = 0;
  let grossIgst = 0;
  let retCgst = 0;
  let retSgst = 0;
  let retIgst = 0;
  let saleCount = 0;
  let returnCount = 0;

  rows.forEach((r) => {
    if (r.transactionType === 'SALES RETURN') {
      returnCount++;
      returnTaxable += Math.abs(r.taxableValue);
      returnGst += Math.abs(r.gst);
      retCgst += Math.abs(r.cgst);
      retSgst += Math.abs(r.sgst);
      retIgst += Math.abs(r.igst);
    } else {
      saleCount++;
      grossTaxable += r.taxableValue;
      grossGst += r.gst;
      grossCgst += r.cgst;
      grossSgst += r.sgst;
      grossIgst += r.igst;
    }
  });

  const netTaxable = round2(grossTaxable - returnTaxable);
  const netGst = round2(grossGst - returnGst);
  const netValue = round2(netTaxable + netGst);
  const fileHash = simpleHash(
    `${meta.eco}|${meta.month}|${rows.length}|${rows.map((r) => `${r.orderNumber}:${r.hsn}:${r.taxableValue}`).join(',')}`
  );

  // Chunk writes into batches <= 400 docs
  const chunkSize = 350;
  for (let i = 0; i < rows.length; i += chunkSize) {
    const chunk = rows.slice(i, i + chunkSize);
    const b = writeBatch(db);
    chunk.forEach((r) => {
      const txId = safeId('etx');
      b.set(companyRef(company.id, 'ecoTransactions', txId), {
        ...r,
        companyId: company.id,
        batchId,
        status: 'IMPORTED',
        createdBy: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    });
    await b.commit();
  }

  // Final batch: Batch header + Summary double-entry voucher + Audit log
  const bFinal = writeBatch(db);
  bFinal.set(companyRef(company.id, 'ecoBatches', batchId), {
    companyId: company.id,
    financialYear: meta.financialYear,
    month: meta.month,
    eco: meta.eco,
    fileName: meta.fileName,
    fileHash,
    recordCount: rows.length,
    saleCount,
    returnCount,
    rejectedCount: meta.rejectedCount,
    grossTaxable: round2(grossTaxable),
    returnTaxable: round2(returnTaxable),
    netTaxable,
    grossGst: round2(grossGst),
    returnGst: round2(returnGst),
    netGst,
    grossValue: round2(grossTaxable + grossGst),
    returnValue: round2(returnTaxable + returnGst),
    netValue,
    voucherId,
    gstTreatmentNote: meta.gstTreatmentNote || 'Verify TCS / ECO GST classification per Sec 52 / Sec 9(5) before GSTR-1 filing.',
    status: 'IMPORTED',
    createdBy: uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  // Post summary accounting voucher if non-zero
  const lines: VoucherLine[] = [];
  const netCgst = round2(grossCgst - retCgst);
  const netSgst = round2(grossSgst - retSgst);
  const netIgst = round2(grossIgst - retIgst);

  if (grossTaxable > 0) {
    lines.push({ ledgerId: 'ldg_4002', ledgerName: 'Sales A/c — E-Commerce', debit: 0, credit: round2(grossTaxable) });
  }
  if (returnTaxable > 0) {
    lines.push({ ledgerId: 'ldg_4003', ledgerName: 'Sales Returns A/c', debit: round2(returnTaxable), credit: 0 });
  }
  if (netCgst > 0) lines.push({ ledgerId: 'ldg_2101', ledgerName: 'Output CGST A/c', debit: 0, credit: netCgst });
  else if (netCgst < 0) lines.push({ ledgerId: 'ldg_2101', ledgerName: 'Output CGST A/c', debit: Math.abs(netCgst), credit: 0 });
  if (netSgst > 0) lines.push({ ledgerId: 'ldg_2102', ledgerName: 'Output SGST A/c', debit: 0, credit: netSgst });
  else if (netSgst < 0) lines.push({ ledgerId: 'ldg_2102', ledgerName: 'Output SGST A/c', debit: Math.abs(netSgst), credit: 0 });
  if (netIgst > 0) lines.push({ ledgerId: 'ldg_2103', ledgerName: 'Output IGST A/c', debit: 0, credit: netIgst });
  else if (netIgst < 0) lines.push({ ledgerId: 'ldg_2103', ledgerName: 'Output IGST A/c', debit: Math.abs(netIgst), credit: 0 });

  // Balancing line to E-Commerce Receivables
  const preDr = round2(lines.reduce((s, l) => s + l.debit, 0));
  const preCr = round2(lines.reduce((s, l) => s + l.credit, 0));
  const diff = round2(preCr - preDr);
  if (diff > 0) {
    lines.unshift({ ledgerId: 'ldg_1150', ledgerName: 'E-Commerce Receivables', debit: diff, credit: 0 });
  } else if (diff < 0) {
    lines.push({ ledgerId: 'ldg_1150', ledgerName: 'E-Commerce Receivables', debit: 0, credit: Math.abs(diff) });
  }

  const totalDr = round2(lines.reduce((s, l) => s + l.debit, 0));
  const totalCr = round2(lines.reduce((s, l) => s + l.credit, 0));

  if (lines.length >= 2 && totalDr > 0) {
    bFinal.set(companyRef(company.id, 'vouchers', voucherId), {
      companyId: company.id,
      financialYear: meta.financialYear,
      voucherType: VoucherType.ECOMMERCE_SUMMARY,
      voucherNumber: `ECO-${meta.eco.slice(0, 3).toUpperCase()}-${meta.month}`,
      voucherDate: `${meta.month}-28`,
      narration: `Consolidated ${meta.eco} import (${meta.fileName}): ${saleCount} sales, ${returnCount} returns.`,
      sourceType: 'ECO_IMPORT',
      batchId,
      lines,
      totalDebit: totalDr,
      totalCredit: totalCr,
      status: 'POSTED',
      createdBy: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  bFinal.set(companyRef(company.id, 'auditLogs', safeId('log')), {
    companyId: company.id,
    financialYear: meta.financialYear,
    module: 'E-Commerce Import',
    action: 'ECO_BATCH_IMPORTED',
    entityId: batchId,
    summary: `Imported ${rows.length} rows (${saleCount} sales, ${returnCount} returns) from ${meta.eco} (${meta.fileName}), net value ₹${netValue.toFixed(2)}.`,
    userEmail,
    status: 'RECORDED',
    createdBy: uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  await bFinal.commit();
  return batchId;
}

export async function deleteEcoBatch(
  companyId: string,
  batch: EcoBatch,
  uid: string,
  userEmail: string
): Promise<void> {
  // Query ONLY transactions belonging to this batchId
  const q = query(
    collection(db, 'companies', companyId, 'ecoTransactions'),
    where('companyId', '==', companyId),
    where('batchId', '==', batch.id)
  );
  const snap = await getDocs(q);
  const docsToDelete = snap.docs;
  const chunkSize = 350;
  for (let i = 0; i < docsToDelete.length; i += chunkSize) {
    const b = writeBatch(db);
    docsToDelete.slice(i, i + chunkSize).forEach((d) => b.delete(d.ref));
    await b.commit();
  }

  const bFinal = writeBatch(db);
  bFinal.delete(companyRef(companyId, 'ecoBatches', batch.id));
  if (batch.voucherId) {
    bFinal.delete(companyRef(companyId, 'vouchers', batch.voucherId));
  }
  bFinal.set(companyRef(companyId, 'auditLogs', safeId('log')), {
    companyId,
    financialYear: batch.financialYear,
    module: 'E-Commerce Import',
    action: 'ECO_BATCH_DELETED',
    entityId: batch.id,
    summary: `Deleted ${batch.eco} batch (${batch.fileName}, ${batch.recordCount} rows) and reversed its linked summary voucher.`,
    userEmail,
    status: 'RECORDED',
    createdBy: uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  await bFinal.commit();
}

export async function updateEcoTransaction(
  company: Company,
  batch: EcoBatch,
  tx: EcoTransaction,
  updates: Pick<
    EcoTransaction,
    | 'transactionType'
    | 'orderNumber'
    | 'orderDate'
    | 'hsn'
    | 'qty'
    | 'gstRate'
    | 'taxableValue'
    | 'cgst'
    | 'sgst'
    | 'igst'
    | 'gst'
    | 'invoiceValue'
    | 'state'
    | 'stateCode'
  >,
  allBatchRows: EcoTransaction[],
  uid: string,
  userEmail: string
): Promise<void> {
  const mergedRows = allBatchRows.map((r) => (r.id === tx.id ? { ...r, ...updates } : r));

  let grossTaxable = 0;
  let returnTaxable = 0;
  let grossGst = 0;
  let returnGst = 0;
  let grossCgst = 0;
  let grossSgst = 0;
  let grossIgst = 0;
  let retCgst = 0;
  let retSgst = 0;
  let retIgst = 0;
  let saleCount = 0;
  let returnCount = 0;

  mergedRows.forEach((r) => {
    if (r.transactionType === 'SALES RETURN') {
      returnCount++;
      returnTaxable += Math.abs(r.taxableValue);
      returnGst += Math.abs(r.gst);
      retCgst += Math.abs(r.cgst);
      retSgst += Math.abs(r.sgst);
      retIgst += Math.abs(r.igst);
    } else {
      saleCount++;
      grossTaxable += r.taxableValue;
      grossGst += r.gst;
      grossCgst += r.cgst;
      grossSgst += r.sgst;
      grossIgst += r.igst;
    }
  });

  const netTaxable = round2(grossTaxable - returnTaxable);
  const netGst = round2(grossGst - returnGst);
  const netValue = round2(netTaxable + netGst);
  const fileHash = simpleHash(
    `${batch.eco}|${batch.month}|${mergedRows.length}|${mergedRows.map((r) => `${r.orderNumber}:${r.hsn}:${r.taxableValue}`).join(',')}`
  );

  const b = writeBatch(db);
  b.update(companyRef(company.id, 'ecoTransactions', tx.id), {
    ...updates,
    updatedAt: serverTimestamp(),
  });

  b.update(companyRef(company.id, 'ecoBatches', batch.id), {
    fileHash,
    saleCount,
    returnCount,
    grossTaxable: round2(grossTaxable),
    returnTaxable: round2(returnTaxable),
    netTaxable,
    grossGst: round2(grossGst),
    returnGst: round2(returnGst),
    netGst,
    grossValue: round2(grossTaxable + grossGst),
    returnValue: round2(returnTaxable + returnGst),
    netValue,
    updatedAt: serverTimestamp(),
  });

  if (batch.voucherId) {
    const lines: VoucherLine[] = [];
    const netCgst = round2(grossCgst - retCgst);
    const netSgst = round2(grossSgst - retSgst);
    const netIgst = round2(grossIgst - retIgst);

    if (grossTaxable > 0) {
      lines.push({ ledgerId: 'ldg_4002', ledgerName: 'Sales A/c — E-Commerce', debit: 0, credit: round2(grossTaxable) });
    }
    if (returnTaxable > 0) {
      lines.push({ ledgerId: 'ldg_4003', ledgerName: 'Sales Returns A/c', debit: round2(returnTaxable), credit: 0 });
    }
    if (netCgst > 0) lines.push({ ledgerId: 'ldg_2101', ledgerName: 'Output CGST A/c', debit: 0, credit: netCgst });
    else if (netCgst < 0) lines.push({ ledgerId: 'ldg_2101', ledgerName: 'Output CGST A/c', debit: Math.abs(netCgst), credit: 0 });
    if (netSgst > 0) lines.push({ ledgerId: 'ldg_2102', ledgerName: 'Output SGST A/c', debit: 0, credit: netSgst });
    else if (netSgst < 0) lines.push({ ledgerId: 'ldg_2102', ledgerName: 'Output SGST A/c', debit: Math.abs(netSgst), credit: 0 });
    if (netIgst > 0) lines.push({ ledgerId: 'ldg_2103', ledgerName: 'Output IGST A/c', debit: 0, credit: netIgst });
    else if (netIgst < 0) lines.push({ ledgerId: 'ldg_2103', ledgerName: 'Output IGST A/c', debit: Math.abs(netIgst), credit: 0 });

    const preDr = round2(lines.reduce((s, l) => s + l.debit, 0));
    const preCr = round2(lines.reduce((s, l) => s + l.credit, 0));
    const diff = round2(preCr - preDr);
    if (diff > 0) {
      lines.unshift({ ledgerId: 'ldg_1150', ledgerName: 'E-Commerce Receivables', debit: diff, credit: 0 });
    } else if (diff < 0) {
      lines.push({ ledgerId: 'ldg_1150', ledgerName: 'E-Commerce Receivables', debit: 0, credit: Math.abs(diff) });
    }

    const totalDr = round2(lines.reduce((s, l) => s + l.debit, 0));
    const totalCr = round2(lines.reduce((s, l) => s + l.credit, 0));

    if (lines.length >= 2 && totalDr > 0) {
      b.update(companyRef(company.id, 'vouchers', batch.voucherId), {
        lines,
        totalDebit: totalDr,
        totalCredit: totalCr,
        narration: `Consolidated ${batch.eco} import (${batch.fileName}): ${saleCount} sales, ${returnCount} returns.`,
        updatedAt: serverTimestamp(),
      });
    }
  }

  b.set(companyRef(company.id, 'auditLogs', safeId('log')), {
    companyId: company.id,
    financialYear: batch.financialYear,
    module: 'E-Commerce Import',
    action: 'ECO_TX_UPDATED',
    entityId: tx.id,
    summary: `Updated ECO row ${updates.orderNumber} (${batch.fileName}): ${updates.transactionType}, HSN ${updates.hsn}, Taxable ₹${updates.taxableValue.toFixed(2)}, GST ₹${updates.gst.toFixed(2)}.`,
    userEmail,
    status: 'RECORDED',
    createdBy: uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  try {
    await b.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `companies/${company.id}/ecoTransactions/${tx.id}`);
  }
}

export async function deleteGenericDoc(companyId: string, sub: string, id: string): Promise<void> {
  await deleteDoc(companyRef(companyId, sub, id));
}

export async function updateVoucherWithAudit(
  companyId: string,
  financialYear: string,
  voucherId: string,
  previousVoucherNumber: string,
  updates: {
    voucherNumber: string;
    voucherType: VoucherType;
    voucherDate: string;
    narration: string;
    lines: VoucherLine[];
    totalDebit: number;
    totalCredit: number;
    partyId?: string;
    partyName?: string;
  },
  uid: string,
  userEmail: string
): Promise<void> {
  const totalDr = round2(updates.lines.reduce((s, l) => s + Number(l.debit || 0), 0));
  const totalCr = round2(updates.lines.reduce((s, l) => s + Number(l.credit || 0), 0));
  if (totalDr <= 0 || Math.abs(totalDr - totalCr) > 0.02) {
    throw new Error(`Voucher must be balanced. Debit (${totalDr.toFixed(2)}) ≠ Credit (${totalCr.toFixed(2)}).`);
  }
  const b = writeBatch(db);
  b.update(
    companyRef(companyId, 'vouchers', voucherId),
    stripUndefined({
      voucherNumber: updates.voucherNumber.trim(),
      voucherType: updates.voucherType,
      voucherDate: updates.voucherDate,
      narration: updates.narration.trim(),
      lines: updates.lines,
      totalDebit: totalDr,
      totalCredit: totalCr,
      partyId: updates.partyId,
      partyName: updates.partyName,
      updatedAt: serverTimestamp(),
    })
  );
  b.set(companyRef(companyId, 'auditLogs', safeId('log')), {
    companyId,
    financialYear,
    module: 'Accounting',
    action: 'VOUCHER_UPDATED',
    entityId: voucherId,
    summary: `Updated voucher ${previousVoucherNumber}${previousVoucherNumber !== updates.voucherNumber.trim() ? ` → ${updates.voucherNumber.trim()}` : ''} (${updates.voucherType}, ${updates.voucherDate}): ${totalDr.toFixed(2)} — ${updates.narration.trim().slice(0, 120)}`,
    userEmail,
    status: 'RECORDED',
    createdBy: uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  try {
    await b.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `companies/${companyId}/vouchers/${voucherId}`);
  }
}

export async function deleteVoucherWithAudit(
  companyId: string,
  financialYear: string,
  voucher: Voucher,
  uid: string,
  userEmail: string
): Promise<void> {
  const b = writeBatch(db);
  b.delete(companyRef(companyId, 'vouchers', voucher.id));
  b.set(companyRef(companyId, 'auditLogs', safeId('log')), {
    companyId,
    financialYear,
    module: 'Accounting',
    action: 'VOUCHER_DELETED',
    entityId: voucher.id,
    summary: `Deleted voucher ${voucher.voucherNumber} (${voucher.voucherType}, ${voucher.voucherDate}, Amount: ${Number(voucher.totalDebit || 0).toFixed(2)}) — ${String(voucher.narration || '').slice(0, 120)}`,
    userEmail,
    status: 'RECORDED',
    createdBy: uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  try {
    await b.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `companies/${companyId}/vouchers/${voucher.id}`);
  }
}

export async function seedSampleBusinessData(
  company: Company,
  uid: string,
  userEmail: string
): Promise<void> {
  const fy = company.activeFinancialYear || '2026-27';
  const b = writeBatch(db);

  // Customers & Vendors
  const cust1: Omit<Party, 'createdAt' | 'updatedAt'> = {
    id: 'pty_c1',
    companyId: company.id,
    partyType: 'CUSTOMER',
    name: 'Aarav Retail Solutions Pvt. Ltd.',
    legalName: 'Aarav Retail Solutions Pvt. Ltd.',
    gstin: '27AADCA4821M1Z5',
    pan: 'AADCA4821M',
    billingAddress: '402, Trade Centre, Bandra Kurla Complex, Mumbai 400051',
    shippingAddress: '402, Trade Centre, BKC, Mumbai 400051',
    state: 'Maharashtra',
    stateCode: '27',
    placeOfSupply: 'Maharashtra',
    email: 'accounts@aaravretail.in',
    phone: '+91 98201 11223',
    openingBalance: 0,
    openingBalanceType: 'DR',
    creditLimit: 500000,
    paymentTermsDays: 30,
    status: 'ACTIVE',
    createdBy: uid,
  };
  const cust2: Omit<Party, 'createdAt' | 'updatedAt'> = {
    id: 'pty_c2',
    companyId: company.id,
    partyType: 'CUSTOMER',
    name: 'Kaveri Distributors LLP',
    legalName: 'Kaveri Distributors LLP',
    gstin: '29AABFK8123C1Z2',
    pan: 'AABFK8123C',
    billingAddress: '18, Industrial Area, Peenya, Bengaluru 560058',
    shippingAddress: '18, Industrial Area, Peenya, Bengaluru 560058',
    state: 'Karnataka',
    stateCode: '29',
    placeOfSupply: 'Karnataka',
    email: 'billing@kaveridist.in',
    phone: '+91 98450 44556',
    openingBalance: 0,
    openingBalanceType: 'DR',
    creditLimit: 400000,
    paymentTermsDays: 30,
    status: 'ACTIVE',
    createdBy: uid,
  };
  const vend1: Omit<Party, 'createdAt' | 'updatedAt'> = {
    id: 'pty_v1',
    companyId: company.id,
    partyType: 'VENDOR',
    name: 'Bharat Packaging Industries',
    legalName: 'Bharat Packaging Industries',
    gstin: '27AABFB9921H1Z9',
    pan: 'AABFB9921H',
    billingAddress: 'Plot 14, MIDC Rabale, Navi Mumbai 400701',
    state: 'Maharashtra',
    stateCode: '27',
    email: 'sales@bharatpack.in',
    phone: '+91 98199 77889',
    openingBalance: 0,
    openingBalanceType: 'CR',
    paymentTermsDays: 30,
    status: 'ACTIVE',
    createdBy: uid,
  };
  const vend2: Omit<Party, 'createdAt' | 'updatedAt'> = {
    id: 'pty_v2',
    companyId: company.id,
    partyType: 'VENDOR',
    name: 'Vardhman Textiles Surat',
    legalName: 'Vardhman Textiles Surat',
    gstin: '24AAACV6621K1Z4',
    pan: 'AAACV6621K',
    billingAddress: 'Ring Road Textile Market, Surat 395002',
    state: 'Gujarat',
    stateCode: '24',
    email: 'dispatch@vardhmansurat.in',
    phone: '+91 98250 33221',
    openingBalance: 0,
    openingBalanceType: 'CR',
    paymentTermsDays: 45,
    status: 'ACTIVE',
    createdBy: uid,
  };
  [cust1, cust2, vend1, vend2].forEach((p) => {
    b.set(companyRef(company.id, 'parties', p.id), { ...p, createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
  });

  // Items
  const items: Omit<InventoryItem, 'createdAt' | 'updatedAt'>[] = [
    {
      id: 'itm_1',
      companyId: company.id,
      code: 'SKU-101',
      name: 'Cotton Kurta Set (Premium)',
      itemType: 'GOODS',
      hsnSac: '6204',
      unit: 'SET',
      gstRate: 12,
      salePrice: 1200,
      purchasePrice: 700,
      openingStock: 100,
      openingRate: 700,
      currentStock: 100,
      avgCost: 700,
      reorderLevel: 30,
      status: 'ACTIVE',
      createdBy: uid,
    },
    {
      id: 'itm_2',
      companyId: company.id,
      code: 'SKU-102',
      name: 'Stainless Steel Vacuum Bottle 1L',
      itemType: 'GOODS',
      hsnSac: '7323',
      unit: 'PCS',
      gstRate: 18,
      salePrice: 650,
      purchasePrice: 380,
      openingStock: 250,
      openingRate: 380,
      currentStock: 250,
      avgCost: 380,
      reorderLevel: 50,
      status: 'ACTIVE',
      createdBy: uid,
    },
    {
      id: 'itm_3',
      companyId: company.id,
      code: 'SKU-103',
      name: 'Corrugated Shipping Box (Medium)',
      itemType: 'GOODS',
      hsnSac: '4819',
      unit: 'BOX',
      gstRate: 18,
      salePrice: 45,
      purchasePrice: 28,
      openingStock: 40,
      openingRate: 28,
      currentStock: 40,
      avgCost: 28,
      reorderLevel: 100,
      status: 'ACTIVE',
      createdBy: uid,
    },
  ];
  items.forEach((it) => {
    b.set(companyRef(company.id, 'items', it.id), { ...it, createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
  });

  // Balanced Opening Capital & Bank Entry (Dr Bank 8,00,000, Dr Cash 1,00,000, Dr Inventory 1,66,120 -> Cr Capital 10,66,120)
  b.set(companyRef(company.id, 'vouchers', 'vch_open_1'), {
    companyId: company.id,
    financialYear: fy,
    voucherType: VoucherType.OPENING,
    voucherNumber: 'OB-001',
    voucherDate: `${fy.slice(0, 4)}-04-01`,
    narration: 'Opening capital infusion and initial stock balances',
    lines: [
      { ledgerId: 'ldg_1010', ledgerName: 'Primary Bank Account', debit: 800000, credit: 0 },
      { ledgerId: 'ldg_1001', ledgerName: 'Cash in Hand', debit: 100000, credit: 0 },
      { ledgerId: 'ldg_1200', ledgerName: 'Inventory / Stock-in-Hand', debit: 166120, credit: 0 },
      { ledgerId: 'ldg_3001', ledgerName: 'Owner Capital Account', debit: 0, credit: 1066120 },
    ],
    totalDebit: 1066120,
    totalCredit: 1066120,
    status: 'POSTED',
    createdBy: uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  b.set(companyRef(company.id, 'auditLogs', safeId('log')), {
    companyId: company.id,
    financialYear: fy,
    module: 'System',
    action: 'SAMPLE_DATA_SEEDED',
    entityId: company.id,
    summary: 'Loaded sample Indian GST parties, inventory items, and balanced opening capital entry.',
    userEmail,
    status: 'RECORDED',
    createdBy: uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  await b.commit();

  // Now post real integrated transactions through the posting engine so every ledger, stock, and GST report agrees!
  const inv1Id = await saveOrFinaliseSalesInvoice(
    company,
    {
      financialYear: fy,
      docType: SalesDocType.TAX_INVOICE,
      channel: SalesChannel.B2B,
      invoiceNumber: `${company.invoicePrefix || 'INV'}/26-27/001`,
      invoiceDate: `${fy.slice(0, 4)}-05-12`,
      dueDate: `${fy.slice(0, 4)}-06-11`,
      customerId: 'pty_c1',
      customerName: cust1.name,
      customerGstin: cust1.gstin,
      billingAddress: cust1.billingAddress,
      shippingAddress: cust1.shippingAddress,
      placeOfSupply: 'Maharashtra',
      placeOfSupplyCode: '27',
      isInterState: company.stateCode !== '27',
      reverseCharge: false,
      items: [
        {
          id: 'l1',
          itemId: 'itm_2',
          description: 'Stainless Steel Vacuum Bottle 1L',
          hsnSac: '7323',
          qty: 100,
          unit: 'PCS',
          rate: 650,
          discountPercent: 0,
          discountAmount: 0,
          taxableValue: 65000,
          gstRate: 18,
          cgst: company.stateCode !== '27' ? 0 : 5850,
          sgst: company.stateCode !== '27' ? 0 : 5850,
          igst: company.stateCode !== '27' ? 11700 : 0,
          lineTotal: 76700,
        },
      ],
      subtotal: 65000,
      totalDiscount: 0,
      totalTaxable: 65000,
      totalCgst: company.stateCode !== '27' ? 0 : 5850,
      totalSgst: company.stateCode !== '27' ? 0 : 5850,
      totalIgst: company.stateCode !== '27' ? 11700 : 0,
      totalGst: 11700,
      additionalCharges: 0,
      roundOff: 0,
      grandTotal: 76700,
      paidAmount: 0,
      paymentTerms: 'Net 30 Days',
      status: DocStatus.FINALISED,
    },
    undefined,
    uid,
    userEmail,
    items as InventoryItem[]
  );

  await saveOrFinaliseSalesInvoice(
    company,
    {
      financialYear: fy,
      docType: SalesDocType.TAX_INVOICE,
      channel: SalesChannel.B2B,
      invoiceNumber: `${company.invoicePrefix || 'INV'}/26-27/002`,
      invoiceDate: `${fy.slice(0, 4)}-06-08`,
      dueDate: `${fy.slice(0, 4)}-07-08`,
      customerId: 'pty_c2',
      customerName: cust2.name,
      customerGstin: cust2.gstin,
      billingAddress: cust2.billingAddress,
      shippingAddress: cust2.shippingAddress,
      placeOfSupply: 'Karnataka',
      placeOfSupplyCode: '29',
      isInterState: company.stateCode !== '29',
      reverseCharge: false,
      items: [
        {
          id: 'l2',
          itemId: 'itm_1',
          description: 'Cotton Kurta Set (Premium)',
          hsnSac: '6204',
          qty: 50,
          unit: 'SET',
          rate: 1200,
          discountPercent: 0,
          discountAmount: 0,
          taxableValue: 60000,
          gstRate: 12,
          cgst: company.stateCode !== '29' ? 0 : 3600,
          sgst: company.stateCode !== '29' ? 0 : 3600,
          igst: company.stateCode !== '29' ? 7200 : 0,
          lineTotal: 67200,
        },
      ],
      subtotal: 60000,
      totalDiscount: 0,
      totalTaxable: 60000,
      totalCgst: company.stateCode !== '29' ? 0 : 3600,
      totalSgst: company.stateCode !== '29' ? 0 : 3600,
      totalIgst: company.stateCode !== '29' ? 7200 : 0,
      totalGst: 7200,
      additionalCharges: 0,
      roundOff: 0,
      grandTotal: 67200,
      paidAmount: 0,
      paymentTerms: 'Net 30 Days',
      status: DocStatus.FINALISED,
    },
    undefined,
    uid,
    userEmail,
    items as InventoryItem[]
  );

  // Sample Purchase
  await saveOrFinalisePurchase(
    company,
    {
      financialYear: fy,
      docType: PurchaseDocType.PURCHASE_INVOICE,
      invoiceNumber: 'BP/26-27/114',
      invoiceDate: `${fy.slice(0, 4)}-05-05`,
      dueDate: `${fy.slice(0, 4)}-06-04`,
      supplierId: 'pty_v1',
      supplierName: vend1.name,
      supplierGstin: vend1.gstin,
      supplierState: 'Maharashtra',
      supplierStateCode: '27',
      isInterState: company.stateCode !== '27',
      reverseCharge: false,
      itcEligibility: ItcEligibility.ELIGIBLE,
      items: [
        {
          id: 'pl1',
          itemId: 'itm_3',
          description: 'Corrugated Shipping Box (Medium)',
          hsnSac: '4819',
          qty: 200,
          unit: 'BOX',
          rate: 28,
          discountPercent: 0,
          discountAmount: 0,
          taxableValue: 5600,
          gstRate: 18,
          cgst: company.stateCode !== '27' ? 0 : 504,
          sgst: company.stateCode !== '27' ? 0 : 504,
          igst: company.stateCode !== '27' ? 1008 : 0,
          lineTotal: 6608,
        },
      ],
      totalTaxable: 5600,
      totalCgst: company.stateCode !== '27' ? 0 : 504,
      totalSgst: company.stateCode !== '27' ? 0 : 504,
      totalIgst: company.stateCode !== '27' ? 1008 : 0,
      totalGst: 1008,
      additionalCharges: 0,
      roundOff: 0,
      grandTotal: 6608,
      paidAmount: 0,
      status: DocStatus.FINALISED,
    },
    uid,
    userEmail,
    items as InventoryItem[]
  );

  // Sample Expense Bill (Rent)
  await saveOrFinalisePurchase(
    company,
    {
      financialYear: fy,
      docType: PurchaseDocType.EXPENSE_BILL,
      invoiceNumber: 'RENT-MAY-26',
      invoiceDate: `${fy.slice(0, 4)}-05-01`,
      supplierName: 'Midtown Commercial Properties',
      supplierState: company.state,
      supplierStateCode: company.stateCode,
      isInterState: false,
      reverseCharge: false,
      itcEligibility: ItcEligibility.INELIGIBLE,
      expenseCategory: 'Rent',
      isRecurring: true,
      items: [],
      totalTaxable: 35000,
      totalCgst: 0,
      totalSgst: 0,
      totalIgst: 0,
      totalGst: 0,
      additionalCharges: 0,
      roundOff: 0,
      grandTotal: 35000,
      paidAmount: 0,
      status: DocStatus.FINALISED,
    },
    uid,
    userEmail,
    []
  );

  // Sample Partial Receipt against INV-001
  await postVoucher(
    company.id,
    {
      financialYear: fy,
      voucherType: VoucherType.RECEIPT,
      voucherNumber: 'REC/26-27/001',
      voucherDate: `${fy.slice(0, 4)}-05-25`,
      narration: `Part payment received from ${cust1.name} via NEFT`,
      partyId: 'pty_c1',
      partyName: cust1.name,
      referenceDocId: inv1Id,
      referenceDocNumber: `${company.invoicePrefix || 'INV'}/26-27/001`,
      paymentMode: 'BANK_TRANSFER',
      instrumentRef: 'UTR2614509981',
      lines: [
        { ledgerId: 'ldg_1010', ledgerName: 'Primary Bank Account', debit: 50000, credit: 0 },
        { ledgerId: 'ldg_1100', ledgerName: 'Sundry Debtors (Control)', debit: 0, credit: 50000 },
      ],
      totalDebit: 50000,
      totalCredit: 50000,
      status: 'POSTED',
    },
    uid,
    userEmail,
    { collection: 'salesInvoices', id: inv1Id, newPaidAmount: 50000, newStatus: DocStatus.PARTIALLY_PAID }
  );

  // Sample E-Commerce Import Batch (Meesho, including multi-HSN same order & sales return!)
  await importEcoBatch(
    company,
    {
      financialYear: fy,
      month: `${fy.slice(0, 4)}-06`,
      eco: 'Meesho',
      fileName: 'Meesho_GST_Jun2026_Sample.xlsx',
      rejectedCount: 0,
      gstTreatmentNote: 'Sample consolidated B2C ECO data. Verify TCS / Sec 9(5) before filing.',
    },
    [
      {
        financialYear: fy,
        eco: 'Meesho',
        transactionType: 'SALE',
        orderNumber: 'MSH-884012',
        orderDate: `${fy.slice(0, 4)}-06-03`,
        month: `${fy.slice(0, 4)}-06`,
        hsn: '6204',
        qty: 2,
        gstRate: 12,
        taxableValue: 1800,
        cgst: 108,
        sgst: 108,
        igst: 0,
        gst: 216,
        invoiceValue: 2016,
        state: 'Maharashtra',
        stateCode: '27',
        status: 'IMPORTED',
      },
      {
        financialYear: fy,
        eco: 'Meesho',
        transactionType: 'SALE',
        orderNumber: 'MSH-884012',
        orderDate: `${fy.slice(0, 4)}-06-03`,
        month: `${fy.slice(0, 4)}-06`,
        hsn: '7323',
        qty: 1,
        gstRate: 18,
        taxableValue: 550,
        cgst: 49.5,
        sgst: 49.5,
        igst: 0,
        gst: 99,
        invoiceValue: 649,
        state: 'Maharashtra',
        stateCode: '27',
        status: 'IMPORTED',
      },
      {
        financialYear: fy,
        eco: 'Meesho',
        transactionType: 'SALE',
        orderNumber: 'MSH-884105',
        orderDate: `${fy.slice(0, 4)}-06-11`,
        month: `${fy.slice(0, 4)}-06`,
        hsn: '6204',
        qty: 5,
        gstRate: 12,
        taxableValue: 4500,
        cgst: 0,
        sgst: 0,
        igst: 540,
        gst: 540,
        invoiceValue: 5040,
        state: 'Delhi',
        stateCode: '07',
        status: 'IMPORTED',
      },
      {
        financialYear: fy,
        eco: 'Meesho',
        transactionType: 'SALES RETURN',
        orderNumber: 'MSH-883900',
        orderDate: `${fy.slice(0, 4)}-06-15`,
        month: `${fy.slice(0, 4)}-06`,
        hsn: '6204',
        qty: -1,
        gstRate: 12,
        taxableValue: -900,
        cgst: 0,
        sgst: 0,
        igst: -108,
        gst: -108,
        invoiceValue: -1008,
        state: 'Delhi',
        stateCode: '07',
        status: 'IMPORTED',
      },
    ],
    uid,
    userEmail
  );
}

export async function addBankAccount(
  companyId: string,
  account: Omit<BankAccount, 'id' | 'companyId' | 'createdBy' | 'createdAt' | 'updatedAt'>,
  uid: string
): Promise<string> {
  const id = safeId('ba');
  await setDoc(companyRef(companyId, 'bankAccounts', id), {
    ...account,
    companyId,
    createdBy: uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  return id;
}

export type { UserProfile };
