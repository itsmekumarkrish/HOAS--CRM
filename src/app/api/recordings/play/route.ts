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
    const fresh = searchParams.get('fresh') === '1';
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
        fresh,
        downloadFileName: download ? fileName || 'Call_Recording.m4a' : undefined,
      });
      metric('recordings.playback_sign', 1, { outcome: 'success', storage: 'b2' });
      if (proxy) {
        const rangeHeader = request.headers.get('range');
        const upstream = await fetch(signedUrl, {
          cache: 'no-store',
          headers: rangeHeader ? { Range: rangeHeader } : undefined,
        });
        if (!upstream.ok && upstream.status !== 206) {
          return NextResponse.json({ success: false, error: 'Failed to stream recording' }, { status: 502 });
        }
        const headers = new Headers();
        headers.set('Content-Type', upstream.headers.get('content-type') || 'application/octet-stream');
        headers.set('Cache-Control', 'private, max-age=300');
        headers.set('Accept-Ranges', upstream.headers.get('accept-ranges') || 'bytes');
        const contentLen = upstream.headers.get('content-length');
        if (contentLen) headers.set('Content-Length', contentLen);
        const contentRange = upstream.headers.get('content-range');
        if (contentRange) headers.set('Content-Range', contentRange);
        return new NextResponse(upstream.body, {
          status: upstream.status === 206 ? 206 : 200,
          headers,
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
