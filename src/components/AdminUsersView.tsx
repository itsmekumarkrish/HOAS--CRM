'use client';

import React, { useMemo, useState } from 'react';
import { BRAND } from '@/lib/tenantConfig';
import {
  UserPlus,
  Shield,
  User,
  Copy,
  Check,
  KeyRound,
  Power,
  X,
  Search,
  Eye,
  EyeOff,
  Target,
  SlidersHorizontal,
  UserCog,
  Smartphone,
} from 'lucide-react';
import { CRMUser, ManagerPermissionKey, ManagerPermissions, UserRole } from '@/types/crm';
import {
  countGrantedManagerPermissions,
  DEFAULT_MANAGER_PERMISSIONS,
  getRoleLabel,
  isSuperAdminUser,
  MANAGER_PERMISSION_DEFINITIONS,
  resolveManagerPermissions,
  sanitizeManagedAgentIds,
} from '@/lib/permissions';
import { formatLastSeen, PRESENCE_BADGE, resolveEffectivePresence } from '@/lib/presence';
import UserAvatar from '@/components/UserAvatar';
import CustomSelect from '@/components/CustomSelect';

const SIM_SLOT_OPTIONS = [
  { value: '0', label: 'Auto (By Number)' },
  { value: '1', label: 'SIM 1 Only' },
  { value: '2', label: 'SIM 2 Only' },
];

interface AdminUsersViewProps {
  users: CRMUser[];
  currentUserId: string;
  onAddUser: (user: Omit<CRMUser, 'id' | 'avatar' | 'createdAt'>) => void;
  onUpdateUserRole: (userId: string, role: UserRole) => void;
  onUpdateManagerAccess?: (
    userId: string,
    permissions: ManagerPermissions,
    managedAgentIds: string[]
  ) => void;
  onUpdateUserSim?: (userId: string, phone: string, workSimSlot: 0 | 1 | 2) => void;
  onToggleLeadsAssign?: (userId: string) => void;
  onToggleUserActive: (userId: string) => void;
  onResetPassword: (userId: string, newPassword: string) => void;
}

type RoleFilter = 'all' | 'employee' | 'manager' | 'admin' | 'inactive';

type ManagerModalTab = 'permissions' | 'team';

