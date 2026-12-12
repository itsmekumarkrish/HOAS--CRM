'use client';

import React, { useEffect, useState } from 'react';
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
  Users,
} from 'lucide-react';
import { AttendanceRecord, BreakType, CRMUser } from '@/types/crm';
import { toIstIsoDate } from '@/lib/dateFilter';
import { getManagedTeamMembers, hasManagerPermission } from '@/lib/permissions';
import UserAvatar from '@/components/UserAvatar';

interface RunoAttendanceViewProps {
  currentUser: CRMUser;
  allUsers: CRMUser[];
  records: AttendanceRecord[];
  onCheckIn: () => void;
  onStartBreak: (type: BreakType, label: string) => void;
  onEndBreak: () => void;
  onCheckOut: () => void;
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

export default function RunoAttendanceView({
  currentUser,
  allUsers,
  records,
  onCheckIn,
  onStartBreak,
  onEndBreak,
  onCheckOut,
}: RunoAttendanceViewProps) {
  const [now, setNow] = useState(() => new Date());
  const todayStr = toIstIsoDate(now);
  const isAdmin = currentUser.role === 'admin';
  const canViewTeamAttendance = hasManagerPermission(currentUser, 'viewTeamAttendance');
  const visibleTeamUsers = isAdmin
    ? allUsers.filter((u) => u.role !== 'admin')
    : canViewTeamAttendance
    ? getManagedTeamMembers(currentUser, allUsers)
    : [];
  const teamMemberIds = new Set<string>([currentUser.id, ...visibleTeamUsers.map((u) => u.id)]);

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
    const end = rec.checkOutTime ? new Date(rec.checkOutTime).getTime() : now.getTime();
    return Math.max(0, end - start - totalBreakMs(rec));
  };

  const myHistory = records
    .filter((r) => r.userId === currentUser.id)
    .sort((a, b) => b.date.localeCompare(a.date));

