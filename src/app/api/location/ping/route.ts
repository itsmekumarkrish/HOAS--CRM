import { NextResponse } from 'next/server';
import { getAuthenticatedUser, requireAuth } from '@/lib/auth';
import { toIstIsoDate } from '@/lib/dateFilter';
import {
  ensureDbReady,
  getSql,
  hasDatabaseConfigured,
  mapLocationPingRow,
  mapSiteVisitRow,
  mapUserRow,
  touchDataSyncVersion,
} from '@/lib/db';
import {
  buildDailyRouteSummary,
  downsampleRoutePoints,
  resolveEffectiveFieldTracking,
  reverseGeocodeBestEffort,
} from '@/lib/fieldTracking';
import { getScopedUsersForActor, hasManagerPermission, isSuperAdminUser, sanitizeManagedAgentIds } from '@/lib/permissions';
import { sendWebPushToTargets } from '@/lib/webPush';
import { FieldTrackingMode, LocationStatus } from '@/types/crm';

export const dynamic = 'force-dynamic';

const VALID_LOC_STATUS: LocationStatus[] = [
  'ok',
  'gps_off',
  'permission_denied',
  'foreground_only',
  'mock_gps',
  'unknown',
];

/**
 * GET /api/location/ping
 * Admin or permitted Manager fetches live field positions, today's trail for a user,
 * and GPS tamper / off alerts.
 */
