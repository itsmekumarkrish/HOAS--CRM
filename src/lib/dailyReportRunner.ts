import {
  buildReportInputFromCrmData,
  generateExecutiveReportAi,
  getConfiguredAiProvider,
  type ReportAgentSnapshot,
} from '@/lib/aiClient';
import {
  computeRangeTargetDays,
  DATE_OPTIONS,
  DateRangeKey,
  filterCallsByDateRange,
  getIstNowParts,
  toIstIsoDate,
} from '@/lib/dateFilter';
import {
  collectSuperAdminIdentitySets,
  ensureDbReady,
  getSql,
  hasDatabaseConfigured,
  mapAttendanceRow,
  mapCallRow,
  mapLeadRow,
  mapLocationPingRow,
  mapSiteVisitRow,
  mapUserRow,
} from '@/lib/db';
import { computeEmployeeReports } from '@/lib/employeeStats';
import { buildDailyRouteSummary } from '@/lib/fieldTracking';
import { computeIstFollowUps } from '@/lib/followUpSchedule';
import { getScopedUsersForActor, isSuperAdminUser, matchesScopedUser } from '@/lib/permissions';
import type { AiDailyReport, CRMUser, LocationPingEntry } from '@/types/crm';

function shiftIsoDate(isoDate: string, deltaDays: number): string {
  const dt = new Date(`${isoDate}T00:00:00Z`);
  dt.setUTCDate(dt.getUTCDate() + deltaDays);
  return dt.toISOString().slice(0, 10);
}

export async function listSavedAiReports(limit = 15): Promise<AiDailyReport[]> {
  if (!hasDatabaseConfigured()) return [];
  await ensureDbReady();
  const sql = getSql();
  const rows = (await sql`
    SELECT report_json
    FROM crm_ai_reports
    ORDER BY report_date_ist DESC, created_at DESC
    LIMIT ${limit}
  `) as { report_json?: unknown }[];
  return rows
    .map((r) => r.report_json)
    .filter((j): j is AiDailyReport => Boolean(j && typeof j === 'object'));
}

