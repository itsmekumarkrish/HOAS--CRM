'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { BRAND, INDUSTRY_UI } from '@/lib/tenantConfig';
import {
  Phone,
  MessageCircle,
  Mic,
  Plus,
  Star,
  Clock,
  Calendar,
  Search,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  X,
  Check,
  User,
  Users,
  Mail,
  History,
  FileText,
  ExternalLink,
  CheckCircle2,
  MapPin,
  Navigation,
  UserCheck,
  FileSpreadsheet,
  Building2,
} from 'lucide-react';
import { CallLog, CRMUser, InvoiceRequest, Lead, RunoDisposition, SiteVisit } from '@/types/crm';
import { hasManagerPermission, isLeadAssignableUser, isSuperAdminUser } from '@/lib/permissions';
import BulkLeadUploadModal, {
  BulkImportSummary,
  BulkUploadLeadPayload,
} from '@/components/BulkLeadUploadModal';
import { RUNO_DISPOSITIONS } from '@/lib/mockData';
import {
  buildCalledPhone10Set,
  computeFollowUpDateCounts,
  computeFollowUpItems,
  formatTimeDisplay,
  getCurrentIstDateTimeStrings,
  getFollowUpDisplayDate,
  getFuturePmAlternative,
  getFuturePresetSchedule,
  isScheduleInPastIst,
  LeadBucketKey,
  normalizePhone10,
  parseTimeTo24h,
  resolveLeadBucket,
} from '@/lib/followUps';
import {
  DATE_OPTIONS,
  DateRangeKey,
  isTimestampInDateRange,
  toIstIsoDate,
} from '@/lib/dateFilter';
import { buildVisitMapHref } from '@/lib/visitLocation';
import CallAudioPlayer from '@/components/CallAudioPlayer';
import TrustScoreBar, { getTrustScoreMeta } from '@/components/TrustScoreBar';
import PaymentProofControl from '@/components/PaymentProofControl';
import RequestInvoiceModal, { RequestInvoiceModalPayload } from '@/components/RequestInvoiceModal';
import CustomSelect from '@/components/CustomSelect';

export type BucketKey = LeadBucketKey;

interface BucketConfig {
  key: BucketKey;
  label: string;
  dotClass: string;
  activeClass: string;
  inactiveClass: string;
  activeBadge: string;
  inactiveBadge: string;
  emptyMsg: string;
}

const UNIFIED_INACTIVE_CLASS =
  'bg-slate-50 text-slate-700 border border-slate-200/90 hover:bg-slate-100';
const UNIFIED_ACTIVE_CLASS = 'bg-[#0B1B3D] text-white border border-[#0B1B3D] shadow-2xs';
const UNIFIED_ACTIVE_BADGE = 'bg-blue-500 text-white font-extrabold';
const UNIFIED_INACTIVE_BADGE = 'bg-white text-slate-600 border border-slate-200 font-bold';

const BUCKETS: BucketConfig[] = [
  {
    key: 'fresh',
    label: 'Fresh',
    dotClass: 'bg-blue-600',
    activeClass: UNIFIED_ACTIVE_CLASS,
    inactiveClass: UNIFIED_INACTIVE_CLASS,
    activeBadge: UNIFIED_ACTIVE_BADGE,
    inactiveBadge: UNIFIED_INACTIVE_BADGE,
    emptyMsg: 'No fresh undialed leads yet. Add a lead or upload a Google Sheet to queue new customers to dial.',
  },
  {
    key: 'followup',
    label: 'Follow-ups',
    dotClass: 'bg-[#0B1B3D]',
    activeClass: UNIFIED_ACTIVE_CLASS,
    inactiveClass: UNIFIED_INACTIVE_CLASS,
    activeBadge: UNIFIED_ACTIVE_BADGE,
    inactiveBadge: UNIFIED_INACTIVE_BADGE,
    emptyMsg: 'No follow-ups scheduled.',
  },
  {
    key: 'rnr_busy',
    label: 'RNR / Busy',
    dotClass: 'bg-amber-500',
    activeClass: UNIFIED_ACTIVE_CLASS,
    inactiveClass: UNIFIED_INACTIVE_CLASS,
    activeBadge: UNIFIED_ACTIVE_BADGE,
    inactiveBadge: UNIFIED_INACTIVE_BADGE,
    emptyMsg: 'No RNR or Busy leads to retry.',
  },
  {
    key: 'site_visit',
    label: INDUSTRY_UI.visitPlural,
    dotClass: 'bg-violet-600',
    activeClass: UNIFIED_ACTIVE_CLASS,
    inactiveClass: UNIFIED_INACTIVE_CLASS,
    activeBadge: UNIFIED_ACTIVE_BADGE,
    inactiveBadge: UNIFIED_INACTIVE_BADGE,
    emptyMsg: INDUSTRY_UI.visitEmptyBucket,
  },
  {
    key: 'hot',
    label: 'Interested',
    dotClass: 'bg-emerald-500',
    activeClass: UNIFIED_ACTIVE_CLASS,
    inactiveClass: UNIFIED_INACTIVE_CLASS,
    activeBadge: UNIFIED_ACTIVE_BADGE,
    inactiveBadge: UNIFIED_INACTIVE_BADGE,
    emptyMsg: 'No interested leads right now.',
  },
  {
    key: 'closed',
    label: 'Paid',
    dotClass: 'bg-emerald-700',
    activeClass: UNIFIED_ACTIVE_CLASS,
    inactiveClass: UNIFIED_INACTIVE_CLASS,
    activeBadge: UNIFIED_ACTIVE_BADGE,
    inactiveBadge: UNIFIED_INACTIVE_BADGE,
    emptyMsg: 'No paid / closed deals yet.',
  },
  {
    key: 'junk',
    label: 'Junk',
    dotClass: 'bg-rose-500',
    activeClass: UNIFIED_ACTIVE_CLASS,
    inactiveClass: UNIFIED_INACTIVE_CLASS,
    activeBadge: UNIFIED_ACTIVE_BADGE,
    inactiveBadge: UNIFIED_INACTIVE_BADGE,
    emptyMsg: 'No junk leads.',
  },
  {
    key: 'unstaged',
    label: 'Pending Update',
    dotClass: 'bg-slate-600',
    activeClass: UNIFIED_ACTIVE_CLASS,
    inactiveClass: UNIFIED_INACTIVE_CLASS,
    activeBadge: UNIFIED_ACTIVE_BADGE,
    inactiveBadge: UNIFIED_INACTIVE_BADGE,
    emptyMsg: 'All called leads have been updated.',
  },
];

