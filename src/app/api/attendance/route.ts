import { NextResponse } from 'next/server';
import { ensureDbReady, getSql, hasDatabaseConfigured, mapAttendanceRow, touchDataSyncVersion } from '@/lib/db';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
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
    const body = await request.json();
    const id = String(body.id || `att-${Date.now()}`);
    const userId = String(body.userId || '');
    const userName = String(body.userName || '');
    const date = String(body.date || '');
    const checkInTime = String(body.checkInTime || new Date().toISOString());
    const checkOutTime = body.checkOutTime ? String(body.checkOutTime) : null;
    const isLate = Boolean(body.isLate);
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
      INSERT INTO crm_attendance (id, user_id, user_name, date, check_in_time, check_out_time, is_late, breaks)
      VALUES (${id}, ${userId}, ${userName}, ${date}, ${checkInTime}, ${checkOutTime}, ${isLate}, ${JSON.stringify(breaks)}::jsonb)
      ON CONFLICT (id) DO UPDATE SET
        check_out_time = EXCLUDED.check_out_time,
        breaks = EXCLUDED.breaks
      RETURNING *
    `) as Record<string, unknown>[];

    await touchDataSyncVersion(sql);
    return NextResponse.json({ success: true, data: mapAttendanceRow(rows[0]) });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to save attendance';
    return NextResponse.json({ success: false, error: message }, { status: 400 });
  }
}
