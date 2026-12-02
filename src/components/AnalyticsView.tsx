'use client';

import React, { useState } from 'react';
import {
  Phone,
  PhoneIncoming,
  PhoneOutgoing,
  PhoneMissed,
  Clock,
  Calendar,
  ChevronDown,
  BarChart3,
  FileSpreadsheet,
  Share2,
  Users,
  CheckCircle,
} from 'lucide-react';
import { CallLog, CRMUser, Lead } from '@/types/crm';
import { formatDuration } from '@/lib/utils';
import { computeEmployeeReports, isConnectedCall } from '@/lib/employeeStats';
import { DATE_OPTIONS, DateRangeKey, filterCallsByDateRange } from '@/lib/dateFilter';
import CallAudioPlayer from '@/components/CallAudioPlayer';
import UserAvatar from '@/components/UserAvatar';

interface AnalyticsViewProps {
  calls: CallLog[];
  leads: Lead[];
  users: CRMUser[];
  dateRange: DateRangeKey;
  onChangeDateRange: (r: DateRangeKey) => void;
  customFrom: string;
  customTo: string;
  onViewEmployeeCalls?: (employeeName: string) => void;
}

export default function AnalyticsView({
  calls,
  leads,
  users,
  dateRange,
  onChangeDateRange,
  customFrom,
  customTo,
  onViewEmployeeCalls,
}: AnalyticsViewProps) {
  const [activeSubTab, setActiveSubTab] = useState<'employees' | 'summary' | 'recordings'>('employees');
  const [isGraphViewOpen, setIsGraphViewOpen] = useState(false);
  const [shareCopied, setShareCopied] = useState(false);

  const rangeCalls = filterCallsByDateRange(calls, dateRange, customFrom, customTo);
  const activeRangeLabel = DATE_OPTIONS.find((o) => o.id === dateRange)?.label ?? 'Today';

  const customDays = (() => {
    if (!customFrom || !customTo) return 1;
    const diff = Math.round(
      (new Date(customTo).getTime() - new Date(customFrom).getTime()) / (1000 * 60 * 60 * 24)
    );
    return Math.max(1, diff + 1);
  })();

  const targetDays =
    dateRange === 'today' || dateRange === 'yesterday'
      ? 1
      : dateRange === 'week'
      ? 7
      : dateRange === 'month' || dateRange === 'last_month'
      ? 30
      : dateRange === 'all_time'
      ? 60
      : customDays;

  const totalCalls = rangeCalls.length;
  const connectedCalls = rangeCalls.filter(isConnectedCall);
  const incomingCalls = rangeCalls.filter((c) => c.callType === 'incoming');
  const outgoingCalls = rangeCalls.filter((c) => c.callType === 'outgoing');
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
    dateRange === 'today'
  );

  const recordedCalls = rangeCalls
    .filter((c) => c.hasRecording && c.recordingUrl)
    .slice(0, 10);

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
      'Assessments',
      'Paid (9999)',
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
    a.download = `hoas-employee-report-${dateRange}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleShareSummary = async () => {
    const lines = [
      `HOAS- CRM Employee Report (${activeRangeLabel})`,
      `Total Calls: ${totalCalls} | Connected: ${connectedCalls.length} (${connectRatePct}%) | Talk Time: ${formatDuration(totalDuration)}`,
      '',
      ...agentStats.map(
        (a) =>
          `• ${a.name}: ${a.totalCalls}/${a.targetCalls} calls · ${a.connectedCalls} connected · ${formatDuration(a.talkDurationSeconds)} · ${a.assessmentsCount} assess · ${a.paidCount} paid`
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
    <div className="w-full max-w-md sm:max-w-2xl lg:max-w-7xl mx-auto space-y-4 box-border pb-6">
      <div className="bg-white rounded-3xl border border-slate-200/90 shadow-sm p-4 sm:p-5 w-full box-border">
        {/* Card Header: Title + Export Icons */}
        <div className="flex items-center justify-between pb-3 border-b border-slate-100 gap-2">
          <div>
            <h2 className="text-base sm:text-lg font-extrabold text-slate-900 tracking-tight">
              Employee-Wise Report &amp; Analytics
            </h2>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Live calling productivity, connect rate, talk time &amp; conversions per employee
            </p>
          </div>
          <div className="flex items-center gap-1.5 text-slate-500 shrink-0">
            <button
              type="button"
              title="Download Employee CSV Report"
              onClick={handleExportCsv}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 rounded-xl transition-colors text-slate-700 text-[11px] font-bold cursor-pointer"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" />
              <span className="hidden sm:inline">CSV</span>
            </button>
            <button
              type="button"
              title="Copy Summary"
              onClick={handleShareSummary}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-emerald-50 hover:bg-emerald-100 rounded-xl transition-colors text-emerald-700 text-[11px] font-bold cursor-pointer"
            >
              {shareCopied ? <CheckCircle className="w-3.5 h-3.5" /> : <Share2 className="w-3.5 h-3.5" />}
              <span className="hidden sm:inline">{shareCopied ? 'Copied' : 'Share'}</span>
            </button>
          </div>
        </div>

        {/* Date Filter Bar */}
        <div className="my-3.5 bg-slate-100/80 rounded-2xl p-2.5 flex items-center justify-between gap-2 border border-slate-200/70">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-700 min-w-0">
            <Calendar className="w-4 h-4 text-blue-600 shrink-0" />
            <span className="truncate">{activeRangeLabel} ({totalCalls} calls)</span>
          </div>

          <div className="relative shrink-0">
            <select
              value={dateRange}
              onChange={(e) => onChangeDateRange(e.target.value as DateRangeKey)}
              className="appearance-none bg-white font-bold text-xs text-slate-800 py-1.5 pl-3 pr-7 rounded-xl border border-slate-200 shadow-2xs focus:outline-none cursor-pointer"
            >
              {DATE_OPTIONS.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.label}
                </option>
              ))}
            </select>
            <ChevronDown className="w-3.5 h-3.5 text-slate-500 absolute right-2 top-1/2 -translate-y-1/2 pointer-events-none" />
          </div>
        </div>

        {/* Graph View Accordion Pill */}
        <div className="mb-4">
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
                        width: `${(rangeCalls.filter((c) => c.callType === 'missed').length / totalCalls) * 100}%`,
                      }}
                      className="bg-rose-500"
                      title={`Missed: ${rangeCalls.filter((c) => c.callType === 'missed').length}`}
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
                  <span className="w-2 h-2 rounded-full bg-amber-500 inline-block" /> Not Connected ({notConnectedCalls.length})
                </span>
              </div>
            </div>
          )}
        </div>

        {/* Sub-Tabs */}
        <div className="flex justify-center border-b border-slate-100 mb-4">
          <div className="flex gap-6 text-xs font-semibold">
            <button
              type="button"
              onClick={() => setActiveSubTab('employees')}
              className={`pb-2.5 relative transition-colors flex items-center gap-1.5 cursor-pointer ${
                activeSubTab === 'employees' ? 'text-slate-900 font-bold' : 'text-slate-400 hover:text-slate-600'
              }`}
            >
              <Users className="w-3.5 h-3.5" />
              <span>Employee Report ({agentStats.length})</span>
              {activeSubTab === 'employees' && (
                <span className="absolute bottom-0 left-1/2 -translate-x-1/2 w-1.5 h-1.5 bg-[#0B1B3D] rounded-full" />
              )}
            </button>

            <button
              type="button"
              onClick={() => setActiveSubTab('summary')}
              className={`pb-2.5 relative transition-colors flex items-center gap-1.5 cursor-pointer ${
                activeSubTab === 'summary' ? 'text-slate-900 font-bold' : 'text-slate-400 hover:text-slate-600'
              }`}
            >
              <BarChart3 className="w-3.5 h-3.5" />
              <span>Call Summary</span>
              {activeSubTab === 'summary' && (
                <span className="absolute bottom-0 left-1/2 -translate-x-1/2 w-1.5 h-1.5 bg-[#0B1B3D] rounded-full" />
              )}
            </button>

            <button
              type="button"
              onClick={() => setActiveSubTab('recordings')}
              className={`pb-2.5 relative transition-colors cursor-pointer ${
                activeSubTab === 'recordings' ? 'text-slate-900 font-bold' : 'text-slate-400 hover:text-slate-600'
              }`}
            >
              <span>Audio ({recordedCalls.length})</span>
              {activeSubTab === 'recordings' && (
                <span className="absolute bottom-0 left-1/2 -translate-x-1/2 w-1.5 h-1.5 bg-[#0B1B3D] rounded-full" />
              )}
            </button>
          </div>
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
                        Connect rate: <strong className="text-slate-700">{agent.connectRatePct}%</strong> · Leads owned: <strong className="text-slate-700">{agent.leadsOwned}</strong>
                      </div>
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="text-sm sm:text-base font-extrabold text-slate-900 tabular-nums">
                      {agent.totalCalls} <span className="text-xs font-semibold text-slate-400">/ {agent.targetCalls}</span>
                    </div>
                    <div className="text-[10px] font-bold text-blue-700">{agent.targetPct}% Target</div>
                  </div>
                </div>

                {/* Progress bar */}
                <div className="w-full bg-slate-200 rounded-full h-1.5">
                  <div
                    className={`h-1.5 rounded-full transition-all ${
                      agent.targetPct >= 80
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
                    <div className="text-[10px] font-semibold text-slate-500">Assessments</div>
                    <div className="text-sm font-extrabold text-purple-700 tabular-nums">{agent.assessmentsCount}</div>
                  </div>
                  <div className="bg-white rounded-xl border border-slate-200/70 px-2.5 py-2 col-span-2 sm:col-span-1">
                    <div className="text-[10px] font-semibold text-slate-500">₹9,999 Paid</div>
                    <div className="text-sm font-extrabold text-teal-700 tabular-nums">{agent.paidCount}</div>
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

        {/* Tab 2: 4 Call Summary KPI Cards */}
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
      </div>
    </div>
  );
}
