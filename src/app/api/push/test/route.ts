import { NextResponse } from 'next/server';
import { ensureDbReady } from '@/lib/db';
import { sendWebPushToTargets } from '@/lib/webPush';

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const userId = body.userId ? String(body.userId) : undefined;
    const userName = body.userName ? String(body.userName) : undefined;

    await ensureDbReady();
    const result = await sendWebPushToTargets(
      { userId, userName },
      {
        title: 'HOAS- CRM Phone Alerts Active',
        body: `Test notification for ${userName || 'your account'} — follow-up & invoice alerts will appear here.`,
        url: '/?tab=followups',
        tag: `hoas-test-${userId || 'user'}`,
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
