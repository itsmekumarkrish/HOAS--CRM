'use client';

import React, { useEffect, useState } from 'react';
import {
  Calendar,
  CheckCircle2,
  Clock,
  MapPin,
  Phone,
  RefreshCw,
  UserCheck,
  X,
  XCircle,
} from 'lucide-react';
import { CRMUser, Lead, RunoDisposition, SiteVisit, SiteVisitStatus } from '@/types/crm';
import { toIstIsoDate } from '@/lib/dateFilter';
import { RUNO_DISPOSITIONS } from '@/lib/mockData';

export interface SiteVisitAssignPayload {
  existingVisitId?: string;
  leadId: string;
  customerName: string;
  customerPhone: string;
  propertyInterest?: string;
  visitDate: string;
  visitTime: string;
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

  const [assignedToId, setAssignedToId] = useState(currentUser.id);
  const [visitDate, setVisitDate] = useState(toIstIsoDate());
  const [visitTime, setVisitTime] = useState('11:00');
  const [propertyInterest, setPropertyInterest] = useState('');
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
    setVisitDate(visit?.visitDate || lead?.nextFollowUp?.date || toIstIsoDate());
    setVisitTime(visit?.visitTime || lead?.nextFollowUp?.time || '11:00');
    setPropertyInterest(visit?.propertyInterest || lead?.propertyInterest || '');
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

