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
  PhoneCall,
  PhoneOff,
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

function detectLangFromText(text: string): string {
  if (/[\u0C80-\u0CFF]/.test(text)) return 'kn-IN';
  if (/[\u0C00-\u0C7F]/.test(text)) return 'te-IN';
  if (/[\u0B80-\u0BFF]/.test(text)) return 'ta-IN';
  if (/[\u0D00-\u0D7F]/.test(text)) return 'ml-IN';
  if (/[\u0900-\u097F]/.test(text)) return 'hi-IN';
  if (/[\u0980-\u09FF]/.test(text)) return 'bn-IN';
  if (/[\u0A80-\u0AFF]/.test(text)) return 'gu-IN';
  if (/[\u0A00-\u0A7F]/.test(text)) return 'pa-IN';
  return 'en-IN';
}

function scorePreferredVoice(
  v: SpeechSynthesisVoice,
  targetLangCode = 'en-IN',
  genderPref: 'male' | 'female' = 'male'
): number {
  const name = v.name.toLowerCase();
  const lang = v.lang.toLowerCase();
  const targetPrefix = targetLangCode.split('-')[0].toLowerCase();
  let score = 0;
  if (lang === targetLangCode.toLowerCase()) score -= 35;
  else if (targetPrefix && lang.startsWith(targetPrefix)) score -= 24;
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
  const [voiceGender, setVoiceGender] = useState<'male' | 'female'>('male');
  const [selectedVoiceUri, setSelectedVoiceUri] = useState<string>('');
  const [speechRate, setSpeechRate] = useState<number>(1.0);
  const [speechPitch, setSpeechPitch] = useState<number>(1.0);
  const [showVoiceSettings, setShowVoiceSettings] = useState(false);
  const [speechUnsupportedMsg, setSpeechUnsupportedMsg] = useState<string | null>(null);
  const [inCall, setInCall] = useState(false);
  const [callMuted, setCallMuted] = useState(false);
  const [callSeconds, setCallSeconds] = useState(0);

  const audioElemRef = useRef<HTMLAudioElement | null>(null);
  const recognitionRef = useRef<{ stop?: () => void } | null>(null);
  const autoSpokenOnceRef = useRef<string | null>(null);
  const inCallRef = useRef(false);
  const callMutedRef = useRef(false);
  const isSendingRef = useRef(false);
  const consecutiveSilenceRef = useRef(0);
  const speakTokenRef = useRef(0);
  const callRetryTimerRef = useRef<number | null>(null);
  const startMicRef = useRef<(autoLoop?: boolean) => void>(() => {});
  const hasCustomTtsRef = useRef(false);
  const activeUtteranceRef = useRef<SpeechSynthesisUtterance | null>(null);
  const ttsWatchdogRef = useRef<number | null>(null);
  const ttsPendingTimerRef = useRef<number | null>(null);

  // Load saved voice preferences & device voices
  useEffect(() => {
    try {
      const saved = localStorage.getItem(VOICE_PREF_KEY);
      if (saved) {
        const parsed = JSON.parse(saved) as {
          agentName?: string;
          gender?: 'male' | 'female';
          voiceUri?: string;
          rate?: number;
          pitch?: number;
          enabled?: boolean;
        };
        if (parsed.agentName?.trim()) setAgentName(parsed.agentName.trim());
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
          scorePreferredVoice(a, 'en-IN', voiceGender) -
          scorePreferredVoice(b, 'en-IN', voiceGender)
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
  }, [voiceGender]);

  useEffect(() => {
    let active = true;
    fetch('/api/ai/tts')
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { customTtsEnabled?: boolean } | null) => {
        if (active && j?.customTtsEnabled) {
          hasCustomTtsRef.current = true;
        }
      })
      .catch(() => {
        // stay on ₹0 browser SpeechSynthesis
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(
        VOICE_PREF_KEY,
        JSON.stringify({
          agentName,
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
  }, [agentName, voiceGender, selectedVoiceUri, speechRate, speechPitch, voiceReplyEnabled]);

  const clearTtsTimers = useCallback(() => {
    if (ttsWatchdogRef.current) {
      window.clearTimeout(ttsWatchdogRef.current);
      ttsWatchdogRef.current = null;
    }
    if (ttsPendingTimerRef.current) {
      window.clearTimeout(ttsPendingTimerRef.current);
      ttsPendingTimerRef.current = null;
    }
  }, []);

  const stopSpeaking = useCallback(() => {
    speakTokenRef.current += 1;
    clearTtsTimers();
    activeUtteranceRef.current = null;
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore
      }
    }
    if (audioElemRef.current) {
      audioElemRef.current.pause();
      audioElemRef.current.currentTime = 0;
    }
    setIsSpeaking(false);
  }, [clearTtsTimers]);

  const unlockTtsChannel = useCallback(() => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    try {
      window.speechSynthesis.resume();
      if (!window.speechSynthesis.speaking && !window.speechSynthesis.pending) {
        const warm = new SpeechSynthesisUtterance(' ');
        warm.volume = 0;
        warm.rate = 10;
        window.speechSynthesis.speak(warm);
      }
    } catch {
      // ignore
    }
  }, []);

  const runBrowserSpeech = useCallback(
    (cleanText: string, myToken: number, useSelectedVoice: boolean, onDone?: () => void) => {
      if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
        setSpeechUnsupportedMsg(
          'Voice playback (SpeechSynthesis) is unavailable in this browser/WebView. Open crm.oyehq.com in Chrome or Safari for voice audio.'
        );
        onDone?.();
        return;
      }

      const synth = window.speechSynthesis;
      const fireUtterance = () => {
        if (speakTokenRef.current !== myToken) return;
        const utter = new SpeechSynthesisUtterance(cleanText);
        activeUtteranceRef.current = utter;

        const detectedLang = detectLangFromText(cleanText);
        if (useSelectedVoice) {
          const sysVoices = synth.getVoices() || [];
          const autoMatchedLangVoice =
            detectedLang !== 'en-IN'
              ? [...sysVoices].sort(
                  (a, b) =>
                    scorePreferredVoice(a, detectedLang, voiceGender) -
                    scorePreferredVoice(b, detectedLang, voiceGender)
                )[0]
              : null;
          const chosen =
            (autoMatchedLangVoice &&
            autoMatchedLangVoice.lang.toLowerCase().startsWith(detectedLang.split('-')[0])
              ? autoMatchedLangVoice
              : null) ||
            sysVoices.find((v) => v.voiceURI === selectedVoiceUri) ||
            sysVoices.find((v) => v.lang.toLowerCase().includes('en-in')) ||
            sysVoices.find((v) => v.lang.toLowerCase().startsWith('en'));
          if (chosen) {
            utter.voice = chosen;
            utter.lang = chosen.lang;
          } else {
            utter.lang = detectedLang;
          }
        } else {
          utter.lang = detectedLang;
        }
        utter.volume = 1;
        utter.rate = speechRate;
        utter.pitch = speechPitch;

        let started = false;
        let finished = false;
        const completeOnce = () => {
          if (finished) return;
          finished = true;
          clearTtsTimers();
          activeUtteranceRef.current = null;
          setIsSpeaking(false);
          if (speakTokenRef.current === myToken && onDone) {
            window.setTimeout(onDone, 120);
          }
        };

        utter.onstart = () => {
          started = true;
          clearTtsTimers();
          setIsSpeaking(true);
        };
        utter.onend = completeOnce;
        utter.onerror = () => {
          if (!started && useSelectedVoice && speakTokenRef.current === myToken) {
            clearTtsTimers();
            try {
              synth.cancel();
            } catch {
              // ignore
            }
            ttsPendingTimerRef.current = window.setTimeout(() => {
              runBrowserSpeech(cleanText, myToken, false, onDone);
            }, 60);
            return;
          }
          setSpeechUnsupportedMsg(
            'Could not play browser voice audio — ensure device Media Volume is up or open in Chrome/Safari.'
          );
          completeOnce();
        };

        try {
          synth.resume();
          synth.speak(utter);
          setIsSpeaking(true);
          ttsWatchdogRef.current = window.setTimeout(() => {
            if (speakTokenRef.current !== myToken || started || synth.speaking) return;
            if (useSelectedVoice) {
              try {
                synth.cancel();
              } catch {
                // ignore
              }
              ttsPendingTimerRef.current = window.setTimeout(() => {
                runBrowserSpeech(cleanText, myToken, false, onDone);
              }, 60);
            } else {
              setSpeechUnsupportedMsg(
                'No voice audio played on this browser/WebView. Check your Media Volume or open directly in Chrome/Safari.'
              );
              completeOnce();
            }
          }, 1400);
        } catch {
          completeOnce();
        }
      };

      const needsReset = synth.speaking || synth.pending;
      if (needsReset) {
        try {
          synth.cancel();
        } catch {
          // ignore
        }
        ttsPendingTimerRef.current = window.setTimeout(fireUtterance, 55);
      } else {
        fireUtterance();
      }
    },
    [clearTtsTimers, selectedVoiceUri, speechPitch, speechRate, voiceGender]
  );

  const speakText = useCallback(
    (text: string, forceSpeak = false, onDone?: () => void) => {
      if (!forceSpeak && !voiceReplyEnabled) {
        onDone?.();
        return;
      }
      if (typeof window === 'undefined') {
        onDone?.();
        return;
      }

      const cleanText = text.replace(/[*_`#]/g, ' ').replace(/\s+/g, ' ').trim();
      if (!cleanText) {
        onDone?.();
        return;
      }

      speakTokenRef.current += 1;
      clearTtsTimers();
      if (audioElemRef.current) {
        audioElemRef.current.pause();
        audioElemRef.current.currentTime = 0;
      }
      const myToken = speakTokenRef.current;

      // ₹0 default: call browser SpeechSynthesis synchronously so Safari/Mobile Chrome never lose user-gesture audio permission!
      if (!hasCustomTtsRef.current) {
        runBrowserSpeech(cleanText, myToken, true, onDone);
        return;
      }

      // Optional ElevenLabs neural/cloned voice when configured in Render
      void (async () => {
        try {
          const ttsRes = await fetch('/api/ai/tts', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ text: cleanText }),
          });
          if (speakTokenRef.current !== myToken) return;
          const ct = (ttsRes.headers.get('content-type') || '').toLowerCase();
          if (ttsRes.ok && ct.includes('audio/')) {
            const blob = await ttsRes.blob();
            if (speakTokenRef.current !== myToken) return;
            const url = URL.createObjectURL(blob);
            const audio = new Audio(url);
            audioElemRef.current = audio;
            setIsSpeaking(true);
            audio.onended = () => {
              setIsSpeaking(false);
              URL.revokeObjectURL(url);
              if (speakTokenRef.current === myToken) onDone?.();
            };
            audio.onerror = () => {
              setIsSpeaking(false);
              URL.revokeObjectURL(url);
              if (speakTokenRef.current === myToken) {
                runBrowserSpeech(cleanText, myToken, true, onDone);
              }
            };
            await audio.play();
            return;
          }
        } catch {
          // Fall back to ₹0 device SpeechSynthesis
        }
        if (speakTokenRef.current === myToken) {
          runBrowserSpeech(cleanText, myToken, true, onDone);
        }
      })();
    },
    [clearTtsTimers, runBrowserSpeech, voiceReplyEnabled]
  );

  useEffect(() => {
    if (!inCall) return;
    const id = window.setInterval(() => {
      setCallSeconds((s) => s + 1);
    }, 1000);
    return () => window.clearInterval(id);
  }, [inCall]);

  useEffect(() => {
    if (autoSpeakText && autoSpokenOnceRef.current !== autoSpeakText) {
      autoSpokenOnceRef.current = autoSpeakText;
      void speakText(autoSpeakText, true);
    }
  }, [autoSpeakText, speakText]);

  useEffect(() => {
    return () => {
      inCallRef.current = false;
      if (callRetryTimerRef.current) window.clearTimeout(callRetryTimerRef.current);
      stopSpeaking();
      recognitionRef.current?.stop?.();
    };
  }, [stopSpeaking]);

  const askAiAgent = async (rawPrompt: string) => {
    const q = rawPrompt.trim();
    if (!q || isSendingRef.current) return;
    isSendingRef.current = true;
    setInputText('');
    setIsSending(true);
    setSpeechUnsupportedMsg(null);
    stopSpeaking();
    unlockTtsChannel();

    const userTurn: ChatTurn = {
      id: `u-${Date.now()}`,
      role: 'user',
      text: q,
      at: new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }),
    };
    setMessages((prev) => [...prev, userTurn]);

    try {
      const res = await fetch('/api/ai/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question: q,
          agentName,
          preferredLanguage: 'auto',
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
      void speakText(replyText, inCallRef.current, () => {
        if (inCallRef.current && !callMutedRef.current) {
          startMicRef.current(true);
        }
      });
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
      void speakText(errReply, inCallRef.current, () => {
        if (inCallRef.current && !callMutedRef.current) {
          startMicRef.current(true);
        }
      });
    }
  };

  const startMicRecognition = (autoLoop = false) => {
    if (typeof window === 'undefined') return;
    if (callRetryTimerRef.current) {
      window.clearTimeout(callRetryTimerRef.current);
      callRetryTimerRef.current = null;
    }
    const win = window as unknown as {
      SpeechRecognition?: new () => {
        lang: string;
        interimResults: boolean;
        maxAlternatives: number;
        onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
        onerror: ((ev?: { error?: string }) => void) | null;
        onend: (() => void) | null;
        start: () => void;
        stop: () => void;
      };
      webkitSpeechRecognition?: new () => {
        lang: string;
        interimResults: boolean;
        maxAlternatives: number;
        onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
        onerror: ((ev?: { error?: string }) => void) | null;
        onend: (() => void) | null;
        start: () => void;
        stop: () => void;
      };
    };
    const SpeechRec = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!SpeechRec) {
      setSpeechUnsupportedMsg(
        'Voice mic is not available in this WebView — tap quick questions below or use your keyboard Mic (AI voice reply still speaks out loud!).'
      );
      return;
    }

    stopSpeaking();
    setSpeechUnsupportedMsg(null);
    try {
      recognitionRef.current?.stop?.();
    } catch {
      // ignore
    }

    const rec = new SpeechRec();
    rec.lang =
      (typeof navigator !== 'undefined' && navigator.language) || 'en-IN';
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    recognitionRef.current = rec;

    let gotResult = false;
    let blockedError = false;
    setIsListening(true);

    rec.onresult = (ev) => {
      const spoken = ev.results?.[0]?.[0]?.transcript?.trim();
      gotResult = true;
      consecutiveSilenceRef.current = 0;
      setIsListening(false);
      if (spoken) {
        void askAiAgent(spoken);
      }
    };
    rec.onerror = (ev) => {
      setIsListening(false);
      const errCode = ev?.error || '';
      if (errCode === 'not-allowed' || errCode === 'service-not-allowed') {
        blockedError = true;
        setSpeechUnsupportedMsg(
          'Microphone permission is blocked. Allow mic permission in browser/Android settings, or tap a topic below.'
        );
      } else if (!autoLoop) {
        setSpeechUnsupportedMsg('Could not capture mic audio. Tap Speak or type/tap below.');
      }
    };
    rec.onend = () => {
      setIsListening(false);
      if (
        !gotResult &&
        !blockedError &&
        inCallRef.current &&
        !callMutedRef.current &&
        !isSendingRef.current
      ) {
        if (consecutiveSilenceRef.current < 2) {
          consecutiveSilenceRef.current += 1;
          callRetryTimerRef.current = window.setTimeout(() => {
            if (inCallRef.current && !callMutedRef.current && !isSendingRef.current) {
              startMicRef.current(true);
            }
          }, 350);
        } else {
          setSpeechUnsupportedMsg('Paused on silence — tap Resume Mic anytime.');
        }
      }
    };
    try {
      rec.start();
    } catch {
      setIsListening(false);
    }
  };

  startMicRef.current = startMicRecognition;

  const toggleVoiceMic = () => {
    if (isListening) {
      consecutiveSilenceRef.current = 99;
      recognitionRef.current?.stop?.();
      setIsListening(false);
      return;
    }
    consecutiveSilenceRef.current = 0;
    startMicRecognition(false);
  };

  const endLiveCall = () => {
    inCallRef.current = false;
    callMutedRef.current = false;
    consecutiveSilenceRef.current = 0;
    if (callRetryTimerRef.current) {
      window.clearTimeout(callRetryTimerRef.current);
      callRetryTimerRef.current = null;
    }
    setInCall(false);
    setCallMuted(false);
    setIsListening(false);
    try {
      recognitionRef.current?.stop?.();
    } catch {
      // ignore
    }
    stopSpeaking();
  };

  const startLiveCall = () => {
    unlockTtsChannel();
    inCallRef.current = true;
    callMutedRef.current = false;
    consecutiveSilenceRef.current = 0;
    setInCall(true);
    setCallMuted(false);
    setCallSeconds(0);
    setVoiceReplyEnabled(true);
    setSpeechUnsupportedMsg(null);
    const greet = `Hey Boss, ${agentName} on the line. Go ahead, I'm listening.`;
    void speakText(greet, true, () => {
      if (inCallRef.current && !callMutedRef.current) {
        startMicRef.current(true);
      }
    });
  };

  const formatCallTimer = (sec: number) => {
    const m = Math.floor(sec / 60).toString().padStart(2, '0');
    const s = (sec % 60).toString().padStart(2, '0');
    return `${m}:${s}`;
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

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={inCall ? endLiveCall : startLiveCall}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[11px] font-extrabold shadow-sm cursor-pointer transition-all ${
              inCall
                ? 'bg-rose-600 hover:bg-rose-500 text-white'
                : 'bg-emerald-500 hover:bg-emerald-400 text-white'
            }`}
            title={inCall ? 'End live voice call' : 'Start hands-free live voice call with SK (₹0)'}
          >
            {inCall ? <PhoneOff className="w-3.5 h-3.5" /> : <PhoneCall className="w-3.5 h-3.5" />}
            <span>{inCall ? `End (${formatCallTimer(callSeconds)})` : `Call ${agentName}`}</span>
          </button>
          {isSpeaking && !inCall && (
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

      {/* Always-Visible Free Voice Bar (Auto-Language Detection) */}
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
                          scorePreferredVoice(a, 'en-IN', g) -
                          scorePreferredVoice(b, 'en-IN', g)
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

        <div className="flex flex-col sm:flex-row sm:items-center gap-2">
          <div className="flex-1 min-w-0">
            <select
              value={selectedVoiceUri}
              onChange={(e) => setSelectedVoiceUri(e.target.value)}
              aria-label="Free Device Voice"
              className="w-full h-8 rounded-xl border border-indigo-200 bg-white px-2.5 text-xs font-semibold text-slate-800 outline-none"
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
          <span className="inline-flex items-center px-2.5 py-1 rounded-full bg-emerald-100/80 border border-emerald-200 text-[10px] font-extrabold text-emerald-800 whitespace-nowrap shrink-0">
            Auto-Language ON (EN / KN / HI / TA / TE / ML)
          </span>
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

      {/* Hands-Free Live Call Screen */}
      {inCall ? (
        <div className="bg-gradient-to-b from-[#07142C] via-[#0B1B3D] to-[#112454] text-white p-5 space-y-4">
          <div className="flex flex-col items-center text-center space-y-2">
            <div className="relative flex items-center justify-center">
              {(isSpeaking || isListening) && (
                <span
                  className={`absolute w-24 h-24 rounded-full animate-ping opacity-30 ${
                    isListening ? 'bg-emerald-400' : 'bg-indigo-400'
                  }`}
                />
              )}
              <div
                className={`relative w-20 h-20 rounded-full flex items-center justify-center text-xl font-black border-2 shadow-lg ${
                  isListening
                    ? 'bg-emerald-600/30 border-emerald-400 text-emerald-100'
                    : isSpeaking
                      ? 'bg-indigo-600/40 border-indigo-300 text-white'
                      : 'bg-white/10 border-white/25 text-indigo-100'
                }`}
              >
                {agentName}
              </div>
            </div>
            <div>
              <div className="text-base font-extrabold tracking-wide">
                On Call with {agentName}
              </div>
              <div className="text-xs font-mono text-emerald-300 font-bold">
                {formatCallTimer(callSeconds)} ·{' '}
                {isSending
                  ? 'Checking CRM…'
                  : isSpeaking
                    ? `${agentName} is speaking…`
                    : isListening
                      ? 'Listening to you…'
                      : callMuted
                        ? 'Mic Muted'
                        : 'Hands-Free Ready (₹0)'}
              </div>
            </div>
          </div>

          {/* Live Caption Box */}
          <div className="rounded-2xl bg-white/10 border border-white/15 p-3 space-y-1.5 text-xs">
            <div className="text-[10px] font-extrabold uppercase tracking-wider text-indigo-200">
              Live Call Transcript
            </div>
            <p className="text-white/95 leading-relaxed line-clamp-4">
              {messages[messages.length - 1]?.text}
            </p>
          </div>

          {speechUnsupportedMsg && (
            <div className="rounded-xl bg-amber-500/20 border border-amber-300/40 px-3 py-2 text-[11px] text-amber-100 font-semibold text-center">
              {speechUnsupportedMsg}
            </div>
          )}

          {/* Call Controls */}
          <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
            <button
              type="button"
              onClick={() => {
                const nextMuted = !callMuted;
                callMutedRef.current = nextMuted;
                setCallMuted(nextMuted);
                if (nextMuted) {
                  try {
                    recognitionRef.current?.stop?.();
                  } catch {
                    // ignore
                  }
                  setIsListening(false);
                } else if (!isSpeaking && !isSending) {
                  consecutiveSilenceRef.current = 0;
                  startMicRecognition(true);
                }
              }}
              className={`inline-flex items-center gap-1.5 px-4 py-2.5 rounded-full text-xs font-extrabold cursor-pointer border transition-all ${
                callMuted
                  ? 'bg-amber-500 text-slate-950 border-amber-300'
                  : 'bg-white/15 hover:bg-white/25 text-white border-white/25'
              }`}
            >
              {callMuted ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
              <span>{callMuted ? 'Unmute Mic' : 'Mute'}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                callMutedRef.current = false;
                setCallMuted(false);
                consecutiveSilenceRef.current = 0;
                startMicRecognition(true);
              }}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-full bg-indigo-500 hover:bg-indigo-400 text-white text-xs font-extrabold cursor-pointer shadow-sm"
            >
              <Mic className="w-4 h-4" />
              <span>{isSpeaking ? 'Interrupt & Speak' : isListening ? 'Listening…' : 'Resume Mic'}</span>
            </button>

            <button
              type="button"
              onClick={endLiveCall}
              className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-full bg-rose-600 hover:bg-rose-500 text-white text-xs font-extrabold cursor-pointer shadow-md"
            >
              <PhoneOff className="w-4 h-4" />
              <span>End Call</span>
            </button>
          </div>

          {/* One-Tap Voice Topics inside Call */}
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pt-1">
            {quickPrompts.map((qp) => (
              <button
                key={qp}
                type="button"
                onClick={() => void askAiAgent(qp)}
                disabled={isSending}
                className="px-2.5 py-1 rounded-full bg-white/10 hover:bg-white/20 border border-white/20 text-indigo-100 text-[10.5px] font-bold whitespace-nowrap shrink-0 cursor-pointer"
              >
                {qp}
              </button>
            ))}
          </div>
        </div>
      ) : (
        <>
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
        </>
      )}
    </div>
  );
}
