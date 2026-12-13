import { NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/auth';
import { ensureDbReady, getSql, hasDatabaseConfigured } from '@/lib/db';
import { BgSyncStatus, PresenceStatus } from '@/types/crm';

export const dynamic = 'force-dynamic';

const VALID_STATUSES: PresenceStatus[] = ['online', 'calling', 'idle', 'offline'];
const VALID_BG_SYNC: BgSyncStatus[] = ['active', 'restricted', 'stopped'];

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

    if (!id || id === 'agent-1') {
      return NextResponse.json({ success: false, error: 'Valid User id is required.' }, { status: 400 });
    }

    if (!hasDatabaseConfigured()) {
      return NextResponse.json({
        success: true,
        id,
        liveStatus,
        lastSeenAt: new Date().toISOString(),
        ...(bgSyncStatus ? { bgSyncStatus, bgSyncUpdatedAt: new Date().toISOString() } : {}),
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

    if (bgSyncStatus) {
      await sql`
        UPDATE crm_users
        SET live_status = ${liveStatus},
            last_seen_at = ${nowIso},
            bg_sync_status = ${bgSyncStatus},
            bg_sync_updated_at = ${nowIso}
        WHERE id = ${id}
      `;
    } else {
      await sql`
        UPDATE crm_users
        SET live_status = ${liveStatus},
            last_seen_at = ${nowIso}
        WHERE id = ${id}
      `;
    }

    return NextResponse.json({
      success: true,
      id,
      liveStatus,
      lastSeenAt: nowIso,
      ...(bgSyncStatus ? { bgSyncStatus, bgSyncUpdatedAt: nowIso } : {}),
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Presence update failed';
    return NextResponse.json({ success: false, error: message }, { status: 400 });
  }
}
