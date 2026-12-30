'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  PhoneIncoming,
  PhoneOutgoing,
  PhoneMissed,
  Mic,
  Clock,
  User,
  Pencil,
  Search,
  History,
  Phone,
  ChevronDown,
} from 'lucide-react';
import { CallLog, CRMUser } from '@/types/crm';
import { RUNO_DISPOSITIONS } from '@/lib/mockData';
import { computeCallAttemptMap } from '@/lib/callSequence';
import { formatDuration } from '@/lib/utils';
import CallAudioPlayer from '@/components/CallAudioPlayer';
import TrustScoreBar from '@/components/TrustScoreBar';
import CustomSelect from '@/components/CustomSelect';

export type CallLogFilterKey =
  | 'all'
  | 'connected'
  | 'not_connected'
  | 'incoming'
  | 'outgoing'
  | 'missed'
  | 'rnr'
  | 'recorded';

interface RunoCallLogsProps {
  calls: CallLog[];
  allCustomerCalls?: CallLog[];
  users?: CRMUser[];
  initialFilter?: CallLogFilterKey;
  initialAgentFilter?: string;
  isAdmin?: boolean;
  isSuperAdmin?: boolean;
  dateRangeLabel?: string;
  onEditCall?: (call: CallLog) => void;
  onViewHistory?: (target: { name?: string; phone: string }) => void;
  onCallLead?: (target: { name?: string; phone: string }) => void;
}

function CallTypeIcon({ type }: { type: string }) {
  if (type === 'incoming')
    return <PhoneIncoming className="w-4 h-4 text-emerald-600 shrink-0" />;
  if (type === 'outgoing')
    return <PhoneOutgoing className="w-4 h-4 text-blue-600 shrink-0" />;
  return <PhoneMissed className="w-4 h-4 text-rose-600 shrink-0" />;
}

