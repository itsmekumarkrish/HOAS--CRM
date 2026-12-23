import crypto from 'crypto';
import { NextResponse } from 'next/server';
import { metric } from '@vercel/functions';
import { getAuthenticatedUser, isSuperAdminCallTarget, sanitizePathSegment, validateUploadFile } from '@/lib/auth';
import {
  hydrateCallRecordingUrls,
  isB2Configured,
  normalizeRecordingUrlForStorage,
  uploadRecordingToB2,
} from '@/lib/b2';
import { ensureDbReady, getSql, hasDatabaseConfigured, mapCallRow, syncLeadAndCallLink, touchDataSyncVersion } from '@/lib/db';
import { DriveSyncEvent, prepareCallDriveEvent, scheduleLiveDriveSync } from '@/lib/googleDriveBackup';
import { CallLog, Lead, RunoDisposition } from '@/types/crm';
import { BRAND } from '@/lib/tenantConfig';

interface SyncCallItem {
  id?: string;
  leadId?: string;
  number?: string;
  callerNumber?: string;
  cachedName?: string;
  callerName?: string;
  calleeNumber?: string;
  calleeName?: string;
  type?: number;
  callType?: 'incoming' | 'outgoing' | 'missed';
  duration?: string | number;
  durationSeconds?: number;
  ringDuration?: string | number;
  ringDurationSeconds?: number;
  date?: string | number;
  timestamp?: string;
  disposition?: RunoDisposition;
  nextFollowUpDate?: string;
  nextFollowUpTime?: string;
  note?: string;
  tags?: string[];
  simId?: number;
  simSlot?: 1 | 2;
  recordingUrl?: string;
  hasRecording?: boolean;
  isAttended?: boolean;
  trustScore?: number | null;
}

