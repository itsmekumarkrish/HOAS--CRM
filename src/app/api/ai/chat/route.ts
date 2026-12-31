import { NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth';
import { callGeminiGenerateContent, getConfiguredAiProvider } from '@/lib/aiClient';
import { DateRangeKey, filterCallsByDateRange, toIstIsoDate } from '@/lib/dateFilter';
import {
  collectSuperAdminIdentitySets,
  ensureDbReady,
  getSql,
  hasDatabaseConfigured,
  mapAttendanceRow,
  mapCallRow,
  mapLeadRow,
  mapLocationPingRow,
  mapSiteVisitRow,
  mapTeamChatRow,
  mapUserRow,
} from '@/lib/db';
import { computeEmployeeReports } from '@/lib/employeeStats';
import { buildDailyRouteSummary } from '@/lib/fieldTracking';
import { computeIstFollowUps } from '@/lib/followUpSchedule';
import { isSuperAdminUser } from '@/lib/permissions';
import { BRAND, INDUSTRY_UI } from '@/lib/tenantConfig';
import { formatDuration } from '@/lib/utils';
import type { LocationPingEntry } from '@/types/crm';

export const dynamic = 'force-dynamic';

function detectRequestedRange(questionLower: string, prevUserPromptLower = ''): DateRangeKey {
  const combined = questionLower;
  if (/\b(yesterday|previous day|last day|kal|ninne)\b/i.test(combined)) return 'yesterday';
  if (/\b(this week|last week|weekly|7\s*days|week)\b/i.test(combined)) return 'week';
  if (/\b(this month|last month|monthly|30\s*days|month)\b/i.test(combined)) return 'month';
  if (/\b(today|now|right now|aaj|ivattu)\b/i.test(combined)) return 'today';

  // Carry over date scope for short follow-ups like "what about Nagaraj?"
  if (
    prevUserPromptLower &&
    (/\b(what about|how about|and )\b/i.test(combined) || combined.split(/\s+/).length <= 4)
  ) {
    if (/\b(yesterday|previous day|kal|ninne)\b/i.test(prevUserPromptLower)) return 'yesterday';
    if (/\b(week|7\s*days)\b/i.test(prevUserPromptLower)) return 'week';
    if (/\b(month|30\s*days)\b/i.test(prevUserPromptLower)) return 'month';
  }
  return 'today';
}

export async function POST(request: Request) {
  try {
    const auth = await requireAuth(request);
    if (auth.error) return auth.error;

    if (!isSuperAdminUser(auth.user)) {
      return NextResponse.json(
        { success: false, error: 'AI Voice Agent is restricted to Super Admin only.' },
        { status: 403 }
      );
    }

    const body = (await request.json().catch(() => ({}))) as {
      question?: string;
      agentName?: string;
      preferredLanguage?: string;
      history?: { role?: string; text?: string }[];
    };
    const question = String(body.question || '').trim();
    const agentName = String(body.agentName || 'SK').trim().slice(0, 24) || 'SK';
    const preferredLanguage = String(body.preferredLanguage || '').trim().slice(0, 40);
    const history = Array.isArray(body.history) ? body.history.slice(-6) : [];
    if (!question) {
      return NextResponse.json({ success: false, error: 'Question is required.' }, { status: 400 });
    }

    if (!hasDatabaseConfigured()) {
      return NextResponse.json({
        success: true,
        reply: `Hey Boss, ${BRAND.appName} database is not connected in this environment yet.`,
        provider: 'local',
      });
    }

    await ensureDbReady();
    const sql = getSql();
    const todayIst = toIstIsoDate();
    const istTodayStartMs = new Date(`${todayIst}T00:00:00+05:30`).getTime();
    const yesterdayIst = toIstIsoDate(new Date(istTodayStartMs - 24 * 60 * 60 * 1000));
    const yesterdayStartUtcIso = new Date(istTodayStartMs - 24 * 60 * 60 * 1000).toISOString();
    const todayStartUtcIso = new Date(istTodayStartMs).toISOString();
    const todayEndUtcIso = new Date(istTodayStartMs + 24 * 60 * 60 * 1000).toISOString();

    const [userRows, callRows, leadRows, attendanceRows, visitRows, pingRows, reportRows, teamChatRows] =
      await Promise.all([
        sql`SELECT * FROM crm_users WHERE is_active = TRUE ORDER BY created_at ASC`,
        sql`SELECT * FROM crm_calls WHERE timestamp >= NOW() - INTERVAL '30 days' ORDER BY timestamp DESC`,
        sql`SELECT * FROM crm_leads ORDER BY created_at DESC`,
        sql`SELECT * FROM crm_attendance WHERE date >= ${yesterdayIst} ORDER BY check_in_time DESC`,
        sql`SELECT * FROM crm_site_visits ORDER BY visit_date DESC LIMIT 200`,
        sql`
          SELECT id, user_id, lat, lng, accuracy_m, address_text, battery_pct, event_type, is_mock, recorded_at
          FROM crm_location_pings
          WHERE recorded_at >= ${yesterdayStartUtcIso}::timestamptz
            AND recorded_at < ${todayEndUtcIso}::timestamptz
          ORDER BY recorded_at ASC
          LIMIT 25000
        `,
        sql`SELECT report_date_ist, report_json FROM crm_ai_reports ORDER BY created_at DESC LIMIT 10`,
        sql`SELECT * FROM crm_team_chat ORDER BY created_at DESC LIMIT 30`,
      ]);
    const teamChatMessages = (teamChatRows as Record<string, unknown>[]).map(mapTeamChatRow);

    const rawUsers = userRows as Record<string, unknown>[];
    const superSets = collectSuperAdminIdentitySets(rawUsers);
    const staffUsers = rawUsers.map(mapUserRow).filter((u) => !isSuperAdminUser(u));
    const calls = (callRows as Record<string, unknown>[])
      .map(mapCallRow)
      .filter(
        (c) =>
          !superSets.ids.has(c.agentId) &&
          !superSets.namesLower.has((c.agentName || '').trim().toLowerCase())
      );
    const leads = (leadRows as Record<string, unknown>[]).map(mapLeadRow);
    const attendanceRecent = (attendanceRows as Record<string, unknown>[]).map(mapAttendanceRow);
    const attendanceToday = attendanceRecent.filter((a) => a.date === todayIst);
    const attendanceYesterday = attendanceRecent.filter((a) => a.date === yesterdayIst);

    const visits = (visitRows as Record<string, unknown>[]).map(mapSiteVisitRow);
    const todayVisits = visits.filter((v) => v.visitDate === todayIst && v.status !== 'cancelled');
    const yesterdayVisits = visits.filter((v) => v.visitDate === yesterdayIst && v.status !== 'cancelled');

    const pings = (pingRows as Record<string, unknown>[]).map(mapLocationPingRow);
    const todayPings = pings.filter((p) => p.recordedAt >= todayStartUtcIso);
    const yesterdayPings = pings.filter((p) => p.recordedAt < todayStartUtcIso);

    const buildFieldSnapshot = (scopedPings: LocationPingEntry[], includeZeroTracked: boolean) => {
      const byUser = new Map<string, LocationPingEntry[]>();
      for (const p of scopedPings) {
        const arr = byUser.get(p.userId);
        if (arr) arr.push(p);
        else byUser.set(p.userId, [p]);
      }
      return staffUsers
        .filter((u) =>
          includeZeroTracked
            ? u.fieldTrackingMode !== 'off' || u.fieldTrackNow || (byUser.get(u.id)?.length || 0) > 0
            : (byUser.get(u.id)?.length || 0) > 0
        )
        .map((u) => {
          const sum = buildDailyRouteSummary(u.id, byUser.get(u.id) || []);
          return {
            name: u.name,
            mode: u.fieldTrackingMode || 'off',
            trackNow: Boolean(u.fieldTrackNow),
            locationStatus: u.locationStatus || 'unknown',
            pingsCount: sum.pingCount,
            distanceKm: Number((sum.distanceMeters / 1000).toFixed(1)),
            batteryPct: u.lastBatteryPct ?? null,
            lastAddress: u.lastAddress || null,
          };
        });
    };

    const fieldTodaySnapshot = buildFieldSnapshot(todayPings, true);
    const fieldYesterdaySnapshot = buildFieldSnapshot(yesterdayPings, false);

    const todayCalls = filterCallsByDateRange(calls, 'today', todayIst, todayIst);
    const yesterdayCalls = filterCallsByDateRange(calls, 'yesterday', todayIst, todayIst);
    const weekCalls = filterCallsByDateRange(calls, 'week', todayIst, todayIst);
    const monthCalls = filterCallsByDateRange(calls, 'month', todayIst, todayIst);

    const empReportsToday = computeEmployeeReports(staffUsers, todayCalls, leads, 1, false);
    const empReportsYesterday = computeEmployeeReports(staffUsers, yesterdayCalls, leads, 1, false);
    const empReportsWeek = computeEmployeeReports(staffUsers, weekCalls, leads, 7, false);
    const empReportsMonth = computeEmployeeReports(staffUsers, monthCalls, leads, 30, false);

    const followUps = computeIstFollowUps(leads, calls, Date.now());
    const overdueFollowUps = followUps.filter((f) => !f.completed && f.scheduledAtMs < Date.now());
    const hotLeads = leads.filter((l) => l.disposition === 'interested_hot');
    const closedWon = leads.filter((l) => l.disposition === 'closed_won');

    const summarizeReports = (reps: typeof empReportsToday) => ({
      dialedCalls: reps.reduce((s, e) => s + e.totalCalls, 0),
      connectedCalls: reps.reduce((s, e) => s + e.connectedCalls, 0),
      talkTime: formatDuration(reps.reduce((s, e) => s + e.talkDurationSeconds, 0)),
      interested: reps.reduce((s, e) => s + e.interestedCount, 0),
      visitsOrDemos: reps.reduce((s, e) => s + e.assessmentsCount, 0),
      paid: reps.reduce((s, e) => s + e.paidCount, 0),
    });

    const typedReports = reportRows as {
      report_date_ist?: string;
      report_json?: { executiveSummary?: string };
    }[];
    const latestSavedReport = typedReports[0]?.report_json;
    const yesterdaySavedReport = typedReports.find((r) => r.report_date_ist === yesterdayIst)?.report_json;

    const { provider, geminiKey, groqKey } = getConfiguredAiProvider();
    if (provider) {
      const contextPayload = {
        appName: BRAND.appName,
        todayIst,
        yesterdayIst,
        todayTotals: {
          ...summarizeReports(empReportsToday),
          hotLeadsInPipeline: hotLeads.length,
          visitsOrDemosScheduledToday: todayVisits.length,
          overdueFollowUps: overdueFollowUps.length,
          checkedInCount: attendanceToday.length,
          lateCheckInsCount: attendanceToday.filter((a) => a.isLate).length,
        },
        yesterdayTotals: {
          ...summarizeReports(empReportsYesterday),
          visitsOrDemosYesterday: yesterdayVisits.length,
          checkedInCount: attendanceYesterday.length,
          lateCheckInsCount: attendanceYesterday.filter((a) => a.isLate).length,
        },
        last7DaysTotals: summarizeReports(empReportsWeek),
        last30DaysTotals: summarizeReports(empReportsMonth),
        staffToday: empReportsToday.map((e) => ({
          name: e.name,
          connected: e.connectedCalls,
          dialed: e.totalCalls,
          target: e.targetCalls,
          talkTime: formatDuration(e.talkDurationSeconds),
          interested: e.interestedCount,
          visitsOrDemos: e.assessmentsCount,
          paid: e.paidCount,
        })),
        staffYesterday: empReportsYesterday.map((e) => ({
          name: e.name,
          connected: e.connectedCalls,
          dialed: e.totalCalls,
          target: e.targetCalls,
          talkTime: formatDuration(e.talkDurationSeconds),
          interested: e.interestedCount,
          visitsOrDemos: e.assessmentsCount,
          paid: e.paidCount,
        })),
        fieldGpsToday: fieldTodaySnapshot,
        fieldGpsYesterday: fieldYesterdaySnapshot,
        savedMorningBriefing: latestSavedReport?.executiveSummary || null,
        yesterdaySavedBriefing: yesterdaySavedReport?.executiveSummary || null,
        recentTeamChatReplies: teamChatMessages
          .filter((m) => m.senderRole === 'employee')
          .slice(0, 10)
          .map((m) => ({
            agentName: m.agentName,
            leadName: m.leadName || null,
            leadPhone: m.leadPhone || null,
            reply: m.message,
            unread: !m.readByAdmin,
            at: m.createdAt,
          })),
      };

      const langRule =
        preferredLanguage && preferredLanguage.toLowerCase() !== 'auto'
          ? `4. Respond in ${preferredLanguage} (or seamlessly switch to match if the Super Admin switches language mid-conversation), keeping numbers easy to follow aloud.`
          : `4. Automatically detect the language the Super Admin just used (English, Kannada, Hindi, Tamil, Telugu, Malayalam, Marathi, or any other language) and immediately reply naturally in that SAME language.`;

      const systemPrompt = `You are "${agentName}", the private executive Voice AI Agent exclusively for the Super Admin ("Boss") of ${BRAND.appName}.
Rules:
1. Always address the user naturally starting with "Hey Boss," (natural spoken cadence).
2. Keep answers concise (2 to 5 crisp sentences), direct, and easy to listen to — no markdown tables, no asterisks, no bullet symbols.
3. Pay strict attention to which date range the Boss asked about (today vs yesterday vs last 7 days vs last 30 days) and cite ONLY exact numbers from that matching section in the CRM snapshot. Never confuse yesterday's report with today's!
${langRule}`;

      try {
        let replyText = '';
        const historyStr = history
          .map((h) => `${h.role === 'user' ? 'Boss' : agentName}: ${h.text || ''}`)
          .join('\n');
        if (provider === 'gemini') {
          replyText = await callGeminiGenerateContent(geminiKey, {
            contents: [
              {
                parts: [
                  {
                    text: `${systemPrompt}\n\nCRM Snapshot (today=${todayIst}, yesterday=${yesterdayIst}):\n${JSON.stringify(contextPayload)}\n${historyStr ? `\nRecent chat:\n${historyStr}\n` : ''}\nBoss asks: "${question}"`,
                  },
                ],
              },
            ],
            generationConfig: { temperature: 0.25 },
          });
        } else {
          const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${groqKey}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              model: 'llama-3.3-70b-versatile',
              temperature: 0.25,
              messages: [
                { role: 'system', content: systemPrompt },
                {
                  role: 'user',
                  content: `CRM Snapshot (today=${todayIst}, yesterday=${yesterdayIst}):\n${JSON.stringify(contextPayload)}\n${historyStr ? `\nRecent chat:\n${historyStr}\n` : ''}\nQuestion: ${question}`,
                },
              ],
            }),
          });
          const data = (await res.json()) as {
            choices?: { message?: { content?: string } }[];
          };
          if (res.ok) {
            replyText = String(data?.choices?.[0]?.message?.content || '').trim();
          }
        }
        if (replyText) {
          return NextResponse.json({
            success: true,
            reply: replyText,
            provider,
          });
        }
      } catch {
        // Fall through to deterministic local spoken summary below
      }
    }

    // Built-in ₹0 live-data spoken Q&A responder (handles Today, Yesterday, 7 Days, 30 Days accurately!)
    const q = question.toLowerCase();
    const lastUserMsg = [...history].reverse().find((h) => h.role === 'user')?.text?.toLowerCase() || '';
    const range = detectRequestedRange(q, lastUserMsg);

    const activeReports =
      range === 'yesterday'
        ? empReportsYesterday
        : range === 'week'
          ? empReportsWeek
          : range === 'month'
            ? empReportsMonth
            : empReportsToday;

    const activeSummary = summarizeReports(activeReports);
    const activeAttendance = range === 'yesterday' ? attendanceYesterday : attendanceToday;
    const activeVisits = range === 'yesterday' ? yesterdayVisits : todayVisits;
    const activeField = range === 'yesterday' ? fieldYesterdaySnapshot : fieldTodaySnapshot;
    const periodWords =
      range === 'yesterday'
        ? `yesterday (${yesterdayIst})`
        : range === 'week'
          ? 'over the last 7 days'
          : range === 'month'
            ? 'over the last 30 days'
            : `today (${todayIst})`;

    const matchedRep = activeReports.find((e) =>
      q.includes(e.name.trim().toLowerCase().split(' ')[0])
    );
    const matchedField = activeField.find((f) =>
      q.includes(f.name.trim().toLowerCase().split(' ')[0])
    );

    let localReply = '';

    if (q.includes('your name') || q.includes('who are you')) {
      localReply = `Hey Boss, I'm ${agentName}, your private AI assistant for ${BRAND.appName}.`;
    } else if (/^(hi|hello|hey|can you hear me|testing|test)\b/.test(q) && q.length < 35) {
      localReply = `Hey Boss, yes I hear you loud and clear! Ask me for today's update, yesterday's report, last week's stats, or any staff member's calls or GPS.`;
    } else if (
      matchedRep &&
      (q.includes('gps') || q.includes('location') || q.includes('ping') || q.includes('field') || q.includes('km'))
    ) {
      if (matchedField) {
        localReply = `Hey Boss, ${periodWords} ${matchedField.name} logged ${matchedField.pingsCount} GPS pings covering ${matchedField.distanceKm} kilometers${matchedField.lastAddress ? `, last seen near ${matchedField.lastAddress}` : ''}.`;
      } else {
        localReply = `Hey Boss, ${matchedRep.name} has zero GPS pings recorded ${periodWords}.`;
      }
    } else if (matchedRep) {
      localReply = `Hey Boss, ${periodWords} ${matchedRep.name} made ${matchedRep.connectedCalls} connected calls out of ${matchedRep.totalCalls} dialed (target ${matchedRep.targetCalls}), with ${formatDuration(matchedRep.talkDurationSeconds)} talk time, ${matchedRep.interestedCount} interested leads, and ${matchedRep.assessmentsCount} ${INDUSTRY_UI.visitPluralLower}.`;
    } else if (q.includes('gps') || q.includes('location') || q.includes('field') || q.includes('ping') || q.includes('map')) {
      if (activeField.length === 0) {
        localReply = `Hey Boss, no field executives logged GPS pings ${periodWords}.`;
      } else {
        const parts = activeField.map(
          (f) => `${f.name} logged ${f.pingsCount} pings covering ${f.distanceKm} kilometers`
        );
        localReply = `Hey Boss, here is the field GPS report for ${periodWords}: ${parts.join('. ')}.`;
      }
    } else if (q.includes('follow') || q.includes('overdue') || q.includes('missed') || q.includes('pending')) {
      localReply = `Hey Boss, you currently have ${overdueFollowUps.length} overdue follow-ups and ${todayVisits.length} ${INDUSTRY_UI.visitPluralLower} scheduled for today.`;
    } else if (q.includes('hot') || q.includes('lead') || q.includes('visit') || q.includes('demo')) {
      localReply = `Hey Boss, ${periodWords} your team logged ${activeSummary.interested} interested leads and ${range === 'today' || range === 'yesterday' ? activeVisits.length : activeSummary.visitsOrDemos} ${INDUSTRY_UI.visitPluralLower}. Overall pipeline holds ${hotLeads.length} hot leads and ${closedWon.length} closed won deals.`;
    } else if (q.includes('attendance') || q.includes('late') || q.includes('checked in')) {
      const lateNames = activeAttendance.filter((a) => a.isLate).map((a) => a.userName);
      localReply = `Hey Boss, ${activeAttendance.length} staff checked in ${range === 'yesterday' ? `yesterday (${yesterdayIst})` : 'today'}${lateNames.length ? `, with late check-ins from ${lateNames.join(' and ')}` : ''}.`;
    } else if (range === 'yesterday' && q.includes('brief') && yesterdaySavedReport?.executiveSummary) {
      localReply = `Hey Boss, here is yesterday's saved briefing (${yesterdayIst}): ${yesterdaySavedReport.executiveSummary}`;
    } else {
      const topList = [...activeReports]
        .filter((e) => e.totalCalls > 0 || e.connectedCalls > 0)
        .sort((a, b) => b.connectedCalls - a.connectedCalls)
        .slice(0, 3)
        .map((e) => `${e.name} (${e.connectedCalls} connected of ${e.totalCalls} dialed)`);
      const attendancePart =
        range === 'today' || range === 'yesterday'
          ? `${activeAttendance.length} staff checked in, ${activeVisits.length} ${INDUSTRY_UI.visitPluralLower}, `
          : '';
      localReply = `Hey Boss, for ${periodWords} on ${BRAND.appName}, your team dialed ${activeSummary.dialedCalls} calls with ${activeSummary.connectedCalls} connected and ${activeSummary.talkTime} talk time. ${attendancePart}${activeSummary.interested} interested leads, and ${activeSummary.paid} closed deals${topList.length ? `. Top callers: ${topList.join(', ')}` : ''}.`;
    }

    return NextResponse.json({
      success: true,
      reply: localReply,
      provider: 'local',
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'AI chat failed';
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}
