'use client';

import React, { useEffect, useRef, useState } from 'react';
import { BRAND, INDUSTRY_UI } from '@/lib/tenantConfig';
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
  Phone,
  FileText,
  MapPin,
  IndianRupee,
  ShieldCheck,
} from 'lucide-react';
import { CRMUser, LeadSource, RunoDisposition } from '@/types/crm';
import { RUNO_DISPOSITIONS } from '@/lib/mockData';
import { toIstIsoDate } from '@/lib/dateFilter';
import {
  formatTimeDisplay,
  getCurrentIstDateTimeStrings,
  getFuturePmAlternative,
  getFuturePresetSchedule,
  isScheduleInPastIst,
  parseTimeTo24h,
} from '@/lib/followUps';
import { sanitizeMapUrl } from '@/lib/visitLocation';
import { getOrdinalLabel } from '@/lib/callSequence';
import CallAudioPlayer from '@/components/CallAudioPlayer';
import EmployeeSelectDropdown from '@/components/EmployeeSelectDropdown';
import { getTrustScoreMeta } from '@/components/TrustScoreBar';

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
  clearFollowUpOnPool?: boolean;
  recordingUrl?: string;
  hasRecording?: boolean;
  email?: string;
  leadSource?: LeadSource;
  propertyInterest?: string;
  budget?: string;
  trustScore?: number | null;
  visitAssignedToId?: string;
  visitAssignedToName?: string;
  visitLocationAddress?: string;
  visitLocationUrl?: string;
  visitLocationNotes?: string;
}

