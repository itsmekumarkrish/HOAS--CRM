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
} from 'lucide-react';
import TrustScoreBar from '@/components/TrustScoreBar';
import CustomSelect from '@/components/CustomSelect';
import { CallLog, CRMUser, Lead, RunoDisposition } from '@/types/crm';
import { getScopedUsersForActor, matchesScopedUser } from '@/lib/permissions';
import {
  computeFollowUpDateCounts,
  computeFollowUpItems,
  FollowUpAlertItem,
  formatTimeDisplay,
  getCurrentIstDateTimeStrings,
  getFollowUpDisplayDate,
  getFuturePmAlternative,
  getFuturePresetSchedule,
  isScheduleInPastIst,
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
  dotClass: string;
  quickReasons?: string[];
}

const QUICK_STAGE_OPTIONS: QuickStageOption[] = [
  {
    label: 'Hot / Interested',
    disposition: 'interested_hot',
    dotClass: 'bg-amber-500',
  },
  {
    label: 'Visit Booked',
    disposition: 'site_visit_scheduled',
    dotClass: 'bg-violet-500',
  },
  {
    label: 'RNR / Busy',
    disposition: 'rnr',
    clearFollowUp: true,
    supportsRetry: true,
    dotClass: 'bg-[#0B1B3D]',
    quickReasons: ['Unreachable', 'Switched off', 'Customer will call back'],
  },
  {
    label: 'Budget Issue',
    disposition: 'budget_mismatch',
    clearFollowUp: true,
    dotClass: 'bg-orange-500',
    quickReasons: ['Budget too low', 'Loan not approved', 'Different price range'],
  },
  {
    label: 'Not Interested',
    disposition: 'not_interested',
    clearFollowUp: true,
    dotClass: 'bg-rose-500',
    quickReasons: ['Not interested', 'Bought elsewhere', 'Wrong number'],
  },
  {
    label: 'Paid / Closed',
    disposition: 'closed_won',
    clearFollowUp: true,
    dotClass: 'bg-emerald-500',
    quickReasons: ['Payment received', 'Deal closed'],
  },
];

