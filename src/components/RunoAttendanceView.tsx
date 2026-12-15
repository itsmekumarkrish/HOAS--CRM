'use client';

import React, { useEffect, useState } from 'react';
import { BRAND } from '@/lib/tenantConfig';
import {
  Clock,
  Coffee,
  Utensils,
  LogIn,
  LogOut,
  Play,
  CheckCircle2,
  AlertTriangle,
  Download,
  ChevronLeft,
  ChevronRight,
  Pencil,
  X,
} from 'lucide-react';
import { AttendanceRecord, BreakEntry, BreakType, CRMUser } from '@/types/crm';
import { getIstNowParts, toIstIsoDate } from '@/lib/dateFilter';
import { getManagedTeamMembers, hasManagerPermission, sanitizeManagedAgentIds } from '@/lib/permissions';
import UserAvatar from '@/components/UserAvatar';

export interface AttendanceEditPayload {
  existingId?: string;
  userId: string;
  userName: string;
  date: string;
  status: 'present' | 'absent';
  checkInTime?: string;
  checkOutTime?: string;
  isLate?: boolean;
  breaks?: BreakEntry[];
}

interface RunoAttendanceViewProps {
  currentUser: CRMUser;
  allUsers: CRMUser[];
  records: AttendanceRecord[];
  onCheckIn: () => void;
  onStartBreak: (type: BreakType, label: string) => void;
  onEndBreak: () => void;
  onCheckOut: () => void;
  onEditAttendance?: (payload: AttendanceEditPayload) => Promise<boolean>;
}

const BREAK_PRESETS: {
  type: BreakType;
  label: string;
  schedule: string;
  icon: 'coffee' | 'lunch';
  activeBg: string;
}[] = [
    {
      type: 'morning_break',
      label: 'Morning Break',
      schedule: '11:15 AM',
      icon: 'coffee',
      activeBg: 'bg-amber-500 text-white',
    },
    {
      type: 'lunch',
      label: 'Lunch Break',
      schedule: '1:00 PM – 2:00 PM',
      icon: 'lunch',
      activeBg: 'bg-amber-600 text-white',
    },
    {
      type: 'evening_break',
      label: 'Evening Break',
      schedule: '5:15 PM – 5:30 PM',
      icon: 'coffee',
      activeBg: 'bg-violet-600 text-white',
    },
  ];

function fmtTime(iso?: string): string {
  if (!iso) return '--:--';
  return new Date(iso).toLocaleTimeString('en-IN', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
}

function fmtDurationMs(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  if (h > 0) return `${h}h ${m}m`;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function shiftIsoDate(isoDate: string, deltaDays: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, d || 1));
  dt.setUTCDate(dt.getUTCDate() + deltaDays);
  return dt.toISOString().slice(0, 10);
}

