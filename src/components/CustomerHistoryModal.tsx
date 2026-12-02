'use client';

import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  Phone,
  PhoneIncoming,
  PhoneOutgoing,
  PhoneMissed,
  MessageCircle,
  Clock,
  Calendar,
  User,
  Mail,
  Tag,
  Pencil,
  ArrowUpDown,
  Mic,
  FileText,
  ExternalLink,
  CheckCircle2,
} from 'lucide-react';
import { CallLog, InvoiceRequest, Lead } from '@/types/crm';
import { RUNO_DISPOSITIONS } from '@/lib/mockData';
import { normalizePhone10 } from '@/lib/followUps';
import { formatDuration } from '@/lib/utils';
import CallAudioPlayer from '@/components/CallAudioPlayer';
import TrustScoreBar from '@/components/TrustScoreBar';
import PaymentProofControl from '@/components/PaymentProofControl';
import RequestInvoiceModal, { RequestInvoiceModalPayload } from '@/components/RequestInvoiceModal';

export interface CustomerHistoryTarget {
  phone: string;
  name?: string;
}

interface CustomerHistoryModalProps {
  target: CustomerHistoryTarget | null;
  leads: Lead[];
  calls: CallLog[];
  invoiceRequests?: InvoiceRequest[];
  onSavePaymentProof?: (
    leadId: string,
    paymentRef?: string,
    file?: File
  ) => Promise<{ paymentScreenshotUrl?: string; paymentScreenshotName?: string } | null>;
  onRequestInvoice?: (payload: RequestInvoiceModalPayload) => void;
  onClose: () => void;
  onCallLead?: (target: { name?: string; phone: string }) => void;
  onEditCall?: (call: CallLog) => void;
}

