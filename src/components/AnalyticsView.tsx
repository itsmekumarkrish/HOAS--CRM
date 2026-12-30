'use client';

import React, { useEffect, useState } from 'react';
import { BRAND, INDUSTRY_UI } from '@/lib/tenantConfig';
import {
  Phone,
  PhoneIncoming,
  PhoneOutgoing,
  PhoneMissed,
  Clock,
  ChevronDown,
  BarChart3,
  FileSpreadsheet,
  Share2,
  Users,
  CheckCircle,
  FileText,
  Sparkles,
  Loader2,
  BellRing,
  Copy,
  AlertTriangle,
  Volume2,
} from 'lucide-react';
import { AiDailyReport, AttendanceRecord, CallLog, CRMUser, Lead, SiteVisit } from '@/types/crm';
import AiVoiceAgentPanel from '@/components/AiVoiceAgentPanel';
import { formatDuration } from '@/lib/utils';
import { computeEmployeeReports, isConnectedCall } from '@/lib/employeeStats';
import {
  computeRangeTargetDays,
  DATE_OPTIONS,
  DateRangeKey,
  filterCallsByDateRange,
  getIstNowParts,
  toIstIsoDate,
} from '@/lib/dateFilter';
import CallAudioPlayer from '@/components/CallAudioPlayer';
import CustomSelect from '@/components/CustomSelect';
import UserAvatar from '@/components/UserAvatar';

interface AnalyticsViewProps {
  calls: CallLog[];
  leads: Lead[];
  users: CRMUser[];
  attendanceRecords?: AttendanceRecord[];
  siteVisits?: SiteVisit[];
  dateRange: DateRangeKey;
  onChangeDateRange: (r: DateRangeKey) => void;
  customFrom: string;
  customTo: string;
  isSuperAdmin?: boolean;
  initialSubTab?: 'employees' | 'statement' | 'summary' | 'recordings' | 'ai';
  autoSpeakBrief?: boolean;
  onViewEmployeeCalls?: (employeeName: string) => void;
}

const STATEMENT_RANGE_SHORT: Record<DateRangeKey, string> = {
  today: 'Today',
  yesterday: 'Yest.',
  week: 'Last 7d',
  month: 'Last 30d',
  last_month: 'Last Mo.',
  all_time: 'All Time',
  custom: 'Custom',
};

function shiftIsoDate(isoDate: string, deltaDays: number): string {
  const dt = new Date(`${isoDate}T00:00:00Z`);
  dt.setUTCDate(dt.getUTCDate() + deltaDays);
  return dt.toISOString().slice(0, 10);
}

function fmtStatementDateShort(isoDate: string): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, d || 1));
  return dt.toLocaleDateString('en-IN', {
    timeZone: 'UTC',
    day: '2-digit',
    month: 'short',
  });
}

function fmtStatementPeriodLabel(datesDesc: string[]): string {
  if (datesDesc.length === 0) return 'No Dates';
  if (datesDesc.length === 1) return fmtStatementDateShort(datesDesc[0]);
  const newest = datesDesc[0];
  const oldest = datesDesc[datesDesc.length - 1];
  return `${fmtStatementDateShort(oldest)} – ${fmtStatementDateShort(newest)}`;
}

function fmtShiftCompact(iso?: string): string {
  if (!iso) return 'Working';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d
    .toLocaleTimeString('en-IN', {
      timeZone: 'Asia/Kolkata',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    })
    .replace(' am', 'a')
    .replace(' pm', 'p')
    .replace(' AM', 'a')
    .replace(' PM', 'p');
}