export default function RunoCallLogs({
  calls,
  allCustomerCalls,
  users = [],
  initialFilter = 'all',
  initialAgentFilter = 'all',
  isAdmin = false,
  isSuperAdmin = false,
  dateRangeLabel,
  onEditCall,
  onViewHistory,
  onCallLead,
}: RunoCallLogsProps) {
  const [filter, setFilter] = useState<CallLogFilterKey>(initialFilter);
  const [agentFilter, setAgentFilter] = useState<string>(initialAgentFilter);
  const [searchQuery, setSearchQuery] = useState('');
  const [expandedCallId, setExpandedCallId] = useState<string | null>(null);
  const [visibleCount, setVisibleCount] = useState(50);
  const filterTabRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  useEffect(() => {
    const el = filterTabRefs.current[filter];
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
    }
  }, [filter]);

  const attemptMap = useMemo(
    () => computeCallAttemptMap(allCustomerCalls ?? calls),
    [allCustomerCalls, calls]
  );

  useEffect(() => {
    setFilter(initialFilter);
  }, [initialFilter]);

  useEffect(() => {
    setAgentFilter(initialAgentFilter);
  }, [initialAgentFilter]);

  useEffect(() => {
    setVisibleCount(50);
  }, [filter, agentFilter, searchQuery]);

  const agentOptions = useMemo(
    () =>
      Array.from(
        new Set([
          ...users.filter((u) => u.isActive && u.role !== 'admin').map((u) => u.name),
          ...calls.map((c) => c.agentName).filter(Boolean),
        ])
      ),
    [users, calls]
  );

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return calls.filter((c) => {
      if (isAdmin && agentFilter !== 'all') {
        if ((c.agentName || '').toLowerCase() !== agentFilter.toLowerCase()) return false;
      }
      if (q) {
        const hay = `${c.callerName ?? ''} ${c.callerNumber} ${c.agentName} ${c.note ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (filter === 'all') return true;
      if (filter === 'recorded') return Boolean(c.hasRecording && c.recordingUrl);
      if (filter === 'connected') {
        return c.callType !== 'missed' && c.durationSeconds > 0 && c.disposition !== 'rnr' && c.disposition !== 'busy';
      }
      if (filter === 'not_connected') {
        return c.callType === 'missed' || c.durationSeconds === 0 || c.disposition === 'rnr' || c.disposition === 'busy';
      }
      if (filter === 'rnr') return c.disposition === 'rnr';
      return c.callType === filter;
    });
  }, [calls, isAdmin, agentFilter, searchQuery, filter]);

  const visibleCalls = useMemo(() => filtered.slice(0, visibleCount), [filtered, visibleCount]);

  const filters: { key: CallLogFilterKey; label: string; dotClass?: string }[] = [
    { key: 'all', label: 'All' },
    { key: 'recorded', label: 'Audio Recorded', dotClass: 'bg-[#0B1B3D]' },
    { key: 'connected', label: 'Connected', dotClass: 'bg-emerald-500' },
    { key: 'not_connected', label: 'Not Connected', dotClass: 'bg-amber-500' },
    { key: 'incoming', label: 'Incoming', dotClass: 'bg-emerald-600' },
    { key: 'outgoing', label: 'Outgoing', dotClass: 'bg-blue-600' },
    { key: 'missed', label: 'Missed', dotClass: 'bg-rose-500' },
    { key: 'rnr', label: 'RNR', dotClass: 'bg-amber-600' },
  ];

  const agentSelectOptions = [
    { value: 'all', label: 'All Employees' },
    ...agentOptions.map((name) => ({
      value: name,
      label: name,
      avatar: name.slice(0, 2),
    })),
  ];

  return (
    <div className="w-full max-w-md sm:max-w-2xl lg:max-w-7xl mx-auto space-y-3 pb-6">
      {/* ── Deep Navy Search & Header Toolbar ── */}
      <div className="bg-gradient-to-br from-[#0B1B3D] to-[#163168] rounded-2xl border border-blue-900/40 shadow-md p-3 sm:px-4 sm:py-3.5 text-white space-y-2.5">
        <div className="space-y-1">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <h2 className="font-extrabold text-white text-sm sm:text-base leading-tight">
                Call Logs
              </h2>
              {dateRangeLabel && (
                <span className="text-[11px] font-bold px-2 py-0.5 rounded-lg bg-white/15 border border-white/20 text-blue-100 shrink-0">
                  {dateRangeLabel}
                </span>
              )}
            </div>
            {isAdmin ? (
              <span
                className="inline-flex items-center gap-1.5 text-[11px] font-bold px-2.5 py-1 rounded-full border bg-emerald-500/20 text-emerald-200 border-emerald-400/40 shrink-0"
                title="Call recording is mandatory and always active"
              >
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                Auto-Record: ON
              </span>
            ) : (
              <span className="text-xs text-blue-200 font-semibold shrink-0">
                {filtered.length} records
              </span>
            )}
          </div>
          {isAdmin && (
            <div className="text-[11px] text-blue-200 font-semibold">
              {filtered.length} synced {filtered.length === 1 ? 'call' : 'calls'}
            </div>
          )}
        </div>

        {/* Search + Employee Selector Row */}
        <div className="flex flex-col sm:flex-row gap-2">
          <div className="relative flex-1">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Search customer name, number, notes…"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-8 pr-3 py-2 bg-white/95 border border-white/20 rounded-xl text-xs text-slate-800 placeholder-slate-400 outline-none focus:bg-white shadow-2xs"
            />
          </div>
          {isAdmin && (
            <div className="sm:w-52 shrink-0">
              <CustomSelect
                value={agentFilter}
                onChange={setAgentFilter}
                menuTitle="Filter by Employee"
                menuAlign="right"
                buttonClassName="w-full flex items-center justify-between gap-2 bg-white/95 hover:bg-white border border-white/20 rounded-xl px-3 py-2 text-xs font-bold text-slate-800 transition-colors cursor-pointer shadow-2xs"
                options={agentSelectOptions}
              />
            </div>
          )}
        </div>
      </div>

      {/* ── Unified Call Type Filter Strip ── */}
      <div className="relative bg-white rounded-2xl border border-slate-200/90 p-1.5 shadow-2xs overflow-hidden">
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pr-6 lg:pr-0">
          {filters.map((f) => {
            const active = filter === f.key;
            return (
              <button
                key={f.key}
                ref={(el) => {
                  filterTabRefs.current[f.key] = el;
                }}
                type="button"
                onClick={() => setFilter(f.key)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap shrink-0 transition-all cursor-pointer ${
                  active
                    ? 'bg-[#0B1B3D] text-white border border-[#0B1B3D] shadow-2xs'
                    : 'bg-slate-50 text-slate-700 border border-slate-200/90 hover:bg-slate-100'
                }`}
              >
                {!active && f.dotClass && (
                  <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${f.dotClass}`} />
                )}
                <span>{f.label}</span>
              </button>
            );
          })}
        </div>
        <div className="pointer-events-none lg:hidden absolute right-0 top-0 bottom-0 w-7 bg-gradient-to-l from-white to-transparent" />
      </div>

      {/* ── Call Rows ── */}
      {filtered.length === 0 ? (
        <div className="bg-white rounded-2xl border border-slate-200/90 p-10 text-center text-slate-400 text-sm">
          No calls in this category.
        </div>
      ) : (
        <>
        {/* Mobile & Tablet Call Cards (Option 2: Navy Frame + Compact Text Header) */}
        <div className="space-y-2.5 lg:hidden">
          {visibleCalls.map((call) => {
            const isExpanded = expandedCallId === call.id;
            const disp = call.disposition ? RUNO_DISPOSITIONS[call.disposition] : null;
            const attemptInfo = attemptMap.get(call.id);
            const directionLabel =
              call.callType === 'incoming'
                ? 'Incoming'
                : call.callType === 'outgoing'
                  ? 'Outgoing'
                  : 'Missed';
            const isConnectedDur = call.callType !== 'missed' && call.durationSeconds > 0;
            const hasRatedTrust =
              call.trustScore !== undefined && call.trustScore !== null && call.trustScore > 0;
            return (
              <div
                key={call.id}
                className="bg-gradient-to-br from-[#0B1B3D] to-[#163168] rounded-2xl border border-blue-900/40 shadow-md p-2.5 space-y-2"
              >
                {/* Clean Navy Header */}
                <div
                  className="px-1 flex items-start justify-between gap-2 text-white cursor-pointer"
                  onClick={() => setExpandedCallId(isExpanded ? null : call.id)}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="font-extrabold text-white text-sm truncate">
                        {call.callerName ?? call.callerNumber}
                      </span>
                      {attemptInfo && (
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-white/15 border border-white/20 text-blue-100 shrink-0">
                          {attemptInfo.label}
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-blue-200 mt-0.5 truncate">
                      <span className="font-mono">{call.callerNumber}</span>
                      {' · '}
                      <span>{directionLabel}</span>
                      {(call.ringDurationSeconds ?? 0) > 0 && ` · Rang ${call.ringDurationSeconds}s`}
                    </div>
                  </div>

                  <div className="shrink-0 text-right">
                    <span
                      className={`inline-block text-[11px] font-bold px-2.5 py-0.5 rounded-full border ${
                        isConnectedDur
                          ? 'bg-emerald-500/20 border-emerald-400/30 text-emerald-200'
                          : 'bg-rose-500/20 border-rose-400/30 text-rose-200'
                      }`}
                    >
                      {call.durationSeconds > 0
                        ? formatDuration(call.durationSeconds)
                        : call.callType === 'missed'
                          ? 'Missed'
                          : '0s'}
                    </span>
                    <div className="text-[10px] text-blue-200/80 mt-0.5">
                      {new Date(call.timestamp).toLocaleString('en-IN', {
                        day: '2-digit',
                        month: 'short',
                        hour: '2-digit',
                        minute: '2-digit',
                        hour12: true,
                      })}
                    </div>
                  </div>
                </div>

                {/* Crisp White Inner Card */}
                <div className="bg-white/95 rounded-xl p-2.5 space-y-2 shadow-2xs">
                  <div
                    className="flex items-center justify-between gap-2 cursor-pointer"
                    onClick={() => setExpandedCallId(isExpanded ? null : call.id)}
                  >
                    <div className="flex items-center gap-1.5 flex-wrap min-w-0 text-xs">
                      <span className="px-2 py-0.5 rounded-md bg-slate-100 border border-slate-200 text-[11px] font-bold text-slate-700 shrink-0">
                        {call.agentName}
                      </span>
                      {disp && (
                        <span className={`text-[10px] font-bold px-2 py-0.5 rounded-md border ${disp.badge}`}>
                          {disp.label}
                        </span>
                      )}
                      {hasRatedTrust ? (
                        <TrustScoreBar score={call.trustScore} compact />
                      ) : (
                        <span className="text-[11px] font-semibold text-slate-400">
                          · Trust: <strong className="text-slate-600">—</strong>
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <span className="p-1.5 rounded-lg bg-slate-100 text-slate-600 border border-slate-200">
                        <ChevronDown
                          className={`w-3.5 h-3.5 transition-transform ${isExpanded ? 'rotate-180' : ''}`}
                        />
                      </span>
                    </div>
                  </div>

                  {/* Always-Visible Audio Player Bar when Recording Exists */}
                  {call.hasRecording && call.recordingUrl && (
                    <div onClick={(e) => e.stopPropagation()}>
                      <CallAudioPlayer
                        callId={call.id}
                        aiAnalysis={call.aiAnalysis}
                        canAnalyzeAi={isSuperAdmin}
                        recordingUrl={call.recordingUrl}
                        fileName={`REC_${(call.callerName ?? 'unknown').replace(/\s/g, '_')}.m4a`}
                        durationSeconds={call.durationSeconds}
                        compact
                      />
                    </div>
                  )}

                  {/* Expanded: Missing Recording Warning + Notes + Equal 3-Button Action Bar */}
                  {isExpanded && (
                    <div className="border-t border-slate-100 pt-2.5 space-y-2">
                      {!(call.hasRecording && call.recordingUrl) && call.durationSeconds > 0 && (
                        <div className="bg-amber-50/80 border border-amber-200/80 rounded-xl px-3 py-2 flex items-center justify-between gap-2">
                          <span className="text-[11px] font-semibold text-amber-800 truncate">
                            Recording not uploaded to cloud yet
                          </span>
                          {onEditCall && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onEditCall(call);
                              }}
                              className="text-[10px] font-bold px-2.5 py-1 rounded-lg bg-amber-600 hover:bg-amber-500 text-white shrink-0 cursor-pointer transition-colors"
                            >
                              Upload Audio
                            </button>
                          )}
                        </div>
                      )}
                      {call.note && (
                        <div className="bg-slate-50 rounded-xl border border-slate-200/80 p-2.5">
                          <p className="text-[10px] font-bold text-slate-500 uppercase mb-1">Notes</p>
                          <p className="text-xs text-slate-700 leading-relaxed">{call.note}</p>
                        </div>
                      )}
                      {call.nextFollowUpDate && (
                        <div className="flex items-center gap-2 bg-blue-50 border border-blue-100 rounded-xl px-2.5 py-2 text-xs text-blue-700 font-semibold">
                          Follow-up: {call.nextFollowUpDate}
                          {call.nextFollowUpTime && ` at ${call.nextFollowUpTime}`}
                        </div>
                      )}
                      {call.tags && call.tags.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5">
                          {call.tags.map((t) => (
                            <span
                              key={t}
                              className="inline-flex items-center text-[10px] font-semibold bg-slate-100 border border-slate-200 text-slate-600 px-2 py-0.5 rounded-md"
                            >
                              {t}
                            </span>
                          ))}
                        </div>
                      )}
                      {(onCallLead || onViewHistory || onEditCall || call.callerNumber) && (
                        <div className="flex items-center gap-1.5 pt-0.5">
                          {onCallLead ? (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onCallLead({ name: call.callerName, phone: call.callerNumber });
                              }}
                              className="flex-1 inline-flex items-center justify-center gap-1.5 py-2 px-2.5 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 text-xs font-bold transition-all cursor-pointer"
                            >
                              <Phone className="w-3.5 h-3.5" />
                              Call
                            </button>
                          ) : (
                            <a
                              href={`tel:${call.callerNumber}`}
                              onClick={(e) => e.stopPropagation()}
                              className="flex-1 inline-flex items-center justify-center gap-1.5 py-2 px-2.5 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 text-xs font-bold transition-all"
                            >
                              <Phone className="w-3.5 h-3.5" />
                              Call
                            </a>
                          )}
                          {onViewHistory && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onViewHistory({
                                  name: call.callerName,
                                  phone: call.callerNumber,
                                });
                              }}
                              className="flex-1 inline-flex items-center justify-center gap-1.5 py-2 px-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200 text-xs font-bold transition-all cursor-pointer"
                            >
                              <History className="w-3.5 h-3.5" />
                              History
                            </button>
                          )}
                          {onEditCall && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onEditCall(call);
                              }}
                              className="flex-1 inline-flex items-center justify-center gap-1.5 py-2 px-2.5 rounded-xl bg-[#0B1B3D] hover:bg-[#163168] text-white text-xs font-bold transition-all cursor-pointer"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                              {call.callerName ? 'Edit Lead' : 'Add Lead'}
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {/* Desktop Call Logs Table (lg+ only) */}
        <div className="hidden lg:block bg-white rounded-2xl border border-slate-200/90 shadow-2xs overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50/90 border-b border-slate-200/80 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  <th className="py-3 px-4">Customer &amp; Number</th>
                  <th className="py-3 px-3">Call Attempt</th>
                  <th className="py-3 px-3">Agent &amp; Time</th>
                  <th className="py-3 px-3">Duration</th>
                  <th className="py-3 px-3">Outcome &amp; Notes</th>
                  <th className="py-3 px-3">Recording</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {visibleCalls.map((call) => {
                  const disp = call.disposition ? RUNO_DISPOSITIONS[call.disposition] : null;
                  const attemptInfo = attemptMap.get(call.id);
                  const isRecExpanded = expandedCallId === call.id;
                  return (
                    <React.Fragment key={`desk-call-${call.id}`}>
                      <tr className="hover:bg-slate-50/80 transition-colors">
                        {/* Customer & Direction */}
                        <td className="py-3 px-4 align-middle">
                          <div className="flex items-center gap-2.5">
                            <div
                              className={`p-2 rounded-xl shrink-0 ${
                                call.callType === 'incoming'
                                  ? 'bg-emerald-50'
                                  : call.callType === 'outgoing'
                                  ? 'bg-blue-50'
                                  : 'bg-rose-50'
                              }`}
                            >
                              <CallTypeIcon type={call.callType} />
                            </div>
                            <div className="min-w-0">
                              <button
                                type="button"
                                onClick={() =>
                                  onViewHistory?.({
                                    name: call.callerName,
                                    phone: call.callerNumber,
                                  })
                                }
                                className="font-bold text-slate-900 hover:text-blue-600 text-sm truncate block text-left cursor-pointer"
                              >
                                {call.callerName ?? call.callerNumber}
                              </button>
                              <div className="font-mono text-slate-500 text-[11px]">{call.callerNumber}</div>
                            </div>
                          </div>
                        </td>

                        {/* Attempt Pill */}
                        <td className="py-3 px-3 align-middle">
                          {attemptInfo ? (
                            <span
                              className={`inline-flex text-[10px] font-bold px-2.5 py-0.5 rounded-full whitespace-nowrap ${
                                attemptInfo.attemptNumber >= 2
                                  ? 'bg-[#0B1B3D] text-white'
                                  : 'bg-slate-200 text-slate-700'
                              }`}
                            >
                              {attemptInfo.label}
                            </span>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>

                        {/* Agent & Time */}
                        <td className="py-3 px-3 align-middle">
                          <div className="font-semibold text-slate-800">{call.agentName}</div>
                          <div className="text-[11px] text-slate-400">
                            {new Date(call.timestamp).toLocaleString('en-IN', {
                              day: '2-digit',
                              month: 'short',
                              hour: '2-digit',
                              minute: '2-digit',
                              hour12: true,
                            })}
                          </div>
                        </td>

                        {/* Duration & Ring */}
                        <td className="py-3 px-3 align-middle whitespace-nowrap">
                          <div className="flex items-center gap-1 font-bold text-slate-800">
                            <Clock className="w-3 h-3 text-slate-400" />
                            <span>{formatDuration(call.durationSeconds)}</span>
                          </div>
                          {(call.ringDurationSeconds ?? 0) > 0 && (
                            <span className="inline-block mt-0.5 text-[10px] font-bold text-amber-700 bg-amber-50 border border-amber-200 px-1.5 py-0.2 rounded">
                              Rang {call.ringDurationSeconds}s
                            </span>
                          )}
                        </td>

                        {/* Outcome & Notes */}
                        <td className="py-3 px-3 align-middle max-w-[260px]">
                          <div className="flex flex-col items-start gap-1">
                            {disp ? (
                              <span className={`text-[10px] font-bold px-2 py-0.5 rounded border ${disp.badge}`}>
                                {disp.label}
                              </span>
                            ) : (
                              <span className="text-[11px] text-slate-400 italic">No outcome</span>
                            )}
                            <TrustScoreBar score={call.trustScore} compact showUnmarked />
                            {call.note && (
                              <p className="text-[11px] text-slate-600 truncate max-w-[240px]" title={call.note}>
                                {call.note}
                              </p>
                            )}
                            {call.nextFollowUpDate && (
                              <span className="text-[10px] text-blue-700 font-semibold">
                                Next: {call.nextFollowUpDate}
                                {call.nextFollowUpTime ? ` ${call.nextFollowUpTime}` : ''}
                              </span>
                            )}
                          </div>
                        </td>

                        {/* Recording */}
                        <td className="py-3 px-3 align-middle">
                          {call.hasRecording && call.recordingUrl ? (
                            <button
                              type="button"
                              onClick={() => setExpandedCallId(isRecExpanded ? null : call.id)}
                              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-colors cursor-pointer ${
                                isRecExpanded
                                  ? 'bg-blue-600 text-white border-blue-600'
                                  : 'bg-blue-50 text-blue-700 border-blue-200 hover:bg-blue-100'
                              }`}
                            >
                              <Mic className="w-3 h-3" />
                              {isRecExpanded ? 'Hide Audio' : 'Play Rec'}
                            </button>
                          ) : call.durationSeconds > 0 && onEditCall ? (
                            <button
                              type="button"
                              onClick={() => onEditCall(call)}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-bold bg-amber-50 text-amber-800 border border-amber-200 hover:bg-amber-100 transition-colors cursor-pointer"
                            >
                              <Mic className="w-3 h-3" />
                              Upload Audio
                            </button>
                          ) : (
                            <span className="text-[11px] text-slate-400">No audio</span>
                          )}
                        </td>

                        {/* Actions */}
                        <td className="py-3 px-4 align-middle">
                          <div className="flex items-center justify-end gap-1.5">
                            {onCallLead ? (
                              <button
                                type="button"
                                onClick={() => onCallLead({ name: call.callerName, phone: call.callerNumber })}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-bold cursor-pointer"
                              >
                                <Phone className="w-3 h-3" />
                                Call
                              </button>
                            ) : (
                              <a
                                href={`tel:${call.callerNumber}`}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-bold"
                              >
                                <Phone className="w-3 h-3" />
                                Call
                              </a>
                            )}
                            {onViewHistory && (
                              <button
                                type="button"
                                onClick={() =>
                                  onViewHistory({ name: call.callerName, phone: call.callerNumber })
                                }
                                className="p-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200 cursor-pointer"
                                title="Customer History"
                              >
                                <History className="w-3.5 h-3.5" />
                              </button>
                            )}
                            {onEditCall && (
                              <button
                                type="button"
                                onClick={() => onEditCall(call)}
                                className="p-1.5 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 cursor-pointer"
                                title={call.callerName ? 'Edit Call & Lead Info' : 'Add Name & Lead Details'}
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                      {isRecExpanded && call.hasRecording && (
                        <tr className="bg-blue-50/40">
                          <td colSpan={7} className="px-4 py-2.5">
                            <CallAudioPlayer
                              callId={call.id}
                              aiAnalysis={call.aiAnalysis}
                              canAnalyzeAi={isSuperAdmin}
                              recordingUrl={call.recordingUrl}
                              fileName={`REC_${(call.callerName ?? 'unknown').replace(/\s/g, '_')}.m4a`}
                              durationSeconds={call.durationSeconds}
                              compact
                            />
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        {visibleCount < filtered.length && (
          <div className="flex justify-center pt-1">
            <button
              type="button"
              onClick={() => setVisibleCount((prev) => prev + 50)}
              className="px-4 py-2.5 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 text-xs font-extrabold text-slate-700 shadow-2xs cursor-pointer"
            >
              Show 50 More Calls ({filtered.length - visibleCount} remaining)
            </button>
          </div>
        )}
        </>
      )}
    </div>
  );
}
