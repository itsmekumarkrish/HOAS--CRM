import { NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth';
import { hydrateCallRecordingUrls } from '@/lib/b2';
import {
  collectSuperAdminIdentitySets,
  ensureDbReady,
  getDataSyncVersion,
  getSql,
  hasDatabaseConfigured,
  isSuperAdminUserRow,
  mapAttendanceRow,
  mapCallRow,
  mapInvoiceRequestRow,
  mapLeadRow,
  mapSiteVisitRow,
  mapUsersForActor,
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

    const dataVersion = await getDataSyncVersion(sql);
    const dataChanged = Number.isFinite(sinceVer) && sinceVer > 0 && dataVersion > sinceVer;

    const actorIsSuper = isSuperAdminUser(auth.user);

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
        dataChanged: false,
        userPresence,
      });
    }

    const [userRows, leadRows, callRows, attendanceRows, invoiceRows, visitRows] = await Promise.all([
      sql`SELECT * FROM crm_users ORDER BY created_at ASC`,
      sql`SELECT * FROM crm_leads ORDER BY created_at DESC`,
      sql`SELECT * FROM crm_calls ORDER BY timestamp DESC`,
      sql`SELECT * FROM crm_attendance ORDER BY date DESC, check_in_time DESC`,
      sql`SELECT * FROM crm_invoice_requests ORDER BY created_at DESC`,
      sql`SELECT * FROM crm_site_visits ORDER BY visit_date ASC, visit_time ASC, created_at DESC`,
    ]);

    const rawUsers = userRows as Record<string, unknown>[];
    const superSets = actorIsSuper ? null : collectSuperAdminIdentitySets(rawUsers);
    const users = mapUsersForActor(rawUsers, auth.user);

    let calls = await hydrateCallRecordingUrls(
      (callRows as Record<string, unknown>[]).map(mapCallRow)
    );
    let attendance = (attendanceRows as Record<string, unknown>[]).map(mapAttendanceRow);

    if (superSets) {
      calls = calls.filter(
        (c) =>
          !superSets.ids.has(c.agentId) &&
          !superSets.namesLower.has((c.agentName || '').trim().toLowerCase())
      );
      attendance = attendance.filter(
        (a) =>
          !superSets.ids.has(a.userId) &&
          !superSets.namesLower.has((a.userName || '').trim().toLowerCase())
      );
    }

    return NextResponse.json({
      success: true,
      source: 'postgres',
      buildId: BUILD_ID,
      serverNowMs: Date.now(),
      dataVersion,
      dataChanged: true,
      users,
      leads: (leadRows as Record<string, unknown>[]).map(mapLeadRow),
      calls,
      attendance,
      invoiceRequests: (invoiceRows as Record<string, unknown>[]).map(mapInvoiceRequestRow),
      siteVisits: (visitRows as Record<string, unknown>[]).map(mapSiteVisitRow),
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Sync pulse failed';
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}
