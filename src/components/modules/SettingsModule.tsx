import React, { useMemo, useState } from 'react';
import {
  deleteDoc,
  doc,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import {
  Check,
  Copy,
  Download,
  Mail,
  Pencil,
  Plus,
  Search,
  Shield,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import {
  ALL_MODULE_KEYS,
  BASE_ASSIGNABLE_ROLES,
  buildModulePermissionsForRole,
  ROLE_PERMISSION_MATRIX,
  UserRole,
  type BaseAssignableRole,
  type CompanyInvite,
  type CompanyMember,
  type CustomRole,
  type ModuleKey,
  type RolePermission,
} from '../../types/erp.ts';
import { useErp } from '../../contexts/ErpContext.tsx';
import { db } from '../../lib/firebase.ts';
import { logAudit } from '../../lib/postingEngine.ts';
import { formatDateDDMMMYYYY, formatINR } from '../../lib/format.ts';
import {
  btnPrimary,
  btnSecondary,
  ConfirmModal,
  inputCls,
  labelCls,
  PageHeader,
  SectionCard,
  StatusText,
} from '../ui/ErpPrimitives.tsx';

const SUBTABS = [
  { key: 'users', label: 'Users & Roles' },
  { key: 'permissions', label: 'Permission Matrix' },
  { key: 'audit', label: 'Audit Logs' },
  { key: 'app', label: 'Application Settings & Backup' },
];

const PERM_ACTIONS: (keyof RolePermission)[] = [
  'view',
  'create',
  'edit',
  'delete',
  'finalise',
  'export',
];

function formatAuditTime(ts: unknown): string {
  if (!ts) return '—';
  let d: Date | null = null;
  if (
    typeof ts === 'object' &&
    ts !== null &&
    'toDate' in ts &&
    typeof (ts as { toDate: () => Date }).toDate === 'function'
  ) {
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

function toRoleKey(name: string): string {
  const cleaned = name
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 56);
  return cleaned.length >= 2 ? cleaned : `ROLE_${Date.now().toString(36).toUpperCase()}`;
}

// Role selector option value encoding:
//   "sys:ACCOUNTANT"  -> built-in role
//   "custom:<roleId>" -> custom role
function encodeSysRole(role: UserRole): string {
  return `sys:${role}`;
}

function encodeCustomRole(id: string): string {
  return `custom:${id}`;
}

export function SettingsModule() {
  const {
    user,
    activeCompany,
    activeRole,
    activeSubtab,
    data,
    financialYear,
    currencyCode,
    navigate,
    notify,
    refreshData,
  } = useErp();

  const isAdmin = activeRole === UserRole.OWNER || activeRole === UserRole.ADMIN;

  // Audit filters
  const [auditSearch, setAuditSearch] = useState('');
  const [auditModule, setAuditModule] = useState('ALL');

  // Permission Matrix filter
  const [matrixFilter, setMatrixFilter] = useState('ALL');

  // Staff Member / Google Invite Create / Edit state
  const [showStaffForm, setShowStaffForm] = useState(false);
  const [editingMember, setEditingMember] = useState<CompanyMember | null>(null);
  const [editingInvite, setEditingInvite] = useState<CompanyInvite | null>(null);
  const [staffName, setStaffName] = useState('');
  const [staffEmail, setStaffEmail] = useState('');
  const [staffRoleValue, setStaffRoleValue] = useState<string>(encodeSysRole(UserRole.ACCOUNTANT));
  const [staffActive, setStaffActive] = useState(true);
  const [savingStaff, setSavingStaff] = useState(false);
  const [createdInvite, setCreatedInvite] = useState<{
    displayName: string;
    email: string;
    roleLabel: string;
  } | null>(null);
  const [copiedInvite, setCopiedInvite] = useState(false);
  const [deleteMemberTarget, setDeleteMemberTarget] = useState<CompanyMember | null>(null);
  const [deleteInviteTarget, setDeleteInviteTarget] = useState<CompanyInvite | null>(null);

  // Role Create / Edit state
  const [showRoleForm, setShowRoleForm] = useState(false);
  const [editingRole, setEditingRole] = useState<CustomRole | null>(null);
  const [roleName, setRoleName] = useState('');
  const [roleDesc, setRoleDesc] = useState('');
  const [roleBase, setRoleBase] = useState<BaseAssignableRole>(UserRole.SALES);
  const [rolePerms, setRolePerms] = useState<Record<ModuleKey, RolePermission>>(() =>
    buildModulePermissionsForRole(UserRole.SALES)
  );
  const [savingRole, setSavingRole] = useState(false);
  const [deleteRoleTarget, setDeleteRoleTarget] = useState<CustomRole | null>(null);

  const roleMemberCounts = useMemo(() => {
    const map: Record<string, number> = {};
    data.members.forEach((m) => {
      if (m.customRoleId) {
        map[m.customRoleId] = (map[m.customRoleId] || 0) + 1;
      }
    });
    return map;
  }, [data.members]);

  const sortedInvites = useMemo(
    () =>
      [...data.invites].sort((a, b) => {
        const rank = (s: CompanyInvite['status']) =>
          s === 'PENDING' ? 0 : s === 'REVOKED' ? 1 : 2;
        return rank(a.status) - rank(b.status) || a.email.localeCompare(b.email);
      }),
    [data.invites]
  );

  const resetStaffForm = () => {
    setShowStaffForm(false);
    setEditingMember(null);
    setEditingInvite(null);
    setStaffName('');
    setStaffEmail('');
    setStaffRoleValue(encodeSysRole(UserRole.ACCOUNTANT));
    setStaffActive(true);
  };

  const openCreateInvite = () => {
    resetStaffForm();
    setShowStaffForm(true);
  };

  const openEditStaff = (m: CompanyMember) => {
    resetStaffForm();
    setEditingMember(m);
    setStaffName(m.displayName);
    setStaffEmail(m.email);
    setStaffRoleValue(
      m.customRoleId ? encodeCustomRole(m.customRoleId) : encodeSysRole(m.role)
    );
    setStaffActive(m.active);
    setShowStaffForm(true);
  };

  const openEditInvite = (inv: CompanyInvite) => {
    resetStaffForm();
    setEditingInvite(inv);
    setStaffName(inv.displayName);
    setStaffEmail(inv.email);
    setStaffRoleValue(
      inv.customRoleId ? encodeCustomRole(inv.customRoleId) : encodeSysRole(inv.role)
    );
    setShowStaffForm(true);
  };

  const resolveSelectedRole = (val: string): {
    role: BaseAssignableRole;
    customRoleId: string;
    customRoleName: string;
    displayLabel: string;
  } => {
    if (val.startsWith('custom:')) {
      const id = val.slice(7);
      const found = data.roles.find((r) => r.id === id);
      if (found) {
        return {
          role: found.baseRole,
          customRoleId: found.id,
          customRoleName: found.name,
          displayLabel: `${found.name} (${found.baseRole})`,
        };
      }
    }
    const raw = val.startsWith('sys:') ? val.slice(4) : val;
    const valid = BASE_ASSIGNABLE_ROLES.find((r) => r.value === raw)?.value || UserRole.READ_ONLY;
    return {
      role: valid,
      customRoleId: '',
      customRoleName: '',
      displayLabel: valid.replace('_', ' '),
    };
  };

  const handleSaveStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeCompany || !user || !isAdmin) return;
    if (!staffName.trim()) {
      notify('error', 'Please enter the staff member\'s full name.');
      return;
    }

    const picked = resolveSelectedRole(staffRoleValue);
    setSavingStaff(true);

    try {
      if (editingMember) {
        const memberDoc = doc(db, 'companies', activeCompany.id, 'members', editingMember.uid);
        const accessDoc = doc(db, 'users', editingMember.uid, 'companyAccess', activeCompany.id);
        const isOwnerRow = editingMember.role === UserRole.OWNER;

        await updateDoc(memberDoc, {
          displayName: staffName.trim().slice(0, 120),
          role: isOwnerRow ? UserRole.OWNER : picked.role,
          customRoleId: isOwnerRow ? '' : picked.customRoleId,
          customRoleName: isOwnerRow ? '' : picked.customRoleName,
          active: isOwnerRow ? true : staffActive,
          updatedAt: serverTimestamp(),
        });
        if (!isOwnerRow) {
          await updateDoc(accessDoc, {
            role: picked.role,
            companyName: activeCompany.legalName,
            gstin: activeCompany.gstin || '',
          }).catch(() => undefined);
        }

        await logAudit(
          activeCompany.id,
          financialYear,
          'settings',
          'STAFF_UPDATED',
          editingMember.uid,
          `Updated staff member "${staffName.trim()}" — role: ${isOwnerRow ? 'OWNER' : picked.displayLabel}, active: ${isOwnerRow ? 'true' : String(staffActive)}`,
          user.uid,
          user.email || ''
        );

        notify('success', `Staff member "${staffName.trim()}" updated.`);
        resetStaffForm();
        await refreshData();
        return;
      }

      if (editingInvite) {
        await updateDoc(doc(db, 'companyInvites', editingInvite.id), {
          displayName: staffName.trim().slice(0, 120),
          role: picked.role,
          customRoleId: picked.customRoleId,
          customRoleName: picked.customRoleName,
          status: 'PENDING',
          updatedAt: serverTimestamp(),
        });
        await logAudit(
          activeCompany.id,
          financialYear,
          'settings',
          'STAFF_INVITE_UPDATED',
          editingInvite.id,
          `Updated pending invite for "${editingInvite.email}" (${staffName.trim()}) — role: ${picked.displayLabel}`,
          user.uid,
          user.email || ''
        );
        notify('success', `Invite for "${editingInvite.email}" updated.`);
        resetStaffForm();
        await refreshData();
        return;
      }

      const normalizedEmail = staffEmail.trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
        notify('error', 'Please enter a valid Google email address (e.g. ravi@gmail.com).');
        setSavingStaff(false);
        return;
      }
      if (data.members.some((m) => m.email.toLowerCase() === normalizedEmail)) {
        notify('error', `"${normalizedEmail}" is already a member of this company.`);
        setSavingStaff(false);
        return;
      }
      if (
        data.invites.some(
          (inv) => inv.email.toLowerCase() === normalizedEmail && inv.status === 'PENDING'
        )
      ) {
        notify('error', `A pending invite for "${normalizedEmail}" already exists.`);
        setSavingStaff(false);
        return;
      }

      const randBytes = new Uint8Array(4);
      crypto.getRandomValues(randBytes);
      const randHex = Array.from(randBytes, (b) => b.toString(16).padStart(2, '0')).join('');
      const inviteId = `inv_${Date.now().toString(36)}_${randHex}`;

      await setDoc(doc(db, 'companyInvites', inviteId), {
        companyId: activeCompany.id,
        companyName: activeCompany.legalName,
        gstin: activeCompany.gstin || '',
        email: normalizedEmail,
        displayName: staffName.trim().slice(0, 120),
        role: picked.role,
        customRoleId: picked.customRoleId,
        customRoleName: picked.customRoleName,
        status: 'PENDING',
        invitedBy: user.uid,
        invitedByEmail: (user.email || '').slice(0, 180),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      await logAudit(
        activeCompany.id,
        financialYear,
        'settings',
        'STAFF_INVITED',
        inviteId,
        `Invited "${normalizedEmail}" (${staffName.trim()}) with role ${picked.displayLabel}`,
        user.uid,
        user.email || ''
      );

      setCreatedInvite({
        displayName: staffName.trim(),
        email: normalizedEmail,
        roleLabel: picked.displayLabel,
      });
      setCopiedInvite(false);
      notify('success', `Google invite created for "${normalizedEmail}".`);
      resetStaffForm();
      await refreshData();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to save staff member or invite.');
    } finally {
      setSavingStaff(false);
    }
  };

  const handleDeleteStaff = async () => {
    if (!activeCompany || !user || !deleteMemberTarget || deleteMemberTarget.role === UserRole.OWNER) {
      setDeleteMemberTarget(null);
      return;
    }
    try {
      const target = deleteMemberTarget;
      await deleteDoc(doc(db, 'companies', activeCompany.id, 'members', target.uid));
      await deleteDoc(doc(db, 'users', target.uid, 'companyAccess', activeCompany.id)).catch(
        () => undefined
      );
      await logAudit(
        activeCompany.id,
        financialYear,
        'settings',
        'STAFF_REMOVED',
        target.uid,
        `Removed staff member "${target.displayName}" (${target.loginId || target.email})`,
        user.uid,
        user.email || ''
      );
      notify('success', `Removed "${target.displayName}" from this company workspace.`);
      setDeleteMemberTarget(null);
      await refreshData();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to remove staff member.');
    }
  };

  const handleDeleteInvite = async () => {
    if (!activeCompany || !user || !deleteInviteTarget) {
      setDeleteInviteTarget(null);
      return;
    }
    try {
      const target = deleteInviteTarget;
      await deleteDoc(doc(db, 'companyInvites', target.id));
      await logAudit(
        activeCompany.id,
        financialYear,
        'settings',
        'STAFF_INVITE_DELETED',
        target.id,
        `Deleted invite for "${target.email}"`,
        user.uid,
        user.email || ''
      );
      notify('success', `Deleted invite for "${target.email}".`);
      setDeleteInviteTarget(null);
      await refreshData();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to delete invite.');
    }
  };

  const handleCopyInviteMessage = async (info: {
    displayName: string;
    email: string;
    roleLabel: string;
  }) => {
    const appUrl = typeof window !== 'undefined' ? window.location.origin : '';
    const text = `You're invited to LekhaBooks ERP!\nCompany: ${activeCompany?.legalName || ''}\nStaff Name: ${info.displayName}\nRole: ${info.roleLabel}\nSign-in Google Email: ${info.email}\n\nOpen ${appUrl} and click "Continue with Google" using ${info.email}.`;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedInvite(true);
      notify('success', 'Invite message copied to clipboard.');
    } catch {
      notify('error', 'Could not copy automatically. Please copy the details manually.');
    }
  };

  // --- Role CRUD ---
  const resetRoleForm = () => {
    setShowRoleForm(false);
    setEditingRole(null);
    setRoleName('');
    setRoleDesc('');
    setRoleBase(UserRole.SALES);
    setRolePerms(buildModulePermissionsForRole(UserRole.SALES));
  };

  const openCreateRole = (cloneFrom?: UserRole) => {
    const base = cloneFrom && cloneFrom !== UserRole.OWNER ? cloneFrom : UserRole.SALES;
    setEditingRole(null);
    setRoleName(cloneFrom ? `${cloneFrom.replace('_', ' ')} Custom` : '');
    setRoleDesc('');
    setRoleBase(base as BaseAssignableRole);
    setRolePerms(buildModulePermissionsForRole(cloneFrom || base));
    setShowRoleForm(true);
  };

  const openEditRole = (r: CustomRole) => {
    setEditingRole(r);
    setRoleName(r.name);
    setRoleDesc(r.description || '');
    setRoleBase(r.baseRole);
    const merged = buildModulePermissionsForRole(r.baseRole);
    ALL_MODULE_KEYS.forEach(({ key }) => {
      if (r.permissions?.[key]) {
        merged[key] = { ...r.permissions[key] };
      }
    });
    setRolePerms(merged);
    setShowRoleForm(true);
  };

  const togglePerm = (mod: ModuleKey, action: keyof RolePermission) => {
    setRolePerms((prev) => {
      const next = { ...prev[mod], [action]: !prev[mod][action] };
      // Turning on any write/export action automatically enables view
      if (action !== 'view' && next[action]) next.view = true;
      // Turning off view clears dependent actions
      if (action === 'view' && !next.view) {
        PERM_ACTIONS.forEach((a) => {
          next[a] = false;
        });
      }
      return { ...prev, [mod]: next };
    });
  };

  const setModuleAll = (mod: ModuleKey, enabled: boolean) => {
    setRolePerms((prev) => ({
      ...prev,
      [mod]: {
        view: enabled,
        create: enabled,
        edit: enabled,
        delete: enabled,
        finalise: enabled,
        export: enabled,
      },
    }));
  };

  const handleSaveRole = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeCompany || !user || !isAdmin) return;
    const trimmedName = roleName.trim();
    if (trimmedName.length < 2) {
      notify('error', 'Role name must be at least 2 characters.');
      return;
    }

    setSavingRole(true);
    try {
      const roleKey = editingRole ? editingRole.key : toRoleKey(trimmedName);
      const roleId = editingRole ? editingRole.id : `role_${Date.now().toString(36)}`;
      const payload = {
        companyId: activeCompany.id,
        key: roleKey,
        name: trimmedName.slice(0, 80),
        description: roleDesc.trim().slice(0, 300),
        baseRole: roleBase,
        permissions: rolePerms,
        createdBy: editingRole ? editingRole.createdBy : user.uid,
        createdAt: editingRole ? editingRole.createdAt : serverTimestamp(),
        updatedAt: serverTimestamp(),
      };

      await setDoc(doc(db, 'companies', activeCompany.id, 'roles', roleId), payload);

      await logAudit(
        activeCompany.id,
        financialYear,
        'settings',
        editingRole ? 'ROLE_UPDATED' : 'ROLE_CREATED',
        roleId,
        `${editingRole ? 'Updated' : 'Created'} custom role "${trimmedName}" (base: ${roleBase})`,
        user.uid,
        user.email || ''
      );

      notify('success', `Role "${trimmedName}" ${editingRole ? 'updated' : 'created'}.`);
      resetRoleForm();
      await refreshData();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to save role.');
    } finally {
      setSavingRole(false);
    }
  };

  const handleDeleteRole = async () => {
    if (!activeCompany || !user || !deleteRoleTarget) return;
    const assigned = roleMemberCounts[deleteRoleTarget.id] || 0;
    if (assigned > 0) {
      notify(
        'error',
        `Cannot delete "${deleteRoleTarget.name}" while ${assigned} staff member(s) are assigned to it. Reassign them first.`
      );
      setDeleteRoleTarget(null);
      return;
    }
    try {
      const target = deleteRoleTarget;
      await deleteDoc(doc(db, 'companies', activeCompany.id, 'roles', target.id));
      await logAudit(
        activeCompany.id,
        financialYear,
        'settings',
        'ROLE_DELETED',
        target.id,
        `Deleted custom role "${target.name}"`,
        user.uid,
        user.email || ''
      );
      notify('success', `Role "${target.name}" deleted.`);
      setDeleteRoleTarget(null);
      await refreshData();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to delete role.');
    }
  };

  const auditModules = useMemo(
    () => Array.from(new Set(data.auditLogs.map((l) => l.module))).sort(),
    [data.auditLogs]
  );

  const filteredAuditLogs = useMemo(() => {
    const q = auditSearch.trim().toLowerCase();
    return [...data.auditLogs]
      .sort((a, b) => {
        const ta =
          typeof a.createdAt === 'object' && a.createdAt && 'toMillis' in a.createdAt
            ? (a.createdAt as { toMillis: () => number }).toMillis()
            : 0;
        const tb =
          typeof b.createdAt === 'object' && b.createdAt && 'toMillis' in b.createdAt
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
      <PageHeader
        title="User Management & Settings"
        subtitle="Invite staff via Google email, manage custom roles, permissions, audit logs, and backups"
      />
      <div className="flex items-center gap-1 overflow-x-auto pb-1 border-b border-slate-200">
        {SUBTABS.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => navigate('settings', t.key)}
            className={`px-3 py-2 text-[12.5px] font-medium whitespace-nowrap shrink-0 border-b-2 ${
              activeSubtab === t.key
                ? 'border-[#0B5D6B] text-[#0B5D6B]'
                : 'border-transparent text-slate-600'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {activeSubtab === 'users' && (
        <div className="space-y-4">
          {/* Shareable invite card shown right after creating a Google invite */}
          {createdInvite && (
            <div className="p-4 bg-emerald-50 border border-emerald-300 rounded-md flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="space-y-1 text-[12.5px] text-emerald-950">
                <div className="font-semibold flex items-center gap-1.5">
                  <Mail className="w-4 h-4 text-emerald-700" />
                  Google Invite Ready — Share With Staff Member
                </div>
                <div className="text-[12px] text-emerald-900">
                  Name: <strong>{createdInvite.displayName}</strong> · Role:{' '}
                  <strong>{createdInvite.roleLabel}</strong> · Google Email:{' '}
                  <code className="px-1.5 py-0.5 bg-white border border-emerald-200 rounded font-mono">
                    {createdInvite.email}
                  </code>
                </div>
                <div className="text-[11px] text-emerald-800">
                  Ask them to open this app and click <strong>Continue with Google</strong> using{' '}
                  <strong>{createdInvite.email}</strong>. They will join this workspace automatically with the assigned role.
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => handleCopyInviteMessage(createdInvite)}
                  className={btnSecondary}
                >
                  {copiedInvite ? <Check className="w-3.5 h-3.5 text-emerald-700" /> : <Copy className="w-3.5 h-3.5" />}
                  {copiedInvite ? 'Copied' : 'Copy Invite Message'}
                </button>
                <button
                  type="button"
                  onClick={() => setCreatedInvite(null)}
                  className="p-1.5 text-emerald-700 hover:bg-emerald-100 rounded"
                  aria-label="Dismiss"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}

          {/* Invite Staff / Edit Member / Edit Invite Form */}
          {isAdmin && showStaffForm && (
            <SectionCard
              title={
                editingMember
                  ? `Edit Staff Member — ${editingMember.displayName}`
                  : editingInvite
                    ? `Edit Invite — ${editingInvite.email}`
                    : 'Invite Staff via Google Email'
              }
              meta={
                editingMember
                  ? 'Update name, assigned role, or workspace access status'
                  : 'Works immediately with Google Sign-In — no extra Firebase Console setup required'
              }
              actions={
                <button type="button" onClick={resetStaffForm} className={btnSecondary}>
                  <X className="w-3.5 h-3.5" /> Cancel
                </button>
              }
            >
              <form onSubmit={handleSaveStaff} className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
                <div>
                  <label className={labelCls}>Full Name *</label>
                  <input
                    className={inputCls}
                    placeholder="e.g. Ravi Kumar"
                    value={staffName}
                    onChange={(e) => setStaffName(e.target.value)}
                    required
                  />
                </div>
                <div>
                  <label className={labelCls}>Staff Google Email *</label>
                  <input
                    type="email"
                    className={`${inputCls} ${editingMember || editingInvite ? 'bg-slate-50 text-slate-500' : ''}`}
                    placeholder="e.g. ravi.kumar@gmail.com"
                    value={staffEmail}
                    onChange={(e) => setStaffEmail(e.target.value)}
                    disabled={Boolean(editingMember || editingInvite)}
                    required
                  />
                </div>
                <div>
                  <label className={labelCls}>Assigned Role *</label>
                  <select
                    className={inputCls}
                    value={staffRoleValue}
                    onChange={(e) => setStaffRoleValue(e.target.value)}
                    disabled={editingMember?.role === UserRole.OWNER}
                  >
                    <optgroup label="Built-in System Roles">
                      {BASE_ASSIGNABLE_ROLES.map((r) => (
                        <option key={r.value} value={encodeSysRole(r.value)}>
                          {r.label}
                        </option>
                      ))}
                    </optgroup>
                    {data.roles.length > 0 && (
                      <optgroup label="Custom Roles">
                        {data.roles.map((r) => (
                          <option key={r.id} value={encodeCustomRole(r.id)}>
                            {r.name} (Base: {r.baseRole})
                          </option>
                        ))}
                      </optgroup>
                    )}
                  </select>
                </div>
                <div className="flex items-end gap-3 md:col-span-3 pt-1">
                  {editingMember ? (
                    <label className="flex items-center gap-2 text-[12.5px] text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={staffActive}
                        onChange={(e) => setStaffActive(e.target.checked)}
                        disabled={editingMember?.role === UserRole.OWNER}
                        className="accent-[#0B5D6B]"
                      />
                      Active member (can access this workspace)
                    </label>
                  ) : (
                    <span className="text-[11.5px] text-slate-500">
                      When they click <strong>Continue with Google</strong> with this email, they automatically join with the selected role.
                    </span>
                  )}
                  <div className="flex-1" />
                  <button type="submit" disabled={savingStaff} className={btnPrimary}>
                    {savingStaff
                      ? 'Saving...'
                      : editingMember || editingInvite
                        ? 'Save Changes'
                        : 'Create Google Invite'}
                  </button>
                </div>
              </form>
            </SectionCard>
          )}

          {/* Company Members / Staff Directory */}
          <SectionCard
            title={`Company Members (${data.members.length})`}
            meta="Multi-company access is isolated strictly by membership records"
            actions={
              isAdmin ? (
                <button type="button" onClick={openCreateInvite} className={btnPrimary}>
                  <UserPlus className="w-3.5 h-3.5" /> Invite Staff (Google)
                </button>
              ) : undefined
            }
            noPad
          >
            <div className="overflow-x-auto">
              <table className="w-full text-[12.5px]">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="px-4 py-2 text-left">Name</th>
                    <th className="px-3 py-2 text-left">Email</th>
                    <th className="px-3 py-2 text-left">Sign-in</th>
                    <th className="px-3 py-2 text-left">Role</th>
                    <th className="px-3 py-2 text-left">Status</th>
                    {isAdmin && <th className="px-4 py-2 text-right">Actions</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.members.map((m) => (
                    <tr key={m.id} className="hover:bg-slate-50">
                      <td className="px-4 py-2.5 font-medium text-[#0F1F2E]">{m.displayName}</td>
                      <td className="px-3 py-2.5 text-slate-600 font-mono text-[11.5px]">
                        {m.loginId || m.email}
                      </td>
                      <td className="px-3 py-2.5 text-slate-500 text-[11.5px]">
                        {m.authProvider === 'PASSWORD' ? 'ID & Password' : 'Google'}
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="font-medium text-[#0F1F2E] text-[12px]">
                          {m.customRoleName || m.role.replace('_', ' ')}
                        </div>
                        {m.customRoleName && (
                          <div className="text-[10.5px] text-slate-500 font-mono">Base: {m.role}</div>
                        )}
                      </td>
                      <td className="px-3 py-2.5">
                        <StatusText status={m.active ? 'ACTIVE' : 'INACTIVE'} />
                      </td>
                      {isAdmin && (
                        <td className="px-4 py-2.5 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => openEditStaff(m)}
                              title="Edit staff member / role"
                              className="p-1.5 rounded text-slate-500 hover:text-[#0B5D6B] hover:bg-slate-100"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            {m.role !== UserRole.OWNER && (
                              <button
                                type="button"
                                onClick={() => setDeleteMemberTarget(m)}
                                title="Remove staff member"
                                className="p-1.5 rounded text-slate-500 hover:text-red-600 hover:bg-red-50"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                      )}
                    </tr>
                  ))}
                  {data.members.length === 0 && (
                    <tr>
                      <td colSpan={isAdmin ? 6 : 5} className="px-4 py-8 text-center text-slate-500">
                        No members found.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </SectionCard>

          {/* Pending & Past Google Invites (Admins only) */}
          {isAdmin && sortedInvites.length > 0 && (
            <SectionCard
              title={`Google Email Invites (${sortedInvites.filter((i) => i.status === 'PENDING').length} pending)`}
              meta="Invited staff automatically join as soon as they sign in with their invited Google account"
              noPad
            >
              <div className="overflow-x-auto">
                <table className="w-full text-[12.5px]">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <tr>
                      <th className="px-4 py-2 text-left">Name</th>
                      <th className="px-3 py-2 text-left">Google Email</th>
                      <th className="px-3 py-2 text-left">Assigned Role</th>
                      <th className="px-3 py-2 text-left">Status</th>
                      <th className="px-4 py-2 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {sortedInvites.map((inv) => {
                      const roleLabel = inv.customRoleName
                        ? `${inv.customRoleName} (${inv.role})`
                        : inv.role.replace('_', ' ');
                      return (
                        <tr key={inv.id} className="hover:bg-slate-50">
                          <td className="px-4 py-2.5 font-medium text-[#0F1F2E]">{inv.displayName}</td>
                          <td className="px-3 py-2.5 text-slate-600 font-mono text-[11.5px]">{inv.email}</td>
                          <td className="px-3 py-2.5">
                            <div className="font-medium text-[#0F1F2E] text-[12px]">
                              {inv.customRoleName || inv.role.replace('_', ' ')}
                            </div>
                            {inv.customRoleName && (
                              <div className="text-[10.5px] text-slate-500 font-mono">Base: {inv.role}</div>
                            )}
                          </td>
                          <td className="px-3 py-2.5">
                            <StatusText status={inv.status} />
                          </td>
                          <td className="px-4 py-2.5 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1">
                              {inv.status === 'PENDING' && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleCopyInviteMessage({
                                        displayName: inv.displayName,
                                        email: inv.email,
                                        roleLabel,
                                      })
                                    }
                                    title="Copy invite instructions"
                                    className="p-1.5 rounded text-slate-500 hover:text-[#0B5D6B] hover:bg-slate-100"
                                  >
                                    <Copy className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => openEditInvite(inv)}
                                    title="Edit invite role / name"
                                    className="p-1.5 rounded text-slate-500 hover:text-[#0B5D6B] hover:bg-slate-100"
                                  >
                                    <Pencil className="w-3.5 h-3.5" />
                                  </button>
                                </>
                              )}
                              <button
                                type="button"
                                onClick={() => setDeleteInviteTarget(inv)}
                                title="Delete invite"
                                className="p-1.5 rounded text-slate-500 hover:text-red-600 hover:bg-red-50"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </SectionCard>
          )}

          {/* Create / Edit Custom Role Form */}
          {isAdmin && showRoleForm && (
            <SectionCard
              title={editingRole ? `Edit Role — ${editingRole.name}` : 'Create Custom Role'}
              meta="Map custom module permissions to a server-enforced base access tier"
              actions={
                <button type="button" onClick={resetRoleForm} className={btnSecondary}>
                  <X className="w-3.5 h-3.5" /> Cancel
                </button>
              }
            >
              <form onSubmit={handleSaveRole} className="space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
                  <div>
                    <label className={labelCls}>Role Name *</label>
                    <input
                      className={inputCls}
                      placeholder="e.g. Billing Clerk"
                      value={roleName}
                      onChange={(e) => setRoleName(e.target.value)}
                      required
                    />
                  </div>
                  <div>
                    <label className={labelCls}>Base Security Level *</label>
                    <select
                      className={inputCls}
                      value={roleBase}
                      onChange={(e) => {
                        const next = e.target.value as BaseAssignableRole;
                        setRoleBase(next);
                        if (!editingRole) {
                          setRolePerms(buildModulePermissionsForRole(next));
                        }
                      }}
                    >
                      {BASE_ASSIGNABLE_ROLES.map((r) => (
                        <option key={r.value} value={r.value}>
                          {r.label} — {r.desc}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className={labelCls}>Description</label>
                    <input
                      className={inputCls}
                      placeholder="Short responsibility summary"
                      value={roleDesc}
                      onChange={(e) => setRoleDesc(e.target.value)}
                    />
                  </div>
                </div>

                <div className="border border-slate-200 rounded-md overflow-x-auto">
                  <table className="w-full text-[12px]">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                      <tr>
                        <th className="px-3.5 py-2 text-left">Module</th>
                        <th className="px-2 py-2 text-center">View</th>
                        <th className="px-2 py-2 text-center">Create</th>
                        <th className="px-2 py-2 text-center">Edit</th>
                        <th className="px-2 py-2 text-center">Delete</th>
                        <th className="px-2 py-2 text-center">Finalise</th>
                        <th className="px-2 py-2 text-center">Export</th>
                        <th className="px-3 py-2 text-right">Quick</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {ALL_MODULE_KEYS.map((mod) => {
                        const p = rolePerms[mod.key];
                        return (
                          <tr key={mod.key} className="hover:bg-slate-50">
                            <td className="px-3.5 py-2 font-medium text-[#0F1F2E]">{mod.label}</td>
                            {PERM_ACTIONS.map((act) => (
                              <td key={act} className="px-2 py-2 text-center">
                                <input
                                  type="checkbox"
                                  checked={Boolean(p?.[act])}
                                  onChange={() => togglePerm(mod.key, act)}
                                  className="accent-[#0B5D6B] cursor-pointer"
                                  aria-label={`${mod.label} ${act}`}
                                />
                              </td>
                            ))}
                            <td className="px-3 py-2 text-right whitespace-nowrap space-x-2 text-[11px]">
                              <button
                                type="button"
                                onClick={() => setModuleAll(mod.key, true)}
                                className="text-[#0B5D6B] hover:underline"
                              >
                                All
                              </button>
                              <button
                                type="button"
                                onClick={() => setModuleAll(mod.key, false)}
                                className="text-slate-500 hover:underline"
                              >
                                None
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                <div className="flex justify-end gap-2">
                  <button type="button" onClick={resetRoleForm} className={btnSecondary}>
                    Cancel
                  </button>
                  <button type="submit" disabled={savingRole} className={btnPrimary}>
                    {savingRole ? 'Saving Role...' : editingRole ? 'Save Role Changes' : 'Create Role'}
                  </button>
                </div>
              </form>
            </SectionCard>
          )}

          {/* Role Definitions List (Custom + System) */}
          <SectionCard
            title={`Role Definitions (${data.roles.length} custom · ${Object.values(UserRole).length} built-in)`}
            meta="Create custom roles with tailored module permissions, or clone any built-in role"
            actions={
              isAdmin ? (
                <button type="button" onClick={() => openCreateRole()} className={btnPrimary}>
                  <Plus className="w-3.5 h-3.5" /> Create Custom Role
                </button>
              ) : undefined
            }
            noPad
          >
            <div className="overflow-x-auto">
              <table className="w-full text-[12.5px]">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="px-4 py-2 text-left">Role</th>
                    <th className="px-3 py-2 text-left">Type</th>
                    <th className="px-3 py-2 text-left">Base Level</th>
                    <th className="px-3 py-2 text-left">Description</th>
                    <th className="px-3 py-2 text-center">Staff</th>
                    {isAdmin && <th className="px-4 py-2 text-right">Actions</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.roles.map((r) => (
                    <tr key={r.id} className="hover:bg-slate-50">
                      <td className="px-4 py-2.5 font-semibold text-[#0F1F2E] flex items-center gap-1.5">
                        <Shield className="w-3.5 h-3.5 text-[#0B5D6B] shrink-0" />
                        {r.name}
                      </td>
                      <td className="px-3 py-2.5 text-[11.5px] font-medium text-[#0B5D6B]">Custom</td>
                      <td className="px-3 py-2.5 font-mono text-[11.5px] text-slate-600">{r.baseRole}</td>
                      <td className="px-3 py-2.5 text-slate-600 max-w-xs truncate">{r.description || '—'}</td>
                      <td className="px-3 py-2.5 text-center font-mono">{roleMemberCounts[r.id] || 0}</td>
                      {isAdmin && (
                        <td className="px-4 py-2.5 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => openEditRole(r)}
                              title="Edit role"
                              className="p-1.5 rounded text-slate-500 hover:text-[#0B5D6B] hover:bg-slate-100"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setDeleteRoleTarget(r)}
                              title="Delete role"
                              className="p-1.5 rounded text-slate-500 hover:text-red-600 hover:bg-red-50"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      )}
                    </tr>
                  ))}
                  {Object.values(UserRole).map((sysRole) => {
                    const count = data.members.filter((m) => !m.customRoleId && m.role === sysRole).length;
                    const info = BASE_ASSIGNABLE_ROLES.find((b) => b.value === sysRole);
                    return (
                      <tr key={sysRole} className="hover:bg-slate-50/70">
                        <td className="px-4 py-2 font-medium text-slate-800">{sysRole.replace('_', ' ')}</td>
                        <td className="px-3 py-2 text-[11.5px] text-slate-500">System</td>
                        <td className="px-3 py-2 font-mono text-[11.5px] text-slate-500">{sysRole}</td>
                        <td className="px-3 py-2 text-slate-500 text-[12px]">
                          {sysRole === UserRole.OWNER
                            ? 'Workspace owner (full unrestricted access)'
                            : info?.desc || 'Built-in role'}
                        </td>
                        <td className="px-3 py-2 text-center font-mono text-slate-600">{count}</td>
                        {isAdmin && (
                          <td className="px-4 py-2 text-right whitespace-nowrap">
                            {sysRole !== UserRole.OWNER && (
                              <button
                                type="button"
                                onClick={() => openCreateRole(sysRole)}
                                className="text-[11.5px] font-medium text-[#0B5D6B] hover:underline"
                              >
                                Clone
                              </button>
                            )}
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </SectionCard>

        </div>
      )}

      {activeSubtab === 'permissions' && (
        <SectionCard
          title="Role-Based Access Control (RBAC) Matrix"
          meta="Includes built-in system roles and custom company roles"
          actions={
            <select
              value={matrixFilter}
              onChange={(e) => setMatrixFilter(e.target.value)}
              className="px-2.5 py-1.5 text-[12px] bg-white border border-slate-300 rounded-md"
            >
              <option value="ALL">All Roles</option>
              <optgroup label="Built-in Roles">
                {Object.values(UserRole).map((role) => (
                  <option key={role} value={encodeSysRole(role)}>
                    {role.replace('_', ' ')}
                  </option>
                ))}
              </optgroup>
              {data.roles.length > 0 && (
                <optgroup label="Custom Roles">
                  {data.roles.map((r) => (
                    <option key={r.id} value={encodeCustomRole(r.id)}>
                      {r.name}
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
          }
          noPad
        >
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
                {Object.values(UserRole)
                  .filter((r) => matrixFilter === 'ALL' || matrixFilter === encodeSysRole(r))
                  .map((role) =>
                    Object.entries(ROLE_PERMISSION_MATRIX[role]).map(([scope, p]) => (
                      <tr key={`${role}_${scope}`}>
                        <td className="px-4 py-2 font-medium">{role.replace('_', ' ')}</td>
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
                {data.roles
                  .filter((r) => matrixFilter === 'ALL' || matrixFilter === encodeCustomRole(r.id))
                  .map((r) =>
                    ALL_MODULE_KEYS.map((mod) => {
                      const p = r.permissions?.[mod.key];
                      if (!p) return null;
                      return (
                        <tr key={`${r.id}_${mod.key}`} className="bg-[#0B5D6B]/[0.02]">
                          <td className="px-4 py-2 font-medium text-[#0B5D6B]">
                            {r.name} <span className="text-[10.5px] text-slate-400 font-normal">(Custom)</span>
                          </td>
                          <td className="px-3 py-2 text-slate-600">{mod.label}</td>
                          <td className="px-3 py-2 text-center">{p.view ? 'Yes' : '—'}</td>
                          <td className="px-3 py-2 text-center">{p.create ? 'Yes' : '—'}</td>
                          <td className="px-3 py-2 text-center">{p.edit ? 'Yes' : '—'}</td>
                          <td className="px-3 py-2 text-center">{p.delete ? 'Yes' : '—'}</td>
                          <td className="px-3 py-2 text-center">{p.finalise ? 'Yes' : '—'}</td>
                          <td className="px-4 py-2 text-center">{p.export ? 'Yes' : '—'}</td>
                        </tr>
                      );
                    })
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
                <option key={m} value={m}>
                  {m}
                </option>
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
                    <td className="px-4 py-2 font-mono text-[11px] whitespace-nowrap text-slate-600">
                      {formatAuditTime(l.createdAt)}
                    </td>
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
        <SectionCard
          title="Application Settings & Data Backup"
          meta={`Date Format: DD-MMM-YYYY (e.g. ${formatDateDDMMMYYYY(new Date())}) · Currency: ${currencyCode || 'INR'} (${formatINR(100000, false)})`}
        >
          <div className="space-y-4 text-[13px]">
            <p className="text-slate-600">
              Export a full JSON snapshot of the active company workspace including masters, parties, items, invoices, e-commerce batches, purchases, vouchers, bank transactions, GSTR-2B records, roles, and audit logs.
            </p>
            <button type="button" onClick={handleDownloadBackup} className={btnSecondary}>
              <Download className="w-3.5 h-3.5" />
              Download Full Company Backup (.json)
            </button>
          </div>
        </SectionCard>
      )}

      <ConfirmModal
        open={Boolean(deleteMemberTarget)}
        title={`Remove "${deleteMemberTarget?.displayName}"?`}
        message="This immediately revokes their access to this company workspace. Their past transaction history and audit logs remain preserved."
        confirmLabel="Remove Access"
        destructive
        onCancel={() => setDeleteMemberTarget(null)}
        onConfirm={handleDeleteStaff}
      />

      <ConfirmModal
        open={Boolean(deleteRoleTarget)}
        title={`Delete role "${deleteRoleTarget?.name}"?`}
        message="Custom roles with assigned staff members cannot be deleted until those staff are reassigned."
        confirmLabel="Delete Role"
        destructive
        onCancel={() => setDeleteRoleTarget(null)}
        onConfirm={handleDeleteRole}
      />

      <ConfirmModal
        open={Boolean(deleteInviteTarget)}
        title={`Delete invite for "${deleteInviteTarget?.email}"?`}
        message="This removes the invite so that Google account will no longer automatically join this workspace on sign-in."
        confirmLabel="Delete Invite"
        destructive
        onCancel={() => setDeleteInviteTarget(null)}
        onConfirm={handleDeleteInvite}
      />
    </div>
  );
}
