/**
 * Edge-compatible Web Crypto helpers for signing & verifying the Android APK
 * verification cookie when ENFORCE_APK_ONLY=true and CRM_APP_CLIENT_KEY is set.
 */

export const APK_VERIFIED_COOKIE = 'crm_apk_verified';
export const SESSION_COOKIE_NAME_EDGE = 'hoas_session';

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64UrlToString(b64u: string): string {
  const b64 = b64u.replace(/-/g, '+').replace(/_/g, '/');
  const pad = b64.length % 4 === 0 ? '' : '='.repeat(4 - (b64.length % 4));
  const binary = atob(b64 + pad);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

function constantTimeEquals(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

async function computeHmac(secret: string, message: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(message));
  return toBase64Url(new Uint8Array(sig));
}

function getEdgeApkSigningSecret(): string {
  return (
    process.env.CRM_APP_CLIENT_KEY ||
    process.env.AUTH_SECRET ||
    process.env.VAPID_PRIVATE_KEY ||
    process.env.SUPABASE_DB_URL ||
    process.env.DATABASE_URL ||
    'crm-apk-fallback-key'
  );
}

async function getEdgeSessionSigningKey(): Promise<string | null> {
  const secret =
    process.env.AUTH_SECRET ||
    process.env.VAPID_PRIVATE_KEY ||
    process.env.SUPABASE_DB_URL ||
    process.env.DATABASE_URL ||
    '';
  if (!secret) return null;
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(`hoas-auth:${secret}`)
  );
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function verifySessionRoleEdge(
  token: string | undefined
): Promise<{ uid: string; role: 'admin' | 'manager' | 'employee' } | null> {
  if (!token) return null;
  try {
    const dotIdx = token.indexOf('.');
    if (dotIdx <= 0) return null;
    const payloadB64 = token.slice(0, dotIdx);
    const sigB64 = token.slice(dotIdx + 1);
    const key = await getEdgeSessionSigningKey();
    if (!key) return null;
    const expectedSig = await computeHmac(key, payloadB64);
    if (!constantTimeEquals(sigB64, expectedSig)) return null;

    const decoded = JSON.parse(fromBase64UrlToString(payloadB64)) as {
      uid?: string;
      role?: string;
      exp?: number;
    };
    if (!decoded.uid || !decoded.exp || Date.now() > decoded.exp) return null;
    const role =
      decoded.role === 'admin'
        ? 'admin'
        : decoded.role === 'manager'
          ? 'manager'
          : 'employee';
    return { uid: String(decoded.uid), role };
  } catch {
    return null;
  }
}

export async function createApkVerifiedToken(clientKey: string): Promise<string> {
  const exp = Date.now() + 7 * 24 * 60 * 60 * 1000;
  const payload = `${exp}.${clientKey.slice(0, 8)}`;
  const sig = await computeHmac(getEdgeApkSigningSecret(), payload);
  return `${payload}.${sig}`;
}

export async function verifyApkVerifiedToken(
  token: string | undefined,
  expectedClientKey: string
): Promise<boolean> {
  if (!token) return false;
  const parts = token.split('.');
  if (parts.length !== 3) return false;
  const [expStr, prefix, sig] = parts;
  const exp = Number(expStr);
  if (!Number.isFinite(exp) || Date.now() > exp) return false;
  if (prefix !== expectedClientKey.slice(0, 8)) return false;

  const expectedSig = await computeHmac(getEdgeApkSigningSecret(), `${expStr}.${prefix}`);
  return constantTimeEquals(sig, expectedSig);
}

export function isOfficialAndroidUserAgent(userAgent: string | null): boolean {
  if (!userAgent) return false;
  return /HoasAndroidApp\/|CrmAndroidApp\//i.test(userAgent);
}
