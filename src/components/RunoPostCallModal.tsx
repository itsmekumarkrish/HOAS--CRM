'use client';

import React, { useEffect, useRef, useState } from 'react';
import {
  X,
  Calendar,
  Clock,
  MessageSquare,
  Mic,
  Square,
  CheckCircle,
  PhoneOutgoing,
  PhoneIncoming,
  Send,
  BookOpen,
  ChevronDown,
  Upload,
  User,
  Tag,
} from 'lucide-react';
import { LeadSource, RunoDisposition } from '@/types/crm';
import { RUNO_DISPOSITIONS } from '@/lib/mockData';
import CallAudioPlayer from '@/components/CallAudioPlayer';

export interface PostCallSaveData {
  id?: string;
  callerNumber: string;
  callerName?: string;
  calleeNumber: string;
  calleeName?: string;
  callType: 'incoming' | 'outgoing';
  durationSeconds: number;
  ringDurationSeconds?: number;
  timestamp?: string;
  note: string;
  tags: string[];
  disposition?: RunoDisposition;
  nextFollowUpDate?: string;
  nextFollowUpTime?: string;
  recordingUrl?: string;
  hasRecording?: boolean;
  email?: string;
  leadSource?: LeadSource;
  propertyInterest?: string;
  budget?: string;
}

export interface PostCallPrefill {
  id?: string;
  isEdit?: boolean;
  callerName?: string;
  callerNumber?: string;
  callType?: 'incoming' | 'outgoing';
  durationSeconds?: number;
  ringDurationSeconds?: number;
  timestamp?: string;
  hasRecording?: boolean;
  recordingFileName?: string;
  recordingUrl?: string;
  disposition?: RunoDisposition;
  note?: string;
  nextFollowUpDate?: string;
  nextFollowUpTime?: string;
  email?: string;
  leadSource?: LeadSource;
  propertyInterest?: string;
  budget?: string;
}

interface RunoPostCallModalProps {
  isOpen: boolean;
  onClose: () => void;
  autoRecordEnabled?: boolean;
  agentId?: string;
  agentName?: string;
  onSave: (data: PostCallSaveData) => void;
  prefill?: PostCallPrefill;
}

const DISPOSITION_ORDER: RunoDisposition[] = [
  'interested_hot',
  'site_visit_scheduled',
  'follow_up',
  'rnr',
  'busy',
  'budget_mismatch',
  'not_interested',
  'closed_won',
];

const LEAD_TYPE_CHIPS = [
  'Direct Call',
  '99acres',
  'MagicBricks',
  'Housing.com',
  'Meta / FB Ads',
  'Google Ads',
  'Justdial',
  'Referral',
  'Other',
];

const WHATSAPP_TEMPLATES = [
  { label: '📋 Send Brochure', text: 'Hi, please find the HOAS project brochure here: [link]' },
  { label: '📍 Send Location', text: 'Hi, here is our project location: https://maps.google.com/?q=HOAS+Habitat' },
  { label: '💰 Payment Plan', text: 'Hi, please find our flexible payment plan details here: [link]' },
];

