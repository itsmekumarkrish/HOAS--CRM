'use client';

import React from 'react';
import { ShieldCheck } from 'lucide-react';

interface TrustScoreBarProps {
  score?: number | null;
  compact?: boolean;
  label?: string;
  showUnmarked?: boolean;
  hideValue?: boolean;
  hideBar?: boolean;
  className?: string;
}

export function getTrustScoreMeta(score?: number | null): {
  label: string;
  barClass: string;
  badgeClass: string;
  textClass: string;
  fillHex: string;
} {
  if (score === undefined || score === null || !Number.isFinite(score)) {
    return {
      label: 'Not marked',
      barClass: 'bg-slate-300',
      badgeClass: 'bg-slate-100 text-slate-500 border-slate-200',
      textClass: 'text-slate-500',
      fillHex: '#94A3B8',
    };
  }
  const safe = Math.max(0, Math.min(100, Math.round(score)));
  if (safe >= 70) {
    return {
      label: 'High Trust',
      barClass: 'bg-emerald-500',
      badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
      textClass: 'text-emerald-700',
      fillHex: '#10B981',
    };
  }
  if (safe >= 40) {
    return {
      label: 'Medium Trust',
      barClass: 'bg-amber-500',
      badgeClass: 'bg-amber-50 text-amber-700 border-amber-200',
      textClass: 'text-amber-700',
      fillHex: '#F59E0B',
    };
  }
  return {
    label: 'Low Trust',
    barClass: 'bg-rose-500',
    badgeClass: 'bg-rose-50 text-rose-700 border-rose-200',
    textClass: 'text-rose-700',
    fillHex: '#F43F5E',
  };
}

export default function TrustScoreBar({
  score,
  compact = false,
  label = 'Trust Score',
  showUnmarked = false,
  hideValue = false,
  hideBar = false,
  className = '',
}: TrustScoreBarProps) {
  const hasScore = score !== undefined && score !== null && Number.isFinite(score);
  if (!hasScore && !showUnmarked) return null;

  const safeScore = hasScore ? Math.max(0, Math.min(100, Math.round(score as number))) : 0;
  const meta = getTrustScoreMeta(hasScore ? safeScore : null);

  if (compact) {
    return (
      <div className={`inline-flex items-center gap-1.5 ${hideValue ? '' : 'min-w-[88px]'} ${className}`}>
        <span className="text-[10px] font-bold text-slate-400 uppercase tracking-tight shrink-0">
          Trust
        </span>
        <div className="w-12 h-1.5 rounded-full bg-slate-200/80 overflow-hidden shrink-0">
          <div
            className={`h-full rounded-full transition-all duration-300 ${meta.barClass}`}
            style={{ width: `${hasScore ? Math.max(safeScore, 6) : 0}%` }}
          />
        </div>
        {!hideValue && (
          <span className={`text-[10px] font-extrabold tabular-nums shrink-0 ${meta.textClass}`}>
            {hasScore ? `${safeScore}%` : '—'}
          </span>
        )}
      </div>
    );
  }

  return (
    <div className={`space-y-1.5 ${className}`}>
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="inline-flex items-center gap-1.5 font-bold text-slate-700">
          <ShieldCheck className={`w-3.5 h-3.5 ${meta.textClass}`} />
          {label}
        </span>
        <div className="flex items-center gap-1.5">
          <span
            className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${meta.badgeClass}`}
          >
            {meta.label}
          </span>
          <span className={`text-xs font-extrabold tabular-nums ${meta.textClass}`}>
            {hasScore ? `${safeScore}%` : '—'}
          </span>
        </div>
      </div>
      {!hideBar && (
        <div className="w-full h-2 rounded-full bg-slate-200/80 overflow-hidden">
          <div
            className={`h-full rounded-full transition-all duration-300 ${meta.barClass}`}
            style={{ width: `${hasScore ? Math.max(safeScore, 4) : 0}%` }}
          />
        </div>
      )}
    </div>
  );
}
