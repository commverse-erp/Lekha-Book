export enum UserRole {
  OWNER = 'OWNER',
  ADMIN = 'ADMIN',
  ACCOUNTANT = 'ACCOUNTANT',
  SALES = 'SALES',
  PURCHASE = 'PURCHASE',
  INVENTORY = 'INVENTORY',
  READ_ONLY = 'READ_ONLY',
}

export enum SalesDocType {
  TAX_INVOICE = 'TAX_INVOICE',
  BILL_OF_SUPPLY = 'BILL_OF_SUPPLY',
  CREDIT_NOTE = 'CREDIT_NOTE',
  DEBIT_NOTE = 'DEBIT_NOTE',
}

export enum SalesChannel {
  B2B = 'B2B',
  DIRECT_B2C = 'DIRECT_B2C',
  ECOMMERCE = 'ECOMMERCE',
}

export enum DocStatus {
  DRAFT = 'DRAFT',
  FINALISED = 'FINALISED',
  PARTIALLY_PAID = 'PARTIALLY_PAID',
  PAID = 'PAID',
  CANCELLED = 'CANCELLED',
  REVERSED = 'REVERSED',
}

export enum PurchaseDocType {
  PURCHASE_INVOICE = 'PURCHASE_INVOICE',
  EXPENSE_BILL = 'EXPENSE_BILL',
  DEBIT_NOTE = 'DEBIT_NOTE',
  PURCHASE_RETURN = 'PURCHASE_RETURN',
}

export enum ItcEligibility {
  ELIGIBLE = 'ELIGIBLE',
  INELIGIBLE = 'INELIGIBLE',
  BLOCKED = 'BLOCKED',
  PENDING_RECON = 'PENDING_RECON',
}

export enum LedgerNature {
  ASSET = 'ASSET',
  LIABILITY = 'LIABILITY',
  EQUITY = 'EQUITY',
  INCOME = 'INCOME',
  EXPENSE = 'EXPENSE',
}

export enum VoucherType {
  SALES = 'SALES',
  CREDIT_NOTE = 'CREDIT_NOTE',
  DEBIT_NOTE = 'DEBIT_NOTE',
  PURCHASE = 'PURCHASE',
  EXPENSE = 'EXPENSE',
  RECEIPT = 'RECEIPT',
  PAYMENT = 'PAYMENT',
  CONTRA = 'CONTRA',
  JOURNAL = 'JOURNAL',
  ECOMMERCE_SUMMARY = 'ECOMMERCE_SUMMARY',
  OPENING = 'OPENING',
  REVERSAL = 'REVERSAL',
}

export enum StockMovementType {
  OPENING = 'OPENING',
  PURCHASE_IN = 'PURCHASE_IN',
  SALE_OUT = 'SALE_OUT',
  SALES_RETURN_IN = 'SALES_RETURN_IN',
  PURCHASE_RETURN_OUT = 'PURCHASE_RETURN_OUT',
  STOCK_IN = 'STOCK_IN',
  STOCK_OUT = 'STOCK_OUT',
  ADJUSTMENT = 'ADJUSTMENT',
  DAMAGED = 'DAMAGED',
}

export enum ReconStatus {
  UNMATCHED = 'UNMATCHED',
  EXACT_MATCH = 'EXACT_MATCH',
  PARTIAL_MATCH = 'PARTIAL_MATCH',
  GSTIN_MISMATCH = 'GSTIN_MISMATCH',
  INVOICE_NO_MISMATCH = 'INVOICE_NO_MISMATCH',
  DATE_MISMATCH = 'DATE_MISMATCH',
  TAXABLE_MISMATCH = 'TAXABLE_MISMATCH',
  GST_MISMATCH = 'GST_MISMATCH',
  MISSING_IN_BOOKS = 'MISSING_IN_BOOKS',
  MISSING_IN_2B = 'MISSING_IN_2B',
  MANUALLY_MATCHED = 'MANUALLY_MATCHED',
}

export interface IndianState {
  code: string;
  name: string;
}

