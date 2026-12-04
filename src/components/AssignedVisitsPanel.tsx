'use client';

import React, { useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  Clock,
  MapPin,
  Navigation,
  Phone,
  UserCheck,
  XCircle,
} from 'lucide-react';
import { CRMUser, SiteVisit } from '@/types/crm';
import { toIstIsoDate } from '@/lib/dateFilter';
import { formatTimeDisplay, parseTimeTo24h } from '@/lib/followUps';
import { buildVisitMapHref } from '@/lib/visitLocation';
import {
  getScopedUsersForActor,
  hasManagerPermission,
  matchesScopedUser,
} from '@/lib/permissions';
import { RUNO_DISPOSITIONS } from '@/lib/mockData';

interface AssignedVisitsPanelProps {
  visits: SiteVisit[];
  currentUser: CRMUser;
  allUsers?: CRMUser[];
  onCallLead?: (target: { name?: string; phone: string }) => void;
  onViewHistory?: (target: { name?: string; phone: string }) => void;
  onOpenUpdateVisit: (visit: SiteVisit) => void;
  onOpenReassignVisit?: (visit: SiteVisit) => void;
  compact?: boolean;
}

function getVisitTimestampMs(visit: SiteVisit): number {
  const { hours, minutes } = parseTimeTo24h(visit.visitTime || '11:00');
  const hh = String(hours).padStart(2, '0');
  const mm = String(minutes).padStart(2, '0');
  const parsed = Date.parse(`${visit.visitDate}T${hh}:${mm}:00+05:30`);
  return Number.isFinite(parsed) ? parsed : 0;
}

