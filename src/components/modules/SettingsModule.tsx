import React, { useMemo, useState } from 'react';
import { Download, Search } from 'lucide-react';
import { ROLE_PERMISSION_MATRIX, UserRole } from '../../types/erp.ts';
import { useErp } from '../../contexts/ErpContext.tsx';
import { formatDateDDMMMYYYY, formatINR } from '../../lib/format.ts';
import { btnSecondary, PageHeader, SectionCard, StatusText } from '../ui/ErpPrimitives.tsx';

const SUBTABS = [
  { key: 'users', label: 'Users & Roles' },
  { key: 'permissions', label: 'Permission Matrix' },
  { key: 'audit', label: 'Audit Logs' },
  { key: 'app', label: 'Application Settings & Backup' },
];

function formatAuditTime(ts: unknown): string {
  if (!ts) return '—';
  let d: Date | null = null;
  if (typeof ts === 'object' && ts !== null && 'toDate' in ts && typeof (ts as { toDate: () => Date }).toDate === 'function') {
    d = (ts as { toDate: () => Date }).toDate();
  } else if (typeof ts === 'string' || typeof ts === 'number') {
    const parsed = new Date(ts);
    if (!Number.isNaN(parsed.getTime())) d = parsed;
  }
  if (!d) return '—';
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${formatDateDDMMMYYYY(d)} ${hh}:${mm}`;
}

export function SettingsModule() {
  const { activeCompany, activeSubtab, data, financialYear, currencyCode, navigate, notify } = useErp();
  const [auditSearch, setAuditSearch] = useState('');
  const [auditModule, setAuditModule] = useState('ALL');

  const auditModules = useMemo(
    () => Array.from(new Set(data.auditLogs.map((l) => l.module))).sort(),
    [data.auditLogs]
  );

  const filteredAuditLogs = useMemo(() => {
    const q = auditSearch.trim().toLowerCase();
    return [...data.auditLogs]
      .sort((a, b) => {
        const ta = typeof a.createdAt === 'object' && a.createdAt && 'toMillis' in a.createdAt
          ? (a.createdAt as { toMillis: () => number }).toMillis()
          : 0;
        const tb = typeof b.createdAt === 'object' && b.createdAt && 'toMillis' in b.createdAt
          ? (b.createdAt as { toMillis: () => number }).toMillis()
          : 0;
        return tb - ta;
      })
      .filter((l) => (auditModule === 'ALL' ? true : l.module === auditModule))
      .filter(
        (l) =>
          !q ||
          l.module.toLowerCase().includes(q) ||
          l.action.toLowerCase().includes(q) ||
          l.summary.toLowerCase().includes(q) ||
          l.userEmail.toLowerCase().includes(q)
      );
  }, [data.auditLogs, auditModule, auditSearch]);

  const handleDownloadBackup = () => {
    const payload = {
      exportedAt: new Date().toISOString(),
      company: activeCompany,
      financialYear,
      data,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `LekhaBooks_Backup_${(activeCompany?.legalName || 'company').replace(/\W+/g, '_')}_${financialYear}.json`;
    a.click();
    URL.revokeObjectURL(url);
    notify('success', 'Full company JSON backup downloaded.');
  };

  return (
    <div className="space-y-4">
      <PageHeader title="User Management & Settings" subtitle="Role-based access control, append-only audit logs, and backup controls" />
      <div className="flex items-center gap-1 overflow-x-auto pb-1 border-b border-slate-200">
        {SUBTABS.map((t) => (
          <button key={t.key} type="button" onClick={() => navigate('settings', t.key)} className={`px-3 py-2 text-[12.5px] font-medium whitespace-nowrap shrink-0 border-b-2 ${activeSubtab === t.key ? 'border-[#0B5D6B] text-[#0B5D6B]' : 'border-transparent text-slate-600'}`}>
            {t.label}
          </button>
        ))}
      </div>

      {activeSubtab === 'users' && (
        <SectionCard title="Company Members & Roles" meta="Multi-company access is isolated strictly by membership records" noPad>
          <table className="w-full text-[12.5px]">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="px-4 py-2 text-left">Name</th>
                <th className="px-3 py-2 text-left">Email</th>
                <th className="px-3 py-2 text-left">Role</th>
                <th className="px-4 py-2 text-left">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.members.map((m) => (
                <tr key={m.id}>
                  <td className="px-4 py-2 font-medium">{m.displayName}</td>
                  <td className="px-3 py-2 text-slate-600">{m.email}</td>
                  <td className="px-3 py-2 font-mono text-[11.5px]">{m.role}</td>
                  <td className="px-4 py-2"><StatusText status={m.active ? 'ACTIVE' : 'INACTIVE'} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </SectionCard>
      )}

      {activeSubtab === 'permissions' && (
        <SectionCard title="Role-Based Access Control (RBAC) Matrix" noPad>
          <div className="overflow-x-auto">
            <table className="w-full text-[12px]">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="px-4 py-2 text-left">Role</th>
                  <th className="px-3 py-2 text-left">Scope</th>
                  <th className="px-3 py-2 text-center">View</th>
                  <th className="px-3 py-2 text-center">Create</th>
                  <th className="px-3 py-2 text-center">Edit</th>
                  <th className="px-3 py-2 text-center">Delete</th>
                  <th className="px-3 py-2 text-center">Finalise</th>
                  <th className="px-4 py-2 text-center">Export</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {Object.values(UserRole).map((role) =>
                  Object.entries(ROLE_PERMISSION_MATRIX[role]).map(([scope, p]) => (
                    <tr key={`${role}_${scope}`}>
                      <td className="px-4 py-2 font-medium">{role}</td>
                      <td className="px-3 py-2 text-slate-600 capitalize">{scope}</td>
                      <td className="px-3 py-2 text-center">{p.view ? 'Yes' : '—'}</td>
                      <td className="px-3 py-2 text-center">{p.create ? 'Yes' : '—'}</td>
                      <td className="px-3 py-2 text-center">{p.edit ? 'Yes' : '—'}</td>
                      <td className="px-3 py-2 text-center">{p.delete ? 'Yes' : '—'}</td>
                      <td className="px-3 py-2 text-center">{p.finalise ? 'Yes' : '—'}</td>
                      <td className="px-4 py-2 text-center">{p.export ? 'Yes' : '—'}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </SectionCard>
      )}

      {activeSubtab === 'audit' && (
        <SectionCard
          title={`Immutable Audit Trail (${filteredAuditLogs.length})`}
          meta="All creates, edits, deletions, cancellations, and batch imports are recorded"
          noPad
        >
          <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={auditSearch}
                onChange={(e) => setAuditSearch(e.target.value)}
                placeholder="Search action, summary, module, user..."
                className="w-full pl-8 pr-3 py-1.5 text-[12px] bg-white border border-slate-300 rounded-md focus:outline-none focus:border-[#0B5D6B]"
              />
            </div>
            <select
              value={auditModule}
              onChange={(e) => setAuditModule(e.target.value)}
              className="px-2.5 py-1.5 text-[12px] bg-white border border-slate-300 rounded-md"
            >
              <option value="ALL">All Modules</option>
              {auditModules.map((m) => (
                <option key={m} value={m}>{m}</option>
              ))}
            </select>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-[12px]">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="px-4 py-2 text-left whitespace-nowrap">Timestamp</th>
                  <th className="px-3 py-2 text-left">Module</th>
                  <th className="px-3 py-2 text-left">Action</th>
                  <th className="px-3 py-2 text-left">Summary</th>
                  <th className="px-3 py-2 text-left">User</th>
                  <th className="px-4 py-2 text-left">FY</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredAuditLogs.map((l) => (
                  <tr key={l.id} className="hover:bg-slate-50">
                    <td className="px-4 py-2 font-mono text-[11px] whitespace-nowrap text-slate-600">{formatAuditTime(l.createdAt)}</td>
                    <td className="px-3 py-2 font-medium whitespace-nowrap">{l.module}</td>
                    <td className="px-3 py-2 font-mono text-[11px] whitespace-nowrap">{l.action}</td>
                    <td className="px-3 py-2">{l.summary}</td>
                    <td className="px-3 py-2 text-slate-600">{l.userEmail}</td>
                    <td className="px-4 py-2 font-mono">{l.financialYear || '—'}</td>
                  </tr>
                ))}
                {filteredAuditLogs.length === 0 && (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                      No audit log entries match your filter.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </SectionCard>
      )}

      {activeSubtab === 'app' && (
        <SectionCard title="Application Settings & Data Backup" meta={`Date Format: DD-MMM-YYYY (e.g. ${formatDateDDMMMYYYY(new Date())}) · Currency: ${currencyCode || 'INR'} (${formatINR(100000, false)})`}>
          <div className="space-y-4 text-[13px]">
            <p className="text-slate-600">
              Export a full JSON snapshot of the active company workspace including masters, parties, items, invoices, e-commerce batches, purchases, vouchers, bank transactions, GSTR-2B records, and audit logs.
            </p>
            <button type="button" onClick={handleDownloadBackup} className={btnSecondary}>
              <Download className="w-3.5 h-3.5" />
              Download Full Company Backup (.json)
            </button>
          </div>
        </SectionCard>
      )}
    </div>
  );
}
