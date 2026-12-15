'use client';

import React, { useEffect, useRef, useState } from 'react';
import {
  Phone,
  PhoneIncoming,
  PhoneOutgoing,
  PhoneMissed,
  Clock,
  TrendingUp,
  Users,
  MapPin,
  Star,
  Zap,
  ChevronRight,
  ChevronDown,
  Check,
  Bell,
  RefreshCw,
  WifiOff,
  Calendar,
  AlertTriangle,
  History,
  Mic,
  Camera,
} from 'lucide-react';
import { INDUSTRY_UI } from '@/lib/tenantConfig';
import { CallLog, CRMUser, InvoiceRequest, Lead, PresenceStatus, SiteVisit, TelecallerStats } from '@/types/crm';
import { computeEmployeeReports } from '@/lib/employeeStats';
import {
  buildCalledPhone10Set,
  computeFollowUpItems,
  normalizePhone10,
  resolveLeadBucket,
  toIsoDate,
} from '@/lib/followUps';
import {
  computeRangeTargetDays,
  DATE_OPTIONS,
  DateRangeKey,
  filterCallsByDateRange,
  isIstDateInRange,
} from '@/lib/dateFilter';
import {
  BG_SYNC_BADGE,
  formatLastSeen,
  PRESENCE_BADGE,
  resolveEffectiveBgSync,
  resolveEffectivePresence,
} from '@/lib/presence';
import {
  getScopedUsersForActor,
  hasManagerPermission,
  matchesScopedUser,
} from '@/lib/permissions';
import TrustScoreBar from '@/components/TrustScoreBar';
import AdminRequestsBox from '@/components/AdminRequestsBox';
import AssignedVisitsPanel from '@/components/AssignedVisitsPanel';
import UserAvatar from '@/components/UserAvatar';

interface RunoDashboardProps {
  currentUser: CRMUser;
  users: CRMUser[];
  leads: Lead[];
  calls: CallLog[];
  dateRange: DateRangeKey;
  onChangeDateRange: (r: DateRangeKey) => void;
  customFrom: string;
  onChangeCustomFrom: (val: string) => void;
  customTo: string;
  onChangeCustomTo: (val: string) => void;
  isOnline: boolean;
  agentStatus: 'online' | 'calling' | 'idle' | 'offline';
  onCycleAgentStatus?: () => void;
  pendingSyncCount: number;
  onManualSync: () => void;
  onNavigate: (tab: string, subFilter?: string) => void;
  onCallLead?: (target: { name?: string; phone: string }) => void;
  onViewHistory?: (target: { name?: string; phone: string }) => void;
  invoiceRequests?: InvoiceRequest[];
  onUploadInvoice?: (requestId: string, file: File, markSent?: boolean) => Promise<void> | void;
  onMarkInvoiceSent?: (requestId: string) => Promise<void> | void;
  onArchiveInvoiceRequest?: (requestId: string) => Promise<void> | void;
  onRestoreInvoiceRequest?: (requestId: string) => Promise<void> | void;
  onArchiveAllSentInvoices?: () => Promise<void> | void;
  onDeleteInvoiceRequest?: (requestId: string) => Promise<void> | void;
  siteVisits?: SiteVisit[];
  onOpenUpdateVisit?: (visit: SiteVisit) => void;
  onOpenReassignVisit?: (visit: SiteVisit) => void;
  onOpenShopVisit?: () => void;
}