export default function RunoPostCallModal({
  isOpen,
  onClose,
  autoRecordEnabled = true,
  agentId = 'agent-1',
  agentName = 'Relationship Manager',
  onSave,
  prefill,
}: RunoPostCallModalProps) {
  const [selectedDisp, setSelectedDisp] = useState<RunoDisposition | null>(null);
  const [followUpDate, setFollowUpDate] = useState('');
  const [followUpTime, setFollowUpTime] = useState('');
  const [note, setNote] = useState('');
  const [callerNumber, setCallerNumber] = useState(prefill?.callerNumber ?? '');
  const [callerName, setCallerName] = useState(prefill?.callerName ?? '');
  const [email, setEmail] = useState('');
  const [emailError, setEmailError] = useState('');
  const [leadSource, setLeadSource] = useState<string>('Direct Call');
  const [customLeadSource, setCustomLeadSource] = useState('');
  const [propertyInterest, setPropertyInterest] = useState('');
  const [budget, setBudget] = useState('');
  const [showProfileFields, setShowProfileFields] = useState(false);

  const [isRecordingMic, setIsRecordingMic] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [showScriptGuide, setShowScriptGuide] = useState(false);
  const [recordedUrl, setRecordedUrl] = useState<string | undefined>(prefill?.recordingUrl);
  const [recordedFile, setRecordedFile] = useState<File | null>(null);
  const [recordedDuration, setRecordedDuration] = useState<number>(prefill?.durationSeconds ?? 0);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const recordStartRef = useRef<number>(0);

  useEffect(() => {
    if (!isOpen) return;
    const isZeroSecNative = Boolean(
      !prefill?.isEdit && prefill?.id?.startsWith('android-') && prefill?.durationSeconds === 0
    );
    setCallerNumber(prefill?.callerNumber ?? '');
    setCallerName(prefill?.callerName ?? '');
    setEmail(prefill?.email ?? '');
    setEmailError('');

    const initSource = prefill?.leadSource || 'Direct Call';
    if (LEAD_TYPE_CHIPS.includes(initSource) && initSource !== 'Other') {
      setLeadSource(initSource);
      setCustomLeadSource('');
    } else if (prefill?.leadSource) {
      setLeadSource('Other');
      setCustomLeadSource(prefill.leadSource);
    } else {
      setLeadSource('Direct Call');
      setCustomLeadSource('');
    }

    setPropertyInterest(prefill?.propertyInterest ?? '');
    setBudget(prefill?.budget ?? '');
    setShowProfileFields(Boolean(prefill?.email || prefill?.propertyInterest || prefill?.budget));

    setRecordedUrl(prefill?.recordingUrl);
    setRecordedFile(null);
    setRecordedDuration(prefill?.durationSeconds ?? 0);
    setSelectedDisp(prefill?.disposition ?? (isZeroSecNative ? 'rnr' : null));
    setFollowUpDate(prefill?.nextFollowUpDate ?? '');
    setFollowUpTime(prefill?.nextFollowUpTime ?? '');
    setNote(prefill?.note ?? '');
    setIsSaving(false);
  }, [isOpen, prefill]);

  if (!isOpen) return null;

  const isNotConnected = selectedDisp === 'rnr' || selectedDisp === 'busy';
  const isUnansweredPrefill = Boolean(
    prefill?.callerNumber && prefill?.durationSeconds === 0 && !recordedUrl
  );
  const hasRealAudio = Boolean(recordedUrl);
  const willAttachRecording =
    hasRealAudio ||
    (autoRecordEnabled &&
      !isNotConnected &&
      !isUnansweredPrefill &&
      !prefill?.id?.startsWith('android-'));

  const validateEmail = (val: string): boolean => {
    const trimmed = val.trim();
    if (!trimmed) {
      setEmailError('');
      return true;
    }
    const regex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!regex.test(trimmed)) {
      setEmailError('Enter a valid email (e.g. name@domain.com)');
      return false;
    }
    setEmailError('');
    return true;
  };

  const toggleMicRecording = async () => {
    if (isRecordingMic && mediaRecorderRef.current) {
      mediaRecorderRef.current.stop();
      setIsRecordingMic(false);
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      const chunks: BlobPart[] = [];
      recordStartRef.current = Date.now();
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunks.push(e.data);
      };
      recorder.onstop = () => {
        const blob = new Blob(chunks, { type: 'audio/webm' });
        const cleanName = (callerName || 'Call').replace(/\s+/g, '_');
        const file = new File([blob], `REC_${cleanName}_${Date.now()}.webm`, { type: 'audio/webm' });
        const url = URL.createObjectURL(blob);
        setRecordedFile(file);
        setRecordedUrl(url);
        const elapsed = Math.max(1, Math.round((Date.now() - recordStartRef.current) / 1000));
        setRecordedDuration(elapsed);
        stream.getTracks().forEach((t) => t.stop());
      };
      mediaRecorderRef.current = recorder;
      recorder.start();
      setIsRecordingMic(true);
    } catch {
      // Mic permission denied or unavailable
    }
  };

  const handleAttachAudioFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const url = URL.createObjectURL(file);
    setRecordedFile(file);
    setRecordedUrl(url);

    const tempAudio = new Audio(url);
    tempAudio.addEventListener('loadedmetadata', () => {
      if (Number.isFinite(tempAudio.duration) && tempAudio.duration > 0) {
        setRecordedDuration(Math.round(tempAudio.duration));
      }
    });
  };

  const needsFollowUpDate =
    selectedDisp === 'follow_up' || selectedDisp === 'site_visit_scheduled';

  const handleSave = async () => {
    if (isSaving) return;
    if (email.trim() && !validateEmail(email)) return;
    setIsSaving(true);

    const finalDuration =
      prefill?.durationSeconds !== undefined
        ? prefill.durationSeconds
        : isNotConnected
        ? 0
        : recordedDuration;

    let uploadedUrl = recordedUrl;
    if (recordedFile && navigator.onLine) {
      try {
        const formData = new FormData();
        formData.append('file', recordedFile);
        formData.append('agentId', agentId);
        formData.append('callerNumber', callerNumber || 'unknown');
        const res = await fetch('/api/recordings/upload', {
          method: 'POST',
          body: formData,
        });
        if (res.ok) {
          const data = await res.json();
          if (data?.recordingUrl) {
            uploadedUrl = data.recordingUrl;
          }
        }
      } catch {
        // Keep local blob URL if cloud upload fails
      }
    }

    const finalUrl = prefill?.recordingUrl && !recordedFile ? prefill.recordingUrl : uploadedUrl;
    const finalSource = (
      leadSource === 'Other' ? customLeadSource.trim() || 'Other' : leadSource
    ) as LeadSource;

    onSave({
      id: prefill?.id,
      callerNumber: callerNumber.trim() || '+91 00000 00000',
      callerName: callerName.trim() || undefined,
      calleeNumber: '+91 99999 00001',
      calleeName: agentName,
      callType: prefill?.callType ?? 'outgoing',
      durationSeconds: finalDuration,
      ringDurationSeconds: prefill?.ringDurationSeconds,
      timestamp: prefill?.timestamp,
      note,
      tags: finalSource ? [finalSource] : [],
      disposition: selectedDisp ?? undefined,
      nextFollowUpDate: followUpDate || undefined,
      nextFollowUpTime: followUpTime || undefined,
      recordingUrl: finalUrl,
      hasRecording: Boolean(finalUrl),
      email: email.trim() || undefined,
      leadSource: finalSource,
      propertyInterest: propertyInterest.trim() || undefined,
      budget: budget.trim() || undefined,
    });

    setIsSaving(false);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-3 sm:p-4">
      <div className="bg-white w-full max-w-md rounded-3xl shadow-2xl max-h-[90vh] flex flex-col overflow-hidden">
        {/* Navy Header */}
        <div className="bg-[#0B1B3D] px-5 py-4 text-white flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h2 className="font-extrabold text-base leading-tight">
              {prefill?.isEdit ? 'Edit Call & Lead Details' : 'Post-Call Disposition'}
            </h2>
            <div className="flex items-center gap-1.5 mt-1 text-xs text-blue-200">
              {prefill?.callType === 'incoming' ? (
                <PhoneIncoming className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              ) : (
                <PhoneOutgoing className="w-3.5 h-3.5 text-blue-300 shrink-0" />
              )}
              <span className="font-mono truncate">
                {prefill?.callerNumber || callerNumber || 'New Call Log'}
              </span>
              {prefill?.durationSeconds !== undefined && (
                <span className="text-blue-300 font-semibold shrink-0">
                  {prefill.durationSeconds === 0
                    ? prefill.ringDurationSeconds
                      ? `· Rang ${prefill.ringDurationSeconds}s · 0s Talk (Not Answered)`
                      : '· 0s · Not Answered'
                    : `· ${Math.floor(prefill.durationSeconds / 60)}m ${prefill.durationSeconds % 60}s`}
                </span>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl bg-white/10 hover:bg-white/20 text-blue-100 transition-colors shrink-0 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto no-scrollbar px-5 py-4 space-y-4">
          {/* Caller Name & Number (Always editable so new/unknown callers can be named!) */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div>
              <label className="text-[11px] font-bold text-slate-600 flex items-center gap-1 mb-1">
                <User className="w-3 h-3 text-blue-600" />
                Client / Caller Name
              </label>
              <input
                type="text"
                placeholder="Enter client name…"
                value={callerName}
                onChange={(e) => setCallerName(e.target.value)}
                className="w-full border border-slate-200 rounded-xl px-3 py-2 text-xs text-slate-900 bg-slate-50/50 outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-400"
              />
            </div>
            <div>
              <label className="text-[11px] font-bold text-slate-600 block mb-1">
                Phone Number
              </label>
              <input
                type="tel"
                placeholder="+91 98765…"
                value={callerNumber}
                onChange={(e) => setCallerNumber(e.target.value)}
                readOnly={Boolean(prefill?.callerNumber)}
                className={`w-full border border-slate-200 rounded-xl px-3 py-2 text-xs font-mono outline-none ${
                  prefill?.callerNumber
                    ? 'bg-slate-100 text-slate-600 cursor-not-allowed'
                    : 'bg-slate-50/50 text-slate-900 focus:ring-2 focus:ring-blue-500/30 focus:border-blue-400'
                }`}
              />
            </div>
          </div>

          {/* Lead Type / Source Chips */}
          <div>
            <label className="text-[11px] font-bold text-slate-600 flex items-center gap-1 mb-1.5">
              <Tag className="w-3 h-3 text-blue-600" />
              Lead Type / Source
            </label>
            <div className="flex flex-wrap gap-1.5">
              {LEAD_TYPE_CHIPS.map((src) => (
                <button
                  key={src}
                  type="button"
                  onClick={() => setLeadSource(src)}
                  className={`px-2.5 py-1 rounded-xl text-[11px] font-bold border transition-all cursor-pointer ${
                    leadSource === src
                      ? 'bg-[#0B1B3D] text-white border-[#0B1B3D] shadow-2xs'
                      : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  {src}
                </button>
              ))}
            </div>
            {leadSource === 'Other' && (
              <input
                type="text"
                placeholder="Enter custom source (e.g. Pamphlet, Walk-in, Broker…)"
                value={customLeadSource}
                onChange={(e) => setCustomLeadSource(e.target.value)}
                className="mt-2 w-full border border-blue-300 rounded-xl px-3 py-2 text-xs text-slate-900 bg-blue-50/30 outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
              />
            )}
          </div>

          {/* Optional Lead Profile Drawer (Email, Stay/Rent, Family Income) */}
          <div className="border border-slate-200 rounded-2xl overflow-hidden">
            <button
              type="button"
              onClick={() => setShowProfileFields(!showProfileFields)}
              className="w-full flex items-center justify-between px-3.5 py-2 bg-slate-50 hover:bg-slate-100 text-[11px] font-bold text-slate-700 transition-colors cursor-pointer"
            >
              <span>More Lead Details (Email, Stay/Rent, Monthly Income)</span>
              <ChevronDown
                className={`w-3.5 h-3.5 text-slate-400 transition-transform ${
                  showProfileFields ? 'rotate-180' : ''
                }`}
              />
            </button>
            {showProfileFields && (
              <div className="p-3 bg-white space-y-2.5 border-t border-slate-100">
                <div>
                  <label className="text-[11px] font-bold text-slate-500 block mb-1">
                    Email ID <span className="font-normal text-slate-400">(Optional)</span>
                  </label>
                  <input
                    type="email"
                    placeholder="e.g. client@example.com"
                    value={email}
                    onChange={(e) => {
                      setEmail(e.target.value);
                      if (emailError) validateEmail(e.target.value);
                    }}
                    onBlur={() => validateEmail(email)}
                    className={`w-full border rounded-xl px-3 py-2 text-xs text-slate-900 bg-slate-50/50 outline-none ${
                      emailError
                        ? 'border-rose-400 bg-rose-50/30'
                        : 'border-slate-200 focus:border-blue-400'
                    }`}
                  />
                  {emailError && (
                    <p className="text-[11px] text-rose-500 font-semibold mt-1">{emailError}</p>
                  )}
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="text-[11px] font-bold text-slate-500 block mb-1">
                      Current Stay &amp; Rent
                    </label>
                    <input
                      type="text"
                      placeholder="e.g. Rented · ₹20k/mo"
                      value={propertyInterest}
                      onChange={(e) => setPropertyInterest(e.target.value)}
                      className="w-full border border-slate-200 rounded-xl px-2.5 py-2 text-xs text-slate-800 bg-slate-50/50 outline-none focus:border-blue-400"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] font-bold text-slate-500 block mb-1">
                      Family Income / Mo
                    </label>
                    <input
                      type="text"
                      placeholder="e.g. ₹85,000/mo"
                      value={budget}
                      onChange={(e) => setBudget(e.target.value)}
                      className="w-full border border-slate-200 rounded-xl px-2.5 py-2 text-xs text-slate-800 bg-slate-50/50 outline-none focus:border-blue-400"
                    />
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Call Recording Section */}
          <div>
            <div className="flex items-center justify-between gap-2 mb-2 flex-wrap">
              <p className="text-xs font-bold text-slate-500 uppercase tracking-wide flex items-center gap-1.5">
                <span
                  className={`w-2 h-2 rounded-full ${
                    hasRealAudio
                      ? 'bg-emerald-500 animate-pulse'
                      : isUnansweredPrefill || isNotConnected
                      ? 'bg-slate-300'
                      : 'bg-amber-400'
                  }`}
                />
                {hasRealAudio
                  ? 'Call Audio Synced'
                  : isUnansweredPrefill || isNotConnected
                  ? 'Unanswered Call (0s)'
                  : 'Call Recording'}
              </p>
              <div className="flex items-center gap-1.5">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="audio/*,.m4a,.mp3,.amr,.wav,.ogg"
                  onChange={handleAttachAudioFile}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="flex items-center gap-1 text-[11px] font-bold px-2.5 py-1 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-700 transition-colors cursor-pointer"
                  title="Attach SIM call recording file from phone"
                >
                  <Upload className="w-3 h-3" />
                  Attach Audio
                </button>
                <button
                  type="button"
                  onClick={toggleMicRecording}
                  className={`flex items-center gap-1 text-[11px] font-bold px-2.5 py-1 rounded-lg transition-colors cursor-pointer ${
                    isRecordingMic
                      ? 'bg-rose-600 text-white animate-pulse'
                      : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
                  }`}
                >
                  {isRecordingMic ? (
                    <>
                      <Square className="w-3 h-3 fill-current" />
                      Stop Mic
                    </>
                  ) : (
                    <>
                      <Mic className="w-3 h-3 text-rose-500" />
                      {recordedUrl ? 'Re-record' : 'Record Mic'}
                    </>
                  )}
                </button>
              </div>
            </div>

            {hasRealAudio ? (
              <div className="space-y-1.5">
                <CallAudioPlayer
                  recordingUrl={recordedUrl}
                  fileName={
                    recordedFile?.name ??
                    prefill?.recordingFileName ??
                    `REC_${(callerName || 'Call').replace(/\s+/g, '_')}.m4a`
                  }
                  durationSeconds={
                    prefill?.durationSeconds && prefill.durationSeconds > 0
                      ? prefill.durationSeconds
                      : recordedDuration
                  }
                  compact={false}
                />
                {prefill?.recordingUrl && !recordedFile && (
                  <p className="text-[11px] text-emerald-700 font-semibold flex items-center gap-1 px-1">
                    <CheckCircle className="w-3 h-3 shrink-0" />
                    Recording already saved automatically to cloud — tap below to save details.
                  </p>
                )}
              </div>
            ) : isUnansweredPrefill || isNotConnected ? (
              <div className="bg-slate-50 border border-slate-200 rounded-2xl px-3.5 py-2.5 text-xs text-slate-600 font-medium">
                {prefill?.ringDurationSeconds
                  ? `Rang for ${prefill.ringDurationSeconds}s without answer (Android only records audio after pickup).`
                  : 'No call recording — call was not answered (0s).'}
              </div>
            ) : (
              <div className="bg-amber-50 border border-amber-200 rounded-2xl px-3.5 py-2.5 text-[11px] text-amber-800 leading-relaxed">
                {willAttachRecording
                  ? 'No live audio attached yet. Tap Attach Audio to pick a phone recording, or Record Mic.'
                  : 'Call ended without a synced audio file. Ensure Auto Call Recording is enabled in your Phone Dialer settings, or attach manually.'}
              </div>
            )}
          </div>

          {/* Collapsible HOAS Calling Script & FAQ Guide */}
          <div className="border border-slate-200 rounded-2xl overflow-hidden">
            <button
              type="button"
              onClick={() => setShowScriptGuide(!showScriptGuide)}
              className="w-full flex items-center justify-between px-3.5 py-2.5 bg-slate-50 hover:bg-slate-100 text-xs font-bold text-slate-800 transition-colors cursor-pointer"
            >
              <span className="flex items-center gap-1.5">
                <BookOpen className="w-3.5 h-3.5 text-blue-600" />
                HOAS Calling Script &amp; FAQs
              </span>
              <ChevronDown
                className={`w-4 h-4 text-slate-400 transition-transform ${
                  showScriptGuide ? 'rotate-180' : ''
                }`}
              />
            </button>
            {showScriptGuide && (
              <div className="p-3 bg-white text-[11px] text-slate-600 space-y-2 border-t border-slate-100 leading-relaxed">
                <p>
                  <strong className="text-slate-900">1. Hook:</strong> Help families move from{' '}
                  <em>rented home → own home</em> without extra money.
                </p>
                <p>
                  <strong className="text-slate-900">2. Rent vs Own (₹20k/mo @ 10% hike):</strong>{' '}
                  5 yrs = <strong>₹14.65L</strong> · 10 yrs = <strong>₹38.25L</strong> spent with zero ownership.
                </p>
                <p>
                  <strong className="text-slate-900">3. Process:</strong> Full Family Financial Assessment + 3-mo verification → Report in <strong>15 working days</strong> → <strong>20+ banks</strong> evaluated (up to 10 offers) + Dedicated RM.
                </p>
                <p>
                  <strong className="text-slate-900">4. Plan:</strong> <strong>₹9,999 + GST</strong> (one-time, non-refundable). No bank guarantee, no forced property purchase.
                </p>
              </div>
            )}
          </div>

          {/* Disposition Grid */}
          <div>
            <p className="text-[11px] font-bold text-slate-500 uppercase tracking-wide mb-2">
              Select Outcome
            </p>
            <div className="grid grid-cols-2 gap-2">
              {DISPOSITION_ORDER.map((d) => {
                const cfg = RUNO_DISPOSITIONS[d];
                const isActive = selectedDisp === d;
                const dotColor = cfg.color.split(' ')[0];
                return (
                  <button
                    key={d}
                    type="button"
                    onClick={() => setSelectedDisp(isActive ? null : d)}
                    className={`relative flex items-center gap-2 px-3 py-2.5 min-h-[48px] rounded-2xl text-xs font-bold text-left border transition-all cursor-pointer ${
                      isActive
                        ? cfg.color + ' border-transparent shadow-sm'
                        : 'bg-slate-50/70 border-slate-200 text-slate-700 hover:border-slate-300 hover:bg-slate-100'
                    }`}
                  >
                    <span
                      className={`w-2 h-2 rounded-full shrink-0 ${
                        isActive ? 'bg-white' : dotColor
                      }`}
                    />
                    <span className="leading-snug flex-1">{cfg.label}</span>
                    {isActive && <CheckCircle className="w-3.5 h-3.5 text-white shrink-0" />}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Follow-up Date + Time (shown for follow_up / site_visit_scheduled) */}
          {needsFollowUpDate && (
            <div className="bg-blue-50 border border-blue-200 rounded-2xl p-3.5 space-y-3">
              <p className="text-xs font-bold text-blue-700 flex items-center gap-1.5">
                <Calendar className="w-3.5 h-3.5" />
                Schedule Follow-up
              </p>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-[11px] text-blue-600 font-semibold block mb-1">Date</label>
                  <input
                    type="date"
                    value={followUpDate}
                    onChange={(e) => setFollowUpDate(e.target.value)}
                    className="w-full border border-blue-200 rounded-xl px-2.5 py-2 text-xs text-slate-800 outline-none focus:ring-2 focus:ring-blue-400/30 bg-white"
                  />
                </div>
                <div>
                  <label className="text-[11px] text-blue-600 font-semibold block mb-1 flex items-center gap-1">
                    <Clock className="w-3 h-3" />Time
                  </label>
                  <input
                    type="time"
                    value={followUpTime}
                    onChange={(e) => setFollowUpTime(e.target.value)}
                    className="w-full border border-blue-200 rounded-xl px-2.5 py-2 text-xs text-slate-800 outline-none focus:ring-2 focus:ring-blue-400/30 bg-white"
                  />
                </div>
              </div>
            </div>
          )}

          {/* Notes */}
          <div>
            <label className="text-xs font-bold text-slate-500 uppercase tracking-wide flex items-center gap-1.5 mb-2">
              <MessageSquare className="w-3.5 h-3.5" />
              Call Notes
            </label>
            <textarea
              rows={3}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="What did you discuss? Key objections, next steps…"
              className="w-full border border-slate-200 rounded-xl px-3 py-2.5 text-sm text-slate-800 placeholder-slate-400 outline-none focus:ring-2 focus:ring-blue-500/30 resize-none"
            />
          </div>

          {/* WhatsApp Quick Actions */}
          <div>
            <p className="text-xs font-bold text-slate-500 uppercase tracking-wide mb-2">
              WhatsApp Quick Send
            </p>
            <div className="flex flex-col gap-2">
              {WHATSAPP_TEMPLATES.map((tpl) => (
                <button
                  key={tpl.label}
                  type="button"
                  onClick={() => {
                    const number = (callerNumber || prefill?.callerNumber || '').replace(/\D/g, '');
                    const url = `https://wa.me/${number}?text=${encodeURIComponent(tpl.text)}`;
                    window.open(url, '_blank');
                  }}
                  className="flex items-center gap-2 px-3 py-2.5 rounded-xl bg-[#25D366]/10 border border-[#25D366]/20 text-[#128C3B] text-xs font-semibold hover:bg-[#25D366]/20 transition-all text-left cursor-pointer"
                >
                  <Send className="w-3.5 h-3.5 shrink-0" />
                  {tpl.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Sticky Footer */}
        <div className="px-5 py-3.5 bg-white border-t border-slate-100 shrink-0">
          <button
            type="button"
            onClick={handleSave}
            disabled={isSaving || Boolean(emailError)}
            className="w-full bg-[#0B1B3D] hover:bg-[#142b5c] active:bg-[#061227] disabled:opacity-60 text-white font-extrabold py-3.5 rounded-2xl text-sm flex items-center justify-center gap-2 shadow-lg transition-all cursor-pointer"
          >
            <CheckCircle className="w-4 h-4 text-blue-400" />
            {isSaving
              ? 'SAVING & SYNCING…'
              : prefill?.isEdit
              ? 'UPDATE CALL & LEAD DETAILS'
              : prefill?.recordingUrl && !recordedFile
              ? 'SAVE OUTCOME & NOTES'
              : 'SAVE AND EXIT'}
          </button>
        </div>
      </div>
    </div>
  );
}
