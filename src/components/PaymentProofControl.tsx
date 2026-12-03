'use client';

import React, { useRef, useState } from 'react';
import {
  Check,
  ExternalLink,
  Image as ImageIcon,
  Pencil,
  Upload,
} from 'lucide-react';
import { Lead } from '@/types/crm';

interface PaymentProofControlProps {
  lead: Lead;
  compact?: boolean;
  fullWidth?: boolean;
  onSavePaymentProof?: (
    leadId: string,
    paymentRef?: string,
    file?: File
  ) => Promise<unknown>;
}

export default function PaymentProofControl({
  lead,
  compact = false,
  fullWidth = false,
  onSavePaymentProof,
}: PaymentProofControlProps) {
  const [isEditingRef, setIsEditingRef] = useState(false);
  const [refInput, setRefInput] = useState(lead.paymentRef || '');
  const [isSavingRef, setIsSavingRef] = useState(false);
  const [isUploadingShot, setIsUploadingShot] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const handleSaveRef = async () => {
    if (!onSavePaymentProof || isSavingRef) return;
    setIsSavingRef(true);
    try {
      const updated = await onSavePaymentProof(lead.id, refInput.trim());
      if (updated) {
        setIsEditingRef(false);
      }
    } finally {
      setIsSavingRef(false);
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !onSavePaymentProof) return;
    setIsUploadingShot(true);
    try {
      await onSavePaymentProof(lead.id, undefined, file);
    } finally {
      setIsUploadingShot(false);
    }
  };

  return (
    <div className={compact ? 'space-y-1.5' : 'space-y-2'}>
      {/* Payment Reference Number */}
      {isEditingRef ? (
        <div className="flex items-center gap-1">
          <input
            type="text"
            value={refInput}
            onChange={(e) => setRefInput(e.target.value)}
            placeholder="Enter UTR / Payment Ref No…"
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleSaveRef();
              if (e.key === 'Escape') setIsEditingRef(false);
            }}
            autoFocus
            className="flex-1 min-w-0 border border-indigo-300 rounded-lg px-2 py-1 text-[11px] font-mono text-slate-900 bg-white outline-none focus:ring-2 focus:ring-indigo-400/30"
          />
          <button
            type="button"
            disabled={isSavingRef}
            onClick={handleSaveRef}
            className="inline-flex items-center gap-0.5 px-2 py-1 rounded-lg bg-[#0B1B3D] text-white text-[10px] font-bold hover:bg-[#142b5c] cursor-pointer disabled:opacity-60 shrink-0"
          >
            <Check className="w-3 h-3" />
            Save
          </button>
        </div>
      ) : (
        <div className="flex items-center gap-1.5 flex-wrap">
          {lead.paymentRef ? (
            <button
              type="button"
              onClick={() => {
                setRefInput(lead.paymentRef || '');
                setIsEditingRef(true);
              }}
              className="inline-flex items-center gap-1 text-[11px] font-mono font-bold text-indigo-800 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 px-2 py-0.5 rounded-lg cursor-pointer transition-colors"
              title="Edit Payment Reference Number"
            >
              <span>Ref: {lead.paymentRef}</span>
              <Pencil className="w-2.5 h-2.5 text-indigo-500" />
            </button>
          ) : (
            onSavePaymentProof && (
              <button
                type="button"
                onClick={() => {
                  setRefInput('');
                  setIsEditingRef(true);
                }}
                className={`inline-flex items-center gap-1 text-[11px] font-semibold text-slate-600 bg-white hover:bg-slate-100 border border-dashed border-slate-300 px-2.5 py-1.5 rounded-xl cursor-pointer transition-colors ${
                  fullWidth ? 'w-full justify-center' : ''
                }`}
              >
                <Pencil className="w-2.5 h-2.5 text-slate-400" />
                Add Payment Ref No.
              </button>
            )
          )}
        </div>
      )}

      {/* Payment Screenshot Upload / Preview */}
      <div className="flex items-center gap-1.5 flex-wrap">
        <input
          ref={fileRef}
          type="file"
          accept="image/*,application/pdf"
          onChange={handleFileChange}
          className="hidden"
        />
        {lead.paymentScreenshotUrl ? (
          <>
            <a
              href={lead.paymentScreenshotUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-[11px] font-bold px-2 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 transition-colors"
            >
              <ImageIcon className="w-3 h-3 shrink-0" />
              <span>View Screenshot</span>
              <ExternalLink className="w-2.5 h-2.5 shrink-0" />
            </a>
            {onSavePaymentProof && (
              <button
                type="button"
                disabled={isUploadingShot}
                onClick={() => fileRef.current?.click()}
                className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-1 rounded-lg bg-white hover:bg-slate-100 text-slate-600 border border-slate-200 cursor-pointer disabled:opacity-60"
              >
                <Upload className="w-2.5 h-2.5" />
                {isUploadingShot ? 'Uploading…' : 'Replace'}
              </button>
            )}
          </>
        ) : (
          onSavePaymentProof && (
            <button
              type="button"
              disabled={isUploadingShot}
              onClick={() => fileRef.current?.click()}
              className={`inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-1.5 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 cursor-pointer transition-colors disabled:opacity-60 ${
                fullWidth ? 'w-full justify-center' : ''
              }`}
            >
              <Upload className="w-3 h-3 shrink-0" />
              {isUploadingShot ? 'Uploading…' : 'Upload Payment Screenshot'}
            </button>
          )
        )}
      </div>
    </div>
  );
}
