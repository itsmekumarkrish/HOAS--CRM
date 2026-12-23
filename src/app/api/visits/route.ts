import { NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth';
import {
  ensureDbReady,
  getSql,
  hasDatabaseConfigured,
  mapLeadRow,
  mapSiteVisitRow,
  mapUserRow,
  touchDataSyncVersion,
} from '@/lib/db';
import { formatTimeDisplay } from '@/lib/followUps';
import {
  findManagersForEmployee,
  getScopedUsersForActor,
  hasManagerPermission,
  matchesScopedUser,
} from '@/lib/permissions';
import { RUNO_DISPOSITIONS } from '@/lib/mockData';
import { sendWebPushToTargets } from '@/lib/webPush';
import { sanitizeMapUrl } from '@/lib/visitLocation';
import { DriveSyncEvent, scheduleLiveDriveSync } from '@/lib/googleDriveBackup';
import { RunoDisposition, SiteVisit, SiteVisitStatus } from '@/types/crm';

export const dynamic = 'force-dynamic';

const VALID_VISIT_STATUSES = new Set<SiteVisitStatus>([
  'scheduled',
  'completed',
  'rescheduled',
  'no_show',
  'cancelled',
]);

const VALID_OUTCOMES = new Set<RunoDisposition>([
  'interested_hot',
  'site_visit_scheduled',
  'follow_up',
  'rnr',
  'busy',
  'budget_mismatch',
  'not_interested',
  'closed_won',
]);

export async function GET(request: Request) {
  try {
    const auth = await requireAuth(request);
    if (auth.error) return auth.error;

    if (!hasDatabaseConfigured()) {
      return NextResponse.json({ success: true, data: [] });
    }

    await ensureDbReady();
    const sql = getSql();

    let rows: Record<string, unknown>[];
    if (auth.user.role === 'admin') {
      rows = (await sql`
        SELECT * FROM crm_site_visits
        ORDER BY visit_date ASC, visit_time ASC, created_at DESC
      `) as Record<string, unknown>[];
    } else if (auth.user.role === 'manager' && hasManagerPermission(auth.user, 'manageTeamVisits')) {
      const userRows = (await sql`SELECT * FROM crm_users WHERE is_active = TRUE`) as Record<
        string,
        unknown
      >[];
      const allUsers = userRows.map(mapUserRow);
      const scopedUsers = getScopedUsersForActor(auth.user, allUsers, 'manageTeamVisits');
      const allVisitsRows = (await sql`
        SELECT * FROM crm_site_visits
        ORDER BY visit_date ASC, visit_time ASC, created_at DESC
      `) as Record<string, unknown>[];
      rows = allVisitsRows.filter((r) => {
        const v = mapSiteVisitRow(r);
        return (
          matchesScopedUser(scopedUsers, v.assignedToId, v.assignedToName) ||
          matchesScopedUser(scopedUsers, v.assignedById, v.assignedByName)
        );
      });
    } else {
      rows = (await sql`
        SELECT * FROM crm_site_visits
        WHERE assigned_to_id = ${auth.user.id}
           OR LOWER(assigned_to_name) = LOWER(${auth.user.name})
           OR assigned_by_id = ${auth.user.id}
        ORDER BY visit_date ASC, visit_time ASC, created_at DESC
      `) as Record<string, unknown>[];
    }

    return NextResponse.json({
      success: true,
      data: rows.map(mapSiteVisitRow),
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to load site visits';
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const auth = await requireAuth(request);
    if (auth.error) return auth.error;

    const body = await request.json();
    const leadId = String(body.leadId || '').trim();
    const customerName = String(body.customerName || '').trim();
    const customerPhone = String(body.customerPhone || '').trim();
    const visitDate = String(body.visitDate || '').trim();
    const visitTime = String(body.visitTime || '11:00').trim();
    const propertyInterest = body.propertyInterest ? String(body.propertyInterest).trim() : '';
    const locationAddress = body.locationAddress ? String(body.locationAddress).trim() : '';
    const rawLocationUrl = body.locationUrl ? String(body.locationUrl).trim() : '';
    const locationUrl = sanitizeMapUrl(rawLocationUrl) || '';
    if (rawLocationUrl && !locationUrl) {
      return NextResponse.json(
        { success: false, error: 'Enter a valid Google Maps link (https://maps.google.com/... or maps.app.goo.gl/...).' },
        { status: 400 }
      );
    }
    const locationNotes = body.locationNotes ? String(body.locationNotes).trim() : '';
    const requestedAssigneeId = body.assignedToId ? String(body.assignedToId).trim() : auth.user.id;

    if (!leadId || !customerName || !customerPhone) {
      return NextResponse.json(
        { success: false, error: 'leadId, customerName and customerPhone are required.' },
        { status: 400 }
      );
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(visitDate)) {
      return NextResponse.json(
        { success: false, error: 'Valid visitDate (YYYY-MM-DD) is required.' },
        { status: 400 }
      );
    }

    const nowIso = new Date().toISOString();
    const id = String(body.id || `visit-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`);

    if (!hasDatabaseConfigured()) {
      const fallback: SiteVisit = {
        id,
        leadId,
        customerName,
        customerPhone,
        propertyInterest: propertyInterest || undefined,
        visitDate,
        visitTime,
        locationAddress: locationAddress || undefined,
        locationUrl: locationUrl || undefined,
        locationNotes: locationNotes || undefined,
        assignedToId: requestedAssigneeId,
        assignedToName: String(body.assignedToName || auth.user.name),
        assignedById: auth.user.id,
        assignedByName: auth.user.name,
        status: 'scheduled',
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      return NextResponse.json({ success: true, data: fallback });
    }

    await ensureDbReady();
    const sql = getSql();

    // Verify assignee exists & is active + within actor's allowed scope
    if (requestedAssigneeId !== auth.user.id && auth.user.role !== 'admin') {
      const userRowsAll = (await sql`SELECT * FROM crm_users WHERE is_active = TRUE`) as Record<
        string,
        unknown
      >[];
      const allUsers = userRowsAll.map(mapUserRow);
      const allowedUsers = getScopedUsersForActor(auth.user, allUsers, 'manageTeamVisits');
      if (
        !hasManagerPermission(auth.user, 'manageTeamVisits') ||
        !matchesScopedUser(allowedUsers, requestedAssigneeId, null)
      ) {
        return NextResponse.json(
          { success: false, error: 'You can only assign site visits to your assigned team.' },
          { status: 403 }
        );
      }
    }

    const userRows = (await sql`
      SELECT id, name FROM crm_users
      WHERE id = ${requestedAssigneeId} AND is_active = TRUE
      LIMIT 1
    `) as { id: string; name: string }[];

    const assignee = userRows[0];
    if (!assignee) {
      return NextResponse.json(
        { success: false, error: 'Selected employee not found or inactive.' },
        { status: 400 }
      );
    }

    const inserted = (await sql`
      INSERT INTO crm_site_visits (
        id, lead_id, customer_name, customer_phone, property_interest,
        visit_date, visit_time, location_address, location_url, location_notes,
        assigned_to_id, assigned_to_name, assigned_by_id, assigned_by_name,
        status, created_at, updated_at
      )
      VALUES (
        ${id}, ${leadId}, ${customerName}, ${customerPhone}, ${propertyInterest || null},
        ${visitDate}, ${visitTime}, ${locationAddress || null}, ${locationUrl || null}, ${locationNotes || null},
        ${assignee.id}, ${assignee.name}, ${auth.user.id}, ${auth.user.name},
        'scheduled', ${nowIso}, ${nowIso}
      )
      ON CONFLICT (id) DO UPDATE SET
        visit_date = EXCLUDED.visit_date,
        visit_time = EXCLUDED.visit_time,
        property_interest = COALESCE(EXCLUDED.property_interest, crm_site_visits.property_interest),
        location_address = COALESCE(EXCLUDED.location_address, crm_site_visits.location_address),
        location_url = COALESCE(EXCLUDED.location_url, crm_site_visits.location_url),
        location_notes = COALESCE(EXCLUDED.location_notes, crm_site_visits.location_notes),
        assigned_to_id = EXCLUDED.assigned_to_id,
        assigned_to_name = EXCLUDED.assigned_to_name,
        status = 'scheduled',
        updated_at = NOW()
      RETURNING *
    `) as Record<string, unknown>[];

    // Keep parent lead stage synced to site_visit_scheduled (unless already closed_won)
    const followUpJson = JSON.stringify({
      date: visitDate,
      time: visitTime,
      note: locationNotes
        ? `Site Visit (${assignee.name}): ${locationNotes}`
        : `Site Visit assigned to ${assignee.name}`,
    });

    const leadRows = (await sql`
      UPDATE crm_leads
      SET
        disposition = CASE
          WHEN disposition = 'closed_won' THEN disposition
          ELSE 'site_visit_scheduled'
        END,
        property_interest = CASE
          WHEN ${Boolean(propertyInterest)} THEN ${propertyInterest}
          ELSE property_interest
        END,
        next_follow_up = ${followUpJson}::jsonb
      WHERE id = ${leadId}
      RETURNING *
    `) as Record<string, unknown>[];

    await touchDataSyncVersion(sql, ['visits', 'leads']);
    const created = mapSiteVisitRow(inserted[0]);
    const syncedLead = leadRows[0] ? mapLeadRow(leadRows[0]) : null;
    scheduleLiveDriveSync(() => {
      const evs: DriveSyncEvent[] = [{ type: 'visit', visit: created }];
      if (syncedLead) evs.push({ type: 'lead', lead: syncedLead });
      return evs;
    });

    if (assignee.id !== auth.user.id) {
      await sendWebPushToTargets(
        { userId: assignee.id, userName: assignee.name },
        {
          title: `Site Visit Assigned: ${created.customerName}`,
          body: `${created.visitDate} at ${formatTimeDisplay(created.visitTime)} · ${created.locationAddress || created.propertyInterest || created.customerPhone} (by ${auth.user.name})`,
          url: '/?tab=leads',
          tag: `visit-assign-${created.id}`,
        }
      ).catch(() => {});
    }

    return NextResponse.json({
      success: true,
      data: created,
      lead: leadRows[0] ? mapLeadRow(leadRows[0]) : null,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to schedule site visit';
    return NextResponse.json({ success: false, error: message }, { status: 400 });
  }
}

export async function PATCH(request: Request) {
  try {
    const auth = await requireAuth(request);
    if (auth.error) return auth.error;

    const body = await request.json();
    const id = String(body.id || '').trim();
    if (!id) {
      return NextResponse.json(
        { success: false, error: 'Site visit id is required.' },
        { status: 400 }
      );
    }

    if (!hasDatabaseConfigured()) {
      return NextResponse.json({ success: true });
    }

    await ensureDbReady();
    const sql = getSql();

    const existingRows = (await sql`
      SELECT * FROM crm_site_visits WHERE id = ${id} LIMIT 1
    `) as Record<string, unknown>[];
    if (!existingRows[0]) {
      return NextResponse.json({ success: false, error: 'Site visit not found.' }, { status: 404 });
    }
    const existing = mapSiteVisitRow(existingRows[0]);

    const userRowsAll = (await sql`SELECT * FROM crm_users WHERE is_active = TRUE`) as Record<
      string,
      unknown
    >[];
    const allUsers = userRowsAll.map(mapUserRow);
    const managerScopedUsers =
      auth.user.role === 'manager' && hasManagerPermission(auth.user, 'manageTeamVisits')
        ? getScopedUsersForActor(auth.user, allUsers, 'manageTeamVisits')
        : [];

    const canEdit =
      auth.user.role === 'admin' ||
      existing.assignedToId === auth.user.id ||
      existing.assignedById === auth.user.id ||
      existing.assignedToName.toLowerCase() === auth.user.name.toLowerCase() ||
      (managerScopedUsers.length > 0 &&
        (matchesScopedUser(managerScopedUsers, existing.assignedToId, existing.assignedToName) ||
          matchesScopedUser(managerScopedUsers, existing.assignedById, existing.assignedByName)));

    if (!canEdit) {
      return NextResponse.json(
        { success: false, error: 'Only the assigned employee, Manager, or Admin can update this visit.' },
        { status: 403 }
      );
    }

    const nextStatusRaw = body.status ? String(body.status) : existing.status;
    if (!VALID_VISIT_STATUSES.has(nextStatusRaw as SiteVisitStatus)) {
      return NextResponse.json({ success: false, error: 'Invalid visit status.' }, { status: 400 });
    }
    const nextStatus = nextStatusRaw as SiteVisitStatus;

    let nextAssigneeId = existing.assignedToId;
    let nextAssigneeName = existing.assignedToName;
    if (body.assignedToId && String(body.assignedToId) !== existing.assignedToId) {
      const targetId = String(body.assignedToId).trim();
      if (
        auth.user.role !== 'admin' &&
        targetId !== auth.user.id &&
        (!hasManagerPermission(auth.user, 'manageTeamVisits') ||
          !matchesScopedUser(managerScopedUsers, targetId, null))
      ) {
        return NextResponse.json(
          { success: false, error: 'You can only reassign visits within your assigned team.' },
          { status: 403 }
        );
      }
      const userRows = (await sql`
        SELECT id, name FROM crm_users
        WHERE id = ${targetId} AND is_active = TRUE
        LIMIT 1
      `) as { id: string; name: string }[];
      if (!userRows[0]) {
        return NextResponse.json(
          { success: false, error: 'Target employee not found or inactive.' },
          { status: 400 }
        );
      }
      nextAssigneeId = userRows[0].id;
      nextAssigneeName = userRows[0].name;
    }

    const hasDate = body.visitDate !== undefined;
    const nextDate = hasDate ? String(body.visitDate || '').trim() : existing.visitDate;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(nextDate)) {
      return NextResponse.json(
        { success: false, error: 'Valid visitDate (YYYY-MM-DD) is required.' },
        { status: 400 }
      );
    }
    const hasTime = body.visitTime !== undefined;
    const nextTime = hasTime ? String(body.visitTime || '11:00').trim() : existing.visitTime;
    const hasLocation = body.locationNotes !== undefined;
    const nextLocation = hasLocation
      ? String(body.locationNotes || '').trim() || null
      : existing.locationNotes || null;
    const hasLocAddress = body.locationAddress !== undefined;
    const nextLocAddress = hasLocAddress
      ? String(body.locationAddress || '').trim() || null
      : existing.locationAddress || null;
    const hasLocUrl = body.locationUrl !== undefined;
    const rawPatchUrl = hasLocUrl ? String(body.locationUrl || '').trim() : '';
    const sanitizedPatchUrl = rawPatchUrl ? sanitizeMapUrl(rawPatchUrl) : null;
    if (hasLocUrl && rawPatchUrl && !sanitizedPatchUrl) {
      return NextResponse.json(
        { success: false, error: 'Enter a valid Google Maps link (https://maps.google.com/... or maps.app.goo.gl/...).' },
        { status: 400 }
      );
    }
    const nextLocUrl = hasLocUrl ? sanitizedPatchUrl : existing.locationUrl || null;

    const hasOutcome = body.completionOutcome !== undefined && body.completionOutcome !== null && body.completionOutcome !== '';
    const outcomeRaw = hasOutcome ? String(body.completionOutcome) : null;
    if (outcomeRaw && !VALID_OUTCOMES.has(outcomeRaw as RunoDisposition)) {
      return NextResponse.json({ success: false, error: 'Invalid completion outcome.' }, { status: 400 });
    }
    const nextOutcome = outcomeRaw as RunoDisposition | null;

    const hasFeedback = body.feedbackNotes !== undefined;
    const nextFeedback = hasFeedback
      ? String(body.feedbackNotes || '').trim() || null
      : existing.feedbackNotes || null;

    const nowIso = new Date().toISOString();
    const isFinalized = nextStatus === 'completed' || nextStatus === 'no_show';

    const updatedRows = (await sql`
      UPDATE crm_site_visits
      SET
        status = ${nextStatus},
        visit_date = ${nextDate},
        visit_time = ${nextTime},
        location_address = ${nextLocAddress},
        location_url = ${nextLocUrl},
        location_notes = ${nextLocation},
        assigned_to_id = ${nextAssigneeId},
        assigned_to_name = ${nextAssigneeName},
        completion_outcome = CASE
          WHEN ${hasOutcome} THEN ${nextOutcome}
          WHEN ${nextStatus === 'rescheduled' || nextStatus === 'scheduled'} THEN NULL
          ELSE completion_outcome
        END,
        feedback_notes = CASE
          WHEN ${hasFeedback} THEN ${nextFeedback}
          ELSE feedback_notes
        END,
        completed_by_name = CASE
          WHEN ${isFinalized} THEN ${auth.user.name}
          WHEN ${nextStatus === 'rescheduled' || nextStatus === 'scheduled'} THEN NULL
          ELSE completed_by_name
        END,
        completed_at = CASE
          WHEN ${isFinalized} THEN ${nowIso}::timestamptz
          WHEN ${nextStatus === 'rescheduled' || nextStatus === 'scheduled'} THEN NULL
          ELSE completed_at
        END,
        updated_at = ${nowIso}
      WHERE id = ${id}
      RETURNING *
    `) as Record<string, unknown>[];

    const updated = mapSiteVisitRow(updatedRows[0]);

    // Sync parent lead disposition / nextFollowUp when visit is completed, no-show, or rescheduled
    let nextLeadFollowUpJson: string | null | undefined = undefined;
    if (body.nextFollowUpDate && /^\d{4}-\d{2}-\d{2}$/.test(String(body.nextFollowUpDate))) {
      nextLeadFollowUpJson = JSON.stringify({
        date: String(body.nextFollowUpDate),
        time: String(body.nextFollowUpTime || '11:00'),
        note: nextFeedback || `Post-visit follow-up (${auth.user.name})`,
      });
    } else if (nextStatus === 'rescheduled' || nextStatus === 'scheduled') {
      nextLeadFollowUpJson = JSON.stringify({
        date: nextDate,
        time: nextTime,
        note: nextLocation
          ? `Site Visit (${nextAssigneeName}): ${nextLocation}`
          : `Site Visit assigned to ${nextAssigneeName}`,
      });
    }

    const nextLeadDisp =
      isFinalized && nextOutcome
        ? nextOutcome
        : nextStatus === 'no_show'
        ? ('follow_up' as RunoDisposition)
        : nextStatus === 'rescheduled'
        ? ('site_visit_scheduled' as RunoDisposition)
        : null;

    const leadRows = (await sql`
      UPDATE crm_leads
      SET
        disposition = CASE
          WHEN ${Boolean(nextLeadDisp)} THEN ${nextLeadDisp}
          ELSE disposition
        END,
        trust_score = CASE
          WHEN ${nextLeadDisp === 'closed_won'} THEN 100
          ELSE trust_score
        END,
        next_follow_up = CASE
          WHEN ${nextLeadFollowUpJson !== undefined} THEN ${nextLeadFollowUpJson ?? null}::jsonb
          ELSE next_follow_up
        END
      WHERE id = ${updated.leadId}
      RETURNING *
    `) as Record<string, unknown>[];

    await touchDataSyncVersion(sql, ['visits', 'leads']);

    // Send Web Push alerts for reassignment/reschedule or completion feedback
    const isAssigneeChanged = nextAssigneeId !== existing.assignedToId;
    if (
      (isAssigneeChanged || nextStatus === 'rescheduled') &&
      nextAssigneeId !== auth.user.id
    ) {
      await sendWebPushToTargets(
        { userId: nextAssigneeId, userName: nextAssigneeName },
        {
          title:
            nextStatus === 'rescheduled' && !isAssigneeChanged
              ? `Site Visit Rescheduled: ${updated.customerName}`
              : `Site Visit Assigned: ${updated.customerName}`,
          body: `${updated.visitDate} at ${formatTimeDisplay(updated.visitTime)} · ${updated.locationAddress || updated.propertyInterest || updated.customerPhone}`,
          url: '/?tab=leads',
          tag: `visit-assign-${updated.id}`,
        }
      ).catch(() => {});
    }

    if (isFinalized && updated.status !== existing.status) {
      const outcomeLabel = updated.completionOutcome
        ? RUNO_DISPOSITIONS[updated.completionOutcome]?.label || updated.completionOutcome
        : null;
      const title =
        updated.status === 'no_show'
          ? `Visit No-Show: ${updated.customerName}`
          : `Visit Completed: ${updated.customerName}`;
      const bodyText = `Updated by ${auth.user.name}${outcomeLabel ? ` • ${outcomeLabel}` : ''}${updated.feedbackNotes ? ` — ${updated.feedbackNotes}` : ''}`;

      const targets: Promise<{ sent: number; failed: number }>[] = [];
      const notifiedIds = new Set<string>([auth.user.id]);
      if (auth.user.role !== 'admin') {
        targets.push(
          sendWebPushToTargets(
            { role: 'admin' },
            { title, body: bodyText, url: '/?tab=dashboard', tag: `visit-done-${updated.id}` }
          )
        );
      }
      if (updated.assignedById && !notifiedIds.has(updated.assignedById)) {
        notifiedIds.add(updated.assignedById);
        targets.push(
          sendWebPushToTargets(
            { userId: updated.assignedById, userName: updated.assignedByName },
            { title, body: bodyText, url: '/?tab=leads', tag: `visit-creator-${updated.id}` }
          )
        );
      }
      const teamManagers = findManagersForEmployee(
        allUsers,
        updated.assignedToId,
        updated.assignedToName,
        'receiveTeamAlerts'
      );
      for (const mgr of teamManagers) {
        if (notifiedIds.has(mgr.id)) continue;
        notifiedIds.add(mgr.id);
        targets.push(
          sendWebPushToTargets(
            { userId: mgr.id, userName: mgr.name },
            {
              title: `[Manager] ${title}`,
              body: `${updated.assignedToName} · ${bodyText}`,
              url: '/?tab=dashboard',
              tag: `visit-mgr-${updated.id}-${mgr.id}`,
            }
          )
        );
      }
      await Promise.all(targets).catch(() => {});
    }

    const syncedUpdatedLead = leadRows[0] ? mapLeadRow(leadRows[0]) : null;
    scheduleLiveDriveSync(() => {
      const evs: DriveSyncEvent[] = [{ type: 'visit', visit: updated }];
      if (syncedUpdatedLead) evs.push({ type: 'lead', lead: syncedUpdatedLead });
      return evs;
    });

    return NextResponse.json({
      success: true,
      data: updated,
      lead: syncedUpdatedLead,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to update site visit';
    return NextResponse.json({ success: false, error: message }, { status: 400 });
  }
}
