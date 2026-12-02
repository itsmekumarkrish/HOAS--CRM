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
}

export default function AdminRequestsBox({
  requests,
  onUploadInvoice,
  onMarkInvoiceSent,
  onViewHistory,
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
    <div className="bg-white rounded-3xl lg:rounded-2xl border border-slate-200/90 shadow-sm lg:shadow-2xs p-4 sm:p-5 lg:p-4 flex flex-col">
      <div className="flex items-center justify-between gap-2 mb-3 flex-wrap">
        <div className="flex items-center gap-2">
          <FileText className="w-4 h-4 text-indigo-600 shrink-0" />
          <h3 className="font-bold text-slate-900 text-sm">Requests</h3>
          <span className="text-[10px] font-bold text-slate-400">Payment Invoices</span>
          {actionNeededCount > 0 ? (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 border border-amber-200 text-[10px] font-extrabold">
              {pendingCount > 0 ? `${pendingCount} Pending` : `${uploadedCount} To Send`}
            </span>
          ) : requests.length > 0 ? (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-bold">
              All Sent ✓
            </span>
          ) : null}
        </div>

        {requests.length > 0 && (
          <div className="flex items-center gap-1">
            {(['all', 'pending', 'uploaded', 'sent'] as const).map((key) => (
              <button
                key={key}
                type="button"
                onClick={() => setFilter(key)}
                className={`px-2 py-1 rounded-lg text-[10px] font-bold capitalize transition-colors cursor-pointer ${
                  filter === key
                    ? 'bg-[#0B1B3D] text-white'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                {key === 'pending'
                  ? 'Requested'
                  : key === 'uploaded'
                  ? 'Uploaded'
                  : key === 'sent'
                  ? 'Sent'
                  : 'All'}
              </button>
            ))}
          </div>
        )}
      </div>

      {filtered.length === 0 ? (
        <div className="text-center py-6 bg-slate-50/70 rounded-2xl border border-dashed border-slate-200 text-xs text-slate-400">
          {requests.length === 0
            ? 'No invoice requests yet. Employees can request an invoice from the ₹9,999 Paid tab.'
            : 'No requests in this filter.'}
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-2.5">
          {filtered.map((req) => {
            const isUploading = uploadingId === req.id;
            const statusCfg =
              req.status === 'sent'
                ? {
                    label: 'Invoice Sent ✓',
                    badge: 'bg-emerald-50 text-emerald-700 border-emerald-200',
                    card: 'bg-emerald-50/35 border-emerald-200/80',
                  }
                : req.status === 'uploaded'
                ? {
                    label: 'Invoice Uploaded',
                    badge: 'bg-blue-50 text-blue-700 border-blue-200',
                    card: 'bg-blue-50/35 border-blue-200/80',
                  }
                : {
                    label: 'Requested',
                    badge: 'bg-amber-50 text-amber-800 border-amber-200',
                    card: 'bg-amber-50/35 border-amber-200/80',
                  };

            return (
              <div
                key={req.id}
                className={`rounded-2xl border p-3 space-y-2.5 ${statusCfg.card}`}
              >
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
                        className="font-bold text-slate-900 hover:text-blue-600 text-xs truncate cursor-pointer"
                      >
                        {req.customerName}
                      </button>
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-teal-50 text-teal-700 border border-teal-200">
                        {req.amountLabel}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-500 font-mono mt-0.5 flex items-center gap-2 flex-wrap">
                      <span>{req.customerPhone}</span>
                      {req.customerEmail && (
                        <span className="font-sans truncate max-w-[180px]">{req.customerEmail}</span>
                      )}
                    </div>
                  </div>
                  <span
                    className={`text-[10px] font-extrabold px-2 py-0.5 rounded-full border shrink-0 ${statusCfg.badge}`}
                  >
                    {statusCfg.label}
                  </span>
                </div>

                {/* Request Meta */}
                <div className="flex items-center gap-2 text-[10px] text-slate-500 flex-wrap">
                  <span className="inline-flex items-center gap-1 font-semibold text-slate-700">
                    <User className="w-3 h-3 text-slate-400" />
                    Requested by {req.requestedByName}
                  </span>
                  <span>·</span>
                  <span className="inline-flex items-center gap-1">
                    <Clock className="w-3 h-3 text-slate-400" />
                    {new Date(req.createdAt).toLocaleString('en-IN', {
                      day: '2-digit',
                      month: 'short',
                      hour: '2-digit',
                      minute: '2-digit',
                      hour12: true,
                    })}
                  </span>
                </div>

                {(req.paymentRef || req.paymentScreenshotUrl || req.notes) && (
                  <div className="bg-white/85 border border-slate-200/80 rounded-xl px-2.5 py-2 text-[11px] text-slate-700 space-y-1.5">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      {req.paymentRef ? (
                        <div>
                          <strong className="text-slate-900">Ref / UTR:</strong>{' '}
                          <span className="font-mono font-semibold text-indigo-700">{req.paymentRef}</span>
                        </div>
                      ) : (
                        <span className="text-slate-400 italic">No Ref / UTR entered</span>
                      )}
                      {req.paymentScreenshotUrl && (
                        <a
                          href={req.paymentScreenshotUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 text-indigo-700 text-[10px] font-bold"
                        >
                          <ExternalLink className="w-2.5 h-2.5" />
                          Payment Screenshot
                        </a>
                      )}
                    </div>
                    {req.notes && <div className="text-slate-600">{req.notes}</div>}
                  </div>
                )}

                {/* Uploaded File Info & Accounts Actions */}
                <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-200/60 flex-wrap">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <input
                      ref={(el) => {
                        fileInputRefs.current[req.id] = el;
                      }}
                      type="file"
                      accept="application/pdf,image/*"
                      onChange={(e) => handleFileChange(req.id, e)}
                      className="hidden"
                    />
                    {onUploadInvoice && (
                      <button
                        type="button"
                        disabled={isUploading}
                        onClick={() => fileInputRefs.current[req.id]?.click()}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 text-[11px] font-bold transition-colors cursor-pointer disabled:opacity-60"
                      >
                        <Upload className="w-3 h-3 text-indigo-600" />
                        {isUploading
                          ? 'Uploading…'
                          : req.invoiceUrl
                          ? 'Replace Invoice'
                          : 'Upload Invoice'}
                      </button>
                    )}

                    {req.invoiceUrl && (
                      <a
                        href={req.invoiceUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-blue-50 hover:bg-blue-100 border border-blue-200 text-blue-700 text-[11px] font-bold transition-colors"
                      >
                        <ExternalLink className="w-3 h-3" />
                        {req.invoiceFileName ? 'View PDF' : 'View Invoice'}
                      </a>
                    )}
                  </div>

                  {req.status !== 'sent' ? (
                    onMarkInvoiceSent && (
                      <button
                        type="button"
                        onClick={() => onMarkInvoiceSent(req.id)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-bold shadow-2xs transition-colors cursor-pointer"
                      >
                        <Send className="w-3 h-3" />
                        Invoice Sent
                      </button>
                    )
                  ) : (
                    <span className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-700">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      {req.sentBy ? `Sent by ${req.sentBy}` : 'Reported Sent'}
                    </span>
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
