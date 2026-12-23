import { NextResponse } from 'next/server';
import { metric } from '@vercel/functions';
import { requireAuth } from '@/lib/auth';
import {
  extractB2KeyFromUrl,
  getPresignedDownloadUrl,
  isB2Configured,
  isLegacyVercelBlobUrl,
} from '@/lib/b2';

export const dynamic = 'force-dynamic';

/**
 * Resolves fresh playback/download URLs for Backblaze B2 recordings (and preserves legacy vercel-storage.com URLs).
 * Supports `?mode=json` (returns `{ url }`) or direct 302 redirect for `<audio>` / browser downloads.
 */
export async function GET(request: Request) {
  try {
    const auth = await requireAuth(request);
    if (auth.error) return auth.error;

    const { searchParams } = new URL(request.url);
    const rawUrl = (searchParams.get('url') || '').trim();
    const rawKey = (searchParams.get('key') || '').trim();
    const mode = (searchParams.get('mode') || '').trim().toLowerCase();
    const download = searchParams.get('download') === '1';
    const proxy = searchParams.get('proxy') === '1';
    const fileName = (searchParams.get('name') || '').trim() || undefined;

    const b2Key = rawKey
      ? extractB2KeyFromUrl(`b2://${rawKey.replace(/^\/+/, '')}`)
      : extractB2KeyFromUrl(rawUrl);

    if (b2Key) {
      if (!isB2Configured()) {
        return NextResponse.json(
          { success: false, error: 'Backblaze B2 storage is not configured.' },
          { status: 500 }
        );
      }
      const signedUrl = await getPresignedDownloadUrl(b2Key, {
        expiresIn: 43200,
        downloadFileName: download ? fileName || 'Call_Recording.m4a' : undefined,
      });
      metric('recordings.playback_sign', 1, { outcome: 'success', storage: 'b2' });
      if (proxy) {
        const upstream = await fetch(signedUrl, { cache: 'no-store' });
        if (!upstream.ok) {
          return NextResponse.json({ success: false, error: 'Failed to stream recording' }, { status: 502 });
        }
        return new NextResponse(upstream.body, {
          status: 200,
          headers: {
            'Content-Type': upstream.headers.get('content-type') || 'application/octet-stream',
            'Cache-Control': 'private, max-age=300',
          },
        });
      }
      if (mode === 'json') {
        return NextResponse.json({ success: true, url: signedUrl });
      }
      return NextResponse.redirect(signedUrl, 302);
    }

    if (isLegacyVercelBlobUrl(rawUrl)) {
      metric('recordings.playback_sign', 1, { outcome: 'success', storage: 'vercel_blob_legacy' });
      if (mode === 'json') {
        return NextResponse.json({ success: true, url: rawUrl });
      }
      return NextResponse.redirect(rawUrl, 302);
    }

    return NextResponse.json(
      { success: false, error: 'Invalid or unsupported recording reference.' },
      { status: 400 }
    );
  } catch (err: unknown) {
    metric('recordings.playback_sign', 1, { outcome: 'error' });
    const message = err instanceof Error ? err.message : 'Failed to resolve recording playback URL';
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}
