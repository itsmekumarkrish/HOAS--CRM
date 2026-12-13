import { BgSyncStatus, CRMUser, PresenceStatus } from '@/types/crm';

const ONLINE_STALE_MS = 28 * 1000; // 28s without foreground heartbeat -> Offline
const CALLING_STALE_MS = 4 * 60 * 1000; // Failsafe cap for On Call state

export function resolveEffectivePresence(
  user?: Pick<CRMUser, 'isActive' | 'liveStatus' | 'lastSeenAt'> | null,
  nowMs: number = Date.now()
): PresenceStatus {
  if (!user || !user.isActive) return 'offline';
  if (!user.lastSeenAt || user.liveStatus === 'offline' || user.liveStatus === 'idle') {
    return 'offline';
  }

  const lastMs = new Date(user.lastSeenAt).getTime();
  if (Number.isNaN(lastMs)) return 'offline';

  const ageMs = Math.max(0, nowMs - lastMs);
  if (user.liveStatus === 'calling' && ageMs <= CALLING_STALE_MS) {
    return 'calling';
  }
  if (ageMs <= ONLINE_STALE_MS) {
    return 'online';
  }
  return 'offline';
}

function sameLocalDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

/**
 * Formats timestamp in crisp WhatsApp-style "Last seen today at 8:32 PM" format.
 */
export function formatLastSeen(
  lastSeenAt?: string,
  nowMs: number = Date.now()
): string {
  if (!lastSeenAt) return 'Last seen: Never';
  const lastDt = new Date(lastSeenAt);
  if (Number.isNaN(lastDt.getTime())) return 'Last seen: Never';

  const diffSec = Math.max(0, Math.floor((nowMs - lastDt.getTime()) / 1000));
  if (diffSec < 30) return 'Last seen just now';

  const nowDt = new Date(nowMs);
  const yesterdayDt = new Date(nowDt);
  yesterdayDt.setDate(nowDt.getDate() - 1);

  const timeStr = lastDt.toLocaleTimeString('en-IN', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });

  if (sameLocalDay(lastDt, nowDt)) {
    return `Last seen today at ${timeStr}`;
  }
  if (sameLocalDay(lastDt, yesterdayDt)) {
    return `Last seen yesterday at ${timeStr}`;
  }
  const dateStr = lastDt.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
  });
  return `Last seen ${dateStr} at ${timeStr}`;
}

export const PRESENCE_BADGE: Record<
  PresenceStatus,
  { label: string; dotClass: string; heroDotClass: string; textClass: string }
> = {
  online: {
    label: 'Online',
    dotClass: 'bg-emerald-500',
    heroDotClass: 'bg-emerald-400',
    textClass: 'text-emerald-700',
  },
  calling: {
    label: 'On Call',
    dotClass: 'bg-blue-500 animate-pulse',
    heroDotClass: 'bg-blue-400 animate-pulse',
    textClass: 'text-blue-700',
  },
  idle: {
    label: 'Offline',
    dotClass: 'bg-slate-300',
    heroDotClass: 'bg-slate-400',
    textClass: 'text-slate-400',
  },
  offline: {
    label: 'Offline',
    dotClass: 'bg-slate-300',
    heroDotClass: 'bg-slate-400',
    textClass: 'text-slate-400',
  },
};

const BG_SYNC_STALE_MS = 30 * 60 * 1000; // 30m without 5m background service ping -> Paused

/**
 * Resolves effective Android 24/7 background sync health for an employee.
 */
export function resolveEffectiveBgSync(
  user?: Pick<CRMUser, 'isActive' | 'bgSyncStatus' | 'bgSyncUpdatedAt'> | null,
  nowMs: number = Date.now()
): BgSyncStatus {
  if (!user || !user.isActive || !user.bgSyncStatus || user.bgSyncStatus === 'unknown') {
    return 'unknown';
  }
  if (user.bgSyncStatus === 'restricted' || user.bgSyncStatus === 'stopped') {
    return user.bgSyncStatus;
  }
  if (user.bgSyncUpdatedAt) {
    const updatedMs = new Date(user.bgSyncUpdatedAt).getTime();
    if (!Number.isNaN(updatedMs) && nowMs - updatedMs > BG_SYNC_STALE_MS) {
      return 'stopped';
    }
  }
  return 'active';
}

export const BG_SYNC_BADGE: Record<
  BgSyncStatus,
  { label: string; dotClass: string; badgeClass: string; tooltip: string }
> = {
  active: {
    label: '24/7 Sync',
    dotClass: 'bg-emerald-500',
    badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    tooltip: '24/7 background sync & unrestricted battery active',
  },
  restricted: {
    label: 'Sync Blocked',
    dotClass: 'bg-amber-500',
    badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
    tooltip: 'Battery restriction or missing permission is blocking 24/7 background sync',
  },
  stopped: {
    label: 'Sync Paused',
    dotClass: 'bg-rose-500',
    badgeClass: 'bg-rose-50 text-rose-700 border-rose-200',
    tooltip: 'Background sync service is paused or battery-killed by Android',
  },
  unknown: {
    label: 'Web / Old APK',
    dotClass: 'bg-slate-300',
    badgeClass: 'bg-slate-100 text-slate-500 border-slate-200',
    tooltip: 'Android APK v1.8.0+ has not reported background sync status yet',
  },
};