    if (mode === 'assign') {
      if (!visitDate || !/^\d{4}-\d{2}-\d{2}$/.test(visitDate)) {
        setErrorMsg('Please select a valid visit date.');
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

    // Complete / update mode
    if (!visit || !onUpdateVisit) return;
    if (updateStatus === 'rescheduled' && !visitDate) {
      setErrorMsg('Select the rescheduled visit date.');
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
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/65 backdrop-blur-xs p-4">
      <div className="bg-white w-full max-w-md rounded-3xl shadow-2xl overflow-hidden border border-slate-200 max-h-[92vh] flex flex-col">
        <div className="bg-[#0B1B3D] text-white px-5 py-4 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <MapPin className="w-4 h-4 text-purple-400 shrink-0" />
            <h3 className="font-bold text-sm truncate">
              {mode === 'assign'
                ? visit
                  ? 'Reassign / Edit Site Visit'
                  : 'Schedule & Assign Site Visit'
                : 'Update Site Visit Status'}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-xl bg-white/10 hover:bg-white/20 cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-3.5 text-xs overflow-y-auto">
          {/* Customer card */}
          <div className="bg-slate-50 border border-slate-200 rounded-2xl p-3 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="font-bold text-slate-900 text-sm truncate">{customerName}</div>
              <div className="font-mono text-slate-600 mt-0.5 flex items-center gap-1">
                <Phone className="w-3 h-3 text-slate-400" />
                {customerPhone}
              </div>
              {visit?.propertyInterest && mode === 'complete' && (
                <div className="text-[11px] text-purple-700 font-semibold mt-1 truncate">
                  {visit.propertyInterest}
                </div>
              )}
            </div>
            {visit && (
              <span className="text-[10px] font-bold px-2 py-1 rounded-lg bg-purple-50 text-purple-700 border border-purple-200 shrink-0">
                {visit.assignedToName}
              </span>
            )}
          </div>

          {errorMsg && (
            <div className="px-3 py-2 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 font-semibold">
              {errorMsg}
            </div>
          )}

          {mode === 'assign' ? (
            <>
              <div>
                <label className="text-[11px] font-bold text-slate-600 flex items-center gap-1.5 mb-1">
                  <UserCheck className="w-3.5 h-3.5 text-purple-600" />
                  Assign Visit To Employee *
                </label>
                <select
                  value={assignedToId}
                  onChange={(e) => setAssignedToId(e.target.value)}
                  className="w-full border border-slate-200 rounded-xl px-3 py-2.5 text-xs font-semibold text-slate-900 bg-white outline-none focus:ring-2 focus:ring-purple-500/30 focus:border-purple-500"
                >
                  {activeStaff.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name} {u.role === 'admin' ? '(Admin)' : u.designation ? `(${u.designation})` : ''}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="text-[11px] font-bold text-slate-600 flex items-center gap-1 mb-1">
                    <Calendar className="w-3 h-3 text-purple-600" />
                    Visit Date *
                  </label>
                  <input
                    type="date"
                    value={visitDate}
                    onChange={(e) => setVisitDate(e.target.value)}
                    className="w-full border border-slate-200 rounded-xl px-2.5 py-2 text-xs text-slate-900 bg-white outline-none focus:border-purple-500"
                    required
                  />
                </div>
                <div>
                  <label className="text-[11px] font-bold text-slate-600 flex items-center gap-1 mb-1">
                    <Clock className="w-3 h-3 text-purple-600" />
                    Visit Time *
                  </label>
                  <input
                    type="time"
                    value={visitTime}
                    onChange={(e) => setVisitTime(e.target.value)}
                    className="w-full border border-slate-200 rounded-xl px-2.5 py-2 text-xs text-slate-900 bg-white outline-none focus:border-purple-500"
                    required
                  />
                </div>
              </div>

              <div>
                <label className="text-[11px] font-bold text-slate-600 block mb-1">
                  Project / Property
                </label>
                <input
                  type="text"
                  value={propertyInterest}
                  onChange={(e) => setPropertyInterest(e.target.value)}
                  placeholder="e.g. Keyown Greens - 30x40 Plot / 3 BHK"
                  className="w-full border border-slate-200 rounded-xl px-3 py-2 text-xs text-slate-900 outline-none focus:border-purple-500"
                />
              </div>

              <div>
                <label className="text-[11px] font-bold text-slate-600 block mb-1">
                  Pickup / Location Instructions
                </label>
                <textarea
                  rows={2}
                  value={locationNotes}
                  onChange={(e) => setLocationNotes(e.target.value)}
                  placeholder="Meeting point, gate details, customer preferences..."
                  className="w-full border border-slate-200 rounded-xl px-3 py-2 text-xs text-slate-900 outline-none focus:border-purple-500 resize-none"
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
                    className={`py-2 px-2 rounded-xl font-bold border text-[11px] flex items-center justify-center gap-1 cursor-pointer transition-all ${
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
                    className={`py-2 px-2 rounded-xl font-bold border text-[11px] flex items-center justify-center gap-1 cursor-pointer transition-all ${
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
                    className={`py-2 px-2 rounded-xl font-bold border text-[11px] flex items-center justify-center gap-1 cursor-pointer transition-all ${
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
                        className={`px-2.5 py-2 rounded-xl text-[11px] font-bold border text-left cursor-pointer transition-all ${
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
                        className="w-full border border-slate-200 rounded-xl px-2.5 py-2 text-xs text-slate-900 bg-white"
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
                        className="w-full border border-slate-200 rounded-xl px-2.5 py-2 text-xs text-slate-900 bg-white"
                        required
                      />
                    </div>
                  </div>
                  <div>
                    <label className="text-[11px] font-bold text-slate-600 block mb-1">
                      Assigned Employee
                    </label>
                    <select
                      value={assignedToId}
                      onChange={(e) => setAssignedToId(e.target.value)}
                      className="w-full border border-slate-200 rounded-xl px-3 py-2 text-xs font-semibold text-slate-900 bg-white"
                    >
                      {activeStaff.map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.name}
                        </option>
                      ))}
                    </select>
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
                      className="w-full border border-slate-200 rounded-xl px-3 py-2 text-xs text-slate-900 outline-none focus:border-purple-500 resize-none"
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
                          className="w-full border border-blue-200 rounded-xl px-2 py-1.5 text-xs bg-white"
                        />
                        <input
                          type="time"
                          value={nextFollowUpTime}
                          onChange={(e) => setNextFollowUpTime(e.target.value)}
                          className="w-full border border-blue-200 rounded-xl px-2 py-1.5 text-xs bg-white"
                        />
                      </div>
                    </div>
                  )}
                </>
              )}
            </>
          )}

          <div className="flex gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 py-2.5 rounded-xl border border-slate-200 text-slate-600 font-bold hover:bg-slate-50 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="flex-1 py-2.5 rounded-xl bg-purple-600 hover:bg-purple-500 disabled:opacity-60 text-white font-bold shadow cursor-pointer"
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
