'use client';

import React, { useEffect, useState } from 'react';
import {
  Building2,
  Calendar,
  CheckCircle2,
  Clock,
  ExternalLink,
  MapPin,
  Navigation,
  Phone,
  RefreshCw,
  X,
  XCircle,
} from 'lucide-react';
import { CRMUser, Lead, RunoDisposition, SiteVisit, SiteVisitStatus } from '@/types/crm';
import { toIstIsoDate } from '@/lib/dateFilter';
import { formatTimeDisplay, parseTimeTo24h } from '@/lib/followUps';
import { buildVisitMapHref, sanitizeMapUrl } from '@/lib/visitLocation';
import { RUNO_DISPOSITIONS } from '@/lib/mockData';
import EmployeeSelectDropdown from '@/components/EmployeeSelectDropdown';
import UserAvatar from '@/components/UserAvatar';

export interface SiteVisitAssignPayload {
  existingVisitId?: string;
  leadId: string;
  customerName: string;
  customerPhone: string;
  propertyInterest?: string;
  visitDate: string;
  visitTime: string;
  locationAddress?: string;
  locationUrl?: string;
  locationNotes?: string;
  assignedToId: string;
  assignedToName: string;
}

export interface SiteVisitUpdatePayload {
  visitId: string;
  status: SiteVisitStatus;
  visitDate?: string;
  visitTime?: string;
  assignedToId?: string;
  assignedToName?: string;
  locationAddress?: string;
  locationUrl?: string;
  locationNotes?: string;
  completionOutcome?: RunoDisposition;
  feedbackNotes?: string;
  nextFollowUpDate?: string;
  nextFollowUpTime?: string;
}

interface SiteVisitModalProps {
  mode: 'assign' | 'complete';
  lead?: Lead | null;
  visit?: SiteVisit | null;
  users: CRMUser[];
  currentUser: CRMUser;
  onClose: () => void;
  onAssignVisit?: (payload: SiteVisitAssignPayload) => Promise<void> | void;
  onUpdateVisit?: (payload: SiteVisitUpdatePayload) => Promise<void> | void;
}

const COMPLETION_OUTCOMES: { id: RunoDisposition; label: string }[] = [
  { id: 'interested_hot', label: 'Interested / Hot' },
  { id: 'closed_won', label: 'Deal Paid / Token Done' },
  { id: 'follow_up', label: 'Follow-up Needed' },
  { id: 'budget_mismatch', label: 'Budget / Eligibility Issue' },
  { id: 'not_interested', label: 'Not Interested' },
];

const QUICK_TIME_SLOTS = [
  { value: '10:00', label: '10:00 AM' },
  { value: '11:30', label: '11:30 AM' },
  { value: '14:30', label: '02:30 PM' },
  { value: '16:30', label: '04:30 PM' },
  { value: '18:00', label: '06:00 PM' },
];

