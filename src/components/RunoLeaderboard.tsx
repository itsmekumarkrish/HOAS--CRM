'use client';

import React, { useState } from 'react';
import {
  Trophy,
  Phone,
  Clock,
  MapPin,
  Star,
  TrendingUp,
} from 'lucide-react';
import { CallLog, CRMUser, Lead } from '@/types/crm';
import { computeEmployeeReports } from '@/lib/employeeStats';
import { DATE_OPTIONS, DateRangeKey, filterCallsByDateRange } from '@/lib/dateFilter';
import UserAvatar from '@/components/UserAvatar';

type SortKey = 'calls' | 'talktime' | 'sitevisits';

interface RunoLeaderboardProps {
  users: CRMUser[];
  calls: CallLog[];
  leads: Lead[];
  dateRange: DateRangeKey;
  onChangeDateRange: (r: DateRangeKey) => void;
  customFrom: string;
  customTo: string;
}

export default function RunoLeaderboard({
  users,
  calls,
  leads,
  dateRange,
  onChangeDateRange,
  customFrom,
  customTo,
}: RunoLeaderboardProps) {
  const [sortBy, setSortBy] = useState<SortKey>('calls');

  const activeRangeLabel =
    DATE_OPTIONS.find((o) => o.id === dateRange)?.label ?? 'Today';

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

  const rangeCalls = filterCallsByDateRange(calls, dateRange, customFrom, customTo);
  const agents = computeEmployeeReports(
    users,
    rangeCalls,
    leads,
    targetDays,
    dateRange === 'today'
  );

  const sorted = [...agents].sort((a, b) => {
    if (sortBy === 'calls') return b.totalCalls - a.totalCalls;
    if (sortBy === 'talktime') return b.talkDurationSeconds - a.talkDurationSeconds;
    return b.assessmentsCount - a.assessmentsCount;
  });

  const fmtDuration = (secs: number) => {
    const h = Math.floor(secs / 3600);
    const m = Math.floor((secs % 3600) / 60);
    const s = secs % 60;
    if (h > 0) return `${h}h ${m}m`;
    if (m > 0) return `${m}m ${s}s`;
    return `${s}s`;
  };

  const topAgent = sorted[0];

  return (
    <div className="w-full max-w-md sm:max-w-2xl lg:max-w-7xl mx-auto space-y-4 pb-6">
      {/* ── Header ── */}
      <div className="bg-[#0B1B3D] rounded-3xl p-5 text-white relative overflow-hidden">
        <div className="absolute -top-8 -right-8 w-32 h-32 bg-blue-600/10 rounded-full" />
        <div className="flex items-center justify-between gap-3 relative z-10 flex-wrap">
          <div className="flex items-center gap-3">
            <div className="p-2.5 bg-amber-500/20 rounded-2xl">
              <Trophy className="w-6 h-6 text-amber-400" />
            </div>
            <div>
              <h2 className="font-extrabold text-white text-base">Team Leaderboard</h2>
              <p className="text-blue-300 text-xs mt-0.5">{activeRangeLabel} · Live Database Report</p>
            </div>
          </div>

          <div className="flex flex-wrap gap-1 bg-white/10 p-1 rounded-xl">
            {(['today', 'yesterday', 'week', 'month', 'all_time'] as DateRangeKey[]).map((id) => {
              const label = DATE_OPTIONS.find((o) => o.id === id)?.label ?? id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => onChangeDateRange(id)}
                  className={`px-2 py-1 rounded-lg text-[11px] font-bold transition-all cursor-pointer ${
                    dateRange === id
                      ? 'bg-white text-[#0B1B3D]'
                      : 'text-blue-200 hover:text-white'
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Top performer banner */}
        {topAgent && (
          <div className="mt-4 bg-white/10 rounded-2xl p-3.5 flex items-center gap-3 relative z-10">
            <div className="relative">
              <UserAvatar
                name={topAgent.name}
                avatar={topAgent.avatar}
                photoUrl={topAgent.photoUrl}
                sizeClass="w-12 h-12 text-sm"
                fallbackClass="bg-amber-500/30 border-2 border-amber-400 text-amber-200 font-extrabold"
                imgClassName="border-2 border-amber-400 bg-white"
              />
              <div className="absolute -top-1 -right-1 text-base">🥇</div>
            </div>
            <div className="flex-1 min-w-0">
              <div className="font-bold text-white text-sm">{topAgent.name}</div>
              <div className="text-blue-300 text-xs flex flex-wrap items-center gap-x-2">
                <span>{topAgent.totalCalls} calls</span>
                <span>·</span>
                <span>{topAgent.connectedCalls} connected ({topAgent.connectRatePct}%)</span>
                <span>·</span>
                <span>{fmtDuration(topAgent.talkDurationSeconds)} talk time</span>
              </div>
            </div>
            <Star className="w-5 h-5 text-amber-400 fill-amber-400 shrink-0" />
          </div>
        )}
      </div>

      {/* ── Sort Controls ── */}
      <div className="flex gap-2">
        {(['calls', 'talktime', 'sitevisits'] as SortKey[]).map((s) => {
          const labels: Record<SortKey, string> = {
            calls: 'Calls',
            talktime: 'Talk Time',
            sitevisits: 'Assessments',
          };
          return (
            <button
              key={s}
              type="button"
              onClick={() => setSortBy(s)}
              className={`flex-1 flex items-center justify-center gap-1 py-2.5 rounded-2xl text-xs font-bold border transition-all cursor-pointer ${
                sortBy === s
                  ? 'bg-[#0B1B3D] text-white border-transparent shadow'
                  : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
              }`}
            >
              {s === 'calls' && <Phone className="w-3 h-3" />}
              {s === 'talktime' && <Clock className="w-3 h-3" />}
              {s === 'sitevisits' && <MapPin className="w-3 h-3" />}
              {labels[s]}
            </button>
          );
        })}
      </div>

      {/* ── Agent Cards ── */}
      <div className="space-y-3">
        {sorted.map((agent, idx) => {
          const medals = ['🥇', '🥈', '🥉'];
          return (
            <div key={agent.id} className="bg-white rounded-2xl border border-slate-200/90 shadow-sm p-4 space-y-3">
              {/* Row 1: Rank + Avatar + Name + Status */}
              <div className="flex items-center gap-3">
                <span className="text-xl w-6 text-center shrink-0">{medals[idx] ?? `#${idx + 1}`}</span>
                <div className="relative shrink-0">
                  <UserAvatar
                    name={agent.name}
                    avatar={agent.avatar}
                    photoUrl={agent.photoUrl}
                    sizeClass="w-10 h-10 text-xs"
                  />
                  <span
                    className={`absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full border-2 border-white ${
                      agent.totalCalls > 0 ? 'bg-emerald-500' : 'bg-slate-300'
                    }`}
                  />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="font-bold text-slate-900 text-sm flex items-center gap-2">
                    <span className="truncate">{agent.name}</span>
                    {agent.role === 'admin' && (
                      <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">
                        Admin
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] font-semibold text-slate-500">
                    {agent.connectedCalls} connected · {agent.connectRatePct}% rate
                  </div>
                </div>
                <div className="shrink-0 text-right">
                  <div className="text-lg font-extrabold tabular-nums text-slate-900">{agent.totalCalls}</div>
                  <div className="text-[11px] text-slate-500">/ {agent.targetCalls}</div>
                </div>
              </div>

              {/* Progress Bar */}
              <div>
                <div className="flex items-center justify-between text-[11px] mb-1">
                  <span className="text-slate-500 font-medium">Target progress</span>
                  <span className="font-bold text-slate-700">{agent.targetPct}%</span>
                </div>
                <div className="w-full bg-slate-100 rounded-full h-2">
                  <div
                    className={`h-2 rounded-full transition-all ${
                      agent.targetPct >= 80
                        ? 'bg-emerald-500'
                        : agent.targetPct >= 50
                        ? 'bg-blue-500'
                        : 'bg-amber-400'
                    }`}
                    style={{ width: `${agent.targetPct}%` }}
                  />
                </div>
              </div>

              {/* Stats Row */}
              <div className="grid grid-cols-4 gap-2 pt-1 border-t border-slate-100">
                <div className="text-center">
                  <div className="text-sm font-extrabold tabular-nums text-slate-900">{agent.totalCalls}</div>
                  <div className="text-[10px] text-slate-500 font-medium">Calls</div>
                </div>
                <div className="text-center">
                  <div className="text-sm font-extrabold tabular-nums text-slate-900">
                    {fmtDuration(agent.talkDurationSeconds)}
                  </div>
                  <div className="text-[10px] text-slate-500 font-medium">Talk Time</div>
                </div>
                <div className="text-center">
                  <div className="text-sm font-extrabold tabular-nums text-slate-900">{agent.assessmentsCount}</div>
                  <div className="text-[10px] text-slate-500 font-medium">Assessments</div>
                </div>
                <div className="text-center">
                  <div className="text-sm font-extrabold tabular-nums text-slate-900">{agent.paidCount}</div>
                  <div className="text-[10px] text-slate-500 font-medium">₹9,999 Paid</div>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* ── Team Summary Card ── */}
      <div className="bg-white rounded-2xl border border-slate-200/90 shadow-sm p-4">
        <div className="flex items-center gap-2 mb-3">
          <TrendingUp className="w-4 h-4 text-blue-600" />
          <h3 className="font-bold text-slate-900 text-sm">Team Summary ({activeRangeLabel})</h3>
        </div>
        <div className="grid grid-cols-3 gap-3">
          <div className="text-center bg-slate-50 rounded-xl p-3">
            <div className="text-xl font-extrabold tabular-nums text-slate-900">
              {agents.reduce((s, a) => s + a.totalCalls, 0)}
            </div>
            <div className="text-[10px] text-slate-500 font-semibold mt-0.5">Total Calls</div>
          </div>
          <div className="text-center bg-slate-50 rounded-xl p-3">
            <div className="text-xl font-extrabold tabular-nums text-slate-900">
              {fmtDuration(agents.reduce((s, a) => s + a.talkDurationSeconds, 0))}
            </div>
            <div className="text-[10px] text-slate-500 font-semibold mt-0.5">Talk Time</div>
          </div>
          <div className="text-center bg-slate-50 rounded-xl p-3">
            <div className="text-xl font-extrabold tabular-nums text-slate-900">
              {agents.reduce((s, a) => s + a.assessmentsCount, 0)}
            </div>
            <div className="text-[10px] text-slate-500 font-semibold mt-0.5">Assessments</div>
          </div>
        </div>
      </div>
    </div>
  );
}
