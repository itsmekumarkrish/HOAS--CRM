'use client';

import React, { useMemo, useRef, useState } from 'react';
import {
  FileText,
  Upload,
  CheckCircle2,
  ExternalLink,
  Clock,
  Send,
  User,
  Archive,
  RotateCcw,
  Trash2,
  ChevronRight,
  Search,
  X,
  History,
} from 'lucide-react';
import { InvoiceRequest } from '@/types/crm';

interface AdminRequestsBoxProps {
  requests: InvoiceRequest[];
  isAdmin?: boolean;
  onUploadInvoice?: (requestId: string, file: File, markSent?: boolean) => Promise<void> | void;
  onMarkInvoiceSent?: (requestId: string) => Promise<void> | void;
  onArchiveRequest?: (requestId: string) => Promise<void> | void;
  onRestoreRequest?: (requestId: string) => Promise<void> | void;
  onArchiveAllSent?: () => Promise<void> | void;
  onDeleteRequest?: (requestId: string) => Promise<void> | void;
  onViewHistory?: (target: { name?: string; phone: string }) => void;
  compact?: boolean;
}

type ActiveRequestsFilter = 'all' | 'pending' | 'uploaded';
type HistoryModalFilter = 'all' | 'cleared' | 'sent';

export default function AdminRequestsBox({
  requests,
  isAdmin = false,
  onUploadInvoice,
  onMarkInvoiceSent,
  onArchiveRequest,
  onRestoreRequest,
  onArchiveAllSent,
  onDeleteRequest,
  onViewHistory,
  compact = false,
}: AdminRequestsBoxProps) {
  const [filter, setFilter] = useState<ActiveRequestsFilter>('all');
  const [isHistoryOpen, setIsHistoryOpen] = useState(false);
  const [historyFilter, setHistoryFilter] = useState<HistoryModalFilter>('all');
  const [historySearch, setHistorySearch] = useState('');
  const [uploadingId, setUploadingId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [clearingAll, setClearingAll] = useState(false);
  const fileInputRefs = useRef<Record<string, HTMLInputElement | null>>({});

  const activeRequests = useMemo(() => requests.filter((r) => !r.archivedAt), [requests]);
  const historyRequests = useMemo(
    () => requests.filter((r) => Boolean(r.archivedAt) || r.status === 'sent'),
    [requests]
  );

  const pendingCount = activeRequests.filter((r) => r.status === 'pending').length;
  const uploadedCount = activeRequests.filter((r) => r.status === 'uploaded').length;
  const activeSentCount = activeRequests.filter((r) => r.status === 'sent').length;
  const actionNeededCount = pendingCount + uploadedCount;

  const filteredActive = useMemo(() => {
    if (filter === 'all') return activeRequests;
    return activeRequests.filter((r) => r.status === filter);
  }, [activeRequests, filter]);

  const filteredHistory = useMemo(() => {
    const q = historySearch.trim().toLowerCase();
    return historyRequests.filter((req) => {
      if (historyFilter === 'cleared' && !req.archivedAt) return false;
      if (historyFilter === 'sent' && (req.status !== 'sent' || Boolean(req.archivedAt))) return false;
      if (!q) return true;
      return (
        req.customerName.toLowerCase().includes(q) ||
        req.customerPhone.toLowerCase().includes(q) ||
        (req.customerEmail || '').toLowerCase().includes(q) ||
        (req.paymentRef || '').toLowerCase().includes(q) ||
        req.requestedByName.toLowerCase().includes(q) ||
        (req.sentBy || '').toLowerCase().includes(q)
      );
    });
  }, [historyRequests, historyFilter, historySearch]);

  const handleFileChange = async (reqId: string, e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !onUploadInvoice) return;
    setUploadingId(reqId);
    try {
      await onUploadInvoice(reqId, file, false);
    } finally {
      setUploadingId(null);
    }
  };

  const handleArchiveAllSentClick = async () => {
    if (!onArchiveAllSent || activeSentCount === 0 || clearingAll) return;
    setClearingAll(true);
    try {
      await onArchiveAllSent();
    } finally {
      setClearingAll(false);
    }
  };

  const handleActionWithBusy = async (reqId: string, fn?: (id: string) => Promise<void> | void) => {
    if (!fn || busyId === reqId) return;
    setBusyId(reqId);
    try {
      await fn(reqId);
    } finally {
      setBusyId(null);
      setConfirmDeleteId((prev) => (prev === reqId ? null : prev));
    }
  };

  const formatShortDate = (iso?: string) => {
    if (!iso) return '';
    return new Date(iso).toLocaleString('en-IN', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    });
  };

  return (
    <>
      <div className="bg-white rounded-3xl lg:rounded-2xl border border-slate-200/90 shadow-sm lg:shadow-2xs p-4 sm:p-5 lg:p-4 flex flex-col h-full">
        {/* Header Row matching Today's Follow-ups & Employee Report */}
        <div className="flex items-start justify-between gap-2 mb-3">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-7 h-7 rounded-xl bg-blue-50 border border-blue-100 flex items-center justify-center shrink-0">
              <FileText className="w-3.5 h-3.5 text-blue-600" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="font-bold text-slate-900 text-sm leading-tight">Requests</h3>
                {actionNeededCount > 0 ? (
                  <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 border border-amber-200 text-[10px] font-extrabold leading-none">
                    {pendingCount > 0 ? `${pendingCount} Pending` : `${uploadedCount} To Send`}
                  </span>
                ) : activeRequests.length > 0 ? (
                  <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-bold leading-none">
                    All Sent ✓
                  </span>
                ) : null}
                {activeSentCount > 0 && onArchiveAllSent && (
                  <button
                    type="button"
                    disabled={clearingAll}
                    onClick={handleArchiveAllSentClick}
                    title="Clear all Sent cards from Home (kept in History)"
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-100 hover:bg-slate-200 border border-slate-200 text-slate-700 text-[10px] font-bold transition-colors cursor-pointer disabled:opacity-50"
                  >
                    <Archive className="w-2.5 h-2.5" />
                    {clearingAll ? 'Clearing…' : 'Clear Sent'}
                  </button>
                )}
              </div>
              <p className="text-[10px] text-slate-400 font-medium leading-tight mt-0.5">
                Payment Invoice Requests
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              setConfirmDeleteId(null);
              setIsHistoryOpen(true);
            }}
            className="inline-flex items-center gap-0.5 text-[11px] font-bold text-blue-600 hover:text-blue-700 cursor-pointer shrink-0 pt-0.5 whitespace-nowrap"
          >
            <span>History{historyRequests.length > 0 ? ` (${historyRequests.length})` : ''}</span>
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Compact 3-pill Active Queue Filter */}
        <div className="mb-3">
          <div className="inline-flex items-center bg-slate-100/90 p-0.5 rounded-xl border border-slate-200/60 overflow-x-auto max-w-full">
            {(['all', 'pending', 'uploaded'] as const).map((key) => {
              const count =
                key === 'all'
                  ? activeRequests.length
                  : activeRequests.filter((r) => r.status === key).length;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => {
                    setConfirmDeleteId(null);
                    setFilter(key);
                  }}
                  className={`px-2.5 py-1 rounded-lg text-[10px] font-bold transition-all cursor-pointer whitespace-nowrap ${
                    filter === key
                      ? 'bg-blue-600 text-white shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {key === 'pending'
                    ? 'Pending'
                    : key === 'uploaded'
                    ? 'Uploaded'
                    : 'All'}{' '}
                  <span className="opacity-75">({count})</span>
                </button>
              );
            })}
          </div>
        </div>

        {filteredActive.length === 0 ? (
          <div className="text-center py-6 bg-slate-50/70 rounded-2xl border border-dashed border-slate-200 text-xs text-slate-400">
            No pending invoice requests.
          </div>
        ) : (
          <div className={`grid grid-cols-1 ${compact ? '' : 'lg:grid-cols-2'} gap-3`}>
            {filteredActive.map((req) => {
              const isUploading = uploadingId === req.id;
              const isBusy = busyId === req.id;
              const isConfirmingDelete = confirmDeleteId === req.id;
              const statusCfg =
                req.status === 'sent'
                  ? {
                      label: 'Invoice Sent ✓',
                      badge: 'bg-emerald-50 text-emerald-700 border-emerald-200',
                      bar: 'bg-emerald-500',
                    }
                  : req.status === 'uploaded'
                  ? {
                      label: 'Invoice Ready',
                      badge: 'bg-blue-50 text-blue-700 border-blue-200',
                      bar: 'bg-blue-500',
                    }
                  : {
                      label: 'Requested',
                      badge: 'bg-amber-50 text-amber-800 border-amber-200',
                      bar: 'bg-amber-500',
                    };

              return (
                <div
                  key={req.id}
                  className="relative overflow-hidden bg-white rounded-2xl border border-slate-200/90 pl-4 pr-3.5 py-3.5 space-y-2.5 shadow-2xs"
                >
                  <span className={`absolute left-0 top-3 bottom-3 w-1 rounded-r-full ${statusCfg.bar}`} />
                  {/* Row 1: Customer Name, Amount & Status */}
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <button
                          type="button"
                          onClick={() =>
                            onViewHistory?.({
                              name: req.customerName,
                              phone: req.customerPhone,
                            })
                          }
                          className="font-bold text-slate-900 hover:text-blue-600 text-sm truncate cursor-pointer"
                        >
                          {req.customerName}
                        </button>
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 shrink-0">
                          {req.amountLabel}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-500 mt-0.5 flex items-center gap-1.5 flex-wrap">
                        <span className="font-mono font-semibold text-slate-700">
                          {req.customerPhone}
                        </span>
                        {req.customerEmail && (
                          <>
                            <span className="text-slate-300">·</span>
                            <span className="truncate max-w-[180px]">{req.customerEmail}</span>
                          </>
                        )}
                      </div>
                    </div>
                    <span
                      className={`text-[10px] font-extrabold px-2 py-0.5 rounded-full border shrink-0 ${statusCfg.badge}`}
                    >
                      {statusCfg.label}
                    </span>
                  </div>

                  {/* Row 2: Compact Meta + Payment Proof Box */}
                  <div className="bg-slate-50/90 border border-slate-200/70 rounded-xl px-2.5 py-2 space-y-1.5 text-[11px]">
                    <div className="flex items-center justify-between gap-2 text-[10px] text-slate-500 flex-wrap">
                      <span className="inline-flex items-center gap-1 font-semibold text-slate-700">
                        <User className="w-3 h-3 text-slate-400 shrink-0" />
                        By {req.requestedByName}
                      </span>
                      <span className="inline-flex items-center gap-1 shrink-0">
                        <Clock className="w-3 h-3 text-slate-400 shrink-0" />
                        {formatShortDate(req.createdAt)}
                      </span>
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-slate-200/60 flex-wrap">
                      <div className="min-w-0">
                        <span className="text-[10px] text-slate-500 font-semibold">Ref / UTR: </span>
                        {req.paymentRef ? (
                          <span className="font-mono font-bold text-blue-700 text-[11px] break-all">
                            {req.paymentRef}
                          </span>
                        ) : (
                          <span className="text-[10px] text-slate-400 italic">Not entered</span>
                        )}
                      </div>

                      {req.paymentScreenshotUrl ? (
                        <a
                          href={req.paymentScreenshotUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-blue-50 hover:bg-blue-100 border border-blue-200 text-blue-700 text-[10px] font-bold shrink-0"
                        >
                          <ExternalLink className="w-2.5 h-2.5" />
                          Screenshot
                        </a>
                      ) : (
                        <span className="text-[10px] text-slate-400 italic shrink-0">
                          No screenshot
                        </span>
                      )}
                    </div>

                    {req.notes && (
                      <div className="text-[11px] text-slate-600 pt-1 border-t border-slate-200/60">
                        {req.notes}
                      </div>
                    )}
                  </div>

                  {/* Row 3: Full-Width Balanced Accounts Actions */}
                  <input
                    ref={(el) => {
                      fileInputRefs.current[req.id] = el;
                    }}
                    type="file"
                    accept="application/pdf,image/*"
                    onChange={(e) => handleFileChange(req.id, e)}
                    className="hidden"
                  />

                  <div className="flex flex-wrap items-center gap-2 pt-0.5">
                    {onUploadInvoice && (
                      <button
                        type="button"
                        disabled={isUploading}
                        onClick={() => fileInputRefs.current[req.id]?.click()}
                        className="flex-1 min-w-[105px] inline-flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-xl bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-700 text-[11px] font-bold transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap"
                      >
                        <Upload className="w-3 h-3 text-blue-600 shrink-0" />
                        <span>
                          {isUploading
                            ? 'Uploading…'
                            : req.invoiceUrl
                            ? 'Replace PDF'
                            : 'Upload Invoice'}
                        </span>
                      </button>
                    )}

                    {req.invoiceUrl && (
                      <a
                        href={req.invoiceUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        title="View Uploaded Invoice"
                        className="inline-flex items-center justify-center gap-1 px-2.5 py-2 rounded-xl bg-blue-50 hover:bg-blue-100 border border-blue-200 text-blue-700 text-[11px] font-bold transition-colors shrink-0 whitespace-nowrap"
                      >
                        <ExternalLink className="w-3 h-3 shrink-0" />
                        <span>View</span>
                      </a>
                    )}

                    {req.status !== 'sent' ? (
                      onMarkInvoiceSent && (
                        <button
                          type="button"
                          onClick={() => onMarkInvoiceSent(req.id)}
                          className="flex-1 min-w-[110px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-bold shadow-2xs transition-colors cursor-pointer whitespace-nowrap"
                        >
                          <Send className="w-3 h-3 shrink-0" />
                          <span>Invoice Sent</span>
                        </button>
                      )
                    ) : (
                      <>
                        <div className="flex-1 min-w-[100px] inline-flex items-center justify-center gap-1 px-2.5 py-2 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700 text-[10px] font-bold">
                          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                          <span className="truncate">
                            {req.sentBy ? `Sent · ${req.sentBy.split(' ')[0]}` : 'Reported Sent'}
                          </span>
                        </div>
                        {onArchiveRequest && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleActionWithBusy(req.id, onArchiveRequest)}
                            title="Clear card from Home (stays in History)"
                            className="inline-flex items-center justify-center gap-1 px-2.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 border border-slate-200 text-slate-700 text-[11px] font-bold transition-colors cursor-pointer shrink-0 disabled:opacity-50 whitespace-nowrap"
                          >
                            <Archive className="w-3 h-3 shrink-0" />
                            <span>{isBusy ? 'Clearing…' : 'Clear'}</span>
                          </button>
                        )}
                      </>
                    )}

                    {isAdmin && onDeleteRequest && (
                      isConfirmingDelete ? (
                        <div className="inline-flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleActionWithBusy(req.id, onDeleteRequest)}
                            className="px-2.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-[11px] font-bold cursor-pointer disabled:opacity-50 whitespace-nowrap"
                          >
                            {isBusy ? 'Deleting…' : 'Confirm'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="px-2 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-600 text-[11px] font-bold cursor-pointer"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(req.id)}
                          title="Delete request (Admin)"
                          className="p-2 rounded-xl bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-600 transition-colors cursor-pointer shrink-0"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Dedicated Invoice History Modal */}
      {isHistoryOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-[2px] flex items-center justify-center p-2.5 sm:p-5"
          onClick={() => {
            setConfirmDeleteId(null);
            setIsHistoryOpen(false);
          }}
        >
          <div
            className="w-full max-w-2xl bg-[#F8FAFC] rounded-3xl border border-slate-200 shadow-2xl max-h-[90vh] flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Cloud Blue Light Ledger Header */}
            <div className="px-5 py-4 bg-blue-50 border-b border-blue-200 text-slate-900">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-2xl bg-white border border-blue-200 flex items-center justify-center shrink-0">
                    <History className="w-4 h-4 text-blue-600" />
                  </div>
                  <div className="min-w-0">
                    <h3 className="font-bold text-slate-900 text-base leading-tight tracking-tight">
                      Invoice History
                    </h3>
                    <p className="text-[11px] text-blue-700 leading-tight mt-0.5 font-medium">
                      Verified payment receipts &amp; sent invoices
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setConfirmDeleteId(null);
                    setIsHistoryOpen(false);
                  }}
                  className="p-2 rounded-xl bg-white hover:bg-blue-100 border border-blue-200 text-slate-600 cursor-pointer transition-colors shrink-0"
                  aria-label="Close invoice history"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Quick Audit Summary Chips */}
              <div className="grid grid-cols-3 gap-2 mt-3.5">
                <div className="rounded-xl bg-white border border-blue-200 px-3 py-2 shadow-2xs">
                  <div className="text-[10px] font-semibold text-blue-700 uppercase tracking-wider">
                    Total Records
                  </div>
                  <div className="text-base font-extrabold text-slate-900 tabular-nums mt-0.5 leading-none">
                    {historyRequests.length}
                  </div>
                </div>
                <div className="rounded-xl bg-white border border-blue-200 px-3 py-2 shadow-2xs">
                  <div className="text-[10px] font-semibold text-blue-700 uppercase tracking-wider">
                    Cleared
                  </div>
                  <div className="text-base font-extrabold text-emerald-700 tabular-nums mt-0.5 leading-none">
                    {historyRequests.filter((r) => Boolean(r.archivedAt)).length}
                  </div>
                </div>
                <div className="rounded-xl bg-white border border-blue-200 px-3 py-2 shadow-2xs">
                  <div className="text-[10px] font-semibold text-blue-700 uppercase tracking-wider">
                    On Home Queue
                  </div>
                  <div className="text-base font-extrabold text-amber-600 tabular-nums mt-0.5 leading-none">
                    {activeRequests.length}
                  </div>
                </div>
              </div>
            </div>

            {/* Clean Search + Segmented Filter Toolbar */}
            <div className="px-4 sm:px-5 py-3 bg-white border-b border-slate-200/90 flex flex-col sm:flex-row sm:items-center gap-2.5">
              <div className="relative flex-1">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={historySearch}
                  onChange={(e) => setHistorySearch(e.target.value)}
                  placeholder="Search name, phone, UTR, or staff…"
                  className="w-full pl-8 pr-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-800 placeholder:text-slate-400 focus:bg-white focus:outline-none focus:border-blue-500 transition-colors"
                />
              </div>

              <div className="inline-flex items-center bg-slate-100 p-0.5 rounded-xl border border-slate-200/70 shrink-0 self-start sm:self-auto">
                {(['all', 'cleared', 'sent'] as const).map((key) => {
                  const count =
                    key === 'all'
                      ? historyRequests.length
                      : key === 'cleared'
                      ? historyRequests.filter((r) => Boolean(r.archivedAt)).length
                      : historyRequests.filter((r) => r.status === 'sent' && !r.archivedAt).length;
                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setHistoryFilter(key)}
                      className={`px-2.5 py-1.5 rounded-lg text-[10px] font-bold cursor-pointer transition-all whitespace-nowrap ${
                        historyFilter === key
                          ? 'bg-blue-600 text-white shadow-2xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {key === 'all' ? 'All' : key === 'cleared' ? 'Cleared' : 'Active'} ({count})
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Receipt-Style History Cards */}
            <div className="p-4 sm:p-5 overflow-y-auto space-y-3">
              {filteredHistory.length === 0 ? (
                <div className="text-center py-12 bg-white rounded-2xl border border-dashed border-slate-200 text-xs text-slate-400">
                  {historyRequests.length === 0
                    ? 'No sent or cleared invoice requests yet.'
                    : 'No matching invoice history found.'}
                </div>
              ) : (
                filteredHistory.map((req) => {
                  const isBusy = busyId === req.id;
                  const isArchived = Boolean(req.archivedAt);
                  const isConfirmingDelete = confirmDeleteId === req.id;
                  const initials = req.customerName
                    .split(/\s+/)
                    .filter(Boolean)
                    .slice(0, 2)
                    .map((p) => p[0]?.toUpperCase() || '')
                    .join('') || 'IN';

                  return (
                    <div
                      key={req.id}
                      className="relative overflow-hidden bg-white rounded-2xl border border-slate-200/90 shadow-2xs"
                    >
                      <span
                        className={`absolute left-0 top-0 bottom-0 w-1 ${
                          isArchived ? 'bg-slate-400' : 'bg-emerald-500'
                        }`}
                      />

                      <div className="pl-4 pr-3.5 py-3.5 space-y-3">
                        {/* Top Receipt Header: Identity + Amount Highlight */}
                        <div className="flex items-start justify-between gap-3">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <div className="w-9 h-9 rounded-xl bg-blue-50 border border-blue-200 text-blue-700 font-extrabold text-xs flex items-center justify-center shrink-0">
                              {initials}
                            </div>
                            <div className="min-w-0">
                              <button
                                type="button"
                                onClick={() => {
                                  setIsHistoryOpen(false);
                                  onViewHistory?.({
                                    name: req.customerName,
                                    phone: req.customerPhone,
                                  });
                                }}
                                className="font-bold text-slate-900 hover:text-blue-600 text-sm cursor-pointer truncate block max-w-full text-left"
                              >
                                {req.customerName}
                              </button>
                              <div className="text-[11px] text-slate-500 flex items-center gap-1.5 flex-wrap mt-0.5">
                                <span className="font-mono font-semibold text-slate-700">
                                  {req.customerPhone}
                                </span>
                                {req.customerEmail && (
                                  <>
                                    <span className="text-slate-300">·</span>
                                    <span className="truncate max-w-[180px]">
                                      {req.customerEmail}
                                    </span>
                                  </>
                                )}
                              </div>
                            </div>
                          </div>

                          <div className="text-right shrink-0">
                            <div className="text-sm font-extrabold text-slate-900 tabular-nums leading-tight">
                              {req.amountLabel}
                            </div>
                            <span
                              className={`inline-flex items-center gap-1 text-[10px] font-bold mt-1 ${
                                isArchived ? 'text-slate-500' : 'text-emerald-600'
                              }`}
                            >
                              <span
                                className={`w-1.5 h-1.5 rounded-full ${
                                  isArchived ? 'bg-slate-400' : 'bg-emerald-500'
                                }`}
                              />
                              {isArchived ? 'Cleared' : 'Sent'}
                            </span>
                          </div>
                        </div>

                        {/* Middle Clean Metadata Grid */}
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-2.5 border-t border-slate-100 text-[11px]">
                          <div className="flex items-center justify-between sm:justify-start gap-2">
                            <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                              Ref / UTR
                            </span>
                            {req.paymentRef ? (
                              <span className="font-mono font-bold text-blue-700 bg-blue-50 border border-blue-100 px-2 py-0.5 rounded-lg text-[11px] break-all">
                                {req.paymentRef}
                              </span>
                            ) : (
                              <span className="text-slate-400 italic text-[11px]">Not entered</span>
                            )}
                          </div>

                          <div className="flex items-center justify-between sm:justify-end gap-2 text-[10px] text-slate-500">
                            <span>
                              Req by <strong className="text-slate-700">{req.requestedByName}</strong>
                            </span>
                            <span className="text-slate-300">·</span>
                            <span>{formatShortDate(req.createdAt)}</span>
                          </div>
                        </div>

                        {(req.sentAt || req.archivedAt || req.notes) && (
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-slate-500 pt-1">
                            {req.sentAt && (
                              <span className="inline-flex items-center gap-1 text-emerald-700 bg-emerald-50 border border-emerald-200/70 px-2 py-0.5 rounded-full font-semibold">
                                <CheckCircle2 className="w-2.5 h-2.5" />
                                Sent {formatShortDate(req.sentAt)}
                                {req.sentBy ? ` · ${req.sentBy.split(' ')[0]}` : ''}
                              </span>
                            )}
                            {req.archivedAt && (
                              <span className="inline-flex items-center gap-1 text-slate-600 bg-slate-100 border border-slate-200 px-2 py-0.5 rounded-full font-semibold">
                                <Archive className="w-2.5 h-2.5" />
                                Cleared {formatShortDate(req.archivedAt)}
                                {req.archivedBy ? ` · ${req.archivedBy.split(' ')[0]}` : ''}
                              </span>
                            )}
                            {req.notes && (
                              <span className="text-[11px] text-slate-600 basis-full mt-0.5">
                                {req.notes}
                              </span>
                            )}
                          </div>
                        )}

                        {/* Bottom Action Row */}
                        <div className="flex flex-wrap items-center justify-between gap-2 pt-2.5 border-t border-slate-100">
                          <div className="flex flex-wrap items-center gap-2">
                            {req.invoiceUrl && (
                              <a
                                href={req.invoiceUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-[11px] font-bold shadow-2xs transition-colors"
                              >
                                <ExternalLink className="w-3 h-3" />
                                View Invoice
                              </a>
                            )}

                            {req.paymentScreenshotUrl && (
                              <a
                                href={req.paymentScreenshotUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-bold transition-colors"
                              >
                                <ExternalLink className="w-3 h-3" />
                                Proof
                              </a>
                            )}

                            {isArchived && onRestoreRequest && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => handleActionWithBusy(req.id, onRestoreRequest)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-bold cursor-pointer transition-colors disabled:opacity-50"
                              >
                                <RotateCcw className="w-3 h-3" />
                                {isBusy ? 'Restoring…' : 'Restore'}
                              </button>
                            )}
                          </div>

                          {isAdmin && onDeleteRequest && (
                            isConfirmingDelete ? (
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => handleActionWithBusy(req.id, onDeleteRequest)}
                                  className="px-2.5 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-[11px] font-bold cursor-pointer disabled:opacity-50"
                                >
                                  {isBusy ? 'Deleting…' : 'Confirm Delete'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteId(null)}
                                  className="px-2.5 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-600 text-[11px] font-bold cursor-pointer"
                                >
                                  Cancel
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(req.id)}
                                title="Delete invoice record (Admin)"
                                className="p-2 rounded-xl text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
