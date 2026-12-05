import { NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth';
import { hydrateCallRecordingUrls } from '@/lib/b2';
import {
  ensureDbReady,
  getDataSyncVersion,
  getSql,
  hasDatabaseConfigured,
  mapAttendanceRow,
  mapCallRow,
  mapInvoiceRequestRow,
  mapLeadRow,
  mapSiteVisitRow,
  mapUserRow,
  mapUserRowForAdmin,
} from '@/lib/db';

export const dynamic = 'force-dynamic';

const BUILD_ID =
  process.env.NEXT_PUBLIC_APP_BUILD ||
  process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) ||
  'live';

export async function GET(request: Request) {
  try {
    const auth = await requireAuth(request);
    if (auth.error) return auth.error;

    const { searchParams } = new URL(request.url);
    const sinceVer = Number(searchParams.get('since') || '0');

    if (!hasDatabaseConfigured()) {
      return NextResponse.json({
        success: true,
        source: 'fallback',
        buildId: BUILD_ID,
        serverNowMs: Date.now(),
        dataVersion: 0,
        dataChanged: false,
      });
    }

    await ensureDbReady();
    const sql = getSql();

    const [userRows, dataVersion] = await Promise.all([
      sql`SELECT * FROM crm_users ORDER BY created_at ASC`,
      getDataSyncVersion(sql),
    ]);

    const users = (userRows as Record<string, unknown>[]).map(
      auth.user.role === 'admin' ? mapUserRowForAdmin : mapUserRow
    );
    const dataChanged = Number.isFinite(sinceVer) && sinceVer > 0 && dataVersion > sinceVer;

    if (!dataChanged) {
      return NextResponse.json({
        success: true,
        source: 'postgres',
        buildId: BUILD_ID,
        serverNowMs: Date.now(),
        dataVersion,
        dataChanged: false,
        users,
      });
    }

    const [leadRows, callRows, attendanceRows, invoiceRows, visitRows] = await Promise.all([
      sql`SELECT * FROM crm_leads ORDER BY created_at DESC`,
      sql`SELECT * FROM crm_calls ORDER BY timestamp DESC`,
      sql`SELECT * FROM crm_attendance ORDER BY date DESC, check_in_time DESC`,
      sql`SELECT * FROM crm_invoice_requests ORDER BY created_at DESC`,
      sql`SELECT * FROM crm_site_visits ORDER BY visit_date ASC, visit_time ASC, created_at DESC`,
    ]);

    const calls = await hydrateCallRecordingUrls(
      (callRows as Record<string, unknown>[]).map(mapCallRow)
    );

    return NextResponse.json({
      success: true,
      source: 'postgres',
      buildId: BUILD_ID,
      serverNowMs: Date.now(),
      dataVersion,
      dataChanged: true,
      users,
      leads: (leadRows as Record<string, unknown>[]).map(mapLeadRow),
      calls,
      attendance: (attendanceRows as Record<string, unknown>[]).map(mapAttendanceRow),
      invoiceRequests: (invoiceRows as Record<string, unknown>[]).map(mapInvoiceRequestRow),
      siteVisits: (visitRows as Record<string, unknown>[]).map(mapSiteVisitRow),
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Sync pulse failed';
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}
