import { NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/auth';
import { generateAndMaybeSaveAiReport } from '@/lib/dailyReportRunner';
import { toIstIsoDate } from '@/lib/dateFilter';
import { ensureDbReady, getSql, hasDatabaseConfigured } from '@/lib/db';
import { getLiveSubscriptionState } from '@/lib/tenantConfig';
import { sendWebPushToTargets } from '@/lib/webPush';

export const dynamic = 'force-dynamic';

function isAuthorizedCron(request: Request): boolean {
  const expected = (process.env.CRON_SECRET || process.env.AUTH_SECRET || '').trim();
  const url = new URL(request.url);
  const querySecret = (url.searchParams.get('secret') || '').trim();
  const authHeader = (request.headers.get('authorization') || '').trim();
  const bearer = authHeader.toLowerCase().startsWith('bearer ') ? authHeader.slice(7).trim() : '';

  if (expected && (querySecret === expected || bearer === expected)) {
    return true;
  }
  if (request.headers.get('x-vercel-cron') === '1') {
    return true;
  }
  return false;
}

async function runMorningReportDispatch(request: Request) {
  const authUser = await getAuthenticatedUser(request);
  if (!isAuthorizedCron(request) && authUser?.role !== 'admin') {
    return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
  }

  if (!hasDatabaseConfigured()) {
    return NextResponse.json({ success: true, skipped: true, reason: 'No database' });
  }

  const sub = await getLiveSubscriptionState();
  if (!sub.active) {
    return NextResponse.json({ success: true, skipped: true, reason: 'Subscription paused' });
  }

  const url = new URL(request.url);
  const force = url.searchParams.get('force') === '1';
  const todayIst = toIstIsoDate();
  const morningId = `morning-${todayIst}`;

  await ensureDbReady();
  const sql = getSql();
  if (!force) {
    const existing = (await sql`
      SELECT id, report_json FROM crm_ai_reports WHERE id = ${morningId} LIMIT 1
    `) as { id?: string; report_json?: unknown }[];
    if (existing[0]?.report_json) {
      return NextResponse.json({
        success: true,
        alreadySent: true,
        report: existing[0].report_json,
      });
    }
  }

  const { report, aiProvider } = await generateAndMaybeSaveAiReport({
    dateRange: 'yesterday',
    save: true,
    explicitId: morningId,
  });

  const pushRes = await sendWebPushToTargets(
    { role: 'admin' },
    {
      title: `Morning AI Report · ${report.reportDateIst}`,
      body: report.headline,
      url: '/?tab=analytics',
      tag: morningId,
    }
  ).catch(() => ({ sent: 0, failed: 0 }));

  const webhookUrl = (process.env.DAILY_REPORT_WEBHOOK_URL || '').trim();
  let webhookSent = false;
  if (webhookUrl) {
    try {
      const whRes = await fetch(webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: 'daily_morning_report',
          report,
          text: report.whatsappDigest,
        }),
      });
      webhookSent = whRes.ok;
    } catch {
      webhookSent = false;
    }
  }

  return NextResponse.json({
    success: true,
    aiProvider,
    pushSent: pushRes.sent,
    webhookSent,
    report,
  });
}

export async function GET(request: Request) {
  return runMorningReportDispatch(request);
}

export async function POST(request: Request) {
  return runMorningReportDispatch(request);
}
