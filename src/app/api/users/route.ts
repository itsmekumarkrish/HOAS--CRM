import { NextResponse } from 'next/server';
import { hashPassword, requireAuth } from '@/lib/auth';
import {
  ensureDbReady,
  getSql,
  hasDatabaseConfigured,
  mapUserRow,
  mapUserRowForAdmin,
  mapUsersForActor,
  touchDataSyncVersion,
} from '@/lib/db';
import { encryptPasswordForAdmin } from '@/lib/password';
import { isSuperAdminUser, resolveManagerPermissions, sanitizeManagedAgentIds } from '@/lib/permissions';
import { INITIAL_USERS } from '@/lib/mockData';
import { UserRole } from '@/types/crm';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const auth = await requireAuth(request);
    if (auth.error) return auth.error;

    if (!hasDatabaseConfigured()) {
      return NextResponse.json({
        success: true,
        data: INITIAL_USERS.map((u) => ({ ...u, password: '' })),
      });
    }
    await ensureDbReady();
    const sql = getSql();
    const rows = (await sql`SELECT * FROM crm_users ORDER BY created_at ASC`) as Record<
      string,
      unknown
    >[];
    return NextResponse.json({
      success: true,
      data: mapUsersForActor(rows, auth.user),
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to load users';
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const auth = await requireAuth(request, { adminOnly: true });
    if (auth.error) return auth.error;

    const body = await request.json();
    const id = body.id ? String(body.id).trim() : `user-${Date.now()}`;
    const name = String(body.name || '').trim();
    const username = String(body.username || '').trim().toLowerCase();
    const rawPassword = String(body.password || '').trim();
    const role: UserRole =
      body.role === 'admin' ? 'admin' : body.role === 'manager' ? 'manager' : 'employee';
    if (role === 'admin' && !isSuperAdminUser(auth.user)) {
      return NextResponse.json(
        { success: false, error: 'Only Super Admin can create Admin accounts.' },
        { status: 403 }
      );
    }
    const isNewSuperAdmin = isSuperAdminUser({ id, username, role });
    const permissions =
      role === 'manager'
        ? resolveManagerPermissions({ role: 'manager', permissions: body.permissions })
        : {};
    const managedAgentIds = role === 'manager' ? sanitizeManagedAgentIds(body.managedAgentIds) : [];
    const hasExplicitTarget = body.targetCalls !== undefined && body.targetCalls !== null;
    const rawTarget = hasExplicitTarget ? Number(body.targetCalls) : NaN;
    const targetCalls = isNewSuperAdmin
      ? 0
      : Number.isFinite(rawTarget)
        ? Math.max(0, Math.round(rawTarget))
        : role === 'admin'
          ? 0
          : 100;
    const leadsAssignEnabled =
      role === 'admin'
        ? isSuperAdminUser(auth.user) && Boolean(body.leadsAssignEnabled)
        : body.leadsAssignEnabled !== undefined
          ? Boolean(body.leadsAssignEnabled)
          : true;
    const isActive = body.isActive !== undefined ? Boolean(body.isActive) : true;
    const createdAt = body.createdAt || new Date().toISOString();
    const phone = body.phone ? String(body.phone).trim() : null;
    const workSimSlot = Number(body.workSimSlot) === 1 ? 1 : Number(body.workSimSlot) === 2 ? 2 : 0;
    const email = body.email ? String(body.email).trim() : null;
    const designation = body.designation ? String(body.designation).trim() : null;
    const photoUrl = body.photoUrl ? String(body.photoUrl).trim() : null;

    if (!name || !username || !rawPassword) {
      return NextResponse.json(
        { success: false, error: 'Name, username, and password are required.' },
        { status: 400 }
      );
    }
    const passwordHash = hashPassword(rawPassword);
    const adminEncPassword = encryptPasswordForAdmin(rawPassword);

    const avatar =
      body.avatar ||
      name
        .split(' ')
        .filter(Boolean)
        .slice(0, 2)
        .map((w: string) => w[0].toUpperCase())
        .join('') ||
      'US';

    if (hasDatabaseConfigured()) {
      await ensureDbReady();
      const sql = getSql();
      const rows = (await sql`
        INSERT INTO crm_users (
          id, name, username, password, admin_enc_password, role, avatar, target_calls, leads_assign_enabled, is_active, created_at,
          phone, work_sim_slot, email, designation, photo_url, permissions, managed_agent_ids
        )
        VALUES (
          ${id}, ${name}, ${username}, ${passwordHash}, ${adminEncPassword}, ${role}, ${avatar}, ${targetCalls}, ${leadsAssignEnabled}, ${isActive}, ${createdAt},
          ${phone}, ${workSimSlot}, ${email}, ${designation}, ${photoUrl},
          ${JSON.stringify(permissions)}::jsonb, ${JSON.stringify(managedAgentIds)}::jsonb
        )
        RETURNING *
      `) as Record<string, unknown>[];

      await touchDataSyncVersion(sql, 'users');
      return NextResponse.json({
        success: true,
        data: mapUserRowForAdmin(rows[0]),
      });
    }

    return NextResponse.json({
      success: true,
      data: {
        id,
        name,
        username,
        password: '',
        role,
        avatar,
        targetCalls,
        leadsAssignEnabled,
        isActive,
        createdAt,
        ...(role === 'manager' ? { permissions, managedAgentIds } : {}),
      },
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to create user';
    return NextResponse.json({ success: false, error: message }, { status: 400 });
  }
}

export async function PATCH(request: Request) {
  try {
    const auth = await requireAuth(request);
    if (auth.error) return auth.error;

    const body = await request.json();
    const id = String(body.id || '');
    if (!id) {
      return NextResponse.json({ success: false, error: 'User id is required.' }, { status: 400 });
    }

    const isAdmin = auth.user.role === 'admin';
    const isSelf = auth.user.id === id;
    if (!isAdmin && !isSelf) {
      return NextResponse.json({ success: false, error: 'Forbidden' }, { status: 403 });
    }

    if (!hasDatabaseConfigured()) {
      return NextResponse.json({ success: true });
    }

    await ensureDbReady();
    const sql = getSql();
    const actorIsSuperAdmin = isSuperAdminUser(auth.user);

    const existingTargetRows = (await sql`
      SELECT id, username, role, leads_assign_enabled FROM crm_users WHERE id = ${id} LIMIT 1
    `) as { id?: string; username?: string; role?: string; leads_assign_enabled?: boolean }[];
    const existingTarget = existingTargetRows[0];
    const existingTargetRole: UserRole =
      existingTarget?.role === 'admin'
        ? 'admin'
        : existingTarget?.role === 'manager'
          ? 'manager'
          : 'employee';
    const targetIsSuperAdmin = existingTarget
      ? isSuperAdminUser({
          id: String(existingTarget.id || ''),
          username: String(existingTarget.username || ''),
          role: existingTargetRole,
        })
      : isSuperAdminUser({ id, role: 'admin' });

    if (targetIsSuperAdmin && !actorIsSuperAdmin) {
      return NextResponse.json(
        { success: false, error: 'Super Admin account cannot be viewed or modified.' },
        { status: 403 }
      );
    }
    if (existingTargetRole === 'admin' && id !== auth.user.id && !actorIsSuperAdmin) {
      return NextResponse.json(
        { success: false, error: 'Only Super Admin can manage Admin accounts.' },
        { status: 403 }
      );
    }
    if (body.role === 'admin' && !actorIsSuperAdmin) {
      return NextResponse.json(
        { success: false, error: 'Only Super Admin can assign the Admin role.' },
        { status: 403 }
      );
    }

    if (body.leadsAssignEnabled !== undefined) {
      if (!actorIsSuperAdmin) {
        return NextResponse.json(
          { success: false, error: 'Only Super Admin can change Leads Assign status.' },
          { status: 403 }
        );
      }
      await sql`
        UPDATE crm_users
        SET leads_assign_enabled = ${Boolean(body.leadsAssignEnabled)}
        WHERE id = ${id}
      `;
    }

    if (isAdmin && body.role !== undefined && !targetIsSuperAdmin) {
      const role: UserRole =
        body.role === 'admin' ? 'admin' : body.role === 'manager' ? 'manager' : 'employee';
      await sql`UPDATE crm_users SET role = ${role} WHERE id = ${id}`;
      if (role !== 'admin') {
        await sql`UPDATE crm_users SET leads_assign_enabled = TRUE WHERE id = ${id}`;
      }
      if (role === 'manager' && body.permissions === undefined) {
        // Ensure a newly promoted manager receives sane default permissions if none existed yet
        const curPermRows = (await sql`
          SELECT permissions FROM crm_users WHERE id = ${id} LIMIT 1
        `) as { permissions?: unknown }[];
        const curRaw = curPermRows[0]?.permissions as Record<string, unknown> | undefined;
        if (!curRaw || Object.keys(curRaw).length === 0) {
          const defaults = resolveManagerPermissions({ role: 'manager' });
          await sql`
            UPDATE crm_users SET permissions = ${JSON.stringify(defaults)}::jsonb WHERE id = ${id}
          `;
        }
      }
    }
    if (isAdmin && body.permissions !== undefined) {
      const nextPerms = resolveManagerPermissions({ role: 'manager', permissions: body.permissions });
      await sql`
        UPDATE crm_users SET permissions = ${JSON.stringify(nextPerms)}::jsonb WHERE id = ${id}
      `;
    }
    if (isAdmin && body.managedAgentIds !== undefined) {
      const nextTeam = sanitizeManagedAgentIds(body.managedAgentIds).filter((uid) => uid !== id);
      await sql`
        UPDATE crm_users SET managed_agent_ids = ${JSON.stringify(nextTeam)}::jsonb WHERE id = ${id}
      `;
    }
    if (isAdmin && body.isActive !== undefined && !targetIsSuperAdmin) {
      await sql`UPDATE crm_users SET is_active = ${Boolean(body.isActive)} WHERE id = ${id}`;
    }
    if (body.password !== undefined) {
      const nextRaw = String(body.password).trim();
      if (nextRaw.length < 4) {
        return NextResponse.json(
          { success: false, error: 'Password must be at least 4 characters.' },
          { status: 400 }
        );
      }
      if (!isAdmin) {
        // Non-admin self-password update must pass currentPassword check via verifyPassword
        const curRows = (await sql`
          SELECT password FROM crm_users WHERE id = ${id} LIMIT 1
        `) as { password?: string }[];
        const { verifyPassword } = await import('@/lib/password');
        if (!verifyPassword(String(body.currentPassword || ''), String(curRows[0]?.password || ''))) {
          return NextResponse.json(
            { success: false, error: 'Current password is incorrect.' },
            { status: 400 }
          );
        }
      }
      await sql`
        UPDATE crm_users
        SET
          password = ${hashPassword(nextRaw)},
          admin_enc_password = ${encryptPasswordForAdmin(nextRaw)}
        WHERE id = ${id}
      `;
    }
    if (isAdmin && body.name !== undefined) {
      const nextName = String(body.name).trim();
      if (nextName) {
        await sql`UPDATE crm_users SET name = ${nextName} WHERE id = ${id}`;
      }
    }
    if (isAdmin && body.targetCalls !== undefined) {
      if (targetIsSuperAdmin) {
        await sql`UPDATE crm_users SET target_calls = 0 WHERE id = ${id}`;
      } else {
        const t = Number(body.targetCalls);
        if (Number.isFinite(t) && t >= 0) {
          await sql`UPDATE crm_users SET target_calls = ${Math.round(t)} WHERE id = ${id}`;
        }
      }
    }
    if (body.phone !== undefined && isAdmin) {
      await sql`UPDATE crm_users SET phone = ${body.phone ? String(body.phone).trim() : null} WHERE id = ${id}`;
    }
    if (body.workSimSlot !== undefined) {
      const nextSlot = Number(body.workSimSlot) === 1 ? 1 : Number(body.workSimSlot) === 2 ? 2 : 0;
      await sql`UPDATE crm_users SET work_sim_slot = ${nextSlot} WHERE id = ${id}`;
    }
    if (body.email !== undefined) {
      await sql`UPDATE crm_users SET email = ${body.email ? String(body.email).trim() : null} WHERE id = ${id}`;
    }
    if (body.designation !== undefined) {
      await sql`UPDATE crm_users SET designation = ${body.designation ? String(body.designation).trim() : null} WHERE id = ${id}`;
    }
    if (body.photoUrl !== undefined) {
      await sql`UPDATE crm_users SET photo_url = ${body.photoUrl ? String(body.photoUrl) : null} WHERE id = ${id}`;
    }
    if (isAdmin && body.fieldTrackingMode !== undefined) {
      const modeRaw = String(body.fieldTrackingMode);
      const nextMode = modeRaw === 'always' || modeRaw === 'on_demand' ? modeRaw : 'off';
      await sql`UPDATE crm_users SET field_tracking_mode = ${nextMode} WHERE id = ${id}`;
    }
    if (isAdmin && body.fieldTrackNow !== undefined) {
      await sql`UPDATE crm_users SET field_track_now = ${Boolean(body.fieldTrackNow)} WHERE id = ${id}`;
    }

    await touchDataSyncVersion(sql, 'users');
    const rows = (await sql`SELECT * FROM crm_users WHERE id = ${id}`) as Record<
      string,
      unknown
    >[];
    return NextResponse.json({
      success: true,
      data: rows[0] ? (isAdmin ? mapUserRowForAdmin(rows[0]) : mapUserRow(rows[0])) : null,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to update user';
    return NextResponse.json({ success: false, error: message }, { status: 400 });
  }
}