  const todayAllRecords = records.filter((r) => r.date === todayStr && teamMemberIds.has(r.userId));
  const scopedExportRecords = isAdmin
    ? records
    : canViewTeamAttendance
    ? records.filter((r) => teamMemberIds.has(r.userId))
    : myHistory;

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
    a.download = `HOAS_Attendance_${todayStr}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="w-full max-w-md sm:max-w-2xl lg:max-w-7xl mx-auto space-y-4 pb-6">
      <div className="space-y-4 lg:grid lg:grid-cols-12 lg:gap-4 lg:space-y-0 lg:items-start">
        {/* ── Left Column (Desktop): Shift Hero Card & Break Log ── */}
        <div className="lg:col-span-5 space-y-4">
          {/* ── Shift Hero Card (Cloud Blue Light) ── */}
          <div className="bg-gradient-to-br from-white via-blue-50/70 to-blue-100/60 border border-blue-200 rounded-3xl p-5 text-slate-900 shadow-xs space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-blue-700 text-xs font-semibold uppercase tracking-wide">
                  Shift Schedule · 9:30 AM – 7:00 PM
                </p>
                <h2 className="text-lg font-extrabold text-slate-900 mt-0.5">{currentUser.name}</h2>
                <p className="text-xs text-slate-600 font-mono mt-0.5">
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
                  ? 'bg-slate-200 text-slate-700'
                  : myTodayRecord.checkOutTime
                    ? 'bg-emerald-100 text-emerald-800 border border-emerald-200'
                    : activeBreak
                      ? 'bg-amber-100 text-amber-800 border border-amber-200'
                      : 'bg-emerald-100 text-emerald-800 border border-emerald-200'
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
              <div className="bg-white/90 border border-blue-100 rounded-2xl p-3 text-center shadow-2xs">
                <div className="text-xs text-blue-700 font-semibold">Login (9:30 AM)</div>
                <div className="text-sm sm:text-base font-extrabold text-slate-900 tabular-nums mt-0.5">
                  {fmtTime(myTodayRecord?.checkInTime)}
                </div>
                {myTodayRecord && (
                  <div
                    className={`text-[10px] font-bold mt-0.5 ${myTodayRecord.isLate ? 'text-amber-700' : 'text-emerald-700'
                      }`}
                  >
                    {myTodayRecord.isLate ? 'Late' : 'On Time'}
                  </div>
                )}
              </div>

              <div className="bg-white/90 border border-blue-100 rounded-2xl p-3 text-center shadow-2xs">
                <div className="text-xs text-blue-700 font-semibold">Net Work</div>
                <div className="text-sm sm:text-base font-extrabold text-slate-900 tabular-nums mt-0.5">
                  {myTodayRecord ? fmtDurationMs(netWorkMs(myTodayRecord)) : '--:--'}
                </div>
                <div className="text-[10px] text-slate-500 mt-0.5">
                  Break: {myTodayRecord ? fmtDurationMs(totalBreakMs(myTodayRecord)) : '00:00'}
                </div>
              </div>

              <div className="bg-white/90 border border-blue-100 rounded-2xl p-3 text-center shadow-2xs">
                <div className="text-xs text-blue-700 font-semibold">Logout (7:00 PM)</div>
                <div className="text-sm sm:text-base font-extrabold text-slate-900 tabular-nums mt-0.5">
                  {fmtTime(myTodayRecord?.checkOutTime)}
                </div>
                <div className="text-[10px] text-slate-500 mt-0.5">
                  {myTodayRecord?.breaks.length ?? 0} break(s)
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
                  <div className="bg-amber-50 border border-amber-200 rounded-2xl p-3.5 flex items-center justify-between gap-3">
                    <div>
                      <div className="text-xs font-bold text-amber-800">
                        {activeBreak.label} in progress
                      </div>
                      <div className="text-lg font-extrabold font-mono tabular-nums text-amber-900 mt-0.5">
                        {fmtDurationMs(now.getTime() - new Date(activeBreak.startTime).getTime())}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={onEndBreak}
                      className="flex items-center gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs px-4 py-2.5 rounded-xl shadow cursor-pointer"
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
                        className="flex items-center justify-between sm:justify-center gap-2 bg-white hover:bg-blue-50 border border-blue-200 rounded-2xl px-3 py-2.5 text-left sm:text-center transition-all cursor-pointer shadow-2xs"
                      >
                        <div className="flex items-center gap-2">
                          {bp.icon === 'lunch' ? (
                            <Utensils className="w-4 h-4 text-amber-600 shrink-0" />
                          ) : (
                            <Coffee className="w-4 h-4 text-amber-600 shrink-0" />
                          )}
                          <div>
                            <div className="text-xs font-bold text-slate-900 leading-tight">{bp.label}</div>
                            <div className="text-[10px] text-slate-500">{bp.schedule}</div>
                          </div>
                        </div>
                      </button>
                    ))}
                  </div>
                )}

                <button
                  type="button"
                  onClick={onCheckOut}
                  className="w-full bg-rose-600 hover:bg-rose-700 active:bg-rose-800 text-white font-bold py-3 rounded-2xl text-sm flex items-center justify-center gap-2 transition-all cursor-pointer shadow-xs"
                >
                  <LogOut className="w-4 h-4" />
                  Check Out (End Shift · 7:00 PM)
                </button>
              </div>
            ) : (
              <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-3 text-center text-xs font-semibold text-emerald-800 flex items-center justify-center gap-2">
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
          {/* ── Admin / Permitted Manager: Team Attendance Today ── */}
          {canViewTeamAttendance && (
            <div className="bg-white rounded-3xl border border-slate-200/90 shadow-sm p-4 sm:p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-bold text-slate-900 text-sm flex items-center gap-2">
                  <Users className="w-4 h-4 text-blue-600" />
                  Team Attendance Today ({todayAllRecords.length}/{visibleTeamUsers.length})
                </h3>
                <button
                  type="button"
                  onClick={handleExportCsv}
                  className="flex items-center gap-1.5 text-xs font-bold px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  Export CSV
                </button>
              </div>

              <div className="space-y-2 lg:grid lg:grid-cols-2 lg:gap-2.5 lg:space-y-0">
                {visibleTeamUsers.map((emp) => {
                    const rec = todayAllRecords.find((r) => r.userId === emp.id);
                    const empActiveBreak = rec?.breaks.find((b) => !b.endTime);
                    return (
                      <div
                        key={emp.id}
                        className="flex items-center justify-between p-3 rounded-2xl bg-slate-50 border border-slate-200/80 gap-2"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <UserAvatar
                            name={emp.name}
                            avatar={emp.avatar}
                            photoUrl={emp.photoUrl}
                            sizeClass="w-8 h-8 text-[11px]"
                          />
                          <div className="min-w-0">
                            <div className="font-bold text-slate-900 text-xs truncate">{emp.name}</div>
                            <div className="text-[11px] text-slate-500 font-mono">
                              {rec
                                ? `In: ${fmtTime(rec.checkInTime)}${rec.checkOutTime ? ` · Out: ${fmtTime(rec.checkOutTime)}` : ''
                                }`
                                : 'Not checked in yet'}
                            </div>
                          </div>
                        </div>

                        <div className="shrink-0 flex items-center gap-1.5">
                          {empActiveBreak && (
                            <span className="text-[10px] font-bold px-2 py-0.5 rounded-lg bg-amber-50 text-amber-700 border border-amber-200">
                              {empActiveBreak.label}
                            </span>
                          )}
                          {rec ? (
                            <span
                              className={`text-[10px] font-bold px-2 py-0.5 rounded-lg border flex items-center gap-1 ${rec.isLate
                                ? 'bg-amber-50 text-amber-700 border-amber-200'
                                : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                }`}
                            >
                              {rec.isLate && <AlertTriangle className="w-2.5 h-2.5" />}
                              {rec.isLate ? 'Late' : 'On Time'}
                            </span>
                          ) : (
                            <span className="text-[10px] font-bold px-2 py-0.5 rounded-lg bg-slate-100 text-slate-500 border border-slate-200">
                              Absent
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })}
              </div>
            </div>
          )}

          {/* ── Personal Attendance History ── */}
          {myHistory.length > 0 && (
            <div className="bg-white rounded-3xl border border-slate-200/90 shadow-sm p-4 sm:p-5 space-y-2.5">
              <div className="flex items-center justify-between">
                <h3 className="font-bold text-slate-900 text-sm">My Attendance History</h3>
                {!canViewTeamAttendance && (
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
                      <span
                        className={`text-[10px] font-bold px-2 py-0.5 rounded-lg border ${r.isLate
                          ? 'bg-amber-50 text-amber-700 border-amber-200'
                          : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                          }`}
                      >
                        {r.isLate ? 'Late' : 'On Time'}
                      </span>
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
    </div>
  );
}