function sourceBadge(source?: string) {
  if (!source) return null;
  const map: Record<string, string> = {
    '99acres': 'bg-amber-100 text-amber-800 border-amber-300',
    MagicBricks: 'bg-rose-100 text-rose-700 border-rose-200',
    'Housing.com': 'bg-blue-50 text-blue-700 border-blue-200',
    'Meta / FB Ads': 'bg-blue-100 text-blue-800 border-blue-300',
    'Google Ads': 'bg-emerald-50 text-emerald-700 border-emerald-200',
    Justdial: 'bg-amber-50 text-amber-700 border-amber-200',
    'Direct / Walk-in': 'bg-emerald-100 text-emerald-800 border-emerald-300',
    Referral: 'bg-violet-100 text-violet-700 border-violet-200',
    Other: 'bg-slate-100 text-slate-700 border-slate-200',
  };
  const cls = map[source] ?? 'bg-slate-100 text-slate-700 border-slate-200';
  return (
    <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded border ${cls} shrink-0`}>
      {source}
    </span>
  );
}

/** Formats a call ISO timestamp into a compact IST date/time stamp for lead cards. */
function formatLeadCallStamp(ts?: string): string {
  if (!ts) return '';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
}

function formatFriendlyFollowUpDate(dateIso?: string, timeStr?: string): string {
  if (!dateIso) return '';
  const todayIso = toIstIsoDate();
  const tomorrowIso = toIstIsoDate(new Date(Date.now() + 86400000));
  const parsed = new Date(`${dateIso}T12:00:00Z`);
  const shortDate = Number.isNaN(parsed.getTime())
    ? dateIso
    : parsed.toLocaleDateString('en-IN', {
        timeZone: 'Asia/Kolkata',
        day: '2-digit',
        month: 'short',
      });
  const dayLabel =
    dateIso === todayIso
      ? `Today, ${shortDate}`
      : dateIso === tomorrowIso
      ? `Tomorrow, ${shortDate}`
      : shortDate;
  const formattedTime = timeStr ? formatTimeDisplay(timeStr) : '';
  return formattedTime ? `${dayLabel} · ${formattedTime}` : dayLabel;
}

interface InvoiceRequestInput {
  leadId: string;
  customerName: string;
  customerPhone: string;
  customerEmail?: string;
  amountLabel: string;
  paymentRef?: string;
  paymentScreenshotUrl?: string;
  paymentScreenshotName?: string;
  notes?: string;
}

function getLeadInvoiceRequest(
  lead: Lead,
  invoiceRequests: InvoiceRequest[] = []
): InvoiceRequest | undefined {
  const leadPhoneKey = normalizePhone10(lead.phone);
  return invoiceRequests.find(
    (r) =>
      r.leadId === lead.id ||
      (leadPhoneKey && normalizePhone10(r.customerPhone) === leadPhoneKey)
  );
}

function LeadOwnerSelect({
  value,
  leadName,
  teamUsers,
  onSelect,
  variant = 'navy',
}: {
  value: string;
  leadName: string;
  teamUsers: CRMUser[];
  onSelect: (newAgentName: string) => void;
  variant?: 'navy' | 'light';
}) {
  const currentLower = value.trim().toLowerCase();
  const matchedOption = teamUsers.find((u) => u.name.toLowerCase() === currentLower);
  const options = matchedOption
    ? teamUsers.map((u) => ({
        value: u.name,
        label: u.name,
        avatar: u.avatar || u.name.slice(0, 2),
      }))
    : [
        ...(value.trim()
          ? [{ value: value.trim(), label: value.trim(), avatar: value.trim().slice(0, 2) }]
          : []),
        ...teamUsers.map((u) => ({
          value: u.name,
          label: u.name,
          avatar: u.avatar || u.name.slice(0, 2),
        })),
      ];

  const resolvedValue = matchedOption ? matchedOption.name : value.trim();
  const displayFirst = resolvedValue ? resolvedValue.split(' ')[0] : 'Assign';

  return (
    <CustomSelect
      value={resolvedValue}
      onChange={onSelect}
      buttonLabel={displayFirst}
      ariaLabel={`Reassign ${leadName}`}
      menuTitle="Assign Lead To"
      menuAlign="right"
      menuWidthClass="w-48"
      buttonClassName={
        variant === 'navy'
          ? 'inline-flex items-center gap-1 text-[11px] font-semibold text-white bg-white/15 hover:bg-white/25 border border-white/20 rounded-xl px-2.5 py-1 outline-none cursor-pointer max-w-[115px] transition-colors'
          : 'inline-flex items-center gap-1 text-[11px] font-bold text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-lg px-2 py-0.5 outline-none cursor-pointer max-w-[130px] transition-colors'
      }
      options={options}
    />
  );
}

interface LeadCardProps {
  lead: Lead;
  leadCalls: CallLog[];
  leadInvoice?: InvoiceRequest;
  leadVisit?: SiteVisit;
  teamUsers?: CRMUser[];
  onReassignLead?: (leadId: string, newAgentName: string) => void;
  onDispositionChange: (leadId: string, d: RunoDisposition) => void;
  onTrustScoreChange?: (leadId: string, score: number) => void;
  onSavePaymentProof?: (
    leadId: string,
    paymentRef?: string,
    file?: File
  ) => Promise<{ paymentScreenshotUrl?: string; paymentScreenshotName?: string } | null>;
  onOpenInvoiceModal?: (lead: Lead) => void;
  onOpenAssignVisit?: (lead: Lead, visit?: SiteVisit) => void;
  onOpenUpdateVisit?: (visit: SiteVisit) => void;
  onOpenScheduleFollowUp?: (lead: Lead) => void;
  canReassignVisit?: boolean;
  isSuperAdmin?: boolean;
  onCallLead?: (target: { name?: string; phone: string }) => void;
  onViewHistory?: (target: { name?: string; phone: string }) => void;
  onMatchProperties?: (lead: Lead) => void;
}

function LeadCard({
  lead,
  leadCalls,
  leadInvoice,
  leadVisit,
  teamUsers = [],
  onReassignLead,
  onDispositionChange,
  onTrustScoreChange,
  onSavePaymentProof,
  onOpenInvoiceModal,
  onOpenAssignVisit,
  onOpenUpdateVisit,
  onOpenScheduleFollowUp,
  canReassignVisit = false,
  isSuperAdmin = false,
  onCallLead,
  onViewHistory,
  onMatchProperties,
}: LeadCardProps) {
  const [showAllRecordings, setShowAllRecordings] = useState(false);
  const [showDisp, setShowDisp] = useState(false);
  const [draftTrust, setDraftTrust] = useState<number | null>(null);
  const disp = lead.disposition ? RUNO_DISPOSITIONS[lead.disposition] : null;
  const totalCallCount = Math.max(leadCalls.length, lead.totalCallsCount ?? 0);
  const sortedCallsDesc = [...leadCalls].sort(
    (a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()
  );
  const recordedCalls = sortedCallsDesc.filter((c) => Boolean(c.hasRecording && c.recordingUrl));
  const latestRecordedCall = recordedCalls[0];
  const effectiveRecordingUrl = latestRecordedCall?.recordingUrl;
  const hasAnyRecording = Boolean(effectiveRecordingUrl);
  const rawEffectiveTrustScore =
    sortedCallsDesc.find((c) => c.trustScore !== undefined && c.trustScore !== null)?.trustScore ??
    lead.trustScore;
  const isPaidLead = lead.disposition === 'closed_won';
  const effectiveTrustScore =
    isPaidLead && (!rawEffectiveTrustScore || rawEffectiveTrustScore === 0)
      ? 100
      : rawEffectiveTrustScore;
  const latestCallNote = sortedCallsDesc.find((c) => Boolean(c.note?.trim()))?.note?.trim();

  const handleWhatsApp = () => {
    const msg = encodeURIComponent(
      `Hi ${lead.name}, this is ${BRAND.crmLabel} team. Following up on your ${INDUSTRY_UI.inquiryNoun}.`
    );
    window.open(`https://wa.me/${lead.phone.replace(/\D/g, '')}?text=${msg}`, '_blank');
  };

  return (
    <div className="bg-gradient-to-br from-[#0B1B3D] to-[#163168] rounded-2xl border border-blue-900/40 shadow-md p-2.5 space-y-2">
      {/* Navy Frame Header: Name, Phone, Call Count & Owner */}
      <div className="text-white px-1 flex items-center justify-between gap-2.5">
        <button
          type="button"
          onClick={() => onViewHistory?.({ name: lead.name, phone: lead.phone })}
          className="flex-1 min-w-0 text-left group cursor-pointer"
          title="View 1st, 2nd, 3rd call history"
        >
          <div className="flex items-center gap-1.5">
            <span className="font-bold text-white group-hover:text-blue-200 text-sm truncate transition-colors">
              {lead.name}
            </span>
            {lead.disposition === 'interested_hot' && (
              <Star className="w-3.5 h-3.5 text-amber-400 fill-amber-400 shrink-0" />
            )}
          </div>
          <div className="flex items-center gap-1.5 mt-0.5 text-[11px] text-blue-200 flex-wrap">
            <span className="font-mono font-semibold">{lead.phone}</span>
            <span className="text-blue-400/70">·</span>
            <span className="font-bold text-blue-100">
              {totalCallCount} {totalCallCount === 1 ? 'call' : 'calls'}
            </span>
            {lead.lastCallTimestamp && (
              <>
                <span className="text-blue-400/70">·</span>
                <span className="text-slate-300 text-[10px]">
                  {formatLeadCallStamp(lead.lastCallTimestamp)}
                </span>
              </>
            )}
          </div>
        </button>

        <div className="shrink-0">
          {onReassignLead &&
          (teamUsers.length > 1 ||
            (teamUsers.length === 1 &&
              teamUsers[0].name.trim().toLowerCase() !==
                (lead.assignedAgent || '').trim().toLowerCase())) ? (
            <LeadOwnerSelect
              value={lead.assignedAgent || ''}
              leadName={lead.name}
              teamUsers={teamUsers}
              onSelect={(newAgentName) => onReassignLead(lead.id, newAgentName)}
              variant="navy"
            />
          ) : (
            lead.assignedAgent && (
              <span className="inline-block text-[11px] font-semibold text-white bg-white/15 border border-white/20 rounded-xl px-2.5 py-1">
                {lead.assignedAgent.split(' ')[0]}
              </span>
            )
          )}
        </div>
      </div>

      {/* Crisp White Inner Card: Stage, Trust, Notes & Actions */}
      <div className="bg-white/95 rounded-xl p-3 space-y-2.5 shadow-2xs">
        {/* Row 1: Stage + Source badges + Trust Score */}
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-1.5 flex-wrap min-w-0">
            {disp && (
              <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${disp.badge}`}>
                {disp.label}
              </span>
            )}
            {sourceBadge(lead.source)}
            {isPaidLead && (
              <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
                <CheckCircle2 className="w-2.5 h-2.5" />
                Paid Verified
              </span>
            )}
          </div>

          <div className="shrink-0 flex items-center">
            {!isPaidLead && onTrustScoreChange ? (
              <button
                type="button"
                onClick={() => setShowDisp((s) => !s)}
                title="Tap to mark or update Trust Score"
                className="inline-flex items-center gap-1.5 rounded-lg px-1.5 py-0.5 hover:bg-slate-100 transition-colors cursor-pointer"
              >
                <TrustScoreBar score={effectiveTrustScore} compact showUnmarked />
                <span className="text-[10px] font-bold text-blue-600">Rate</span>
              </button>
            ) : (
              <TrustScoreBar score={effectiveTrustScore} compact showUnmarked />
            )}
          </div>
        </div>

        {/* Email if present */}
        {lead.email && (
          <div className="flex items-center gap-1.5 text-[11px] text-slate-600 truncate">
            <Mail className="w-3 h-3 text-slate-400 shrink-0" />
            <span className="truncate">{lead.email}</span>
          </div>
        )}

        {/* Row 2: Requirement + Budget or latest call note */}
        {(Boolean(lead.propertyInterest) || Boolean(lead.budget)) ? (
          <div className="flex items-center justify-between gap-2 text-[11px] bg-slate-50 border border-slate-200/70 rounded-xl px-2.5 py-2">
            <span className="text-slate-600 font-medium truncate">
              {lead.propertyInterest || `${INDUSTRY_UI.leadInterestCardPrefix} Unspecified`}
            </span>
            <span className="text-slate-900 font-bold shrink-0">
              {lead.budget || `${INDUSTRY_UI.leadBudgetCardPrefix} Unspecified`}
            </span>
          </div>
        ) : latestCallNote ? (
          <div className="text-[11px] text-slate-700 bg-slate-50 border border-slate-200/70 rounded-xl px-2.5 py-2 line-clamp-2 italic">
            &ldquo;{latestCallNote}&rdquo;
          </div>
        ) : null}

      {/* Row 3: Next follow-up & Assigned Visit status */}
      {leadVisit && (() => {
        const visitMapHref = buildVisitMapHref(leadVisit.locationUrl, leadVisit.locationAddress);
        return (
          <div className="bg-violet-50 border border-violet-200 rounded-xl px-2.5 py-2 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-[11px] font-bold text-violet-900 flex items-center gap-1 truncate">
                  <UserCheck className="w-3 h-3 text-violet-600 shrink-0" />
                  <span>Visit → {leadVisit.assignedToName}</span>
                </div>
                <div className="text-[10px] text-violet-700 font-medium">
                  {leadVisit.visitDate} · {formatTimeDisplay(leadVisit.visitTime)}
                  {leadVisit.status === 'completed'
                    ? ' · Completed ✓'
                    : leadVisit.status === 'no_show'
                      ? ' · No-Show'
                      : ''}
                </div>
              </div>
              <div className="flex items-center gap-1 flex-wrap justify-end shrink-0">
                {visitMapHref && (
                  <a
                    href={visitMapHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-[10px] font-bold"
                  >
                    <Navigation className="w-2.5 h-2.5" />
                    Map
                  </a>
                )}
                {(leadVisit.status === 'scheduled' || leadVisit.status === 'rescheduled') &&
                  canReassignVisit &&
                  onOpenAssignVisit && (
                    <button
                      type="button"
                      onClick={() => onOpenAssignVisit(lead, leadVisit)}
                      className="px-2 py-1 rounded-lg bg-white hover:bg-violet-100 border border-violet-200 text-violet-700 text-[10px] font-bold cursor-pointer"
                    >
                      Reassign
                    </button>
                  )}
                {(leadVisit.status === 'scheduled' || leadVisit.status === 'rescheduled') &&
                  onOpenUpdateVisit && (
                    <button
                      type="button"
                      onClick={() => onOpenUpdateVisit(leadVisit)}
                      className="px-2.5 py-1 rounded-lg bg-violet-600 hover:bg-violet-500 text-white text-[10px] font-bold cursor-pointer"
                    >
                      Update Done
                    </button>
                  )}
              </div>
            </div>
            {leadVisit.locationAddress && (
              <div className="text-[10px] text-blue-900 font-medium flex items-center gap-1 truncate">
                <MapPin className="w-3 h-3 text-blue-600 shrink-0" />
                <span className="truncate">{leadVisit.locationAddress}</span>
              </div>
            )}
          </div>
        );
      })()}

      {!leadVisit && lead.disposition === 'site_visit_scheduled' && onOpenAssignVisit && (
        <button
          type="button"
          onClick={() => onOpenAssignVisit(lead)}
          className="w-full flex items-center justify-center gap-1.5 py-2 rounded-xl bg-violet-50 hover:bg-violet-100 border border-violet-200 text-violet-700 text-[11px] font-bold cursor-pointer"
        >
          <MapPin className="w-3.5 h-3.5" />
          Assign Site Visit to Employee
        </button>
      )}

      {lead.nextFollowUp && !isPaidLead && !leadVisit ? (
        <button
          type="button"
          onClick={() => onOpenScheduleFollowUp?.(lead)}
          className="w-full flex items-center justify-between gap-1.5 bg-blue-50 hover:bg-blue-100/80 border border-blue-200/80 rounded-xl px-2.5 py-1.5 cursor-pointer transition-colors"
        >
          <span className="flex items-center gap-1.5 text-[11px] text-blue-700 font-bold truncate">
            <Calendar className="w-3.5 h-3.5 text-blue-600 shrink-0" />
            <span className="truncate">
              Follow-up: {formatFriendlyFollowUpDate(lead.nextFollowUp.date, lead.nextFollowUp.time)}
            </span>
          </span>
          {onOpenScheduleFollowUp && (
            <span className="text-[10px] font-extrabold text-blue-600 shrink-0">Edit</span>
          )}
        </button>
      ) : (
        !isPaidLead &&
        !leadVisit &&
        lead.disposition !== 'not_interested' &&
        lead.disposition !== 'budget_mismatch' &&
        onOpenScheduleFollowUp && (
          <button
            type="button"
            onClick={() => onOpenScheduleFollowUp(lead)}
            className="w-full flex items-center justify-center gap-1.5 py-1.5 rounded-xl bg-slate-50 hover:bg-blue-50 border border-dashed border-slate-300 hover:border-blue-300 text-slate-600 hover:text-blue-700 text-[11px] font-bold transition-colors cursor-pointer"
          >
            <Calendar className="w-3.5 h-3.5" />
            + Set Follow-up Date &amp; Time
          </button>
        )
      )}

      {/* Row 3b: Payment Proof (Screenshot + Ref No.) & Invoice Workflow for ₹9,999 Subscription Paid */}
      {isPaidLead && (
        <div className="bg-emerald-50/60 border border-emerald-200/80 rounded-2xl p-3 space-y-2.5">
          <PaymentProofControl
            lead={lead}
            compact
            fullWidth
            onSavePaymentProof={onSavePaymentProof}
          />
          <div className="pt-2 border-t border-emerald-200/70 flex items-center justify-between gap-2 flex-wrap">
            {!leadInvoice ? (
              <>
                <span className="text-[11px] font-semibold text-emerald-800 flex items-center gap-1.5">
                  <FileText className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                  Ready for Accounts Invoice
                </span>
                {onOpenInvoiceModal && (
                  <button
                    type="button"
                    onClick={() => onOpenInvoiceModal(lead)}
                    className="inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-1 rounded-lg bg-[#0B1B3D] hover:bg-[#163168] text-white transition-colors cursor-pointer"
                  >
                    <FileText className="w-3 h-3" />
                    Request Invoice
                  </button>
                )}
              </>
            ) : leadInvoice.status === 'pending' ? (
              <div className="w-full flex items-center justify-between gap-2">
                <span className="text-[11px] font-bold text-amber-800 flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                  Invoice Requested · Accounts
                </span>
                <span className="text-[10px] font-semibold text-amber-700 bg-amber-100/80 px-2 py-0.5 rounded-full">
                  {leadInvoice.amountLabel}
                </span>
              </div>
            ) : leadInvoice.status === 'uploaded' ? (
              <div className="w-full flex items-center justify-between gap-2 flex-wrap">
                <span className="text-[11px] font-bold text-blue-800 flex items-center gap-1.5">
                  <FileText className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                  Invoice Ready (Accounts)
                </span>
                {leadInvoice.invoiceUrl && (
                  <a
                    href={leadInvoice.invoiceUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-1 rounded-lg bg-blue-600 text-white hover:bg-blue-500 transition-colors"
                  >
                    <ExternalLink className="w-3 h-3" />
                    View Invoice
                  </a>
                )}
              </div>
            ) : (
              <div className="w-full flex items-center justify-between gap-2 flex-wrap">
                <span className="text-[11px] font-bold text-emerald-800 flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                  Invoice Sent to Customer ✓
                </span>
                {leadInvoice.invoiceUrl && (
                  <a
                    href={leadInvoice.invoiceUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-1 rounded-lg bg-emerald-600 text-white hover:bg-emerald-500 transition-colors"
                  >
                    <ExternalLink className="w-3 h-3" />
                    View PDF
                  </a>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Call Recording(s) directly on the card */}
      {hasAnyRecording && latestRecordedCall && (
        <div className="bg-blue-50/80 border border-blue-200/80 rounded-xl p-2 space-y-2">
          <div className="flex items-center justify-between gap-2 px-0.5">
            <span className="inline-flex items-center gap-1.5 text-[10px] font-extrabold text-blue-900 truncate">
              <span className="w-1.5 h-1.5 rounded-full bg-blue-600 shrink-0" />
              <span className="truncate">
                Call Recording · {formatLeadCallStamp(latestRecordedCall.timestamp)}
              </span>
            </span>
            {recordedCalls.length > 1 ? (
              <button
                type="button"
                onClick={() => setShowAllRecordings((prev) => !prev)}
                className="text-[10px] font-extrabold text-blue-700 hover:text-blue-900 shrink-0 cursor-pointer"
              >
                {showAllRecordings
                  ? 'Hide older ⌃'
                  : `Latest + ${recordedCalls.length - 1} more ▾`}
              </button>
            ) : (
              <span className="text-[10px] font-bold text-blue-600 shrink-0">1 of 1</span>
            )}
          </div>
          <CallAudioPlayer
            callId={latestRecordedCall.id}
            aiAnalysis={latestRecordedCall.aiAnalysis}
            canAnalyzeAi={isSuperAdmin}
            recordingUrl={latestRecordedCall.recordingUrl}
            fileName={`REC_${lead.name.replace(/\s/g, '_')}_1.mp3`}
            durationSeconds={latestRecordedCall.durationSeconds ?? 0}
            compact
          />
          {showAllRecordings && recordedCalls.length > 1 && (
            <div className="space-y-1.5 pt-1 border-t border-blue-200/60">
              {recordedCalls.slice(1).map((recCall, idx) => (
                <div key={recCall.id} className="space-y-1">
                  <div className="text-[10px] font-semibold text-blue-800/80 px-0.5">
                    Earlier Call · {formatLeadCallStamp(recCall.timestamp)}
                  </div>
                  <CallAudioPlayer
                    callId={recCall.id}
                    aiAnalysis={recCall.aiAnalysis}
                    canAnalyzeAi={isSuperAdmin}
                    recordingUrl={recCall.recordingUrl}
                    fileName={`REC_${lead.name.replace(/\s/g, '_')}_${idx + 2}.mp3`}
                    durationSeconds={recCall.durationSeconds ?? 0}
                    compact
                  />
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Quick dispositions + Trust Score Bar (expandable) */}
      {showDisp && (
        <div className="pt-2 border-t border-slate-100 space-y-3">
          <div>
            <p className="text-[10px] font-bold text-slate-500 uppercase mb-2">Quick Disposition</p>
            <div className="grid grid-cols-2 gap-1.5">
              {(Object.keys(RUNO_DISPOSITIONS) as RunoDisposition[]).map((d) => (
                <button
                  key={d}
                  onClick={() => {
                    onDispositionChange(lead.id, d);
                    setShowDisp(false);
                    if (d === 'site_visit_scheduled' && onOpenAssignVisit) {
                      onOpenAssignVisit(lead, leadVisit);
                    } else if (d === 'follow_up' && onOpenScheduleFollowUp) {
                      onOpenScheduleFollowUp(lead);
                    }
                  }}
                  className={`text-[10px] font-bold px-2 py-1.5 rounded-xl border text-left truncate ${RUNO_DISPOSITIONS[d].badge}`}
                >
                  {d === lead.disposition && <Check className="w-2.5 h-2.5 inline mr-1" />}
                  {RUNO_DISPOSITIONS[d].label}
                </button>
              ))}
            </div>
          </div>

          {onTrustScoreChange && (() => {
            const currentTrust = draftTrust ?? effectiveTrustScore;
            const sliderValue = currentTrust ?? 0;
            const sliderFillHex =
              currentTrust !== undefined && currentTrust !== null
                ? getTrustScoreMeta(currentTrust).fillHex
                : '#CBD5E1';
            return (
            <div className="bg-slate-50 border border-slate-200/80 rounded-xl p-2.5 space-y-2.5">
              <TrustScoreBar
                score={currentTrust}
                label="Mark Trust Score"
                showUnmarked
                hideBar
              />
              <input
                type="range"
                min={0}
                max={100}
                step={5}
                value={sliderValue}
                aria-label={`Trust Score for ${lead.name}`}
                style={{
                  background: `linear-gradient(to right, ${sliderFillHex} ${sliderValue}%, #E2E8F0 ${sliderValue}%)`,
                }}
                onChange={(e) => setDraftTrust(Number(e.target.value))}
                onPointerUp={() => {
                  if (draftTrust !== null) {
                    const committed = draftTrust;
                    setDraftTrust(null);
                    onTrustScoreChange(lead.id, committed);
                  }
                }}
                onTouchEnd={() => {
                  if (draftTrust !== null) {
                    const committed = draftTrust;
                    setDraftTrust(null);
                    onTrustScoreChange(lead.id, committed);
                  }
                }}
                onMouseUp={() => {
                  if (draftTrust !== null) {
                    const committed = draftTrust;
                    setDraftTrust(null);
                    onTrustScoreChange(lead.id, committed);
                  }
                }}
                className="w-full h-2 rounded-full appearance-none accent-[#0B1B3D] cursor-pointer focus:outline-none"
              />
              <div className="flex items-center gap-1 flex-wrap">
                {[0, 20, 40, 60, 80, 100].map((val) => {
                  const active = (draftTrust ?? effectiveTrustScore) === val;
                  return (
                    <button
                      key={val}
                      type="button"
                      onClick={() => {
                        setDraftTrust(null);
                        onTrustScoreChange(lead.id, val);
                      }}
                      className={`px-2 py-1 rounded-lg text-[10px] font-bold border transition-colors cursor-pointer ${active
                        ? 'bg-[#0B1B3D] text-white border-[#0B1B3D]'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                        }`}
                    >
                      {val}%
                    </button>
                  );
                })}
              </div>
            </div>
            );
          })()}

          <button
            onClick={() => setShowDisp(false)}
            className="w-full text-[11px] font-semibold text-slate-500 py-1 cursor-pointer"
          >
            Done / Close
          </button>
        </div>
      )}

      {/* Action Row */}
      <div className="flex items-center gap-1.5 pt-1 border-t border-slate-100">
        <button
          onClick={() => {
            if (onCallLead) {
              onCallLead({ name: lead.name, phone: lead.phone });
            } else {
              window.location.href = `tel:${lead.phone.replace(/[^\d+]/g, '')}`;
            }
          }}
          className="flex-1 flex items-center justify-center gap-1.5 bg-blue-50 hover:bg-blue-100 active:bg-blue-200 text-blue-700 border border-blue-200 text-xs font-bold py-2.5 rounded-xl transition-all cursor-pointer"
        >
          <Phone className="w-3.5 h-3.5" />
          Call Now
        </button>
        <button
          onClick={handleWhatsApp}
          className="flex-1 flex items-center justify-center gap-1 bg-emerald-50 hover:bg-emerald-100 active:bg-emerald-200 text-emerald-700 border border-emerald-200 text-xs font-bold py-2.5 rounded-xl transition-all cursor-pointer"
        >
          <MessageCircle className="w-3.5 h-3.5" />
          WhatsApp
        </button>
        {onMatchProperties && (
          <button
            type="button"
            onClick={() => onMatchProperties(lead)}
            className="p-2.5 rounded-xl border bg-indigo-50 text-indigo-700 border-indigo-200 hover:bg-indigo-100 transition-all cursor-pointer"
            title="Match Saved Properties"
          >
            <Building2 className="w-3.5 h-3.5" />
          </button>
        )}
        {onViewHistory && (
          <button
            type="button"
            onClick={() => onViewHistory({ name: lead.name, phone: lead.phone })}
            className="p-2.5 rounded-xl border bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100 transition-all cursor-pointer"
            title="View 1st, 2nd, 3rd Call History"
          >
            <History className="w-3.5 h-3.5" />
          </button>
        )}
        {!isPaidLead && (
          <button
            onClick={() => setShowDisp(!showDisp)}
            className={`p-2.5 rounded-xl border transition-all cursor-pointer ${showDisp
              ? 'bg-slate-900 text-white border-slate-900'
              : 'bg-slate-100 text-slate-600 border-slate-200 hover:bg-slate-200'
              }`}
            title="Set Disposition"
          >
            <ChevronDown
              className={`w-3.5 h-3.5 transition-transform ${showDisp ? 'rotate-180' : ''}`}
            />
          </button>
        )}
      </div>
      </div>
    </div>
  );
}

