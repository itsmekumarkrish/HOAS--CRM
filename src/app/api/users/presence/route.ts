import { NextResponse } from 'next/server';
import { ensureDbReady, getSql, hasDatabaseConfigured } from '@/lib/db';
import { PresenceStatus } from '@/types/crm';

export const dynamic = 'force-dynamic';

const VALID_STATUSES: PresenceStatus[] = ['online', 'calling', 'idle', 'offline'];

export async function POST(request: Request) {
  try {
    const raw = await request.text();
    const body = raw ? JSON.parse(raw) : {};
    const id = String(body.id || '').trim();
    const statusRaw = String(body.liveStatus || 'online');
    const liveStatus: PresenceStatus = VALID_STATUSES.includes(statusRaw as PresenceStatus)
      ? (statusRaw as PresenceStatus)
      : 'online';

    if (!id) {
      return NextResponse.json({ success: false, error: 'User id is required.' }, { status: 400 });
    }

    if (!hasDatabaseConfigured()) {
      return NextResponse.json({
        success: true,
        id,
        liveStatus,
        lastSeenAt: new Date().toISOString(),
      });
    }

    await ensureDbReady();
    const sql = getSql();
    const nowIso = new Date().toISOString();

    await sql`
      UPDATE crm_users
      SET live_status = ${liveStatus},
          last_seen_at = ${nowIso}
      WHERE id = ${id}
    `;

    return NextResponse.json({
      success: true,
      id,
      liveStatus,
      lastSeenAt: nowIso,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Presence update failed';
    return NextResponse.json({ success: false, error: message }, { status: 400 });
  }
}
