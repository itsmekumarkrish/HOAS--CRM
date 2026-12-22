import { NextResponse } from 'next/server';
import { createSessionToken, getAuthenticatedUser } from '@/lib/auth';
import { isEnforceApkOnly } from '@/lib/tenantConfig';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const apkOnlyStaff = isEnforceApkOnly();
  const user = await getAuthenticatedUser(request);
  if (!user) {
    return NextResponse.json({ authenticated: false, user: null, apkOnlyStaff });
  }
  const token = createSessionToken({ id: user.id, role: user.role });
  return NextResponse.json({ authenticated: true, user, token, apkOnlyStaff });
}
