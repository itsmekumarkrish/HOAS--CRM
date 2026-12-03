'use client';

import { CRMUser } from '@/types/crm';

export type WebPushStatus = 'android_app' | 'unsupported' | 'denied' | 'enabled' | 'disabled';

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export function isAndroidCompanionWrapper(): boolean {
  if (typeof navigator === 'undefined') return false;
  return navigator.userAgent.includes('HoasAndroidApp');
}

export async function getWebPushStatus(): Promise<WebPushStatus> {
  if (typeof window === 'undefined') return 'unsupported';
  if (isAndroidCompanionWrapper()) return 'android_app';
  if (
    !('serviceWorker' in navigator) ||
    !('PushManager' in window) ||
    !('Notification' in window)
  ) {
    return 'unsupported';
  }
  if (Notification.permission === 'denied') return 'denied';
  try {
    const reg = await navigator.serviceWorker.getRegistration('/sw.js');
    if (!reg) return 'disabled';
    const sub = await reg.pushManager.getSubscription();
    return sub ? 'enabled' : 'disabled';
  } catch {
    return 'disabled';
  }
}

export async function subscribeToWebPush(
  user: CRMUser
): Promise<{ ok: boolean; status: WebPushStatus; error?: string }> {
  if (isAndroidCompanionWrapper()) {
    return { ok: true, status: 'android_app' };
  }
  if (
    typeof window === 'undefined' ||
    !('serviceWorker' in navigator) ||
    !('PushManager' in window) ||
    !('Notification' in window)
  ) {
    return { ok: false, status: 'unsupported', error: 'Web Push is not supported on this browser.' };
  }

  const vapidPublicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY || '';
  if (!vapidPublicKey) {
    return { ok: false, status: 'unsupported', error: 'Push notifications are not configured yet.' };
  }

  const permission = await Notification.requestPermission();
  if (permission !== 'granted') {
    return {
      ok: false,
      status: permission === 'denied' ? 'denied' : 'disabled',
      error:
        permission === 'denied'
          ? 'Notifications are blocked in browser settings.'
          : 'Notification permission was dismissed.',
    };
  }

  try {
    const reg = await navigator.serviceWorker.register('/sw.js');
    await navigator.serviceWorker.ready;

    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(vapidPublicKey),
      });
    }

    const res = await fetch('/api/push/subscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        subscription: sub.toJSON(),
        userId: user.id,
        userName: user.name,
        userRole: user.role,
      }),
    });
    const json = await res.json().catch(() => null);
    if (!res.ok || !json?.success) {
      return {
        ok: false,
        status: 'disabled',
        error: json?.error || 'Could not register device alerts.',
      };
    }
    return { ok: true, status: 'enabled' };
  } catch {
    return {
      ok: false,
      status: 'disabled',
      error: 'Could not enable phone alerts. If on iPhone, Add to Home Screen first.',
    };
  }
}

export async function unsubscribeFromWebPush(): Promise<{ ok: boolean; status: WebPushStatus }> {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) {
    return { ok: true, status: 'disabled' };
  }
  try {
    const reg = await navigator.serviceWorker.getRegistration('/sw.js');
    const sub = await reg?.pushManager.getSubscription();
    if (sub) {
      await fetch('/api/push/subscribe', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ endpoint: sub.endpoint }),
      }).catch(() => {});
      await sub.unsubscribe();
    }
  } catch {
    // ignore
  }
  return { ok: true, status: 'disabled' };
}
