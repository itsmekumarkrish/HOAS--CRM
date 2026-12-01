import { NextResponse } from 'next/server';
import { put } from '@vercel/blob';
import { ensureDbReady, getSql, hasDatabaseConfigured } from '@/lib/db';

export async function POST(request: Request) {
  try {
    const formData = await request.formData();
    const file = formData.get('file');
    const callId = formData.get('callId')?.toString();
    const callerNumber = formData.get('callerNumber')?.toString() || 'unknown';
    const agentId = formData.get('agentId')?.toString() || 'agent';

    if (!(file instanceof File)) {
      return NextResponse.json(
        { success: false, error: 'Audio file field "file" is required.' },
        { status: 400 }
      );
    }

    if (!process.env.BLOB_READ_WRITE_TOKEN) {
      return NextResponse.json(
        { success: false, error: 'Vercel Blob storage is not configured.' },
        { status: 500 }
      );
    }

    const cleanPhone = callerNumber.replace(/[^\d+]/g, '') || 'unknown';
    const ext = file.name.split('.').pop() || 'm4a';
    const safeAgent = agentId.replace(/[^a-zA-Z0-9_-]/g, '');
    const pathname = `recordings/${safeAgent}/${Date.now()}_${cleanPhone}.${ext}`;

    const blob = await put(pathname, file, {
      access: 'public',
      addRandomSuffix: true,
      contentType: file.type || 'audio/mp4',
    });

    if (callId && hasDatabaseConfigured()) {
      await ensureDbReady();
      const sql = getSql();
      await sql`
        UPDATE crm_calls
        SET recording_url = ${blob.url}, has_recording = true
        WHERE id = ${callId}
      `;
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
