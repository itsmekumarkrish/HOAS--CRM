import { CallLog } from '@/types/crm';
import { normalizePhone10 } from '@/lib/followUps';

export interface CallAttemptInfo {
  attemptNumber: number;
  totalForCustomer: number;
  label: string;
}

export function getOrdinalLabel(num: number): string {
  const mod100 = num % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${num}th`;
  switch (num % 10) {
    case 1:
      return `${num}st`;
    case 2:
      return `${num}nd`;
    case 3:
      return `${num}rd`;
    default:
      return `${num}th`;
  }
}

export function getCustomerCalls(calls: CallLog[], phone: string): CallLog[] {
  const key = normalizePhone10(phone);
  if (!key) return [];
  return calls
    .filter((c) => normalizePhone10(c.callerNumber) === key)
    .sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());
}

/**
 * Computes chronological 1st Call, 2nd Call, 3rd Call, 4th Call... numbering
 * per normalized 10-digit customer phone number across all call records.
 */
export function computeCallAttemptMap(calls: CallLog[]): Map<string, CallAttemptInfo> {
  const grouped = new Map<string, CallLog[]>();

  for (const call of calls) {
    const key = normalizePhone10(call.callerNumber) || `name:${(call.callerName || call.id).toLowerCase()}`;
    const list = grouped.get(key) ?? [];
    list.push(call);
    grouped.set(key, list);
  }

  const result = new Map<string, CallAttemptInfo>();

  for (const group of grouped.values()) {
    const sorted = [...group].sort(
      (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
    );
    const total = sorted.length;
    sorted.forEach((c, idx) => {
      const attemptNumber = idx + 1;
      result.set(c.id, {
        attemptNumber,
        totalForCustomer: total,
        label: `${getOrdinalLabel(attemptNumber)} Call`,
      });
    });
  }

  return result;
}
