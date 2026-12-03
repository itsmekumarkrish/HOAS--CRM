import { NextResponse } from 'next/server';
import {
  ensureDbReady,
  getSql,
  hasDatabaseConfigured,
  mapCallRow,
  mapLeadRow,
} from '@/lib/db';
import { computeIstFollowUps } from '@/lib/followUpSchedule';

export const dynamic = 'force-dynamic';

/**
 * Returns active pending follow-ups for an agent so the Android APK can schedule exact AlarmManager alerts.
 */
export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const agentName = (searchParams.get('agentName') || '').trim();
    const role = (searchParams.get('role') || 'employee').trim().toLowerCase();

    if (!hasDatabaseConfigured()) {
      return NextResponse.json({ success: true, reminders: [] });
    }

    await ensureDbReady();
    const sql = getSql();
    const [leadRows, callRows] = await Promise.all([
      sql`SELECT * FROM crm_leads ORDER BY created_at DESC`,
      sql`SELECT * FROM crm_calls ORDER BY timestamp DESC`,
    ]);

    const leads = (leadRows as Record<string, unknown>[]).map(mapLeadRow);
    const calls = (callRows as Record<string, unknown>[]).map(mapCallRow);
    const nowMs = Date.now();
    const all = computeIstFollowUps(leads, calls, nowMs);

    const reminders = all.filter((item) => {
      if (item.completed) return false;
      // Keep future reminders + overdue items from the last 12 hours
      if (item.scheduledAtMs < nowMs - 12 * 3600 * 1000) return false;
      if (role === 'admin' || !agentName) return true;
      return item.agentName.trim().toLowerCase() === agentName.toLowerCase();
    });

    return NextResponse.json({
      success: true,
      serverNowMs: nowMs,
      reminders,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to load agent follow-ups';
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}
