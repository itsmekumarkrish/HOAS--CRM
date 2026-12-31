import { NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth';
import { ensureDbReady, getSql, hasDatabaseConfigured, mapPropertyRow } from '@/lib/db';

export const dynamic = 'force-dynamic';

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await requireAuth(request);
    if (auth.error) return auth.error;

    const { id } = await context.params;
    const body = (await request.json()) as Record<string, unknown>;

    if (!hasDatabaseConfigured()) {
      return NextResponse.json({ success: true, id, patched: body });
    }

    await ensureDbReady();
    const sql = getSql();

    const ownerPhone =
      body.ownerPhone !== undefined ? String(body.ownerPhone || '').trim() || null : undefined;
    const ownerName =
      body.ownerName !== undefined ? String(body.ownerName || '').trim() || null : undefined;
    const rawStatus = body.status !== undefined ? String(body.status).toLowerCase() : undefined;
    const status =
      rawStatus === 'available' || rawStatus === 'shortlisted' || rawStatus === 'rented'
        ? rawStatus
        : undefined;
    const monthlyRent =
      body.monthlyRent !== undefined && Number.isFinite(Number(body.monthlyRent))
        ? Math.max(0, Math.round(Number(body.monthlyRent)))
        : undefined;
    const deposit =
      body.deposit !== undefined && Number.isFinite(Number(body.deposit))
        ? Math.max(0, Math.round(Number(body.deposit)))
        : undefined;
    const highlights =
      body.highlights !== undefined ? String(body.highlights || '').trim() || null : undefined;

    const rows = (await sql`
      UPDATE crm_properties
      SET
        owner_phone = CASE WHEN ${ownerPhone !== undefined} THEN ${ownerPhone ?? null} ELSE owner_phone END,
        owner_name = CASE WHEN ${ownerName !== undefined} THEN ${ownerName ?? null} ELSE owner_name END,
        status = CASE WHEN ${status !== undefined} THEN ${status ?? 'available'} ELSE status END,
        monthly_rent = CASE WHEN ${monthlyRent !== undefined} THEN ${monthlyRent ?? 0} ELSE monthly_rent END,
        deposit = CASE WHEN ${deposit !== undefined} THEN ${deposit ?? 0} ELSE deposit END,
        highlights = CASE WHEN ${highlights !== undefined} THEN ${highlights ?? null} ELSE highlights END,
        updated_at = NOW()
      WHERE id = ${id}
      RETURNING *
    `) as Record<string, unknown>[];

    if (!rows[0]) {
      return NextResponse.json({ success: false, error: 'Property not found.' }, { status: 404 });
    }

    return NextResponse.json({ success: true, data: mapPropertyRow(rows[0]) });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to update property';
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await requireAuth(request);
    if (auth.error) return auth.error;

    if (auth.user.role !== 'admin' && auth.user.role !== 'manager') {
      return NextResponse.json(
        { success: false, error: 'Only Admins or Managers can remove properties.' },
        { status: 403 }
      );
    }

    const { id } = await context.params;
    if (!hasDatabaseConfigured()) {
      return NextResponse.json({ success: true, id });
    }

    await ensureDbReady();
    const sql = getSql();
    await sql`DELETE FROM crm_properties WHERE id = ${id}`;
    return NextResponse.json({ success: true, id });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to delete property';
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}
