import { CRMUser, Lead, ManagerPermissionKey, ManagerPermissions, SiteVisit } from '@/types/crm';

export const MANAGER_PERMISSION_DEFINITIONS: {
  key: ManagerPermissionKey;
  label: string;
  description: string;
  category: 'Visibility' | 'Operations' | 'Notifications';
}[] = [
  {
    key: 'viewTeamDashboard',
    label: 'Team Dashboard KPIs & Filter',
    description: 'View combined call stats & filter by assigned team members on Dashboard',
    category: 'Visibility',
  },
  {
    key: 'viewAnalyticsLeaderboard',
    label: 'Analytics & Team Leaderboard',
    description: 'Access Employee Report, CSV exports & Leaderboard for assigned team',
    category: 'Visibility',
  },
  {
    key: 'viewTeamCalls',
    label: 'Team Call Logs & Missed Calls',
    description: 'Listen to team call recordings & view Never Attended missed calls',
    category: 'Visibility',
  },
  {
    key: 'viewTeamAttendance',
    label: 'Team Attendance Today',
    description: 'See check-ins, breaks, late flags & export attendance for assigned team',
    category: 'Visibility',
  },
  {
    key: 'editTeamAttendance',
    label: 'Edit Team Attendance Results',
    description: 'Modify assigned team Check-In / Check-Out times, On Time / Late status & mark Absent',
    category: 'Operations',
  },
  {
    key: 'manageTeamLeads',
    label: 'View & Reassign Team Leads',
    description: 'View team leads/follow-ups & reassign lead owners within assigned team',
    category: 'Operations',
  },
  {
    key: 'manageTeamVisits',
    label: 'Assign & Track Team Site Visits',
    description: 'Schedule, assign & reassign field site visits for assigned team members',
    category: 'Operations',
  },
  {
    key: 'manageInvoices',
    label: 'Accounts & Invoice Approvals',
    description: 'View Admin Invoice Requests box, upload PDFs & mark invoices sent',
    category: 'Operations',
  },
  {
    key: 'receiveTeamAlerts',
    label: 'Team Mobile Push & Visit Alerts',
    description: 'Receive phone push alerts when assigned staff miss follow-ups or finish visits',
    category: 'Notifications',
  },
];

export const DEFAULT_MANAGER_PERMISSIONS: ManagerPermissions = {
  viewTeamDashboard: true,
  viewAnalyticsLeaderboard: true,
  viewTeamCalls: true,
  viewTeamAttendance: true,
  editTeamAttendance: false,
  manageTeamLeads: true,
  manageTeamVisits: true,
  manageInvoices: false,
  receiveTeamAlerts: true,
};

export function resolveManagerPermissions(
  user?: Partial<Pick<CRMUser, 'role' | 'permissions'>> | null
): ManagerPermissions {
  if (!user) return { ...DEFAULT_MANAGER_PERMISSIONS };
  if (user.role === 'admin') {
    return {
      viewTeamDashboard: true,
      viewAnalyticsLeaderboard: true,
      viewTeamCalls: true,
      viewTeamAttendance: true,
      editTeamAttendance: true,
      manageTeamLeads: true,
      manageTeamVisits: true,
      manageInvoices: true,
      receiveTeamAlerts: true,
    };
  }
  const raw = (user.permissions || {}) as Partial<ManagerPermissions>;
  return {
    viewTeamDashboard:
      typeof raw.viewTeamDashboard === 'boolean'
        ? raw.viewTeamDashboard
        : DEFAULT_MANAGER_PERMISSIONS.viewTeamDashboard,
    viewAnalyticsLeaderboard:
      typeof raw.viewAnalyticsLeaderboard === 'boolean'
        ? raw.viewAnalyticsLeaderboard
        : DEFAULT_MANAGER_PERMISSIONS.viewAnalyticsLeaderboard,
    viewTeamCalls:
      typeof raw.viewTeamCalls === 'boolean'
        ? raw.viewTeamCalls
        : DEFAULT_MANAGER_PERMISSIONS.viewTeamCalls,
    viewTeamAttendance:
      typeof raw.viewTeamAttendance === 'boolean'
        ? raw.viewTeamAttendance
        : DEFAULT_MANAGER_PERMISSIONS.viewTeamAttendance,
    editTeamAttendance:
      typeof raw.editTeamAttendance === 'boolean'
        ? raw.editTeamAttendance
        : DEFAULT_MANAGER_PERMISSIONS.editTeamAttendance,
    manageTeamLeads:
      typeof raw.manageTeamLeads === 'boolean'
        ? raw.manageTeamLeads
        : DEFAULT_MANAGER_PERMISSIONS.manageTeamLeads,
    manageTeamVisits:
      typeof raw.manageTeamVisits === 'boolean'
        ? raw.manageTeamVisits
        : DEFAULT_MANAGER_PERMISSIONS.manageTeamVisits,
    manageInvoices:
      typeof raw.manageInvoices === 'boolean'
        ? raw.manageInvoices
        : DEFAULT_MANAGER_PERMISSIONS.manageInvoices,
    receiveTeamAlerts:
      typeof raw.receiveTeamAlerts === 'boolean'
        ? raw.receiveTeamAlerts
        : DEFAULT_MANAGER_PERMISSIONS.receiveTeamAlerts,
  };
}