export default function AnalyticsView({
  calls,
  leads,
  users,
  attendanceRecords = [],
  siteVisits = [],
  dateRange,
  onChangeDateRange,
  customFrom,
  customTo,
  isSuperAdmin = false,
  initialSubTab = 'employees',
  autoSpeakBrief = false,
  onViewEmployeeCalls,
}: AnalyticsViewProps) {
  const [activeSubTab, setActiveSubTab] = useState<'employees' | 'statement' | 'summary' | 'recordings' | 'ai'>(
    isSuperAdmin && initialSubTab === 'ai' ? 'ai' : 'employees'
  );
  const [isGraphViewOpen, setIsGraphViewOpen] = useState(false);
  const [shareCopied, setShareCopied] = useState(false);
  const [aiReports, setAiReports] = useState<AiDailyReport[]>([]);
  const [selectedAiReport, setSelectedAiReport] = useState<AiDailyReport | null>(null);
  const [aiProviderKind, setAiProviderKind] = useState<'gemini' | 'groq' | null>(null);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiGenerating, setAiGenerating] = useState(false);
  const [aiPushSending, setAiPushSending] = useState(false);
  const [aiStatusMsg, setAiStatusMsg] = useState<string | null>(null);
  const [waDigestCopied, setWaDigestCopied] = useState(false);
  const [spokenBriefText, setSpokenBriefText] = useState<string | null>(null);

  useEffect(() => {
    if (isSuperAdmin && initialSubTab === 'ai') {
      setActiveSubTab('ai');
    } else if (!isSuperAdmin && activeSubTab === 'ai') {
      setActiveSubTab('employees');
    }
  }, [activeSubTab, initialSubTab, isSuperAdmin]);

  useEffect(() => {
    if (!isSuperAdmin || activeSubTab !== 'ai') return;
    let active = true;
    setAiLoading(true);
    fetch('/api/reports/ai-summary', { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((json: { success?: boolean; aiProvider?: 'gemini' | 'groq' | null; reports?: AiDailyReport[] } | null) => {
        if (!active || !json?.success) return;
        setAiProviderKind(json.aiProvider ?? null);
        const list = Array.isArray(json.reports) ? json.reports : [];
        setAiReports(list);
        if (list.length > 0 && !selectedAiReport) {
          setSelectedAiReport(list[0]);
          if (autoSpeakBrief) {
            setSpokenBriefText(`Hey Boss, here is your briefing for ${list[0].reportDateIst}. ${list[0].executiveSummary}`);
          }
        }
      })
      .catch(() => {})
      .finally(() => {
        if (active) setAiLoading(false);
      });
    return () => {
      active = false;
    };
  }, [activeSubTab, autoSpeakBrief, isSuperAdmin, selectedAiReport]);

  const handleGenerateAiBrief = async (rangeOverride?: DateRangeKey) => {
    if (aiGenerating) return;
    setAiGenerating(true);
    setAiStatusMsg(null);
    try {
      const res = await fetch('/api/reports/ai-summary', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          dateRange: rangeOverride || dateRange,
          customFrom,
          customTo,
          save: true,
        }),
      });
      const json = (await res.json().catch(() => null)) as {
        success?: boolean;
        aiProvider?: 'gemini' | 'groq' | null;
        report?: AiDailyReport;
        error?: string;
      } | null;
      if (res.ok && json?.success && json.report) {
        setAiProviderKind(json.aiProvider ?? null);
        setSelectedAiReport(json.report);
        setAiReports((prev) => [json.report!, ...prev.filter((r) => r.id !== json.report!.id)].slice(0, 20));
        setAiStatusMsg('Report generated & saved.');
      } else {
        setAiStatusMsg(json?.error || 'Could not generate AI report.');
      }
    } catch {
      setAiStatusMsg('Network error generating report.');
    } finally {
      setAiGenerating(false);
    }
  };

  const handleSendMorningPushNow = async () => {
    if (aiPushSending) return;
    setAiPushSending(true);
    setAiStatusMsg(null);
    try {
      const res = await fetch('/api/schedules/daily-report?force=1', {
        method: 'POST',
        cache: 'no-store',
      });
      const json = (await res.json().catch(() => null)) as {
        success?: boolean;
        pushSent?: number;
        webhookSent?: boolean;
        report?: AiDailyReport;
        error?: string;
      } | null;
      if (res.ok && json?.success) {
        if (json.report) {
          setSelectedAiReport(json.report);
          setAiReports((prev) => [json.report!, ...prev.filter((r) => r.id !== json.report!.id)].slice(0, 20));
        }
        setAiStatusMsg(
          `Morning briefing saved! Mobile Push sent to ${json.pushSent ?? 0} device(s)${json.webhookSent ? ' + webhook delivered' : ''}.`
        );
      } else {
        setAiStatusMsg(json?.error || 'Could not dispatch morning briefing.');
      }
    } catch {
      setAiStatusMsg('Network error dispatching morning briefing.');
    } finally {
      setAiPushSending(false);
    }
  };

  const nonAdminUsers = users.filter((u) => u.role !== 'admin' && u.isActive);
  const [statementAgentId, setStatementAgentId] = useState<string>(() => nonAdminUsers[0]?.id || 'all');
  const [statementRange, setStatementRange] = useState<DateRangeKey>('week');
  const [stmtCustomFrom, setStmtCustomFrom] = useState<string>(customFrom);
  const [stmtCustomTo, setStmtCustomTo] = useState<string>(customTo);

  const rangeCalls = filterCallsByDateRange(calls, dateRange, customFrom, customTo);
  const activeRangeLabel = DATE_OPTIONS.find((o) => o.id === dateRange)?.label ?? 'Today';
  const targetDays = computeRangeTargetDays(dateRange, customFrom, customTo);

  const totalCalls = rangeCalls.length;
  const connectedCalls = rangeCalls.filter(isConnectedCall);
  const incomingCalls = rangeCalls.filter((c) => c.callType === 'incoming');
  const outgoingCalls = rangeCalls.filter((c) => c.callType === 'outgoing');
  const missedCallsOnly = rangeCalls.filter((c) => c.callType === 'missed');
  const notConnectedCalls = rangeCalls.filter((c) => !isConnectedCall(c));

  const totalDuration = rangeCalls.reduce((s, c) => s + (c.durationSeconds || 0), 0);
  const incomingDuration = incomingCalls.reduce((s, c) => s + (c.durationSeconds || 0), 0);
  const outgoingDuration = outgoingCalls.reduce((s, c) => s + (c.durationSeconds || 0), 0);
  const connectRatePct = totalCalls > 0 ? Math.round((connectedCalls.length / totalCalls) * 100) : 0;

  const agentStats = computeEmployeeReports(
    users,
    rangeCalls,
    leads,
    targetDays,
    false
  );

  const recordedCalls = rangeCalls.filter((c) => c.hasRecording && c.recordingUrl);

  // Build daily Statement rows for selected employee (or All Staff) & period
  const selectedStatementUser =
    statementAgentId !== 'all' ? users.find((u) => u.id === statementAgentId) : undefined;
  const statementDatesDesc: string[] = (() => {
    const { iso: todayIso, year, month } = getIstNowParts(new Date());
    if (statementRange === 'today') return [todayIso];
    if (statementRange === 'yesterday') return [shiftIsoDate(todayIso, -1)];
    if (statementRange === 'week') {
      return Array.from({ length: 7 }, (_, i) => shiftIsoDate(todayIso, -i));
    }
    if (statementRange === 'month') {
      return Array.from({ length: 30 }, (_, i) => shiftIsoDate(todayIso, -i));
    }
    if (statementRange === 'last_month') {
      const prevYear = month === 1 ? year - 1 : year;
      const prevMonth = month === 1 ? 12 : month - 1;
      const daysInPrev = new Date(Date.UTC(prevYear, prevMonth, 0)).getUTCDate();
      return Array.from({ length: daysInPrev }, (_, i) => {
        const d = daysInPrev - i;
        return `${prevYear}-${String(prevMonth).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      });
    }
    if (statementRange === 'custom') {
      const a = stmtCustomFrom || todayIso;
      const b = stmtCustomTo || todayIso;
      const startIso = a <= b ? a : b;
      const endIso = a <= b ? b : a;
      const list: string[] = [];
      let cur = endIso;
      for (let i = 0; i < 90; i++) {
        list.push(cur);
        if (cur <= startIso) break;
        cur = shiftIsoDate(cur, -1);
      }
      return list;
    }
    // all_time: all distinct IST dates present in calls + attendance + today
    const dateSet = new Set<string>([todayIso]);
    for (const c of calls) {
      dateSet.add(toIstIsoDate(new Date(c.timestamp)));
    }
    for (const a of attendanceRecords) {
      if (a.date) dateSet.add(a.date);
    }
    return Array.from(dateSet).sort((a, b) => b.localeCompare(a));
  })();

  const statementDateSet = new Set(statementDatesDesc);
  const statementRows = statementDatesDesc.map((dayIso) => {
    const matchesAgent = (id?: string, name?: string) => {
      if (!selectedStatementUser) return true;
      const lower = selectedStatementUser.name.trim().toLowerCase();
      return (
        (id && id === selectedStatementUser.id) ||
        (name && name.trim().toLowerCase() === lower)
      );
    };

    const dayCalls = calls.filter(
      (c) => toIstIsoDate(new Date(c.timestamp)) === dayIso && matchesAgent(c.agentId, c.agentName)
    );
    let connected = 0;
    let talkSeconds = 0;
    let paid = 0;
    let callVisits = 0;
    for (const c of dayCalls) {
      talkSeconds += c.durationSeconds || 0;
      if (isConnectedCall(c)) connected += 1;
      if (c.disposition === 'closed_won') paid += 1;
      if (c.disposition === 'site_visit_scheduled') callVisits += 1;
    }
    const assignedDayVisits = siteVisits.filter(
      (v) =>
        v.visitDate === dayIso &&
        v.status !== 'cancelled' &&
        matchesAgent(v.assignedToId, v.assignedToName)
    ).length;
    const visits = assignedDayVisits > 0 ? assignedDayVisits : callVisits;

    const att = selectedStatementUser
      ? attendanceRecords.find(
        (r) =>
          r.date === dayIso &&
          (r.userId === selectedStatementUser.id ||
            r.userName.trim().toLowerCase() === selectedStatementUser.name.trim().toLowerCase())
      )
      : undefined;

    return {
      date: dayIso,
      totalCalls: dayCalls.length,
      connected,
      talkSeconds,
      visits,
      paid,
      attendance: att,
    };
  });

  const statementTotals = statementRows.reduce(
    (acc, r) => ({
      calls: acc.calls + r.totalCalls,
      connected: acc.connected + r.connected,
      talkSeconds: acc.talkSeconds + r.talkSeconds,
      visits: acc.visits + r.visits,
      paid: acc.paid + r.paid,
      presentDays: acc.presentDays + (r.attendance ? 1 : 0),
    }),
    { calls: 0, connected: 0, talkSeconds: 0, visits: 0, paid: 0, presentDays: 0 }
  );
  const statementAgentOptions = [
    { value: 'all', label: 'All Staff' },
    ...nonAdminUsers.map((u) => ({ value: u.id, label: u.name })),
  ];
  const statementRangeOptions = DATE_OPTIONS.map((o) => ({
    value: o.id,
    label: o.label,
  }));
  const statementAgentShortLabel = selectedStatementUser
    ? selectedStatementUser.name.split(' ')[0]
    : 'All Staff';
  const statementRangeShortLabel = STATEMENT_RANGE_SHORT[statementRange] || 'Last 7d';
  const statementPeriodSubtitle =
    statementDateSet.size > 0 ? fmtStatementPeriodLabel(statementDatesDesc) : 'No Dates';

  const handleExportCsv = () => {
    const headers = [
      'Employee Name',
      'Role',
      'Period',
      'Total Calls',
      'Target',
      'Target %',
      'Connected',
      'Not Connected',
      'Connect Rate %',
      'Outgoing',
      'Incoming',
      'Missed',
      'Talk Time (sec)',
      'Ring Time (sec)',
      'Interested',
      INDUSTRY_UI.visitPlural,
      'Paid',
    ];
    const rows = agentStats.map((a) => [
      `"${a.name.replace(/"/g, '""')}"`,
      a.role,
      `"${activeRangeLabel}"`,
      a.totalCalls,
      a.targetCalls,
      `${a.targetPct}%`,
      a.connectedCalls,
      a.notConnectedCalls,
      `${a.connectRatePct}%`,
      a.outgoingCalls,
      a.incomingCalls,
      a.missedCalls,
      a.talkDurationSeconds,
      a.ringDurationSeconds,
      a.interestedCount,
      a.assessmentsCount,
      a.paidCount,
    ]);
    const csv = [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${BRAND.exportPrefix.toLowerCase()}-employee-report-${dateRange}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleShareSummary = async () => {
    const lines = [
      `${BRAND.appName} Employee Report (${activeRangeLabel})`,
      `Total Calls: ${totalCalls} | Connected: ${connectedCalls.length} (${connectRatePct}%) | Talk Time: ${formatDuration(totalDuration)}`,
      '',
      ...agentStats.map(
        (a) =>
          `• ${a.name}: ${a.connectedCalls}/${a.targetCalls} connected (${a.totalCalls} dialed) · ${formatDuration(a.talkDurationSeconds)} · ${a.assessmentsCount} ${INDUSTRY_UI.visitPluralLower} · ${a.paidCount} paid`
      ),
    ].join('\n');
    try {
      await navigator.clipboard.writeText(lines);
      setShareCopied(true);
      setTimeout(() => setShareCopied(false), 2500);
    } catch {
      window.open(`https://wa.me/?text=${encodeURIComponent(lines)}`, '_blank');
    }
  };

  return (
    <div className="w-full max-w-7xl mx-auto space-y-4 box-border pb-6">
      {/* Full-Page App Hero Header */}
      <div className="bg-gradient-to-br from-[#0B1B3D] via-[#122959] to-[#163168] text-white rounded-3xl p-4 sm:p-6 shadow-md border border-blue-900/40 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-lg sm:text-xl font-extrabold tracking-tight">
              Employee Report &amp; Analytics
            </h2>
            <p className="text-xs text-blue-200 mt-0.5">
              {activeRangeLabel} · {totalCalls} calls across {agentStats.length} active staff
            </p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <div className="relative">
              <select
                value={dateRange}
                onChange={(e) => onChangeDateRange(e.target.value as DateRangeKey)}
                className="appearance-none bg-white/15 hover:bg-white/20 text-white font-bold text-xs h-9 pl-3 pr-7 rounded-xl border border-white/20 focus:outline-none cursor-pointer"
              >
                {DATE_OPTIONS.map((opt) => (
                  <option key={opt.id} value={opt.id} className="text-slate-900">
                    {opt.label}
                  </option>
                ))}
              </select>
              <ChevronDown className="w-3.5 h-3.5 text-blue-200 absolute right-2 top-1/2 -translate-y-1/2 pointer-events-none" />
            </div>
            <button
              type="button"
              title="Download Employee CSV Report"
              onClick={handleExportCsv}
              className="inline-flex items-center gap-1 h-9 px-2.5 bg-white/15 hover:bg-white/25 rounded-xl transition-colors text-white text-xs font-bold cursor-pointer"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-300" />
              <span className="hidden sm:inline">CSV</span>
            </button>
            <button
              type="button"
              title="Copy Summary"
              onClick={handleShareSummary}
              className="inline-flex items-center gap-1 h-9 px-2.5 bg-emerald-500 hover:bg-emerald-400 rounded-xl transition-colors text-white text-xs font-bold cursor-pointer"
            >
              {shareCopied ? <CheckCircle className="w-3.5 h-3.5" /> : <Share2 className="w-3.5 h-3.5" />}
              <span className="hidden sm:inline">{shareCopied ? 'Copied' : 'Share'}</span>
            </button>
          </div>
        </div>

        {/* 4-Column Full-Width KPI Summary Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
          <div className="bg-white/10 border border-white/10 rounded-2xl px-3 py-2.5">
            <div className="text-[10px] font-bold uppercase text-blue-200">Total Calls</div>
            <div className="text-xl font-extrabold tabular-nums mt-0.5">{totalCalls}</div>
          </div>
          <div className="bg-white/10 border border-white/10 rounded-2xl px-3 py-2.5">
            <div className="text-[10px] font-bold uppercase text-blue-200">Connected</div>
            <div className="text-xl font-extrabold tabular-nums text-emerald-300 mt-0.5">
              {connectedCalls.length}{' '}
              <span className="text-xs font-semibold text-blue-200">({connectRatePct}%)</span>
            </div>
          </div>
          <div className="bg-white/10 border border-white/10 rounded-2xl px-3 py-2.5">
            <div className="text-[10px] font-bold uppercase text-blue-200">Talk Time</div>
            <div className="text-xl font-extrabold tabular-nums mt-0.5">{formatDuration(totalDuration)}</div>
          </div>
          <div className="bg-white/10 border border-white/10 rounded-2xl px-3 py-2.5">
            <div className="text-[10px] font-bold uppercase text-blue-200">
              {INDUSTRY_UI.visitPlural} / Paid
            </div>
            <div className="text-xl font-extrabold tabular-nums mt-0.5">
              {agentStats.reduce((s, a) => s + a.assessmentsCount, 0)}{' '}
              <span className="text-xs font-semibold text-emerald-300">
                / {agentStats.reduce((s, a) => s + a.paidCount, 0)}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* App Segmented Tab Bar */}
      <div className={`grid ${isSuperAdmin ? 'grid-cols-5' : 'grid-cols-4'} gap-1 bg-white p-1.5 rounded-2xl border border-slate-200/90 shadow-2xs`}>
        <button
          type="button"
          onClick={() => setActiveSubTab('employees')}
          className={`py-2 px-1.5 rounded-xl text-[10.5px] sm:text-xs font-bold transition-all flex items-center justify-center gap-1 cursor-pointer ${
            activeSubTab === 'employees'
              ? 'bg-[#0B1B3D] text-white shadow-sm'
              : 'text-slate-600 hover:bg-slate-50'
          }`}
        >
          <Users className="w-3.5 h-3.5 shrink-0 hidden sm:block" />
          <span className="truncate">Staff ({agentStats.length})</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveSubTab('statement')}
          className={`py-2 px-1.5 rounded-xl text-[10.5px] sm:text-xs font-bold transition-all flex items-center justify-center gap-1 cursor-pointer ${
            activeSubTab === 'statement'
              ? 'bg-[#0B1B3D] text-white shadow-sm'
              : 'text-slate-600 hover:bg-slate-50'
          }`}
        >
          <FileText className="w-3.5 h-3.5 shrink-0 hidden sm:block" />
          <span className="truncate">Statement</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveSubTab('summary')}
          className={`py-2 px-1.5 rounded-xl text-[10.5px] sm:text-xs font-bold transition-all flex items-center justify-center gap-1 cursor-pointer ${
            activeSubTab === 'summary'
              ? 'bg-[#0B1B3D] text-white shadow-sm'
              : 'text-slate-600 hover:bg-slate-50'
          }`}
        >
          <BarChart3 className="w-3.5 h-3.5 shrink-0 hidden sm:block" />
          <span className="truncate">Summary</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveSubTab('recordings')}
          className={`py-2 px-1.5 rounded-xl text-[10.5px] sm:text-xs font-bold transition-all flex items-center justify-center gap-1 cursor-pointer ${
            activeSubTab === 'recordings'
              ? 'bg-[#0B1B3D] text-white shadow-sm'
              : 'text-slate-600 hover:bg-slate-50'
          }`}
        >
          <span className="truncate">Audio ({recordedCalls.length})</span>
        </button>

        {isSuperAdmin && (
          <button
            type="button"
            onClick={() => setActiveSubTab('ai')}
            className={`py-2 px-1.5 rounded-xl text-[10.5px] sm:text-xs font-bold transition-all flex items-center justify-center gap-1 cursor-pointer ${
              activeSubTab === 'ai'
                ? 'bg-indigo-600 text-white shadow-sm'
                : 'text-indigo-700 bg-indigo-50/70 hover:bg-indigo-100'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">AI Agent</span>
          </button>
        )}
      </div>

      {/* Collapsible Graph Bar */}
      <div className="bg-white rounded-3xl border border-slate-200/90 shadow-sm p-3.5 sm:p-5 w-full box-border space-y-4">
        <div>
          <button
            type="button"
            onClick={() => setIsGraphViewOpen(!isGraphViewOpen)}
            className="w-full flex items-center justify-between px-4 py-2.5 rounded-2xl bg-slate-50 border border-slate-200 hover:bg-slate-100/80 transition-colors text-xs font-bold text-slate-800 cursor-pointer"
          >
            <span>Call Distribution Graph</span>
            <div className={`w-5 h-5 rounded-full bg-white border border-slate-200 flex items-center justify-center transition-transform ${isGraphViewOpen ? 'rotate-180' : ''}`}>
              <ChevronDown className="w-3.5 h-3.5 text-slate-600" />
            </div>
          </button>

          {isGraphViewOpen && (
            <div className="mt-2.5 p-3.5 rounded-2xl bg-slate-50 border border-slate-200 text-xs space-y-2.5">
              <div className="flex justify-between items-center font-bold text-slate-700">
                <span className="text-[11px]">Call Distribution</span>
                <span className="text-[10px] text-slate-500 font-mono">{totalCalls} total</span>
              </div>
              <div className="h-2.5 w-full bg-slate-200 rounded-full flex overflow-hidden">
                {totalCalls > 0 && (
                  <>
                    <div
                      style={{ width: `${(outgoingCalls.length / totalCalls) * 100}%` }}
                      className="bg-blue-600"
                      title={`Outgoing: ${outgoingCalls.length}`}
                    />
                    <div
                      style={{ width: `${(incomingCalls.length / totalCalls) * 100}%` }}
                      className="bg-emerald-500"
                      title={`Incoming: ${incomingCalls.length}`}
                    />
                    <div
                      style={{
                        width: `${(missedCallsOnly.length / totalCalls) * 100}%`,
                      }}
                      className="bg-rose-500"
                      title={`Missed: ${missedCallsOnly.length}`}
                    />
                  </>
                )}
              </div>
              <div className="flex flex-wrap justify-between gap-2 text-[10px] text-slate-600 font-semibold pt-0.5">
                <span className="flex items-center gap-1">
                  <span className="w-2 h-2 rounded-full bg-blue-600 inline-block" /> Outgoing ({outgoingCalls.length})
                </span>
                <span className="flex items-center gap-1">
                  <span className="w-2 h-2 rounded-full bg-emerald-500 inline-block" /> Incoming ({incomingCalls.length})
                </span>
                <span className="flex items-center gap-1">
                  <span className="w-2 h-2 rounded-full bg-rose-500 inline-block" /> Missed ({missedCallsOnly.length})
                </span>
                <span className="flex items-center gap-1">
                  <span className="w-2 h-2 rounded-full bg-amber-500 inline-block" /> Not Connected ({notConnectedCalls.length})
                </span>
              </div>
            </div>
          )}
        </div>

        {/* Tab 1: Employee-Wise Detailed Report */}
        {activeSubTab === 'employees' && (
          <div className="space-y-3">
            {agentStats.map((agent) => (
              <div
                key={agent.id}
                className="p-3.5 sm:p-4 rounded-2xl bg-slate-50/90 border border-slate-200/80 space-y-3"
              >
                {/* Header row */}
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <UserAvatar
                      name={agent.name}
                      avatar={agent.avatar}
                      photoUrl={agent.photoUrl}
                      sizeClass="w-9 h-9 text-xs"
                    />
                    <div className="min-w-0">
                      <div className="font-bold text-slate-900 text-xs sm:text-sm flex items-center gap-1.5 truncate">
                        <span>{agent.name}</span>
                        {agent.role === 'admin' && (
                          <span className="text-[9px] font-bold uppercase px-1.5 py-0.5 rounded bg-slate-200 text-slate-600">
                            Admin
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-slate-500 font-medium">
                        Dialed: <strong className="text-slate-700">{agent.totalCalls}</strong> · Connect rate: <strong className="text-slate-700">{agent.connectRatePct}%</strong> · Leads: <strong className="text-slate-700">{agent.leadsOwned}</strong>
                      </div>
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="text-sm sm:text-base font-extrabold text-slate-900 tabular-nums">
                      {agent.connectedCalls}{' '}
                      <span className="text-xs font-semibold text-slate-400">
                        {agent.targetCalls > 0 ? `/ ${agent.targetCalls}` : '(No target)'}
                      </span>
                    </div>
                    <div className="text-[10px] font-bold text-blue-700">
                      {agent.targetCalls > 0 ? `${agent.targetPct}% Target (Connected)` : 'Admin / Supervisory'}
                    </div>
                  </div>
                </div>

                {/* Progress bar */}
                <div className="w-full bg-slate-200 rounded-full h-1.5">
                  <div
                    className={`h-1.5 rounded-full transition-all ${agent.targetPct >= 80
                      ? 'bg-emerald-500'
                      : agent.targetPct >= 40
                        ? 'bg-blue-600'
                        : 'bg-amber-500'
                      }`}
                    style={{ width: `${agent.targetPct}%` }}
                  />
                </div>

                {/* 5-Column Mini Report Grid */}
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                  <div className="bg-white rounded-xl border border-slate-200/70 px-2.5 py-2">
                    <div className="text-[10px] font-semibold text-slate-500">Connected</div>
                    <div className="text-sm font-extrabold text-emerald-700 tabular-nums">{agent.connectedCalls}</div>
                  </div>
                  <div className="bg-white rounded-xl border border-slate-200/70 px-2.5 py-2">
                    <div className="text-[10px] font-semibold text-slate-500">Not Connected</div>
                    <div className="text-sm font-extrabold text-amber-700 tabular-nums">{agent.notConnectedCalls}</div>
                  </div>
                  <div className="bg-white rounded-xl border border-slate-200/70 px-2.5 py-2">
                    <div className="text-[10px] font-semibold text-slate-500">Talk Time</div>
                    <div className="text-sm font-extrabold text-slate-900 tabular-nums">
                      {formatDuration(agent.talkDurationSeconds)}
                    </div>
                  </div>
                  <div className="bg-white rounded-xl border border-slate-200/70 px-2.5 py-2">
                    <div className="text-[10px] font-semibold text-slate-500">{INDUSTRY_UI.visitPlural}</div>
                    <div className="text-sm font-extrabold text-violet-700 tabular-nums">{agent.assessmentsCount}</div>
                  </div>
                  <div className="bg-white rounded-xl border border-slate-200/70 px-2.5 py-2 col-span-2 sm:col-span-1">
                    <div className="text-[10px] font-semibold text-slate-500">Paid</div>
                    <div className="text-sm font-extrabold text-emerald-700 tabular-nums">{agent.paidCount}</div>
                  </div>
                </div>

                {/* Direction subline + View Calls CTA */}
                <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-slate-500 font-medium pt-0.5">
                  <div className="flex flex-wrap items-center gap-x-2">
                    <span>
                      Outgoing: <strong className="text-slate-700">{agent.outgoingCalls}</strong> · Incoming:{' '}
                      <strong className="text-slate-700">{agent.incomingCalls}</strong> · Missed:{' '}
                      <strong className="text-rose-600">{agent.missedCalls}</strong>
                    </span>
                    {agent.ringDurationSeconds > 0 && (
                      <span>· Total Ring: {formatDuration(agent.ringDurationSeconds)}</span>
                    )}
                  </div>
                  {onViewEmployeeCalls && (
                    <button
                      type="button"
                      onClick={() => onViewEmployeeCalls(agent.name)}
                      className="text-[11px] font-bold text-blue-600 hover:text-blue-700 hover:underline cursor-pointer"
                    >
                      View Calls &amp; Recordings →
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Tab 2: Bank-Style Day-by-Day Employee Performance Statement */}
        {activeSubTab === 'statement' && (
          <div className="rounded-2xl border border-slate-200 bg-white shadow-2xs">
            {/* Navy Statement Header */}
            <div className="bg-[#0B1B3D] text-white rounded-t-2xl p-3.5 sm:p-4 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-[10px] text-blue-200 font-bold uppercase tracking-wider">
                    Performance Statement
                  </div>
                  <div className="text-xs sm:text-sm font-extrabold truncate mt-0.5">
                    {statementPeriodSubtitle}
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-1.5 w-[164px] shrink-0">
                  <CustomSelect
                    value={statementAgentId}
                    options={statementAgentOptions}
                    onChange={(val) => setStatementAgentId(val)}
                    ariaLabel="Select Employee"
                    menuTitle="Select Employee"
                    menuAlign="right"
                    menuWidthClass="w-44"
                    buttonLabel={statementAgentShortLabel}
                    buttonClassName="box-border w-full h-6 px-2 rounded-md bg-white text-[#0B1B3D] text-[11px] font-bold leading-none flex items-center justify-between gap-1 cursor-pointer"
                  />
                  <CustomSelect
                    value={statementRange}
                    options={statementRangeOptions}
                    onChange={(val) => setStatementRange(val as DateRangeKey)}
                    ariaLabel="Select Period"
                    menuTitle="Statement Period"
                    menuAlign="right"
                    menuWidthClass="w-44"
                    buttonLabel={statementRangeShortLabel}
                    buttonClassName="box-border w-full h-6 px-2 rounded-md bg-white text-[#0B1B3D] text-[11px] font-bold leading-none flex items-center justify-between gap-1 cursor-pointer"
                  />
                </div>
              </div>

              {statementRange === 'custom' && (
                <div className="grid grid-cols-2 gap-2 pt-0.5">
                  <input
                    type="date"
                    value={stmtCustomFrom}
                    onChange={(e) => setStmtCustomFrom(e.target.value)}
                    className="h-7 rounded-lg bg-white/15 border border-white/25 px-2 text-[11px] font-bold text-white focus:outline-none"
                  />
                  <input
                    type="date"
                    value={stmtCustomTo}
                    onChange={(e) => setStmtCustomTo(e.target.value)}
                    className="h-7 rounded-lg bg-white/15 border border-white/25 px-2 text-[11px] font-bold text-white focus:outline-none"
                  />
                </div>
              )}

              <div className="grid grid-cols-4 gap-1 text-center bg-white/10 rounded-xl py-2 px-1 text-xs">
                <div>
                  <div className="font-extrabold tabular-nums">{statementTotals.calls}</div>
                  <div className="text-[10px] text-blue-200 font-semibold">Calls</div>
                </div>
                <div>
                  <div className="font-extrabold text-emerald-300 tabular-nums">
                    {statementTotals.connected}
                  </div>
                  <div className="text-[10px] text-blue-200 font-semibold">Conn</div>
                </div>
                <div>
                  <div className="font-extrabold tabular-nums">
                    {formatDuration(statementTotals.talkSeconds)}
                  </div>
                  <div className="text-[10px] text-blue-200 font-semibold">Talk</div>
                </div>
                <div>
                  <div className="font-extrabold text-amber-300 tabular-nums">
                    {statementTotals.visits} · {statementTotals.paid}
                  </div>
                  <div className="text-[10px] text-blue-200 font-semibold">Visits · Paid</div>
                </div>
              </div>
            </div>

            {/* Statement Ledger Table */}
            <div className="p-2.5 sm:p-3.5 overflow-x-auto">
              {selectedStatementUser ? (
                <table className="w-full text-[11px] sm:text-xs border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-400 uppercase text-left text-[10px]">
                      <th className="py-1.5 font-bold">Date</th>
                      <th className="py-1.5 font-bold">Shift (In–Out)</th>
                      <th className="py-1.5 font-bold text-right">Calls / Conn</th>
                      <th className="py-1.5 font-bold text-right">Talk</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 font-mono">
                    {statementRows.map((row, idx) => {
                      const hasOutcome = row.visits > 0 || row.paid > 0;
                      const shiftText = row.attendance
                        ? `${fmtShiftCompact(row.attendance.checkInTime)}–${row.attendance.checkOutTime
                          ? fmtShiftCompact(row.attendance.checkOutTime)
                          : 'On'
                        }`
                        : 'Absent';
                      return (
                        <tr
                          key={row.date}
                          className={
                            idx === 0
                              ? 'bg-blue-50/40'
                              : idx % 2 === 1
                                ? 'bg-white'
                                : 'bg-slate-50/70'
                          }
                        >
                          <td className="py-2 pr-2 font-sans align-top">
                            <div className="font-bold text-slate-900 whitespace-nowrap">
                              {fmtStatementDateShort(row.date)}
                            </div>
                            {hasOutcome && (
                              <div className="text-[10px] font-semibold text-violet-700 whitespace-nowrap">
                                {row.visits > 0 ? `${row.visits} Visits` : ''}
                                {row.visits > 0 && row.paid > 0 ? ' · ' : ''}
                                {row.paid > 0 ? (
                                  <span className="text-emerald-700">{row.paid} Paid</span>
                                ) : null}
                              </div>
                            )}
                          </td>
                          <td className="py-2 pr-2 align-top whitespace-nowrap">
                            {row.attendance ? (
                              <div className="inline-flex items-center gap-1">
                                <span
                                  className={
                                    row.attendance.isLate
                                      ? 'font-semibold text-amber-700'
                                      : 'font-semibold text-slate-700'
                                  }
                                >
                                  {shiftText}
                                </span>
                                {row.attendance.autoCheckedOut && (
                                  <span className="font-sans text-[9px] font-bold px-1 rounded bg-indigo-50 text-indigo-700">
                                    Auto
                                  </span>
                                )}
                              </div>
                            ) : (
                              <span className="font-sans font-semibold text-slate-400">Absent</span>
                            )}
                          </td>
                          <td className="py-2 text-right font-bold tabular-nums align-top whitespace-nowrap">
                            <span className={row.totalCalls === 0 ? 'text-slate-400' : 'text-slate-900'}>
                              {row.totalCalls}
                            </span>{' '}
                            /{' '}
                            <span className={row.connected === 0 ? 'text-slate-400' : 'text-emerald-700'}>
                              {row.connected}
                            </span>
                          </td>
                          <td
                            className={`py-2 text-right tabular-nums align-top whitespace-nowrap ${row.talkSeconds === 0 ? 'text-slate-400' : 'text-slate-700'
                              }`}
                          >
                            {formatDuration(row.talkSeconds)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                  <tfoot>
                    <tr className="border-t-2 border-[#0B1B3D] bg-slate-50 font-mono font-extrabold text-[#0B1B3D]">
                      <td className="py-2 font-sans">TOTAL</td>
                      <td className="py-2 font-sans">
                        {statementTotals.presentDays}/{statementRows.length} Days
                      </td>
                      <td className="py-2 text-right tabular-nums whitespace-nowrap">
                        {statementTotals.calls} /{' '}
                        <span className="text-emerald-700">{statementTotals.connected}</span>
                      </td>
                      <td className="py-2 text-right tabular-nums whitespace-nowrap">
                        {formatDuration(statementTotals.talkSeconds)}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              ) : (
                <table className="w-full text-[11px] sm:text-xs border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-400 uppercase text-left text-[10px]">
                      <th className="py-1.5 font-bold">Date</th>
                      <th className="py-1.5 font-bold text-right">Calls</th>
                      <th className="py-1.5 font-bold text-right">Conn</th>
                      <th className="py-1.5 font-bold text-right">Talk</th>
                      <th className="py-1.5 font-bold text-right">Visits</th>
                      <th className="py-1.5 font-bold text-right">Paid</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 font-mono">
                    {statementRows.map((row, idx) => (
                      <tr
                        key={row.date}
                        className={
                          idx === 0
                            ? 'bg-blue-50/40'
                            : idx % 2 === 1
                              ? 'bg-white'
                              : 'bg-slate-50/70'
                        }
                      >
                        <td className="py-2 font-sans font-bold text-slate-900 whitespace-nowrap">
                          {fmtStatementDateShort(row.date)}
                        </td>
                        <td className="py-2 text-right font-bold tabular-nums">{row.totalCalls}</td>
                        <td className="py-2 text-right font-bold text-emerald-700 tabular-nums">
                          {row.connected}
                        </td>
                        <td className="py-2 text-right text-slate-700 tabular-nums whitespace-nowrap">
                          {formatDuration(row.talkSeconds)}
                        </td>
                        <td className="py-2 text-right font-semibold text-violet-700 tabular-nums">
                          {row.visits}
                        </td>
                        <td className="py-2 text-right font-bold text-emerald-700 tabular-nums">
                          {row.paid}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="border-t-2 border-[#0B1B3D] bg-slate-50 font-mono font-extrabold text-[#0B1B3D]">
                      <td className="py-2 font-sans">TOTAL</td>
                      <td className="py-2 text-right tabular-nums">{statementTotals.calls}</td>
                      <td className="py-2 text-right text-emerald-700 tabular-nums">
                        {statementTotals.connected}
                      </td>
                      <td className="py-2 text-right tabular-nums whitespace-nowrap">
                        {formatDuration(statementTotals.talkSeconds)}
                      </td>
                      <td className="py-2 text-right text-violet-700 tabular-nums">
                        {statementTotals.visits}
                      </td>
                      <td className="py-2 text-right text-emerald-700 tabular-nums">
                        {statementTotals.paid}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              )}
            </div>
          </div>
        )}

        {/* Tab 3: 4 Call Summary KPI Cards */}
        {activeSubTab === 'summary' && (
          <div className="grid grid-cols-2 gap-3 sm:gap-3.5">
            <div className="bg-white rounded-2xl p-3.5 sm:p-4 border border-slate-200/90 shadow-2xs flex flex-col justify-between">
              <div className="flex items-center gap-1.5 mb-2">
                <div className="p-1.5 bg-slate-100 rounded-xl text-slate-700 shrink-0">
                  <Phone className="w-4 h-4" />
                </div>
                <span className="text-[11px] font-bold text-slate-600 leading-tight">Total Calls</span>
              </div>
              <div className="space-y-1">
                <div className="text-2xl sm:text-3xl font-extrabold text-slate-900 tabular-nums tracking-tight">
                  {totalCalls}
                </div>
                <div className="flex items-center gap-1 text-[11px] text-slate-500 font-medium">
                  <Clock className="w-3 h-3 text-slate-400 shrink-0" />
                  <span className="truncate">{formatDuration(totalDuration)}</span>
                </div>
              </div>
            </div>

            <div className="bg-white rounded-2xl p-3.5 sm:p-4 border border-slate-200/90 shadow-2xs flex flex-col justify-between">
              <div className="flex items-center gap-1.5 mb-2">
                <div className="p-1.5 bg-emerald-50 rounded-xl text-emerald-600 shrink-0 border border-emerald-100">
                  <PhoneIncoming className="w-4 h-4" />
                </div>
                <span className="text-[11px] font-bold text-emerald-800 leading-tight">Incoming Calls</span>
              </div>
              <div className="space-y-1">
                <div className="text-2xl sm:text-3xl font-extrabold text-slate-900 tabular-nums tracking-tight">
                  {incomingCalls.length}
                </div>
                <div className="flex items-center gap-1 text-[11px] text-slate-500 font-medium">
                  <Clock className="w-3 h-3 text-slate-400 shrink-0" />
                  <span className="truncate">{formatDuration(incomingDuration)}</span>
                </div>
              </div>
            </div>

            <div className="bg-white rounded-2xl p-3.5 sm:p-4 border border-slate-200/90 shadow-2xs flex flex-col justify-between">
              <div className="flex items-center gap-1.5 mb-2">
                <div className="p-1.5 bg-blue-50 rounded-xl text-blue-600 shrink-0 border border-blue-100">
                  <PhoneOutgoing className="w-4 h-4" />
                </div>
                <span className="text-[11px] font-bold text-blue-800 leading-tight">Outgoing Calls</span>
              </div>
              <div className="space-y-1">
                <div className="text-2xl sm:text-3xl font-extrabold text-slate-900 tabular-nums tracking-tight">
                  {outgoingCalls.length}
                </div>
                <div className="flex items-center gap-1 text-[11px] text-slate-500 font-medium">
                  <Clock className="w-3 h-3 text-slate-400 shrink-0" />
                  <span className="truncate">{formatDuration(outgoingDuration)}</span>
                </div>
              </div>
            </div>

            <div className="bg-white rounded-2xl p-3.5 sm:p-4 border border-slate-200/90 shadow-2xs flex flex-col justify-between">
              <div className="flex items-center gap-1.5 mb-2">
                <div className="p-1.5 bg-rose-50 rounded-xl text-rose-600 shrink-0 border border-rose-100">
                  <PhoneMissed className="w-4 h-4" />
                </div>
                <span className="text-[11px] font-bold text-rose-800 leading-tight">Not Connected</span>
              </div>
              <div className="space-y-1">
                <div className="text-2xl sm:text-3xl font-extrabold text-slate-900 tabular-nums tracking-tight">
                  {notConnectedCalls.length}
                </div>
                <div className="flex items-center gap-1 text-[11px] text-amber-700 font-semibold">
                  <span>Connect Rate: {connectRatePct}%</span>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Tab 3: Live QA Synced Call Recordings */}
        {activeSubTab === 'recordings' && (
          <div className="space-y-2.5">
            {recordedCalls.length === 0 ? (
              <div className="bg-slate-50 border border-slate-200 rounded-2xl p-6 text-center text-xs text-slate-500 font-medium">
                No call recordings uploaded for {activeRangeLabel.toLowerCase()}.
              </div>
            ) : (
              recordedCalls.map((call) => (
                <div key={call.id} className="p-3 rounded-2xl bg-slate-50 border border-slate-200/80 space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <div>
                      <span className="font-bold text-slate-900">
                        {call.callerName || call.callerNumber}
                      </span>
                      <span className="text-slate-500 ml-2">by {call.agentName}</span>
                    </div>
                    <span className="text-[10px] text-slate-500 font-mono">
                      {formatDuration(call.durationSeconds)}
                    </span>
                  </div>
                  <CallAudioPlayer
                    callId={call.id}
                    aiAnalysis={call.aiAnalysis}
                    canAnalyzeAi={isSuperAdmin}
                    recordingUrl={call.recordingUrl}
                    fileName={`REC_${(call.callerName || call.callerNumber).replace(/\s+/g, '_')}.mp3`}
                    durationSeconds={call.durationSeconds}
                    compact
                  />
                </div>
              ))
            )}
          </div>
        )}

        {/* Tab 4: AI Reports & Morning Briefing Agent (Strictly Super Admin ONLY) */}
        {isSuperAdmin && activeSubTab === 'ai' && (
          <div className="space-y-4">
            <AiVoiceAgentPanel autoSpeakText={spokenBriefText} />
            <div className="rounded-2xl bg-gradient-to-br from-indigo-950 via-[#15285A] to-[#0B1B3D] text-white p-4 space-y-3 border border-indigo-400/20">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="space-y-0.5">
                  <div className="flex items-center gap-2">
                    <Sparkles className="w-4 h-4 text-indigo-300" />
                    <h3 className="text-sm sm:text-base font-extrabold">
                      AI Reports &amp; Daily Morning Agent
                    </h3>
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-white/15 border border-white/20 text-indigo-100">
                      {aiProviderKind === 'gemini'
                        ? 'Gemini Free AI'
                        : aiProviderKind === 'groq'
                          ? 'Groq Free AI'
                          : 'Built-in Smart Summary'}
                    </span>
                  </div>
                  <p className="text-[11px] text-indigo-200">
                    Generates executive briefings from calls, targets, {INDUSTRY_UI.visitPluralLower}, attendance, field GPS &amp; analyzed recordings.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleGenerateAiBrief()}
                    disabled={aiGenerating}
                    className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-xl bg-indigo-500 hover:bg-indigo-400 disabled:opacity-60 text-white text-xs font-extrabold cursor-pointer shadow-sm"
                  >
                    {aiGenerating ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                    <span>Generate ({activeRangeLabel})</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleSendMorningPushNow()}
                    disabled={aiPushSending}
                    className="inline-flex items-center gap-1.5 h-9 px-3 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 text-white text-xs font-extrabold cursor-pointer"
                  >
                    {aiPushSending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <BellRing className="w-3.5 h-3.5" />}
                    <span>Run Morning Push Now</span>
                  </button>
                </div>
              </div>

              {!aiProviderKind && (
                <div className="rounded-xl bg-amber-500/15 border border-amber-300/30 px-3 py-2 text-[11px] text-amber-100 flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
                  <span>
                    Currently using <strong>Built-in Free Summary (₹0)</strong>. Add a free{' '}
                    <code className="px-1 py-0.5 rounded bg-black/30 font-mono">GEMINI_API_KEY</code> (from{' '}
                    <span className="underline">aistudio.google.com</span>) or{' '}
                    <code className="px-1 py-0.5 rounded bg-black/30 font-mono">GROQ_API_KEY</code> in Render Environment Variables to unlock full LLM narratives &amp; call audio transcription.
                  </span>
                </div>
              )}

              {aiStatusMsg && (
                <div className="text-[11px] font-bold text-emerald-200 bg-emerald-500/15 border border-emerald-400/25 rounded-xl px-3 py-1.5">
                  {aiStatusMsg}
                </div>
              )}
            </div>

            {aiLoading && !selectedAiReport && (
              <div className="p-6 text-center text-xs text-slate-500 font-semibold flex items-center justify-center gap-2">
                <Loader2 className="w-4 h-4 animate-spin text-indigo-600" />
                <span>Loading saved morning briefings…</span>
              </div>
            )}

            {selectedAiReport && (
              <div className="rounded-2xl border border-indigo-200/80 bg-indigo-50/40 p-4 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-1.5 mb-1">
                      <span className="px-2 py-0.5 rounded-full bg-indigo-600 text-white text-[10px] font-extrabold">
                        {selectedAiReport.periodLabel} · {selectedAiReport.reportDateIst}
                      </span>
                      <span className="text-[10px] font-bold text-slate-500 uppercase">
                        Engine: {selectedAiReport.provider}
                      </span>
                    </div>
                    <h4 className="text-sm sm:text-base font-extrabold text-slate-900">
                      {selectedAiReport.headline}
                    </h4>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        setSpokenBriefText(
                          `Hey Boss, here is your ${selectedAiReport.periodLabel} briefing for ${selectedAiReport.reportDateIst}. ${selectedAiReport.executiveSummary}`
                        )
                      }
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-extrabold cursor-pointer"
                    >
                      <Volume2 className="w-3.5 h-3.5" />
                      <span>Listen in Voice</span>
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          await navigator.clipboard.writeText(selectedAiReport.whatsappDigest);
                          setWaDigestCopied(true);
                          setTimeout(() => setWaDigestCopied(false), 2500);
                        } catch {
                          // ignore clipboard failure
                        }
                      }}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 text-xs font-extrabold text-slate-700 cursor-pointer"
                    >
                      {waDigestCopied ? <CheckCircle className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>{waDigestCopied ? 'Copied Digest' : 'Copy WhatsApp Digest'}</span>
                    </button>
                  </div>
                </div>

                <p className="text-xs sm:text-sm text-slate-800 leading-relaxed font-medium">
                  {selectedAiReport.executiveSummary}
                </p>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div className="bg-white rounded-xl border border-slate-200 p-3 space-y-1.5">
                    <div className="text-[10px] font-extrabold uppercase tracking-wider text-emerald-700">
                      Key Highlights
                    </div>
                    <ul className="list-disc pl-4 space-y-1 text-xs text-slate-700">
                      {selectedAiReport.highlights.map((h, i) => (
                        <li key={i}>{h}</li>
                      ))}
                    </ul>
                  </div>

                  <div className="bg-white rounded-xl border border-slate-200 p-3 space-y-1.5">
                    <div className="text-[10px] font-extrabold uppercase tracking-wider text-amber-700">
                      Risks &amp; Gaps
                    </div>
                    <ul className="list-disc pl-4 space-y-1 text-xs text-slate-700">
                      {selectedAiReport.risksAndGaps.map((r, i) => (
                        <li key={i}>{r}</li>
                      ))}
                    </ul>
                  </div>

                  <div className="bg-white rounded-xl border border-slate-200 p-3 space-y-1.5">
                    <div className="text-[10px] font-extrabold uppercase tracking-wider text-blue-700">
                      Today&apos;s Action Plan
                    </div>
                    <ul className="list-disc pl-4 space-y-1 text-xs text-slate-700">
                      {selectedAiReport.actionPlan.map((a, i) => (
                        <li key={i}>{a}</li>
                      ))}
                    </ul>
                  </div>

                  <div className="bg-white rounded-xl border border-slate-200 p-3 space-y-1.5">
                    <div className="text-[10px] font-extrabold uppercase tracking-wider text-indigo-700">
                      Coaching &amp; Call Focus
                    </div>
                    <ul className="list-disc pl-4 space-y-1 text-xs text-slate-700">
                      {selectedAiReport.coachingFocus.map((c, i) => (
                        <li key={i}>{c}</li>
                      ))}
                    </ul>
                  </div>
                </div>
              </div>
            )}

            {aiReports.length > 0 && (
              <div className="space-y-2">
                <div className="text-[11px] font-extrabold uppercase tracking-wider text-slate-500">
                  Recent Saved Briefings ({aiReports.length})
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                  {aiReports.slice(0, 6).map((rep) => {
                    const isSel = selectedAiReport?.id === rep.id;
                    return (
                      <button
                        key={rep.id}
                        type="button"
                        onClick={() => setSelectedAiReport(rep)}
                        className={`text-left p-2.5 rounded-xl border transition-colors cursor-pointer ${
                          isSel
                            ? 'bg-indigo-50 border-indigo-400 ring-1 ring-indigo-300'
                            : 'bg-slate-50 hover:bg-white border-slate-200'
                        }`}
                      >
                        <div className="flex items-center justify-between text-[10px] font-bold text-slate-500 mb-0.5">
                          <span>{rep.reportDateIst} · {rep.periodLabel}</span>
                          <span className="uppercase">{rep.provider}</span>
                        </div>
                        <div className="text-xs font-extrabold text-slate-900 truncate">
                          {rep.headline}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
