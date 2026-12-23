import crypto from 'crypto';
import { NextResponse } from 'next/server';
import { ensureDbReady, getSql, hasDatabaseConfigured, mapUserRow } from '@/lib/db';
import { isSuperAdminUser } from '@/lib/permissions';
import { hashPassword, verifyPassword } from '@/lib/password';
import { APK_VERIFIED_COOKIE, isOfficialAndroidUserAgent } from '@/lib/apkAuthEdge';
import { getExpectedAppClientKey, isEnforceApkOnly } from '@/lib/tenantConfig';
import { CRMUser, UserRole } from '@/types/crm';

export { hashPassword, verifyPassword };

export const SESSION_COOKIE_NAME = 'hoas_session';
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

function getAuthSecret(): string {
  const secret =
    process.env.AUTH_SECRET ||
    process.env.VAPID_PRIVATE_KEY ||
    process.env.SUPABASE_DB_URL ||
    process.env.DATABASE_URL ||
    '';
  if (!secret) {
    throw new Error('AUTH_SECRET is not configured');
  }
  return crypto.createHash('sha256').update(`hoas-auth:${secret}`).digest('hex');
}

export function isDesktopAllowedRole(role: UserRole): boolean {
  return role === 'admin' || role === 'manager';
}

function extractCookieValue(request: Request, cookieName: string): string | null {
  const cookieHeader = request.headers.get('cookie') || '';
  for (const part of cookieHeader.split(';')) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    if (part.slice(0, eq).trim() === cookieName) {
      return decodeURIComponent(part.slice(eq + 1).trim());
    }
  }
  return null;
}

