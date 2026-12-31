import { handleSchedule } from '@vercel/schedules';
import {
  ensureDbReady,
  getSql,
  hasDatabaseConfigured,
  mapAttendanceRow,
  mapCallRow,
  mapLeadRow,
  mapSiteVisitRow,
  mapUserRow,
  touchDataSyncVersion,
} from '@/lib/db';
import { getIstNowParts } from '@/lib/dateFilter';
import { computeIstFollowUps } from '@/lib/followUpSchedule';
import { formatTimeDisplay, parseTimeTo24h } from '@/lib/followUps';
import { findManagersForEmployee } from '@/lib/permissions';
import { sendWebPushToTargets } from '@/lib/webPush';
import { runAutonomousTeamAudit } from '@/lib/teamCoach';
import { getCloudBackupConfig, runFullGoogleDriveBackup } from '@/lib/googleDriveBackup';
import { getLiveSubscriptionState } from '@/lib/tenantConfig';

/**
 * Scheduled every 15 minutes via Vercel Schedules to deliver mobile Web Push alerts
 * for due or missed follow-ups even when the browser/PWA is closed.
 */
export const POST = handleSchedule(async () => {
  if (!hasDatabaseConfigured()) return;
  const sub = await getLiveSubscriptionState();
  if (!sub.active) return;

  await ensureDbReady();
  const sql = getSql();
  const nowMs = Date.now();
  const istNow = getIstNowParts(new Date(nowMs));
  const todayIst = istNow.iso;
  const istMinutesOfDay = istNow.hours * 60 + istNow.minutes;

  const [leadRows, callRows, visitRows, userRows, attendanceRows] = await Promise.all([
    sql`SELECT * FROM crm_leads ORDER BY created_at DESC`,
    sql`SELECT * FROM crm_calls ORDER BY timestamp DESC`,
    sql`SELECT * FROM crm_site_visits WHERE status IN ('scheduled', 'rescheduled') ORDER BY visit_date ASC, visit_time ASC`,
    sql`SELECT * FROM crm_users WHERE is_active = TRUE`,
    sql`SELECT * FROM crm_attendance WHERE date = ${todayIst} OR check_out_time IS NULL`,
  ]);

  const leads = (leadRows as Record<string, unknown>[]).map(mapLeadRow);
  const calls = (callRows as Record<string, unknown>[]).map(mapCallRow);
  const visits = (visitRows as Record<string, unknown>[]).map(mapSiteVisitRow);
  const allUsers = (userRows as Record<string, unknown>[]).map(mapUserRow);
  const attendanceRecords = (attendanceRows as Record<string, unknown>[]).map(mapAttendanceRow);
  const items = computeIstFollowUps(leads, calls, nowMs);
  const existingDedupe = new Set(
    ((await sql`SELECT dedupe_key FROM crm_followup_notifications`) as { dedupe_key: string }[]).map(
      (r) => r.dedupe_key
    )
  );
  const adminNames = new Set(
    allUsers
      .filter((u) => u.role === 'admin')
      .map((r) => r.name.trim().toLowerCase())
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
      if (phase === 'missed') {
        const teamManagers = findManagersForEmployee(
          allUsers,
          null,
          item.agentName,
          'receiveTeamAlerts'
        );
        for (const mgr of teamManagers) {
          if (mgr.name.trim().toLowerCase() === item.agentName.trim().toLowerCase()) continue;
          pushPromises.push(
            sendWebPushToTargets(
              { userId: mgr.id, userName: mgr.name },
              {
                title: `[Manager] Missed: ${item.leadName}`,
                body: `${item.agentName} · ${body}`,
                url: '/?tab=followups',
                tag: `followup-mgr-${item.leadId}-${mgr.id}`,
              }
            )
          );
        }
      }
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
      if (phase === 'missed') {
        const teamManagers = findManagersForEmployee(
          allUsers,
          visit.assignedToId,
          visit.assignedToName,
          'receiveTeamAlerts'
        );
        for (const mgr of teamManagers) {
          if (mgr.id === visit.assignedToId) continue;
          pushPromises.push(
            sendWebPushToTargets(
              { userId: mgr.id, userName: mgr.name },
              {
                title: `[Manager] Visit Update Pending: ${visit.customerName}`,
                body: `${visit.assignedToName} · ${body}`,
                url: '/?tab=leads',
                tag: `visit-mgr-${visit.id}-${mgr.id}-${phase}`,
              }
            )
          );
        }
      }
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

  // Attendance Option 2: Auto Check-Out open shifts (>= 9:00 PM IST for today, or any prior date)
  let attendanceMutated = false;
  for (const rec of attendanceRecords) {
    if (rec.checkOutTime) continue;
    const isPastDay = rec.date < todayIst;
    const isTodayAfterNinePm = rec.date === todayIst && istMinutesOfDay >= 21 * 60;
    if (!isPastDay && !isTodayAfterNinePm) continue;

    const shiftEndMs = new Date(`${rec.date}T19:00:00+05:30`).getTime();
    const checkInMs = new Date(rec.checkInTime).getTime();
    const autoCheckOutIso = Number.isFinite(shiftEndMs) && shiftEndMs >= checkInMs
      ? new Date(shiftEndMs).toISOString()
      : rec.checkInTime;

    const closedBreaks = (rec.breaks || []).map((b) =>
      b.endTime ? b : { ...b, endTime: autoCheckOutIso }
    );

    const updated = (await sql`
      UPDATE crm_attendance
      SET check_out_time = ${autoCheckOutIso},
          auto_checked_out = TRUE,
          breaks = ${JSON.stringify(closedBreaks)}::jsonb
      WHERE id = ${rec.id} AND check_out_time IS NULL
      RETURNING id
    `) as { id: string }[];

    if (updated.length > 0) {
      attendanceMutated = true;
      const dedupeKey = `att-auto-out|${rec.id}|${rec.date}`;
      if (!existingDedupe.has(dedupeKey)) {
        const res = await sendWebPushToTargets(
          { userId: rec.userId, userName: rec.userName },
          {
            title: 'Auto Checked Out at 7:00 PM',
            body: `Your ${rec.date} shift was automatically closed at 7:00 PM IST.`,
            url: '/?tab=attendance',
            tag: `att-auto-${rec.id}`,
          }
        );
        if ((res?.sent || 0) > 0) {
          await sql`
            INSERT INTO crm_followup_notifications (dedupe_key)
            VALUES (${dedupeKey})
            ON CONFLICT (dedupe_key) DO NOTHING
          `;
        }
      }
    }
  }
  if (attendanceMutated) {
    await touchDataSyncVersion(sql, 'attendance');
  }

  // Attendance Option 1: 9:45 AM - 10:15 AM IST Missed Check-In reminder (non-admin)
  if (istMinutesOfDay >= 9 * 60 + 45 && istMinutesOfDay < 10 * 60 + 15) {
    const checkedInIds = new Set(
      attendanceRecords.filter((r) => r.date === todayIst).map((r) => r.userId)
    );
    const checkedInNames = new Set(
      attendanceRecords
        .filter((r) => r.date === todayIst)
        .map((r) => r.userName.trim().toLowerCase())
    );

    for (const user of allUsers) {
      if (user.role === 'admin') continue;
      if (checkedInIds.has(user.id) || checkedInNames.has(user.name.trim().toLowerCase())) {
        continue;
      }
      const dedupeKey = `att-missed-in|${user.id}|${todayIst}`;
      if (existingDedupe.has(dedupeKey)) continue;

      const res = await sendWebPushToTargets(
        { userId: user.id, userName: user.name },
        {
          title: 'Attendance Reminder',
          body: 'Shift started at 9:30 AM — tap to Check In',
          url: '/?tab=attendance',
          tag: `att-in-${user.id}-${todayIst}`,
        }
      );
      if ((res?.sent || 0) > 0) {
        await sql`
          INSERT INTO crm_followup_notifications (dedupe_key)
          VALUES (${dedupeKey})
          ON CONFLICT (dedupe_key) DO NOTHING
        `;
      }
    }
  }

  // Attendance Option 2: 7:15 PM - 7:45 PM IST Forgot Check-Out reminder (non-admin open shifts)
  if (istMinutesOfDay >= 19 * 60 + 15 && istMinutesOfDay < 19 * 60 + 45) {
    for (const rec of attendanceRecords) {
      if (rec.date !== todayIst || rec.checkOutTime) continue;
      const user = allUsers.find((u) => u.id === rec.userId);
      if (user?.role === 'admin') continue;

      const dedupeKey = `att-missed-out|${rec.userId}|${todayIst}`;
      if (existingDedupe.has(dedupeKey)) continue;

      const res = await sendWebPushToTargets(
        { userId: rec.userId, userName: rec.userName },
        {
          title: 'Check-Out Reminder',
          body: '7:00 PM shift ended — remember to tap Check Out',
          url: '/?tab=attendance',
          tag: `att-out-${rec.userId}-${todayIst}`,
        }
      );
      if ((res?.sent || 0) > 0) {
        await sql`
          INSERT INTO crm_followup_notifications (dedupe_key)
          VALUES (${dedupeKey})
          ON CONFLICT (dedupe_key) DO NOTHING
        `;
      }
    }
  }

  // Nightly Google Drive Full Snapshot + Unmirrored Media Catch-up (>= 9:15 PM IST)
  if (istMinutesOfDay >= 21 * 60 + 15) {
    const driveDedupe = `gdrive-daily-backup|${todayIst}`;
    if (!existingDedupe.has(driveDedupe)) {
      const backupCfg = await getCloudBackupConfig();
      if (backupCfg.autoSnapshotEnabled && backupCfg.webhookUrl && backupCfg.folderId) {
        const res = await runFullGoogleDriveBackup({ maxMediaPerRun: 20 });
        if (res.ok) {
          await sql`
            INSERT INTO crm_followup_notifications (dedupe_key)
            VALUES (${driveDedupe})
            ON CONFLICT (dedupe_key) DO NOTHING
          `;
        }
      }
    }
  }

  // Autonomous Fact-Locked AI Coach audit during work hours (9 AM - 9 PM IST)
  if (istMinutesOfDay >= 9 * 60 && istMinutesOfDay <= 21 * 60) {
    await runAutonomousTeamAudit({ sql }).catch(() => {});
  }
});
