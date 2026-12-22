import { NextResponse } from 'next/server';
import { ensureDbReady, getSql, hasDatabaseConfigured, mapUserRow } from '@/lib/db';
import { INITIAL_USERS } from '@/lib/mockData';
import {
  applySessionCookie,
  createSessionToken,
  hashPassword,
  isDesktopAllowedRole,
  isVerifiedApkRequestNode,
  verifyPassword,
} from '@/lib/auth';
import { isEnforceApkOnly } from '@/lib/tenantConfig';
import { encryptPasswordForAdmin } from '@/lib/password';

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const username = String(body.username || '').trim().toLowerCase();
    const password = String(body.password || '');

    if (!username || !password) {
      return NextResponse.json(
        { success: false, error: 'Username and password are required' },
        { status: 400 }
      );
    }

    if (!hasDatabaseConfigured()) {
      const mock = INITIAL_USERS.find((u) => u.username.toLowerCase() === username);
      if (!mock || mock.password !== password) {
        return NextResponse.json(
          { success: false, error: 'Invalid username or password.' },
          { status: 401 }
        );
      }
      if (!mock.isActive) {
        return NextResponse.json(
          { success: false, error: 'This account has been deactivated by the Admin.' },
          { status: 403 }
        );
      }
      if (isEnforceApkOnly() && !isDesktopAllowedRole(mock.role) && !isVerifiedApkRequestNode(request)) {
        return NextResponse.json(
          {
            success: false,
            code: 'APK_ONLY_REQUIRED',
            error: 'Desktop & web login is for Admin and Managers only. Please use the Android CRM app.',
          },
          { status: 403 }
        );
      }
      const token = createSessionToken({ id: mock.id, role: mock.role });
      const user = { ...mock, password: '' };
      const res = NextResponse.json({ success: true, user, token });
      applySessionCookie(res, token);
      return res;
    }

    await ensureDbReady();
    const sql = getSql();
    const rows = (await sql`
      SELECT * FROM crm_users WHERE LOWER(username) = ${username} LIMIT 1
    `) as Record<string, unknown>[];

    const row = rows[0];
    if (!row || !verifyPassword(password, String(row.password || ''))) {
      return NextResponse.json(
        { success: false, error: 'Invalid username or password. Please check with your Admin.' },
        { status: 401 }
      );
    }

    const user = mapUserRow(row);
    if (!user.isActive) {
      return NextResponse.json(
        { success: false, error: 'This account has been deactivated by the Admin.' },
        { status: 403 }
      );
    }
    if (isEnforceApkOnly() && !isDesktopAllowedRole(user.role) && !isVerifiedApkRequestNode(request)) {
      return NextResponse.json(
        {
          success: false,
          code: 'APK_ONLY_REQUIRED',
          error: 'Desktop & web login is for Admin and Managers only. Please open the official Android CRM app on your phone.',
        },
        { status: 403 }
      );
    }

    // Transparently upgrade legacy plaintext passwords & backfill encrypted admin view copy on login
    const storedPwd = String(row.password || '');
    const needsHashUpgrade = !storedPwd.startsWith('scrypt$');
    const needsAdminVault = !row.admin_enc_password;
    if (needsHashUpgrade || needsAdminVault) {
      const nextHash = needsHashUpgrade ? hashPassword(password) : storedPwd;
      const nextEnc = encryptPasswordForAdmin(password);
      await sql`
        UPDATE crm_users
        SET
          password = ${nextHash},
          admin_enc_password = COALESCE(admin_enc_password, ${nextEnc})
        WHERE id = ${user.id}
      `;
    }

    const token = createSessionToken({ id: user.id, role: user.role });
    const res = NextResponse.json({ success: true, user, token });
    applySessionCookie(res, token);
    return res;
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Login failed';
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}