function verifyNodeApkToken(token: string | null, expectedKey: string): boolean {
  if (!token) return false;
  const parts = token.split('.');
  if (parts.length !== 3) return false;
  const [expStr, prefix, sig] = parts;
  const exp = Number(expStr);
  if (!Number.isFinite(exp) || Date.now() > exp) return false;
  if (prefix !== expectedKey.slice(0, 8)) return false;

  const signingSecret =
    process.env.CRM_APP_CLIENT_KEY ||
    process.env.AUTH_SECRET ||
    process.env.VAPID_PRIVATE_KEY ||
    process.env.SUPABASE_DB_URL ||
    process.env.DATABASE_URL ||
    'crm-apk-fallback-key';
  const expectedSig = crypto
    .createHmac('sha256', signingSecret)
    .update(`${expStr}.${prefix}`)
    .digest('base64url');
  const a = Buffer.from(sig, 'utf8');
  const b = Buffer.from(expectedSig, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function isVerifiedApkRequestNode(request: Request): boolean {
  const ua = request.headers.get('user-agent');
  if (!isOfficialAndroidUserAgent(ua)) return false;
  const expectedKey = getExpectedAppClientKey();
  if (!expectedKey) return true;
  const headerKey = (request.headers.get('x-crm-app-key') || '').trim();
  if (headerKey && headerKey === expectedKey) return true;
  return verifyNodeApkToken(extractCookieValue(request, APK_VERIFIED_COOKIE), expectedKey);
}

export function createSessionToken(user: { id: string; role: UserRole }): string {
  const now = Date.now();
  const payload = Buffer.from(
    JSON.stringify({
      uid: user.id,
      role: user.role,
      iat: now,
      exp: now + SESSION_TTL_MS,
    }),
    'utf8'
  ).toString('base64url');
  const sig = crypto
    .createHmac('sha256', getAuthSecret())
    .update(payload)
    .digest('base64url');
  return `${payload}.${sig}`;
}

export function verifySessionToken(token: string): { uid: string; role: UserRole } | null {
  try {
    const dotIdx = token.indexOf('.');
    if (dotIdx <= 0) return null;
    const payloadB64 = token.slice(0, dotIdx);
    const sigB64 = token.slice(dotIdx + 1);
    const expectedSig = crypto
      .createHmac('sha256', getAuthSecret())
      .update(payloadB64)
      .digest('base64url');
    const a = Buffer.from(sigB64, 'utf8');
    const b = Buffer.from(expectedSig, 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return null;
    }
    const decoded = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as {
      uid?: string;
      role?: string;
      exp?: number;
    };
    if (!decoded.uid || !decoded.exp || Date.now() > decoded.exp) {
      return null;
    }
    const parsedRole: UserRole =
      decoded.role === 'admin'
        ? 'admin'
        : decoded.role === 'manager'
        ? 'manager'
        : 'employee';
    return {
      uid: String(decoded.uid),
      role: parsedRole,
    };
  } catch {
    return null;
  }
}

export function extractTokenFromRequest(request: Request): string | null {
  const authHeader = request.headers.get('authorization') || '';
  if (authHeader.toLowerCase().startsWith('bearer ')) {
    const bearer = authHeader.slice(7).trim();
    if (bearer) return bearer;
  }
  const cookieHeader = request.headers.get('cookie') || '';
  for (const part of cookieHeader.split(';')) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const key = part.slice(0, eq).trim();
    if (key === SESSION_COOKIE_NAME) {
      return decodeURIComponent(part.slice(eq + 1).trim());
    }
  }
  return null;
}

export async function getAuthenticatedUser(request: Request): Promise<CRMUser | null> {
  const token = extractTokenFromRequest(request);
  if (!token) return null;
  const parsed = verifySessionToken(token);
  if (!parsed) return null;

  if (!hasDatabaseConfigured()) {
    return {
      id: parsed.uid,
      name:
        parsed.role === 'admin'
          ? 'Admin Manager'
          : parsed.role === 'manager'
          ? 'Team Manager'
          : 'Employee',
      username: parsed.uid,
      password: '',
      role: parsed.role,
      avatar: parsed.role === 'admin' ? 'AM' : parsed.role === 'manager' ? 'TM' : 'EM',
      targetCalls: parsed.role === 'admin' ? 0 : 100,
      leadsAssignEnabled: parsed.role !== 'admin',
      isActive: true,
      createdAt: new Date().toISOString(),
    };
  }

  await ensureDbReady();
  const sql = getSql();
  const rows = (await sql`
    SELECT
      id, name, username, role, avatar, target_calls, leads_assign_enabled, is_active, created_at,
      live_status, last_seen_at, phone, work_sim_slot, email, designation,
      permissions, managed_agent_ids
    FROM crm_users
    WHERE id = ${parsed.uid} AND is_active = TRUE
    LIMIT 1
  `) as Record<string, unknown>[];

  if (!rows[0]) return null;
  const user = mapUserRow(rows[0]);
  if (isEnforceApkOnly() && !isDesktopAllowedRole(user.role) && !isVerifiedApkRequestNode(request)) {
    return null;
  }
  return user;
}

export async function isSuperAdminCallTarget(
  authUser: CRMUser | null | undefined,
  agentId?: string | null
): Promise<boolean> {
  if (isSuperAdminUser(authUser)) return true;
  const cleanId = String(agentId || '').trim();
  if (!cleanId) return false;
  if (cleanId === 'admin-1') return true;
  if (!hasDatabaseConfigured()) return false;
  try {
    await ensureDbReady();
    const sql = getSql();
    const rows = (await sql`
      SELECT id, username, role
      FROM crm_users
      WHERE id = ${cleanId}
      LIMIT 1
    `) as { id?: string; username?: string; role?: string }[];
    const row = rows[0];
    if (!row) return false;
    return isSuperAdminUser({
      id: String(row.id || ''),
      username: String(row.username || ''),
      role: row.role === 'admin' ? 'admin' : row.role === 'manager' ? 'manager' : 'employee',
    });
  } catch {
    return false;
  }
}

export async function requireAuth(
  request: Request,
  options?: { adminOnly?: boolean }
): Promise<{ user: CRMUser; error?: never } | { user?: never; error: NextResponse }> {
  const user = await getAuthenticatedUser(request);
  if (!user) {
    return {
      error: NextResponse.json(
        { success: false, error: 'Authentication required' },
        { status: 401 }
      ),
    };
  }
  if (options?.adminOnly && user.role !== 'admin') {
    return {
      error: NextResponse.json(
        { success: false, error: 'Admin permission required' },
        { status: 403 }
      ),
    };
  }
  return { user };
}

export function applySessionCookie(response: NextResponse, token: string): void {
  response.cookies.set(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: Math.floor(SESSION_TTL_MS / 1000),
  });
}

export function clearSessionCookie(response: NextResponse): void {
  response.cookies.set(SESSION_COOKIE_NAME, '', {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: 0,
  });
}

export function sanitizePathSegment(raw: string, fallback = 'item'): string {
  const cleaned = String(raw || '')
    .replace(/[^a-zA-Z0-9_-]/g, '')
    .slice(0, 64);
  return cleaned || fallback;
}

