'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { BRAND, INDUSTRY_UI } from '@/lib/tenantConfig';
import {
  Calendar,
  Phone,
  MessageCircle,
  Clock,
  ChevronLeft,
  ChevronRight,
  Star,
  CalendarDays,
  List,
  AlertTriangle,
  CheckCircle,
  History,
  CalendarClock,
  Check,
  X,
  User,
  Search,
  SlidersHorizontal,
  ArrowRightCircle,
  CheckCheck,
} from 'lucide-react';
import TrustScoreBar from '@/components/TrustScoreBar';
import { CallLog, CRMUser, Lead, RunoDisposition } from '@/types/crm';
import { getScopedUsersForActor, matchesScopedUser } from '@/lib/permissions';
import {
  computeFollowUpDateCounts,
  computeFollowUpItems,
  FollowUpAlertItem,
  getFollowUpDisplayDate,
  parseTimeTo24h,
  toIsoDate,
} from '@/lib/followUps';

const WEEKDAY_HEADERS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

interface RunoFollowUpViewProps {
  currentUser: CRMUser;
  users?: CRMUser[];
  leads: Lead[];
  calls?: CallLog[];
  focusTarget?: { date?: string; leadId?: string; nonce: number } | null;
  onCallLead?: (target: { name?: string; phone: string }) => void;
  onViewHistory?: (target: { name?: string; phone: string }) => void;
  onRescheduleFollowUp?: (
    leadId: string,
    nextFollowUp: { date: string; time: string; note: string }
  ) => void;
  onBulkRescheduleFollowUps?: (
    updates: { leadId: string; nextFollowUp: { date: string; time: string; note: string } }[],
    targetLabel: string
  ) => void;
  onUpdateLeadStage?: (
    leadId: string,
    disposition?: RunoDisposition,
    clearFollowUp?: boolean,
    closingNote?: string
  ) => void;
}

interface QuickStageOption {
  label: string;
  disposition?: RunoDisposition;
  clearFollowUp?: boolean;
  supportsRetry?: boolean;
  tone: string;
  quickReasons?: string[];
}

const QUICK_STAGE_OPTIONS: QuickStageOption[] = [
  {
    label: 'Interested / Hot',
    disposition: 'interested_hot',
    tone: 'bg-amber-50 hover:bg-amber-100 text-amber-800 border-amber-200',
  },
  {
    label: 'Visit Booked',
    disposition: 'site_visit_scheduled',
    tone: 'bg-violet-50 hover:bg-violet-100 text-violet-800 border-violet-200',
  },
  {
    label: 'RNR / Busy',
    disposition: 'rnr',
    clearFollowUp: true,
    supportsRetry: true,
    tone: 'bg-slate-100 hover:bg-slate-200 text-slate-700 border-slate-200',
    quickReasons: [
      'Unreachable after multiple calls',
      'Number switched off / invalid',
      'Customer will call back later',
    ],
  },
  {
    label: 'Not Interested',
    disposition: 'not_interested',
    clearFollowUp: true,
    tone: 'bg-rose-50 hover:bg-rose-100 text-rose-700 border-rose-200',
    quickReasons: [
      'Customer not interested',
      'Already bought / finalized elsewhere',
      'Wrong number / no requirement',
    ],
  },
  {
    label: 'Budget Mismatch',
    disposition: 'budget_mismatch',
    clearFollowUp: true,
    tone: 'bg-orange-50 hover:bg-orange-100 text-orange-800 border-orange-200',
    quickReasons: [
      'Budget too low for options',
      'Loan / finance not approved',
      'Looking in different price range',
    ],
  },
  {
    label: 'Paid / Closed',
    disposition: 'closed_won',
    clearFollowUp: true,
    tone: 'bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border-emerald-200',
    quickReasons: [
      'Token / full payment received',
      'Deal closed successfully',
    ],
  },
];

