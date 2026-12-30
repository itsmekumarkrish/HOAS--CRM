import { NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth';
import { getConfiguredAiProvider } from '@/lib/aiClient';
import { filterCallsByDateRange, toIstIsoDate } from '@/lib/dateFilter';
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
    };
    const question = String(body.question || '').trim();
    const agentName = String(body.agentName || 'SK').trim().slice(0, 24) || 'SK';
    const preferredLanguage = String(body.preferredLanguage || '').trim().slice(0, 40);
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
    const istStartMs = new Date(`${todayIst}T00:00:00+05:30`).getTime();
    const startUtcIso = new Date(istStartMs).toISOString();
    const endUtcIso = new Date(istStartMs + 24 * 60 * 60 * 1000).toISOString();

    const [userRows, callRows, leadRows, attendanceRows, visitRows, pingRows, reportRows] =
      await Promise.all([
        sql`SELECT * FROM crm_users WHERE is_active = TRUE ORDER BY created_at ASC`,
        sql`SELECT * FROM crm_calls WHERE timestamp >= NOW() - INTERVAL '30 days' ORDER BY timestamp DESC`,
        sql`SELECT * FROM crm_leads ORDER BY created_at DESC`,
        sql`SELECT * FROM crm_attendance WHERE date >= ${todayIst} ORDER BY check_in_time DESC`,
        sql`SELECT * FROM crm_site_visits ORDER BY visit_date DESC LIMIT 120`,
        sql`
          SELECT id, user_id, lat, lng, accuracy_m, address_text, battery_pct, event_type, is_mock, recorded_at
          FROM crm_location_pings
          WHERE recorded_at >= ${startUtcIso}::timestamptz
            AND recorded_at < ${endUtcIso}::timestamptz
          ORDER BY recorded_at ASC
          LIMIT 15000
        `,
        sql`SELECT report_json FROM crm_ai_reports ORDER BY created_at DESC LIMIT 1`,
      ]);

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
    const attendanceToday = (attendanceRows as Record<string, unknown>[]).map(mapAttendanceRow);
    const visits = (visitRows as Record<string, unknown>[]).map(mapSiteVisitRow);
    const pings = (pingRows as Record<string, unknown>[]).map(mapLocationPingRow);

    const todayCalls = filterCallsByDateRange(calls, 'today', todayIst, todayIst);
    const empReportsToday = computeEmployeeReports(staffUsers, todayCalls, leads, 1, false);
    const followUps = computeIstFollowUps(leads, calls, Date.now());
    const overdueFollowUps = followUps.filter((f) => !f.completed && f.scheduledAtMs < Date.now());
    const todayVisits = visits.filter((v) => v.visitDate === todayIst && v.status !== 'cancelled');
    const hotLeads = leads.filter((l) => l.disposition === 'interested_hot');

    const pingsByUser = new Map<string, LocationPingEntry[]>();
    for (const p of pings) {
      const arr = pingsByUser.get(p.userId);
      if (arr) arr.push(p);
      else pingsByUser.set(p.userId, [p]);
    }
    const fieldLiveSnapshot = staffUsers
      .filter((u) => u.fieldTrackingMode !== 'off' || u.fieldTrackNow || (pingsByUser.get(u.id)?.length || 0) > 0)
      .map((u) => {
        const sum = buildDailyRouteSummary(u.id, pingsByUser.get(u.id) || []);
        return {
          name: u.name,
          mode: u.fieldTrackingMode || 'off',
          trackNow: Boolean(u.fieldTrackNow),
          locationStatus: u.locationStatus || 'unknown',
          pingsToday: sum.pingCount,
          distanceKm: Number((sum.distanceMeters / 1000).toFixed(1)),
          batteryPct: u.lastBatteryPct ?? null,
          lastAddress: u.lastAddress || null,
        };
      });

    const totalTodayConnected = empReportsToday.reduce((s, e) => s + e.connectedCalls, 0);
    const totalTodayDialed = empReportsToday.reduce((s, e) => s + e.totalCalls, 0);
    const totalTalkSec = empReportsToday.reduce((s, e) => s + e.talkDurationSeconds, 0);
    const latestSavedReport = (reportRows[0] as { report_json?: { executiveSummary?: string } } | undefined)
      ?.report_json;

    const { provider, geminiKey, groqKey } = getConfiguredAiProvider();
    if (provider) {
      const contextPayload = {
        appName: BRAND.appName,
        todayIst,
        todayTotals: {
          dialedCalls: totalTodayDialed,
          connectedCalls: totalTodayConnected,
          talkTime: formatDuration(totalTalkSec),
          hotLeads: hotLeads.length,
          todayVisitsOrDemos: todayVisits.length,
          overdueFollowUps: overdueFollowUps.length,
          checkedInCount: attendanceToday.length,
          lateCheckInsCount: attendanceToday.filter((a) => a.isLate).length,
        },
        staffToday: empReportsToday.map((e) => ({
          name: e.name,
          connected: e.connectedCalls,
          dialed: e.totalCalls,
          target: e.targetCalls,
          targetPct: e.targetPct,
          talkTime: formatDuration(e.talkDurationSeconds),
          interested: e.interestedCount,
          visitsOrDemos: e.assessmentsCount,
          paid: e.paidCount,
        })),
        attendanceToday: attendanceToday.map((a) => ({
          name: a.userName,
          isLate: a.isLate,
          checkedOut: Boolean(a.checkOutTime),
        })),
        fieldGpsToday: fieldLiveSnapshot,
        latestMorningBriefing: latestSavedReport?.executiveSummary || null,
      };

      const langRule =
        preferredLanguage && preferredLanguage.toLowerCase() !== 'auto'
          ? `4. Respond in ${preferredLanguage} (or seamlessly switch to match if the Super Admin switches language mid-conversation), keeping numbers easy to follow aloud.`
          : `4. Automatically detect the language the Super Admin just used (English, Kannada, Hindi, Tamil, Telugu, Malayalam, Marathi, or any other language — including Indian-language words written in English letters like Kanglish, Hinglish, Tanglish, or Tenglish) and immediately reply naturally in that SAME language.`;

      const systemPrompt = `You are "${agentName}", the private executive Voice AI Agent exclusively for the Super Admin ("Boss") of ${BRAND.appName}.
Rules:
1. Always address the user naturally starting with "Hey Boss," (natural spoken cadence). If asked your name, say you are ${agentName}.
2. Keep answers concise (2 to 5 crisp sentences), direct, and easy to listen to when spoken aloud — no markdown tables, no asterisks, no bullet symbols.
3. State ONLY exact facts and numbers from the live CRM snapshot below. Never invent any metric or person.
${langRule}`;

      try {
        let replyText = '';
        if (provider === 'gemini') {
          const res = await fetch(
            `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(geminiKey)}`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                contents: [
                  {
                    parts: [
                      {
                        text: `${systemPrompt}\n\nLive CRM Snapshot (${todayIst}):\n${JSON.stringify(contextPayload)}\n\nSuper Admin asks: "${question}"`,
                      },
                    ],
                  },
                ],
                generationConfig: { temperature: 0.25 },
              }),
            }
          );
          const data = (await res.json()) as {
            candidates?: { content?: { parts?: { text?: string }[] } }[];
          };
          if (res.ok) {
            replyText = String(data?.candidates?.[0]?.content?.parts?.[0]?.text || '').trim();
          }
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
                  content: `Live CRM Snapshot (${todayIst}):\n${JSON.stringify(contextPayload)}\n\nQuestion: ${question}`,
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

    // Built-in ₹0 live-data spoken Q&A responder (works with zero API keys!)
    const q = question.toLowerCase();
    let localReply = '';

    const matchedRep = empReportsToday.find((e) =>
      q.includes(e.name.trim().toLowerCase().split(' ')[0])
    );
    const matchedField = fieldLiveSnapshot.find((f) =>
      q.includes(f.name.trim().toLowerCase().split(' ')[0])
    );

    if (q.includes('your name') || q.includes('who are you')) {
      localReply = `Hey Boss, I'm ${agentName}, your private AI executive assistant for ${BRAND.appName}.`;
    } else if (matchedRep && (q.includes('gps') || q.includes('location') || q.includes('ping') || q.includes('field') || q.includes('km'))) {
      if (matchedField) {
        localReply = `Hey Boss, ${matchedField.name} currently has ${matchedField.pingsToday} GPS pings covering ${matchedField.distanceKm} kilometers today. Location status is ${matchedField.locationStatus.replace(/_/g, ' ')} on ${matchedField.mode} mode${matchedField.lastAddress ? `, last seen near ${matchedField.lastAddress}` : ''}.`;
      } else {
        localReply = `Hey Boss, ${matchedRep.name} has field tracking turned off right now with zero pings today.`;
      }
    } else if (matchedRep) {
      localReply = `Hey Boss, today ${matchedRep.name} has made ${matchedRep.connectedCalls} connected calls out of ${matchedRep.totalCalls} dialed against a target of ${matchedRep.targetCalls}, with ${formatDuration(matchedRep.talkDurationSeconds)} talk time, ${matchedRep.interestedCount} interested leads, and ${matchedRep.assessmentsCount} ${INDUSTRY_UI.visitPluralLower}.`;
    } else if (q.includes('gps') || q.includes('location') || q.includes('field') || q.includes('ping') || q.includes('map')) {
      if (fieldLiveSnapshot.length === 0) {
        localReply = `Hey Boss, no field executives have active GPS tracking or pings logged yet today.`;
      } else {
        const parts = fieldLiveSnapshot.map(
          (f) => `${f.name} has ${f.pingsToday} pings and ${f.distanceKm} kilometers with status ${f.locationStatus.replace(/_/g, ' ')}`
        );
        localReply = `Hey Boss, here is today's live field GPS update: ${parts.join('. ')}.`;
      }
    } else if (q.includes('follow') || q.includes('overdue') || q.includes('missed') || q.includes('pending')) {
      localReply = `Hey Boss, there are ${overdueFollowUps.length} overdue follow-ups right now, and ${todayVisits.length} ${INDUSTRY_UI.visitPluralLower} scheduled for today.`;
    } else if (q.includes('hot') || q.includes('lead') || q.includes('visit') || q.includes('demo')) {
      localReply = `Hey Boss, you currently have ${hotLeads.length} Hot interested leads in the pipeline, ${todayVisits.length} ${INDUSTRY_UI.visitPluralLower} scheduled today, and ${leads.filter((l) => l.disposition === 'closed_won').length} total closed won deals.`;
    } else if (q.includes('morning') || q.includes('brief')) {
      localReply = latestSavedReport?.executiveSummary
        ? `Hey Boss, here is your latest morning briefing: ${latestSavedReport.executiveSummary}`
        : `Hey Boss, today the team has ${totalTodayConnected} connected calls out of ${totalTodayDialed} dialed, ${attendanceToday.length} staff checked in, ${hotLeads.length} hot leads, and ${overdueFollowUps.length} overdue follow-ups.`;
    } else if (q.includes('target') || q.includes('attendance') || q.includes('late') || q.includes('who')) {
      const top = [...empReportsToday].sort((a, b) => b.connectedCalls - a.connectedCalls)[0];
      const lateNames = attendanceToday.filter((a) => a.isLate).map((a) => a.userName);
      localReply = `Hey Boss, ${attendanceToday.length} staff checked in today${lateNames.length ? ` with late logins from ${lateNames.join(' and ')}` : ''}. Total connected calls are ${totalTodayConnected} out of ${totalTodayDialed}${top ? `, led by ${top.name} with ${top.connectedCalls} connected calls` : ''}.`;
    } else {
      const top = [...empReportsToday].sort((a, b) => b.connectedCalls - a.connectedCalls)[0];
      localReply = `Hey Boss, today on ${BRAND.appName} your team has dialed ${totalTodayDialed} calls with ${totalTodayConnected} connected and ${formatDuration(totalTalkSec)} total talk time. ${attendanceToday.length} staff are checked in, there are ${hotLeads.length} hot leads, ${todayVisits.length} ${INDUSTRY_UI.visitPluralLower} today, and ${overdueFollowUps.length} overdue follow-ups${top ? `. Top caller right now is ${top.name} with ${top.connectedCalls} connected calls` : ''}.`;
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
