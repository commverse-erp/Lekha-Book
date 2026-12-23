import React, { useEffect, useMemo, useState } from 'react';
import { deleteDoc, doc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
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
  Download,
  Eye,
  FileText,
  Pencil,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {
  DocStatus,
  FY_MONTHS,
  INDIAN_STATES,
  PurchaseDocType,
  SalesDocType,
  type Party,
} from '../../types/erp.ts';
import { useErp } from '../../contexts/ErpContext.tsx';
import { db } from '../../lib/firebase.ts';
import { logAudit } from '../../lib/postingEngine.ts';
import { computePartyAgeing } from '../../lib/accounting.ts';
import {
  exportReportToPdf,
  exportRowsToCsv,
  exportRowsToExcel,
  type TableExportColumn,
} from '../../lib/exportUtils.ts';
import {
  formatDateDDMMMYYYY,
  formatINR,
  formatPeriodLabel,
  isDateInPeriod,
  round2,
  validateGstin,
} from '../../lib/format.ts';
import {
  btnPrimary,
  btnSecondary,
  ConfirmModal,
  inputCls,
  KpiTile,
  labelCls,
  PageHeader,
  SectionCard,
  StatusText,
} from '../ui/ErpPrimitives.tsx';
import { DocRefLink, PartyLink } from '../ui/EntityLinks.tsx';

export function PartiesModule() {
  const {
    activeCompany,
    activeSubtab,
    data,
    financialYear,
    reportingMonth,
    setReportingMonth,
    customDateFrom,
    customDateTo,
    setCustomDateFrom,
    setCustomDateTo,
    currencySymbol,
    user,
    navigate,
    refreshData,
    notify,
    can,
    openPartyDrilldown,
    selectedPartyFocusId,
    setSelectedPartyFocusId,
  } = useErp();
  const curSymTrim = (currencySymbol || '₹').trim();
  const periodLabel = formatPeriodLabel(financialYear, reportingMonth, customDateFrom, customDateTo);

  const canCreate = can('parties', 'create');
  const canEdit = can('parties', 'edit');
  const canDelete = can('parties', 'delete');

  // Create / Edit Party state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formPartyType, setFormPartyType] = useState<'CUSTOMER' | 'VENDOR' | 'BOTH'>('CUSTOMER');
  const [name, setName] = useState('');
  const [gstin, setGstin] = useState('');
  const [pan, setPan] = useState('');
  const [stateCode, setStateCode] = useState(activeCompany?.stateCode || '27');
  const [billingAddress, setBillingAddress] = useState('');
  const [shippingAddress, setShippingAddress] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [openingBalance, setOpeningBalance] = useState(0);
  const [openingBalanceType, setOpeningBalanceType] = useState<'DR' | 'CR'>('DR');
  const [creditLimit, setCreditLimit] = useState(0);
  const [paymentTermsDays, setPaymentTermsDays] = useState(30);
  const [partyStatus, setPartyStatus] = useState<'ACTIVE' | 'INACTIVE'>('ACTIVE');
  const [saving, setSaving] = useState(false);

  // Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [balFilter, setBalFilter] = useState<'ALL' | 'WITH_BAL' | 'ZERO'>('ALL');
  const [stateFilter, setStateFilter] = useState('ALL');
  const [selectedPartyId, setSelectedPartyId] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<Party | null>(null);

  const tabPartyType: 'CUSTOMER' | 'VENDOR' = activeSubtab === 'vendors' ? 'VENDOR' : 'CUSTOMER';

  useEffect(() => {
    if (!editingId) {
      setFormPartyType(tabPartyType);
      setOpeningBalanceType(tabPartyType === 'CUSTOMER' ? 'DR' : 'CR');
    }
  }, [tabPartyType, editingId]);

  useEffect(() => {
    if (selectedPartyFocusId) {
      setSelectedPartyId(selectedPartyFocusId);
      setSelectedPartyFocusId(null);
    }
  }, [selectedPartyFocusId, setSelectedPartyFocusId]);

  // Compute complete balance summary for EVERY party
  const partyBalances = useMemo(() => {
    const map = new Map<
      string,
      {
        openingSigned: number;
        totalSales: number;
        totalPurchases: number;
        totalReceived: number;
        totalPaid: number;
        netSigned: number; // +DR (receivable), -CR (payable)
        txCount: number;
      }
    >();

    data.parties.forEach((p) => {
      const openingSigned =
        p.openingBalanceType === 'CR'
          ? -Number(p.openingBalance || 0)
          : Number(p.openingBalance || 0);
      map.set(p.id, {
        openingSigned,
        totalSales: 0,
        totalPurchases: 0,
        totalReceived: 0,
        totalPaid: 0,
        netSigned: openingSigned,
        txCount: 0,
      });
    });

    const matchPartyId = (id?: string, nm?: string) => {
      if (id && map.has(id)) return id;
      if (!nm) return '';
      const lower = nm.toLowerCase();
      const found = data.parties.find((p) => p.name.toLowerCase() === lower);
      return found?.id || '';
    };

    data.salesInvoices
      .filter((i) => i.status !== DocStatus.DRAFT && i.status !== DocStatus.CANCELLED)
      .forEach((i) => {
        const pid = matchPartyId(i.customerId, i.customerName);
        if (!pid) return;
        const b = map.get(pid)!;
        const isCn = i.docType === SalesDocType.CREDIT_NOTE;
        b.totalSales = round2(b.totalSales + (isCn ? -i.grandTotal : i.grandTotal));
        b.netSigned = round2(b.netSigned + (isCn ? -i.grandTotal : i.grandTotal));
        b.txCount += 1;
      });

    data.purchases
      .filter((p) => p.status !== DocStatus.DRAFT && p.status !== DocStatus.CANCELLED)
      .forEach((p) => {
        const pid = matchPartyId(p.supplierId, p.supplierName);
        if (!pid) return;
        const b = map.get(pid)!;
        const isRet =
          p.docType === PurchaseDocType.PURCHASE_RETURN ||
          p.docType === PurchaseDocType.DEBIT_NOTE;
        b.totalPurchases = round2(b.totalPurchases + (isRet ? -p.grandTotal : p.grandTotal));
        b.netSigned = round2(b.netSigned + (isRet ? p.grandTotal : -p.grandTotal));
        b.txCount += 1;
      });

    data.vouchers
      .filter((v) => v.voucherType === 'RECEIPT' || v.voucherType === 'PAYMENT')
      .forEach((v) => {
        const pid = matchPartyId(v.partyId, v.partyName);
        if (!pid) return;
        const b = map.get(pid)!;
        if (v.voucherType === 'RECEIPT') {
          b.totalReceived = round2(b.totalReceived + v.totalCredit);
          b.netSigned = round2(b.netSigned - v.totalCredit);
        } else {
          b.totalPaid = round2(b.totalPaid + v.totalDebit);
          b.netSigned = round2(b.netSigned + v.totalDebit);
        }
        b.txCount += 1;
      });

    return map;
  }, [data.parties, data.salesInvoices, data.purchases, data.vouchers]);

  const tabParties = useMemo(
    () => data.parties.filter((p) => p.partyType === tabPartyType || p.partyType === 'BOTH'),
    [data.parties, tabPartyType]
  );

  const filteredParties = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return tabParties.filter((p) => {
      const bal = partyBalances.get(p.id)?.netSigned || 0;
      if (balFilter === 'WITH_BAL' && Math.abs(bal) < 0.01) return false;
      if (balFilter === 'ZERO' && Math.abs(bal) >= 0.01) return false;
      if (stateFilter !== 'ALL' && p.stateCode !== stateFilter) return false;
      if (q) {
        const hay = `${p.name} ${p.gstin || ''} ${p.pan || ''} ${p.state} ${p.phone || ''} ${p.email || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [tabParties, partyBalances, balFilter, stateFilter, searchQuery]);

  // Overview KPIs & Charts for current tab
  const kpiStats = useMemo(() => {
    let billed = 0;
    let settled = 0;
    let outstanding = 0;
    let withBalCount = 0;
    tabParties.forEach((p) => {
      const b = partyBalances.get(p.id);
      if (!b) return;
      if (tabPartyType === 'CUSTOMER') {
        billed = round2(billed + b.totalSales);
        settled = round2(settled + b.totalReceived);
        if (b.netSigned > 0.01) outstanding = round2(outstanding + b.netSigned);
      } else {
        billed = round2(billed + b.totalPurchases);
        settled = round2(settled + b.totalPaid);
        if (b.netSigned < -0.01) outstanding = round2(outstanding + Math.abs(b.netSigned));
      }
      if (Math.abs(b.netSigned) >= 0.01) withBalCount += 1;
    });
    return { total: tabParties.length, withBalCount, billed, settled, outstanding };
  }, [tabParties, partyBalances, tabPartyType]);

  const topBalanceChart = useMemo(() => {
    return tabParties
      .map((p) => {
        const b = partyBalances.get(p.id);
        const val =
          tabPartyType === 'CUSTOMER'
            ? Math.max(0, b?.netSigned || 0)
            : Math.max(0, -(b?.netSigned || 0));
        return {
          name: p.name.length > 18 ? `${p.name.slice(0, 17)}…` : p.name,
          Balance: round2(val),
        };
      })
      .filter((x) => x.Balance > 0)
      .sort((a, b) => b.Balance - a.Balance)
      .slice(0, 6);
  }, [tabParties, partyBalances, tabPartyType]);

  const ageingChart = useMemo(() => {
    const rows = computePartyAgeing(tabPartyType, data.parties, data.salesInvoices, data.purchases);
    return [
      { bucket: '0–30 Days', Amount: round2(rows.reduce((s, r) => s + r.b0_30, 0)) },
      { bucket: '31–60 Days', Amount: round2(rows.reduce((s, r) => s + r.b31_60, 0)) },
      { bucket: '61–90 Days', Amount: round2(rows.reduce((s, r) => s + r.b61_90, 0)) },
      { bucket: '90+ Days', Amount: round2(rows.reduce((s, r) => s + r.b90plus, 0)) },
    ];
  }, [tabPartyType, data.parties, data.salesInvoices, data.purchases]);

  const resetForm = () => {
    setEditingId(null);
    setFormPartyType(tabPartyType);
    setName('');
    setGstin('');
    setPan('');
    setStateCode(activeCompany?.stateCode || '27');
    setBillingAddress('');
    setShippingAddress('');
    setEmail('');
    setPhone('');
    setOpeningBalance(0);
    setOpeningBalanceType(tabPartyType === 'CUSTOMER' ? 'DR' : 'CR');
    setCreditLimit(0);
    setPaymentTermsDays(30);
    setPartyStatus('ACTIVE');
  };

  const loadPartyIntoForm = (p: Party) => {
    setEditingId(p.id);
    setFormPartyType(p.partyType);
    setName(p.name);
    setGstin(p.gstin || '');
    setPan(p.pan || '');
    setStateCode(p.stateCode || activeCompany?.stateCode || '27');
    setBillingAddress(p.billingAddress || '');
    setShippingAddress(p.shippingAddress || '');
    setEmail(p.email || '');
    setPhone(p.phone || '');
    setOpeningBalance(Number(p.openingBalance || 0));
    setOpeningBalanceType(p.openingBalanceType || 'DR');
    setCreditLimit(Number(p.creditLimit || 0));
    setPaymentTermsDays(Number(p.paymentTermsDays || 30));
    setPartyStatus(p.status === 'INACTIVE' ? 'INACTIVE' : 'ACTIVE');
    navigate('parties', p.partyType === 'VENDOR' ? 'vendors' : 'customers');
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeCompany || !user || !name.trim()) {
      notify('error', 'Party name is required.');
      return;
    }
    if (gstin && !validateGstin(gstin)) {
      notify('error', 'Invalid 15-character GSTIN format.');
      return;
    }
    const st = INDIAN_STATES.find((s) => s.code === stateCode) || { code: '27', name: 'Maharashtra' };
    setSaving(true);
    try {
      const payload = {
        partyType: formPartyType,
        name: name.trim(),
        legalName: name.trim(),
        gstin: gstin.trim().toUpperCase(),
        pan: pan.trim().toUpperCase() || (gstin.length >= 12 ? gstin.slice(2, 12).toUpperCase() : ''),
        billingAddress: billingAddress.trim(),
        shippingAddress: (shippingAddress || billingAddress).trim(),
        state: st.name,
        stateCode: st.code,
        placeOfSupply: st.name,
        email: email.trim(),
        phone: phone.trim(),
        openingBalance: Number(openingBalance || 0),
        openingBalanceType,
        creditLimit: Number(creditLimit || 0),
        paymentTermsDays: Number(paymentTermsDays || 30),
        status: partyStatus,
        updatedAt: serverTimestamp(),
      };
      if (editingId) {
        await updateDoc(doc(db, 'companies', activeCompany.id, 'parties', editingId), payload);
        await logAudit(
          activeCompany.id,
          financialYear,
          'Parties',
          'PARTY_UPDATED',
          editingId,
          `Updated ${formPartyType} "${name.trim()}" (GSTIN: ${gstin.trim().toUpperCase() || '—'}, Opening: ${openingBalance} ${openingBalanceType}, Status: ${partyStatus}).`,
          user.uid,
          user.email || ''
        );
        notify('success', `Updated ${formPartyType.toLowerCase()} "${name.trim()}".`);
      } else {
        const id = `pty_${Date.now().toString(36)}`;
        await setDoc(doc(db, 'companies', activeCompany.id, 'parties', id), {
          companyId: activeCompany.id,
          ...payload,
          createdBy: user.uid,
          createdAt: serverTimestamp(),
        });
        await logAudit(
          activeCompany.id,
          financialYear,
          'Parties',
          'PARTY_CREATED',
          id,
          `Created ${formPartyType} "${name.trim()}" (GSTIN: ${gstin.trim().toUpperCase() || '—'}).`,
          user.uid,
          user.email || ''
        );
        notify('success', `Saved ${formPartyType.toLowerCase()} "${name.trim()}".`);
      }
      resetForm();
      await refreshData();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to save party.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!activeCompany || !user || !deleteTarget) return;
    const bal = partyBalances.get(deleteTarget.id);
    if (bal && bal.txCount > 0) {
      notify('error', 'Cannot delete a party with existing transactions. Edit it and set Status to INACTIVE instead.');
      setDeleteTarget(null);
      return;
    }
    try {
      await deleteDoc(doc(db, 'companies', activeCompany.id, 'parties', deleteTarget.id));
      await logAudit(
        activeCompany.id,
        financialYear,
        'Parties',
        'PARTY_DELETED',
        deleteTarget.id,
        `Deleted ${deleteTarget.partyType} "${deleteTarget.name}" (GSTIN: ${deleteTarget.gstin || '—'}).`,
        user.uid,
        user.email || ''
      );
      const nm = deleteTarget.name;
      setDeleteTarget(null);
      await refreshData();
      notify('success', `Deleted party "${nm}".`);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to delete party.');
    }
  };

  // Party Ledger statement
  const statementParty = data.parties.find((p) => p.id === selectedPartyId) || data.parties[0];
  const statementData = useMemo(() => {
    if (!statementParty) return null;
    const matchName = statementParty.name.toLowerCase();
    const openingSigned =
      statementParty.openingBalanceType === 'CR'
        ? -Number(statementParty.openingBalance || 0)
        : Number(statementParty.openingBalance || 0);

    type Row = {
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
    const raw: Omit<Row, 'running'>[] = [];

    data.salesInvoices
      .filter((i) => i.status !== DocStatus.DRAFT && i.status !== DocStatus.CANCELLED && (i.customerId === statementParty.id || i.customerName.toLowerCase() === matchName))
      .forEach((i) => {
        const isCn = i.docType === SalesDocType.CREDIT_NOTE;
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
      .filter((p) => p.status !== DocStatus.DRAFT && p.status !== DocStatus.CANCELLED && (p.supplierId === statementParty.id || p.supplierName.toLowerCase() === matchName))
      .forEach((p) => {
        const isRet = p.docType === PurchaseDocType.PURCHASE_RETURN || p.docType === PurchaseDocType.DEBIT_NOTE;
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
      .filter((v) => (v.voucherType === 'RECEIPT' || v.voucherType === 'PAYMENT') && (v.partyId === statementParty.id || (v.partyName || '').toLowerCase() === matchName))
      .forEach((v) => {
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

    // Fold transactions before the active range start into Opening Balance Brought Forward
    const periodStart =
      reportingMonth === 'CUSTOM' && customDateFrom
        ? customDateFrom
        : reportingMonth !== 'ALL'
          ? (() => {
              const fyStart = Number(financialYear.slice(0, 4));
              const mNum = Number(reportingMonth);
              const year = mNum >= 4 ? fyStart : fyStart + 1;
              return `${year}-${String(mNum).padStart(2, '0')}-01`;
            })()
          : '';

    let broughtForward = openingSigned;
    const periodRaw: Omit<Row, 'running'>[] = [];
    raw.forEach((r) => {
      if (periodStart && r.date < periodStart) {
        broughtForward = round2(broughtForward + r.debit - r.credit);
      } else if (
        reportingMonth === 'ALL' ||
        isDateInPeriod(r.date, financialYear, reportingMonth, customDateFrom, customDateTo)
      ) {
        periodRaw.push(r);
      }
    });

    let running = broughtForward;
    const rows: Row[] = periodRaw.map((r) => {
      running = round2(running + r.debit - r.credit);
      return { ...r, running };
    });

    const totalDr = round2(rows.reduce((s, r) => s + r.debit, 0));
    const totalCr = round2(rows.reduce((s, r) => s + r.credit, 0));
    const monthly = FY_MONTHS.map((m) => {
      const mRows = rows.filter((r) => r.date.slice(5, 7) === m.key);
      return {
        month: m.label,
        Debit: round2(mRows.reduce((s, r) => s + r.debit, 0)),
        Credit: round2(mRows.reduce((s, r) => s + r.credit, 0)),
      };
    });

    return { rows, openingSigned: broughtForward, totalDr, totalCr, closingSigned: running, monthly };
  }, [statementParty, data.salesInvoices, data.purchases, data.vouchers, financialYear, reportingMonth, customDateFrom, customDateTo]);

  const exportCols: TableExportColumn[] = [
    { header: 'Type', key: 'partyType' },
    { header: 'Name', key: 'name' },
    { header: 'GSTIN', key: 'gstin' },
    { header: 'PAN', key: 'pan' },
    { header: 'State', key: 'state' },
    { header: 'Phone', key: 'phone' },
    { header: 'Email', key: 'email' },
    { header: 'Billed', key: 'billed', align: 'right' },
    { header: 'Settled', key: 'settled', align: 'right' },
    { header: 'Net Balance', key: 'balanceLabel', align: 'right' },
  ];

  const exportRows = useMemo(
    () =>
      filteredParties.map((p) => {
        const b = partyBalances.get(p.id);
        const net = b?.netSigned || 0;
        return {
          ...p,
          billed: tabPartyType === 'CUSTOMER' ? b?.totalSales || 0 : b?.totalPurchases || 0,
          settled: tabPartyType === 'CUSTOMER' ? b?.totalReceived || 0 : b?.totalPaid || 0,
          balanceLabel: `${formatINR(Math.abs(net), false)} ${net >= 0 ? 'DR' : 'CR'}`,
        };
      }),
    [filteredParties, partyBalances, tabPartyType]
  );

  return (
    <div className="space-y-4">
      <PageHeader
        title="Customers & Vendors"
        subtitle={`${data.parties.length} total parties · Click any party name for overview, balance chart & transaction statement`}
        actions={
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => exportRowsToExcel(`Parties_${tabPartyType}_${financialYear}`, 'Parties', exportCols, exportRows)}
              className={btnSecondary}
            >
              <Download className="w-3.5 h-3.5" /> Excel
            </button>
            <button
              type="button"
              onClick={() => exportRowsToCsv(`Parties_${tabPartyType}_${financialYear}`, exportCols, exportRows)}
              className={btnSecondary}
            >
              CSV
            </button>
            <button
              type="button"
              onClick={() =>
                exportReportToPdf(
                  activeSubtab === 'vendors' ? 'Vendor Directory & Balances' : 'Customer Directory & Balances',
                  `${periodLabel} · Outstanding: ${formatINR(kpiStats.outstanding)}`,
                  activeCompany,
                  exportCols,
                  exportRows,
                  `Parties_${tabPartyType}_${financialYear}`
                )
              }
              className={btnSecondary}
            >
              PDF
            </button>
          </div>
        }
      />

      <div className="flex items-center gap-1 border-b border-slate-200 pb-1">
        {[
          { key: 'customers', label: 'Customer Master' },
          { key: 'vendors', label: 'Vendor Master' },
          { key: 'statements', label: 'Party Ledgers' },
        ].map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => navigate('parties', t.key)}
            className={`px-3 py-2 text-[12.5px] font-medium border-b-2 ${
              activeSubtab === t.key ? 'border-[#0B5D6B] text-[#0B5D6B]' : 'border-transparent text-slate-600 hover:text-[#0F1F2E]'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {activeSubtab !== 'statements' ? (
        <div className="space-y-4">
          {/* Overview Flash Cards */}
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
            <KpiTile label={tabPartyType === 'CUSTOMER' ? 'Total Customers' : 'Total Vendors'} value={String(kpiStats.total)} tone="accent" />
            <KpiTile label="Parties with Balance" value={String(kpiStats.withBalCount)} />
            <KpiTile label={tabPartyType === 'CUSTOMER' ? 'Total Sales Billed' : 'Total Purchases'} value={formatINR(kpiStats.billed)} />
            <KpiTile label={tabPartyType === 'CUSTOMER' ? 'Total Received' : 'Total Paid'} value={formatINR(kpiStats.settled)} tone="positive" />
            <KpiTile
              label={tabPartyType === 'CUSTOMER' ? 'Total Receivable' : 'Total Payable'}
              value={formatINR(kpiStats.outstanding)}
              tone={kpiStats.outstanding > 0 ? 'warning' : 'positive'}
            />
          </div>

          {/* Analytics Charts */}
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
            <SectionCard title={tabPartyType === 'CUSTOMER' ? 'Top Customers by Receivable Balance' : 'Top Vendors by Payable Balance'}>
              <div className="h-[210px]">
                {topBalanceChart.length === 0 ? (
                  <div className="h-full flex items-center justify-center text-[12.5px] text-slate-500">
                    No open balances for {tabPartyType.toLowerCase()}s.
                  </div>
                ) : (
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={topBalanceChart} layout="vertical" margin={{ left: 20 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                      <XAxis type="number" tick={{ fontSize: 10.5, fill: '#526275' }} />
                      <YAxis type="category" dataKey="name" tick={{ fontSize: 10.5, fill: '#0F1F2E' }} width={135} />
                      <Tooltip formatter={(val: unknown) => formatINR(Number(val))} />
                      <Bar dataKey="Balance" fill={tabPartyType === 'CUSTOMER' ? '#0B5D6B' : '#B45309'} radius={[0, 3, 3, 0]} barSize={20} />
                    </BarChart>
                  </ResponsiveContainer>
                )}
              </div>
            </SectionCard>

            <SectionCard title={tabPartyType === 'CUSTOMER' ? 'Receivable Ageing Buckets' : 'Payable Ageing Buckets'}>
              <div className="h-[210px]">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={ageingChart}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                    <XAxis dataKey="bucket" tick={{ fontSize: 11, fill: '#526275' }} />
                    <YAxis tick={{ fontSize: 10.5, fill: '#526275' }} width={58} />
                    <Tooltip formatter={(val: unknown) => formatINR(Number(val))} />
                    <Bar dataKey="Amount" fill="#1E3A5F" radius={[3, 3, 0, 0]} barSize={36} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </SectionCard>
          </div>

          {/* Add / Edit Form */}
          {(canCreate || (editingId && canEdit)) && (
            <SectionCard
              title={editingId ? `Edit Party — ${name}` : `Add New ${tabPartyType === 'CUSTOMER' ? 'Customer' : 'Vendor'}`}
              actions={
                editingId ? (
                  <button type="button" onClick={resetForm} className={btnSecondary}>
                    <X className="w-3.5 h-3.5" /> Cancel Edit
                  </button>
                ) : undefined
              }
            >
              <form onSubmit={handleSave} className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                <div className="sm:col-span-2">
                  <label className={labelCls}>Legal / Trade Name *</label>
                  <input className={inputCls} value={name} onChange={(e) => setName(e.target.value)} required />
                </div>
                <div>
                  <label className={labelCls}>Party Type</label>
                  <select className={inputCls} value={formPartyType} onChange={(e) => setFormPartyType(e.target.value as 'CUSTOMER' | 'VENDOR' | 'BOTH')}>
                    <option value="CUSTOMER">Customer</option>
                    <option value="VENDOR">Vendor</option>
                    <option value="BOTH">Both (Customer & Vendor)</option>
                  </select>
                </div>
                <div>
                  <label className={labelCls}>Status</label>
                  <select className={inputCls} value={partyStatus} onChange={(e) => setPartyStatus(e.target.value as 'ACTIVE' | 'INACTIVE')}>
                    <option value="ACTIVE">Active</option>
                    <option value="INACTIVE">Inactive</option>
                  </select>
                </div>
                <div>
                  <label className={labelCls}>GSTIN</label>
                  <input
                    className={`${inputCls} font-mono uppercase`}
                    maxLength={15}
                    value={gstin}
                    onChange={(e) => {
                      const v = e.target.value.toUpperCase();
                      setGstin(v);
                      if (v.length >= 2 && INDIAN_STATES.some((s) => s.code === v.slice(0, 2))) setStateCode(v.slice(0, 2));
                      if (v.length >= 12 && !pan) setPan(v.slice(2, 12));
                    }}
                  />
                </div>
                <div>
                  <label className={labelCls}>PAN</label>
                  <input className={`${inputCls} font-mono uppercase`} maxLength={10} value={pan} onChange={(e) => setPan(e.target.value.toUpperCase())} />
                </div>
                <div>
                  <label className={labelCls}>State</label>
                  <select className={inputCls} value={stateCode} onChange={(e) => setStateCode(e.target.value)}>
                    {INDIAN_STATES.map((s) => (
                      <option key={s.code} value={s.code}>{s.code} — {s.name}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className={labelCls}>Phone</label>
                  <input className={inputCls} value={phone} onChange={(e) => setPhone(e.target.value)} />
                </div>
                <div className="sm:col-span-2">
                  <label className={labelCls}>Billing Address</label>
                  <input className={inputCls} value={billingAddress} onChange={(e) => setBillingAddress(e.target.value)} />
                </div>
                <div className="sm:col-span-2">
                  <label className={labelCls}>Shipping Address (Optional)</label>
                  <input className={inputCls} value={shippingAddress} onChange={(e) => setShippingAddress(e.target.value)} placeholder="Defaults to billing address" />
                </div>
                <div>
                  <label className={labelCls}>Email</label>
                  <input type="email" className={inputCls} value={email} onChange={(e) => setEmail(e.target.value)} />
                </div>
                <div>
                  <label className={labelCls}>Opening Balance ({curSymTrim})</label>
                  <div className="flex gap-1">
                    <input type="number" step="0.01" className={`${inputCls} font-mono`} value={openingBalance} onChange={(e) => setOpeningBalance(Number(e.target.value))} />
                    <select className="px-2 border border-slate-300 rounded-md text-[12px] bg-white" value={openingBalanceType} onChange={(e) => setOpeningBalanceType(e.target.value as 'DR' | 'CR')}>
                      <option value="DR">DR</option>
                      <option value="CR">CR</option>
                    </select>
                  </div>
                </div>
                <div>
                  <label className={labelCls}>Credit Limit ({curSymTrim})</label>
                  <input type="number" className={`${inputCls} font-mono`} value={creditLimit} onChange={(e) => setCreditLimit(Number(e.target.value))} />
                </div>
                <div>
                  <label className={labelCls}>Payment Terms (Days)</label>
                  <input type="number" className={`${inputCls} font-mono`} value={paymentTermsDays} onChange={(e) => setPaymentTermsDays(Number(e.target.value))} />
                </div>
                <div className="sm:col-span-4 flex justify-end">
                  <button type="submit" disabled={saving} className={btnPrimary}>
                    {editingId ? <Pencil className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
                    {saving ? 'Saving...' : editingId ? 'Update Party' : 'Save Party'}
                  </button>
                </div>
              </form>
            </SectionCard>
          )}

          {/* Directory Table with Balance per Party */}
          <SectionCard
            title={`${tabPartyType === 'CUSTOMER' ? 'Customers' : 'Vendors'} Directory & Balance Overview (${filteredParties.length})`}
            meta="Click any party name to view full statement, monthly chart & clickable PDF invoices"
            noPad
          >
            <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center gap-2">
              <div className="relative flex-1 min-w-[200px]">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search name, GSTIN, PAN, phone, email..."
                  className="w-full pl-8 pr-7 py-1.5 text-[12.5px] bg-white border border-slate-300 rounded-md focus:outline-none focus:border-[#0B5D6B]"
                />
                {searchQuery && (
                  <button type="button" onClick={() => setSearchQuery('')} className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400">
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
              <select value={balFilter} onChange={(e) => setBalFilter(e.target.value as typeof balFilter)} className="px-2.5 py-1.5 text-[12px] bg-white border border-slate-300 rounded-md">
                <option value="ALL">All Balances</option>
                <option value="WITH_BAL">With Open Balance</option>
                <option value="ZERO">Settled / Zero</option>
              </select>
              <select value={stateFilter} onChange={(e) => setStateFilter(e.target.value)} className="px-2.5 py-1.5 text-[12px] bg-white border border-slate-300 rounded-md">
                <option value="ALL">All States</option>
                {INDIAN_STATES.map((s) => (
                  <option key={s.code} value={s.code}>{s.name}</option>
                ))}
              </select>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-[12.5px]">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="px-4 py-2 text-left font-medium">Name</th>
                    <th className="px-3 py-2 text-left font-medium">GSTIN / State</th>
                    <th className="px-3 py-2 text-left font-medium">Contact</th>
                    <th className="px-3 py-2 text-right font-medium">{tabPartyType === 'CUSTOMER' ? 'Billed' : 'Purchased'}</th>
                    <th className="px-3 py-2 text-right font-medium">{tabPartyType === 'CUSTOMER' ? 'Received' : 'Paid'}</th>
                    <th className="px-3 py-2 text-right font-medium">Net Balance</th>
                    <th className="px-3 py-2 text-left font-medium">Status</th>
                    <th className="px-4 py-2 text-right font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredParties.map((p) => {
                    const b = partyBalances.get(p.id);
                    const net = b?.netSigned || 0;
                    const billed = tabPartyType === 'CUSTOMER' ? b?.totalSales || 0 : b?.totalPurchases || 0;
                    const settled = tabPartyType === 'CUSTOMER' ? b?.totalReceived || 0 : b?.totalPaid || 0;
                    return (
                      <tr key={p.id} className="hover:bg-slate-50">
                        <td className="px-4 py-2">
                          <PartyLink partyId={p.id} name={p.name} />
                          <div className="text-[11px] text-slate-500">
                            {p.partyType === 'BOTH' ? 'Customer & Vendor · ' : ''}
                            {b?.txCount || 0} txns · {p.paymentTermsDays || 0}d terms
                          </div>
                        </td>
                        <td className="px-3 py-2">
                          <div className="font-mono text-[11.5px]">{p.gstin || 'Unregistered'}</div>
                          <div className="text-[11px] text-slate-500">{p.state} ({p.stateCode})</div>
                        </td>
                        <td className="px-3 py-2 text-slate-600 text-[12px]">
                          <div>{p.phone || '—'}</div>
                          {p.email && <div className="text-[11px] text-slate-500 truncate max-w-[160px]">{p.email}</div>}
                        </td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums">{formatINR(billed)}</td>
                        <td className="px-3 py-2 text-right font-mono text-emerald-700 tabular-nums">{formatINR(settled)}</td>
                        <td className={`px-3 py-2 text-right font-mono font-semibold tabular-nums ${net > 0.01 ? 'text-[#0B5D6B]' : net < -0.01 ? 'text-amber-700' : 'text-slate-500'}`}>
                          {formatINR(Math.abs(net))} {net >= 0 ? 'DR' : 'CR'}
                        </td>
                        <td className="px-3 py-2"><StatusText status={p.status === 'INACTIVE' ? 'CANCELLED' : p.status} /></td>
                        <td className="px-4 py-2 text-right">
                          <div className="inline-flex items-center gap-0.5">
                            <button
                              type="button"
                              onClick={() => openPartyDrilldown(p.id)}
                              className="p-1.5 text-slate-500 hover:text-[#0B5D6B] hover:bg-slate-100 rounded"
                              title="Overview & Transactions"
                            >
                              <Eye className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedPartyId(p.id);
                                navigate('parties', 'statements');
                              }}
                              className="p-1.5 text-slate-500 hover:text-[#0B5D6B] hover:bg-slate-100 rounded"
                              title="Open Party Ledger"
                            >
                              <FileText className="w-3.5 h-3.5" />
                            </button>
                            {canEdit && (
                              <button
                                type="button"
                                onClick={() => loadPartyIntoForm(p)}
                                className="p-1.5 text-slate-500 hover:text-[#0B5D6B] hover:bg-slate-100 rounded"
                                title="Edit Party"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                            )}
                            {canDelete && (
                              <button
                                type="button"
                                onClick={() => setDeleteTarget(p)}
                                className="p-1.5 text-slate-500 hover:text-red-700 hover:bg-red-50 rounded"
                                title="Delete Party"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                  {filteredParties.length === 0 && (
                    <tr>
                      <td colSpan={8} className="px-4 py-8 text-center text-slate-500">
                        No {tabPartyType.toLowerCase()}s match your filters.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </SectionCard>
        </div>
      ) : (
        /* PARTY LEDGERS STATEMENT TAB */
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 bg-white border border-slate-200 rounded-md px-4 py-3">
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-2">
                <label className="text-[12.5px] font-medium text-slate-700">Party:</label>
                <select
                  className="px-3 py-1.5 text-[12.5px] border border-slate-300 rounded-md min-w-[230px]"
                  value={statementParty?.id || ''}
                  onChange={(e) => setSelectedPartyId(e.target.value)}
                >
                  {data.parties.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.partyType})
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex items-center gap-1.5 text-[12px]">
                <label className="text-slate-600 font-medium">From</label>
                <input
                  type="date"
                  value={customDateFrom}
                  onChange={(e) => {
                    setCustomDateFrom(e.target.value);
                    setReportingMonth('CUSTOM');
                  }}
                  className="px-2 py-1 text-[12px] border border-slate-300 rounded-md bg-white"
                />
                <span className="text-slate-400">to</span>
                <input
                  type="date"
                  value={customDateTo}
                  onChange={(e) => {
                    setCustomDateTo(e.target.value);
                    setReportingMonth('CUSTOM');
                  }}
                  className="px-2 py-1 text-[12px] border border-slate-300 rounded-md bg-white"
                />
                {reportingMonth === 'CUSTOM' && (
                  <button
                    type="button"
                    onClick={() => setReportingMonth('ALL')}
                    className="text-[11px] text-[#0B5D6B] hover:underline ml-1"
                  >
                    Reset
                  </button>
                )}
              </div>
            </div>
            {statementParty && statementData && (
              <div className="flex items-center gap-1.5">
                {canEdit && (
                  <button type="button" onClick={() => loadPartyIntoForm(statementParty)} className={btnSecondary}>
                    <Pencil className="w-3.5 h-3.5" /> Edit Party
                  </button>
                )}
                <button
                  type="button"
                  onClick={() =>
                    exportRowsToExcel(
                      `Ledger_${statementParty.name.replace(/[^a-zA-Z0-9]/g, '_')}_${financialYear}`,
                      'Statement',
                      [
                        { header: 'Date', key: 'date' },
                        { header: 'Reference', key: 'ref' },
                        { header: 'Type', key: 'type' },
                        { header: 'Debit', key: 'debit' },
                        { header: 'Credit', key: 'credit' },
                        { header: 'Balance', key: 'bal' },
                        { header: 'Status', key: 'status' },
                      ],
                      statementData.rows.map((r) => ({
                        ...r,
                        date: formatDateDDMMMYYYY(r.date),
                        bal: `${formatINR(Math.abs(r.running), false)} ${r.running >= 0 ? 'DR' : 'CR'}`,
                      }))
                    )
                  }
                  className={btnSecondary}
                >
                  Excel
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const totDr = statementData.rows.reduce((s, r) => s + r.debit, 0);
                    const totCr = statementData.rows.reduce((s, r) => s + r.credit, 0);
                    exportReportToPdf(
                      `Party Account Statement — ${statementParty.name}`,
                      `GSTIN: ${statementParty.gstin || 'Unregistered'} · ${periodLabel}`,
                      activeCompany,
                      [
                        { header: 'Date', key: 'date' },
                        { header: 'Reference', key: 'ref' },
                        { header: 'Type', key: 'type' },
                        { header: 'Debit', key: 'debit', align: 'right' },
                        { header: 'Credit', key: 'credit', align: 'right' },
                        { header: 'Balance', key: 'bal', align: 'right' },
                      ],
                      [
                        ...statementData.rows.map((r) => ({
                          date: formatDateDDMMMYYYY(r.date),
                          ref: r.ref,
                          type: r.type,
                          debit: r.debit,
                          credit: r.credit,
                          bal: `${formatINR(Math.abs(r.running), false)} ${r.running >= 0 ? 'DR' : 'CR'}`,
                        })),
                        {
                          date: 'TOTAL',
                          ref: '',
                          type: '',
                          debit: totDr,
                          credit: totCr,
                          bal: `${formatINR(Math.abs(statementData.closingSigned), false)} ${statementData.closingSigned >= 0 ? 'DR' : 'CR'}`,
                        },
                      ],
                      `Statement_${statementParty.name.replace(/[^a-zA-Z0-9]/g, '_')}`,
                      'portrait',
                      {
                        includeSignature: true,
                        summaryPairs: [
                          ['Opening Balance', `${formatINR(Math.abs(statementData.openingSigned))} ${statementData.openingSigned >= 0 ? 'DR' : 'CR'}`],
                          ['Total Debit', formatINR(totDr)],
                          ['Total Credit', formatINR(totCr)],
                          ['Closing Balance', `${formatINR(Math.abs(statementData.closingSigned))} ${statementData.closingSigned >= 0 ? 'DR' : 'CR'}`],
                        ],
                      }
                    );
                  }}
                  className={btnPrimary}
                >
                  PDF Statement
                </button>
              </div>
            )}
          </div>

          {statementParty && statementData && (
            <>
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <KpiTile
                  label="Opening Balance"
                  value={`${formatINR(Math.abs(statementData.openingSigned))} ${statementData.openingSigned >= 0 ? 'DR' : 'CR'}`}
                />
                <KpiTile label="Total Debits" value={formatINR(statementData.totalDr)} tone="accent" />
                <KpiTile label="Total Credits" value={formatINR(statementData.totalCr)} tone="positive" />
                <KpiTile
                  label="Closing Balance"
                  value={`${formatINR(Math.abs(statementData.closingSigned))} ${statementData.closingSigned >= 0 ? 'DR' : 'CR'}`}
                  subtext={statementData.closingSigned >= 0 ? 'Receivable' : 'Payable'}
                  tone={statementData.closingSigned > 0 ? 'accent' : statementData.closingSigned < 0 ? 'warning' : 'neutral'}
                />
              </div>

              <SectionCard title={`Monthly Activity — ${statementParty.name}`}>
                <div className="h-[190px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={statementData.monthly}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                      <XAxis dataKey="month" tick={{ fontSize: 11, fill: '#526275' }} />
                      <YAxis tick={{ fontSize: 11, fill: '#526275' }} width={58} />
                      <Tooltip formatter={(val: unknown) => formatINR(Number(val))} />
                      <Legend wrapperStyle={{ fontSize: 11 }} />
                      <Bar dataKey="Debit" fill="#0B5D6B" radius={[2, 2, 0, 0]} />
                      <Bar dataKey="Credit" fill="#94A3B8" radius={[2, 2, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </SectionCard>

              <SectionCard
                title={`Account Statement (${statementData.rows.length} entries)`}
                meta="Click any Reference No. to open its document preview & download PDF"
                noPad
              >
                <div className="overflow-x-auto">
                  <table className="w-full text-[12.5px]">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                      <tr>
                        <th className="px-4 py-2 text-left font-medium">Date</th>
                        <th className="px-3 py-2 text-left font-medium">Reference</th>
                        <th className="px-3 py-2 text-left font-medium">Type</th>
                        <th className="px-3 py-2 text-right font-medium">Debit</th>
                        <th className="px-3 py-2 text-right font-medium">Credit</th>
                        <th className="px-3 py-2 text-right font-medium">Running Balance</th>
                        <th className="px-4 py-2 text-left font-medium">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      <tr className="bg-slate-50/70 italic text-slate-600">
                        <td className="px-4 py-2">—</td>
                        <td className="px-3 py-2" colSpan={4}>Opening Balance Brought Forward</td>
                        <td className="px-3 py-2 text-right font-mono font-semibold tabular-nums">
                          {formatINR(Math.abs(statementData.openingSigned))} {statementData.openingSigned >= 0 ? 'DR' : 'CR'}
                        </td>
                        <td className="px-4 py-2" />
                      </tr>
                      {statementData.rows.map((r, i) => (
                        <tr key={`${r.docId}_${i}`} className="hover:bg-slate-50">
                          <td className="px-4 py-2 font-mono whitespace-nowrap">{formatDateDDMMMYYYY(r.date)}</td>
                          <td className="px-3 py-2">
                            <DocRefLink label={r.ref} target={{ kind: r.docKind, id: r.docId }} />
                          </td>
                          <td className="px-3 py-2 text-slate-600">{r.type}</td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums">{r.debit ? formatINR(r.debit) : '—'}</td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums">{r.credit ? formatINR(r.credit) : '—'}</td>
                          <td className="px-3 py-2 text-right font-mono font-semibold tabular-nums">
                            {formatINR(Math.abs(r.running))} {r.running >= 0 ? 'DR' : 'CR'}
                          </td>
                          <td className="px-4 py-2"><StatusText status={r.status} /></td>
                        </tr>
                      ))}
                      {statementData.rows.length === 0 && (
                        <tr>
                          <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                            No posted transactions for this party yet.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </SectionCard>
            </>
          )}
        </div>
      )}

      <ConfirmModal
        open={Boolean(deleteTarget)}
        title={`Delete Party "${deleteTarget?.name}"?`}
        message="Parties without transactions can be permanently deleted. Parties with transaction history should be set to Inactive instead."
        confirmLabel="Delete Party"
        destructive
        onCancel={() => setDeleteTarget(null)}
        onConfirm={handleDelete}
      />
    </div>
  );
}
