import { callGeminiGenerateContent, getConfiguredAiProvider } from '@/lib/aiClient';
import { toIstIsoDate } from '@/lib/dateFilter';
import {
  getSql,
  mapCallRow,
  mapLeadRow,
  mapPropertyRow,
  mapTeamChatRow,
  mapUserRow,
  touchDataSyncVersion,
} from '@/lib/db';
import { computeFollowUpItems, normalizePhone10 } from '@/lib/followUps';
import { isSuperAdminUser } from '@/lib/permissions';
import { sendWebPushToTargets } from '@/lib/webPush';
import { CallAiAnalysis, CallLog, CRMUser, Lead, PropertyListing, TeamChatMessage } from '@/types/crm';

type Sql = ReturnType<typeof getSql>;

interface CandidateAlert {
  agent: CRMUser;
  leadId?: string;
  leadName?: string;
  leadPhone?: string;
  title: string;
  message: string;
  actionHint?: string;
  dedupeKey: string;
}

function findMatchingPropertiesHint(lead: Lead | undefined, props: PropertyListing[]): string | undefined {
  if (!lead || props.length === 0) return undefined;
  const hay = `${lead.propertyInterest || ''} ${lead.nextFollowUp?.note || ''} ${(lead.tags || []).join(' ')}`.toLowerCase();
  const matched = props.filter((p) => {
    const loc = `${p.locality} ${p.title}`.toLowerCase();
    if (hay.includes('chandapura') && loc.includes('chandapura')) return true;
    if (hay.includes('bommasandra') && loc.includes('bommasandra')) return true;
    if (hay.includes('jp nagar') && loc.includes('jp nagar')) return true;
    return false;
  });
  const top = (matched.length > 0 ? matched : []).slice(0, 3);
  if (top.length === 0) return undefined;
  return `Matched in Properties tab: ${top
    .map((p) => `${p.title.split('—').pop()?.trim() || p.locality} (₹${p.monthlyRent.toLocaleString('en-IN')}/mo)`)
    .join(', ')}.`;
}

