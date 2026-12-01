'use client';

import React, { useState } from 'react';
import {
  UserPlus,
  Shield,
  User,
  Copy,
  Check,
  KeyRound,
  Power,
  X,
} from 'lucide-react';
import { CRMUser, UserRole } from '@/types/crm';

interface AdminUsersViewProps {
  users: CRMUser[];
  currentUserId: string;
  onAddUser: (user: Omit<CRMUser, 'id' | 'avatar' | 'createdAt'>) => void;
  onUpdateUserRole: (userId: string, role: UserRole) => void;
  onToggleUserActive: (userId: string) => void;
  onResetPassword: (userId: string, newPassword: string) => void;
}

export default function AdminUsersView({
  users,
  currentUserId,
  onAddUser,
  onUpdateUserRole,
  onToggleUserActive,
  onResetPassword,
}: AdminUsersViewProps) {
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [name, setName] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<UserRole>('employee');
  const [targetCalls, setTargetCalls] = useState(100);
  const [formError, setFormError] = useState<string | null>(null);

  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [resetUserId, setResetUserId] = useState<string | null>(null);
  const [newPasswordInput, setNewPasswordInput] = useState('');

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

    onAddUser({
      name: name.trim(),
      username: cleanUsername,
      password: password.trim(),
      role,
      targetCalls: Number(targetCalls) || 100,
      isActive: true,
    });

    setName('');
    setUsername('');
    setPassword('');
    setRole('employee');
    setTargetCalls(100);
    setShowCreateModal(false);
  };

  const copyCredentials = (u: CRMUser) => {
    const text = `HOAS- CRM Login\nRole: ${u.role === 'admin' ? 'Admin' : 'Normal Employee'}\nUsername: ${u.username}\nPassword: ${u.password}`;
    navigator.clipboard?.writeText(text);
    setCopiedId(u.id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  return (
    <div className="w-full max-w-md sm:max-w-2xl lg:max-w-7xl mx-auto space-y-4 pb-6">
      {/* Header Card */}
      <div className="bg-[#0B1B3D] rounded-3xl p-5 text-white flex items-center justify-between gap-3">
        <div>
          <h2 className="font-extrabold text-base sm:text-lg">Users & Role Management</h2>
          <p className="text-blue-300 text-xs mt-0.5">
            Create employee logins, assign roles (Admin / Normal Employee), and manage access
          </p>
        </div>
        <button
          onClick={() => setShowCreateModal(true)}
          className="shrink-0 flex items-center gap-1.5 bg-blue-500 hover:bg-blue-400 text-white text-xs font-bold px-3.5 py-2.5 rounded-2xl shadow transition-all cursor-pointer"
        >
          <UserPlus className="w-4 h-4" />
          <span>Add User</span>
        </button>
      </div>

      {/* Role Summary Pills */}
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
        <div className="bg-white rounded-2xl border border-slate-200/90 p-3.5 shadow-sm">
          <div className="text-xl font-extrabold text-slate-900 tabular-nums">{users.length}</div>
          <div className="text-xs font-semibold text-slate-600">Total Accounts</div>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200/90 p-3.5 shadow-sm">
          <div className="text-xl font-extrabold text-blue-700 tabular-nums">
            {users.filter((u) => u.role === 'admin').length}
          </div>
          <div className="text-xs font-semibold text-slate-600">Admins</div>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200/90 p-3.5 shadow-sm col-span-2 sm:col-span-1">
          <div className="text-xl font-extrabold text-emerald-600 tabular-nums">
            {users.filter((u) => u.role === 'employee').length}
          </div>
          <div className="text-xs font-semibold text-slate-600">Normal Employees</div>
        </div>
      </div>

      {/* Users Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
        {users.map((u) => {
          const isSelf = u.id === currentUserId;
          return (
            <div
              key={u.id}
              className={`bg-white rounded-2xl border p-4 shadow-sm space-y-3 ${
                u.isActive ? 'border-slate-200/90' : 'border-rose-200 bg-rose-50/30 opacity-80'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-10 h-10 rounded-full bg-[#0B1B3D] text-white flex items-center justify-center text-xs font-bold shrink-0">
                    {u.avatar}
                  </div>
                  <div className="min-w-0">
                    <div className="font-bold text-slate-900 text-sm truncate">
                      {u.name} {isSelf && <span className="text-[10px] text-blue-600">(You)</span>}
                    </div>
                    <div className="text-xs text-slate-500 font-mono">
                      @{u.username} · pw: <span className="text-slate-700">{u.password}</span>
                    </div>
                  </div>
                </div>

                <span
                  className={`text-[10px] font-bold px-2 py-0.5 rounded-lg border shrink-0 flex items-center gap-1 ${
                    u.role === 'admin'
                      ? 'bg-blue-50 text-blue-700 border-blue-200'
                      : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                  }`}
                >
                  {u.role === 'admin' ? <Shield className="w-3 h-3" /> : <User className="w-3 h-3" />}
                  {u.role === 'admin' ? 'Admin' : 'Normal Employee'}
                </span>
              </div>

              {/* Controls */}
              <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100 flex-wrap">
                <select
                  value={u.role}
                  disabled={isSelf}
                  onChange={(e) => onUpdateUserRole(u.id, e.target.value as UserRole)}
                  className="text-xs font-semibold bg-slate-50 border border-slate-200 rounded-xl px-2.5 py-1.5 text-slate-700 disabled:opacity-50"
                >
                  <option value="employee">Normal Employee</option>
                  <option value="admin">Admin</option>
                </select>

                <div className="flex items-center gap-1.5">
                  <button
                    onClick={() => copyCredentials(u)}
                    className="flex items-center gap-1 text-[11px] font-semibold px-2.5 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 cursor-pointer"
                    title="Copy Username & Password"
                  >
                    {copiedId === u.id ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                    <span>{copiedId === u.id ? 'Copied' : 'Copy Login'}</span>
                  </button>

                  <button
                    onClick={() => {
                      setResetUserId(resetUserId === u.id ? null : u.id);
                      setNewPasswordInput('');
                    }}
                    className="p-1.5 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-600 cursor-pointer"
                    title="Reset Password"
                  >
                    <KeyRound className="w-3.5 h-3.5" />
                  </button>

                  {!isSelf && (
                    <button
                      onClick={() => onToggleUserActive(u.id)}
                      className={`p-1.5 rounded-xl cursor-pointer ${
                        u.isActive
                          ? 'bg-rose-50 hover:bg-rose-100 text-rose-600'
                          : 'bg-emerald-50 hover:bg-emerald-100 text-emerald-600'
                      }`}
                      title={u.isActive ? 'Deactivate User' : 'Activate User'}
                    >
                      <Power className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>

              {/* Inline Password Reset */}
              {resetUserId === u.id && (
                <div className="flex items-center gap-2 pt-1">
                  <input
                    type="text"
                    placeholder="New password…"
                    value={newPasswordInput}
                    onChange={(e) => setNewPasswordInput(e.target.value)}
                    className="flex-1 border border-slate-200 rounded-xl px-2.5 py-1.5 text-xs outline-none focus:border-blue-400"
                  />
                  <button
                    onClick={() => {
                      if (!newPasswordInput.trim()) return;
                      onResetPassword(u.id, newPasswordInput.trim());
                      setResetUserId(null);
                      setNewPasswordInput('');
                    }}
                    className="bg-[#0B1B3D] text-white text-xs font-bold px-3 py-1.5 rounded-xl cursor-pointer"
                  >
                    Save
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Create User Modal */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 px-4 pb-4">
          <form
            onSubmit={handleCreate}
            className="bg-white rounded-3xl p-5 w-full max-w-sm lg:max-w-md shadow-2xl space-y-3.5"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-slate-900 text-base">Create Employee / Admin Login</h3>
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="p-1.5 rounded-xl bg-slate-100 text-slate-500"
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

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="text-[11px] font-bold text-slate-600 block mb-1">Role</label>
                  <select
                    value={role}
                    onChange={(e) => setRole(e.target.value as UserRole)}
                    className="w-full border border-slate-200 rounded-xl px-2.5 py-2 text-xs font-semibold bg-white outline-none focus:border-blue-400"
                  >
                    <option value="employee">Normal Employee</option>
                    <option value="admin">Admin</option>
                  </select>
                </div>
                <div>
                  <label className="text-[11px] font-bold text-slate-600 block mb-1">Daily Call Target</label>
                  <input
                    type="number"
                    min={10}
                    max={500}
                    value={targetCalls}
                    onChange={(e) => setTargetCalls(Number(e.target.value))}
                    className="w-full border border-slate-200 rounded-xl px-3 py-2 text-xs font-semibold outline-none focus:border-blue-400"
                  />
                </div>
              </div>
            </div>

            <button
              type="submit"
              className="w-full bg-[#0B1B3D] hover:bg-[#142b5c] text-white font-bold py-3 rounded-2xl text-sm transition-all cursor-pointer"
            >
              Create Account
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
