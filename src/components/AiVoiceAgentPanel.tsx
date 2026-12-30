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
} from 'lucide-react';
import { BRAND, INDUSTRY_UI } from '@/lib/tenantConfig';

interface ChatTurn {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  provider?: string;
  at: string;
}

interface VoiceOptionItem {
  voiceURI: string;
  name: string;
  lang: string;
}

const VOICE_PREF_KEY = 'hoas_superadmin_ai_voice_prefs_v1';

const MALE_VOICE_HINTS = [
  'rishi',
  'ravi',
  'prabhat',
  'hemant',
  'madhur',
  'daniel',
  'alex',
  'aaron',
  'david',
  'mark',
  'george',
  'ryan',
  'oliver',
  'arthur',
  'fred',
  'male',
  'guy',
  'andrew',
];

const FEMALE_VOICE_HINTS = [
  'veena',
  'lekha',
  'neerja',
  'swara',
  'samantha',
  'victoria',
  'karen',
  'moira',
  'tessa',
  'zira',
  'hazel',
  'susan',
  'female',
];

const VOICE_LANG_OPTIONS = [
  { code: 'en-IN', label: 'English (India)', aiName: 'English' },
  { code: 'hi-IN', label: 'Hindi (हिन्दी)', aiName: 'Hindi' },
  { code: 'kn-IN', label: 'Kannada (ಕನ್ನಡ)', aiName: 'Kannada' },
  { code: 'ta-IN', label: 'Tamil (தமிழ்)', aiName: 'Tamil' },
  { code: 'te-IN', label: 'Telugu (తెలుగు)', aiName: 'Telugu' },
  { code: 'ml-IN', label: 'Malayalam (മലയാളം)', aiName: 'Malayalam' },
  { code: 'mr-IN', label: 'Marathi (मराठी)', aiName: 'Marathi' },
  { code: 'bn-IN', label: 'Bengali (বাংলা)', aiName: 'Bengali' },
  { code: 'gu-IN', label: 'Gujarati (ગુજરાતી)', aiName: 'Gujarati' },
  { code: 'pa-IN', label: 'Punjabi (ਪੰਜਾਬੀ)', aiName: 'Punjabi' },
  { code: 'all', label: 'All Installed Device Languages', aiName: 'auto' },
] as const;

function scorePreferredVoice(
  v: SpeechSynthesisVoice,
  targetLangCode = 'en-IN',
  genderPref: 'male' | 'female' = 'male'
): number {
  const name = v.name.toLowerCase();
  const lang = v.lang.toLowerCase();
  const targetPrefix = targetLangCode.split('-')[0].toLowerCase();
  let score = 0;
  if (targetLangCode !== 'all') {
    if (lang === targetLangCode.toLowerCase()) score -= 35;
    else if (targetPrefix && lang.startsWith(targetPrefix)) score -= 24;
  }
  if (lang.includes('in')) score -= 8;
  else if (lang.startsWith('en')) score -= 3;
  const isMaleHint = MALE_VOICE_HINTS.some((h) => name.includes(h));
  const isFemaleHint = FEMALE_VOICE_HINTS.some((h) => name.includes(h));
  if (genderPref === 'male') {
    if (isMaleHint) score -= 22;
    if (isFemaleHint) score += 16;
  } else {
    if (isFemaleHint) score -= 22;
    if (isMaleHint) score += 16;
  }
  return score;
}

interface AiVoiceAgentPanelProps {
  autoSpeakText?: string | null;
  compact?: boolean;
}

