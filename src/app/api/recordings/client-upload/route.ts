import { NextResponse } from 'next/server';
import { handleUpload, type HandleUploadBody } from '@vercel/blob/client';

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

    const body = (await request.json()) as HandleUploadBody;
    const jsonResponse = await handleUpload({
      body,
      request,
      onBeforeGenerateToken: async (pathname) => {
        if (!pathname.startsWith('recordings/')) {
          throw new Error('Invalid upload path for recording.');
        }
        return {
          addRandomSuffix: true,
          maximumSizeInBytes: 100 * 1024 * 1024, // up to 100MB audio calls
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
