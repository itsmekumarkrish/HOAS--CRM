import { NextRequest, NextResponse } from 'next/server';
import {
  APK_VERIFIED_COOKIE,
  SESSION_COOKIE_NAME_EDGE,
  createApkVerifiedToken,
  isOfficialAndroidUserAgent,
  verifyApkVerifiedToken,
  verifySessionRoleEdge,
} from '@/lib/apkAuthEdge';
import {
  BRAND,
  getExpectedAppClientKey,
  getLiveSubscriptionState,
  isEnforceApkOnly,
} from '@/lib/tenantConfig';

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderBlockedPage(opts: {
  badge: string;
  title: string;
  message: string;
  footer: string;
  accentColor: string;
}): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(opts.title)} | ${escapeHtml(BRAND.appName)}</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
    body { min-height: 100vh; display: flex; align-items: center; justify-content: center; background: #f1f5f9; color: #0f172a; padding: 20px; }
    .card { width: 100%; max-width: 420px; background: #fff; border: 1px solid #e2e8f0; border-radius: 24px; overflow: hidden; box-shadow: 0 20px 45px -15px rgba(15, 23, 42, 0.18); }
    .head { background: #0b1b3d; color: #fff; padding: 26px 24px; }
    .badge { display: inline-block; font-size: 11px; font-weight: 800; letter-spacing: .06em; text-transform: uppercase; padding: 5px 10px; border-radius: 999px; background: ${opts.accentColor}; color: #fff; margin-bottom: 12px; }
    .brand { font-size: 13px; color: #93c5fd; font-weight: 700; margin-bottom: 4px; }
    h1 { font-size: 20px; font-weight: 800; line-height: 1.25; }
    .body { padding: 24px; font-size: 14px; line-height: 1.6; color: #334155; }
    .foot { margin-top: 18px; padding-top: 14px; border-top: 1px solid #e2e8f0; font-size: 12px; color: #64748b; }
  </style>
</head>
<body>
  <div class="card">
    <div class="head">
      <div class="badge">${escapeHtml(opts.badge)}</div>
      <div class="brand">${escapeHtml(BRAND.appName)}</div>
      <h1>${escapeHtml(opts.title)}</h1>
    </div>
    <div class="body">
      <p>${escapeHtml(opts.message)}</p>
      <div class="foot">${escapeHtml(opts.footer)}</div>
    </div>
  </div>
</body>
</html>`;
}

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  if (
    pathname.startsWith('/_next/') ||
    pathname === '/favicon.ico' ||
    pathname === '/manifest.webmanifest' ||
    pathname === '/sw.js' ||
    pathname.startsWith('/icon-') ||
    pathname.startsWith('/logos/') ||
    pathname.startsWith('/seed-properties/') ||
    pathname === '/api/health' ||
    pathname.startsWith('/api/schedules/')
  ) {
    return NextResponse.next();
  }

  const isApi = pathname.startsWith('/api/');

  // 1. Subscription / Billing Kill Switch
  const subscription = await getLiveSubscriptionState();
  if (!subscription.active) {
    if (isApi) {
      return NextResponse.json(
        {
          success: false,
          code: 'SUBSCRIPTION_SUSPENDED',
          error: subscription.reason,
        },
        { status: 402 }
      );
    }
    return new NextResponse(
      renderBlockedPage({
        badge: 'Service Paused',
        title: 'Subscription Renewal Required',
        message: subscription.reason,
        footer: `Contact ${BRAND.supportContact} to reactivate ${BRAND.appName}.`,
        accentColor: '#e11d48',
      }),
      {
        status: 402,
        headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
      }
    );
  }

  // 2. Desktop & Web Browser Policy (when ENFORCE_APK_ONLY=true:
  //    - Official Android APK allowed for all roles
  //    - Desktop / Web browsers allowed strictly for Admin & Managers)
  if (isEnforceApkOnly()) {
    const ua = request.headers.get('user-agent');
    const hasApkUa = isOfficialAndroidUserAgent(ua);
    const expectedKey = getExpectedAppClientKey();
    const headerKey = (request.headers.get('x-crm-app-key') || '').trim();
    const cookieToken = request.cookies.get(APK_VERIFIED_COOKIE)?.value;

    let keyVerified = !expectedKey;
    let shouldIssueCookie = false;

    if (expectedKey) {
      if (headerKey && headerKey === expectedKey) {
        keyVerified = true;
        shouldIssueCookie = true;
      } else if (await verifyApkVerifiedToken(cookieToken, expectedKey)) {
        keyVerified = true;
      }
    }

    const isApkVerified = hasApkUa && keyVerified;
    const isAuthOrLoginRoute =
      pathname === '/' ||
      pathname === '/api/auth/login' ||
      pathname === '/api/auth/logout' ||
      pathname === '/api/auth/me';

    const sessionCookie = request.cookies.get(SESSION_COOKIE_NAME_EDGE)?.value;
    const parsedSession = sessionCookie ? await verifySessionRoleEdge(sessionCookie) : null;
    const hasManagementDesktopSession = Boolean(
      parsedSession && (parsedSession.role === 'admin' || parsedSession.role === 'manager')
    );
    const hasEmployeeDesktopSession = Boolean(
      parsedSession && parsedSession.role === 'employee'
    );

    const allowedOnDesktop =
      isApkVerified ||
      hasManagementDesktopSession ||
      (isAuthOrLoginRoute && !hasEmployeeDesktopSession);

    if (!allowedOnDesktop) {
      if (isApi) {
        const res = NextResponse.json(
          {
            success: false,
            code: 'APK_ONLY_REQUIRED',
            error:
              'Desktop and web access is restricted to Admin and Managers only. Staff must use the official Android CRM app.',
          },
          { status: 403 }
        );
        if (hasEmployeeDesktopSession) {
          res.cookies.delete(SESSION_COOKIE_NAME_EDGE);
        }
        return res;
      }

      const res = new NextResponse(
        renderBlockedPage({
          badge: 'Admin & Managers Only',
          title: 'Desktop & Browser Access Restricted',
          message: `Web access to ${BRAND.appName} is available only for Admin and Manager accounts. Staff accounts must sign in using the official ${BRAND.appName} Android app.`,
          footer: `Please open the official ${BRAND.appName} Android app installed on your phone.`,
          accentColor: '#2563eb',
        }),
        {
          status: 403,
          headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
        }
      );
      if (hasEmployeeDesktopSession) {
        res.cookies.delete(SESSION_COOKIE_NAME_EDGE);
      }
      return res;
    }

    if (isApkVerified && shouldIssueCookie && expectedKey) {
      const res = NextResponse.next();
      const token = await createApkVerifiedToken(expectedKey);
      res.cookies.set(APK_VERIFIED_COOKIE, token, {
        httpOnly: true,
        sameSite: 'lax',
        secure: request.nextUrl.protocol === 'https:',
        path: '/',
        maxAge: 7 * 24 * 60 * 60,
      });
      return res;
    }
  }

  return NextResponse.next();
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
};