export function sanitizeManagedAgentIds(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    const id = String(item || '').trim();
    if (id && !seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  }
  return out;
}

export function hasManagerPermission(
  user: CRMUser | null | undefined,
  permission: ManagerPermissionKey
): boolean {
  if (!user) return false;
  if (user.role === 'admin') return true;
  if (user.role !== 'manager') return false;
  return Boolean(resolveManagerPermissions(user)[permission]);
}

export function countGrantedManagerPermissions(user?: Partial<CRMUser> | null): number {
  const perms = resolveManagerPermissions(user);
  return MANAGER_PERMISSION_DEFINITIONS.filter((def) => Boolean(perms[def.key])).length;
}

/**
 * Returns the CRMUsers managed by `manager` (excluding self).
 */
export function getManagedTeamMembers(manager: CRMUser | null | undefined, allUsers: CRMUser[]): CRMUser[] {
  if (!manager) return [];
  if (manager.role === 'admin') {
    return allUsers.filter((u) => u.role !== 'admin');
  }
  if (manager.role !== 'manager') return [];
  const idSet = new Set(sanitizeManagedAgentIds(manager.managedAgentIds));
  return allUsers.filter((u) => u.id !== manager.id && idSet.has(u.id));
}

/**
 * Returns `[currentUser, ...managedTeamMembers]` when `permission` is granted (or omitted for general team scope),
 * otherwise `[currentUser]` for staff / unpermitted managers, or all active employees/users for admin.
 */
export function getScopedUsersForActor(
  actor: CRMUser,
  allUsers: CRMUser[],
  requiredPermission?: ManagerPermissionKey
): CRMUser[] {
  if (actor.role === 'admin') return allUsers;
  if (actor.role === 'manager' && (!requiredPermission || hasManagerPermission(actor, requiredPermission))) {
    const team = getManagedTeamMembers(actor, allUsers);
    const seen = new Set<string>([actor.id]);
    const list: CRMUser[] = [actor];
    for (const member of team) {
      if (!seen.has(member.id)) {
        seen.add(member.id);
        list.push(member);
      }
    }
    return list;
  }
  return [actor];
}

export function isSuperAdminUser(
  user?: Partial<Pick<CRMUser, 'id' | 'username' | 'role'>> | null
): boolean {
  if (!user || user.role !== 'admin') return false;
  const cleanUsername = String(user.username || '').trim().toLowerCase();
  return cleanUsername === 'admin' || user.id === 'admin-1';
}

export function isLeadAssignableUser(
  user?: Partial<Pick<CRMUser, 'role' | 'isActive' | 'leadsAssignEnabled'>> | null
): boolean {
  if (!user || user.isActive === false) return false;
  if (user.role === 'admin') return Boolean(user.leadsAssignEnabled);
  return true;
}

export function matchesScopedUser(
  scopedUsers: CRMUser[],
  targetId?: string | null,
  targetName?: string | null
): boolean {
  const idClean = String(targetId || '').trim();
  const nameClean = String(targetName || '').trim().toLowerCase();
  return scopedUsers.some(
    (u) =>
      (idClean && u.id === idClean) ||
      (nameClean && u.name.trim().toLowerCase() === nameClean)
  );
}

/**
 * Computes leads visible to `actor` respecting Admin / Manager `manageTeamLeads` / SiteVisit assignments.
 */
export function getVisibleLeadsForActor(
  actor: CRMUser,
  allUsers: CRMUser[],
  leads: Lead[],
  siteVisits: SiteVisit[]
): Lead[] {
  if (actor.role === 'admin') return leads;
  const leadScopeUsers = getScopedUsersForActor(actor, allUsers, 'manageTeamLeads');
  const visitScopeUsers = getScopedUsersForActor(actor, allUsers, 'manageTeamVisits');
  return leads.filter(
    (l) =>
      matchesScopedUser(leadScopeUsers, null, l.assignedAgent) ||
      siteVisits.some(
        (v) =>
          v.leadId === l.id &&
          v.status !== 'cancelled' &&
          matchesScopedUser(visitScopeUsers, v.assignedToId, v.assignedToName)
      )
  );
}

/**
 * Finds all active Managers whose assigned team contains the specified employee,
 * supporting overlapping / multiple Managers per employee.
 */
export function findManagersForEmployee(
  allUsers: CRMUser[],
  employeeId?: string | null,
  employeeName?: string | null,
  requiredPermission?: ManagerPermissionKey
): CRMUser[] {
  const idClean = String(employeeId || '').trim();
  const nameClean = String(employeeName || '').trim().toLowerCase();
  const matchedEmp = allUsers.find(
    (u) =>
      (idClean && u.id === idClean) ||
      (nameClean && u.name.trim().toLowerCase() === nameClean)
  );
  const resolvedEmpId = matchedEmp?.id || idClean;
  if (!resolvedEmpId) return [];

  return allUsers.filter((u) => {
    if (!u.isActive || u.role !== 'manager') return false;
    if (requiredPermission && !hasManagerPermission(u, requiredPermission)) return false;
    const teamIds = sanitizeManagedAgentIds(u.managedAgentIds);
    return teamIds.includes(resolvedEmpId);
  });
}

export function getRoleLabel(role: CRMUser['role']): string {
  if (role === 'admin') return 'Admin';
  if (role === 'manager') return 'Manager';
  return 'Employee';
}
