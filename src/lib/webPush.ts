import * as webpush from 'web-push';
import { getSql, hasDatabaseConfigured } from '@/lib/db';

export interface PushPayload {
  title: string;
  body: string;
  url?: string;
  tag?: string;
}

let vapidConfigured = false;

function ensureVapidConfigured(): boolean {
  if (vapidConfigured) return true;
  const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY || '';
  const privateKey = process.env.VAPID_PRIVATE_KEY || '';
  const subject = process.env.VAPID_SUBJECT || 'mailto:admin@keyown.com';
  if (!publicKey || !privateKey) return false;
  webpush.setVapidDetails(subject, publicKey, privateKey);
  vapidConfigured = true;
  return true;
}

export interface PushTargetFilter {
  userId?: string;
  userName?: string;
  role?: 'admin' | 'employee';
}

/**
 * Sends a Web Push notification to matching subscribed browsers and prunes stale/unsubscribed endpoints.
 */
export async function sendWebPushToTargets(
  filter: PushTargetFilter,
  payload: PushPayload
): Promise<{ sent: number; failed: number }> {
  if (!hasDatabaseConfigured() || !ensureVapidConfigured()) {
    return { sent: 0, failed: 0 };
  }
  if (!filter.userId && !filter.userName && !filter.role) {
    return { sent: 0, failed: 0 };
  }

  const sql = getSql();
  const rows = (await sql`
    SELECT endpoint, p256dh, auth, user_id, user_name, user_role
    FROM crm_push_subscriptions
  `) as Record<string, unknown>[];

  const matching = rows.filter((r) => {
    if (filter.userId && String(r.user_id) === filter.userId) return true;
    if (
      filter.userName &&
      String(r.user_name || '').trim().toLowerCase() === filter.userName.trim().toLowerCase()
    ) {
      return true;
    }
    if (filter.role && String(r.user_role) === filter.role) return true;
    return false;
  });

  if (matching.length === 0) {
    return { sent: 0, failed: 0 };
  }

  let sent = 0;
  let failed = 0;
  const message = JSON.stringify({
    title: payload.title,
    body: payload.body,
    url: payload.url || '/',
    tag: payload.tag || `hoas-crm-${Date.now()}`,
  });

  await Promise.all(
    matching.map(async (sub) => {
      const endpoint = String(sub.endpoint);
      try {
        await webpush.sendNotification(
          {
            endpoint,
            keys: {
              p256dh: String(sub.p256dh),
              auth: String(sub.auth),
            },
          },
          message
        );
        sent += 1;
      } catch (err: unknown) {
        failed += 1;
        const statusCode =
          typeof err === 'object' && err !== null && 'statusCode' in err
            ? Number((err as { statusCode?: unknown }).statusCode)
            : 0;
        if (statusCode === 404 || statusCode === 410) {
          await sql`DELETE FROM crm_push_subscriptions WHERE endpoint = ${endpoint}`.catch(
            () => {}
          );
        }
      }
    })
  );

  return { sent, failed };
}
