import { NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth';
import { hydrateCallRecordingUrls } from '@/lib/b2';
import {
  collectSuperAdminIdentitySets,
  ensureDbReady,
  getSql,
  getSyncVersions,
  hasDatabaseConfigured,
  isSuperAdminUserRow,
  mapAttendanceRow,
  mapCallRow,
  mapInvoiceRequestRow,
  mapLeadRow,
  mapSiteVisitRow,
  mapUsersForActor,
  type SyncScope,
} from '@/lib/db';
import { isSuperAdminUser } from '@/lib/permissions';

export const dynamic = 'force-dynamic';

const BUILD_ID =
  process.env.NEXT_PUBLIC_APP_BUILD ||
  process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) ||
  'live';

export async function GET(request: Request) {
  try {
    const auth = await requireAuth(request);
    if (auth.error) return auth.error;

    const { searchParams } = new URL(request.url);
    const sinceVer = Number(searchParams.get('since') || '0');
    const syncCursorMs = Number(searchParams.get('syncCursorMs') || '0');
    const clientScopes: Partial<Record<SyncScope, number>> = {
      users: Number(searchParams.get('vUsers') || '0') || undefined,
      leads: Number(searchParams.get('vLeads') || '0') || undefined,
      calls: Number(searchParams.get('vCalls') || '0') || undefined,
      attendance: Number(searchParams.get('vAttendance') || '0') || undefined,
      invoices: Number(searchParams.get('vInvoices') || '0') || undefined,
      visits: Number(searchParams.get('vVisits') || '0') || undefined,
    };
    const hasClientScopes = Object.values(clientScopes).some((v) => typeof v === 'number' && v > 0);

    if (!hasDatabaseConfigured()) {
      return NextResponse.json({
        success: true,
        source: 'fallback',
        buildId: BUILD_ID,
        serverNowMs: Date.now(),
        dataVersion: 0,
        dataChanged: false,
      });
    }

    await ensureDbReady();
    const sql = getSql();

    const syncVersions = await getSyncVersions(sql);
    const dataVersion = syncVersions.data;
    const changedScopes = new Set<SyncScope>();
    if (hasClientScopes) {
      const scopes: SyncScope[] = ['users', 'leads', 'calls', 'attendance', 'invoices', 'visits'];
      for (const s of scopes) {
        const cv = clientScopes[s] ?? 0;
        if (cv <= 0 || syncVersions[s] > cv) {
          changedScopes.add(s);
        }
      }
    } else if (Number.isFinite(sinceVer) && sinceVer > 0 && dataVersion > sinceVer) {
      changedScopes.add('users');
      changedScopes.add('leads');
      changedScopes.add('calls');
      changedScopes.add('attendance');
      changedScopes.add('invoices');
      changedScopes.add('visits');
    }

    const dataChanged = changedScopes.size > 0;
    const actorIsSuper = isSuperAdminUser(auth.user);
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

    if (!dataChanged) {
      const presenceRows = (await sql`
        SELECT id, username, role, live_status, last_seen_at, is_active, bg_sync_status, bg_sync_updated_at,
               field_tracking_mode, field_track_now, location_status, location_updated_at
        FROM crm_users
        ORDER BY created_at ASC
      `) as Record<string, unknown>[];

      const userPresence = presenceRows
        .filter((row) => actorIsSuper || !isSuperAdminUserRow(row))
        .map((row) => ({
        id: String(row.id),
        liveStatus:
          row.live_status === 'online' ||
          row.live_status === 'calling' ||
          row.live_status === 'idle'
            ? row.live_status
            : 'offline',
        lastSeenAt: row.last_seen_at ? new Date(String(row.last_seen_at)).toISOString() : undefined,
        isActive: Boolean(row.is_active),
        bgSyncStatus:
          row.bg_sync_status === 'active' ||
          row.bg_sync_status === 'restricted' ||
          row.bg_sync_status === 'stopped'
            ? row.bg_sync_status
            : 'unknown',
        bgSyncUpdatedAt: row.bg_sync_updated_at
          ? new Date(String(row.bg_sync_updated_at)).toISOString()
          : undefined,
        fieldTrackingMode:
          row.field_tracking_mode === 'always' || row.field_tracking_mode === 'on_demand'
            ? row.field_tracking_mode
            : 'off',
        fieldTrackNow: Boolean(row.field_track_now),
        locationStatus:
          row.location_status === 'ok' ||
          row.location_status === 'gps_off' ||
          row.location_status === 'permission_denied' ||
          row.location_status === 'foreground_only' ||
          row.location_status === 'mock_gps'
            ? row.location_status
            : 'unknown',
        locationUpdatedAt: row.location_updated_at
          ? new Date(String(row.location_updated_at)).toISOString()
          : undefined,
      }));

      return NextResponse.json({
        success: true,
        source: 'postgres',
        buildId: BUILD_ID,
        serverNowMs: Date.now(),
        dataVersion,
        syncVersions,
        dataChanged: false,
        userPresence,
        teamChatUnreadCount,
      });
    }

    const serverNowMs = Date.now();
    const useDelta = Number.isFinite(syncCursorMs) && syncCursorMs > 0;
    const cutoffIso = useDelta ? new Date(syncCursorMs - 90_000).toISOString() : null;

    const needUsers = changedScopes.has('users');
    const needLeads = changedScopes.has('leads');
    const needCalls = changedScopes.has('calls');
    const needAttendance = changedScopes.has('attendance');
    const needInvoices = changedScopes.has('invoices');
    const needVisits = changedScopes.has('visits');
    const needSuperIdentityOnly = !needUsers && !actorIsSuper && (needCalls || needAttendance);

    const [
      userRows,
      superIdentRows,
      leadRows,
      callRows,
      attendanceRows,
      invoiceRows,
      visitRows,
    ] = await Promise.all([
      needUsers ? sql`SELECT * FROM crm_users ORDER BY created_at ASC` : Promise.resolve(null),
      needSuperIdentityOnly
        ? sql`SELECT id, username, name, role FROM crm_users`
        : Promise.resolve(null),
      needLeads
        ? cutoffIso
          ? sql`SELECT * FROM crm_leads WHERE updated_at >= ${cutoffIso}::timestamptz ORDER BY created_at DESC`
          : sql`SELECT * FROM crm_leads ORDER BY created_at DESC`
        : Promise.resolve(null),
      needCalls
        ? cutoffIso
          ? sql`SELECT * FROM crm_calls WHERE updated_at >= ${cutoffIso}::timestamptz ORDER BY timestamp DESC`
          : sql`SELECT * FROM crm_calls ORDER BY timestamp DESC`
        : Promise.resolve(null),
      needAttendance
        ? sql`SELECT * FROM crm_attendance ORDER BY date DESC, check_in_time DESC`
        : Promise.resolve(null),
      needInvoices
        ? sql`SELECT * FROM crm_invoice_requests ORDER BY created_at DESC`
        : Promise.resolve(null),
      needVisits
        ? sql`SELECT * FROM crm_site_visits ORDER BY visit_date ASC, visit_time ASC, created_at DESC`
        : Promise.resolve(null),
    ]);

    const rawSuperSource = (userRows || superIdentRows) as Record<string, unknown>[] | null;
    const superSets =
      !actorIsSuper && rawSuperSource ? collectSuperAdminIdentitySets(rawSuperSource) : null;

    const payload: Record<string, unknown> = {
      success: true,
      source: 'postgres',
      buildId: BUILD_ID,
      serverNowMs,
      syncCursorMs: serverNowMs,
      dataVersion,
      syncVersions,
      dataChanged: true,
      teamChatUnreadCount,
    };

    if (userRows) {
      payload.users = mapUsersForActor(userRows as Record<string, unknown>[], auth.user);
    }
    if (leadRows) {
      payload.leads = (leadRows as Record<string, unknown>[]).map(mapLeadRow);
      payload.leadsDelta = Boolean(cutoffIso);
    }
    if (callRows) {
      let calls = await hydrateCallRecordingUrls(
        (callRows as Record<string, unknown>[]).map(mapCallRow)
      );
      if (superSets) {
        calls = calls
          .filter(
            (c) =>
              !superSets.ids.has(c.agentId) &&
              !superSets.namesLower.has((c.agentName || '').trim().toLowerCase())
          )
          .map((c) => (c.aiAnalysis ? { ...c, aiAnalysis: undefined } : c));
      }
      payload.calls = calls;
      payload.callsDelta = Boolean(cutoffIso);
    }
    if (attendanceRows) {
      let attendance = (attendanceRows as Record<string, unknown>[]).map(mapAttendanceRow);
      if (superSets) {
        attendance = attendance.filter(
          (a) =>
            !superSets.ids.has(a.userId) &&
            !superSets.namesLower.has((a.userName || '').trim().toLowerCase())
        );
      }
      payload.attendance = attendance;
    }
    if (invoiceRows) {
      payload.invoiceRequests = (invoiceRows as Record<string, unknown>[]).map(mapInvoiceRequestRow);
    }
    if (visitRows) {
      payload.siteVisits = (visitRows as Record<string, unknown>[]).map(mapSiteVisitRow);
    }

    return NextResponse.json(payload);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Sync pulse failed';
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}
