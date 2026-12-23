import { CallLog, Lead, RunoDisposition } from '@/types/crm';

export type LeadBucketKey =
  | 'fresh'
  | 'followup'
  | 'rnr_busy'
  | 'site_visit'
  | 'hot'
  | 'closed'
  | 'junk'
  | 'unstaged';

export function dispositionToLeadBucket(d?: RunoDisposition): LeadBucketKey {
  if (!d) return 'fresh';
  if (d === 'closed_won') return 'closed';
  if (d === 'site_visit_scheduled') return 'site_visit';
  if (d === 'interested_hot') return 'hot';
  if (d === 'follow_up') return 'followup';
  if (d === 'rnr' || d === 'busy') return 'rnr_busy';
  if (d === 'not_interested' || d === 'budget_mismatch') return 'junk';
  return 'fresh';
}

export function buildCalledPhone10Set(calls: CallLog[]): Set<string> {
  const set = new Set<string>();
  for (const c of calls) {
    const k = normalizePhone10(c.callerNumber);
    if (k) set.add(k);
  }
  return set;
}

/**
 * Classifies leads so "Fresh" strictly contains undialed new leads (0 calls made yet,
 * created manually or uploaded via Google Sheet). Leads already dialed via phone sync
 * without a selected stage yet go to 'unstaged' so Fresh stays strictly undialed.
 */
export function resolveLeadBucket(
  lead: Lead,
  calls: CallLog[] = [],
  calledPhone10Set?: Set<string>
): LeadBucketKey {
  if (lead.disposition) {
    return dispositionToLeadBucket(lead.disposition);
  }
  const phone10 = normalizePhone10(lead.phone);
  const hasCallMatch = phone10
    ? calledPhone10Set
      ? calledPhone10Set.has(phone10)
      : calls.some((c) => normalizePhone10(c.callerNumber) === phone10)
    : false;
  const hasAnyCalls = (lead.totalCallsCount ?? 0) > 0 || hasCallMatch;
  const isCallCreatedSource =
    lead.source === 'Synced Call' ||
    lead.source === 'Direct Call' ||
    lead.source === 'Direct Missed Call';

  if (!hasAnyCalls && !isCallCreatedSource) {
    return 'fresh';
  }
  return 'unstaged';
}

export type FollowUpStatus = 'overdue' | 'upcoming' | 'completed';

export interface FollowUpAlertItem {
  id: string;
  leadName: string;
  phone: string;
  time: string;
  note: string;
  hot: boolean;
  date: string; // YYYY-MM-DD
  agent: string;
  scheduledAtMs: number;
  status: FollowUpStatus;
  overdueMinutes: number;
  overdueLabel: string;
  lastSyncedCallAt?: string;
  lastSyncedCallDurationSec?: number;
  trustScore?: number;
}

export function toIsoDate(d: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
}

/** Returns current IST date ('YYYY-MM-DD') and 24-hour time ('HH:mm'). */
export function getCurrentIstDateTimeStrings(now: Date = new Date()): {
  date: string;
  time: string;
} {
  const date = toIsoDate(now);
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);
  const hour = parts.find((p) => p.type === 'hour')?.value ?? '00';
  const minute = parts.find((p) => p.type === 'minute')?.value ?? '00';
  return { date, time: `${hour}:${minute}` };
}

/**
 * Returns true if the given follow-up date ('YYYY-MM-DD') and optional time ('HH:mm' or 'h:mm AM/PM')
 * fall before the current IST date/time.
 */
