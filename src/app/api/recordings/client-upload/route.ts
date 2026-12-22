import { NextResponse } from 'next/server';
import { metric } from '@vercel/functions';
import { getAuthenticatedUser, isSuperAdminCallTarget, resolveAudioUploadMeta } from '@/lib/auth';
import {
  createPresignedRecordingUpload,
  isB2Configured,
  sanitizeRecordingObjectKey,
} from '@/lib/b2';
import { ensureDbReady, getSql, hasDatabaseConfigured } from '@/lib/db';

const MAX_RECORDING_BYTES = 100 * 1024 * 1024;

/**
 * Generates direct Backblaze B2 presigned PUT URLs so large call recordings (> 3.8MB)
 * upload directly from web browser or Android app without hitting Vercel payload limits.
 */
export async function POST(request: Request) {
  const startedAt = performance.now();
  try {
    if (!isB2Configured()) {
      metric('recordings.presign', 1, { outcome: 'unconfigured', storage: 'b2' });
      return NextResponse.json(
        { error: 'Backblaze B2 storage is not configured.' },
        { status: 500 }
      );
    }

    const authUser = await getAuthenticatedUser(request);
    const rawBody = (await request.json()) as {
      pathname?: string;
      contentType?: string;
      size?: number;
      type?: string;
      payload?: { pathname?: string };
    };

    // Legacy @vercel/blob/client handshake is no longer backed by Vercel Blob
    if (rawBody?.type === 'blob.generate-client-token') {
      return NextResponse.json(
        { error: 'Client upload migrated to Backblaze B2. Please refresh the app or update APK.' },
        { status: 400 }
      );
    }

    const rawPathname = String(rawBody?.pathname || rawBody?.payload?.pathname || '').trim();
    const key = sanitizeRecordingObjectKey(rawPathname);

    const pathAgent = key.split('/')[1] || '';
    if (await isSuperAdminCallTarget(authUser, pathAgent)) {
      return NextResponse.json(
        { error: 'Call recording sync is disabled for Super Admin.' },
        { status: 403 }
      );
    }
    if (!authUser) {
      if (!hasDatabaseConfigured() || !pathAgent || pathAgent === 'agent-1') {
        throw new Error('Authentication required for recording upload.');
      }
      await ensureDbReady();
      const sql = getSql();
      const active = (await sql`
        SELECT id FROM crm_users WHERE id = ${pathAgent} AND is_active = TRUE LIMIT 1
      `) as { id: string }[];
      if (!active[0]) {
        throw new Error('Authentication required for recording upload.');
      }
    }

    const fileSize = Number(rawBody?.size ?? 0);
    if (Number.isFinite(fileSize) && fileSize > MAX_RECORDING_BYTES) {
      throw new Error('Audio file exceeds 100MB limit.');
    }

    const audioCheck = resolveAudioUploadMeta(key, rawBody?.contentType);
    if (!audioCheck.ok) {
      throw new Error(audioCheck.error);
    }

    const presigned = await createPresignedRecordingUpload({
      key,
      contentType: audioCheck.contentType,
      expiresIn: 900,
    });

    metric('recordings.presign', 1, { outcome: 'success', storage: 'b2' });
    metric('recordings.presign_duration_ms', performance.now() - startedAt, { storage: 'b2' });

    return NextResponse.json({
      success: true,
      uploadUrl: presigned.uploadUrl,
      method: 'PUT',
      headers: {
        'Content-Type': presigned.contentType,
      },
      key: presigned.key,
      pathname: presigned.key,
      canonicalUrl: presigned.canonicalUrl,
      recordingUrl: presigned.playbackUrl,
    });
  } catch (err: unknown) {
    metric('recordings.presign', 1, { outcome: 'error', storage: 'b2' });
    const message = err instanceof Error ? err.message : 'Client upload setup failed';
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
