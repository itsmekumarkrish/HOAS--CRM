import { NextResponse } from 'next/server';
import { put } from '@vercel/blob';
import { requireAuth, sanitizePathSegment, validateUploadFile } from '@/lib/auth';
import {
  ensureDbReady,
  getSql,
  hasDatabaseConfigured,
  mapUserRow,
  touchDataSyncVersion,
} from '@/lib/db';

export async function POST(request: Request) {
  try {
    const auth = await requireAuth(request);
    if (auth.error) return auth.error;

    const formData = await request.formData();
    const userId = formData.get('userId')?.toString() || '';
    const file = formData.get('file');

    if (!userId || !(file instanceof File) || file.size === 0) {
      return NextResponse.json(
        { success: false, error: 'userId and image file are required.' },
        { status: 400 }
      );
    }

    if (auth.user.role !== 'admin' && auth.user.id !== userId) {
      return NextResponse.json({ success: false, error: 'Forbidden' }, { status: 403 });
    }

    const check = validateUploadFile(file, 'image');
    if (!check.ok) {
      return NextResponse.json({ success: false, error: check.error }, { status: 400 });
    }

    let photoUrl = '';

    if (process.env.BLOB_READ_WRITE_TOKEN) {
      const safeUserId = sanitizePathSegment(userId, 'user');
      const pathname = `profile-photos/${safeUserId}/${Date.now()}_avatar.${check.ext}`;
      const blob = await put(pathname, file, {
        access: 'public',
        addRandomSuffix: true,
        contentType: check.contentType,
      });
      photoUrl = blob.url;
    } else {
      if (file.size > 250_000) {
        return NextResponse.json(
          { success: false, error: 'Profile photo exceeds 250KB fallback limit.' },
          { status: 400 }
        );
      }
      const buf = Buffer.from(await file.arrayBuffer());
      photoUrl = `data:${check.contentType};base64,${buf.toString('base64')}`;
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

    await touchDataSyncVersion(sql, 'users');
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