export interface PostCallPrefill {
  id?: string;
  isEdit?: boolean;
  attemptNumber?: number;
  previousDisposition?: RunoDisposition;
  hasExistingFollowUp?: boolean;
  previousTrustScore?: number;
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
  trustScore?: number;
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
  users?: CRMUser[];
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

const DISPOSITION_STYLES: Record<RunoDisposition, { dot: string; active: string }> = {
  interested_hot: { dot: 'bg-emerald-500', active: 'bg-emerald-500 text-white' },
  site_visit_scheduled: { dot: 'bg-violet-600', active: 'bg-violet-600 text-white' },
  follow_up: { dot: 'bg-blue-600', active: 'bg-blue-600 text-white' },
  rnr: { dot: 'bg-amber-500', active: 'bg-amber-500 text-white' },
  busy: { dot: 'bg-slate-600', active: 'bg-slate-700 text-white' },
  budget_mismatch: { dot: 'bg-amber-700', active: 'bg-amber-700 text-white' },
  not_interested: { dot: 'bg-rose-500', active: 'bg-rose-500 text-white' },
  closed_won: { dot: 'bg-emerald-700', active: 'bg-emerald-700 text-white' },
};

const LEAD_TYPE_CHIPS: readonly string[] = INDUSTRY_UI.postCallSources;

const WHATSAPP_TEMPLATES = [
  { id: 'brochure', label: 'Brochure', text: INDUSTRY_UI.brochureTemplateText },
  { id: 'location', label: INDUSTRY_UI.locationTemplateLabel, text: INDUSTRY_UI.locationTemplateText },
  { id: 'plan', label: INDUSTRY_UI.planTemplateLabel, text: INDUSTRY_UI.planTemplateText },
] as const;

export default function RunoPostCallModal({
  isOpen,
  onClose,
  autoRecordEnabled = true,
  agentId = 'admin-1',
  agentName = 'Relationship Manager',
  users = [],
  onSave,
  prefill,
}: RunoPostCallModalProps) {
  const [selectedDisp, setSelectedDisp] = useState<RunoDisposition | null>(null);
  const [outcomeError, setOutcomeError] = useState('');
  const [trustScore, setTrustScore] = useState<number | null>(null);
  const [trustError, setTrustError] = useState('');
  const [followUpDate, setFollowUpDate] = useState('');
  const [followUpTime, setFollowUpTime] = useState('');
  const [rnrRetryMode, setRnrRetryMode] = useState<'retry' | 'pool'>('pool');
  const [visitAssignedToId, setVisitAssignedToId] = useState(agentId);
  const [visitLocationAddress, setVisitLocationAddress] = useState('');
  const [visitLocationUrl, setVisitLocationUrl] = useState('');
  const [visitLocationNotes, setVisitLocationNotes] = useState('');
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
  const [recordingUploadError, setRecordingUploadError] = useState('');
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
    setRecordingUploadError('');
    setRecordedDuration(prefill?.durationSeconds ?? 0);
    setSelectedDisp(prefill?.disposition ?? (isZeroSecNative ? 'rnr' : null));
    setTrustScore(
      prefill?.trustScore !== undefined && prefill?.trustScore !== null
        ? prefill.trustScore
        : null
    );
    setTrustError('');
    const hadFollowUpContext = Boolean(
      prefill?.nextFollowUpDate ||
      prefill?.hasExistingFollowUp ||
      prefill?.previousDisposition === 'follow_up' ||
      prefill?.previousDisposition === 'site_visit_scheduled' ||
      prefill?.previousDisposition === 'interested_hot'
    );
    setRnrRetryMode(hadFollowUpContext ? 'retry' : 'pool');

    if (prefill?.nextFollowUpDate) {
      setFollowUpDate(prefill.nextFollowUpDate);
      setFollowUpTime(
        prefill.nextFollowUpTime
          ? (() => {
            const { hours, minutes } = parseTimeTo24h(prefill.nextFollowUpTime);
            return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
          })()
          : '11:00'
      );
    } else if (hadFollowUpContext && (prefill?.disposition ?? (isZeroSecNative ? 'rnr' : null)) === 'rnr') {
      const tmr = new Date();
      tmr.setDate(tmr.getDate() + 1);
      setFollowUpDate(toIstIsoDate(tmr));
      setFollowUpTime('11:00');
    } else {
      setFollowUpDate('');
      setFollowUpTime('');
    }
    setVisitAssignedToId(agentId || users.find((u) => u.isActive)?.id || '');
    setVisitLocationAddress('');
    setVisitLocationUrl('');
    setVisitLocationNotes('');
    setNote(prefill?.note ?? '');
    setIsSaving(false);

    return () => {
      const rec = mediaRecorderRef.current;
      if (rec) {
        if (rec.state !== 'inactive') {
          rec.stop();
        }
        rec.stream?.getTracks().forEach((track) => track.stop());
        mediaRecorderRef.current = null;
      }
      setIsRecordingMic(false);
    };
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
    setRecordingUploadError('');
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
        setRecordedUrl((prev) => {
          if (prev?.startsWith('blob:')) URL.revokeObjectURL(prev);
          return url;
        });
        setRecordedFile(file);
        const elapsed = Math.max(1, Math.round((Date.now() - recordStartRef.current) / 1000));
        setRecordedDuration(elapsed);
        stream.getTracks().forEach((t) => t.stop());
      };
      mediaRecorderRef.current = recorder;
      recorder.start();
      setIsRecordingMic(true);
    } catch {
      setRecordingUploadError('Microphone access was blocked or unavailable.');
    }
  };

  const handleAttachAudioFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.name.toLowerCase().endsWith('.amr') || file.type.includes('amr')) {
      setRecordingUploadError('AMR audio cannot play in web browsers. Please pick M4A, MP3, or WAV.');
      e.target.value = '';
      return;
    }
    setRecordingUploadError('');
    const url = URL.createObjectURL(file);
    setRecordedUrl((prev) => {
      if (prev?.startsWith('blob:')) URL.revokeObjectURL(prev);
      return url;
    });
    setRecordedFile(file);

    const tempAudio = new Audio(url);
    tempAudio.addEventListener('loadedmetadata', () => {
      if (Number.isFinite(tempAudio.duration) && tempAudio.duration > 0) {
        setRecordedDuration(Math.round(tempAudio.duration));
      }
    });
  };

  const isRnrOrBusy = selectedDisp === 'rnr' || selectedDisp === 'busy';
  const needsFollowUpDate =
    selectedDisp === 'follow_up' ||
    selectedDisp === 'site_visit_scheduled' ||
    (isRnrOrBusy && rnrRetryMode === 'retry');

  const applyFollowUpPreset = (preset: 'plus2h' | 'today5pm' | 'tomorrow11' | 'plus3days') => {
    const next = getFuturePresetSchedule(preset);
    setFollowUpDate(next.date);
    setFollowUpTime(next.time);
    if (isRnrOrBusy) setRnrRetryMode('retry');
  };

  const effectiveDuration =
    recordedDuration > 0 ? recordedDuration : prefill?.durationSeconds ?? 0;
  const connectedOutcomes: RunoDisposition[] = [
    'interested_hot',
    'site_visit_scheduled',
    'follow_up',
    'budget_mismatch',
    'closed_won',
  ];
  const isOptionalTrustOutcome =
    selectedDisp === 'rnr' || selectedDisp === 'busy' || selectedDisp === 'not_interested';
  const isTrustScoreRequired =
    !isOptionalTrustOutcome &&
    (effectiveDuration > 0 || Boolean(selectedDisp && connectedOutcomes.includes(selectedDisp)));
  const isMissingRequiredTrustScore =
    isTrustScoreRequired && (trustScore === null || trustScore === undefined);
  const trustMeta = getTrustScoreMeta(trustScore);

  const handleSave = async () => {
    if (isSaving) return;
    if (email.trim() && !validateEmail(email)) return;
    if (!selectedDisp) {
      setOutcomeError('Please select a Call Outcome / Stage before saving.');
      return;
    }
    if (needsFollowUpDate) {
      const effectiveFuDate =
        followUpDate || (selectedDisp === 'site_visit_scheduled' ? toIstIsoDate() : '');
      const effectiveFuTime = followUpTime || '11:00';
      if (effectiveFuDate && isScheduleInPastIst(effectiveFuDate, effectiveFuTime)) {
        const pmAlt = getFuturePmAlternative(effectiveFuDate, effectiveFuTime);
        setOutcomeError(
          pmAlt
            ? `${effectiveFuTime} is ${formatTimeDisplay(effectiveFuTime)} (past). Tap "Switch to ${pmAlt.label}" or pick a future time.`
            : 'Follow-up / visit time cannot be in the past. Please choose a future time.'
        );
        return;
      }
    }
    setOutcomeError('');
    if (isMissingRequiredTrustScore) {
      setTrustError('Please mark your Trust Score (0–100%) before saving this connected call.');
      return;
    }
    setTrustError('');
    setRecordingUploadError('');
    setIsSaving(true);

    const finalDuration =
      recordedFile || (recordedDuration > 0 && (prefill?.durationSeconds ?? 0) === 0)
        ? Math.max(prefill?.durationSeconds ?? 0, recordedDuration)
        : prefill?.durationSeconds !== undefined
          ? prefill.durationSeconds
          : isNotConnected
            ? 0
            : recordedDuration;

    let uploadedUrl =
      recordedUrl && !recordedUrl.startsWith('blob:') ? recordedUrl : undefined;
    if (recordedFile) {
      if (!navigator.onLine) {
        setRecordingUploadError(
          'You are offline — connect to upload the audio file, or clear attachment to save details.'
        );
        setIsSaving(false);
        return;
      }

      let cloudUrl: string | undefined;
      if (recordedFile.size <= 3_800_000) {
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
            if (data?.recordingUrl && !String(data.recordingUrl).startsWith('blob:')) {
              cloudUrl = String(data.recordingUrl);
            }
          }
        } catch {
          // Fall back to direct Backblaze B2 presigned PUT upload below
        }
      }

      if (!cloudUrl) {
        try {
          const cleanPhone = (callerNumber || 'unknown').replace(/[^\d+]/g, '') || 'unknown';
          const ext = recordedFile.name.split('.').pop() || 'm4a';
          const safeAgent = agentId.replace(/[^a-zA-Z0-9_-]/g, '') || 'agent';
          const pathname = `recordings/${safeAgent}/${Date.now()}_${cleanPhone}.${ext}`;

          const presignRes = await fetch('/api/recordings/client-upload', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              pathname,
              contentType: recordedFile.type || 'audio/mp4',
              size: recordedFile.size,
            }),
          });
          if (!presignRes.ok) {
            throw new Error('Failed to get upload URL');
          }
          const presignData = (await presignRes.json()) as {
            uploadUrl?: string;
            headers?: Record<string, string>;
            recordingUrl?: string;
            canonicalUrl?: string;
          };
          if (!presignData.uploadUrl) {
            throw new Error('Missing upload URL');
          }

          const putRes = await fetch(presignData.uploadUrl, {
            method: 'PUT',
            headers: presignData.headers,
            body: recordedFile,
          });
          if (!putRes.ok) {
            throw new Error(`Upload failed (${putRes.status})`);
          }
          cloudUrl = presignData.recordingUrl || presignData.canonicalUrl;
          if (!cloudUrl) {
            throw new Error('Missing recording URL');
          }
        } catch {
          setRecordingUploadError(
            'Audio file upload failed. Tap Save again to retry, or clear attachment.'
          );
          setIsSaving(false);
          return;
        }
      }

      uploadedUrl = cloudUrl;
    }

    const existingCloudUrl =
      prefill?.recordingUrl && !prefill.recordingUrl.startsWith('blob:')
        ? prefill.recordingUrl
        : undefined;
    const finalUrl = existingCloudUrl && !recordedFile ? existingCloudUrl : uploadedUrl;
    const finalSource = (
      leadSource === 'Other' ? customLeadSource.trim() || 'Other' : leadSource
    ) as LeadSource;

    const selectedVisitStaff = users.find((u) => u.id === visitAssignedToId);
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
      clearFollowUpOnPool: isRnrOrBusy && rnrRetryMode === 'pool',
      nextFollowUpDate:
        isRnrOrBusy && rnrRetryMode === 'pool'
          ? undefined
          : followUpDate ||
            (selectedDisp === 'site_visit_scheduled' ? toIstIsoDate() : undefined),
      nextFollowUpTime:
        isRnrOrBusy && rnrRetryMode === 'pool'
          ? undefined
          : followUpTime || (selectedDisp === 'site_visit_scheduled' ? '11:00' : undefined),
      recordingUrl: finalUrl,
      hasRecording: Boolean(finalUrl),
      email: email.trim() || undefined,
      leadSource: finalSource,
      propertyInterest: propertyInterest.trim() || undefined,
      budget: budget.trim() || undefined,
      trustScore: trustScore ?? undefined,
      visitAssignedToId:
        selectedDisp === 'site_visit_scheduled'
          ? selectedVisitStaff?.id || visitAssignedToId || agentId
          : undefined,
      visitAssignedToName:
        selectedDisp === 'site_visit_scheduled'
          ? selectedVisitStaff?.name || agentName
          : undefined,
      visitLocationAddress:
        selectedDisp === 'site_visit_scheduled'
          ? visitLocationAddress.trim() || undefined
          : undefined,
      visitLocationUrl:
        selectedDisp === 'site_visit_scheduled'
          ? sanitizeMapUrl(visitLocationUrl)
          : undefined,
      visitLocationNotes:
        selectedDisp === 'site_visit_scheduled'
          ? visitLocationNotes.trim() || undefined
          : undefined,
    });

    setIsSaving(false);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-50 flex flex-col overflow-hidden">
      <div className="bg-slate-50 w-full h-full flex flex-col overflow-hidden">
        {/* Navy Gradient Header */}
        <div className="bg-gradient-to-r from-[#0B1B3D] to-[#163168] text-white shrink-0 border-b border-blue-900/40 shadow-sm">
          <div className="w-full max-w-7xl mx-auto px-4 sm:px-6 py-3.5 sm:py-4 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="font-extrabold text-[15px] tracking-tight leading-tight">
                  {prefill?.isEdit ? 'Edit Call & Lead Details' : 'Post-Call Disposition'}
                </h2>
                {prefill?.attemptNumber && prefill.attemptNumber > 0 && (
                  <span
                    className={`text-[10px] font-extrabold uppercase tracking-wide px-2 py-0.5 rounded-full border ${prefill.attemptNumber >= 2
                      ? 'bg-amber-400/20 text-amber-200 border-amber-300/30'
                      : 'bg-white/10 text-blue-200 border-white/15'
                      }`}
                  >
                    {getOrdinalLabel(prefill.attemptNumber)} Call
                    {prefill.attemptNumber >= 2 ? ' Update' : ''}
                  </span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-1.5 mt-1.5 text-xs">
                <span className="inline-flex items-center gap-1 bg-white/10 border border-white/10 text-blue-100 px-2 py-0.5 rounded-full font-mono text-[11px]">
                  {prefill?.callType === 'incoming' ? (
                    <PhoneIncoming className="w-3 h-3 text-emerald-400 shrink-0" />
                  ) : (
                    <PhoneOutgoing className="w-3 h-3 text-blue-300 shrink-0" />
                  )}
                  <span className="truncate max-w-[140px]">
                    {prefill?.callerNumber || callerNumber || 'New Call Log'}
                  </span>
                </span>
                {prefill?.durationSeconds !== undefined && (
                  <span className="inline-flex items-center gap-1 bg-blue-500/20 border border-blue-400/20 text-blue-100 px-2 py-0.5 rounded-full text-[11px] font-semibold shrink-0">
                    <Clock className="w-3 h-3 text-blue-300" />
                    {prefill.durationSeconds === 0
                      ? prefill.ringDurationSeconds
                        ? `Rang ${prefill.ringDurationSeconds}s · 0s`
                        : '0s · Missed'
                      : `${Math.floor(prefill.durationSeconds / 60)}m ${prefill.durationSeconds % 60}s`}
                  </span>
                )}
                {prefill?.previousDisposition && (
                  <span className="text-[10px] font-semibold text-blue-200/90 bg-white/10 px-2 py-0.5 rounded-full">
                    Prev: {RUNO_DISPOSITIONS[prefill.previousDisposition]?.label}
                  </span>
                )}
                {prefill?.previousTrustScore !== undefined && (
                  <span className="text-[10px] font-semibold text-emerald-200/95 bg-emerald-500/20 border border-emerald-400/25 px-2 py-0.5 rounded-full">
                    Prev Trust: {prefill.previousTrustScore}%
                  </span>
                )}
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close modal"
              className="p-2 rounded-xl bg-white/10 hover:bg-white/20 text-blue-100 transition-colors shrink-0 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Scrollable Card Body */}
        <div className="flex-1 overflow-y-auto no-scrollbar">
          <div className="w-full max-w-7xl mx-auto px-4 py-4 sm:p-6 space-y-3 lg:grid lg:grid-cols-12 lg:gap-5 lg:space-y-0 lg:items-start">
            {/* Left Column (Desktop): Client Info + Call Recording */}
            <div className="lg:col-span-6 space-y-3">
              {/* Card 1: Client & Lead Details */}
              <div className="bg-white rounded-2xl border border-slate-200/80 p-3.5 shadow-2xs space-y-3">
                <div className="flex items-center justify-between">
                  <p className="text-[11px] font-bold text-slate-500 uppercase tracking-wider flex items-center gap-1.5">
                    <User className="w-3.5 h-3.5 text-blue-600" />
                    Client &amp; Lead Info
                  </p>
                  {leadSource && (
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 border border-blue-100">
                      {leadSource === 'Other' ? customLeadSource.trim() || 'Other' : leadSource}
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <label className="text-[11px] font-semibold text-slate-600 block mb-1">
                      Client / Caller Name
                    </label>
                    <input
                      type="text"
                      placeholder="Enter client name…"
                      value={callerName}
                      onChange={(e) => setCallerName(e.target.value)}
                      className="w-full border border-slate-200 rounded-xl px-3 py-2 text-xs font-medium text-slate-900 bg-slate-50/70 focus:bg-white outline-none focus:ring-2 focus:ring-blue-500/25 focus:border-blue-500 transition-all"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] font-semibold text-slate-600 flex items-center gap-1 mb-1">
                      <Phone className="w-3 h-3 text-slate-400" />
                      Phone Number
                    </label>
                    <input
                      type="tel"
                      placeholder="+91 98765…"
                      value={callerNumber}
                      onChange={(e) => setCallerNumber(e.target.value)}
                      readOnly={Boolean(prefill?.callerNumber)}
                      className={`w-full border border-slate-200 rounded-xl px-3 py-2 text-xs font-mono outline-none transition-all ${prefill?.callerNumber
                        ? 'bg-slate-100 text-slate-500 cursor-not-allowed'
                        : 'bg-slate-50/70 focus:bg-white text-slate-900 focus:ring-2 focus:ring-blue-500/25 focus:border-blue-500'
                        }`}
                    />
                  </div>
                </div>

                {/* Lead Type / Source Chips */}
                <div className="pt-0.5">
                  <label className="text-[11px] font-semibold text-slate-600 flex items-center gap-1 mb-1.5">
                    <Tag className="w-3 h-3 text-blue-600" />
                    Lead Source
                  </label>
                  <div className="flex flex-wrap gap-1.5">
                    {LEAD_TYPE_CHIPS.map((src) => {
                      const selected = leadSource === src;
                      return (
                        <button
                          key={src}
                          type="button"
                          onClick={() => setLeadSource(src)}
                          className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border transition-all cursor-pointer ${selected
                            ? 'bg-[#0B1B3D] text-white border-[#0B1B3D] shadow-xs'
                            : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100 hover:border-slate-300'
                            }`}
                        >
                          {src}
                        </button>
                      );
                    })}
                  </div>
                  {leadSource === 'Other' && (
                    <input
                      type="text"
                      placeholder="Enter custom source (e.g. Pamphlet, Walk-in, Broker…)"
                      value={customLeadSource}
                      onChange={(e) => setCustomLeadSource(e.target.value)}
                      className="mt-2 w-full border border-blue-300 rounded-xl px-3 py-2 text-xs text-slate-900 bg-blue-50/40 outline-none focus:ring-2 focus:ring-blue-500/25 focus:border-blue-500"
                    />
                  )}
                </div>

                {/* Expandable Extra Profile Fields */}
                <div className="border-t border-slate-100 pt-2.5">
                  <button
                    type="button"
                    onClick={() => setShowProfileFields(!showProfileFields)}
                    className="w-full flex items-center justify-between px-3 py-2 rounded-xl bg-slate-50 hover:bg-slate-100/90 text-[11px] font-bold text-slate-700 transition-colors cursor-pointer"
                  >
                    <span className="flex items-center gap-2">
                      <span>More Lead Details (Email, Stay/Rent, Income)</span>
                      {(email || propertyInterest || budget) && (
                        <span className="w-1.5 h-1.5 rounded-full bg-blue-600" />
                      )}
                    </span>
                    <ChevronDown
                      className={`w-3.5 h-3.5 text-slate-400 transition-transform ${showProfileFields ? 'rotate-180' : ''
                        }`}
                    />
                  </button>
                  {showProfileFields && (
                    <div className="mt-2.5 space-y-2.5">
                      <div>
                        <label className="text-[11px] font-semibold text-slate-500 block mb-1">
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
                          className={`w-full border rounded-xl px-3 py-2 text-xs text-slate-900 bg-slate-50/70 focus:bg-white outline-none ${emailError
                            ? 'border-rose-400 bg-rose-50/30'
                            : 'border-slate-200 focus:border-blue-500'
                            }`}
                        />
                        {emailError && (
                          <p className="text-[11px] text-rose-500 font-semibold mt-1">{emailError}</p>
                        )}
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <div className="min-w-0">
                          <label className="text-[11px] font-semibold text-slate-500 block mb-1">
                            {INDUSTRY_UI.leadInterestLabel}
                          </label>
                          <input
                            type="text"
                            placeholder={INDUSTRY_UI.leadInterestPlaceholder}
                            value={propertyInterest}
                            onChange={(e) => setPropertyInterest(e.target.value)}
                            className="w-full min-w-0 border border-slate-200 rounded-xl px-2.5 py-2 text-xs text-slate-800 bg-slate-50/70 focus:bg-white outline-none focus:border-blue-500"
                          />
                        </div>
                        <div className="min-w-0">
                          <label className="text-[11px] font-semibold text-slate-500 block mb-1">
                            {INDUSTRY_UI.leadBudgetLabel}
                          </label>
                          <input
                            type="text"
                            placeholder={INDUSTRY_UI.leadBudgetPlaceholder}
                            value={budget}
                            onChange={(e) => setBudget(e.target.value)}
                            className="w-full min-w-0 border border-slate-200 rounded-xl px-2.5 py-2 text-xs text-slate-800 bg-slate-50/70 focus:bg-white outline-none focus:border-blue-500"
                          />
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* Card 2: Call Recording & Script */}
              <div className="bg-white rounded-2xl border border-slate-200/80 p-3.5 shadow-2xs space-y-2.5">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span
                    className={`inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full ${hasRealAudio
                      ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                      : isUnansweredPrefill || isNotConnected
                        ? 'bg-slate-100 text-slate-600 border border-slate-200'
                        : 'bg-amber-50 text-amber-700 border border-amber-200'
                      }`}
                  >
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${hasRealAudio
                        ? 'bg-emerald-500 animate-pulse'
                        : isUnansweredPrefill || isNotConnected
                          ? 'bg-slate-400'
                          : 'bg-amber-500'
                        }`}
                    />
                    {hasRealAudio
                      ? 'Call Audio Synced'
                      : isUnansweredPrefill || isNotConnected
                        ? 'Unanswered (0s)'
                        : 'Call Recording'}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="audio/*,.m4a,.mp3,.wav,.ogg,.webm,.aac"
                      onChange={handleAttachAudioFile}
                      className="hidden"
                    />
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="flex items-center gap-1 text-[11px] font-bold px-2.5 py-1 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-100 transition-colors cursor-pointer"
                      title="Attach SIM call recording file from phone"
                    >
                      <Upload className="w-3 h-3" />
                      Attach
                    </button>
                    <button
                      type="button"
                      onClick={toggleMicRecording}
                      className={`flex items-center gap-1 text-[11px] font-bold px-2.5 py-1 rounded-xl border transition-colors cursor-pointer ${isRecordingMic
                        ? 'bg-rose-600 text-white border-rose-600 animate-pulse'
                        : 'bg-slate-50 hover:bg-slate-100 text-slate-700 border-slate-200'
                        }`}
                    >
                      {isRecordingMic ? (
                        <>
                          <Square className="w-3 h-3 fill-current" />
                          Stop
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
                    {prefill?.recordingUrl &&
                      !prefill.recordingUrl.startsWith('blob:') &&
                      !recordedFile && (
                        <p className="text-[11px] text-emerald-700 font-semibold flex items-center gap-1.5 bg-emerald-50/70 border border-emerald-100 rounded-xl px-2.5 py-1.5">
                          <CheckCircle className="w-3.5 h-3.5 shrink-0 text-emerald-600" />
                          Saved automatically to cloud — update details below anytime.
                        </p>
                      )}
                  </div>
                ) : isUnansweredPrefill || isNotConnected ? (
                  <div className="bg-slate-50 border border-slate-200/80 rounded-xl px-3 py-2.5 text-xs text-slate-600 font-medium">
                    {prefill?.ringDurationSeconds
                      ? `Rang for ${prefill.ringDurationSeconds}s without answer (Android only records audio after pickup).`
                      : 'No call recording — call was not answered (0s).'}
                  </div>
                ) : (
                  <div className="bg-amber-50/80 border border-amber-200/80 rounded-xl px-3 py-2 text-[11px] text-amber-800 leading-relaxed">
                    {willAttachRecording
                      ? 'No live audio attached yet. Tap Attach to pick a phone recording, or Record Mic.'
                      : 'Call ended without a synced audio file. Ensure Auto Call Recording is enabled in your Dialer settings, or attach manually.'}
                  </div>
                )}

                {/* Collapsible HOAS Calling Script inside Audio/Call Card */}
                <div className="border-t border-slate-100 pt-2.5">
                  <button
                    type="button"
                    onClick={() => setShowScriptGuide(!showScriptGuide)}
                    className="w-full flex items-center justify-between px-3 py-2 rounded-xl bg-slate-50 hover:bg-slate-100/90 text-xs font-bold text-slate-800 transition-colors cursor-pointer"
                  >
                    <span className="flex items-center gap-1.5">
                      <BookOpen className="w-3.5 h-3.5 text-blue-600" />
                      Calling Checklist &amp; Key Points
                    </span>
                    <ChevronDown
                      className={`w-4 h-4 text-slate-400 transition-transform ${showScriptGuide ? 'rotate-180' : ''
                        }`}
                    />
                  </button>
                  {showScriptGuide && (
                    <div className="mt-2 p-3 bg-slate-50/80 rounded-xl text-[11px] text-slate-600 space-y-2 border border-slate-200/70 leading-relaxed">
                      {INDUSTRY_UI.checklist.map((step) => (
                        <p key={step.title}>
                          <strong className="text-slate-900">{step.title}</strong> {step.text}
                        </p>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Right Column (Desktop): Outcome, Notes & WhatsApp */}
            <div className="lg:col-span-6 space-y-3">
              {/* Card 3: Call Outcome + Follow-up */}
              <div
                className={`bg-white rounded-2xl border p-3.5 shadow-2xs space-y-2.5 transition-colors ${outcomeError ? 'border-rose-400 ring-2 ring-rose-100' : 'border-slate-200/80'
                  }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                    Select Outcome
                  </p>
                  <span className="text-[9px] font-extrabold uppercase px-1.5 py-0.5 rounded-full bg-rose-50 text-rose-600 border border-rose-200">
                    Required
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  {DISPOSITION_ORDER.map((d) => {
                    const cfg = RUNO_DISPOSITIONS[d];
                    const isActive = selectedDisp === d;
                    const style = DISPOSITION_STYLES[d];
                    return (
                      <button
                        key={d}
                        type="button"
                        onClick={() => {
                          const next = isActive ? null : d;
                          setSelectedDisp(next);
                          if (next && outcomeError) setOutcomeError('');
                          if (next === 'closed_won' && (trustScore === null || trustScore === 0)) {
                            setTrustScore(100);
                            if (trustError) setTrustError('');
                          }
                        }}
                        className={`relative flex items-center gap-2 px-2.5 py-2.5 min-h-[46px] rounded-xl text-[11px] font-bold text-left border transition-all cursor-pointer ${isActive
                          ? `${style.active} border-transparent shadow-sm`
                          : 'bg-slate-50/70 border-slate-200 text-slate-700 hover:border-slate-300 hover:bg-slate-100/80'
                          }`}
                      >
                        <span
                          className={`w-2 h-2 rounded-full shrink-0 ${isActive ? 'bg-white' : style.dot
                            }`}
                        />
                        <span className="leading-snug flex-1">{cfg.label}</span>
                      </button>
                    );
                  })}
                </div>

                {isRnrOrBusy && (
                  <div className="mt-2 bg-amber-50/80 border border-amber-200/90 rounded-xl p-3 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-[11px] font-bold text-amber-900 uppercase tracking-wide flex items-center gap-1.5">
                        <Clock className="w-3.5 h-3.5 text-amber-600" />
                        Retry Follow-up Option
                      </p>
                      <span className="text-[10px] font-semibold text-amber-700">
                        {rnrRetryMode === 'retry'
                          ? 'Keeps lead in Follow-ups queue'
                          : 'Moves lead to RNR pool'}
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        onClick={() => applyFollowUpPreset('plus2h')}
                        className="px-2.5 py-1.5 rounded-lg bg-white hover:bg-blue-50 border border-blue-200 text-[11px] font-bold text-blue-700 cursor-pointer"
                      >
                        Retry in 2 Hours
                      </button>
                      <button
                        type="button"
                        onClick={() => applyFollowUpPreset('tomorrow11')}
                        className="px-2.5 py-1.5 rounded-lg bg-white hover:bg-blue-50 border border-blue-200 text-[11px] font-bold text-blue-700 cursor-pointer"
                      >
                        Tomorrow 11 AM
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setRnrRetryMode('retry');
                          if (!followUpDate) applyFollowUpPreset('tomorrow11');
                        }}
                        className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-bold cursor-pointer ${rnrRetryMode === 'retry'
                          ? 'bg-[#0B1B3D] text-white border-[#0B1B3D]'
                          : 'bg-white hover:bg-slate-50 text-slate-700 border-slate-200'
                          }`}
                      >
                        Custom Date/Time
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setRnrRetryMode('pool');
                          setFollowUpDate('');
                          setFollowUpTime('');
                        }}
                        className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-bold cursor-pointer ${rnrRetryMode === 'pool'
                          ? 'bg-amber-600 text-white border-amber-600'
                          : 'bg-white hover:bg-amber-100/70 text-amber-800 border-amber-200'
                          }`}
                      >
                        Move to RNR Pool (No Alarm)
                      </button>
                    </div>
                  </div>
                )}

                {needsFollowUpDate && (
                  <div className="mt-2 bg-blue-50/80 border border-blue-200/80 rounded-xl p-3 space-y-2.5">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <p className="text-[11px] font-bold text-blue-700 uppercase tracking-wide flex items-center gap-1.5">
                        <Calendar className="w-3.5 h-3.5" />
                        {selectedDisp === 'site_visit_scheduled'
                          ? INDUSTRY_UI.visitModalCreate
                          : isRnrOrBusy
                            ? 'Schedule RNR Retry Callback'
                            : 'Schedule Follow-up'}
                      </p>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => applyFollowUpPreset('plus2h')}
                          className="px-2 py-0.5 rounded-md bg-white border border-blue-200 text-[10px] font-bold text-blue-700 hover:bg-blue-100/50 cursor-pointer"
                        >
                          +2h
                        </button>
                        <button
                          type="button"
                          onClick={() => applyFollowUpPreset('tomorrow11')}
                          className="px-2 py-0.5 rounded-md bg-white border border-blue-200 text-[10px] font-bold text-blue-700 hover:bg-blue-100/50 cursor-pointer"
                        >
                          Tmr 11 AM
                        </button>
                        <button
                          type="button"
                          onClick={() => applyFollowUpPreset('plus3days')}
                          className="px-2 py-0.5 rounded-md bg-white border border-blue-200 text-[10px] font-bold text-blue-700 hover:bg-blue-100/50 cursor-pointer"
                        >
                          +3d
                        </button>
                      </div>
                    </div>
                    {(() => {
                      const { date: minTodayDate, time: nowIstTime } = getCurrentIstDateTimeStrings();
                      const isFuPast = Boolean(
                        followUpDate && isScheduleInPastIst(followUpDate, followUpTime || '11:00')
                      );
                      const pmAlt = isFuPast
                        ? getFuturePmAlternative(followUpDate, followUpTime || '11:00')
                        : null;
                      return (
                        <>
                    <div className="grid grid-cols-2 gap-2.5">
                      <div className="min-w-0">
                        <label className="text-[11px] text-blue-700 font-semibold flex items-center gap-1 h-4 mb-1">
                          <Calendar className="w-3 h-3 shrink-0" />
                          <span>Date</span>
                        </label>
                        <input
                          type="date"
                          min={minTodayDate}
                          value={followUpDate}
                          onChange={(e) => {
                            setFollowUpDate(e.target.value);
                            if (outcomeError) setOutcomeError('');
                          }}
                          className="w-full min-w-0 h-9 border border-blue-200 rounded-xl px-2.5 text-xs text-slate-800 outline-none focus:ring-2 focus:ring-blue-400/30 bg-white appearance-none"
                        />
                      </div>
                      <div className="min-w-0">
                        <label className="text-[11px] text-blue-700 font-semibold flex items-center justify-between gap-1 h-4 mb-1">
                          <span className="inline-flex items-center gap-1">
                            <Clock className="w-3 h-3 shrink-0" />
                            <span>Time</span>
                          </span>
                          {followUpTime && (
                            <span className={`text-[10px] font-extrabold ${isFuPast ? 'text-rose-600' : 'text-blue-800'}`}>
                              {formatTimeDisplay(followUpTime)}
                            </span>
                          )}
                        </label>
                        <input
                          type="time"
                          min={followUpDate === minTodayDate ? nowIstTime : undefined}
                          value={followUpTime}
                          onChange={(e) => {
                            setFollowUpTime(e.target.value);
                            if (outcomeError) setOutcomeError('');
                          }}
                          className="w-full min-w-0 h-9 border border-blue-200 rounded-xl px-2.5 text-xs text-slate-800 outline-none focus:ring-2 focus:ring-blue-400/30 bg-white appearance-none"
                        />
                      </div>
                    </div>
                    {isFuPast && (
                      <div className="text-[11px] font-bold text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-2.5 py-2 flex items-center justify-between gap-2 flex-wrap">
                        <span>
                          {pmAlt
                            ? `${followUpTime} is ${formatTimeDisplay(followUpTime)} (past). Did you mean ${pmAlt.label}?`
                            : 'Past time not allowed — please select a future time for today or a future date.'}
                        </span>
                        {pmAlt && (
                          <button
                            type="button"
                            onClick={() => {
                              setFollowUpTime(pmAlt.pmTime);
                              setOutcomeError('');
                            }}
                            className="px-2.5 py-1 rounded-lg bg-[#0B1B3D] hover:bg-[#163168] text-white text-[10px] font-extrabold cursor-pointer shrink-0"
                          >
                            Switch to {pmAlt.label}
                          </button>
                        )}
                      </div>
                    )}
                        </>
                      );
                    })()}

                    {selectedDisp === 'site_visit_scheduled' && users.some((u) => u.isActive) && (
                      <div className="space-y-2 pt-2 border-t border-blue-200/60">
                        <EmployeeSelectDropdown
                          users={users}
                          value={visitAssignedToId}
                          onChange={setVisitAssignedToId}
                          label={INDUSTRY_UI.visitModalAssignLabel}
                          accent="purple"
                        />
                        <input
                          type="text"
                          value={visitLocationAddress}
                          onChange={(e) => setVisitLocationAddress(e.target.value)}
                          placeholder={INDUSTRY_UI.visitLocationPlaceholder}
                          className="w-full h-10 border border-slate-200 rounded-xl px-3 text-xs text-slate-800 bg-white outline-none focus:border-violet-500"
                        />
                        <input
                          type="url"
                          value={visitLocationUrl}
                          onChange={(e) => setVisitLocationUrl(e.target.value)}
                          placeholder={INDUSTRY_UI.visitUrlPlaceholder}
                          className="w-full h-10 border border-slate-200 rounded-xl px-3 text-xs text-slate-800 bg-white outline-none focus:border-violet-500"
                        />
                        <input
                          type="text"
                          value={visitLocationNotes}
                          onChange={(e) => setVisitLocationNotes(e.target.value)}
                          placeholder={INDUSTRY_UI.visitNotesPlaceholder}
                          className="w-full h-10 border border-slate-200 rounded-xl px-3 text-xs text-slate-800 bg-white outline-none focus:border-violet-500"
                        />
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Card 3.5: Employee Satisfaction / Customer Trust Score Bar */}
              <div
                className={`bg-white rounded-2xl border p-3.5 shadow-2xs space-y-2.5 transition-colors ${trustError ? 'border-rose-400 ring-2 ring-rose-100' : 'border-slate-200/80'
                  }`}
              >
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-1.5">
                    <ShieldCheck
                      className={`w-4 h-4 ${trustScore !== null ? trustMeta.textClass : 'text-blue-600'
                        }`}
                    />
                    <p className="text-[11px] font-bold text-slate-600 uppercase tracking-wider">
                      Trust Score Bar
                    </p>
                    {isTrustScoreRequired ? (
                      <span className="text-[9px] font-extrabold uppercase px-1.5 py-0.5 rounded-full bg-rose-50 text-rose-600 border border-rose-200">
                        Required
                      </span>
                    ) : (
                      <span className="text-[9px] font-bold uppercase px-1.5 py-0.5 rounded-full bg-slate-100 text-slate-500 border border-slate-200">
                        Optional
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span
                      className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${trustMeta.badgeClass}`}
                    >
                      {trustScore !== null ? trustMeta.label : 'Not marked'}
                    </span>
                    <span
                      className={`text-xs font-extrabold tabular-nums ${trustScore !== null ? trustMeta.textClass : 'text-slate-400'
                        }`}
                    >
                      {trustScore !== null ? `${trustScore}%` : '—'}
                    </span>
                  </div>
                </div>

                <p className="text-[11px] text-slate-500 leading-snug">
                  Rate customer trust &amp; call satisfaction after this call (0% low – 100% ready to pay).
                </p>

                {/* Single Interactive Color-Filled Range Slider */}
                <div className="space-y-1.5">
                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={5}
                    value={trustScore ?? 0}
                    aria-label="Customer Trust Score Percentage"
                    style={{
                      background: `linear-gradient(to right, ${trustScore !== null ? trustMeta.fillHex : '#CBD5E1'} ${trustScore ?? 0}%, #E2E8F0 ${trustScore ?? 0}%)`,
                    }}
                    onChange={(e) => {
                      setTrustScore(Number(e.target.value));
                      if (trustError) setTrustError('');
                    }}
                    className="w-full h-2.5 rounded-full appearance-none accent-[#0B1B3D] cursor-pointer focus:outline-none"
                  />
                  <div className="flex items-center justify-between text-[10px] font-semibold text-slate-400">
                    <span>0% Low</span>
                    <span>50% Neutral</span>
                    <span>100% Ready</span>
                  </div>
                </div>

                {/* Quick Tap Presets */}
                <div className="flex items-center gap-1.5 flex-wrap pt-0.5">
                  {[0, 20, 40, 60, 80, 100].map((val) => {
                    const isSelected = trustScore === val;
                    return (
                      <button
                        key={val}
                        type="button"
                        onClick={() => {
                          setTrustScore(val);
                          if (trustError) setTrustError('');
                        }}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-all cursor-pointer ${isSelected
                          ? 'bg-[#0B1B3D] text-white border-[#0B1B3D] shadow-2xs'
                          : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                          }`}
                      >
                        {val}%
                      </button>
                    );
                  })}
                  {prefill?.previousTrustScore !== undefined && (
                    <button
                      type="button"
                      onClick={() => {
                        setTrustScore(prefill.previousTrustScore ?? 50);
                        if (trustError) setTrustError('');
                      }}
                      className="px-2.5 py-1 rounded-lg text-[11px] font-bold border border-blue-200 bg-blue-50 text-blue-700 hover:bg-blue-100 transition-colors cursor-pointer"
                    >
                      Same as Prev ({prefill.previousTrustScore}%)
                    </button>
                  )}
                  {trustScore !== null && !isTrustScoreRequired && (
                    <button
                      type="button"
                      onClick={() => {
                        setTrustScore(null);
                        setTrustError('');
                      }}
                      className="ml-auto px-2 py-1 rounded-lg text-[10px] font-semibold text-slate-500 hover:text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer"
                    >
                      Skip
                    </button>
                  )}
                </div>

                {trustError && (
                  <p className="text-[11px] font-bold text-rose-600 bg-rose-50 border border-rose-200 rounded-lg px-2.5 py-1.5">
                    {trustError}
                  </p>
                )}
              </div>

              {/* Card 4: Call Notes + 1-Tap Quick Notes */}
              <div className="bg-white rounded-2xl border border-slate-200/80 p-3.5 shadow-2xs space-y-2">
                <label className="text-[11px] font-bold text-slate-500 uppercase tracking-wider flex items-center gap-1.5">
                  <MessageSquare className="w-3.5 h-3.5 text-blue-600" />
                  Call Notes
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {INDUSTRY_UI.quickNotes.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() =>
                        setNote((prev) =>
                          prev.trim()
                            ? prev.includes(preset)
                              ? prev
                              : `${prev.trim()} · ${preset}`
                            : preset
                        )
                      }
                      className="text-[10px] font-semibold px-2 py-1 rounded-lg border border-slate-200 bg-slate-50 hover:bg-blue-50 hover:text-blue-700 hover:border-blue-200 text-slate-600 transition-colors cursor-pointer"
                    >
                      + {preset}
                    </button>
                  ))}
                </div>
                <textarea
                  rows={3}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="What did you discuss? Key objections, next steps…"
                  className="w-full border border-slate-200 rounded-xl px-3 py-2 text-xs text-slate-800 bg-slate-50/70 focus:bg-white placeholder-slate-400 outline-none focus:ring-2 focus:ring-blue-500/25 focus:border-blue-500 resize-none transition-all"
                />
              </div>

              {/* Card 5: WhatsApp Quick Send (Compact 3-Col Action Bar) */}
              <div className="bg-white rounded-2xl border border-slate-200/80 p-3.5 shadow-2xs space-y-2">
                <p className="text-[11px] font-bold text-slate-500 uppercase tracking-wider flex items-center gap-1.5">
                  <Send className="w-3.5 h-3.5 text-emerald-600" />
                  WhatsApp Quick Send
                </p>
                <div className="grid grid-cols-3 gap-2">
                  {WHATSAPP_TEMPLATES.map((tpl) => {
                    const IconComp =
                      tpl.id === 'brochure' ? FileText : tpl.id === 'location' ? MapPin : IndianRupee;
                    return (
                      <button
                        key={tpl.id}
                        type="button"
                        onClick={() => {
                          const number = (callerNumber || prefill?.callerNumber || '').replace(/\D/g, '');
                          const url = `https://wa.me/${number}?text=${encodeURIComponent(tpl.text)}`;
                          window.open(url, '_blank');
                        }}
                        className="flex flex-col items-center justify-center gap-1 px-2 py-2.5 rounded-xl bg-emerald-50/80 hover:bg-emerald-100 border border-emerald-200/90 text-emerald-800 text-[11px] font-bold transition-all text-center cursor-pointer"
                      >
                        <IconComp className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                        <span className="leading-tight">{tpl.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Sticky Footer */}
        <div className="bg-white border-t border-slate-200/80 shrink-0">
          <div className="w-full max-w-7xl mx-auto px-4 py-3 sm:px-6 lg:py-3.5 space-y-2 lg:space-y-0 lg:flex lg:items-center lg:justify-between lg:gap-3">
            {(outcomeError || trustError || recordingUploadError) && (
              <div className="flex items-center justify-center lg:justify-start gap-2 flex-wrap lg:flex-1">
                <p className="text-[11px] font-bold text-rose-600 text-center lg:text-left">
                  {outcomeError || trustError || recordingUploadError}
                </p>
                {recordingUploadError && recordedFile && (
                  <button
                    type="button"
                    onClick={() => {
                      setRecordedFile(null);
                      setRecordedUrl(
                        prefill?.recordingUrl && !prefill.recordingUrl.startsWith('blob:')
                          ? prefill.recordingUrl
                          : undefined
                      );
                      setRecordingUploadError('');
                    }}
                    className="text-[10px] font-bold px-2 py-0.5 rounded-lg bg-rose-50 text-rose-700 border border-rose-200 hover:bg-rose-100 cursor-pointer"
                  >
                    Clear Attachment
                  </button>
                )}
              </div>
            )}
            <button
              type="button"
              onClick={onClose}
              className="hidden lg:inline-flex items-center justify-center px-4 py-2.5 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 font-bold text-xs transition-colors cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleSave}
              disabled={isSaving || Boolean(emailError)}
              className="w-full lg:w-auto lg:px-7 bg-[#0B1B3D] hover:bg-[#163168] active:bg-[#08142E] disabled:opacity-60 text-white font-extrabold py-3.5 lg:py-2.5 rounded-2xl lg:rounded-xl text-sm lg:text-xs flex items-center justify-center gap-2 shadow-md transition-all cursor-pointer"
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
    </div>
  );
}
