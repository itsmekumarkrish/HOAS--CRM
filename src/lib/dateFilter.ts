import { CallLog } from '@/types/crm';

export type DateRangeKey =
  | 'today'
  | 'yesterday'
  | 'week'
  | 'month'
  | 'last_month'
  | 'all_time'
  | 'custom';

export const DATE_OPTIONS: { id: DateRangeKey; label: string }[] = [
  { id: 'today', label: 'Today' },
  { id: 'yesterday', label: 'Yesterday' },
  { id: 'week', label: 'Last 7 Days' },
  { id: 'month', label: 'Last 30 Days' },
  { id: 'last_month', label: 'Last Month' },
  { id: 'all_time', label: 'All Time' },
  { id: 'custom', label: 'Custom Range' },
];

export function toIstIsoDate(d: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
}

export function getIstNowParts(d: Date = new Date()): {
  iso: string;
  year: number;
  month: number;
  day: number;
  hours: number;
  minutes: number;
} {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(d);
  const pick = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  const year = pick('year');
  const month = pick('month');
  const day = pick('day');
  const rawHour = pick('hour');
  const hours = rawHour === 24 ? 0 : rawHour;
  const minutes = pick('minute');
  return {
    iso: `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
    year,
    month,
    day,
    hours,
    minutes,
  };
}

function shiftIsoDays(iso: string, deltaDays: number): string {
  const dt = new Date(`${iso}T00:00:00Z`);
  dt.setUTCDate(dt.getUTCDate() + deltaDays);
  return dt.toISOString().slice(0, 10);
}

export function startOfIstDayMs(iso: string): number {
  return Date.parse(`${iso}T00:00:00.000+05:30`);
}

export function endOfIstDayMs(iso: string): number {
  return Date.parse(`${iso}T23:59:59.999+05:30`);
}

export function startOfDay(d: Date): Date {
  return new Date(startOfIstDayMs(toIstIsoDate(d)));
}

export function endOfDay(d: Date): Date {
  return new Date(endOfIstDayMs(toIstIsoDate(d)));
}

export function computeRangeTargetDays(
  dateRange: DateRangeKey,
  customFrom: string,
  customTo: string,
  now: Date = new Date()
): number {
  if (dateRange === 'today' || dateRange === 'yesterday') return 1;
  if (dateRange === 'week') return 7;
  if (dateRange === 'month') return 30;
  if (dateRange === 'last_month') {
    const { year, month } = getIstNowParts(now);
    const prevYear = month === 1 ? year - 1 : year;
    const prevMonth = month === 1 ? 12 : month - 1;
    return new Date(Date.UTC(prevYear, prevMonth, 0)).getUTCDate();
  }
  if (dateRange === 'all_time') return 60;
  if (!customFrom || !customTo) return 1;
  const start = startOfIstDayMs(customFrom);
  const end = startOfIstDayMs(customTo);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return 1;
  const diff = Math.abs(Math.round((end - start) / (1000 * 60 * 60 * 24)));
  return Math.max(1, diff + 1);
}

export function resolveIstRangeBoundsMs(
  dateRange: DateRangeKey,
  customFrom: string,
  customTo: string
): { startMs: number; endMs: number } | null {
  if (dateRange === 'all_time') return null;

  const { iso: todayIso, year, month } = getIstNowParts(new Date());
  const todayEnd = endOfIstDayMs(todayIso);

  if (dateRange === 'today') {
    return { startMs: startOfIstDayMs(todayIso), endMs: todayEnd };
  }
  if (dateRange === 'yesterday') {
    const yIso = shiftIsoDays(todayIso, -1);
    return { startMs: startOfIstDayMs(yIso), endMs: endOfIstDayMs(yIso) };
  }
  if (dateRange === 'week') {
    return { startMs: startOfIstDayMs(shiftIsoDays(todayIso, -6)), endMs: todayEnd };
  }
  if (dateRange === 'month') {
    return { startMs: startOfIstDayMs(shiftIsoDays(todayIso, -29)), endMs: todayEnd };
  }
  if (dateRange === 'last_month') {
    const prevYear = month === 1 ? year - 1 : year;
    const prevMonth = month === 1 ? 12 : month - 1;
    const lastDay = new Date(Date.UTC(prevYear, prevMonth, 0)).getUTCDate();
    return {
      startMs: startOfIstDayMs(`${prevYear}-${String(prevMonth).padStart(2, '0')}-01`),
      endMs: endOfIstDayMs(
        `${prevYear}-${String(prevMonth).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`
      ),
    };
  }

  // Custom range (handle reversed customFrom > customTo cleanly)
  const aStart = startOfIstDayMs(customFrom);
  const bStart = startOfIstDayMs(customTo);
  if (!Number.isFinite(aStart) || !Number.isFinite(bStart)) return null;
  const fromIso = aStart <= bStart ? customFrom : customTo;
  const toIso = aStart <= bStart ? customTo : customFrom;
  return { startMs: startOfIstDayMs(fromIso), endMs: endOfIstDayMs(toIso) };
}

export function isIstDateInRange(
  isoDate: string,
  dateRange: DateRangeKey,
  customFrom: string,
  customTo: string
): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return false;
  const bounds = resolveIstRangeBoundsMs(dateRange, customFrom, customTo);
  if (!bounds) return true;
  const dayStart = startOfIstDayMs(isoDate);
  return dayStart >= bounds.startMs && dayStart <= bounds.endMs;
}

export function isTimestampInDateRange(
  isoTimestamp: string | undefined,
  dateRange: DateRangeKey,
  customFrom: string,
  customTo: string
): boolean {
  const bounds = resolveIstRangeBoundsMs(dateRange, customFrom, customTo);
  if (!bounds) return true;
  if (!isoTimestamp) return false;
  const t = new Date(isoTimestamp).getTime();
  if (!Number.isFinite(t)) return false;
  return t >= bounds.startMs && t <= bounds.endMs;
}

export function filterCallsByDateRange(
  calls: CallLog[],
  dateRange: DateRangeKey,
  customFrom: string,
  customTo: string
): CallLog[] {
  const bounds = resolveIstRangeBoundsMs(dateRange, customFrom, customTo);
  if (!bounds) return calls;
  return calls.filter((c) => {
    const t = new Date(c.timestamp).getTime();
    return t >= bounds.startMs && t <= bounds.endMs;
  });
}
