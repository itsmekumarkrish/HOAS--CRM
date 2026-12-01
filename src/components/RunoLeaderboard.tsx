'use client';

import React, { useState } from 'react';
import {
  Trophy,
  Phone,
  Clock,
  MapPin,
  Star,
  TrendingUp,
  ChevronDown,
} from 'lucide-react';
import { TelecallerStats } from '@/types/crm';
import { INITIAL_TELECALLERS } from '@/lib/mockData';

type SortKey = 'calls' | 'talktime' | 'sitevisits';

const statusDot: Record<string, string> = {
  calling: 'bg-emerald-500',
  online: 'bg-blue-500',
  idle: 'bg-amber-400',
  offline: 'bg-slate-300',
};

const statusLabel: Record<string, string> = {
  calling: 'On Call',
  online: 'Online',
  idle: 'Idle',
  offline: 'Offline',
};

export default function RunoLeaderboard() {
  const [agents] = useState<TelecallerStats[]>(INITIAL_TELECALLERS);
  const [sortBy, setSortBy] = useState<SortKey>('calls');

  const sorted = [...agents].sort((a, b) => {
    if (sortBy === 'calls') return b.todayCalls - a.todayCalls;
    if (sortBy === 'talktime') return b.totalDurationSeconds - a.totalDurationSeconds;
    return b.siteVisitsScheduled - a.siteVisitsScheduled;
  });

  const fmtDuration = (secs: number) => {
    const h = Math.floor(secs / 3600);
    const m = Math.floor((secs % 3600) / 60);
    if (h > 0) return `${h}h ${m}m`;
    return `${m}m`;
  };

  const topAgent = sorted[0];

  return (
    <div className="w-full max-w-md sm:max-w-2xl lg:max-w-5xl mx-auto space-y-4 pb-6">
      {/* ── Header ── */}
      <div className="bg-[#0B1B3D] rounded-3xl p-5 text-white relative overflow-hidden">
        <div className="absolute -top-8 -right-8 w-32 h-32 bg-blue-600/10 rounded-full" />
        <div className="flex items-center gap-3 relative z-10">
          <div className="p-2.5 bg-amber-500/20 rounded-2xl">
            <Trophy className="w-6 h-6 text-amber-400" />
          </div>
          <div>
            <h2 className="font-extrabold text-white text-base">Team Leaderboard</h2>
            <p className="text-blue-300 text-xs mt-0.5">Today&apos;s Performance</p>
          </div>
        </div>

        {/* Top performer banner */}
        {topAgent && (
          <div className="mt-4 bg-white/10 rounded-2xl p-3.5 flex items-center gap-3 relative z-10">
            <div className="relative">
              <div className="w-12 h-12 rounded-full bg-amber-500/30 border-2 border-amber-400 flex items-center justify-center text-sm font-extrabold text-amber-200">
                {topAgent.avatar}
              </div>
              <div className="absolute -top-1 -right-1 text-base">🥇</div>
            </div>
            <div className="flex-1 min-w-0">
              <div className="font-bold text-white text-sm">{topAgent.name}</div>
              <div className="text-blue-300 text-xs flex items-center gap-2">
                <span>{topAgent.todayCalls} calls today</span>
                <span>·</span>
                <span>{fmtDuration(topAgent.totalDurationSeconds)} talk time</span>
              </div>
            </div>
            <Star className="w-5 h-5 text-amber-400 fill-amber-400 shrink-0" />
          </div>
        )}
      </div>

      {/* ── Sort Controls ── */}
      <div className="flex gap-2">
        {(['calls', 'talktime', 'sitevisits'] as SortKey[]).map((s) => {
          const labels: Record<SortKey, string> = { calls: 'Calls', talktime: 'Talk Time', sitevisits: 'Assessments' };
          return (
            <button
              key={s}
              onClick={() => setSortBy(s)}
              className={`flex-1 flex items-center justify-center gap-1 py-2.5 rounded-2xl text-xs font-bold border transition-all ${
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
          const pct = Math.min(100, Math.round((agent.todayCalls / agent.targetCalls) * 100));
          const medals = ['🥇', '🥈', '🥉'];
          return (
            <div key={agent.id} className="bg-white rounded-2xl border border-slate-200/90 shadow-sm p-4 space-y-3">
              {/* Row 1: Rank + Avatar + Name + Status */}
              <div className="flex items-center gap-3">
                <span className="text-xl w-6 text-center shrink-0">{medals[idx] ?? `#${idx + 1}`}</span>
                <div className="relative shrink-0">
                  <div className="w-10 h-10 rounded-full bg-[#0B1B3D] text-white flex items-center justify-center text-xs font-bold">
                    {agent.avatar}
                  </div>
                  <span className={`absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full border-2 border-white ${statusDot[agent.status]}`} />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="font-bold text-slate-900 text-sm">{agent.name}</div>
                  <div className={`text-[11px] font-semibold ${agent.status === 'calling' ? 'text-emerald-600' : 'text-slate-500'}`}>
                    {statusLabel[agent.status]}
                  </div>
                </div>
                <div className="shrink-0 text-right">
                  <div className="text-lg font-extrabold tabular-nums text-slate-900">{agent.todayCalls}</div>
                  <div className="text-[11px] text-slate-500">/ {agent.targetCalls}</div>
                </div>
              </div>

              {/* Progress Bar */}
              <div>
                <div className="flex items-center justify-between text-[11px] mb-1">
                  <span className="text-slate-500 font-medium">Daily target</span>
                  <span className="font-bold text-slate-700">{pct}%</span>
                </div>
                <div className="w-full bg-slate-100 rounded-full h-2">
                  <div
                    className={`h-2 rounded-full transition-all ${
                      pct >= 80 ? 'bg-emerald-500' : pct >= 50 ? 'bg-blue-500' : 'bg-amber-400'
                    }`}
                    style={{ width: `${pct}%` }}
                  />
                </div>
              </div>

              {/* Stats Row */}
              <div className="grid grid-cols-4 gap-2">
                <div className="text-center">
                  <div className="text-sm font-extrabold tabular-nums text-slate-900">{agent.todayCalls}</div>
                  <div className="text-[10px] text-slate-500 font-medium">Calls</div>
                </div>
                <div className="text-center">
                  <div className="text-sm font-extrabold tabular-nums text-slate-900">{fmtDuration(agent.totalDurationSeconds)}</div>
                  <div className="text-[10px] text-slate-500 font-medium">Talk Time</div>
                </div>
                <div className="text-center">
                  <div className="text-sm font-extrabold tabular-nums text-slate-900">{agent.siteVisitsScheduled}</div>
                  <div className="text-[10px] text-slate-500 font-medium">Assessments</div>
                </div>
                <div className="text-center">
                  <div className="text-sm font-extrabold tabular-nums text-slate-900">{agent.dealsClosed}</div>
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
          <h3 className="font-bold text-slate-900 text-sm">Team Summary (Today)</h3>
        </div>
        <div className="grid grid-cols-3 gap-3">
          <div className="text-center bg-slate-50 rounded-xl p-3">
            <div className="text-xl font-extrabold tabular-nums text-slate-900">
              {agents.reduce((s, a) => s + a.todayCalls, 0)}
            </div>
            <div className="text-[10px] text-slate-500 font-semibold mt-0.5">Total Calls</div>
          </div>
          <div className="text-center bg-slate-50 rounded-xl p-3">
            <div className="text-xl font-extrabold tabular-nums text-slate-900">
              {fmtDuration(agents.reduce((s, a) => s + a.totalDurationSeconds, 0))}
            </div>
            <div className="text-[10px] text-slate-500 font-semibold mt-0.5">Talk Time</div>
          </div>
          <div className="text-center bg-slate-50 rounded-xl p-3">
            <div className="text-xl font-extrabold tabular-nums text-slate-900">
              {agents.reduce((s, a) => s + a.siteVisitsScheduled, 0)}
            </div>
            <div className="text-[10px] text-slate-500 font-semibold mt-0.5">Assessments</div>
          </div>
        </div>
      </div>
    </div>
  );
}
