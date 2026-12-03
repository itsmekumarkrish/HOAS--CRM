import { handleSchedule } from '@vercel/schedules';
import {
  ensureDbReady,
  getSql,
  hasDatabaseConfigured,
  mapCallRow,
  mapLeadRow,
  mapSiteVisitRow,
} from '@/lib/db';
import { computeIstFollowUps } from '@/lib/followUpSchedule';
import { formatTimeDisplay, parseTimeTo24h } from '@/lib/followUps';
import { sendWebPushToTargets } from '@/lib/webPush';

/**
 * Scheduled every 15 minutes via Vercel Schedules to deliver mobile Web Push alerts
 * for due or missed follow-ups even when the browser/PWA is closed.
 */
export const POST = handleSchedule(async () => {
  if (!hasDatabaseConfigured()) return;

  await ensureDbReady();
  const sql = getSql();
  const [leadRows, callRows, visitRows] = await Promise.all([
    sql`SELECT * FROM crm_leads ORDER BY created_at DESC`,
    sql`SELECT * FROM crm_calls ORDER BY timestamp DESC`,
    sql`SELECT * FROM crm_site_visits WHERE status IN ('scheduled', 'rescheduled') ORDER BY visit_date ASC, visit_time ASC`,
  ]);

  const leads = (leadRows as Record<string, unknown>[]).map(mapLeadRow);
  const calls = (callRows as Record<string, unknown>[]).map(mapCallRow);
  const visits = (visitRows as Record<string, unknown>[]).map(mapSiteVisitRow);
  const nowMs = Date.now();
  const items = computeIstFollowUps(leads, calls, nowMs);
  const existingDedupe = new Set(
    ((await sql`SELECT dedupe_key FROM crm_followup_notifications`) as { dedupe_key: string }[]).map(
      (r) => r.dedupe_key
    )
  );
  const adminNames = new Set(
    ((await sql`SELECT name FROM crm_users WHERE role = 'admin'`) as { name: string }[]).map((r) =>
      r.name.trim().toLowerCase()
    )
  );

  for (const item of items) {
    if (item.completed) continue;

    let phase: 'due' | 'missed' | null = null;
    if (nowMs >= item.scheduledAtMs - 5 * 60 * 1000 && nowMs < item.scheduledAtMs + 25 * 60 * 1000) {
      phase = 'due';
    } else if (
      nowMs >= item.scheduledAtMs + 25 * 60 * 1000 &&
      nowMs <= item.scheduledAtMs + 12 * 3600 * 1000
    ) {
      phase = 'missed';
    }
    if (!phase) continue;

    const dedupeKey = `${item.leadId}|${item.date}|${item.time24}|${phase}`;
    if (existingDedupe.has(dedupeKey)) continue;

    const title =
      phase === 'due'
        ? `Follow-up Due: ${item.leadName}`
        : `Missed Follow-up: ${item.leadName}`;
    const body =
      phase === 'due'
        ? `${item.timeLabel} (${item.phone}) — ${item.note}`
        : `Scheduled at ${item.timeLabel} (${item.phone}) · Still not called (${item.agentName})`;

    const agentIsAdmin = adminNames.has(item.agentName.trim().toLowerCase());
    const pushPromises = [
      sendWebPushToTargets(
        { role: 'admin' },
        {
          title: phase === 'missed' && !agentIsAdmin ? `[Admin] Missed: ${item.leadName}` : title,
          body: agentIsAdmin ? body : `${item.agentName} · ${body}`,
          url: '/?tab=followups',
          tag: `followup-admin-${item.leadId}-${phase}`,
        }
      ),
    ];
    if (!agentIsAdmin) {
      pushPromises.push(
        sendWebPushToTargets(
          { userName: item.agentName },
          {
            title,
            body,
            url: '/?tab=followups',
            tag: `followup-${item.leadId}-${phase}`,
          }
        )
      );
    }

    const results = await Promise.all(pushPromises);
    const totalSent = results.reduce((sum, r) => sum + (r?.sent || 0), 0);
    if (totalSent > 0) {
      await sql`
        INSERT INTO crm_followup_notifications (dedupe_key)
        VALUES (${dedupeKey})
        ON CONFLICT (dedupe_key) DO NOTHING
      `;
    }
  }

  for (const visit of visits) {
    const { hours, minutes } = parseTimeTo24h(visit.visitTime || '11:00');
    const hh = String(hours).padStart(2, '0');
    const mm = String(minutes).padStart(2, '0');
    const parsedMs = Date.parse(`${visit.visitDate}T${hh}:${mm}:00+05:30`);
    if (!Number.isFinite(parsedMs)) continue;

    let phase: 'due' | 'missed' | null = null;
    if (nowMs >= parsedMs - 5 * 60 * 1000 && nowMs < parsedMs + 25 * 60 * 1000) {
      phase = 'due';
    } else if (nowMs >= parsedMs + 25 * 60 * 1000 && nowMs <= parsedMs + 12 * 3600 * 1000) {
      phase = 'missed';
    }
    if (!phase) continue;

    const dedupeKey = `visit|${visit.id}|${visit.visitDate}|${hh}:${mm}|${phase}`;
    if (existingDedupe.has(dedupeKey)) continue;

    const timeLabel = formatTimeDisplay(visit.visitTime);
    const assigneeIsAdmin = adminNames.has(visit.assignedToName.trim().toLowerCase());
    const title =
      phase === 'due'
        ? `Site Visit Due: ${visit.customerName}`
        : `Visit Update Pending: ${visit.customerName}`;
    const body =
      phase === 'due'
        ? `${timeLabel} (${visit.customerPhone}) · ${visit.locationAddress || visit.propertyInterest || 'Property Visit'}`
        : `Visit was at ${timeLabel} (${visit.assignedToName}) — tap to update completion status`;

    const pushPromises = [
      sendWebPushToTargets(
        { role: 'admin' },
        {
          title: phase === 'missed' && !assigneeIsAdmin ? `[Admin] Visit Update Pending: ${visit.customerName}` : title,
          body: assigneeIsAdmin ? body : `${visit.assignedToName} · ${body}`,
          url: '/?tab=leads',
          tag: `visit-admin-${visit.id}-${phase}`,
        }
      ),
    ];
    if (!assigneeIsAdmin) {
      pushPromises.push(
        sendWebPushToTargets(
          { userId: visit.assignedToId, userName: visit.assignedToName },
          {
            title,
            body,
            url: '/?tab=leads',
            tag: `visit-${visit.id}-${phase}`,
          }
        )
      );
    }

    const results = await Promise.all(pushPromises);
    const totalSent = results.reduce((sum, r) => sum + (r?.sent || 0), 0);
    if (totalSent > 0) {
      await sql`
        INSERT INTO crm_followup_notifications (dedupe_key)
        VALUES (${dedupeKey})
        ON CONFLICT (dedupe_key) DO NOTHING
      `;
    }
  }
});