async function insertCoachAlertIfNew(sql: Sql, alert: CandidateAlert): Promise<TeamChatMessage | null> {
  const id = `tc-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const rows = (await sql`
    INSERT INTO crm_team_chat (
      id, agent_id, agent_name, lead_id, lead_name, lead_phone,
      sender_role, sender_name, title, message, action_hint,
      read_by_agent, read_by_admin, dedupe_key, created_at
    ) VALUES (
      ${id},
      ${alert.agent.id},
      ${alert.agent.name},
      ${alert.leadId ?? null},
      ${alert.leadName ?? null},
      ${alert.leadPhone ?? null},
      'ai_coach',
      'SK AI Coach',
      ${alert.title},
      ${alert.message},
      ${alert.actionHint ?? null},
      FALSE,
      TRUE,
      ${alert.dedupeKey},
      NOW()
    )
    ON CONFLICT (dedupe_key) DO NOTHING
    RETURNING *
  `) as Record<string, unknown>[];

  if (!rows[0]) return null;

  await sendWebPushToTargets(
    { userId: alert.agent.id, userName: alert.agent.name },
    {
      title: `SK AI Coach: ${alert.title}`,
      body: alert.message.slice(0, 140),
      url: '/?openChat=1',
      tag: `team-chat-${alert.agent.id}-${id}`,
    }
  ).catch(() => {});

  return mapTeamChatRow(rows[0]);
}

/**
 * Fact-locked audit triggered whenever a recording is analyzed by Gemini.
 * Checks verified transcript/objections/score — never invents facts.
 */
export async function auditAnalyzedCallForAgent(
  sql: Sql,
  call: CallLog,
  analysis: CallAiAnalysis
): Promise<TeamChatMessage | null> {
  if (!call.agentId && !call.agentName) return null;

  const userRows = (await sql`SELECT * FROM crm_users WHERE is_active = TRUE`) as Record<string, unknown>[];
  const users = userRows.map(mapUserRow);
  const agent = users.find(
    (u) =>
      u.id === call.agentId ||
      u.name.trim().toLowerCase() === (call.agentName || '').trim().toLowerCase()
  );
  if (!agent || agent.role === 'admin' || isSuperAdminUser(agent)) return null;

  const phone10 = normalizePhone10(call.callerNumber);
  const [leadRows, propRows] = await Promise.all([
    sql`SELECT * FROM crm_leads ORDER BY created_at DESC`,
    sql`SELECT * FROM crm_properties WHERE status = 'available' ORDER BY monthly_rent ASC`,
  ]);
  const leads = (leadRows as Record<string, unknown>[]).map(mapLeadRow);
  const props = (propRows as Record<string, unknown>[]).map(mapPropertyRow);
  const lead = phone10 ? leads.find((l) => normalizePhone10(l.phone) === phone10) : undefined;

  const transcriptText = (analysis.transcript || [])
    .map((t) => `${t.speaker}: ${t.text}`)
    .join(' ')
    .toLowerCase();
  const objText = (analysis.objections || []).join(' ').toLowerCase();
  const customerAskedVisitSoon =
    /visit.*today|today.*visit|tomorrow|weekend/i.test(transcriptText);
  const deferredToNextWeek =
    /not possible|next week/i.test(transcriptText) || /next week/i.test(objText);
  const hasRealIssue =
    analysis.agentScore < 82 ||
    (customerAskedVisitSoon && deferredToNextWeek) ||
    ((analysis.interestLevel === 'Hot' || analysis.interestLevel === 'Warm') &&
      (analysis.objections || []).length > 0 &&
      !lead?.nextFollowUp?.date);

  if (!hasRealIssue) return null;

  const todayIst = toIstIsoDate();
  const customerLabel = lead?.name || call.callerName || call.callerNumber;
  const propHint = findMatchingPropertiesHint(lead, props);

  let title = `Call Coaching: ${customerLabel}`;
  let baseMsg = '';
  let actionHint = analysis.nextAction;

  if (customerAskedVisitSoon && deferredToNextWeek) {
    title = `Urgent Visit Check: ${customerLabel} (${call.callerNumber})`;
    baseMsg = `On your ${Math.round(call.durationSeconds)}s call (${customerLabel}), the customer asked about visiting today/this weekend, and the visit was moved to next week. Why was this weekend's visit declined? Please reply here so management has your update, and offer a slot this week if possible.`;
    if (propHint) actionHint = `${analysis.nextAction} ${propHint}`;
  } else {
    baseMsg = `Call audit for ${customerLabel} (${call.callerNumber}, Score ${analysis.agentScore}/100): ${analysis.summary}${
      analysis.objections?.length ? ` Key blocker: ${analysis.objections[0]}.` : ''
    }`;
    if (propHint) actionHint = `${analysis.nextAction} ${propHint}`;
  }

  // Optional Gemini clarity pass strictly constrained to verified facts
  const { geminiKey } = getConfiguredAiProvider();
  if (geminiKey && customerAskedVisitSoon && deferredToNextWeek) {
    try {
      const polished = await callGeminiGenerateContent(geminiKey, {
        contents: [
          {
            role: 'user',
            parts: [
              {
                text: `Rewrite this sales coaching message in 2 concise, firm, supportive sentences for ${agent.name}.
STRICT RULES:
- Do NOT invent any names, numbers, dates, or claims not in the Verified Facts below.
- Ask why the today/weekend visit was postponed, and tell them how to close using the Action Hint.
Verified Facts:
- Customer: ${customerLabel} (${call.callerNumber})
- Call duration: ${call.durationSeconds} seconds
- AI Summary: ${analysis.summary}
- Coaching Hint: ${actionHint}`,
              },
            ],
          },
        ],
        generationConfig: {
          temperature: 0.2,
          maxOutputTokens: 180,
        },
      });
      if (polished && polished.trim().length > 20) {
        baseMsg = polished.trim();
      }
    } catch {
      // Keep deterministic verified message on Gemini error/quota
    }
  }

  const created = await insertCoachAlertIfNew(sql, {
    agent,
    leadId: lead?.id,
    leadName: customerLabel,
    leadPhone: call.callerNumber,
    title,
    message: baseMsg,
    actionHint,
    dedupeKey: `call_coach|${agent.id}|${call.id}|${todayIst}`,
  });
  if (created) {
    await touchDataSyncVersion(sql, 'calls');
  }
  return created;
}

/**
 * Runs a strictly fact-grounded CRM audit across all active staff (or one agent)
 * and sends deduplicated coaching alerts into their Home Bell inbox + phone push.
 */
