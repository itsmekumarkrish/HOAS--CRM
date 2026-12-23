import { NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth';
import {
  ensureDbReady,
  getSql,
  hasDatabaseConfigured,
  mapLeadRow,
  mapUserRow,
  touchDataSyncVersion,
} from '@/lib/db';
import { normalizePhone10 } from '@/lib/followUps';
import { scheduleLiveDriveSync } from '@/lib/googleDriveBackup';
import { getScopedUsersForActor, hasManagerPermission, isLeadAssignableUser, matchesScopedUser } from '@/lib/permissions';
import { Lead } from '@/types/crm';

export const dynamic = 'force-dynamic';

const MAX_BATCH_SIZE = 500;

interface BulkLeadInput {
  id?: string;
  name?: string;
  phone?: string;
  email?: string;
  propertyInterest?: string;
  budget?: string;
  source?: string;
  assignedAgent?: string;
}

export async function POST(request: Request) {
  try {
    const auth = await requireAuth(request);
    if (auth.error) return auth.error;

    if (!hasManagerPermission(auth.user, 'manageTeamLeads')) {
      return NextResponse.json(
        { success: false, error: 'Bulk lead upload requires Admin or Team Leads Manager access.' },
        { status: 403 }
      );
    }

    const body = await request.json().catch(() => ({}));
    const rawLeads = Array.isArray(body.leads) ? (body.leads as BulkLeadInput[]) : [];
    const defaultSource = String(body.defaultSource || 'Google Sheet').trim() || 'Google Sheet';

    if (rawLeads.length === 0) {
      return NextResponse.json(
        { success: false, error: 'No leads provided in upload batch.' },
        { status: 400 }
      );
    }

    if (rawLeads.length > MAX_BATCH_SIZE) {
      return NextResponse.json(
        {
          success: false,
          error: `Batch exceeds ${MAX_BATCH_SIZE} leads limit. Upload in batches of ${MAX_BATCH_SIZE} or fewer.`,
        },
        { status: 400 }
      );
    }

    if (!hasDatabaseConfigured()) {
      const now = new Date().toISOString();
      const inserted: Lead[] = rawLeads
        .map((item, idx) => {
          const name = String(item.name || '').trim();
          const phone = String(item.phone || '').trim();
          if (!name || normalizePhone10(phone).length !== 10) return null;
          return {
            id: String(item.id || `lead-bulk-${Date.now()}-${idx}`),
            name,
            phone,
            email: item.email ? String(item.email).trim() : undefined,
            propertyInterest: String(item.propertyInterest || '').trim(),
            budget: String(item.budget || '').trim(),
            status: 'new' as const,
            source: (String(item.source || defaultSource).trim() || defaultSource) as Lead['source'],
            assignedAgent: String(item.assignedAgent || auth.user.name).trim() || auth.user.name,
            tags: ['New Leads', 'Bulk Import'],
            createdAt: now,
            hasRecording: false,
            totalCallsCount: 0,
          };
        })
        .filter(Boolean) as Lead[];

      return NextResponse.json({
        success: true,
        inserted,
        insertedCount: inserted.length,
        duplicateCount: 0,
        invalidCount: rawLeads.length - inserted.length,
      });
    }

    await ensureDbReady();
    const sql = getSql();

    const [userRows, existingPhoneRows] = await Promise.all([
      sql`SELECT * FROM crm_users WHERE is_active = TRUE`,
      sql`SELECT phone FROM crm_leads`,
    ]);

    const allUsers = (userRows as Record<string, unknown>[]).map(mapUserRow);
    const scopedTeam = getScopedUsersForActor(auth.user, allUsers, 'manageTeamLeads');
    const existingPhone10s = new Set<string>(
      (existingPhoneRows as { phone?: string }[])
        .map((r) => normalizePhone10(String(r.phone || '')))
        .filter((p) => p.length === 10)
    );

    const seenBatchPhones = new Set<string>();
    const inserted: Lead[] = [];
    let duplicateCount = 0;
    let invalidCount = 0;

    const baseStamp = Date.now();
    const createdAt = new Date().toISOString();

    for (let idx = 0; idx < rawLeads.length; idx += 1) {
      const item = rawLeads[idx];
      const name = String(item.name || '').trim();
      const phone = String(item.phone || '').trim();
      const phone10 = normalizePhone10(phone);

      if (!name || phone10.length !== 10) {
        invalidCount += 1;
        continue;
      }

      if (existingPhone10s.has(phone10) || seenBatchPhones.has(phone10)) {
        duplicateCount += 1;
        continue;
      }
      seenBatchPhones.add(phone10);

      const fallbackAssignable =
        (auth.user.role === 'admin'
          ? allUsers.find((u) => isLeadAssignableUser(u))
          : scopedTeam.find((u) => isLeadAssignableUser(u))) || auth.user;
      const requestedOwner = String(item.assignedAgent || '').trim();
      let assignedAgent = fallbackAssignable.name;
      if (requestedOwner) {
        if (auth.user.role === 'admin') {
          const matchedUser = allUsers.find(
            (u) => u.name.trim().toLowerCase() === requestedOwner.toLowerCase()
          );
          if (matchedUser) {
            assignedAgent = isLeadAssignableUser(matchedUser)
              ? matchedUser.name
              : fallbackAssignable.name;
          } else {
            assignedAgent = requestedOwner;
          }
        } else if (matchesScopedUser(scopedTeam, null, requestedOwner)) {
          const matchedMember = scopedTeam.find(
            (u) => u.name.trim().toLowerCase() === requestedOwner.toLowerCase()
          );
          assignedAgent =
            matchedMember && isLeadAssignableUser(matchedMember)
              ? matchedMember.name
              : fallbackAssignable.name;
        }
      }

      const id = String(
        item.id || `lead-bulk-${baseStamp}-${idx}-${Math.random().toString(36).slice(2, 6)}`
      );
      const email = item.email ? String(item.email).trim() : null;
      const propertyInterest = String(item.propertyInterest || '').trim();
      const budget = String(item.budget || '').trim();
      const source = String(item.source || defaultSource).trim() || defaultSource;
      const tags = ['New Leads', 'Bulk Import'];

      const rows = (await sql`
        INSERT INTO crm_leads (
          id, name, phone, email, property_interest, budget, disposition, status,
          source, assigned_agent, tags, created_at, has_recording, total_calls_count
        )
        VALUES (
          ${id}, ${name}, ${phone}, ${email}, ${propertyInterest}, ${budget}, NULL, 'new',
          ${source}, ${assignedAgent}, ${JSON.stringify(tags)}::jsonb, ${createdAt}, false, 0
        )
        ON CONFLICT (id) DO NOTHING
        RETURNING *
      `) as Record<string, unknown>[];

      if (rows[0]) {
        inserted.push(mapLeadRow(rows[0]));
      }
    }

    if (inserted.length > 0) {
      await touchDataSyncVersion(sql, 'leads');
      scheduleLiveDriveSync(() =>
        inserted.slice(0, 50).map((lead) => ({ type: 'lead' as const, lead }))
      );
    }

    return NextResponse.json({
      success: true,
      inserted,
      insertedCount: inserted.length,
      duplicateCount,
      invalidCount,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Bulk lead upload failed';
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}