export async function generateAndMaybeSaveAiReport(params: {
  actor?: CRMUser;
  dateRange: DateRangeKey;
  customFrom?: string;
  customTo?: string;
  save?: boolean;
  explicitId?: string;
}): Promise<{ report: AiDailyReport; aiProvider: 'gemini' | 'groq' | null }> {
  const { provider: aiProvider } = getConfiguredAiProvider();
  const todayIst = toIstIsoDate();
  const targetDateIst = params.dateRange === 'yesterday' ? shiftIsoDate(todayIst, -1) : todayIst;
  const periodLabel = DATE_OPTIONS.find((o) => o.id === params.dateRange)?.label || 'Today';

  if (!hasDatabaseConfigured()) {
    const emptyInput = buildReportInputFromCrmData({
      id: params.explicitId || `rep-${Date.now()}`,
      reportDateIst: targetDateIst,
      periodLabel,
      users: [],
      calls: [],
      leads: [],
      visits: [],
      overdueFollowUpsCount: 0,
      lateCheckInsCount: 0,
      agentSnapshots: [],
    });
    return { report: await generateExecutiveReportAi(emptyInput), aiProvider };
  }

  await ensureDbReady();
  const sql = getSql();
  const istStartMs = new Date(`${targetDateIst}T00:00:00+05:30`).getTime();
  const pingStartIso = new Date(istStartMs).toISOString();
  const pingEndIso = new Date(istStartMs + 24 * 60 * 60 * 1000).toISOString();

  const [userRows, callRows, leadRows, attendanceRows, visitRows, pingRows] = await Promise.all([
    sql`SELECT * FROM crm_users WHERE is_active = TRUE ORDER BY created_at ASC`,
    sql`SELECT * FROM crm_calls WHERE timestamp >= NOW() - INTERVAL '95 days' ORDER BY timestamp DESC`,
    sql`SELECT * FROM crm_leads ORDER BY created_at DESC`,
    sql`SELECT * FROM crm_attendance WHERE date >= ${shiftIsoDate(todayIst, -35)} ORDER BY date DESC`,
    sql`SELECT * FROM crm_site_visits ORDER BY visit_date DESC`,
    sql`
      SELECT id, user_id, lat, lng, accuracy_m, address_text, battery_pct, event_type, is_mock, recorded_at
      FROM crm_location_pings
      WHERE recorded_at >= ${pingStartIso}::timestamptz
        AND recorded_at < ${pingEndIso}::timestamptz
      ORDER BY recorded_at ASC
      LIMIT 15000
    `,
  ]);

  const rawUsers = userRows as Record<string, unknown>[];
  const superSets = collectSuperAdminIdentitySets(rawUsers);
  let users = rawUsers.map(mapUserRow).filter((u) => !isSuperAdminUser(u));

  if (params.actor && params.actor.role !== 'admin') {
    users = getScopedUsersForActor(params.actor, users, 'viewAnalyticsLeaderboard');
  }

  let calls = (callRows as Record<string, unknown>[])
    .map(mapCallRow)
    .filter(
      (c) =>
        !superSets.ids.has(c.agentId) &&
        !superSets.namesLower.has((c.agentName || '').trim().toLowerCase())
    );
  let leads = (leadRows as Record<string, unknown>[]).map(mapLeadRow);
  let attendance = (attendanceRows as Record<string, unknown>[]).map(mapAttendanceRow);
  let visits = (visitRows as Record<string, unknown>[]).map(mapSiteVisitRow);

  if (params.actor && params.actor.role !== 'admin') {
    calls = calls.filter((c) => matchesScopedUser(users, c.agentId, c.agentName));
    leads = leads.filter((l) => matchesScopedUser(users, null, l.assignedAgent));
    attendance = attendance.filter((a) => matchesScopedUser(users, a.userId, a.userName));
    visits = visits.filter((v) => matchesScopedUser(users, v.assignedToId, v.assignedToName));
  }

  const rangeCalls = filterCallsByDateRange(
    calls,
    params.dateRange,
    params.customFrom || todayIst,
    params.customTo || todayIst
  );
  const targetDays = computeRangeTargetDays(
    params.dateRange,
    params.customFrom || todayIst,
    params.customTo || todayIst
  );
  const employeeReports = computeEmployeeReports(users, rangeCalls, leads, targetDays, false);

  const agentSnapshots: ReportAgentSnapshot[] = employeeReports.map((e) => ({
    name: e.name,
    role: e.role,
    totalCalls: e.totalCalls,
    connectedCalls: e.connectedCalls,
    targetCalls: e.targetCalls,
    targetPct: e.targetPct,
    connectRatePct: e.connectRatePct,
    talkSeconds: e.talkDurationSeconds,
    interestedCount: e.interestedCount,
    visitsOrDemosCount: e.assessmentsCount,
    paidCount: e.paidCount,
  }));

  const nowMs = Date.now();
  const followUps = computeIstFollowUps(leads, calls, nowMs);
  const overdueFollowUpsCount = followUps.filter(
    (f) => !f.completed && f.scheduledAtMs < nowMs
  ).length;

  const attForDate = attendance.filter((a) =>
    params.dateRange === 'yesterday' ? a.date === targetDateIst : a.date === todayIst
  );
  const lateCheckInsCount = attForDate.filter((a) => a.isLate).length;

  const mappedPings = (pingRows as Record<string, unknown>[]).map(mapLocationPingRow);
  const pingsByUser = new Map<string, LocationPingEntry[]>();
  for (const p of mappedPings) {
    const arr = pingsByUser.get(p.userId);
    if (arr) arr.push(p);
    else pingsByUser.set(p.userId, [p]);
  }
  const fieldTravelSummary = users
    .filter((u) => u.fieldTrackingMode !== 'off' || u.fieldTrackNow || (pingsByUser.get(u.id)?.length || 0) > 0)
    .map((u) => {
      const sum = buildDailyRouteSummary(u.id, pingsByUser.get(u.id) || []);
      return {
        name: u.name,
        distanceKm: Number((sum.distanceMeters / 1000).toFixed(1)),
        pings: sum.pingCount,
        gpsStatus: u.locationStatus,
      };
    });

  const periodVisits = visits.filter((v) =>
    params.dateRange === 'yesterday'
      ? v.visitDate === targetDateIst
      : params.dateRange === 'today'
        ? v.visitDate === todayIst
        : true
  );

  const reportId = params.explicitId || `rep-${Date.now()}`;
  const input = buildReportInputFromCrmData({
    id: reportId,
    reportDateIst: targetDateIst,
    periodLabel,
    users,
    calls: rangeCalls,
    leads,
    visits: periodVisits,
    overdueFollowUpsCount,
    lateCheckInsCount,
    fieldTravelSummary,
    agentSnapshots,
  });

  const report = await generateExecutiveReportAi(input);

  if (params.save !== false) {
    await sql`
      INSERT INTO crm_ai_reports (id, report_date_ist, period_key, report_json)
      VALUES (${report.id}, ${report.reportDateIst}, ${params.dateRange}, ${JSON.stringify(report)}::jsonb)
      ON CONFLICT (id) DO UPDATE SET
        report_json = EXCLUDED.report_json
    `;
  }

  return { report, aiProvider };
}

export function isMorningReportWindowIst(now = new Date()): boolean {
  const ist = getIstNowParts(now);
  const mins = ist.hours * 60 + ist.minutes;
  // Morning window: 08:30 AM - 11:30 AM IST
  return mins >= 8 * 60 + 30 && mins <= 11 * 60 + 30;
}
