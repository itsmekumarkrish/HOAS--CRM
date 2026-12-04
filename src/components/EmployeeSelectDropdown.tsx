'use client';

import React, { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, UserCheck } from 'lucide-react';
import { CRMUser } from '@/types/crm';
import { PRESENCE_BADGE, resolveEffectivePresence } from '@/lib/presence';
import UserAvatar from '@/components/UserAvatar';

interface EmployeeSelectDropdownProps {
  users: CRMUser[];
  value: string;
  onChange: (userId: string) => void;
  label?: string;
  placeholder?: string;
  accent?: 'purple' | 'blue';
}

export default function EmployeeSelectDropdown({
  users,
  value,
  onChange,
  label,
  placeholder = 'Select employee...',
  accent = 'purple',
}: EmployeeSelectDropdownProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const activeUsers = users.filter((u) => u.isActive);
  const selected =
    activeUsers.find((u) => u.id === value) ||
    users.find((u) => u.id === value) ||
    activeUsers[0];

  useEffect(() => {
    const handleOutside = (e: MouseEvent | TouchEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('touchstart', handleOutside);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('touchstart', handleOutside);
      document.removeEventListener('keydown', handleKey);
    };
  }, []);

  const ringClass =
    accent === 'purple'
      ? open
        ? 'border-purple-500 ring-2 ring-purple-500/20 bg-white'
        : 'border-slate-200 hover:border-purple-300 bg-slate-50/70'
      : open
      ? 'border-blue-500 ring-2 ring-blue-500/20 bg-white'
      : 'border-slate-200 hover:border-blue-300 bg-slate-50/70';

  const selectedBg =
    accent === 'purple' ? 'bg-purple-50 text-purple-800' : 'bg-blue-50 text-blue-800';
  const checkColor = accent === 'purple' ? 'text-purple-600' : 'text-blue-600';

  const nowMs = Date.now();
  const selectedPresence = selected ? resolveEffectivePresence(selected, nowMs) : 'offline';
  const selectedBadge = PRESENCE_BADGE[selectedPresence];

  return (
    <div className="relative" ref={containerRef}>
      {label && (
        <label className="text-[11px] font-bold text-slate-600 flex items-center gap-1.5 mb-1.5">
          <UserCheck className={`w-3.5 h-3.5 ${accent === 'purple' ? 'text-purple-600' : 'text-blue-600'}`} />
          <span>{label}</span>
        </label>
      )}

      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className={`w-full flex items-center justify-between gap-2.5 rounded-2xl border px-3 py-2.5 text-left transition-all cursor-pointer ${ringClass}`}
      >
        {selected ? (
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="relative shrink-0">
              <UserAvatar
                name={selected.name}
                avatar={selected.avatar}
                photoUrl={selected.photoUrl}
                sizeClass="w-8 h-8 text-[11px]"
                fallbackClass="bg-[#0B1B3D] text-white"
              />
              <span
                className={`absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full border-2 border-white ${selectedBadge.dotClass}`}
              />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="text-xs font-bold text-slate-900 truncate">{selected.name}</span>
                <span
                  className={`text-[9px] font-bold uppercase px-1.5 py-0.5 rounded-md ${
                    selected.role === 'admin'
                      ? 'bg-slate-200 text-slate-700'
                      : selected.role === 'manager'
                      ? 'bg-indigo-100 text-indigo-700'
                      : 'bg-purple-100 text-purple-700'
                  }`}
                >
                  {selected.role === 'admin'
                    ? 'Admin'
                    : selected.role === 'manager'
                    ? 'Manager'
                    : selected.designation || 'Staff'}
                </span>
              </div>
              <div className={`text-[10px] font-semibold ${selectedBadge.textClass}`}>
                {selectedBadge.label}
              </div>
            </div>
          </div>
        ) : (
          <span className="text-xs text-slate-400 font-medium">{placeholder}</span>
        )}

        <ChevronDown
          className={`w-4 h-4 text-slate-400 shrink-0 transition-transform ${open ? 'rotate-180' : ''}`}
        />
      </button>

      {open && (
        <div className="absolute left-0 right-0 mt-1.5 bg-white rounded-2xl border border-slate-200 shadow-2xl p-1.5 z-[90] max-h-60 overflow-y-auto">
          <div className="px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
            Select Team Member
          </div>
          {activeUsers.map((u) => {
            const isSelected = u.id === selected?.id;
            const presence = resolveEffectivePresence(u, nowMs);
            const badge = PRESENCE_BADGE[presence];
            return (
              <button
                key={u.id}
                type="button"
                onClick={() => {
                  onChange(u.id);
                  setOpen(false);
                }}
                className={`w-full flex items-center justify-between gap-2.5 px-2.5 py-2 rounded-xl text-left transition-colors cursor-pointer ${
                  isSelected ? `${selectedBg} font-bold` : 'text-slate-700 hover:bg-slate-50'
                }`}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="relative shrink-0">
                    <UserAvatar
                      name={u.name}
                      avatar={u.avatar}
                      photoUrl={u.photoUrl}
                      sizeClass="w-7 h-7 text-[10px]"
                      fallbackClass={
                        isSelected ? 'bg-[#0B1B3D] text-white' : 'bg-slate-200 text-slate-700'
                      }
                    />
                    <span
                      className={`absolute -bottom-0.5 -right-0.5 w-2 h-2 rounded-full border border-white ${badge.dotClass}`}
                    />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="text-xs font-semibold truncate">{u.name}</span>
                      {u.role === 'admin' && (
                        <span className="text-[9px] font-bold uppercase px-1.5 py-0.2 rounded bg-slate-200 text-slate-600">
                          Admin
                        </span>
                      )}
                      {u.role === 'manager' && (
                        <span className="text-[9px] font-bold uppercase px-1.5 py-0.2 rounded bg-indigo-100 text-indigo-700">
                          Manager
                        </span>
                      )}
                    </div>
                    <div className="text-[10px] text-slate-500 truncate">
                      {u.designation ||
                        (u.role === 'admin'
                          ? 'Admin Manager'
                          : u.role === 'manager'
                          ? 'Team Manager'
                          : 'Field / Telecaller')}{' '}
                      · <span className={badge.textClass}>{badge.label}</span>
                    </div>
                  </div>
                </div>
                {isSelected && <Check className={`w-4 h-4 shrink-0 ${checkColor}`} />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