export default function RunoDashboard({
  currentUser,
  users,
  leads,
  calls,
  dateRange,
  onChangeDateRange,
  customFrom,
  onChangeCustomFrom,
  customTo,
  onChangeCustomTo,
  isOnline,
  agentStatus,
  onCycleAgentStatus,
  pendingSyncCount,
  onManualSync,
  onNavigate,
  onCallLead,
  onViewHistory,
  invoiceRequests = [],
  onUploadInvoice,
  onMarkInvoiceSent,
  onArchiveInvoiceRequest,
  onRestoreInvoiceRequest,
  onArchiveAllSentInvoices,
  onDeleteInvoiceRequest,
  siteVisits = [],
  onOpenUpdateVisit,
  onOpenReassignVisit,
  onOpenShopVisit,
}: RunoDashboardProps) {
  const [selectedAgent, setSelectedAgent] = useState<string>('all');
  const [followUpTab, setFollowUpTab] = useState<'all' | 'missed' | 'upcoming'>('all');
  const [isDateMenuOpen, setIsDateMenuOpen] = useState(false);
  const [isAgentMenuOpen, setIsAgentMenuOpen] = useState(false);
  const [nowMs, setNowMs] = useState<number>(0);
  const dateMenuRef = useRef<HTMLDivElement | null>(null);
  const agentMenuRef = useRef<HTMLDivElement | null>(null);
  const isAdmin = currentUser.role === 'admin';
  const canViewTeamDashboard = hasManagerPermission(currentUser, 'viewTeamDashboard');
  const canViewAnalytics = hasManagerPermission(currentUser, 'viewAnalyticsLeaderboard');
  const canManageTeamVisits = hasManagerPermission(currentUser, 'manageTeamVisits');
  const canManageInvoices = hasManagerPermission(currentUser, 'manageInvoices');
  const teamUsers = getScopedUsersForActor(currentUser, users, 'viewTeamDashboard');
  const visitTeamUsers = getScopedUsersForActor(currentUser, users, 'manageTeamVisits');

  useEffect(() => {
    setNowMs(Date.now());
    const id = setInterval(() => setNowMs(Date.now()), 30000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (dateMenuRef.current && !dateMenuRef.current.contains(e.target as Node)) {
        setIsDateMenuOpen(false);
      }
      if (agentMenuRef.current && !agentMenuRef.current.contains(e.target as Node)) {
        setIsAgentMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const activeDateOptionLabel =
    DATE_OPTIONS.find((o) => o.id === dateRange)?.label ?? 'Today';

  const targetDays = computeRangeTargetDays(dateRange, customFrom, customTo, new Date(nowMs));

  // All calls in the selected date range (for Team Employee-Wise breakdown)
  const allRangeCalls = filterCallsByDateRange(calls, dateRange, customFrom, customTo);
  const employeeReports = computeEmployeeReports(
    isAdmin ? users : teamUsers,
    allRangeCalls,
    leads,
    targetDays,
    false
  );

  // Scope leads & calls when Admin or permitted Manager filters by a specific agent
  const scopedLeads =
    canViewTeamDashboard && selectedAgent !== 'all'
      ? leads.filter((l) => l.assignedAgent.toLowerCase() === selectedAgent.toLowerCase())
      : leads;
  const scopedCalls =
    canViewTeamDashboard && selectedAgent !== 'all'
      ? calls.filter((c) => c.agentName.toLowerCase() === selectedAgent.toLowerCase())
      : calls;

  // Filter calls by the active date range so Dashboard & Call Logs match 1:1
  const rangeCalls = filterCallsByDateRange(scopedCalls, dateRange, customFrom, customTo);

  const rangeConnectedCalls = rangeCalls.filter(
    (c) =>
      c.callType !== 'missed' &&
      c.durationSeconds > 0 &&
      c.disposition !== 'rnr' &&
      c.disposition !== 'busy'
  ).length;
  const rangeTotalDuration = rangeCalls.reduce((s, c) => s + (c.durationSeconds || 0), 0);

  // Scope assigned site visits by logged-in employee, permitted Manager team, or Admin filter
  const scopedAssignedVisits = siteVisits.filter((v) => {
    if (v.status === 'cancelled') return false;
    if (isAdmin) {
      if (selectedAgent !== 'all') {
        return v.assignedToName.trim().toLowerCase() === selectedAgent.toLowerCase();
      }
      return true;
    }
    if (canManageTeamVisits) {
      if (canViewTeamDashboard && selectedAgent !== 'all') {
        return v.assignedToName.trim().toLowerCase() === selectedAgent.toLowerCase();
      }
      return (
        matchesScopedUser(visitTeamUsers, v.assignedToId, v.assignedToName) ||
        matchesScopedUser(visitTeamUsers, v.assignedById, v.assignedByName)
      );
    }
    return (
      v.assignedToId === currentUser.id ||
      v.assignedToName.trim().toLowerCase() === currentUser.name.trim().toLowerCase()
    );
  });

  const rangeAssignedVisits = scopedAssignedVisits.filter((v) =>
    isIstDateInRange(v.visitDate, dateRange, customFrom, customTo)
  );
  const pendingAssignedVisitsCount = scopedAssignedVisits.filter(
    (v) => v.status === 'scheduled' || v.status === 'rescheduled'
  ).length;
  const completedVisitsInRangeCount = rangeAssignedVisits.filter(
    (v) => v.status === 'completed'
  ).length;

  // Deduplicate visit-outcome calls that already have an assigned SiteVisit record
  const visitLeadIds = new Set(rangeAssignedVisits.map((v) => v.leadId));
  const visitPhones = new Set(
    rangeAssignedVisits.map((v) => normalizePhone10(v.customerPhone)).filter(Boolean)
  );
  const unlinkedVisitCalls = rangeCalls.filter((c) => {
    if (c.disposition !== 'site_visit_scheduled') return false;
    if (c.leadId && visitLeadIds.has(c.leadId)) return false;
    const p10 = normalizePhone10(c.callerNumber);
    if (p10 && visitPhones.has(p10)) return false;
    return true;
  }).length;

  const rangeVisitsTotal = rangeAssignedVisits.length + unlinkedVisitCalls;
  const rangePaid = rangeCalls.filter((c) => c.disposition === 'closed_won').length;

  // Match logged-in employee's stats (or Admin / Manager team aggregate / selected agent)
  const targetAgentName =
    canViewTeamDashboard && selectedAgent !== 'all' ? selectedAgent : currentUser.name;
  const matchedUser = users.find(
    (u) => u.name.toLowerCase() === targetAgentName.toLowerCase()
  );

  const activeEmployees = isAdmin
    ? users.filter((u) => u.isActive && u.role !== 'admin')
    : teamUsers.filter((u) => u.isActive && u.id !== currentUser.id);
  const dailyTarget =
    canViewTeamDashboard && selectedAgent === 'all'
      ? Math.max(
        100,
        (activeEmployees.length > 0 ? activeEmployees : [currentUser]).reduce(
          (s, t) => s + (t.targetCalls || 100),
          0
        )
      )
      : matchedUser?.targetCalls ?? currentUser.targetCalls ?? 100;

  const baseName =
    canViewTeamDashboard && selectedAgent === 'all'
      ? `${currentUser.name} (Team Total)`
      : targetAgentName;
  const baseAvatar = matchedUser?.avatar ?? currentUser.avatar;

  const me: TelecallerStats = {
    id: currentUser.id,
    name: baseName,
    avatar: baseAvatar,
    status: 'online',
    todayCalls: rangeCalls.length,
    targetCalls: dailyTarget * targetDays,
    totalDurationSeconds: rangeTotalDuration,
    connectedCalls: rangeConnectedCalls,
    siteVisitsScheduled: rangeVisitsTotal,
    dealsClosed: rangePaid,
  };

  const isSingleDay = dateRange === 'today' || dateRange === 'yesterday';
  const connectRatePct =
    me.todayCalls > 0 ? Math.round((me.connectedCalls / me.todayCalls) * 100) : 0;
  const progressPct = isSingleDay
    ? me.targetCalls > 0
      ? Math.min(100, Math.round((me.todayCalls / me.targetCalls) * 100))
      : 0
    : connectRatePct;
  const notConnectedCalls = Math.max(0, me.todayCalls - me.connectedCalls);
  const remainingTarget = Math.max(0, me.targetCalls - me.todayCalls);

  // Circumference of the circular progress ring (r=42)
  const radius = 42;
  const circ = 2 * Math.PI * radius;
  const offset = circ - (progressPct / 100) * circ;

  const renderBgSyncBadge = (empUser?: CRMUser) => {
    const syncState = resolveEffectiveBgSync(empUser, nowMs);
    if (syncState === 'unknown') return null;
    const meta = BG_SYNC_BADGE[syncState];
    return (
      <span
        title={meta.tooltip}
        className={`inline-flex items-center gap-1 text-[9px] font-bold px-1.5 py-0.5 rounded-full border ${meta.badgeClass}`}
      >
        <span className={`w-1.5 h-1.5 rounded-full ${meta.dotClass}`} />
        {meta.label}
      </span>
    );
  };

  // Derive Today's & Overdue Follow-ups dynamically by comparing schedule time against synced calls
  const todayStr = toIsoDate(new Date(nowMs));
  const allFollowUpItems = computeFollowUpItems(scopedLeads, scopedCalls, nowMs);
  // Only show actionable follow-ups (Missed + Today's Upcoming) in Dashboard work queue
  const todayFollowUps = allFollowUpItems.filter(
    (f) => f.status === 'overdue' || (f.status === 'upcoming' && f.date === todayStr)
  );
  const overdueFollowUps = todayFollowUps.filter((f) => f.status === 'overdue');
  const upcomingFollowUps = todayFollowUps.filter((f) => f.status !== 'overdue');
  const filteredDesktopFollowUps =
    followUpTab === 'missed'
      ? overdueFollowUps
      : followUpTab === 'upcoming'
        ? upcomingFollowUps
        : todayFollowUps;

  const calledPhone10Set = buildCalledPhone10Set(calls);
  const freshCount = scopedLeads.filter(
    (l) => resolveLeadBucket(l, calls, calledPhone10Set) === 'fresh'
  ).length;

  const buckets = [
    { key: 'fresh', label: 'Fresh', count: freshCount, color: 'bg-blue-600', text: 'text-blue-700', bg: 'bg-blue-50 border-blue-200' },
    { key: 'followup', label: 'Follow-up Today', count: scopedLeads.filter((l) => l.disposition === 'follow_up').length, color: 'bg-[#0B1B3D]', text: 'text-[#0B1B3D]', bg: 'bg-slate-100/80 border-slate-300' },
    { key: 'rnr_busy', label: 'RNR / Busy', count: scopedLeads.filter((l) => l.disposition === 'rnr' || l.disposition === 'busy').length, color: 'bg-amber-500', text: 'text-amber-700', bg: 'bg-amber-50 border-amber-200' },
    { key: 'hot', label: 'Interested', count: scopedLeads.filter((l) => l.disposition === 'interested_hot').length, color: 'bg-emerald-500', text: 'text-emerald-700', bg: 'bg-emerald-50 border-emerald-200' },
    { key: 'site', label: INDUSTRY_UI.visitPlural, count: scopedLeads.filter((l) => l.disposition === 'site_visit_scheduled').length, color: 'bg-violet-500', text: 'text-violet-700', bg: 'bg-violet-50 border-violet-200' },
    { key: 'closed', label: 'Paid', count: scopedLeads.filter((l) => l.disposition === 'closed_won').length, color: 'bg-emerald-700', text: 'text-emerald-800', bg: 'bg-emerald-100/70 border-emerald-300' },
  ];

  const rnrBusyCount = scopedLeads.filter((l) => l.disposition === 'rnr' || l.disposition === 'busy').length;
  const followUpCount = scopedLeads.filter((l) => l.disposition === 'follow_up').length;
  const remainingTargetBucket =
    freshCount > 0 ? 'fresh' : rnrBusyCount > 0 ? 'rnr_busy' : followUpCount > 0 ? 'followup' : 'fresh';

  const avgTalkSecs =
    me.connectedCalls > 0 ? Math.round(me.totalDurationSeconds / me.connectedCalls) : 0;
  const avgTalkFmt =
    avgTalkSecs >= 60 ? `${Math.floor(avgTalkSecs / 60)}m ${avgTalkSecs % 60}s` : `${avgTalkSecs}s`;
  const notConnectedPct =
    me.todayCalls > 0 ? Math.round((notConnectedCalls / me.todayCalls) * 100) : 0;
  const assessmentPct =
    me.connectedCalls > 0
      ? Math.min(100, Math.round((me.siteVisitsScheduled / me.connectedCalls) * 100))
      : 0;

  const unifiedCardStyle =
    'from-white to-slate-50/40 border-slate-200/90 hover:border-blue-300';
  const unifiedIconBg = 'bg-slate-100 text-[#0B1B3D] border border-slate-200/80';
  const unifiedPillStyle = 'bg-slate-100/80 text-slate-600 border-slate-200/80';
  const unifiedBarColor = 'bg-[#0B1B3D]';

  const statCards = [
    {
      label: 'Total Calls',
      value: me.todayCalls,
      icon: <Phone className="w-4 h-4" />,
      iconBg: unifiedIconBg,
      deskIconBg: 'bg-blue-50 text-blue-700 border border-blue-200/80',
      deskPillStyle: 'bg-blue-50 text-blue-700 border-blue-200/80',
      deskBarColor: 'bg-blue-600',
      cardStyle: unifiedCardStyle,
      pill: `${Math.min(100, Math.round((me.todayCalls / Math.max(1, me.targetCalls)) * 100))}% goal`,
      pillStyle: unifiedPillStyle,
      barColor: unifiedBarColor,
      barPct: Math.min(100, Math.round((me.todayCalls / Math.max(1, me.targetCalls)) * 100)),
      sub: `Target: ${me.targetCalls} calls`,
      onClick: () => onNavigate('calls', 'all'),
    },
    {
      label: 'Connected',
      value: me.connectedCalls,
      icon: <PhoneIncoming className="w-4 h-4" />,
      iconBg: unifiedIconBg,
      deskIconBg: 'bg-emerald-50 text-emerald-700 border border-emerald-200/80',
      deskPillStyle: 'bg-emerald-50 text-emerald-700 border-emerald-200/80',
      deskBarColor: 'bg-emerald-500',
      cardStyle: unifiedCardStyle,
      pill: `${connectRatePct}% rate`,
      pillStyle: unifiedPillStyle,
      barColor: unifiedBarColor,
      barPct: connectRatePct,
      sub: `${me.connectedCalls} answered calls`,
      onClick: () => onNavigate('calls', 'connected'),
    },
    {
      label: 'Not Connected',
      value: notConnectedCalls,
      icon: <PhoneMissed className="w-4 h-4" />,
      iconBg: unifiedIconBg,
      deskIconBg: 'bg-rose-50 text-rose-700 border border-rose-200/80',
      deskPillStyle: 'bg-rose-50 text-rose-700 border-rose-200/80',
      deskBarColor: 'bg-rose-500',
      cardStyle: unifiedCardStyle,
      pill: `${notConnectedPct}% missed`,
      pillStyle: unifiedPillStyle,
      barColor: unifiedBarColor,
      barPct: notConnectedPct,
      sub: 'RNR / Busy / Missed',
      onClick: () => onNavigate('calls', 'not_connected'),
    },
    {
      label: 'Remaining Target',
      value: remainingTarget,
      icon: <PhoneOutgoing className="w-4 h-4" />,
      iconBg: unifiedIconBg,
      deskIconBg: 'bg-blue-50 text-blue-700 border border-blue-200/80',
      deskPillStyle: 'bg-blue-50 text-blue-700 border-blue-200/80',
      deskBarColor: 'bg-blue-500',
      cardStyle: unifiedCardStyle,
      pill: remainingTarget === 0 ? 'Done' : 'To dial',
      pillStyle: unifiedPillStyle,
      barColor: unifiedBarColor,
      barPct: Math.min(100, Math.round((remainingTarget / Math.max(1, me.targetCalls)) * 100)),
      sub: `Left for ${me.targetCalls} goal`,
      onClick: () => onNavigate('leads', remainingTargetBucket),
    },
    {
      label: 'Talk Time',
      value:
        me.totalDurationSeconds >= 3600
          ? `${Math.floor(me.totalDurationSeconds / 3600)}h ${Math.floor((me.totalDurationSeconds % 3600) / 60)}m`
          : `${Math.floor(me.totalDurationSeconds / 60)}m ${me.totalDurationSeconds % 60}s`,
      icon: <Clock className="w-4 h-4" />,
      iconBg: unifiedIconBg,
      deskIconBg: 'bg-amber-50 text-amber-700 border border-amber-200/80',
      deskPillStyle: 'bg-amber-50 text-amber-700 border-amber-200/80',
      deskBarColor: 'bg-amber-500',
      cardStyle: unifiedCardStyle,
      pill: `Avg ${avgTalkFmt}`,
      pillStyle: unifiedPillStyle,
      barColor: unifiedBarColor,
      barPct: me.totalDurationSeconds > 0 ? Math.min(100, Math.max(12, Math.round((me.totalDurationSeconds / 3600) * 100))) : 0,
      sub: activeDateOptionLabel,
      onClick: () => onNavigate('calls', 'connected'),
    },
    {
      label: INDUSTRY_UI.visitPlural,
      value: me.siteVisitsScheduled,
      icon: <MapPin className="w-4 h-4" />,
      iconBg: unifiedIconBg,
      deskIconBg: 'bg-violet-50 text-violet-700 border border-violet-200/80',
      deskPillStyle: 'bg-violet-50 text-violet-700 border-violet-200/80',
      deskBarColor: 'bg-violet-600',
      cardStyle: unifiedCardStyle,
      pill:
        pendingAssignedVisitsCount > 0
          ? `${pendingAssignedVisitsCount} pending`
          : `${me.dealsClosed} paid`,
      pillStyle: unifiedPillStyle,
      barColor: unifiedBarColor,
      barPct:
        pendingAssignedVisitsCount > 0
          ? Math.min(100, Math.max(15, Math.round((completedVisitsInRangeCount / Math.max(1, rangeAssignedVisits.length + pendingAssignedVisitsCount)) * 100)))
          : assessmentPct,
      sub:
        completedVisitsInRangeCount > 0
          ? `${completedVisitsInRangeCount} completed · ${activeDateOptionLabel}`
          : `Scheduled ${INDUSTRY_UI.visitPlural}`,
      onClick: () => onNavigate('leads', 'site_visit'),
    },
  ];

  const totalLeadsInScope = Math.max(1, scopedLeads.length);
  const recentDesktopCalls = rangeCalls.slice(0, 6);
  const showDesktopVisits = Boolean(onOpenUpdateVisit && siteVisits.length > 0);
  const showDesktopBothBottom = showDesktopVisits && canManageInvoices;

  const statusDot: Record<PresenceStatus, string> = {
    calling: 'bg-blue-400 animate-pulse',
    online: 'bg-emerald-400',
    idle: 'bg-amber-400',
    offline: 'bg-slate-400',
  };

  const isViewingOtherAgent =
    canViewTeamDashboard &&
    selectedAgent !== 'all' &&
    selectedAgent.toLowerCase() !== currentUser.name.toLowerCase();

  const targetPresenceUser = isViewingOtherAgent ? matchedUser : currentUser;
  const liveStatus: PresenceStatus = isViewingOtherAgent
    ? resolveEffectivePresence(targetPresenceUser, nowMs)
    : isOnline
      ? agentStatus
      : 'offline';
  const targetLastSeenText = isViewingOtherAgent && nowMs > 0
    ? formatLastSeen(targetPresenceUser?.lastSeenAt, nowMs)
    : undefined;

  const hour = nowMs > 0 ? new Date(nowMs).getHours() : 12;
  const greeting =
    hour < 12 ? 'Good Morning' : hour < 17 ? 'Good Afternoon' : 'Good Evening';

  return (
    <div className="w-full max-w-md sm:max-w-2xl lg:max-w-7xl mx-auto space-y-4 pb-6">
      {/* ── Compact Single-Row Filter Box ── */}
      <div className="bg-white rounded-2xl border border-slate-200/90 shadow-xs px-3.5 py-2.5 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-600 min-w-0">
            <Calendar className="w-4 h-4 text-blue-600 shrink-0" />
            <span className="truncate">
              {dateRange === 'custom'
                ? (() => {
                  const fmt = (iso: string) => {
                    const [y, m, d] = iso.split('-').map(Number);
                    return new Date(y, (m || 1) - 1, d || 1).toLocaleDateString('en-IN', {
                      day: '2-digit',
                      month: 'short',
                      year: 'numeric',
                    });
                  };
                  return `${fmt(customFrom)} – ${fmt(customTo)}`;
                })()
                : dateRange === 'today'
                  ? nowMs > 0
                    ? new Date(nowMs).toLocaleDateString('en-IN', {
                      day: '2-digit',
                      month: 'short',
                      year: 'numeric',
                    })
                    : 'Today'
                  : dateRange === 'yesterday'
                    ? (() => {
                      if (nowMs <= 0) return 'Yesterday';
                      const d = new Date(nowMs);
                      d.setDate(d.getDate() - 1);
                      return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
                    })()
                    : dateRange === 'week'
                      ? 'Last 7 Days'
                      : dateRange === 'month'
                        ? 'Last 30 Days'
                        : dateRange === 'last_month'
                          ? (() => {
                            if (nowMs <= 0) return 'Last Month';
                            const d = new Date(nowMs);
                            d.setMonth(d.getMonth() - 1);
                            return d.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
                          })()
                          : 'All Time'}
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {canViewTeamDashboard && (
              <div className="relative" ref={agentMenuRef}>
                {(() => {
                  const selectedUser =
                    selectedAgent === 'all'
                      ? null
                      : users.find((u) => u.name.toLowerCase() === selectedAgent.toLowerCase());
                  const selectedPresence = selectedUser
                    ? selectedUser.id === currentUser.id
                      ? isOnline
                        ? agentStatus
                        : 'offline'
                      : resolveEffectivePresence(selectedUser, nowMs)
                    : null;
                  const selectedBadge = selectedPresence ? PRESENCE_BADGE[selectedPresence] : null;
                  return (
                    <button
                      type="button"
                      onClick={() => {
                        setIsDateMenuOpen(false);
                        setIsAgentMenuOpen((o) => !o);
                      }}
                      className={`flex items-center gap-2 rounded-xl px-3 py-1.5 text-xs font-bold border transition-all cursor-pointer max-w-[155px] sm:max-w-[210px] ${selectedAgent === 'all'
                          ? 'bg-slate-100/90 hover:bg-slate-200/80 border-slate-200/90 text-slate-800'
                          : 'bg-blue-50 hover:bg-blue-100/80 border-blue-200 text-blue-900 shadow-2xs'
                        }`}
                    >
                      {selectedUser ? (
                        <span className="relative shrink-0">
                          <UserAvatar
                            name={selectedUser.name}
                            avatar={selectedUser.avatar}
                            photoUrl={selectedUser.photoUrl}
                            sizeClass="w-5 h-5 text-[9px]"
                          />
                          {selectedBadge && (
                            <span
                              className={`absolute -bottom-0.5 -right-0.5 w-2 h-2 rounded-full border border-white ${selectedBadge.dotClass}`}
                            />
                          )}
                        </span>
                      ) : (
                        <span className="w-5 h-5 rounded-lg bg-[#0B1B3D] text-white flex items-center justify-center shrink-0">
                          <Users className="w-3 h-3" />
                        </span>
                      )}
                      <span className="truncate">
                        {selectedAgent === 'all' ? 'All Agents' : selectedAgent}
                      </span>
                      {selectedAgent === 'all' && (
                        <span className="hidden sm:inline-flex items-center justify-center px-1.5 py-0.5 rounded-md bg-white text-slate-600 border border-slate-200/80 text-[10px] font-extrabold tabular-nums leading-none">
                          {employeeReports.length}
                        </span>
                      )}
                      <ChevronDown
                        className={`w-3.5 h-3.5 text-slate-500 shrink-0 transition-transform ${isAgentMenuOpen ? 'rotate-180' : ''
                          }`}
                      />
                    </button>
                  );
                })()}

                {isAgentMenuOpen && (
                  <div className="absolute right-0 mt-2 w-64 sm:w-72 bg-white rounded-2xl border border-slate-200 shadow-2xl p-1.5 z-50 max-h-80 overflow-y-auto">
                    <div className="px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                      Filter by Staff Member
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedAgent('all');
                        setIsAgentMenuOpen(false);
                      }}
                      className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl text-xs font-semibold transition-colors cursor-pointer ${selectedAgent === 'all'
                          ? 'bg-blue-50 text-blue-700 font-bold'
                          : 'text-slate-700 hover:bg-slate-50'
                        }`}
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <span className="w-6 h-6 rounded-full bg-[#0B1B3D] text-white flex items-center justify-center shrink-0">
                          <Users className="w-3 h-3" />
                        </span>
                        <span className="truncate">All Agents (Team Total)</span>
                      </span>
                      <span className="flex items-center gap-1.5 shrink-0">
                        <span className="text-[10px] font-bold text-slate-500 tabular-nums">
                          {allRangeCalls.length} calls
                        </span>
                        {selectedAgent === 'all' && <Check className="w-3.5 h-3.5 text-blue-600 shrink-0" />}
                      </span>
                    </button>

                    {employeeReports.map((emp) => {
                      const active = selectedAgent === emp.name;
                      const empUser = users.find(
                        (u) => u.id === emp.id || u.name.toLowerCase() === emp.name.toLowerCase()
                      );
                      const empPresence =
                        empUser?.id === currentUser.id
                          ? isOnline
                            ? agentStatus
                            : 'offline'
                          : resolveEffectivePresence(empUser, nowMs);
                      const empBadge = PRESENCE_BADGE[empPresence];
                      return (
                        <button
                          key={emp.id}
                          type="button"
                          onClick={() => {
                            setSelectedAgent(emp.name);
                            setIsAgentMenuOpen(false);
                          }}
                          className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl text-xs font-semibold transition-colors cursor-pointer ${active
                              ? 'bg-blue-50 text-blue-700 font-bold'
                              : 'text-slate-700 hover:bg-slate-50'
                            }`}
                        >
                          <span className="flex items-center gap-2 min-w-0">
                            <span className="relative shrink-0">
                              <UserAvatar
                                name={emp.name}
                                avatar={emp.avatar}
                                photoUrl={empUser?.photoUrl || emp.photoUrl}
                                sizeClass="w-6 h-6 text-[10px]"
                                fallbackClass={
                                  active
                                    ? 'bg-blue-600 text-white'
                                    : 'bg-slate-200 text-slate-700'
                                }
                              />
                              <span
                                className={`absolute -bottom-0.5 -right-0.5 w-2 h-2 rounded-full border border-white ${empBadge.dotClass}`}
                              />
                            </span>
                            <span className="truncate">{emp.name}</span>
                          </span>
                          <span className="flex items-center gap-1.5 shrink-0">
                            <span className={`text-[10px] font-bold ${empBadge.textClass}`}>
                              {empBadge.label}
                            </span>
                            <span className="text-[10px] font-bold text-slate-400 tabular-nums">
                              · {emp.totalCalls}
                            </span>
                            {active && <Check className="w-3.5 h-3.5 text-blue-600 shrink-0" />}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {/* Desktop: Inline Pill Buttons (no dropdown) */}
            <div className="hidden md:flex items-center gap-1 bg-slate-100/90 p-1 rounded-xl">
              {DATE_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => onChangeDateRange(opt.id)}
                  className={`px-2.5 py-1 rounded-lg text-xs font-bold whitespace-nowrap transition-all cursor-pointer ${dateRange === opt.id
                    ? 'bg-[#0B1B3D] text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                    }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {/* Mobile: Custom Styled Date Dropdown */}
            <div className="relative md:hidden" ref={dateMenuRef}>
              <button
                type="button"
                onClick={() => {
                  setIsAgentMenuOpen(false);
                  setIsDateMenuOpen((o) => !o);
                }}
                className="flex items-center gap-1.5 bg-[#0B1B3D] hover:bg-[#163168] text-white rounded-xl px-3 py-1.5 text-xs font-bold shadow-xs transition-all cursor-pointer"
              >
                <span>{activeDateOptionLabel}</span>
                <ChevronDown
                  className={`w-3.5 h-3.5 text-blue-300 transition-transform ${isDateMenuOpen ? 'rotate-180' : ''
                    }`}
                />
              </button>

              {isDateMenuOpen && (
                <div className="absolute right-0 mt-2 w-44 bg-white rounded-2xl border border-slate-200 shadow-xl p-1.5 z-50">
                  <div className="px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    Select Period
                  </div>
                  {DATE_OPTIONS.map((opt) => {
                    const active = dateRange === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => {
                          onChangeDateRange(opt.id);
                          setIsDateMenuOpen(false);
                        }}
                        className={`w-full flex items-center justify-between px-2.5 py-2 rounded-xl text-xs font-semibold transition-colors cursor-pointer ${active
                          ? 'bg-blue-50 text-blue-700 font-bold'
                          : 'text-slate-700 hover:bg-slate-50'
                          }`}
                      >
                        <span>{opt.label}</span>
                        {active && <Check className="w-3.5 h-3.5 text-blue-600" />}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Custom Date Range Pickers */}
        {dateRange === 'custom' && (
          <div className="pt-2 border-t border-slate-100 flex items-center gap-2.5 flex-wrap">
            <div className="flex items-center gap-1.5 text-xs">
              <span className="font-bold text-slate-500">From</span>
              <input
                type="date"
                value={customFrom}
                onChange={(e) => onChangeCustomFrom(e.target.value)}
                className="border border-slate-200 rounded-xl px-2.5 py-1.5 text-xs font-semibold text-slate-800 bg-slate-50 outline-none focus:border-blue-400"
              />
            </div>
            <div className="flex items-center gap-1.5 text-xs">
              <span className="font-bold text-slate-500">To</span>
              <input
                type="date"
                value={customTo}
                onChange={(e) => onChangeCustomTo(e.target.value)}
                className="border border-slate-200 rounded-xl px-2.5 py-1.5 text-xs font-semibold text-slate-800 bg-slate-50 outline-none focus:border-blue-400"
              />
            </div>
            <span className="text-[11px] font-bold text-blue-600 bg-blue-50 border border-blue-200 px-2.5 py-1 rounded-xl ml-auto">
              {targetDays} day{targetDays === 1 ? '' : 's'}
            </span>
          </div>
        )}
      </div>

      {/* ── Mobile & Tablet Dashboard View (Unchanged) ── */}
      <div className="space-y-4 lg:hidden">
        {/* ── Top Row: Hero Card + 6 Compact Stat Cards ── */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5 items-stretch">
          {/* ── Hero Card: Progress Ring ── */}
          <div className="lg:col-span-5 bg-[#0B1B3D] rounded-2xl p-4 text-white relative overflow-hidden flex flex-col justify-between">
            {/* Background decoration */}
            <div className="absolute -top-10 -right-10 w-36 h-36 bg-blue-600/10 rounded-full" />
            <div className="absolute -bottom-6 -left-6 w-20 h-20 bg-blue-600/10 rounded-full" />

            {/* Header row */}
            <div className="flex items-center justify-between mb-2.5 relative z-10">
              <div>
                <p className="text-blue-300 text-[11px] font-semibold tracking-wide">{greeting}</p>
                <p className="text-white font-bold text-sm mt-0.5">{me.name}</p>
                {targetLastSeenText && (
                  <p className="text-[10px] text-blue-200/80 mt-0.5">{targetLastSeenText}</p>
                )}
              </div>
              <div className="flex items-center gap-1.5">
                <div
                  title={
                    isViewingOtherAgent
                      ? `${me.name}: ${PRESENCE_BADGE[liveStatus].label} (${targetLastSeenText})`
                      : `${PRESENCE_BADGE[liveStatus].label} · Automatic live status`
                  }
                  className="flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-white/10 border border-white/10"
                >
                  <span className={`w-2 h-2 rounded-full ${statusDot[liveStatus]} inline-block`} />
                  <span className="text-[11px] text-blue-100 font-semibold">
                    {PRESENCE_BADGE[liveStatus].label}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={onManualSync}
                  title={
                    !isOnline
                      ? `Offline · ${pendingSyncCount} pending`
                      : pendingSyncCount > 0
                        ? `Sync ${pendingSyncCount} pending item(s)`
                        : 'All synced · Tap to refresh sync'
                  }
                  className={`p-1.5 rounded-xl transition-colors cursor-pointer ${!isOnline
                    ? 'bg-rose-500/30 text-rose-200'
                    : pendingSyncCount > 0
                      ? 'bg-amber-500/30 text-amber-200'
                      : 'bg-blue-800/40 text-blue-300 hover:bg-blue-700/50'
                    }`}
                >
                  {!isOnline ? (
                    <WifiOff className="w-3.5 h-3.5" />
                  ) : pendingSyncCount > 0 ? (
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Bell className="w-3.5 h-3.5" />
                  )}
                </button>
              </div>
            </div>

            {/* Ring + Stats Row */}
            <div className="flex items-center justify-between gap-3 relative z-10">
              {/* Circular Progress Ring */}
              <div className="relative shrink-0">
                <svg className="w-[92px] h-[92px]" viewBox="0 0 110 110">
                  {/* Background track */}
                  <circle
                    cx="55" cy="55" r={radius}
                    fill="none"
                    stroke="rgba(255,255,255,0.1)"
                    strokeWidth="8"
                  />
                  {/* Progress arc */}
                  <circle
                    cx="55" cy="55" r={radius}
                    fill="none"
                    stroke="#3B82F6"
                    strokeWidth="8"
                    strokeLinecap="round"
                    strokeDasharray={circ}
                    strokeDashoffset={offset}
                    transform="rotate(-90 55 55)"
                    style={{ transition: 'stroke-dashoffset 0.5s ease' }}
                  />
                </svg>
                {/* Center text */}
                <div className="absolute inset-0 flex flex-col items-center justify-center">
                  <span className="text-xl font-extrabold tabular-nums text-white">{me.todayCalls}</span>
                  <span className="text-[10px] text-blue-300 font-semibold">
                    {isSingleDay ? `/ ${me.targetCalls}` : `${connectRatePct}% conn`}
                  </span>
                </div>
              </div>

              {/* Quick stats */}
              <div className="flex-1 grid grid-cols-2 gap-1.5">
                <div className="bg-white/10 rounded-xl p-2 text-center">
                  <div className="text-base font-extrabold tabular-nums leading-tight">{me.connectedCalls}</div>
                  <div className="text-[10px] text-blue-300 font-semibold">Connected</div>
                </div>
                <div className="bg-white/10 rounded-xl p-2 text-center">
                  <div className="text-base font-extrabold tabular-nums leading-tight">{me.siteVisitsScheduled}</div>
                  <div className="text-[10px] text-blue-300 font-semibold">{INDUSTRY_UI.visitPlural}</div>
                </div>
                <div className="bg-white/10 rounded-xl p-2 text-center">
                  <div className="text-base font-extrabold tabular-nums leading-tight">{me.dealsClosed}</div>
                  <div className="text-[10px] text-blue-300 font-semibold">Paid</div>
                </div>
                <div className="bg-white/10 rounded-xl p-2 text-center">
                  <div className="text-base font-extrabold tabular-nums leading-tight">{progressPct}%</div>
                  <div className="text-[10px] text-blue-300 font-semibold">
                    {isSingleDay ? 'Target' : 'Connect'}
                  </div>
                </div>
              </div>
            </div>

            {/* Progress bar */}
            <div className="mt-2.5 relative z-10">
              <div className="flex items-center justify-between text-[11px] mb-1">
                <span className="text-blue-300 font-medium">
                  {isSingleDay ? 'Daily Progress' : 'Connect Rate'}
                </span>
                <span className="text-white font-bold">
                  {isSingleDay
                    ? `${me.todayCalls}/${me.targetCalls} calls`
                    : `${me.connectedCalls}/${me.todayCalls} connected`}
                </span>
              </div>
              <div className="w-full bg-white/10 rounded-full h-1.5">
                <div
                  className="bg-gradient-to-r from-blue-400 to-blue-500 h-1.5 rounded-full transition-all"
                  style={{ width: `${progressPct}%` }}
                />
              </div>
            </div>

            {/* Start Calling + Field Live Map / Shop Selfie CTA */}
            <div className="mt-2.5 flex items-center gap-2 relative z-10 flex-wrap">
              <button
                onClick={() => onNavigate('leads')}
                className="flex-1 min-w-[120px] bg-blue-500 hover:bg-blue-400 active:bg-blue-600 text-white font-bold py-2.5 px-3 rounded-xl text-xs sm:text-sm flex items-center justify-center gap-1.5 transition-all shadow-lg cursor-pointer"
              >
                <Zap className="w-3.5 h-3.5" />
                Start Calling
              </button>
              {currentUser.role === 'admin' && (
                <button
                  type="button"
                  onClick={() => onNavigate('field')}
                  className="bg-emerald-500 hover:bg-emerald-400 active:bg-emerald-600 text-white font-bold py-2.5 px-3 rounded-xl text-xs flex items-center justify-center gap-1.5 transition-all shadow-lg cursor-pointer shrink-0"
                  title="Open Live Field Map & Verified Shop Selfies"
                >
                  <MapPin className="w-3.5 h-3.5" />
                  <span>Field Map</span>
                </button>
              )}
              {onOpenShopVisit && (
                <button
                  type="button"
                  onClick={onOpenShopVisit}
                  className="bg-violet-500 hover:bg-violet-400 active:bg-violet-600 text-white font-bold py-2.5 px-3 rounded-xl text-xs flex items-center justify-center gap-1.5 transition-all shadow-lg cursor-pointer shrink-0"
                  title="Log live camera shop / restaurant visit"
                >
                  <Camera className="w-3.5 h-3.5" />
                  <span>Shop Visit</span>
                </button>
              )}
            </div>
          </div>

          {/* ── 6 Stat Cards (Compact Bento Grid) ── */}
          <div className="lg:col-span-7 grid grid-cols-2 sm:grid-cols-3 gap-2 sm:gap-2.5 auto-rows-fr">
            {statCards.map((card) => (
              <button
                key={card.label}
                type="button"
                onClick={card.onClick}
                className={`h-full bg-gradient-to-br ${card.cardStyle} rounded-xl border shadow-2xs hover:shadow-md hover:-translate-y-0.5 active:scale-[0.98] p-2.5 sm:p-3 flex flex-col justify-between gap-2 text-left transition-all cursor-pointer group relative overflow-hidden`}
              >
                {/* Top: Icon Badge + Trend Pill */}
                <div className="flex items-center justify-between gap-1.5 w-full">
                  <div className={`w-6 h-6 sm:w-7 sm:h-7 rounded-lg ${card.iconBg} flex items-center justify-center shrink-0 transition-transform group-hover:scale-105 [&>svg]:w-3.5 [&>svg]:h-3.5`}>
                    {card.icon}
                  </div>
                  <span className={`text-[9px] sm:text-[10px] font-bold px-1.5 py-0.5 rounded-full border whitespace-nowrap ${card.pillStyle}`}>
                    {card.pill}
                  </span>
                </div>

                {/* Middle: Label + Value */}
                <div>
                  <div className="text-[10px] font-bold text-slate-500 uppercase tracking-wider leading-tight truncate">
                    {card.label}
                  </div>
                  <div className="text-lg sm:text-xl font-extrabold text-slate-900 tabular-nums tracking-tight leading-none mt-1">
                    {card.value}
                  </div>
                </div>

                {/* Bottom: Subtext + Progress Bar */}
                <div className="space-y-1 w-full">
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-[10px] text-slate-500 font-medium truncate">{card.sub}</span>
                    <ChevronRight className="w-3 h-3 text-slate-300 group-hover:text-slate-600 group-hover:translate-x-0.5 transition-all shrink-0" />
                  </div>
                  <div className="w-full h-1 bg-slate-200/70 rounded-full overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all duration-500 ${card.barColor}`}
                      style={{ width: `${card.barPct}%` }}
                    />
                  </div>
                </div>
              </button>
            ))}
          </div>
        </div>

        {/* ── Bottom Row: 2-col for Employee, 3-col for Admin ── */}
        <div className={`grid grid-cols-1 ${canViewTeamDashboard ? 'lg:grid-cols-3' : 'lg:grid-cols-2'} gap-4 items-stretch`}>
          {/* ── Lead Buckets Quick Access ── */}
          <div className="bg-white rounded-3xl border border-slate-200/90 shadow-sm p-4 sm:p-5 h-full flex flex-col">
            <div className="flex items-center justify-between mb-3 gap-2">
              <h3 className="font-bold text-slate-900 text-sm flex items-center gap-2 whitespace-nowrap">
                <Users className="w-4 h-4 text-blue-600 shrink-0" />
                Lead Buckets
              </h3>
              <button
                onClick={() => onNavigate('leads')}
                className="text-xs text-blue-600 font-semibold flex items-center gap-0.5 cursor-pointer whitespace-nowrap shrink-0"
              >
                All <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="grid grid-cols-3 lg:grid-cols-2 gap-2 flex-1 content-start">
              {buckets.map((b) => (
                <button
                  key={b.key}
                  onClick={() => onNavigate('leads', b.key === 'site' ? 'site_visit' : b.key)}
                  className={`rounded-2xl border p-2.5 text-center transition-all hover:shadow-sm cursor-pointer ${b.bg}`}
                >
                  <div className={`text-lg font-extrabold tabular-nums ${b.text}`}>{b.count}</div>
                  <div className={`text-[10px] font-bold leading-tight mt-0.5 ${b.text}`}>{b.label}</div>
                </button>
              ))}
            </div>
          </div>

          {/* ── Today's Follow-ups ── */}
          <div className="bg-white rounded-3xl border border-slate-200/90 shadow-sm p-4 sm:p-5 h-full flex flex-col">
            <div className="flex items-center justify-between mb-3 gap-2">
              <h3 className="font-bold text-slate-900 text-sm flex items-center gap-1.5 whitespace-nowrap min-w-0">
                <TrendingUp className="w-4 h-4 text-violet-600 shrink-0" />
                <span className="truncate">Today&apos;s Follow-ups</span>
                <span className="inline-flex items-center justify-center min-w-5 h-5 px-1.5 rounded-full bg-blue-600 text-white text-[11px] font-bold leading-none tabular-nums shrink-0">
                  {todayFollowUps.length}
                </span>
                {overdueFollowUps.length > 0 && (
                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-rose-100 text-rose-700 border border-rose-200 text-[10px] font-extrabold animate-pulse shrink-0">
                    <AlertTriangle className="w-2.5 h-2.5" />
                    {overdueFollowUps.length} Missed
                  </span>
                )}
              </h3>
              <button
                onClick={() => onNavigate('followups')}
                className="text-xs text-blue-600 font-semibold flex items-center gap-0.5 cursor-pointer whitespace-nowrap shrink-0"
              >
                All <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="space-y-2 flex-1">
              {todayFollowUps.length === 0 ? (
                <div className="h-full flex items-center justify-center text-xs text-slate-400 py-8">
                  No pending follow-ups for today.
                </div>
              ) : (
                todayFollowUps.slice(0, 4).map((f) => {
                  const isOverdue = f.status === 'overdue';
                  return (
                    <div
                      key={f.id}
                      className={`flex items-center justify-between p-3 rounded-2xl border gap-3 transition-colors ${isOverdue
                        ? 'bg-rose-50/90 border-rose-200'
                        : 'bg-slate-50 border-slate-200/80'
                        }`}
                    >
                      <button
                        type="button"
                        onClick={() =>
                          onNavigate(
                            'followups',
                            `${f.status === 'overdue' && f.date < todayStr ? todayStr : f.date}|${f.id}`
                          )
                        }
                        className="flex-1 min-w-0 text-left group cursor-pointer"
                        title={`Open ${f.leadName} in Follow-ups`}
                      >
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-semibold text-slate-900 group-hover:text-blue-600 text-xs truncate transition-colors">
                            {f.leadName}
                          </span>
                          {f.hot && <Star className="w-3 h-3 text-amber-500 fill-amber-400 shrink-0" />}
                          {isOverdue && (
                            <span className="text-[9px] font-extrabold uppercase px-1.5 py-0.5 rounded bg-rose-600 text-white shrink-0">
                              Missed
                            </span>
                          )}
                          {f.agent && (
                            <span
                              title={`Assigned to ${f.agent}`}
                              className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-[#0B1B3D] text-white shrink-0"
                            >
                              {f.agent.split(' ')[0]}
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-500 truncate mt-0.5">
                          {isOverdue
                            ? `Scheduled ${f.time} (${f.overdueLabel}) · Not called yet`
                            : f.note}
                        </div>
                        <div className="mt-1">
                          <TrustScoreBar score={f.trustScore} compact showUnmarked />
                        </div>
                      </button>
                      <div className="shrink-0 flex flex-col items-end gap-1.5">
                        <span
                          className={`text-[10px] font-bold border px-2 py-0.5 rounded-lg whitespace-nowrap ${isOverdue
                            ? 'text-rose-700 bg-white border-rose-300'
                            : 'text-blue-700 bg-blue-50 border-blue-200'
                            }`}
                        >
                          {isOverdue ? f.overdueLabel : f.time}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            if (onCallLead) {
                              onCallLead({ name: f.leadName, phone: f.phone });
                            } else {
                              window.location.href = `tel:${f.phone.replace(/[^\d+]/g, '')}`;
                            }
                          }}
                          title={`Call ${f.leadName}`}
                          className={`p-1.5 rounded-xl transition-colors cursor-pointer ${isOverdue
                            ? 'bg-rose-600 hover:bg-rose-500'
                            : 'bg-emerald-600 hover:bg-emerald-500'
                            }`}
                        >
                          <Phone className="w-3 h-3 text-white" />
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* ── Employee-Wise Report (Admin & Permitted Manager) ── */}
          {canViewTeamDashboard && (
            <div className="bg-white rounded-3xl border border-slate-200/90 shadow-sm p-4 sm:p-5 h-full flex flex-col">
              <div className="flex items-center justify-between mb-3 gap-2">
                <h3 className="font-bold text-slate-900 text-sm flex items-center gap-2 whitespace-nowrap">
                  <Users className="w-4 h-4 text-emerald-600 shrink-0" />
                  Employee Report
                </h3>
                {canViewAnalytics && (
                  <button
                    type="button"
                    onClick={() => onNavigate('analytics')}
                    className="text-xs text-blue-600 font-semibold flex items-center gap-0.5 cursor-pointer hover:underline whitespace-nowrap shrink-0"
                  >
                    Full Report <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
              <div className="space-y-2 flex-1">
                {employeeReports.map((agent) => {
                  const isSelected = selectedAgent.toLowerCase() === agent.name.toLowerCase();
                  const empUser = users.find(
                    (u) => u.id === agent.id || u.name.toLowerCase() === agent.name.toLowerCase()
                  );
                  const presence: PresenceStatus =
                    empUser?.id === currentUser.id
                      ? isOnline
                        ? agentStatus
                        : 'offline'
                      : resolveEffectivePresence(empUser, nowMs);
                  const presenceMeta = PRESENCE_BADGE[presence];
                  const talkFmt =
                    agent.talkDurationSeconds >= 3600
                      ? `${Math.floor(agent.talkDurationSeconds / 3600)}h ${Math.floor((agent.talkDurationSeconds % 3600) / 60)}m`
                      : `${Math.floor(agent.talkDurationSeconds / 60)}m ${agent.talkDurationSeconds % 60}s`;
                  return (
                    <button
                      key={agent.id}
                      type="button"
                      onClick={() => setSelectedAgent(isSelected ? 'all' : agent.name)}
                      className={`w-full text-left flex items-center gap-3 p-2.5 rounded-2xl border transition-all cursor-pointer ${isSelected
                        ? 'bg-blue-50/80 border-blue-300 ring-1 ring-blue-300'
                        : 'bg-slate-50 border-slate-200/80 hover:bg-slate-100/80'
                        }`}
                    >
                      {/* Avatar */}
                      <div className="relative shrink-0">
                        <UserAvatar
                          name={agent.name}
                          avatar={agent.avatar}
                          photoUrl={empUser?.photoUrl || agent.photoUrl}
                          sizeClass="w-9 h-9 text-xs"
                        />
                        <span
                          className={`absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full border-2 border-white ${presenceMeta.dotClass}`}
                        />
                      </div>
                      {/* Info */}
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-semibold text-slate-900 text-xs truncate">{agent.name}</span>
                          {agent.role === 'admin' && (
                            <span className="text-[9px] font-bold uppercase px-1.5 py-0.2 rounded bg-slate-200 text-slate-600">
                              Admin
                            </span>
                          )}
                          <span className={`text-[9px] font-bold ${presenceMeta.textClass}`}>
                            · {presence === 'offline' ? formatLastSeen(empUser?.lastSeenAt, nowMs) : presenceMeta.label}
                          </span>
                          {renderBgSyncBadge(empUser)}
                        </div>
                        <div className="text-[10px] text-slate-500 mt-0.5 flex flex-wrap gap-x-2">
                          <span>{agent.connectedCalls} connected</span>
                          <span>· {talkFmt}</span>
                          {agent.assessmentsCount > 0 && (
                            <span className="text-violet-700 font-semibold">· {agent.assessmentsCount} {INDUSTRY_UI.visitPluralLower}</span>
                          )}
                          {agent.paidCount > 0 && (
                            <span className="text-emerald-700 font-semibold">· {agent.paidCount} paid</span>
                          )}
                        </div>
                        <div className="w-full bg-slate-200 rounded-full h-1 mt-1.5">
                          <div
                            className="bg-blue-600 h-1 rounded-full transition-all"
                            style={{ width: `${agent.targetPct}%` }}
                          />
                        </div>
                      </div>
                      {/* Call count */}
                      <div className="shrink-0 text-right">
                        <div className="text-sm font-extrabold tabular-nums text-slate-900">{agent.totalCalls}</div>
                        <div className="text-[10px] text-slate-500 font-medium">/{agent.targetCalls}</div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* ── Assigned Site Visits (Mobile) ── */}
        {onOpenUpdateVisit && siteVisits.length > 0 && (
          <AssignedVisitsPanel
            visits={siteVisits}
            currentUser={currentUser}
            allUsers={users}
            onCallLead={onCallLead}
            onViewHistory={onViewHistory}
            onOpenUpdateVisit={onOpenUpdateVisit}
            onOpenReassignVisit={onOpenReassignVisit}
            compact
          />
        )}

        {/* ── Invoice Requests Box (Admin & Permitted Manager, Mobile) ── */}
        {canManageInvoices && (
          <AdminRequestsBox
            requests={invoiceRequests}
            isAdmin={isAdmin}
            onUploadInvoice={onUploadInvoice}
            onMarkInvoiceSent={onMarkInvoiceSent}
            onArchiveRequest={onArchiveInvoiceRequest}
            onRestoreRequest={onRestoreInvoiceRequest}
            onArchiveAllSent={onArchiveAllSentInvoices}
            onDeleteRequest={onDeleteInvoiceRequest}
            onViewHistory={onViewHistory}
          />
        )}
      </div>

      {/* ── Redesigned Desktop Dashboard (lg+ only: Executive Sales Cockpit) ── */}
      <div className="hidden lg:flex lg:flex-col gap-4">
        {/* Row 1: Hero Cockpit (4 cols) + 6 Color-Accented KPI Bento Cards (8 cols) */}
        <div className="grid grid-cols-12 gap-4 items-stretch">
          {/* Left Hero Target Cockpit */}
          <div className="col-span-4 bg-gradient-to-br from-[#08142E] via-[#0B1B3D] to-[#163168] rounded-2xl p-5 text-white relative overflow-hidden flex flex-col justify-between shadow-md">
            <div className="absolute -top-12 -right-12 w-40 h-40 bg-blue-500/15 rounded-full pointer-events-none" />
            <div className="absolute -bottom-10 -left-10 w-32 h-32 bg-blue-500/15 rounded-full pointer-events-none" />

            {/* Top Identity + Live Presence */}
            <div className="flex items-start justify-between gap-2 relative z-10">
              <div className="flex items-center gap-2.5 min-w-0">
                <UserAvatar
                  name={targetPresenceUser?.name || me.name}
                  avatar={baseAvatar}
                  photoUrl={targetPresenceUser?.photoUrl}
                  sizeClass="w-10 h-10 text-xs border border-white/20"
                  fallbackClass="bg-blue-500/30 text-white"
                />
                <div className="min-w-0">
                  <p className="text-blue-200 text-[11px] font-semibold tracking-wide">{greeting}</p>
                  <p className="text-white font-extrabold text-base leading-tight truncate">
                    {canViewTeamDashboard && selectedAgent === 'all' ? currentUser.name : me.name}
                  </p>
                  {canViewTeamDashboard && selectedAgent === 'all' ? (
                    <p className="text-[10px] text-blue-300 font-semibold mt-0.5">
                      Team Total · {employeeReports.length} Staff
                    </p>
                  ) : (
                    targetLastSeenText && (
                      <p className="text-[10px] text-blue-200/80 truncate mt-0.5">{targetLastSeenText}</p>
                    )
                  )}
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <div
                  title={
                    isViewingOtherAgent
                      ? `${me.name}: ${PRESENCE_BADGE[liveStatus].label} (${targetLastSeenText})`
                      : `${PRESENCE_BADGE[liveStatus].label} · Automatic live status`
                  }
                  className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/10 border border-white/15 text-[11px] font-semibold"
                >
                  <span className={`w-2 h-2 rounded-full ${statusDot[liveStatus]}`} />
                  {PRESENCE_BADGE[liveStatus].label}
                </div>
                <button
                  type="button"
                  onClick={onManualSync}
                  title="Sync status"
                  className="p-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-blue-200 cursor-pointer transition-colors"
                >
                  {!isOnline ? (
                    <WifiOff className="w-3.5 h-3.5" />
                  ) : pendingSyncCount > 0 ? (
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Bell className="w-3.5 h-3.5" />
                  )}
                </button>
              </div>
            </div>

            {/* Center Gauge + Mini Metrics */}
            <div className="flex items-center gap-4 my-4 relative z-10">
              <div className="relative shrink-0">
                <svg className="w-24 h-24" viewBox="0 0 110 110">
                  <circle
                    cx="55"
                    cy="55"
                    r={radius}
                    fill="none"
                    stroke="rgba(255,255,255,0.12)"
                    strokeWidth="9"
                  />
                  <circle
                    cx="55"
                    cy="55"
                    r={radius}
                    fill="none"
                    stroke="#60A5FA"
                    strokeWidth="9"
                    strokeLinecap="round"
                    strokeDasharray={circ}
                    strokeDashoffset={offset}
                    transform="rotate(-90 55 55)"
                    style={{ transition: 'stroke-dashoffset 0.5s ease' }}
                  />
                </svg>
                <div className="absolute inset-0 flex flex-col items-center justify-center">
                  <span className="text-xl font-extrabold tabular-nums leading-none">{me.todayCalls}</span>
                  <span className="text-[10px] text-blue-200 font-semibold mt-0.5">
                    {isSingleDay ? `/ ${me.targetCalls}` : `${connectRatePct}% conn`}
                  </span>
                </div>
              </div>

              <div className="flex-1 grid grid-cols-2 gap-2">
                <div className="bg-white/10 border border-white/10 rounded-xl px-3 py-2">
                  <div className="text-[10px] text-blue-200 font-medium">Connected</div>
                  <div className="text-base font-extrabold tabular-nums mt-0.5">{me.connectedCalls}</div>
                </div>
                <div className="bg-white/10 border border-white/10 rounded-xl px-3 py-2">
                  <div className="text-[10px] text-blue-200 font-medium">{INDUSTRY_UI.visitPlural}</div>
                  <div className="text-base font-extrabold tabular-nums mt-0.5">{me.siteVisitsScheduled}</div>
                </div>
                <div className="bg-white/10 border border-white/10 rounded-xl px-3 py-2">
                  <div className="text-[10px] text-blue-200 font-medium">Paid</div>
                  <div className="text-base font-extrabold tabular-nums text-emerald-300 mt-0.5">{me.dealsClosed}</div>
                </div>
                <div className="bg-white/10 border border-white/10 rounded-xl px-3 py-2">
                  <div className="text-[10px] text-blue-200 font-medium">
                    {isSingleDay ? 'Target' : 'Connect'}
                  </div>
                  <div className="text-base font-extrabold tabular-nums mt-0.5">{progressPct}%</div>
                </div>
              </div>
            </div>

            {/* Linear Progress + Action Buttons */}
            <div className="space-y-3 relative z-10">
              <div>
                <div className="flex items-center justify-between text-[11px] mb-1">
                  <span className="text-blue-200 font-medium">
                    {isSingleDay ? 'Daily Target Progress' : 'Call Connect Rate'}
                  </span>
                  <span className="text-white font-bold tabular-nums">
                    {isSingleDay
                      ? `${me.todayCalls} / ${me.targetCalls} calls`
                      : `${me.connectedCalls} / ${me.todayCalls} connected`}
                  </span>
                </div>
                <div className="w-full bg-white/15 rounded-full h-1.5 overflow-hidden">
                  <div
                    className="bg-gradient-to-r from-blue-400 to-blue-400 h-1.5 rounded-full transition-all duration-500"
                    style={{ width: `${progressPct}%` }}
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => onNavigate('leads')}
                  className="bg-blue-500 hover:bg-blue-400 active:bg-blue-600 text-white font-bold py-2.5 px-3 rounded-xl text-xs flex items-center justify-center gap-1.5 transition-all shadow cursor-pointer"
                >
                  <Zap className="w-3.5 h-3.5" />
                  Start Calling
                </button>
                {onOpenShopVisit ? (
                  <button
                    type="button"
                    onClick={onOpenShopVisit}
                    className="bg-violet-500 hover:bg-violet-400 active:bg-violet-600 text-white font-bold py-2.5 px-3 rounded-xl text-xs flex items-center justify-center gap-1.5 transition-all shadow cursor-pointer"
                  >
                    <Camera className="w-3.5 h-3.5" />
                    Shop Visit
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => onNavigate('followups')}
                    className="bg-white/10 hover:bg-white/20 border border-white/15 text-white font-bold py-2.5 px-3 rounded-xl text-xs flex items-center justify-center gap-1.5 transition-all cursor-pointer"
                  >
                    <TrendingUp className="w-3.5 h-3.5 text-amber-300" />
                    Follow-ups ({todayFollowUps.length})
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Right 3x2 Color-Accented KPI Grid */}
          <div className="col-span-8 grid grid-cols-3 gap-3 auto-rows-fr">
            {statCards.map((card) => (
              <button
                key={`desk-${card.label}`}
                type="button"
                onClick={card.onClick}
                className="bg-white rounded-2xl border border-slate-200/90 hover:border-blue-300 shadow-2xs hover:shadow-md hover:-translate-y-0.5 p-4 flex flex-col justify-between gap-2.5 text-left transition-all cursor-pointer group"
              >
                <div className="flex items-center justify-between gap-2 w-full">
                  <div className={`w-8 h-8 rounded-xl ${card.deskIconBg} flex items-center justify-center shrink-0 transition-transform group-hover:scale-105`}>
                    {card.icon}
                  </div>
                  <span className={`text-[11px] font-bold px-2.5 py-0.5 rounded-full border whitespace-nowrap ${card.deskPillStyle}`}>
                    {card.pill}
                  </span>
                </div>

                <div className="flex items-end justify-between gap-2">
                  <div>
                    <div className="text-[11px] font-bold text-slate-400 uppercase tracking-wider leading-tight">
                      {card.label}
                    </div>
                    <div className="text-2xl font-extrabold text-slate-900 tabular-nums tracking-tight leading-none mt-1">
                      {card.value}
                    </div>
                  </div>
                  <ChevronRight className="w-4 h-4 text-slate-300 group-hover:text-blue-600 group-hover:translate-x-0.5 transition-all shrink-0 mb-0.5" />
                </div>

                <div className="space-y-1.5 w-full">
                  <div className="text-[11px] text-slate-500 font-medium truncate">{card.sub}</div>
                  <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all duration-500 ${card.deskBarColor}`}
                      style={{ width: `${card.barPct}%` }}
                    />
                  </div>
                </div>
              </button>
            ))}
          </div>
        </div>

        {/* Row 2: Full-Width Horizontal Lead Pipeline Funnel */}
        <div className="bg-white rounded-2xl border border-slate-200/90 shadow-2xs p-4">
          <div className="flex items-center justify-between mb-3 gap-2">
            <div className="flex items-center gap-2">
              <div className="w-7 h-7 rounded-xl bg-blue-50 border border-blue-100 flex items-center justify-center">
                <Users className="w-3.5 h-3.5 text-blue-600" />
              </div>
              <div>
                <h3 className="font-bold text-slate-900 text-sm leading-tight">Lead Pipeline</h3>
                <p className="text-[11px] text-slate-500">
                  {scopedLeads.length} active leads {selectedAgent !== 'all' ? `assigned to ${selectedAgent}` : 'across all stages'}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('leads')}
              className="text-xs text-blue-600 font-bold flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-blue-50/70 hover:bg-blue-100/80 transition-colors cursor-pointer"
            >
              View All Leads <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="grid grid-cols-6 gap-2.5">
            {buckets.map((b) => {
              const pct = Math.round((b.count / totalLeadsInScope) * 100);
              return (
                <button
                  key={`desk-bucket-${b.key}`}
                  type="button"
                  onClick={() => onNavigate('leads', b.key === 'site' ? 'site_visit' : b.key)}
                  className={`rounded-xl border px-3.5 py-3 text-left transition-all hover:shadow-sm hover:-translate-y-0.5 cursor-pointer group ${b.bg}`}
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <span className={`w-2 h-2 rounded-full ${b.color}`} />
                    <span className={`text-[10px] font-bold opacity-80 tabular-nums ${b.text}`}>
                      {pct}%
                    </span>
                  </div>
                  <div className={`text-xl font-extrabold tabular-nums leading-none mt-2 ${b.text}`}>
                    {b.count}
                  </div>
                  <div className={`text-xs font-bold truncate mt-1 ${b.text}`}>{b.label}</div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Row 3: Priority Follow-ups Queue (7 cols) + Team Report / Recent Call Activity (5 cols) */}
        <div className="grid grid-cols-12 gap-4 items-stretch">
          {/* Left 7 cols: Actionable Follow-up Queue */}
          <div className="col-span-7 bg-white rounded-2xl border border-slate-200/90 shadow-2xs p-4 flex flex-col">
            <div className="flex items-center justify-between mb-3 gap-2 flex-wrap">
              <div className="flex items-center gap-2">
                <div className="w-7 h-7 rounded-xl bg-violet-50 border border-violet-100 flex items-center justify-center shrink-0">
                  <TrendingUp className="w-3.5 h-3.5 text-violet-600" />
                </div>
                <div className="flex items-center gap-2 flex-wrap">
                  <h3 className="font-bold text-slate-900 text-sm">Today&apos;s Follow-ups</h3>
                  <span className="inline-flex items-center justify-center min-w-5 h-5 px-1.5 rounded-full bg-blue-600 text-white text-[11px] font-bold tabular-nums">
                    {todayFollowUps.length}
                  </span>
                  {overdueFollowUps.length > 0 && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-rose-100 text-rose-700 border border-rose-200 text-[10px] font-extrabold animate-pulse">
                      <AlertTriangle className="w-3 h-3" />
                      {overdueFollowUps.length} Missed
                    </span>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-2">
                <div className="flex items-center gap-1 bg-slate-100 p-0.5 rounded-xl text-[11px] font-bold">
                  {(
                    [
                      { id: 'all', label: `All (${todayFollowUps.length})` },
                      { id: 'missed', label: `Missed (${overdueFollowUps.length})` },
                      { id: 'upcoming', label: `Upcoming (${upcomingFollowUps.length})` },
                    ] as const
                  ).map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setFollowUpTab(t.id)}
                      className={`px-2.5 py-1 rounded-lg transition-colors cursor-pointer ${followUpTab === t.id
                        ? 'bg-white text-slate-900 shadow-2xs'
                        : 'text-slate-500 hover:text-slate-800'
                        }`}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  onClick={() => onNavigate('followups')}
                  className="text-xs text-blue-600 font-bold flex items-center gap-0.5 hover:underline cursor-pointer"
                >
                  Open All <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            <div className="space-y-2 flex-1 max-h-[390px] overflow-y-auto pr-1">
              {filteredDesktopFollowUps.length === 0 ? (
                <div className="h-full min-h-[220px] flex flex-col items-center justify-center text-xs text-slate-400 py-10 gap-1">
                  <Check className="w-6 h-6 text-emerald-500" />
                  <span>
                    {followUpTab === 'missed'
                      ? 'Zero missed follow-ups right now.'
                      : 'No pending follow-ups in this view.'}
                  </span>
                </div>
              ) : (
                filteredDesktopFollowUps.slice(0, 12).map((f) => {
                  const isOverdue = f.status === 'overdue';
                  return (
                    <div
                      key={`desk-fu-${f.id}`}
                      className={`flex items-center justify-between px-3.5 py-2.5 rounded-xl border gap-3 transition-colors ${isOverdue
                        ? 'bg-rose-50/90 border-rose-200 hover:bg-rose-50'
                        : 'bg-slate-50/80 border-slate-200/80 hover:bg-slate-100/70'
                        }`}
                    >
                      <button
                        type="button"
                        onClick={() =>
                          onNavigate(
                            'followups',
                            `${f.status === 'overdue' && f.date < todayStr ? todayStr : f.date}|${f.id}`
                          )
                        }
                        className="flex-1 min-w-0 text-left group cursor-pointer"
                        title={`Open ${f.leadName} in Follow-ups`}
                      >
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-bold text-slate-900 group-hover:text-blue-600 text-xs truncate transition-colors">
                            {f.leadName}
                          </span>
                          {f.hot && <Star className="w-3 h-3 text-amber-500 fill-amber-400 shrink-0" />}
                          <span className="text-[11px] font-mono text-slate-500">{f.phone}</span>
                          {isOverdue && (
                            <span className="text-[9px] font-extrabold uppercase px-1.5 py-0.5 rounded bg-rose-600 text-white shrink-0">
                              Missed
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-600 truncate mt-0.5">
                          {isOverdue
                            ? `Scheduled ${f.time} (${f.overdueLabel}) · Not called yet`
                            : f.note}
                        </div>
                        <div className="mt-1">
                          <TrustScoreBar score={f.trustScore} compact showUnmarked />
                        </div>
                      </button>

                      <div className="shrink-0 flex items-center gap-1.5">
                        <span
                          className={`text-[10px] font-bold border px-2 py-1 rounded-lg whitespace-nowrap ${isOverdue
                            ? 'text-rose-700 bg-white border-rose-300'
                            : 'text-blue-700 bg-blue-50 border-blue-200'
                            }`}
                        >
                          {isOverdue ? f.overdueLabel : f.time}
                        </span>
                        {onViewHistory && (
                          <button
                            type="button"
                            onClick={() => onViewHistory({ name: f.leadName, phone: f.phone })}
                            title={`Customer history for ${f.leadName}`}
                            className="p-1.5 rounded-lg bg-white hover:bg-slate-100 text-slate-600 border border-slate-200 transition-colors cursor-pointer"
                          >
                            <History className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            if (onCallLead) {
                              onCallLead({ name: f.leadName, phone: f.phone });
                            } else {
                              window.location.href = `tel:${f.phone.replace(/[^\d+]/g, '')}`;
                            }
                          }}
                          title={`Call ${f.leadName}`}
                          className={`px-2.5 py-1.5 rounded-lg text-white text-[11px] font-bold flex items-center gap-1 transition-colors cursor-pointer ${isOverdue
                            ? 'bg-rose-600 hover:bg-rose-500'
                            : 'bg-emerald-600 hover:bg-emerald-500'
                            }`}
                        >
                          <Phone className="w-3 h-3" />
                          Call
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* Right 5 cols: Team Employee Report (Admin/Manager) OR Recent Call Activity (Employee) */}
          {canViewTeamDashboard ? (
            <div className="col-span-5 bg-white rounded-2xl border border-slate-200/90 shadow-2xs p-4 flex flex-col">
              <div className="flex items-center justify-between mb-3 gap-2">
                <div className="flex items-center gap-2">
                  <div className="w-7 h-7 rounded-xl bg-emerald-50 border border-emerald-100 flex items-center justify-center shrink-0">
                    <Users className="w-3.5 h-3.5 text-emerald-600" />
                  </div>
                  <div>
                    <h3 className="font-bold text-slate-900 text-sm leading-tight">Employee Report</h3>
                    <p className="text-[10px] text-slate-500">Click an employee to filter dashboard</p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  {selectedAgent !== 'all' && (
                    <button
                      type="button"
                      onClick={() => setSelectedAgent('all')}
                      className="text-[11px] font-bold text-slate-600 bg-slate-100 hover:bg-slate-200 px-2 py-1 rounded-lg cursor-pointer"
                    >
                      Show All
                    </button>
                  )}
                  {canViewAnalytics && (
                    <button
                      type="button"
                      onClick={() => onNavigate('analytics')}
                      className="text-xs text-blue-600 font-bold flex items-center gap-0.5 hover:underline cursor-pointer"
                    >
                      Full Report <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>

              <div className="space-y-2 flex-1 max-h-[390px] overflow-y-auto pr-1">
                {employeeReports.map((agent) => {
                  const isSelected = selectedAgent.toLowerCase() === agent.name.toLowerCase();
                  const empUser = users.find(
                    (u) => u.id === agent.id || u.name.toLowerCase() === agent.name.toLowerCase()
                  );
                  const presence: PresenceStatus =
                    empUser?.id === currentUser.id
                      ? isOnline
                        ? agentStatus
                        : 'offline'
                      : resolveEffectivePresence(empUser, nowMs);
                  const presenceMeta = PRESENCE_BADGE[presence];
                  const talkFmt =
                    agent.talkDurationSeconds >= 3600
                      ? `${Math.floor(agent.talkDurationSeconds / 3600)}h ${Math.floor((agent.talkDurationSeconds % 3600) / 60)}m`
                      : `${Math.floor(agent.talkDurationSeconds / 60)}m ${agent.talkDurationSeconds % 60}s`;
                  return (
                    <button
                      key={`desk-emp-${agent.id}`}
                      type="button"
                      onClick={() => setSelectedAgent(isSelected ? 'all' : agent.name)}
                      className={`w-full text-left flex items-center gap-3 p-2.5 rounded-xl border transition-all cursor-pointer ${isSelected
                        ? 'bg-blue-50/90 border-blue-400 ring-1 ring-blue-300'
                        : 'bg-slate-50/80 border-slate-200/80 hover:bg-slate-100/80'
                        }`}
                    >
                      <div className="relative shrink-0">
                        <UserAvatar
                          name={agent.name}
                          avatar={agent.avatar}
                          photoUrl={empUser?.photoUrl || agent.photoUrl}
                          sizeClass="w-9 h-9 text-xs"
                        />
                        <span
                          className={`absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full border-2 border-white ${presenceMeta.dotClass}`}
                        />
                      </div>

                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-bold text-slate-900 text-xs truncate">{agent.name}</span>
                          {agent.role === 'admin' && (
                            <span className="text-[9px] font-bold uppercase px-1.5 py-0.2 rounded bg-slate-200 text-slate-600">
                              Admin
                            </span>
                          )}
                          <span className={`text-[10px] font-bold ${presenceMeta.textClass}`}>
                            · {presence === 'offline' ? formatLastSeen(empUser?.lastSeenAt, nowMs) : presenceMeta.label}
                          </span>
                          {renderBgSyncBadge(empUser)}
                        </div>
                        <div className="text-[11px] text-slate-500 mt-0.5 flex flex-wrap gap-x-2">
                          <span className="font-semibold text-slate-700">{agent.connectedCalls} connected</span>
                          <span>· {talkFmt}</span>
                          {agent.assessmentsCount > 0 && (
                            <span className="text-violet-700 font-semibold">· {agent.assessmentsCount} {INDUSTRY_UI.visitPluralLower}</span>
                          )}
                          {agent.paidCount > 0 && (
                            <span className="text-emerald-700 font-semibold">· {agent.paidCount} paid</span>
                          )}
                        </div>
                        <div className="w-full bg-slate-200/80 rounded-full h-1.5 mt-1.5">
                          <div
                            className="bg-blue-600 h-1.5 rounded-full transition-all"
                            style={{ width: `${agent.targetPct}%` }}
                          />
                        </div>
                      </div>

                      <div className="shrink-0 text-right">
                        <div className="text-base font-extrabold tabular-nums text-slate-900 leading-none">
                          {agent.totalCalls}
                        </div>
                        <div className="text-[10px] text-slate-500 font-semibold mt-0.5">/{agent.targetCalls}</div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="col-span-5 bg-white rounded-2xl border border-slate-200/90 shadow-2xs p-4 flex flex-col">
              <div className="flex items-center justify-between mb-3 gap-2">
                <div className="flex items-center gap-2">
                  <div className="w-7 h-7 rounded-xl bg-emerald-50 border border-emerald-100 flex items-center justify-center shrink-0">
                    <Phone className="w-3.5 h-3.5 text-emerald-600" />
                  </div>
                  <div>
                    <h3 className="font-bold text-slate-900 text-sm leading-tight">Recent Calls</h3>
                    <p className="text-[10px] text-slate-500">{activeDateOptionLabel}</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigate('calls', 'all')}
                  className="text-xs text-blue-600 font-bold flex items-center gap-0.5 hover:underline cursor-pointer"
                >
                  All Logs <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>

              <div className="space-y-2 flex-1 max-h-[390px] overflow-y-auto pr-1">
                {recentDesktopCalls.length === 0 ? (
                  <div className="h-full min-h-[220px] flex items-center justify-center text-xs text-slate-400">
                    No calls logged in {activeDateOptionLabel.toLowerCase()} yet.
                  </div>
                ) : (
                  recentDesktopCalls.map((c) => {
                    const durFmt =
                      c.durationSeconds >= 60
                        ? `${Math.floor(c.durationSeconds / 60)}m ${c.durationSeconds % 60}s`
                        : `${c.durationSeconds}s`;
                    return (
                      <div
                        key={`desk-recent-${c.id}`}
                        className="flex items-center justify-between gap-2.5 p-2.5 rounded-xl border border-slate-200/80 bg-slate-50/70"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span className="font-bold text-xs text-slate-900 truncate">
                              {c.callerName || c.callerNumber}
                            </span>
                            {c.hasRecording && (
                              <span className="inline-flex items-center gap-0.5 text-[9px] font-bold px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200">
                                <Mic className="w-2.5 h-2.5" />
                                Audio
                              </span>
                            )}
                          </div>
                          <div className="text-[10px] text-slate-500 mt-0.5">
                            {c.callType} · {durFmt}
                          </div>
                        </div>
                        {onViewHistory && (
                          <button
                            type="button"
                            onClick={() =>
                              onViewHistory({ name: c.callerName, phone: c.callerNumber })
                            }
                            className="p-1.5 rounded-lg bg-white hover:bg-slate-100 text-slate-600 border border-slate-200 cursor-pointer shrink-0"
                            title="Customer History"
                          >
                            <History className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          )}
        </div>

        {/* Row 4: Operational Panels Side-by-Side on Desktop */}
        {(showDesktopVisits || canManageInvoices) && (
          <div className={`grid gap-4 items-stretch ${showDesktopBothBottom ? 'grid-cols-2' : 'grid-cols-1'}`}>
            {showDesktopVisits && onOpenUpdateVisit && (
              <AssignedVisitsPanel
                visits={siteVisits}
                currentUser={currentUser}
                allUsers={users}
                onCallLead={onCallLead}
                onViewHistory={onViewHistory}
                onOpenUpdateVisit={onOpenUpdateVisit}
                onOpenReassignVisit={onOpenReassignVisit}
                compact={showDesktopBothBottom}
              />
            )}

            {canManageInvoices && (
              <AdminRequestsBox
                requests={invoiceRequests}
                isAdmin={isAdmin}
                onUploadInvoice={onUploadInvoice}
                onMarkInvoiceSent={onMarkInvoiceSent}
                onArchiveRequest={onArchiveInvoiceRequest}
                onRestoreRequest={onRestoreInvoiceRequest}
                onArchiveAllSent={onArchiveAllSentInvoices}
                onDeleteRequest={onDeleteInvoiceRequest}
                onViewHistory={onViewHistory}
                compact={showDesktopBothBottom}
              />
            )}
          </div>
        )}
      </div>
    </div>
  );
}
