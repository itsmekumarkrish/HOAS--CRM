import { NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/auth';
import {
  ensureDbReady,
  getSql,
  hasDatabaseConfigured,
  mapCallRow,
  mapInvoiceRequestRow,
  mapLeadRow,
  mapSiteVisitRow,
  mapUserRow,
} from '@/lib/db';
import { computeIstFollowUps } from '@/lib/followUpSchedule';
import { formatTimeDisplay, parseTimeTo24h } from '@/lib/followUps';
import {
  getManagedTeamMembers,
  hasManagerPermission,
  matchesScopedUser,
} from '@/lib/permissions';

export const dynamic = 'force-dynamic';

/**
 * Returns active pending follow-ups for an agent so the Android APK can schedule exact AlarmManager alerts.
 */
export async function GET(request: Request) {
  try {
    const authUser = await getAuthenticatedUser(request);
    const { searchParams } = new URL(request.url);
    const agentName = authUser ? authUser.name : (searchParams.get('agentName') || '').trim();
    const role = authUser ? authUser.role : (searchParams.get('role') || 'employee').trim().toLowerCase();

    if (!hasDatabaseConfigured()) {
      return NextResponse.json({ success: true, reminders: [], invoiceAlerts: [] });
    }

    await ensureDbReady();
    const sql = getSql();
    if (!authUser) {
      if (!agentName || agentName.toLowerCase() === 'telecaller') {
        return NextResponse.json({ success: false, error: 'Authentication required' }, { status: 401 });
      }
      const userRows = (await sql`
        SELECT id FROM crm_users WHERE LOWER(name) = LOWER(${agentName}) AND is_active = TRUE LIMIT 1
      `) as { id: string }[];
      if (!userRows[0]) {
        return NextResponse.json({ success: false, error: 'Authentication required' }, { status: 401 });
      }
    }
    const [leadRows, callRows, invoiceRows, visitRows, userRows] = await Promise.all([
      sql`
        SELECT id, name, phone, property_interest, budget, disposition, status, source,
               assigned_agent, tags, created_at, last_call_timestamp, next_follow_up,
               has_recording, total_calls_count, trust_score
        FROM crm_leads
        WHERE COALESCE(disposition, '') NOT IN ('not_interested', 'budget_mismatch', 'closed_won')
          AND (next_follow_up IS NOT NULL OR disposition IN ('follow_up', 'site_visit_scheduled'))
        ORDER BY created_at DESC
      `,
      sql`
        SELECT id, caller_number, callee_number, call_type, duration_seconds, timestamp,
               is_attended, agent_id, agent_name
        FROM crm_calls
        WHERE duration_seconds > 0
          AND timestamp >= NOW() - INTERVAL '45 days'
        ORDER BY timestamp DESC
      `,
      sql`SELECT * FROM crm_invoice_requests ORDER BY updated_at DESC LIMIT 30`,
      sql`SELECT * FROM crm_site_visits ORDER BY updated_at DESC LIMIT 60`,
      sql`SELECT id, name, username, role, is_active, permissions, managed_agent_ids, created_at FROM crm_users WHERE is_active = TRUE`,
    ]);

    const leads = (leadRows as Record<string, unknown>[]).map(mapLeadRow);
    const calls = (callRows as Record<string, unknown>[]).map(mapCallRow);
    const invoices = (invoiceRows as Record<string, unknown>[]).map(mapInvoiceRequestRow);
    const visits = (visitRows as Record<string, unknown>[]).map(mapSiteVisitRow);
    const allUsers = (userRows as Record<string, unknown>[]).map(mapUserRow);
    const actorUser =
      authUser ||
      allUsers.find((u) => u.name.trim().toLowerCase() === agentName.toLowerCase()) ||
      null;
    const effectiveRole = actorUser?.role || role;
    const managerTeam =
      actorUser?.role === 'manager' ? getManagedTeamMembers(actorUser, allUsers) : [];
    const managerWantsTeamAlerts = Boolean(
      actorUser?.role === 'manager' && hasManagerPermission(actorUser, 'receiveTeamAlerts')
    );
    const managerManagesInvoices = Boolean(
      actorUser?.role === 'manager' && hasManagerPermission(actorUser, 'manageInvoices')
    );
    const nowMs = Date.now();
    const all = computeIstFollowUps(leads, calls, nowMs);

    const leadReminders = all.filter((item) => {
      if (item.completed) return false;
      // Keep future reminders + overdue items from the last 12 hours
      if (item.scheduledAtMs < nowMs - 12 * 3600 * 1000) return false;
      if (effectiveRole === 'admin' || !agentName) return true;
      if (item.agentName.trim().toLowerCase() === agentName.toLowerCase()) return true;
      return (
        managerWantsTeamAlerts &&
        item.scheduledAtMs <= nowMs &&
        matchesScopedUser(managerTeam, null, item.agentName)
      );
    });

    // Include scheduled / rescheduled site visits in Android AlarmManager reminders
    const visitReminders = visits
      .filter((v) => v.status === 'scheduled' || v.status === 'rescheduled')
      .map((v) => {
        const { hours, minutes } = parseTimeTo24h(v.visitTime || '11:00');
        const hh = String(hours).padStart(2, '0');
        const mm = String(minutes).padStart(2, '0');
        const parsedMs = Date.parse(`${v.visitDate}T${hh}:${mm}:00+05:30`);
        const scheduledAtMs = Number.isFinite(parsedMs) ? parsedMs : nowMs;
        return {
          leadId: `visit-${v.id}`,
          leadName: `Site Visit: ${v.customerName}`,
          phone: v.customerPhone,
          agentName: v.assignedToName,
          date: v.visitDate,
          time24: `${hh}:${mm}`,
          timeLabel: formatTimeDisplay(v.visitTime),
          note: `${v.locationAddress || v.propertyInterest || 'Property Visit'}${v.locationNotes ? ` • ${v.locationNotes}` : ''} (Assigned by ${v.assignedByName})`,
          scheduledAtMs,
          completed: false,
        };
      })
      .filter((vr) => {
        if (vr.scheduledAtMs < nowMs - 12 * 3600 * 1000) return false;
        if (!agentName) return true;
        return vr.agentName.trim().toLowerCase() === agentName.toLowerCase();
      });

    const reminders = [...leadReminders, ...visitReminders].sort(
      (a, b) => a.scheduledAtMs - b.scheduledAtMs
    );

    const cutoffMs = nowMs - 12 * 3600 * 1000;
    const invoiceAlerts = invoices
      .filter((inv) => {
        const updatedMs = new Date(inv.updatedAt).getTime();
        if (!Number.isFinite(updatedMs) || updatedMs < cutoffMs) return false;
        if (effectiveRole === 'admin') {
          return inv.status === 'pending';
        }
        if (managerManagesInvoices && inv.status === 'pending') {
          return (
            matchesScopedUser(managerTeam, inv.requestedById, inv.requestedByName) ||
            inv.requestedByName.trim().toLowerCase() === agentName.toLowerCase()
          );
        }
        return (
          (inv.status === 'uploaded' || inv.status === 'sent') &&
          Boolean(agentName) &&
          inv.requestedByName.trim().toLowerCase() === agentName.toLowerCase()
        );
      })
      .map((inv) => ({
        id: inv.id,
        status: inv.status,
        title:
          inv.status === 'pending'
            ? `Invoice Request: ${inv.customerName}`
            : inv.status === 'uploaded'
            ? `Invoice Ready: ${inv.customerName}`
            : `Invoice Sent: ${inv.customerName}`,
        body:
          inv.status === 'pending'
            ? `${inv.requestedByName} requested ${inv.amountLabel} invoice.`
            : inv.status === 'uploaded'
            ? `${inv.uploadedBy || 'Admin'} uploaded the invoice PDF.`
            : `${inv.sentBy || 'Admin'} marked this invoice as Sent.`,
      }));

    // Instant Android notifications for newly assigned visits & completed visit feedback
    const visitAlerts = visits
      .filter((v) => {
        const updatedMs = new Date(v.updatedAt).getTime();
        if (!Number.isFinite(updatedMs) || updatedMs < cutoffMs || !agentName) return false;
        const me = agentName.toLowerCase();
        if (v.status === 'scheduled' || v.status === 'rescheduled') {
          return (
            v.assignedToName.trim().toLowerCase() === me &&
            v.assignedByName.trim().toLowerCase() !== me
          );
        }
        if (v.status === 'completed' || v.status === 'no_show') {
          const isRecipient =
            effectiveRole === 'admin' ||
            v.assignedByName.trim().toLowerCase() === me ||
            (managerWantsTeamAlerts &&
              matchesScopedUser(managerTeam, v.assignedToId, v.assignedToName));
          return isRecipient && (v.completedByName || '').trim().toLowerCase() !== me;
        }
        return false;
      })
      .map((v) => {
        const stamp = new Date(v.updatedAt).getTime();
        if (v.status === 'scheduled' || v.status === 'rescheduled') {
          return {
            id: `visit_${v.id}`,
            status: `${v.status}_${stamp}`,
            title:
              v.status === 'rescheduled'
                ? `Visit Rescheduled: ${v.customerName}`
                : `Site Visit Assigned: ${v.customerName}`,
            body: `${v.visitDate} at ${formatTimeDisplay(v.visitTime)} • ${v.locationAddress || v.propertyInterest || v.customerPhone} (by ${v.assignedByName})`,
          };
        }
        return {
          id: `visit_${v.id}`,
          status: `${v.status}_${stamp}`,
          title:
            v.status === 'no_show'
              ? `Visit No-Show: ${v.customerName}`
              : `Visit Completed: ${v.customerName}`,
          body: `Updated by ${v.completedByName || v.assignedToName}${v.feedbackNotes ? ` — ${v.feedbackNotes}` : ''}`,
        };
      });

    return NextResponse.json({
      success: true,
      serverNowMs: nowMs,
      reminders,
      invoiceAlerts: [...invoiceAlerts, ...visitAlerts],
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to load agent follow-ups';
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}