export default function RunoFollowUpView({
  currentUser,
  users = [],
  leads,
  calls = [],
  focusTarget = null,
  onCallLead,
  onViewHistory,
  onRescheduleFollowUp,
  onBulkRescheduleFollowUps,
  onUpdateLeadStage,
}: RunoFollowUpViewProps) {
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const todayStr = useMemo(() => toIsoDate(new Date(nowMs)), [nowMs]);
  const [selectedDate, setSelectedDate] = useState<string>(() => toIsoDate(new Date()));
  const [viewMode, setViewMode] = useState<'week' | 'month'>('week');
  const [anchorDate, setAnchorDate] = useState<Date>(() => new Date());
  const [statusFilter, setStatusFilter] = useState<'all' | 'overdue' | 'upcoming' | 'completed'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedAgent, setSelectedAgent] = useState<string>('all');
  const [pendingBulkMode, setPendingBulkMode] = useState<'today2h' | 'tomorrow11' | null>(null);
  const [stageMenuId, setStageMenuId] = useState<string | null>(null);
  const [pendingClearOutcome, setPendingClearOutcome] = useState<QuickStageOption | null>(null);
  const [closingReason, setClosingReason] = useState('');
  const [highlightedLeadId, setHighlightedLeadId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [rescheduleDate, setRescheduleDate] = useState<string>('');
  const [rescheduleTime, setRescheduleTime] = useState<string>('11:00');
  const [rescheduleNote, setRescheduleNote] = useState<string>('');

  const openReschedule = (f: FollowUpAlertItem) => {
    if (editingId === f.id) {
      setEditingId(null);
      return;
    }
    const parsed = parseTimeTo24h(f.time);
    setEditingId(f.id);
    setRescheduleDate(f.date || todayStr);
    setRescheduleTime(
      `${String(parsed.hours).padStart(2, '0')}:${String(parsed.minutes).padStart(2, '0')}`
    );
    setRescheduleNote(f.note || '');
  };

  const applyQuickPreset = (mode: 'plus2h' | 'tomorrow11' | 'plus3days') => {
    const base = new Date();
    if (mode === 'plus2h') {
      base.setHours(base.getHours() + 2);
      const mins = Math.ceil(base.getMinutes() / 15) * 15;
      base.setMinutes(mins, 0, 0);
      setRescheduleDate(toIsoDate(base));
      setRescheduleTime(
        `${String(base.getHours()).padStart(2, '0')}:${String(base.getMinutes()).padStart(2, '0')}`
      );
      return;
    }
    if (mode === 'tomorrow11') {
      base.setDate(base.getDate() + 1);
      setRescheduleDate(toIsoDate(base));
      setRescheduleTime('11:00');
      return;
    }
    base.setDate(base.getDate() + 3);
    setRescheduleDate(toIsoDate(base));
    setRescheduleTime('11:00');
  };

  const handleSaveReschedule = (f: FollowUpAlertItem) => {
    if (!onRescheduleFollowUp || !rescheduleDate) return;
    const cleanTime = rescheduleTime || '11:00';
    onRescheduleFollowUp(f.id, {
      date: rescheduleDate,
      time: cleanTime,
      note: rescheduleNote.trim() || f.note || 'Follow-up call',
    });
    setEditingId(null);
    if (rescheduleDate !== selectedDate) {
      const [y, m, d] = rescheduleDate.split('-').map(Number);
      setSelectedDate(rescheduleDate);
      if (y && m && d) setAnchorDate(new Date(y, m - 1, d));
    }
  };

  const renderReschedulePanel = (f: FollowUpAlertItem) => {
    if (editingId !== f.id || !onRescheduleFollowUp) return null;
    return (
      <div className="bg-blue-50/70 border border-blue-200/90 rounded-2xl p-3 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-[11px] font-extrabold text-[#0B1B3D]">
            <CalendarClock className="w-3.5 h-3.5 text-blue-600" />
            Reschedule Follow-up
          </span>
          <button
            type="button"
            onClick={() => setEditingId(null)}
            className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-white cursor-pointer"
            aria-label="Close reschedule editor"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Quick 1-Tap Presets */}
        <div className="flex items-center gap-1.5 flex-wrap">
          <button
            type="button"
            onClick={() => applyQuickPreset('plus2h')}
            className="px-2 py-1 rounded-lg bg-white hover:bg-blue-100/60 border border-blue-200 text-[10px] font-bold text-blue-700 cursor-pointer"
          >
            In 2 Hours
          </button>
          <button
            type="button"
            onClick={() => applyQuickPreset('tomorrow11')}
            className="px-2 py-1 rounded-lg bg-white hover:bg-blue-100/60 border border-blue-200 text-[10px] font-bold text-blue-700 cursor-pointer"
          >
            Tomorrow 11 AM
          </button>
          <button
            type="button"
            onClick={() => applyQuickPreset('plus3days')}
            className="px-2 py-1 rounded-lg bg-white hover:bg-blue-100/60 border border-blue-200 text-[10px] font-bold text-blue-700 cursor-pointer"
          >
            In 3 Days
          </button>
        </div>

        {/* Date & Time Inputs */}
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">
              Date
            </label>
            <input
              type="date"
              value={rescheduleDate}
              onChange={(e) => setRescheduleDate(e.target.value)}
              className="w-full rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-900 outline-none focus:border-blue-500"
            />
          </div>
          <div>
            <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">
              Time
            </label>
            <input
              type="time"
              value={rescheduleTime}
              onChange={(e) => setRescheduleTime(e.target.value)}
              className="w-full rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-900 outline-none focus:border-blue-500"
            />
          </div>
        </div>

        <div>
          <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">
            Follow-up Note
          </label>
          <input
            type="text"
            value={rescheduleNote}
            onChange={(e) => setRescheduleNote(e.target.value)}
            placeholder="Reason or next step…"
            className="w-full rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 outline-none focus:border-blue-500"
          />
        </div>

        <div className="flex items-center justify-end gap-2 pt-0.5">
          <button
            type="button"
            onClick={() => setEditingId(null)}
            className="px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-[11px] font-bold text-slate-600 hover:bg-slate-50 cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => handleSaveReschedule(f)}
            disabled={!rescheduleDate}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-[#0B1B3D] hover:bg-[#163168] text-white text-[11px] font-bold shadow-2xs cursor-pointer disabled:opacity-50"
          >
            <Check className="w-3 h-3 text-emerald-400" />
            Save Date &amp; Time
          </button>
        </div>
      </div>
    );
  };

  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 30000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    if (!focusTarget) return;
    const nextDate =
      focusTarget.date && /^\d{4}-\d{2}-\d{2}$/.test(focusTarget.date)
        ? focusTarget.date
        : todayStr;
    setSelectedDate(nextDate);
    const [y, m, d] = nextDate.split('-').map(Number);
    if (y && m && d) setAnchorDate(new Date(y, m - 1, d));
    setStatusFilter('all');
    setHighlightedLeadId(focusTarget.leadId || null);
  }, [focusTarget, todayStr]);

  useEffect(() => {
    if (!highlightedLeadId) return;
    const timer = setTimeout(() => {
      const el = document.getElementById(`followup-card-${highlightedLeadId}`);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }, 80);
    return () => clearTimeout(timer);
  }, [highlightedLeadId, selectedDate]);

  // Derive follow-ups dynamically with call-sync & overdue comparison
  const dynamicFollowUps: FollowUpAlertItem[] = useMemo(() => {
    return computeFollowUpItems(leads, calls, nowMs);
  }, [leads, calls, nowMs]);

  const roleScopedFollowUps = useMemo(() => {
    if (currentUser.role === 'admin') return dynamicFollowUps;
    const allowedUsers = getScopedUsersForActor(currentUser, users, 'manageTeamLeads');
    return dynamicFollowUps.filter((f) => matchesScopedUser(allowedUsers, null, f.agent));
  }, [currentUser, users, dynamicFollowUps]);

  const agentOptions = useMemo(() => {
    const counts = new Map<string, number>();
    for (const f of roleScopedFollowUps) {
      const name = (f.agent || '').trim();
      if (!name) continue;
      counts.set(name, (counts.get(name) || 0) + 1);
    }
    return Array.from(counts.entries()).sort((a, b) => b[1] - a[1]);
  }, [roleScopedFollowUps]);

  const scopedFollowUps = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return roleScopedFollowUps.filter((f) => {
      if (selectedAgent !== 'all' && f.agent.trim().toLowerCase() !== selectedAgent.toLowerCase()) {
        return false;
      }
      if (!q) return true;
      return (
        f.leadName.toLowerCase().includes(q) ||
        f.phone.toLowerCase().includes(q) ||
        f.note.toLowerCase().includes(q) ||
        f.agent.toLowerCase().includes(q)
      );
    });
  }, [roleScopedFollowUps, selectedAgent, searchQuery]);

  // Count follow-ups per date using shared helper so Follow-ups tab & Leads calendar match
  const countByDate = useMemo(
    () => computeFollowUpDateCounts(scopedFollowUps, todayStr),
    [scopedFollowUps, todayStr]
  );

  const summaryCounts = useMemo(() => {
    let overdue = 0;
    let completed = 0;
    let upcoming = 0;
    for (const f of scopedFollowUps) {
      if (f.status === 'overdue') overdue += 1;
      else if (f.status === 'completed') completed += 1;
      else upcoming += 1;
    }
    return { overdue, completed, upcoming };
  }, [scopedFollowUps]);

  // Build 7-day Monday-start week around anchorDate
  const weekDays = useMemo(() => {
    const start = new Date(anchorDate);
    const day = start.getDay(); // 0=Sun..6=Sat
    const diffToMon = day === 0 ? -6 : 1 - day;
    start.setDate(start.getDate() + diffToMon);

    return Array.from({ length: 7 }, (_, i) => {
      const d = new Date(start);
      d.setDate(start.getDate() + i);
      return {
        iso: toIsoDate(d),
        dayNum: d.getDate(),
        dayName: d.toLocaleDateString('en-IN', { weekday: 'short' }),
        inMonth: d.getMonth() === anchorDate.getMonth(),
      };
    });
  }, [anchorDate]);

  // Build full 6-week (or 5-week) month grid (Mon-Sun)
  const monthCells = useMemo(() => {
    const year = anchorDate.getFullYear();
    const month = anchorDate.getMonth();
    const firstOfMonth = new Date(year, month, 1);
    const lastOfMonth = new Date(year, month + 1, 0);

    const startDay = firstOfMonth.getDay(); // 0=Sun..6=Sat
    const leadingBlanks = startDay === 0 ? 6 : startDay - 1;
    const totalDays = lastOfMonth.getDate();

    const cells: { iso: string; dayNum: number; inMonth: boolean }[] = [];

    for (let i = leadingBlanks; i > 0; i--) {
      const d = new Date(year, month, 1 - i);
      cells.push({ iso: toIsoDate(d), dayNum: d.getDate(), inMonth: false });
    }
    for (let day = 1; day <= totalDays; day++) {
      const d = new Date(year, month, day);
      cells.push({ iso: toIsoDate(d), dayNum: day, inMonth: true });
    }
    const trailing = (7 - (cells.length % 7)) % 7;
    for (let i = 1; i <= trailing; i++) {
      const d = new Date(year, month + 1, i);
      cells.push({ iso: toIsoDate(d), dayNum: d.getDate(), inMonth: false });
    }

    return cells;
  }, [anchorDate]);

  const handlePrev = () => {
    const next = new Date(anchorDate);
    if (viewMode === 'week') next.setDate(next.getDate() - 7);
    else next.setMonth(next.getMonth() - 1);
    setAnchorDate(next);
  };

  const handleNext = () => {
    const next = new Date(anchorDate);
    if (viewMode === 'week') next.setDate(next.getDate() + 7);
    else next.setMonth(next.getMonth() + 1);
    setAnchorDate(next);
  };

  const handleJumpToday = () => {
    const now = new Date();
    setAnchorDate(now);
    setSelectedDate(toIsoDate(now));
  };

  const monthLabel = anchorDate.toLocaleDateString('en-IN', {
    month: 'long',
    year: 'numeric',
  });

  const selectedDateDisplay = useMemo(() => {
    const [y, m, d] = selectedDate.split('-').map(Number);
    const dt = new Date(y, (m || 1) - 1, d || 1);
    return dt.toLocaleDateString('en-IN', {
      weekday: 'long',
      day: 'numeric',
      month: 'short',
    });
  }, [selectedDate]);

  const isSearching = searchQuery.trim().length > 0;

  const followUpsForDate = useMemo(() => {
    const rank = { overdue: 0, upcoming: 1, completed: 2 } as const;
    return scopedFollowUps
      .filter(
        (f) =>
          isSearching || getFollowUpDisplayDate(f, todayStr) === selectedDate
      )
      .sort((a, b) => {
        if (rank[a.status] !== rank[b.status]) return rank[a.status] - rank[b.status];
        return a.scheduledAtMs - b.scheduledAtMs;
      });
  }, [scopedFollowUps, selectedDate, todayStr, isSearching]);

  const overdueForDateItems = useMemo(
    () => followUpsForDate.filter((f) => f.status === 'overdue'),
    [followUpsForDate]
  );
  const overdueForDateCount = overdueForDateItems.length;

  const handleConfirmBulkReschedule = () => {
    if (!pendingBulkMode || !onBulkRescheduleFollowUps || overdueForDateItems.length === 0) {
      setPendingBulkMode(null);
      return;
    }
    const target = new Date();
    let targetDate = todayStr;
    let targetTime = '11:00';
    let targetLabel = 'Tomorrow 11:00 AM';

    if (pendingBulkMode === 'today2h') {
      target.setHours(target.getHours() + 2);
      const mins = Math.ceil(target.getMinutes() / 15) * 15;
      target.setMinutes(mins, 0, 0);
      targetDate = toIsoDate(target);
      targetTime = `${String(target.getHours()).padStart(2, '0')}:${String(target.getMinutes()).padStart(2, '0')}`;
      targetLabel = `Today at ${targetTime}`;
    } else {
      target.setDate(target.getDate() + 1);
      targetDate = toIsoDate(target);
      targetTime = '11:00';
      targetLabel = `Tomorrow (${targetDate}) 11:00 AM`;
    }

    onBulkRescheduleFollowUps(
      overdueForDateItems.map((item) => ({
        leadId: item.id,
        nextFollowUp: {
          date: targetDate,
          time: targetTime,
          note: item.note || 'Follow-up call',
        },
      })),
      targetLabel
    );
    setPendingBulkMode(null);
  };

  const dateStatusCounts = useMemo(() => {
    let overdue = 0;
    let upcoming = 0;
    let completed = 0;
    for (const f of followUpsForDate) {
      if (f.status === 'overdue') overdue += 1;
      else if (f.status === 'completed') completed += 1;
      else upcoming += 1;
    }
    return { all: followUpsForDate.length, overdue, upcoming, completed };
  }, [followUpsForDate]);

  const filteredFollowUps = useMemo(() => {
    if (statusFilter === 'all') return followUpsForDate;
    return followUpsForDate.filter((f) => f.status === statusFilter);
  }, [followUpsForDate, statusFilter]);

  return (
    <div className="w-full max-w-md sm:max-w-2xl lg:max-w-7xl mx-auto space-y-4 pb-6">
      <div className="space-y-4 lg:grid lg:grid-cols-12 lg:gap-5 lg:space-y-0 lg:items-start">
        {/* ── Left Column (Desktop): Calendar + Quick Overview ── */}
        <div className="lg:col-span-5 xl:col-span-4 space-y-4">
          {/* ── Calendar Card ── */}
          <div className="bg-[#0B1B3D] rounded-3xl p-4 sm:p-5 text-white shadow-lg border border-white/10 space-y-4">
            {/* Top Row: Month/Year + Navigation Controls */}
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-blue-500/15 border border-blue-400/25 flex items-center justify-center shrink-0">
                  <Calendar className="w-4 h-4 text-blue-300" />
                </div>
                <div className="min-w-0">
                  <h2 className="font-extrabold text-white text-base tracking-tight truncate">
                    {monthLabel}
                  </h2>
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                {selectedDate !== todayStr && (
                  <button
                    type="button"
                    onClick={handleJumpToday}
                    className="px-2.5 h-8 rounded-xl bg-blue-500/20 hover:bg-blue-500/30 border border-blue-400/30 text-[11px] font-bold text-blue-200 transition-colors cursor-pointer"
                  >
                    Today
                  </button>
                )}

                <div className="inline-flex items-center bg-white/[0.08] border border-white/10 rounded-xl overflow-hidden divide-x divide-white/10">
                  <button
                    type="button"
                    onClick={handlePrev}
                    className="w-8 h-8 flex items-center justify-center hover:bg-white/15 transition-colors cursor-pointer"
                    title={viewMode === 'week' ? 'Previous week' : 'Previous month'}
                  >
                    <ChevronLeft className="w-4 h-4 text-slate-200" />
                  </button>
                  <button
                    type="button"
                    onClick={handleNext}
                    className="w-8 h-8 flex items-center justify-center hover:bg-white/15 transition-colors cursor-pointer"
                    title={viewMode === 'week' ? 'Next week' : 'Next month'}
                  >
                    <ChevronRight className="w-4 h-4 text-slate-200" />
                  </button>
                </div>
              </div>
            </div>

            {/* Sub-bar: Selected Date Summary + Week/Month Switch */}
            <div className="flex items-center justify-between gap-2 pb-1 border-b border-white/10">
              <p className="text-xs font-semibold text-blue-200/90 truncate">
                {followUpsForDate.length} follow-up{followUpsForDate.length === 1 ? '' : 's'} ·{' '}
                <span className="text-white font-bold">
                  {selectedDate === todayStr ? 'Today' : selectedDateDisplay}
                </span>
              </p>

              <div className="inline-flex items-center bg-[#08142E] border border-white/10 rounded-xl p-0.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setViewMode('week')}
                  className={`flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all cursor-pointer ${viewMode === 'week'
                    ? 'bg-blue-600 text-white shadow-2xs'
                    : 'text-slate-300 hover:text-white'
                    }`}
                >
                  <List className="w-3 h-3" />
                  Week
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('month')}
                  className={`flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all cursor-pointer ${viewMode === 'month'
                    ? 'bg-blue-600 text-white shadow-2xs'
                    : 'text-slate-300 hover:text-white'
                    }`}
                >
                  <CalendarDays className="w-3 h-3" />
                  Month
                </button>
              </div>
            </div>

            {/* Week Strip View */}
            {viewMode === 'week' && (
              <div className="grid grid-cols-7 gap-1.5">
                {weekDays.map((d) => {
                  const isToday = d.iso === todayStr;
                  const isSelected = d.iso === selectedDate;
                  const count = countByDate[d.iso] || 0;
                  return (
                    <button
                      key={d.iso}
                      type="button"
                      onClick={() => setSelectedDate(d.iso)}
                      className={`h-[76px] flex flex-col items-center justify-between py-2.5 rounded-2xl border transition-all cursor-pointer ${isSelected
                        ? 'bg-blue-600 text-white border-blue-400/70 shadow-md'
                        : isToday
                          ? 'bg-white/12 text-white border-blue-400/50'
                          : d.inMonth
                            ? 'bg-white/[0.06] hover:bg-white/[0.11] text-slate-200 border-white/[0.07]'
                            : 'bg-white/[0.025] hover:bg-white/[0.06] text-slate-400/60 border-white/[0.04]'
                        }`}
                    >
                      <span
                        className={`text-[10px] font-bold uppercase tracking-wider leading-none ${isSelected ? 'text-blue-100' : d.inMonth ? 'text-slate-400' : 'text-slate-500'
                          }`}
                      >
                        {d.dayName}
                      </span>
                      <span className="text-[15px] font-extrabold tabular-nums leading-none">
                        {d.dayNum}
                      </span>
                      <div className="h-4 flex items-center justify-center">
                        {count > 0 && (
                          <span
                            className={`min-w-4 h-4 px-1 inline-flex items-center justify-center text-[9px] font-extrabold rounded-full leading-none tabular-nums ${isSelected
                              ? 'bg-white text-blue-700'
                              : 'bg-amber-400 text-[#0B1B3D]'
                              }`}
                          >
                            {count}
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}

            {/* Full Month Grid View */}
            {viewMode === 'month' && (
              <div className="space-y-1.5">
                <div className="grid grid-cols-7 gap-1 text-center">
                  {WEEKDAY_HEADERS.map((wd) => (
                    <div
                      key={wd}
                      className="text-[10px] font-bold uppercase tracking-wider text-slate-400 py-1"
                    >
                      {wd}
                    </div>
                  ))}
                </div>
                <div className="grid grid-cols-7 gap-1">
                  {monthCells.map((cell) => {
                    const isToday = cell.iso === todayStr;
                    const isSelected = cell.iso === selectedDate;
                    const count = countByDate[cell.iso] || 0;
                    return (
                      <button
                        key={cell.iso}
                        type="button"
                        onClick={() => setSelectedDate(cell.iso)}
                        className={`h-12 flex flex-col items-center justify-between py-1.5 rounded-xl border transition-all cursor-pointer ${isSelected
                          ? 'bg-blue-600 text-white border-blue-400/70 font-extrabold shadow-sm'
                          : isToday
                            ? 'bg-white/12 text-white border-blue-400/50 font-bold'
                            : cell.inMonth
                              ? 'bg-white/[0.06] hover:bg-white/[0.11] text-slate-100 border-white/[0.06]'
                              : 'bg-transparent text-slate-500/60 border-transparent hover:bg-white/[0.04]'
                          }`}
                      >
                        <span className="text-xs sm:text-[13px] tabular-nums leading-none">
                          {cell.dayNum}
                        </span>
                        <div className="h-3.5 flex items-center justify-center">
                          {count > 0 && (
                            <span
                              className={`min-w-3.5 h-3.5 px-1 inline-flex items-center justify-center text-[9px] font-extrabold rounded-full leading-none tabular-nums ${isSelected
                                ? 'bg-white text-blue-700'
                                : 'bg-amber-400 text-[#0B1B3D]'
                                }`}
                            >
                              {count}
                            </span>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* Desktop-Only: Schedule Summary */}
          <div className="hidden lg:block bg-white rounded-2xl border border-slate-200/90 shadow-2xs p-4 space-y-3.5">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-slate-900 text-xs uppercase tracking-wider">
                Schedule Summary
              </h3>
              <span className="text-[11px] font-semibold text-slate-400">
                {scopedFollowUps.length} total alerts
              </span>
            </div>

            <div className="grid grid-cols-3 gap-2">
              <div className="bg-blue-50/70 border border-blue-100 rounded-xl p-2.5 text-center">
                <div className="text-base font-extrabold text-blue-700 tabular-nums">{summaryCounts.upcoming}</div>
                <div className="text-[10px] font-bold text-blue-600 mt-0.5">Upcoming</div>
              </div>
              <div className="bg-rose-50/70 border border-rose-100 rounded-xl p-2.5 text-center">
                <div className="text-base font-extrabold text-rose-700 tabular-nums">{summaryCounts.overdue}</div>
                <div className="text-[10px] font-bold text-rose-600 mt-0.5">Missed</div>
              </div>
              <div className="bg-emerald-50/70 border border-emerald-100 rounded-xl p-2.5 text-center">
                <div className="text-base font-extrabold text-emerald-700 tabular-nums">{summaryCounts.completed}</div>
                <div className="text-[10px] font-bold text-emerald-600 mt-0.5">Called</div>
              </div>
            </div>
          </div>
        </div>

        {/* ── Right Column (Desktop): Follow-up Schedule List ── */}
        <div className="lg:col-span-7 xl:col-span-8 space-y-3.5">
          {/* ── Search + Agent Filter Toolbar ── */}
          <div className="bg-white rounded-2xl border border-slate-200/90 shadow-2xs p-3 flex flex-col sm:flex-row gap-2.5">
            <div className="relative flex-1 min-w-0">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search follow-ups by name, phone, or note (all dates)..."
                className="w-full h-9 pl-8 pr-8 rounded-xl border border-slate-200 bg-slate-50/70 focus:bg-white text-xs text-slate-900 placeholder:text-slate-400 outline-none focus:border-blue-500"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                  aria-label="Clear search"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {agentOptions.length > 1 && (
              <select
                value={selectedAgent}
                onChange={(e) => setSelectedAgent(e.target.value)}
                className="h-9 px-3 rounded-xl border border-slate-200 bg-slate-50/70 text-xs font-bold text-slate-700 outline-none focus:border-blue-500 cursor-pointer sm:w-52 shrink-0"
                aria-label="Filter follow-ups by agent"
              >
                <option value="all">All Agents ({roleScopedFollowUps.length})</option>
                {agentOptions.map(([agentName, cnt]) => (
                  <option key={agentName} value={agentName}>
                    {agentName} ({cnt})
                  </option>
                ))}
              </select>
            )}
          </div>

          {/* ── Section Heading + Status Filter Bar ── */}
          <div className="bg-white rounded-2xl border border-slate-200/90 shadow-2xs px-4 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="text-sm font-extrabold text-slate-900">
                {isSearching
                  ? 'Matching Follow-ups (All Dates)'
                  : selectedDate === todayStr
                    ? "Today's Schedule"
                    : selectedDateDisplay}
              </h3>
              <span className="inline-flex items-center justify-center min-w-5 h-5 px-1.5 rounded-full bg-slate-100 text-slate-700 text-[11px] font-bold tabular-nums">
                {followUpsForDate.length}
              </span>
              {overdueForDateCount > 0 && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-rose-100 text-rose-700 border border-rose-200 text-[10px] font-extrabold">
                  <AlertTriangle className="w-2.5 h-2.5" />
                  {overdueForDateCount} Missed
                </span>
              )}
            </div>

            <div className="flex items-center gap-1 bg-slate-100/90 p-1 rounded-xl self-start sm:self-auto overflow-x-auto max-w-full">
              {(
                [
                  { key: 'all', label: 'All', count: dateStatusCounts.all },
                  { key: 'overdue', label: 'Missed', count: dateStatusCounts.overdue },
                  { key: 'upcoming', label: 'Upcoming', count: dateStatusCounts.upcoming },
                  { key: 'completed', label: 'Called', count: dateStatusCounts.completed },
                ] as const
              ).map((tab) => {
                const active = statusFilter === tab.key;
                return (
                  <button
                    key={tab.key}
                    type="button"
                    onClick={() => setStatusFilter(tab.key)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-bold whitespace-nowrap transition-all cursor-pointer ${active
                      ? 'bg-[#0B1B3D] text-white shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                      }`}
                  >
                    {tab.label} ({tab.count})
                  </button>
                );
              })}
            </div>
          </div>

          {/* ── Bulk Reschedule Missed Banner ── */}
          {overdueForDateCount > 0 && onBulkRescheduleFollowUps && (
            <div className="bg-rose-50/80 border border-rose-200/90 rounded-2xl px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-bold text-rose-800">
                <ArrowRightCircle className="w-4 h-4 text-rose-600 shrink-0" />
                <span>
                  {pendingBulkMode
                    ? `Move ${overdueForDateCount} missed follow-up${overdueForDateCount === 1 ? '' : 's'} to ${pendingBulkMode === 'today2h' ? 'Today (+2h)' : 'Tomorrow 11 AM'}?`
                    : `${overdueForDateCount} missed follow-up${overdueForDateCount === 1 ? '' : 's'} in this view`}
                </span>
              </div>
              {pendingBulkMode ? (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={handleConfirmBulkReschedule}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-bold cursor-pointer"
                  >
                    <CheckCheck className="w-3.5 h-3.5" />
                    Confirm Move
                  </button>
                  <button
                    type="button"
                    onClick={() => setPendingBulkMode(null)}
                    className="px-2.5 py-1 rounded-lg bg-white border border-slate-200 text-[11px] font-bold text-slate-600 hover:bg-slate-50 cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <div className="flex items-center gap-1.5 flex-wrap">
                  <button
                    type="button"
                    onClick={() => setPendingBulkMode('today2h')}
                    className="px-2.5 py-1 rounded-lg bg-white hover:bg-rose-100/70 border border-rose-200 text-[11px] font-bold text-rose-700 cursor-pointer"
                  >
                    Move All → Today (+2h)
                  </button>
                  <button
                    type="button"
                    onClick={() => setPendingBulkMode('tomorrow11')}
                    className="px-2.5 py-1 rounded-lg bg-white hover:bg-rose-100/70 border border-rose-200 text-[11px] font-bold text-rose-700 cursor-pointer"
                  >
                    Move All → Tomorrow 11 AM
                  </button>
                </div>
              )}
            </div>
          )}

          {/* ── Follow-up Cards ── */}
          {filteredFollowUps.length === 0 ? (
            <div className="bg-white rounded-3xl border border-slate-200/90 shadow-2xs p-10 text-center text-slate-400 text-sm">
              <Calendar className="w-8 h-8 text-slate-200 mx-auto mb-3" />
              {followUpsForDate.length === 0
                ? `No follow-ups scheduled for ${selectedDate === todayStr ? 'today' : selectedDateDisplay}.`
                : 'No follow-ups match the selected filter.'}
            </div>
          ) : (
            <div className="space-y-3">
              {filteredFollowUps.map((f) => {
                const isOverdue = f.status === 'overdue';
                const isDone = f.status === 'completed';
                const isFocused = Boolean(highlightedLeadId) && f.id === highlightedLeadId;
                return (
                  <div
                    key={f.id}
                    id={`followup-card-${f.id}`}
                    className={`relative bg-white rounded-2xl border shadow-2xs overflow-hidden transition-all ${isFocused
                        ? 'border-blue-500 ring-2 ring-blue-500/35 shadow-md'
                        : isOverdue
                          ? 'border-rose-200/90'
                          : isDone
                            ? 'border-emerald-200/90'
                            : 'border-slate-200/90'
                      }`}
                  >
                    {/* Status Accent Bar */}
                    <div
                      className={`absolute left-0 top-0 bottom-0 w-1 ${isOverdue
                        ? 'bg-rose-500'
                        : isDone
                          ? 'bg-emerald-500'
                          : 'bg-blue-600'
                        }`}
                    />

                    <div className="p-4 pl-5 space-y-3">
                      {/* Top Row: Lead Name, Status Pill & Scheduled Time */}
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <button
                              type="button"
                              onClick={() => onViewHistory?.({ name: f.leadName, phone: f.phone })}
                              className="font-extrabold text-slate-900 hover:text-blue-600 text-sm sm:text-[15px] truncate cursor-pointer transition-colors text-left"
                              title="View Customer Call History"
                            >
                              {f.leadName}
                            </button>
                            {f.hot && (
                              <Star className="w-3.5 h-3.5 text-amber-500 fill-amber-400 shrink-0" />
                            )}
                            {isOverdue && (
                              <span className="inline-flex items-center gap-1 text-[10px] font-extrabold uppercase px-2 py-0.5 rounded-full bg-rose-100 text-rose-700 border border-rose-200">
                                Missed · {f.overdueLabel}
                              </span>
                            )}
                            {!isOverdue && !isDone && (
                              <span className="inline-flex items-center text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 border border-blue-200">
                                Scheduled
                              </span>
                            )}
                            {isDone && (
                              <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700 border border-emerald-200">
                                <CheckCircle className="w-2.5 h-2.5" />
                                {f.lastSyncedCallAt
                                  ? `Called ${new Date(f.lastSyncedCallAt).toLocaleTimeString('en-IN', {
                                    hour: '2-digit',
                                    minute: '2-digit',
                                    hour12: true,
                                    timeZone: 'Asia/Kolkata',
                                  })}${f.lastSyncedCallDurationSec ? ` (${f.lastSyncedCallDurationSec}s)` : ''}`
                                  : 'Called'}
                              </span>
                            )}
                          </div>

                          {/* Metadata Row: Phone + Assigned Agent + Date (when searching/overdue) + Trust Score */}
                          <div className="flex items-center gap-2.5 flex-wrap text-xs text-slate-500">
                            <span className="font-mono font-medium text-slate-600">{f.phone}</span>
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 text-slate-600 text-[11px] font-semibold">
                              <User className="w-3 h-3 text-slate-400" />
                              {f.agent.split(' ')[0]}
                            </span>
                            {(isSearching || f.date !== selectedDate) && (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 text-[11px] font-semibold">
                                <Calendar className="w-3 h-3 text-slate-400" />
                                {f.date}
                              </span>
                            )}
                            <TrustScoreBar score={f.trustScore} compact />
                          </div>
                        </div>

                        {/* Time Badge */}
                        <span
                          className={`shrink-0 inline-flex items-center gap-1.5 text-xs font-extrabold border px-2.5 py-1.5 rounded-xl whitespace-nowrap ${isOverdue
                            ? 'text-rose-700 bg-rose-50 border-rose-200'
                            : isDone
                              ? 'text-emerald-700 bg-emerald-50 border-emerald-200'
                              : 'text-blue-700 bg-blue-50 border-blue-200'
                            }`}
                        >
                          <Clock className="w-3.5 h-3.5 shrink-0" />
                          {f.time}
                        </span>
                      </div>

                      {/* Note Box */}
                      <div className="bg-slate-50/90 border border-slate-100 rounded-xl px-3 py-2 text-xs text-slate-700 leading-relaxed">
                        {f.note}
                      </div>

                      {/* Inline Reschedule Panel */}
                      {renderReschedulePanel(f)}

                      {/* Quick Stage / Close Panel */}
                      {stageMenuId === f.id && onUpdateLeadStage && (
                        <div className="bg-slate-50 border border-slate-200/90 rounded-2xl p-3 space-y-2.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="inline-flex items-center gap-1.5 text-[11px] font-extrabold text-slate-800">
                              <SlidersHorizontal className="w-3.5 h-3.5 text-blue-600" />
                              Mark Outcome (Required to Clear Follow-up)
                            </span>
                            <button
                              type="button"
                              onClick={() => {
                                setStageMenuId(null);
                                setPendingClearOutcome(null);
                                setClosingReason('');
                              }}
                              className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-white cursor-pointer"
                              aria-label="Close stage updater"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {QUICK_STAGE_OPTIONS.map((opt) => {
                              const isPending = pendingClearOutcome?.label === opt.label;
                              return (
                                <button
                                  key={opt.label}
                                  type="button"
                                  onClick={() => {
                                    if (!opt.clearFollowUp) {
                                      onUpdateLeadStage(f.id, opt.disposition, false);
                                      setStageMenuId(null);
                                      setPendingClearOutcome(null);
                                      setClosingReason('');
                                      return;
                                    }
                                    setPendingClearOutcome(opt);
                                    setClosingReason('');
                                  }}
                                  className={`px-2.5 py-1.5 rounded-xl border text-[11px] font-bold transition-colors cursor-pointer ${isPending ? 'ring-2 ring-blue-500 border-blue-500 ' : ''}${opt.tone}`}
                                >
                                  {opt.label}
                                </button>
                              );
                            })}
                          </div>

                          {pendingClearOutcome && (
                            <div className="bg-white border border-slate-200 rounded-xl p-2.5 space-y-2.5">
                              {pendingClearOutcome.supportsRetry && onRescheduleFollowUp && (
                                <div className="bg-blue-50/70 border border-blue-200/80 rounded-xl p-2.5 space-y-2">
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="text-[11px] font-extrabold text-blue-900">
                                      1-Tap Retry Callback (Keeps in Follow-ups)
                                    </span>
                                  </div>
                                  <div className="grid grid-cols-3 gap-1.5">
                                    <button
                                      type="button"
                                      onClick={() => {
                                        const d = new Date();
                                        d.setHours(d.getHours() + 2);
                                        const mins = Math.ceil(d.getMinutes() / 15) * 15;
                                        d.setMinutes(mins, 0, 0);
                                        const targetDate = toIsoDate(d);
                                        const targetTime = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
                                        onRescheduleFollowUp(f.id, {
                                          date: targetDate,
                                          time: targetTime,
                                          note: f.note?.includes('RNR') ? f.note : `RNR — retry scheduled (${f.note || 'callback'})`,
                                        });
                                        setPendingClearOutcome(null);
                                        setClosingReason('');
                                        setStageMenuId(null);
                                      }}
                                      className="px-1.5 py-1.5 rounded-lg bg-white hover:bg-blue-100/70 border border-blue-200 text-[10px] sm:text-[11px] font-bold text-blue-700 text-center whitespace-nowrap truncate cursor-pointer"
                                    >
                                      Retry in 2h
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        const d = new Date();
                                        d.setDate(d.getDate() + 1);
                                        const targetDate = toIsoDate(d);
                                        onRescheduleFollowUp(f.id, {
                                          date: targetDate,
                                          time: '11:00',
                                          note: f.note?.includes('RNR') ? f.note : `RNR — retry tomorrow (${f.note || 'callback'})`,
                                        });
                                        setPendingClearOutcome(null);
                                        setClosingReason('');
                                        setStageMenuId(null);
                                      }}
                                      className="px-1.5 py-1.5 rounded-lg bg-white hover:bg-blue-100/70 border border-blue-200 text-[10px] sm:text-[11px] font-bold text-blue-700 text-center whitespace-nowrap truncate cursor-pointer"
                                    >
                                      Tomorrow 11 AM
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setPendingClearOutcome(null);
                                        setClosingReason('');
                                        setStageMenuId(null);
                                        openReschedule(f);
                                      }}
                                      className="px-1.5 py-1.5 rounded-lg bg-white hover:bg-slate-100 border border-slate-200 text-[10px] sm:text-[11px] font-bold text-slate-700 text-center whitespace-nowrap truncate cursor-pointer"
                                    >
                                      Custom Date
                                    </button>
                                  </div>
                                </div>
                              )}
                              <div className="text-[11px] font-bold text-slate-700">
                                {pendingClearOutcome.supportsRetry ? (
                                  <>
                                    Or <span className="text-rose-700">Move to RNR Pool (No Alarm)</span> — enter reason:
                                  </>
                                ) : (
                                  <>
                                    Closing as <span className="text-[#0B1B3D]">{pendingClearOutcome.label}</span> — enter a short reason:
                                  </>
                                )}
                              </div>
                              {pendingClearOutcome.quickReasons && (
                                <div className="flex flex-wrap gap-1">
                                  {pendingClearOutcome.quickReasons.map((reasonText) => (
                                    <button
                                      key={reasonText}
                                      type="button"
                                      onClick={() => setClosingReason(reasonText)}
                                      className={`px-2 py-0.5 rounded-lg border text-[10px] font-semibold cursor-pointer transition-colors ${closingReason === reasonText
                                        ? 'bg-blue-600 text-white border-blue-600'
                                        : 'bg-slate-50 hover:bg-slate-100 text-slate-600 border-slate-200'
                                        }`}
                                    >
                                      {reasonText}
                                    </button>
                                  ))}
                                </div>
                              )}
                              <input
                                type="text"
                                value={closingReason}
                                onChange={(e) => setClosingReason(e.target.value)}
                                placeholder="Why is this follow-up being closed? (min 3 chars)"
                                className="w-full h-8 px-2.5 rounded-lg border border-slate-200 text-xs text-slate-900 outline-none focus:border-blue-500"
                              />
                              <div className="flex items-center justify-end gap-2">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setPendingClearOutcome(null);
                                    setClosingReason('');
                                  }}
                                  className="px-2.5 py-1 rounded-lg border border-slate-200 text-[11px] font-bold text-slate-600 hover:bg-slate-50 cursor-pointer"
                                >
                                  Back
                                </button>
                                <button
                                  type="button"
                                  disabled={closingReason.trim().length < 3}
                                  onClick={() => {
                                    onUpdateLeadStage(
                                      f.id,
                                      pendingClearOutcome.disposition,
                                      true,
                                      closingReason.trim()
                                    );
                                    setPendingClearOutcome(null);
                                    setClosingReason('');
                                    setStageMenuId(null);
                                  }}
                                  className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-[#0B1B3D] hover:bg-[#163168] text-white text-[11px] font-bold disabled:opacity-45 cursor-pointer"
                                >
                                  <Check className="w-3 h-3 text-emerald-400" />
                                  Save Outcome &amp; Clear
                                </button>
                              </div>
                            </div>
                          )}

                          {currentUser.role === 'admin' && !pendingClearOutcome && (
                            <div className="flex items-center justify-between pt-1 border-t border-slate-200/70">
                              <span className="text-[10px] text-slate-400">
                                Employees must select an outcome above to clear.
                              </span>
                              <button
                                type="button"
                                onClick={() => {
                                  onUpdateLeadStage(f.id, undefined, true, 'Cleared by Admin');
                                  setStageMenuId(null);
                                }}
                                className="text-[10px] font-bold text-slate-500 hover:text-rose-600 underline cursor-pointer"
                              >
                                Admin Force Clear
                              </button>
                            </div>
                          )}
                        </div>
                      )}

                      {/* Footer Action Bar */}
                      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 pt-0.5">
                        <button
                          type="button"
                          onClick={() => {
                            if (onCallLead) {
                              onCallLead({ name: f.leadName, phone: f.phone });
                            } else {
                              window.location.href = `tel:${f.phone.replace(/[^\d+]/g, '')}`;
                            }
                          }}
                          className={`h-9 flex items-center justify-center gap-1.5 text-xs font-bold rounded-xl transition-colors cursor-pointer ${isOverdue
                            ? 'bg-rose-600 hover:bg-rose-500 active:bg-rose-700 text-white'
                            : 'bg-blue-50 hover:bg-blue-100 active:bg-blue-200 text-blue-700 border border-blue-200'
                            }`}
                        >
                          <Phone className="w-3.5 h-3.5" />
                          Call Now
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            const msg = encodeURIComponent(
                              `Hi ${f.leadName}, following up regarding your ${INDUSTRY_UI.inquiryNoun} at ${BRAND.crmLabel}.`
                            );
                            window.open(`https://wa.me/${f.phone.replace(/\D/g, '')}?text=${msg}`, '_blank');
                          }}
                          className="h-9 flex items-center justify-center gap-1.5 bg-emerald-50 hover:bg-emerald-100 active:bg-emerald-200 text-emerald-700 border border-emerald-200 text-xs font-bold rounded-xl transition-colors cursor-pointer"
                        >
                          <MessageCircle className="w-3.5 h-3.5" />
                          WhatsApp
                        </button>

                        {onRescheduleFollowUp && (
                          <button
                            type="button"
                            onClick={() => openReschedule(f)}
                            className={`h-9 flex items-center justify-center gap-1.5 rounded-xl border text-xs font-bold transition-colors cursor-pointer ${editingId === f.id
                              ? 'bg-blue-600 text-white border-blue-600'
                              : 'bg-blue-50/80 hover:bg-blue-100 text-blue-700 border-blue-200/80'
                              }`}
                          >
                            <CalendarClock className="w-3.5 h-3.5" />
                            Reschedule
                          </button>
                        )}

                        {onViewHistory && (
                          <button
                            type="button"
                            onClick={() => onViewHistory({ name: f.leadName, phone: f.phone })}
                            className="h-9 flex items-center justify-center gap-1.5 rounded-xl border bg-slate-50 hover:bg-slate-100 border-slate-200 text-slate-700 text-xs font-bold transition-colors cursor-pointer"
                            title="View 1st, 2nd, 3rd Call History"
                          >
                            <History className="w-3.5 h-3.5" />
                            History
                          </button>
                        )}

                        {onUpdateLeadStage && (
                          <button
                            type="button"
                            onClick={() => {
                              setPendingClearOutcome(null);
                              setClosingReason('');
                              setStageMenuId((prev) => (prev === f.id ? null : f.id));
                            }}
                            className={`h-9 flex items-center justify-center gap-1.5 rounded-xl border text-xs font-bold transition-colors cursor-pointer col-span-2 sm:col-span-1 ${stageMenuId === f.id
                              ? 'bg-[#0B1B3D] text-white border-[#0B1B3D]'
                              : 'bg-slate-50 hover:bg-slate-100 border-slate-200 text-slate-700'
                              }`}
                            title="Update Lead Stage or Close Follow-up"
                          >
                            <SlidersHorizontal className="w-3.5 h-3.5" />
                            Outcome
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
