'use client';

import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Loader2,
  MapPin,
  ShieldCheck,
  X,
} from 'lucide-react';
import { RUNO_DISPOSITIONS } from '@/lib/mockData';
import { IS_SOFTWARE_SALES } from '@/lib/tenantConfig';
import { RunoDisposition, ShopVisitProof } from '@/types/crm';

interface CapturedShopProofNative {
  ok?: boolean;
  error?: string;
  base64?: string;
  mimeType?: string;
  lat?: number;
  lng?: number;
  accuracyM?: number;
  isMock?: boolean;
  capturedAt?: string;
}

interface ShopVisitCameraModalProps {
  isOpen: boolean;
  onClose: () => void;
  prefill?: {
    leadId?: string;
    siteVisitId?: string;
    shopName?: string;
    contactNumber?: string;
  };
  onSubmitted?: (proof: ShopVisitProof) => void;
}

const OUTCOMES: RunoDisposition[] = [
  'interested_hot',
  'site_visit_scheduled',
  'follow_up',
  'closed_won',
  'not_interested',
];

export default function ShopVisitCameraModal({
  isOpen,
  onClose,
  prefill,
  onSubmitted,
}: ShopVisitCameraModalProps) {
  const [shopName, setShopName] = useState(prefill?.shopName || '');
  const [contactNumber, setContactNumber] = useState(prefill?.contactNumber || '');
  const [outcome, setOutcome] = useState<RunoDisposition>('interested_hot');
  const [notes, setNotes] = useState('');
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [photoPreview, setPhotoPreview] = useState<string | null>(null);
  const [gpsCoords, setGpsCoords] = useState<{
    lat: number;
    lng: number;
    accuracyM?: number;
    isMock?: boolean;
  } | null>(null);
  const [captureSource, setCaptureSource] = useState<'android_camera' | 'web_camera'>('android_camera');
  const [capturedAtClient, setCapturedAtClient] = useState<string | null>(null);
  const [isCapturing, setIsCapturing] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const webCamInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    setShopName(prefill?.shopName || '');
    setContactNumber(prefill?.contactNumber || '');
    setNotes('');
    setPhotoFile(null);
    setPhotoPreview(null);
    setGpsCoords(null);
    setErrorMsg(null);
  }, [isOpen, prefill]);

  useEffect(() => {
    if (!isOpen) return;
    const win = window as unknown as {
      hoasOnShopPhotoCaptured?: (res: CapturedShopProofNative) => void;
    };
    win.hoasOnShopPhotoCaptured = (res) => {
      setIsCapturing(false);
      if (!res?.ok || !res.base64) {
        setErrorMsg(res?.error || 'Camera capture was cancelled or GPS was unavailable.');
        return;
      }
      try {
        const binStr = atob(res.base64);
        const bytes = new Uint8Array(binStr.length);
        for (let i = 0; i < binStr.length; i += 1) bytes[i] = binStr.charCodeAt(i);
        const mime = res.mimeType || 'image/jpeg';
        const file = new File([bytes], `shop_selfie_${Date.now()}.jpg`, { type: mime });
        setPhotoFile(file);
        setPhotoPreview(`data:${mime};base64,${res.base64}`);
        setCaptureSource('android_camera');
        setCapturedAtClient(res.capturedAt || new Date().toISOString());
        if (typeof res.lat === 'number' && typeof res.lng === 'number') {
          setGpsCoords({
            lat: res.lat,
            lng: res.lng,
            accuracyM: res.accuracyM,
            isMock: Boolean(res.isMock),
          });
        }
        setErrorMsg(null);
      } catch {
        setErrorMsg('Failed to read captured selfie photo.');
      }
    };
    return () => {
      delete win.hoasOnShopPhotoCaptured;
    };
  }, [isOpen]);

  if (!isOpen) return null;

  const handleOpenLiveCamera = () => {
    setErrorMsg(null);
    const bridge = (
      window as unknown as {
        HoasAndroidBridge?: { captureShopVisitPhoto?: () => void };
      }
    ).HoasAndroidBridge;

    if (bridge?.captureShopVisitPhoto) {
      setIsCapturing(true);
      bridge.captureShopVisitPhoto();
      return;
    }

    webCamInputRef.current?.click();
  };

  const handleWebCameraFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setIsCapturing(true);
    setCaptureSource('web_camera');
    setPhotoFile(file);
    setCapturedAtClient(new Date().toISOString());
    const reader = new FileReader();
    reader.onload = () => setPhotoPreview(String(reader.result || ''));
    reader.readAsDataURL(file);

    if (!navigator.geolocation) {
      setIsCapturing(false);
      setErrorMsg('Browser GPS not supported. Please use the Android CRM app.');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setIsCapturing(false);
        setGpsCoords({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracyM: Math.round(pos.coords.accuracy || 0),
          isMock: false,
        });
      },
      () => {
        setIsCapturing(false);
        setErrorMsg('Location access denied. Turn on phone GPS to verify shop visit.');
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (!shopName.trim()) {
      setErrorMsg('Enter Site / Client / Place Name.');
      return;
    }
    if (!photoFile) {
      setErrorMsg('Please capture a live selfie at the visit location.');
      return;
    }
    if (!gpsCoords) {
      setErrorMsg('Live GPS lock not captured. Turn on Location and retake photo.');
      return;
    }
    if (gpsCoords.isMock) {
      setErrorMsg('Fake / Mock GPS app detected. Disable Mock Location in Developer Options.');
      return;
    }

    setIsSubmitting(true);
    try {
      const fd = new FormData();
      fd.append('file', photoFile);
      fd.append('shopName', shopName.trim());
      fd.append('contactNumber', contactNumber.trim());
      fd.append('outcome', outcome);
      fd.append('notes', notes.trim());
      fd.append('lat', String(gpsCoords.lat));
      fd.append('lng', String(gpsCoords.lng));
      if (gpsCoords.accuracyM !== undefined) fd.append('accuracyM', String(gpsCoords.accuracyM));
      fd.append('isMock', String(Boolean(gpsCoords.isMock)));
      fd.append('captureSource', captureSource);
      if (capturedAtClient) fd.append('capturedAtClient', capturedAtClient);
      if (prefill?.leadId) fd.append('leadId', prefill.leadId);
      if (prefill?.siteVisitId) fd.append('siteVisitId', prefill.siteVisitId);

      const res = await fetch('/api/visits/shop-proof', { method: 'POST', body: fd });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success || !json.data) {
        setErrorMsg(json?.error || 'Could not upload shop visit proof.');
        return;
      }
      onSubmitted?.(json.data as ShopVisitProof);
      onClose();
    } catch {
      setErrorMsg('Network error uploading visit proof.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="bg-white w-full sm:max-w-md sm:rounded-3xl rounded-t-3xl overflow-hidden shadow-2xl max-h-[92vh] flex flex-col">
        <div className="bg-[#0B1B3D] px-5 py-4 text-white flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-violet-500/20 border border-violet-400/30 flex items-center justify-center shrink-0">
              <Camera className="w-4 h-4 text-violet-300" />
            </div>
            <div className="min-w-0">
              <h3 className="font-extrabold text-sm truncate">Log Field Visit</h3>
              <p className="text-[11px] text-blue-200 truncate">
                Live selfie at visit location + GPS &amp; server timestamp
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl bg-white/10 hover:bg-white/20 cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-4 sm:p-5 space-y-3.5 overflow-y-auto">
          {errorMsg && (
            <div className="bg-rose-50 border border-rose-200 text-rose-700 rounded-2xl px-3 py-2.5 text-xs font-semibold flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Camera-Only Capture Box (No Gallery Picker) */}
          <div className="rounded-2xl border border-slate-200 bg-slate-50 p-3 space-y-2.5">
            <input
              ref={webCamInputRef}
              type="file"
              accept="image/*"
              capture="user"
              onChange={handleWebCameraFile}
              className="hidden"
            />
            {photoPreview ? (
              <div className="relative rounded-xl overflow-hidden bg-slate-900 h-44">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={photoPreview} alt="Live shop selfie" className="w-full h-full object-cover" />
                <button
                  type="button"
                  onClick={handleOpenLiveCamera}
                  className="absolute bottom-2 right-2 px-3 py-1.5 rounded-xl bg-slate-900/80 text-white text-[11px] font-bold hover:bg-slate-900 cursor-pointer"
                >
                  Retake Selfie
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={handleOpenLiveCamera}
                disabled={isCapturing}
                className="w-full py-6 rounded-xl border-2 border-dashed border-violet-300 bg-violet-50/50 hover:bg-violet-50 text-violet-800 flex flex-col items-center justify-center gap-1.5 cursor-pointer transition-colors"
              >
                {isCapturing ? (
                  <Loader2 className="w-6 h-6 animate-spin text-violet-600" />
                ) : (
                  <Camera className="w-6 h-6 text-violet-600" />
                )}
                <span className="text-xs font-extrabold">
                  {isCapturing ? 'Opening Camera & Locking GPS...' : 'Take Live Selfie (Shop Visible Behind)'}
                </span>
                <span className="text-[10px] text-violet-600 font-medium">
                  Gallery upload disabled · Captures live GPS &amp; server time
                </span>
              </button>
            )}

            {gpsCoords && (
              <div
                className={`flex items-center justify-between text-[11px] font-bold px-2.5 py-1.5 rounded-xl border ${
                  gpsCoords.isMock
                    ? 'bg-rose-50 text-rose-700 border-rose-300'
                    : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                }`}
              >
                <span className="inline-flex items-center gap-1">
                  {gpsCoords.isMock ? <AlertTriangle className="w-3.5 h-3.5" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
                  {gpsCoords.isMock
                    ? 'Fake GPS Detected!'
                    : `GPS Verified (${gpsCoords.lat.toFixed(4)}, ${gpsCoords.lng.toFixed(4)})`}
                </span>
                {gpsCoords.accuracyM !== undefined && (
                  <span>±{gpsCoords.accuracyM}m</span>
                )}
              </div>
            )}
          </div>

          <div>
            <label className="text-[11px] font-bold text-slate-600 block mb-1">
              {IS_SOFTWARE_SALES ? 'Client / Place Name *' : 'Site / Client / Place Name *'}
            </label>
            <input
              type="text"
              required
              placeholder={
                IS_SOFTWARE_SALES
                  ? 'e.g. Spicy Tadka Restaurant / Client Office'
                  : 'e.g. Green Valley Villa / Client Site'
              }
              value={shopName}
              onChange={(e) => setShopName(e.target.value)}
              className="w-full border border-slate-200 rounded-xl px-3 py-2 text-xs text-slate-900 outline-none focus:border-violet-500"
            />
          </div>

          <div>
            <label className="text-[11px] font-bold text-slate-600 block mb-1">
              Owner / Manager Phone (auto-creates Lead if new)
            </label>
            <input
              type="tel"
              placeholder="e.g. +91 98450 11223"
              value={contactNumber}
              onChange={(e) => setContactNumber(e.target.value)}
              className="w-full border border-slate-200 rounded-xl px-3 py-2 text-xs font-mono text-slate-900 outline-none focus:border-violet-500"
            />
          </div>

          <div>
            <label className="text-[11px] font-bold text-slate-600 block mb-1">Visit Outcome</label>
            <div className="flex flex-wrap gap-1.5">
              {OUTCOMES.map((d) => {
                const active = outcome === d;
                const cfg = RUNO_DISPOSITIONS[d];
                return (
                  <button
                    key={d}
                    type="button"
                    onClick={() => setOutcome(d)}
                    className={`text-[11px] font-bold px-2.5 py-1.5 rounded-xl border cursor-pointer transition-all ${
                      active ? `${cfg.color} border-transparent` : `${cfg.badge}`
                    }`}
                  >
                    {cfg.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <label className="text-[11px] font-bold text-slate-600 block mb-1">Meeting Notes</label>
            <textarea
              rows={2}
              placeholder="Owner spoke? Software demo requested, POS/Billing details..."
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="w-full border border-slate-200 rounded-xl px-3 py-2 text-xs text-slate-900 outline-none focus:border-violet-500 resize-none"
            />
          </div>

          <div className="flex items-center gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 py-2.5 rounded-xl border border-slate-200 text-xs font-bold text-slate-600 hover:bg-slate-50 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSubmitting || isCapturing}
              className="flex-1 py-2.5 rounded-xl bg-violet-600 hover:bg-violet-500 disabled:opacity-60 text-white text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              {isSubmitting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ShieldCheck className="w-3.5 h-3.5" />}
              <span>{isSubmitting ? 'Verifying & Uploading...' : 'Submit Verified Visit'}</span>
            </button>
          </div>
          <p className="text-[10px] text-center text-slate-400 flex items-center justify-center gap-1">
            <MapPin className="w-3 h-3" />
            Server verifies exact IST timestamp &amp; anti-spoof GPS on submit
          </p>
        </form>
      </div>
    </div>
  );
}
