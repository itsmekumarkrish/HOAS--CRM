import { CRMUser, PresenceStatus } from '@/types/crm';

const ONLINE_STALE_MS = 60 * 1000; // 60s without heartbeat -> idle
const CALLING_STALE_MS = 10 * 60 * 1000; // Phone dialer can stay foreground up to 10m
const OFFLINE_STALE_MS = 5 * 60 * 1000; // 5m without heartbeat -> offline

export function resolveEffectivePresence(
  user?: Pick<CRMUser, 'isActive' | 'liveStatus' | 'lastSeenAt'> | null,
  nowMs: number = Date.now()
): PresenceStatus {
  if (!user || !user.isActive) return 'offline';
  if (!user.lastSeenAt || user.liveStatus === 'offline') return 'offline';

  const lastMs = new Date(user.lastSeenAt).getTime();
  if (Number.isNaN(lastMs)) return 'offline';

  const ageMs = Math.max(0, nowMs - lastMs);
  if (user.liveStatus === 'calling' && ageMs <= CALLING_STALE_MS) {
    return 'calling';
  }
  if (ageMs <= ONLINE_STALE_MS) {
    return user.liveStatus === 'idle' ? 'idle' : 'online';
  }
  if (ageMs <= OFFLINE_STALE_MS) {
    return 'idle';
  }
  return 'offline';
}

export function formatLastSeen(
  lastSeenAt?: string,
  nowMs: number = Date.now()
): string {
  if (!lastSeenAt) return 'Not active yet';
  const lastMs = new Date(lastSeenAt).getTime();
  if (Number.isNaN(lastMs)) return 'Not active yet';

  const diffSec = Math.max(0, Math.floor((nowMs - lastMs) / 1000));
  if (diffSec < 60) return 'Active just now';
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `Last seen ${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `Last seen ${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return `Last seen ${days}d ago`;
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
    label: 'Calling',
    dotClass: 'bg-blue-500 animate-pulse',
    heroDotClass: 'bg-blue-400 animate-pulse',
    textClass: 'text-blue-700',
  },
  idle: {
    label: 'Idle',
    dotClass: 'bg-amber-400',
    heroDotClass: 'bg-amber-400',
    textClass: 'text-amber-700',
  },
  offline: {
    label: 'Offline',
    dotClass: 'bg-slate-300',
    heroDotClass: 'bg-rose-400',
    textClass: 'text-slate-400',
  },
};
