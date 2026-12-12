'use client';

import React, { useEffect, useState } from 'react';
import { ExternalLink, FileText, Upload, X } from 'lucide-react';
import { Lead } from '@/types/crm';

export interface RequestInvoiceModalPayload {
  leadId: string;
  customerName: string;
  customerPhone: string;
  customerEmail?: string;
  amountLabel: string;
  paymentRef?: string;
  paymentScreenshotUrl?: string;
  paymentScreenshotName?: string;
  notes?: string;
}

interface RequestInvoiceModalProps {
  lead: Lead | null;
  onClose: () => void;
  onSavePaymentProof?: (
    leadId: string,
    paymentRef?: string,
    file?: File
  ) => Promise<{ paymentScreenshotUrl?: string; paymentScreenshotName?: string } | null>;
  onSubmit: (payload: RequestInvoiceModalPayload) => void;
}

export default function RequestInvoiceModal({
  lead,
  onClose,
  onSavePaymentProof,
  onSubmit,
}: RequestInvoiceModalProps) {
  const [invAmount, setInvAmount] = useState('');
  const [invPaymentRef, setInvPaymentRef] = useState('');
  const [invScreenshotFile, setInvScreenshotFile] = useState<File | null>(null);
  const [invNotes, setInvNotes] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (!lead) return;
    setInvAmount('');
    setInvPaymentRef(lead.paymentRef || '');
    setInvScreenshotFile(null);
    setInvNotes('');
    setIsSubmitting(false);
  }, [lead]);

  if (!lead) return null;

  const handleSubmit = async () => {
    if (isSubmitting) return;
    setIsSubmitting(true);
    try {
      let screenshotUrl = lead.paymentScreenshotUrl;
      let screenshotName = lead.paymentScreenshotName;
      const trimmedRef = invPaymentRef.trim();
      const shouldSaveProof =
        Boolean(invScreenshotFile) ||
        (trimmedRef !== (lead.paymentRef || '') && trimmedRef.length > 0);

      if (shouldSaveProof && onSavePaymentProof) {
        const res = await onSavePaymentProof(
          lead.id,
          trimmedRef || undefined,
          invScreenshotFile || undefined
        );
        if (!res) {
          return;
        }
        if (res.paymentScreenshotUrl) screenshotUrl = res.paymentScreenshotUrl;
        if (res.paymentScreenshotName) screenshotName = res.paymentScreenshotName;
      }

      onSubmit({
        leadId: lead.id,
        customerName: lead.name,
        customerPhone: lead.phone,
        customerEmail: lead.email,
        amountLabel: invAmount.trim() || 'Booking / Payment',
        paymentRef: trimmedRef || lead.paymentRef || undefined,
        paymentScreenshotUrl: screenshotUrl,
        paymentScreenshotName: screenshotName,
        notes: invNotes.trim() || undefined,
      });
      onClose();
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/65 backdrop-blur-xs p-4">
      <div className="bg-white w-full max-w-md rounded-3xl shadow-2xl overflow-hidden border border-slate-200">
        <div className="bg-blue-50 border-b border-blue-200 text-slate-900 px-5 py-4 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <FileText className="w-4 h-4 text-blue-600" />
            <h3 className="font-bold text-sm text-slate-900">Request Payment Invoice to Accounts</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-xl bg-white hover:bg-blue-100 border border-blue-200 text-slate-600 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-3.5 text-xs">
          <div className="bg-slate-50 border border-slate-200 rounded-2xl p-3 space-y-1">
            <div className="font-bold text-slate-900 text-sm">{lead.name}</div>
            <div className="font-mono text-slate-600">{lead.phone}</div>
            {lead.email && <div className="text-slate-500">{lead.email}</div>}
          </div>

          <div>
            <label className="text-[11px] font-bold text-slate-600 block mb-1">
              Booking / Payment Amount *
            </label>
            <input
              type="text"
              value={invAmount}
              onChange={(e) => setInvAmount(e.target.value)}
              placeholder="e.g. ₹25,000 Booking Token"
              className="w-full border border-slate-200 rounded-xl px-3 py-2.5 text-xs text-slate-900 outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
            />
          </div>

          <div>
            <label className="text-[11px] font-bold text-slate-600 block mb-1">
              Payment Reference Number / UTR
            </label>
            <input
              type="text"
              value={invPaymentRef}
              onChange={(e) => setInvPaymentRef(e.target.value)}
              placeholder="e.g. UPI Ref 4329812 / Razorpay / NEFT"
              className="w-full border border-slate-200 rounded-xl px-3 py-2.5 text-xs font-mono text-slate-900 outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
            />
          </div>

          <div>
            <label className="text-[11px] font-bold text-slate-600 block mb-1">
              Payment Screenshot (Image / PDF)
            </label>
            <div className="flex items-center gap-2 flex-wrap">
              <label className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-blue-50 hover:bg-blue-100 border border-blue-200 text-blue-700 text-xs font-bold cursor-pointer transition-colors">
                <Upload className="w-3.5 h-3.5" />
                <span>
                  {invScreenshotFile
                    ? invScreenshotFile.name
                    : lead.paymentScreenshotUrl
                    ? 'Replace Uploaded Screenshot'
                    : 'Upload Payment Screenshot'}
                </span>
                <input
                  type="file"
                  accept="image/*,application/pdf"
                  className="hidden"
                  onChange={(e) => setInvScreenshotFile(e.target.files?.[0] || null)}
                />
              </label>
              {lead.paymentScreenshotUrl && !invScreenshotFile && (
                <a
                  href={lead.paymentScreenshotUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2.5 py-1.5 rounded-xl"
                >
                  <ExternalLink className="w-3 h-3" />
                  Current Saved
                </a>
              )}
            </div>
          </div>

          <div>
            <label className="text-[11px] font-bold text-slate-600 block mb-1">
              Notes for Accounts (Optional)
            </label>
            <textarea
              rows={2}
              value={invNotes}
              onChange={(e) => setInvNotes(e.target.value)}
              placeholder="e.g. Customer needs GST invoice on WhatsApp & email…"
              className="w-full border border-slate-200 rounded-xl px-3 py-2 text-xs text-slate-900 outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500 resize-none"
            />
          </div>

          <div className="flex items-center gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 py-2.5 rounded-xl border border-slate-200 text-slate-600 font-bold hover:bg-slate-50 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={isSubmitting}
              onClick={handleSubmit}
              className="flex-1 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white font-bold shadow-xs cursor-pointer flex items-center justify-center gap-1.5"
            >
              <FileText className="w-3.5 h-3.5 text-emerald-400" />
              {isSubmitting ? 'Sending…' : 'Send Request'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