const IMAGE_EXTS = new Set(['jpg', 'jpeg', 'png', 'webp', 'heic', 'heif']);
const AUDIO_EXTS = new Set(['m4a', 'mp3', 'wav', 'aac', 'ogg', 'webm', '3gp', '3gpp', 'opus', 'flac', 'amr', 'awb']);
const PDF_EXTS = new Set(['pdf']);

export function resolveAudioUploadMeta(
  fileName: string,
  mimeType?: string
): { ok: true; ext: string; contentType: string } | { ok: false; error: string } {
  const rawExt = (String(fileName || '').split('.').pop() || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const mime = String(mimeType || '').toLowerCase().split(';')[0].trim();

  if (mime.includes('svg') || mime.includes('html') || mime.includes('javascript')) {
    return { ok: false, error: 'Unsupported file type.' };
  }

  const isGenericBinary = !mime || mime === 'application/octet-stream';
  const isAudio =
    AUDIO_EXTS.has(rawExt) ||
    mime.startsWith('audio/') ||
    mime === 'video/webm' ||
    mime === 'video/3gpp';

  if (!isAudio) {
    return { ok: false, error: 'Only M4A, MP3, WAV, AAC, OGG, AMR, or WebM audio files are allowed.' };
  }

  const ext = AUDIO_EXTS.has(rawExt) ? rawExt : mime.includes('amr-wb') ? 'awb' : mime.includes('amr') ? 'amr' : 'm4a';
  const contentType =
    !isGenericBinary && (mime.startsWith('audio/') || mime === 'video/webm' || mime === 'video/3gpp')
      ? mime
      : ext === 'mp3'
      ? 'audio/mpeg'
      : ext === 'wav'
      ? 'audio/wav'
      : ext === 'ogg'
      ? 'audio/ogg'
      : ext === 'opus'
      ? 'audio/opus'
      : ext === 'webm'
      ? 'audio/webm'
      : ext === 'aac'
      ? 'audio/aac'
      : ext === 'flac'
      ? 'audio/flac'
      : ext === 'amr'
      ? 'audio/amr'
      : ext === 'awb'
      ? 'audio/amr-wb'
      : ext === '3gp' || ext === '3gpp'
      ? 'audio/3gpp'
      : 'audio/mp4';

  return { ok: true, ext, contentType };
}

export function validateUploadFile(
  file: File,
  kind: 'image' | 'image_or_pdf' | 'audio'
): { ok: true; ext: string; contentType: string } | { ok: false; error: string } {
  if (!file || file.size <= 0) {
    return { ok: false, error: 'Uploaded file is empty.' };
  }

  const maxBytes = kind === 'audio' ? 100 * 1024 * 1024 : 10 * 1024 * 1024;
  if (file.size > maxBytes) {
    return {
      ok: false,
      error: kind === 'audio' ? 'Audio file exceeds 100MB limit.' : 'File exceeds 10MB limit.',
    };
  }

  const rawExt = (file.name.split('.').pop() || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const mime = (file.type || '').toLowerCase();

  // Never serve active HTML/SVG payloads from public storage URLs
  if (mime.includes('svg') || mime.includes('html') || mime.includes('javascript')) {
    return { ok: false, error: 'Unsupported file type.' };
  }

  if (kind === 'image') {
    const ext = IMAGE_EXTS.has(rawExt) ? rawExt : mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : 'jpg';
    if (!IMAGE_EXTS.has(rawExt) && !mime.startsWith('image/')) {
      return { ok: false, error: 'Only JPG, PNG, or WebP images are allowed.' };
    }
    return { ok: true, ext, contentType: mime.startsWith('image/') ? mime : `image/${ext === 'jpg' ? 'jpeg' : ext}` };
  }

  if (kind === 'image_or_pdf') {
    const isPdf = PDF_EXTS.has(rawExt) || mime === 'application/pdf';
    const isImage = IMAGE_EXTS.has(rawExt) || mime.startsWith('image/');
    if (!isPdf && !isImage) {
      return { ok: false, error: 'Only PDF, JPG, PNG, or WebP files are allowed.' };
    }
    const ext = isPdf ? 'pdf' : IMAGE_EXTS.has(rawExt) ? rawExt : 'jpg';
    const contentType = isPdf
      ? 'application/pdf'
      : mime.startsWith('image/')
      ? mime
      : `image/${ext === 'jpg' ? 'jpeg' : ext}`;
    return { ok: true, ext, contentType };
  }

  // Audio
  return resolveAudioUploadMeta(file.name, file.type);
}
