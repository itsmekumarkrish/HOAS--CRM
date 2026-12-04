'use client';

import React, { useRef, useState } from 'react';
import {
  FileText,
  Upload,
  CheckCircle2,
  ExternalLink,
  Clock,
  Send,
  User,
} from 'lucide-react';
import { InvoiceRequest, InvoiceRequestStatus } from '@/types/crm';

interface AdminRequestsBoxProps {
  requests: InvoiceRequest[];
  onUploadInvoice?: (requestId: string, file: File, markSent?: boolean) => Promise<void> | void;
  onMarkInvoiceSent?: (requestId: string) => Promise<void> | void;
  onViewHistory?: (target: { name?: string; phone: string }) => void;
  compact?: boolean;
}

export default function AdminRequestsBox({
  requests,
  onUploadInvoice,
  onMarkInvoiceSent,
  onViewHistory,
  compact = false,
}: AdminRequestsBoxProps) {
  const [filter, setFilter] = useState<'all' | InvoiceRequestStatus>('all');
  const [uploadingId, setUploadingId] = useState<string | null>(null);
  const fileInputRefs = useRef<Record<string, HTMLInputElement | null>>({});

  const pendingCount = requests.filter((r) => r.status === 'pending').length;
  const uploadedCount = requests.filter((r) => r.status === 'uploaded').length;
  const actionNeededCount = pendingCount + uploadedCount;

  const filtered = requests.filter((r) => (filter === 'all' ? true : r.status === filter));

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

  return (
    <div className="bg-white rounded-3xl lg:rounded-2xl border border-slate-200/90 shadow-sm lg:shadow-2xs p-4 sm:p-5 lg:p-4 flex flex-col h-full">
      {/* Header Row */}
      <div className="flex items-center justify-between gap-2 mb-3 flex-wrap">
        <div className="flex items-center gap-2">
          <div className="w-7 h-7 rounded-xl bg-indigo-50 border border-indigo-100 flex items-center justify-center shrink-0">
            <FileText className="w-3.5 h-3.5 text-indigo-600" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h3 className="font-bold text-slate-900 text-sm leading-tight">Requests</h3>
              {actionNeededCount > 0 ? (
                <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 border border-amber-200 text-[10px] font-extrabold leading-none">
                  {pendingCount > 0 ? `${pendingCount} Pending` : `${uploadedCount} To Send`}
                </span>
              ) : requests.length > 0 ? (
                <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-bold leading-none">
                  All Sent ✓
                </span>
              ) : null}
            </div>
            <p className="text-[10px] text-slate-400 font-medium leading-tight mt-0.5">
              Payment Invoice Requests
            </p>
          </div>
        </div>

        {requests.length > 0 && (
          <div className="inline-flex items-center bg-slate-100/90 p-0.5 rounded-xl border border-slate-200/60 overflow-x-auto max-w-full">
            {(['all', 'pending', 'uploaded', 'sent'] as const).map((key) => {
              const count =
                key === 'all'
                  ? requests.length
                  : requests.filter((r) => r.status === key).length;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => setFilter(key)}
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
          </div>
        )}
      </div>

      {filtered.length === 0 ? (
        <div className="text-center py-6 bg-slate-50/70 rounded-2xl border border-dashed border-slate-200 text-xs text-slate-400">
          {requests.length === 0
            ? 'No invoice requests yet. Employees can request an invoice from the Paid tab.'
            : 'No requests in this filter.'}
        </div>
      ) : (
        <div className={`grid grid-cols-1 ${compact ? '' : 'lg:grid-cols-2'} gap-3`}>
          {filtered.map((req) => {
            const isUploading = uploadingId === req.id;
            const statusCfg =
              req.status === 'sent'
                ? {
                    label: 'Invoice Sent ✓',
                    badge: 'bg-emerald-50 text-emerald-700 border-emerald-200',
                    accent: 'border-l-4 border-l-emerald-500 border-slate-200/90',
                  }
                : req.status === 'uploaded'
                ? {
                    label: 'Invoice Ready',
                    badge: 'bg-blue-50 text-blue-700 border-blue-200',
                    accent: 'border-l-4 border-l-blue-500 border-slate-200/90',
                  }
                : {
                    label: 'Requested',
                    badge: 'bg-amber-50 text-amber-800 border-amber-200',
                    accent: 'border-l-4 border-l-amber-500 border-slate-200/90',
                  };

            return (
              <div
                key={req.id}
                className={`bg-white rounded-2xl border p-3.5 space-y-2.5 shadow-2xs ${statusCfg.accent}`}
              >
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
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-teal-50 text-teal-700 border border-teal-200 shrink-0">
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
                        <span className="font-mono font-bold text-indigo-700 text-[11px] break-all">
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
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 text-indigo-700 text-[10px] font-bold shrink-0"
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

                <div className="grid grid-cols-2 gap-2 pt-0.5">
                  <div className="flex items-center gap-1.5">
                    {onUploadInvoice && (
                      <button
                        type="button"
                        disabled={isUploading}
                        onClick={() => fileInputRefs.current[req.id]?.click()}
                        className="flex-1 inline-flex items-center justify-center gap-1 px-2.5 py-2 rounded-xl bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-700 text-[11px] font-bold transition-colors cursor-pointer disabled:opacity-60"
                      >
                        <Upload className="w-3 h-3 text-indigo-600 shrink-0" />
                        <span className="truncate">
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
                        className="inline-flex items-center justify-center gap-1 px-2.5 py-2 rounded-xl bg-blue-50 hover:bg-blue-100 border border-blue-200 text-blue-700 text-[11px] font-bold transition-colors shrink-0"
                      >
                        <ExternalLink className="w-3 h-3" />
                        <span>View</span>
                      </a>
                    )}
                  </div>

                  {req.status !== 'sent' ? (
                    onMarkInvoiceSent && (
                      <button
                        type="button"
                        onClick={() => onMarkInvoiceSent(req.id)}
                        className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-teal-600 hover:bg-teal-500 text-white text-[11px] font-bold shadow-2xs transition-colors cursor-pointer"
                      >
                        <Send className="w-3 h-3 shrink-0" />
                        <span>Invoice Sent</span>
                      </button>
                    )
                  ) : (
                    <div className="w-full inline-flex items-center justify-center gap-1 px-2.5 py-2 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700 text-[10px] font-bold truncate">
                      <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                      <span className="truncate">
                        {req.sentBy ? `Sent · ${req.sentBy.split(' ')[0]}` : 'Reported Sent'}
                      </span>
                    </div>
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