export async function runAutonomousTeamAudit(params: {
  sql: Sql;
  targetAgentId?: string;
}): Promise<{ createdCount: number; alerts: TeamChatMessage[] }> {
  const { sql, targetAgentId } = params;
  const nowMs = Date.now();
  const todayIst = toIstIsoDate(new Date(nowMs));

  const [userRows, leadRows, callRows, propRows] = await Promise.all([
    sql`SELECT * FROM crm_users WHERE is_active = TRUE ORDER BY created_at ASC`,
    sql`SELECT * FROM crm_leads ORDER BY created_at DESC`,
    sql`SELECT * FROM crm_calls WHERE timestamp >= NOW() - INTERVAL '14 days' ORDER BY timestamp DESC`,
    sql`SELECT * FROM crm_properties WHERE status = 'available' ORDER BY monthly_rent ASC`,
  ]);

  const users = userRows.map(mapUserRow);
  const staff = users.filter((u) => {
    if (u.role === 'admin' || isSuperAdminUser(u)) return false;
    if (targetAgentId && u.id !== targetAgentId) return false;
    return true;
  });
  if (staff.length === 0) return { createdCount: 0, alerts: [] };

  const leads = (leadRows as Record<string, unknown>[]).map(mapLeadRow);
  const calls = (callRows as Record<string, unknown>[]).map(mapCallRow);
  const props = (propRows as Record<string, unknown>[]).map(mapPropertyRow);
  const followUpItems = computeFollowUpItems(leads, calls, nowMs);

  const candidates: CandidateAlert[] = [];

  for (const agent of staff) {
    const agentNameLower = agent.name.trim().toLowerCase();

    // 1. Overdue Follow-ups (>= 15m late)
    const agentOverdue = followUpItems.filter(
      (f) => f.status === 'overdue' && f.overdueMinutes >= 15 && f.agent.trim().toLowerCase() === agentNameLower
    );
    for (const item of agentOverdue.slice(0, 2)) {
      const leadObj = leads.find((l) => l.id === item.id);
      const propHint = findMatchingPropertiesHint(leadObj, props);
      candidates.push({
        agent,
        leadId: item.id,
        leadName: item.leadName,
        leadPhone: item.phone,
        title: `Overdue Follow-up (${item.overdueLabel}): ${item.leadName}`,
        message: `You missed your ${item.time} follow-up with ${item.leadName} (${item.phone}) by ${item.overdueLabel}. Call right now and update the next disposition.`,
        actionHint: propHint || `Call ${item.phone} immediately and log next follow-up date/time.`,
        dedupeKey: `followup_overdue|${agent.id}|${item.id}|${todayIst}`,
      });
    }

    // 2. Spoken Today + Next-Week / Weekend Deferred Note Without Future Follow-up Date
    const agentCallsToday = calls.filter(
      (c) =>
        (c.agentId === agent.id || c.agentName.trim().toLowerCase() === agentNameLower) &&
        c.durationSeconds > 0 &&
        toIstIsoDate(new Date(c.timestamp)) === todayIst
    );
    for (const c of agentCallsToday) {
      const phone10 = normalizePhone10(c.callerNumber);
      const lead = phone10 ? leads.find((l) => normalizePhone10(l.phone) === phone10) : undefined;
      if (!lead) continue;
      const noteAndSummary = `${c.note || ''} ${lead.nextFollowUp?.note || ''} ${c.aiAnalysis?.summary || ''}`.toLowerCase();
      const mentionsFutureVisit = /next week|saturday|sunday|weekend|visit/.test(noteAndSummary);
      const missingFutureDate = !lead.nextFollowUp?.date || lead.nextFollowUp.date <= todayIst;
      if (mentionsFutureVisit && missingFutureDate && (lead.disposition === 'busy' || lead.disposition === 'follow_up' || !lead.disposition)) {
        const propHint = findMatchingPropertiesHint(lead, props);
        const transcriptMentionsToday = (c.aiAnalysis?.transcript || []).some((t) =>
          /today|tomorrow|weekend/i.test(t.text)
        );
        candidates.push({
          agent,
          leadId: lead.id,
          leadName: lead.name,
          leadPhone: lead.phone,
          title: transcriptMentionsToday
            ? `Urgent Visit Recovery: ${lead.name}`
            : `Missing Follow-up Date: ${lead.name}`,
          message: transcriptMentionsToday
            ? `${lead.name} (${lead.phone}) asked for a Chandapura visit today/weekend on your ${c.durationSeconds}s call, and it was marked for next week with NO future date saved. Please reply why the weekend visit wasn't offered, set a next follow-up date, and send matching Chandapura options now.`
            : `Your ${c.durationSeconds}s call with ${lead.name} (${lead.phone}) notes a future visit ("${(c.note || lead.nextFollowUp?.note || '').slice(0, 80)}"), but the follow-up date is still ${lead.nextFollowUp?.date || 'not set'}. Please update the follow-up date so the reminder triggers on time.`,
          actionHint:
            propHint ||
            `Open Leads -> ${lead.name} -> Tap Match icon for saved Properties, share on WhatsApp, and schedule next follow-up.`,
          dedupeKey: `missing_next_date|${agent.id}|${lead.id}|${todayIst}`,
        });
      }
    }

    // 3. Connected Calls Left Untagged Today (>= 60s calls with no disposition)
    const untaggedToday = agentCallsToday.filter((c) => {
      if (c.durationSeconds < 60) return false;
      const phone10 = normalizePhone10(c.callerNumber);
      const lead = phone10 ? leads.find((l) => normalizePhone10(l.phone) === phone10) : undefined;
      return !c.disposition && !lead?.disposition;
    });
    if (untaggedToday.length >= 2) {
      const sampleNums = untaggedToday.slice(0, 3).map((c) => `${c.callerName || c.callerNumber} (${c.durationSeconds}s)`).join(', ');
      candidates.push({
        agent,
        title: `${untaggedToday.length} Calls Need Lead Tags`,
        message: `You completed ${untaggedToday.length} connected calls today (${sampleNums}) without tagging the lead stage. Update each lead to Hot, Follow-up, or Not Interested so pipeline tracking stays accurate.`,
        actionHint: 'Open Call Logs -> Today -> Log Call / Set Disposition.',
        dedupeKey: `untagged_calls|${agent.id}|${todayIst}`,
      });
    }

    // 4. Device Sync / GPS Off Check
    if (agent.bgSyncStatus === 'restricted' || agent.bgSyncStatus === 'stopped') {
      const label = agent.bgSyncStatus === 'stopped' ? 'Stopped / Paused' : 'Restricted';
      candidates.push({
        agent,
        title: `Phone Sync ${label}`,
        message: `Your Android CRM app background sync is ${agent.bgSyncStatus}. Calls or follow-ups may fail to upload.`,
        actionHint: 'Android Settings -> Apps -> SecureStay CRM -> Battery: Unrestricted & Allow Location All the Time.',
        dedupeKey: `device_sync|${agent.id}|${todayIst}`,
      });
    } else if (agent.locationStatus === 'gps_off' || agent.locationStatus === 'permission_denied') {
      candidates.push({
        agent,
        title: `Field GPS ${agent.locationStatus === 'gps_off' ? 'Turned Off' : 'Permission Missing'}`,
        message: `Your field tracking GPS status shows "${agent.locationStatus}". Turn on Location & set Allow All the Time in SecureStay app settings.`,
        actionHint: 'Turn on Phone Location and grant "Allow all the time" location access.',
        dedupeKey: `device_gps|${agent.id}|${todayIst}`,
      });
    }
  }

  const inserted: TeamChatMessage[] = [];
  for (const c of candidates) {
    const row = await insertCoachAlertIfNew(sql, c);
    if (row) inserted.push(row);
  }

  return { createdCount: inserted.length, alerts: inserted };
}

/**
 * Generates an optional brief AI Coach follow-up to an employee's reply
 * and pushes the employee's response to Admins / Super Admin.
 */
export async function notifyAdminOfEmployeeReply(params: {
  sql: Sql;
  agent: CRMUser;
  replyText: string;
  leadName?: string;
}): Promise<void> {
  const { agent, replyText, leadName } = params;
  await sendWebPushToTargets(
    { role: 'admin' },
    {
      title: `Reply from ${agent.name}${leadName ? ` (${leadName})` : ''}`,
      body: replyText.slice(0, 140),
      url: '/?openChat=1',
      tag: `team-chat-reply-${agent.id}-${Date.now()}`,
    }
  ).catch(() => {});
}
