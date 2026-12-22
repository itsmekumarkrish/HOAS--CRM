import { CallLog, CRMUser, Lead, UserRole } from '@/types/crm';
import { isSuperAdminUser } from '@/lib/permissions';

export interface EmployeeReportRow {
  id: string;
  name: string;
  avatar: string;
  photoUrl?: string;
  role: UserRole;
  isActive: boolean;
  totalCalls: number;
  connectedCalls: number;
  notConnectedCalls: number;
  connectRatePct: number;
  incomingCalls: number;
  outgoingCalls: number;
  missedCalls: number;
  talkDurationSeconds: number;
  incomingDurationSeconds: number;
  outgoingDurationSeconds: number;
  ringDurationSeconds: number;
  targetCalls: number;
  targetPct: number;
  interestedCount: number;
  assessmentsCount: number;
  paidCount: number;
  leadsOwned: number;
}

export function isConnectedCall(call: CallLog): boolean {
  return (
    call.callType !== 'missed' &&
    call.durationSeconds > 0 &&
    call.disposition !== 'rnr' &&
    call.disposition !== 'busy'
  );
}

/**
 * Computes per-employee call & conversion metrics from filtered calls and leads.
 * Always includes active employees (even with 0 calls), plus admins/other agents who logged calls.
 */
export function computeEmployeeReports(
  users: CRMUser[],
  rangeCalls: CallLog[],
  leads: Lead[],
  targetDays = 1,
  useLeadSnapshotsForOutcomes = false
): EmployeeReportRow[] {
  const byKey = new Map<string, CRMUser>();
  for (const u of users) {
    byKey.set(u.name.toLowerCase(), u);
  }

  const candidateUsers: CRMUser[] = users.filter(
    (u) =>
      u.role !== 'admin' &&
      (u.isActive ||
        rangeCalls.some(
          (c) => c.agentId === u.id || c.agentName.toLowerCase() === u.name.toLowerCase()
        ))
  );

  // Also capture any real agent names present in rangeCalls that aren't in users yet (never show anonymous 'Telecaller')
  for (const c of rangeCalls) {
    const key = (c.agentName || '').trim().toLowerCase();
    if (!key || key === 'telecaller' || c.agentId === 'agent-1') continue;
    const exists = candidateUsers.some(
      (u) => u.id === c.agentId || u.name.toLowerCase() === key
    );
    if (!exists && !byKey.has(key) && (!c.agentId || !byKey.has(c.agentId))) {
      const parts = c.agentName.trim().split(/\s+/);
      const avatar =
        parts.length >= 2
          ? `${parts[0][0]}${parts[1][0]}`.toUpperCase()
          : c.agentName.slice(0, 2).toUpperCase();
      candidateUsers.push({
        id: c.agentId || `agent-${key}`,
        name: c.agentName,
        username: key,
        password: '',
        role: 'employee',
        avatar,
        targetCalls: 100,
        isActive: true,
        createdAt: '',
      });
    }
  }

  return candidateUsers
    .map((u) => {
      const uLower = u.name.toLowerCase();
      const agentCalls = rangeCalls.filter(
        (c) => c.agentId === u.id || c.agentName.toLowerCase() === uLower
      );
      const agentLeads = leads.filter(
        (l) => (l.assignedAgent || '').toLowerCase() === uLower
      );

      let connectedCalls = 0;
      let incomingCalls = 0;
      let outgoingCalls = 0;
      let missedCalls = 0;
      let talkDurationSeconds = 0;
      let incomingDurationSeconds = 0;
      let outgoingDurationSeconds = 0;
      let ringDurationSeconds = 0;

      for (const c of agentCalls) {
        const dur = c.durationSeconds || 0;
        talkDurationSeconds += dur;
        ringDurationSeconds += c.ringDurationSeconds || 0;
        if (isConnectedCall(c)) connectedCalls += 1;

        if (c.callType === 'incoming') {
          incomingCalls += 1;
          incomingDurationSeconds += dur;
        } else if (c.callType === 'outgoing') {
          outgoingCalls += 1;
          outgoingDurationSeconds += dur;
        } else {
          missedCalls += 1;
        }
      }

      const totalCalls = agentCalls.length;
      const notConnectedCalls = Math.max(0, totalCalls - connectedCalls);
      const connectRatePct =
        totalCalls > 0 ? Math.round((connectedCalls / totalCalls) * 100) : 0;
      const dailyTarget = isSuperAdminUser(u)
        ? 0
        : Number.isFinite(u.targetCalls)
          ? Math.max(0, u.targetCalls)
          : u.role === 'admin'
            ? 0
            : 100;
      const targetCalls = dailyTarget * Math.max(1, targetDays);
      const targetPct =
        targetCalls > 0 ? Math.min(100, Math.round((connectedCalls / targetCalls) * 100)) : 0;

      const interestedCount = useLeadSnapshotsForOutcomes
        ? agentLeads.filter((l) => l.disposition === 'interested_hot').length
        : agentCalls.filter((c) => c.disposition === 'interested_hot').length;
      const assessmentsCount = useLeadSnapshotsForOutcomes
        ? agentLeads.filter((l) => l.disposition === 'site_visit_scheduled').length
        : agentCalls.filter((c) => c.disposition === 'site_visit_scheduled').length;
      const paidCount = useLeadSnapshotsForOutcomes
        ? agentLeads.filter((l) => l.disposition === 'closed_won').length
        : agentCalls.filter((c) => c.disposition === 'closed_won').length;

      return {
        id: u.id,
        name: u.name,
        avatar: u.avatar,
        photoUrl: u.photoUrl,
        role: u.role,
        isActive: u.isActive,
        totalCalls,
        connectedCalls,
        notConnectedCalls,
        connectRatePct,
        incomingCalls,
        outgoingCalls,
        missedCalls,
        talkDurationSeconds,
        incomingDurationSeconds,
        outgoingDurationSeconds,
        ringDurationSeconds,
        targetCalls,
        targetPct,
        interestedCount,
        assessmentsCount,
        paidCount,
        leadsOwned: agentLeads.length,
      };
    })
    .sort((a, b) => {
      if (b.totalCalls !== a.totalCalls) return b.totalCalls - a.totalCalls;
      if (a.role !== b.role) return a.role === 'employee' ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
}
