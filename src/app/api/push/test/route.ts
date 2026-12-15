import { NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth';
import { ensureDbReady } from '@/lib/db';
import { sendWebPushToTargets } from '@/lib/webPush';
import { BRAND } from '@/lib/tenantConfig';

export async function POST(request: Request) {
  try {
    const auth = await requireAuth(request);
    if (auth.error) return auth.error;

    const body = await request.json().catch(() => ({}));
    const userId =
      auth.user.role === 'admin' && body.userId ? String(body.userId) : auth.user.id;
    const userName =
      auth.user.role === 'admin' && body.userName ? String(body.userName) : auth.user.name;

    await ensureDbReady();
    const result = await sendWebPushToTargets(
      { userId, userName },
      {
        title: `${BRAND.appName} Phone Alerts Active`,
        body: `Test notification for ${userName || 'your account'} — follow-up & invoice alerts will appear here.`,
        url: '/?tab=followups',
        tag: `crm-test-${userId || 'user'}`,
      }
    );

    if (result.sent === 0) {
      return NextResponse.json(
        {
          success: false,
          error: 'No active push subscription found on this device yet.',
          ...result,
        },
        { status: 400 }
      );
    }

    return NextResponse.json({ success: true, ...result });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to send test push';
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}
