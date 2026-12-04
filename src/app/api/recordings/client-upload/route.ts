import { NextResponse } from 'next/server';
import { handleUpload, type HandleUploadBody } from '@vercel/blob/client';
import { getAuthenticatedUser } from '@/lib/auth';
import { ensureDbReady, getSql, hasDatabaseConfigured } from '@/lib/db';

/**
 * Generates direct client upload tokens for Vercel Blob so large call recordings (> 4.5MB) upload reliably.
 */
export async function POST(request: Request) {
  try {
    if (!process.env.BLOB_READ_WRITE_TOKEN) {
      return NextResponse.json(
        { error: 'Vercel Blob storage is not configured.' },
        { status: 500 }
      );
    }

    const authUser = await getAuthenticatedUser(request);
    const body = (await request.json()) as HandleUploadBody;
    const jsonResponse = await handleUpload({
      body,
      request,
      onBeforeGenerateToken: async (pathname) => {
        if (!pathname.startsWith('recordings/') || pathname.includes('..')) {
          throw new Error('Invalid upload path for recording.');
        }
        const pathAgent = pathname.split('/')[1] || '';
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
        return {
          addRandomSuffix: true,
          maximumSizeInBytes: 100 * 1024 * 1024, // up to 100MB audio calls
          allowedContentTypes: [
            'audio/mp4',
            'audio/m4a',
            'audio/x-m4a',
            'audio/mpeg',
            'audio/mp3',
            'audio/wav',
            'audio/x-wav',
            'audio/aac',
            'audio/ogg',
            'audio/opus',
            'audio/flac',
            'audio/webm',
            'audio/3gp',
            'audio/3gpp',
            'video/webm',
          ],
        };
      },
      onUploadCompleted: async () => {
        // Call record gets persisted with the returned blob URL by the client save flow
      },
    });

    return NextResponse.json(jsonResponse);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Client upload setup failed';
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