function getOrdinalLabel(num: number): string {
  const mod100 = num % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${num}th`;
  switch (num % 10) {
    case 1:
      return `${num}st`;
    case 2:
      return `${num}nd`;
    case 3:
      return `${num}rd`;
    default:
      return `${num}th`;
  }
}

function formatDateTime(iso?: string): string {
  if (!iso) return '—';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return '—';
  return dt.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
}

export default function CustomerHistoryModal({
  target,
  leads,
  calls,
  invoiceRequests = [],
  onSavePaymentProof,
  onRequestInvoice,
  onClose,
  onCallLead,
  onEditCall,
}: CustomerHistoryModalProps) {
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('asc');
  const [invoiceModalLead, setInvoiceModalLead] = useState<Lead | null>(null);

  const phoneKey = normalizePhone10(target?.phone || '');

  const matchedLead = useMemo(() => {
    if (!target) return undefined;
    if (phoneKey) {
      const byPhone = leads.find((l) => normalizePhone10(l.phone) === phoneKey);
      if (byPhone) return byPhone;
    }
    if (target.name) {
      const nameLower = target.name.trim().toLowerCase();
      return leads.find((l) => l.name.trim().toLowerCase() === nameLower);
    }
    return undefined;
  }, [target, phoneKey, leads]);

  // Chronological oldest -> newest so 1st Call = #1, 2nd Call = #2, 3rd Call = #3...
  const chronologicalCalls = useMemo(() => {
    if (!target) return [];
    const matching = calls.filter((c) => {
      if (phoneKey) return normalizePhone10(c.callerNumber) === phoneKey;
      if (target.name) {
        return (c.callerName || '').trim().toLowerCase() === target.name.trim().toLowerCase();
      }
      return false;
    });
    return [...matching].sort(
      (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
    );
  }, [target, phoneKey, calls]);

  if (!target) return null;

  const displayName =
    matchedLead?.name ||
    chronologicalCalls.find((c) => c.callerName)?.callerName ||
    target.name ||
    target.phone;
  const displayPhone = matchedLead?.phone || target.phone;
  const currentDisp =
    matchedLead?.disposition ||
    [...chronologicalCalls].reverse().find((c) => c.disposition)?.disposition;
  const dispBadge = currentDisp ? RUNO_DISPOSITIONS[currentDisp] : null;
  const assignedAgent =
    matchedLead?.assignedAgent ||
    [...chronologicalCalls].reverse().find((c) => c.agentName)?.agentName ||
    'Unassigned';
  const leadSource =
    matchedLead?.source ||
    [...chronologicalCalls].reverse().find((c) => c.tags?.length)?.tags?.[0];

  const totalTalkSecs = chronologicalCalls.reduce((s, c) => s + (c.durationSeconds || 0), 0);
  const totalRingSecs = chronologicalCalls.reduce((s, c) => s + (c.ringDurationSeconds || 0), 0);
  const connectedCount = chronologicalCalls.filter(
    (c) =>
      c.callType !== 'missed' &&
      c.durationSeconds > 0 &&
      c.disposition !== 'rnr' &&
      c.disposition !== 'busy'
  ).length;
  const recordedCount = chronologicalCalls.filter(
    (c) =>
      Boolean(
        c.hasRecording &&
          c.recordingUrl &&
          (c.recordingUrl.startsWith('blob:') ||
            c.recordingUrl.startsWith('data:') ||
            (c.recordingUrl.startsWith('http') && !c.recordingUrl.includes('cdn.keyown.com')))
      )
  ).length;

  const numberedCalls = chronologicalCalls.map((call, idx) => ({
    call,
    attemptNumber: idx + 1,
    attemptLabel: `${getOrdinalLabel(idx + 1)} Call`,
  }));
  const displayedCalls = sortOrder === 'asc' ? numberedCalls : [...numberedCalls].reverse();

  const firstCall = chronologicalCalls[0];
  const latestCall = chronologicalCalls[chronologicalCalls.length - 1];
  const followUpDateLabel =
    matchedLead?.nextFollowUp?.date && matchedLead.nextFollowUp.date >= '2026-11-01'
      ? matchedLead.nextFollowUp.date
      : undefined;

  return (
    <div className="fixed inset-0 z-50 bg-slate-100 flex flex-col overflow-hidden">
      <div className="w-full h-full bg-slate-100 flex flex-col overflow-hidden">
      {/* Responsive Header: Compact 2-Row Mobile + Single-Row Desktop */}
      <header className="bg-gradient-to-r from-[#0B1B3D] to-[#13295B] text-white shrink-0 border-b border-blue-900/40 shadow-sm">
        <div className="w-full max-w-7xl mx-auto px-3.5 sm:px-6 py-3 sm:py-3.5">
          {/* Mobile Top Action Bar (< sm) */}
          <div className="flex items-center justify-between gap-2 sm:hidden mb-2.5">
            <button
              type="button"
              onClick={onClose}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-bold transition-colors cursor-pointer shrink-0"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Back
            </button>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => {
                  if (onCallLead) {
                    onCallLead({ name: displayName, phone: displayPhone });
                  } else {
                    window.location.href = `tel:${displayPhone.replace(/[^\d+]/g, '')}`;
                  }
                }}
                className="inline-flex items-center justify-center gap-1 px-3 py-1.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-white text-xs font-bold shadow-xs cursor-pointer transition-colors"
              >
                <Phone className="w-3.5 h-3.5" />
                Call Now
              </button>
              <button
                type="button"
                onClick={() => {
                  const msg = encodeURIComponent(
                    `Hi ${displayName}, this is ${assignedAgent} from HOAS CRM.`
                  );
                  window.open(`https://wa.me/${displayPhone.replace(/\D/g, '')}?text=${msg}`, '_blank');
                }}
                className="inline-flex items-center justify-center gap-1 px-3 py-1.5 rounded-xl bg-[#25D366] hover:bg-[#20BD5A] text-white text-xs font-bold shadow-xs cursor-pointer transition-colors"
              >
                <MessageCircle className="w-3.5 h-3.5" />
                WhatsApp
              </button>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            {/* Left: Desktop Back + Identity + Source/Stage Badges */}
            <div className="flex items-start sm:items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={onClose}
                className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-bold transition-colors cursor-pointer shrink-0"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Back
              </button>

              <div className="min-w-0 w-full">
                <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap">
                  <h2 className="font-extrabold text-base sm:text-lg leading-tight truncate">
                    {displayName}
                  </h2>
                  {leadSource && (
                    <span className="inline-flex items-center gap-1 text-[10px] font-bold bg-blue-500/20 border border-blue-400/30 text-blue-100 px-2 py-0.5 rounded-full">
                      <Tag className="w-2.5 h-2.5" />
                      {leadSource}
                    </span>
                  )}
                  {dispBadge ? (
                    <span className={`inline-flex text-[10px] font-bold px-2 py-0.5 rounded-full border ${dispBadge.badge}`}>
                      {dispBadge.label}
                    </span>
                  ) : (
                    <span className="inline-flex text-[10px] font-semibold px-2 py-0.5 rounded-full bg-white/10 text-blue-200">
                      No Outcome Set
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 mt-1 text-xs text-blue-200">
                  <span className="font-mono">{displayPhone}</span>
                  <span>·</span>
                  <span className="inline-flex items-center gap-1">
                    <User className="w-3 h-3 text-blue-300" />
                    {assignedAgent}
                  </span>
                </div>
              </div>
            </div>

            {/* Right: Quick Call & WhatsApp Actions (Desktop sm+) */}
            <div className="hidden sm:flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => {
                  if (onCallLead) {
                    onCallLead({ name: displayName, phone: displayPhone });
                  } else {
                    window.location.href = `tel:${displayPhone.replace(/[^\d+]/g, '')}`;
                  }
                }}
                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-white text-xs font-bold shadow-xs cursor-pointer transition-colors whitespace-nowrap"
              >
                <Phone className="w-3.5 h-3.5" />
                Call Now
              </button>
              <button
                type="button"
                onClick={() => {
                  const msg = encodeURIComponent(
                    `Hi ${displayName}, this is ${assignedAgent} from HOAS CRM.`
                  );
                  window.open(`https://wa.me/${displayPhone.replace(/\D/g, '')}?text=${msg}`, '_blank');
                }}
                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#25D366] hover:bg-[#20BD5A] text-white text-xs font-bold shadow-xs cursor-pointer transition-colors whitespace-nowrap"
              >
                <MessageCircle className="w-3.5 h-3.5" />
                WhatsApp
              </button>
            </div>
          </div>
        </div>
      </header>

      {/* Scrollable Workspace Body */}
      <div className="flex-1 overflow-y-auto no-scrollbar">
        <div className="w-full max-w-7xl mx-auto p-3.5 sm:p-6 pb-20 sm:pb-10">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-6 items-start">
            {/* Left Column (Desktop): Sticky Customer 360 Profile & Metrics */}
            <div className="lg:col-span-4 lg:sticky lg:top-6 bg-white rounded-2xl border border-slate-200/80 p-4 shadow-2xs space-y-3">
              <div className="flex items-center justify-between">
                <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  Customer Overview
                </p>
                <span className="text-[10px] font-semibold text-slate-400">
                  {recordedCount} {recordedCount === 1 ? 'recording' : 'recordings'}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div className="bg-slate-50 rounded-xl border border-slate-100 p-2.5">
                  <div className="text-[10px] font-semibold text-slate-500">Total Calls</div>
                  <div className="text-lg font-extrabold text-slate-900 tabular-nums mt-0.5">
                    {chronologicalCalls.length}
                  </div>
                  <div className="text-[10px] text-slate-500">{connectedCount} connected</div>
                </div>
                <div className="bg-slate-50 rounded-xl border border-slate-100 p-2.5">
                  <div className="text-[10px] font-semibold text-slate-500">Talk Time</div>
                  <div className="text-lg font-extrabold text-slate-900 tabular-nums mt-0.5">
                    {formatDuration(totalTalkSecs)}
                  </div>
                  <div className="text-[10px] text-slate-500">
                    {totalRingSecs > 0
                      ? `Ring ${formatDuration(totalRingSecs)}`
                      : `${recordedCount} ${recordedCount === 1 ? 'recording' : 'recordings'}`}
                  </div>
                </div>
                <div className="bg-slate-50 rounded-xl border border-slate-100 p-2.5">
                  <div className="text-[10px] font-semibold text-slate-500">1st Call Made</div>
                  <div className="text-[11px] font-bold text-slate-800 leading-snug mt-0.5">
                    {formatDateTime(firstCall?.timestamp)}
                  </div>
                </div>
                <div className="bg-slate-50 rounded-xl border border-slate-100 p-2.5">
                  <div className="text-[10px] font-semibold text-slate-500">Latest Call</div>
                  <div className="text-[11px] font-bold text-slate-800 leading-snug mt-0.5">
                    {formatDateTime(latestCall?.timestamp)}
                  </div>
                </div>
              </div>

              {(() => {
                const rawTrust =
                  latestCall?.trustScore ??
                  [...chronologicalCalls].reverse().find((c) => c.trustScore !== undefined)?.trustScore ??
                  matchedLead?.trustScore;
                const isPaid = matchedLead?.disposition === 'closed_won';
                const latestTrustScore =
                  isPaid && (!rawTrust || rawTrust === 0) ? 100 : rawTrust;
                const matchedInvoice = matchedLead
                  ? invoiceRequests.find(
                      (r) =>
                        r.leadId === matchedLead.id ||
                        normalizePhone10(r.customerPhone) === normalizePhone10(matchedLead.phone)
                    )
                  : undefined;
                return (
                  <>
                    <div className="border-t border-slate-100 pt-2.5">
                      <TrustScoreBar
                        score={latestTrustScore}
                        label={isPaid ? 'Paid Client Trust (Verified)' : 'Latest Trust Score'}
                        showUnmarked
                      />
                    </div>
                    {isPaid && matchedLead && (
                      <div className="border-t border-slate-100 pt-2.5 space-y-2.5">
                        <div className="bg-teal-50/60 border border-teal-200/80 rounded-xl p-2.5">
                          <PaymentProofControl
                            lead={matchedLead}
                            compact
                            fullWidth
                            onSavePaymentProof={onSavePaymentProof}
                          />
                        </div>
                        {!matchedInvoice ? (
                          onRequestInvoice ? (
                            <button
                              type="button"
                              onClick={() => setInvoiceModalLead(matchedLead)}
                              className="w-full inline-flex items-center justify-center gap-1.5 text-xs font-bold px-3 py-2 rounded-xl bg-[#0B1B3D] hover:bg-[#142b5c] text-white transition-colors cursor-pointer"
                            >
                              <FileText className="w-3.5 h-3.5 text-emerald-400" />
                              Request Payment Invoice from Accounts
                            </button>
                          ) : null
                        ) : matchedInvoice.status === 'pending' ? (
                          <div className="text-[11px] font-bold text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2 flex items-center justify-between">
                            <span>Invoice Requested · Waiting for Accounts</span>
                            <span>{matchedInvoice.amountLabel}</span>
                          </div>
                        ) : (
                          <div className="text-[11px] font-bold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-xl px-3 py-2 flex items-center justify-between gap-2 flex-wrap">
                            <span className="inline-flex items-center gap-1">
                              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                              {matchedInvoice.status === 'sent'
                                ? 'Invoice Sent to Customer ✓'
                                : 'Invoice Uploaded by Accounts'}
                            </span>
                            {matchedInvoice.invoiceUrl && (
                              <a
                                href={matchedInvoice.invoiceUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 bg-emerald-600 text-white px-2.5 py-1 rounded-lg text-[10px] hover:bg-emerald-500"
                              >
                                <ExternalLink className="w-3 h-3" />
                                View Invoice
                              </a>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </>
                );
              })()}

              {/* Lead Details Strip (Email, Stay/Rent, Monthly Income, Next Follow-up) */}
              {(matchedLead?.email ||
                matchedLead?.propertyInterest ||
                matchedLead?.budget ||
                (followUpDateLabel && matchedLead?.nextFollowUp)) && (
                <div className="border-t border-slate-100 pt-2.5 space-y-2 text-xs">
                  <div className="flex flex-wrap gap-1.5">
                    {matchedLead?.email && (
                      <span className="inline-flex items-center gap-1 text-[11px] bg-slate-50 border border-slate-200 rounded-lg px-2 py-1 text-slate-700">
                        <Mail className="w-3 h-3 text-slate-400 shrink-0" />
                        <span className="truncate max-w-[200px]">{matchedLead.email}</span>
                      </span>
                    )}
                    {matchedLead?.propertyInterest && (
                      <span className="text-[11px] bg-slate-50 border border-slate-200 rounded-lg px-2 py-1 text-slate-700 font-medium">
                        Stay: <strong>{matchedLead.propertyInterest}</strong>
                      </span>
                    )}
                    {matchedLead?.budget && (
                      <span className="text-[11px] bg-slate-50 border border-slate-200 rounded-lg px-2 py-1 text-slate-700 font-medium">
                        Income: <strong>{matchedLead.budget}</strong>
                      </span>
                    )}
                  </div>
                  {followUpDateLabel && matchedLead?.nextFollowUp && (
                    <div className="flex items-start gap-1.5 bg-blue-50 border border-blue-100 rounded-xl px-2.5 py-2 text-[11px] text-blue-700 font-semibold leading-snug">
                      <Calendar className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                      <span>
                        Scheduled Follow-up: {followUpDateLabel} at {matchedLead.nextFollowUp.time}
                        {matchedLead.nextFollowUp.note ? ` — ${matchedLead.nextFollowUp.note}` : ''}
                      </span>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Right Column (Desktop): Chronological Call-by-Call History (1st Call, 2nd Call, 3rd Call...) */}
            <div className="lg:col-span-8 space-y-3">
              <div className="flex items-center justify-between px-1">
                <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  Call Timeline ({chronologicalCalls.length}{' '}
                  {chronologicalCalls.length === 1 ? 'call' : 'calls'})
                </p>
                {chronologicalCalls.length > 1 && (
                  <button
                    type="button"
                    onClick={() => setSortOrder((s) => (s === 'asc' ? 'desc' : 'asc'))}
                    className="inline-flex items-center gap-1 text-[11px] font-bold text-blue-600 hover:text-blue-700 bg-white border border-slate-200 px-2.5 py-1 rounded-xl cursor-pointer"
                  >
                    <ArrowUpDown className="w-3 h-3" />
                    {sortOrder === 'asc' ? '1st → Latest' : 'Latest → 1st'}
                  </button>
                )}
              </div>

              {displayedCalls.length === 0 ? (
                <div className="bg-white rounded-2xl border border-slate-200/80 p-8 text-center text-xs text-slate-400">
                  No call attempts recorded for this customer yet. Tap <strong>Call Now</strong> above to make the 1st call.
                </div>
              ) : (
                <div className="relative pl-8 space-y-3 before:content-[''] before:absolute before:left-[11px] before:top-4 before:bottom-4 before:w-0.5 before:bg-slate-200">
                  {displayedCalls.map(({ call, attemptNumber, attemptLabel }) => {
                    const callDisp = call.disposition ? RUNO_DISPOSITIONS[call.disposition] : null;
                    const isConnected =
                      call.callType !== 'missed' &&
                      call.durationSeconds > 0 &&
                      call.disposition !== 'rnr' &&
                      call.disposition !== 'busy';
                    return (
                      <div key={call.id} className="relative">
                        {/* Numbered Timeline Node centered on x=12px track */}
                        <div
                          className={`absolute -left-8 top-4 w-6 h-6 rounded-full border-2 border-white shadow-xs flex items-center justify-center text-[10px] font-extrabold text-white ${
                            isConnected
                              ? 'bg-emerald-600'
                              : call.callType === 'missed'
                              ? 'bg-rose-500'
                              : 'bg-amber-500'
                          }`}
                        >
                          {attemptNumber}
                        </div>

                      <div className="bg-white rounded-2xl border border-slate-200/90 shadow-2xs p-3.5 space-y-2.5">
                        {/* Call Header: 1st Call Badge + Date/Time + Direction/Duration */}
                        <div className="flex items-start justify-between gap-2 flex-wrap">
                          <div className="space-y-0.5 min-w-0">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="text-[11px] font-extrabold text-white bg-[#0B1B3D] px-2 py-0.5 rounded-lg">
                                {attemptLabel}
                              </span>
                              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-600">
                                {call.callType === 'incoming' ? (
                                  <>
                                    <PhoneIncoming className="w-3 h-3 text-emerald-600" />
                                    Incoming
                                  </>
                                ) : call.callType === 'outgoing' ? (
                                  <>
                                    <PhoneOutgoing className="w-3 h-3 text-blue-600" />
                                    Outgoing
                                  </>
                                ) : (
                                  <>
                                    <PhoneMissed className="w-3 h-3 text-rose-600" />
                                    Missed
                                  </>
                                )}
                              </span>
                              <span className="text-[11px] text-slate-400">·</span>
                              <span className="text-[11px] font-semibold text-slate-600">
                                {call.agentName}
                              </span>
                            </div>
                            <div className="text-[11px] text-slate-500 font-medium">
                              {formatDateTime(call.timestamp)}
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            <span className="inline-flex items-center gap-1 text-xs font-bold text-slate-800 bg-slate-100 px-2 py-0.5 rounded-lg">
                              <Clock className="w-3 h-3 text-slate-400" />
                              {formatDuration(call.durationSeconds)}
                            </span>
                            {(call.ringDurationSeconds ?? 0) > 0 && (
                              <span className="text-[10px] font-bold text-amber-700 bg-amber-50 border border-amber-200 px-1.5 py-0.5 rounded-lg">
                                Rang {call.ringDurationSeconds}s
                              </span>
                            )}
                          </div>
                        </div>

                        {/* Outcome + Tags + Trust Score */}
                        {(() => {
                          const callTrust =
                            call.trustScore !== undefined && call.trustScore !== null
                              ? call.trustScore
                              : call.disposition === 'closed_won'
                              ? 100
                              : undefined;
                          if (
                            !callDisp &&
                            callTrust === undefined &&
                            (!call.tags || call.tags.length === 0)
                          ) {
                            return null;
                          }
                          return (
                            <div className="space-y-1.5">
                              {(callDisp || (call.tags && call.tags.length > 0)) && (
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  {callDisp && (
                                    <span
                                      className={`text-[10px] font-bold px-2 py-0.5 rounded-lg border ${callDisp.badge}`}
                                    >
                                      {callDisp.label}
                                    </span>
                                  )}
                                  {call.tags?.map((t) => (
                                    <span
                                      key={t}
                                      className="text-[10px] font-bold bg-slate-100 text-slate-700 px-2 py-0.5 rounded-lg"
                                    >
                                      {t}
                                    </span>
                                  ))}
                                </div>
                              )}
                              {callTrust !== undefined && (
                                <TrustScoreBar score={callTrust} compact />
                              )}
                            </div>
                          );
                        })()}

                        {/* Call Recording Player (if audio exists) */}
                        {call.hasRecording && call.recordingUrl ? (
                          <CallAudioPlayer
                            recordingUrl={call.recordingUrl}
                            fileName={`REC_${attemptLabel.replace(/\s+/g, '_')}_${(displayName || 'Call').replace(/\s+/g, '_')}.mp3`}
                            durationSeconds={call.durationSeconds}
                            compact
                          />
                        ) : (
                          <div className="flex items-center gap-1.5 text-[11px] text-slate-400 bg-slate-50 border border-slate-100 rounded-xl px-2.5 py-1.5">
                            <Mic className="w-3 h-3 shrink-0" />
                            <span>
                              {call.durationSeconds === 0
                                ? 'No call recording (unanswered / 0s talk)'
                                : 'No audio recording attached to this call'}
                            </span>
                          </div>
                        )}

                        {/* Notes + Scheduled Follow-up */}
                        {call.note && (
                          <div className="bg-slate-50 border border-slate-100 rounded-xl px-2.5 py-2 text-xs text-slate-700 leading-relaxed">
                            {call.note}
                          </div>
                        )}
                        {call.nextFollowUpDate && (
                          <div className="text-[11px] font-semibold text-blue-700 bg-blue-50 border border-blue-100 rounded-xl px-2.5 py-1.5">
                            Follow-up scheduled: {call.nextFollowUpDate}
                            {call.nextFollowUpTime ? ` at ${call.nextFollowUpTime}` : ''}
                          </div>
                        )}

                        {onEditCall && (
                          <div className="flex justify-end pt-0.5">
                            <button
                              type="button"
                              onClick={() => onEditCall(call)}
                              className="inline-flex items-center gap-1 text-[11px] font-bold text-blue-600 hover:text-blue-700 hover:underline cursor-pointer"
                            >
                              <Pencil className="w-3 h-3" />
                              Edit {attemptLabel} Details
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
            </div>
          </div>
        </div>
      </div>
      </div>
      {onRequestInvoice && (
        <RequestInvoiceModal
          lead={invoiceModalLead}
          onClose={() => setInvoiceModalLead(null)}
          onSavePaymentProof={onSavePaymentProof}
          onSubmit={onRequestInvoice}
        />
      )}
    </div>
  );
}
