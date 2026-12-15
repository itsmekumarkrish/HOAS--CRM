import { NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/auth';
import { toIstIsoDate } from '@/lib/dateFilter';
import {
  ensureDbReady,
  getSql,
  hasDatabaseConfigured,
  mapSiteVisitRow,
  mapUserRow,
} from '@/lib/db';
import { resolveEffectiveFieldTracking } from '@/lib/fieldTracking';
import { BgSyncStatus, LocationStatus, PresenceStatus } from '@/types/crm';

export const dynamic = 'force-dynamic';

const VALID_STATUSES: PresenceStatus[] = ['online', 'calling', 'idle', 'offline'];
const VALID_BG_SYNC: BgSyncStatus[] = ['active', 'restricted', 'stopped'];
const VALID_LOC_STATUS: LocationStatus[] = [
  'ok',
  'gps_off',
  'permission_denied',
  'foreground_only',
  'mock_gps',
];

export async function POST(request: Request) {
  try {
    const authUser = await getAuthenticatedUser(request);
    const raw = await request.text();
    const body = raw ? JSON.parse(raw) : {};
    const requestedId = String(body.id || '').trim();
    const id = authUser ? authUser.id : requestedId;
    const statusRaw = String(body.liveStatus || 'online');
    const liveStatus: PresenceStatus = VALID_STATUSES.includes(statusRaw as PresenceStatus)
      ? (statusRaw as PresenceStatus)
      : 'online';
    const bgSyncRaw = typeof body.bgSyncStatus === 'string' ? body.bgSyncStatus.trim() : '';
    const bgSyncStatus: BgSyncStatus | null = VALID_BG_SYNC.includes(bgSyncRaw as BgSyncStatus)
      ? (bgSyncRaw as BgSyncStatus)
      : null;
    const locStatusRaw = typeof body.locationStatus === 'string' ? body.locationStatus.trim() : '';
    const locationStatus: LocationStatus | null = VALID_LOC_STATUS.includes(
      locStatusRaw as LocationStatus
    )
      ? (locStatusRaw as LocationStatus)
      : null;

    if (!id || id === 'agent-1') {
      return NextResponse.json({ success: false, error: 'Valid User id is required.' }, { status: 400 });
    }

    if (!hasDatabaseConfigured()) {
      return NextResponse.json({
        success: true,
        id,
        liveStatus,
        lastSeenAt: new Date().toISOString(),
        shouldTrackLocation: false,
        gpsRequired: false,
        ...(bgSyncStatus ? { bgSyncStatus, bgSyncUpdatedAt: new Date().toISOString() } : {}),
      });
    }

    await ensureDbReady();
    const sql = getSql();
    const todayIst = toIstIsoDate();
    const [userRows, visitRows, attRows] = await Promise.all([
      sql`SELECT * FROM crm_users WHERE id = ${id} AND is_active = TRUE LIMIT 1`,
      sql`SELECT * FROM crm_site_visits WHERE assigned_to_id = ${id} AND visit_date = ${todayIst}`,
      sql`SELECT check_out_time FROM crm_attendance WHERE user_id = ${id} AND date = ${todayIst} ORDER BY check_in_time DESC LIMIT 1`,
    ]);

    if (!userRows[0]) {
      return NextResponse.json({ success: false, error: 'Authentication required' }, { status: 401 });
    }

    const mappedUser = mapUserRow(userRows[0] as Record<string, unknown>);
    const visitsToday = (visitRows as Record<string, unknown>[]).map(mapSiteVisitRow);
    const effective = resolveEffectiveFieldTracking(mappedUser, visitsToday, todayIst);
    const attRow = attRows[0] as { check_out_time?: string | null } | undefined;
    const isCheckedInShift = Boolean(attRow && !attRow.check_out_time);
    const nowIso = new Date().toISOString();

    await sql`
      UPDATE crm_users
      SET live_status = ${liveStatus},
          last_seen_at = ${nowIso},
          bg_sync_status = COALESCE(${bgSyncStatus}, bg_sync_status),
          bg_sync_updated_at = CASE WHEN ${bgSyncStatus !== null} THEN ${nowIso}::timestamptz ELSE bg_sync_updated_at END,
          location_status = COALESCE(${locationStatus}, location_status),
          location_updated_at = CASE WHEN ${locationStatus !== null} THEN ${nowIso}::timestamptz ELSE location_updated_at END
      WHERE id = ${id}
    `;

    return NextResponse.json({
      success: true,
      id,
      liveStatus,
      lastSeenAt: nowIso,
      shouldTrackLocation:
        effective.shouldTrack &&
        (isCheckedInShift ||
          effective.reason === 'admin_track_now' ||
          effective.reason === 'assigned_visit_today'),
      gpsRequired: effective.shouldTrack,
      effectiveReason: effective.reason,
      fieldTrackingMode: mappedUser.fieldTrackingMode || 'off',
      fieldTrackNow: Boolean(mappedUser.fieldTrackNow),
      ...(bgSyncStatus ? { bgSyncStatus, bgSyncUpdatedAt: nowIso } : {}),
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Presence update failed';
    return NextResponse.json({ success: false, error: message }, { status: 400 });
  }
}
