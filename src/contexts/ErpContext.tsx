import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  startAfter,
  where,
  writeBatch,
  type DocumentData,
  type Query,
  type QueryDocumentSnapshot,
  type QuerySnapshot,
} from 'firebase/firestore';
import {
  ROLE_PERMISSION_MATRIX,
  type AuditLog,
  type BankAccount,
  type BankTransaction,
  type Company,
  type CompanyAccess,
  type CompanyInvite,
  type CompanyMember,
  type CustomRole,
  type EcoBatch,
  type EcoTransaction,
  type ErpDataBundle,
  type GstFiling,
  type Gstr2bRecord,
  type InventoryItem,
  type Ledger,
  type MasterItem,
  type ModuleKey,
  type Party,
  type PurchaseBatch,
  type PurchaseRecord,
  type SalesInvoice,
  type StockMovement,
  UserRole,
  type Voucher,
} from '../types/erp.ts';
import {
  auth,
  db,
  ensureFirestoreOnline,
  handleFirestoreError,
  isFirestoreOfflineError,
  OperationType,
  testConnection,
} from '../lib/firebase.ts';
import { getFyDateRange, setActiveCurrency, setActiveCustomDateRange } from '../lib/format.ts';
import { ensureUserProfile } from '../lib/postingEngine.ts';

const EMPTY_DATA: ErpDataBundle = {
  parties: [],
  items: [],
  ledgers: [],
  salesInvoices: [],
  ecoBatches: [],
  ecoTransactions: [],
  purchases: [],
  purchaseBatches: [],
  vouchers: [],
  stockMovements: [],
  bankAccounts: [],
  bankTransactions: [],
  gstr2bRecords: [],
  gstFilings: [],
  masters: [],
  auditLogs: [],
  members: [],
  roles: [],
  invites: [],
};

export type PreviewDocTarget =
  | { kind: 'SALES'; id: string }
  | { kind: 'PURCHASE'; id: string }
  | { kind: 'VOUCHER'; id: string }
  | { kind: 'AUTO'; ref: string };

interface ErpContextValue {
  authReady: boolean;
  user: User | null;
  companies: CompanyAccess[];
  activeCompany: Company | null;
  activeRole: UserRole;
  financialYear: string;
  reportingMonth: string; // 'ALL' | 'CUSTOM' | '04'..'03'
  customDateFrom: string;
  customDateTo: string;
  currencySymbol: string;
  currencyCode: string;
  activeModule: ModuleKey;
  activeSubtab: string;
  data: ErpDataBundle;
  loadingCompanies: boolean;
  loadingData: boolean;
  globalSearch: string;
  toast: { type: 'success' | 'error' | 'info'; message: string } | null;
  drillPartyId: string | null;
  drillItemId: string | null;
  previewDoc: PreviewDocTarget | null;
  selectedPartyFocusId: string | null;
  selectedItemFocusId: string | null;
  setGlobalSearch: (s: string) => void;
  setFinancialYear: (fy: string) => void;
  setReportingMonth: (m: string) => void;
  setCustomDateFrom: (d: string) => void;
  setCustomDateTo: (d: string) => void;
  navigate: (module: ModuleKey, subtab?: string) => void;
  openPartyDrilldown: (partyIdOrName: string) => void;
  closePartyDrilldown: () => void;
  openItemDrilldown: (itemIdOrName: string) => void;
  closeItemDrilldown: () => void;
  openDocPreview: (target: PreviewDocTarget) => void;
  closeDocPreview: () => void;
  setSelectedPartyFocusId: (id: string | null) => void;
  setSelectedItemFocusId: (id: string | null) => void;
  selectCompany: (companyId: string) => Promise<void>;
  refreshCompanies: (preferredCompanyId?: string) => Promise<void>;
  refreshData: () => Promise<void>;
  notify: (type: 'success' | 'error' | 'info', message: string) => void;
  clearToast: () => void;
  can: (module: ModuleKey, action: 'view' | 'create' | 'edit' | 'delete' | 'finalise' | 'export') => boolean;
}

const ErpContext = createContext<ErpContextValue | null>(null);