export const INDIAN_STATES: IndianState[] = [
  { code: '01', name: 'Jammu & Kashmir' },
  { code: '02', name: 'Himachal Pradesh' },
  { code: '03', name: 'Punjab' },
  { code: '04', name: 'Chandigarh' },
  { code: '05', name: 'Uttarakhand' },
  { code: '06', name: 'Haryana' },
  { code: '07', name: 'Delhi' },
  { code: '08', name: 'Rajasthan' },
  { code: '09', name: 'Uttar Pradesh' },
  { code: '10', name: 'Bihar' },
  { code: '11', name: 'Sikkim' },
  { code: '12', name: 'Arunachal Pradesh' },
  { code: '13', name: 'Nagaland' },
  { code: '14', name: 'Manipur' },
  { code: '15', name: 'Mizoram' },
  { code: '16', name: 'Tripura' },
  { code: '17', name: 'Meghalaya' },
  { code: '18', name: 'Assam' },
  { code: '19', name: 'West Bengal' },
  { code: '20', name: 'Jharkhand' },
  { code: '21', name: 'Odisha' },
  { code: '22', name: 'Chhattisgarh' },
  { code: '23', name: 'Madhya Pradesh' },
  { code: '24', name: 'Gujarat' },
  { code: '26', name: 'Dadra & Nagar Haveli and Daman & Diu' },
  { code: '27', name: 'Maharashtra' },
  { code: '28', name: 'Andhra Pradesh (Old)' },
  { code: '29', name: 'Karnataka' },
  { code: '30', name: 'Goa' },
  { code: '31', name: 'Lakshadweep' },
  { code: '32', name: 'Kerala' },
  { code: '33', name: 'Tamil Nadu' },
  { code: '34', name: 'Puducherry' },
  { code: '35', name: 'Andaman & Nicobar Islands' },
  { code: '36', name: 'Telangana' },
  { code: '37', name: 'Andhra Pradesh' },
  { code: '38', name: 'Ladakh' },
];

export const GST_RATES = [0, 0.25, 3, 5, 12, 18, 28];

export const FINANCIAL_YEARS = ['2024-25', '2025-26', '2026-27', '2027-28'];

export const FY_MONTHS = [
  { key: '04', label: 'Apr', name: 'April' },
  { key: '05', label: 'May', name: 'May' },
  { key: '06', label: 'Jun', name: 'June' },
  { key: '07', label: 'Jul', name: 'July' },
  { key: '08', label: 'Aug', name: 'August' },
  { key: '09', label: 'Sep', name: 'September' },
  { key: '10', label: 'Oct', name: 'October' },
  { key: '11', label: 'Nov', name: 'November' },
  { key: '12', label: 'Dec', name: 'December' },
  { key: '01', label: 'Jan', name: 'January' },
  { key: '02', label: 'Feb', name: 'February' },
  { key: '03', label: 'Mar', name: 'March' },
];

