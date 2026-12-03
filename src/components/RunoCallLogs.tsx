'use client';

import React, { useEffect, useRef, useState } from 'react';
import {
  PhoneIncoming,
  PhoneOutgoing,
  PhoneMissed,
  Mic,
  Filter,
  Clock,
  User,
  Pencil,
  Search,
  Users,
  History,
  Phone,
  ChevronDown,
  Check,
} from 'lucide-react';
import { CallLog, CRMUser } from '@/types/crm';
import { RUNO_DISPOSITIONS } from '@/lib/mockData';
import { computeCallAttemptMap } from '@/lib/callSequence';
import { formatDuration } from '@/lib/utils';
import CallAudioPlayer from '@/components/CallAudioPlayer';
import TrustScoreBar from '@/components/TrustScoreBar';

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
  dateRangeLabel,
  onEditCall,
  onViewHistory,
  onCallLead,
}: RunoCallLogsProps) {
  const [filter, setFilter] = useState<CallLogFilterKey>(initialFilter);
  const [agentFilter, setAgentFilter] = useState<string>(initialAgentFilter);
  const [searchQuery, setSearchQuery] = useState('');
  const [expandedCallId, setExpandedCallId] = useState<string | null>(null);
  const [isAgentMenuOpen, setIsAgentMenuOpen] = useState(false);
  const agentMenuRef = useRef<HTMLDivElement | null>(null);
  const attemptMap = computeCallAttemptMap(allCustomerCalls ?? calls);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (agentMenuRef.current && !agentMenuRef.current.contains(e.target as Node)) {
        setIsAgentMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  useEffect(() => {
    setFilter(initialFilter);
  }, [initialFilter]);

  useEffect(() => {
    setAgentFilter(initialAgentFilter);
  }, [initialAgentFilter]);

  const agentOptions = Array.from(
    new Set([
      ...users.filter((u) => u.isActive && u.role === 'employee').map((u) => u.name),
      ...calls.map((c) => c.agentName).filter(Boolean),
    ])
  );

  const q = searchQuery.trim().toLowerCase();
  const filtered = calls.filter((c) => {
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

  const filters: { key: CallLogFilterKey; label: string; color: string }[] = [
    { key: 'all', label: 'All', color: 'bg-slate-900 text-white' },
    { key: 'recorded', label: 'Audio Recorded', color: 'bg-indigo-600 text-white' },
    { key: 'connected', label: 'Connected', color: 'bg-emerald-600 text-white' },
    { key: 'not_connected', label: 'Not Connected', color: 'bg-amber-500 text-white' },
    { key: 'incoming', label: 'Incoming', color: 'bg-teal-600 text-white' },
    { key: 'outgoing', label: 'Outgoing', color: 'bg-blue-600 text-white' },
    { key: 'missed', label: 'Missed', color: 'bg-rose-500 text-white' },
    { key: 'rnr', label: 'RNR', color: 'bg-orange-500 text-white' },
  ];

  return (
    <div className="w-full max-w-md sm:max-w-2xl lg:max-w-7xl mx-auto space-y-3 pb-6">
      {/* ── Header ── */}
      <div className="bg-white rounded-3xl border border-slate-200/90 shadow-sm p-4 space-y-3">
        <div className="flex items-center gap-2 flex-wrap">
          <Filter className="w-4 h-4 text-slate-500" />
          <h2 className="font-bold text-slate-900 text-sm">Call Logs</h2>
          {dateRangeLabel && (
            <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-xl bg-blue-50 text-blue-700 border border-blue-200">
              {dateRangeLabel}
            </span>
          )}
          {isAdmin && (
            <span
              className="ml-auto flex items-center gap-1.5 text-[11px] font-bold px-2.5 py-1 rounded-xl border bg-emerald-50 text-emerald-700 border-emerald-200"
              title="Call recording is mandatory and always active"
            >
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
              Auto-Record: ON
            </span>
          )}
          <span className={`${isAdmin ? '' : 'ml-auto '}text-xs text-slate-500 font-medium`}>
            {filtered.length} records
          </span>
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
              className="w-full pl-8 pr-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-800 placeholder-slate-400 outline-none focus:bg-white focus:border-blue-400"
            />
          </div>
          {isAdmin && (
            <>
              {/* Desktop Native Select */}
              <div className="hidden sm:flex items-center gap-1.5 bg-slate-50 border border-slate-200 rounded-xl px-2.5 py-1.5 shrink-0">
                <Users className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                <select
                  value={agentFilter}
                  onChange={(e) => setAgentFilter(e.target.value)}
                  className="bg-transparent text-xs font-bold text-slate-700 outline-none cursor-pointer"
                >
                  <option value="all">All Employees</option>
                  {agentOptions.map((name) => (
                    <option key={name} value={name}>
                      {name}
                    </option>
                  ))}
                </select>
              </div>

              {/* Mobile Custom Styled Employee Dropdown */}
              <div className="relative sm:hidden" ref={agentMenuRef}>
                <button
                  type="button"
                  onClick={() => setIsAgentMenuOpen((o) => !o)}
                  className="w-full flex items-center justify-between gap-2 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-xl px-3 py-2 text-xs font-bold text-slate-800 transition-colors cursor-pointer"
                >
                  <span className="flex items-center gap-1.5 min-w-0">
                    <Users className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                    <span className="truncate">
                      {agentFilter === 'all' ? 'All Employees' : agentFilter}
                    </span>
                  </span>
                  <ChevronDown
                    className={`w-3.5 h-3.5 text-slate-500 shrink-0 transition-transform ${
                      isAgentMenuOpen ? 'rotate-180' : ''
                    }`}
                  />
                </button>

                {isAgentMenuOpen && (
                  <div className="absolute left-0 right-0 mt-1.5 bg-white rounded-2xl border border-slate-200 shadow-2xl p-1.5 z-50 max-h-64 overflow-y-auto">
                    <div className="px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                      Filter by Employee
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setAgentFilter('all');
                        setIsAgentMenuOpen(false);
                      }}
                      className={`w-full flex items-center justify-between px-2.5 py-2 rounded-xl text-xs font-semibold transition-colors cursor-pointer ${
                        agentFilter === 'all'
                          ? 'bg-blue-50 text-blue-700 font-bold'
                          : 'text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <span>All Employees</span>
                      {agentFilter === 'all' && <Check className="w-3.5 h-3.5 text-blue-600" />}
                    </button>
                    {agentOptions.map((name) => {
                      const active = agentFilter === name;
                      return (
                        <button
                          key={name}
                          type="button"
                          onClick={() => {
                            setAgentFilter(name);
                            setIsAgentMenuOpen(false);
                          }}
                          className={`w-full flex items-center justify-between px-2.5 py-2 rounded-xl text-xs font-semibold transition-colors cursor-pointer ${
                            active
                              ? 'bg-blue-50 text-blue-700 font-bold'
                              : 'text-slate-700 hover:bg-slate-50'
                          }`}
                        >
                          <span className="truncate">{name}</span>
                          {active && <Check className="w-3.5 h-3.5 text-blue-600 shrink-0" />}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </>
          )}
        </div>

        {/* Filter tabs */}
        <div className="flex gap-2 overflow-x-auto no-scrollbar">
          {filters.map((f) => (
            <button
              key={f.key}
              onClick={() => setFilter(f.key)}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap shrink-0 transition-all cursor-pointer ${
                filter === f.key ? f.color : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      {/* ── Call Rows ── */}
      {filtered.length === 0 ? (
        <div className="bg-white rounded-2xl border border-slate-200/90 p-10 text-center text-slate-400 text-sm">
          No calls in this category.
        </div>
      ) : (
        <>
        {/* Mobile & Tablet Call Cards (Unchanged) */}
        <div className="space-y-2 lg:hidden">
          {filtered.map((call) => {
            const isExpanded = expandedCallId === call.id;
            const disp = call.disposition ? RUNO_DISPOSITIONS[call.disposition] : null;
            const attemptInfo = attemptMap.get(call.id);
            return (
              <div
                key={call.id}
                className="bg-white rounded-2xl border border-slate-200/90 shadow-sm overflow-hidden"
              >
                {/* Main row */}
                <div
                  className="p-3.5 cursor-pointer hover:bg-slate-50 transition-colors"
                  onClick={() => setExpandedCallId(isExpanded ? null : call.id)}
                >
                  <div className="flex items-start gap-3">
                    {/* Call type icon */}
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

                    {/* Info */}
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="font-bold text-slate-900 text-sm truncate">
                          {call.callerName ?? call.callerNumber}
                        </span>
                        {attemptInfo && (
                          <span
                            className={`text-[10px] font-bold px-2 py-0.5 rounded-full shrink-0 ${
                              attemptInfo.attemptNumber >= 2
                                ? 'bg-[#0B1B3D] text-white'
                                : 'bg-slate-200 text-slate-700'
                            }`}
                          >
                            {attemptInfo.label}
                          </span>
                        )}
                        {call.hasRecording && (
                          <Mic className="w-3 h-3 text-blue-500 shrink-0" />
                        )}
                      </div>
                      <div className="font-mono text-xs text-slate-500 mt-0.5">{call.callerNumber}</div>
                      <div className="flex items-center gap-2 mt-1 flex-wrap">
                        {disp && (
                          <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded border ${disp.badge}`}>
                            {disp.label}
                          </span>
                        )}
                        <span className="flex items-center gap-1 text-[11px] text-slate-400">
                          <User className="w-2.5 h-2.5" />
                          {call.agentName}
                        </span>
                      </div>
                      <div className="mt-1.5">
                        <TrustScoreBar score={call.trustScore} compact showUnmarked />
                      </div>
                    </div>

                    {/* Duration + Ring time + time */}
                    <div className="shrink-0 text-right">
                      <div className="flex items-center gap-1 text-xs font-semibold text-slate-700 justify-end">
                        <Clock className="w-3 h-3 text-slate-400" />
                        <span>{formatDuration(call.durationSeconds)}</span>
                        {(call.ringDurationSeconds ?? 0) > 0 && (
                          <span className="text-[10px] font-bold text-amber-700 bg-amber-50 border border-amber-200 px-1.5 py-0.2 rounded">
                            Rang {call.ringDurationSeconds}s
                          </span>
                        )}
                      </div>
                      <div className="text-[10px] text-slate-400 mt-0.5">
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
                </div>

                {/* Expanded: Audio Player + Notes */}
                {isExpanded && (
                  <div className="border-t border-slate-100 px-3.5 pb-3.5 pt-3 space-y-3 bg-slate-50/60">
                    {call.hasRecording && call.recordingUrl ? (
                      <CallAudioPlayer
                        recordingUrl={call.recordingUrl}
                        fileName={`REC_${(call.callerName ?? 'unknown').replace(/\s/g, '_')}.m4a`}
                        durationSeconds={call.durationSeconds}
                        compact
                      />
                    ) : (
                      call.durationSeconds > 0 && (
                        <div className="bg-amber-50/80 border border-amber-200/80 rounded-2xl px-3 py-2 flex items-center justify-between gap-2">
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
                      )
                    )}
                    {call.note && (
                      <div className="bg-white rounded-xl border border-slate-200 p-2.5">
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
                    {((call.tags && call.tags.length > 0) || onEditCall || onViewHistory || onCallLead) && (
                      <div className="flex flex-wrap items-center gap-2 pt-0.5">
                        {call.tags?.map((t) => (
                          <span
                            key={t}
                            className="inline-flex items-center text-[11px] font-bold bg-slate-200 text-slate-700 px-2.5 py-1 rounded-lg"
                          >
                            {t}
                          </span>
                        ))}
                        {onCallLead ? (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onCallLead({ name: call.callerName, phone: call.callerNumber });
                            }}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 active:bg-emerald-700 text-white text-[11px] font-bold shadow-2xs transition-all cursor-pointer"
                          >
                            <Phone className="w-3 h-3" />
                            Call
                          </button>
                        ) : (
                          <a
                            href={`tel:${call.callerNumber}`}
                            onClick={(e) => e.stopPropagation()}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-bold shadow-2xs transition-all"
                          >
                            <Phone className="w-3 h-3" />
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
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-bold shadow-2xs transition-all cursor-pointer"
                          >
                            <History className="w-3 h-3" />
                            Customer History
                          </button>
                        )}
                        {onEditCall && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onEditCall(call);
                            }}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-blue-600 hover:bg-blue-500 active:bg-blue-700 text-white text-[11px] font-bold shadow-2xs transition-all cursor-pointer"
                          >
                            <Pencil className="w-3 h-3" />
                            {call.callerName ? 'Edit Call & Lead Info' : 'Add Name & Lead Details'}
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                )}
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
                {filtered.map((call) => {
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
        </>
      )}
    </div>
  );
}