interface RunoLeadBucketsProps {
  leads: Lead[];
  allLeadsForDedup?: Lead[];
  calls?: CallLog[];
  currentUser?: CRMUser;
  siteVisits?: SiteVisit[];
  teamUsers?: CRMUser[];
  onReassignLead?: (leadId: string, newAgentName: string) => void;
  onFetchSheetForBulk?: (url: string) => Promise<{ ok: boolean; csvText?: string; error?: string }>;
  onBulkImportLeads?: (
    leads: BulkUploadLeadPayload[],
    defaultSource: string
  ) => Promise<BulkImportSummary>;
  initialBucket?: BucketKey;
  onAddLead: (data: Partial<Lead>) => void;
  onDispositionChange: (leadId: string, d: RunoDisposition) => void;
  onTrustScoreChange?: (leadId: string, score: number) => void;
  onSavePaymentProof?: (
    leadId: string,
    paymentRef?: string,
    file?: File
  ) => Promise<{ paymentScreenshotUrl?: string; paymentScreenshotName?: string } | null>;
  invoiceRequests?: InvoiceRequest[];
  onRequestInvoice?: (payload: RequestInvoiceModalPayload) => void;
  onOpenAssignVisit?: (lead: Lead, visit?: SiteVisit) => void;
  onOpenUpdateVisit?: (visit: SiteVisit) => void;
  onRescheduleFollowUp?: (
    leadId: string,
    nextFollowUp: { date: string; time: string; note: string }
  ) => void;
  onCallLead?: (target: { name?: string; phone: string }) => void;
  onViewHistory?: (target: { name?: string; phone: string }) => void;
  onMatchProperties?: (lead: Lead) => void;
  navResetKey?: number;
}