export interface UserProfile {
  uid: string;
  email: string;
  displayName: string;
  activeCompanyId?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface CompanyAccess {
  companyId: string;
  companyName: string;
  gstin?: string;
  role: UserRole;
  userId: string;
  createdAt?: unknown;
}

export type InvoiceThemeId = 'NAVY' | 'EMERALD' | 'BURGUNDY' | 'TEAL';

export interface InvoiceThemePalette {
  id: InvoiceThemeId;
  label: string;
  primary: string;
  divider: string;
  tint: string;
  primaryRgb: [number, number, number];
  dividerRgb: [number, number, number];
  tintRgb: [number, number, number];
}

export const INVOICE_THEMES: Record<InvoiceThemeId, InvoiceThemePalette> = {
  NAVY: {
    id: 'NAVY',
    label: 'Royal Navy',
    primary: '#16325B',
    divider: '#2B4B7A',
    tint: '#F2F6FB',
    primaryRgb: [22, 50, 91],
    dividerRgb: [43, 75, 122],
    tintRgb: [242, 246, 251],
  },
  EMERALD: {
    id: 'EMERALD',
    label: 'Forest Emerald',
    primary: '#14532D',
    divider: '#1F6F3F',
    tint: '#F0F9F3',
    primaryRgb: [20, 83, 45],
    dividerRgb: [31, 111, 63],
    tintRgb: [240, 249, 243],
  },
  BURGUNDY: {
    id: 'BURGUNDY',
    label: 'Classic Burgundy',
    primary: '#6B1D2A',
    divider: '#8A2E3D',
    tint: '#FBF2F3',
    primaryRgb: [107, 29, 42],
    dividerRgb: [138, 46, 61],
    tintRgb: [251, 242, 243],
  },
  TEAL: {
    id: 'TEAL',
    label: 'Slate Teal',
    primary: '#0B5D6B',
    divider: '#147586',
    tint: '#EFF7F8',
    primaryRgb: [11, 93, 107],
    dividerRgb: [20, 117, 134],
    tintRgb: [239, 247, 248],
  },
};

export const INVOICE_THEME_LIST: InvoiceThemePalette[] = [
  INVOICE_THEMES.NAVY,
  INVOICE_THEMES.EMERALD,
  INVOICE_THEMES.BURGUNDY,
  INVOICE_THEMES.TEAL,
];

export type InvoiceThemesByDoc = Partial<Record<SalesDocType, InvoiceThemeId>>;

export interface Company {
  id: string;
  ownerId: string;
  legalName: string;
  tradeName?: string;
  gstin?: string;
  pan?: string;
  address?: string;
  state: string;
  stateCode: string;
  email?: string;
  phone?: string;
  bankName?: string;
  bankAccountNo?: string;
  bankIfsc?: string;
  bankBranch?: string;
  signatoryName?: string;
  signatureDataUrl?: string;
  logoDataUrl?: string;
  valuationMethod?: 'FIFO' | 'WEIGHTED_AVG';
  allowNegativeStock?: boolean;
  invoicePrefix?: string;
  creditNotePrefix?: string;
  debitNotePrefix?: string;
  bosPrefix?: string;
  activeFinancialYear: string;
  gstConfigVersion?: string;
  paymentTermsDefault?: string;
  declarationText?: string;
  invoiceThemeMode?: 'COMMON' | 'PER_DOC';
  invoiceThemeCommon?: InvoiceThemeId;
  invoiceThemesByDoc?: InvoiceThemesByDoc;
  currencyCode?: string;
  currencySymbol?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export const CURRENCY_OPTIONS: { code: string; symbol: string; label: string }[] = [
  { code: 'INR', symbol: '₹', label: 'INR — Indian Rupee (₹)' },
  { code: 'USD', symbol: '$', label: 'USD — US Dollar ($)' },
  { code: 'EUR', symbol: '€', label: 'EUR — Euro (€)' },
  { code: 'GBP', symbol: '£', label: 'GBP — British Pound (£)' },
  { code: 'AED', symbol: 'AED ', label: 'AED — UAE Dirham (AED)' },
  { code: 'SAR', symbol: 'SAR ', label: 'SAR — Saudi Riyal (SAR)' },
];

export function resolveInvoiceTheme(
  company: Pick<Company, 'invoiceThemeMode' | 'invoiceThemeCommon' | 'invoiceThemesByDoc'> | null | undefined,
  docType: SalesDocType | string
): InvoiceThemePalette {
  const mode = company?.invoiceThemeMode || 'COMMON';
  const commonId = company?.invoiceThemeCommon || 'NAVY';
  const byDoc = company?.invoiceThemesByDoc;
  const docId =
    mode === 'PER_DOC' && byDoc
      ? byDoc[docType as SalesDocType] || commonId
      : commonId;
  return INVOICE_THEMES[docId] || INVOICE_THEMES.NAVY;
}

export interface CompanyMember {
  id: string;
  uid: string;
  email: string;
  loginId?: string;
  authProvider?: 'GOOGLE' | 'PASSWORD';
  inviteId?: string;
  displayName: string;
  role: UserRole;
  customRoleId?: string;
  customRoleName?: string;
  active: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface CompanyInvite {
  id: string;
  companyId: string;
  companyName: string;
  gstin?: string;
  email: string;
  displayName: string;
  role: BaseAssignableRole;
  customRoleId?: string;
  customRoleName?: string;
  status: 'PENDING' | 'ACCEPTED' | 'REVOKED';
  invitedBy: string;
  invitedByEmail?: string;
  acceptedBy?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type BaseAssignableRole =
  | UserRole.ADMIN
  | UserRole.ACCOUNTANT
  | UserRole.SALES
  | UserRole.PURCHASE
  | UserRole.INVENTORY
  | UserRole.READ_ONLY;

export const BASE_ASSIGNABLE_ROLES: { value: BaseAssignableRole; label: string; desc: string }[] = [
  { value: UserRole.ADMIN, label: 'Admin', desc: 'Full workspace & user management access' },
  { value: UserRole.ACCOUNTANT, label: 'Accountant', desc: 'Full accounting, GST, banking, sales & purchases' },
  { value: UserRole.SALES, label: 'Sales', desc: 'Sales invoices, parties & read-only inventory' },
  { value: UserRole.PURCHASE, label: 'Purchase', desc: 'Purchases, expenses, parties & read-only inventory' },
  { value: UserRole.INVENTORY, label: 'Inventory', desc: 'Stock items, adjustments & inventory reports' },
  { value: UserRole.READ_ONLY, label: 'Read Only', desc: 'View & export access only (no edits)' },
];

export interface CustomRole {
  id: string;
  companyId: string;
  key: string;
  name: string;
  description?: string;
  baseRole: BaseAssignableRole;
  permissions: Record<ModuleKey, RolePermission>;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Party {
  id: string;
  companyId: string;
  partyType: 'CUSTOMER' | 'VENDOR' | 'BOTH';
  name: string;
  legalName?: string;
  gstin?: string;
  pan?: string;
  billingAddress?: string;
  shippingAddress?: string;
  state: string;
  stateCode: string;
  placeOfSupply?: string;
  email?: string;
  phone?: string;
  openingBalance: number;
  openingBalanceType: 'DR' | 'CR';
  creditLimit?: number;
  paymentTermsDays?: number;
  ledgerId?: string;
  status: string;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface InventoryItem {
  id: string;
  companyId: string;
  code: string;
  name: string;
  description?: string;
  itemType: 'GOODS' | 'SERVICE';
  hsnSac: string;
  unit: string;
  gstRate: number;
  salePrice: number;
  purchasePrice: number;
  openingStock: number;
  openingRate: number;
  currentStock: number;
  avgCost: number;
  reorderLevel: number;
  status: string;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Ledger {
  id: string;
  companyId: string;
  code: string;
  name: string;
  group: string;
  nature: LedgerNature;
  openingBalance: number;
  balanceType: 'DR' | 'CR';
  isSystem?: boolean;
  isBank?: boolean;
  isCash?: boolean;
  partyId?: string;
  costCentre?: string;
  status: string;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface InvoiceLineItem {
  id: string;
  itemId?: string;
  description: string;
  hsnSac: string;
  qty: number;
  unit: string;
  rate: number;
  discountPercent: number;
  discountAmount: number;
  taxableValue: number;
  gstRate: number;
  cgst: number;
  sgst: number;
  igst: number;
  lineTotal: number;
}

export interface SalesInvoice {
  id: string;
  companyId: string;
  financialYear: string;
  docType: SalesDocType;
  channel: SalesChannel;
  invoiceNumber: string;
  invoiceDate: string; // YYYY-MM-DD
  dueDate?: string;
  originalInvoiceId?: string;
  originalInvoiceNumber?: string;
  originalInvoiceDate?: string;
  customerId?: string;
  customerName: string;
  customerGstin?: string;
  billingAddress?: string;
  shippingAddress?: string;
  placeOfSupply: string;
  placeOfSupplyCode: string;
  isInterState: boolean;
  reverseCharge: boolean;
  ecoOperator?: string;
  items: InvoiceLineItem[];
  subtotal: number;
  totalDiscount: number;
  totalTaxable: number;
  totalCgst: number;
  totalSgst: number;
  totalIgst: number;
  totalGst: number;
  additionalChargesLabel?: string;
  additionalCharges: number;
  roundOff: number;
  grandTotal: number;
  paidAmount: number;
  notes?: string;
  declaration?: string;
  paymentTerms?: string;
  voucherId?: string;
  eInvoiceStatus?: 'NOT_APPLICABLE' | 'PENDING_API' | 'NOT_CONFIGURED';
  eWayBillStatus?: 'NOT_APPLICABLE' | 'PENDING_API' | 'NOT_CONFIGURED';
  status: DocStatus;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface EcoBatch {
  id: string;
  companyId: string;
  financialYear: string;
  month: string; // YYYY-MM
  eco: string;
  fileName: string;
  fileHash: string;
  recordCount: number;
  saleCount: number;
  returnCount: number;
  rejectedCount: number;
  grossTaxable: number;
  returnTaxable: number;
  netTaxable: number;
  grossGst: number;
  returnGst: number;
  netGst: number;
  grossValue: number;
  returnValue: number;
  netValue: number;
  voucherId?: string;
  status: string;
  gstTreatmentNote?: string;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface EcoTransaction {
  id: string;
  companyId: string;
  financialYear: string;
  batchId: string;
  eco: string;
  transactionType: 'SALE' | 'SALES RETURN';
  orderNumber: string;
  orderDate: string; // YYYY-MM-DD
  month: string; // YYYY-MM
  hsn: string;
  qty: number;
  gstRate: number;
  taxableValue: number;
  cgst: number;
  sgst: number;
  igst: number;
  gst: number;
  invoiceValue: number;
  state: string;
  stateCode: string;
  status: string;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface PurchaseRecord {
  id: string;
  companyId: string;
  financialYear: string;
  docType: PurchaseDocType;
  invoiceNumber: string;
  invoiceDate: string;
  dueDate?: string;
  supplierId?: string;
  supplierName: string;
  supplierGstin?: string;
  supplierState: string;
  supplierStateCode: string;
  isInterState: boolean;
  reverseCharge: boolean;
  itcEligibility: ItcEligibility;
  expenseCategory?: string;
  isRecurring?: boolean;
  items: InvoiceLineItem[];
  totalTaxable: number;
  totalCgst: number;
  totalSgst: number;
  totalIgst: number;
  totalGst: number;
  additionalCharges: number;
  roundOff: number;
  grandTotal: number;
  paidAmount: number;
  notes?: string;
  batchId?: string;
  voucherId?: string;
  reconStatus?: ReconStatus;
  status: DocStatus;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface PurchaseBatch {
  id: string;
  companyId: string;
  financialYear: string;
  month: string;
  fileName: string;
  recordCount: number;
  totalTaxable: number;
  totalGst: number;
  totalValue: number;
  status: string;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface VoucherLine {
  ledgerId: string;
  ledgerName: string;
  debit: number;
  credit: number;
  narration?: string;
  costCentre?: string;
}

export interface Voucher {
  id: string;
  companyId: string;
  financialYear: string;
  voucherType: VoucherType;
  voucherNumber: string;
  voucherDate: string; // YYYY-MM-DD
  narration: string;
  partyId?: string;
  partyName?: string;
  referenceDocId?: string;
  referenceDocNumber?: string;
  sourceType?: string;
  batchId?: string;
  paymentMode?: 'CASH' | 'BANK_TRANSFER' | 'UPI' | 'CHEQUE' | 'CARD' | 'ADJUSTMENT';
  instrumentRef?: string;
  lines: VoucherLine[];
  totalDebit: number;
  totalCredit: number;
  isReversal?: boolean;
  reversedVoucherId?: string;
  reconciled?: boolean;
  status: string;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface StockMovement {
  id: string;
  companyId: string;
  financialYear: string;
  itemId: string;
  itemCode: string;
  itemName: string;
  movementType: StockMovementType;
  movementDate: string;
  qtyIn: number;
  qtyOut: number;
  rate: number;
  value: number;
  sourceType: string;
  sourceId: string;
  referenceNo: string;
  notes?: string;
  status: string;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface BankAccount {
  id: string;
  companyId: string;
  accountType: 'BANK' | 'CASH';
  accountName: string;
  bankName?: string;
  accountNumber?: string;
  ifsc?: string;
  branch?: string;
  ledgerId: string;
  openingBalance: number;
  status: string;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface BankTransaction {
  id: string;
  companyId: string;
  financialYear: string;
  bankAccountId: string;
  txDate: string;
  ledgerName?: string;
  description: string;
  reference?: string;
  note?: string;
  debit: number; // withdrawal
  credit: number; // deposit
  balance?: number;
  matchStatus: 'UNMATCHED' | 'SUGGESTED' | 'MATCHED';
  suggestedVoucherId?: string;
  matchedVoucherId?: string;
  reconciledAt?: string;
  batchId?: string;
  status: string;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Gstr2bRecord {
  id: string;
  companyId: string;
  financialYear: string;
  month: string;
  batchId: string;
  supplierGstin: string;
  supplierName: string;
  invoiceNumber: string;
  invoiceDate: string;
  taxableValue: number;
  cgst: number;
  sgst: number;
  igst: number;
  totalGst: number;
  invoiceValue: number;
  itcAvailable: 'YES' | 'NO';
  reconStatus: ReconStatus;
  matchedPurchaseId?: string;
  notes?: string;
  status: string;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface GstFiling {
  id: string;
  companyId: string;
  financialYear: string;
  month: string;
  returnType: string;
  portalStatus: 'INTERNAL_DRAFT' | 'READY_FOR_FILING' | 'MANUALLY_RECORDED_FILED';
  filingStatus?: 'PENDING' | 'FILED' | 'NOT_APPLICABLE';
  dueDate?: string;
  arnNumber?: string;
  filedDate?: string;
  taxLiability?: number;
  itcClaimed?: number;
  netPayable?: number;
  cashLedgerTds?: number;
  cashLedgerTcs?: number;
  cashLedgerOther?: number;
  tcsRatePct?: number;
  notes?: string;
  status: string;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type MasterType =
  | 'FINANCIAL_YEAR'
  | 'UNIT'
  | 'HSN_SAC'
  | 'GST_RATE'
  | 'EXPENSE_CATEGORY'
  | 'COST_CENTRE'
  | 'INVOICE_SERIES'
  | 'ECO_OPERATOR'
  | 'PAYMENT_TERM';

export interface MasterItem {
  id: string;
  companyId: string;
  masterType: MasterType;
  code: string;
  name: string;
  description?: string;
  numericValue?: number;
  meta?: Record<string, string | number | boolean>;
  status: string;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface AuditLog {
  id: string;
  companyId: string;
  financialYear?: string;
  module: string;
  action: string;
  entityId: string;
  summary: string;
  userEmail: string;
  status: string;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface RolePermission {
  view: boolean;
  create: boolean;
  edit: boolean;
  delete: boolean;
  finalise: boolean;
  export: boolean;
}

export const ROLE_PERMISSION_MATRIX: Record<UserRole, Record<string, RolePermission>> = {
  [UserRole.OWNER]: {
    all: { view: true, create: true, edit: true, delete: true, finalise: true, export: true },
  },
  [UserRole.ADMIN]: {
    all: { view: true, create: true, edit: true, delete: true, finalise: true, export: true },
  },
  [UserRole.ACCOUNTANT]: {
    dashboard: { view: true, create: false, edit: false, delete: false, finalise: false, export: true },
    sales: { view: true, create: true, edit: true, delete: false, finalise: true, export: true },
    purchases: { view: true, create: true, edit: true, delete: false, finalise: true, export: true },
    inventory: { view: true, create: true, edit: true, delete: false, finalise: true, export: true },
    parties: { view: true, create: true, edit: true, delete: false, finalise: true, export: true },
    accounting: { view: true, create: true, edit: true, delete: false, finalise: true, export: true },
    banking: { view: true, create: true, edit: true, delete: false, finalise: true, export: true },
    gst: { view: true, create: true, edit: true, delete: false, finalise: true, export: true },
    statements: { view: true, create: false, edit: false, delete: false, finalise: false, export: true },
    reports: { view: true, create: false, edit: false, delete: false, finalise: false, export: true },
    masters: { view: true, create: true, edit: true, delete: false, finalise: true, export: true },
    settings: { view: true, create: false, edit: false, delete: false, finalise: false, export: false },
  },
  [UserRole.SALES]: {
    dashboard: { view: true, create: false, edit: false, delete: false, finalise: false, export: false },
    sales: { view: true, create: true, edit: true, delete: false, finalise: true, export: true },
    parties: { view: true, create: true, edit: true, delete: false, finalise: false, export: true },
    inventory: { view: true, create: false, edit: false, delete: false, finalise: false, export: false },
    reports: { view: true, create: false, edit: false, delete: false, finalise: false, export: true },
  },
  [UserRole.PURCHASE]: {
    dashboard: { view: true, create: false, edit: false, delete: false, finalise: false, export: false },
    purchases: { view: true, create: true, edit: true, delete: false, finalise: true, export: true },
    parties: { view: true, create: true, edit: true, delete: false, finalise: false, export: true },
    inventory: { view: true, create: false, edit: false, delete: false, finalise: false, export: false },
    reports: { view: true, create: false, edit: false, delete: false, finalise: false, export: true },
  },
  [UserRole.INVENTORY]: {
    dashboard: { view: true, create: false, edit: false, delete: false, finalise: false, export: false },
    inventory: { view: true, create: true, edit: true, delete: false, finalise: true, export: true },
    reports: { view: true, create: false, edit: false, delete: false, finalise: false, export: true },
  },
  [UserRole.READ_ONLY]: {
    all: { view: true, create: false, edit: false, delete: false, finalise: false, export: true },
  },
};

export type ModuleKey =
  | 'dashboard'
  | 'sales'
  | 'purchases'
  | 'inventory'
  | 'parties'
  | 'accounting'
  | 'banking'
  | 'gst'
  | 'statements'
  | 'reports'
  | 'masters'
  | 'settings';

export const ALL_MODULE_KEYS: { key: ModuleKey; label: string }[] = [
  { key: 'dashboard', label: 'Dashboard' },
  { key: 'sales', label: 'Sales & Invoicing' },
  { key: 'purchases', label: 'Purchases & Expenses' },
  { key: 'inventory', label: 'Inventory' },
  { key: 'parties', label: 'Parties & Ledgers' },
  { key: 'accounting', label: 'Accounting' },
  { key: 'banking', label: 'Banking & Recon' },
  { key: 'gst', label: 'GST Compliance' },
  { key: 'statements', label: 'Financial Statements' },
  { key: 'reports', label: 'Reports' },
  { key: 'masters', label: 'Masters' },
  { key: 'settings', label: 'Settings & Users' },
];

export function buildModulePermissionsForRole(role: UserRole): Record<ModuleKey, RolePermission> {
  const matrix = ROLE_PERMISSION_MATRIX[role] || ROLE_PERMISSION_MATRIX[UserRole.READ_ONLY];
  const empty: RolePermission = { view: false, create: false, edit: false, delete: false, finalise: false, export: false };
  const result = {} as Record<ModuleKey, RolePermission>;
  for (const mod of ALL_MODULE_KEYS) {
    const src = matrix.all || matrix[mod.key] || empty;
    result[mod.key] = { ...src };
  }
  return result;
}

export interface NavItem {
  key: ModuleKey;
  label: string;
  subtabs: { key: string; label: string }[];
}

export const ERP_NAVIGATION: NavItem[] = [
  { key: 'dashboard', label: 'Dashboard', subtabs: [] },
  {
    key: 'sales',
    label: 'Sales & Invoicing',
    subtabs: [
      { key: 'overview', label: 'Sales Overview' },
      { key: 'create', label: 'Create Invoice' },
      { key: 'register', label: 'Sales Register' },
      { key: 'ecommerce', label: 'E-Commerce Import' },
      { key: 'outstanding', label: 'Customer Outstanding' },
      { key: 'returns', label: 'Returns & Credit Notes' },
      { key: 'reports', label: 'Sales Reports' },
    ],
  },
  {
    key: 'purchases',
    label: 'Purchases & Expenses',
    subtabs: [
      { key: 'overview', label: 'Purchase Overview' },
      { key: 'entry', label: 'Purchase Invoice Entry' },
      { key: 'register', label: 'Purchase Register' },
      { key: 'expenses', label: 'Expense Management' },
      { key: 'returns', label: 'Returns & Debit Notes' },
      { key: 'import', label: 'Excel Import' },
      { key: 'outstanding', label: 'Supplier Outstanding' },
      { key: 'reports', label: 'Purchase Reports' },
    ],
  },
  {
    key: 'inventory',
    label: 'Inventory & Stock',
    subtabs: [
      { key: 'overview', label: 'Stock Overview' },
      { key: 'items', label: 'Item Master' },
      { key: 'register', label: 'Stock Register' },
      { key: 'in', label: 'Stock In' },
      { key: 'out', label: 'Stock Out' },
      { key: 'adjustment', label: 'Stock Adjustment' },
      { key: 'valuation', label: 'Stock Valuation' },
      { key: 'reports', label: 'Inventory Reports' },
    ],
  },
  {
    key: 'parties',
    label: 'Customers & Vendors',
    subtabs: [
      { key: 'customers', label: 'Customer Master' },
      { key: 'vendors', label: 'Vendor Master' },
      { key: 'statements', label: 'Party Ledgers' },
    ],
  },
  {
    key: 'accounting',
    label: 'Accounting & Ledgers',
    subtabs: [
      { key: 'overview', label: 'Accounting Overview' },
      { key: 'coa', label: 'Chart of Accounts' },
      { key: 'ledger', label: 'General Ledger' },
      { key: 'journals', label: 'Journal Entries' },
      { key: 'cashbook', label: 'Cash Book' },
      { key: 'bankbook', label: 'Bank Book' },
      { key: 'trialbalance', label: 'Trial Balance' },
      { key: 'daybook', label: 'Day Book' },
      { key: 'reports', label: 'Accounting Reports' },
    ],
  },
  {
    key: 'banking',
    label: 'Banking & Cash Management',
    subtabs: [
      { key: 'overview', label: 'Banking Overview' },
      { key: 'banks', label: 'Bank Accounts' },
      { key: 'cash', label: 'Cash Accounts' },
      { key: 'transactions', label: 'Bank Transactions' },
      { key: 'reconciliation', label: 'Bank Reconciliation' },
      { key: 'payments', label: 'Payment Management' },
      { key: 'receipts', label: 'Receipt Management' },
      { key: 'cashflow', label: 'Cash Flow' },
    ],
  },
  {
    key: 'gst',
    label: 'GST Management',
    subtabs: [
      { key: 'overview', label: 'GST Overview' },
      { key: 'gstr1', label: 'GSTR-1 Preparation' },
      { key: 'gstr3b', label: 'GSTR-3B Preparation' },
      { key: 'gstr2b', label: 'GSTR-2B Reconciliation' },
      { key: 'itc', label: 'ITC Management' },
      { key: 'liability', label: 'GST Liability & Payment' },
      { key: 'reports', label: 'GST Reports' },
    ],
  },
  {
    key: 'statements',
    label: 'Financial Statements',
    subtabs: [
      { key: 'balance-sheet', label: 'Balance Sheet' },
      { key: 'pnl', label: 'Profit & Loss Account' },
      { key: 'cashflow', label: 'Cash Flow Statement' },
      { key: 'schedules', label: 'Schedules' },
      { key: 'ratios', label: 'Financial Ratios' },
    ],
  },
  {
    key: 'reports',
    label: 'Reports & MIS',
    subtabs: [
      { key: 'overview', label: 'Business Overview' },
      { key: 'sales', label: 'Sales Analysis' },
      { key: 'purchases', label: 'Purchases & Expenses' },
      { key: 'audit', label: 'CA & Audit Pack' },
      { key: 'inventory', label: 'Inventory & Stock' },
    ],
  },
  {
    key: 'masters',
    label: 'Masters',
    subtabs: [
      { key: 'company', label: 'Company Master' },
      { key: 'fy', label: 'Financial Year Master' },
      { key: 'units', label: 'Units & HSN/SAC' },
      { key: 'gst-rates', label: 'GST Rate Master' },
      { key: 'categories', label: 'Expense Categories' },
      { key: 'series', label: 'Invoice Series' },
      { key: 'eco', label: 'E-Commerce Operators' },
      { key: 'terms', label: 'Payment Terms' },
    ],
  },
  {
    key: 'settings',
    label: 'User Management & Settings',
    subtabs: [
      { key: 'users', label: 'Users & Roles' },
      { key: 'permissions', label: 'Permission Matrix' },
      { key: 'audit', label: 'Audit Logs' },
      { key: 'app', label: 'Application Settings' },
    ],
  },
];

export interface ErpDataBundle {
  parties: Party[];
  items: InventoryItem[];
  ledgers: Ledger[];
  salesInvoices: SalesInvoice[];
  ecoBatches: EcoBatch[];
  ecoTransactions: EcoTransaction[];
  purchases: PurchaseRecord[];
  purchaseBatches: PurchaseBatch[];
  vouchers: Voucher[];
  stockMovements: StockMovement[];
  bankAccounts: BankAccount[];
  bankTransactions: BankTransaction[];
  gstr2bRecords: Gstr2bRecord[];
  gstFilings: GstFiling[];
  masters: MasterItem[];
  auditLogs: AuditLog[];
  members: CompanyMember[];
  roles: CustomRole[];
  invites: CompanyInvite[];
}
