import { NextResponse } from 'next/server';
import { ensureDbReady, getSql, hasDatabaseConfigured, mapUserRow, touchDataSyncVersion } from '@/lib/db';
import { INITIAL_USERS } from '@/lib/mockData';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    if (!hasDatabaseConfigured()) {
      return NextResponse.json({ success: true, data: INITIAL_USERS });
    }
    await ensureDbReady();
    const sql = getSql();
    const rows = (await sql`SELECT * FROM crm_users ORDER BY created_at ASC`) as Record<
      string,
      unknown
    >[];
    return NextResponse.json({ success: true, data: rows.map(mapUserRow) });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to load users';
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const id = body.id || `user-${Date.now()}`;
    const name = String(body.name || '').trim();
    const username = String(body.username || '').trim().toLowerCase();
    const password = String(body.password || '').trim();
    const role = body.role === 'admin' ? 'admin' : 'employee';
    const targetCalls = Number(body.targetCalls ?? 100);
    const isActive = body.isActive !== undefined ? Boolean(body.isActive) : true;
    const createdAt = body.createdAt || new Date().toISOString();
    const phone = body.phone ? String(body.phone).trim() : null;
    const email = body.email ? String(body.email).trim() : null;
    const designation = body.designation ? String(body.designation).trim() : null;
    const photoUrl = body.photoUrl ? String(body.photoUrl).trim() : null;

    if (!name || !username || !password) {
      return NextResponse.json(
        { success: false, error: 'Name, username, and password are required.' },
        { status: 400 }
      );
    }

    const avatar =
      body.avatar ||
      name
        .split(' ')
        .filter(Boolean)
        .slice(0, 2)
        .map((w: string) => w[0].toUpperCase())
        .join('') ||
      'US';

    if (hasDatabaseConfigured()) {
      await ensureDbReady();
      const sql = getSql();
      const rows = (await sql`
        INSERT INTO crm_users (
          id, name, username, password, role, avatar, target_calls, is_active, created_at,
          phone, email, designation, photo_url
        )
        VALUES (
          ${id}, ${name}, ${username}, ${password}, ${role}, ${avatar}, ${targetCalls}, ${isActive}, ${createdAt},
          ${phone}, ${email}, ${designation}, ${photoUrl}
        )
        RETURNING *
      `) as Record<string, unknown>[];

      await touchDataSyncVersion(sql);
      return NextResponse.json({ success: true, data: mapUserRow(rows[0]) });
    }

    return NextResponse.json({
      success: true,
      data: { id, name, username, password, role, avatar, targetCalls, isActive, createdAt },
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to create user';
    return NextResponse.json({ success: false, error: message }, { status: 400 });
  }
}

export async function PATCH(request: Request) {
  try {
    const body = await request.json();
    const id = String(body.id || '');
    if (!id) {
      return NextResponse.json({ success: false, error: 'User id is required.' }, { status: 400 });
    }

    if (!hasDatabaseConfigured()) {
      return NextResponse.json({ success: true });
    }

    await ensureDbReady();
    const sql = getSql();

    if (body.role !== undefined) {
      const role = body.role === 'admin' ? 'admin' : 'employee';
      await sql`UPDATE crm_users SET role = ${role} WHERE id = ${id}`;
    }
    if (body.isActive !== undefined) {
      await sql`UPDATE crm_users SET is_active = ${Boolean(body.isActive)} WHERE id = ${id}`;
    }
    if (body.password !== undefined) {
      await sql`UPDATE crm_users SET password = ${String(body.password)} WHERE id = ${id}`;
    }
    if (body.name !== undefined) {
      const nextName = String(body.name).trim();
      if (nextName) {
        await sql`UPDATE crm_users SET name = ${nextName} WHERE id = ${id}`;
      }
    }
    if (body.phone !== undefined) {
      await sql`UPDATE crm_users SET phone = ${body.phone ? String(body.phone).trim() : null} WHERE id = ${id}`;
    }
    if (body.email !== undefined) {
      await sql`UPDATE crm_users SET email = ${body.email ? String(body.email).trim() : null} WHERE id = ${id}`;
    }
    if (body.designation !== undefined) {
      await sql`UPDATE crm_users SET designation = ${body.designation ? String(body.designation).trim() : null} WHERE id = ${id}`;
    }
    if (body.photoUrl !== undefined) {
      await sql`UPDATE crm_users SET photo_url = ${body.photoUrl ? String(body.photoUrl) : null} WHERE id = ${id}`;
    }

    await touchDataSyncVersion(sql);
    const rows = (await sql`SELECT * FROM crm_users WHERE id = ${id}`) as Record<
      string,
      unknown
    >[];
    return NextResponse.json({
      success: true,
      data: rows[0] ? mapUserRow(rows[0]) : null,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to update user';
    return NextResponse.json({ success: false, error: message }, { status: 400 });
  }
}
