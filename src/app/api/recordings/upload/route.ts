import crypto from 'crypto';
import { NextResponse } from 'next/server';
import { metric } from '@vercel/functions';
import { isSuperAdminCallTarget, requireAuth, sanitizePathSegment, validateUploadFile } from '@/lib/auth';
import { isB2Configured, uploadRecordingToB2 } from '@/lib/b2';
import {
  ensureDbReady,
  getSql,
  hasDatabaseConfigured,
  mapCallRow,
  syncLeadAndCallLink,
  touchDataSyncVersion,
} from '@/lib/db';
import { prepareCallDriveEvent, scheduleLiveDriveSync } from '@/lib/googleDriveBackup';

export async function POST(request: Request) {
  const startedAt = performance.now();
  try {
    const auth = await requireAuth(request);
    if (auth.error) return auth.error;

    const formData = await request.formData();
    const file = formData.get('file');
    const callId = formData.get('callId')?.toString();
    const callerNumber = formData.get('callerNumber')?.toString() || 'unknown';
    const agentId = formData.get('agentId')?.toString() || auth.user.id;

    if (await isSuperAdminCallTarget(auth.user, agentId)) {
      return NextResponse.json(
        { success: false, error: 'Call recording sync is disabled for Super Admin.' },
        { status: 403 }
      );
    }

    if (!(file instanceof File)) {
      return NextResponse.json(
        { success: false, error: 'Audio file field "file" is required.' },
        { status: 400 }
      );
    }

    const check = validateUploadFile(file, 'audio');
    if (!check.ok) {
      return NextResponse.json({ success: false, error: check.error }, { status: 400 });
    }

    if (!isB2Configured()) {
      metric('recordings.upload', 1, { outcome: 'unconfigured', storage: 'b2' });
      return NextResponse.json(
        { success: false, error: 'Backblaze B2 storage is not configured.' },
        { status: 500 }
      );
    }

    const cleanPhone = callerNumber.replace(/[^\d+]/g, '') || 'unknown';
    const safeAgent = sanitizePathSegment(agentId, 'agent');
    const suffix = crypto.randomBytes(4).toString('hex');
    const pathname = `recordings/${safeAgent}/${Date.now()}_${suffix}_${cleanPhone}.${check.ext}`;

    const body = Buffer.from(await file.arrayBuffer());
    const uploaded = await uploadRecordingToB2({
      key: pathname,
      body,
      contentType: check.contentType,
    });

    if (callId && hasDatabaseConfigured()) {
      await ensureDbReady();
      const sql = getSql();
      const rows = (await sql`
        UPDATE crm_calls
        SET recording_url = ${uploaded.canonicalUrl}, has_recording = true
        WHERE id = ${callId}
        RETURNING *
      `) as Record<string, unknown>[];
      if (rows[0]) {
        const mappedCall = mapCallRow(rows[0]);
        const linked = await syncLeadAndCallLink(sql, mappedCall);
        scheduleLiveDriveSync(async () => [await prepareCallDriveEvent(mappedCall, linked?.lead)]);
      }
      await touchDataSyncVersion(sql, ['calls', 'leads']);
    }

    metric('recordings.upload', 1, { outcome: 'success', storage: 'b2' });
    metric('recordings.upload_duration_ms', performance.now() - startedAt, { storage: 'b2' });

    return NextResponse.json({
      success: true,
      recordingUrl: uploaded.playbackUrl,
      canonicalUrl: uploaded.canonicalUrl,
      pathname: uploaded.key,
      size: file.size,
    });
  } catch (err: unknown) {
    metric('recordings.upload', 1, { outcome: 'error', storage: 'b2' });
    metric('recordings.upload_duration_ms', performance.now() - startedAt, { storage: 'b2' });
    const message = err instanceof Error ? err.message : 'Recording upload failed';
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}