export function ErpProvider({ children }: { children: React.ReactNode }) {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [companies, setCompanies] = useState<CompanyAccess[]>([]);
  const [activeCompany, setActiveCompany] = useState<Company | null>(null);
  const [activeRole, setActiveRole] = useState<UserRole>(UserRole.OWNER);
  const [financialYear, setFinancialYear] = useState('2026-27');
  const [reportingMonth, setReportingMonth] = useState('ALL');
  const [customDateFrom, setCustomDateFrom] = useState(() => getFyDateRange('2026-27').start);
  const [customDateTo, setCustomDateTo] = useState(() => getFyDateRange('2026-27').end);
  const [activeModule, setActiveModule] = useState<ModuleKey>('dashboard');
  const [activeSubtab, setActiveSubtab] = useState('overview');
  const [data, setData] = useState<ErpDataBundle>(EMPTY_DATA);
  const [loadingCompanies, setLoadingCompanies] = useState(false);
  const [loadingData, setLoadingData] = useState(false);
  const [globalSearch, setGlobalSearch] = useState('');
  const [toast, setToast] = useState<{ type: 'success' | 'error' | 'info'; message: string } | null>(null);
  const [drillPartyId, setDrillPartyId] = useState<string | null>(null);
  const [drillItemId, setDrillItemId] = useState<string | null>(null);
  const [previewDoc, setPreviewDoc] = useState<PreviewDocTarget | null>(null);
  const [selectedPartyFocusId, setSelectedPartyFocusId] = useState<string | null>(null);
  const [selectedItemFocusId, setSelectedItemFocusId] = useState<string | null>(null);

  const currencySymbol = activeCompany?.currencySymbol || '₹';
  const currencyCode = activeCompany?.currencyCode || 'INR';

  // Sync module-level format helpers synchronously so every component render and PDF uses exact master values
  setActiveCurrency(currencySymbol, currencyCode);
  setActiveCustomDateRange(customDateFrom, customDateTo);

  // Reset default custom bounds when financial year changes (only if not actively in CUSTOM mode)
  useEffect(() => {
    const r = getFyDateRange(financialYear);
    if (reportingMonth !== 'CUSTOM') {
      setCustomDateFrom(r.start);
      setCustomDateTo(r.end);
    }
  }, [financialYear, reportingMonth]);

  const notify = useCallback((type: 'success' | 'error' | 'info', message: string) => {
    setToast({ type, message });
    window.setTimeout(() => {
      setToast((prev) => (prev?.message === message ? null : prev));
    }, 4500);
  }, []);

  const clearToast = useCallback(() => setToast(null), []);

  const openPartyDrilldown = useCallback(
    (partyIdOrName: string) => {
      const q = partyIdOrName.trim();
      if (!q) return;
      const byId = data.parties.find((p) => p.id === q);
      if (byId) {
        setDrillPartyId(byId.id);
        return;
      }
      const ql = q.toLowerCase();
      const byName = data.parties.find(
        (p) => p.name.toLowerCase() === ql || (p.legalName || '').toLowerCase() === ql
      );
      if (byName) {
        setDrillPartyId(byName.id);
        return;
      }
      // Fallback: pass raw name with prefix so modal still displays matched invoices/purchases
      setDrillPartyId(`name:${q}`);
    },
    [data.parties]
  );

  const closePartyDrilldown = useCallback(() => setDrillPartyId(null), []);

  const openItemDrilldown = useCallback(
    (itemIdOrName: string) => {
      const q = itemIdOrName.trim();
      if (!q) return;
      const byId = data.items.find((i) => i.id === q);
      if (byId) {
        setDrillItemId(byId.id);
        return;
      }
      const ql = q.toLowerCase();
      const byCodeOrName = data.items.find(
        (i) => i.code.toLowerCase() === ql || i.name.toLowerCase() === ql
      );
      if (byCodeOrName) {
        setDrillItemId(byCodeOrName.id);
        return;
      }
      setDrillItemId(`name:${q}`);
    },
    [data.items]
  );

  const closeItemDrilldown = useCallback(() => setDrillItemId(null), []);

  const openDocPreview = useCallback((target: PreviewDocTarget) => {
    setPreviewDoc(target);
  }, []);

  const closeDocPreview = useCallback(() => setPreviewDoc(null), []);

  const navigate = useCallback((module: ModuleKey, subtab?: string) => {
    setActiveModule(module);
    if (subtab) {
      setActiveSubtab(subtab);
    } else {
      const defaults: Record<ModuleKey, string> = {
        dashboard: 'overview',
        sales: 'overview',
        purchases: 'overview',
        inventory: 'overview',
        parties: 'customers',
        accounting: 'overview',
        banking: 'overview',
        gst: 'overview',
        statements: 'balance-sheet',
        reports: 'overview',
        masters: 'company',
        settings: 'users',
      };
      setActiveSubtab(defaults[module]);
    }
  }, []);

  const loadSubcollection = useCallback(async <T,>(companyId: string, sub: string, pageSize = 1000, maxPages = 50): Promise<T[]> => {
    const path = `companies/${companyId}/${sub}`;
    try {
      const colRef = collection(db, 'companies', companyId, sub);
      const results: T[] = [];
      let lastDoc: QueryDocumentSnapshot<DocumentData> | null = null;
      for (let page = 0; page < maxPages; page++) {
        const q: Query<DocumentData> = lastDoc
          ? query(colRef, where('companyId', '==', companyId), startAfter(lastDoc), limit(pageSize))
          : query(colRef, where('companyId', '==', companyId), limit(pageSize));
        const snap: QuerySnapshot<DocumentData> = await getDocs(q);
        snap.docs.forEach((d) => {
          results.push({ id: d.id, ...(d.data() as Record<string, unknown>) } as T);
        });
        if (snap.docs.length < pageSize) break;
        lastDoc = snap.docs[snap.docs.length - 1];
      }
      return results;
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  }, []);

  const loadCompanyMembers = useCallback(async (companyId: string): Promise<CompanyMember[]> => {
    const path = `companies/${companyId}/members`;
    try {
      const q = query(
        collection(db, 'companies', companyId, 'members'),
        where('active', 'in', [true, false]),
        limit(100)
      );
      const snap = await getDocs(q);
      return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Record<string, unknown>) }) as CompanyMember);
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  }, []);

  const loadCompanyInvites = useCallback(
    async (companyId: string, role?: UserRole): Promise<CompanyInvite[]> => {
      if (role !== UserRole.OWNER && role !== UserRole.ADMIN) return [];
      const path = 'companyInvites';
      try {
        const q = query(
          collection(db, 'companyInvites'),
          where('companyId', '==', companyId),
          limit(100)
        );
        const snap = await getDocs(q);
        return snap.docs.map(
          (d) => ({ id: d.id, ...(d.data() as Record<string, unknown>) }) as CompanyInvite
        );
      } catch (error) {
        console.warn('Could not load company invites:', error);
        handleFirestoreError(error, OperationType.LIST, path);
      }
    },
    []
  );

  const acceptPendingInvites = useCallback(async (u: User): Promise<boolean> => {
    if (!u.emailVerified || !u.email) return false;
    const emailLower = u.email.trim().toLowerCase();
    try {
      const q = query(
        collection(db, 'companyInvites'),
        where('email', '==', emailLower),
        where('status', '==', 'PENDING'),
        limit(20)
      );
      const snap = await getDocs(q);
      if (snap.empty) return false;

      let acceptedAny = false;
      for (const d of snap.docs) {
        const inv = d.data() as CompanyInvite;
        const memberRef = doc(db, 'companies', inv.companyId, 'members', u.uid);
        const accessRef = doc(db, 'users', u.uid, 'companyAccess', inv.companyId);
        const inviteRef = doc(db, 'companyInvites', d.id);

        try {
          const existingAccess = await getDoc(accessRef);
          if (existingAccess.exists()) continue;

          const batch = writeBatch(db);
          batch.update(inviteRef, {
            status: 'ACCEPTED',
            acceptedBy: u.uid,
            updatedAt: serverTimestamp(),
          });
          batch.set(memberRef, {
            uid: u.uid,
            email: emailLower,
            authProvider: 'GOOGLE',
            inviteId: d.id,
            displayName: (u.displayName || inv.displayName || emailLower).slice(0, 120),
            role: inv.role,
            customRoleId: inv.customRoleId || '',
            customRoleName: inv.customRoleName || '',
            active: true,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          batch.set(accessRef, {
            companyId: inv.companyId,
            companyName: inv.companyName,
            gstin: inv.gstin || '',
            role: inv.role,
            userId: u.uid,
            createdAt: serverTimestamp(),
          });
          await batch.commit();
          acceptedAny = true;
        } catch (claimErr) {
          console.warn('Could not claim invite', d.id, claimErr);
        }
      }
      return acceptedAny;
    } catch (err) {
      console.warn('Pending invite check failed:', err);
      return false;
    }
  }, []);

  const loadAllData = useCallback(
    async (companyId: string, role?: UserRole) => {
      setLoadingData(true);
      try {
        const [
          parties,
          items,
          ledgers,
          salesInvoices,
          ecoBatches,
          ecoTransactions,
          purchases,
          purchaseBatches,
          vouchers,
          stockMovements,
          bankAccounts,
          bankTransactions,
          gstr2bRecords,
          gstFilings,
          masters,
          auditLogs,
          members,
          roles,
          invites,
        ] = await Promise.all([
          loadSubcollection<Party>(companyId, 'parties'),
          loadSubcollection<InventoryItem>(companyId, 'items'),
          loadSubcollection<Ledger>(companyId, 'ledgers'),
          loadSubcollection<SalesInvoice>(companyId, 'salesInvoices'),
          loadSubcollection<EcoBatch>(companyId, 'ecoBatches'),
          loadSubcollection<EcoTransaction>(companyId, 'ecoTransactions'),
          loadSubcollection<PurchaseRecord>(companyId, 'purchases'),
          loadSubcollection<PurchaseBatch>(companyId, 'purchaseBatches'),
          loadSubcollection<Voucher>(companyId, 'vouchers'),
          loadSubcollection<StockMovement>(companyId, 'stockMovements'),
          loadSubcollection<BankAccount>(companyId, 'bankAccounts'),
          loadSubcollection<BankTransaction>(companyId, 'bankTransactions'),
          loadSubcollection<Gstr2bRecord>(companyId, 'gstr2bRecords'),
          loadSubcollection<GstFiling>(companyId, 'gstFilings'),
          loadSubcollection<MasterItem>(companyId, 'masters'),
          loadSubcollection<AuditLog>(companyId, 'auditLogs'),
          loadCompanyMembers(companyId),
          loadSubcollection<CustomRole>(companyId, 'roles'),
          loadCompanyInvites(companyId, role),
        ]);

        setData({
          parties,
          items,
          ledgers,
          salesInvoices,
          ecoBatches,
          ecoTransactions,
          purchases,
          purchaseBatches,
          vouchers,
          stockMovements,
          bankAccounts,
          bankTransactions,
          gstr2bRecords,
          gstFilings,
          masters,
          auditLogs,
          members,
          roles,
          invites,
        });
      } catch (err) {
        notify('error', err instanceof Error ? err.message : 'Failed to load company records.');
      } finally {
        setLoadingData(false);
      }
    },
    [loadSubcollection, loadCompanyMembers, loadCompanyInvites, notify]
  );

  const selectCompany = useCallback(
    async (companyId: string) => {
      const path = `companies/${companyId}`;
      try {
        const snap = await getDoc(doc(db, 'companies', companyId));
        if (!snap.exists()) return;
        const company = { id: snap.id, ...(snap.data() as Record<string, unknown>) } as Company;
        setActiveCompany(company);
        setFinancialYear(company.activeFinancialYear || '2026-27');
        const access = companies.find((c) => c.companyId === companyId);
        const role = access?.role || UserRole.OWNER;
        if (access) setActiveRole(role);
        await loadAllData(companyId, role);
      } catch (error) {
        handleFirestoreError(error, OperationType.GET, path);
      }
    },
    [companies, loadAllData]
  );

  const refreshCompanies = useCallback(
    async (preferredCompanyId?: string) => {
      if (!user) return;
      setLoadingCompanies(true);
      const path = `users/${user.uid}/companyAccess`;
      try {
        // Automatically claim any pending Google email invites for this signed-in user
        const claimed = await acceptPendingInvites(user);
        if (claimed) {
          notify('success', 'Your staff invitation has been accepted and workspace access enabled.');
        }

        const q = query(
          collection(db, 'users', user.uid, 'companyAccess'),
          where('userId', '==', user.uid),
          limit(50)
        );
        const snap = await getDocs(q).catch(async (firstErr) => {
          if (isFirestoreOfflineError(firstErr)) {
            await ensureFirestoreOnline();
            await new Promise((r) => setTimeout(r, 900));
            return getDocs(q);
          }
          throw firstErr;
        });
        const list = snap.docs.map((d) => d.data() as CompanyAccess);
        setCompanies(list);

        const targetId =
          preferredCompanyId ||
          (activeCompany && list.some((c) => c.companyId === activeCompany.id)
            ? activeCompany.id
            : list[0]?.companyId);

        if (targetId) {
          const compSnap = await getDoc(doc(db, 'companies', targetId));
          if (compSnap.exists()) {
            const comp = { id: compSnap.id, ...(compSnap.data() as Record<string, unknown>) } as Company;
            setActiveCompany(comp);
            setFinancialYear(comp.activeFinancialYear || '2026-27');
            const access = list.find((c) => c.companyId === targetId);
            const role = access?.role || UserRole.OWNER;
            setActiveRole(role);
            await loadAllData(targetId, role);
          }
        } else {
          setActiveCompany(null);
          setData(EMPTY_DATA);
        }
      } catch (error) {
        if (isFirestoreOfflineError(error)) {
          notify('error', 'Unable to reach Cloud Firestore. Please check your connection and try again.');
          return;
        }
        handleFirestoreError(error, OperationType.LIST, path);
      } finally {
        setLoadingCompanies(false);
      }
    },
    [user, activeCompany, loadAllData, acceptPendingInvites, notify]
  );

  const refreshData = useCallback(async () => {
    if (!activeCompany) return;
    const compSnap = await getDoc(doc(db, 'companies', activeCompany.id));
    if (compSnap.exists()) {
      setActiveCompany({ id: compSnap.id, ...(compSnap.data() as Record<string, unknown>) } as Company);
    }
    await loadAllData(activeCompany.id, activeRole);
  }, [activeCompany, activeRole, loadAllData]);

  const can = useCallback(
    (module: ModuleKey, action: 'view' | 'create' | 'edit' | 'delete' | 'finalise' | 'export') => {
      if (activeRole === UserRole.OWNER) return true;
      const member = user ? data.members.find((m) => m.uid === user.uid) : undefined;
      if (member?.customRoleId) {
        const customRole = data.roles.find((r) => r.id === member.customRoleId);
        if (customRole?.permissions?.[module]) {
          return Boolean(customRole.permissions[module][action]);
        }
      }
      const matrix = ROLE_PERMISSION_MATRIX[activeRole];
      if (!matrix) return false;
      const perm = matrix.all || matrix[module];
      if (!perm) return false;
      return Boolean(perm[action]);
    },
    [activeRole, data.members, data.roles, user]
  );

  useEffect(() => {
    void testConnection();
    const unsub = onAuthStateChanged(auth, async (u) => {
      setUser(u);
      setAuthReady(true);
      const isPassword = Boolean(u?.providerData?.some((p) => p.providerId === 'password'));
      if (u && (u.emailVerified || isPassword)) {
        try {
          await ensureUserProfile(u.uid, u.email || '', u.displayName || '');
        } catch (err) {
          if (isFirestoreOfflineError(err)) {
            notify('error', 'Cloud Firestore is temporarily unreachable. Please check your connection and refresh.');
          } else {
            console.error('Failed to sync user profile:', err);
          }
        }
      }
    });
    return () => unsub();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (authReady && user) {
      void refreshCompanies().catch((err) => {
        if (isFirestoreOfflineError(err)) {
          notify('error', 'Cloud Firestore is temporarily unreachable. Please check your connection and refresh.');
        } else {
          console.error('Failed to load companies:', err);
        }
      });
    } else if (authReady && !user) {
      setCompanies([]);
      setActiveCompany(null);
      setData(EMPTY_DATA);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authReady, user?.uid]);

  return (
    <ErpContext.Provider
      value={{
        authReady,
        user,
        companies,
        activeCompany,
        activeRole,
        financialYear,
        reportingMonth,
        customDateFrom,
        customDateTo,
        currencySymbol,
        currencyCode,
        activeModule,
        activeSubtab,
        data,
        loadingCompanies,
        loadingData,
        globalSearch,
        toast,
        drillPartyId,
        drillItemId,
        previewDoc,
        selectedPartyFocusId,
        selectedItemFocusId,
        setGlobalSearch,
        setFinancialYear,
        setReportingMonth,
        setCustomDateFrom,
        setCustomDateTo,
        navigate,
        openPartyDrilldown,
        closePartyDrilldown,
        openItemDrilldown,
        closeItemDrilldown,
        openDocPreview,
        closeDocPreview,
        setSelectedPartyFocusId,
        setSelectedItemFocusId,
        selectCompany,
        refreshCompanies,
        refreshData,
        notify,
        clearToast,
        can,
      }}
    >
      {children}
    </ErpContext.Provider>
  );
}

export function useErp(): ErpContextValue {
  const ctx = useContext(ErpContext);
  if (!ctx) throw new Error('useErp must be used within ErpProvider');
  return ctx;
}
