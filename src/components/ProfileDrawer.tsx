'use client';

import React, { useEffect, useRef, useState } from 'react';
import {
  X,
  Camera,
  Phone,
  Mail,
  Briefcase,
  Target,
  Shield,
  Check,
  KeyRound,
  ChevronDown,
  Smartphone,
  LogOut,
  Clock,
  CheckCircle2,
} from 'lucide-react';
import { AttendanceRecord, CallLog, CRMUser, PresenceStatus } from '@/types/crm';
import { PRESENCE_BADGE } from '@/lib/presence';
import { filterCallsByDateRange } from '@/lib/dateFilter';

interface ProfileDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  currentUser: CRMUser;
  agentStatus: PresenceStatus;
  isOnline: boolean;
  calls: CallLog[];
  attendanceRecords: AttendanceRecord[];
  onChangeStatus: (status: PresenceStatus) => void;
  onUpdateProfile: (updates: {
    phone?: string;
    email?: string;
    designation?: string;
  }) => Promise<void> | void;
  onUploadPhoto: (file: File) => Promise<void> | void;
  onChangePassword: (newPassword: string) => Promise<void> | void;
  onOpenMobileGuide: () => void;
  onLogout: () => void;
}

export default function ProfileDrawer({
  isOpen,
  onClose,
  currentUser,
  agentStatus,
  isOnline,
  calls,
  attendanceRecords,
  onChangeStatus,
  onUpdateProfile,
  onUploadPhoto,
  onChangePassword,
  onOpenMobileGuide,
  onLogout,
}: ProfileDrawerProps) {
  const [phone, setPhone] = useState(currentUser.phone || '');
  const [email, setEmail] = useState(currentUser.email || '');
  const [designation, setDesignation] = useState(
    currentUser.designation ||
      (currentUser.role === 'admin' ? 'Admin Manager' : 'Relationship Manager')
  );
  const [emailError, setEmailError] = useState('');
  const [isSavingProfile, setIsSavingProfile] = useState(false);
  const [isUploadingPhoto, setIsUploadingPhoto] = useState(false);

  const [showPasswordBox, setShowPasswordBox] = useState(false);
  const [currentPwd, setCurrentPwd] = useState('');
  const [newPwd, setNewPwd] = useState('');
  const [confirmPwd, setConfirmPwd] = useState('');
  const [pwdError, setPwdError] = useState('');
  const [isSavingPwd, setIsSavingPwd] = useState(false);

  const photoInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setPhone(currentUser.phone || '');
    setEmail(currentUser.email || '');
    setDesignation(
      currentUser.designation ||
        (currentUser.role === 'admin' ? 'Admin Manager' : 'Relationship Manager')
    );
    setEmailError('');
    setShowPasswordBox(false);
    setCurrentPwd('');
    setNewPwd('');
    setConfirmPwd('');
    setPwdError('');
  }, [isOpen, currentUser]);

  if (!isOpen) return null;

  const effectiveStatus: PresenceStatus = isOnline ? agentStatus : 'offline';
  const statusMeta = PRESENCE_BADGE[effectiveStatus];

  // Compute today's quick snapshot for currentUser
  const todayCalls = filterCallsByDateRange(calls, 'today', '', '').filter(
    (c) =>
      c.agentId === currentUser.id ||
      c.agentName.toLowerCase() === currentUser.name.toLowerCase()
  );
  const connectedCount = todayCalls.filter(
    (c) =>
      c.callType !== 'missed' &&
      c.durationSeconds > 0 &&
      c.disposition !== 'rnr' &&
      c.disposition !== 'busy'
  ).length;
  const assessmentsCount = todayCalls.filter(
    (c) => c.disposition === 'site_visit_scheduled'
  ).length;
  const paidCount = todayCalls.filter((c) => c.disposition === 'closed_won').length;

  const now = new Date();
  const todayIso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(
    2,
    '0'
  )}-${String(now.getDate()).padStart(2, '0')}`;
  const todayAttendance = attendanceRecords.find(
    (r) => r.userId === currentUser.id && r.date === todayIso
  );

  const handlePhotoChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setIsUploadingPhoto(true);
    try {
      await onUploadPhoto(file);
    } finally {
      setIsUploadingPhoto(false);
    }
  };

  const handleSaveDetails = async () => {
    const trimmedEmail = email.trim();
    if (trimmedEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      setEmailError('Enter a valid email address');
      return;
    }
    setEmailError('');
    setIsSavingProfile(true);
    try {
      await onUpdateProfile({
        phone: phone.trim(),
        email: trimmedEmail,
        designation: designation.trim(),
      });
    } finally {
      setIsSavingProfile(false);
    }
  };

  const handleSavePassword = async () => {
    if (currentPwd !== currentUser.password) {
      setPwdError('Current password is incorrect.');
      return;
    }
    if (newPwd.trim().length < 4) {
      setPwdError('New password must be at least 4 characters.');
      return;
    }
    if (newPwd !== confirmPwd) {
      setPwdError('Passwords do not match.');
      return;
    }
    setPwdError('');
    setIsSavingPwd(true);
    try {
      await onChangePassword(newPwd.trim());
      setShowPasswordBox(false);
      setCurrentPwd('');
      setNewPwd('');
      setConfirmPwd('');
    } finally {
      setIsSavingPwd(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-slate-950/60 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md h-full bg-slate-50 shadow-2xl border-l border-slate-200 flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Navy Profile Header */}
        <div className="bg-gradient-to-r from-[#0B1B3D] to-[#13295B] px-5 py-4 text-white shrink-0 border-b border-blue-900/40">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3.5 min-w-0">
              <div className="relative shrink-0">
                <input
                  ref={photoInputRef}
                  type="file"
                  accept="image/*"
                  onChange={handlePhotoChange}
                  className="hidden"
                />
                {currentUser.photoUrl ? (
                  <img
                    src={currentUser.photoUrl}
                    alt={currentUser.name}
                    className="w-16 h-16 rounded-2xl object-cover border-2 border-white/25 shadow-md"
                  />
                ) : (
                  <div className="w-16 h-16 rounded-2xl bg-blue-600 border-2 border-white/25 flex items-center justify-center text-xl font-extrabold text-white shadow-md">
                    {currentUser.avatar}
                  </div>
                )}
                <button
                  type="button"
                  disabled={isUploadingPhoto}
                  onClick={() => photoInputRef.current?.click()}
                  title="Upload Profile Photo"
                  className="absolute -bottom-1.5 -right-1.5 w-7 h-7 rounded-full bg-white text-[#0B1B3D] hover:bg-blue-50 shadow-md flex items-center justify-center border border-slate-200 cursor-pointer disabled:opacity-60"
                >
                  <Camera className="w-3.5 h-3.5" />
                </button>
              </div>

              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <h2 className="font-extrabold text-base leading-tight truncate">
                    {currentUser.name}
                  </h2>
                  <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-white/15 border border-white/15 text-blue-100">
                    <Shield className="w-2.5 h-2.5" />
                    {currentUser.role}
                  </span>
                </div>
                <div className="text-xs text-blue-200 font-medium mt-0.5 truncate">
                  {designation || (currentUser.role === 'admin' ? 'Admin Manager' : 'Relationship Manager')}
                </div>
                <div className="flex items-center gap-2 mt-1.5">
                  <span className="text-[11px] font-mono text-blue-300">
                    @{currentUser.username}
                  </span>
                  <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-white/10 text-white">
                    <span className={`w-1.5 h-1.5 rounded-full ${statusMeta.dotClass}`} />
                    {statusMeta.label}
                  </span>
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close Profile"
              className="p-2 rounded-xl bg-white/10 hover:bg-white/20 text-blue-100 transition-colors cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          {isUploadingPhoto && (
            <p className="text-[11px] text-blue-200 font-semibold mt-2">
              Uploading profile photo…
            </p>
          )}
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto no-scrollbar p-4 space-y-3.5">
          {/* Live Status Switcher */}
          <div className="bg-white rounded-2xl border border-slate-200/80 p-3.5 shadow-2xs space-y-2">
            <div className="flex items-center justify-between">
              <p className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                Live Availability Status
              </p>
              <span className={`text-[11px] font-bold ${statusMeta.textClass}`}>
                {statusMeta.label}
              </span>
            </div>
            <div className="grid grid-cols-4 gap-1.5">
              {(['online', 'calling', 'idle', 'offline'] as PresenceStatus[]).map((st) => {
                const cfg = PRESENCE_BADGE[st];
                const active = effectiveStatus === st;
                return (
                  <button
                    key={st}
                    type="button"
                    onClick={() => onChangeStatus(st)}
                    className={`flex items-center justify-center gap-1.5 py-2 px-1.5 rounded-xl text-[11px] font-bold border transition-all cursor-pointer ${
                      active
                        ? 'bg-[#0B1B3D] text-white border-[#0B1B3D] shadow-2xs'
                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    <span className={`w-2 h-2 rounded-full shrink-0 ${cfg.dotClass}`} />
                    <span>{cfg.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Profile Details Form */}
          <div className="bg-white rounded-2xl border border-slate-200/80 p-3.5 shadow-2xs space-y-3">
            <div className="flex items-center justify-between">
              <p className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                Profile Information
              </p>
              <span className="inline-flex items-center gap-1 text-[10px] font-bold text-slate-500 bg-slate-100 px-2 py-0.5 rounded-full">
                <Target className="w-3 h-3 text-blue-600" />
                Target: {currentUser.targetCalls}/day
              </span>
            </div>

            <div className="space-y-2.5 text-xs">
              <div>
                <label className="text-[11px] font-semibold text-slate-600 flex items-center gap-1 mb-1">
                  <Briefcase className="w-3 h-3 text-slate-400" />
                  Designation
                </label>
                <input
                  type="text"
                  value={designation}
                  onChange={(e) => setDesignation(e.target.value)}
                  placeholder="e.g. Senior Relationship Manager"
                  className="w-full border border-slate-200 rounded-xl px-3 py-2 text-xs text-slate-900 bg-slate-50/70 focus:bg-white outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                />
              </div>

              <div>
                <label className="text-[11px] font-semibold text-slate-600 flex items-center gap-1 mb-1">
                  <Phone className="w-3 h-3 text-slate-400" />
                  Phone Number
                </label>
                <input
                  type="tel"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="e.g. +91 98765 43210"
                  className="w-full border border-slate-200 rounded-xl px-3 py-2 text-xs font-mono text-slate-900 bg-slate-50/70 focus:bg-white outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                />
              </div>

              <div>
                <label className="text-[11px] font-semibold text-slate-600 flex items-center gap-1 mb-1">
                  <Mail className="w-3 h-3 text-slate-400" />
                  Email Address
                </label>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    if (emailError) setEmailError('');
                  }}
                  placeholder="e.g. rahul@hoas.in"
                  className={`w-full border rounded-xl px-3 py-2 text-xs text-slate-900 bg-slate-50/70 focus:bg-white outline-none ${
                    emailError
                      ? 'border-rose-400 bg-rose-50/30'
                      : 'border-slate-200 focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500'
                  }`}
                />
                {emailError && (
                  <p className="text-[11px] font-semibold text-rose-500 mt-1">{emailError}</p>
                )}
              </div>
            </div>

            <button
              type="button"
              disabled={isSavingProfile}
              onClick={handleSaveDetails}
              className="w-full bg-[#0B1B3D] hover:bg-[#142b5c] disabled:opacity-60 text-white font-bold py-2.5 rounded-xl text-xs flex items-center justify-center gap-1.5 shadow-2xs transition-colors cursor-pointer"
            >
              <Check className="w-3.5 h-3.5 text-emerald-400" />
              {isSavingProfile ? 'Saving Profile…' : 'Save Profile Changes'}
            </button>
          </div>

          {/* Today's Performance & Attendance */}
          <div className="bg-white rounded-2xl border border-slate-200/80 p-3.5 shadow-2xs space-y-2.5">
            <p className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">
              Today&apos;s Activity Snapshot
            </p>
            <div className="grid grid-cols-2 gap-2">
              <div className="bg-slate-50 border border-slate-100 rounded-xl p-2.5">
                <div className="text-[10px] font-semibold text-slate-500">Calls Today</div>
                <div className="text-base font-extrabold text-slate-900 tabular-nums mt-0.5">
                  {todayCalls.length}{' '}
                  <span className="text-[11px] font-semibold text-slate-400">
                    / {currentUser.targetCalls}
                  </span>
                </div>
              </div>
              <div className="bg-slate-50 border border-slate-100 rounded-xl p-2.5">
                <div className="text-[10px] font-semibold text-slate-500">Connected</div>
                <div className="text-base font-extrabold text-emerald-700 tabular-nums mt-0.5">
                  {connectedCount}
                </div>
              </div>
              <div className="bg-slate-50 border border-slate-100 rounded-xl p-2.5">
                <div className="text-[10px] font-semibold text-slate-500">Assessments</div>
                <div className="text-base font-extrabold text-purple-700 tabular-nums mt-0.5">
                  {assessmentsCount}
                </div>
              </div>
              <div className="bg-slate-50 border border-slate-100 rounded-xl p-2.5">
                <div className="text-[10px] font-semibold text-slate-500">₹9,999 Paid</div>
                <div className="text-base font-extrabold text-teal-700 tabular-nums mt-0.5">
                  {paidCount}
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 bg-blue-50/70 border border-blue-100 rounded-xl px-3 py-2 text-[11px]">
              <span className="inline-flex items-center gap-1.5 font-semibold text-blue-800">
                <Clock className="w-3.5 h-3.5 text-blue-600" />
                Today&apos;s Attendance
              </span>
              {todayAttendance ? (
                <span className="inline-flex items-center gap-1 font-bold text-emerald-700">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  {new Date(todayAttendance.checkInTime).toLocaleTimeString('en-IN', {
                    hour: '2-digit',
                    minute: '2-digit',
                    hour12: true,
                  })}{' '}
                  ({todayAttendance.isLate ? 'Late' : 'On Time'})
                </span>
              ) : (
                <span className="font-semibold text-slate-500">Not checked in yet</span>
              )}
            </div>
          </div>

          {/* Change Password */}
          <div className="bg-white rounded-2xl border border-slate-200/80 p-3.5 shadow-2xs">
            <button
              type="button"
              onClick={() => setShowPasswordBox(!showPasswordBox)}
              className="w-full flex items-center justify-between text-xs font-bold text-slate-700 cursor-pointer"
            >
              <span className="flex items-center gap-1.5">
                <KeyRound className="w-3.5 h-3.5 text-amber-600" />
                Change Account Password
              </span>
              <ChevronDown
                className={`w-4 h-4 text-slate-400 transition-transform ${
                  showPasswordBox ? 'rotate-180' : ''
                }`}
              />
            </button>

            {showPasswordBox && (
              <div className="mt-3 pt-3 border-t border-slate-100 space-y-2 text-xs">
                <input
                  type="password"
                  value={currentPwd}
                  onChange={(e) => setCurrentPwd(e.target.value)}
                  placeholder="Current password"
                  className="w-full border border-slate-200 rounded-xl px-3 py-2 text-xs outline-none focus:border-blue-500"
                />
                <input
                  type="password"
                  value={newPwd}
                  onChange={(e) => setNewPwd(e.target.value)}
                  placeholder="New password (min 4 chars)"
                  className="w-full border border-slate-200 rounded-xl px-3 py-2 text-xs outline-none focus:border-blue-500"
                />
                <input
                  type="password"
                  value={confirmPwd}
                  onChange={(e) => setConfirmPwd(e.target.value)}
                  placeholder="Confirm new password"
                  className="w-full border border-slate-200 rounded-xl px-3 py-2 text-xs outline-none focus:border-blue-500"
                />
                {pwdError && (
                  <p className="text-[11px] font-semibold text-rose-500">{pwdError}</p>
                )}
                <button
                  type="button"
                  disabled={isSavingPwd}
                  onClick={handleSavePassword}
                  className="w-full bg-amber-600 hover:bg-amber-500 disabled:opacity-60 text-white font-bold py-2 rounded-xl text-xs cursor-pointer"
                >
                  {isSavingPwd ? 'Updating…' : 'Update Password'}
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Sticky Footer */}
        <div className="px-4 py-3 bg-white border-t border-slate-200/80 shrink-0 flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              onClose();
              onOpenMobileGuide();
            }}
            className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 text-xs font-bold transition-colors cursor-pointer"
          >
            <Smartphone className="w-3.5 h-3.5 text-blue-600" />
            Android App
          </button>
          <button
            type="button"
            onClick={() => {
              onClose();
              onLogout();
            }}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 text-xs font-bold transition-colors cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            Logout
          </button>
        </div>
      </div>
    </div>
  );
}