const QUICK_TIME_SLOTS: { value: string; label: string }[] = [
  { value: '11:00', label: '11:00 AM' },
  { value: '14:00', label: '02:00 PM' },
  { value: '16:30', label: '04:30 PM' },
  { value: '18:00', label: '06:00 PM' },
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
  const [stageMenuId, setStageMenuId] = useState<string | null>(null);
  const [pendingClearOutcome, setPendingClearOutcome] = useState<QuickStageOption | null>(null);
  const [rnrSubTab, setRnrSubTab] = useState<'retry' | 'stop'>('retry');
  const [rnrPickDateOpen, setRnrPickDateOpen] = useState(false);
  const [closingReason, setClosingReason] = useState('');
  const [highlightedLeadId, setHighlightedLeadId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [rescheduleDate, setRescheduleDate] = useState<string>('');
  const [rescheduleTime, setRescheduleTime] = useState<string>('11:00');
  const [rescheduleNote, setRescheduleNote] = useState<string>('');

  const initRescheduleDraft = (f: FollowUpAlertItem, defaultTomorrow = false) => {
    const parsed = parseTimeTo24h(f.time);
    const tomorrowPreset = getFuturePresetSchedule('tomorrow11');
    const candidateDate = defaultTomorrow ? tomorrowPreset.date : f.date || todayStr;
    const candidateTime = defaultTomorrow
      ? tomorrowPreset.time
      : `${String(parsed.hours).padStart(2, '0')}:${String(parsed.minutes).padStart(2, '0')}`;
    if (isScheduleInPastIst(candidateDate, candidateTime)) {
      setRescheduleDate(tomorrowPreset.date);
      setRescheduleTime(tomorrowPreset.time);
    } else {
      setRescheduleDate(candidateDate);
      setRescheduleTime(candidateTime);
    }
    setRescheduleNote(f.note || '');
  };

  const openReschedule = (f: FollowUpAlertItem) => {
    if (editingId === f.id) {
      setEditingId(null);
      return;
    }
    setStageMenuId(null);
    setPendingClearOutcome(null);
    setRnrPickDateOpen(false);
    setEditingId(f.id);
    initRescheduleDraft(f, false);
  };

  const scheduleRelativeRetry = (f: FollowUpAlertItem, mode: 'plus2h' | 'tomorrow11') => {
    if (!onRescheduleFollowUp) return;
    const next = getFuturePresetSchedule(mode);
    onRescheduleFollowUp(f.id, {
      date: next.date,
      time: next.time,
      note: f.note?.includes('RNR')
        ? f.note
        : mode === 'plus2h'
          ? `RNR — retry scheduled (${f.note || 'callback'})`
          : `RNR — retry tomorrow (${f.note || 'callback'})`,
    });
    setPendingClearOutcome(null);
    setClosingReason('');
    setRnrPickDateOpen(false);
    setStageMenuId(null);
  };

  const applyQuickPreset = (mode: 'plus2h' | 'tomorrow11' | 'plus3days') => {
    const next = getFuturePresetSchedule(mode);
    setRescheduleDate(next.date);
    setRescheduleTime(next.time);
  };

  const handleSaveReschedule = (f: FollowUpAlertItem, fallbackNotePrefix?: string) => {
    if (!onRescheduleFollowUp || !rescheduleDate) return;
    const cleanTime = rescheduleTime || '11:00';
    if (isScheduleInPastIst(rescheduleDate, cleanTime)) return;
    const rawNote = rescheduleNote.trim() || f.note || 'Follow-up call';
    const finalNote =
      fallbackNotePrefix && !rawNote.includes(fallbackNotePrefix)
        ? `${fallbackNotePrefix} (${rawNote})`
        : rawNote;
    onRescheduleFollowUp(f.id, {
      date: rescheduleDate,
      time: cleanTime,
      note: finalNote,
    });
    setEditingId(null);
    setStageMenuId(null);
    setPendingClearOutcome(null);
    setRnrPickDateOpen(false);
    if (rescheduleDate !== selectedDate) {
      const [y, m, d] = rescheduleDate.split('-').map(Number);
      setSelectedDate(rescheduleDate);
      if (y && m && d) setAnchorDate(new Date(y, m - 1, d));
    }
  };

  const renderFlatDateTimeFields = (f: FollowUpAlertItem, notePlaceholder: string, prefix?: string) => {
    const { date: minTodayDate, time: nowIstTime } = getCurrentIstDateTimeStrings();
    const isPastTime = isScheduleInPastIst(rescheduleDate, rescheduleTime || '11:00');
    return (
    <div className="pt-2 space-y-2 border-t border-slate-100">
      <div className="grid grid-cols-2 gap-2">
        <div>
          <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1">
            Date
          </label>
          <input
            type="date"
            min={minTodayDate}
            value={rescheduleDate}
            onChange={(e) => setRescheduleDate(e.target.value)}
            className="w-full h-9 rounded-xl border border-slate-200 bg-slate-50/70 focus:bg-white px-2.5 text-xs font-semibold text-slate-900 outline-none focus:border-blue-500"
          />
        </div>
        <div>
          <label className="flex items-center justify-between text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1">
            <span>Time</span>
            {rescheduleTime && (
              <span className={`text-[10px] font-extrabold ${isPastTime ? 'text-rose-600' : 'text-blue-700'}`}>
                {formatTimeDisplay(rescheduleTime)}
              </span>
            )}
          </label>
          <input
            type="time"
            min={rescheduleDate === minTodayDate ? nowIstTime : undefined}
            value={rescheduleTime}
            onChange={(e) => setRescheduleTime(e.target.value)}
            className="w-full h-9 rounded-xl border border-slate-200 bg-slate-50/70 focus:bg-white px-2.5 text-xs font-semibold text-slate-900 outline-none focus:border-blue-500"
          />
        </div>
      </div>

      <div className="flex items-center gap-1.5 flex-wrap">
        <span className="text-[11px] font-semibold text-slate-400 mr-0.5">Quick time:</span>
        {QUICK_TIME_SLOTS.map((slot) => {
          const slotPast = rescheduleDate === minTodayDate && slot.value < nowIstTime;
          return (
          <button
            key={slot.value}
            type="button"
            disabled={slotPast}
            onClick={() => setRescheduleTime(slot.value)}
            className={`px-2 py-0.5 rounded-md text-[11px] font-semibold transition-colors ${slotPast
              ? 'bg-slate-100 text-slate-300 cursor-not-allowed line-through'
              : rescheduleTime === slot.value
                ? 'bg-blue-600 text-white cursor-pointer'
                : 'bg-slate-100 hover:bg-blue-50 hover:text-blue-700 text-slate-700 cursor-pointer'
              }`}
          >
            {slot.label}
          </button>
          );
        })}
      </div>

      {isPastTime && (() => {
        const pmAlt = getFuturePmAlternative(rescheduleDate, rescheduleTime || '11:00');
        return (
          <div className="text-[11px] font-bold text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-2.5 py-2 flex items-center justify-between gap-2 flex-wrap">
            <span>
              {pmAlt
                ? `${rescheduleTime} is ${formatTimeDisplay(rescheduleTime)} (past). Did you mean ${pmAlt.label}?`
                : 'Past time not allowed — please select a future time for today or a future date.'}
            </span>
            {pmAlt && (
              <button
                type="button"
                onClick={() => setRescheduleTime(pmAlt.pmTime)}
                className="px-2.5 py-1 rounded-lg bg-[#0B1B3D] hover:bg-[#163168] text-white text-[10px] font-extrabold cursor-pointer shrink-0"
              >
                Switch to {pmAlt.label}
              </button>
            )}
          </div>
        );
      })()}

      <div className="flex gap-1.5">
        <input
          type="text"
          value={rescheduleNote}
          onChange={(e) => setRescheduleNote(e.target.value)}
          placeholder={notePlaceholder}
          className="flex-1 h-9 rounded-xl border border-slate-200 bg-slate-50/70 focus:bg-white px-3 text-xs text-slate-900 outline-none focus:border-blue-500"
        />
        <button
          type="button"
          onClick={() => handleSaveReschedule(f, prefix)}
          disabled={!rescheduleDate || isPastTime}
          className="inline-flex items-center gap-1 px-4 h-9 rounded-xl bg-[#0B1B3D] hover:bg-[#163168] text-white text-xs font-bold shrink-0 cursor-pointer disabled:opacity-50"
        >
          <Check className="w-3.5 h-3.5 text-emerald-400" />
          Save Date
        </button>
      </div>
    </div>
    );
  };

  const renderReschedulePanel = (f: FollowUpAlertItem) => {
    if (editingId !== f.id || !onRescheduleFollowUp) return null;
    return (
      <div className="pt-2.5 border-t border-slate-100 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-bold text-slate-800">Reschedule Follow-up</span>
          <button
            type="button"
            onClick={() => setEditingId(null)}
            className="text-xs font-semibold text-slate-400 hover:text-slate-700 cursor-pointer"
            aria-label="Close reschedule editor"
          >
            ✕
          </button>
        </div>

        <div className="grid grid-cols-3 gap-1.5">
          <button
            type="button"
            onClick={() => applyQuickPreset('plus2h')}
            className="py-1.5 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200/80 text-xs font-bold cursor-pointer"
          >
            +2 Hours
          </button>
          <button
            type="button"
            onClick={() => applyQuickPreset('tomorrow11')}
            className="py-1.5 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200/80 text-xs font-bold cursor-pointer"
          >
            Tmrw 11 AM
          </button>
          <button
            type="button"
            onClick={() => applyQuickPreset('plus3days')}
            className="py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold cursor-pointer"
          >
            +3 Days
          </button>
        </div>

        {renderFlatDateTimeFields(f, 'Reason or next callback step…')}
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

  const overdueForDateCount = useMemo(
    () => followUpsForDate.filter((f) => f.status === 'overdue').length,
    [followUpsForDate]
  );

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
              <div className="sm:w-52 shrink-0">
                <CustomSelect
                  value={selectedAgent}
                  onChange={setSelectedAgent}
                  menuTitle="Filter by Agent"
                  ariaLabel="Filter follow-ups by agent"
                  menuAlign="right"
                  menuWidthClass="w-full sm:w-56"
                  buttonClassName="w-full h-9 px-3 rounded-xl border border-slate-200 bg-slate-50/70 hover:bg-white text-xs font-bold text-slate-700 flex items-center justify-between gap-2 outline-none focus:border-blue-500 cursor-pointer transition-colors"
                  options={[
                    {
                      value: 'all',
                      label: `All Agents (${roleScopedFollowUps.length})`,
                    },
                    ...agentOptions.map(([agentName, cnt]) => ({
                      value: agentName,
                      label: `${agentName} (${cnt})`,
                      avatar: agentName.trim().slice(0, 2).toUpperCase(),
                    })),
                  ]}
                />
              </div>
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

                    <div className="p-3.5 pl-4 space-y-3">
                      {/* Top Row: Lead Name, Status Pill & Scheduled Time */}
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <button
                              type="button"
                              onClick={() => onViewHistory?.({ name: f.leadName, phone: f.phone })}
                              className="font-bold text-slate-900 hover:text-blue-600 text-[15px] tracking-tight truncate cursor-pointer transition-colors text-left"
                              title="View Customer Call History"
                            >
                              {f.leadName}
                            </button>
                            {f.hot && (
                              <Star className="w-3.5 h-3.5 text-amber-500 fill-amber-400 shrink-0" />
                            )}
                            {isOverdue && (
                              <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-full bg-rose-100 text-rose-700">
                                Missed · {f.overdueLabel}
                              </span>
                            )}
                            {!isOverdue && !isDone && (
                              <span className="inline-flex items-center text-[11px] font-semibold px-2 py-0.5 rounded-full bg-blue-50 text-blue-700">
                                Scheduled
                              </span>
                            )}
                            {isDone && (
                              <span className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700">
                                <CheckCircle className="w-3 h-3" />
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

                          {/* Metadata Row: Phone · Agent · Date · Trust */}
                          <div className="flex items-center gap-2 flex-wrap text-xs text-slate-500">
                            <span className="font-mono font-medium text-slate-600">{f.phone}</span>
                            <span>·</span>
                            <span className="inline-flex items-center gap-1 font-medium text-slate-700">
                              <User className="w-3 h-3 text-slate-400" />
                              {f.agent.split(' ')[0]}
                            </span>
                            {(isSearching || f.date !== selectedDate) && (
                              <>
                                <span>·</span>
                                <span className="inline-flex items-center gap-1 font-medium text-slate-600">
                                  <Calendar className="w-3 h-3 text-slate-400" />
                                  {f.date}
                                </span>
                              </>
                            )}
                            <span>·</span>
                            <TrustScoreBar score={f.trustScore} compact />
                          </div>
                        </div>

                        {/* Time Badge */}
                        <span
                          className={`shrink-0 inline-flex items-center gap-1 text-xs font-bold px-2.5 py-1 rounded-lg whitespace-nowrap tabular-nums ${isOverdue
                            ? 'text-rose-700 bg-rose-50 border border-rose-200'
                            : isDone
                              ? 'text-emerald-700 bg-emerald-50 border border-emerald-200'
                              : 'text-slate-700 bg-slate-100'
                            }`}
                        >
                          <Clock className="w-3 h-3 shrink-0" />
                          {f.time}
                        </span>
                      </div>

                      {/* Clean Left-Border Note */}
                      <p className="border-l-2 border-slate-200 pl-2.5 text-xs text-slate-600 leading-relaxed">
                        {f.note}
                      </p>

                      {/* Flat Reschedule Panel */}
                      {renderReschedulePanel(f)}

                      {/* Flat Outcome Sheet */}
                      {stageMenuId === f.id && onUpdateLeadStage && (
                        <div className="pt-2.5 border-t border-slate-100 space-y-2.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-bold text-slate-800">Update Outcome</span>
                            <button
                              type="button"
                              onClick={() => {
                                setStageMenuId(null);
                                setPendingClearOutcome(null);
                                setRnrPickDateOpen(false);
                                setClosingReason('');
                              }}
                              className="text-xs font-semibold text-slate-400 hover:text-slate-700 cursor-pointer"
                              aria-label="Close stage updater"
                            >
                              ✕
                            </button>
                          </div>

                          {/* Uniform 2-Column Stage Grid */}
                          <div className="grid grid-cols-2 gap-1.5">
                            {QUICK_STAGE_OPTIONS.map((opt) => {
                              const isSelected = pendingClearOutcome?.label === opt.label;
                              return (
                                <button
                                  key={opt.label}
                                  type="button"
                                  onClick={() => {
                                    if (!opt.clearFollowUp) {
                                      onUpdateLeadStage(f.id, opt.disposition, false);
                                      setStageMenuId(null);
                                      setPendingClearOutcome(null);
                                      setRnrPickDateOpen(false);
                                      setClosingReason('');
                                      return;
                                    }
                                    setPendingClearOutcome(opt);
                                    setClosingReason('');
                                    setRnrPickDateOpen(false);
                                    if (opt.supportsRetry) {
                                      setRnrSubTab('retry');
                                      initRescheduleDraft(f, true);
                                    } else {
                                      setRnrSubTab('stop');
                                    }
                                  }}
                                  className={`flex items-center gap-2 px-3 py-2 rounded-xl text-xs transition-colors cursor-pointer text-left ${isSelected
                                    ? 'border-2 border-[#0B1B3D] bg-[#0B1B3D]/5 font-bold text-[#0B1B3D]'
                                    : 'border border-slate-200 bg-white hover:bg-slate-50 font-semibold text-slate-700'
                                    }`}
                                >
                                  <span className={`w-2 h-2 rounded-full shrink-0 ${opt.dotClass}`} />
                                  <span className="truncate">{opt.label}</span>
                                </button>
                              );
                            })}
                          </div>

                          {pendingClearOutcome && (
                            <div className="space-y-2 pt-1">
                              {pendingClearOutcome.supportsRetry && onRescheduleFollowUp && (
                                <div className="grid grid-cols-2 bg-slate-100 p-0.5 rounded-xl">
                                  <button
                                    type="button"
                                    onClick={() => setRnrSubTab('retry')}
                                    className={`py-1.5 rounded-lg text-xs cursor-pointer transition-all ${rnrSubTab === 'retry'
                                      ? 'bg-white text-slate-900 shadow-2xs font-bold'
                                      : 'text-slate-500 font-semibold hover:text-slate-700'
                                      }`}
                                  >
                                    Retry Later
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setRnrSubTab('stop');
                                      setRnrPickDateOpen(false);
                                    }}
                                    className={`py-1.5 rounded-lg text-xs cursor-pointer transition-all ${rnrSubTab === 'stop'
                                      ? 'bg-white text-slate-900 shadow-2xs font-bold'
                                      : 'text-slate-500 font-semibold hover:text-slate-700'
                                      }`}
                                  >
                                    Stop Alerts (RNR Pool)
                                  </button>
                                </div>
                              )}

                              {pendingClearOutcome.supportsRetry && rnrSubTab === 'retry' && onRescheduleFollowUp ? (
                                <div className="space-y-2">
                                  <div className="grid grid-cols-3 gap-1.5">
                                    <button
                                      type="button"
                                      onClick={() => scheduleRelativeRetry(f, 'plus2h')}
                                      className="py-2 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200/80 text-xs font-bold cursor-pointer"
                                    >
                                      +2 Hours
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => scheduleRelativeRetry(f, 'tomorrow11')}
                                      className="py-2 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200/80 text-xs font-bold cursor-pointer"
                                    >
                                      Tmrw 11 AM
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        if (!rnrPickDateOpen) initRescheduleDraft(f, true);
                                        setRnrPickDateOpen((prev) => !prev);
                                      }}
                                      className={`py-2 rounded-xl text-xs font-bold cursor-pointer transition-colors ${rnrPickDateOpen
                                        ? 'bg-[#0B1B3D] text-white'
                                        : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
                                        }`}
                                    >
                                      Pick Date
                                    </button>
                                  </div>
                                  {rnrPickDateOpen &&
                                    renderFlatDateTimeFields(f, 'Optional note (e.g. RNR retry)...', 'RNR — retry')}
                                </div>
                              ) : (
                                <div className="space-y-2">
                                  {pendingClearOutcome.quickReasons && (
                                    <div className="flex flex-wrap gap-1.5">
                                      {pendingClearOutcome.quickReasons.map((reasonText) => (
                                        <button
                                          key={reasonText}
                                          type="button"
                                          onClick={() => setClosingReason(reasonText)}
                                          className={`px-2.5 py-1 rounded-lg text-xs font-medium cursor-pointer transition-colors ${closingReason === reasonText
                                            ? 'bg-blue-600 text-white'
                                            : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
                                            }`}
                                        >
                                          {reasonText}
                                        </button>
                                      ))}
                                    </div>
                                  )}
                                  <div className="flex gap-1.5">
                                    <input
                                      type="text"
                                      value={closingReason}
                                      onChange={(e) => setClosingReason(e.target.value)}
                                      placeholder="Short reason (min 3 chars)..."
                                      className="flex-1 h-9 px-3 rounded-xl border border-slate-200 bg-slate-50/70 focus:bg-white text-xs text-slate-900 outline-none focus:border-blue-500"
                                    />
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
                                        setRnrPickDateOpen(false);
                                        setClosingReason('');
                                        setStageMenuId(null);
                                      }}
                                      className="px-3.5 h-9 rounded-xl bg-[#0B1B3D] hover:bg-[#163168] text-white text-xs font-bold shrink-0 disabled:opacity-40 cursor-pointer"
                                    >
                                      Save &amp; Clear
                                    </button>
                                  </div>
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      )}

                      {/* Balanced Action Footer (2 Primary + 3 Compact Secondary) */}
                      <div className="pt-2 border-t border-slate-100 space-y-1.5">
                        <div className="grid grid-cols-2 gap-1.5">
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
                              ? 'bg-rose-50 hover:bg-rose-100 active:bg-rose-200 text-rose-700 border border-rose-200'
                              : 'bg-blue-50 hover:bg-blue-100 active:bg-blue-200 text-blue-700 border border-blue-200/80'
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
                            className="h-9 flex items-center justify-center gap-1.5 bg-emerald-50 hover:bg-emerald-100 active:bg-emerald-200 text-emerald-700 border border-emerald-200/80 text-xs font-bold rounded-xl transition-colors cursor-pointer"
                          >
                            <MessageCircle className="w-3.5 h-3.5" />
                            WhatsApp
                          </button>
                        </div>

                        <div className="grid grid-cols-3 gap-1.5">
                          {onRescheduleFollowUp && (
                            <button
                              type="button"
                              onClick={() => openReschedule(f)}
                              className={`h-8 flex items-center justify-center gap-1 rounded-xl border text-xs font-semibold transition-colors cursor-pointer ${editingId === f.id
                                ? 'bg-blue-600 text-white border-blue-600 font-bold'
                                : 'bg-slate-50 hover:bg-slate-100 text-slate-700 border-slate-200/80'
                                }`}
                            >
                              <CalendarClock className="w-3 h-3" />
                              Reschedule
                            </button>
                          )}

                          {onViewHistory && (
                            <button
                              type="button"
                              onClick={() => onViewHistory({ name: f.leadName, phone: f.phone })}
                              className="h-8 flex items-center justify-center gap-1 rounded-xl border bg-slate-50 hover:bg-slate-100 border-slate-200/80 text-slate-700 text-xs font-semibold transition-colors cursor-pointer"
                              title="View 1st, 2nd, 3rd Call History"
                            >
                              <History className="w-3 h-3" />
                              History
                            </button>
                          )}

                          {onUpdateLeadStage && (
                            <button
                              type="button"
                              onClick={() => {
                                setEditingId(null);
                                setPendingClearOutcome(null);
                                setRnrPickDateOpen(false);
                                setClosingReason('');
                                setStageMenuId((prev) => (prev === f.id ? null : f.id));
                              }}
                              className={`h-8 flex items-center justify-center gap-1 rounded-xl border text-xs transition-colors cursor-pointer ${stageMenuId === f.id
                                ? 'bg-[#0B1B3D] text-white border-[#0B1B3D] font-bold'
                                : 'bg-slate-50 hover:bg-slate-100 border-slate-200/80 text-slate-700 font-semibold'
                                }`}
                              title="Update Lead Stage or Close Follow-up"
                            >
                              <SlidersHorizontal className="w-3 h-3" />
                              {stageMenuId === f.id ? 'Outcome ▴' : 'Outcome ▾'}
                            </button>
                          )}
                        </div>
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
