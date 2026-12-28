import React, { useState } from 'react';
import { Building2, LogOut, ShieldCheck } from 'lucide-react';
import { FINANCIAL_YEARS, INDIAN_STATES } from '../types/erp.ts';
import { signInWithGoogle, signOutUser } from '../lib/firebase.ts';
import { createCompanyWithDefaults, seedSampleBusinessData } from '../lib/postingEngine.ts';
import { validateGstin } from '../lib/format.ts';
import { useErp } from '../contexts/ErpContext.tsx';
import { btnPrimary, btnSecondary, inputCls, labelCls } from './ui/ErpPrimitives.tsx';
import { doc, getDoc } from 'firebase/firestore';
import { db } from '../lib/firebase.ts';
import type { Company } from '../types/erp.ts';

export function SignInScreen() {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleGoogleLogin = async () => {
    setLoading(true);
    setError('');
    try {
      await signInWithGoogle();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Sign-in failed. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F4F6F9] flex flex-col lg:flex-row">
      {/* Left Brand / Overview Panel */}
      <div className="lg:w-[46%] bg-[#0F1F2E] text-white p-10 lg:p-14 flex flex-col justify-between">
        <div>
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded bg-[#0E7485] flex items-center justify-center font-bold text-[15px]">
              LB
            </div>
            <span className="text-[18px] font-semibold tracking-tight">LekhaBooks ERP</span>
          </div>
          <h1 className="mt-12 text-[30px] lg:text-[34px] font-semibold leading-tight tracking-tight max-w-md">
            Cloud accounting, GST compliance, and double-entry books in one integrated ledger.
          </h1>
          <p className="mt-4 text-[14px] text-slate-300 leading-relaxed max-w-md">
            Built for Indian businesses, Chartered Accountants, and accounting teams. Enter every transaction once — sales, purchases, e-commerce imports, receipts, and payments flow automatically into ledgers, GST workings, stock, and financial statements.
          </p>
        </div>
        <div className="mt-12 pt-6 border-t border-white/10 grid grid-cols-2 gap-4 text-[12px] text-slate-300">
          <div>
            <div className="font-semibold text-white">Double-Entry Engine</div>
            <div className="mt-0.5 text-slate-400">Atomic debit-credit posting &amp; audit trail</div>
          </div>
          <div>
            <div className="font-semibold text-white">GST &amp; E-Commerce</div>
            <div className="mt-0.5 text-slate-400">GSTR-1/3B/2B recon &amp; Meesho/Flipkart import</div>
          </div>
          <div>
            <div className="font-semibold text-white">Multi-Company Isolation</div>
            <div className="mt-0.5 text-slate-400">Role-based access across financial years</div>
          </div>
          <div>
            <div className="font-semibold text-white">PDF &amp; Excel Ready</div>
            <div className="mt-0.5 text-slate-400">Tax invoices, DD-MMM-YYYY &amp; INR lakhs</div>
          </div>
        </div>
      </div>

      {/* Right Sign-In Form */}
      <div className="flex-1 flex items-center justify-center p-8 lg:p-14">
        <div className="w-full max-w-md bg-white border border-slate-200 rounded-md p-8">
          <div className="flex items-center gap-2 text-[#0B5D6B] text-[12px] font-semibold mb-3">
            <ShieldCheck className="w-4 h-4" />
            <span>Authenticated Cloud Workspace</span>
          </div>
          <h2 className="text-[20px] font-semibold text-[#0F1F2E]">Sign in to LekhaBooks ERP</h2>
          <p className="text-[13px] text-slate-500 mt-1.5">
            Sign in with your Google account. Invited staff members automatically join their assigned company workspace with their configured role.
          </p>

          {error && (
            <div className="mt-4 px-3 py-2.5 text-[12.5px] text-red-800 bg-red-50 border border-red-200 rounded-md">
              {error}
            </div>
          )}

          <button
            type="button"
            onClick={handleGoogleLogin}
            disabled={loading}
            className="mt-5 w-full flex items-center justify-center gap-2.5 px-4 py-2.5 text-[13.5px] font-medium text-white bg-[#0B5D6B] hover:bg-[#084853] rounded-md transition-colors disabled:opacity-60"
          >
            {loading ? 'Signing in...' : 'Continue with Google'}
          </button>

          <p className="mt-5 text-[11.5px] text-slate-500 leading-relaxed">
            Each company workspace is strictly isolated by user membership and role permissions. Every posted transaction is recorded in an append-only audit log.
          </p>
        </div>
      </div>
    </div>
  );
}

export function CompanyOnboardingModal({
  isModal = false,
  onClose,
}: {
  isModal?: boolean;
  onClose?: () => void;
}) {
  const { user, refreshCompanies, notify } = useErp();
  const [legalName, setLegalName] = useState('');
  const [gstin, setGstin] = useState('');
  const [pan, setPan] = useState('');
  const [stateCode, setStateCode] = useState('27');
  const [address, setAddress] = useState('');
  const [phone, setPhone] = useState('');
  const [bankName, setBankName] = useState('HDFC Bank Ltd');
  const [bankAccountNo, setBankAccountNo] = useState('');
  const [bankIfsc, setBankIfsc] = useState('');
  const [fy, setFy] = useState('2026-27');
  const [invoicePrefix, setInvoicePrefix] = useState('INV');
  const [loadSample, setLoadSample] = useState(true);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    if (!legalName.trim()) {
      setErr('Legal company name is required.');
      return;
    }
    if (gstin && !validateGstin(gstin)) {
      setErr('Please enter a valid 15-character GSTIN or leave blank if unregistered.');
      return;
    }
    const st = INDIAN_STATES.find((s) => s.code === stateCode) || { code: '27', name: 'Maharashtra' };
    setSaving(true);
    setErr('');
    try {
      const companyId = await createCompanyWithDefaults(
        user.uid,
        user.email || '',
        user.displayName || '',
        {
          legalName,
          gstin,
          pan: pan || (gstin.length >= 12 ? gstin.slice(2, 12) : ''),
          address,
          state: st.name,
          stateCode: st.code,
          phone,
          bankName,
          bankAccountNo,
          bankIfsc,
          signatoryName: user.displayName || 'Authorised Signatory',
          activeFinancialYear: fy,
          invoicePrefix,
        }
      );

      if (loadSample) {
        const snap = await getDoc(doc(db, 'companies', companyId));
        if (snap.exists()) {
          await seedSampleBusinessData(
            { id: snap.id, ...(snap.data() as Record<string, unknown>) } as Company,
            user.uid,
            user.email || ''
          );
        }
      }

      await refreshCompanies(companyId);
      notify(
        'success',
        `Company "${legalName}" created${loadSample ? ' with sample Indian GST records.' : '.'}`
      );
      onClose?.();
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Failed to create company.');
    } finally {
      setSaving(false);
    }
  };

  const formContent = (
    <div className="w-full max-w-2xl bg-white border border-slate-200 rounded-md p-6 md:p-7">
      <div className="flex items-start justify-between gap-4 pb-4 border-b border-slate-200">
        <div>
          <div className="flex items-center gap-2 text-[#0B5D6B] text-[12px] font-semibold">
            <Building2 className="w-4 h-4" />
            <span>Company Setup</span>
          </div>
          <h2 className="text-[19px] font-semibold text-[#0F1F2E] mt-1">
            Create Your Company Workspace
          </h2>
          <p className="text-[12.5px] text-slate-500 mt-0.5">
            Automatically provisions Indian Chart of Accounts, GST rates, units, and ECO operators.
          </p>
        </div>
        {!isModal && (
          <button
            type="button"
            onClick={() => signOutUser()}
            className="inline-flex items-center gap-1.5 text-[12px] text-slate-500 hover:text-slate-800"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign out
          </button>
        )}
      </div>

      {err && (
        <div className="mt-4 px-3 py-2 text-[12.5px] text-red-800 bg-red-50 border border-red-200 rounded-md">
          {err}
        </div>
      )}

      <form onSubmit={handleCreate} className="mt-5 space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="md:col-span-2">
            <label className={labelCls}>Company Legal Name *</label>
            <input
              className={inputCls}
              placeholder="e.g. Shree Ganesh Enterprises Pvt. Ltd."
              value={legalName}
              onChange={(e) => setLegalName(e.target.value)}
              required
            />
          </div>
          <div>
            <label className={labelCls}>GSTIN (Optional)</label>
            <input
              className={`${inputCls} font-mono uppercase`}
              placeholder="27AABCS1429B1ZB"
              maxLength={15}
              value={gstin}
              onChange={(e) => {
                const v = e.target.value.toUpperCase();
                setGstin(v);
                if (v.length >= 2 && INDIAN_STATES.some((s) => s.code === v.slice(0, 2))) {
                  setStateCode(v.slice(0, 2));
                }
                if (v.length >= 12 && !pan) setPan(v.slice(2, 12));
              }}
            />
          </div>
          <div>
            <label className={labelCls}>PAN</label>
            <input
              className={`${inputCls} font-mono uppercase`}
              placeholder="AABCS1429B"
              maxLength={10}
              value={pan}
              onChange={(e) => setPan(e.target.value.toUpperCase())}
            />
          </div>
          <div>
            <label className={labelCls}>Registered State *</label>
            <select
              className={inputCls}
              value={stateCode}
              onChange={(e) => setStateCode(e.target.value)}
            >
              {INDIAN_STATES.map((s) => (
                <option key={s.code} value={s.code}>
                  {s.code} — {s.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className={labelCls}>Active Financial Year *</label>
            <select className={inputCls} value={fy} onChange={(e) => setFy(e.target.value)}>
              {FINANCIAL_YEARS.map((y) => (
                <option key={y} value={y}>
                  FY {y}
                </option>
              ))}
            </select>
          </div>
          <div className="md:col-span-2">
            <label className={labelCls}>Registered Address</label>
            <input
              className={inputCls}
              placeholder="Office/Factory address, City, PIN"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
            />
          </div>
          <div>
            <label className={labelCls}>Contact Phone</label>
            <input
              className={inputCls}
              placeholder="+91 98200 00000"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
            />
          </div>
          <div>
            <label className={labelCls}>Invoice Series Prefix</label>
            <input
              className={`${inputCls} font-mono uppercase`}
              placeholder="INV"
              value={invoicePrefix}
              onChange={(e) => setInvoicePrefix(e.target.value.toUpperCase())}
            />
          </div>
          <div>
            <label className={labelCls}>Bank Name</label>
            <input
              className={inputCls}
              value={bankName}
              onChange={(e) => setBankName(e.target.value)}
            />
          </div>
          <div>
            <label className={labelCls}>Account Number &amp; IFSC</label>
            <div className="grid grid-cols-2 gap-2">
              <input
                className={`${inputCls} font-mono`}
                placeholder="Account No."
                value={bankAccountNo}
                onChange={(e) => setBankAccountNo(e.target.value)}
              />
              <input
                className={`${inputCls} font-mono uppercase`}
                placeholder="IFSC"
                value={bankIfsc}
                onChange={(e) => setBankIfsc(e.target.value.toUpperCase())}
              />
            </div>
          </div>
        </div>

        <label className="flex items-start gap-2.5 p-3 bg-slate-50 border border-slate-200 rounded-md cursor-pointer">
          <input
            type="checkbox"
            checked={loadSample}
            onChange={(e) => setLoadSample(e.target.checked)}
            className="mt-0.5 accent-[#0B5D6B]"
          />
          <div className="text-[12.5px]">
            <div className="font-medium text-[#0F1F2E]">
              Load starter sample Indian GST transactions
            </div>
            <div className="text-slate-500 text-[11.5px] mt-0.5">
              Includes 2 customers, 2 vendors, 3 stock items, balanced opening capital, 2 B2B invoices, 1 purchase, 1 expense bill, 1 partial receipt, and a Meesho multi-HSN import batch so you can immediately verify ledgers, GSTR-1/3B, and statements.
            </div>
          </div>
        </label>

        <div className="flex items-center justify-end gap-2 pt-2">
          {isModal && onClose && (
            <button type="button" onClick={onClose} className={btnSecondary}>
              Cancel
            </button>
          )}
          <button type="submit" disabled={saving} className={btnPrimary}>
            {saving ? 'Provisioning company...' : 'Create Company Workspace'}
          </button>
        </div>
      </form>
    </div>
  );

  if (isModal) {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 overflow-y-auto">
        {formContent}
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#F4F6F9] flex items-center justify-center p-6">
      {formContent}
    </div>
  );
}
