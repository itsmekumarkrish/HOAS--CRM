import { NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth';
import { collectSuperAdminIdentitySets, ensureDbReady, getSql, hasDatabaseConfigured, mapAttendanceRow, touchDataSyncVersion } from '@/lib/db';
import { hasManagerPermission, isSuperAdminUser, sanitizeManagedAgentIds } from '@/lib/permissions';
import { scheduleLiveDriveSync } from '@/lib/googleDriveBackup';
import { CRMUser } from '@/types/crm';

export const dynamic = 'force-dynamic';

function canActorEditTargetAttendance(actor: CRMUser, targetUserId: string): boolean {
  if (actor.role === 'admin') return true;
  if (actor.role === 'manager' && hasManagerPermission(actor, 'editTeamAttendance')) {
    if (!targetUserId || targetUserId === actor.id) return false;
    return sanitizeManagedAgentIds(actor.managedAgentIds).includes(targetUserId);
  }
  return false;
}

export async function GET(request: Request) {
  try {
    const auth = await requireAuth(request);
    if (auth.error) return auth.error;

    if (!hasDatabaseConfigured()) {
      return NextResponse.json({ success: true, data: [] });
    }
    await ensureDbReady();
    const sql = getSql();
    const [rows, userRows] = await Promise.all([
      sql`SELECT * FROM crm_attendance ORDER BY date DESC, check_in_time DESC`,
      sql`SELECT id, username, name, role FROM crm_users`,
    ]);
    let attendance = (rows as Record<string, unknown>[]).map(mapAttendanceRow);
    if (!isSuperAdminUser(auth.user)) {
      const superSets = collectSuperAdminIdentitySets(userRows as Record<string, unknown>[]);
      attendance = attendance.filter(
        (a) =>
          !superSets.ids.has(a.userId) &&
          !superSets.namesLower.has((a.userName || '').trim().toLowerCase())
      );
    }
    return NextResponse.json({ success: true, data: attendance });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to load attendance';
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const auth = await requireAuth(request);
    if (auth.error) return auth.error;

    const body = await request.json();
    const requestedUserId = String(body.userId || auth.user.id);
    const isAdminEdit = Boolean(body.adminEdit);
    const canEditRequested =
      requestedUserId === auth.user.id && !isAdminEdit
        ? true
        : canActorEditTargetAttendance(auth.user, requestedUserId);

    if (requestedUserId !== auth.user.id && !canEditRequested) {
      return NextResponse.json(
        { success: false, error: 'You do not have permission to edit attendance for this employee.' },
        { status: 403 }
      );
    }

    const userId = isAdminEdit && canEditRequested ? requestedUserId : auth.user.id;
    const userName =
      isAdminEdit && canEditRequested ? String(body.userName || auth.user.name) : auth.user.name;
    const date = String(body.date || '');
    const checkInTime = String(body.checkInTime || new Date().toISOString());
    const checkOutTime = body.checkOutTime ? String(body.checkOutTime) : null;
    const isLate = Boolean(body.isLate);
    const autoCheckedOut = Boolean(body.autoCheckedOut);
    const breaks = Array.isArray(body.breaks) ? body.breaks : [];

    if (!userId || !date) {
      return NextResponse.json(
        { success: false, error: 'userId and date are required.' },
        { status: 400 }
      );
    }

    let id = String(body.id || `att-${Date.now()}`);

    if (!hasDatabaseConfigured()) {
      return NextResponse.json({
        success: true,
        data: { id, userId, userName, date, checkInTime, checkOutTime, isLate, autoCheckedOut, breaks },
      });
    }

    await ensureDbReady();
    const sql = getSql();

    if (isAdminEdit && canEditRequested) {
      const existingRows = (await sql`
        SELECT id FROM crm_attendance
        WHERE id = ${id} OR (user_id = ${userId} AND date = ${date})
        LIMIT 1
      `) as { id: string }[];
      if (existingRows[0]?.id) {
        id = existingRows[0].id;
      }

      const rows = (await sql`
        INSERT INTO crm_attendance (id, user_id, user_name, date, check_in_time, check_out_time, is_late, auto_checked_out, breaks)
        VALUES (${id}, ${userId}, ${userName}, ${date}, ${checkInTime}, ${checkOutTime}, ${isLate}, ${autoCheckedOut}, ${JSON.stringify(breaks)}::jsonb)
        ON CONFLICT (id) DO UPDATE SET
          user_name = EXCLUDED.user_name,
          check_in_time = EXCLUDED.check_in_time,
          check_out_time = EXCLUDED.check_out_time,
          is_late = EXCLUDED.is_late,
          auto_checked_out = EXCLUDED.auto_checked_out,
          breaks = CASE
            WHEN jsonb_array_length(EXCLUDED.breaks) >= jsonb_array_length(crm_attendance.breaks) THEN EXCLUDED.breaks
            ELSE crm_attendance.breaks
          END
        RETURNING *
      `) as Record<string, unknown>[];

      await touchDataSyncVersion(sql, 'attendance');
      const savedAdminRec = mapAttendanceRow(rows[0]);
      scheduleLiveDriveSync(() => [{ type: 'attendance', record: savedAdminRec }]);
      return NextResponse.json({ success: true, data: savedAdminRec });
    }

    const rows = (await sql`
      INSERT INTO crm_attendance (id, user_id, user_name, date, check_in_time, check_out_time, is_late, auto_checked_out, breaks)
      VALUES (${id}, ${userId}, ${userName}, ${date}, ${checkInTime}, ${checkOutTime}, ${isLate}, ${autoCheckedOut}, ${JSON.stringify(breaks)}::jsonb)
      ON CONFLICT (id) DO UPDATE SET
        check_out_time = CASE
          WHEN EXCLUDED.check_out_time IS NOT NULL THEN EXCLUDED.check_out_time
          ELSE crm_attendance.check_out_time
        END,
        auto_checked_out = CASE
          WHEN EXCLUDED.check_out_time IS NOT NULL THEN EXCLUDED.auto_checked_out
          ELSE crm_attendance.auto_checked_out
        END,
        breaks = CASE
          WHEN jsonb_array_length(EXCLUDED.breaks) >= jsonb_array_length(crm_attendance.breaks) THEN EXCLUDED.breaks
          ELSE crm_attendance.breaks
        END
      RETURNING *
    `) as Record<string, unknown>[];

    await touchDataSyncVersion(sql, 'attendance');
    const savedRec = mapAttendanceRow(rows[0]);
    scheduleLiveDriveSync(() => [{ type: 'attendance', record: savedRec }]);
    return NextResponse.json({ success: true, data: savedRec });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to save attendance';
    return NextResponse.json({ success: false, error: message }, { status: 400 });
  }
}

export async function DELETE(request: Request) {
  try {
    const auth = await requireAuth(request);
    if (auth.error) return auth.error;

    const { searchParams } = new URL(request.url);
    const id = String(searchParams.get('id') || '').trim();
    const userId = String(searchParams.get('userId') || '').trim();
    const date = String(searchParams.get('date') || '').trim();

    if (!userId && !id) {
      return NextResponse.json(
        { success: false, error: 'userId or id is required.' },
        { status: 400 }
      );
    }

    if (!hasDatabaseConfigured()) {
      return NextResponse.json({ success: true });
    }

    await ensureDbReady();
    const sql = getSql();

    let targetUserId = userId;
    if (!targetUserId && id) {
      const lookup = (await sql`SELECT user_id FROM crm_attendance WHERE id = ${id} LIMIT 1`) as {
        user_id: string;
      }[];
      targetUserId = lookup[0]?.user_id || '';
    }

    if (!canActorEditTargetAttendance(auth.user, targetUserId)) {
      return NextResponse.json(
        { success: false, error: 'You do not have permission to clear attendance for this employee.' },
        { status: 403 }
      );
    }

    if (userId && date) {
      await sql`DELETE FROM crm_attendance WHERE user_id = ${userId} AND date = ${date}`;
    } else if (id) {
      await sql`DELETE FROM crm_attendance WHERE id = ${id}`;
    }

    await touchDataSyncVersion(sql, 'attendance');
    return NextResponse.json({ success: true });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to delete attendance';
    return NextResponse.json({ success: false, error: message }, { status: 400 });
  }
}