export async function POST(request: Request) {
  try {
    const authUser = await getAuthenticatedUser(request);
    const contentType = request.headers.get('content-type') || '';
    let deviceId = 'web-browser';
    let agentId = authUser?.id || '';
    let agentName = authUser?.name || '';
    let batch: SyncCallItem[] = [];

    let audioFile: File | null = null;

    // Support both multipart/form-data (Android uploading audio + call JSON) and JSON batch
    if (contentType.includes('multipart/form-data')) {
      const formData = await request.formData();
      deviceId = formData.get('deviceId')?.toString() || 'android-device';
      if (!authUser) {
        agentId = formData.get('agentId')?.toString() || '';
        agentName = formData.get('agentName')?.toString() || '';
      }

      const batchRaw = formData.get('batch')?.toString();
      const singleRaw = formData.get('call')?.toString();
      if (batchRaw) {
        batch = JSON.parse(batchRaw);
      } else if (singleRaw) {
        batch = [JSON.parse(singleRaw)];
      } else {
        batch = [
          {
            id: formData.get('id')?.toString(),
            number: formData.get('number')?.toString() || formData.get('callerNumber')?.toString(),
            cachedName: formData.get('cachedName')?.toString() || formData.get('callerName')?.toString(),
            type: Number(formData.get('type') || 2),
            duration: formData.get('duration')?.toString() || '0',
            ringDuration: formData.get('ringDuration')?.toString() || '0',
            date: formData.get('date')?.toString(),
            note: formData.get('note')?.toString(),
            disposition: formData.get('disposition')?.toString() as RunoDisposition | undefined,
            simId: Number(formData.get('simId') || 1),
          },
        ];
      }

      const candidate = formData.get('file') || formData.get('recording');
      if (candidate instanceof File && candidate.size > 0) {
        audioFile = candidate;
      }
    } else {
      const body = await request.json();
      deviceId = body.deviceId || 'web-browser';
      const canOverrideTarget =
        !authUser ||
        ((authUser.role === 'admin' || authUser.role === 'manager') &&
          deviceId === 'web-browser' &&
          Boolean(body.agentId));
      if (canOverrideTarget) {
        agentId = body.agentId ? String(body.agentId) : agentId;
        agentName = body.agentName ? String(body.agentName) : agentName;
      }
      batch = Array.isArray(body.batch) ? body.batch : [];
    }

    const effectiveActorForBlock =
      authUser && agentId && agentId !== authUser.id ? null : authUser;
    if (await isSuperAdminCallTarget(effectiveActorForBlock, agentId)) {
      return NextResponse.json({
        success: true,
        skipped: true,
        skippedSuperAdmin: true,
        reason: 'Call syncing is disabled for Super Admin.',
        synced: 0,
        newCount: 0,
        data: [],
      });
    }

    if (!Array.isArray(batch)) {
      return NextResponse.json(
        { success: false, error: 'batch must be an array of call records' },
        { status: 400 }
      );
    }

    if (audioFile && batch.length > 0) {
      const check = validateUploadFile(audioFile, 'audio');
      if (!check.ok) {
        return NextResponse.json({ success: false, error: check.error }, { status: 400 });
      }
      if (isB2Configured()) {
        const phone = (batch[0].callerNumber || batch[0].number || 'unknown').replace(/[^\d+]/g, '') || 'unknown';
        const safeAgent = sanitizePathSegment(agentId || 'agent', 'agent');
        const suffix = crypto.randomBytes(4).toString('hex');
        const key = `recordings/${safeAgent}/${Date.now()}_${suffix}_${phone}.${check.ext}`;
        const uploaded = await uploadRecordingToB2({
          key,
          body: Buffer.from(await audioFile.arrayBuffer()),
          contentType: check.contentType,
        });
        batch[0].recordingUrl = uploaded.canonicalUrl;
        batch[0].hasRecording = true;
        metric('recordings.upload', 1, { outcome: 'success', storage: 'b2', source: 'android_sync' });
      }
    }

    const normalized: CallLog[] = batch.map((item, idx) => {
      const callType: CallLog['callType'] =
        item.callType ?? (item.type === 1 ? 'incoming' : item.type === 3 ? 'missed' : 'outgoing');
      const rawDur =
        item.durationSeconds !== undefined
          ? Number(item.durationSeconds)
          : parseInt(String(item.duration ?? '0'), 10);
      const durationSeconds = Number.isFinite(rawDur) && rawDur >= 0 ? Math.round(rawDur) : 0;
      const rawRing =
        item.ringDurationSeconds !== undefined
          ? Number(item.ringDurationSeconds)
          : parseInt(String(item.ringDuration ?? '0'), 10);
      const ringDurationSeconds = Number.isFinite(rawRing) && rawRing >= 0 ? Math.round(rawRing) : 0;

      let parsedDate = new Date();
      if (item.timestamp) {
        const d = new Date(item.timestamp);
        if (Number.isFinite(d.getTime())) parsedDate = d;
      } else if (item.date) {
        const d = new Date(
          typeof item.date === 'number' || /^\d+$/.test(String(item.date))
            ? parseInt(String(item.date), 10)
            : String(item.date)
        );
        if (Number.isFinite(d.getTime())) parsedDate = d;
      }
      const timestamp = parsedDate.toISOString();

      return {
        id: item.id || `synced-${Date.now()}-${idx}`,
        leadId: item.leadId,
        callerNumber: item.callerNumber || item.number || 'Unknown',
        callerName: item.callerName || item.cachedName || undefined,
        calleeNumber: item.calleeNumber || '+91 99999 00001',
        calleeName: item.calleeName || agentName || `${BRAND.shortName} Relationship Manager`,
        callType,
        durationSeconds,
        ringDurationSeconds,
        timestamp,
        disposition: item.disposition,
        nextFollowUpDate: item.nextFollowUpDate,
        nextFollowUpTime: item.nextFollowUpTime,
        note: item.note || '',
        tags: Array.isArray(item.tags) && item.tags.length ? item.tags : ['Synced Call'],
        isAttended: item.isAttended !== undefined ? item.isAttended : callType !== 'missed',
        agentId,
        agentName,
        simSlot: (item.simSlot === 2 || item.simId === 2 ? 2 : 1) as 1 | 2,
        recordingUrl: normalizeRecordingUrlForStorage(item.recordingUrl) ?? undefined,
        hasRecording: Boolean(normalizeRecordingUrlForStorage(item.recordingUrl)),
        trustScore:
          item.trustScore !== undefined &&
            item.trustScore !== null &&
            Number.isFinite(Number(item.trustScore))
            ? Math.max(0, Math.min(100, Math.round(Number(item.trustScore))))
            : undefined,
      };
    });

    if (!hasDatabaseConfigured()) {
      const hydrated = await hydrateCallRecordingUrls(normalized);
      return NextResponse.json({
        success: true,
        syncedCount: hydrated.length,
        message: `Processed ${hydrated.length} call logs from ${deviceId}`,
        data: hydrated,
      });
    }

    await ensureDbReady();
    const sql = getSql();

    // Prevent anonymous "Telecaller" / "agent-1" calls from polluting Employee Report if an older APK uploads before session sync
    if (
      !agentName ||
      agentName.trim().toLowerCase() === 'telecaller' ||
      agentId === 'agent-1'
    ) {
      let resolved: { id: string; name: string } | null = null;
      const samplePhone10 = normalized[0]?.callerNumber.replace(/\D/g, '').slice(-10) || '';
      if (samplePhone10.length >= 7) {
        const leadOwnerRows = (await sql`
          SELECT u.id, u.name
          FROM crm_leads l
          JOIN crm_users u ON LOWER(u.name) = LOWER(l.assigned_agent)
          WHERE RIGHT(REGEXP_REPLACE(l.phone, '[^0-9]', '', 'g'), 10) = ${samplePhone10}
            AND u.is_active = TRUE
          ORDER BY l.created_at DESC
          LIMIT 1
        `) as Record<string, unknown>[];
        if (leadOwnerRows[0]) {
          resolved = {
            id: String(leadOwnerRows[0].id),
            name: String(leadOwnerRows[0].name),
          };
        }
      }
      if (!resolved && deviceId && deviceId !== 'android-device' && deviceId !== 'web-browser') {
        const deviceOwnerRows = (await sql`
          SELECT agent_id, agent_name
          FROM crm_calls
          WHERE device_id = ${deviceId}
            AND agent_id <> 'agent-1'
            AND LOWER(agent_name) <> 'telecaller'
          ORDER BY timestamp DESC
          LIMIT 1
        `) as Record<string, unknown>[];
        if (deviceOwnerRows[0]) {
          resolved = {
            id: String(deviceOwnerRows[0].agent_id),
            name: String(deviceOwnerRows[0].agent_name),
          };
        }
      }
      if (resolved) {
        agentId = resolved.id;
        agentName = resolved.name;
        for (const item of normalized) {
          item.agentId = resolved.id;
          item.agentName = resolved.name;
          item.calleeName = resolved.name;
        }
      } else {
        return NextResponse.json(
          { success: false, error: 'Agent session not initialized on device yet' },
          { status: 409 }
        );
      }
    }

    // Enforce server-side Company SIM slot filter if the agent has an explicit work_sim_slot (1 or 2)
    let allowedSimSlot = 0;
    if (agentId) {
      const userSlotRows = (await sql`
        SELECT work_sim_slot FROM crm_users WHERE id = ${agentId} LIMIT 1
      `) as Record<string, unknown>[];
      const rawSlot = Number(userSlotRows[0]?.work_sim_slot ?? 0);
      if (rawSlot === 1 || rawSlot === 2) {
        allowedSimSlot = rawSlot;
      }
    }

    const filteredCalls =
      allowedSimSlot === 1 || allowedSimSlot === 2
        ? normalized.filter((c) => {
            const isMobileSync = deviceId !== 'web-browser' && !c.id.startsWith('manual-');
            return !isMobileSync || c.simSlot === allowedSimSlot;
          })
        : normalized;

    const skippedPersonalCount = normalized.length - filteredCalls.length;
    if (filteredCalls.length === 0) {
      return NextResponse.json({
        success: true,
        syncedCount: 0,
        skippedPersonalCount,
        updatedLeads: [],
        message: 'Skipped non-company SIM call(s) for employee privacy.',
        data: [],
      });
    }

    const saved: CallLog[] = [];
    const updatedLeadsMap = new Map<string, Lead>();

    for (const c of filteredCalls) {
      const rows = (await sql`
        INSERT INTO crm_calls (
          id, lead_id, caller_number, caller_name, callee_number, callee_name,
          call_type, duration_seconds, ring_duration_seconds, timestamp, disposition,
          next_follow_up_date, next_follow_up_time, note, tags, is_attended,
          agent_id, agent_name, sim_slot, recording_url, has_recording, device_id, trust_score
        )
        VALUES (
          ${c.id}, ${c.leadId ?? null}, ${c.callerNumber}, ${c.callerName ?? null},
          ${c.calleeNumber}, ${c.calleeName ?? null}, ${c.callType}, ${c.durationSeconds},
          ${c.ringDurationSeconds ?? 0}, ${c.timestamp}, ${c.disposition ?? null},
          ${c.nextFollowUpDate ?? null}, ${c.nextFollowUpTime ?? null}, ${c.note ?? ''},
          ${JSON.stringify(c.tags)}::jsonb, ${c.isAttended}, ${c.agentId}, ${c.agentName},
          ${c.simSlot}, ${c.recordingUrl ?? null}, ${Boolean(c.hasRecording)}, ${deviceId},
          ${c.trustScore ?? null}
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
          duration_seconds = GREATEST(crm_calls.duration_seconds, EXCLUDED.duration_seconds),
          ring_duration_seconds = GREATEST(crm_calls.ring_duration_seconds, EXCLUDED.ring_duration_seconds),
          trust_score = COALESCE(EXCLUDED.trust_score, crm_calls.trust_score)
        RETURNING *
      `) as Record<string, unknown>[];

      if (rows[0]) {
        const mapped = mapCallRow(rows[0]);
        const linked = await syncLeadAndCallLink(sql, mapped);
        saved.push(linked.call);
        if (linked.lead) updatedLeadsMap.set(linked.lead.id, linked.lead);
      }
    }

    await touchDataSyncVersion(sql, ['calls', 'leads']);
    if (saved.length > 0) {
      const leadsList = Array.from(updatedLeadsMap.values());
      scheduleLiveDriveSync(async () => {
        const events: DriveSyncEvent[] = [];
        for (const l of leadsList.slice(0, 25)) {
          events.push({ type: 'lead', lead: l });
        }
        for (const c of saved.slice(0, 25)) {
          const matchedLead = c.leadId ? updatedLeadsMap.get(c.leadId) : undefined;
          events.push(await prepareCallDriveEvent(c, matchedLead));
        }
        return events;
      });
    }
    const hydratedSaved = await hydrateCallRecordingUrls(saved);
    return NextResponse.json({
      success: true,
      syncedCount: hydratedSaved.length,
      skippedPersonalCount,
      updatedLeads: Array.from(updatedLeadsMap.values()),
      message: `Synchronized ${hydratedSaved.length} call logs from ${deviceId}`,
      data: hydratedSaved,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Sync failed';
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}
