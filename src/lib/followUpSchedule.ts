import { CallLog, Lead } from '@/types/crm';
import { formatTimeDisplay, normalizePhone10, parseTimeTo24h } from '@/lib/followUps';

export interface IstFollowUpReminder {
  leadId: string;
  leadName: string;
  phone: string;
  agentName: string;
  date: string;
  time24: string;
  timeLabel: string;
  note: string;
  scheduledAtMs: number;
  completed: boolean;
}

function getTodayIstIso(nowMs: number): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(nowMs));
}

/**
 * Computes active follow-ups in explicit Asia/Kolkata (+05:30) timezone so server schedules
 * and Android background alarms trigger at the exact intended wall-clock time.
 */
export function computeIstFollowUps(
  leads: Lead[],
  calls: CallLog[],
  nowMs = Date.now()
): IstFollowUpReminder[] {
  const todayIst = getTodayIstIso(nowMs);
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
        : todayIst;
      const rawTime = l.nextFollowUp?.time || '11:00 AM';
      const { hours, minutes } = parseTimeTo24h(rawTime);
      const hh = String(hours).padStart(2, '0');
      const mm = String(minutes).padStart(2, '0');
      const parsedMs = Date.parse(`${date}T${hh}:${mm}:00+05:30`);
      const scheduledAtMs = Number.isFinite(parsedMs) ? parsedMs : nowMs;

      const phoneKey = normalizePhone10(l.phone);
      const matchingCalls = phoneKey ? callsByPhone.get(phoneKey) ?? [] : [];
      const thresholdMs = scheduledAtMs - 15 * 60 * 1000;
      const completed = matchingCalls.some(
        (c) => (c.durationSeconds || 0) > 0 && new Date(c.timestamp).getTime() >= thresholdMs
      );

      return {
        leadId: l.id,
        leadName: l.name,
        phone: l.phone,
        agentName: l.assignedAgent || 'Admin Manager',
        date,
        time24: `${hh}:${mm}`,
        timeLabel: formatTimeDisplay(rawTime),
        note: l.nextFollowUp?.note || `${l.propertyInterest || 'Customer'} follow-up`,
        scheduledAtMs,
        completed,
      };
    })
    .sort((a, b) => a.scheduledAtMs - b.scheduledAtMs);
}
