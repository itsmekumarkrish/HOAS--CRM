import { NextResponse } from 'next/server';
import { createSessionToken, getAuthenticatedUser } from '@/lib/auth';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const user = await getAuthenticatedUser(request);
  if (!user) {
    return NextResponse.json({ authenticated: false, user: null });
  }
  const token = createSessionToken({ id: user.id, role: user.role });
  return NextResponse.json({ authenticated: true, user, token });
}
