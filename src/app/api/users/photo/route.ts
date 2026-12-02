import { NextResponse } from 'next/server';
import { put } from '@vercel/blob';
import {
  ensureDbReady,
  getSql,
  hasDatabaseConfigured,
  mapUserRow,
  touchDataSyncVersion,
} from '@/lib/db';

export async function POST(request: Request) {
  try {
    const formData = await request.formData();
    const userId = formData.get('userId')?.toString() || '';
    const file = formData.get('file');

    if (!userId || !(file instanceof File) || file.size === 0) {
      return NextResponse.json(
        { success: false, error: 'userId and image file are required.' },
        { status: 400 }
      );
    }

    const originalName = file.name || 'avatar.png';
    let photoUrl = '';

    if (process.env.BLOB_READ_WRITE_TOKEN) {
      const safeName = originalName.replace(/[^a-zA-Z0-9._-]/g, '_');
      const pathname = `profile-photos/${userId}/${Date.now()}_${safeName}`;
      const blob = await put(pathname, file, {
        access: 'public',
        addRandomSuffix: true,
        contentType: file.type || 'image/png',
      });
      photoUrl = blob.url;
    } else {
      if (file.size > 1_500_000) {
        return NextResponse.json(
          { success: false, error: 'Profile photo exceeds 1.5MB fallback limit.' },
          { status: 400 }
        );
      }
      const buf = Buffer.from(await file.arrayBuffer());
      const mime = file.type || 'image/png';
      photoUrl = `data:${mime};base64,${buf.toString('base64')}`;
    }

    if (!hasDatabaseConfigured()) {
      return NextResponse.json({ success: true, photoUrl });
    }

    await ensureDbReady();
    const sql = getSql();
    const rows = (await sql`
      UPDATE crm_users
      SET photo_url = ${photoUrl}
      WHERE id = ${userId}
      RETURNING *
    `) as Record<string, unknown>[];

    await touchDataSyncVersion(sql);
    return NextResponse.json({
      success: true,
      photoUrl,
      data: rows[0] ? mapUserRow(rows[0]) : null,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Profile photo upload failed';
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}
