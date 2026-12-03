import { NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth';
import { ensureDbReady, getSql, hasDatabaseConfigured } from '@/lib/db';

export async function POST(request: Request) {
  try {
    const authResult = await requireAuth(request);
    if (authResult.error) return authResult.error;

    const body = await request.json();
    const subscription = body.subscription as
      | { endpoint?: string; keys?: { p256dh?: string; auth?: string } }
      | undefined;
    const userId = authResult.user.id;
    const userName = authResult.user.name;
    const userRole = authResult.user.role;

    const endpoint = subscription?.endpoint ? String(subscription.endpoint) : '';
    const p256dh = subscription?.keys?.p256dh ? String(subscription.keys.p256dh) : '';
    const auth = subscription?.keys?.auth ? String(subscription.keys.auth) : '';

    if (!endpoint || !p256dh || !auth || !userId || !userName) {
      return NextResponse.json(
        { success: false, error: 'Valid push subscription and user info are required.' },
        { status: 400 }
      );
    }

    if (!hasDatabaseConfigured()) {
      return NextResponse.json({ success: true });
    }

    await ensureDbReady();
    const sql = getSql();
    const id = `push-${Buffer.from(endpoint).toString('base64url').slice(-24)}`;
    const ua = request.headers.get('user-agent') || '';

    await sql`
      INSERT INTO crm_push_subscriptions (
        id, endpoint, p256dh, auth, user_id, user_name, user_role, user_agent, updated_at
      )
      VALUES (
        ${id}, ${endpoint}, ${p256dh}, ${auth}, ${userId}, ${userName}, ${userRole}, ${ua}, NOW()
      )
      ON CONFLICT (endpoint) DO UPDATE SET
        p256dh = EXCLUDED.p256dh,
        auth = EXCLUDED.auth,
        user_id = EXCLUDED.user_id,
        user_name = EXCLUDED.user_name,
        user_role = EXCLUDED.user_role,
        user_agent = EXCLUDED.user_agent,
        updated_at = NOW()
    `;

    return NextResponse.json({ success: true });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to save push subscription';
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
  try {
    const authResult = await requireAuth(request);
    if (authResult.error) return authResult.error;

    const body = await request.json();
    const endpoint = String(body.endpoint || '').trim();
    if (!endpoint) {
      return NextResponse.json({ success: false, error: 'endpoint is required.' }, { status: 400 });
    }

    if (!hasDatabaseConfigured()) {
      return NextResponse.json({ success: true });
    }

    await ensureDbReady();
    const sql = getSql();
    await sql`DELETE FROM crm_push_subscriptions WHERE endpoint = ${endpoint}`;
    return NextResponse.json({ success: true });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to remove push subscription';
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}