export default function AssignedVisitsPanel({
  visits,
  currentUser,
  allUsers = [],
  onCallLead,
  onViewHistory,
  onOpenUpdateVisit,
  onOpenReassignVisit,
  compact = false,
}: AssignedVisitsPanelProps) {
  const isAdmin = currentUser.role === 'admin';
  const canManageTeamVisits = hasManagerPermission(currentUser, 'manageTeamVisits');
  const [filterTab, setFilterTab] = useState<'pending' | 'completed'>('pending');
  const nowMs = Date.now();
  const todayIso = toIstIsoDate(new Date(nowMs));

  const visitTeamUsers = getScopedUsersForActor(currentUser, allUsers, 'manageTeamVisits');

  // Admin sees all team visits; permitted Manager sees team visits; employee sees self visits
  const relevantVisits = visits.filter((v) => {
    if (v.status === 'cancelled') return false;
    if (isAdmin) return true;
    if (canManageTeamVisits && allUsers.length > 0) {
      return (
        matchesScopedUser(visitTeamUsers, v.assignedToId, v.assignedToName) ||
        matchesScopedUser(visitTeamUsers, v.assignedById, v.assignedByName)
      );
    }
    const me = currentUser.name.trim().toLowerCase();
    return (
      v.assignedToId === currentUser.id ||
      v.assignedToName.trim().toLowerCase() === me ||
      v.assignedById === currentUser.id
    );
  });

  const pendingVisits = relevantVisits
    .filter((v) => v.status === 'scheduled' || v.status === 'rescheduled')
    .sort((a, b) => getVisitTimestampMs(a) - getVisitTimestampMs(b));

  const completedVisits = relevantVisits
    .filter((v) => v.status === 'completed' || v.status === 'no_show')
    .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());

  const overduePendingCount = pendingVisits.filter((v) => {
    const ts = getVisitTimestampMs(v);
    return ts > 0 && ts < nowMs;
  }).length;

  const list = filterTab === 'pending' ? pendingVisits : completedVisits;
  if (relevantVisits.length === 0) return null;

  return (
    <div className="bg-white rounded-3xl lg:rounded-2xl border border-purple-200/80 lg:border-slate-200/90 shadow-sm lg:shadow-2xs p-4 sm:p-5 lg:p-4 space-y-3 h-full flex flex-col">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <div className="w-8 h-8 rounded-xl bg-purple-100 text-purple-700 flex items-center justify-center shrink-0">
            <MapPin className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 flex-wrap">
              <h3 className="font-bold text-slate-900 text-sm">
                {canManageTeamVisits ? 'Assigned Site Visits' : 'My Assigned Site Visits'}
              </h3>
              <span className="inline-flex items-center justify-center min-w-5 h-5 px-1.5 rounded-full bg-purple-600 text-white text-[10px] font-extrabold tabular-nums">
                {pendingVisits.length}
              </span>
              {overduePendingCount > 0 && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-rose-100 text-rose-700 border border-rose-200 text-[10px] font-extrabold animate-pulse">
                  <AlertTriangle className="w-2.5 h-2.5" />
                  {overduePendingCount} Update Pending
                </span>
              )}
            </div>
            <p className="text-[11px] text-slate-500">
              {canManageTeamVisits
                ? 'Track field visit assignments and post-visit completion feedback across the team'
                : 'Update status and customer feedback right after completing your assigned site visit'}
            </p>
          </div>
        </div>

        <div className="flex items-center bg-slate-100 rounded-xl p-1 text-[11px] font-bold">
          <button
            type="button"
            onClick={() => setFilterTab('pending')}
            className={`px-2.5 py-1 rounded-lg transition-all cursor-pointer ${
              filterTab === 'pending'
                ? 'bg-white text-purple-700 shadow-2xs'
                : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            Scheduled ({pendingVisits.length})
          </button>
          <button
            type="button"
            onClick={() => setFilterTab('completed')}
            className={`px-2.5 py-1 rounded-lg transition-all cursor-pointer ${
              filterTab === 'completed'
                ? 'bg-white text-emerald-700 shadow-2xs'
                : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            Done ({completedVisits.length})
          </button>
        </div>
      </div>

      {list.length === 0 ? (
        <div className="text-center py-5 text-xs text-slate-400 bg-slate-50/70 rounded-2xl border border-dashed border-slate-200">
          {filterTab === 'pending'
            ? 'No pending site visits scheduled.'
            : 'No completed visit reports yet.'}
        </div>
      ) : (
        <div className={`grid grid-cols-1 ${compact ? '' : 'lg:grid-cols-2'} gap-2.5`}>
          {list.slice(0, compact ? 4 : 8).map((visit) => {
            const visitMs = getVisitTimestampMs(visit);
            const isOverdue =
              (visit.status === 'scheduled' || visit.status === 'rescheduled') &&
              visitMs > 0 &&
              visitMs < nowMs;
            const isCompleted = visit.status === 'completed';
            const isNoShow = visit.status === 'no_show';
            const dateLabel = visit.visitDate === todayIso ? 'Today' : visit.visitDate;
            const timeLabel = formatTimeDisplay(visit.visitTime);
            const isMine =
              visit.assignedToId === currentUser.id ||
              visit.assignedToName.trim().toLowerCase() === currentUser.name.trim().toLowerCase();
            const mapHref = buildVisitMapHref(visit.locationUrl, visit.locationAddress);

            return (
              <div
                key={visit.id}
                className={`rounded-2xl border p-3 flex flex-col justify-between gap-2.5 transition-colors ${
                  isOverdue
                    ? 'bg-rose-50/80 border-rose-200'
                    : isCompleted
                    ? 'bg-emerald-50/40 border-emerald-200/80'
                    : isNoShow
                    ? 'bg-amber-50/50 border-amber-200'
                    : 'bg-slate-50/80 border-slate-200/90'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      onViewHistory?.({ name: visit.customerName, phone: visit.customerPhone })
                    }
                    className="min-w-0 text-left group cursor-pointer"
                  >
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="font-bold text-slate-900 group-hover:text-purple-700 text-xs truncate">
                        {visit.customerName}
                      </span>
                      {isOverdue && (
                        <span className="text-[9px] font-extrabold uppercase px-1.5 py-0.5 rounded bg-rose-600 text-white">
                          Update Pending
                        </span>
                      )}
                      {isCompleted && (
                        <span className="inline-flex items-center gap-0.5 text-[9px] font-extrabold uppercase px-1.5 py-0.5 rounded bg-emerald-600 text-white">
                          <CheckCircle2 className="w-2.5 h-2.5" />
                          Visited
                        </span>
                      )}
                      {isNoShow && (
                        <span className="inline-flex items-center gap-0.5 text-[9px] font-extrabold uppercase px-1.5 py-0.5 rounded bg-rose-500 text-white">
                          <XCircle className="w-2.5 h-2.5" />
                          No-Show
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] font-mono text-slate-600 mt-0.5">
                      {visit.customerPhone}
                    </div>
                  </button>

                  <span
                    className={`inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-lg border whitespace-nowrap shrink-0 ${
                      isOverdue
                        ? 'bg-white text-rose-700 border-rose-300'
                        : 'bg-purple-50 text-purple-700 border-purple-200'
                    }`}
                  >
                    <Calendar className="w-3 h-3" />
                    {dateLabel} · {timeLabel}
                  </span>
                </div>

                <div className="text-[11px] text-slate-600 space-y-1">
                  {visit.propertyInterest && (
                    <div className="font-semibold text-slate-800 truncate">
                      {visit.propertyInterest}
                    </div>
                  )}
                  {(visit.locationAddress || mapHref) && (
                    <div className="flex items-center justify-between gap-2 bg-indigo-50/70 border border-indigo-200/80 rounded-xl px-2.5 py-1.5">
                      <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-indigo-900 min-w-0 truncate">
                        <MapPin className="w-3 h-3 text-indigo-600 shrink-0" />
                        <span className="truncate">
                          {visit.locationAddress || 'Google Maps Location'}
                        </span>
                      </span>
                      {mapHref && (
                        <a
                          href={mapHref}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="shrink-0 inline-flex items-center gap-1 text-[10px] font-bold text-white bg-indigo-600 hover:bg-indigo-500 px-2 py-0.5 rounded-lg"
                        >
                          <Navigation className="w-2.5 h-2.5" />
                          Open Map
                        </a>
                      )}
                    </div>
                  )}
                  <div className="flex items-center gap-2 flex-wrap text-[10px] text-slate-500">
                    <span className="inline-flex items-center gap-1 font-semibold text-slate-700">
                      <UserCheck className="w-3 h-3 text-purple-600" />
                      Visit By: {visit.assignedToName}
                    </span>
                    <span>· Booked by {visit.assignedByName}</span>
                  </div>
                  {visit.locationNotes && (
                    <div className="text-[11px] text-slate-500 italic line-clamp-1">
                      Note: {visit.locationNotes}
                    </div>
                  )}
                  {(isCompleted || isNoShow) && (
                    <div className="bg-white/90 border border-slate-200/80 rounded-xl px-2.5 py-1.5 space-y-0.5">
                      {visit.completionOutcome && (
                        <div className="text-[10px] font-bold text-slate-800">
                          Outcome:{' '}
                          <span className="text-purple-700">
                            {RUNO_DISPOSITIONS[visit.completionOutcome]?.label ||
                              visit.completionOutcome}
                          </span>
                        </div>
                      )}
                      {visit.feedbackNotes && (
                        <div className="text-[11px] text-slate-600">{visit.feedbackNotes}</div>
                      )}
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-1.5 flex-wrap pt-0.5">
                  <button
                    type="button"
                    onClick={() => {
                      if (onCallLead) {
                        onCallLead({ name: visit.customerName, phone: visit.customerPhone });
                      } else {
                        window.location.href = `tel:${visit.customerPhone.replace(/[^\d+]/g, '')}`;
                      }
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 text-[11px] font-bold cursor-pointer"
                  >
                    <Phone className="w-3 h-3" />
                    Call
                  </button>

                  {(visit.status === 'scheduled' || visit.status === 'rescheduled') &&
                    (isMine || canManageTeamVisits) && (
                      <button
                        type="button"
                        onClick={() => onOpenUpdateVisit(visit)}
                        className="flex-1 inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-xl bg-purple-600 hover:bg-purple-500 text-white text-[11px] font-bold cursor-pointer shadow-2xs"
                      >
                        <CheckCircle2 className="w-3 h-3" />
                        Update After Visit
                      </button>
                    )}

                  {onOpenReassignVisit &&
                    (visit.status === 'scheduled' || visit.status === 'rescheduled') &&
                    (canManageTeamVisits || visit.assignedById === currentUser.id) && (
                      <button
                        type="button"
                        onClick={() => onOpenReassignVisit(visit)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 text-[11px] font-bold cursor-pointer"
                      >
                        <Clock className="w-3 h-3 text-slate-500" />
                        Reassign
                      </button>
                    )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
