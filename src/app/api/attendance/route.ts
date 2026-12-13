import { NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth';
import { ensureDbReady, getSql, hasDatabaseConfigured, mapAttendanceRow, touchDataSyncVersion } from '@/lib/db';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const auth = await requireAuth(request);
    if (auth.error) return auth.error;

    if (!hasDatabaseConfigured()) {
      return NextResponse.json({ success: true, data: [] });
    }
    await ensureDbReady();
    const sql = getSql();
    const rows = (await sql`
      SELECT * FROM crm_attendance ORDER BY date DESC, check_in_time DESC
    `) as Record<string, unknown>[];
    return NextResponse.json({ success: true, data: rows.map(mapAttendanceRow) });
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
    const id = String(body.id || `att-${Date.now()}`);
    const userId = auth.user.role === 'admin' ? String(body.userId || auth.user.id) : auth.user.id;
    const userName = auth.user.role === 'admin' ? String(body.userName || auth.user.name) : auth.user.name;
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

    if (!hasDatabaseConfigured()) {
      return NextResponse.json({
        success: true,
        data: { id, userId, userName, date, checkInTime, checkOutTime, isLate, breaks },
      });
    }

    await ensureDbReady();
    const sql = getSql();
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

    await touchDataSyncVersion(sql);
    return NextResponse.json({ success: true, data: mapAttendanceRow(rows[0]) });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to save attendance';
    return NextResponse.json({ success: false, error: message }, { status: 400 });
  }
}
