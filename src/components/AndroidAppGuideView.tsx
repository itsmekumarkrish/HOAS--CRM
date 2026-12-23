'use client';

import React, { useEffect, useState } from 'react';
import {
  Smartphone,
  Download,
  PhoneCall,
  Mic,
  ShieldCheck,
  CheckCircle2,
  ExternalLink,
  BatteryCharging,
  Activity,
  Users,
} from 'lucide-react';
import { CRMUser } from '@/types/crm';
import { BG_SYNC_BADGE, resolveEffectiveBgSync } from '@/lib/presence';
import { getScopedUsersForActor, hasManagerPermission } from '@/lib/permissions';
import UserAvatar from '@/components/UserAvatar';
import { BRAND } from '@/lib/tenantConfig';

const APK_BUILDS_URL = BRAND.apkDownloadUrl;

interface AndroidAppGuideViewProps {
  currentUser?: CRMUser | null;
  users?: CRMUser[];
}

interface DeviceBgHealth {
  isAndroidApp: boolean;
  appVersion?: string;
  hasPhonePermission?: boolean;
  hasAudioPermission?: boolean;
  hasAllFilesAccess?: boolean;
  batteryUnrestricted?: boolean;
  bgSyncRunning?: boolean;
}

export default function AndroidAppGuideView({
  currentUser,
  users = [],
}: AndroidAppGuideViewProps) {
  const [deviceHealth, setDeviceHealth] = useState<DeviceBgHealth>({ isAndroidApp: false });

  useEffect(() => {
    const readHealth = () => {
      const bridge = (window as unknown as {
        HoasAndroidBridge?: {
          isAndroidApp?: () => boolean;
          getAppVersion?: () => string;
          getDeviceSimInfo?: () => string;
        };
      }).HoasAndroidBridge;
      if (!bridge?.isAndroidApp?.()) {
        setDeviceHealth({ isAndroidApp: false });
        return;
      }
      const next: DeviceBgHealth = {
        isAndroidApp: true,
        appVersion: bridge.getAppVersion?.(),
      };
      if (bridge.getDeviceSimInfo) {
        try {
          const parsed = JSON.parse(bridge.getDeviceSimInfo()) as {
            hasPhonePermission?: boolean;
            hasAudioPermission?: boolean;
            hasAllFilesAccess?: boolean;
            batteryUnrestricted?: boolean;
            bgSyncRunning?: boolean;
          };
          next.hasPhonePermission = parsed.hasPhonePermission;
          next.hasAudioPermission = parsed.hasAudioPermission;
          next.hasAllFilesAccess = parsed.hasAllFilesAccess;
          next.batteryUnrestricted = parsed.batteryUnrestricted;
          next.bgSyncRunning = parsed.bgSyncRunning;
        } catch {
          // Ignore malformed bridge JSON
        }
      }
      setDeviceHealth(next);
    };

    readHealth();
    window.addEventListener('focus', readHealth);
    return () => window.removeEventListener('focus', readHealth);
  }, []);

  const canSeeTeamSync =
    Boolean(currentUser) &&
    (currentUser?.role === 'admin' ||
      (currentUser ? hasManagerPermission(currentUser, 'viewTeamDashboard') : false));
  const teamMembers =
    canSeeTeamSync && currentUser
      ? (currentUser.role === 'admin'
          ? users
          : getScopedUsersForActor(currentUser, users, 'viewTeamDashboard')
        ).filter((u) => u.isActive && u.role !== 'admin')
      : [];

  const handleRequestBatteryExemption = () => {
    const bridge = (window as unknown as {
      HoasAndroidBridge?: {
        requestIgnoreBatteryOptimizations?: () => void;
        openAppSettings?: () => void;
      };
    }).HoasAndroidBridge;
    if (bridge?.requestIgnoreBatteryOptimizations) {
      bridge.requestIgnoreBatteryOptimizations();
    } else {
      bridge?.openAppSettings?.();
    }
  };

  const handleOpenSettings = () => {
    const bridge = (window as unknown as {
      HoasAndroidBridge?: {
        openAppSettings?: () => void;
        openAllFilesSettings?: () => void;
      };
    }).HoasAndroidBridge;
    if (
      (deviceHealth.hasPhonePermission === false || deviceHealth.hasAudioPermission === false) &&
      bridge?.openAppSettings
    ) {
      bridge.openAppSettings();
      return;
    }
    if (deviceHealth.hasAllFilesAccess === false && bridge?.openAllFilesSettings) {
      bridge.openAllFilesSettings();
      return;
    }
    bridge?.openAppSettings?.();
  };

  const permissionsOk =
    deviceHealth.hasPhonePermission !== false &&
    deviceHealth.hasAudioPermission !== false &&
    deviceHealth.hasAllFilesAccess !== false;
  const batteryOk = deviceHealth.batteryUnrestricted === true;
  const bgServiceOk = deviceHealth.bgSyncRunning === true;

  return (
    <div className="w-full max-w-2xl mx-auto space-y-4">
      {/* Hero Download Card */}
      <div className="bg-gradient-to-br from-[#0B1B3D] to-[#163168] text-white rounded-3xl p-5 sm:p-6 shadow-md space-y-4 border border-blue-900/40">
        <div className="flex items-start justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-blue-500/20 border border-blue-400/30 flex items-center justify-center shrink-0">
              <Smartphone className="w-6 h-6 text-blue-300" />
            </div>
            <div>
              <h2 className="font-extrabold text-base sm:text-lg leading-tight">
                {BRAND.appName} Android Companion App
              </h2>
              <p className="text-xs text-blue-200 mt-0.5">
                Auto-sync SIM call logs, call recordings &amp; 24/7 background sync
              </p>
            </div>
          </div>
          <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase px-2.5 py-1 rounded-full bg-emerald-500/20 border border-emerald-400/30 text-emerald-200">
            <CheckCircle2 className="w-3 h-3" />
            {deviceHealth.appVersion ? `v${deviceHealth.appVersion}` : 'Staff Ready'}
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-[11px]">
          <div className="bg-white/10 rounded-xl px-3 py-2 flex items-center gap-2">
            <PhoneCall className="w-4 h-4 text-blue-300 shrink-0" />
            <span>1-Tap SIM Dialing</span>
          </div>
          <div className="bg-white/10 rounded-xl px-3 py-2 flex items-center gap-2">
            <Mic className="w-4 h-4 text-emerald-300 shrink-0" />
            <span>Auto Recording Upload</span>
          </div>
          <div className="bg-white/10 rounded-xl px-3 py-2 flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-amber-300 shrink-0" />
            <span>24/7 Background Sync</span>
          </div>
        </div>

        <a
          href={APK_BUILDS_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-blue-500 hover:bg-blue-400 text-white text-xs font-extrabold shadow transition-colors"
        >
          <Download className="w-4 h-4" />
          Download Latest Android APK
          <ExternalLink className="w-3.5 h-3.5 opacity-80" />
        </a>
      </div>

      {/* Live Device Background Sync Health (shown when opened inside Android APK) */}
      {deviceHealth.isAndroidApp && (
        <div className="bg-white rounded-3xl border border-slate-200/90 shadow-2xs p-4 sm:p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Activity className="w-4 h-4 text-blue-600" />
              <h3 className="font-bold text-slate-900 text-sm">This Phone&apos;s 24/7 Sync Health</h3>
            </div>
            <span
              className={`inline-flex items-center gap-1.5 text-[10px] font-bold px-2.5 py-1 rounded-full border ${
                permissionsOk && batteryOk && bgServiceOk
                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                  : 'bg-amber-50 text-amber-800 border-amber-200'
              }`}
            >
              <span
                className={`w-2 h-2 rounded-full ${
                  permissionsOk && batteryOk && bgServiceOk ? 'bg-emerald-500' : 'bg-amber-500'
                }`}
              />
              {permissionsOk && batteryOk && bgServiceOk ? 'Active 24/7' : 'Action Needed'}
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
            <div className="flex items-center justify-between bg-slate-50 border border-slate-100 rounded-2xl px-3 py-2.5">
              <span className="font-semibold text-slate-700">Background Service</span>
              <span
                className={`inline-flex items-center gap-1 text-[11px] font-bold ${
                  bgServiceOk ? 'text-emerald-700' : 'text-rose-600'
                }`}
              >
                <span
                  className={`w-2 h-2 rounded-full ${bgServiceOk ? 'bg-emerald-500' : 'bg-rose-500'}`}
                />
                {bgServiceOk ? 'Running' : 'Stopped'}
              </span>
            </div>

            <div className="flex items-center justify-between bg-slate-50 border border-slate-100 rounded-2xl px-3 py-2.5">
              <span className="font-semibold text-slate-700">Battery Mode</span>
              <span
                className={`inline-flex items-center gap-1 text-[11px] font-bold ${
                  batteryOk ? 'text-emerald-700' : 'text-amber-700'
                }`}
              >
                <span
                  className={`w-2 h-2 rounded-full ${batteryOk ? 'bg-emerald-500' : 'bg-amber-500'}`}
                />
                {batteryOk ? 'Unrestricted' : 'Blocked'}
              </span>
            </div>

            <div className="flex items-center justify-between bg-slate-50 border border-slate-100 rounded-2xl px-3 py-2.5">
              <span className="font-semibold text-slate-700">Call &amp; Audio Access</span>
              <span
                className={`inline-flex items-center gap-1 text-[11px] font-bold ${
                  permissionsOk ? 'text-emerald-700' : 'text-amber-700'
                }`}
              >
                <span
                  className={`w-2 h-2 rounded-full ${permissionsOk ? 'bg-emerald-500' : 'bg-amber-500'}`}
                />
                {permissionsOk ? 'Granted' : 'Missing'}
              </span>
            </div>
          </div>

          {(!batteryOk || !permissionsOk) && (
            <div className="flex flex-wrap items-center gap-2 pt-1">
              {!batteryOk && (
                <button
                  type="button"
                  onClick={handleRequestBatteryExemption}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#0B1B3D] hover:bg-[#163168] text-white text-xs font-bold cursor-pointer transition-colors"
                >
                  <BatteryCharging className="w-3.5 h-3.5 text-emerald-400" />
                  Allow 24/7 Unrestricted Battery
                </button>
              )}
              {!permissionsOk && (
                <button
                  type="button"
                  onClick={handleOpenSettings}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold cursor-pointer transition-colors"
                >
                  Fix Phone Permissions
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {/* Team Background Sync Status Overview (Admin / Permitted Managers) */}
      {teamMembers.length > 0 && (
        <div className="bg-white rounded-3xl border border-slate-200/90 shadow-2xs p-4 sm:p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Users className="w-4 h-4 text-emerald-600" />
              <h3 className="font-bold text-slate-900 text-sm">Team Phone Background Sync Status</h3>
            </div>
            <span className="text-[11px] font-semibold text-slate-500">
              {teamMembers.filter((u) => resolveEffectiveBgSync(u) === 'active').length} /{' '}
              {teamMembers.length} Active
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {teamMembers.map((member) => {
              const syncState = resolveEffectiveBgSync(member);
              const meta = BG_SYNC_BADGE[syncState];
              return (
                <div
                  key={member.id}
                  title={meta.tooltip}
                  className="flex items-center justify-between gap-2.5 bg-slate-50 border border-slate-100 rounded-2xl px-3 py-2"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <UserAvatar
                      name={member.name}
                      avatar={member.avatar}
                      photoUrl={member.photoUrl}
                      sizeClass="w-8 h-8 text-[11px]"
                    />
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-slate-900 truncate">{member.name}</p>
                      <p className="text-[10px] text-slate-500 truncate">
                        {member.bgSyncUpdatedAt
                          ? `Checked ${new Date(member.bgSyncUpdatedAt).toLocaleTimeString('en-IN', {
                              hour: 'numeric',
                              minute: '2-digit',
                              hour12: true,
                            })}`
                          : 'Waiting for APK v1.8.0+'}
                      </p>
                    </div>
                  </div>
                  <span
                    className={`inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full border shrink-0 ${meta.badgeClass}`}
                  >
                    <span className={`w-1.5 h-1.5 rounded-full ${meta.dotClass}`} />
                    {meta.label}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Simple 3-Step Employee Setup Guide */}
      <div className="bg-white rounded-3xl border border-slate-200/90 shadow-2xs p-4 sm:p-5 space-y-3">
        <h3 className="font-bold text-slate-900 text-sm">
          Quick 3-Step Phone Setup
        </h3>

        <div className="space-y-2.5 text-xs">
          <div className="flex items-start gap-3 bg-slate-50 border border-slate-100 rounded-2xl p-3">
            <span className="w-6 h-6 rounded-full bg-[#0B1B3D] text-white text-[11px] font-extrabold flex items-center justify-center shrink-0">
              1
            </span>
            <div>
              <p className="font-bold text-slate-900">Install the APK on your Android Phone</p>
              <p className="text-[11px] text-slate-500 mt-0.5 leading-relaxed">
                Tap <strong>Download Latest Android APK</strong> above to download{' '}
                <strong>hoas-crm-app.apk</strong> directly, tap it to install/update, and allow Chrome/Files when prompted.
              </p>
            </div>
          </div>

          <div className="flex items-start gap-3 bg-slate-50 border border-slate-100 rounded-2xl p-3">
            <span className="w-6 h-6 rounded-full bg-[#0B1B3D] text-white text-[11px] font-extrabold flex items-center justify-center shrink-0">
              2
            </span>
            <div>
              <p className="font-bold text-slate-900">Allow Permissions &amp; Unrestricted Battery (24/7 Sync)</p>
              <p className="text-[11px] text-slate-500 mt-0.5 leading-relaxed">
                Log in with your staff username &amp; password, tap <strong>Allow</strong> for Phone, Call Logs, Recordings, and{' '}
                <strong>Allow 24/7 Unrestricted Battery</strong>. On Vivo / OnePlus / Xiaomi phones, also turn on{' '}
                <strong>Allow Background Usage / Autostart</strong> in App Info so calls sync anytime even when closed.
              </p>
            </div>
          </div>

          <div className="flex items-start gap-3 bg-slate-50 border border-slate-100 rounded-2xl p-3">
            <span className="w-6 h-6 rounded-full bg-emerald-600 text-white text-[11px] font-extrabold flex items-center justify-center shrink-0">
              3
            </span>
            <div>
              <p className="font-bold text-slate-900">Turn On Auto-Call Recording &amp; Company SIM Filter</p>
              <p className="text-[11px] text-slate-500 mt-0.5 leading-relaxed">
                Keep native SIM call recording enabled in your Android Phone dialer settings. On newer <strong>Vivo / iQOO</strong> phones (Android 13+), turn ON{' '}
                <strong>Settings → Apps → Enable alternate phone and contacts</strong> so recordings save to <code>/Record/Call</code> instead of Google Dialer private storage. In <strong>APK v1.8.0+</strong>, a silent background service syncs only your assigned <strong>Company SIM</strong> calls &amp; recordings 24/7.
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