export default function AiVoiceAgentPanel({
  autoSpeakText,
  compact = false,
}: AiVoiceAgentPanelProps) {
  const [agentName, setAgentName] = useState('SK');
  const [messages, setMessages] = useState<ChatTurn[]>([
    {
      id: 'welcome',
      role: 'assistant',
      text: `Hey Boss, I'm SK, your private ${BRAND.shortName} AI Agent. Tap Speak and ask me anything about today's calls, team targets, ${INDUSTRY_UI.visitPluralLower}, hot leads, or live field GPS tracking.`,
      at: new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }),
    },
  ]);
  const [inputText, setInputText] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [voiceReplyEnabled, setVoiceReplyEnabled] = useState(true);
  const [voices, setVoices] = useState<VoiceOptionItem[]>([]);
  const [selectedLang, setSelectedLang] = useState<string>('en-IN');
  const [voiceGender, setVoiceGender] = useState<'male' | 'female'>('male');
  const [selectedVoiceUri, setSelectedVoiceUri] = useState<string>('');
  const [speechRate, setSpeechRate] = useState<number>(1.0);
  const [speechPitch, setSpeechPitch] = useState<number>(1.0);
  const [showVoiceSettings, setShowVoiceSettings] = useState(false);
  const [speechUnsupportedMsg, setSpeechUnsupportedMsg] = useState<string | null>(null);

  const audioElemRef = useRef<HTMLAudioElement | null>(null);
  const recognitionRef = useRef<{ stop?: () => void } | null>(null);
  const autoSpokenOnceRef = useRef<string | null>(null);

  // Load saved voice preferences & device voices
  useEffect(() => {
    try {
      const saved = localStorage.getItem(VOICE_PREF_KEY);
      if (saved) {
        const parsed = JSON.parse(saved) as {
          agentName?: string;
          lang?: string;
          gender?: 'male' | 'female';
          voiceUri?: string;
          rate?: number;
          pitch?: number;
          enabled?: boolean;
        };
        if (parsed.agentName?.trim()) setAgentName(parsed.agentName.trim());
        if (parsed.lang) setSelectedLang(parsed.lang);
        if (parsed.gender === 'male' || parsed.gender === 'female') setVoiceGender(parsed.gender);
        if (parsed.voiceUri) setSelectedVoiceUri(parsed.voiceUri);
        if (typeof parsed.rate === 'number') setSpeechRate(parsed.rate);
        if (typeof parsed.pitch === 'number') setSpeechPitch(parsed.pitch);
        if (typeof parsed.enabled === 'boolean') setVoiceReplyEnabled(parsed.enabled);
      }
    } catch {
      // ignore
    }

    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    const loadVoices = () => {
      const raw = window.speechSynthesis.getVoices() || [];
      const sorted = [...raw].sort(
        (a, b) =>
          scorePreferredVoice(a, selectedLang, voiceGender) -
          scorePreferredVoice(b, selectedLang, voiceGender)
      );
      const list = sorted.map((v) => ({
        voiceURI: v.voiceURI,
        name: v.name,
        lang: v.lang,
      }));
      setVoices(list);
      setSelectedVoiceUri((prev) => {
        if (prev && list.some((v) => v.voiceURI === prev)) return prev;
        return list[0]?.voiceURI || '';
      });
    };

    loadVoices();
    const t1 = window.setTimeout(loadVoices, 250);
    const t2 = window.setTimeout(loadVoices, 1200);
    window.speechSynthesis.onvoiceschanged = loadVoices;
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      window.speechSynthesis.onvoiceschanged = null;
    };
  }, [selectedLang, voiceGender]);

  useEffect(() => {
    try {
      localStorage.setItem(
        VOICE_PREF_KEY,
        JSON.stringify({
          agentName,
          lang: selectedLang,
          gender: voiceGender,
          voiceUri: selectedVoiceUri,
          rate: speechRate,
          pitch: speechPitch,
          enabled: voiceReplyEnabled,
        })
      );
    } catch {
      // ignore
    }
  }, [agentName, selectedLang, voiceGender, selectedVoiceUri, speechRate, speechPitch, voiceReplyEnabled]);

  const stopSpeaking = useCallback(() => {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    if (audioElemRef.current) {
      audioElemRef.current.pause();
      audioElemRef.current.currentTime = 0;
    }
    setIsSpeaking(false);
  }, []);

  const speakText = useCallback(
    async (text: string, forceSpeak = false) => {
      if (!forceSpeak && !voiceReplyEnabled) return;
      if (typeof window === 'undefined') return;
      stopSpeaking();

      const cleanText = text.replace(/[*_`#]/g, ' ').replace(/\s+/g, ' ').trim();
      if (!cleanText) return;

      // Try optional cloned voice endpoint first (only runs when ElevenLabs env keys exist)
      try {
        const ttsRes = await fetch('/api/ai/tts', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text: cleanText }),
        });
        const ct = (ttsRes.headers.get('content-type') || '').toLowerCase();
        if (ttsRes.ok && ct.includes('audio/')) {
          const blob = await ttsRes.blob();
          const url = URL.createObjectURL(blob);
          const audio = new Audio(url);
          audioElemRef.current = audio;
          setIsSpeaking(true);
          audio.onended = () => {
            setIsSpeaking(false);
            URL.revokeObjectURL(url);
          };
          audio.onerror = () => {
            setIsSpeaking(false);
            URL.revokeObjectURL(url);
          };
          await audio.play();
          return;
        }
      } catch {
        // Fall back to ₹0 device SpeechSynthesis
      }

      if (!('speechSynthesis' in window)) return;
      const utter = new SpeechSynthesisUtterance(cleanText);
      const sysVoices = window.speechSynthesis.getVoices();
      const chosen =
        sysVoices.find((v) => v.voiceURI === selectedVoiceUri) ||
        sysVoices.find((v) => v.lang.toLowerCase().includes('en-in')) ||
        sysVoices.find((v) => v.lang.toLowerCase().startsWith('en'));
      if (chosen) {
        utter.voice = chosen;
        utter.lang = chosen.lang;
      } else {
        utter.lang = selectedLang === 'all' ? 'en-IN' : selectedLang;
      }
      utter.rate = speechRate;
      utter.pitch = speechPitch;
      utter.onstart = () => setIsSpeaking(true);
      utter.onend = () => setIsSpeaking(false);
      utter.onerror = () => setIsSpeaking(false);
      window.speechSynthesis.speak(utter);
    },
    [selectedLang, selectedVoiceUri, speechPitch, speechRate, stopSpeaking, voiceReplyEnabled]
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
      recognitionRef.current?.stop?.();
    };
  }, [stopSpeaking]);

  const askAiAgent = async (rawPrompt: string) => {
    const q = rawPrompt.trim();
    if (!q || isSending) return;
    setInputText('');
    setIsSending(true);
    setSpeechUnsupportedMsg(null);
    stopSpeaking();

    const userTurn: ChatTurn = {
      id: `u-${Date.now()}`,
      role: 'user',
      text: q,
      at: new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }),
    };
    setMessages((prev) => [...prev, userTurn]);

    try {
      const activeLangOpt = VOICE_LANG_OPTIONS.find((l) => l.code === selectedLang);
      const res = await fetch('/api/ai/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question: q,
          agentName,
          preferredLanguage: activeLangOpt?.aiName || 'auto',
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
      void speakText(errReply);
    } finally {
      setIsSending(false);
    }
  };

  const toggleVoiceMic = () => {
    if (isListening) {
      recognitionRef.current?.stop?.();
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
      setSpeechUnsupportedMsg(
        'Voice mic is not available in this WebView — tap your keyboard Mic or tap any quick question below (AI voice reply still speaks out loud!).'
      );
      return;
    }

    stopSpeaking();
    setSpeechUnsupportedMsg(null);
    const rec = new SpeechRec();
    rec.lang =
      selectedLang === 'all'
        ? (typeof navigator !== 'undefined' && navigator.language) || 'en-IN'
        : selectedLang;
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
      setSpeechUnsupportedMsg('Could not capture mic audio. Please allow mic access or type/tap below.');
    };
    rec.onend = () => {
      setIsListening(false);
    };
    rec.start();
  };

  const quickPrompts = [
    "What's today's update?",
    'Check live Field GPS & Nagaraj',
    'How are hot leads & visits?',
    'Any overdue follow-ups?',
    'Read morning briefing',
  ];

  return (
    <div className="rounded-2xl border border-indigo-200 bg-white shadow-sm overflow-hidden">
      {/* Header */}
      <div className="bg-gradient-to-r from-[#0B1B3D] via-[#172D6B] to-indigo-800 text-white px-4 py-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <div className="w-8 h-8 rounded-xl bg-indigo-500/30 border border-indigo-300/40 flex items-center justify-center shrink-0">
            <Sparkles className="w-4 h-4 text-indigo-200" />
          </div>
          <div>
            <div className="text-xs sm:text-sm font-extrabold flex items-center gap-1.5">
              <span>{agentName} · Voice AI Agent</span>
              <span className="px-1.5 py-0.5 rounded-md bg-emerald-500/20 border border-emerald-400/30 text-[9px] font-bold text-emerald-200">
                Super Admin Only
              </span>
            </div>
            <p className="text-[10.5px] text-indigo-200">
              Ask by voice or tap — replies out loud in your chosen voice
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          {isSpeaking && (
            <button
              type="button"
              onClick={stopSpeaking}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-rose-500 hover:bg-rose-400 text-white text-[11px] font-extrabold cursor-pointer"
            >
              <Square className="w-3 h-3 fill-current" />
              <span>Stop Voice</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              if (voiceReplyEnabled) stopSpeaking();
              setVoiceReplyEnabled((v) => !v);
            }}
            className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border text-[11px] font-bold cursor-pointer ${
              voiceReplyEnabled
                ? 'bg-emerald-500/20 border-emerald-400/40 text-emerald-100'
                : 'bg-white/10 border-white/20 text-slate-200'
            }`}
            title="Toggle automatic voice playback"
          >
            {voiceReplyEnabled ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
            <span>{voiceReplyEnabled ? 'Voice ON' : 'Muted'}</span>
          </button>
          <button
            type="button"
            onClick={() => setShowVoiceSettings((s) => !s)}
            className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border text-[11px] font-bold cursor-pointer ${
              showVoiceSettings
                ? 'bg-white text-indigo-900 border-white'
                : 'bg-white/10 hover:bg-white/20 border-white/20 text-white'
            }`}
            title="Tune Speed, Pitch & Agent Name"
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span>Tune</span>
          </button>
        </div>
      </div>

      {/* Always-Visible Free Voice & Language Selector */}
      <div className="bg-indigo-50/75 border-b border-indigo-100 px-3 py-2.5 space-y-2 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <span className="text-[10px] font-extrabold uppercase tracking-wider text-indigo-900">
              Free Voice:
            </span>
            {(['male', 'female'] as const).map((g) => {
              const active = voiceGender === g;
              return (
                <button
                  key={g}
                  type="button"
                  onClick={() => {
                    setVoiceGender(g);
                    const nextPitch = g === 'male' ? 0.95 : 1.12;
                    setSpeechPitch(nextPitch);
                    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
                      const raw = window.speechSynthesis.getVoices() || [];
                      const best = [...raw].sort(
                        (a, b) =>
                          scorePreferredVoice(a, selectedLang, g) -
                          scorePreferredVoice(b, selectedLang, g)
                      )[0];
                      if (best) setSelectedVoiceUri(best.voiceURI);
                    }
                  }}
                  className={`px-2.5 py-1 rounded-full text-[11px] font-extrabold capitalize cursor-pointer transition-all ${
                    active
                      ? 'bg-indigo-600 text-white shadow-xs'
                      : 'bg-white border border-indigo-200 text-indigo-800 hover:bg-indigo-100/60'
                  }`}
                >
                  {g}
                </button>
              );
            })}
          </div>
          <button
            type="button"
            onClick={() =>
              void speakText(`Hey Boss, I'm ${agentName}, your ${BRAND.shortName} AI agent. I'm ready for your updates.`, true)
            }
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-indigo-600 hover:bg-indigo-500 text-white text-[11px] font-extrabold cursor-pointer"
          >
            <Volume2 className="w-3 h-3" />
            <span>Test Voice</span>
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <div>
            <label className="block text-[9.5px] font-bold text-slate-500 uppercase mb-0.5">
              Mic &amp; Reply Language
            </label>
            <select
              value={selectedLang}
              onChange={(e) => {
                const nextLang = e.target.value;
                setSelectedLang(nextLang);
                if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
                  const raw = window.speechSynthesis.getVoices() || [];
                  const best = [...raw].sort(
                    (a, b) =>
                      scorePreferredVoice(a, nextLang, voiceGender) -
                      scorePreferredVoice(b, nextLang, voiceGender)
                  )[0];
                  if (best) setSelectedVoiceUri(best.voiceURI);
                }
              }}
              className="w-full h-8 rounded-xl border border-indigo-200 bg-white px-2 text-xs font-semibold text-slate-800 outline-none"
            >
              {VOICE_LANG_OPTIONS.map((l) => (
                <option key={l.code} value={l.code}>
                  {l.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[9.5px] font-bold text-slate-500 uppercase mb-0.5">
              Device Voice ({voices.length} free)
            </label>
            <select
              value={selectedVoiceUri}
              onChange={(e) => setSelectedVoiceUri(e.target.value)}
              className="w-full h-8 rounded-xl border border-indigo-200 bg-white px-2 text-xs font-semibold text-slate-800 outline-none"
            >
              {voices.length === 0 ? (
                <option value="">Default Device Voice (Tap Test Voice)</option>
              ) : (
                voices.map((v) => (
                  <option key={v.voiceURI} value={v.voiceURI}>
                    {v.name} ({v.lang})
                  </option>
                ))
              )}
            </select>
          </div>
        </div>
      </div>

      {/* Extra Custom Tune Controls */}
      {showVoiceSettings && (
        <div className="bg-slate-50 border-b border-slate-200 p-3 space-y-2.5 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <div>
              <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">
                Agent Name
              </label>
              <input
                type="text"
                value={agentName}
                onChange={(e) => setAgentName(e.target.value || 'SK')}
                placeholder="SK"
                maxLength={24}
                className="w-full h-8 rounded-xl border border-slate-200 bg-white px-2.5 text-xs font-bold text-slate-900 outline-none focus:border-indigo-500"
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
                min="0.75"
                max="1.25"
                step="0.05"
                value={speechPitch}
                onChange={(e) => setSpeechPitch(Number(e.target.value))}
                className="w-full accent-indigo-600"
              />
            </div>
          </div>
          <p className="text-[10.5px] text-slate-500 leading-snug">
            All {voices.length} device voices (Male/Female &amp; every installed language) work at ₹0. Note: Multi-language AI replies use a free Gemini/Groq API key in Render (without a key, built-in local replies run in English), and uploading an audio file to clone your personal voice requires paid ElevenLabs.
          </p>
        </div>
      )}

      {/* Conversation Transcript */}
      <div
        className={`p-3 space-y-2 overflow-y-auto bg-slate-50/70 ${
          compact ? 'max-h-56' : 'max-h-72'
        }`}
      >
        {messages.map((m) => (
          <div
            key={m.id}
            className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}
          >
            <div
              className={`max-w-[88%] rounded-2xl px-3 py-2 text-xs leading-relaxed ${
                m.role === 'user'
                  ? 'bg-[#0B1B3D] text-white'
                  : 'bg-white border border-indigo-100 text-slate-800 shadow-2xs'
              }`}
            >
              <p>{m.text}</p>
              <div className="mt-1 flex items-center justify-between gap-2 text-[9.5px] opacity-70">
                <span>{m.at}</span>
                {m.role === 'assistant' && (
                  <button
                    type="button"
                    onClick={() => void speakText(m.text, true)}
                    className="inline-flex items-center gap-0.5 font-bold text-indigo-700 hover:underline cursor-pointer"
                  >
                    <Volume2 className="w-3 h-3" />
                    <span>Speak</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        ))}
        {isSending && (
          <div className="flex justify-start">
            <div className="bg-white border border-indigo-100 rounded-2xl px-3 py-2 text-xs text-indigo-700 font-semibold flex items-center gap-1.5">
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              <span>Checking live CRM data…</span>
            </div>
          </div>
        )}
      </div>

      {/* Quick Tap Voice Questions */}
      <div className="px-3 pt-2 pb-1 bg-white border-t border-slate-100 flex items-center gap-1.5 overflow-x-auto no-scrollbar">
        {quickPrompts.map((qp) => (
          <button
            key={qp}
            type="button"
            onClick={() => void askAiAgent(qp)}
            disabled={isSending}
            className="px-2.5 py-1 rounded-full bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 text-indigo-800 text-[10.5px] font-bold whitespace-nowrap shrink-0 cursor-pointer"
          >
            {qp}
          </button>
        ))}
      </div>

      {speechUnsupportedMsg && (
        <div className="px-3 pt-1 text-[10.5px] font-semibold text-amber-700 bg-white">
          {speechUnsupportedMsg}
        </div>
      )}

      {/* Voice Mic + Input Bar */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void askAiAgent(inputText);
        }}
        className="p-2.5 bg-white flex items-center gap-2"
      >
        <button
          type="button"
          onClick={toggleVoiceMic}
          className={`h-10 px-3 rounded-xl font-extrabold text-xs inline-flex items-center gap-1.5 shrink-0 cursor-pointer transition-all ${
            isListening
              ? 'bg-rose-600 text-white animate-pulse shadow-md'
              : 'bg-indigo-600 hover:bg-indigo-500 text-white shadow-xs'
          }`}
          title="Speak to AI Agent"
        >
          {isListening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
          <span>{isListening ? 'Listening…' : 'Speak'}</span>
        </button>

        <input
          type="text"
          value={inputText}
          onChange={(e) => setInputText(e.target.value)}
          placeholder="Or type question for AI Agent…"
          className="flex-1 min-w-0 h-10 rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs text-slate-900 placeholder:text-slate-400 outline-none focus:border-indigo-500 focus:bg-white"
        />

        <button
          type="submit"
          disabled={!inputText.trim() || isSending}
          className="h-10 w-10 rounded-xl bg-[#0B1B3D] hover:bg-[#163168] disabled:opacity-40 text-white flex items-center justify-center shrink-0 cursor-pointer"
          aria-label="Send question"
        >
          <Send className="w-4 h-4" />
        </button>
      </form>
    </div>
  );
}