function formatRegisterDateLabel(isoDate: string): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, d || 1));
  return dt.toLocaleDateString('en-IN', {
    timeZone: 'UTC',
    weekday: 'short',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

function isoToIstInputHHMM(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const { hours, minutes } = getIstNowParts(d);
  return `${String(hours % 24).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

function istDateAndHHMMToIso(dateStr: string, hhmm: string): string | undefined {
  if (!dateStr || !/^\d{2}:\d{2}$/.test(hhmm)) return undefined;
  const d = new Date(`${dateStr}T${hhmm}:00+05:30`);
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
}

function isIstHHMMLate(hhmm: string): boolean {
  const [hStr, mStr] = hhmm.split(':');
  const h = Number(hStr);
  const m = Number(mStr);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return false;
  return h * 60 + m > 9 * 60 + 45;
}

export default function RunoAttendanceView({
  currentUser,
  allUsers,
  records,
  onCheckIn,
  onStartBreak,
  onEndBreak,
  onCheckOut,
  onEditAttendance,
}: RunoAttendanceViewProps) {
  const [now, setNow] = useState(() => new Date());
  const todayStr = toIstIsoDate(now);
  const [selectedDate, setSelectedDate] = useState<string>(() => toIstIsoDate(new Date()));
  const [editingTarget, setEditingTarget] = useState<{
    emp: CRMUser;
    record?: AttendanceRecord;
  } | null>(null);
  const [editStatus, setEditStatus] = useState<'on_time' | 'late' | 'absent'>('on_time');
  const [editInHHMM, setEditInHHMM] = useState('09:30');
  const [editOutHHMM, setEditOutHHMM] = useState('');
  const [editError, setEditError] = useState<string | null>(null);
  const [isSavingEdit, setIsSavingEdit] = useState(false);

  const isAdmin = currentUser.role === 'admin';
  const canViewTeamAttendance = hasManagerPermission(currentUser, 'viewTeamAttendance');
  const canEditTeamAttendance = isAdmin || hasManagerPermission(currentUser, 'editTeamAttendance');
  const canSeeTeamRegister = isAdmin || canViewTeamAttendance || canEditTeamAttendance;
  const managedIdSet = new Set(sanitizeManagedAgentIds(currentUser.managedAgentIds));
  const visibleTeamUsers = isAdmin
    ? allUsers.filter((u) => u.isActive && u.role !== 'admin')
    : canSeeTeamRegister
    ? getManagedTeamMembers(currentUser, allUsers).filter((u) => u.isActive)
    : [];
  const teamMemberIds = new Set<string>([
    ...(isAdmin ? [] : [currentUser.id]),
    ...visibleTeamUsers.map((u) => u.id),
  ]);

  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, []);

  const myTodayRecord = records.find(
    (r) => r.userId === currentUser.id && r.date === todayStr
  );

  const activeBreak = myTodayRecord?.breaks.find((b) => !b.endTime);

  const totalBreakMs = (rec?: AttendanceRecord) => {
    if (!rec) return 0;
    return rec.breaks.reduce((sum, b) => {
      const start = new Date(b.startTime).getTime();
      const end = b.endTime ? new Date(b.endTime).getTime() : now.getTime();
      return sum + Math.max(0, end - start);
    }, 0);
  };

  const netWorkMs = (rec?: AttendanceRecord) => {
    if (!rec) return 0;
    const start = new Date(rec.checkInTime).getTime();
    const end = rec.checkOutTime
      ? new Date(rec.checkOutTime).getTime()
      : rec.date === todayStr
        ? now.getTime()
        : start;
    return Math.max(0, end - start - totalBreakMs(rec));
  };

  const myHistory = records
    .filter((r) => r.userId === currentUser.id)
    .sort((a, b) => b.date.localeCompare(a.date));

  const selectedDateRecords = records.filter(
    (r) => r.date === selectedDate && teamMemberIds.has(r.userId)
  );
  const checkedInCount = visibleTeamUsers.filter((emp) =>
    selectedDateRecords.some((r) => r.userId === emp.id)
  ).length;
  const isViewingToday = selectedDate >= todayStr;
  const scopedExportRecords = isAdmin
    ? records
    : canSeeTeamRegister
    ? records.filter((r) => teamMemberIds.has(r.userId))
    : myHistory;

  const openEditModal = (emp: CRMUser, rec?: AttendanceRecord) => {
    setEditingTarget({ emp, record: rec });
    setEditError(null);
    if (rec) {
      setEditStatus(rec.isLate ? 'late' : 'on_time');
      setEditInHHMM(isoToIstInputHHMM(rec.checkInTime) || '09:30');
      setEditOutHHMM(isoToIstInputHHMM(rec.checkOutTime));
    } else {
      setEditStatus('absent');
      setEditInHHMM('09:30');
      setEditOutHHMM('');
    }
  };

  const handleSaveEditModal = async () => {
    if (!editingTarget || !onEditAttendance || isSavingEdit) return;
    setEditError(null);
    const { emp, record } = editingTarget;

    if (editStatus === 'absent') {
      setIsSavingEdit(true);
      try {
        const ok = await onEditAttendance({
          existingId: record?.id,
          userId: emp.id,
          userName: emp.name,
          date: selectedDate,
          status: 'absent',
        });
        if (ok) setEditingTarget(null);
      } finally {
        setIsSavingEdit(false);
      }
      return;
    }

    const checkInIso = istDateAndHHMMToIso(selectedDate, editInHHMM);
    if (!checkInIso) {
      setEditError('Please choose a valid Check-In time.');
      return;
    }

    let checkOutIso: string | undefined = undefined;
    if (editOutHHMM.trim()) {
      checkOutIso = istDateAndHHMMToIso(selectedDate, editOutHHMM.trim());
      if (!checkOutIso) {
        setEditError('Please enter a valid Check-Out time.');
        return;
      }
      if (new Date(checkOutIso).getTime() < new Date(checkInIso).getTime()) {
        setEditError('Check-Out time must be after Check-In time.');
        return;
      }
    }

    setIsSavingEdit(true);
    try {
      const ok = await onEditAttendance({
        existingId: record?.id,
        userId: emp.id,
        userName: emp.name,
        date: selectedDate,
        status: 'present',
        checkInTime: checkInIso,
        checkOutTime: checkOutIso,
        isLate: editStatus === 'late',
        breaks: record?.breaks || [],
      });
      if (ok) setEditingTarget(null);
    } finally {
      setIsSavingEdit(false);
    }
  };

  const handleExportCsv = () => {
    const headers = ['Employee', 'Date', 'Check In', 'Status', 'Breaks Taken', 'Check Out', 'Net Hours'];
    const rows = (canViewTeamAttendance ? scopedExportRecords : myHistory).map((r) => [
      r.userName,
      r.date,
      fmtTime(r.checkInTime),
      r.isLate ? 'Late' : 'On Time',
      String(r.breaks.length),
      fmtTime(r.checkOutTime),
      fmtDurationMs(netWorkMs(r)),
    ]);
    const csv = [headers, ...rows].map((row) => row.join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${BRAND.exportPrefix}_Attendance_${todayStr}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const renderRegisterCard = () => (
    <div className="space-y-3">
      {/* Option 6: Deep Navy Day Switcher Header */}
      <div className="bg-gradient-to-br from-[#0B1B3D] to-[#163168] rounded-3xl p-4 sm:p-5 text-white shadow-md border border-blue-900/40 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-sm sm:text-base font-extrabold leading-tight">
              Attendance Register
            </h2>
            <p className="text-[11px] text-blue-200 mt-0.5">
              Shift 9:30 AM – 7:00 PM · Staff &amp; Managers
            </p>
          </div>
          <span className="inline-flex items-center gap-1.5 text-xs font-bold px-3 py-1 rounded-full bg-emerald-500/20 border border-emerald-400/40 text-emerald-200 tabular-nums shrink-0">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
            {checkedInCount} / {visibleTeamUsers.length} In
          </span>
        </div>

        <div className="bg-white/15 border border-white/15 rounded-2xl px-2 py-1.5 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setSelectedDate((d) => shiftIsoDate(d, -1))}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-bold text-white cursor-pointer transition-colors"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
            <span>Prev</span>
          </button>

          <button
            type="button"
            onClick={() => setSelectedDate(todayStr)}
            title={isViewingToday ? 'Viewing Today' : 'Tap to jump back to Today'}
            className="text-xs sm:text-sm font-extrabold text-white text-center truncate cursor-pointer hover:text-blue-200 transition-colors"
          >
            {formatRegisterDateLabel(selectedDate)}
          </button>

          <button
            type="button"
            disabled={isViewingToday}
            onClick={() =>
              setSelectedDate((d) => {
                const next = shiftIsoDate(d, 1);
                return next > todayStr ? todayStr : next;
              })
            }
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 disabled:opacity-35 disabled:pointer-events-none text-xs font-bold text-white cursor-pointer transition-colors"
          >
            <span>Next</span>
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Option 3: Two-Line Clean Cards */}
      <div className="bg-white rounded-3xl border border-slate-200/90 shadow-2xs p-3 sm:p-4 space-y-2.5">
        {visibleTeamUsers.length === 0 ? (
          <div className="text-center py-8 text-xs text-slate-400">
            No active staff or manager accounts found.
          </div>
        ) : (
          <div className="space-y-2">
            {visibleTeamUsers.map((emp) => {
              const rec = selectedDateRecords.find((r) => r.userId === emp.id);
              const empActiveBreak =
                isViewingToday && rec ? rec.breaks.find((b) => !b.endTime) : undefined;
              const canEditRow =
                Boolean(onEditAttendance) &&
                canEditTeamAttendance &&
                emp.id !== currentUser.id &&
                (isAdmin || managedIdSet.has(emp.id));
              return (
                <div
                  key={emp.id}
                  onClick={canEditRow ? () => openEditModal(emp, rec) : undefined}
                  role={canEditRow ? 'button' : undefined}
                  tabIndex={canEditRow ? 0 : undefined}
                  onKeyDown={
                    canEditRow
                      ? (e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            openEditModal(emp, rec);
                          }
                        }
                      : undefined
                  }
                  className={`rounded-2xl bg-slate-50 border border-slate-200/80 px-3 py-2.5 space-y-1.5 text-xs ${
                    canEditRow
                      ? 'cursor-pointer hover:bg-blue-50/50 hover:border-blue-300/80 transition-colors'
                      : ''
                  }`}
                >
                  {/* Top Line: Avatar + Name + Net/Break · Status + Edit */}
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <UserAvatar
                        name={emp.name}
                        avatar={emp.avatar}
                        photoUrl={emp.photoUrl}
                        sizeClass="w-7 h-7 text-[10px] shrink-0"
                      />
                      <div className="min-w-0 truncate">
                        <span className="font-bold text-slate-900">{emp.name}</span>
                        {rec && (
                          <span className="text-[11px] font-semibold text-slate-500">
                            {' '}
                            · {empActiveBreak ? empActiveBreak.label : fmtDurationMs(netWorkMs(rec))}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {rec ? (
                        <span
                          className={`inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-0.5 rounded-lg border whitespace-nowrap ${
                            rec.isLate
                              ? 'bg-amber-50 text-amber-700 border-amber-200'
                              : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                          }`}
                        >
                          {rec.isLate && <AlertTriangle className="w-3 h-3 shrink-0" />}
                          {rec.isLate ? 'Late' : 'On Time'}
                        </span>
                      ) : (
                        <span className="inline-block text-[11px] font-bold px-2.5 py-0.5 rounded-lg bg-slate-200/80 text-slate-600 border border-slate-200 whitespace-nowrap">
                          Absent
                        </span>
                      )}

                      {canEditRow && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            openEditModal(emp, rec);
                          }}
                          className="inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-0.5 rounded-lg bg-white border border-slate-300 text-[#0B1B3D] hover:bg-slate-100 cursor-pointer shrink-0"
                        >
                          <Pencil className="w-2.5 h-2.5 shrink-0" />
                          <span>Edit</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Bottom Line: In & Out Times + Inline Auto Out Pill */}
                  <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 pl-9 text-[11px]">
                    {rec ? (
                      <>
                        <span className="font-mono font-medium text-slate-600">
                          In: <span className="font-semibold text-slate-800">{fmtTime(rec.checkInTime)}</span>
                        </span>
                        <span className="inline-flex items-center gap-1.5 font-mono font-medium text-slate-600">
                          <span>
                            Out:{' '}
                            <span className="font-semibold text-slate-800">
                              {rec.checkOutTime ? fmtTime(rec.checkOutTime) : 'Working'}
                            </span>
                          </span>
                          {rec.autoCheckedOut && (
                            <span className="font-sans text-[10px] font-bold px-1.5 py-0.5 rounded-md bg-indigo-100 text-indigo-800 whitespace-nowrap">
                              Auto Out
                            </span>
                          )}
                        </span>
                      </>
                    ) : (
                      <span className="text-slate-400 font-medium">No check-in logged</span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );

  const renderEditModal = () => {
    if (!editingTarget) return null;
    const { emp, record } = editingTarget;
    return (
      <div
        className="fixed inset-0 z-[80] bg-slate-950/60 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4"
        onClick={() => !isSavingEdit && setEditingTarget(null)}
      >
        <div
          className="w-full sm:max-w-md bg-white rounded-t-3xl sm:rounded-3xl shadow-2xl border border-slate-200 overflow-hidden"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="bg-gradient-to-br from-[#0B1B3D] to-[#163168] px-5 py-4 text-white flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-[11px] font-bold uppercase tracking-wider text-blue-200">
                Edit Attendance
              </div>
              <h3 className="text-base font-extrabold truncate">{emp.name}</h3>
              <p className="text-xs text-blue-200 mt-0.5">
                {formatRegisterDateLabel(selectedDate)}
              </p>
            </div>
            <button
              type="button"
              disabled={isSavingEdit}
              onClick={() => setEditingTarget(null)}
              className="w-8 h-8 rounded-full bg-white/15 hover:bg-white/25 flex items-center justify-center text-white cursor-pointer shrink-0"
              aria-label="Close"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="p-5 space-y-4">
            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-2">
                Attendance Status
              </label>
              <div className="grid grid-cols-3 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setEditStatus('on_time');
                    if (!editInHHMM) setEditInHHMM('09:30');
                  }}
                  className={`py-2 px-2 rounded-xl text-xs font-bold border transition-all cursor-pointer ${
                    editStatus === 'on_time'
                      ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                      : 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100'
                  }`}
                >
                  On Time
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEditStatus('late');
                    if (!editInHHMM) setEditInHHMM('10:00');
                  }}
                  className={`py-2 px-2 rounded-xl text-xs font-bold border transition-all cursor-pointer ${
                    editStatus === 'late'
                      ? 'bg-amber-500 text-white border-amber-500 shadow-xs'
                      : 'bg-amber-50 text-amber-700 border-amber-200 hover:bg-amber-100'
                  }`}
                >
                  Late
                </button>
                <button
                  type="button"
                  onClick={() => setEditStatus('absent')}
                  className={`py-2 px-2 rounded-xl text-xs font-bold border transition-all cursor-pointer ${
                    editStatus === 'absent'
                      ? 'bg-slate-800 text-white border-slate-800 shadow-xs'
                      : 'bg-slate-100 text-slate-600 border-slate-200 hover:bg-slate-200'
                  }`}
                >
                  Absent
                </button>
              </div>
            </div>

            {editStatus !== 'absent' ? (
              <div className="space-y-3">
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                      Check-In Time (IST)
                    </label>
                    <span className="text-[10px] font-semibold text-slate-400">
                      Auto Late &gt; 9:45 AM
                    </span>
                  </div>
                  <input
                    type="time"
                    value={editInHHMM}
                    onChange={(e) => {
                      const val = e.target.value;
                      setEditInHHMM(val);
                      if (val) {
                        setEditStatus(isIstHHMMLate(val) ? 'late' : 'on_time');
                      }
                    }}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm font-mono font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                      Check-Out Time (IST)
                    </label>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setEditOutHHMM('19:00')}
                        className="text-[10px] font-bold text-blue-600 hover:text-blue-800 cursor-pointer"
                      >
                        Set 7:00 PM
                      </button>
                      {editOutHHMM && (
                        <button
                          type="button"
                          onClick={() => setEditOutHHMM('')}
                          className="text-[10px] font-bold text-slate-500 hover:text-slate-800 cursor-pointer"
                        >
                          Clear
                        </button>
                      )}
                    </div>
                  </div>
                  <input
                    type="time"
                    value={editOutHHMM}
                    onChange={(e) => setEditOutHHMM(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm font-mono font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                  {!editOutHHMM && (
                    <p className="text-[10px] text-slate-400 mt-1">
                      Leave empty if staff member is still checked in (Working).
                    </p>
                  )}
                </div>
              </div>
            ) : (
              <div className="rounded-2xl bg-slate-50 border border-slate-200 px-3.5 py-3 text-xs text-slate-600">
                {record
                  ? `Saving as Absent will remove ${emp.name}'s attendance log for ${selectedDate}.`
                  : `${emp.name} will remain marked Absent for ${selectedDate}. Tap On Time or Late above to log attendance.`}
              </div>
            )}

            {editError && (
              <div className="rounded-xl bg-rose-50 border border-rose-200 px-3 py-2 text-xs font-semibold text-rose-700">
                {editError}
              </div>
            )}

            <div className="flex items-center gap-2 pt-1">
              <button
                type="button"
                disabled={isSavingEdit}
                onClick={() => setEditingTarget(null)}
                className="flex-1 py-2.5 rounded-xl border border-slate-300 text-xs font-bold text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isSavingEdit}
                onClick={handleSaveEditModal}
                className="flex-1 py-2.5 rounded-xl bg-[#0B1B3D] hover:bg-[#142c5c] disabled:opacity-50 text-white text-xs font-bold shadow cursor-pointer"
              >
                {isSavingEdit ? 'Saving...' : 'Save Changes'}
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  };

  if (isAdmin) {
    return (
      <div className="w-full max-w-md sm:max-w-2xl lg:max-w-4xl mx-auto space-y-4 pb-6">
        {renderRegisterCard()}
        {renderEditModal()}
      </div>
    );
  }

  return (
    <div className="w-full max-w-md sm:max-w-2xl lg:max-w-7xl mx-auto space-y-4 pb-6">
      <div className="space-y-4 lg:grid lg:grid-cols-12 lg:gap-4 lg:space-y-0 lg:items-start">
        {/* ── Left Column (Desktop): Shift Hero Card & Break Log ── */}
        <div className="lg:col-span-5 space-y-4">
          {/* ── Shift Hero Card ── */}
          <div className="bg-[#0B1B3D] rounded-3xl p-5 text-white shadow-lg space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-blue-300 text-xs font-semibold uppercase tracking-wide">
                  Shift Schedule · 9:30 AM – 7:00 PM
                </p>
                <h2 className="text-lg font-extrabold text-white mt-0.5">{currentUser.name}</h2>
                <p className="text-xs text-blue-200 font-mono mt-0.5">
                  {now.toLocaleDateString('en-IN', {
                    weekday: 'short',
                    day: '2-digit',
                    month: 'short',
                    year: 'numeric',
                  })}{' '}
                  · {now.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true })}
                </p>
              </div>

              <span
                className={`px-2.5 py-1 rounded-xl text-[11px] font-bold shrink-0 ${!myTodayRecord
                  ? 'bg-slate-700 text-slate-200'
                  : myTodayRecord.checkOutTime
                    ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/30'
                    : activeBreak
                      ? 'bg-amber-500/25 text-amber-200 border border-amber-400/40'
                      : 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/30'
                  }`}
              >
                {!myTodayRecord
                  ? 'Not Checked In'
                  : myTodayRecord.checkOutTime
                    ? 'Shift Completed'
                    : activeBreak
                      ? `On ${activeBreak.label}`
                      : 'Working'}
              </span>
            </div>

            {/* Summary Counters */}
            <div className="grid grid-cols-3 gap-2.5">
              <div className="bg-white/10 rounded-2xl p-3 text-center">
                <div className="text-xs text-blue-300 font-semibold">Login (9:30 AM)</div>
                <div className="text-sm sm:text-base font-extrabold tabular-nums mt-0.5">
                  {fmtTime(myTodayRecord?.checkInTime)}
                </div>
                {myTodayRecord && (
                  <div
                    className={`text-[10px] font-bold mt-0.5 ${myTodayRecord.isLate ? 'text-amber-300' : 'text-emerald-300'
                      }`}
                  >
                    {myTodayRecord.isLate ? 'Late' : 'On Time'}
                  </div>
                )}
              </div>

              <div className="bg-white/10 rounded-2xl p-3 text-center">
                <div className="text-xs text-blue-300 font-semibold">Net Work</div>
                <div className="text-sm sm:text-base font-extrabold tabular-nums mt-0.5">
                  {myTodayRecord ? fmtDurationMs(netWorkMs(myTodayRecord)) : '--:--'}
                </div>
                <div className="text-[10px] text-blue-200 mt-0.5">
                  Break: {myTodayRecord ? fmtDurationMs(totalBreakMs(myTodayRecord)) : '00:00'}
                </div>
              </div>

              <div className="bg-white/10 rounded-2xl p-3 text-center">
                <div className="text-xs text-blue-300 font-semibold">Logout (7:00 PM)</div>
                <div className="text-sm sm:text-base font-extrabold tabular-nums mt-0.5">
                  {fmtTime(myTodayRecord?.checkOutTime)}
                </div>
                <div className="text-[10px] text-blue-200 mt-0.5">
                  {myTodayRecord?.autoCheckedOut
                    ? 'Auto Out · Shift Closed'
                    : `${myTodayRecord?.breaks.length ?? 0} break(s)`}
                </div>
              </div>
            </div>

            {/* Primary Action Buttons */}
            {!myTodayRecord ? (
              <button
                type="button"
                onClick={onCheckIn}
                className="w-full bg-emerald-600 hover:bg-emerald-500 active:bg-emerald-700 text-white font-bold py-3.5 rounded-2xl text-sm flex items-center justify-center gap-2 shadow-md transition-all cursor-pointer"
              >
                <LogIn className="w-4 h-4" />
                Check In (Start Shift)
              </button>
            ) : !myTodayRecord.checkOutTime ? (
              <div className="space-y-2.5">
                {activeBreak ? (
                  <div className="bg-amber-500/20 border border-amber-400/40 rounded-2xl p-3.5 flex items-center justify-between gap-3">
                    <div>
                      <div className="text-xs font-bold text-amber-200">
                        {activeBreak.label} in progress
                      </div>
                      <div className="text-lg font-extrabold font-mono tabular-nums text-white mt-0.5">
                        {fmtDurationMs(now.getTime() - new Date(activeBreak.startTime).getTime())}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={onEndBreak}
                      className="flex items-center gap-1.5 bg-emerald-500 hover:bg-emerald-400 text-white font-bold text-xs px-4 py-2.5 rounded-xl shadow cursor-pointer"
                    >
                      <Play className="w-3.5 h-3.5 fill-current" />
                      Resume Work
                    </button>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    {BREAK_PRESETS.map((bp) => (
                      <button
                        key={bp.type}
                        type="button"
                        onClick={() => onStartBreak(bp.type, bp.label)}
                        className="flex items-center justify-between sm:justify-center gap-2 bg-white/10 hover:bg-white/20 border border-white/15 rounded-2xl px-3 py-2.5 text-left sm:text-center transition-all cursor-pointer"
                      >
                        <div className="flex items-center gap-2">
                          {bp.icon === 'lunch' ? (
                            <Utensils className="w-4 h-4 text-amber-300 shrink-0" />
                          ) : (
                            <Coffee className="w-4 h-4 text-amber-300 shrink-0" />
                          )}
                          <div>
                            <div className="text-xs font-bold text-white leading-tight">{bp.label}</div>
                            <div className="text-[10px] text-blue-200">{bp.schedule}</div>
                          </div>
                        </div>
                      </button>
                    ))}
                  </div>
                )}

                <button
                  type="button"
                  onClick={onCheckOut}
                  className="w-full bg-rose-500 hover:bg-rose-400 active:bg-rose-600 text-white font-bold py-3 rounded-2xl text-sm flex items-center justify-center gap-2 transition-all cursor-pointer"
                >
                  <LogOut className="w-4 h-4" />
                  Check Out (End Shift · 7:00 PM)
                </button>
              </div>
            ) : (
              <div className="bg-emerald-500/20 border border-emerald-400/30 rounded-2xl p-3 text-center text-xs font-semibold text-emerald-200 flex items-center justify-center gap-2">
                <CheckCircle2 className="w-4 h-4" />
                Today&apos;s shift completed ({fmtTime(myTodayRecord.checkInTime)} – {fmtTime(myTodayRecord.checkOutTime)})
              </div>
            )}
          </div>

          {/* ── Today's Break & Lunch Log ── */}
          {myTodayRecord && myTodayRecord.breaks.length > 0 && (
            <div className="bg-white rounded-3xl border border-slate-200/90 shadow-sm p-4 sm:p-5 space-y-2.5">
              <h3 className="font-bold text-slate-900 text-sm flex items-center gap-2">
                <Clock className="w-4 h-4 text-blue-600" />
                Today&apos;s Break &amp; Lunch Log
              </h3>
              <div className="space-y-2">
                {myTodayRecord.breaks.map((b) => {
                  const durMs =
                    (b.endTime ? new Date(b.endTime).getTime() : now.getTime()) -
                    new Date(b.startTime).getTime();
                  return (
                    <div
                      key={b.id}
                      className="flex items-center justify-between p-3 rounded-2xl bg-slate-50 border border-slate-200/80 text-xs"
                    >
                      <div className="flex items-center gap-2.5">
                        {b.type === 'lunch' ? (
                          <Utensils className="w-4 h-4 text-amber-500" />
                        ) : (
                          <Coffee className="w-4 h-4 text-amber-500" />
                        )}
                        <div>
                          <div className="font-bold text-slate-900">{b.label}</div>
                          <div className="text-[11px] text-slate-500 font-mono">
                            {fmtTime(b.startTime)} – {b.endTime ? fmtTime(b.endTime) : 'Active'}
                          </div>
                        </div>
                      </div>
                      <span className="font-bold font-mono text-slate-700 bg-white border border-slate-200 px-2.5 py-1 rounded-xl">
                        {fmtDurationMs(durMs)}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

        </div>

        {/* ── Right Column (Desktop): Team Attendance & History ── */}
        <div className="lg:col-span-7 space-y-4">
          {/* ── Permitted Manager: Team Attendance Register ── */}
          {canSeeTeamRegister && renderRegisterCard()}

          {/* ── Personal Attendance History ── */}
          {myHistory.length > 0 && (
            <div className="bg-white rounded-3xl border border-slate-200/90 shadow-sm p-4 sm:p-5 space-y-2.5">
              <div className="flex items-center justify-between">
                <h3 className="font-bold text-slate-900 text-sm">My Attendance History</h3>
                {!canSeeTeamRegister && (
                  <button
                    type="button"
                    onClick={handleExportCsv}
                    className="flex items-center gap-1 text-[11px] font-bold px-2.5 py-1 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 cursor-pointer"
                  >
                    <Download className="w-3 h-3" />
                    CSV
                  </button>
                )}
              </div>
              <div className="space-y-2 lg:grid lg:grid-cols-2 lg:gap-2.5 lg:space-y-0">
                {myHistory.map((r) => (
                  <div
                    key={r.id}
                    className="flex items-center justify-between p-3 rounded-2xl bg-slate-50 border border-slate-200/80 text-xs"
                  >
                    <div>
                      <div className="font-bold text-slate-900">{r.date}</div>
                      <div className="text-[11px] text-slate-500 font-mono">
                        {fmtTime(r.checkInTime)} – {r.checkOutTime ? fmtTime(r.checkOutTime) : 'Working'} ·{' '}
                        {r.breaks.length} break(s)
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="flex items-center justify-end gap-1 flex-wrap">
                        {r.autoCheckedOut && (
                          <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-lg bg-indigo-50 text-indigo-700 border border-indigo-200">
                            Auto Out
                          </span>
                        )}
                        <span
                          className={`text-[10px] font-bold px-2 py-0.5 rounded-lg border ${r.isLate
                            ? 'bg-amber-50 text-amber-700 border-amber-200'
                            : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            }`}
                        >
                          {r.isLate ? 'Late' : 'On Time'}
                        </span>
                      </div>
                      <div className="text-[11px] font-bold text-slate-700 mt-1 tabular-nums">
                        {fmtDurationMs(netWorkMs(r))}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
      {renderEditModal()}
    </div>
  );
}
