import { NextResponse } from 'next/server';
import { isSuperAdminCallTarget, requireAuth } from '@/lib/auth';
import { hydrateCallRecordingUrls, normalizeRecordingUrlForStorage } from '@/lib/b2';
import { collectSuperAdminIdentitySets, ensureDbReady, getSql, hasDatabaseConfigured, mapCallRow, syncLeadAndCallLink, touchDataSyncVersion } from '@/lib/db';
import { isSuperAdminUser } from '@/lib/permissions';
import { DriveSyncEvent, prepareCallDriveEvent, scheduleLiveDriveSync } from '@/lib/googleDriveBackup';
import { INITIAL_CALL_LOGS } from '@/lib/mockData';
import { CallLog } from '@/types/crm';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const auth = await requireAuth(request);
    if (auth.error) return auth.error;

    const { searchParams } = new URL(request.url);
    const filter = searchParams.get('filter');
    const agentId = searchParams.get('agentId');

    if (!hasDatabaseConfigured()) {
      let filtered = [...INITIAL_CALL_LOGS];
      if (filter === 'never_attended') {
        filtered = filtered.filter((c) => c.callType === 'missed' && !c.isAttended);
      } else if (filter === 'incoming' || filter === 'outgoing' || filter === 'missed') {
        filtered = filtered.filter((c) => c.callType === filter);
      }
      if (agentId) {
        filtered = filtered.filter((c) => c.agentId === agentId);
      }
      return NextResponse.json({ success: true, count: filtered.length, data: filtered });
    }

    await ensureDbReady();
    const sql = getSql();
    const [rows, userRows] = await Promise.all([
      sql`SELECT * FROM crm_calls ORDER BY timestamp DESC`,
      sql`SELECT id, username, name, role FROM crm_users`,
    ]);
    let calls = (rows as Record<string, unknown>[]).map(mapCallRow);
    if (!isSuperAdminUser(auth.user)) {
      const superSets = collectSuperAdminIdentitySets(userRows as Record<string, unknown>[]);
      calls = calls.filter(
        (c) =>
          !superSets.ids.has(c.agentId) &&
          !superSets.namesLower.has((c.agentName || '').trim().toLowerCase())
      );
    }

    if (filter === 'never_attended') {
      calls = calls.filter((c) => c.callType === 'missed' && !c.isAttended);
    } else if (filter === 'incoming' || filter === 'outgoing' || filter === 'missed') {
      calls = calls.filter((c) => c.callType === filter);
    }
    if (agentId) {
      calls = calls.filter((c) => c.agentId === agentId);
    }

    const hydratedCalls = await hydrateCallRecordingUrls(calls);
    return NextResponse.json({
      success: true,
      count: hydratedCalls.length,
      data: hydratedCalls,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to load calls';
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const auth = await requireAuth(request);
    if (auth.error) return auth.error;

    const body = await request.json();
    const id = String(body.id || `call-${Date.now()}`);
    const callerNumber = String(body.callerNumber || 'Unknown');
    const callerName = body.callerName ? String(body.callerName) : null;
    const calleeNumber = String(body.calleeNumber || '+91 99999 00001');
    const calleeName = body.calleeName ? String(body.calleeName) : 'Sales Agent';
    const callType = String(body.callType || 'outgoing');
    const durationSeconds = parseInt(String(body.durationSeconds ?? '0'), 10) || 0;
    const ringDurationSeconds = parseInt(String(body.ringDurationSeconds ?? '0'), 10) || 0;
    const timestamp = String(body.timestamp || new Date().toISOString());
    const disposition = body.disposition ? String(body.disposition) : null;
    const nextFollowUpDate = body.nextFollowUpDate ? String(body.nextFollowUpDate) : null;
    const nextFollowUpTime = body.nextFollowUpTime ? String(body.nextFollowUpTime) : null;
    const note = body.note ? String(body.note) : '';
    const tags = Array.isArray(body.tags) ? body.tags : [];
    const isAttended = body.isAttended !== undefined ? Boolean(body.isAttended) : true;
    const agentId = String(body.agentId || 'admin-1');
    const agentName = String(body.agentName || 'Admin Manager');
    if (await isSuperAdminCallTarget(auth.user, agentId)) {
      return NextResponse.json(
        { success: false, error: 'Call syncing is disabled for Super Admin.' },
        { status: 403 }
      );
    }
    const simSlot = Number(body.simSlot) === 2 ? 2 : 1;
    const recordingUrl = normalizeRecordingUrlForStorage(
      body.recordingUrl ? String(body.recordingUrl) : null
    );
    const hasRecording = Boolean(recordingUrl);
    const leadId = body.leadId ? String(body.leadId) : null;
    const rawTrust = body.trustScore;
    const trustScore =
      rawTrust !== null && rawTrust !== undefined && rawTrust !== '' && Number.isFinite(Number(rawTrust))
        ? Math.max(0, Math.min(100, Math.round(Number(rawTrust))))
        : null;

    if (!hasDatabaseConfigured()) {
      const newCall: CallLog = {
        id,
        leadId: leadId ?? undefined,
        callerNumber,
        callerName: callerName ?? undefined,
        calleeNumber,
        calleeName: calleeName ?? undefined,
        callType: callType as CallLog['callType'],
        durationSeconds,
        ringDurationSeconds,
        timestamp,
        disposition: (disposition as CallLog['disposition']) ?? undefined,
        nextFollowUpDate: nextFollowUpDate ?? undefined,
        nextFollowUpTime: nextFollowUpTime ?? undefined,
        note,
        tags,
        isAttended,
        agentId,
        agentName,
        simSlot,
        recordingUrl: recordingUrl ?? undefined,
        hasRecording,
        trustScore: trustScore ?? undefined,
      };
      return NextResponse.json({ success: true, message: 'Call logged successfully', data: newCall });
    }

    await ensureDbReady();
    const sql = getSql();
    const rows = (await sql`
      INSERT INTO crm_calls (
        id, lead_id, caller_number, caller_name, callee_number, callee_name,
        call_type, duration_seconds, ring_duration_seconds, timestamp, disposition,
        next_follow_up_date, next_follow_up_time, note, tags, is_attended,
        agent_id, agent_name, sim_slot, recording_url, has_recording, trust_score
      )
      VALUES (
        ${id}, ${leadId}, ${callerNumber}, ${callerName}, ${calleeNumber}, ${calleeName},
        ${callType}, ${durationSeconds}, ${ringDurationSeconds}, ${timestamp}, ${disposition},
        ${nextFollowUpDate}, ${nextFollowUpTime}, ${note}, ${JSON.stringify(tags)}::jsonb, ${isAttended},
        ${agentId}, ${agentName}, ${simSlot}, ${recordingUrl}, ${hasRecording}, ${trustScore}
      )
      ON CONFLICT (id) DO UPDATE SET
        caller_name = COALESCE(NULLIF(EXCLUDED.caller_name, ''), crm_calls.caller_name),
        lead_id = COALESCE(EXCLUDED.lead_id, crm_calls.lead_id),
        disposition = COALESCE(EXCLUDED.disposition, crm_calls.disposition),
        next_follow_up_date = COALESCE(EXCLUDED.next_follow_up_date, crm_calls.next_follow_up_date),
        next_follow_up_time = COALESCE(EXCLUDED.next_follow_up_time, crm_calls.next_follow_up_time),
        note = COALESCE(NULLIF(EXCLUDED.note, ''), crm_calls.note),
        tags = CASE
          WHEN jsonb_array_length(EXCLUDED.tags) > 0 THEN EXCLUDED.tags
          ELSE crm_calls.tags
        END,
        recording_url = COALESCE(EXCLUDED.recording_url, crm_calls.recording_url),
        has_recording = crm_calls.has_recording OR EXCLUDED.has_recording,
        ring_duration_seconds = GREATEST(crm_calls.ring_duration_seconds, EXCLUDED.ring_duration_seconds),
        trust_score = COALESCE(EXCLUDED.trust_score, crm_calls.trust_score),
        is_attended = EXCLUDED.is_attended
      RETURNING *
    `) as Record<string, unknown>[];

    const linked = rows[0] ? await syncLeadAndCallLink(sql, mapCallRow(rows[0])) : null;
    await touchDataSyncVersion(sql, ['calls', 'leads']);

    const resultCall = linked?.call ?? mapCallRow(rows[0]);
    scheduleLiveDriveSync(async () => {
      const evs: DriveSyncEvent[] = [await prepareCallDriveEvent(resultCall, linked?.lead)];
      if (linked?.lead) evs.push({ type: 'lead', lead: linked.lead });
      return evs;
    });
    const [hydratedCall] = await hydrateCallRecordingUrls([resultCall]);

    return NextResponse.json({
      success: true,
      message: 'Call logged successfully',
      data: hydratedCall ?? resultCall,
      updatedLead: linked?.lead ?? null,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to log call';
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
      return NextResponse.json({ success: false, error: 'Call id is required.' }, { status: 400 });
    }

    if (!hasDatabaseConfigured()) {
      return NextResponse.json({ success: true });
    }

    await ensureDbReady();
    const sql = getSql();
    if (body.isAttended !== undefined) {
      await sql`
        UPDATE crm_calls SET is_attended = ${Boolean(body.isAttended)} WHERE id = ${id}
      `;
    }
    if (body.recordingUrl !== undefined) {
      const safeRecUrl = normalizeRecordingUrlForStorage(
        body.recordingUrl ? String(body.recordingUrl) : ''
      );
      const rowsRec = (await sql`
        UPDATE crm_calls
        SET recording_url = ${safeRecUrl}, has_recording = ${Boolean(safeRecUrl)}
        WHERE id = ${id}
        RETURNING *
      `) as Record<string, unknown>[];
      if (rowsRec[0]) {
        await syncLeadAndCallLink(sql, mapCallRow(rowsRec[0]));
      }
    }

    await touchDataSyncVersion(sql, ['calls', 'leads']);
    const rows = (await sql`SELECT * FROM crm_calls WHERE id = ${id}`) as Record<
      string,
      unknown
    >[];
    const mapped = rows[0] ? mapCallRow(rows[0]) : null;
    if (mapped) {
      scheduleLiveDriveSync(async () => [await prepareCallDriveEvent(mapped)]);
    }
    const [hydrated] = mapped ? await hydrateCallRecordingUrls([mapped]) : [null];
    return NextResponse.json({
      success: true,
      data: hydrated,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to update call';
    return NextResponse.json({ success: false, error: message }, { status: 400 });
  }
}