export function isScheduleInPastIst(
  dateStr?: string,
  timeStr?: string,
  now: Date = new Date()
): boolean {
  if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return false;
  const { date: todayIso, time: nowHm } = getCurrentIstDateTimeStrings(now);
  if (dateStr < todayIso) return true;
  if (dateStr > todayIso) return false;
  if (!timeStr) return false;
  const { hours, minutes } = parseTimeTo24h(timeStr);
  const targetHm = `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
  return targetHm < nowHm;
}

/**
 * When a user types a 1–11 AM time in a 24h mobile picker (e.g. `04:30` for `4:30 PM`),
 * returns the corresponding future PM time (`16:30` / `04:30 PM`) if valid today.
 */
export function getFuturePmAlternative(
  dateStr?: string,
  timeStr?: string,
  now: Date = new Date()
): { pmTime: string; label: string } | null {
  if (!dateStr || !timeStr) return null;
  const { hours, minutes } = parseTimeTo24h(timeStr);
  if (hours < 1 || hours > 11) return null;
  const pmTime = `${String(hours + 12).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
  if (isScheduleInPastIst(dateStr, pmTime, now)) return null;
  return { pmTime, label: formatTimeDisplay(pmTime) };
}

/** Computes a guaranteed-future IST date/time preset for follow-up & RNR schedulers. */
export function getFuturePresetSchedule(
  preset: 'plus2h' | 'today5pm' | 'tomorrow11' | 'plus3days',
  now: Date = new Date()
): { date: string; time: string } {
  if (preset === 'plus2h') {
    const plus = new Date(now.getTime() + 2 * 60 * 60 * 1000);
    const { date, time } = getCurrentIstDateTimeStrings(plus);
    const [hh, mm] = time.split(':').map(Number);
    const roundedMins = Math.ceil((hh * 60 + mm) / 15) * 15;
    if (roundedMins >= 24 * 60) {
      const nextDay = new Date(plus.getTime() + 24 * 60 * 60 * 1000);
      const rem = roundedMins - 24 * 60;
      return {
        date: toIsoDate(nextDay),
        time: `${String(Math.floor(rem / 60)).padStart(2, '0')}:${String(rem % 60).padStart(2, '0')}`,
      };
    }
    return {
      date,
      time: `${String(Math.floor(roundedMins / 60)).padStart(2, '0')}:${String(roundedMins % 60).padStart(2, '0')}`,
    };
  }
  if (preset === 'today5pm') {
    const { date, time } = getCurrentIstDateTimeStrings(now);
    if (time < '17:00') {
      return { date, time: '17:00' };
    }
    const tmr = new Date(now.getTime() + 24 * 60 * 60 * 1000);
    return { date: toIsoDate(tmr), time: '17:00' };
  }
  if (preset === 'tomorrow11') {
    const tmr = new Date(now.getTime() + 24 * 60 * 60 * 1000);
    return { date: toIsoDate(tmr), time: '11:00' };
  }
  const plus3 = new Date(now.getTime() + 3 * 24 * 60 * 60 * 1000);
  return { date: toIsoDate(plus3), time: '11:00' };
}

export function normalizePhone10(phone: string): string {
  return (phone || '').replace(/\D/g, '').slice(-10);
}

export function parseTimeTo24h(timeStr: string): { hours: number; minutes: number } {
  const match = (timeStr || '').trim().match(/^(\d{1,2}):(\d{2})\s*(AM|PM)?$/i);
  if (!match) return { hours: 11, minutes: 0 };
  let hours = parseInt(match[1], 10);
  const minutes = parseInt(match[2], 10);
  const period = match[3]?.toUpperCase();
  if (period === 'PM' && hours !== 12) hours += 12;
  if (period === 'AM' && hours === 12) hours = 0;
  return {
    hours: Math.max(0, Math.min(23, hours)),
    minutes: Math.max(0, Math.min(59, minutes)),
  };
}

export function parseTimeToMinutes(timeStr: string): number {
  const { hours, minutes } = parseTimeTo24h(timeStr);
  return hours * 60 + minutes;
}

export function formatTimeDisplay(timeStr: string): string {
  const { hours, minutes } = parseTimeTo24h(timeStr);
  const period = hours >= 12 ? 'PM' : 'AM';
  const h12 = hours % 12 === 0 ? 12 : hours % 12;
  return `${String(h12).padStart(2, '0')}:${String(minutes).padStart(2, '0')} ${period}`;
}

function formatOverdueDuration(diffMinutes: number): string {
  if (diffMinutes < 60) return `${Math.max(1, diffMinutes)}m late`;
  const hrs = Math.floor(diffMinutes / 60);
  const mins = diffMinutes % 60;
  if (hrs >= 24) {
    const days = Math.floor(hrs / 24);
    return days === 1 ? '1 day late' : `${days} days late`;
  }
  return mins > 0 ? `${hrs}h ${mins}m late` : `${hrs}h late`;
}

/**
 * Normalizes a follow-up item's display date so prior-day overdue items roll into Today.
 */
export function getFollowUpDisplayDate(
  item: Pick<FollowUpAlertItem, 'date' | 'status'>,
  todayStr: string
): string {
  return item.status === 'overdue' && item.date < todayStr ? todayStr : item.date;
}

/**
 * Shared calendar day-count builder used by both the Follow-ups tab and the Leads Follow-ups calendar.
 */
export function computeFollowUpDateCounts(
  items: Pick<FollowUpAlertItem, 'date' | 'status'>[],
  todayStr: string
): Record<string, number> {
  const map: Record<string, number> = {};
  for (const item of items) {
    const displayDate = getFollowUpDisplayDate(item, todayStr);
    map[displayDate] = (map[displayDate] || 0) + 1;
  }
  return map;
}

/**
 * Computes live follow-up items and checks `calls` to detect whether an overdue
 * follow-up still has NO synced callback after its scheduled time.
 */
export function computeFollowUpItems(
  leads: Lead[],
  calls: CallLog[],
  nowMs = Date.now()
): FollowUpAlertItem[] {
  const todayStr = toIsoDate(new Date(nowMs));

  const callsByPhone = new Map<string, CallLog[]>();
  for (const c of calls) {
    const key = normalizePhone10(c.callerNumber);
    if (!key) continue;
    const list = callsByPhone.get(key) ?? [];
    list.push(c);
    callsByPhone.set(key, list);
  }

  return leads
    .filter((l) => {
      if (
        l.disposition === 'not_interested' ||
        l.disposition === 'budget_mismatch' ||
        l.disposition === 'closed_won'
      ) {
        return false;
      }
      // Exclude archived pre-2026-11 seeded demo follow-ups so they stop alerting daily
      if (l.nextFollowUp?.date && l.nextFollowUp.date < '2026-11-01') {
        return false;
      }
      return (
        Boolean(l.nextFollowUp) ||
        l.disposition === 'follow_up' ||
        l.disposition === 'site_visit_scheduled'
      );
    })
    .map((l) => {
      const date = /^\d{4}-\d{2}-\d{2}$/.test(l.nextFollowUp?.date || '')
        ? (l.nextFollowUp?.date as string)
        : todayStr;
      const rawTime = l.nextFollowUp?.time || '11:00 AM';
      const { hours, minutes } = parseTimeTo24h(rawTime);
      const hh = String(hours).padStart(2, '0');
      const mm = String(minutes).padStart(2, '0');
      const parsedMs = Date.parse(`${date}T${hh}:${mm}:00+05:30`);
      const scheduledAtMs = Number.isFinite(parsedMs) ? parsedMs : nowMs;

      const phoneKey = normalizePhone10(l.phone);
      const matchingCalls = phoneKey ? callsByPhone.get(phoneKey) ?? [] : [];
      // Only a real connected call (durationSeconds > 0) synced at/after (scheduledAt - 15m) marks follow-up CALLED
      const followUpThresholdMs = scheduledAtMs - 15 * 60 * 1000;
      const completedCall = matchingCalls
        .filter(
          (c) =>
            (c.durationSeconds || 0) > 0 &&
            new Date(c.timestamp).getTime() >= followUpThresholdMs
        )
        .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())[0];
      const latestTrustCall = [...matchingCalls]
        .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
        .find((c) => c.trustScore !== undefined && c.trustScore !== null);

      let status: FollowUpStatus = 'upcoming';
      let overdueMinutes = 0;
      let overdueLabel = '';

      if (completedCall) {
        status = 'completed';
      } else if (nowMs > scheduledAtMs) {
        status = 'overdue';
        overdueMinutes = Math.max(1, Math.round((nowMs - scheduledAtMs) / 60000));
        overdueLabel = formatOverdueDuration(overdueMinutes);
      }

      return {
        id: l.id,
        leadName: l.name,
        phone: l.phone,
        time: formatTimeDisplay(rawTime),
        note: l.nextFollowUp?.note || `${l.propertyInterest} follow-up`,
        hot: l.disposition === 'interested_hot' || l.disposition === 'site_visit_scheduled',
        date,
        agent: l.assignedAgent,
        scheduledAtMs,
        status,
        overdueMinutes,
        overdueLabel,
        lastSyncedCallAt: completedCall?.timestamp,
        lastSyncedCallDurationSec: completedCall?.durationSeconds,
        trustScore: latestTrustCall?.trustScore ?? l.trustScore,
      };
    })
    .sort((a, b) => {
      const rank: Record<FollowUpStatus, number> = {
        overdue: 0,
        upcoming: 1,
        completed: 2,
      };
      if (rank[a.status] !== rank[b.status]) return rank[a.status] - rank[b.status];
      return a.scheduledAtMs - b.scheduledAtMs;
    });
}
