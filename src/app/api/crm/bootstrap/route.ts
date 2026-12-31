import { NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth';
import { hydrateCallRecordingUrls } from '@/lib/b2';
import {
  collectSuperAdminIdentitySets,
  ensureDbReady,
  getSql,
  getSyncVersions,
  hasDatabaseConfigured,
  mapAttendanceRow,
  mapCallRow,
  mapInvoiceRequestRow,
  mapLeadRow,
  mapPropertyRow,
  mapSiteVisitRow,
  mapUsersForActor,
} from '@/lib/db';
import { SECURE_STAY_SEED_PROPERTIES } from '@/lib/propertiesSeed';
import { BRAND } from '@/lib/tenantConfig';
import { isSuperAdminUser } from '@/lib/permissions';
import { INITIAL_CALL_LOGS, INITIAL_LEADS, INITIAL_USERS } from '@/lib/mockData';

export const dynamic = 'force-dynamic';

const BUILD_ID = process.env.NEXT_PUBLIC_APP_BUILD || process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) || 'live';

export async function GET(request: Request) {
  try {
    const auth = await requireAuth(request);
    if (auth.error) return auth.error;

    if (!hasDatabaseConfigured()) {
      return NextResponse.json({
        success: true,
        source: 'fallback',
        buildId: BUILD_ID,
        users: INITIAL_USERS,
        leads: INITIAL_LEADS,
        calls: INITIAL_CALL_LOGS,
        attendance: [],
        invoiceRequests: [],
        siteVisits: [],
        properties: BRAND.isSecureStay ? SECURE_STAY_SEED_PROPERTIES : [],
        teamChatUnreadCount: 0,
      });
    }

    await ensureDbReady();
    const sql = getSql();

    const serverNowMs = Date.now();
    const [userRows, leadRows, callRows, attendanceRows, invoiceRows, visitRows, propertyRows, syncVersions] =
      await Promise.all([
        sql`SELECT * FROM crm_users ORDER BY created_at ASC`,
        sql`SELECT * FROM crm_leads ORDER BY created_at DESC`,
        sql`SELECT * FROM crm_calls ORDER BY timestamp DESC`,
        sql`SELECT * FROM crm_attendance ORDER BY date DESC, check_in_time DESC`,
        sql`SELECT * FROM crm_invoice_requests ORDER BY created_at DESC`,
        sql`SELECT * FROM crm_site_visits ORDER BY visit_date ASC, visit_time ASC, created_at DESC`,
        sql`SELECT * FROM crm_properties ORDER BY updated_at DESC, monthly_rent ASC, title ASC`,
        getSyncVersions(sql),
      ]);

    const rawUsers = userRows as Record<string, unknown>[];
    const actorIsSuper = isSuperAdminUser(auth.user);
    const superSets = actorIsSuper ? null : collectSuperAdminIdentitySets(rawUsers);

    let calls = await hydrateCallRecordingUrls(
      (callRows as Record<string, unknown>[]).map(mapCallRow)
    );
    let attendance = (attendanceRows as Record<string, unknown>[]).map(mapAttendanceRow);

    if (superSets) {
      calls = calls
        .filter(
          (c) =>
            !superSets.ids.has(c.agentId) &&
            !superSets.namesLower.has((c.agentName || '').trim().toLowerCase())
        )
        .map((c) => (c.aiAnalysis ? { ...c, aiAnalysis: undefined } : c));
      attendance = attendance.filter(
        (a) =>
          !superSets.ids.has(a.userId) &&
          !superSets.namesLower.has((a.userName || '').trim().toLowerCase())
      );
    }

    const isManagerOrAdmin = auth.user.role === 'admin' || auth.user.role === 'manager';
    const unreadChatRows = (isManagerOrAdmin
      ? await sql`
          SELECT COUNT(*)::int AS cnt
          FROM crm_team_chat
          WHERE sender_role = 'employee' AND read_by_admin = FALSE
        `
      : await sql`
          SELECT COUNT(*)::int AS cnt
          FROM crm_team_chat
          WHERE (agent_id = ${auth.user.id} OR LOWER(agent_name) = LOWER(${auth.user.name}))
            AND sender_role != 'employee'
            AND read_by_agent = FALSE
        `) as { cnt?: number }[];
    const teamChatUnreadCount = Number(unreadChatRows[0]?.cnt ?? 0);

    return NextResponse.json({
      success: true,
      source: 'postgres',
      buildId: BUILD_ID,
      serverNowMs,
      syncCursorMs: serverNowMs,
      dataVersion: syncVersions.data,
      syncVersions,
      users: mapUsersForActor(rawUsers, auth.user),
      leads: (leadRows as Record<string, unknown>[]).map(mapLeadRow),
      calls,
      attendance,
      invoiceRequests: (invoiceRows as Record<string, unknown>[]).map(mapInvoiceRequestRow),
      siteVisits: (visitRows as Record<string, unknown>[]).map(mapSiteVisitRow),
      properties: (propertyRows as Record<string, unknown>[]).map(mapPropertyRow),
      teamChatUnreadCount,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Bootstrap failed';
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}
