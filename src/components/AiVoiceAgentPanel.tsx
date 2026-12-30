'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Mic,
  MicOff,
  Send,
  Sparkles,
  Volume2,
  VolumeX,
  Square,
  Loader2,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { BRAND, INDUSTRY_UI } from '@/lib/tenantConfig';

interface ChatTurn {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  provider?: string;
  at: string;
}

const VOICE_PREF_KEY = 'hoas_superadmin_ai_voice_prefs_v2';
// Tiny silent WAV data URI used solely to unlock WebView/iOS HTMLAudio playback on tap
const SILENT_WAV_DATA_URI =
  'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';

function detectLangFromText(text: string): string {
  if (/[\u0C80-\u0CFF]/.test(text)) return 'kn-IN';
  if (/[\u0C00-\u0C7F]/.test(text)) return 'te-IN';
  if (/[\u0B80-\u0BFF]/.test(text)) return 'ta-IN';
  if (/[\u0D00-\u0D7F]/.test(text)) return 'ml-IN';
  if (/[\u0900-\u097F]/.test(text)) return 'hi-IN';
  return 'en-IN';
}

interface AiVoiceAgentPanelProps {
  autoSpeakText?: string | null;
  compact?: boolean;
  onClose?: () => void;
}

export default function AiVoiceAgentPanel({
  autoSpeakText,
  compact = false,
  onClose,
}: AiVoiceAgentPanelProps) {
  const [agentName, setAgentName] = useState('SK');
  const [messages, setMessages] = useState<ChatTurn[]>([
    {
      id: 'welcome',
      role: 'assistant',
      text: `Hey Boss, I'm SK, your private ${BRAND.shortName} AI Assistant. Tap Speak or type below to check calls, targets, ${INDUSTRY_UI.visitPluralLower}, hot leads, or live field GPS.`,
      at: new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }),
    },
  ]);
  const [inputText, setInputText] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [isLoadingAudio, setIsLoadingAudio] = useState(false);
  const [voiceReplyEnabled, setVoiceReplyEnabled] = useState(true);
  const [voiceGender, setVoiceGender] = useState<'male' | 'female'>('male');
  const [speechRate, setSpeechRate] = useState<number>(1.0);
  const [speechPitch, setSpeechPitch] = useState<number>(1.0);
  const [showVoiceSettings, setShowVoiceSettings] = useState(false);
  const [audioNotice, setAudioNotice] = useState<string | null>(null);

  const audioElemRef = useRef<HTMLAudioElement | null>(null);
  const activeBlobUrlRef = useRef<string | null>(null);
  const recognitionRef = useRef<{ stop?: () => void } | null>(null);
  const autoSpokenOnceRef = useRef<string | null>(null);
  const speakTokenRef = useRef(0);
  const isSendingRef = useRef(false);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    try {
      const saved = localStorage.getItem(VOICE_PREF_KEY);
      if (saved) {
        const parsed = JSON.parse(saved) as {
          agentName?: string;
          gender?: 'male' | 'female';
          rate?: number;
          pitch?: number;
          enabled?: boolean;
        };
        if (parsed.agentName?.trim()) setAgentName(parsed.agentName.trim());
        if (parsed.gender === 'male' || parsed.gender === 'female') setVoiceGender(parsed.gender);
        if (typeof parsed.rate === 'number') setSpeechRate(parsed.rate);
        if (typeof parsed.pitch === 'number') setSpeechPitch(parsed.pitch);
        if (typeof parsed.enabled === 'boolean') setVoiceReplyEnabled(parsed.enabled);
      }
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(
        VOICE_PREF_KEY,
        JSON.stringify({
          agentName,
          gender: voiceGender,
          rate: speechRate,
          pitch: speechPitch,
          enabled: voiceReplyEnabled,
        })
      );
    } catch {
      // ignore
    }
  }, [agentName, voiceGender, speechRate, speechPitch, voiceReplyEnabled]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages, isSending]);

  const revokeActiveBlob = useCallback(() => {
    if (activeBlobUrlRef.current) {
      URL.revokeObjectURL(activeBlobUrlRef.current);
      activeBlobUrlRef.current = null;
    }
  }, []);

  const stopSpeaking = useCallback(() => {
    speakTokenRef.current += 1;
    setIsLoadingAudio(false);
    setIsSpeaking(false);
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore
      }
    }
    const el = audioElemRef.current;
    if (el) {
      el.pause();
      el.removeAttribute('src');
      el.load();
    }
    revokeActiveBlob();
  }, [revokeActiveBlob]);

  // Synchronous user-gesture unlock for Android WebView & iOS Safari <audio>
  const unlockAudioForWebView = useCallback(() => {
    const el = audioElemRef.current;
    if (!el) return;
    try {
      if (el.paused && !el.src) {
        el.src = SILENT_WAV_DATA_URI;
        const p = el.play();
        if (p && typeof p.then === 'function') {
          p.then(() => {
            el.pause();
            el.currentTime = 0;
          }).catch(() => {
            // ignore silent warmup failures
          });
        }
      }
    } catch {
      // ignore
    }
  }, []);

  const fallbackBrowserSpeak = useCallback(
    (cleanText: string, myToken: number) => {
      if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
        setAudioNotice('Could not play voice audio right now. Check device Media Volume and tap Speak again.');
        setIsSpeaking(false);
        return;
      }
      if (speakTokenRef.current !== myToken) return;
      try {
        const synth = window.speechSynthesis;
        synth.cancel();
        const utter = new SpeechSynthesisUtterance(cleanText);
        utter.lang = detectLangFromText(cleanText);
        utter.rate = speechRate;
        utter.pitch = voiceGender === 'female' ? Math.max(1.08, speechPitch) : speechPitch;
        utter.onstart = () => setIsSpeaking(true);
        utter.onend = () => setIsSpeaking(false);
        utter.onerror = () => setIsSpeaking(false);
        synth.resume();
        synth.speak(utter);
      } catch {
        setIsSpeaking(false);
      }
    },
    [speechPitch, speechRate, voiceGender]
  );

  const speakText = useCallback(
    async (text: string, forceSpeak = false) => {
      if (!forceSpeak && !voiceReplyEnabled) return;
      if (typeof window === 'undefined') return;

      const cleanText = text.replace(/[*_`#]/g, ' ').replace(/\s+/g, ' ').trim();
      if (!cleanText) return;

      stopSpeaking();
      const myToken = speakTokenRef.current;
      setAudioNotice(null);
      setIsLoadingAudio(true);

      // Direct HTTPS streaming URL works cleanly in Android WebView & iOS Safari (matches CallAudioPlayer)
      const directUrl = `/api/ai/tts?text=${encodeURIComponent(cleanText.slice(0, 900))}&gender=${encodeURIComponent(voiceGender)}&rate=${encodeURIComponent(String(speechRate))}&pitch=${encodeURIComponent(String(speechPitch))}&t=${Date.now()}`;

      try {
        const el = audioElemRef.current || new Audio();
        audioElemRef.current = el;
        let handledError = false;

        el.onplaying = () => {
          if (speakTokenRef.current !== myToken) return;
          setIsLoadingAudio(false);
          setIsSpeaking(true);
        };
        el.onended = () => {
          if (speakTokenRef.current !== myToken) return;
          setIsLoadingAudio(false);
          setIsSpeaking(false);
        };
        el.onerror = async () => {
          if (handledError || speakTokenRef.current !== myToken) return;
          handledError = true;
          setIsLoadingAudio(false);
          setIsSpeaking(false);

          // Check whether server returned an explicit error reason
          let serverReason = '';
          try {
            const diagRes = await fetch('/api/ai/tts', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                text: cleanText,
                gender: voiceGender,
                rate: speechRate,
                pitch: speechPitch,
              }),
            });
            if (diagRes.ok && (diagRes.headers.get('content-type') || '').includes('audio/')) {
              const blob = await diagRes.blob();
              if (blob.size > 0 && speakTokenRef.current === myToken) {
                const url = URL.createObjectURL(blob);
                activeBlobUrlRef.current = url;
                el.src = url;
                await el.play();
                return;
              }
            } else {
              const errJson = (await diagRes.json().catch(() => null)) as { reason?: string; error?: string } | null;
              serverReason = errJson?.reason || errJson?.error || `HTTP ${diagRes.status}`;
            }
          } catch (e) {
            serverReason = e instanceof Error ? e.message : 'TTS request failed';
          }

          if (speakTokenRef.current !== myToken) return;
          if ('speechSynthesis' in window) {
            fallbackBrowserSpeak(cleanText, myToken);
          } else {
            setAudioNotice(
              serverReason
                ? `Audio playback failed (${serverReason}).`
                : 'Audio playback blocked in this WebView — try tapping Listen again.'
            );
          }
        };

        el.src = directUrl;
        el.playbackRate = 1.0;
        await el.play();
      } catch (playErr) {
        if (speakTokenRef.current !== myToken) return;
        setIsLoadingAudio(false);
        setIsSpeaking(false);
        const msg = playErr instanceof Error ? playErr.message : '';
        if ('speechSynthesis' in window) {
          fallbackBrowserSpeak(cleanText, myToken);
        } else {
          setAudioNotice(
            msg ? `Tap Listen to play voice (${msg}).` : 'Tap Listen on the message to hear voice.'
          );
        }
      }
    },
    [fallbackBrowserSpeak, speechPitch, speechRate, stopSpeaking, voiceGender, voiceReplyEnabled]
  );

  useEffect(() => {
    if (autoSpeakText && autoSpokenOnceRef.current !== autoSpeakText) {
      autoSpokenOnceRef.current = autoSpeakText;
      void speakText(autoSpeakText, true);
    }
  }, [autoSpeakText, speakText]);

  useEffect(() => {
    return () => {
      stopSpeaking();
      try {
        recognitionRef.current?.stop?.();
      } catch {
        // ignore
      }
    };
  }, [stopSpeaking]);

  const askAiAgent = async (rawPrompt: string) => {
    const q = rawPrompt.trim();
    if (!q || isSendingRef.current) return;
    isSendingRef.current = true;
    setInputText('');
    setIsSending(true);
    setAudioNotice(null);
    stopSpeaking();
    unlockAudioForWebView();

    const userTurn: ChatTurn = {
      id: `u-${Date.now()}`,
      role: 'user',
      text: q,
      at: new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }),
    };
    setMessages((prev) => [...prev, userTurn]);

    try {
      // Send recent chat turns so follow-ups ("what about yesterday?") keep context
      const recentHistory = messages.slice(-6).map((m) => ({ role: m.role, text: m.text }));
      const res = await fetch('/api/ai/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question: q,
          agentName,
          preferredLanguage: 'auto',
          history: recentHistory,
        }),
      });
      const json = (await res.json().catch(() => null)) as {
        success?: boolean;
        reply?: string;
        provider?: string;
        error?: string;
      } | null;

      const replyText =
        res.ok && json?.success && json.reply
          ? json.reply
          : `Hey Boss, ${json?.error || 'I could not reach the AI service just now.'}`;

      const botTurn: ChatTurn = {
        id: `a-${Date.now()}`,
        role: 'assistant',
        text: replyText,
        provider: json?.provider,
        at: new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }),
      };
      setMessages((prev) => [...prev, botTurn]);
      isSendingRef.current = false;
      setIsSending(false);
      void speakText(replyText);
    } catch {
      const errReply = 'Hey Boss, network error while checking live CRM stats.';
      setMessages((prev) => [
        ...prev,
        {
          id: `e-${Date.now()}`,
          role: 'assistant',
          text: errReply,
          at: new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }),
        },
      ]);
      isSendingRef.current = false;
      setIsSending(false);
      void speakText(errReply);
    }
  };

  const toggleVoiceMic = () => {
    unlockAudioForWebView();
    if (isListening) {
      try {
        recognitionRef.current?.stop?.();
      } catch {
        // ignore
      }
      setIsListening(false);
      return;
    }
    if (typeof window === 'undefined') return;
    const win = window as unknown as {
      SpeechRecognition?: new () => {
        lang: string;
        interimResults: boolean;
        maxAlternatives: number;
        onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
        onerror: (() => void) | null;
        onend: (() => void) | null;
        start: () => void;
        stop: () => void;
      };
      webkitSpeechRecognition?: new () => {
        lang: string;
        interimResults: boolean;
        maxAlternatives: number;
        onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
        onerror: (() => void) | null;
        onend: (() => void) | null;
        start: () => void;
        stop: () => void;
      };
    };
    const SpeechRec = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!SpeechRec) {
      setAudioNotice('Use your phone keyboard Mic button to speak — SK still replies with voice audio!');
      return;
    }

    stopSpeaking();
    setAudioNotice(null);
    const rec = new SpeechRec();
    rec.lang = (typeof navigator !== 'undefined' && navigator.language) || 'en-IN';
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    recognitionRef.current = rec;
    setIsListening(true);

    rec.onresult = (ev) => {
      const spoken = ev.results?.[0]?.[0]?.transcript?.trim();
      setIsListening(false);
      if (spoken) {
        void askAiAgent(spoken);
      }
    };
    rec.onerror = () => {
      setIsListening(false);
      setAudioNotice('Could not capture mic audio. Allow Mic permission or type below.');
    };
    rec.onend = () => {
      setIsListening(false);
    };
    rec.start();
  };

  const quickPrompts = [
    "Today's update",
    'Field GPS & Nagaraj',
    'Hot leads & visits',
    'Overdue follow-ups',
  ];

  return (
    <div className="rounded-2xl border border-slate-200 bg-white shadow-sm overflow-hidden flex flex-col">
      {/* Persistent hidden audio player (compatible with Android WebView & iOS Safari) */}
      <audio ref={audioElemRef} playsInline preload="auto" className="hidden" />

      {/* Clean Single Header */}
      <div className="bg-gradient-to-r from-[#0B1B3D] via-[#172D6B] to-indigo-800 text-white px-3.5 py-2.5 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <div className="w-8 h-8 rounded-full bg-indigo-500/35 border border-indigo-300/40 flex items-center justify-center shrink-0">
            <Sparkles className="w-4 h-4 text-amber-200" />
          </div>
          <div className="min-w-0">
            <div className="text-xs sm:text-sm font-extrabold flex items-center gap-1.5 truncate">
              <span>{agentName} · AI Assistant</span>
              <span className="px-1.5 py-0.5 rounded-full bg-emerald-500/20 border border-emerald-400/30 text-[9px] font-bold text-emerald-200 shrink-0">
                Super Admin
              </span>
            </div>
            <p className="text-[10.5px] text-indigo-200 truncate">
              Speak or type — answers in {voiceGender === 'male' ? 'Male' : 'Female'} voice
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {(isSpeaking || isLoadingAudio) && (
            <button
              type="button"
              onClick={stopSpeaking}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-rose-500 hover:bg-rose-400 text-white text-[11px] font-bold cursor-pointer"
              title="Stop voice"
            >
              <Square className="w-3 h-3 fill-current" />
              <span>Stop</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              if (voiceReplyEnabled) stopSpeaking();
              setVoiceReplyEnabled((v) => !v);
            }}
            className={`p-1.5 rounded-lg border cursor-pointer ${
              voiceReplyEnabled
                ? 'bg-emerald-500/20 border-emerald-400/40 text-emerald-100'
                : 'bg-white/10 border-white/20 text-slate-300'
            }`}
            title={voiceReplyEnabled ? 'Voice reply ON (tap to mute)' : 'Voice reply Muted'}
          >
            {voiceReplyEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
          </button>
          <button
            type="button"
            onClick={() => setShowVoiceSettings((s) => !s)}
            className={`p-1.5 rounded-lg border cursor-pointer ${
              showVoiceSettings
                ? 'bg-white text-indigo-900 border-white'
                : 'bg-white/10 hover:bg-white/20 border-white/20 text-white'
            }`}
            title="Voice Settings"
          >
            <SlidersHorizontal className="w-4 h-4" />
          </button>
          {onClose && (
            <button
              type="button"
              onClick={() => {
                stopSpeaking();
                onClose();
              }}
              className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 border border-white/20 text-white cursor-pointer"
              aria-label="Close SK AI"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {/* Collapsible Voice Preferences (Clean & Compact) */}
      {showVoiceSettings && (
        <div className="bg-slate-50 border-b border-slate-200 px-3.5 py-3 space-y-2.5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <span className="text-[10.5px] font-bold text-slate-600 uppercase">Voice:</span>
              {(['male', 'female'] as const).map((g) => (
                <button
                  key={g}
                  type="button"
                  onClick={() => setVoiceGender(g)}
                  className={`px-2.5 py-1 rounded-full text-[11px] font-extrabold capitalize cursor-pointer ${
                    voiceGender === g
                      ? 'bg-indigo-600 text-white'
                      : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  {g}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() =>
                void speakText(`Hey Boss, I'm ${agentName}. Audio is working clearly now.`, true)
              }
              className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-indigo-600 hover:bg-indigo-500 text-white text-[11px] font-bold cursor-pointer"
            >
              <Volume2 className="w-3.5 h-3.5" />
              <span>Test Voice</span>
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <div>
              <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">
                Name
              </label>
              <input
                type="text"
                value={agentName}
                onChange={(e) => setAgentName(e.target.value || 'SK')}
                placeholder="SK"
                maxLength={24}
                className="w-full h-8 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-bold text-slate-900 outline-none focus:border-indigo-500"
              />
            </div>
            <div>
              <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">
                Speed ({speechRate.toFixed(2)}x)
              </label>
              <input
                type="range"
                min="0.8"
                max="1.35"
                step="0.05"
                value={speechRate}
                onChange={(e) => setSpeechRate(Number(e.target.value))}
                className="w-full accent-indigo-600"
              />
            </div>
            <div>
              <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">
                Pitch ({speechPitch.toFixed(2)})
              </label>
              <input
                type="range"
                min="0.8"
                max="1.2"
                step="0.05"
                value={speechPitch}
                onChange={(e) => setSpeechPitch(Number(e.target.value))}
                className="w-full accent-indigo-600"
              />
            </div>
          </div>
        </div>
      )}

      {/* Messages Area */}
      <div
        className={`p-3 space-y-2.5 overflow-y-auto bg-slate-50 ${
          compact ? 'max-h-56' : 'max-h-80 sm:max-h-96'
        }`}
      >
        {messages.map((m) => (
          <div
            key={m.id}
            className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}
          >
            <div
              className={`max-w-[88%] rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed ${
                m.role === 'user'
                  ? 'bg-[#0B1B3D] text-white'
                  : 'bg-white border border-slate-200/80 text-slate-800 shadow-2xs'
              }`}
            >
              <p>{m.text}</p>
              <div className="mt-1.5 flex items-center justify-between gap-3 text-[10px] opacity-75">
                <span>{m.at}</span>
                {m.role === 'assistant' && (
                  <button
                    type="button"
                    onClick={() => void speakText(m.text, true)}
                    className="inline-flex items-center gap-1 font-bold text-indigo-700 hover:underline cursor-pointer"
                  >
                    <Volume2 className="w-3 h-3" />
                    <span>Listen</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        ))}
        {isSending && (
          <div className="flex justify-start">
            <div className="bg-white border border-slate-200 rounded-2xl px-3.5 py-2 text-xs text-indigo-700 font-semibold flex items-center gap-1.5">
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              <span>Checking CRM data…</span>
            </div>
          </div>
        )}
        <div ref={messagesEndRef} />
      </div>

      {/* Quick Prompts */}
      <div className="px-3 py-2 bg-white border-t border-slate-100 flex items-center gap-1.5 overflow-x-auto no-scrollbar">
        {quickPrompts.map((qp) => (
          <button
            key={qp}
            type="button"
            onClick={() => void askAiAgent(qp)}
            disabled={isSending}
            className="px-2.5 py-1 rounded-full bg-slate-100 hover:bg-indigo-50 border border-slate-200 hover:border-indigo-200 text-slate-700 hover:text-indigo-800 text-[11px] font-semibold whitespace-nowrap shrink-0 cursor-pointer"
          >
            {qp}
          </button>
        ))}
      </div>

      {audioNotice && (
        <div className="px-3 py-1 text-[11px] font-semibold text-amber-700 bg-amber-50/70 border-t border-amber-100">
          {audioNotice}
        </div>
      )}

      {/* Clean Input Bar */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void askAiAgent(inputText);
        }}
        className="p-2.5 bg-white border-t border-slate-100 flex items-center gap-2"
      >
        <button
          type="button"
          onClick={toggleVoiceMic}
          className={`h-10 px-3 rounded-xl font-bold text-xs inline-flex items-center gap-1.5 shrink-0 cursor-pointer transition-all ${
            isListening
              ? 'bg-rose-600 text-white animate-pulse'
              : 'bg-indigo-600 hover:bg-indigo-500 text-white'
          }`}
          title="Speak question"
        >
          {isListening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
          <span>{isListening ? 'Listening…' : 'Speak'}</span>
        </button>

        <input
          type="text"
          value={inputText}
          onChange={(e) => setInputText(e.target.value)}
          placeholder="Ask SK anything…"
          className="flex-1 min-w-0 h-10 rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs text-slate-900 placeholder:text-slate-400 outline-none focus:border-indigo-500 focus:bg-white"
        />

        <button
          type="submit"
          disabled={!inputText.trim() || isSending}
          className="h-10 w-10 rounded-xl bg-[#0B1B3D] hover:bg-[#163168] disabled:opacity-40 text-white flex items-center justify-center shrink-0 cursor-pointer"
          aria-label="Send"
        >
          <Send className="w-4 h-4" />
        </button>
      </form>
    </div>
  );
}
