'use client';

import React, { useEffect, useState } from 'react';
import { BRAND, INDUSTRY_UI } from '@/lib/tenantConfig';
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
  LogOut,
  Clock,
  CheckCircle2,
  Bell,
  BellOff,
  Smartphone,
} from 'lucide-react';
import { AttendanceRecord, CallLog, CRMUser, PresenceStatus } from '@/types/crm';
import { PRESENCE_BADGE } from '@/lib/presence';
import { isSuperAdminUser } from '@/lib/permissions';
import { filterCallsByDateRange, toIstIsoDate } from '@/lib/dateFilter';
import {
  getWebPushStatus,
  subscribeToWebPush,
  unsubscribeFromWebPush,
  WebPushStatus,
} from '@/lib/pushClient';

interface UploadPhotoResult {
  ok: boolean;
  error?: string;
}

/**
 * Downscales oversized camera photos or logos to <= 512px cleanly so uploads stay fast and under serverless size limits.
 */
async function prepareAvatarFile(file: File): Promise<File> {
  if (typeof window === 'undefined' || !file.type.startsWith('image/') || file.type === 'image/svg+xml') {
    return file;
  }
  if (file.size <= 300_000) {
    return file;
  }

  return new Promise((resolve) => {
    let settled = false;
    const objectUrl = URL.createObjectURL(file);
    const done = (out: File) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      URL.revokeObjectURL(objectUrl);
      resolve(out);
    };
    const timer = window.setTimeout(() => done(file), 5000);
    const img = new Image();
    img.onload = () => {
      try {
        const maxDim = 512;
        const scale = Math.min(1, maxDim / Math.max(img.width || maxDim, img.height || maxDim));
        const width = Math.max(1, Math.round(img.width * scale));
        const height = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          done(file);
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        const preferPng = file.type === 'image/png' || file.type === 'image/webp';
        canvas.toBlob(
          (pngOrJpgBlob) => {
            if (pngOrJpgBlob && pngOrJpgBlob.size <= 700_000) {
              done(
                new File([pngOrJpgBlob], file.name.replace(/\.[^.]+$/, preferPng ? '.png' : '.jpg'), {
                  type: preferPng ? 'image/png' : 'image/jpeg',
                })
              );
              return;
            }
            // Fallback to JPEG compression if PNG exceeded 700KB
            canvas.toBlob(
              (jpgBlob) => {
                if (jpgBlob) {
                  done(
                    new File([jpgBlob], file.name.replace(/\.[^.]+$/, '.jpg'), {
                      type: 'image/jpeg',
                    })
                  );
                } else {
                  done(file);
                }
              },
              'image/jpeg',
              0.84
            );
          },
          preferPng ? 'image/png' : 'image/jpeg',
          0.86
        );
      } catch {
        done(file);
      }
    };
    img.onerror = () => done(file);
    img.src = objectUrl;
  });
}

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
    workSimSlot?: 0 | 1 | 2;
    email?: string;
    designation?: string;
  }) => Promise<void> | void;
  onUploadPhoto: (file: File) => Promise<UploadPhotoResult | void> | UploadPhotoResult | void;
  onChangePassword: (
    newPassword: string,
    currentPassword?: string
  ) => Promise<{ ok: boolean; error?: string } | void> | { ok: boolean; error?: string } | void;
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
  const [photoFeedback, setPhotoFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);
  const [failedPhotoUrl, setFailedPhotoUrl] = useState<string | null>(null);

  const [showPasswordBox, setShowPasswordBox] = useState(false);
  const [currentPwd, setCurrentPwd] = useState('');
  const [newPwd, setNewPwd] = useState('');
  const [confirmPwd, setConfirmPwd] = useState('');
  const [pwdError, setPwdError] = useState('');
  const [isSavingPwd, setIsSavingPwd] = useState(false);

  const [pushStatus, setPushStatus] = useState<WebPushStatus>('disabled');
  const [isUpdatingPush, setIsUpdatingPush] = useState(false);
  const [pushMsg, setPushMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setPhone(currentUser.phone || '');
    setEmail(currentUser.email || '');
    setDesignation(
      currentUser.designation ||
      (currentUser.role === 'admin' ? 'Admin Manager' : 'Relationship Manager')
    );
    setEmailError('');
    setPhotoFeedback(null);
    setFailedPhotoUrl(null);
    setPushMsg(null);
    getWebPushStatus().then(setPushStatus).catch(() => { });
    setShowPasswordBox(false);
    setCurrentPwd('');
    setNewPwd('');
    setConfirmPwd('');
    setPwdError('');
    // Only reset drawer inputs when opened or switched user, not on background sync ticks
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, currentUser.id]);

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

  const todayIso = toIstIsoDate(new Date());
  const todayAttendance = attendanceRecords.find(
    (r) => r.userId === currentUser.id && r.date === todayIso
  );

  const handlePhotoChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const input = e.currentTarget;
    const rawFile = input.files?.[0];
    if (!rawFile) return;
    setPhotoFeedback(null);
    setIsUploadingPhoto(true);
    try {
      const readyFile = await prepareAvatarFile(rawFile);
      const result = await onUploadPhoto(readyFile);
      if (result && !result.ok) {
        setPhotoFeedback({
          type: 'error',
          text: result.error || 'Could not upload photo. Try a smaller image.',
        });
      } else {
        setFailedPhotoUrl(null);
        setPhotoFeedback({ type: 'success', text: 'Profile photo updated.' });
      }
    } catch {
      setPhotoFeedback({ type: 'error', text: 'Could not upload photo.' });
    } finally {
      input.value = '';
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
        ...(currentUser.role === 'admin' ? { phone: phone.trim() } : {}),
        email: trimmedEmail,
        designation: designation.trim(),
      });
    } finally {
      setIsSavingProfile(false);
    }
  };

  const handleSavePassword = async () => {
    if (!currentPwd.trim()) {
      setPwdError('Enter your current password.');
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
      const res = await onChangePassword(newPwd.trim(), currentPwd);
      if (res && !res.ok) {
        setPwdError(res.error || 'Could not update password.');
        return;
      }
      setShowPasswordBox(false);
      setCurrentPwd('');
      setNewPwd('');
      setConfirmPwd('');
    } finally {
      setIsSavingPwd(false);
    }
  };

  const androidBridge =
    typeof window !== 'undefined'
      ? (window as unknown as {
        HoasAndroidBridge?: {
          getAppVersion?: () => string;
          hasNotificationPermission?: () => boolean;
          openNotificationSettings?: () => void;
          syncCallsNow?: () => void;
          showTestReminder?: () => void;
          getDeviceSimInfo?: () => string;
          openAppSettings?: () => void;
          openAllFilesSettings?: () => void;
          requestIgnoreBatteryOptimizations?: () => void;
        };
      }).HoasAndroidBridge
      : undefined;
  const androidVersion = androidBridge?.getAppVersion?.();
  const androidHasNotifyPerm =
    pushStatus === 'android_app'
      ? androidBridge?.hasNotificationPermission
        ? androidBridge.hasNotificationPermission()
        : true
      : true;
  const androidNeedsUpdate =
    pushStatus === 'android_app' &&
    (!androidVersion || typeof androidBridge?.requestIgnoreBatteryOptimizations !== 'function');

  interface DeviceSimEntry {
    slot: 1 | 2;
    label: string;
    number?: string;
  }
  let detectedSims: DeviceSimEntry[] = [];
  let autoMatchedSimSlot: 1 | 2 | null = null;
  let androidHasPhonePerm = true;
  let androidHasAudioPerm = true;
  let androidHasAllFiles = true;
  let androidBatteryUnrestricted = true;
  let androidBgSyncRunning = true;
  let androidLastSyncDiag = '';
  if (pushStatus === 'android_app' && androidBridge?.getDeviceSimInfo) {
    try {
      const parsed = JSON.parse(androidBridge.getDeviceSimInfo()) as {
        sims?: DeviceSimEntry[];
        matchedSlot?: number | null;
        hasPhonePermission?: boolean;
        hasAudioPermission?: boolean;
        hasAllFilesAccess?: boolean;
        batteryUnrestricted?: boolean;
        bgSyncRunning?: boolean;
        lastSyncDiagnostic?: string;
      };
      if (Array.isArray(parsed.sims)) detectedSims = parsed.sims;
      if (parsed.matchedSlot === 1 || parsed.matchedSlot === 2) {
        autoMatchedSimSlot = parsed.matchedSlot;
      }
      if (parsed.hasPhonePermission === false) androidHasPhonePerm = false;
      if (parsed.hasAudioPermission === false) androidHasAudioPerm = false;
      if (parsed.hasAllFilesAccess === false) androidHasAllFiles = false;
      if (parsed.batteryUnrestricted === false) androidBatteryUnrestricted = false;
      if (parsed.bgSyncRunning === false) androidBgSyncRunning = false;
      if (typeof parsed.lastSyncDiagnostic === 'string') {
        androidLastSyncDiag = parsed.lastSyncDiagnostic;
      }
    } catch {
      // Ignore bridge JSON error
    }
  }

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
        <div className="bg-gradient-to-r from-[#0B1B3D] to-[#163168] px-5 py-4 text-white shrink-0 border-b border-blue-900/40">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3.5 min-w-0">
              <div
                className={`relative w-16 h-16 shrink-0 group ${isUploadingPhoto ? 'opacity-70 pointer-events-none' : ''
                  }`}
              >
                {currentUser.photoUrl && failedPhotoUrl !== currentUser.photoUrl ? (
                  <img
                    src={currentUser.photoUrl}
                    alt={currentUser.name}
                    onError={() => setFailedPhotoUrl(currentUser.photoUrl || null)}
                    className="w-16 h-16 rounded-2xl object-cover border-2 border-white/25 bg-white shadow-md group-hover:opacity-90 transition-opacity"
                  />
                ) : (
                  <div className="w-16 h-16 rounded-2xl bg-blue-600 border-2 border-white/25 flex items-center justify-center text-xl font-extrabold text-white shadow-md group-hover:bg-blue-500 transition-colors">
                    {currentUser.avatar}
                  </div>
                )}
                <span className="absolute -bottom-1.5 -right-1.5 w-7 h-7 rounded-full bg-white text-[#0B1B3D] group-hover:bg-blue-50 shadow-md flex items-center justify-center border border-slate-200 pointer-events-none">
                  <Camera className="w-3.5 h-3.5" />
                </span>
                <input
                  type="file"
                  accept="image/*"
                  disabled={isUploadingPhoto}
                  onChange={handlePhotoChange}
                  aria-label="Upload Profile Photo"
                  className="absolute inset-0 w-full h-full opacity-0 cursor-pointer z-10 disabled:pointer-events-none"
                />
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
                <div className="flex items-center gap-2 mt-1.5 flex-wrap">
                  <span className="text-[11px] font-mono text-blue-300">
                    @{currentUser.username}
                  </span>
                  <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-white/10 text-white">
                    <span className={`w-1.5 h-1.5 rounded-full ${statusMeta.dotClass}`} />
                    {statusMeta.label}
                  </span>
                  <span
                    className={`relative overflow-hidden inline-flex items-center gap-1 text-[10px] font-bold px-2.5 py-0.5 rounded-full bg-white/15 hover:bg-white/25 text-white border border-white/20 cursor-pointer transition-colors ${isUploadingPhoto ? 'opacity-60 pointer-events-none' : ''
                      }`}
                  >
                    <Camera className="w-2.5 h-2.5 pointer-events-none" />
                    <span className="pointer-events-none">
                      {currentUser.photoUrl ? 'Change Photo' : 'Add Photo'}
                    </span>
                    <input
                      type="file"
                      accept="image/*"
                      disabled={isUploadingPhoto}
                      onChange={handlePhotoChange}
                      aria-label="Change Profile Photo"
                      className="absolute inset-0 w-full h-full opacity-0 cursor-pointer z-10 disabled:pointer-events-none"
                    />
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
              Compressing &amp; uploading profile photo…
            </p>
          )}
          {!isUploadingPhoto && photoFeedback && (
            <p
              className={`text-[11px] font-semibold mt-2 ${photoFeedback.type === 'error' ? 'text-rose-300' : 'text-emerald-300'
                }`}
            >
              {photoFeedback.text}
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
            <div className="grid grid-cols-3 gap-1.5">
              {(['online', 'calling', 'offline'] as PresenceStatus[]).map((st) => {
                const cfg = PRESENCE_BADGE[st];
                const active = effectiveStatus === st;
                return (
                  <button
                    key={st}
                    type="button"
                    onClick={() => onChangeStatus(st)}
                    className={`flex items-center justify-center gap-1.5 py-2 px-1.5 rounded-xl text-[11px] font-bold border transition-all cursor-pointer ${active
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
                {currentUser.targetCalls > 0 ? `Target: ${currentUser.targetCalls}/day` : 'Target: 0 (No target)'}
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
                <label className="text-[11px] font-semibold text-slate-600 flex items-center justify-between gap-1 mb-1">
                  <span className="inline-flex items-center gap-1">
                    <Phone className="w-3 h-3 text-slate-400" />
                    Company SIM Number
                  </span>
                  {currentUser.role !== 'admin' && (
                    <span className="text-[10px] font-medium text-slate-400">Admin managed</span>
                  )}
                </label>
                <input
                  type="tel"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  disabled={currentUser.role !== 'admin'}
                  placeholder={currentUser.role === 'admin' ? 'e.g. +91 98765 43210' : 'Set by Admin'}
                  className="w-full border border-slate-200 rounded-xl px-3 py-2 text-xs font-mono text-slate-900 bg-slate-50/70 focus:bg-white outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 disabled:opacity-70 disabled:cursor-not-allowed"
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
                  className={`w-full border rounded-xl px-3 py-2 text-xs text-slate-900 bg-slate-50/70 focus:bg-white outline-none ${emailError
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
              className="w-full bg-[#0B1B3D] hover:bg-[#163168] disabled:opacity-60 text-white font-bold py-2.5 rounded-xl text-xs flex items-center justify-center gap-1.5 shadow-2xs transition-colors cursor-pointer"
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
                <div className="text-[10px] font-semibold text-slate-500">Calls Today (Dialed)</div>
                <div className="text-base font-extrabold text-slate-900 tabular-nums mt-0.5">
                  {todayCalls.length}
                </div>
              </div>
              <div className="bg-slate-50 border border-slate-100 rounded-xl p-2.5">
                <div className="text-[10px] font-semibold text-slate-500">Connected</div>
                <div className="text-base font-extrabold text-emerald-700 tabular-nums mt-0.5">
                  {connectedCount}{' '}
                  <span className="text-[11px] font-semibold text-slate-400">
                    {currentUser.targetCalls > 0 ? `/ ${currentUser.targetCalls}` : '/ 0'}
                  </span>
                </div>
              </div>
              <div className="bg-slate-50 border border-slate-100 rounded-xl p-2.5">
                <div className="text-[10px] font-semibold text-slate-500">{INDUSTRY_UI.visitPlural}</div>
                <div className="text-base font-extrabold text-violet-700 tabular-nums mt-0.5">
                  {assessmentsCount}
                </div>
              </div>
              <div className="bg-slate-50 border border-slate-100 rounded-xl p-2.5">
                <div className="text-[10px] font-semibold text-slate-500">Paid</div>
                <div className="text-base font-extrabold text-emerald-700 tabular-nums mt-0.5">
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

          {/* Company SIM Privacy Lock Card */}
          <div className="bg-white rounded-2xl border border-slate-200/80 p-3.5 shadow-2xs space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                <Smartphone className="w-3.5 h-3.5 text-emerald-600" />
                Company SIM Privacy Filter
              </span>
              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full border bg-emerald-50 text-emerald-700 border-emerald-200">
                {autoMatchedSimSlot
                  ? `Auto: SIM ${autoMatchedSimSlot}`
                  : currentUser.workSimSlot === 1
                    ? 'SIM 1 Only'
                    : currentUser.workSimSlot === 2
                      ? 'SIM 2 Only'
                      : currentUser.phone
                        ? 'Auto by Number'
                        : 'Default'}
              </span>
            </div>
            <p className="text-[11px] text-slate-500 leading-snug">
              Only calls and recordings from your assigned{' '}
              <strong className="text-slate-700">{currentUser.phone || 'Company SIM'}</strong>{' '}
              sync to CRM. Personal SIM calls stay private.
            </p>
            {pushStatus === 'android_app' && (!androidHasPhonePerm || !androidHasAudioPerm || !androidHasAllFiles) && (
              <div className="rounded-xl bg-amber-50 border border-amber-200 px-3 py-2 flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-amber-900">
                  {!androidHasPhonePerm
                    ? 'Missing Phone / SIM permission'
                    : !androidHasAudioPerm
                      ? 'Missing Music & Audio recording permission'
                      : 'Enable All Files Access to read Vivo/OEM recording folders'}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    if ((!androidHasPhonePerm || !androidHasAudioPerm) && androidBridge?.openAppSettings) {
                      androidBridge.openAppSettings();
                    } else if (androidBridge?.openAllFilesSettings) {
                      androidBridge.openAllFilesSettings();
                    }
                  }}
                  className="px-2.5 py-1 rounded-lg bg-amber-600 text-white text-[10px] font-bold hover:bg-amber-700 cursor-pointer shrink-0"
                >
                  Allow Now
                </button>
              </div>
            )}
            {pushStatus === 'android_app' && (
              isSuperAdminUser(currentUser) ? (
                <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 flex items-center justify-between gap-2 text-[11px] font-semibold text-slate-600">
                  <span>Super Admin · Phone call &amp; recording sync disabled</span>
                </div>
              ) : (
                <div
                  className={`rounded-xl border px-3 py-2 flex items-center justify-between gap-2 ${androidBatteryUnrestricted && androidBgSyncRunning
                    ? 'bg-emerald-50/70 border-emerald-200'
                    : 'bg-amber-50 border-amber-200'
                    }`}
                >
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-800">
                    <span
                      className={`w-2 h-2 rounded-full shrink-0 ${androidBatteryUnrestricted && androidBgSyncRunning
                        ? 'bg-emerald-500'
                        : 'bg-amber-500'
                        }`}
                    />
                    {androidBatteryUnrestricted && androidBgSyncRunning
                      ? '24/7 Background Sync Active'
                      : !androidBatteryUnrestricted
                        ? 'Battery saver may pause closed sync'
                        : 'Background sync paused — reopen or allow battery'}
                  </span>
                  {!androidBatteryUnrestricted && androidBridge?.requestIgnoreBatteryOptimizations ? (
                    <button
                      type="button"
                      onClick={() => androidBridge.requestIgnoreBatteryOptimizations?.()}
                      className="px-2.5 py-1 rounded-lg bg-amber-600 text-white text-[10px] font-bold hover:bg-amber-700 cursor-pointer shrink-0"
                    >
                      Allow 24/7
                    </button>
                  ) : androidBridge?.syncCallsNow ? (
                    <button
                      type="button"
                      onClick={() => androidBridge.syncCallsNow?.()}
                      className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white text-[10px] font-bold hover:bg-emerald-700 cursor-pointer shrink-0"
                    >
                      Sync Now
                    </button>
                  ) : null}
                </div>
              )
            )}
            {pushStatus === 'android_app' && (androidLastSyncDiag || detectedSims.length > 0) && (
              <div className="text-[10px] text-slate-500 px-1 flex flex-wrap items-center justify-between gap-1">
                <span>
                  SIMs detected: <strong>{detectedSims.length}</strong>
                  {detectedSims.map((s) => ` · SIM ${s.slot} (${s.label})`).join('')}
                </span>
                {androidLastSyncDiag && (
                  <span className="font-mono text-slate-600">{androidLastSyncDiag}</span>
                )}
              </div>
            )}
            {pushStatus === 'android_app' && detectedSims.length > 1 && !autoMatchedSimSlot && (
              <div className="space-y-1.5 pt-1 border-t border-slate-100">
                <p className="text-[11px] font-semibold text-amber-800">
                  Select which SIM holds your Company Number:
                </p>
                <div className="grid grid-cols-2 gap-1.5">
                  {detectedSims.map((sim) => {
                    const active = currentUser.workSimSlot === sim.slot;
                    return (
                      <button
                        key={sim.slot}
                        type="button"
                        onClick={() => onUpdateProfile({ workSimSlot: sim.slot })}
                        className={`px-2.5 py-2 rounded-xl border text-left text-[11px] font-bold transition-all cursor-pointer ${active
                          ? 'bg-[#0B1B3D] text-white border-[#0B1B3D]'
                          : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                          }`}
                      >
                        <div>SIM {sim.slot} · {sim.label}</div>
                        {sim.number && (
                          <div className={`text-[10px] font-mono ${active ? 'text-blue-200' : 'text-slate-500'}`}>
                            {sim.number}
                          </div>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* Phone Alerts & Follow-up Notifications (Admin Only) */}
          {currentUser.role === 'admin' && (
            <div className="bg-white rounded-2xl border border-slate-200/80 p-3.5 shadow-2xs space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                  {pushStatus === 'denied' || pushStatus === 'unsupported' ? (
                    <BellOff className="w-3.5 h-3.5 text-slate-400" />
                  ) : (
                    <Bell className="w-3.5 h-3.5 text-blue-600" />
                  )}
                  Phone Notifications
                </span>
                <span
                  className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${pushStatus === 'android_app'
                    ? androidNeedsUpdate
                      ? 'bg-amber-50 text-amber-700 border-amber-200'
                      : !androidHasNotifyPerm
                        ? 'bg-rose-50 text-rose-700 border-rose-200'
                        : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                    : pushStatus === 'enabled'
                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                      : pushStatus === 'denied'
                        ? 'bg-rose-50 text-rose-700 border-rose-200'
                        : 'bg-slate-100 text-slate-600 border-slate-200'
                    }`}
                >
                  {pushStatus === 'android_app'
                    ? androidNeedsUpdate
                      ? 'Update APK to v1.8.0'
                      : !androidHasNotifyPerm
                        ? 'OS Alerts Off'
                        : `Android v${androidVersion} Active`
                    : pushStatus === 'enabled'
                      ? 'Active'
                      : pushStatus === 'denied'
                        ? 'Blocked'
                        : pushStatus === 'unsupported'
                          ? 'Not Supported'
                          : 'Off'}
                </span>
              </div>

              <p className="text-[11px] text-slate-500 leading-relaxed">
                {pushStatus === 'android_app'
                  ? androidNeedsUpdate
                    ? 'This phone is running an older APK without 24/7 background call sync & battery exemption. Install the latest v1.8.0 APK.'
                    : !androidHasNotifyPerm
                      ? 'Android notification permission is currently OFF on this phone. Tap Allow Notifications below so call sync, follow-up & invoice alerts appear.'
                      : 'Native follow-up alarms, invoice alerts, and automatic multi-call catch-up sync are active on this Android device.'
                  : pushStatus === 'denied'
                    ? 'Notifications are blocked in browser site settings. Allow notifications for this site in Chrome settings, then refresh.'
                    : pushStatus === 'unsupported'
                      ? 'This browser does not support Web Push notifications. On iPhone, tap Share → Add to Home Screen first.'
                      : 'Get mobile phone alerts for due/missed follow-ups & invoice updates even when Chrome is closed.'}
              </p>

              <div className="flex items-center gap-2 flex-wrap">
                {pushStatus === 'android_app' && androidNeedsUpdate && (
                  <a
                    href={BRAND.apkDownloadUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex-1 text-center py-2 px-3 rounded-xl text-xs font-bold bg-amber-600 hover:bg-amber-500 text-white transition-colors"
                  >
                    Download Latest APK (v1.8.0)
                  </a>
                )}
                {pushStatus === 'android_app' && !androidHasNotifyPerm && (
                  <button
                    type="button"
                    onClick={() => androidBridge?.openNotificationSettings?.()}
                    className="flex-1 py-2 px-3 rounded-xl text-xs font-bold bg-rose-600 hover:bg-rose-500 text-white transition-colors cursor-pointer"
                  >
                    Allow Notifications in Settings
                  </button>
                )}
                {pushStatus === 'android_app' && androidBridge?.syncCallsNow && (
                  <button
                    type="button"
                    onClick={() => {
                      androidBridge.syncCallsNow?.();
                      setPushMsg({ type: 'success', text: 'Scanning recent phone calls to sync missed items…' });
                    }}
                    className="py-2 px-3 rounded-xl text-xs font-bold bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200 transition-colors cursor-pointer"
                  >
                    Sync Phone Calls Now
                  </button>
                )}
                {pushStatus !== 'android_app' && pushStatus !== 'unsupported' && (
                  <button
                    type="button"
                    disabled={isUpdatingPush || pushStatus === 'denied'}
                    onClick={async () => {
                      setIsUpdatingPush(true);
                      setPushMsg(null);
                      try {
                        if (pushStatus === 'enabled') {
                          const res = await unsubscribeFromWebPush();
                          setPushStatus(res.status);
                          setPushMsg({ type: 'success', text: 'Phone alerts paused for this device.' });
                        } else {
                          const res = await subscribeToWebPush(currentUser);
                          setPushStatus(res.status);
                          if (res.ok) {
                            setPushMsg({ type: 'success', text: 'Phone alerts enabled on this device!' });
                          } else if (res.error) {
                            setPushMsg({ type: 'error', text: res.error });
                          }
                        }
                      } finally {
                        setIsUpdatingPush(false);
                      }
                    }}
                    className={`flex-1 py-2 px-3 rounded-xl text-xs font-bold border transition-colors cursor-pointer disabled:opacity-50 ${pushStatus === 'enabled'
                      ? 'bg-slate-100 hover:bg-slate-200 text-slate-700 border-slate-200'
                      : 'bg-[#0B1B3D] hover:bg-[#163168] text-white border-transparent'
                      }`}
                  >
                    {isUpdatingPush
                      ? 'Updating…'
                      : pushStatus === 'enabled'
                        ? 'Disable Alerts'
                        : 'Enable Phone Alerts'}
                  </button>
                )}

                {(pushStatus === 'enabled' || (pushStatus === 'android_app' && !androidNeedsUpdate)) && (
                  <button
                    type="button"
                    disabled={isUpdatingPush}
                    onClick={async () => {
                      setIsUpdatingPush(true);
                      setPushMsg(null);
                      try {
                        if (pushStatus === 'android_app') {
                          const bridge = (window as unknown as {
                            HoasAndroidBridge?: { showTestReminder?: () => void };
                          }).HoasAndroidBridge;
                          if (typeof bridge?.showTestReminder === 'function') {
                            bridge.showTestReminder();
                            setPushMsg({ type: 'success', text: 'Test Android notification triggered.' });
                          } else {
                            setPushMsg({
                              type: 'error',
                              text: 'Update APK to v1.5.1 first to test Android notifications.',
                            });
                          }
                        } else {
                          const res = await fetch('/api/push/test', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({
                              userId: currentUser.id,
                              userName: currentUser.name,
                            }),
                          });
                          const json = await res.json().catch(() => null);
                          if (res.ok && json?.success) {
                            setPushMsg({ type: 'success', text: 'Test push sent! Check notification tray.' });
                          } else {
                            setPushMsg({
                              type: 'error',
                              text: json?.error || 'Could not send test push.',
                            });
                          }
                        }
                      } finally {
                        setIsUpdatingPush(false);
                      }
                    }}
                    className="py-2 px-3 rounded-xl text-xs font-bold bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 transition-colors cursor-pointer disabled:opacity-50"
                  >
                    Send Test Alert
                  </button>
                )}
              </div>

              {pushMsg && (
                <p
                  className={`text-[11px] font-semibold ${pushMsg.type === 'error' ? 'text-rose-600' : 'text-emerald-600'
                    }`}
                >
                  {pushMsg.text}
                </p>
              )}
            </div>
          )}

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
                className={`w-4 h-4 text-slate-400 transition-transform ${showPasswordBox ? 'rotate-180' : ''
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
        <div className="px-4 py-3 bg-white border-t border-slate-200/80 shrink-0">
          <button
            type="button"
            onClick={() => {
              onClose();
              onLogout();
            }}
            className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 text-xs font-bold transition-colors cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            Logout
          </button>
        </div>
      </div>
    </div>
  );
}