export default function RunoLeadBuckets({
  leads,
  allLeadsForDedup,
  calls = [],
  currentUser,
  siteVisits = [],
  teamUsers = [],
  onReassignLead,
  onFetchSheetForBulk,
  onBulkImportLeads,
  initialBucket = 'fresh',
  onAddLead,
  onDispositionChange,
  onTrustScoreChange,
  onSavePaymentProof,
  invoiceRequests = [],
  onRequestInvoice,
  onOpenAssignVisit,
  onOpenUpdateVisit,
  onRescheduleFollowUp,
  onCallLead,
  onViewHistory,
  onMatchProperties,
  navResetKey,
}: RunoLeadBucketsProps) {
  const [activeBucket, setActiveBucket] = useState<BucketKey>(initialBucket);
  const [invoiceModalLead, setInvoiceModalLead] = useState<Lead | null>(null);
  const [followUpModalLead, setFollowUpModalLead] = useState<Lead | null>(null);
  const [fuDate, setFuDate] = useState('');
  const [fuTime, setFuTime] = useState('11:00');
  const [fuNote, setFuNote] = useState('');
  const [visibleCount, setVisibleCount] = useState(50);
  const bucketTabRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  const openFollowUpModal = (lead: Lead) => {
    const tomorrowPreset = getFuturePresetSchedule('tomorrow11');
    let defaultDate = lead.nextFollowUp?.date || tomorrowPreset.date;
    let defaultTime = tomorrowPreset.time;
    if (lead.nextFollowUp?.time) {
      const parsed = parseTimeTo24h(lead.nextFollowUp.time);
      defaultTime = `${String(parsed.hours).padStart(2, '0')}:${String(parsed.minutes).padStart(2, '0')}`;
    }
    if (isScheduleInPastIst(defaultDate, defaultTime)) {
      defaultDate = tomorrowPreset.date;
      defaultTime = tomorrowPreset.time;
    }
    const leadPhoneKey = normalizePhone10(lead.phone);
    const latestNote =
      lead.nextFollowUp?.note ||
      (leadPhoneKey
        ? callsByPhone10
            .get(leadPhoneKey)
            ?.slice()
            .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
            .find((c) => c.note?.trim())?.note
        : undefined) ||
      'Follow-up call';
    setFuDate(defaultDate);
    setFuTime(defaultTime);
    setFuNote(latestNote);
    setFollowUpModalLead(lead);
  };

  const applyFuPreset = (preset: 'plus2h' | 'today5pm' | 'tomorrow11' | 'plus3days') => {
    const next = getFuturePresetSchedule(preset);
    setFuDate(next.date);
    setFuTime(next.time);
  };

  useEffect(() => {
    const el = bucketTabRefs.current[activeBucket];
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
    }
  }, [activeBucket, navResetKey]);

  const openInvoiceModal = (lead: Lead) => {
    setInvoiceModalLead(lead);
  };

  useEffect(() => {
    setActiveBucket(initialBucket);
  }, [initialBucket]);

  const [showAddModal, setShowAddModal] = useState(false);
  const [showBulkModal, setShowBulkModal] = useState(false);

  useEffect(() => {
    setShowBulkModal(false);
  }, [navResetKey]);
  const canBulkUpload = Boolean(
    currentUser &&
    onBulkImportLeads &&
    onFetchSheetForBulk &&
    hasManagerPermission(currentUser, 'manageTeamLeads')
  );
  const [newName, setNewName] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [emailError, setEmailError] = useState('');
  const [newSource, setNewSource] = useState('99acres');
  const [customSource, setCustomSource] = useState('');
  const assignableTeamUsers = useMemo(
    () => teamUsers.filter((u) => isLeadAssignableUser(u)),
    [teamUsers]
  );
  const [newOwner, setNewOwner] = useState(
    () => assignableTeamUsers[0]?.name || currentUser?.name || ''
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [leadDateRange, setLeadDateRange] = useState<DateRangeKey>('all_time');
  const [leadCustomFrom, setLeadCustomFrom] = useState<string>(() => toIstIsoDate());
  const [leadCustomTo, setLeadCustomTo] = useState<string>(() => toIstIsoDate());
  const [isDateMenuOpen, setIsDateMenuOpen] = useState(false);
  const dateMenuRef = useRef<HTMLDivElement | null>(null);
  const [agentFilter, setAgentFilter] = useState<string>('all');
  const [isAgentMenuOpen, setIsAgentMenuOpen] = useState(false);
  const agentMenuRef = useRef<HTMLDivElement | null>(null);
  const [expandedAudioLeadId, setExpandedAudioLeadId] = useState<string | null>(null);
  const [followUpDateFilter, setFollowUpDateFilter] = useState<string>('all');
  const [calendarOffsetDays, setCalendarOffsetDays] = useState<number>(0);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (agentMenuRef.current && !agentMenuRef.current.contains(e.target as Node)) {
        setIsAgentMenuOpen(false);
      }
      if (dateMenuRef.current && !dateMenuRef.current.contains(e.target as Node)) {
        setIsDateMenuOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsAgentMenuOpen(false);
        setIsDateMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, []);

  const todayIstIso = toIstIsoDate();
  const sevenDays = useMemo(() => {
    const startMon = new Date(`${todayIstIso}T12:00:00+05:30`);
    const dayOfWeek = startMon.getDay(); // 0=Sun..6=Sat
    const diffToMon = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
    startMon.setDate(startMon.getDate() + diffToMon + calendarOffsetDays);

    return Array.from({ length: 7 }, (_, i) => {
      const dt = new Date(startMon);
      dt.setDate(startMon.getDate() + i);
      const iso = toIstIsoDate(dt);
      const weekday = dt
        .toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'short' })
        .toUpperCase();
      const dayNum = dt.toLocaleDateString('en-IN', {
        timeZone: 'Asia/Kolkata',
        day: '2-digit',
      });
      const monthYear = dt.toLocaleDateString('en-IN', {
        timeZone: 'Asia/Kolkata',
        month: 'long',
        year: 'numeric',
      });
      return { iso, weekday, dayNum, monthYear, isToday: iso === todayIstIso };
    });
  }, [todayIstIso, calendarOffsetDays]);

  // Validate optional email format
  const validateEmail = (val: string): boolean => {
    const trimmed = val.trim();
    if (!trimmed) {
      setEmailError('');
      return true;
    }
    const regex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!regex.test(trimmed)) {
      setEmailError('Please enter a valid email (e.g. name@domain.com)');
      return false;
    }
    setEmailError('');
    return true;
  };

  const calledPhone10Set = useMemo(() => buildCalledPhone10Set(calls), [calls]);

  const callsByPhone10 = useMemo(() => {
    const map = new Map<string, CallLog[]>();
    for (const c of calls) {
      const k = normalizePhone10(c.callerNumber);
      if (!k) continue;
      const list = map.get(k);
      if (list) list.push(c);
      else map.set(k, [c]);
    }
    return map;
  }, [calls]);

  const leadBucketMap = useMemo(() => {
    const map = new Map<string, BucketKey>();
    for (const l of leads) {
      map.set(l.id, resolveLeadBucket(l, calls, calledPhone10Set));
    }
    return map;
  }, [leads, calls, calledPhone10Set]);

  const agentOptions = useMemo(() => {
    const seen = new Map<string, string>();
    for (const u of teamUsers) {
      const trimmed = (u.name || '').trim();
      if (trimmed && !seen.has(trimmed.toLowerCase())) {
        seen.set(trimmed.toLowerCase(), trimmed);
      }
    }
    for (const l of leads) {
      const trimmed = (l.assignedAgent || '').trim();
      if (trimmed && !seen.has(trimmed.toLowerCase())) {
        seen.set(trimmed.toLowerCase(), trimmed);
      }
    }
    return Array.from(seen.values());
  }, [teamUsers, leads]);

  const hasUnassignedLeads = useMemo(
    () => leads.some((l) => !(l.assignedAgent || '').trim()),
    [leads]
  );

  const showAgentFilter = teamUsers.length > 0 || agentOptions.length > 1;

  const dateScopedLeads = useMemo(() => {
    if (leadDateRange === 'all_time') return leads;
    return leads.filter((l) => {
      const phone10 = normalizePhone10(l.phone);
      const matchedCalls = phone10 ? callsByPhone10.get(phone10) : undefined;
      let latestTs = l.lastCallTimestamp || l.createdAt;
      if (matchedCalls && matchedCalls.length > 0) {
        let bestMs = latestTs ? new Date(latestTs).getTime() : 0;
        for (const c of matchedCalls) {
          const ms = new Date(c.timestamp).getTime();
          if (ms > bestMs) {
            bestMs = ms;
            latestTs = c.timestamp;
          }
        }
      }
      return isTimestampInDateRange(latestTs, leadDateRange, leadCustomFrom, leadCustomTo);
    });
  }, [leads, leadDateRange, leadCustomFrom, leadCustomTo, callsByPhone10]);

  const dateFilterLabel = useMemo(() => {
    if (leadDateRange === 'custom') {
      const fmt = (iso: string) => {
        if (!iso) return '?';
        const d = new Date(`${iso}T12:00:00Z`);
        return Number.isNaN(d.getTime())
          ? iso
          : d.toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short' });
      };
      return leadCustomFrom === leadCustomTo
        ? fmt(leadCustomFrom)
        : `${fmt(leadCustomFrom)} – ${fmt(leadCustomTo)}`;
    }
    return DATE_OPTIONS.find((d) => d.id === leadDateRange)?.label || 'All Time';
  }, [leadDateRange, leadCustomFrom, leadCustomTo]);

  const allFollowUpItems = useMemo(
    () => computeFollowUpItems(dateScopedLeads, calls),
    [dateScopedLeads, calls]
  );

  const activeBucketCountsByAgent = useMemo(() => {
    const map = new Map<string, number>();
    let unassignedCount = 0;
    if (activeBucket === 'followup') {
      for (const item of allFollowUpItems) {
        const key = (item.agent || '').trim().toLowerCase();
        if (!key) unassignedCount += 1;
        else map.set(key, (map.get(key) || 0) + 1);
      }
      return { map, unassignedCount };
    }
    for (const l of dateScopedLeads) {
      if (leadBucketMap.get(l.id) !== activeBucket) continue;
      const key = (l.assignedAgent || '').trim().toLowerCase();
      if (!key) {
        unassignedCount += 1;
      } else {
        map.set(key, (map.get(key) || 0) + 1);
      }
    }
    return { map, unassignedCount };
  }, [dateScopedLeads, leadBucketMap, activeBucket, allFollowUpItems]);

  const agentScopedLeads = useMemo(() => {
    if (agentFilter === 'all') return dateScopedLeads;
    if (agentFilter === '__unassigned__') {
      return dateScopedLeads.filter((l) => !(l.assignedAgent || '').trim());
    }
    const target = agentFilter.trim().toLowerCase();
    return dateScopedLeads.filter((l) => (l.assignedAgent || '').trim().toLowerCase() === target);
  }, [dateScopedLeads, agentFilter]);

  const agentFollowUpItems = useMemo(
    () => computeFollowUpItems(agentScopedLeads, calls),
    [agentScopedLeads, calls]
  );

  // Count per bucket (scoped to selected Agent Name filter)
  const bucketCounts = useMemo(() => {
    const acc = {} as Record<BucketKey, number>;
    for (const b of BUCKETS) acc[b.key] = 0;
    for (const l of agentScopedLeads) {
      const b = leadBucketMap.get(l.id);
      if (b && b !== 'followup') acc[b] = (acc[b] || 0) + 1;
    }
    acc.followup = agentFollowUpItems.length;
    return acc;
  }, [agentScopedLeads, leadBucketMap, agentFollowUpItems]);

  const visibleBuckets = BUCKETS.filter(
    (b) => b.key !== 'unstaged' || (bucketCounts.unstaged ?? 0) > 0
  );

  const followUpCountByDate = useMemo(
    () => computeFollowUpDateCounts(agentFollowUpItems, todayIstIso),
    [agentFollowUpItems, todayIstIso]
  );

  const leadById = useMemo(() => {
    const map = new Map<string, Lead>();
    for (const l of agentScopedLeads) map.set(l.id, l);
    return map;
  }, [agentScopedLeads]);

  const filteredLeads = useMemo(() => {
    const q = searchQuery.toLowerCase();
    if (activeBucket === 'followup') {
      return agentFollowUpItems
        .filter((item) => {
          if (
            followUpDateFilter !== 'all' &&
            getFollowUpDisplayDate(item, todayIstIso) !== followUpDateFilter
          ) {
            return false;
          }
          if (q) {
            const matchesText =
              item.leadName.toLowerCase().includes(q) ||
              item.phone.includes(searchQuery) ||
              item.note.toLowerCase().includes(q);
            if (!matchesText) return false;
          }
          return true;
        })
        .map((item) => leadById.get(item.id))
        .filter((l): l is Lead => Boolean(l));
    }
    return agentScopedLeads.filter((l) => {
      const bucket = leadBucketMap.get(l.id);
      if (bucket !== activeBucket) return false;
      if (q && !l.name.toLowerCase().includes(q) && !l.phone.includes(searchQuery)) {
        return false;
      }
      return true;
    });
  }, [
    agentScopedLeads,
    leadBucketMap,
    activeBucket,
    searchQuery,
    followUpDateFilter,
    agentFollowUpItems,
    todayIstIso,
    leadById,
  ]);

  useEffect(() => {
    setVisibleCount(50);
  }, [activeBucket, agentFilter, searchQuery, followUpDateFilter, leadDateRange, leadCustomFrom, leadCustomTo]);

  const visibleLeads = useMemo(
    () => filteredLeads.slice(0, visibleCount),
    [filteredLeads, visibleCount]
  );

  const handleAddLead = () => {
    if (!newName.trim() || !newPhone.trim()) return;
    if (newEmail.trim() && !validateEmail(newEmail)) return;

    const finalSource =
      newSource === 'Other' ? customSource.trim() || 'Other' : newSource;

    onAddLead({
      name: newName.trim(),
      phone: newPhone.trim(),
      email: newEmail.trim() || undefined,
      source: finalSource as Lead['source'],
      assignedAgent: newOwner.trim() || currentUser?.name || undefined,
      propertyInterest: '',
      budget: '',
      status: 'new',
      tags: ['New Leads'],
    });

    setNewName('');
    setNewPhone('');
    setNewEmail('');
    setEmailError('');
    setNewSource('99acres');
    setCustomSource('');
    setNewOwner(assignableTeamUsers[0]?.name || currentUser?.name || '');
    setShowAddModal(false);
  };

  if (showBulkModal && currentUser && onFetchSheetForBulk && onBulkImportLeads) {
    return (
      <BulkLeadUploadModal
        fullPage
        existingLeads={allLeadsForDedup || leads}
        teamUsers={assignableTeamUsers}
        currentUser={currentUser}
        onClose={() => setShowBulkModal(false)}
        onFetchSheet={onFetchSheetForBulk}
        onImportBatch={async (batch, source) => {
          const summary = await onBulkImportLeads(batch, source);
          if (summary.ok && summary.insertedCount > 0) {
            setActiveBucket('fresh');
          }
          return summary;
        }}
      />
    );
  }

  return (
    <div className="w-full max-w-md sm:max-w-2xl lg:max-w-7xl mx-auto space-y-4 pb-6">
      {/* ── Search & Pipeline Filter Bar (Unified Toolbar Card on Desktop) ── */}
      <div className="space-y-4 lg:space-y-3 lg:bg-white lg:rounded-2xl lg:border lg:border-slate-200/90 lg:shadow-2xs lg:p-3.5">
        {/* ── Search + Date + Agent + Actions Row (balanced responsive grid on mobile & 1-row toolbar on desktop) ── */}
        <div className="bg-gradient-to-br from-[#0B1B3D] to-[#163168] rounded-2xl border border-blue-900/40 shadow-md p-3 sm:px-3.5 sm:py-2.5 flex flex-col lg:flex-row lg:items-center gap-2.5 lg:gap-2">
          <div className="w-full shrink-0 lg:w-auto lg:flex-1 min-w-0 h-10 lg:h-9 flex items-center gap-2 bg-white/95 rounded-xl px-3 border border-white/20 shadow-2xs focus-within:ring-2 focus-within:ring-blue-400/50">
            <Search className="w-4 h-4 text-slate-400 shrink-0" />
            <input
              type="text"
              placeholder="Search leads by name or number…"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="min-w-0 flex-1 h-full text-sm bg-transparent outline-none text-slate-800 placeholder-slate-400"
            />
            {searchQuery && (
              <button type="button" onClick={() => setSearchQuery('')} className="cursor-pointer shrink-0 p-0.5 rounded-full hover:bg-slate-100">
                <X className="w-4 h-4 text-slate-400" />
              </button>
            )}
          </div>
          <div className="flex flex-col sm:flex-row sm:items-center gap-2 shrink-0">
            <div className={`grid gap-2 ${showAgentFilter ? 'grid-cols-2 sm:flex sm:items-center' : 'grid-cols-1 sm:flex sm:items-center'}`}>
              {/* Date Filter Dropdown */}
              <div className="relative" ref={dateMenuRef}>
                <button
                  type="button"
                  onClick={() => {
                    setIsAgentMenuOpen(false);
                    setIsDateMenuOpen((o) => !o);
                  }}
                  className={`w-full sm:w-auto h-9 flex items-center justify-between gap-2 px-3 rounded-xl text-xs font-bold border transition-all cursor-pointer ${
                    leadDateRange !== 'all_time'
                      ? 'bg-blue-50 border-blue-300 text-blue-800 ring-1 ring-blue-300/60'
                      : 'bg-white/95 hover:bg-white border-white/20 text-slate-700 shadow-2xs'
                  }`}
                >
                  <span className="flex items-center gap-1.5 min-w-0">
                    <Calendar className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                    <span className="truncate max-w-[130px]">{dateFilterLabel}</span>
                  </span>
                  <span className="flex items-center gap-1 shrink-0">
                    {leadDateRange !== 'all_time' && (
                      <span
                        role="button"
                        tabIndex={0}
                        title="Reset date filter to All Time"
                        onClick={(e) => {
                          e.stopPropagation();
                          setLeadDateRange('all_time');
                          setIsDateMenuOpen(false);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            e.stopPropagation();
                            setLeadDateRange('all_time');
                            setIsDateMenuOpen(false);
                          }
                        }}
                        className="p-0.5 rounded-full hover:bg-blue-200/70 text-blue-700"
                      >
                        <X className="w-3 h-3" />
                      </span>
                    )}
                    <ChevronDown
                      className={`w-3.5 h-3.5 text-slate-400 transition-transform ${
                        isDateMenuOpen ? 'rotate-180' : ''
                      }`}
                    />
                  </span>
                </button>

                {isDateMenuOpen && (
                  <div className="absolute left-0 sm:left-auto sm:right-0 mt-1.5 w-[min(calc(100vw-2.5rem),19.5rem)] bg-white rounded-2xl border border-slate-200 shadow-2xl p-2.5 z-50 space-y-2.5">
                    <div className="flex items-center justify-between gap-2 px-1">
                      <span className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
                        Filter Leads by Date
                      </span>
                      {leadDateRange !== 'all_time' && (
                        <button
                          type="button"
                          onClick={() => {
                            setLeadDateRange('all_time');
                            setIsDateMenuOpen(false);
                          }}
                          className="text-[10px] font-bold text-blue-600 hover:underline cursor-pointer"
                        >
                          Reset
                        </button>
                      )}
                    </div>

                    <div className="grid grid-cols-2 gap-1.5">
                      {DATE_OPTIONS.map((opt) => {
                        const active = leadDateRange === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => {
                              setLeadDateRange(opt.id);
                              if (opt.id !== 'custom') {
                                setIsDateMenuOpen(false);
                              }
                            }}
                            className={`flex items-center justify-between gap-1.5 px-2.5 py-2 rounded-xl text-xs font-semibold border transition-colors cursor-pointer ${
                              active
                                ? 'bg-blue-50 border-blue-300 text-blue-800 font-bold'
                                : 'bg-slate-50/70 border-slate-200/80 text-slate-700 hover:bg-slate-100'
                            } ${opt.id === 'custom' ? 'col-span-2' : ''}`}
                          >
                            <span className="truncate">{opt.label}</span>
                            {active && <Check className="w-3.5 h-3.5 text-blue-600 shrink-0" />}
                          </button>
                        );
                      })}
                    </div>

                    {leadDateRange === 'custom' && (
                      <div className="pt-2 border-t border-slate-100 space-y-2">
                        <div className="grid grid-cols-2 gap-2">
                          <div>
                            <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">
                              From
                            </label>
                            <input
                              type="date"
                              value={leadCustomFrom}
                              onChange={(e) => setLeadCustomFrom(e.target.value)}
                              className="w-full h-9 rounded-xl border border-slate-200 px-2 text-[11px] font-bold text-slate-900 outline-none focus:border-blue-500"
                            />
                          </div>
                          <div>
                            <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">
                              To
                            </label>
                            <input
                              type="date"
                              value={leadCustomTo}
                              onChange={(e) => setLeadCustomTo(e.target.value)}
                              className="w-full h-9 rounded-xl border border-slate-200 px-2 text-[11px] font-bold text-slate-900 outline-none focus:border-blue-500"
                            />
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => setIsDateMenuOpen(false)}
                          className="w-full h-8 rounded-xl bg-[#0B1B3D] hover:bg-[#163168] text-white text-xs font-bold cursor-pointer"
                        >
                          Apply Date Range
                        </button>
                      </div>
                    )}

                    <div className="pt-1.5 border-t border-slate-100 flex items-center justify-between text-[11px] px-1">
                      <span className="text-slate-500 font-medium">
                        {BUCKETS.find((b) => b.key === activeBucket)?.label}:
                      </span>
                      <span className="font-extrabold text-blue-700 tabular-nums">
                        {bucketCounts[activeBucket] ?? 0} leads
                      </span>
                    </div>
                  </div>
                )}
              </div>

            {showAgentFilter && (
              <div className="relative" ref={agentMenuRef}>
                <button
                  type="button"
                  onClick={() => {
                    setIsDateMenuOpen(false);
                    setIsAgentMenuOpen((o) => !o);
                  }}
                  className={`w-full sm:w-auto h-9 flex items-center justify-between gap-2 px-3 rounded-xl text-xs font-bold border transition-all cursor-pointer ${
                      agentFilter !== 'all'
                        ? 'bg-blue-50 border-blue-300 text-blue-800 ring-1 ring-blue-300/60'
                        : 'bg-white/95 hover:bg-white border-white/20 text-slate-700 shadow-2xs'
                  }`}
                >
                  <span className="flex items-center gap-1.5 min-w-0">
                    <Users className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                    <span className="truncate max-w-[130px]">
                      {agentFilter === 'all'
                        ? 'All Agents'
                        : agentFilter === '__unassigned__'
                        ? 'Unassigned'
                        : agentFilter}
                    </span>
                  </span>
                  <span className="flex items-center gap-1 shrink-0">
                    {agentFilter !== 'all' && (
                      <span
                        role="button"
                        tabIndex={0}
                        title="Reset agent filter"
                        onClick={(e) => {
                          e.stopPropagation();
                          setAgentFilter('all');
                          setIsAgentMenuOpen(false);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            e.stopPropagation();
                            setAgentFilter('all');
                            setIsAgentMenuOpen(false);
                          }
                        }}
                        className="p-0.5 rounded-full hover:bg-blue-200/70 text-blue-700"
                      >
                        <X className="w-3 h-3" />
                      </span>
                    )}
                    <ChevronDown
                      className={`w-3.5 h-3.5 text-slate-400 transition-transform ${
                        isAgentMenuOpen ? 'rotate-180' : ''
                      }`}
                    />
                  </span>
                </button>

                {isAgentMenuOpen && (
                  <div className="absolute right-0 mt-1.5 w-[min(calc(100vw-2.5rem),17rem)] bg-white rounded-2xl border border-slate-200 shadow-2xl p-1.5 z-50 max-h-72 overflow-y-auto">
                    <div className="px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                      Filter by Staff Name
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setAgentFilter('all');
                        setIsAgentMenuOpen(false);
                      }}
                      className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl text-xs font-semibold transition-colors cursor-pointer ${
                        agentFilter === 'all'
                          ? 'bg-blue-50 text-blue-700 font-bold'
                          : 'text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <span className="truncate">All Agents</span>
                      <span className="flex items-center gap-1.5 shrink-0">
                        <span className="text-[10px] font-bold text-slate-400 tabular-nums">
                          {activeBucketCountsByAgent.unassignedCount +
                            Array.from(activeBucketCountsByAgent.map.values()).reduce((s, n) => s + n, 0)}
                        </span>
                        {agentFilter === 'all' && <Check className="w-3.5 h-3.5 text-blue-600" />}
                      </span>
                    </button>

                    {agentOptions.map((name) => {
                      const active = agentFilter.toLowerCase() === name.toLowerCase();
                      const countInBucket = activeBucketCountsByAgent.map.get(name.toLowerCase()) || 0;
                      return (
                        <button
                          key={name}
                          type="button"
                          onClick={() => {
                            setAgentFilter(name);
                            setIsAgentMenuOpen(false);
                          }}
                          className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl text-xs font-semibold transition-colors cursor-pointer ${
                            active
                              ? 'bg-blue-50 text-blue-700 font-bold'
                              : 'text-slate-700 hover:bg-slate-50'
                          }`}
                        >
                          <span className="truncate">{name}</span>
                          <span className="flex items-center gap-1.5 shrink-0">
                            <span className="text-[10px] font-bold text-slate-400 tabular-nums">
                              {countInBucket}
                            </span>
                            {active && <Check className="w-3.5 h-3.5 text-blue-600 shrink-0" />}
                          </span>
                        </button>
                      );
                    })}

                    {hasUnassignedLeads && (
                      <button
                        type="button"
                        onClick={() => {
                          setAgentFilter('__unassigned__');
                          setIsAgentMenuOpen(false);
                        }}
                        className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl text-xs font-semibold transition-colors cursor-pointer ${
                          agentFilter === '__unassigned__'
                            ? 'bg-blue-50 text-blue-700 font-bold'
                            : 'text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        <span className="truncate">Unassigned</span>
                        <span className="flex items-center gap-1.5 shrink-0">
                          <span className="text-[10px] font-bold text-slate-400 tabular-nums">
                            {activeBucketCountsByAgent.unassignedCount}
                          </span>
                          {agentFilter === '__unassigned__' && (
                            <Check className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                          )}
                        </span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}
            </div>

            <div className={`grid gap-2 shrink-0 ${canBulkUpload ? 'grid-cols-2 sm:flex sm:items-center' : 'grid-cols-1 sm:flex sm:items-center'}`}>
              {canBulkUpload && (
                <button
                  type="button"
                  onClick={() => setShowBulkModal(true)}
                  title="Bulk upload leads from Google Sheets or CSV"
                  className="h-9 flex items-center justify-center gap-1.5 bg-white/15 hover:bg-white/25 text-white border border-white/20 text-xs font-bold px-3 rounded-xl cursor-pointer transition-all whitespace-nowrap"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-300 shrink-0" />
                  <span>Bulk Upload</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setShowAddModal(true)}
                className="h-9 flex items-center justify-center gap-1.5 bg-blue-500 hover:bg-blue-400 text-white text-xs font-bold px-3 rounded-xl shadow-sm cursor-pointer transition-all whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5 shrink-0" />
                <span>Add Lead</span>
              </button>
            </div>
          </div>
        </div>

        {/* ── Bucket Tabs (Unified 1-Row Strip) ── */}
        <div className="relative bg-white lg:bg-transparent rounded-2xl lg:rounded-none border border-slate-200/90 lg:border-0 p-1.5 lg:p-0 shadow-2xs lg:shadow-none overflow-hidden">
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pr-6 lg:pr-0">
            {visibleBuckets.map((b) => {
              const isActive = activeBucket === b.key;
              return (
                <button
                  key={b.key}
                  ref={(el) => {
                    bucketTabRefs.current[b.key] = el;
                  }}
                  onClick={() => setActiveBucket(b.key)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap shrink-0 transition-all cursor-pointer ${
                    isActive ? b.activeClass : b.inactiveClass
                  }`}
                >
                  {!isActive && (
                    <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${b.dotClass}`} />
                  )}
                  <span>{b.label}</span>
                  <span
                    className={`inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded-full text-[10px] tabular-nums leading-none transition-all ${
                      isActive ? b.activeBadge : b.inactiveBadge
                    }`}
                  >
                    {bucketCounts[b.key] ?? 0}
                  </span>
                </button>
              );
            })}
          </div>
          <div className="pointer-events-none lg:hidden absolute right-0 top-0 bottom-0 w-7 bg-gradient-to-l from-white to-transparent" />
        </div>
      </div>

      {/* ── 7-Day Calendar Bar (Only inside Follow-ups bucket) ── */}
      {activeBucket === 'followup' && (
        <div className="bg-[#0B1B3D] text-white rounded-2xl p-3 sm:p-3.5 shadow-sm border border-blue-900/40 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Calendar className="w-4 h-4 text-blue-300 shrink-0" />
              <span className="text-xs font-bold truncate">
                {sevenDays[0]?.monthYear}
              </span>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => setFollowUpDateFilter('all')}
                className={`px-2.5 py-1 rounded-lg text-[10px] font-bold transition-all cursor-pointer ${followUpDateFilter === 'all'
                    ? 'bg-blue-500 text-white shadow-xs'
                    : 'bg-white/10 text-blue-100 hover:bg-white/20'
                  }`}
              >
                All ({bucketCounts.followup ?? 0})
              </button>
              {calendarOffsetDays !== 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setCalendarOffsetDays(0);
                    setFollowUpDateFilter(todayIstIso);
                  }}
                  className="px-2 py-1 rounded-lg text-[10px] font-bold bg-white/10 text-blue-100 hover:bg-white/20 cursor-pointer"
                >
                  Today
                </button>
              )}
              <button
                type="button"
                onClick={() => setCalendarOffsetDays((d) => d - 7)}
                className="p-1 rounded-lg bg-white/10 hover:bg-white/20 text-blue-100 cursor-pointer"
                aria-label="Previous 7 days"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setCalendarOffsetDays((d) => d + 7)}
                className="p-1 rounded-lg bg-white/10 hover:bg-white/20 text-blue-100 cursor-pointer"
                aria-label="Next 7 days"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <div className="grid grid-cols-7 gap-1.5">
            {sevenDays.map((day) => {
              const count = followUpCountByDate[day.iso] || 0;
              const isSelected = followUpDateFilter === day.iso;
              return (
                <button
                  key={day.iso}
                  type="button"
                  onClick={() =>
                    setFollowUpDateFilter((prev) => (prev === day.iso ? 'all' : day.iso))
                  }
                  className={`flex flex-col items-center justify-center py-2 px-1 rounded-xl transition-all cursor-pointer relative ${isSelected
                      ? 'bg-blue-500 text-white ring-2 ring-blue-300 shadow-md'
                      : day.isToday
                        ? 'bg-white/15 text-white border border-blue-400/50 hover:bg-white/20'
                        : 'bg-white/5 text-blue-100 hover:bg-white/15'
                    }`}
                >
                  <span
                    className={`text-[9px] font-bold tracking-wider ${isSelected ? 'text-blue-100' : 'text-blue-300'
                      }`}
                  >
                    {day.weekday}
                  </span>
                  <span className="text-sm font-extrabold tabular-nums leading-tight mt-0.5">
                    {day.dayNum}
                  </span>
                  <span
                    className={`mt-1 min-w-[16px] h-3.5 px-1 rounded-full text-[9px] font-extrabold leading-none flex items-center justify-center tabular-nums ${count > 0
                        ? isSelected
                          ? 'bg-white text-blue-700'
                          : 'bg-amber-400 text-slate-900'
                        : 'opacity-0'
                      }`}
                  >
                    {count}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* ── Lead Cards ── */}
      {filteredLeads.length === 0 ? (
        <div className="bg-white rounded-2xl border border-slate-200/90 shadow-sm p-8 text-center space-y-3">
          <p className="text-slate-500 text-sm">
            {leadDateRange !== 'all_time'
              ? `No ${BUCKETS.find((b) => b.key === activeBucket)?.label || 'leads'} found for "${dateFilterLabel}".`
              : activeBucket === 'followup' && followUpDateFilter !== 'all'
                ? `No follow-ups scheduled for ${followUpDateFilter}.`
                : activeBucket === 'fresh' && leads.length === 0
                  ? 'No leads assigned by Admin yet. You can add a lead manually or check back once Admin uploads leads.'
                  : BUCKETS.find((b) => b.key === activeBucket)?.emptyMsg}
          </p>
          {leadDateRange !== 'all_time' && (
            <button
              type="button"
              onClick={() => setLeadDateRange('all_time')}
              className="inline-flex items-center gap-1.5 bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold px-4 py-2 rounded-xl cursor-pointer"
            >
              Show All Dates (All Time)
            </button>
          )}
          {activeBucket === 'followup' && followUpDateFilter !== 'all' && (
            <button
              type="button"
              onClick={() => setFollowUpDateFilter('all')}
              className="inline-flex items-center gap-1.5 bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold px-4 py-2 rounded-xl cursor-pointer"
            >
              Show All Follow-ups
            </button>
          )}
          {activeBucket === 'fresh' && (
            <button
              onClick={() => setShowAddModal(true)}
              className="inline-flex items-center gap-1.5 bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold px-4 py-2 rounded-xl cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Lead Manually
            </button>
          )}
        </div>
      ) : (
        <>
          {/* Mobile & Tablet Lead Cards (Unchanged) */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 lg:hidden">
            {visibleLeads.map((lead) => {
              const leadPhoneKey = normalizePhone10(lead.phone);
              const leadCalls = leadPhoneKey ? callsByPhone10.get(leadPhoneKey) || [] : [];
              const leadInvoice = getLeadInvoiceRequest(lead, invoiceRequests);
              const leadVisit = siteVisits.find((v) => v.leadId === lead.id && v.status !== 'cancelled');
              return (
                <LeadCard
                  key={lead.id}
                  lead={lead}
                  leadCalls={leadCalls}
                  leadInvoice={leadInvoice}
                  leadVisit={leadVisit}
                  teamUsers={assignableTeamUsers}
                  onReassignLead={onReassignLead}
                  onDispositionChange={onDispositionChange}
                  onTrustScoreChange={onTrustScoreChange}
                  onSavePaymentProof={onSavePaymentProof}
                  onOpenInvoiceModal={onRequestInvoice ? openInvoiceModal : undefined}
                  onOpenAssignVisit={onOpenAssignVisit}
                  onOpenUpdateVisit={onOpenUpdateVisit}
                  onOpenScheduleFollowUp={onRescheduleFollowUp ? openFollowUpModal : undefined}
                  canReassignVisit={Boolean(
                    currentUser &&
                    leadVisit &&
                    (hasManagerPermission(currentUser, 'manageTeamVisits') ||
                      leadVisit.assignedById === currentUser.id)
                  )}
                  isSuperAdmin={isSuperAdminUser(currentUser)}
                  onCallLead={onCallLead}
                  onViewHistory={onViewHistory}
                  onMatchProperties={onMatchProperties}
                />
              );
            })}
          </div>

          {/* Desktop CRM Leads Table (lg+ only) */}
          <div className="hidden lg:block bg-white rounded-2xl border border-slate-200/90 shadow-2xs overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50/90 border-b border-slate-200/80 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    {activeBucket === 'closed' ? (
                      <>
                        <th className="py-3 px-4 whitespace-nowrap">Subscribed Client</th>
                        <th className="py-3 px-3 whitespace-nowrap">Source &amp; Plan</th>
                        <th className="py-3 px-3 whitespace-nowrap">Stage &amp; Verified Trust</th>
                        <th className="py-3 px-3 whitespace-nowrap">Payment Screenshot &amp; Ref No.</th>
                        <th className="py-3 px-3 whitespace-nowrap">Accounts Invoice</th>
                        <th className="py-3 px-4 whitespace-nowrap text-right">Actions</th>
                      </>
                    ) : (
                      <>
                        <th className="py-3 px-4 whitespace-nowrap">Lead &amp; Contact</th>
                        <th className="py-3 px-3 whitespace-nowrap">Source &amp; Owner</th>
                        <th className="py-3 px-3 whitespace-nowrap">Stay &amp; Income</th>
                        <th className="py-3 px-3 whitespace-nowrap">Stage &amp; Trust Score</th>
                        <th className="py-3 px-3 whitespace-nowrap">Calls &amp; Follow-up</th>
                        <th className="py-3 px-4 whitespace-nowrap text-right">Actions</th>
                      </>
                    )}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {visibleLeads.map((lead) => {
                    const leadPhoneKey = normalizePhone10(lead.phone);
                    const leadCalls = leadPhoneKey ? callsByPhone10.get(leadPhoneKey) || [] : [];
                    const totalCallCount = Math.max(leadCalls.length, lead.totalCallsCount ?? 0);
                    const sortedCallsDesc = [...leadCalls].sort(
                      (a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()
                    );
                    const latestRecordedCall = sortedCallsDesc.find(
                      (c) => c.hasRecording && c.recordingUrl
                    );
                    const hasAnyRecording = Boolean(
                      latestRecordedCall?.recordingUrl || lead.hasRecording
                    );
                    const rawEffectiveTrustScore =
                      sortedCallsDesc.find(
                        (c) => c.trustScore !== undefined && c.trustScore !== null
                      )?.trustScore ?? lead.trustScore;
                    const isPaidLead = lead.disposition === 'closed_won';
                    const effectiveTrustScore =
                      isPaidLead && (!rawEffectiveTrustScore || rawEffectiveTrustScore === 0)
                        ? 100
                        : rawEffectiveTrustScore;
                    const leadInvoice = getLeadInvoiceRequest(lead, invoiceRequests);
                    const leadVisit = siteVisits.find(
                      (v) => v.leadId === lead.id && v.status !== 'cancelled'
                    );
                    const disp = lead.disposition ? RUNO_DISPOSITIONS[lead.disposition] : null;
                    const isAudioOpen = expandedAudioLeadId === lead.id;
                    const latestCallNote = sortedCallsDesc.find((c) => Boolean(c.note?.trim()))?.note?.trim();
                    const trustOptions = Array.from(
                      new Set(
                        effectiveTrustScore !== undefined && effectiveTrustScore !== null
                          ? [0, 20, 40, 60, 80, 100, effectiveTrustScore]
                          : [0, 20, 40, 60, 80, 100]
                      )
                    ).sort((a, b) => a - b);

                    const activeFollowUpDate =
                      lead.nextFollowUp?.date && lead.nextFollowUp.date >= '2026-11-01'
                        ? lead.nextFollowUp.date
                        : undefined;

                    return (
                      <React.Fragment key={`desk-lead-${lead.id}`}>
                        <tr className="hover:bg-slate-50/70 transition-colors">
                          {/* Column 1: Lead / Client Contact */}
                          <td className="py-3.5 px-4 align-middle">
                            <button
                              type="button"
                              onClick={() => onViewHistory?.({ name: lead.name, phone: lead.phone })}
                              className="text-left group cursor-pointer block w-full min-w-0"
                              title="View full Customer History"
                            >
                              <div className="flex items-center gap-1.5 min-w-0">
                                <span className="font-bold text-slate-900 group-hover:text-blue-600 text-sm truncate transition-colors">
                                  {lead.name}
                                </span>
                                {lead.disposition === 'interested_hot' && (
                                  <Star className="w-3.5 h-3.5 text-amber-500 fill-amber-400 shrink-0" />
                                )}
                              </div>
                              <div className="font-mono text-slate-600 font-semibold mt-0.5 whitespace-nowrap">
                                {lead.phone}
                              </div>
                              {lead.email && (
                                <div className="text-[11px] text-slate-400 truncate max-w-[195px] mt-0.5">
                                  {lead.email}
                                </div>
                              )}
                            </button>
                          </td>

                          {/* Column 2: Source & Owner (or Plan & Owner on Paid Tab) */}
                          <td className="py-3.5 px-3 align-middle">
                            <div className="flex flex-col items-start gap-1">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                {sourceBadge(lead.source)}
                                {activeBucket === 'closed' && (
                                  <span className="text-[10px] font-bold text-blue-700 bg-blue-50 border border-blue-200 px-1.5 py-0.5 rounded">
                                    {totalCallCount} {totalCallCount === 1 ? 'call' : 'calls'}
                                  </span>
                                )}
                              </div>
                              {onReassignLead &&
                              (assignableTeamUsers.length > 1 ||
                                (assignableTeamUsers.length === 1 &&
                                  assignableTeamUsers[0].name.trim().toLowerCase() !==
                                    (lead.assignedAgent || '').trim().toLowerCase())) ? (
                                <div className="inline-flex items-center gap-1.5 text-[11px] text-slate-500 font-medium">
                                  <span>Owner:</span>
                                  <LeadOwnerSelect
                                    value={lead.assignedAgent || ''}
                                    leadName={lead.name}
                                    teamUsers={assignableTeamUsers}
                                    onSelect={(newAgentName) => onReassignLead(lead.id, newAgentName)}
                                    variant="light"
                                  />
                                </div>
                              ) : (
                                <span className="text-[11px] text-slate-500 font-medium truncate max-w-full">
                                  Owner: <strong className="text-slate-700">{lead.assignedAgent || 'Unassigned'}</strong>
                                </span>
                              )}
                              {activeBucket === 'closed' && (lead.propertyInterest || lead.budget) && (
                                <div className="text-[10px] text-slate-600 leading-snug space-y-0.5">
                                  {lead.propertyInterest && <div>{lead.propertyInterest}</div>}
                                  {lead.budget && (
                                    <div className="font-bold text-slate-800">{lead.budget}</div>
                                  )}
                                </div>
                              )}
                            </div>
                          </td>

                          {/* Column 3: Stay & Income (Standard) OR Stage & Verification (Paid Tab) */}
                          {activeBucket === 'closed' ? (
                            <td className="py-3.5 px-3 align-middle">
                              <div className="space-y-1.5 w-fit">
                                <div className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-1 rounded-lg bg-emerald-50 text-emerald-800 border border-emerald-200">
                                  <CheckCircle2 className="w-3 h-3 text-emerald-600 shrink-0" />
                                  <span className="truncate">Deal Paid / Closed</span>
                                </div>
                                <div className="flex items-center justify-between gap-2 bg-emerald-50/70 border border-emerald-200/80 rounded-lg px-2 py-1">
                                  <TrustScoreBar score={effectiveTrustScore} compact showUnmarked />
                                  <span className="inline-flex items-center gap-0.5 text-[10px] font-extrabold text-emerald-700 shrink-0">
                                    <CheckCircle2 className="w-2.5 h-2.5" />
                                    Paid
                                  </span>
                                </div>
                              </div>
                            </td>
                          ) : (
                            <td className="py-3.5 px-3 align-middle max-w-[190px]">
                              {lead.propertyInterest || lead.budget ? (
                                <div className="space-y-0.5 min-w-0">
                                  {lead.propertyInterest && (
                                    <div className="text-slate-700 font-medium truncate">
                                      {lead.propertyInterest}
                                    </div>
                                  )}
                                  {lead.budget && (
                                    <div className="text-[11px] font-bold text-slate-900 truncate">
                                      {lead.budget}
                                    </div>
                                  )}
                                </div>
                              ) : latestCallNote ? (
                                <span
                                  className="text-[11px] text-slate-600 italic line-clamp-2"
                                  title={latestCallNote}
                                >
                                  &ldquo;{latestCallNote}&rdquo;
                                </span>
                              ) : (
                                <span className="text-[11px] text-slate-400 italic">Not captured</span>
                              )}
                            </td>
                          )}

                          {/* Column 4: Payment Screenshot & Ref No. (Paid Tab) OR Stage & Trust (Standard Tab) */}
                          {activeBucket === 'closed' ? (
                            <td className="py-3.5 px-3 align-middle">
                              <PaymentProofControl
                                lead={lead}
                                compact
                                onSavePaymentProof={onSavePaymentProof}
                              />
                            </td>
                          ) : (
                            <td className="py-3.5 px-3 align-middle">
                              <div className="space-y-1.5 w-fit">
                                <CustomSelect
                                  value={lead.disposition ?? ''}
                                  placeholder="Select Stage…"
                                  menuTitle="Pipeline Stage"
                                  menuWidthClass="w-48"
                                  buttonClassName={`max-w-[185px] inline-flex items-center gap-1.5 text-[10px] font-bold px-2.5 py-1 rounded-lg border outline-none cursor-pointer transition-colors ${
                                    disp ? disp.badge : 'bg-slate-50 text-slate-700 border-slate-200'
                                  }`}
                                  onChange={(val) => {
                                    const nextDisp = val as RunoDisposition;
                                    onDispositionChange(lead.id, nextDisp);
                                    if (nextDisp === 'site_visit_scheduled' && onOpenAssignVisit) {
                                      onOpenAssignVisit(lead, leadVisit);
                                    } else if (nextDisp === 'follow_up' && onRescheduleFollowUp) {
                                      openFollowUpModal(lead);
                                    }
                                  }}
                                  options={(Object.keys(RUNO_DISPOSITIONS) as RunoDisposition[]).map((d) => ({
                                    value: d,
                                    label: RUNO_DISPOSITIONS[d].label,
                                  }))}
                                />
                                <div className="flex items-center justify-between gap-2 bg-slate-50/90 border border-slate-200/70 rounded-lg px-2 py-1 whitespace-nowrap">
                                  <TrustScoreBar
                                    score={effectiveTrustScore}
                                    compact
                                    showUnmarked
                                    hideValue={Boolean(!isPaidLead && onTrustScoreChange)}
                                  />
                                  {isPaidLead ? (
                                    <span className="inline-flex items-center gap-0.5 text-[10px] font-bold text-emerald-700 shrink-0">
                                      <CheckCircle2 className="w-2.5 h-2.5" />
                                      Paid
                                    </span>
                                  ) : (
                                    onTrustScoreChange && (
                                      <CustomSelect
                                        value={
                                          effectiveTrustScore !== undefined && effectiveTrustScore !== null
                                            ? String(effectiveTrustScore)
                                            : ''
                                        }
                                        placeholder="Rate…"
                                        menuTitle="Trust Score"
                                        ariaLabel={`Set trust score for ${lead.name}`}
                                        menuAlign="right"
                                        menuWidthClass="w-32"
                                        buttonClassName="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-md border border-slate-200 bg-white text-slate-600 hover:border-slate-300 cursor-pointer outline-none shrink-0 transition-colors"
                                        onChange={(val) => onTrustScoreChange(lead.id, Number(val))}
                                        options={trustOptions.map((v) => ({
                                          value: String(v),
                                          label: `${v}%`,
                                        }))}
                                      />
                                    )
                                  )}
                                </div>
                              </div>
                            </td>
                          )}

                          {/* Column 5: Accounts Invoice (Paid Tab) OR Calls & Follow-up (Standard Tab) */}
                          {activeBucket === 'closed' ? (
                            <td className="py-3.5 px-3 align-middle whitespace-nowrap">
                              <div className="flex flex-col items-start gap-1.5">
                                {!leadInvoice ? (
                                  onRequestInvoice ? (
                                    <button
                                      type="button"
                                      onClick={() => openInvoiceModal(lead)}
                                      className="inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-1.5 rounded-xl bg-[#0B1B3D] hover:bg-[#163168] text-white shadow-2xs transition-colors cursor-pointer"
                                    >
                                      <FileText className="w-3 h-3 text-emerald-400 shrink-0" />
                                      <span>Request Invoice</span>
                                    </button>
                                  ) : (
                                    <span className="text-[11px] text-slate-400">—</span>
                                  )
                                ) : leadInvoice.status === 'pending' ? (
                                  <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2.5 py-1 rounded-lg bg-amber-50 text-amber-800 border border-amber-200">
                                    <Clock className="w-3 h-3 shrink-0" />
                                    Requested (Accounts)
                                  </span>
                                ) : leadInvoice.status === 'uploaded' ? (
                                  <div className="flex flex-col items-start gap-1">
                                    <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-lg bg-blue-50 text-blue-700 border border-blue-200">
                                      Invoice Uploaded
                                    </span>
                                    {leadInvoice.invoiceUrl && (
                                      <a
                                        href={leadInvoice.invoiceUrl}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-lg bg-blue-600 text-white hover:bg-blue-500"
                                      >
                                        <ExternalLink className="w-2.5 h-2.5" />
                                        View Invoice
                                      </a>
                                    )}
                                  </div>
                                ) : (
                                  <div className="flex flex-col items-start gap-1">
                                    <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200">
                                      <CheckCircle2 className="w-3 h-3 shrink-0" />
                                      Invoice Sent ✓
                                    </span>
                                    {leadInvoice.invoiceUrl && (
                                      <a
                                        href={leadInvoice.invoiceUrl}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-lg bg-emerald-600 text-white hover:bg-emerald-500"
                                      >
                                        <ExternalLink className="w-2.5 h-2.5" />
                                        View PDF
                                      </a>
                                    )}
                                  </div>
                                )}
                              </div>
                            </td>
                          ) : (
                            <td className="py-3.5 px-3 align-middle whitespace-nowrap">
                              <div className="flex flex-col items-start gap-1">
                                <button
                                  type="button"
                                  onClick={() => onViewHistory?.({ name: lead.name, phone: lead.phone })}
                                  className="inline-flex items-center gap-1 text-[11px] font-bold text-blue-700 bg-blue-50 border border-blue-200 px-2 py-0.5 rounded-lg hover:bg-blue-100 cursor-pointer"
                                >
                                  {totalCallCount} {totalCallCount === 1 ? 'call' : 'calls'}
                                  {lead.lastCallTimestamp && (
                                    <span className="text-blue-500 font-normal">
                                      ·{' '}
                                      {new Date(lead.lastCallTimestamp).toLocaleDateString('en-IN', {
                                        day: '2-digit',
                                        month: 'short',
                                      })}
                                    </span>
                                  )}
                                </button>
                                {leadVisit && (() => {
                                  const visitMapHref = buildVisitMapHref(
                                    leadVisit.locationUrl,
                                    leadVisit.locationAddress
                                  );
                                  return (
                                    <div className="flex flex-col items-start gap-1 mt-0.5">
                                      <div className="inline-flex items-center gap-1.5 text-[10px] font-bold px-2 py-0.5 rounded-lg bg-violet-50 text-violet-800 border border-violet-200">
                                        <UserCheck className="w-3 h-3 text-violet-600 shrink-0" />
                                        <span>
                                          {leadVisit.assignedToName} · {leadVisit.visitDate}
                                        </span>
                                      </div>
                                      {visitMapHref && (
                                        <a
                                          href={visitMapHref}
                                          target="_blank"
                                          rel="noopener noreferrer"
                                          className="inline-flex items-center gap-1 text-[10px] font-bold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 px-2 py-0.5 rounded-lg"
                                        >
                                          <Navigation className="w-2.5 h-2.5" />
                                          {leadVisit.locationAddress
                                            ? `Map: ${leadVisit.locationAddress.slice(0, 24)}${leadVisit.locationAddress.length > 24 ? '…' : ''}`
                                            : 'Open Map'}
                                        </a>
                                      )}
                                    </div>
                                  );
                                })()}
                                {activeBucket === 'site_visit' && (
                                  <div className="flex items-center gap-1 mt-1">
                                    {leadVisit &&
                                      (leadVisit.status === 'scheduled' ||
                                        leadVisit.status === 'rescheduled') &&
                                      onOpenUpdateVisit ? (
                                      <button
                                        type="button"
                                        onClick={() => onOpenUpdateVisit(leadVisit)}
                                        className="px-2 py-0.5 rounded-lg bg-violet-600 hover:bg-violet-500 text-white text-[10px] font-bold cursor-pointer"
                                      >
                                        Update Visit Done
                                      </button>
                                    ) : null}
                                    {onOpenAssignVisit && (
                                      <button
                                        type="button"
                                        onClick={() => onOpenAssignVisit(lead, leadVisit)}
                                        className="px-2 py-0.5 rounded-lg bg-white hover:bg-violet-50 border border-violet-200 text-violet-700 text-[10px] font-bold cursor-pointer"
                                      >
                                        {leadVisit ? 'Reassign' : 'Assign Visit'}
                                      </button>
                                    )}
                                  </div>
                                )}
                                {!leadVisit && activeFollowUpDate && lead.nextFollowUp && (
                                  <button
                                    type="button"
                                    onClick={() => onRescheduleFollowUp && openFollowUpModal(lead)}
                                    className="inline-flex items-center gap-1 text-[11px] text-blue-700 bg-blue-50/80 hover:bg-blue-100 border border-blue-200/80 px-2 py-0.5 rounded-lg font-semibold cursor-pointer transition-colors"
                                    title="Edit follow-up date & time"
                                  >
                                    <Calendar className="w-3 h-3 text-blue-500 shrink-0" />
                                    {(() => {
                                      const dt = new Date(`${activeFollowUpDate}T00:00:00`);
                                      const dateText = Number.isNaN(dt.getTime())
                                        ? activeFollowUpDate
                                        : dt.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });
                                      return `${dateText} · ${formatTimeDisplay(lead.nextFollowUp.time)}`;
                                    })()}
                                  </button>
                                )}
                                {!leadVisit &&
                                  !lead.nextFollowUp &&
                                  lead.disposition !== 'closed_won' &&
                                  lead.disposition !== 'not_interested' &&
                                  lead.disposition !== 'budget_mismatch' &&
                                  onRescheduleFollowUp && (
                                    <button
                                      type="button"
                                      onClick={() => openFollowUpModal(lead)}
                                      className="inline-flex items-center gap-1 text-[10px] font-bold text-slate-600 hover:text-blue-700 bg-slate-50 hover:bg-blue-50 border border-dashed border-slate-300 hover:border-blue-300 px-2 py-0.5 rounded-lg cursor-pointer transition-colors"
                                    >
                                      <Calendar className="w-3 h-3" />
                                      + Set Follow-up
                                    </button>
                                  )}
                              </div>
                            </td>
                          )}

                          {/* Actions */}
                          <td className="py-3.5 px-4 align-middle whitespace-nowrap">
                            <div className="flex items-center justify-end gap-1.5 shrink-0">
                              <button
                                type="button"
                                onClick={() => {
                                  if (onCallLead) {
                                    onCallLead({ name: lead.name, phone: lead.phone });
                                  } else {
                                    window.location.href = `tel:${lead.phone.replace(/[^\d+]/g, '')}`;
                                  }
                                }}
                                className="inline-flex items-center gap-1 bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 text-[11px] font-bold px-3 py-1.5 rounded-lg transition-colors cursor-pointer"
                              >
                                <Phone className="w-3 h-3" />
                                Call
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  const msg = encodeURIComponent(
                                    `Hi ${lead.name}, this is ${BRAND.crmLabel} team. Following up on your ${INDUSTRY_UI.inquiryNoun}.`
                                  );
                                  window.open(
                                    `https://wa.me/${lead.phone.replace(/\D/g, '')}?text=${msg}`,
                                    '_blank'
                                  );
                                }}
                                className="inline-flex items-center justify-center bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 p-1.5 rounded-lg transition-colors cursor-pointer"
                                title="WhatsApp"
                              >
                                <MessageCircle className="w-3.5 h-3.5" />
                              </button>
                              {onMatchProperties && (
                                <button
                                  type="button"
                                  onClick={() => onMatchProperties(lead)}
                                  className="inline-flex items-center justify-center bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 p-1.5 rounded-lg transition-colors cursor-pointer"
                                  title="Match Saved Properties"
                                >
                                  <Building2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                              {onViewHistory && (
                                <button
                                  type="button"
                                  onClick={() => onViewHistory({ name: lead.name, phone: lead.phone })}
                                  className="inline-flex items-center justify-center bg-slate-100 hover:bg-slate-200 text-slate-700 p-1.5 rounded-lg border border-slate-200 transition-colors cursor-pointer"
                                  title="View Full Call History"
                                >
                                  <History className="w-3.5 h-3.5" />
                                </button>
                              )}
                              {hasAnyRecording && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setExpandedAudioLeadId(isAudioOpen ? null : lead.id)
                                  }
                                  className={`inline-flex items-center justify-center p-1.5 rounded-lg border transition-colors cursor-pointer ${isAudioOpen
                                    ? 'bg-blue-600 text-white border-blue-600'
                                    : 'bg-blue-50 text-blue-600 border-blue-200 hover:bg-blue-100'
                                    }`}
                                  title="Play Latest Recording"
                                >
                                  <Mic className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                        {isAudioOpen && hasAnyRecording && (
                          <tr className="bg-blue-50/40">
                            <td colSpan={6} className="px-4 py-2.5">
                              <CallAudioPlayer
                                callId={latestRecordedCall?.id}
                                aiAnalysis={latestRecordedCall?.aiAnalysis}
                                canAnalyzeAi={isSuperAdminUser(currentUser)}
                                recordingUrl={latestRecordedCall?.recordingUrl}
                                fileName={`REC_${lead.name.replace(/\s/g, '_')}.mp3`}
                                durationSeconds={latestRecordedCall?.durationSeconds ?? 0}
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

          {visibleCount < filteredLeads.length && (
            <div className="flex justify-center pt-1">
              <button
                type="button"
                onClick={() => setVisibleCount((prev) => prev + 50)}
                className="px-4 py-2.5 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 text-xs font-extrabold text-slate-700 shadow-2xs cursor-pointer"
              >
                Show 50 More Leads ({filteredLeads.length - visibleCount} remaining)
              </button>
            </div>
          )}
        </>
      )}

      {/* ── Add Lead Modal ── */}
      {showAddModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4">
          <div className="bg-white rounded-3xl w-full max-w-sm lg:max-w-md shadow-2xl overflow-hidden max-h-[86vh] flex flex-col">
            {/* Navy Header */}
            <div className="bg-[#0B1B3D] px-5 py-4 text-white flex items-center justify-between shrink-0">
              <div>
                <h3 className="font-extrabold text-base leading-tight">Add New Lead</h3>
                <p className="text-blue-300 text-[11px] mt-0.5">
                  Assigns to your Fresh calling bucket
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                className="p-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-blue-100 transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Scrollable Body */}
            <div className="p-5 space-y-3.5 overflow-y-auto no-scrollbar">
              <div>
                <label className="text-[11px] font-bold text-slate-600 block mb-1">
                  Full Name *
                </label>
                <input
                  type="text"
                  placeholder="e.g. Rajesh Patel"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  className="w-full border border-slate-200 rounded-xl px-3 py-2.5 text-sm text-slate-900 bg-slate-50/50 outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-400"
                />
              </div>

              <div>
                <label className="text-[11px] font-bold text-slate-600 block mb-1">
                  Phone Number *
                </label>
                <input
                  type="tel"
                  placeholder="+91 98765 43210"
                  value={newPhone}
                  onChange={(e) => setNewPhone(e.target.value)}
                  className="w-full border border-slate-200 rounded-xl px-3 py-2.5 text-sm font-mono text-slate-900 bg-slate-50/50 outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-400"
                />
              </div>

              {/* Email ID (Optional with validation) */}
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-[11px] font-bold text-slate-600 block">
                    Email ID
                  </label>
                  <span className="text-[10px] text-slate-400 font-medium">(Optional)</span>
                </div>
                <input
                  type="email"
                  placeholder="e.g. rajesh@example.com"
                  value={newEmail}
                  onChange={(e) => {
                    setNewEmail(e.target.value);
                    if (emailError) validateEmail(e.target.value);
                  }}
                  onBlur={() => validateEmail(newEmail)}
                  className={`w-full border rounded-xl px-3 py-2.5 text-sm text-slate-900 bg-slate-50/50 outline-none transition-all ${emailError
                    ? 'border-rose-400 focus:ring-2 focus:ring-rose-400/20 bg-rose-50/30'
                    : 'border-slate-200 focus:ring-2 focus:ring-blue-500/30 focus:border-blue-400'
                    }`}
                />
                {emailError && (
                  <p className="text-rose-500 text-[11px] font-semibold mt-1 flex items-center gap-1">
                    <span>⚠</span> {emailError}
                  </p>
                )}
              </div>

              {/* Tappable Source Chips with Other manual entry */}
              <div>
                <label className="text-[11px] font-bold text-slate-600 block mb-1.5">
                  Lead Source
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {[
                    '99acres',
                    'MagicBricks',
                    'Housing.com',
                    'Meta / FB Ads',
                    'Google Ads',
                    'Justdial',
                    'Direct / Walk-in',
                    'Referral',
                    'Other',
                  ].map((src) => (
                    <button
                      key={src}
                      type="button"
                      onClick={() => setNewSource(src)}
                      className={`px-2.5 py-1.5 rounded-xl text-[11px] font-bold border transition-all cursor-pointer ${newSource === src
                        ? 'bg-[#0B1B3D] text-white border-[#0B1B3D] shadow-xs'
                        : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                        }`}
                    >
                      {src}
                    </button>
                  ))}
                </div>

                {/* If "Other" selected: manual text input */}
                {newSource === 'Other' && (
                  <div className="mt-2.5 pt-2.5 border-t border-slate-100 animate-in fade-in duration-150">
                    <label className="text-[11px] font-bold text-slate-700 block mb-1">
                      Enter Custom Lead Source *
                    </label>
                    <input
                      type="text"
                      placeholder="e.g. Newspaper, Exhibition, Cold Call, Pamphlet…"
                      value={customSource}
                      onChange={(e) => setCustomSource(e.target.value)}
                      className="w-full border border-blue-300 rounded-xl px-3 py-2 text-xs text-slate-900 bg-blue-50/30 outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
                      autoFocus
                    />
                  </div>
                )}
              </div>

              {/* Assign Owner (for Admin / permitted Manager) */}
              {assignableTeamUsers.length > 0 && (
                <div>
                  <label className="text-[11px] font-bold text-slate-600 block mb-1">
                    Assign To (Staff)
                  </label>
                  <CustomSelect
                    value={newOwner || assignableTeamUsers[0]?.name || currentUser?.name || ''}
                    onChange={setNewOwner}
                    menuTitle="Assign Lead To"
                    menuPlacement="top"
                    buttonClassName="w-full flex items-center justify-between gap-2 border border-slate-200 hover:border-blue-300 rounded-xl px-3 py-2.5 text-sm font-semibold text-slate-800 bg-slate-50/70 hover:bg-white outline-none cursor-pointer transition-all"
                    options={assignableTeamUsers.map((u) => ({
                      value: u.name,
                      label: u.name,
                      avatar: u.avatar || u.name.slice(0, 2),
                    }))}
                  />
                </div>
              )}

              <button
                type="button"
                onClick={handleAddLead}
                disabled={
                  !newName.trim() ||
                  !newPhone.trim() ||
                  Boolean(emailError) ||
                  (newSource === 'Other' && !customSource.trim())
                }
                className="w-full bg-blue-600 hover:bg-blue-500 disabled:bg-slate-300 text-white font-bold py-3 rounded-2xl text-sm shadow transition-all cursor-pointer mt-1"
              >
                Save Lead
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Schedule / Edit Follow-up Modal (directly from Leads table/card) ── */}
      {followUpModalLead && onRescheduleFollowUp && (() => {
        const { date: minTodayDate, time: nowIstTime } = getCurrentIstDateTimeStrings();
        const isFuInPast = isScheduleInPastIst(fuDate, fuTime || '11:00');
        const showToday5Pm = nowIstTime < '17:00';
        return (
        <div className="fixed inset-0 z-[75] bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl border border-slate-200 shadow-2xl w-full max-w-md p-5 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <span className="inline-flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wider text-blue-700">
                  <Calendar className="w-3.5 h-3.5" />
                  Set Follow-up Date &amp; Time
                </span>
                <h3 className="text-base font-extrabold text-slate-900 truncate mt-0.5">
                  {followUpModalLead.name}
                </h3>
                <p className="text-xs font-mono text-slate-500">{followUpModalLead.phone}</p>
              </div>
              <button
                type="button"
                onClick={() => setFollowUpModalLead(null)}
                className="p-1.5 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
                aria-label="Close follow-up scheduler"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => applyFuPreset('plus2h')}
                className="px-2.5 py-1.5 rounded-xl bg-blue-50 hover:bg-blue-100 border border-blue-200 text-[11px] font-bold text-blue-700 cursor-pointer"
              >
                In 2 Hours
              </button>
              {showToday5Pm && (
                <button
                  type="button"
                  onClick={() => applyFuPreset('today5pm')}
                  className="px-2.5 py-1.5 rounded-xl bg-blue-50 hover:bg-blue-100 border border-blue-200 text-[11px] font-bold text-blue-700 cursor-pointer"
                >
                  Today 5:00 PM
                </button>
              )}
              <button
                type="button"
                onClick={() => applyFuPreset('tomorrow11')}
                className="px-2.5 py-1.5 rounded-xl bg-blue-50 hover:bg-blue-100 border border-blue-200 text-[11px] font-bold text-blue-700 cursor-pointer"
              >
                Tomorrow 11 AM
              </button>
              <button
                type="button"
                onClick={() => applyFuPreset('plus3days')}
                className="px-2.5 py-1.5 rounded-xl bg-blue-50 hover:bg-blue-100 border border-blue-200 text-[11px] font-bold text-blue-700 cursor-pointer"
              >
                In 3 Days
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-bold text-slate-600 uppercase mb-1">
                  Date
                </label>
                <input
                  type="date"
                  min={minTodayDate}
                  value={fuDate}
                  onChange={(e) => setFuDate(e.target.value)}
                  className="w-full h-10 rounded-xl border border-slate-200 px-3 text-xs font-semibold text-slate-900 outline-none focus:border-blue-500"
                />
              </div>
              <div>
                <label className="flex items-center justify-between text-[11px] font-bold text-slate-600 uppercase mb-1">
                  <span>Time</span>
                  {fuTime && (
                    <span className={`text-[10px] font-extrabold ${isFuInPast ? 'text-rose-600' : 'text-blue-700'}`}>
                      {formatTimeDisplay(fuTime)}
                    </span>
                  )}
                </label>
                <input
                  type="time"
                  min={fuDate === minTodayDate ? nowIstTime : undefined}
                  value={fuTime}
                  onChange={(e) => setFuTime(e.target.value)}
                  className="w-full h-10 rounded-xl border border-slate-200 px-3 text-xs font-semibold text-slate-900 outline-none focus:border-blue-500"
                />
              </div>
            </div>

            {isFuInPast && (() => {
              const pmAlt = getFuturePmAlternative(fuDate, fuTime || '11:00');
              return (
                <div className="text-[11px] font-bold text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2 flex items-center justify-between gap-2 flex-wrap">
                  <span>
                    {pmAlt
                      ? `${fuTime} is ${formatTimeDisplay(fuTime)} (past). Did you mean ${pmAlt.label}?`
                      : 'Past time not allowed — please select a future time for today or a future date.'}
                  </span>
                  {pmAlt && (
                    <button
                      type="button"
                      onClick={() => setFuTime(pmAlt.pmTime)}
                      className="px-2.5 py-1 rounded-lg bg-[#0B1B3D] hover:bg-[#163168] text-white text-[10px] font-extrabold cursor-pointer shrink-0"
                    >
                      Switch to {pmAlt.label}
                    </button>
                  )}
                </div>
              );
            })()}

            <div>
              <label className="block text-[11px] font-bold text-slate-600 uppercase mb-1">
                Follow-up Note
              </label>
              <input
                type="text"
                value={fuNote}
                onChange={(e) => setFuNote(e.target.value)}
                placeholder="Reason or next callback detail..."
                className="w-full h-10 rounded-xl border border-slate-200 px-3 text-xs text-slate-900 outline-none focus:border-blue-500"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setFollowUpModalLead(null)}
                className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-bold text-slate-600 hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!fuDate || isFuInPast}
                onClick={() => {
                  if (isScheduleInPastIst(fuDate, fuTime || '11:00')) return;
                  onRescheduleFollowUp(followUpModalLead.id, {
                    date: fuDate,
                    time: fuTime || '11:00',
                    note: fuNote.trim() || 'Follow-up call',
                  });
                  setFollowUpModalLead(null);
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#0B1B3D] hover:bg-[#163168] text-white text-xs font-bold shadow-xs disabled:opacity-50 cursor-pointer"
              >
                <Check className="w-3.5 h-3.5 text-emerald-400" />
                Save Follow-up
              </button>
            </div>
          </div>
        </div>
        );
      })()}

      {/* ── Request Payment Invoice Modal (Employee → Accounts / Admin) ── */}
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
