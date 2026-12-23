import { NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth';
import { ensureDbReady, getSql, hasDatabaseConfigured, mapLeadRow, mapUserRow, touchDataSyncVersion } from '@/lib/db';
import { scheduleLiveDriveSync } from '@/lib/googleDriveBackup';
import { getScopedUsersForActor, hasManagerPermission, isLeadAssignableUser, matchesScopedUser } from '@/lib/permissions';
import { INITIAL_LEADS } from '@/lib/mockData';
import { Lead } from '@/types/crm';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const auth = await requireAuth(request);
    if (auth.error) return auth.error;

    if (!hasDatabaseConfigured()) {
      return NextResponse.json({ success: true, data: INITIAL_LEADS });
    }
    await ensureDbReady();
    const sql = getSql();
    const rows = (await sql`SELECT * FROM crm_leads ORDER BY created_at DESC`) as Record<
      string,
      unknown
    >[];
    return NextResponse.json({ success: true, data: rows.map(mapLeadRow) });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to load leads';
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const auth = await requireAuth(request);
    if (auth.error) return auth.error;

    const body = await request.json();
    const id = String(body.id || `lead-${Date.now()}`);
    const name = String(body.name || 'New Inquirer').trim();
    const phone = String(body.phone || '').trim();
    const email = body.email ? String(body.email).trim() : null;
    const propertyInterest = String(body.propertyInterest ?? '');
    const budget = String(body.budget ?? '');
    const disposition = body.disposition ? String(body.disposition) : null;
    const status = String(body.status || 'new');
    const source = String(body.source || 'Direct Call');
    const assignedAgent =
      auth.user.role === 'admin'
        ? String(body.assignedAgent || auth.user.name)
        : String(body.assignedAgent || auth.user.name);
    const tags = Array.isArray(body.tags) ? body.tags : ['New Leads'];
    const createdAt = body.createdAt || new Date().toISOString();
    const lastCallTimestamp = body.lastCallTimestamp || null;
    const nextFollowUp = body.nextFollowUp || null;
    const hasRecording = Boolean(body.hasRecording);
    const rawCount = Number(body.totalCallsCount ?? 0);
    const totalCallsCount = Number.isFinite(rawCount) ? Math.max(0, Math.round(rawCount)) : 0;
    const rawTrust = body.trustScore;
    let trustScore =
      rawTrust !== null && rawTrust !== undefined && rawTrust !== '' && Number.isFinite(Number(rawTrust))
        ? Math.max(0, Math.min(100, Math.round(Number(rawTrust))))
        : null;
    if (disposition === 'closed_won' && (trustScore === null || trustScore === 0)) {
      trustScore = 100;
    }

    if (!phone) {
      return NextResponse.json(
        { success: false, error: 'Phone number is required.' },
        { status: 400 }
      );
    }

    if (!hasDatabaseConfigured()) {
      const newLead: Lead = {
        id,
        name,
        phone,
        email: email ?? undefined,
        propertyInterest,
        budget,
        disposition: (disposition as Lead['disposition']) ?? undefined,
        status: status as Lead['status'],
        source: source as Lead['source'],
        assignedAgent,
        tags,
        createdAt,
        lastCallTimestamp: lastCallTimestamp ?? undefined,
        nextFollowUp: nextFollowUp ?? undefined,
        hasRecording,
        totalCallsCount,
        trustScore: trustScore ?? undefined,
      };
      return NextResponse.json({
        success: true,
        message: 'Lead created successfully',
        data: newLead,
      });
    }

    await ensureDbReady();
    const sql = getSql();
    const rows = (await sql`
      INSERT INTO crm_leads (
        id, name, phone, email, property_interest, budget, disposition, status,
        source, assigned_agent, tags, created_at, last_call_timestamp,
        next_follow_up, has_recording, total_calls_count, trust_score
      )
      VALUES (
        ${id}, ${name}, ${phone}, ${email}, ${propertyInterest}, ${budget}, ${disposition}, ${status},
        ${source}, ${assignedAgent}, ${JSON.stringify(tags)}::jsonb, ${createdAt}, ${lastCallTimestamp},
        ${nextFollowUp ? JSON.stringify(nextFollowUp) : null}::jsonb, ${hasRecording}, ${totalCallsCount}, ${trustScore}
      )
      ON CONFLICT (id) DO UPDATE SET
        name = COALESCE(NULLIF(EXCLUDED.name, ''), crm_leads.name),
        phone = COALESCE(NULLIF(EXCLUDED.phone, ''), crm_leads.phone),
        email = COALESCE(EXCLUDED.email, crm_leads.email),
        property_interest = COALESCE(NULLIF(EXCLUDED.property_interest, ''), crm_leads.property_interest),
        budget = COALESCE(NULLIF(EXCLUDED.budget, ''), crm_leads.budget),
        source = COALESCE(NULLIF(EXCLUDED.source, ''), crm_leads.source),
        tags = CASE
          WHEN jsonb_array_length(EXCLUDED.tags) > 0 THEN EXCLUDED.tags
          ELSE crm_leads.tags
        END,
        disposition = COALESCE(EXCLUDED.disposition, crm_leads.disposition),
        last_call_timestamp = COALESCE(EXCLUDED.last_call_timestamp, crm_leads.last_call_timestamp),
        next_follow_up = COALESCE(EXCLUDED.next_follow_up, crm_leads.next_follow_up),
        has_recording = crm_leads.has_recording OR EXCLUDED.has_recording,
        total_calls_count = GREATEST(crm_leads.total_calls_count, EXCLUDED.total_calls_count),
        trust_score = CASE
          WHEN COALESCE(EXCLUDED.disposition, crm_leads.disposition) = 'closed_won'
            AND COALESCE(EXCLUDED.trust_score, crm_leads.trust_score, 0) = 0 THEN 100
          ELSE COALESCE(EXCLUDED.trust_score, crm_leads.trust_score)
        END
      RETURNING *
    `) as Record<string, unknown>[];

    await touchDataSyncVersion(sql, 'leads');
    const createdLead = mapLeadRow(rows[0]);
    scheduleLiveDriveSync(() => [{ type: 'lead', lead: createdLead }]);
    return NextResponse.json({
      success: true,
      message: 'Lead created successfully',
      data: createdLead,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to create lead';
    return NextResponse.json({ success: false, error: message }, { status: 400 });
  }
}

export async function PATCH(request: Request) {
  try {
    const auth = await requireAuth(request);
    if (auth.error) return auth.error;

    const body = await request.json();
    const id = String(body.id || '');
    if (!id) {
      return NextResponse.json({ success: false, error: 'Lead id is required.' }, { status: 400 });
    }

    if (!hasDatabaseConfigured()) {
      return NextResponse.json({ success: true });
    }

    await ensureDbReady();
    const sql = getSql();

    const existingRows = (await sql`SELECT * FROM crm_leads WHERE id = ${id} LIMIT 1`) as Record<
      string,
      unknown
    >[];
    if (!existingRows[0]) {
      return NextResponse.json({ success: false, error: 'Lead not found.' }, { status: 404 });
    }

    const hasDisp = body.disposition !== undefined;
    const nextDisp = hasDisp ? (body.disposition ? String(body.disposition) : null) : null;
    const hasLastTs = body.lastCallTimestamp !== undefined && body.lastCallTimestamp !== null;
    let nextLastTs: string | null = null;
    if (hasLastTs) {
      const d = new Date(String(body.lastCallTimestamp));
      if (!Number.isFinite(d.getTime())) {
        return NextResponse.json({ success: false, error: 'Invalid lastCallTimestamp.' }, { status: 400 });
      }
      nextLastTs = d.toISOString();
    }
    const hasFu = body.nextFollowUp !== undefined;
    const nextFuJson = hasFu && body.nextFollowUp ? JSON.stringify(body.nextFollowUp) : null;
    if (hasFu && !body.nextFollowUp && !hasDisp && auth.user.role !== 'admin') {
      return NextResponse.json(
        { success: false, error: 'Please mark an outcome before clearing a follow-up reminder.' },
        { status: 400 }
      );
    }
    const hasCount = body.totalCallsCount !== undefined;
    const rawCount = hasCount ? Number(body.totalCallsCount) : NaN;
    const nextCount = hasCount && Number.isFinite(rawCount) ? Math.max(0, Math.round(rawCount)) : null;

    const hasTrust = body.trustScore !== undefined;
    const clampedTrustScore =
      !hasTrust || body.trustScore === null
        ? null
        : Math.max(0, Math.min(100, Math.round(Number(body.trustScore))));
    const safeTrust =
      clampedTrustScore !== null && Number.isFinite(clampedTrustScore) ? clampedTrustScore : null;

    const hasAssignedAgent = body.assignedAgent !== undefined && Boolean(String(body.assignedAgent).trim());
    let nextAssignedAgent: string | null = null;
    if (hasAssignedAgent) {
      const requestedOwner = String(body.assignedAgent).trim();
      const userRows = (await sql`SELECT * FROM crm_users WHERE is_active = TRUE`) as Record<
        string,
        unknown
      >[];
      const allUsers = userRows.map(mapUserRow);
      const matchedTarget = allUsers.find(
        (u) => u.name.trim().toLowerCase() === requestedOwner.toLowerCase()
      );
      if (matchedTarget && !isLeadAssignableUser(matchedTarget)) {
        return NextResponse.json(
          {
            success: false,
            error: `Leads assignment is turned OFF for ${matchedTarget.name}. Super Admin can enable it in Users & Roles.`,
          },
          { status: 400 }
        );
      }

      if (auth.user.role === 'admin') {
        nextAssignedAgent = matchedTarget ? matchedTarget.name : requestedOwner;
      } else if (auth.user.role === 'manager' && hasManagerPermission(auth.user, 'manageTeamLeads')) {
        const teamUsers = getScopedUsersForActor(auth.user, allUsers, 'manageTeamLeads');
        const currentOwner = String(existingRows[0].assigned_agent || '');
        if (
          !matchesScopedUser(teamUsers, null, currentOwner) ||
          !matchesScopedUser(teamUsers, null, requestedOwner)
        ) {
          return NextResponse.json(
            { success: false, error: 'You can only reassign leads within your assigned team.' },
            { status: 403 }
          );
        }
        nextAssignedAgent = matchedTarget ? matchedTarget.name : requestedOwner;
      } else {
        return NextResponse.json(
          { success: false, error: 'Lead reassignment permission required.' },
          { status: 403 }
        );
      }
    }

    const hasPayRef = body.paymentRef !== undefined;
    const nextPayRef = hasPayRef ? (body.paymentRef ? String(body.paymentRef) : null) : null;
    const closingNote = typeof body.closingNote === 'string' ? body.closingNote.trim() : '';
    const hasPayUrl = body.paymentScreenshotUrl !== undefined;
    const nextPayUrl = hasPayUrl
      ? body.paymentScreenshotUrl
        ? String(body.paymentScreenshotUrl)
        : null
      : null;
    const nextPayName = hasPayUrl
      ? body.paymentScreenshotName
        ? String(body.paymentScreenshotName)
        : null
      : null;

    const rows = (await sql`
      UPDATE crm_leads
      SET
        assigned_agent = CASE WHEN ${hasAssignedAgent && nextAssignedAgent !== null} THEN ${nextAssignedAgent} ELSE assigned_agent END,
        disposition = CASE WHEN ${hasDisp} THEN ${nextDisp} ELSE disposition END,
        last_call_timestamp = CASE WHEN ${hasLastTs} THEN ${nextLastTs}::timestamptz ELSE last_call_timestamp END,
        next_follow_up = CASE WHEN ${hasFu} THEN ${nextFuJson}::jsonb ELSE next_follow_up END,
        total_calls_count = CASE WHEN ${hasCount && nextCount !== null} THEN ${nextCount} ELSE total_calls_count END,
        trust_score = CASE
          WHEN ${hasTrust} THEN ${safeTrust}
          WHEN ${hasDisp} AND ${nextDisp} = 'closed_won' AND (trust_score IS NULL OR trust_score = 0) THEN 100
          ELSE trust_score
        END,
        payment_ref = CASE WHEN ${hasPayRef} THEN ${nextPayRef} ELSE payment_ref END,
        payment_screenshot_url = CASE WHEN ${hasPayUrl} THEN ${nextPayUrl} ELSE payment_screenshot_url END,
        payment_screenshot_name = CASE WHEN ${hasPayUrl} THEN ${nextPayName} ELSE payment_screenshot_name END
      WHERE id = ${id}
      RETURNING *
    `) as Record<string, unknown>[];

    const updatedLead = rows[0] ? mapLeadRow(rows[0]) : null;
    if (updatedLead && ((safeTrust !== null && hasTrust) || closingNote)) {
      const leadPhone10 = updatedLead.phone.replace(/\D/g, '').slice(-10);
      if (safeTrust !== null && hasTrust) {
        await sql`
          UPDATE crm_calls
          SET trust_score = ${safeTrust}
          WHERE id = (
            SELECT id
            FROM crm_calls
            WHERE lead_id = ${id}
               OR (${leadPhone10.length === 10} AND RIGHT(REGEXP_REPLACE(caller_number, '[^0-9]', '', 'g'), 10) = ${leadPhone10})
            ORDER BY timestamp DESC
            LIMIT 1
          )
        `;
      }
      if (closingNote) {
        const auditNote = `${closingNote} (${auth.user.name})`;
        await sql`
          UPDATE crm_calls
          SET
            disposition = CASE WHEN ${hasDisp && nextDisp !== null} THEN ${nextDisp} ELSE disposition END,
            note = CASE
              WHEN COALESCE(TRIM(note), '') = '' THEN ${auditNote}
              ELSE note || ' · ' || ${auditNote}
            END
          WHERE id = (
            SELECT id
            FROM crm_calls
            WHERE lead_id = ${id}
               OR (${leadPhone10.length === 10} AND RIGHT(REGEXP_REPLACE(caller_number, '[^0-9]', '', 'g'), 10) = ${leadPhone10})
            ORDER BY timestamp DESC
            LIMIT 1
          )
        `;
      }
    }

    if (hasPayRef || hasPayUrl) {
      await sql`
        UPDATE crm_invoice_requests
        SET
          payment_ref = CASE WHEN ${hasPayRef} THEN ${nextPayRef} ELSE payment_ref END,
          payment_screenshot_url = CASE WHEN ${hasPayUrl} THEN ${nextPayUrl} ELSE payment_screenshot_url END,
          payment_screenshot_name = CASE WHEN ${hasPayUrl} THEN ${nextPayName} ELSE payment_screenshot_name END,
          updated_at = NOW()
        WHERE lead_id = ${id}
      `;
    }

    await touchDataSyncVersion(
      sql,
      [
        'leads',
        ...(updatedLead && ((safeTrust !== null && hasTrust) || closingNote) ? (['calls'] as const) : []),
        ...(hasPayRef || hasPayUrl ? (['invoices'] as const) : []),
      ]
    );
    if (updatedLead) {
      scheduleLiveDriveSync(() => [{ type: 'lead', lead: updatedLead }]);
    }
    return NextResponse.json({
      success: true,
      data: updatedLead,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to update lead';
    return NextResponse.json({ success: false, error: message }, { status: 400 });
  }
}
