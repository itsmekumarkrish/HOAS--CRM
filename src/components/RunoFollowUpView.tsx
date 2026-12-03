'use client';

import React, { useEffect, useMemo, useState } from 'react';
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
} from 'lucide-react';
import { CallLog, CRMUser, Lead } from '@/types/crm';
import {
  computeFollowUpItems,
  FollowUpAlertItem,
  parseTimeTo24h,
  toIsoDate,
} from '@/lib/followUps';

const WEEKDAY_HEADERS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

interface RunoFollowUpViewProps {
  currentUser: CRMUser;
  leads: Lead[];
  calls?: CallLog[];
  onCallLead?: (target: { name?: string; phone: string }) => void;
  onViewHistory?: (target: { name?: string; phone: string }) => void;
  onRescheduleFollowUp?: (
    leadId: string,
    nextFollowUp: { date: string; time: string; note: string }
  ) => void;
}

export default function RunoFollowUpView({
  currentUser,
  leads,
  calls = [],
  onCallLead,
  onViewHistory,
  onRescheduleFollowUp,
}: RunoFollowUpViewProps) {
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const todayStr = useMemo(() => toIsoDate(new Date(nowMs)), [nowMs]);
  const [selectedDate, setSelectedDate] = useState<string>(() => toIsoDate(new Date()));
  const [viewMode, setViewMode] = useState<'week' | 'month'>('week');
  const [anchorDate, setAnchorDate] = useState<Date>(() => new Date());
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
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-[#0B1B3D] hover:bg-[#142b5c] text-white text-[11px] font-bold shadow-2xs cursor-pointer disabled:opacity-50"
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

  // Derive follow-ups dynamically with call-sync & overdue comparison
  const dynamicFollowUps: FollowUpAlertItem[] = useMemo(() => {
    return computeFollowUpItems(leads, calls, nowMs);
  }, [leads, calls, nowMs]);

  const scopedFollowUps = useMemo(() => {
    return currentUser.role === 'admin'
      ? dynamicFollowUps
      : dynamicFollowUps.filter(
          (f) => f.agent.toLowerCase() === currentUser.name.toLowerCase()
        );
  }, [currentUser, dynamicFollowUps]);

  // Count follow-ups per date
  const countByDate = useMemo(() => {
    const map: Record<string, number> = {};
    for (const f of scopedFollowUps) {
      map[f.date] = (map[f.date] || 0) + 1;
    }
    return map;
  }, [scopedFollowUps]);

  const scheduledDates = useMemo(() => {
    return Object.entries(countByDate)
      .sort(([a], [b]) => a.localeCompare(b))
      .slice(0, 6);
  }, [countByDate]);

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

  const followUpsForDate = useMemo(() => {
    const rank = { overdue: 0, upcoming: 1, completed: 2 } as const;
    return scopedFollowUps
      .filter(
        (f) =>
          f.date === selectedDate ||
          (selectedDate === todayStr && f.status === 'overdue' && f.date < todayStr)
      )
      .sort((a, b) => {
        if (rank[a.status] !== rank[b.status]) return rank[a.status] - rank[b.status];
        return a.scheduledAtMs - b.scheduledAtMs;
      });
  }, [scopedFollowUps, selectedDate, todayStr]);

  const overdueForDateCount = useMemo(
    () => followUpsForDate.filter((f) => f.status === 'overdue').length,
    [followUpsForDate]
  );

  return (
    <div className="w-full max-w-md sm:max-w-2xl lg:max-w-7xl mx-auto space-y-4 pb-6">
      <div className="space-y-4 lg:grid lg:grid-cols-12 lg:gap-4 lg:space-y-0 lg:items-start">
      {/* ── Left Column (Desktop): Calendar + Quick Overview ── */}
      <div className="lg:col-span-5 space-y-4">
      {/* ── Calendar Card ── */}
      <div className="bg-[#0B1B3D] rounded-3xl p-4 sm:p-5 text-white shadow-lg space-y-4">
        {/* Top Row: Title + Month/Year + Controls */}
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2.5">
            <div className="p-2 bg-blue-500/20 rounded-xl border border-blue-400/20">
              <Calendar className="w-4 h-4 text-blue-300" />
            </div>
            <div>
              <h2 className="font-extrabold text-white text-sm sm:text-base leading-tight">
                {monthLabel}
              </h2>
              <p className="text-[11px] text-blue-300 font-medium">
                {followUpsForDate.length} follow-up{followUpsForDate.length === 1 ? '' : 's'} on{' '}
                {selectedDate === todayStr ? 'Today' : selectedDateDisplay}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            {selectedDate !== todayStr && (
              <button
                onClick={handleJumpToday}
                className="px-2.5 py-1.5 rounded-xl bg-blue-500/20 hover:bg-blue-500/30 border border-blue-400/30 text-[11px] font-bold text-blue-200 transition-colors cursor-pointer"
              >
                Today
              </button>
            )}

            {/* Week / Month Toggle */}
            <div className="flex items-center bg-white/10 rounded-xl p-0.5">
              <button
                onClick={() => setViewMode('week')}
                className={`flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all cursor-pointer ${
                  viewMode === 'week' ? 'bg-blue-500 text-white shadow' : 'text-blue-200 hover:text-white'
                }`}
              >
                <List className="w-3 h-3" />
                Week
              </button>
              <button
                onClick={() => setViewMode('month')}
                className={`flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all cursor-pointer ${
                  viewMode === 'month' ? 'bg-blue-500 text-white shadow' : 'text-blue-200 hover:text-white'
                }`}
              >
                <CalendarDays className="w-3 h-3" />
                Month
              </button>
            </div>

            {/* Prev / Next */}
            <button
              onClick={handlePrev}
              className="p-1.5 bg-white/10 hover:bg-white/20 rounded-xl transition-colors cursor-pointer"
              title={viewMode === 'week' ? 'Previous week' : 'Previous month'}
            >
              <ChevronLeft className="w-4 h-4 text-white" />
            </button>
            <button
              onClick={handleNext}
              className="p-1.5 bg-white/10 hover:bg-white/20 rounded-xl transition-colors cursor-pointer"
              title={viewMode === 'week' ? 'Next week' : 'Next month'}
            >
              <ChevronRight className="w-4 h-4 text-white" />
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
                  onClick={() => setSelectedDate(d.iso)}
                  className={`flex flex-col items-center justify-center py-2.5 rounded-2xl transition-all cursor-pointer relative ${
                    isSelected
                      ? 'bg-blue-500 text-white shadow-md ring-2 ring-blue-300/40'
                      : isToday
                      ? 'bg-white/15 text-white border border-blue-400/40'
                      : 'bg-white/5 text-blue-200 hover:bg-white/10'
                  }`}
                >
                  <span className="text-[10px] font-semibold uppercase tracking-wide opacity-80">
                    {d.dayName}
                  </span>
                  <span className="text-sm sm:text-base font-extrabold tabular-nums mt-0.5">
                    {d.dayNum}
                  </span>
                  <span
                    className={`mt-1 w-1.5 h-1.5 rounded-full ${
                      count > 0
                        ? isSelected
                          ? 'bg-white'
                          : 'bg-amber-400'
                        : 'bg-transparent'
                    }`}
                  />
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
                  className="text-[10px] font-bold uppercase tracking-wider text-blue-300/80 py-1"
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
                    onClick={() => setSelectedDate(cell.iso)}
                    className={`flex flex-col items-center justify-center py-2 rounded-xl transition-all cursor-pointer ${
                      isSelected
                        ? 'bg-blue-500 text-white font-extrabold shadow'
                        : isToday
                        ? 'bg-white/15 text-white border border-blue-400/50 font-bold'
                        : cell.inMonth
                        ? 'bg-white/5 text-blue-100 hover:bg-white/10'
                        : 'bg-transparent text-blue-300/35 hover:bg-white/5'
                    }`}
                  >
                    <span className="text-xs sm:text-sm tabular-nums">{cell.dayNum}</span>
                    {count > 0 ? (
                      <span
                        className={`mt-0.5 text-[9px] font-extrabold px-1.5 rounded-full leading-tight ${
                          isSelected
                            ? 'bg-white text-blue-600'
                            : 'bg-amber-400 text-[#0B1B3D]'
                        }`}
                      >
                        {count}
                      </span>
                    ) : (
                      <span className="mt-0.5 h-3" />
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Desktop-Only: Schedule Summary & Active Dates */}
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

        {scheduledDates.length > 0 && (
          <div className="border-t border-slate-100 pt-3 space-y-2">
            <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">
              Jump to Scheduled Date
            </p>
            <div className="flex flex-wrap gap-1.5">
              {scheduledDates.map(([iso, cnt]) => {
                const isSel = iso === selectedDate;
                const [y, m, d] = iso.split('-').map(Number);
                const label = new Date(y, (m || 1) - 1, d || 1).toLocaleDateString('en-IN', {
                  day: '2-digit',
                  month: 'short',
                });
                return (
                  <button
                    key={iso}
                    type="button"
                    onClick={() => {
                      setSelectedDate(iso);
                      setAnchorDate(new Date(y, (m || 1) - 1, d || 1));
                    }}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-bold border transition-all cursor-pointer ${
                      isSel
                        ? 'bg-[#0B1B3D] text-white border-[#0B1B3D] shadow-2xs'
                        : 'bg-slate-50 hover:bg-slate-100 text-slate-700 border-slate-200'
                    }`}
                  >
                    <span>{iso === todayStr ? `Today (${label})` : label}</span>
                    <span
                      className={`text-[10px] px-1.5 rounded-full tabular-nums ${
                        isSel ? 'bg-blue-500 text-white' : 'bg-white text-slate-600 border border-slate-200'
                      }`}
                    >
                      {cnt}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>
      </div>

      {/* ── Right Column (Desktop): Follow-up Schedule List ── */}
      <div className="lg:col-span-7 space-y-4">
      {/* ── Section Heading ── */}
      <div className="flex items-center justify-between px-1 gap-2">
        <div className="flex items-center gap-2">
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
            {selectedDate === todayStr ? "Today's Schedule" : selectedDateDisplay}
          </h3>
          {overdueForDateCount > 0 && (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-rose-100 text-rose-700 border border-rose-200 text-[10px] font-extrabold animate-pulse">
              <AlertTriangle className="w-2.5 h-2.5" />
              {overdueForDateCount} Missed
            </span>
          )}
        </div>
        <span className="text-xs font-semibold text-slate-500">
          {followUpsForDate.length} {followUpsForDate.length === 1 ? 'task' : 'tasks'}
        </span>
      </div>

      {/* ── Follow-up Cards ── */}
      {followUpsForDate.length === 0 ? (
        <div className="bg-white rounded-3xl border border-slate-200/90 shadow-sm p-10 text-center text-slate-400 text-sm">
          <Calendar className="w-8 h-8 text-slate-200 mx-auto mb-3" />
          No follow-ups scheduled for {selectedDate === todayStr ? 'today' : selectedDateDisplay}.
        </div>
      ) : (
        <>
        {/* Mobile & Tablet Follow-up Cards (Unchanged) */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 lg:hidden">
          {followUpsForDate.map((f) => {
            const isOverdue = f.status === 'overdue';
            const isDone = f.status === 'completed';
            return (
            <div
              key={f.id}
              className={`bg-white rounded-2xl border shadow-sm p-4 space-y-3 ${
                isOverdue
                  ? 'border-rose-300 ring-1 ring-rose-100'
                  : isDone
                  ? 'border-emerald-200'
                  : 'border-slate-200/90'
              }`}
            >
              {/* Row 1: Name + time */}
              <div className="flex items-start justify-between gap-3">
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="font-bold text-slate-900 text-sm truncate">{f.leadName}</span>
                    {f.hot && <Star className="w-3.5 h-3.5 text-amber-500 fill-amber-400 shrink-0" />}
                    {isOverdue && (
                      <span className="text-[9px] font-extrabold uppercase px-1.5 py-0.5 rounded bg-rose-600 text-white">
                        Missed · {f.overdueLabel}
                      </span>
                    )}
                    {isDone && (
                      <span className="inline-flex items-center gap-0.5 text-[9px] font-bold uppercase px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-700">
                        <CheckCircle className="w-2.5 h-2.5" />
                        Called
                      </span>
                    )}
                  </div>
                  <div className="font-mono text-xs text-slate-500 mt-0.5">{f.phone}</div>
                </div>
                <div className="shrink-0 flex flex-col items-end gap-1">
                  <span
                    className={`flex items-center gap-1 text-xs font-bold border px-2.5 py-1 rounded-xl ${
                      isOverdue
                        ? 'text-rose-700 bg-rose-50 border-rose-200'
                        : isDone
                        ? 'text-emerald-700 bg-emerald-50 border-emerald-200'
                        : 'text-blue-700 bg-blue-50 border-blue-200'
                    }`}
                  >
                    <Clock className="w-3 h-3" />
                    {f.time}
                  </span>
                  <span className="text-[10px] text-slate-400">{f.agent.split(' ')[0]}</span>
                </div>
              </div>

              {/* Note */}
              <div className="bg-slate-50 border border-slate-100 rounded-xl px-3 py-2 text-xs text-slate-600 leading-relaxed">
                {f.note}
              </div>

              {renderReschedulePanel(f)}

              {/* Actions */}
              <div className="space-y-2">
                <div className="flex gap-2">
                  <button
                    onClick={() => {
                      if (onCallLead) {
                        onCallLead({ name: f.leadName, phone: f.phone });
                      } else {
                        window.location.href = `tel:${f.phone.replace(/[^\d+]/g, '')}`;
                      }
                    }}
                    className={`flex-1 flex items-center justify-center gap-1.5 text-white text-xs font-bold py-2.5 rounded-xl transition-all cursor-pointer ${
                      isOverdue
                        ? 'bg-rose-600 hover:bg-rose-500 active:bg-rose-700'
                        : 'bg-emerald-600 hover:bg-emerald-500 active:bg-emerald-700'
                    }`}
                  >
                    <Phone className="w-3.5 h-3.5" />
                    Call Now
                  </button>
                  <button
                    onClick={() => {
                      const msg = encodeURIComponent(
                        `Hi ${f.leadName}, following up regarding your property enquiry at HOAS CRM.`
                      );
                      window.open(`https://wa.me/${f.phone.replace(/\D/g, '')}?text=${msg}`, '_blank');
                    }}
                    className="flex-1 flex items-center justify-center gap-1.5 bg-[#25D366] hover:bg-[#20BD5A] text-white text-xs font-bold py-2.5 rounded-xl transition-all cursor-pointer"
                  >
                    <MessageCircle className="w-3.5 h-3.5" />
                    WhatsApp
                  </button>
                </div>

                {(onRescheduleFollowUp || onViewHistory) && (
                  <div className="flex gap-2">
                    {onRescheduleFollowUp && (
                      <button
                        type="button"
                        onClick={() => openReschedule(f)}
                        className={`flex-1 flex items-center justify-center gap-1.5 py-2 rounded-xl border text-[11px] font-bold transition-colors cursor-pointer ${
                          editingId === f.id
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
                        className="flex-1 flex items-center justify-center gap-1.5 py-2 rounded-xl border bg-slate-50 hover:bg-slate-100 border-slate-200 text-slate-700 text-[11px] font-bold transition-colors cursor-pointer"
                        title="View 1st, 2nd, 3rd Call History"
                      >
                        <History className="w-3.5 h-3.5" />
                        Call History
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
            );
          })}
        </div>

        {/* Desktop Agenda List (lg+ only) */}
        <div className="hidden lg:block bg-white rounded-2xl border border-slate-200/90 shadow-2xs overflow-hidden">
          <div className="divide-y divide-slate-100">
            {followUpsForDate.map((f) => {
              const isOverdue = f.status === 'overdue';
              const isDone = f.status === 'completed';
              return (
                <div
                  key={`desk-fu-row-${f.id}`}
                  className={`px-4 py-3.5 space-y-3 transition-colors ${
                    isOverdue
                      ? 'bg-rose-50/60 hover:bg-rose-50'
                      : isDone
                      ? 'bg-emerald-50/30 hover:bg-emerald-50/50'
                      : 'hover:bg-slate-50/80'
                  }`}
                >
                <div className="flex items-center justify-between gap-4">
                  {/* Time Pill */}
                  <div className="shrink-0 w-24">
                    <span
                      className={`inline-flex items-center gap-1 text-xs font-bold border px-2.5 py-1 rounded-xl whitespace-nowrap ${
                        isOverdue
                          ? 'text-rose-700 bg-white border-rose-200'
                          : isDone
                          ? 'text-emerald-700 bg-white border-emerald-200'
                          : 'text-blue-700 bg-blue-50 border-blue-200'
                      }`}
                    >
                      <Clock className="w-3 h-3 shrink-0" />
                      {f.time}
                    </span>
                  </div>

                  {/* Client & Note */}
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <button
                        type="button"
                        onClick={() => onViewHistory?.({ name: f.leadName, phone: f.phone })}
                        className="font-bold text-slate-900 hover:text-blue-600 text-sm truncate cursor-pointer transition-colors"
                        title="View Customer History"
                      >
                        {f.leadName}
                      </button>
                      <span className="font-mono text-xs text-slate-500">{f.phone}</span>
                      {f.hot && <Star className="w-3.5 h-3.5 text-amber-500 fill-amber-400 shrink-0" />}
                      <span className="text-[11px] text-slate-400 font-medium">
                        · {f.agent.split(' ')[0]}
                      </span>
                      {isOverdue && (
                        <span className="text-[9px] font-extrabold uppercase px-1.5 py-0.5 rounded bg-rose-600 text-white">
                          Missed · {f.overdueLabel}
                        </span>
                      )}
                      {isDone && (
                        <span className="inline-flex items-center gap-0.5 text-[9px] font-bold uppercase px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-700">
                          <CheckCircle className="w-2.5 h-2.5" />
                          Called
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-600 truncate mt-0.5" title={f.note}>
                      {f.note}
                    </p>
                  </div>

                  {/* Actions */}
                  <div className="shrink-0 flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        if (onCallLead) {
                          onCallLead({ name: f.leadName, phone: f.phone });
                        } else {
                          window.location.href = `tel:${f.phone.replace(/[^\d+]/g, '')}`;
                        }
                      }}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-white text-xs font-bold transition-colors cursor-pointer ${
                        isOverdue
                          ? 'bg-rose-600 hover:bg-rose-500'
                          : 'bg-emerald-600 hover:bg-emerald-500'
                      }`}
                    >
                      <Phone className="w-3.5 h-3.5" />
                      Call
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const msg = encodeURIComponent(
                          `Hi ${f.leadName}, following up regarding your property enquiry at HOAS CRM.`
                        );
                        window.open(`https://wa.me/${f.phone.replace(/\D/g, '')}?text=${msg}`, '_blank');
                      }}
                      className="p-1.5 rounded-lg bg-[#25D366] hover:bg-[#20BD5A] text-white transition-colors cursor-pointer"
                      title="WhatsApp"
                    >
                      <MessageCircle className="w-3.5 h-3.5" />
                    </button>
                    {onRescheduleFollowUp && (
                      <button
                        type="button"
                        onClick={() => openReschedule(f)}
                        className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-[11px] font-bold transition-colors cursor-pointer ${
                          editingId === f.id
                            ? 'bg-blue-600 text-white border-blue-600'
                            : 'bg-blue-50 hover:bg-blue-100 border-blue-200 text-blue-700'
                        }`}
                        title="Reschedule Date & Time"
                      >
                        <CalendarClock className="w-3.5 h-3.5" />
                        <span>Reschedule</span>
                      </button>
                    )}
                    {onViewHistory && (
                      <button
                        type="button"
                        onClick={() => onViewHistory({ name: f.leadName, phone: f.phone })}
                        className="p-1.5 rounded-lg border bg-slate-50 hover:bg-slate-100 border-slate-200 text-slate-700 transition-colors cursor-pointer"
                        title="View 1st, 2nd, 3rd Call History"
                      >
                        <History className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
                {renderReschedulePanel(f)}
                </div>
              );
            })}
          </div>
        </div>
        </>
      )}
      </div>
      </div>
    </div>
  );
}