function ToggleSwitch({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
        checked ? 'bg-blue-600' : 'bg-slate-200'
      }`}
    >
      <span
        className={`inline-block h-4 w-4 transform rounded-full bg-white shadow-xs transition-transform ${
          checked ? 'translate-x-[18px]' : 'translate-x-[2px]'
        }`}
      />
    </button>
  );
}

const CATEGORY_ORDER: ('Visibility' | 'Operations' | 'Notifications')[] = [
  'Visibility',
  'Operations',
  'Notifications',
];

function GroupedPermissionList({
  permissions,
  onChange,
}: {
  permissions: ManagerPermissions;
  onChange: (key: ManagerPermissionKey, value: boolean) => void;
}) {
  return (
    <div className="space-y-3">
      {CATEGORY_ORDER.map((category) => {
        const items = MANAGER_PERMISSION_DEFINITIONS.filter((d) => d.category === category);
        return (
          <div key={category} className="space-y-1.5">
            <div className="px-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
              {category === 'Notifications' ? 'Alerts & Push' : category}
            </div>
            <div className="bg-white rounded-2xl border border-slate-200/90 divide-y divide-slate-100 overflow-hidden shadow-2xs">
              {items.map((def) => {
                const checked = Boolean(permissions[def.key]);
                return (
                  <div
                    key={def.key}
                    onClick={() => onChange(def.key, !checked)}
                    className="flex items-center justify-between gap-3 px-3.5 py-2.5 hover:bg-slate-50/70 transition-colors cursor-pointer select-none"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="text-[12.5px] font-semibold text-slate-900 leading-snug">
                        {def.label}
                      </div>
                      <div className="text-[11px] text-slate-500 leading-snug mt-0.5">
                        {def.description}
                      </div>
                    </div>
                    <div onClick={(e) => e.stopPropagation()} className="shrink-0">
                      <ToggleSwitch
                        checked={checked}
                        onChange={(next) => onChange(def.key, next)}
                        label={def.label}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}

export default function AdminUsersView({
  users,
  currentUserId,
  onAddUser,
  onUpdateUserRole,
  onUpdateManagerAccess,
  onUpdateUserSim,
  onToggleLeadsAssign,
  onToggleUserActive,
  onResetPassword,
}: AdminUsersViewProps) {
  const currentActor = useMemo(
    () => users.find((u) => u.id === currentUserId) || null,
    [users, currentUserId]
  );
  const actorIsSuperAdmin = isSuperAdminUser(currentActor);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [name, setName] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [companyPhone, setCompanyPhone] = useState('');
  const [workSimSlot, setWorkSimSlot] = useState<0 | 1 | 2>(0);
  const [role, setRole] = useState<UserRole>('employee');
  const [targetCalls, setTargetCalls] = useState(100);
  const [createLeadsAssignEnabled, setCreateLeadsAssignEnabled] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [roleFilter, setRoleFilter] = useState<RoleFilter>('all');
  const [revealedIds, setRevealedIds] = useState<Record<string, boolean>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [resetUserId, setResetUserId] = useState<string | null>(null);
  const [newPasswordInput, setNewPasswordInput] = useState('');
  const [editingSimUserId, setEditingSimUserId] = useState<string | null>(null);
  const [simPhoneInput, setSimPhoneInput] = useState('');
  const [simSlotInput, setSimSlotInput] = useState<0 | 1 | 2>(0);

  // Manager access creation state & editing modal state
  const [createPermissions, setCreatePermissions] = useState<ManagerPermissions>({
    ...DEFAULT_MANAGER_PERMISSIONS,
  });
  const [createManagedIds, setCreateManagedIds] = useState<string[]>([]);
  const [editingManagerId, setEditingManagerId] = useState<string | null>(null);
  const [managerModalTab, setManagerModalTab] = useState<ManagerModalTab>('permissions');
  const [createManagerTab, setCreateManagerTab] = useState<ManagerModalTab>('team');
  const [draftPermissions, setDraftPermissions] = useState<ManagerPermissions>({
    ...DEFAULT_MANAGER_PERMISSIONS,
  });
  const [draftManagedIds, setDraftManagedIds] = useState<string[]>([]);

  const visibleUsers = useMemo(
    () => (actorIsSuperAdmin ? users : users.filter((u) => !isSuperAdminUser(u))),
    [users, actorIsSuperAdmin]
  );

  const counts = useMemo(
    () => ({
      total: visibleUsers.length,
      admins: visibleUsers.filter((u) => u.role === 'admin').length,
      managers: visibleUsers.filter((u) => u.role === 'manager').length,
      employees: visibleUsers.filter((u) => u.role === 'employee').length,
      inactive: visibleUsers.filter((u) => !u.isActive).length,
    }),
    [visibleUsers]
  );

  const filteredUsers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return visibleUsers.filter((u) => {
      if (roleFilter === 'employee' && u.role !== 'employee') return false;
      if (roleFilter === 'manager' && u.role !== 'manager') return false;
      if (roleFilter === 'admin' && u.role !== 'admin') return false;
      if (roleFilter === 'inactive' && u.isActive) return false;
      if (q) {
        const match =
          u.name.toLowerCase().includes(q) ||
          u.username.toLowerCase().includes(q);
        if (!match) return false;
      }
      return true;
    });
  }, [visibleUsers, roleFilter, searchQuery]);

  const assignableStaff = useMemo(
    () => visibleUsers.filter((u) => u.role !== 'admin' && u.id !== editingManagerId),
    [visibleUsers, editingManagerId]
  );

  const otherManagersForStaff = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const mgr of visibleUsers) {
      if (mgr.role !== 'manager' || mgr.id === editingManagerId) continue;
      for (const sid of sanitizeManagedAgentIds(mgr.managedAgentIds)) {
        const list = map.get(sid) || [];
        list.push(mgr.name.split(' ')[0]);
        map.set(sid, list);
      }
    }
    return map;
  }, [users, editingManagerId]);

  const openManagerModal = (mgr: CRMUser) => {
    setEditingManagerId(mgr.id);
    setManagerModalTab('permissions');
    setDraftPermissions(resolveManagerPermissions(mgr));
    setDraftManagedIds(sanitizeManagedAgentIds(mgr.managedAgentIds).filter((id) => id !== mgr.id));
  };

  const toggleReveal = (id: string) => {
    setRevealedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const cleanUsername = username.trim().toLowerCase().replace(/\s+/g, '');
    if (!name.trim() || !cleanUsername || !password.trim()) {
      setFormError('Name, username, and password are required.');
      return;
    }

    if (users.some((u) => u.username.toLowerCase() === cleanUsername)) {
      setFormError(`Username "${cleanUsername}" already exists.`);
      return;
    }

    const targetSuper = isSuperAdminUser({ id: '', username: cleanUsername, role });
    const parsedTarget = Number(targetCalls);
    const resolvedTarget = targetSuper
      ? 0
      : role === 'admin'
        ? Number.isFinite(parsedTarget)
          ? Math.max(0, Math.round(parsedTarget))
          : 0
        : Number.isFinite(parsedTarget)
          ? Math.max(0, Math.round(parsedTarget))
          : 100;

    onAddUser({
      name: name.trim(),
      username: cleanUsername,
      password: password.trim(),
      role,
      targetCalls: resolvedTarget,
      leadsAssignEnabled:
        role === 'admin' ? (actorIsSuperAdmin ? createLeadsAssignEnabled : false) : true,
      isActive: true,
      ...(companyPhone.trim() ? { phone: companyPhone.trim() } : {}),
      workSimSlot,
      ...(role === 'manager'
        ? { permissions: createPermissions, managedAgentIds: createManagedIds }
        : {}),
    });

    setName('');
    setUsername('');
    setPassword('');
    setCompanyPhone('');
    setWorkSimSlot(0);
    setRole('employee');
    setTargetCalls(100);
    setCreateLeadsAssignEnabled(false);
    setCreatePermissions({ ...DEFAULT_MANAGER_PERMISSIONS });
    setCreateManagedIds([]);
    setShowCreateModal(false);
  };

  const copyCredentials = (u: CRMUser) => {
    const pwdLine = u.password ? `\nPassword: ${u.password}` : '\nPassword: (Reset via CRM Key icon if needed)';
    const text = `${BRAND.appName} Login\nRole: ${getRoleLabel(u.role)}\nUsername: ${u.username}${pwdLine}`;
    navigator.clipboard?.writeText(text);
    setCopiedId(u.id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  const filterTabs: { key: RoleFilter; label: string; count: number }[] = [
    { key: 'all', label: 'All', count: counts.total },
    { key: 'manager', label: 'Managers', count: counts.managers },
    { key: 'employee', label: 'Employees', count: counts.employees },
    { key: 'admin', label: 'Admins', count: counts.admins },
    ...(counts.inactive > 0
      ? [{ key: 'inactive' as const, label: 'Inactive', count: counts.inactive }]
      : []),
  ];

  const renderRoleSwitcher = (u: CRMUser, isSelf: boolean) => {
    const targetIsSuper = isSuperAdminUser(u);
    if (isSelf || targetIsSuper || (u.role === 'admin' && !actorIsSuperAdmin)) {
      return (
        <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-1 rounded-xl bg-blue-50 text-blue-700 border border-blue-200">
          <Shield className="w-3 h-3" />
          {targetIsSuper
            ? isSelf
              ? 'Super Admin (You)'
              : 'Super Admin'
            : isSelf
              ? 'Admin (You)'
              : 'Admin (Protected)'}
        </span>
      );
    }

    return (
      <div className="inline-flex items-center bg-slate-100 p-0.5 rounded-xl border border-slate-200/80">
        <button
          type="button"
          onClick={() => u.role !== 'employee' && onUpdateUserRole(u.id, 'employee')}
          className={`px-2 py-1 rounded-lg text-[11px] font-bold transition-all cursor-pointer ${
            u.role === 'employee'
              ? 'bg-white text-emerald-700 shadow-2xs'
              : 'text-slate-500 hover:text-slate-800'
          }`}
        >
          Employee
        </button>
        <button
          type="button"
          onClick={() => u.role !== 'manager' && onUpdateUserRole(u.id, 'manager')}
          className={`px-2 py-1 rounded-lg text-[11px] font-bold transition-all cursor-pointer ${
            u.role === 'manager'
              ? 'bg-blue-600 text-white shadow-2xs'
              : 'text-slate-500 hover:text-slate-800'
          }`}
        >
          Manager
        </button>
        {actorIsSuperAdmin && (
          <button
            type="button"
            onClick={() => u.role !== 'admin' && onUpdateUserRole(u.id, 'admin')}
            className={`px-2 py-1 rounded-lg text-[11px] font-bold transition-all cursor-pointer ${
              u.role === 'admin'
                ? 'bg-[#0B1B3D] text-white shadow-2xs'
                : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            Admin
          </button>
        )}
      </div>
    );
  };

  return (
    <div className="w-full max-w-md sm:max-w-2xl lg:max-w-7xl mx-auto space-y-3.5 pb-6">
      {/* Header Banner */}
      <div className="bg-gradient-to-r from-[#0B1B3D] to-[#163168] rounded-2xl p-4 sm:px-5 sm:py-4 text-white shadow-sm flex items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="font-extrabold text-base sm:text-lg leading-tight">
            Users &amp; Role Management
          </h2>
          <p className="text-blue-200 text-[11px] sm:text-xs mt-0.5 truncate sm:whitespace-normal">
            Manage team logins, roles, and access
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowCreateModal(true)}
          className="shrink-0 inline-flex items-center gap-1.5 bg-blue-500 hover:bg-blue-400 active:bg-blue-600 text-white text-xs font-bold px-3.5 py-2 rounded-xl shadow transition-all cursor-pointer"
        >
          <UserPlus className="w-4 h-4" />
          <span>Add User</span>
        </button>
      </div>

      {/* Search & Filter Toolbar */}
      <div className="bg-gradient-to-br from-[#0B1B3D] to-[#163168] rounded-2xl border border-blue-900/40 shadow-md p-3 sm:px-3.5 sm:py-2.5 flex flex-col sm:flex-row sm:items-center gap-2.5">
        <div className="relative flex-1">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            placeholder="Search by name or @username…"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full pl-8 pr-3 py-2 bg-white/95 border border-white/20 rounded-xl text-xs text-slate-800 placeholder-slate-400 outline-none focus:bg-white shadow-2xs"
          />
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {filterTabs.map((t) => {
            const active = roleFilter === t.key;
            return (
              <button
                key={t.key}
                type="button"
                onClick={() => setRoleFilter(t.key)}
                className={`shrink-0 inline-flex items-center gap-1 sm:gap-1.5 px-2.5 py-1.5 sm:px-3 rounded-xl text-[11px] sm:text-xs font-bold whitespace-nowrap transition-all cursor-pointer ${
                  active
                    ? 'bg-blue-500 text-white shadow-sm'
                    : 'bg-white/15 hover:bg-white/25 text-blue-100 border border-white/15'
                }`}
              >
                <span>{t.label}</span>
                <span
                  className={`text-[10px] px-1.5 rounded-full tabular-nums ${
                    active ? 'bg-white text-blue-700 font-extrabold' : 'bg-white/20 text-white'
                  }`}
                >
                  {t.count}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Empty State */}
      {filteredUsers.length === 0 ? (
        <div className="bg-white rounded-2xl border border-slate-200/90 p-10 text-center text-xs text-slate-400">
          No matching accounts found.
        </div>
      ) : (
        <>
          {/* Mobile & Tablet Clean Cards */}
          <div className="space-y-2.5 lg:hidden">
            {filteredUsers.map((u) => {
              const isSelf = u.id === currentUserId;
              const targetIsSuper = isSuperAdminUser(u);
              const isRevealed = Boolean(revealedIds[u.id]);
              return (
                <div
                  key={u.id}
                  className={`bg-gradient-to-br from-[#0B1B3D] to-[#163168] rounded-2xl border p-2.5 shadow-md space-y-2 ${
                    u.isActive ? 'border-blue-900/40' : 'border-rose-400/50 opacity-85'
                  }`}
                >
                  {/* Row 1: Navy Frame Header (Identity + Status) */}
                  <div className="flex items-start justify-between gap-2.5 px-1 text-white">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="relative shrink-0">
                        <UserAvatar
                          name={u.name}
                          avatar={u.avatar}
                          photoUrl={u.photoUrl}
                          sizeClass="w-10 h-10 text-xs"
                        />
                        <span
                          className={`absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full border-2 border-[#0B1B3D] ${
                            u.isActive ? 'bg-emerald-400' : 'bg-rose-400'
                          }`}
                        />
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-bold text-white text-sm truncate">
                            {u.name}
                          </span>
                          {isSelf && (
                            <span className="text-[10px] font-bold text-blue-300 shrink-0">
                              (You)
                            </span>
                          )}
                          {(() => {
                            const presence = resolveEffectivePresence(u);
                            const badge = PRESENCE_BADGE[presence];
                            return (
                              <span
                                className={`text-[10px] font-bold shrink-0 ${
                                  presence === 'calling'
                                    ? 'text-sky-300'
                                    : presence === 'online'
                                      ? 'text-emerald-300'
                                      : 'text-blue-200/80'
                                }`}
                                title={formatLastSeen(u.lastSeenAt)}
                              >
                                · {badge.label}
                              </span>
                            );
                          })()}
                        </div>
                        <div className="flex items-center gap-2 mt-0.5 text-[11px] font-mono text-blue-200/90 flex-wrap">
                          <span>@{u.username}</span>
                          <span>·</span>
                          {u.password ? (
                            <>
                              <span className="text-white/95">
                                {isRevealed ? u.password : '••••••'}
                              </span>
                              <button
                                type="button"
                                onClick={() => toggleReveal(u.id)}
                                className="text-blue-200 hover:text-white p-0.5 cursor-pointer"
                                title={isRevealed ? 'Hide password' : 'Show password'}
                              >
                                {isRevealed ? (
                                  <EyeOff className="w-3 h-3" />
                                ) : (
                                  <Eye className="w-3 h-3" />
                                )}
                              </button>
                            </>
                          ) : (
                            <button
                              type="button"
                              onClick={() => {
                                setResetUserId(u.id);
                                setNewPasswordInput('');
                              }}
                              className="inline-flex items-center gap-1 text-[10px] font-sans font-semibold text-amber-200 bg-amber-400/20 hover:bg-amber-400/30 border border-amber-300/30 px-1.5 py-0.5 rounded-md cursor-pointer"
                              title="Older encrypted password — click to set a visible password"
                            >
                              <EyeOff className="w-2.5 h-2.5" />
                              Encrypted · Reset
                            </button>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="shrink-0 flex flex-col items-end gap-1">
                      <span
                        className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                          u.isActive
                            ? 'bg-emerald-500/20 text-emerald-200 border-emerald-400/40'
                            : 'bg-rose-500/20 text-rose-200 border-rose-400/40'
                        }`}
                      >
                        {u.isActive ? 'Active' : 'Inactive'}
                      </span>
                      <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-blue-200/80">
                        <Target className="w-2.5 h-2.5" />
                        {targetIsSuper || u.targetCalls === 0
                          ? '0/day (No Target)'
                          : `${u.targetCalls}/day`}
                      </span>
                    </div>
                  </div>

                  {/* Crisp White Inner Card: SIM, Manager Team & Actions */}
                  <div className="bg-white/95 rounded-xl p-3 space-y-2.5 shadow-2xs">
                    <div className="flex items-center gap-1.5 text-[10px]">
                      <Smartphone className="w-3 h-3 text-slate-400 shrink-0" />
                      {u.phone ? (
                        <span className="font-mono font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-md">
                          Work SIM: {u.phone}
                          {u.workSimSlot === 1 ? ' (SIM 1)' : u.workSimSlot === 2 ? ' (SIM 2)' : ' (Auto)'}
                        </span>
                      ) : u.workSimSlot ? (
                        <span className="font-semibold text-blue-700 bg-blue-50 border border-blue-200 px-2 py-0.5 rounded-md">
                          SIM {u.workSimSlot} Only
                        </span>
                      ) : (
                        <span className="text-slate-400 font-medium">Company SIM not set</span>
                      )}
                    </div>

                    {/* Admin Leads Assign ON/OFF Control (Interactive for Super Admin ONLY) */}
                    {u.role === 'admin' && (
                      <div className="flex items-center justify-between gap-2 bg-slate-50 border border-slate-200/90 rounded-xl px-3 py-2">
                        <div className="min-w-0">
                          <div className="text-[11px] font-bold text-slate-900">
                            Leads Assign
                          </div>
                          <div className="text-[10px] text-slate-500">
                            {actorIsSuperAdmin
                              ? u.leadsAssignEnabled
                                ? 'Included in Round-Robin & Lead Assign'
                                : 'Excluded from lead distribution'
                              : 'Controlled by Super Admin'}
                          </div>
                        </div>
                        {actorIsSuperAdmin && onToggleLeadsAssign ? (
                          <button
                            type="button"
                            onClick={() => onToggleLeadsAssign(u.id)}
                            className={`shrink-0 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-extrabold border transition-all cursor-pointer ${
                              u.leadsAssignEnabled
                                ? 'bg-emerald-600 text-white border-emerald-600 shadow-2xs'
                                : 'bg-slate-200 text-slate-700 border-slate-300 hover:bg-slate-300'
                            }`}
                          >
                            <span
                              className={`w-1.5 h-1.5 rounded-full ${
                                u.leadsAssignEnabled ? 'bg-white' : 'bg-slate-500'
                              }`}
                            />
                            {u.leadsAssignEnabled ? 'ON' : 'OFF'}
                          </button>
                        ) : (
                          <span
                            className={`shrink-0 text-[10px] font-bold px-2 py-0.5 rounded-md border ${
                              u.leadsAssignEnabled
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                : 'bg-slate-100 text-slate-500 border-slate-200'
                            }`}
                          >
                            {u.leadsAssignEnabled ? 'ON' : 'OFF'}
                          </span>
                        )}
                      </div>
                    )}

                    {/* Row 2: Manager Summary + Custom Role Toggle + Actions */}
                    {u.role === 'manager' && (
                      <div className="flex items-center justify-between gap-2 bg-slate-50 border border-slate-200/90 rounded-xl px-3 py-2">
                        <div className="min-w-0 text-[11px] text-slate-600">
                          <span className="font-bold text-slate-900">
                            Team: {sanitizeManagedAgentIds(u.managedAgentIds).length}
                          </span>
                          <span className="text-slate-300 mx-1.5">·</span>
                          <span className="font-semibold text-blue-700">
                            {countGrantedManagerPermissions(u)}/{MANAGER_PERMISSION_DEFINITIONS.length} access
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => openManagerModal(u)}
                          className="shrink-0 inline-flex items-center gap-1.5 text-[11px] font-bold px-2.5 py-1 rounded-lg bg-[#0B1B3D] hover:bg-[#163168] text-white cursor-pointer"
                        >
                          <SlidersHorizontal className="w-3 h-3" />
                          <span>Team &amp; Access</span>
                        </button>
                      </div>
                    )}

                    <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100">
                      {renderRoleSwitcher(u, isSelf)}

                      {u.role === 'admin' && !isSelf && !actorIsSuperAdmin ? (
                        <span className="text-[10px] font-semibold text-slate-400">
                          Super Admin managed
                        </span>
                      ) : (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => copyCredentials(u)}
                          className={`inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-1.5 rounded-xl border transition-colors cursor-pointer ${
                            copiedId === u.id
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                              : 'bg-slate-50 hover:bg-slate-100 text-slate-700 border-slate-200'
                          }`}
                          title="Copy Username & Password"
                        >
                          {copiedId === u.id ? (
                            <Check className="w-3 h-3 text-emerald-600" />
                          ) : (
                            <Copy className="w-3 h-3" />
                          )}
                          <span>{copiedId === u.id ? 'Copied' : 'Copy'}</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            setResetUserId(resetUserId === u.id ? null : u.id);
                            setEditingSimUserId(null);
                            setNewPasswordInput('');
                          }}
                          className={`p-1.5 rounded-xl border transition-colors cursor-pointer ${
                            resetUserId === u.id
                              ? 'bg-blue-600 text-white border-blue-600'
                              : 'bg-blue-50 hover:bg-blue-100 text-blue-600 border-blue-200'
                          }`}
                          title="Reset Password"
                        >
                          <KeyRound className="w-3.5 h-3.5" />
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            if (editingSimUserId === u.id) {
                              setEditingSimUserId(null);
                            } else {
                              setEditingSimUserId(u.id);
                              setResetUserId(null);
                              setSimPhoneInput(u.phone || '');
                              setSimSlotInput(u.workSimSlot ?? 0);
                            }
                          }}
                          className={`p-1.5 rounded-xl border transition-colors cursor-pointer ${
                            editingSimUserId === u.id
                              ? 'bg-emerald-600 text-white border-emerald-600'
                              : 'bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border-emerald-200'
                          }`}
                          title="Set Company SIM Number & Slot"
                        >
                          <Smartphone className="w-3.5 h-3.5" />
                        </button>

                        {!isSelf && !targetIsSuper && (
                          <button
                            type="button"
                            onClick={() => onToggleUserActive(u.id)}
                            className={`p-1.5 rounded-xl border transition-colors cursor-pointer ${
                              u.isActive
                                ? 'bg-rose-50 hover:bg-rose-100 text-rose-600 border-rose-200'
                                : 'bg-emerald-50 hover:bg-emerald-100 text-emerald-600 border-emerald-200'
                            }`}
                            title={u.isActive ? 'Deactivate User' : 'Activate User'}
                          >
                            <Power className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                      )}
                    </div>

                    {/* Inline Company SIM Editor */}
                    {editingSimUserId === u.id && (
                      <div className="bg-emerald-50/70 border border-emerald-200 rounded-2xl p-2.5 space-y-2">
                        <div className="text-[11px] font-bold text-emerald-900">
                          Company SIM Filter (Personal SIM stays unrecorded)
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <input
                            type="tel"
                            placeholder="+91 98450 11223"
                            value={simPhoneInput}
                            onChange={(e) => setSimPhoneInput(e.target.value)}
                            className="min-w-[120px] flex-1 bg-white border border-emerald-200 rounded-xl px-2.5 py-1.5 text-xs font-mono outline-none focus:border-emerald-500"
                          />
                          <CustomSelect
                            value={String(simSlotInput)}
                            onChange={(val) => setSimSlotInput(Number(val) as 0 | 1 | 2)}
                            menuTitle="Company SIM Slot"
                            menuAlign="right"
                            menuWidthClass="w-44"
                            buttonClassName="inline-flex items-center gap-1.5 bg-white border border-emerald-200 hover:border-emerald-400 rounded-xl px-2.5 py-1.5 text-xs font-bold text-slate-700 outline-none cursor-pointer transition-colors"
                            options={SIM_SLOT_OPTIONS}
                          />
                          <button
                            type="button"
                            onClick={() => {
                              onUpdateUserSim?.(u.id, simPhoneInput.trim(), simSlotInput);
                              setEditingSimUserId(null);
                            }}
                            className="bg-[#0B1B3D] text-white text-xs font-bold px-3 py-1.5 rounded-xl cursor-pointer"
                          >
                            Save
                          </button>
                        </div>
                      </div>
                    )}

                    {/* Inline Password Reset */}
                    {resetUserId === u.id && (
                      <div className="flex items-center gap-2 pt-1">
                        <input
                          type="text"
                          placeholder="Enter new password…"
                          value={newPasswordInput}
                          onChange={(e) => setNewPasswordInput(e.target.value)}
                          className="flex-1 border border-slate-200 rounded-xl px-3 py-1.5 text-xs outline-none focus:border-blue-400 bg-slate-50 focus:bg-white"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            if (!newPasswordInput.trim()) return;
                            onResetPassword(u.id, newPasswordInput.trim());
                            setResetUserId(null);
                            setNewPasswordInput('');
                          }}
                          className="bg-[#0B1B3D] text-white text-xs font-bold px-3.5 py-1.5 rounded-xl cursor-pointer"
                        >
                          Save
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Desktop Users Table */}
          <div className="hidden lg:block bg-white rounded-2xl border border-slate-200/90 shadow-2xs overflow-hidden">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50/90 border-b border-slate-200/80 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  <th className="py-3 px-4">Account</th>
                  <th className="py-3 px-3">Login &amp; Password</th>
                  <th className="py-3 px-3">Role</th>
                  <th className="py-3 px-3">Daily Target</th>
                  <th className="py-3 px-3">Status</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {filteredUsers.map((u) => {
                  const isSelf = u.id === currentUserId;
                  const targetIsSuper = isSuperAdminUser(u);
                  const isRevealed = Boolean(revealedIds[u.id]);
                  return (
                    <React.Fragment key={`desk-user-${u.id}`}>
                      <tr className="hover:bg-slate-50/80 transition-colors">
                        <td className="py-3 px-4 align-middle">
                          <div className="flex items-center gap-3">
                            <div className="relative shrink-0">
                              <UserAvatar
                                name={u.name}
                                avatar={u.avatar}
                                photoUrl={u.photoUrl}
                                sizeClass="w-9 h-9 text-xs"
                              />
                              <span
                                className={`absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full border-2 border-white ${
                                  u.isActive ? 'bg-emerald-500' : 'bg-rose-400'
                                }`}
                              />
                            </div>
                            <div>
                              <div className="font-bold text-slate-900 text-sm">
                                {u.name}{' '}
                                {isSelf && (
                                  <span className="text-[11px] text-blue-600 font-semibold">
                                    (You)
                                  </span>
                                )}
                              </div>
                              <div className="text-[10px] text-slate-500 mt-0.5 flex items-center gap-1">
                                <Smartphone className="w-3 h-3 text-slate-400" />
                                {u.phone ? (
                                  <span className="font-mono font-semibold text-emerald-700">
                                    {u.phone}
                                    {u.workSimSlot === 1
                                      ? ' · SIM 1'
                                      : u.workSimSlot === 2
                                      ? ' · SIM 2'
                                      : ' · Auto'}
                                  </span>
                                ) : (
                                  <span className="text-slate-400">Company SIM not set</span>
                                )}
                              </div>
                            </div>
                          </div>
                        </td>

                        <td className="py-3 px-3 align-middle font-mono">
                          <div className="font-semibold text-slate-800">@{u.username}</div>
                          <div className="flex items-center gap-1.5 text-[11px] text-slate-500 mt-0.5">
                            {u.password ? (
                              <>
                                <span>{isRevealed ? u.password : '••••••••'}</span>
                                <button
                                  type="button"
                                  onClick={() => toggleReveal(u.id)}
                                  className="text-slate-400 hover:text-slate-700 cursor-pointer"
                                  title={isRevealed ? 'Hide password' : 'Show password'}
                                >
                                  {isRevealed ? (
                                    <EyeOff className="w-3.5 h-3.5" />
                                  ) : (
                                    <Eye className="w-3.5 h-3.5" />
                                  )}
                                </button>
                              </>
                            ) : (
                              <button
                                type="button"
                                onClick={() => {
                                  setResetUserId(u.id);
                                  setNewPasswordInput('');
                                }}
                                className="inline-flex items-center gap-1 text-[10px] font-sans font-semibold text-amber-700 bg-amber-50 hover:bg-amber-100 border border-amber-200 px-1.5 py-0.5 rounded-md cursor-pointer"
                                title="Older encrypted password — click to set a visible password"
                              >
                                <EyeOff className="w-3 h-3" />
                                Encrypted · Click to Reset
                              </button>
                            )}
                          </div>
                        </td>

                        <td className="py-3 px-3 align-middle">
                          <div className="flex flex-col items-start gap-1.5">
                            {renderRoleSwitcher(u, isSelf)}
                            {u.role === 'admin' && (
                              <div className="flex items-center gap-2 pt-0.5">
                                {actorIsSuperAdmin && onToggleLeadsAssign ? (
                                  <button
                                    type="button"
                                    onClick={() => onToggleLeadsAssign(u.id)}
                                    title="Super Admin Control: Toggle whether leads can be assigned to this Admin"
                                    className={`inline-flex items-center gap-1.5 text-[11px] font-bold px-2.5 py-1 rounded-lg border transition-all cursor-pointer ${
                                      u.leadsAssignEnabled
                                        ? 'bg-emerald-600 text-white border-emerald-600 shadow-2xs'
                                        : 'bg-slate-100 hover:bg-slate-200 text-slate-700 border-slate-200'
                                    }`}
                                  >
                                    <span
                                      className={`w-1.5 h-1.5 rounded-full ${
                                        u.leadsAssignEnabled ? 'bg-white' : 'bg-slate-400'
                                      }`}
                                    />
                                    Leads Assign: {u.leadsAssignEnabled ? 'ON' : 'OFF'}
                                  </button>
                                ) : (
                                  <span
                                    title="Only Super Admin can change Leads Assign"
                                    className={`inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-md border ${
                                      u.leadsAssignEnabled
                                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                        : 'bg-slate-100 text-slate-500 border-slate-200'
                                    }`}
                                  >
                                    Leads Assign: {u.leadsAssignEnabled ? 'ON' : 'OFF'}
                                  </span>
                                )}
                              </div>
                            )}
                            {u.role === 'manager' && (
                              <button
                                type="button"
                                onClick={() => openManagerModal(u)}
                                className="inline-flex items-center gap-1.5 text-[11px] font-bold px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-200 cursor-pointer"
                              >
                                <SlidersHorizontal className="w-3 h-3 text-blue-600" />
                                <span>
                                  Team ({sanitizeManagedAgentIds(u.managedAgentIds).length}) · {countGrantedManagerPermissions(u)}/{MANAGER_PERMISSION_DEFINITIONS.length} Access
                                </span>
                              </button>
                            )}
                          </div>
                        </td>

                        <td className="py-3 px-3 align-middle font-bold text-slate-700 tabular-nums">
                          {targetIsSuper || u.targetCalls === 0 ? (
                            <span className="text-slate-400 font-semibold">0 (No Target)</span>
                          ) : (
                            `${u.targetCalls} calls/day`
                          )}
                        </td>

                        <td className="py-3 px-3 align-middle">
                          <div className="flex flex-col items-start gap-1">
                            <span
                              className={`inline-flex text-[11px] font-bold px-2.5 py-0.5 rounded-full border ${
                                u.isActive
                                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                  : 'bg-rose-50 text-rose-700 border-rose-200'
                              }`}
                            >
                              {u.isActive ? 'Active' : 'Inactive'}
                            </span>
                            {(() => {
                              const presence = resolveEffectivePresence(u);
                              const badge = PRESENCE_BADGE[presence];
                              return (
                                <span className={`inline-flex items-center gap-1 text-[10px] font-semibold ${badge.textClass}`}>
                                  <span className={`w-1.5 h-1.5 rounded-full ${badge.dotClass}`} />
                                  {presence === 'offline' ? formatLastSeen(u.lastSeenAt) : badge.label}
                                </span>
                              );
                            })()}
                          </div>
                        </td>

                        <td className="py-3 px-4 align-middle">
                          {u.role === 'admin' && !isSelf && !actorIsSuperAdmin ? (
                            <div className="text-right text-[11px] font-semibold text-slate-400">
                              Super Admin managed
                            </div>
                          ) : (
                          <div className="flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => copyCredentials(u)}
                              className={`inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-1.5 rounded-lg border transition-colors cursor-pointer ${
                                copiedId === u.id
                                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                  : 'bg-slate-50 hover:bg-slate-100 text-slate-700 border-slate-200'
                              }`}
                            >
                              {copiedId === u.id ? (
                                <Check className="w-3 h-3 text-emerald-600" />
                              ) : (
                                <Copy className="w-3 h-3" />
                              )}
                              <span>{copiedId === u.id ? 'Copied' : 'Copy Login'}</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => {
                                setResetUserId(resetUserId === u.id ? null : u.id);
                                setEditingSimUserId(null);
                                setNewPasswordInput('');
                              }}
                              className="p-1.5 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-600 border border-blue-200 cursor-pointer"
                              title="Reset Password"
                            >
                              <KeyRound className="w-3.5 h-3.5" />
                            </button>

                            <button
                              type="button"
                              onClick={() => {
                                if (editingSimUserId === u.id) {
                                  setEditingSimUserId(null);
                                } else {
                                  setEditingSimUserId(u.id);
                                  setResetUserId(null);
                                  setSimPhoneInput(u.phone || '');
                                  setSimSlotInput(u.workSimSlot ?? 0);
                                }
                              }}
                              className={`p-1.5 rounded-lg border cursor-pointer ${
                                editingSimUserId === u.id
                                  ? 'bg-emerald-600 text-white border-emerald-600'
                                  : 'bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border-emerald-200'
                              }`}
                              title="Set Company SIM Number & Slot"
                            >
                              <Smartphone className="w-3.5 h-3.5" />
                            </button>

                            {!isSelf && !targetIsSuper && (
                              <button
                                type="button"
                                onClick={() => onToggleUserActive(u.id)}
                                className={`p-1.5 rounded-lg border cursor-pointer ${
                                  u.isActive
                                    ? 'bg-rose-50 hover:bg-rose-100 text-rose-600 border-rose-200'
                                    : 'bg-emerald-50 hover:bg-emerald-100 text-emerald-600 border-emerald-200'
                                }`}
                                title={u.isActive ? 'Deactivate User' : 'Activate User'}
                              >
                                <Power className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                          )}
                        </td>
                      </tr>
                      {editingSimUserId === u.id && (
                        <tr className="bg-emerald-50/50">
                          <td colSpan={6} className="px-4 py-2.5">
                            <div className="flex items-center gap-2 max-w-lg ml-auto">
                              <span className="text-[11px] font-bold text-emerald-900 whitespace-nowrap">
                                Company SIM:
                              </span>
                              <input
                                type="tel"
                                placeholder="+91 98450 11223"
                                value={simPhoneInput}
                                onChange={(e) => setSimPhoneInput(e.target.value)}
                                className="flex-1 bg-white border border-emerald-200 rounded-xl px-3 py-1.5 text-xs font-mono outline-none focus:border-emerald-500"
                              />
                              <CustomSelect
                                value={String(simSlotInput)}
                                onChange={(val) => setSimSlotInput(Number(val) as 0 | 1 | 2)}
                                menuTitle="Company SIM Slot"
                                menuAlign="right"
                                menuPlacement="top"
                                menuWidthClass="w-44"
                                buttonClassName="inline-flex items-center gap-1.5 bg-white border border-emerald-200 hover:border-emerald-400 rounded-xl px-2.5 py-1.5 text-xs font-bold text-slate-700 outline-none cursor-pointer transition-colors"
                                options={SIM_SLOT_OPTIONS}
                              />
                              <button
                                type="button"
                                onClick={() => {
                                  onUpdateUserSim?.(u.id, simPhoneInput.trim(), simSlotInput);
                                  setEditingSimUserId(null);
                                }}
                                className="bg-[#0B1B3D] text-white text-xs font-bold px-3.5 py-1.5 rounded-xl cursor-pointer"
                              >
                                Save SIM
                              </button>
                            </div>
                          </td>
                        </tr>
                      )}
                      {resetUserId === u.id && (
                        <tr className="bg-blue-50/40">
                          <td colSpan={6} className="px-4 py-2.5">
                            <div className="flex items-center gap-2 max-w-md ml-auto">
                              <input
                                type="text"
                                placeholder={`New password for ${u.name}…`}
                                value={newPasswordInput}
                                onChange={(e) => setNewPasswordInput(e.target.value)}
                                className="flex-1 bg-white border border-slate-200 rounded-xl px-3 py-1.5 text-xs outline-none focus:border-blue-400"
                              />
                              <button
                                type="button"
                                onClick={() => {
                                  if (!newPasswordInput.trim()) return;
                                  onResetPassword(u.id, newPasswordInput.trim());
                                  setResetUserId(null);
                                  setNewPasswordInput('');
                                }}
                                className="bg-[#0B1B3D] text-white text-xs font-bold px-3.5 py-1.5 rounded-xl cursor-pointer"
                              >
                                Save Password
                              </button>
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}

      {/* Create User Modal */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 px-4 pb-4">
          <form
            onSubmit={handleCreate}
            className="bg-white rounded-3xl p-5 w-full max-w-sm lg:max-w-lg max-h-[90vh] overflow-y-auto shadow-2xl space-y-3.5"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-slate-900 text-base">Create User Account</h3>
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="p-1.5 rounded-xl bg-slate-100 text-slate-500 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {formError && (
              <div className="text-xs text-rose-600 bg-rose-50 border border-rose-200 rounded-xl p-2.5 font-medium">
                {formError}
              </div>
            )}

            <div className="space-y-2.5">
              <div>
                <label className="text-[11px] font-bold text-slate-600 block mb-1">Full Name *</label>
                <input
                  type="text"
                  placeholder="e.g. Neha Kapoor"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full border border-slate-200 rounded-xl px-3 py-2 text-sm outline-none focus:border-blue-400"
                  required
                />
              </div>

              <div>
                <label className="text-[11px] font-bold text-slate-600 block mb-1">Username *</label>
                <input
                  type="text"
                  placeholder="e.g. neha"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  className="w-full border border-slate-200 rounded-xl px-3 py-2 text-sm font-mono outline-none focus:border-blue-400"
                  required
                />
              </div>

              <div>
                <label className="text-[11px] font-bold text-slate-600 block mb-1">Password *</label>
                <input
                  type="text"
                  placeholder="Assign password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full border border-slate-200 rounded-xl px-3 py-2 text-sm font-mono outline-none focus:border-blue-400"
                  required
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="text-[11px] font-bold text-slate-600 block mb-1">
                    Company SIM Number
                  </label>
                  <input
                    type="tel"
                    placeholder="e.g. +91 98450 11223"
                    value={companyPhone}
                    onChange={(e) => setCompanyPhone(e.target.value)}
                    className="w-full border border-slate-200 rounded-xl px-3 py-2 text-xs font-mono outline-none focus:border-blue-400"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-bold text-slate-600 block mb-1">
                    Recording SIM Filter
                  </label>
                  <CustomSelect
                    value={String(workSimSlot)}
                    onChange={(val) => setWorkSimSlot(Number(val) as 0 | 1 | 2)}
                    menuTitle="Recording SIM Filter"
                    menuAlign="right"
                    options={SIM_SLOT_OPTIONS}
                  />
                </div>
              </div>
              <p className="text-[10px] text-slate-400 -mt-1">
                Personal SIM calls &amp; recordings stay strictly excluded from CRM.
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="text-[11px] font-bold text-slate-600 block mb-1">Role</label>
                  <div className={`grid ${actorIsSuperAdmin ? 'grid-cols-3' : 'grid-cols-2'} bg-slate-100 p-0.5 rounded-xl border border-slate-200`}>
                    <button
                      type="button"
                      onClick={() => {
                        setRole('employee');
                        if (targetCalls === 0) setTargetCalls(100);
                      }}
                      className={`flex items-center justify-center gap-1 py-1.5 rounded-lg text-[11px] font-bold transition-all cursor-pointer ${
                        role === 'employee'
                          ? 'bg-white text-emerald-700 shadow-2xs'
                          : 'text-slate-500'
                      }`}
                    >
                      <User className="w-3 h-3" />
                      Staff
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setRole('manager');
                        if (targetCalls === 0) setTargetCalls(100);
                      }}
                      className={`flex items-center justify-center gap-1 py-1.5 rounded-lg text-[11px] font-bold transition-all cursor-pointer ${
                        role === 'manager'
                          ? 'bg-blue-600 text-white shadow-2xs'
                          : 'text-slate-500'
                      }`}
                    >
                      <UserCog className="w-3 h-3" />
                      Manager
                    </button>
                    {actorIsSuperAdmin && (
                      <button
                        type="button"
                        onClick={() => {
                          setRole('admin');
                          setTargetCalls(0);
                        }}
                        className={`flex items-center justify-center gap-1 py-1.5 rounded-lg text-[11px] font-bold transition-all cursor-pointer ${
                          role === 'admin'
                            ? 'bg-[#0B1B3D] text-white shadow-2xs'
                            : 'text-slate-500'
                        }`}
                      >
                        <Shield className="w-3 h-3" />
                        Admin
                      </button>
                    )}
                  </div>
                </div>
                <div>
                  <label className="text-[11px] font-bold text-slate-600 block mb-1">
                    Daily Call Target {role === 'admin' && '(0 = None)'}
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={500}
                    value={targetCalls}
                    onChange={(e) => setTargetCalls(Number(e.target.value))}
                    className="w-full border border-slate-200 rounded-xl px-3 py-2 text-xs font-semibold outline-none focus:border-blue-400"
                  />
                </div>
              </div>

              {role === 'admin' && actorIsSuperAdmin && (
                <div className="flex items-center justify-between gap-2 bg-slate-50 border border-slate-200 rounded-xl px-3 py-2">
                  <div>
                    <div className="text-[11px] font-bold text-slate-800">
                      Leads Assign for this Admin
                    </div>
                    <div className="text-[10px] text-slate-500">
                      Super Admin only — turn ON to include in Lead Assign / Round-Robin
                    </div>
                  </div>
                  <ToggleSwitch
                    checked={createLeadsAssignEnabled}
                    onChange={setCreateLeadsAssignEnabled}
                    label="Toggle Leads Assign for new Admin"
                  />
                </div>
              )}

              {role === 'manager' && (
                <div className="space-y-2.5 pt-2 border-t border-slate-100">
                  <div className="grid grid-cols-2 bg-slate-100 p-0.5 rounded-xl border border-slate-200">
                    <button
                      type="button"
                      onClick={() => setCreateManagerTab('team')}
                      className={`py-1.5 rounded-lg text-[11px] font-bold transition-all cursor-pointer ${
                        createManagerTab === 'team'
                          ? 'bg-white text-slate-900 shadow-2xs'
                          : 'text-slate-500'
                      }`}
                    >
                      Team Members ({createManagedIds.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setCreateManagerTab('permissions')}
                      className={`py-1.5 rounded-lg text-[11px] font-bold transition-all cursor-pointer ${
                        createManagerTab === 'permissions'
                          ? 'bg-white text-slate-900 shadow-2xs'
                          : 'text-slate-500'
                      }`}
                    >
                      Permissions ({MANAGER_PERMISSION_DEFINITIONS.filter((d) => createPermissions[d.key]).length}/
                      {MANAGER_PERMISSION_DEFINITIONS.length})
                    </button>
                  </div>

                  {createManagerTab === 'team' ? (
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between px-0.5">
                        <span className="text-[11px] font-semibold text-slate-500">
                          Select staff assigned to this Manager
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setCreateManagedIds(
                              createManagedIds.length > 0
                                ? []
                                : users.filter((u) => u.role !== 'admin').map((u) => u.id)
                            )
                          }
                          className="text-[11px] font-bold text-blue-600 hover:underline whitespace-nowrap cursor-pointer"
                        >
                          {createManagedIds.length > 0 ? 'Clear' : 'Select All'}
                        </button>
                      </div>
                      <div className="max-h-40 overflow-y-auto space-y-1.5 bg-slate-50 p-2 rounded-2xl border border-slate-200">
                        {users
                          .filter((u) => u.role !== 'admin')
                          .map((emp) => {
                            const checked = createManagedIds.includes(emp.id);
                            return (
                              <button
                                key={emp.id}
                                type="button"
                                onClick={() =>
                                  setCreateManagedIds((prev) =>
                                    checked ? prev.filter((x) => x !== emp.id) : [...prev, emp.id]
                                  )
                                }
                                className={`w-full flex items-center justify-between gap-2.5 px-2.5 py-2 rounded-xl border text-left transition-all cursor-pointer ${
                                  checked
                                    ? 'bg-white border-blue-500 ring-1 ring-blue-500/20'
                                    : 'bg-white border-slate-200/80 hover:border-slate-300'
                                }`}
                              >
                                <div className="flex items-center gap-2 min-w-0">
                                  <UserAvatar
                                    name={emp.name}
                                    avatar={emp.avatar}
                                    photoUrl={emp.photoUrl}
                                    sizeClass="w-7 h-7 text-[10px]"
                                  />
                                  <div className="min-w-0">
                                    <div className="text-xs font-bold text-slate-900 truncate">
                                      {emp.name}
                                    </div>
                                    <div className="text-[10px] font-mono text-slate-400">
                                      @{emp.username}
                                    </div>
                                  </div>
                                </div>
                                <span
                                  className={`w-5 h-5 rounded-full flex items-center justify-center shrink-0 border transition-colors ${
                                    checked
                                      ? 'bg-blue-600 border-blue-600 text-white'
                                      : 'bg-slate-50 border-slate-300 text-transparent'
                                  }`}
                                >
                                  <Check className="w-3 h-3" />
                                </span>
                              </button>
                            );
                          })}
                      </div>
                    </div>
                  ) : (
                    <div className="max-h-56 overflow-y-auto pr-0.5 bg-slate-50 p-2 rounded-2xl border border-slate-200">
                      <GroupedPermissionList
                        permissions={createPermissions}
                        onChange={(key, value) =>
                          setCreatePermissions((prev) => ({ ...prev, [key]: value }))
                        }
                      />
                    </div>
                  )}
                </div>
              )}
            </div>

            <button
              type="submit"
              className="w-full bg-[#0B1B3D] hover:bg-[#163168] text-white font-bold py-3 rounded-2xl text-sm transition-all cursor-pointer"
            >
              Create Account
            </button>
          </form>
        </div>
      )}

      {/* Manager Team & Permissions Modal */}
      {editingManagerId &&
        (() => {
          const mgr = users.find((u) => u.id === editingManagerId);
          if (!mgr) return null;
          const enabledCount = MANAGER_PERMISSION_DEFINITIONS.filter((d) =>
            Boolean(draftPermissions[d.key])
          ).length;
          return (
            <div
              className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/60 backdrop-blur-[2px] sm:p-4"
              onClick={() => setEditingManagerId(null)}
            >
              <div
                onClick={(e) => e.stopPropagation()}
                className="bg-slate-50 rounded-t-3xl sm:rounded-3xl w-full max-w-lg max-h-[88vh] flex flex-col overflow-hidden shadow-2xl border border-slate-200/80"
              >
                {/* Sticky Navy Header + Segmented Tabs */}
                <div className="bg-[#0B1B3D] text-white px-4 pt-4 pb-3 sm:px-5 shrink-0 space-y-3">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <UserAvatar
                        name={mgr.name}
                        avatar={mgr.avatar}
                        photoUrl={mgr.photoUrl}
                        sizeClass="w-10 h-10 text-xs"
                        fallbackClass="bg-blue-600 text-white"
                      />
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <h3 className="font-bold text-white text-sm sm:text-base truncate">
                            {mgr.name}
                          </h3>
                          <span className="text-[10px] font-bold uppercase tracking-wide px-1.5 py-0.5 rounded bg-white/15 text-blue-100 shrink-0">
                            Manager
                          </span>
                        </div>
                        <p className="text-[11px] text-blue-200/90 font-mono truncate">
                          @{mgr.username}
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setEditingManagerId(null)}
                      aria-label="Close"
                      className="p-2 rounded-xl bg-white/10 hover:bg-white/20 text-white/90 transition-colors cursor-pointer shrink-0"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  {/* Segmented Tab Switcher */}
                  <div className="grid grid-cols-2 gap-1 bg-white/10 p-1 rounded-xl">
                    <button
                      type="button"
                      onClick={() => setManagerModalTab('permissions')}
                      className={`py-1.5 px-3 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                        managerModalTab === 'permissions'
                          ? 'bg-white text-[#0B1B3D] shadow-xs'
                          : 'text-blue-100 hover:text-white'
                      }`}
                    >
                      Permissions ({enabledCount}/{MANAGER_PERMISSION_DEFINITIONS.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setManagerModalTab('team')}
                      className={`py-1.5 px-3 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                        managerModalTab === 'team'
                          ? 'bg-white text-[#0B1B3D] shadow-xs'
                          : 'text-blue-100 hover:text-white'
                      }`}
                    >
                      Team Members ({draftManagedIds.length})
                    </button>
                  </div>
                </div>

                {/* Scrollable Body */}
                <div className="flex-1 overflow-y-auto px-4 py-3.5 sm:px-5 space-y-3">
                  {managerModalTab === 'permissions' ? (
                    <>
                      <div className="flex items-center justify-between gap-2 bg-white border border-slate-200/80 rounded-2xl px-3.5 py-2">
                        <span className="text-[11px] text-slate-500 font-medium leading-tight">
                          User creation &amp; passwords stay Admin-only
                        </span>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => {
                              const allOn = { ...draftPermissions };
                              for (const def of MANAGER_PERMISSION_DEFINITIONS) {
                                allOn[def.key] = true;
                              }
                              setDraftPermissions(allOn);
                            }}
                            className="px-2 py-1 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-700 text-[11px] font-bold whitespace-nowrap cursor-pointer"
                          >
                            Enable All
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              const allOff = { ...draftPermissions };
                              for (const def of MANAGER_PERMISSION_DEFINITIONS) {
                                allOff[def.key] = false;
                              }
                              setDraftPermissions(allOff);
                            }}
                            className="px-2 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-600 text-[11px] font-bold whitespace-nowrap cursor-pointer"
                          >
                            Clear
                          </button>
                        </div>
                      </div>

                      <GroupedPermissionList
                        permissions={draftPermissions}
                        onChange={(key, value) =>
                          setDraftPermissions((prev) => ({ ...prev, [key]: value }))
                        }
                      />
                    </>
                  ) : (
                    <>
                      <div className="flex items-center justify-between gap-2 bg-white border border-slate-200/80 rounded-2xl px-3.5 py-2">
                        <span className="text-[11px] text-slate-500 font-medium leading-tight">
                          Staff can belong to multiple Managers
                        </span>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => setDraftManagedIds(assignableStaff.map((s) => s.id))}
                            className="px-2 py-1 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-700 text-[11px] font-bold whitespace-nowrap cursor-pointer"
                          >
                            Select All
                          </button>
                          <button
                            type="button"
                            onClick={() => setDraftManagedIds([])}
                            className="px-2 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-600 text-[11px] font-bold whitespace-nowrap cursor-pointer"
                          >
                            Clear
                          </button>
                        </div>
                      </div>

                      {assignableStaff.length === 0 ? (
                        <div className="text-xs text-slate-400 bg-white rounded-2xl p-6 text-center border border-slate-200">
                          No other staff members found yet.
                        </div>
                      ) : (
                        <div className="bg-white rounded-2xl border border-slate-200/90 divide-y divide-slate-100 overflow-hidden shadow-2xs">
                          {assignableStaff.map((emp) => {
                            const checked = draftManagedIds.includes(emp.id);
                            const alsoManagedBy = otherManagersForStaff.get(emp.id) || [];
                            return (
                              <button
                                key={emp.id}
                                type="button"
                                onClick={() =>
                                  setDraftManagedIds((prev) =>
                                    checked ? prev.filter((x) => x !== emp.id) : [...prev, emp.id]
                                  )
                                }
                                className={`w-full flex items-center justify-between gap-3 px-3.5 py-2.5 text-left transition-colors cursor-pointer ${
                                  checked ? 'bg-blue-50/40' : 'hover:bg-slate-50/80'
                                }`}
                              >
                                <div className="flex items-center gap-3 min-w-0 flex-1">
                                  <UserAvatar
                                    name={emp.name}
                                    avatar={emp.avatar}
                                    photoUrl={emp.photoUrl}
                                    sizeClass="w-9 h-9 text-xs"
                                  />
                                  <div className="min-w-0 flex-1">
                                    <div className="text-[13px] font-bold text-slate-900 truncate flex items-center gap-1.5">
                                      <span>{emp.name}</span>
                                      {emp.role === 'manager' && (
                                        <span className="text-[9px] font-bold uppercase px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">
                                          Manager
                                        </span>
                                      )}
                                    </div>
                                    <div className="text-[11px] text-slate-500 truncate mt-0.5">
                                      <span className="font-mono">@{emp.username}</span>
                                      {alsoManagedBy.length > 0 &&
                                        ` · Also in: ${alsoManagedBy.join(', ')}`}
                                    </div>
                                  </div>
                                </div>
                                <span
                                  className={`w-5 h-5 rounded-full flex items-center justify-center shrink-0 border transition-colors ${
                                    checked
                                      ? 'bg-blue-600 border-blue-600 text-white'
                                      : 'bg-white border-slate-300 text-transparent'
                                  }`}
                                >
                                  <Check className="w-3.5 h-3.5" />
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </>
                  )}
                </div>

                {/* Sticky Footer */}
                <div className="shrink-0 bg-white border-t border-slate-200 px-4 py-3 sm:px-5 flex items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => setEditingManagerId(null)}
                    className="px-4 py-2.5 rounded-xl border border-slate-200 text-xs font-bold text-slate-600 hover:bg-slate-50 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onUpdateManagerAccess?.(
                        mgr.id,
                        draftPermissions,
                        sanitizeManagedAgentIds(draftManagedIds)
                      );
                      setEditingManagerId(null);
                    }}
                    className="flex-1 py-2.5 rounded-xl bg-[#0B1B3D] hover:bg-[#163168] text-white text-xs font-bold shadow-sm cursor-pointer"
                  >
                    Save Changes ({draftManagedIds.length} Staff · {enabledCount} Perms)
                  </button>
                </div>
              </div>
            </div>
          );
        })()}
    </div>
  );
}
