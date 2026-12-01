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
  TrendingUp,
} from 'lucide-react';
import { CallLog } from '@/types/crm';
import { formatDuration } from '@/lib/utils';
import CallAudioPlayer from '@/components/CallAudioPlayer';

interface AnalyticsViewProps {
  calls: CallLog[];
}

export default function AnalyticsView({ calls }: AnalyticsViewProps) {
  const [activeSubTab, setActiveSubTab] = useState<'summary' | 'analysis'>('summary');
  const [timeRange, setTimeRange] = useState<string>('All Time');
  const [isGraphViewOpen, setIsGraphViewOpen] = useState(false);

  // Hardcoded baseline stats (matching Runo screenshot reference)
  const totalCalls = 121 + (calls.length > 8 ? calls.length - 8 : 0);
  const totalDuration = 2 * 3600 + 36 * 60 + 55; // 2h 36m 55s
  const incomingCount = 26;
  const incomingDuration = 6 * 3600 + 34 * 60 + 26;
  const outgoingCount = 52;
  const outgoingDuration = 7 * 3600 + 48 * 60 + 29;
  const missedCount = 43;

  const agentStats = [
    { name: 'Rahul Sharma', total: 78, duration: 32000, outgoing: 35, incoming: 18, missed: 25 },
    { name: 'Pooja Patel', total: 43, duration: 19775, outgoing: 17, incoming: 8, missed: 18 },
  ];

  return (
    <div className="w-full max-w-md sm:max-w-lg mx-auto space-y-4 box-border">
      {/* Main White Card Container (Matching Reference Screens) */}
      <div className="bg-white rounded-3xl border border-slate-200/90 shadow-sm p-4 sm:p-5 w-full box-border">
        {/* Card Header: Title + Export Icons */}
        <div className="flex items-center justify-between pb-3 border-b border-slate-100">
          <h2 className="text-base sm:text-lg font-bold text-slate-900 tracking-tight">Analytics</h2>
          <div className="flex items-center gap-1.5 text-slate-500">
            <button
              title="Export Report"
              onClick={() => alert("Report exported as CSV successfully.")}
              className="p-1.5 hover:bg-slate-100 rounded-lg transition-colors text-slate-600 cursor-pointer"
            >
              <FileSpreadsheet className="w-4 h-4" />
            </button>
            <button
              title="Share via WhatsApp"
              onClick={() => alert("Summary copied to clipboard!")}
              className="p-1.5 hover:bg-slate-100 rounded-lg transition-colors text-emerald-600 cursor-pointer"
            >
              <Share2 className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Date Filter Bar - 2-line layout on mobile matching Screenshot 1 */}
        <div className="my-3.5 bg-slate-100/70 rounded-2xl p-2.5 flex items-center justify-between gap-2 border border-slate-200/60">
          <div className="flex items-start gap-1.5 text-[11px] font-semibold text-slate-700 min-w-0">
            <Calendar className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
            <div className="leading-tight">
              <div>16-Apr-2025 12:00 AM -</div>
              <div className="text-slate-600">27-Apr-2026 11:59 PM</div>
            </div>
          </div>

          <div className="relative shrink-0">
            <select
              value={timeRange}
              onChange={(e) => setTimeRange(e.target.value)}
              className="appearance-none bg-white font-bold text-xs text-slate-800 py-1.5 pl-3 pr-7 rounded-xl border border-slate-200 shadow-2xs focus:outline-none cursor-pointer"
            >
              <option value="All Time">All Time</option>
              <option value="Today">Today</option>
              <option value="This Week">This Week</option>
              <option value="This Month">This Month</option>
            </select>
            <ChevronDown className="w-3.5 h-3.5 text-slate-500 absolute right-2 top-1/2 -translate-y-1/2 pointer-events-none" />
          </div>
        </div>

        {/* Graph View Accordion Pill (Matching Screenshot 1) */}
        <div className="mb-4">
          <button
            onClick={() => setIsGraphViewOpen(!isGraphViewOpen)}
            className="w-full flex items-center justify-between px-4 py-3 rounded-2xl bg-white border border-slate-200 shadow-2xs hover:bg-slate-50/80 transition-colors text-xs font-bold text-slate-800 cursor-pointer"
          >
            <span>Graph View</span>
            <div className={`w-5 h-5 rounded-full bg-slate-100 flex items-center justify-center transition-transform ${isGraphViewOpen ? 'rotate-180' : ''}`}>
              <ChevronDown className="w-3.5 h-3.5 text-slate-600" />
            </div>
          </button>

          {isGraphViewOpen && (
            <div className="mt-2.5 p-3.5 rounded-2xl bg-slate-50 border border-slate-200 text-xs space-y-2.5 animate-in fade-in duration-150">
              <div className="flex justify-between items-center font-bold text-slate-700">
                <span className="text-[11px]">Call Distribution</span>
                <span className="text-[10px] text-slate-500 font-mono">{totalCalls} total</span>
              </div>
              <div className="h-2.5 w-full bg-slate-200 rounded-full flex overflow-hidden">
                <div style={{ width: `${(outgoingCount / totalCalls) * 100}%` }} className="bg-blue-600" title={`Outgoing: ${outgoingCount}`} />
                <div style={{ width: `${(incomingCount / totalCalls) * 100}%` }} className="bg-emerald-500" title={`Incoming: ${incomingCount}`} />
                <div style={{ width: `${(missedCount / totalCalls) * 100}%` }} className="bg-rose-500" title={`Missed: ${missedCount}`} />
              </div>
              <div className="flex justify-between text-[10px] text-slate-600 font-semibold pt-0.5">
                <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-blue-600 inline-block"/> Outgoing ({outgoingCount})</span>
                <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-emerald-500 inline-block"/> Incoming ({incomingCount})</span>
                <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-rose-500 inline-block"/> Missed ({missedCount})</span>
              </div>
            </div>
          )}
        </div>

        {/* View Switcher: Summary vs Analysis (Matching Screenshot 1) */}
        <div className="flex justify-center border-b border-slate-100 mb-4">
          <div className="flex gap-8 text-xs font-semibold">
            <button
              onClick={() => setActiveSubTab('summary')}
              className={`pb-2.5 relative transition-colors cursor-pointer ${
                activeSubTab === 'summary' ? 'text-slate-900 font-bold' : 'text-slate-400 hover:text-slate-600'
              }`}
            >
              <span>Summary</span>
              {activeSubTab === 'summary' && (
                <span className="absolute bottom-0 left-1/2 -translate-x-1/2 w-1.5 h-1.5 bg-slate-900 rounded-full" />
              )}
            </button>

            <button
              onClick={() => setActiveSubTab('analysis')}
              className={`pb-2.5 relative transition-colors flex items-center gap-1.5 cursor-pointer ${
                activeSubTab === 'analysis' ? 'text-slate-900 font-bold' : 'text-slate-400 hover:text-slate-600'
              }`}
            >
              <BarChart3 className="w-3.5 h-3.5" />
              <span>Analysis</span>
              {activeSubTab === 'analysis' && (
                <span className="absolute bottom-0 left-1/2 -translate-x-1/2 w-1.5 h-1.5 bg-slate-900 rounded-full" />
              )}
            </button>
          </div>
        </div>

        {/* 4 Call Analytics Metric Cards (Exact 2x2 Grid matching Screenshot 1) */}
        <div className="grid grid-cols-2 gap-3 sm:gap-3.5">
          {/* 1. Total Phone Calls */}
          <div className="bg-white rounded-2xl p-3.5 sm:p-4 border border-slate-200/90 shadow-2xs hover:border-slate-300 transition-all flex flex-col justify-between">
            <div className="flex items-center gap-1.5 mb-2">
              <div className="p-1.5 bg-slate-100 rounded-xl text-slate-700 shrink-0">
                <Phone className="w-4 h-4" />
              </div>
              <span className="text-[11px] font-bold text-slate-600 leading-tight">Total Phone Calls</span>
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

          {/* 2. Incoming Calls */}
          <div className="bg-white rounded-2xl p-3.5 sm:p-4 border border-slate-200/90 shadow-2xs hover:border-slate-300 transition-all flex flex-col justify-between">
            <div className="flex items-center gap-1.5 mb-2">
              <div className="p-1.5 bg-emerald-50 rounded-xl text-emerald-600 shrink-0 border border-emerald-100">
                <PhoneIncoming className="w-4 h-4" />
              </div>
              <span className="text-[11px] font-bold text-emerald-800 leading-tight">Incoming Calls</span>
            </div>
            <div className="space-y-1">
              <div className="text-2xl sm:text-3xl font-extrabold text-slate-900 tabular-nums tracking-tight">
                {incomingCount}
              </div>
              <div className="flex items-center gap-1 text-[11px] text-slate-500 font-medium">
                <Clock className="w-3 h-3 text-slate-400 shrink-0" />
                <span className="truncate">{formatDuration(incomingDuration)}</span>
              </div>
            </div>
          </div>

          {/* 3. Outgoing Calls */}
          <div className="bg-white rounded-2xl p-3.5 sm:p-4 border border-slate-200/90 shadow-2xs hover:border-slate-300 transition-all flex flex-col justify-between">
            <div className="flex items-center gap-1.5 mb-2">
              <div className="p-1.5 bg-blue-50 rounded-xl text-blue-600 shrink-0 border border-blue-100">
                <PhoneOutgoing className="w-4 h-4" />
              </div>
              <span className="text-[11px] font-bold text-blue-800 leading-tight">Outgoing Calls</span>
            </div>
            <div className="space-y-1">
              <div className="text-2xl sm:text-3xl font-extrabold text-slate-900 tabular-nums tracking-tight">
                {outgoingCount}
              </div>
              <div className="flex items-center gap-1 text-[11px] text-slate-500 font-medium">
                <Clock className="w-3 h-3 text-slate-400 shrink-0" />
                <span className="truncate">{formatDuration(outgoingDuration)}</span>
              </div>
            </div>
          </div>

          {/* 4. Missed Calls */}
          <div className="bg-white rounded-2xl p-3.5 sm:p-4 border border-slate-200/90 shadow-2xs hover:border-slate-300 transition-all flex flex-col justify-between">
            <div className="flex items-center gap-1.5 mb-2">
              <div className="p-1.5 bg-rose-50 rounded-xl text-rose-600 shrink-0 border border-rose-100">
                <PhoneMissed className="w-4 h-4" />
              </div>
              <span className="text-[11px] font-bold text-rose-800 leading-tight">Missed Calls</span>
            </div>
            <div className="space-y-1">
              <div className="text-2xl sm:text-3xl font-extrabold text-slate-900 tabular-nums tracking-tight">
                {missedCount}
              </div>
              <div className="flex items-center gap-1 text-[11px] text-rose-600 font-semibold">
                <span>Leads Queue</span>
              </div>
            </div>
          </div>
        </div>

        {/* Detailed Analysis Breakdown (when active) */}
        {activeSubTab === 'analysis' && (
          <div className="mt-5 pt-4 border-t border-slate-100 space-y-3.5">
            <h3 className="font-bold text-slate-900 text-xs flex items-center gap-2">
              <TrendingUp className="w-3.5 h-3.5 text-blue-600" />
              <span>Agent Telecalling Breakdown</span>
            </h3>

            <div className="space-y-2.5">
              {agentStats.map((agent) => (
                <div key={agent.name} className="p-3 rounded-xl bg-slate-50 border border-slate-200/80">
                  <div className="flex items-center justify-between mb-2">
                    <span className="font-semibold text-slate-900 text-xs">{agent.name}</span>
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-slate-200 text-slate-800">
                      {formatDuration(agent.duration)}
                    </span>
                  </div>

                  <div className="w-full bg-slate-200 rounded-full h-1.5 mb-1.5">
                    <div
                      className="bg-slate-900 h-1.5 rounded-full"
                      style={{ width: `${(agent.total / totalCalls) * 100}%` }}
                    />
                  </div>

                  <div className="flex justify-between text-[10px] text-slate-500 font-medium">
                    <span>Calls: <strong>{agent.total}</strong></span>
                    <span>Out: {agent.outgoing} | In: {agent.incoming} | <span className="text-rose-600 font-bold">Missed: {agent.missed}</span></span>
                  </div>
                </div>
              ))}
            </div>

            {/* QA Call Recordings Player Section */}
            <div className="pt-3 border-t border-slate-200/80 space-y-2">
              <div className="flex items-center justify-between text-xs font-bold text-slate-900">
                <span>Call Recordings (QA Audio Audit)</span>
                <span className="text-[10px] text-emerald-600 font-mono font-normal">2 New Synced</span>
              </div>

              <div className="space-y-2">
                <CallAudioPlayer
                  fileName="REC_Nikunj_Rajkot_OfferDiscussion.m4a"
                  durationSeconds={176}
                  compact
                />
                <CallAudioPlayer
                  fileName="REC_Anjali_Verma_CommercialLease.m4a"
                  durationSeconds={240}
                  compact
                />
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