function toTimeInput24(raw?: string): string {
  if (!raw || !raw.trim()) return '11:00';
  const { hours, minutes } = parseTimeTo24h(raw);
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

function getTomorrowIstIso(): string {
  return toIstIsoDate(new Date(Date.now() + 24 * 60 * 60 * 1000));
}

function formatReadableDate(iso: string, todayIso: string, tomorrowIso: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return 'Select date';
  if (iso === todayIso) return 'Today';
  if (iso === tomorrowIso) return 'Tomorrow';
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1).toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

export default function SiteVisitModal({
  mode,
  lead,
  visit,
  users,
  currentUser,
  onClose,
  onAssignVisit,
  onUpdateVisit,
}: SiteVisitModalProps) {
  const activeStaff = users.filter((u) => u.isActive);
  const customerName = visit?.customerName || lead?.name || '';
  const customerPhone = visit?.customerPhone || lead?.phone || '';
  const leadId = visit?.leadId || lead?.id || '';
  const todayIso = toIstIsoDate();
  const tomorrowIso = getTomorrowIstIso();

  const [assignedToId, setAssignedToId] = useState(currentUser.id);
  const [visitDate, setVisitDate] = useState(todayIso);
  const [visitTime, setVisitTime] = useState('11:00');
  const [propertyInterest, setPropertyInterest] = useState('');
  const [locationAddress, setLocationAddress] = useState('');
  const [locationUrl, setLocationUrl] = useState('');
  const [locationNotes, setLocationNotes] = useState('');

  // Complete / Update state
  const [updateStatus, setUpdateStatus] = useState<'completed' | 'no_show' | 'rescheduled'>('completed');
  const [completionOutcome, setCompletionOutcome] = useState<RunoDisposition>('interested_hot');
  const [feedbackNotes, setFeedbackNotes] = useState('');
  const [nextFollowUpDate, setNextFollowUpDate] = useState('');
  const [nextFollowUpTime, setNextFollowUpTime] = useState('11:00');
  const [errorMsg, setErrorMsg] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    const defaultStaff =
      visit?.assignedToId ||
      activeStaff.find((u) => u.name.toLowerCase() === (lead?.assignedAgent || '').toLowerCase())?.id ||
      currentUser.id;
    setAssignedToId(defaultStaff);

    const candidateDate = visit?.visitDate || lead?.nextFollowUp?.date || todayIso;
    const normalizedDate =
      visit?.visitDate || (candidateDate >= todayIso ? candidateDate : todayIso);
    setVisitDate(normalizedDate);
    setVisitTime(toTimeInput24(visit?.visitTime || lead?.nextFollowUp?.time || '11:00'));

    setPropertyInterest(visit?.propertyInterest || lead?.propertyInterest || '');
    setLocationAddress(visit?.locationAddress || '');
    setLocationUrl(visit?.locationUrl || '');
    setLocationNotes(visit?.locationNotes || '');
    setUpdateStatus('completed');
    setCompletionOutcome(visit?.completionOutcome || 'interested_hot');
    setFeedbackNotes(visit?.feedbackNotes || '');
    setNextFollowUpDate('');
    setNextFollowUpTime('11:00');
    setErrorMsg('');
    setIsSubmitting(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lead?.id, visit?.id, mode]);

  if (!lead && !visit) return null;

  const selectedStaff =
    activeStaff.find((u) => u.id === assignedToId) ||
    users.find((u) => u.id === assignedToId) ||
    currentUser;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    setErrorMsg('');

    const trimmedUrl = locationUrl.trim();
    const validMapUrl = trimmedUrl ? sanitizeMapUrl(trimmedUrl) : undefined;

    if (mode === 'assign') {
      if (!visitDate || !/^\d{4}-\d{2}-\d{2}$/.test(visitDate)) {
        setErrorMsg('Please select a valid visit date.');
        return;
      }
      if (trimmedUrl && !validMapUrl) {
        setErrorMsg('Paste a valid Google Maps link (e.g. https://maps.app.goo.gl/... or maps.google.com/...).');
        return;
      }
      if (!onAssignVisit) return;
      setIsSubmitting(true);
      try {
        await onAssignVisit({
          existingVisitId: visit?.id,
          leadId,
          customerName,
          customerPhone,
          propertyInterest: propertyInterest.trim() || undefined,
          visitDate,
          visitTime: visitTime || '11:00',
          locationAddress: locationAddress.trim() || undefined,
          locationUrl: validMapUrl,
          locationNotes: locationNotes.trim() || undefined,
          assignedToId: selectedStaff.id,
          assignedToName: selectedStaff.name,
        });
        onClose();
      } catch {
        setErrorMsg('Failed to save site visit.');
      } finally {
        setIsSubmitting(false);
      }
      return;
    }

    if (!visit || !onUpdateVisit) return;
    if (updateStatus === 'rescheduled' && !visitDate) {
      setErrorMsg('Select the rescheduled visit date.');
      return;
    }
    if (updateStatus === 'rescheduled' && trimmedUrl && !validMapUrl) {
      setErrorMsg('Paste a valid Google Maps link (e.g. https://maps.app.goo.gl/... or maps.google.com/...).');
      return;
    }
    if (updateStatus === 'completed' && !feedbackNotes.trim()) {
      setErrorMsg('Enter brief visit feedback before completing.');
      return;
    }

    setIsSubmitting(true);
    try {
      await onUpdateVisit({
        visitId: visit.id,
        status: updateStatus,
        ...(updateStatus === 'rescheduled'
          ? {
              visitDate,
              visitTime: visitTime || '11:00',
              assignedToId: selectedStaff.id,
              assignedToName: selectedStaff.name,
              locationAddress: locationAddress.trim() || undefined,
              locationUrl: validMapUrl,
              locationNotes: locationNotes.trim() || undefined,
            }
          : {}),
        ...(updateStatus === 'completed'
          ? {
              completionOutcome,
              feedbackNotes: feedbackNotes.trim(),
              ...(nextFollowUpDate ? { nextFollowUpDate, nextFollowUpTime } : {}),
            }
          : {}),
        ...(updateStatus === 'no_show'
          ? {
              completionOutcome: 'follow_up',
              feedbackNotes: feedbackNotes.trim() || 'Customer did not show up for site visit.',
              ...(nextFollowUpDate ? { nextFollowUpDate, nextFollowUpTime } : {}),
            }
          : {}),
      });
      onClose();
    } catch {
      setErrorMsg('Failed to update visit.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center bg-slate-950/65 backdrop-blur-xs sm:p-4">
      <div className="bg-white w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl shadow-2xl overflow-hidden border border-slate-200 max-h-[92vh] flex flex-col">
        {/* Header */}
        <div className="bg-gradient-to-r from-[#0B1B3D] to-[#13295B] text-white px-5 py-4 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-purple-500/20 border border-purple-400/30 flex items-center justify-center shrink-0">
              <MapPin className="w-4 h-4 text-purple-300" />
            </div>
            <div className="min-w-0">
              <h3 className="font-bold text-sm truncate">
                {mode === 'assign'
                  ? visit
                    ? 'Reassign / Edit Site Visit'
                    : 'Schedule & Assign Site Visit'
                  : 'Update Site Visit Status'}
              </h3>
              <p className="text-[11px] text-blue-200/90 truncate">
                {mode === 'assign'
                  ? 'Assignee gets an instant phone alert & visit alarm'
                  : 'Log client feedback & notify Admin immediately'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl bg-white/10 hover:bg-white/20 cursor-pointer shrink-0 transition-colors"
            aria-label="Close modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Body */}
        <form onSubmit={handleSubmit} className="flex flex-col flex-1 min-h-0">
          <div className="p-5 space-y-4 text-xs overflow-y-auto flex-1">
            {/* Customer card */}
            <div className="bg-slate-50 border border-slate-200/90 rounded-2xl p-3 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <UserAvatar
                  name={customerName || 'Client'}
                  avatar={(customerName || 'CL').trim().slice(0, 2).toUpperCase()}
                  sizeClass="w-9 h-9 text-xs"
                  fallbackClass="bg-[#0B1B3D] text-white"
                />
                <div className="min-w-0">
                  <div className="font-bold text-slate-900 text-sm truncate">{customerName}</div>
                  <div className="font-mono text-[11px] text-slate-600 mt-0.5 flex items-center gap-1">
                    <Phone className="w-3 h-3 text-slate-400 shrink-0" />
                    <span className="truncate">{customerPhone}</span>
                  </div>
                </div>
              </div>
              {visit && (
                <span className="text-[10px] font-bold px-2.5 py-1 rounded-xl bg-purple-50 text-purple-700 border border-purple-200 shrink-0">
                  {visit.assignedToName}
                </span>
              )}
            </div>

            {mode === 'complete' && visit && (visit.locationAddress || visit.locationUrl) && (() => {
              const mapHref = buildVisitMapHref(visit.locationUrl, visit.locationAddress);
              return (
                <div className="bg-indigo-50/70 border border-indigo-200 rounded-2xl p-3 flex items-center justify-between gap-2.5">
                  <div className="min-w-0">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-indigo-700 flex items-center gap-1">
                      <MapPin className="w-3 h-3 shrink-0" />
                      Visit Location
                    </div>
                    <div className="text-xs font-semibold text-slate-900 mt-0.5 line-clamp-2">
                      {visit.locationAddress || 'Pinned Google Maps Location'}
                    </div>
                  </div>
                  {mapHref && (
                    <a
                      href={mapHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="shrink-0 inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-[11px] font-bold shadow-2xs"
                    >
                      <Navigation className="w-3 h-3" />
                      Open Map
                    </a>
                  )}
                </div>
              );
            })()}

            {errorMsg && (
              <div className="px-3.5 py-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 font-semibold">
                {errorMsg}
              </div>
            )}

            {mode === 'assign' ? (
              <>
                <EmployeeSelectDropdown
                  users={users}
                  value={assignedToId}
                  onChange={setAssignedToId}
                  label="Assign Visit To Employee *"
                  accent="purple"
                />

                {/* Date & Time Card */}
                <div className="bg-purple-50/50 border border-purple-200/80 rounded-2xl p-3.5 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-bold text-purple-900 uppercase tracking-wide flex items-center gap-1.5">
                      <Calendar className="w-3.5 h-3.5 text-purple-600" />
                      Visit Schedule
                    </span>
                    <span className="text-[11px] font-bold text-purple-700 bg-white border border-purple-200 px-2 py-0.5 rounded-lg">
                      {formatReadableDate(visitDate, todayIso, tomorrowIso)} · {formatTimeDisplay(visitTime)}
                    </span>
                  </div>

                  {/* Quick Day Pills */}
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setVisitDate(todayIso)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-all cursor-pointer ${
                        visitDate === todayIso
                          ? 'bg-purple-600 text-white border-purple-600 shadow-2xs'
                          : 'bg-white text-slate-700 border-slate-200 hover:border-purple-300'
                      }`}
                    >
                      Today
                    </button>
                    <button
                      type="button"
                      onClick={() => setVisitDate(tomorrowIso)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-all cursor-pointer ${
                        visitDate === tomorrowIso
                          ? 'bg-purple-600 text-white border-purple-600 shadow-2xs'
                          : 'bg-white text-slate-700 border-slate-200 hover:border-purple-300'
                      }`}
                    >
                      Tomorrow
                    </button>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5">
                    <div className="min-w-0">
                      <label className="text-[11px] font-bold text-slate-600 flex items-center gap-1 mb-1">
                        <Calendar className="w-3 h-3 text-purple-600 shrink-0" />
                        <span>Visit Date *</span>
                      </label>
                      <input
                        type="date"
                        value={visitDate}
                        onChange={(e) => setVisitDate(e.target.value)}
                        className="w-full min-w-0 h-10 border border-slate-200 rounded-xl px-2.5 text-xs font-semibold text-slate-900 bg-white appearance-none outline-none focus:ring-2 focus:ring-purple-500/20 focus:border-purple-500"
                        required
                      />
                    </div>
                    <div className="min-w-0">
                      <label className="text-[11px] font-bold text-slate-600 flex items-center gap-1 mb-1">
                        <Clock className="w-3 h-3 text-purple-600 shrink-0" />
                        <span>Visit Time *</span>
                      </label>
                      <input
                        type="time"
                        value={visitTime}
                        onChange={(e) => setVisitTime(e.target.value)}
                        className="w-full min-w-0 h-10 border border-slate-200 rounded-xl px-2.5 text-xs font-semibold text-slate-900 bg-white appearance-none outline-none focus:ring-2 focus:ring-purple-500/20 focus:border-purple-500"
                        required
                      />
                    </div>
                  </div>

                  {/* Quick Time Slot Pills */}
                  <div className="flex flex-wrap gap-1.5">
                    {QUICK_TIME_SLOTS.map((slot) => (
                      <button
                        key={slot.value}
                        type="button"
                        onClick={() => setVisitTime(slot.value)}
                        className={`px-2.5 py-1 rounded-lg text-[10px] font-bold border transition-all cursor-pointer ${
                          visitTime === slot.value
                            ? 'bg-[#0B1B3D] text-white border-[#0B1B3D]'
                            : 'bg-white text-slate-600 border-slate-200 hover:border-purple-300'
                        }`}
                      >
                        {slot.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="text-[11px] font-bold text-slate-600 flex items-center gap-1.5 mb-1.5">
                    <Building2 className="w-3.5 h-3.5 text-slate-400" />
                    <span>Project / Property</span>
                  </label>
                  <input
                    type="text"
                    value={propertyInterest}
                    onChange={(e) => setPropertyInterest(e.target.value)}
                    placeholder="e.g. Keyown Habitat - 3 BHK / Plot"
                    className="w-full border border-slate-200 rounded-xl px-3 py-2.5 text-xs font-medium text-slate-900 bg-slate-50/70 focus:bg-white outline-none focus:ring-2 focus:ring-purple-500/20 focus:border-purple-500"
                  />
                </div>

                {/* Visit Location: Address + Google Maps Share Link */}
                <div className="bg-slate-50/80 border border-slate-200/90 rounded-2xl p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <label className="text-[11px] font-bold text-slate-700 flex items-center gap-1.5">
                      <MapPin className="w-3.5 h-3.5 text-purple-600 shrink-0" />
                      <span>Visit Location (Visible to Employee)</span>
                    </label>
                    <a
                      href={
                        sanitizeMapUrl(locationUrl) ||
                        (locationAddress.trim()
                          ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(locationAddress.trim())}`
                          : 'https://maps.google.com')
                      }
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-[10px] font-bold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 px-2 py-0.5 rounded-lg shrink-0"
                    >
                      <ExternalLink className="w-2.5 h-2.5" />
                      {sanitizeMapUrl(locationUrl) ? 'Test Link' : 'Open Google Maps'}
                    </a>
                  </div>
                  <input
                    type="text"
                    value={locationAddress}
                    onChange={(e) => setLocationAddress(e.target.value)}
                    placeholder="Site address or landmark (e.g. Keyown Greens Main Gate)"
                    className="w-full border border-slate-200 rounded-xl px-3 py-2 text-xs text-slate-900 bg-white outline-none focus:ring-2 focus:ring-purple-500/20 focus:border-purple-500"
                  />
                  <input
                    type="url"
                    value={locationUrl}
                    onChange={(e) => setLocationUrl(e.target.value)}
                    placeholder="Paste Google Maps share link (https://maps.app.goo.gl/...)"
                    className="w-full border border-slate-200 rounded-xl px-3 py-2 text-xs text-slate-900 bg-white outline-none focus:ring-2 focus:ring-purple-500/20 focus:border-purple-500"
                  />
                </div>

                <div>
                  <label className="text-[11px] font-bold text-slate-600 block mb-1.5">
                    Pickup / Location Instructions
                  </label>
                  <textarea
                    rows={2}
                    value={locationNotes}
                    onChange={(e) => setLocationNotes(e.target.value)}
                    placeholder="Meeting point, gate details, customer preferences..."
                    className="w-full border border-slate-200 rounded-xl px-3 py-2.5 text-xs text-slate-900 bg-slate-50/70 focus:bg-white outline-none focus:ring-2 focus:ring-purple-500/20 focus:border-purple-500 resize-none"
                  />
                </div>
              </>
            ) : (
              <>
                <div>
                  <label className="text-[11px] font-bold text-slate-600 block mb-1.5">
                    Visit Result *
                  </label>
                  <div className="grid grid-cols-3 gap-2">
                    <button
                      type="button"
                      onClick={() => setUpdateStatus('completed')}
                      className={`py-2.5 px-2 rounded-xl font-bold border text-[11px] flex items-center justify-center gap-1 cursor-pointer transition-all ${
                        updateStatus === 'completed'
                          ? 'bg-emerald-600 text-white border-transparent shadow-xs'
                          : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Visited
                    </button>
                    <button
                      type="button"
                      onClick={() => setUpdateStatus('no_show')}
                      className={`py-2.5 px-2 rounded-xl font-bold border text-[11px] flex items-center justify-center gap-1 cursor-pointer transition-all ${
                        updateStatus === 'no_show'
                          ? 'bg-rose-600 text-white border-transparent shadow-xs'
                          : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      <XCircle className="w-3.5 h-3.5" />
                      No-Show
                    </button>
                    <button
                      type="button"
                      onClick={() => setUpdateStatus('rescheduled')}
                      className={`py-2.5 px-2 rounded-xl font-bold border text-[11px] flex items-center justify-center gap-1 cursor-pointer transition-all ${
                        updateStatus === 'rescheduled'
                          ? 'bg-blue-600 text-white border-transparent shadow-xs'
                          : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      Reschedule
                    </button>
                  </div>
                </div>

                {updateStatus === 'completed' && (
                  <div>
                    <label className="text-[11px] font-bold text-slate-600 block mb-1.5">
                      Customer Outcome After Visit *
                    </label>
                    <div className="grid grid-cols-2 gap-1.5">
                      {COMPLETION_OUTCOMES.map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setCompletionOutcome(opt.id)}
                          className={`px-2.5 py-2.5 rounded-xl text-[11px] font-bold border text-left cursor-pointer transition-all ${
                            completionOutcome === opt.id
                              ? `${RUNO_DISPOSITIONS[opt.id].color} border-transparent shadow-xs`
                              : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {updateStatus === 'rescheduled' ? (
                  <>
                    <div className="grid grid-cols-2 gap-2.5">
                      <div>
                        <label className="text-[11px] font-bold text-slate-600 block mb-1">
                          New Visit Date *
                        </label>
                        <input
                          type="date"
                          value={visitDate}
                          onChange={(e) => setVisitDate(e.target.value)}
                          className="w-full h-10 border border-slate-200 rounded-xl px-2.5 text-xs font-semibold text-slate-900 bg-white"
                          required
                        />
                      </div>
                      <div>
                        <label className="text-[11px] font-bold text-slate-600 block mb-1">
                          New Visit Time *
                        </label>
                        <input
                          type="time"
                          value={visitTime}
                          onChange={(e) => setVisitTime(e.target.value)}
                          className="w-full h-10 border border-slate-200 rounded-xl px-2.5 text-xs font-semibold text-slate-900 bg-white"
                          required
                        />
                      </div>
                    </div>
                    <EmployeeSelectDropdown
                      users={users}
                      value={assignedToId}
                      onChange={setAssignedToId}
                      label="Assigned Employee"
                      accent="blue"
                    />
                    <div className="space-y-2">
                      <label className="text-[11px] font-bold text-slate-600 block">
                        Visit Address &amp; Google Maps Link
                      </label>
                      <input
                        type="text"
                        value={locationAddress}
                        onChange={(e) => setLocationAddress(e.target.value)}
                        placeholder="Site address / landmark"
                        className="w-full border border-slate-200 rounded-xl px-3 py-2 text-xs text-slate-900 bg-white"
                      />
                      <input
                        type="url"
                        value={locationUrl}
                        onChange={(e) => setLocationUrl(e.target.value)}
                        placeholder="Paste Google Maps share link (https://maps.app.goo.gl/...)"
                        className="w-full border border-slate-200 rounded-xl px-3 py-2 text-xs text-slate-900 bg-white"
                      />
                    </div>
                    <div>
                      <label className="text-[11px] font-bold text-slate-600 block mb-1">
                        Reschedule Notes
                      </label>
                      <textarea
                        rows={2}
                        value={locationNotes}
                        onChange={(e) => setLocationNotes(e.target.value)}
                        placeholder="Reason or new landmark..."
                        className="w-full border border-slate-200 rounded-xl px-3 py-2 text-xs text-slate-900 resize-none"
                      />
                    </div>
                  </>
                ) : (
                  <>
                    <div>
                      <label className="text-[11px] font-bold text-slate-600 block mb-1">
                        Visit Feedback &amp; Notes {updateStatus === 'completed' ? '*' : ''}
                      </label>
                      <textarea
                        rows={3}
                        value={feedbackNotes}
                        onChange={(e) => setFeedbackNotes(e.target.value)}
                        placeholder={
                          updateStatus === 'completed'
                            ? 'What unit/plot did the client like? Budget, objections, or token update...'
                            : 'Reason customer missed / next contact plan...'
                        }
                        className="w-full border border-slate-200 rounded-xl px-3 py-2.5 text-xs text-slate-900 bg-slate-50/70 focus:bg-white outline-none focus:border-purple-500 resize-none"
                      />
                    </div>

                    {(updateStatus === 'no_show' ||
                      completionOutcome === 'follow_up' ||
                      completionOutcome === 'interested_hot') && (
                      <div className="bg-blue-50/70 border border-blue-200 rounded-2xl p-3 space-y-2">
                        <p className="text-[11px] font-bold text-blue-800">
                          Optional Next Follow-up Call Reminder
                        </p>
                        <div className="grid grid-cols-2 gap-2">
                          <input
                            type="date"
                            value={nextFollowUpDate}
                            onChange={(e) => setNextFollowUpDate(e.target.value)}
                            className="w-full h-9 border border-blue-200 rounded-xl px-2 text-xs bg-white"
                          />
                          <input
                            type="time"
                            value={nextFollowUpTime}
                            onChange={(e) => setNextFollowUpTime(e.target.value)}
                            className="w-full h-9 border border-blue-200 rounded-xl px-2 text-xs bg-white"
                          />
                        </div>
                      </div>
                    )}
                  </>
                )}
              </>
            )}
          </div>

          {/* Sticky Action Footer */}
          <div className="px-5 py-3.5 bg-slate-50/90 border-t border-slate-200/80 flex gap-2.5 shrink-0">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 py-2.5 rounded-xl border border-slate-200 bg-white text-slate-700 font-bold hover:bg-slate-100 cursor-pointer transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="flex-1 py-2.5 rounded-xl bg-purple-600 hover:bg-purple-500 disabled:opacity-60 text-white font-bold shadow-md shadow-purple-600/20 cursor-pointer transition-all"
            >
              {isSubmitting
                ? 'Saving...'
                : mode === 'assign'
                ? visit
                  ? 'Save Visit Update'
                  : 'Assign Site Visit'
                : 'Save Visit Report'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