export async function GET(request: Request) {
  try {
    const auth = await requireAuth(request);
    if (auth.error) return auth.error;

    const isAdmin = auth.user.role === 'admin';
    const canViewTeam =
      isAdmin ||
      hasManagerPermission(auth.user, 'viewTeamAttendance') ||
      hasManagerPermission(auth.user, 'manageTeamVisits');

    if (!canViewTeam) {
      return NextResponse.json({ success: false, error: 'Forbidden' }, { status: 403 });
    }

    if (!hasDatabaseConfigured()) {
      return NextResponse.json({ success: true, users: [], pings: [], tamperEvents: [] });
    }

    await ensureDbReady();
    const sql = getSql();
    const url = new URL(request.url);
    const targetUserId = (url.searchParams.get('userId') || '').trim();
    const dateIst = (url.searchParams.get('date') || toIstIsoDate()).trim();

    const [userRows, visitRows] = await Promise.all([
      sql`SELECT * FROM crm_users WHERE is_active = TRUE ORDER BY name ASC`,
      sql`SELECT * FROM crm_site_visits WHERE visit_date = ${dateIst}`,
    ]);

    const allUsers = (userRows as Record<string, unknown>[]).map(mapUserRow);
    const visitsToday = (visitRows as Record<string, unknown>[]).map(mapSiteVisitRow);
    const scopedUsers = getScopedUsersForActor(auth.user, allUsers, 'viewTeamAttendance').filter(
      (u) => u.role !== 'admin'
    );

    const enrichedUsers = scopedUsers.map((u) => {
      const effective = resolveEffectiveFieldTracking(u, visitsToday, dateIst);
      return {
        ...u,
        effectiveShouldTrack: effective.shouldTrack,
        effectiveTrackReason: effective.reason,
      };
    });

    const allowedIds = new Set(scopedUsers.map((u) => u.id));
    const allowedIdList = Array.from(allowedIds);
    const istStartMs = new Date(`${dateIst}T00:00:00+05:30`).getTime();
    const startUtcIso = Number.isFinite(istStartMs)
      ? new Date(istStartMs).toISOString()
      : new Date(`${toIstIsoDate()}T00:00:00+05:30`).toISOString();
    const endUtcIso = new Date(new Date(startUtcIso).getTime() + 24 * 60 * 60 * 1000).toISOString();

    let allDatePings: ReturnType<typeof mapLocationPingRow>[] = [];
    if (allowedIdList.length > 0) {
      const datePingRows = (await sql`
        SELECT id, user_id, lat, lng, accuracy_m, address_text, battery_pct, event_type, is_mock, recorded_at
        FROM crm_location_pings
        WHERE user_id = ANY(${allowedIdList})
          AND recorded_at >= ${startUtcIso}::timestamptz
          AND recorded_at < ${endUtcIso}::timestamptz
        ORDER BY recorded_at ASC
        LIMIT 25000
      `) as Record<string, unknown>[];
      allDatePings = datePingRows.map(mapLocationPingRow);
    }

    const pingsByUser = new Map<string, ReturnType<typeof mapLocationPingRow>[]>();
    for (const p of allDatePings) {
      const arr = pingsByUser.get(p.userId);
      if (arr) arr.push(p);
      else pingsByUser.set(p.userId, [p]);
    }

    let pings: ReturnType<typeof mapLocationPingRow>[] = [];
    if (targetUserId && allowedIds.has(targetUserId)) {
      pings = pingsByUser.get(targetUserId) || [];
      if (pings.length >= 5000) {
        pings = pings.slice(-5000);
      }
    }

    const dailySummaries = scopedUsers.map((u) =>
      buildDailyRouteSummary(u.id, pingsByUser.get(u.id) || [])
    );

    const teamRoutes = scopedUsers
      .map((u) => ({
        userId: u.id,
        points: downsampleRoutePoints(pingsByUser.get(u.id) || []),
      }))
      .filter((tr) => tr.points.length > 0);

    const tamperRows = (await sql`
      SELECT * FROM crm_location_pings
      WHERE event_type IN ('gps_off', 'gps_on', 'mock_detected')
        AND recorded_at >= ${startUtcIso}::timestamptz
        AND recorded_at < ${endUtcIso}::timestamptz
      ORDER BY recorded_at DESC
      LIMIT 60
    `) as Record<string, unknown>[];

    const tamperEvents = tamperRows
      .map(mapLocationPingRow)
      .filter((e) => allowedIds.has(e.userId));

    return NextResponse.json({
      success: true,
      dateIst,
      users: enrichedUsers,
      pings,
      dailySummaries,
      teamRoutes,
      tamperEvents,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to fetch field locations';
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}

/**
 * POST /api/location/ping
 * Called by Android APK foreground service or Web check-in to record a GPS ping
 * or report GPS_OFF / PERMISSION_DENIED / MOCK_GPS tamper events.
 */
export async function POST(request: Request) {
  try {
    const authUser = await getAuthenticatedUser(request);
    const raw = await request.text();
    const body = raw ? JSON.parse(raw) : {};
    const requestedId = String(body.id || '').trim();
    const id = authUser ? authUser.id : requestedId;

    if (!id || id === 'agent-1') {
      return NextResponse.json({ success: false, error: 'Valid User id required.' }, { status: 400 });
    }

    if (!hasDatabaseConfigured()) {
      return NextResponse.json({
        success: true,
        shouldTrackLocation: false,
        fieldTrackingMode: 'off',
        fieldTrackNow: false,
      });
    }

    await ensureDbReady();
    const sql = getSql();
    const todayIst = toIstIsoDate();

    const [userRows, visitRows, attendanceRows] = await Promise.all([
      sql`SELECT * FROM crm_users WHERE id = ${id} AND is_active = TRUE LIMIT 1`,
      sql`SELECT * FROM crm_site_visits WHERE assigned_to_id = ${id} AND visit_date = ${todayIst}`,
      sql`SELECT check_out_time FROM crm_attendance WHERE user_id = ${id} AND date = ${todayIst} ORDER BY check_in_time DESC LIMIT 1`,
    ]);

    const userRow = userRows[0] as Record<string, unknown> | undefined;
    if (!userRow) {
      return NextResponse.json({ success: false, error: 'User not found or inactive.' }, { status: 401 });
    }

    const mappedUser = mapUserRow(userRow);
    const visitsToday = (visitRows as Record<string, unknown>[]).map(mapSiteVisitRow);
    const effective = resolveEffectiveFieldTracking(mappedUser, visitsToday, todayIst);
    const attRow = attendanceRows[0] as { check_out_time?: string | null } | undefined;
    const isCheckedInShift = Boolean(attRow && !attRow.check_out_time);

    const isMock = Boolean(body.isMock);
    const rawLocStatus = String(body.locationStatus || 'ok').trim();
    let locStatus: LocationStatus = VALID_LOC_STATUS.includes(rawLocStatus as LocationStatus)
      ? (rawLocStatus as LocationStatus)
      : 'ok';
    if (isMock) locStatus = 'mock_gps';

    const lat = body.lat !== undefined && body.lat !== null ? Number(body.lat) : NaN;
    const lng = body.lng !== undefined && body.lng !== null ? Number(body.lng) : NaN;
    const hasCoords = Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;

    const accuracyM =
      body.accuracyM !== undefined && body.accuracyM !== null && Number.isFinite(Number(body.accuracyM))
        ? Math.max(0, Math.round(Number(body.accuracyM)))
        : null;
    const batteryPct =
      body.batteryPct !== undefined && body.batteryPct !== null && Number.isFinite(Number(body.batteryPct))
        ? Math.max(0, Math.min(100, Math.round(Number(body.batteryPct))))
        : null;

    const eventTypeRaw = String(body.eventType || 'ping').trim();
    let eventType: 'ping' | 'gps_off' | 'gps_on' | 'mock_detected' | 'checkin_pin' | 'shop_visit' =
      eventTypeRaw === 'gps_off' ||
      eventTypeRaw === 'gps_on' ||
      eventTypeRaw === 'mock_detected' ||
      eventTypeRaw === 'checkin_pin' ||
      eventTypeRaw === 'shop_visit'
        ? eventTypeRaw
        : 'ping';

    if (isMock) eventType = 'mock_detected';
    else if (locStatus === 'gps_off' || locStatus === 'permission_denied') eventType = 'gps_off';

    const prevStatus = mappedUser.locationStatus || 'unknown';
    const nowIso = new Date().toISOString();

    let addressText = typeof body.addressText === 'string' ? body.addressText.trim() : '';
    if (hasCoords && !addressText) {
      // Only reverse-geocode when no address exists or >120m moved from last stored pin to avoid rate limits
      const movedFar =
        mappedUser.lastLat === undefined ||
        mappedUser.lastLng === undefined ||
        Math.abs(mappedUser.lastLat - lat) > 0.0012 ||
        Math.abs(mappedUser.lastLng - lng) > 0.0012;
      if (movedFar || !mappedUser.lastAddress) {
        addressText = await reverseGeocodeBestEffort(lat, lng);
      } else {
        addressText = mappedUser.lastAddress;
      }
    }

    if (hasCoords) {
      await sql`
        UPDATE crm_users
        SET
          location_status = ${locStatus},
          location_updated_at = ${nowIso},
          last_lat = ${lat},
          last_lng = ${lng},
          last_accuracy_m = ${accuracyM},
          last_address = ${addressText || null},
          last_battery_pct = ${batteryPct}
        WHERE id = ${id}
      `;
      await sql`
        INSERT INTO crm_location_pings (
          user_id, lat, lng, accuracy_m, address_text, battery_pct, event_type, is_mock, recorded_at
        )
        VALUES (
          ${id}, ${lat}, ${lng}, ${accuracyM}, ${addressText || null}, ${batteryPct}, ${eventType}, ${isMock}, ${nowIso}
        )
      `;
    } else {
      await sql`
        UPDATE crm_users
        SET
          location_status = ${locStatus},
          location_updated_at = ${nowIso},
          last_battery_pct = COALESCE(${batteryPct}, last_battery_pct)
        WHERE id = ${id}
      `;
      if (eventType === 'gps_off' || eventType === 'mock_detected') {
        const lastLat = mappedUser.lastLat ?? 0;
        const lastLng = mappedUser.lastLng ?? 0;
        await sql`
          INSERT INTO crm_location_pings (
            user_id, lat, lng, accuracy_m, address_text, battery_pct, event_type, is_mock, recorded_at
          )
          VALUES (
            ${id}, ${lastLat}, ${lastLng}, NULL, ${mappedUser.lastAddress || null}, ${batteryPct}, ${eventType}, ${isMock}, ${nowIso}
          )
        `;
      }
    }

    // Push alert to Admin if active field tracking is ON and employee turns GPS OFF or uses Fake GPS
    const becameAlert =
      effective.shouldTrack &&
      ((locStatus === 'gps_off' && prevStatus !== 'gps_off') ||
        (locStatus === 'mock_gps' && prevStatus !== 'mock_gps') ||
        (locStatus === 'permission_denied' && prevStatus !== 'permission_denied'));

    if (becameAlert) {
      const alertTitle =
        locStatus === 'mock_gps'
          ? `Fake GPS Alert: ${mappedUser.name}`
          : `GPS Turned OFF: ${mappedUser.name}`;
      const alertBody =
        locStatus === 'mock_gps'
          ? `${mappedUser.name} has Mock / Fake GPS active during field duty.`
          : `${mappedUser.name} turned off phone Location while field tracking is ON.`;
      await sendWebPushToTargets(
        { role: 'admin' },
        { title: alertTitle, body: alertBody, url: '/?tab=field', tag: `loc-alert-${id}` }
      ).catch(() => undefined);
    }

    return NextResponse.json({
      success: true,
      shouldTrackLocation: effective.shouldTrack && (isCheckedInShift || effective.reason === 'admin_track_now' || effective.reason === 'assigned_visit_today'),
      effectiveReason: effective.reason,
      fieldTrackingMode: mappedUser.fieldTrackingMode || 'off',
      fieldTrackNow: Boolean(mappedUser.fieldTrackNow),
      gpsRequired: effective.shouldTrack,
      locationStatus: locStatus,
      addressText: addressText || undefined,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Location update failed';
    return NextResponse.json({ success: false, error: message }, { status: 400 });
  }
}

/**
 * PATCH /api/location/ping
 * Admin or permitted Manager updates an employee's Field Tracking Mode or flips Track Now ON/OFF.
 */
export async function PATCH(request: Request) {
  try {
    const auth = await requireAuth(request);
    if (auth.error) return auth.error;

    const isAdmin = auth.user.role === 'admin';
    const canManage =
      isAdmin ||
      hasManagerPermission(auth.user, 'manageTeamVisits') ||
      hasManagerPermission(auth.user, 'editTeamAttendance');

    if (!canManage) {
      return NextResponse.json({ success: false, error: 'Forbidden' }, { status: 403 });
    }

    const body = await request.json();
    const userId = String(body.userId || '').trim();
    if (!userId) {
      return NextResponse.json({ success: false, error: 'userId is required' }, { status: 400 });
    }

    if (!hasDatabaseConfigured()) {
      return NextResponse.json({ success: true });
    }

    await ensureDbReady();
    const sql = getSql();
    const targetRows = (await sql`
      SELECT * FROM crm_users WHERE id = ${userId} LIMIT 1
    `) as Record<string, unknown>[];
    if (!targetRows[0]) {
      return NextResponse.json({ success: false, error: 'User not found' }, { status: 404 });
    }
    const target = mapUserRow(targetRows[0]);
    if (isSuperAdminUser(target) && !isSuperAdminUser(auth.user)) {
      return NextResponse.json({ success: false, error: 'Super Admin account is protected.' }, { status: 403 });
    }
    const allowedTeamIds = new Set(sanitizeManagedAgentIds(auth.user.managedAgentIds));
    if (!isAdmin && target.id !== auth.user.id && !allowedTeamIds.has(target.id)) {
      return NextResponse.json({ success: false, error: 'Forbidden for this employee' }, { status: 403 });
    }

    if (body.fieldTrackingMode !== undefined) {
      const raw = String(body.fieldTrackingMode);
      const nextMode: FieldTrackingMode =
        raw === 'always' || raw === 'on_demand' ? raw : 'off';
      await sql`
        UPDATE crm_users SET field_tracking_mode = ${nextMode} WHERE id = ${userId}
      `;
    }

    if (body.fieldTrackNow !== undefined) {
      await sql`
        UPDATE crm_users SET field_track_now = ${Boolean(body.fieldTrackNow)} WHERE id = ${userId}
      `;
    }

    await touchDataSyncVersion(sql, 'users');
    const updatedRows = (await sql`SELECT * FROM crm_users WHERE id = ${userId} LIMIT 1`) as Record<
      string,
      unknown
    >[];

    return NextResponse.json({
      success: true,
      user: updatedRows[0] ? mapUserRow(updatedRows[0]) : target,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to update field tracking setting';
    return NextResponse.json({ success: false, error: message }, { status: 400 });
  }
}
