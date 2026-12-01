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

export function startOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, 0);
}

export function endOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59, 999);
}

export function filterCallsByDateRange(
  calls: CallLog[],
  dateRange: DateRangeKey,
  customFrom: string,
  customTo: string
): CallLog[] {
  if (dateRange === 'all_time') return calls;

  const now = new Date();
  const todayStart = startOfDay(now).getTime();
  const todayEnd = endOfDay(now).getTime();

  if (dateRange === 'today') {
    return calls.filter((c) => {
      const t = new Date(c.timestamp).getTime();
      return t >= todayStart && t <= todayEnd;
    });
  }

  if (dateRange === 'yesterday') {
    const y = new Date(now);
    y.setDate(y.getDate() - 1);
    const yStart = startOfDay(y).getTime();
    const yEnd = endOfDay(y).getTime();
    return calls.filter((c) => {
      const t = new Date(c.timestamp).getTime();
      return t >= yStart && t <= yEnd;
    });
  }

  if (dateRange === 'week') {
    // Last 7 days including today
    const w = new Date(now);
    w.setDate(w.getDate() - 6);
    const wStart = startOfDay(w).getTime();
    return calls.filter((c) => {
      const t = new Date(c.timestamp).getTime();
      return t >= wStart && t <= todayEnd;
    });
  }

  if (dateRange === 'month') {
    const m = new Date(now);
    m.setDate(m.getDate() - 29);
    const mStart = startOfDay(m).getTime();
    return calls.filter((c) => {
      const t = new Date(c.timestamp).getTime();
      return t >= mStart && t <= todayEnd;
    });
  }

  if (dateRange === 'last_month') {
    const lmStart = new Date(now.getFullYear(), now.getMonth() - 1, 1, 0, 0, 0, 0).getTime();
    const lmEnd = new Date(now.getFullYear(), now.getMonth(), 0, 23, 59, 59, 999).getTime();
    return calls.filter((c) => {
      const t = new Date(c.timestamp).getTime();
      return t >= lmStart && t <= lmEnd;
    });
  }

  // Custom range
  const [fy, fm, fd] = customFrom.split('-').map(Number);
  const [ty, tm, td] = customTo.split('-').map(Number);
  const cStart = new Date(fy, (fm || 1) - 1, fd || 1, 0, 0, 0, 0).getTime();
  const cEnd = new Date(ty, (tm || 1) - 1, td || 1, 23, 59, 59, 999).getTime();
  return calls.filter((c) => {
    const t = new Date(c.timestamp).getTime();
    return t >= cStart && t <= cEnd;
  });
}
