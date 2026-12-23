import React, { useMemo, useState } from 'react';
import { deleteDoc, doc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { Check, Download, Pencil, Trash2, Upload, X } from 'lucide-react';
import {
  DocStatus,
  SalesDocType,
  VoucherType,
  type BankAccount,
  type BankTransaction,
} from '../../types/erp.ts';
import { useErp } from '../../contexts/ErpContext.tsx';
import { db } from '../../lib/firebase.ts';
import { computeFinancialStatements, suggestBankMatches } from '../../lib/accounting.ts';
import { exportRowsToExcel, parseSpreadsheetFile } from '../../lib/exportUtils.ts';
import { formatDateDDMMMYYYY, formatINR, parseDateToISO, round2, todayISO } from '../../lib/format.ts';
import { addBankAccount, logAudit, postVoucher } from '../../lib/postingEngine.ts';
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
import { DocRefLink } from '../ui/EntityLinks.tsx';

const SUBTABS = [
  { key: 'overview', label: 'Banking Overview' },
  { key: 'banks', label: 'Bank Accounts' },
  { key: 'cash', label: 'Cash Accounts' },
  { key: 'transactions', label: 'Bank Transactions' },
  { key: 'reconciliation', label: 'Bank Reconciliation' },
  { key: 'payments', label: 'Payment Management' },
  { key: 'receipts', label: 'Receipt Management' },
  { key: 'cashflow', label: 'Cash Flow' },
];

export function BankingModule() {
  const { activeCompany, activeSubtab, data, financialYear, reportingMonth, customDateFrom, customDateTo, currencySymbol, user, navigate, refreshData, notify, can } = useErp();
  const curSymTrim = (currencySymbol || '₹').trim();

  const fs = useMemo(() => computeFinancialStatements(data, financialYear, reportingMonth), [data, financialYear, reportingMonth, customDateFrom, customDateTo]);
  const bankAcc = data.bankAccounts.find((a) => a.accountType === 'BANK') || data.bankAccounts[0];

  // Add / Edit Bank Account
  const [editingBankId, setEditingBankId] = useState<string | null>(null);
  const [baName, setBaName] = useState('');
  const [baBank, setBaBank] = useState('');
  const [baNum, setBaNum] = useState('');
  const [baIfsc, setBaIfsc] = useState('');
  const [baStatus, setBaStatus] = useState<'ACTIVE' | 'INACTIVE'>('ACTIVE');
  const [deleteBankTarget, setDeleteBankTarget] = useState<BankAccount | null>(null);

  // Edit / Delete Bank Transaction
  const [editingTx, setEditingTx] = useState<BankTransaction | null>(null);
  const [txBankId, setTxBankId] = useState('');
  const [txDate, setTxDate] = useState('');
  const [txLedgerName, setTxLedgerName] = useState('');
  const [txRef, setTxRef] = useState('');
  const [txDesc, setTxDesc] = useState('');
  const [txDebit, setTxDebit] = useState(0);
  const [txCredit, setTxCredit] = useState(0);
  const [txNote, setTxNote] = useState('');
  const [deleteTxTarget, setDeleteTxTarget] = useState<BankTransaction | null>(null);

  // Receipt / Payment Form
  const [payDate, setPayDate] = useState(todayISO());
  const [payAccountId, setPayAccountId] = useState('ldg_1010');
  const [payPartyId, setPayPartyId] = useState('');
  const [payDocId, setPayDocId] = useState('');
  const [payAmount, setPayAmount] = useState(0);
  const [payMode, setPayMode] = useState<'BANK_TRANSFER' | 'UPI' | 'CASH' | 'CHEQUE'>('BANK_TRANSFER');
  const [payRef, setPayRef] = useState('');
  const [payNote, setPayNote] = useState('');

  const suggestions = useMemo(() => {
    if (!bankAcc) return new Map();
    return suggestBankMatches(data.bankTransactions, data.vouchers, bankAcc);
  }, [data.bankTransactions, data.vouchers, bankAcc]);

  const handleDownloadBankTemplate = () => {
    const yr = financialYear.slice(0, 4);
    const defaultBankName = bankAcc?.accountName || 'HDFC Current Account';
    const sampleExpenseLedger =
      data.ledgers.find((l) => l.nature === 'EXPENSE')?.name || 'Office Expenses';
    const samplePartyLedger =
      data.parties.find((p) => p.partyType === 'CUSTOMER')?.name || 'Sundry Debtors';
    const sampleVendorLedger =
      data.parties.find((p) => p.partyType === 'VENDOR')?.name || 'Sundry Creditors';

    const columns = [
      { header: 'Bank Account', key: 'bankAccount' },
      { header: 'Date', key: 'date' },
      { header: 'Ledger Names', key: 'ledgerNames' },
      { header: 'Ref No', key: 'refNo' },
      { header: 'Narration', key: 'narration' },
      { header: 'Debit', key: 'debit' },
      { header: 'Credit', key: 'credit' },
      { header: 'Note', key: 'note' },
    ];

    const sampleRows = [
      {
        bankAccount: defaultBankName,
        date: `${yr}-04-05`,
        ledgerNames: samplePartyLedger,
        refNo: 'NEFT2604050012',
        narration: 'Customer receipt against tax invoice',
        debit: 0,
        credit: 45000,
        note: 'Received via NEFT',
      },
      {
        bankAccount: defaultBankName,
        date: `${yr}-04-08`,
        ledgerNames: sampleVendorLedger,
        refNo: 'IMPS2604080045',
        narration: 'Supplier bill settlement',
        debit: 18500,
        credit: 0,
        note: 'Part payment',
      },
      {
        bankAccount: defaultBankName,
        date: `${yr}-04-12`,
        ledgerNames: sampleExpenseLedger,
        refNo: 'UPI2604120089',
        narration: 'Monthly internet & office utility charges',
        debit: 2360,
        credit: 0,
        note: 'Auto-debit',
      },
    ];

    exportRowsToExcel('LekhaBooks_Bank_Statement_Template', 'Bank_Statement', columns, sampleRows);
    notify('success', 'Downloaded Bank Statement Excel template.');
  };

  const handleImportStatement = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !activeCompany || !user || !bankAcc) {
      if (!bankAcc) notify('error', 'Add a bank account first before importing statements.');
      return;
    }
    try {
      const parsed = await parseSpreadsheetFile(file);
      let count = 0;
      for (const row of parsed.rows) {
        const bankLabel = String(row['Bank Account'] || row['Bank'] || row['Account'] || '').trim();
        const matchedBank = bankLabel
          ? data.bankAccounts.find(
              (a) =>
                a.accountName.toLowerCase() === bankLabel.toLowerCase() ||
                (a.bankName || '').toLowerCase() === bankLabel.toLowerCase() ||
                (a.accountNumber || '').toLowerCase() === bankLabel.toLowerCase()
            )
          : undefined;
        const targetBankId = matchedBank?.id || bankAcc.id;

        const dt = parseDateToISO(row['Date'] || row['Txn Date'] || row['Value Date']);
        const ledgerName = String(
          row['Ledger Names'] || row['Ledger Name'] || row['Ledger'] || ''
        ).trim();
        const ref = String(
          row['Ref No'] || row['Reference'] || row['Ref'] || row['UTR'] || row['Cheque No'] || ''
        ).trim();
        const desc = String(
          row['Narration'] || row['Description'] || row['Particulars'] || 'Bank Entry'
        ).trim();
        const note = String(row['Note'] || row['Notes'] || row['Remarks'] || '').trim();
        const dr = Number(String(row['Debit'] || row['Withdrawal'] || 0).replace(/[₹$€£,\s]/g, '')) || 0;
        const cr = Number(String(row['Credit'] || row['Deposit'] || 0).replace(/[₹$€£,\s]/g, '')) || 0;
        if (dr === 0 && cr === 0) continue;

        const id = `btx_${Date.now().toString(36)}_${count}`;
        const payload: Record<string, unknown> = {
          companyId: activeCompany.id,
          financialYear,
          bankAccountId: targetBankId,
          txDate: dt,
          description: desc.slice(0, 200),
          reference: ref.slice(0, 80),
          debit: round2(dr),
          credit: round2(cr),
          matchStatus: 'UNMATCHED',
          status: 'UNRECONCILED',
          createdBy: user.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        if (ledgerName) payload.ledgerName = ledgerName.slice(0, 120);
        if (note) payload.note = note.slice(0, 200);

        await setDoc(doc(db, 'companies', activeCompany.id, 'bankTransactions', id), payload);
        count++;
      }
      await logAudit(
        activeCompany.id,
        financialYear,
        'Banking',
        'BANK_TX_IMPORTED',
        file.name,
        `Imported ${count} bank statement lines from "${file.name}".`,
        user.uid,
        user.email || ''
      );
      await refreshData();
      notify('success', `Imported ${count} bank statement lines (unreconciled — confirm matches manually).`);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Statement import failed.');
    }
    e.target.value = '';
  };

  const resetBankForm = () => {
    setEditingBankId(null);
    setBaName('');
    setBaBank('');
    setBaNum('');
    setBaIfsc('');
    setBaStatus('ACTIVE');
  };

  const startEditBank = (a: BankAccount) => {
    setEditingBankId(a.id);
    setBaName(a.accountName);
    setBaBank(a.bankName || '');
    setBaNum(a.accountNumber || '');
    setBaIfsc(a.ifsc || '');
    setBaStatus(a.status === 'INACTIVE' ? 'INACTIVE' : 'ACTIVE');
  };

  const handleSaveBankAccount = async () => {
    if (!activeCompany || !user || !baName.trim()) {
      notify('error', 'Account title is required.');
      return;
    }
    if (editingBankId) {
      await updateDoc(doc(db, 'companies', activeCompany.id, 'bankAccounts', editingBankId), {
        accountName: baName.trim(),
        bankName: baBank.trim(),
        accountNumber: baNum.trim(),
        ifsc: baIfsc.trim().toUpperCase(),
        status: baStatus,
        updatedAt: serverTimestamp(),
      });
      await logAudit(
        activeCompany.id,
        financialYear,
        'Banking',
        'BANK_ACCOUNT_UPDATED',
        editingBankId,
        `Updated bank account "${baName.trim()}" (${baBank.trim() || '—'}, Status: ${baStatus}).`,
        user.uid,
        user.email || ''
      );
      notify('success', `Updated account "${baName.trim()}".`);
    } else {
      await addBankAccount(
        activeCompany.id,
        {
          accountType: activeSubtab === 'cash' ? 'CASH' : 'BANK',
          accountName: baName.trim(),
          bankName: baBank.trim(),
          accountNumber: baNum.trim(),
          ifsc: baIfsc.trim().toUpperCase(),
          ledgerId: activeSubtab === 'cash' ? 'ldg_1001' : 'ldg_1010',
          openingBalance: 0,
          status: baStatus,
        },
        user.uid
      );
      await logAudit(
        activeCompany.id,
        financialYear,
        'Banking',
        'BANK_ACCOUNT_CREATED',
        baName.trim(),
        `Added ${activeSubtab === 'cash' ? 'cash' : 'bank'} account "${baName.trim()}".`,
        user.uid,
        user.email || ''
      );
      notify('success', 'Bank account added.');
    }
    resetBankForm();
    await refreshData();
  };

  const handleDeleteBankAccount = async () => {
    if (!activeCompany || !user || !deleteBankTarget) return;
    const hasTx = data.bankTransactions.some((t) => t.bankAccountId === deleteBankTarget.id);
    if (hasTx) {
      notify('error', 'Cannot delete an account with imported transactions. Edit it and set Status to INACTIVE instead.');
      setDeleteBankTarget(null);
      return;
    }
    try {
      await deleteDoc(doc(db, 'companies', activeCompany.id, 'bankAccounts', deleteBankTarget.id));
      await logAudit(
        activeCompany.id,
        financialYear,
        'Banking',
        'BANK_ACCOUNT_DELETED',
        deleteBankTarget.id,
        `Deleted account "${deleteBankTarget.accountName}".`,
        user.uid,
        user.email || ''
      );
      const nm = deleteBankTarget.accountName;
      setDeleteBankTarget(null);
      if (editingBankId === deleteBankTarget.id) resetBankForm();
      await refreshData();
      notify('success', `Deleted account "${nm}".`);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to delete bank account.');
    }
  };

  const startEditTx = (tx: BankTransaction) => {
    setEditingTx(tx);
    setTxBankId(tx.bankAccountId);
    setTxDate(tx.txDate);
    setTxLedgerName(tx.ledgerName || '');
    setTxRef(tx.reference || '');
    setTxDesc(tx.description);
    setTxDebit(Number(tx.debit || 0));
    setTxCredit(Number(tx.credit || 0));
    setTxNote(tx.note || '');
  };

  const handleSaveTx = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeCompany || !user || !editingTx) return;
    await updateDoc(doc(db, 'companies', activeCompany.id, 'bankTransactions', editingTx.id), {
      bankAccountId: txBankId || editingTx.bankAccountId,
      txDate,
      ledgerName: txLedgerName.trim(),
      reference: txRef.trim(),
      description: txDesc.trim(),
      debit: round2(txDebit),
      credit: round2(txCredit),
      note: txNote.trim(),
      updatedAt: serverTimestamp(),
    });
    await logAudit(
      activeCompany.id,
      financialYear,
      'Banking',
      'BANK_TX_UPDATED',
      editingTx.id,
      `Updated bank line ${txDate} "${txDesc.trim().slice(0, 60)}" (Dr: ${round2(txDebit)}, Cr: ${round2(txCredit)}, Ledger: ${txLedgerName.trim() || '—'}).`,
      user.uid,
      user.email || ''
    );
    setEditingTx(null);
    await refreshData();
    notify('success', 'Bank transaction updated.');
  };

  const handleDeleteTx = async () => {
    if (!activeCompany || !user || !deleteTxTarget) return;
    try {
      await deleteDoc(doc(db, 'companies', activeCompany.id, 'bankTransactions', deleteTxTarget.id));
      await logAudit(
        activeCompany.id,
        financialYear,
        'Banking',
        'BANK_TX_DELETED',
        deleteTxTarget.id,
        `Deleted bank statement line ${deleteTxTarget.txDate} "${deleteTxTarget.description.slice(0, 60)}" (Dr: ${deleteTxTarget.debit}, Cr: ${deleteTxTarget.credit}).`,
        user.uid,
        user.email || ''
      );
      setDeleteTxTarget(null);
      await refreshData();
      notify('success', 'Bank statement transaction deleted.');
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to delete bank transaction.');
    }
  };

  const handleConfirmMatch = async (txId: string, voucherId: string) => {
    if (!activeCompany || !user) return;
    await updateDoc(doc(db, 'companies', activeCompany.id, 'bankTransactions', txId), {
      matchStatus: 'MATCHED',
      matchedVoucherId: voucherId,
      reconciledAt: todayISO(),
      status: 'RECONCILED',
      updatedAt: serverTimestamp(),
    });
    await logAudit(
      activeCompany.id,
      financialYear,
      'Banking',
      'BANK_TX_RECONCILED',
      txId,
      `Confirmed reconciliation match between bank line ${txId} and voucher ${voucherId}.`,
      user.uid,
      user.email || ''
    );
    await refreshData();
    notify('success', 'Bank transaction manually confirmed & reconciled.');
  };

  const handlePostReceiptOrPayment = async (isReceipt: boolean) => {
    if (!activeCompany || !user || payAmount <= 0) {
      notify('error', 'Enter a valid amount greater than zero.');
      return;
    }
    const party = data.parties.find((p) => p.id === payPartyId);
    const bankLedger = data.ledgers.find((l) => l.id === payAccountId) || data.ledgers.find((l) => l.isBank);
    if (!bankLedger) return;

    const lines = isReceipt
      ? [
          { ledgerId: bankLedger.id, ledgerName: bankLedger.name, debit: round2(payAmount), credit: 0 },
          { ledgerId: 'ldg_1100', ledgerName: party?.name || 'Sundry Debtors (Control)', debit: 0, credit: round2(payAmount) },
        ]
      : [
          { ledgerId: 'ldg_2001', ledgerName: party?.name || 'Sundry Creditors (Control)', debit: round2(payAmount), credit: 0 },
          { ledgerId: bankLedger.id, ledgerName: bankLedger.name, debit: 0, credit: round2(payAmount) },
        ];

    let linkedUpdate: { collection: 'salesInvoices' | 'purchases'; id: string; newPaidAmount: number; newStatus: DocStatus } | undefined;
    if (payDocId) {
      if (isReceipt) {
        const inv = data.salesInvoices.find((i) => i.id === payDocId);
        if (inv) {
          const newPaid = round2((inv.paidAmount || 0) + payAmount);
          linkedUpdate = {
            collection: 'salesInvoices',
            id: inv.id,
            newPaidAmount: newPaid,
            newStatus: newPaid >= inv.grandTotal - 0.5 ? DocStatus.PAID : DocStatus.PARTIALLY_PAID,
          };
        }
      } else {
        const pur = data.purchases.find((p) => p.id === payDocId);
        if (pur) {
          const newPaid = round2((pur.paidAmount || 0) + payAmount);
          linkedUpdate = {
            collection: 'purchases',
            id: pur.id,
            newPaidAmount: newPaid,
            newStatus: newPaid >= pur.grandTotal - 0.5 ? DocStatus.PAID : DocStatus.PARTIALLY_PAID,
          };
        }
      }
    }

    await postVoucher(
      activeCompany.id,
      {
        financialYear,
        voucherType: isReceipt ? VoucherType.RECEIPT : VoucherType.PAYMENT,
        voucherNumber: `${isReceipt ? 'REC' : 'PAY'}/${financialYear.slice(2, 4)}/${String(data.vouchers.length + 1).padStart(3, '0')}`,
        voucherDate: payDate,
        narration: payNote || `${isReceipt ? 'Receipt from' : 'Payment to'} ${party?.name || 'Party'} via ${payMode}`,
        partyId: payPartyId || undefined,
        partyName: party?.name,
        referenceDocId: payDocId || undefined,
        paymentMode: payMode,
        instrumentRef: payRef,
        lines,
        totalDebit: round2(payAmount),
        totalCredit: round2(payAmount),
        status: 'POSTED',
      },
      user.uid,
      user.email || '',
      linkedUpdate
    );
    setPayAmount(0);
    setPayRef('');
    setPayNote('');
    setPayDocId('');
    await refreshData();
    notify('success', `${isReceipt ? 'Receipt' : 'Payment'} voucher posted and party balance updated.`);
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="Banking & Cash Management"
        subtitle={`Bank Balance: ${formatINR(fs.bankBalance)} · Cash Balance: ${formatINR(fs.cashBalance)}`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={handleDownloadBankTemplate} className={btnSecondary}>
              <Download className="w-3.5 h-3.5" />
              Sample Template (.xlsx)
            </button>
            <label className={`${btnSecondary} cursor-pointer`}>
              <Upload className="w-3.5 h-3.5" />
              Import Bank Statement
              <input type="file" accept=".csv,.xlsx,.xls" onChange={handleImportStatement} className="sr-only" />
            </label>
          </div>
        }
      />

      <div className="flex items-center gap-1 overflow-x-auto pb-1 border-b border-slate-200">
        {SUBTABS.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => navigate('banking', t.key)}
            className={`px-3 py-2 text-[12.5px] font-medium whitespace-nowrap shrink-0 border-b-2 ${
              activeSubtab === t.key ? 'border-[#0B5D6B] text-[#0B5D6B]' : 'border-transparent text-slate-600'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {activeSubtab === 'overview' && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <KpiTile label="Bank Balance" value={formatINR(fs.bankBalance)} tone="accent" />
          <KpiTile label="Cash Balance" value={formatINR(fs.cashBalance)} />
          <KpiTile label="Unreconciled Bank Lines" value={String(data.bankTransactions.filter((t) => t.matchStatus !== 'MATCHED').length)} tone="warning" />
          <KpiTile label="Net Cash Flow (Period)" value={formatINR(fs.cashFlow.netChange)} tone={fs.cashFlow.netChange >= 0 ? 'positive' : 'negative'} />
        </div>
      )}

      {(activeSubtab === 'banks' || activeSubtab === 'cash') && (
        <div className="space-y-4">
          {((activeSubtab === 'banks' && can('banking', 'create')) || (editingBankId && can('banking', 'edit'))) && (
            <SectionCard
              title={editingBankId ? `Edit Account — ${baName}` : 'Add Bank Account'}
              actions={
                editingBankId ? (
                  <button type="button" onClick={resetBankForm} className={btnSecondary}>
                    <X className="w-3.5 h-3.5" /> Cancel
                  </button>
                ) : undefined
              }
            >
              <div className="grid grid-cols-1 sm:grid-cols-6 gap-3">
                <div><label className={labelCls}>Account Title</label><input className={inputCls} value={baName} onChange={(e) => setBaName(e.target.value)} placeholder="HDFC Current" /></div>
                <div><label className={labelCls}>Bank Name</label><input className={inputCls} value={baBank} onChange={(e) => setBaBank(e.target.value)} /></div>
                <div><label className={labelCls}>Account No.</label><input className={`${inputCls} font-mono`} value={baNum} onChange={(e) => setBaNum(e.target.value)} /></div>
                <div><label className={labelCls}>IFSC</label><input className={`${inputCls} font-mono uppercase`} value={baIfsc} onChange={(e) => setBaIfsc(e.target.value.toUpperCase())} /></div>
                <div>
                  <label className={labelCls}>Status</label>
                  <select className={inputCls} value={baStatus} onChange={(e) => setBaStatus(e.target.value as 'ACTIVE' | 'INACTIVE')}>
                    <option value="ACTIVE">Active</option>
                    <option value="INACTIVE">Inactive</option>
                  </select>
                </div>
                <div className="flex items-end">
                  <button type="button" onClick={handleSaveBankAccount} className={btnPrimary}>
                    {editingBankId ? 'Update Account' : 'Add Account'}
                  </button>
                </div>
              </div>
            </SectionCard>
          )}
          <SectionCard title={activeSubtab === 'cash' ? 'Cash Accounts' : 'Bank Accounts'} noPad>
            <table className="w-full text-[12.5px]">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="px-4 py-2 text-left font-medium">Account Name</th>
                  <th className="px-3 py-2 text-left font-medium">Bank / Type</th>
                  <th className="px-3 py-2 text-left font-medium">Account No. / IFSC</th>
                  <th className="px-3 py-2 text-left font-medium">Status</th>
                  <th className="px-4 py-2 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.bankAccounts
                  .filter((a) => (activeSubtab === 'cash' ? a.accountType === 'CASH' : a.accountType === 'BANK'))
                  .map((a) => (
                    <tr key={a.id} className="hover:bg-slate-50">
                      <td className="px-4 py-2 font-medium">{a.accountName}</td>
                      <td className="px-3 py-2">{a.bankName || a.accountType}</td>
                      <td className="px-3 py-2 font-mono">{a.accountNumber || '—'} {a.ifsc ? `/ ${a.ifsc}` : ''}</td>
                      <td className="px-3 py-2"><StatusText status={a.status} /></td>
                      <td className="px-4 py-2 text-right">
                        <div className="inline-flex items-center gap-0.5">
                          {can('banking', 'edit') && (
                            <button
                              type="button"
                              onClick={() => startEditBank(a)}
                              className="p-1.5 text-slate-500 hover:text-[#0B5D6B] hover:bg-slate-100 rounded"
                              title="Edit Account"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {can('banking', 'delete') && (
                            <button
                              type="button"
                              onClick={() => setDeleteBankTarget(a)}
                              className="p-1.5 text-slate-500 hover:text-red-700 hover:bg-red-50 rounded"
                              title="Delete Account"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </SectionCard>
        </div>
      )}

      {(activeSubtab === 'transactions' || activeSubtab === 'reconciliation') && (
        <SectionCard title="Bank Statement & Manual Reconciliation" meta="Auto-suggested matches require explicit confirmation before marking reconciled" noPad>
          <div className="overflow-x-auto">
            <table className="w-full text-[12.5px]">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="px-3 py-2 text-left font-medium">Bank Account</th>
                  <th className="px-3 py-2 text-left font-medium">Date</th>
                  <th className="px-3 py-2 text-left font-medium">Ledger Names</th>
                  <th className="px-3 py-2 text-left font-medium">Ref No</th>
                  <th className="px-3 py-2 text-left font-medium">Narration</th>
                  <th className="px-3 py-2 text-right font-medium">Debit</th>
                  <th className="px-3 py-2 text-right font-medium">Credit</th>
                  <th className="px-3 py-2 text-left font-medium">Note</th>
                  <th className="px-3 py-2 text-left font-medium">Status</th>
                  <th className="px-3 py-2 text-right font-medium">Match Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.bankTransactions.map((tx) => {
                  const sug = suggestions.get(tx.id);
                  const txBank = data.bankAccounts.find((a) => a.id === tx.bankAccountId);
                  return (
                    <tr key={tx.id} className="hover:bg-slate-50">
                      <td className="px-3 py-2 whitespace-nowrap font-medium text-slate-700">{txBank?.accountName || '—'}</td>
                      <td className="px-3 py-2 font-mono whitespace-nowrap">{formatDateDDMMMYYYY(tx.txDate)}</td>
                      <td className="px-3 py-2 text-slate-700">{tx.ledgerName || '—'}</td>
                      <td className="px-3 py-2 font-mono text-[11.5px] whitespace-nowrap">{tx.reference || '—'}</td>
                      <td className="px-3 py-2 max-w-[220px] truncate" title={tx.description}>{tx.description}</td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums">{tx.debit ? formatINR(tx.debit) : '—'}</td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums">{tx.credit ? formatINR(tx.credit) : '—'}</td>
                      <td className="px-3 py-2 text-slate-500 max-w-[160px] truncate" title={tx.note || ''}>{tx.note || '—'}</td>
                      <td className="px-3 py-2"><StatusText status={tx.matchStatus} /></td>
                      <td className="px-3 py-2 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          {tx.matchStatus === 'MATCHED' ? (
                            <div className="inline-flex items-center gap-2 text-[11.5px] text-emerald-700 font-mono">
                              <span>Reconciled {tx.reconciledAt ? formatDateDDMMMYYYY(tx.reconciledAt) : ''}</span>
                              {tx.matchedVoucherId && (
                                <DocRefLink target={{ kind: 'VOUCHER', id: tx.matchedVoucherId }} label="View" />
                              )}
                            </div>
                          ) : sug ? (
                            <div className="inline-flex items-center gap-2">
                              <DocRefLink target={{ kind: 'VOUCHER', id: sug.id }} label={sug.voucherNumber} />
                              <button type="button" onClick={() => handleConfirmMatch(tx.id, sug.id)} className="inline-flex items-center gap-1 px-2.5 py-1 text-[11.5px] text-emerald-800 bg-emerald-50 border border-emerald-200 rounded hover:bg-emerald-100">
                                <Check className="w-3 h-3" />
                                Confirm
                              </button>
                            </div>
                          ) : (
                            <span className="text-[11.5px] text-slate-400">No auto-match</span>
                          )}
                          {can('banking', 'edit') && (
                            <button
                              type="button"
                              onClick={() => startEditTx(tx)}
                              className="p-1 text-slate-500 hover:text-[#0B5D6B] hover:bg-slate-100 rounded"
                              title="Edit Bank Line"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {can('banking', 'delete') && (
                            <button
                              type="button"
                              onClick={() => setDeleteTxTarget(tx)}
                              className="p-1 text-slate-500 hover:text-red-700 hover:bg-red-50 rounded"
                              title="Delete Bank Line"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {data.bankTransactions.length === 0 && (
                  <tr><td colSpan={10} className="px-4 py-8 text-center text-slate-500">Download the sample Excel template above or import a CSV/Excel bank statement to start reconciliation.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </SectionCard>
      )}

      {(activeSubtab === 'receipts' || activeSubtab === 'payments') && (
        <SectionCard title={activeSubtab === 'receipts' ? 'Record Customer Receipt' : 'Record Supplier Payment'}>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div><label className={labelCls}>Date</label><input type="date" className={inputCls} value={payDate} onChange={(e) => setPayDate(e.target.value)} /></div>
            <div>
              <label className={labelCls}>Bank / Cash Account</label>
              <select className={inputCls} value={payAccountId} onChange={(e) => setPayAccountId(e.target.value)}>
                {data.ledgers.filter((l) => l.isBank || l.isCash).map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
              </select>
            </div>
            <div>
              <label className={labelCls}>{activeSubtab === 'receipts' ? 'Customer' : 'Vendor'}</label>
              <select className={inputCls} value={payPartyId} onChange={(e) => { setPayPartyId(e.target.value); setPayDocId(''); }}>
                <option value="">— Select Party —</option>
                {data.parties
                  .filter((p) => (activeSubtab === 'receipts' ? p.partyType !== 'VENDOR' : p.partyType !== 'CUSTOMER'))
                  .map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </div>
            <div>
              <label className={labelCls}>Allocate Against Invoice (Optional)</label>
              <select
                className={inputCls}
                value={payDocId}
                onChange={(e) => {
                  const id = e.target.value;
                  setPayDocId(id);
                  if (activeSubtab === 'receipts') {
                    const inv = data.salesInvoices.find((i) => i.id === id);
                    if (inv) setPayAmount(round2(inv.grandTotal - (inv.paidAmount || 0)));
                  } else {
                    const pur = data.purchases.find((p) => p.id === id);
                    if (pur) setPayAmount(round2(pur.grandTotal - (pur.paidAmount || 0)));
                  }
                }}
              >
                <option value="">— On Account / Advance —</option>
                {activeSubtab === 'receipts'
                  ? data.salesInvoices
                      .filter((i) => (!payPartyId || i.customerId === payPartyId) && i.docType !== SalesDocType.CREDIT_NOTE && i.status !== DocStatus.CANCELLED && i.status !== DocStatus.DRAFT && i.grandTotal - (i.paidAmount || 0) > 0.01)
                      .map((i) => <option key={i.id} value={i.id}>{i.invoiceNumber} — Due {formatINR(i.grandTotal - (i.paidAmount || 0))}</option>)
                  : data.purchases
                      .filter((p) => (!payPartyId || p.supplierId === payPartyId) && p.status !== DocStatus.CANCELLED && p.status !== DocStatus.DRAFT && p.grandTotal - (p.paidAmount || 0) > 0.01)
                      .map((p) => <option key={p.id} value={p.id}>{p.invoiceNumber} — Due {formatINR(p.grandTotal - (p.paidAmount || 0))}</option>)}
              </select>
            </div>
            <div><label className={labelCls}>Amount ({curSymTrim}) *</label><input type="number" min="0" step="0.01" className={`${inputCls} font-mono`} value={payAmount} onChange={(e) => setPayAmount(Number(e.target.value))} /></div>
            <div>
              <label className={labelCls}>Mode</label>
              <select className={inputCls} value={payMode} onChange={(e) => setPayMode(e.target.value as typeof payMode)}>
                <option value="BANK_TRANSFER">NEFT / RTGS / IMPS</option>
                <option value="UPI">UPI</option>
                <option value="CHEQUE">Cheque</option>
                <option value="CASH">Cash</option>
              </select>
            </div>
            <div><label className={labelCls}>UTR / Cheque Ref</label><input className={`${inputCls} font-mono`} value={payRef} onChange={(e) => setPayRef(e.target.value)} /></div>
            <div className="sm:col-span-2"><label className={labelCls}>Narration</label><input className={inputCls} value={payNote} onChange={(e) => setPayNote(e.target.value)} /></div>
          </div>
          <div className="mt-4">
            <button type="button" onClick={() => handlePostReceiptOrPayment(activeSubtab === 'receipts')} className={btnPrimary}>
              Post {activeSubtab === 'receipts' ? 'Receipt' : 'Payment'} Voucher
            </button>
          </div>
        </SectionCard>
      )}

      {activeSubtab === 'cashflow' && (
        <SectionCard title="Cash Flow Summary" meta={`FY ${financialYear}`}>
          <div className="space-y-2.5 max-w-lg text-[13px]">
            <div className="flex justify-between py-1.5 border-b border-slate-100"><span>Operating Inflows</span><span className="font-mono text-emerald-700">{formatINR(fs.cashFlow.operatingIn)}</span></div>
            <div className="flex justify-between py-1.5 border-b border-slate-100"><span>Operating Outflows</span><span className="font-mono text-red-700">({formatINR(fs.cashFlow.operatingOut)})</span></div>
            <div className="flex justify-between py-1.5 border-b border-slate-200 font-semibold"><span>Net Cash from Operating Activities</span><span className="font-mono">{formatINR(fs.cashFlow.operatingNet)}</span></div>
            <div className="flex justify-between py-1.5 border-b border-slate-100"><span>Net Cash from Investing Activities</span><span className="font-mono">{formatINR(fs.cashFlow.investingNet)}</span></div>
            <div className="flex justify-between py-1.5 border-b border-slate-200"><span>Net Cash from Financing Activities</span><span className="font-mono">{formatINR(fs.cashFlow.financingNet)}</span></div>
            <div className="flex justify-between py-2 font-bold text-[14px] text-[#0B5D6B]"><span>Net Change in Cash &amp; Bank</span><span className="font-mono">{formatINR(fs.cashFlow.netChange)}</span></div>
          </div>
        </SectionCard>
      )}
      {/* Edit Bank Transaction Modal */}
      {editingTx && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
          <div className="bg-white rounded-lg shadow-xl border border-slate-200 max-w-xl w-full p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-200 pb-2.5">
              <h3 className="text-[15px] font-semibold text-[#0F1F2E]">Edit Bank Statement Line</h3>
              <button type="button" onClick={() => setEditingTx(null)} className="text-slate-400 hover:text-slate-700">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSaveTx} className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className={labelCls}>Bank Account</label>
                <select className={inputCls} value={txBankId} onChange={(e) => setTxBankId(e.target.value)}>
                  {data.bankAccounts.map((a) => (
                    <option key={a.id} value={a.id}>{a.accountName}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className={labelCls}>Date</label>
                <input type="date" className={inputCls} value={txDate} onChange={(e) => setTxDate(e.target.value)} required />
              </div>
              <div>
                <label className={labelCls}>Ledger Names</label>
                <input className={inputCls} value={txLedgerName} onChange={(e) => setTxLedgerName(e.target.value)} />
              </div>
              <div>
                <label className={labelCls}>Ref No</label>
                <input className={`${inputCls} font-mono`} value={txRef} onChange={(e) => setTxRef(e.target.value)} />
              </div>
              <div className="sm:col-span-2">
                <label className={labelCls}>Narration</label>
                <input className={inputCls} value={txDesc} onChange={(e) => setTxDesc(e.target.value)} required />
              </div>
              <div>
                <label className={labelCls}>Debit ({curSymTrim})</label>
                <input type="number" min="0" step="0.01" className={`${inputCls} font-mono`} value={txDebit} onChange={(e) => setTxDebit(Number(e.target.value))} />
              </div>
              <div>
                <label className={labelCls}>Credit ({curSymTrim})</label>
                <input type="number" min="0" step="0.01" className={`${inputCls} font-mono`} value={txCredit} onChange={(e) => setTxCredit(Number(e.target.value))} />
              </div>
              <div className="sm:col-span-2">
                <label className={labelCls}>Note</label>
                <input className={inputCls} value={txNote} onChange={(e) => setTxNote(e.target.value)} />
              </div>
              <div className="sm:col-span-2 flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setEditingTx(null)} className={btnSecondary}>Cancel</button>
                <button type="submit" className={btnPrimary}>Save Changes</button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ConfirmModal
        open={Boolean(deleteBankTarget)}
        title={`Delete Account "${deleteBankTarget?.accountName}"?`}
        message="Accounts with imported transactions cannot be deleted — mark them Inactive instead. This action is recorded in the Audit Log."
        confirmLabel="Delete Account"
        destructive
        onCancel={() => setDeleteBankTarget(null)}
        onConfirm={handleDeleteBankAccount}
      />

      <ConfirmModal
        open={Boolean(deleteTxTarget)}
        title={`Delete Bank Line (${deleteTxTarget ? formatDateDDMMMYYYY(deleteTxTarget.txDate) : ''})?`}
        message={`This will permanently remove "${deleteTxTarget?.description}" from the imported bank statement. This action is recorded in the Audit Log.`}
        confirmLabel="Delete Line"
        destructive
        onCancel={() => setDeleteTxTarget(null)}
        onConfirm={handleDeleteTx}
      />
    </div>
  );
}
