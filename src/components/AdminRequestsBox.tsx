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
  History,
  Archive,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import { InvoiceRequest, InvoiceRequestStatus } from '@/types/crm';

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

type RequestsFilter = 'all' | InvoiceRequestStatus | 'history';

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
  const [filter, setFilter] = useState<RequestsFilter>('all');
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

  const filtered = useMemo(() => {
    if (filter === 'history') return historyRequests;
    if (filter === 'all') return activeRequests;
    return activeRequests.filter((r) => r.status === filter);
  }, [activeRequests, historyRequests, filter]);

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

  return (
    <div className="bg-white rounded-3xl lg:rounded-2xl border border-slate-200/90 shadow-sm lg:shadow-2xs p-4 sm:p-5 lg:p-4 flex flex-col h-full">
      {/* Header Row */}
      <div className="flex items-center justify-between gap-2 mb-3 flex-wrap">
        <div className="flex items-center gap-2">
          <div className="w-7 h-7 rounded-xl bg-blue-50 border border-blue-100 flex items-center justify-center shrink-0">
            <FileText className="w-3.5 h-3.5 text-blue-600" />
          </div>
          <div>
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
              {filter !== 'history' && activeSentCount > 0 && onArchiveAllSent && (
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
              {filter === 'history'
                ? 'Sent & Cleared Invoice History'
                : 'Payment Invoice Requests'}
            </p>
          </div>
        </div>

        {(requests.length > 0 || filter === 'history') && (
          <div className="inline-flex items-center bg-slate-100/90 p-0.5 rounded-xl border border-slate-200/60 overflow-x-auto max-w-full">
            {(['all', 'pending', 'uploaded', 'sent'] as const).map((key) => {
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
                      ? 'bg-[#0B1B3D] text-white shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {key === 'pending'
                    ? 'Pending'
                    : key === 'uploaded'
                    ? 'Uploaded'
                    : key === 'sent'
                    ? 'Sent'
                    : 'All'}{' '}
                  <span className="opacity-75">({count})</span>
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => {
                setConfirmDeleteId(null);
                setFilter('history');
              }}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[10px] font-bold transition-all cursor-pointer whitespace-nowrap ${
                filter === 'history'
                  ? 'bg-[#0B1B3D] text-white shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <History className="w-3 h-3 shrink-0" />
              History <span className="opacity-75">({historyRequests.length})</span>
            </button>
          </div>
        )}
      </div>

      {filtered.length === 0 ? (
        <div className="text-center py-6 bg-slate-50/70 rounded-2xl border border-dashed border-slate-200 text-xs text-slate-400">
          {filter === 'history' ? (
            'No sent or cleared invoice requests in history yet.'
          ) : requests.length === 0 ? (
            'No invoice requests yet. Employees can request an invoice from the Paid tab.'
          ) : activeRequests.length === 0 ? (
            <div className="space-y-1.5">
              <p>All caught up — no pending invoice requests on Home.</p>
              {historyRequests.length > 0 && (
                <button
                  type="button"
                  onClick={() => setFilter('history')}
                  className="inline-flex items-center gap-1 text-[11px] font-bold text-blue-600 hover:text-blue-700 cursor-pointer"
                >
                  <History className="w-3 h-3" />
                  View Invoice History ({historyRequests.length})
                </button>
              )}
            </div>
          ) : (
            'No requests in this filter.'
          )}
        </div>
      ) : (
        <div className={`grid grid-cols-1 ${compact ? '' : 'lg:grid-cols-2'} gap-3`}>
          {filtered.map((req) => {
            const isUploading = uploadingId === req.id;
            const isBusy = busyId === req.id;
            const isArchived = Boolean(req.archivedAt);
            const isConfirmingDelete = confirmDeleteId === req.id;
            const statusCfg = isArchived
              ? {
                  label: 'Cleared · Sent',
                  badge: 'bg-slate-100 text-slate-700 border-slate-200',
                  bar: 'bg-slate-400',
                }
              : req.status === 'sent'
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
                      {new Date(req.createdAt).toLocaleString('en-IN', {
                        day: '2-digit',
                        month: 'short',
                        hour: '2-digit',
                        minute: '2-digit',
                        hour12: true,
                      })}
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

                  {(req.sentAt || req.archivedAt) && filter === 'history' && (
                    <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-slate-200/60 text-[10px] text-slate-500 flex-wrap">
                      {req.sentAt && (
                        <span>
                          Sent{' '}
                          {new Date(req.sentAt).toLocaleString('en-IN', {
                            day: '2-digit',
                            month: 'short',
                            hour: '2-digit',
                            minute: '2-digit',
                            hour12: true,
                          })}
                          {req.sentBy ? ` by ${req.sentBy.split(' ')[0]}` : ''}
                        </span>
                      )}
                      {req.archivedAt && (
                        <span>
                          Cleared{' '}
                          {new Date(req.archivedAt).toLocaleString('en-IN', {
                            day: '2-digit',
                            month: 'short',
                            hour: '2-digit',
                            minute: '2-digit',
                            hour12: true,
                          })}
                          {req.archivedBy ? ` by ${req.archivedBy.split(' ')[0]}` : ''}
                        </span>
                      )}
                    </div>
                  )}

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
                  {onUploadInvoice && !isArchived && (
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
                  ) : !isArchived ? (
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
                  ) : (
                    onRestoreRequest && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleActionWithBusy(req.id, onRestoreRequest)}
                        title="Move back to active Requests"
                        className="flex-1 min-w-[100px] inline-flex items-center justify-center gap-1 px-2.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 border border-slate-200 text-slate-700 text-[11px] font-bold transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
                      >
                        <RotateCcw className="w-3 h-3 shrink-0" />
                        <span>{isBusy ? 'Restoring…' : 'Restore'}</span>
                      </button>
                    )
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
                          {isBusy ? 'Deleting…' : 'Confirm Delete'}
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
                        title="Permanently delete request (Admin)"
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
  );
}
