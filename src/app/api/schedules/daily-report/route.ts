import { NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/auth';
import { generateAndMaybeSaveAiReport } from '@/lib/dailyReportRunner';
import { toIstIsoDate } from '@/lib/dateFilter';
import { ensureDbReady, getSql, hasDatabaseConfigured } from '@/lib/db';
import { isSuperAdminUser } from '@/lib/permissions';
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
  if (!isAuthorizedCron(request) && !isSuperAdminUser(authUser)) {
    return NextResponse.json({ success: false, error: 'Super Admin access required.' }, { status: 401 });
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

  // Deliver push alerts strictly to Super Admin accounts only (never Regular Admins or staff)
  const superAdmins = (await sql`
    SELECT id FROM crm_users
    WHERE is_active = TRUE
      AND role = 'admin'
      AND (id = 'admin-1' OR LOWER(username) = 'admin')
  `) as { id: string }[];
  const superIds = superAdmins.length > 0 ? superAdmins.map((u) => u.id) : ['admin-1'];

  let pushSentTotal = 0;
  for (const uid of superIds) {
    const pushRes = await sendWebPushToTargets(
      { userId: uid },
      {
        title: `Hey Boss, it's SK · Morning Briefing (${report.reportDateIst})`,
        body: report.headline,
        url: '/?tab=analytics&sub=ai&autospeak=1',
        tag: morningId,
      }
    ).catch(() => ({ sent: 0, failed: 0 }));
    pushSentTotal += pushRes.sent;
  }

  // Optional Twilio outbound phone call to Super Admin if Twilio env vars are configured
  let phoneCallPlaced = false;
  const twilioSid = (process.env.TWILIO_ACCOUNT_SID || '').trim();
  const twilioToken = (process.env.TWILIO_AUTH_TOKEN || '').trim();
  const twilioFrom = (process.env.TWILIO_FROM_NUMBER || '').trim();
  const callTo = (process.env.SUPER_ADMIN_CALL_TO || '').trim();
  if (twilioSid && twilioToken && twilioFrom && callTo) {
    try {
      const spokenText = `Hey Boss, I'm SK with your morning briefing for ${report.reportDateIst}. ${report.executiveSummary}`
        .replace(/[<>&"]/g, ' ')
        .slice(0, 1200);
      const twiml = `<Response><Say voice="Polly.Aditi">${spokenText}</Say></Response>`;
      const form = new URLSearchParams({ To: callTo, From: twilioFrom, Twiml: twiml });
      const twRes = await fetch(
        `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(twilioSid)}/Calls.json`,
        {
          method: 'POST',
          headers: {
            Authorization: `Basic ${Buffer.from(`${twilioSid}:${twilioToken}`).toString('base64')}`,
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          body: form.toString(),
        }
      );
      phoneCallPlaced = twRes.ok;
    } catch {
      phoneCallPlaced = false;
    }
  }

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
    pushSent: pushSentTotal,
    phoneCallPlaced,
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
