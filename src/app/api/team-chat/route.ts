import { NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth';
import {
  ensureDbReady,
  getSql,
  hasDatabaseConfigured,
  mapTeamChatRow,
  mapUserRow,
  touchDataSyncVersion,
} from '@/lib/db';
import { getScopedUsersForActor, isSuperAdminUser } from '@/lib/permissions';
import { notifyAdminOfEmployeeReply, runAutonomousTeamAudit } from '@/lib/teamCoach';
import { sendWebPushToTargets } from '@/lib/webPush';
import { TeamChatMessage, TeamChatSenderRole } from '@/types/crm';

export const dynamic = 'force-dynamic';

async function loadScopedMessages(
  sql: ReturnType<typeof getSql>,
  actor: NonNullable<Awaited<ReturnType<typeof requireAuth>>['user']>
) {
  const userRows = (await sql`SELECT * FROM crm_users WHERE is_active = TRUE ORDER BY created_at ASC`) as Record<
    string,
    unknown
  >[];
  const allUsers = userRows.map(mapUserRow);

  let rows: Record<string, unknown>[];
  if (actor.role === 'admin') {
    rows = (await sql`
      SELECT * FROM crm_team_chat
      ORDER BY created_at DESC
      LIMIT 150
    `) as Record<string, unknown>[];
  } else if (actor.role === 'manager') {
    const scoped = getScopedUsersForActor(actor, allUsers, 'receiveTeamAlerts');
    const scopedIds = Array.from(new Set([actor.id, ...scoped.map((u) => u.id)]));
    rows = (await sql`
      SELECT * FROM crm_team_chat
      WHERE agent_id = ANY(${scopedIds}::text[])
      ORDER BY created_at DESC
      LIMIT 150
    `) as Record<string, unknown>[];
  } else {
    rows = (await sql`
      SELECT * FROM crm_team_chat
      WHERE agent_id = ${actor.id}
         OR LOWER(agent_name) = LOWER(${actor.name})
      ORDER BY created_at DESC
      LIMIT 100
    `) as Record<string, unknown>[];
  }

  const messages = rows.map(mapTeamChatRow).reverse();
  const isViewerManagerOrAdmin = actor.role === 'admin' || actor.role === 'manager';

  const unreadByAgent: Record<string, number> = {};
  let unreadCount = 0;

  for (const m of messages) {
    if (isViewerManagerOrAdmin) {
      if (m.senderRole === 'employee' && !m.readByAdmin) {
        unreadCount += 1;
        unreadByAgent[m.agentId] = (unreadByAgent[m.agentId] || 0) + 1;
      }
    } else if (m.senderRole !== 'employee' && !m.readByAgent) {
      unreadCount += 1;
    }
  }

  return { messages, unreadCount, unreadByAgent };
}

export async function GET(request: Request) {
  try {
    const auth = await requireAuth(request);
    if (auth.error) return auth.error;

    if (!hasDatabaseConfigured()) {
      return NextResponse.json({
        success: true,
        messages: [],
        unreadCount: 0,
        unreadByAgent: {},
      });
    }

    await ensureDbReady();
    const sql = getSql();
    const payload = await loadScopedMessages(sql, auth.user);
    return NextResponse.json({ success: true, ...payload });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to load team chat';
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const auth = await requireAuth(request);
    if (auth.error) return auth.error;

    if (!hasDatabaseConfigured()) {
      return NextResponse.json(
        { success: false, error: 'Database required for Team Chat.' },
        { status: 400 }
      );
    }

    await ensureDbReady();
    const sql = getSql();
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const action = String(body.action || 'send');

    if (action === 'audit_now') {
      if (auth.user.role !== 'admin' && auth.user.role !== 'manager') {
        return NextResponse.json(
          { success: false, error: 'Only Admins or Managers can run team coaching audits.' },
          { status: 403 }
        );
      }
      const targetAgentId = body.agentId ? String(body.agentId) : undefined;
      const auditResult = await runAutonomousTeamAudit({
        sql,
        targetAgentId: targetAgentId && targetAgentId !== 'ALL' ? targetAgentId : undefined,
      });
      if (auditResult.createdCount > 0) {
        await touchDataSyncVersion(sql, 'calls');
      }
      const payload = await loadScopedMessages(sql, auth.user);
      return NextResponse.json({
        success: true,
        createdCount: auditResult.createdCount,
        ...payload,
      });
    }

    if (action === 'mark_read') {
      if (auth.user.role === 'admin' || auth.user.role === 'manager') {
        const targetAgentId = body.agentId ? String(body.agentId) : null;
        if (targetAgentId && targetAgentId !== 'ALL') {
          await sql`
            UPDATE crm_team_chat
            SET read_by_admin = TRUE
            WHERE agent_id = ${targetAgentId} AND read_by_admin = FALSE
          `;
        } else {
          await sql`UPDATE crm_team_chat SET read_by_admin = TRUE WHERE read_by_admin = FALSE`;
        }
      } else {
        await sql`
          UPDATE crm_team_chat
          SET read_by_agent = TRUE
          WHERE (agent_id = ${auth.user.id} OR LOWER(agent_name) = LOWER(${auth.user.name}))
            AND read_by_agent = FALSE
        `;
      }
      const payload = await loadScopedMessages(sql, auth.user);
      return NextResponse.json({ success: true, ...payload });
    }

    // Send message (either Admin/Manager -> Agent(s), or Employee -> Admin/AI Coach)
    const messageText = String(body.message || '').trim();
    if (!messageText) {
      return NextResponse.json(
        { success: false, error: 'Message text cannot be empty.' },
        { status: 400 }
      );
    }

    const leadId = body.leadId ? String(body.leadId) : undefined;
    const leadName = body.leadName ? String(body.leadName) : undefined;
    const leadPhone = body.leadPhone ? String(body.leadPhone) : undefined;
    const title = body.title ? String(body.title).trim() : undefined;

    if (auth.user.role === 'employee') {
      const id = `tc-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      await sql`
        INSERT INTO crm_team_chat (
          id, agent_id, agent_name, lead_id, lead_name, lead_phone,
          sender_role, sender_name, title, message, read_by_agent, read_by_admin, created_at
        ) VALUES (
          ${id}, ${auth.user.id}, ${auth.user.name}, ${leadId ?? null}, ${leadName ?? null}, ${leadPhone ?? null},
          'employee', ${auth.user.name}, ${title ?? 'Salesperson Update'}, ${messageText}, TRUE, FALSE, NOW()
        )
      `;
      await notifyAdminOfEmployeeReply({
        sql,
        agent: auth.user,
        replyText: messageText,
        leadName,
      });
      const payload = await loadScopedMessages(sql, auth.user);
      return NextResponse.json({ success: true, ...payload });
    }

    // Admin or Manager sending message to target agent or ALL staff
    const targetAgentId = String(body.agentId || '').trim();
    const userRows = (await sql`SELECT * FROM crm_users WHERE is_active = TRUE ORDER BY created_at ASC`) as Record<
      string,
      unknown
    >[];
    const allUsers = userRows.map(mapUserRow);
    const recipients =
      targetAgentId === 'ALL'
        ? allUsers.filter((u) => u.role !== 'admin' && !isSuperAdminUser(u))
        : allUsers.filter((u) => u.id === targetAgentId);

    if (recipients.length === 0) {
      return NextResponse.json(
        { success: false, error: 'Please choose a valid salesperson.' },
        { status: 400 }
      );
    }

    const senderRole: TeamChatSenderRole = isSuperAdminUser(auth.user)
      ? 'super_admin'
      : auth.user.role === 'admin'
      ? 'admin'
      : 'manager';
    const createdAlerts: TeamChatMessage[] = [];

    for (const recipient of recipients) {
      const id = `tc-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const rows = (await sql`
        INSERT INTO crm_team_chat (
          id, agent_id, agent_name, lead_id, lead_name, lead_phone,
          sender_role, sender_name, title, message, read_by_agent, read_by_admin, created_at
        ) VALUES (
          ${id}, ${recipient.id}, ${recipient.name}, ${leadId ?? null}, ${leadName ?? null}, ${leadPhone ?? null},
          ${senderRole}, ${auth.user.name}, ${title ?? `From ${auth.user.name}`}, ${messageText}, FALSE, TRUE, NOW()
        )
        RETURNING *
      `) as Record<string, unknown>[];
      if (rows[0]) createdAlerts.push(mapTeamChatRow(rows[0]));

      await sendWebPushToTargets(
        { userId: recipient.id, userName: recipient.name },
        {
          title: `${auth.user.name}: ${title || 'New CRM Message'}`,
          body: messageText.slice(0, 140),
          url: '/?openChat=1',
          tag: `team-chat-direct-${recipient.id}-${Date.now()}`,
        }
      ).catch(() => {});
    }

    const payload = await loadScopedMessages(sql, auth.user);
    return NextResponse.json({
      success: true,
      sentCount: createdAlerts.length,
      ...payload,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to send team chat message';
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}
