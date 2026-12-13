'use client';

import React, { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';

export interface CustomSelectOption {
  value: string;
  label: string;
  avatar?: string;
}

interface CustomSelectProps {
  value: string;
  options: CustomSelectOption[];
  onChange: (value: string) => void;
  placeholder?: string;
  menuTitle?: string;
  ariaLabel?: string;
  buttonLabel?: string;
  buttonClassName?: string;
  menuAlign?: 'left' | 'right';
  menuWidthClass?: string;
  menuPlacement?: 'bottom' | 'top';
}

/**
 * Custom white-and-navy dropdown replacing native OS <select> popups across
 * desktop browsers and Android WebView.
 */
export default function CustomSelect({
  value,
  options,
  onChange,
  placeholder = 'Select…',
  menuTitle,
  ariaLabel,
  buttonLabel,
  buttonClassName,
  menuAlign = 'left',
  menuWidthClass = 'w-full min-w-[180px]',
  menuPlacement = 'bottom',
}: CustomSelectProps) {
  const [open, setOpen] = useState(false);
  const boxRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent | TouchEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) {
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
  }, [open]);

  const selected = options.find((opt) => opt.value === value);
  const displayText = buttonLabel || selected?.label || placeholder;

  return (
    <div ref={boxRef} className={`relative ${open ? 'z-50' : ''}`}>
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-label={ariaLabel}
        aria-expanded={open}
        className={
          buttonClassName ||
          `w-full flex items-center justify-between gap-2 border rounded-xl px-3 py-2 text-xs font-bold transition-all cursor-pointer ${
            open
              ? 'border-blue-500 ring-2 ring-blue-500/20 bg-white text-slate-900'
              : 'border-slate-200 hover:border-slate-300 bg-slate-50 text-slate-800'
          }`
        }
      >
        <span className="truncate">{displayText}</span>
        <ChevronDown
          className={`w-3.5 h-3.5 text-slate-400 shrink-0 transition-transform ${
            open ? 'rotate-180 text-blue-600' : ''
          }`}
        />
      </button>

      {open && (
        <div
          className={`absolute ${menuAlign === 'right' ? 'right-0' : 'left-0'} ${
            menuPlacement === 'top' ? 'bottom-full mb-1.5' : 'top-full mt-1.5'
          } ${menuWidthClass} bg-white rounded-2xl border border-slate-200 shadow-2xl p-1.5 z-50 max-h-60 overflow-y-auto text-left`}
        >
          {menuTitle && (
            <div className="px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
              {menuTitle}
            </div>
          )}
          {options.map((opt) => {
            const active = opt.value === value;
            return (
              <button
                key={opt.value}
                type="button"
                onClick={() => {
                  setOpen(false);
                  if (!active) onChange(opt.value);
                }}
                className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl text-xs transition-colors cursor-pointer ${
                  active
                    ? 'bg-blue-50 text-blue-700 font-bold'
                    : 'text-slate-700 hover:bg-slate-50 font-semibold'
                }`}
              >
                <span className="flex items-center gap-2 min-w-0">
                  {opt.avatar && (
                    <span
                      className={`w-5 h-5 rounded-full text-[9px] font-extrabold flex items-center justify-center shrink-0 ${
                        active ? 'bg-[#0B1B3D] text-white' : 'bg-slate-200 text-slate-700'
                      }`}
                    >
                      {opt.avatar.slice(0, 2).toUpperCase()}
                    </span>
                  )}
                  <span className="truncate">{opt.label}</span>
                </span>
                {active && <Check className="w-3.5 h-3.5 text-blue-600 shrink-0" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
