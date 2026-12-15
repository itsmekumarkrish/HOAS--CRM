/**
 * Edge-compatible Web Crypto helpers for signing & verifying the Android APK
 * verification cookie when ENFORCE_APK_ONLY=true and CRM_APP_CLIENT_KEY is set.
 */

export const APK_VERIFIED_COOKIE = 'crm_apk_verified';

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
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
    process.env.DATABASE_URL ||
    'crm-apk-fallback-key'
  );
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
  if (sig.length !== expectedSig.length) return false;
  let diff = 0;
  for (let i = 0; i < sig.length; i += 1) {
    diff |= sig.charCodeAt(i) ^ expectedSig.charCodeAt(i);
  }
  return diff === 0;
}

export function isOfficialAndroidUserAgent(userAgent: string | null): boolean {
  if (!userAgent) return false;
  return /HoasAndroidApp\/|CrmAndroidApp\//i.test(userAgent);
}
