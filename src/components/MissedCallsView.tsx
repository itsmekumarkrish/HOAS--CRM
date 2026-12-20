'use client';

import React, { useEffect, useState } from 'react';
import {
  PhoneMissed,
  Copy,
  MessageSquare,
  Phone,
  Filter,
  Info,
  Calendar,
  ChevronDown,
  CheckCircle,
  UserPlus,
  Check,
} from 'lucide-react';
import { CallLog } from '@/types/crm';
import { filterCallsByDateRange } from '@/lib/dateFilter';
import { formatDisplayDate, formatTimeAgo, getWhatsAppUrl } from '@/lib/utils';

interface MissedCallsViewProps {
  missedCalls: CallLog[];
  onMarkAsAttended: (id: string) => void;
  onCreateLeadFromCall: (call: CallLog) => void;
  onCallLead?: (target: { name?: string; phone: string }) => void;
}

export default function MissedCallsView({
  missedCalls,
  onMarkAsAttended,
  onCreateLeadFromCall,
  onCallLead,
}: MissedCallsViewProps) {
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [filterQuery, setFilterQuery] = useState('');
  const [dateFilter, setDateFilter] = useState<'all_time' | 'today' | 'yesterday'>('all_time');
  const [showInfoBox, setShowInfoBox] = useState(false);
  const [visibleCount, setVisibleCount] = useState(50);

  useEffect(() => {
    setVisibleCount(50);
  }, [dateFilter, filterQuery]);

  const handleCopy = (id: string, text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  const dateScopedCalls = filterCallsByDateRange(missedCalls, dateFilter, '', '');
  const filteredCalls = dateScopedCalls.filter((c) =>
    c.callerNumber.toLowerCase().includes(filterQuery.toLowerCase()) ||
    (c.callerName && c.callerName.toLowerCase().includes(filterQuery.toLowerCase()))
  );

  const dateBannerLabel =
    dateFilter === 'today'
      ? `Today (${new Date().toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric' })})`
      : dateFilter === 'yesterday'
      ? 'Yesterday'
      : 'All Unattended Missed Calls';

  return (
    <div className="w-full max-w-xl lg:max-w-7xl mx-auto space-y-4 sm:space-y-5">
      {/* Main Centered Container Card */}
      <div className="bg-white rounded-2xl border border-slate-200/90 shadow-sm p-4 sm:p-5">
        {/* Header Bar */}
        <div className="flex items-center justify-between pb-3.5 border-b border-slate-100">
          <div className="flex items-center gap-2">
            <h2 className="text-base sm:text-lg font-bold text-slate-900">Never Attended Calls</h2>
            <span className="px-2 py-0.5 rounded-full bg-rose-50 text-rose-700 font-bold text-xs border border-rose-200">
              {filteredCalls.length}
            </span>
          </div>

          <div className="flex items-center gap-1 text-slate-500">
            <button
              type="button"
              onClick={() => {
                setFilterQuery('');
                setDateFilter('all_time');
              }}
              title="Reset Filters"
              className="p-1.5 hover:bg-slate-100 rounded-lg transition-colors text-slate-600 cursor-pointer"
            >
              <Filter className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setShowInfoBox((prev) => !prev)}
              title="Information"
              className={`p-1.5 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer ${
                showInfoBox ? 'text-blue-600 bg-blue-50' : 'text-slate-400'
              }`}
            >
              <Info className="w-4 h-4" />
            </button>
          </div>
        </div>

        {showInfoBox && (
          <div className="mt-3 rounded-xl bg-blue-50 border border-blue-200 px-3 py-2 text-[11px] text-blue-800">
            Lists incoming missed calls (`0s` talk time) that have not yet been marked Attended or returned.
          </div>
        )}

        {/* Date Filter Bar */}
        <div className="my-3 bg-slate-50/80 rounded-xl p-2 sm:p-2.5 flex items-center justify-between gap-2 border border-slate-200/60">
          <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-700 min-w-0">
            <Calendar className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            <span className="truncate">{dateBannerLabel}</span>
          </div>

          <div className="relative shrink-0">
            <select
              value={dateFilter}
              onChange={(e) =>
                setDateFilter(e.target.value as 'all_time' | 'today' | 'yesterday')
              }
              className="appearance-none bg-white font-semibold text-[11px] text-slate-800 py-1 pl-2.5 pr-6 rounded-lg border border-slate-200 shadow-2xs focus:outline-none cursor-pointer"
            >
              <option value="all_time">All Time</option>
              <option value="today">Today</option>
              <option value="yesterday">Yesterday</option>
            </select>
            <ChevronDown className="w-3 h-3 text-slate-500 absolute right-1.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          </div>
        </div>

        {/* Search input */}
        <div className="mb-3">
          <input
            type="text"
            placeholder="Search by phone number..."
            value={filterQuery}
            onChange={(e) => setFilterQuery(e.target.value)}
            className="w-full text-xs px-3 py-2 rounded-xl border border-slate-200 focus:outline-none focus:ring-1 focus:ring-slate-900 bg-slate-50/50"
          />
        </div>

        {/* List of Call Items */}
        {filteredCalls.length === 0 ? (
          <div className="text-center py-10 bg-slate-50 rounded-xl border border-dashed border-slate-200">
            <CheckCircle className="w-10 h-10 text-emerald-500 mx-auto mb-1.5" />
            <h3 className="text-sm font-bold text-slate-800">All Calls Resolved</h3>
            <p className="text-[11px] text-slate-500">No unaddressed calls in queue.</p>
          </div>
        ) : (
          <div className="space-y-2.5 lg:grid lg:grid-cols-2 lg:gap-3 lg:space-y-0">
            {filteredCalls.slice(0, visibleCount).map((call) => (
              <div
                key={call.id}
                className="bg-white rounded-xl p-3 border border-slate-200/80 shadow-2xs hover:border-slate-300 transition-all flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                {/* Caller Info */}
                <div className="flex items-start gap-2.5 min-w-0">
                  <div className="w-8 h-8 rounded-lg bg-rose-50 border border-rose-100 flex items-center justify-center shrink-0">
                    <PhoneMissed className="w-4 h-4 text-rose-500" />
                  </div>

                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="font-bold text-slate-900 text-xs truncate">
                        {call.callerName || 'Unknown'}
                      </span>
                      <span className="text-[11px] font-mono text-slate-600 bg-slate-100 px-1.5 py-0.2 rounded">
                        {call.callerNumber}
                      </span>
                    </div>

                    <div className="flex items-center gap-2 text-[10px] text-slate-500 mt-1 font-medium">
                      <span>{formatTimeAgo(call.timestamp)}</span>
                      <span>•</span>
                      <span>{formatDisplayDate(call.timestamp)}</span>
                    </div>
                  </div>
                </div>

                {/* Corporate Action Icons Bar */}
                <div className="flex items-center gap-1 self-end sm:self-center shrink-0">
                  <button
                    onClick={() => handleCopy(call.id, call.callerNumber)}
                    title="Copy Number"
                    className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500 hover:text-slate-800 transition-colors"
                  >
                    {copiedId === call.id ? (
                      <Check className="w-3.5 h-3.5 text-emerald-600" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                  </button>

                  <a
                    href={`sms:${call.callerNumber}`}
                    title="Send SMS"
                    className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500 hover:text-slate-800 transition-colors"
                  >
                    <MessageSquare className="w-3.5 h-3.5" />
                  </a>

                  <a
                    href={getWhatsAppUrl(call.callerNumber)}
                    target="_blank"
                    rel="noopener noreferrer"
                    title="WhatsApp"
                    className="p-1.5 rounded-lg hover:bg-emerald-50 text-emerald-600 transition-colors"
                  >
                    <svg className="w-3.5 h-3.5 fill-current" viewBox="0 0 24 24">
                      <path d="M12.04 2c-5.46 0-9.91 4.45-9.91 9.91 0 1.75.46 3.45 1.32 4.95L2.05 22l5.25-1.38c1.45.79 3.08 1.21 4.74 1.21 5.46 0 9.91-4.45 9.91-9.91 0-2.65-1.03-5.14-2.9-7.01A9.82 9.82 0 0012.04 2zm.01 18.06c-1.48 0-2.93-.4-4.2-1.15l-.3-.18-3.12.82.83-3.04-.2-.31a8.13 8.13 0 01-1.25-4.29c0-4.5 3.66-8.16 8.17-8.16 2.18 0 4.23.85 5.77 2.39a8.1 8.1 0 012.4 5.77c-.01 4.5-3.67 8.16-8.18 8.16zm4.47-6.1c-.25-.12-1.47-.72-1.7-.81-.23-.08-.39-.12-.56.12-.17.25-.64.81-.79.97-.14.17-.29.19-.54.06-.25-.12-1.05-.39-2-1.23-.74-.66-1.23-1.47-1.38-1.72-.14-.25-.02-.38.11-.51.11-.11.25-.29.37-.44.12-.14.17-.25.25-.42.08-.17.04-.31-.02-.44-.06-.12-.56-1.35-.77-1.85-.2-.49-.41-.42-.56-.43h-.48c-.17 0-.44.06-.67.31-.23.25-.88.86-.88 2.1 0 1.24.9 2.44 1.03 2.61.12.17 1.78 2.71 4.3 3.8.6.26 1.07.41 1.43.53.6.19 1.15.16 1.58.1.48-.07 1.47-.6 1.68-1.18.21-.58.21-1.07.15-1.18-.06-.11-.22-.18-.47-.3z" />
                    </svg>
                  </a>

                  <button
                    type="button"
                    onClick={() => {
                      if (onCallLead) {
                        onCallLead({ name: call.callerName, phone: call.callerNumber });
                      } else {
                        window.location.href = `tel:${call.callerNumber.replace(/[^\d+]/g, '')}`;
                      }
                    }}
                    title="Call"
                    className="p-1.5 rounded-lg hover:bg-emerald-50 text-emerald-700 transition-colors cursor-pointer"
                  >
                    <Phone className="w-3.5 h-3.5" />
                  </button>

                  <div className="h-3 w-px bg-slate-200 mx-0.5" />

                  <button
                    onClick={() => onCreateLeadFromCall(call)}
                    className="px-2 py-1 rounded-md bg-slate-100 hover:bg-slate-200 text-slate-800 text-[10px] font-bold transition-colors"
                  >
                    + Lead
                  </button>

                  <button
                    onClick={() => onMarkAsAttended(call.id)}
                    className="px-2 py-1 rounded-md bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-[10px] font-bold transition-colors"
                  >
                    Done
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
        {visibleCount < filteredCalls.length && (
          <div className="flex justify-center pt-3">
            <button
              type="button"
              onClick={() => setVisibleCount((prev) => prev + 50)}
              className="px-4 py-2 rounded-xl bg-slate-50 hover:bg-slate-100 border border-slate-200 text-xs font-extrabold text-slate-700 cursor-pointer"
            >
              Show 50 More ({filteredCalls.length - visibleCount} remaining)
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
