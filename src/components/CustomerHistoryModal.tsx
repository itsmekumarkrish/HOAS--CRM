'use client';

import React, { useMemo, useState } from 'react';
import { BRAND, INDUSTRY_UI } from '@/lib/tenantConfig';
import {
  ArrowLeft,
  ChevronLeft,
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
  Home,
  Wallet,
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
  isSuperAdmin?: boolean;
  onSavePaymentProof?: (
    leadId: string,
    paymentRef?: string,
    file?: File
  ) => Promise<{ paymentScreenshotUrl?: string; paymentScreenshotName?: string } | null>;
  onRequestInvoice?: (payload: RequestInvoiceModalPayload) => void;
  onTrustScoreChange?: (leadId: string, score: number) => void;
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

function getCustomerInitials(name: string): string {
  const cleaned = name.replace(/[^\p{L}\p{N}\s]/gu, ' ').trim();
  if (!cleaned || /^\d+$/.test(cleaned.replace(/\s+/g, ''))) return '';
  const parts = cleaned.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return parts[0].slice(0, 2).toUpperCase();
}

export default function CustomerHistoryModal({
  target,
  leads,
  calls,
  invoiceRequests = [],
  isSuperAdmin = false,
  onSavePaymentProof,
  onRequestInvoice,
  onTrustScoreChange,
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

  const initials = getCustomerInitials(displayName);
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
  const hasLeadDetails = Boolean(
    matchedLead?.email ||
    matchedLead?.propertyInterest ||
    matchedLead?.budget ||
    (followUpDateLabel && matchedLead?.nextFollowUp)
  );

  const handleCallNow = () => {
    if (onCallLead) {
      onCallLead({ name: displayName, phone: displayPhone });
    } else {
      window.location.href = `tel:${displayPhone.replace(/[^\d+]/g, '')}`;
    }
  };

  const handleWhatsApp = () => {
    const msg = encodeURIComponent(
      `Hi ${displayName}, this is ${assignedAgent} from ${BRAND.crmLabel}.`
    );
    window.open(`https://wa.me/${displayPhone.replace(/\D/g, '')}?text=${msg}`, '_blank');
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-100 flex flex-col overflow-hidden">
      <div className="w-full h-full bg-slate-100 flex flex-col overflow-hidden">
        {/* Responsive Navy Header — Layout A Profile Sheet */}
        <header className="bg-[#0B1B3D] text-white shrink-0 border-b border-blue-950/60 shadow-sm">
          <div className="w-full max-w-7xl mx-auto px-4 sm:px-6 pt-3 pb-4 sm:py-4">
            {/* Minimal Top Row (< sm) */}
            <div className="flex items-center justify-between gap-2 sm:hidden">
              <button
                type="button"
                onClick={onClose}
                className="inline-flex items-center gap-1 text-xs font-semibold text-blue-200 hover:text-white cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" />
                Back
              </button>

              <span className="text-[11px] font-semibold text-slate-300 tabular-nums">
                {chronologicalCalls.length}{' '}
                {chronologicalCalls.length === 1 ? 'Call' : 'Calls'}
                {totalTalkSecs > 0 ? ` · ${formatDuration(totalTalkSecs)} talk` : ''}
              </span>
            </div>

            {/* Mobile Centered Profile Sheet (< sm) */}
            <div className="flex flex-col items-center text-center mt-2 space-y-2 sm:hidden">
              <div className="w-12 h-12 rounded-full bg-gradient-to-br from-blue-400 to-indigo-600 ring-4 ring-white/10 flex items-center justify-center font-bold text-base text-white shadow-md">
                {initials || <User className="w-5 h-5 text-white" />}
              </div>

              <div className="space-y-1 max-w-full px-2">
                <h2 className="text-[17px] font-bold tracking-tight text-white truncate">
                  {displayName}
                </h2>
                <p className="text-xs text-slate-300 truncate">
                  <span className="font-mono text-white/90">{displayPhone}</span>
                  {' · '}
                  {assignedAgent}
                  {leadSource ? ` · ${leadSource}` : ''}
                </p>
                <div className="pt-0.5">
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-blue-500/20 border border-blue-400/35 text-blue-100 text-[11px] font-semibold">
                    <span className="w-1.5 h-1.5 rounded-full bg-blue-400" />
                    {dispBadge ? dispBadge.label : 'No Outcome Set'}
                  </span>
                </div>
              </div>

              <div className="w-full grid grid-cols-2 gap-2 pt-1.5">
                <button
                  type="button"
                  onClick={handleCallNow}
                  className="flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-white/10 hover:bg-white/15 active:scale-[0.99] border border-white/15 text-xs font-bold text-white cursor-pointer transition-all"
                >
                  <Phone className="w-4 h-4 text-blue-300" />
                  <span>Call Now</span>
                </button>
                <button
                  type="button"
                  onClick={handleWhatsApp}
                  className="flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-white/10 hover:bg-white/15 active:scale-[0.99] border border-white/15 text-xs font-bold text-white cursor-pointer transition-all"
                >
                  <MessageCircle className="w-4 h-4 text-emerald-300" />
                  <span>WhatsApp</span>
                </button>
              </div>
            </div>

            {/* Desktop Profile Header (sm+) */}
            <div className="hidden sm:flex items-center justify-between gap-4">
              <div className="flex items-center gap-3.5 min-w-0">
                <button
                  type="button"
                  onClick={onClose}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/15 border border-white/10 text-blue-100 hover:text-white text-xs font-semibold transition-colors cursor-pointer shrink-0"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  Back
                </button>

                <div className="w-11 h-11 rounded-full bg-gradient-to-br from-blue-400 to-indigo-600 ring-2 ring-white/15 text-white font-bold text-sm flex items-center justify-center shrink-0 shadow-md">
                  {initials || <User className="w-5 h-5 text-white" />}
                </div>

                <div className="min-w-0 space-y-0.5">
                  <div className="flex items-center gap-2.5 flex-wrap">
                    <h2 className="font-bold text-lg leading-tight text-white truncate">
                      {displayName}
                    </h2>
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-blue-500/20 border border-blue-400/35 text-blue-100 text-[11px] font-semibold">
                      <span className="w-1.5 h-1.5 rounded-full bg-blue-400" />
                      {dispBadge ? dispBadge.label : 'No Outcome Set'}
                    </span>
                  </div>
                  <p className="text-xs text-slate-300">
                    <span className="font-mono text-white/90">{displayPhone}</span>
                    {' · '}
                    {assignedAgent}
                    {leadSource ? ` · ${leadSource}` : ''}
                    {' · '}
                    <span className="tabular-nums text-blue-200">
                      {chronologicalCalls.length}{' '}
                      {chronologicalCalls.length === 1 ? 'Call' : 'Calls'}
                      {totalTalkSecs > 0 ? ` (${formatDuration(totalTalkSecs)})` : ''}
                    </span>
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={handleCallNow}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-white text-xs font-bold cursor-pointer transition-colors whitespace-nowrap"
                >
                  <Phone className="w-3.5 h-3.5 text-blue-300" />
                  Call Now
                </button>
                <button
                  type="button"
                  onClick={handleWhatsApp}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-white text-xs font-bold cursor-pointer transition-colors whitespace-nowrap"
                >
                  <MessageCircle className="w-3.5 h-3.5 text-emerald-300" />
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
              {/* Left Column (Desktop): Sticky Customer Overview */}
              <div className="lg:col-span-4 lg:sticky lg:top-6 bg-white rounded-2xl border border-slate-200/90 p-4 shadow-xs space-y-3.5">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-slate-600">
                    Customer Overview
                  </p>
                  <span className="inline-flex items-center gap-1 text-[10px] font-bold text-slate-500 bg-slate-100 px-2 py-0.5 rounded-full">
                    <Mic className="w-2.5 h-2.5 text-slate-400" />
                    {recordedCount} {recordedCount === 1 ? 'recording' : 'recordings'}
                  </span>
                </div>

                {/* Stat Cards */}
                <div className="grid grid-cols-2 gap-2.5">
                  <div className="bg-slate-50/90 rounded-xl border border-slate-200/70 p-3">
                    <div className="text-[10px] font-bold uppercase tracking-wide text-slate-400">
                      Total Calls
                    </div>
                    <div className="text-xl font-extrabold text-slate-900 tabular-nums mt-0.5 leading-none">
                      {chronologicalCalls.length}
                    </div>
                    <div className="text-[11px] font-semibold text-emerald-600 mt-1.5">
                      {connectedCount} connected
                    </div>
                  </div>
                  <div className="bg-slate-50/90 rounded-xl border border-slate-200/70 p-3">
                    <div className="text-[10px] font-bold uppercase tracking-wide text-slate-400">
                      Talk Time
                    </div>
                    <div className="text-xl font-extrabold text-slate-900 tabular-nums mt-0.5 leading-none">
                      {formatDuration(totalTalkSecs)}
                    </div>
                    <div className="text-[11px] font-medium text-slate-500 mt-1.5">
                      {totalRingSecs > 0
                        ? `Ring ${formatDuration(totalRingSecs)}`
                        : `${recordedCount} ${recordedCount === 1 ? 'recording' : 'recordings'}`}
                    </div>
                  </div>
                </div>

                {/* Call Dates Strip: Single row when 1 call, 2-col span when multiple */}
                {chronologicalCalls.length <= 1 ? (
                  <div className="flex items-center justify-between gap-2 bg-slate-50/90 rounded-xl border border-slate-200/70 px-3 py-2 text-xs">
                    <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-500">
                      <Calendar className="w-3.5 h-3.5 text-slate-400" />
                      Last Call
                    </span>
                    <span className="text-[11px] font-bold text-slate-800">
                      {formatDateTime(firstCall?.timestamp)}
                    </span>
                  </div>
                ) : (
                  <div className="grid grid-cols-2 gap-2.5">
                    <div className="bg-slate-50/90 rounded-xl border border-slate-200/70 px-3 py-2">
                      <div className="text-[10px] font-bold uppercase tracking-wide text-slate-400">
                        1st Call
                      </div>
                      <div className="text-[11px] font-bold text-slate-800 leading-snug mt-0.5">
                        {formatDateTime(firstCall?.timestamp)}
                      </div>
                    </div>
                    <div className="bg-slate-50/90 rounded-xl border border-slate-200/70 px-3 py-2">
                      <div className="text-[10px] font-bold uppercase tracking-wide text-slate-400">
                        Latest Call
                      </div>
                      <div className="text-[11px] font-bold text-slate-800 leading-snug mt-0.5">
                        {formatDateTime(latestCall?.timestamp)}
                      </div>
                    </div>
                  </div>
                )}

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
                      <div className="bg-slate-50/80 border border-slate-200/70 rounded-xl p-3 space-y-2.5">
                        <TrustScoreBar
                          score={latestTrustScore}
                          label={isPaid ? 'Paid Client Trust (Verified)' : 'Latest Trust Score'}
                          showUnmarked
                        />
                        {matchedLead && !isPaid && onTrustScoreChange && (
                          <div className="flex items-center gap-1 flex-wrap pt-1 border-t border-slate-200/70">
                            <span className="text-[10px] font-bold text-slate-400 mr-1">
                              Rate:
                            </span>
                            {[0, 20, 40, 60, 80, 100].map((val) => {
                              const active = latestTrustScore === val;
                              return (
                                <button
                                  key={val}
                                  type="button"
                                  onClick={() => onTrustScoreChange(matchedLead.id, val)}
                                  className={`px-2 py-0.5 rounded-lg text-[10px] font-bold border transition-colors cursor-pointer ${active
                                    ? 'bg-[#0B1B3D] text-white border-[#0B1B3D]'
                                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                                    }`}
                                >
                                  {val}%
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </div>

                      {isPaid && matchedLead && (
                        <div className="border-t border-slate-100 pt-3 space-y-2.5">
                          <div className="bg-emerald-50/60 border border-emerald-200/80 rounded-xl p-2.5">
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
                                className="w-full inline-flex items-center justify-center gap-1.5 text-xs font-bold px-3 py-2.5 rounded-xl bg-[#0B1B3D] hover:bg-[#163168] text-white transition-colors cursor-pointer"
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
                                  className="inline-flex items-center gap-1 bg-blue-600 text-white px-2.5 py-1 rounded-lg text-[10px] hover:bg-blue-500"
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

                {/* Lead Details Strip or Quick Complete Prompt */}
                {hasLeadDetails ? (
                  <div className="border-t border-slate-100 pt-3 space-y-2 text-xs">
                    <div className="flex flex-wrap gap-1.5">
                      {matchedLead?.email && (
                        <span className="inline-flex items-center gap-1 text-[11px] bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1 text-slate-700">
                          <Mail className="w-3 h-3 text-slate-400 shrink-0" />
                          <span className="truncate max-w-[200px]">{matchedLead.email}</span>
                        </span>
                      )}
                      {matchedLead?.propertyInterest && (
                        <span className="inline-flex items-center gap-1 text-[11px] bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1 text-slate-700 font-medium">
                          <Home className="w-3 h-3 text-slate-400 shrink-0" />
                          <span>
                            {INDUSTRY_UI.leadInterestCardPrefix} <strong>{matchedLead.propertyInterest}</strong>
                          </span>
                        </span>
                      )}
                      {matchedLead?.budget && (
                        <span className="inline-flex items-center gap-1 text-[11px] bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1 text-slate-700 font-medium">
                          <Wallet className="w-3 h-3 text-slate-400 shrink-0" />
                          <span>
                            {INDUSTRY_UI.leadBudgetCardPrefix} <strong>{matchedLead.budget}</strong>
                          </span>
                        </span>
                      )}
                    </div>
                    {followUpDateLabel && matchedLead?.nextFollowUp && (
                      <div className="flex items-start gap-1.5 bg-blue-50 border border-blue-100 rounded-xl px-3 py-2 text-[11px] text-blue-700 font-semibold leading-snug">
                        <Calendar className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                        <span>
                          Scheduled Follow-up: {followUpDateLabel} at {matchedLead.nextFollowUp.time}
                          {matchedLead.nextFollowUp.note ? ` — ${matchedLead.nextFollowUp.note}` : ''}
                        </span>
                      </div>
                    )}
                  </div>
                ) : (
                  onEditCall &&
                  latestCall && (
                    <div className="border-t border-slate-100 pt-3 flex items-center justify-between gap-2">
                      <span className="text-[11px] text-slate-500">
                        Stay, income &amp; outcome not filled yet
                      </span>
                      <button
                        type="button"
                        onClick={() => onEditCall(latestCall)}
                        className="inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-1.5 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200/80 transition-colors cursor-pointer shrink-0"
                      >
                        <Pencil className="w-3 h-3" />
                        Add Details
                      </button>
                    </div>
                  )
                )}
              </div>

              {/* Right Column (Desktop): Call Timeline */}
              <div className="lg:col-span-8 space-y-3">
                <div className="flex items-center justify-between px-0.5">
                  <div className="flex items-center gap-2">
                    <p className="text-[11px] font-bold uppercase tracking-wider text-slate-600">
                      Call Timeline
                    </p>
                    <span className="text-[10px] font-extrabold bg-slate-200/80 text-slate-700 px-2 py-0.5 rounded-full tabular-nums">
                      {chronologicalCalls.length}
                    </span>
                  </div>
                  {chronologicalCalls.length > 1 && (
                    <button
                      type="button"
                      onClick={() => setSortOrder((s) => (s === 'asc' ? 'desc' : 'asc'))}
                      className="inline-flex items-center gap-1 text-[11px] font-bold text-blue-600 hover:text-blue-700 bg-white border border-slate-200 px-2.5 py-1 rounded-xl cursor-pointer shadow-2xs"
                    >
                      <ArrowUpDown className="w-3 h-3" />
                      {sortOrder === 'asc' ? '1st → Latest' : 'Latest → 1st'}
                    </button>
                  )}
                </div>

                {displayedCalls.length === 0 ? (
                  <div className="bg-white rounded-2xl border border-slate-200/90 shadow-xs p-8 text-center text-xs text-slate-400">
                    No call attempts recorded for this customer yet. Tap{' '}
                    <strong>Call Now</strong> above to make the 1st call.
                  </div>
                ) : (
                  <div
                    className={
                      displayedCalls.length > 1
                        ? "relative pl-8 space-y-3 before:content-[''] before:absolute before:left-[11px] before:top-4 before:bottom-4 before:w-0.5 before:bg-slate-200"
                        : 'space-y-3'
                    }
                  >
                    {displayedCalls.map(({ call, attemptNumber, attemptLabel }) => {
                      const callDisp = call.disposition
                        ? RUNO_DISPOSITIONS[call.disposition]
                        : null;
                      const isConnected =
                        call.callType !== 'missed' &&
                        call.durationSeconds > 0 &&
                        call.disposition !== 'rnr' &&
                        call.disposition !== 'busy';
                      const callTrust =
                        call.trustScore !== undefined && call.trustScore !== null
                          ? call.trustScore
                          : call.disposition === 'closed_won'
                            ? 100
                            : undefined;

                      return (
                        <div key={call.id} className="relative">
                          {displayedCalls.length > 1 && (
                            <div
                              className={`absolute -left-8 top-4 w-6 h-6 rounded-full border-2 border-white shadow-xs flex items-center justify-center text-[10px] font-extrabold text-white ${isConnected
                                ? 'bg-emerald-600'
                                : call.callType === 'missed'
                                  ? 'bg-rose-500'
                                  : 'bg-amber-500'
                                }`}
                            >
                              {attemptNumber}
                            </div>
                          )}

                          <div className="bg-white rounded-2xl border border-slate-200/90 shadow-xs p-3.5 sm:p-4 space-y-3">
                            {/* Call Header Row */}
                            <div className="flex items-start justify-between gap-2">
                              <div className="space-y-1 min-w-0">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <span className="inline-flex items-center gap-1 text-[11px] font-extrabold text-white bg-[#0B1B3D] px-2.5 py-0.5 rounded-lg">
                                    {attemptLabel}
                                  </span>
                                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-700 bg-slate-100 px-2 py-0.5 rounded-lg">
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
                                  <span className="text-[11px] font-semibold text-slate-600 truncate">
                                    · {call.agentName}
                                  </span>
                                </div>
                                <div className="text-[11px] text-slate-500 font-medium">
                                  {formatDateTime(call.timestamp)}
                                </div>
                              </div>

                              <div className="flex items-center gap-1.5 shrink-0 flex-wrap justify-end">
                                <span className="inline-flex items-center gap-1 text-xs font-bold text-slate-800 bg-slate-100 px-2 py-0.5 rounded-lg tabular-nums">
                                  <Clock className="w-3 h-3 text-slate-400" />
                                  {formatDuration(call.durationSeconds)}
                                </span>
                                {(call.ringDurationSeconds ?? 0) > 0 && (
                                  <span className="text-[10px] font-bold text-amber-700 bg-amber-50 border border-amber-200 px-1.5 py-0.5 rounded-lg tabular-nums">
                                    Rang {call.ringDurationSeconds}s
                                  </span>
                                )}
                              </div>
                            </div>

                            {/* Outcome + Tags + Inline Trust Score */}
                            {(callDisp ||
                              callTrust !== undefined ||
                              (call.tags && call.tags.length > 0)) && (
                                <div className="flex items-center justify-between gap-2 flex-wrap">
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    {callDisp ? (
                                      <span
                                        className={`text-[10px] font-bold px-2.5 py-0.5 rounded-lg border ${callDisp.badge}`}
                                      >
                                        {callDisp.label}
                                      </span>
                                    ) : (
                                      <span className="text-[10px] font-semibold px-2 py-0.5 rounded-lg bg-slate-100 text-slate-500 border border-slate-200/80">
                                        Outcome pending
                                      </span>
                                    )}
                                    {call.tags?.map((t) => (
                                      <span
                                        key={t}
                                        className="text-[10px] font-bold bg-slate-100 text-slate-600 px-2 py-0.5 rounded-lg"
                                      >
                                        {t}
                                      </span>
                                    ))}
                                  </div>
                                  {callTrust !== undefined && (
                                    <TrustScoreBar score={callTrust} compact />
                                  )}
                                </div>
                              )}

                            {/* Call Recording Player */}
                            {call.hasRecording && call.recordingUrl ? (
                              <CallAudioPlayer
                                callId={call.id}
                                aiAnalysis={call.aiAnalysis}
                                canAnalyzeAi={isSuperAdmin}
                                recordingUrl={call.recordingUrl}
                                fileName={`REC_${attemptLabel.replace(/\s+/g, '_')}_${(displayName || 'Call').replace(/\s+/g, '_')}.mp3`}
                                durationSeconds={call.durationSeconds}
                                compact
                              />
                            ) : (
                              <div className="flex items-center gap-1.5 text-[11px] text-slate-400 bg-slate-50 border border-slate-100 rounded-xl px-3 py-2">
                                <Mic className="w-3.5 h-3.5 shrink-0" />
                                <span>
                                  {call.durationSeconds === 0
                                    ? 'No call recording (unanswered / 0s talk)'
                                    : 'No audio recording attached to this call'}
                                </span>
                              </div>
                            )}

                            {/* Notes & Follow-up */}
                            {call.note && (
                              <div className="bg-slate-50 border border-slate-200/70 rounded-xl px-3 py-2 text-xs text-slate-700 leading-relaxed">
                                {call.note}
                              </div>
                            )}
                            {call.nextFollowUpDate && (
                              <div className="text-[11px] font-semibold text-blue-700 bg-blue-50 border border-blue-100 rounded-xl px-3 py-2 flex items-center gap-1.5">
                                <Calendar className="w-3.5 h-3.5 shrink-0" />
                                <span>
                                  Follow-up scheduled: {call.nextFollowUpDate}
                                  {call.nextFollowUpTime ? ` at ${call.nextFollowUpTime}` : ''}
                                </span>
                              </div>
                            )}

                            {/* Footer Bar */}
                            {onEditCall && (
                              <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100">
                                <span className="text-[11px] text-slate-400 font-medium">
                                  {callDisp ? `Call #${attemptNumber}` : 'Add outcome & notes'}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => onEditCall(call)}
                                  className="inline-flex items-center gap-1.5 text-[11px] font-bold px-3 py-1.5 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200/80 transition-colors cursor-pointer"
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
