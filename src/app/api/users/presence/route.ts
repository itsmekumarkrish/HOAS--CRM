import { NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/auth';
import { ensureDbReady, getSql, hasDatabaseConfigured } from '@/lib/db';
import { PresenceStatus } from '@/types/crm';

export const dynamic = 'force-dynamic';

const VALID_STATUSES: PresenceStatus[] = ['online', 'calling', 'idle', 'offline'];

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

    if (!id || id === 'agent-1') {
      return NextResponse.json({ success: false, error: 'Valid User id is required.' }, { status: 400 });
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
    if (!authUser) {
      // Allow background Android v1.5.x workers only for active employee IDs until v1.6.0 Bearer token lands
      const activeRows = (await sql`
        SELECT id FROM crm_users WHERE id = ${id} AND is_active = TRUE LIMIT 1
      `) as { id: string }[];
      if (!activeRows[0]) {
        return NextResponse.json({ success: false, error: 'Authentication required' }, { status: 401 });
      }
    }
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
