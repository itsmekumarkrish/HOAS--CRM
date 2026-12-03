import { NextResponse } from 'next/server';
import { put } from '@vercel/blob';
import { requireAuth, sanitizePathSegment, validateUploadFile } from '@/lib/auth';
import { ensureDbReady, getSql, hasDatabaseConfigured, mapCallRow, syncLeadAndCallLink, touchDataSyncVersion } from '@/lib/db';

export async function POST(request: Request) {
  try {
    const auth = await requireAuth(request);
    if (auth.error) return auth.error;

    const formData = await request.formData();
    const file = formData.get('file');
    const callId = formData.get('callId')?.toString();
    const callerNumber = formData.get('callerNumber')?.toString() || 'unknown';
    const agentId = formData.get('agentId')?.toString() || auth.user.id;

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

    if (!process.env.BLOB_READ_WRITE_TOKEN) {
      return NextResponse.json(
        { success: false, error: 'Vercel Blob storage is not configured.' },
        { status: 500 }
      );
    }

    const cleanPhone = callerNumber.replace(/[^\d+]/g, '') || 'unknown';
    const safeAgent = sanitizePathSegment(agentId, 'agent');
    const pathname = `recordings/${safeAgent}/${Date.now()}_${cleanPhone}.${check.ext}`;

    const blob = await put(pathname, file, {
      access: 'public',
      addRandomSuffix: true,
      contentType: check.contentType,
    });

    if (callId && hasDatabaseConfigured()) {
      await ensureDbReady();
      const sql = getSql();
      const rows = (await sql`
        UPDATE crm_calls
        SET recording_url = ${blob.url}, has_recording = true
        WHERE id = ${callId}
        RETURNING *
      `) as Record<string, unknown>[];
      if (rows[0]) {
        await syncLeadAndCallLink(sql, mapCallRow(rows[0]));
      }
      await touchDataSyncVersion(sql);
    }

    return NextResponse.json({
      success: true,
      recordingUrl: blob.url,
      pathname: blob.pathname,
      size: file.size,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Recording upload failed';
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}
