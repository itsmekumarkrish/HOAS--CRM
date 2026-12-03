import { handleSchedule } from '@vercel/schedules';
import {
  ensureDbReady,
  getSql,
  hasDatabaseConfigured,
  mapCallRow,
  mapLeadRow,
} from '@/lib/db';
import { computeIstFollowUps } from '@/lib/followUpSchedule';
import { sendWebPushToTargets } from '@/lib/webPush';

/**
 * Scheduled every 15 minutes via Vercel Schedules to deliver mobile Web Push alerts
 * for due or missed follow-ups even when the browser/PWA is closed.
 */
export const POST = handleSchedule(async () => {
  if (!hasDatabaseConfigured()) return;

  await ensureDbReady();
  const sql = getSql();
  const [leadRows, callRows] = await Promise.all([
    sql`SELECT * FROM crm_leads ORDER BY created_at DESC`,
    sql`SELECT * FROM crm_calls ORDER BY timestamp DESC`,
  ]);

  const leads = (leadRows as Record<string, unknown>[]).map(mapLeadRow);
  const calls = (callRows as Record<string, unknown>[]).map(mapCallRow);
  const nowMs = Date.now();
  const items = computeIstFollowUps(leads, calls, nowMs);

  for (const item of items) {
    if (item.completed) continue;

    let phase: 'due' | 'missed' | null = null;
    if (nowMs >= item.scheduledAtMs - 15 * 60 * 1000 && nowMs < item.scheduledAtMs + 15 * 60 * 1000) {
      phase = 'due';
    } else if (
      nowMs >= item.scheduledAtMs + 15 * 60 * 1000 &&
      nowMs <= item.scheduledAtMs + 12 * 3600 * 1000
    ) {
      phase = 'missed';
    }
    if (!phase) continue;

    const dedupeKey = `${item.leadId}|${item.date}|${item.time24}|${phase}`;
    const inserted = (await sql`
      INSERT INTO crm_followup_notifications (dedupe_key)
      VALUES (${dedupeKey})
      ON CONFLICT (dedupe_key) DO NOTHING
      RETURNING dedupe_key
    `) as Record<string, unknown>[];

    if (inserted.length === 0) continue;

    const title =
      phase === 'due'
        ? `Follow-up Due: ${item.leadName}`
        : `Missed Follow-up: ${item.leadName}`;
    const body =
      phase === 'due'
        ? `${item.timeLabel} (${item.phone}) — ${item.note}`
        : `Scheduled at ${item.timeLabel} (${item.phone}) · Still not called (${item.agentName})`;

    // Push to assigned employee + Admin subscribers
    await Promise.all([
      sendWebPushToTargets(
        { userName: item.agentName },
        {
          title,
          body,
          url: '/?tab=followups',
          tag: `followup-${item.leadId}-${phase}`,
        }
      ),
      sendWebPushToTargets(
        { role: 'admin' },
        {
          title: phase === 'missed' ? `[Admin] Missed: ${item.leadName}` : title,
          body: `${item.agentName} · ${body}`,
          url: '/?tab=followups',
          tag: `followup-admin-${item.leadId}-${phase}`,
        }
      ),
    ]);
  }
});
