import { NextResponse } from 'next/server';
import { ensureDbReady, getSql, hasDatabaseConfigured, mapLeadRow, touchDataSyncVersion } from '@/lib/db';
import { INITIAL_LEADS } from '@/lib/mockData';
import { Lead } from '@/types/crm';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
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
    const assignedAgent = String(body.assignedAgent || 'Admin Manager');
    const tags = Array.isArray(body.tags) ? body.tags : ['New Leads'];
    const createdAt = body.createdAt || new Date().toISOString();
    const lastCallTimestamp = body.lastCallTimestamp || null;
    const nextFollowUp = body.nextFollowUp || null;
    const hasRecording = Boolean(body.hasRecording);
    const totalCallsCount = Number(body.totalCallsCount ?? 0);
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
        name = EXCLUDED.name,
        phone = EXCLUDED.phone,
        email = COALESCE(EXCLUDED.email, crm_leads.email),
        property_interest = COALESCE(NULLIF(EXCLUDED.property_interest, ''), crm_leads.property_interest),
        budget = COALESCE(NULLIF(EXCLUDED.budget, ''), crm_leads.budget),
        source = COALESCE(NULLIF(EXCLUDED.source, ''), crm_leads.source),
        tags = CASE
          WHEN jsonb_array_length(EXCLUDED.tags) > 0 THEN EXCLUDED.tags
          ELSE crm_leads.tags
        END,
        disposition = EXCLUDED.disposition,
        last_call_timestamp = EXCLUDED.last_call_timestamp,
        next_follow_up = EXCLUDED.next_follow_up,
        has_recording = EXCLUDED.has_recording,
        total_calls_count = EXCLUDED.total_calls_count,
        trust_score = COALESCE(EXCLUDED.trust_score, crm_leads.trust_score)
      RETURNING *
    `) as Record<string, unknown>[];

    await touchDataSyncVersion(sql);
    return NextResponse.json({
      success: true,
      message: 'Lead created successfully',
      data: mapLeadRow(rows[0]),
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to create lead';
    return NextResponse.json({ success: false, error: message }, { status: 400 });
  }
}

export async function PATCH(request: Request) {
  try {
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

    if (body.disposition !== undefined) {
      const nextDisp = body.disposition ? String(body.disposition) : null;
      await sql`
        UPDATE crm_leads
        SET
          disposition = ${nextDisp},
          trust_score = CASE
            WHEN ${nextDisp} = 'closed_won' AND (trust_score IS NULL OR trust_score = 0) THEN 100
            ELSE trust_score
          END
        WHERE id = ${id}
      `;
    }
    if (body.lastCallTimestamp !== undefined) {
      await sql`
        UPDATE crm_leads
        SET last_call_timestamp = ${String(body.lastCallTimestamp)}
        WHERE id = ${id}
      `;
    }
    if (body.nextFollowUp !== undefined) {
      await sql`
        UPDATE crm_leads
        SET next_follow_up = ${body.nextFollowUp ? JSON.stringify(body.nextFollowUp) : null}::jsonb
        WHERE id = ${id}
      `;
    }
    if (body.totalCallsCount !== undefined) {
      await sql`
        UPDATE crm_leads
        SET total_calls_count = ${Number(body.totalCallsCount)}
        WHERE id = ${id}
      `;
    }
    if (body.trustScore !== undefined) {
      const clampedTrustScore =
        body.trustScore === null
          ? null
          : Math.max(0, Math.min(100, Math.round(Number(body.trustScore))));
      const safeTrust =
        clampedTrustScore !== null && Number.isFinite(clampedTrustScore) ? clampedTrustScore : null;
      const updatedRows = (await sql`
        UPDATE crm_leads
        SET trust_score = ${safeTrust}
        WHERE id = ${id}
        RETURNING phone
      `) as Record<string, unknown>[];
      const leadPhone10 = String(updatedRows[0]?.phone || '')
        .replace(/\D/g, '')
        .slice(-10);
      if (safeTrust !== null) {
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
    }
    if (body.paymentRef !== undefined) {
      await sql`
        UPDATE crm_leads
        SET payment_ref = ${body.paymentRef ? String(body.paymentRef) : null}
        WHERE id = ${id}
      `;
    }
    if (body.paymentScreenshotUrl !== undefined) {
      await sql`
        UPDATE crm_leads
        SET
          payment_screenshot_url = ${body.paymentScreenshotUrl ? String(body.paymentScreenshotUrl) : null},
          payment_screenshot_name = ${body.paymentScreenshotName ? String(body.paymentScreenshotName) : null}
        WHERE id = ${id}
      `;
    }

    await touchDataSyncVersion(sql);
    const rows = (await sql`SELECT * FROM crm_leads WHERE id = ${id}`) as Record<
      string,
      unknown
    >[];
    return NextResponse.json({
      success: true,
      data: rows[0] ? mapLeadRow(rows[0]) : null,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to update lead';
    return NextResponse.json({ success: false, error: message }, { status: 400 });
  }
}
