import { BRAND, INDUSTRY_UI } from '@/lib/tenantConfig';
import { formatDuration } from '@/lib/utils';
import type { AiDailyReport, CallAiAnalysis, CallLog, CRMUser, Lead, SiteVisit } from '@/types/crm';

export type AiProviderKind = 'gemini' | 'groq';

export function getConfiguredAiProvider(): {
  provider: AiProviderKind | null;
  geminiKey: string;
  groqKey: string;
} {
  const geminiKey = (process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || '').trim();
  const groqKey = (process.env.GROQ_API_KEY || '').trim();
  return {
    provider: geminiKey ? 'gemini' : groqKey ? 'groq' : null,
    geminiKey,
    groqKey,
  };
}

/** Calls Gemini generateContent with automatic fallback across current active Flash models. */
export async function callGeminiGenerateContent(
  geminiKey: string,
  payload: Record<string, unknown>
): Promise<string> {
  const envModel = (process.env.GEMINI_MODEL || '').trim().replace(/^models\//, '');
  const models = Array.from(
    new Set(
      [
        envModel,
        'gemini-3.5-flash-lite',
        'gemini-3.5-flash',
        'gemini-2.5-flash',
      ].filter(Boolean)
    )
  );

  let lastErr = 'Gemini API request failed';
  for (const model of models) {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(geminiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }
    );
    const json = (await res.json().catch(() => null)) as {
      error?: { message?: string };
      candidates?: { content?: { parts?: { text?: string }[] } }[];
    } | null;
    if (res.ok) {
      return String(json?.candidates?.[0]?.content?.parts?.[0]?.text || '').trim();
    }
    const msg = json?.error?.message || `Gemini API failed (${res.status})`;
    lastErr = msg;
    const isModelUnavailable =
      res.status === 404 ||
      /no longer available|not found|not supported for generateContent/i.test(msg);
    if (!isModelUnavailable) {
      throw new Error(msg);
    }
  }
  throw new Error(lastErr);
}

function encodeWavFromFloat32(samples: Float32Array, sampleRate = 8000): Buffer {
  const buffer = Buffer.alloc(44 + samples.length * 2);
  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + samples.length * 2, 4);
  buffer.write('WAVE', 8);
  buffer.write('fmt ', 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36);
  buffer.writeUInt32LE(samples.length * 2, 40);
  let offset = 44;
  for (let i = 0; i < samples.length; i += 1) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    buffer.writeInt16LE(
      clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff),
      offset
    );
    offset += 2;
  }
  return buffer;
}

function hasAmrMagic(buf: Buffer): boolean {
  if (buf.length < 6) return false;
  const header = buf.subarray(0, 9).toString('ascii');
  return header.startsWith('#!AMR');
}

function inferAudioMimeType(fileNameOrUrl: string, upstreamMime?: string | null): string {
  const clean = fileNameOrUrl.split('?')[0].split('#')[0].toLowerCase();
  if (clean.endsWith('.wav')) return 'audio/wav';
  if (clean.endsWith('.mp3')) return 'audio/mpeg';
  if (clean.endsWith('.ogg')) return 'audio/ogg';
  if (clean.endsWith('.opus')) return 'audio/opus';
  if (clean.endsWith('.flac')) return 'audio/flac';
  if (clean.endsWith('.webm')) return 'audio/webm';
  if (clean.endsWith('.aac')) return 'audio/aac';
  if (clean.endsWith('.3gp') || clean.endsWith('.3gpp')) return 'audio/3gpp';
  if (clean.endsWith('.m4a') || clean.endsWith('.mp4')) return 'audio/mp4';
  const norm = (upstreamMime || '').split(';')[0].trim().toLowerCase();
  if (norm && norm.startsWith('audio/')) return norm;
  return 'audio/mp4';
}

function extractJsonObject(raw: string): Record<string, unknown> {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  try {
    return JSON.parse(candidate) as Record<string, unknown>;
  } catch {
    const start = candidate.indexOf('{');
    const end = candidate.lastIndexOf('}');
    if (start >= 0 && end > start) {
      return JSON.parse(candidate.slice(start, end + 1)) as Record<string, unknown>;
    }
    throw new Error('AI response was not valid JSON.');
  }
}

function normalizeStringArray(raw: unknown, max = 6): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((x) => String(x || '').trim())
    .filter(Boolean)
    .slice(0, max);
}

function normalizeCallAnalysis(
  parsed: Record<string, unknown>,
  provider: 'gemini' | 'groq',
  fallbackTranscript?: { speaker: string; text: string; time?: string }[]
): CallAiAnalysis {
  const rawSent = String(parsed.sentiment || 'neutral').toLowerCase();
  const sentiment: CallAiAnalysis['sentiment'] =
    rawSent === 'positive' || rawSent === 'hesitant' || rawSent === 'negative'
      ? rawSent
      : 'neutral';
  const rawInt = String(parsed.interestLevel || 'Warm');
  const interestLevel: CallAiAnalysis['interestLevel'] =
    rawInt === 'Hot' || rawInt === 'Cold' || rawInt === 'Not Interested' ? rawInt : 'Warm';
  const rawScore = Number(parsed.agentScore ?? 70);
  const agentScore = Number.isFinite(rawScore)
    ? Math.max(0, Math.min(100, Math.round(rawScore)))
    : 70;

  const transcriptRows = Array.isArray(parsed.transcript)
    ? parsed.transcript
        .map((row) => {
          if (!row || typeof row !== 'object') return null;
          const obj = row as Record<string, unknown>;
          const text = String(obj.text || '').trim();
          if (!text) return null;
          return {
            speaker: String(obj.speaker || 'Speaker').trim() || 'Speaker',
            text,
            ...(obj.time ? { time: String(obj.time).trim() } : {}),
          };
        })
        .filter((x): x is { speaker: string; text: string; time?: string } => Boolean(x))
    : fallbackTranscript || [];

  return {
    summary: String(parsed.summary || 'Call analyzed successfully.').trim(),
    language: String(parsed.language || 'English / Regional').trim(),
    sentiment,
    interestLevel,
    agentScore,
    keyPoints: normalizeStringArray(parsed.keyPoints, 6),
    objections: normalizeStringArray(parsed.objections, 5),
    nextAction: String(parsed.nextAction || 'Follow up with prospect at scheduled time.').trim(),
    coachingTips: normalizeStringArray(parsed.coachingTips, 4),
    transcript: transcriptRows,
    provider,
    analyzedAt: new Date().toISOString(),
  };
}

export async function analyzeCallRecordingAudio(params: {
  audioBuffer: Buffer;
  fileNameOrUrl: string;
  upstreamMime?: string | null;
  agentName?: string;
  customerName?: string;
  callerNumber?: string;
  durationSeconds?: number;
}): Promise<CallAiAnalysis> {
  const { provider, geminiKey, groqKey } = getConfiguredAiProvider();
  if (!provider) {
    throw new Error(
      'AI provider key not configured. Add a free GEMINI_API_KEY (from aistudio.google.com) or GROQ_API_KEY in Render Environment Variables.'
    );
  }

  let audioBytes = params.audioBuffer;
  let mimeType = inferAudioMimeType(params.fileNameOrUrl, params.upstreamMime);
  const lowerRef = params.fileNameOrUrl.toLowerCase();

  if (lowerRef.includes('.amr') || lowerRef.includes('.awb') || hasAmrMagic(audioBytes)) {
    const { default: decodeAmr } = await import('@audio/decode-amr');
    const decoded = await decodeAmr(new Uint8Array(audioBytes));
    const samples = decoded.channelData?.[0];
    if (!samples || samples.length === 0) {
      throw new Error('Recording AMR audio appears empty or unreadable.');
    }
    audioBytes = encodeWavFromFloat32(samples, decoded.sampleRate || 8000);
    mimeType = 'audio/wav';
  }

  const prompt = `You are a QA & Sales Intelligence Analyst for ${BRAND.appName} (${INDUSTRY_UI.inquiryNoun} sales team).
Listen carefully to the COMPLETE call recording (could be in English, Hindi, Kannada, Telugu, Tamil, or mixed/code-switched Indian languages).
Context:
- Agent: ${params.agentName || 'Sales Executive'}
- Customer: ${params.customerName || 'Prospect'} (${params.callerNumber || 'Unknown'})
- Duration: ${params.durationSeconds || 0}s

Return ONLY valid JSON matching this exact schema:
{
  "summary": "Concise 2-3 sentence summary in clear English covering what was discussed and outcome",
  "language": "Detected language(s), e.g. English + Kannada",
  "sentiment": "positive | neutral | hesitant | negative",
  "interestLevel": "Hot | Warm | Cold | Not Interested",
  "agentScore": 0-100,
  "keyPoints": ["bullet 1", "bullet 2", "budget/plan/requirement mentioned"],
  "objections": ["customer concern or objection if any"],
  "nextAction": "Clear recommended next step for the sales rep",
  "coachingTips": ["specific actionable tip 1", "tip 2"],
  "transcript": [
    { "speaker": "Agent", "time": "00:00", "text": "exact dialogue or faithful English/bilingual translation" },
    { "speaker": "Customer", "time": "00:08", "text": "..." }
  ]
}`;

  if (provider === 'gemini') {
    let audioPart: Record<string, unknown>;
    if (audioBytes.length <= 14 * 1024 * 1024) {
      audioPart = {
        inline_data: {
          mime_type: mimeType,
          data: audioBytes.toString('base64'),
        },
      };
    } else {
      // Gemini Files API upload for large audio files (>14MB)
      const initRes = await fetch(
        `https://generativelanguage.googleapis.com/upload/v1beta/files?key=${encodeURIComponent(geminiKey)}`,
        {
          method: 'POST',
          headers: {
            'X-Goog-Upload-Protocol': 'resumable',
            'X-Goog-Upload-Command': 'start',
            'X-Goog-Upload-Header-Content-Length': String(audioBytes.length),
            'X-Goog-Upload-Header-Content-Type': mimeType,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ file: { display_name: `call-${Date.now()}` } }),
        }
      );
      const uploadUrl = initRes.headers.get('x-goog-upload-url');
      if (!initRes.ok || !uploadUrl) {
        throw new Error('Failed to initialize Gemini audio upload.');
      }
      const finRes = await fetch(uploadUrl, {
        method: 'POST',
        headers: {
          'Content-Length': String(audioBytes.length),
          'X-Goog-Upload-Offset': '0',
          'X-Goog-Upload-Command': 'upload, finalize',
        },
        body: new Uint8Array(audioBytes),
      });
      const finJson = (await finRes.json()) as { file?: { uri?: string } };
      if (!finRes.ok || !finJson?.file?.uri) {
        throw new Error('Failed to finalize Gemini audio upload.');
      }
      audioPart = {
        file_data: {
          mime_type: mimeType,
          file_uri: finJson.file.uri,
        },
      };
    }

    const rawText = await callGeminiGenerateContent(geminiKey, {
      contents: [{ parts: [audioPart, { text: prompt }] }],
      generationConfig: {
        temperature: 0.2,
        responseMimeType: 'application/json',
      },
    });
    return normalizeCallAnalysis(extractJsonObject(rawText), 'gemini');
  }

  // Groq Free Tier fallback: Whisper transcription -> Llama 3.3 70B structured analysis
  const ext = mimeType === 'audio/wav' ? 'wav' : mimeType === 'audio/mpeg' ? 'mp3' : 'm4a';
  const form = new FormData();
  form.append('file', new Blob([new Uint8Array(audioBytes)], { type: mimeType }), `recording.${ext}`);
  form.append('model', 'whisper-large-v3-turbo');
  form.append('response_format', 'verbose_json');

  const sttRes = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${groqKey}` },
    body: form,
  });
  const sttJson = (await sttRes.json()) as {
    text?: string;
    language?: string;
    segments?: { start?: number; text?: string }[];
    error?: { message?: string };
  };
  if (!sttRes.ok) {
    throw new Error(sttJson?.error?.message || `Groq Whisper failed (${sttRes.status})`);
  }

  const transcriptLines = (sttJson.segments || []).map((seg) => {
    const sec = Math.max(0, Math.round(Number(seg.start ?? 0)));
    const mm = String(Math.floor(sec / 60)).padStart(2, '0');
    const ss = String(sec % 60).padStart(2, '0');
    return {
      speaker: 'Speaker',
      time: `${mm}:${ss}`,
      text: String(seg.text || '').trim(),
    };
  });
  const fullText =
    transcriptLines.map((l) => `[${l.time}] ${l.text}`).join('\n') || sttJson.text || '';

  const chatRes = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${groqKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: 'llama-3.3-70b-versatile',
      temperature: 0.2,
      response_format: { type: 'json_object' },
      messages: [
        {
          role: 'user',
          content: `${prompt}\n\nDetected language: ${sttJson.language || 'unknown'}\nRaw Transcript:\n${fullText}`,
        },
      ],
    }),
  });
  const chatJson = (await chatRes.json()) as {
    choices?: { message?: { content?: string } }[];
    error?: { message?: string };
  };
  if (!chatRes.ok) {
    throw new Error(chatJson?.error?.message || `Groq analysis failed (${chatRes.status})`);
  }
  const rawContent = chatJson?.choices?.[0]?.message?.content || '';
  return normalizeCallAnalysis(extractJsonObject(rawContent), 'groq', transcriptLines);
}

export interface ReportAgentSnapshot {
  name: string;
  role: string;
  totalCalls: number;
  connectedCalls: number;
  targetCalls: number;
  targetPct: number;
  connectRatePct: number;
  talkSeconds: number;
  interestedCount: number;
  visitsOrDemosCount: number;
  paidCount: number;
}

export interface ExecutiveReportInput {
  id: string;
  reportDateIst: string;
  periodLabel: string;
  metrics: AiDailyReport['metrics'];
  agentSnapshots: ReportAgentSnapshot[];
  overdueFollowUpsCount: number;
  upcomingVisitsCount: number;
  unassignedHotLeadsCount: number;
  recentCallAnalyses: {
    agentName: string;
    customerName: string;
    interestLevel: string;
    summary: string;
    nextAction: string;
  }[];
  fieldTravelSummary?: { name: string; distanceKm: number; pings: number; gpsStatus?: string }[];
  useLlm?: boolean;
}

function buildDeterministicLocalReport(input: ExecutiveReportInput): AiDailyReport {
  const m = input.metrics;
  const sortedByConn = [...input.agentSnapshots].sort((a, b) => b.connectedCalls - a.connectedCalls);
  const topRep = sortedByConn[0];
  const lowReps = input.agentSnapshots.filter(
    (a) => a.targetCalls > 0 && a.targetPct < 50
  );

  const highlights: string[] = [
    `${m.connectedCalls} connected out of ${m.totalCalls} dialed (${m.connectRatePct}% connect rate, ${formatDuration(m.totalTalkSeconds)} total talk time).`,
    `${m.hotLeadsCount} Hot/Interested leads, ${m.visitsOrDemosCount} ${INDUSTRY_UI.visitPluralLower}, and ${m.closedWonCount} closed/paid deals in ${input.periodLabel}.`,
  ];
  if (topRep && topRep.connectedCalls > 0) {
    highlights.push(
      `Top caller: ${topRep.name} with ${topRep.connectedCalls}/${topRep.targetCalls || '-'} connected (${topRep.targetPct}% target, ${formatDuration(topRep.talkSeconds)} talk time).`
    );
  }
  if (input.fieldTravelSummary && input.fieldTravelSummary.length > 0) {
    const activeTravelers = input.fieldTravelSummary.filter((f) => f.pings > 0);
    if (activeTravelers.length > 0) {
      highlights.push(
        `Field travel logged: ${activeTravelers.map((f) => `${f.name} (${f.distanceKm.toFixed(1)} km)`).join(', ')}.`
      );
    }
  }

  const risksAndGaps: string[] = [];
  if (lowReps.length > 0) {
    risksAndGaps.push(
      `Below 50% daily connect target: ${lowReps.map((r) => `${r.name} (${r.connectedCalls}/${r.targetCalls})`).join(', ')}.`
    );
  }
  if (input.overdueFollowUpsCount > 0) {
    risksAndGaps.push(`${input.overdueFollowUpsCount} follow-ups are overdue and need priority callbacks.`);
  }
  if (m.lateCheckInsCount > 0) {
    risksAndGaps.push(`${m.lateCheckInsCount} late attendance check-in(s) recorded.`);
  }
  const gpsAlerts = (input.fieldTravelSummary || []).filter(
    (f) => f.gpsStatus && f.gpsStatus !== 'ok' && f.gpsStatus !== 'unknown'
  );
  if (gpsAlerts.length > 0) {
    risksAndGaps.push(
      `Field GPS alerts: ${gpsAlerts.map((g) => `${g.name} (${g.gpsStatus})`).join(', ')}.`
    );
  }
  if (risksAndGaps.length === 0) {
    risksAndGaps.push('No major overdue follow-ups or GPS alerts detected in this window.');
  }

  const actionPlan: string[] = [
    input.overdueFollowUpsCount > 0
      ? `Clear the ${input.overdueFollowUpsCount} overdue follow-up callbacks first before dialing fresh lists.`
      : 'Maintain first-hour outreach on Fresh & Hot leads to keep connect rate strong.',
    input.upcomingVisitsCount > 0
      ? `Confirm today's ${input.upcomingVisitsCount} scheduled ${INDUSTRY_UI.visitPluralLower} 1 hour prior.`
      : `Book new ${INDUSTRY_UI.visitPluralLower} from warm interested prospects.`,
  ];

  const coachingFocus = input.recentCallAnalyses.length
    ? input.recentCallAnalyses.slice(0, 3).map(
        (c) => `${c.agentName} (${c.customerName} · ${c.interestLevel}): ${c.nextAction}`
      )
    : ['Review top connected recordings for pitch pacing, discovery questions, and clear next-step closing.'];

  const whatsappDigest = [
    `📊 *${BRAND.appName} Morning Brief (${input.periodLabel})*`,
    `• Calls: ${m.connectedCalls} connected / ${m.totalCalls} dialed (${m.connectRatePct}%)`,
    `• Talk Time: ${formatDuration(m.totalTalkSeconds)} | ${INDUSTRY_UI.visitPlural}: ${m.visitsOrDemosCount} | Paid: ${m.closedWonCount}`,
    topRep ? `• Top Performer: ${topRep.name} (${topRep.connectedCalls} connected)` : '',
    input.overdueFollowUpsCount > 0
      ? `• Action Needed: ${input.overdueFollowUpsCount} overdue follow-ups`
      : '',
  ]
    .filter(Boolean)
    .join('\n');

  return {
    id: input.id,
    reportDateIst: input.reportDateIst,
    periodLabel: input.periodLabel,
    headline: `${m.connectedCalls} Connected Calls (${m.connectRatePct}%) · ${m.visitsOrDemosCount} ${INDUSTRY_UI.visitPlural} · ${m.closedWonCount} Closed`,
    executiveSummary: `${BRAND.appName} recorded ${m.totalCalls} total calls (${m.connectedCalls} connected, ${formatDuration(m.totalTalkSeconds)} talk time) across ${m.activeStaffCount} staff during ${input.periodLabel}. ${highlights[2] || ''} ${risksAndGaps[0] || ''}`.trim(),
    highlights,
    risksAndGaps,
    actionPlan,
    coachingFocus,
    whatsappDigest,
    metrics: m,
    provider: 'local',
    generatedAt: new Date().toISOString(),
  };
}

export async function generateExecutiveReportAi(
  input: ExecutiveReportInput
): Promise<AiDailyReport> {
  const localFallback = buildDeterministicLocalReport(input);
  const { provider, geminiKey, groqKey } = getConfiguredAiProvider();
  if (!provider || input.useLlm === false) {
    return localFallback;
  }

  const prompt = `You are the AI Executive Operations Agent for ${BRAND.appName} (${INDUSTRY_UI.inquiryNoun} sales & field team).
Generate a crisp, actionable Morning Management Briefing based ONLY on the exact numbers below (never invent names or numbers).

Data Snapshot (${input.periodLabel}, Date IST: ${input.reportDateIst}):
Metrics: ${JSON.stringify(input.metrics)}
Staff Breakdown: ${JSON.stringify(input.agentSnapshots)}
Overdue Follow-ups: ${input.overdueFollowUpsCount}
Upcoming ${INDUSTRY_UI.visitPlural}: ${input.upcomingVisitsCount}
Field Travel & GPS: ${JSON.stringify(input.fieldTravelSummary || [])}
Recent Analyzed Call Insights: ${JSON.stringify(input.recentCallAnalyses)}

Return ONLY valid JSON:
{
  "headline": "Short 1-line headline with key KPIs",
  "executiveSummary": "2-4 sentence executive briefing for the founder/manager",
  "highlights": ["3-4 data-backed highlights"],
  "risksAndGaps": ["2-4 bottlenecks, missed targets, late logins, or GPS/overdue gaps"],
  "actionPlan": ["2-4 concrete priorities for today"],
  "coachingFocus": ["1-3 staff coaching suggestions"],
  "whatsappDigest": "Clean concise WhatsApp-ready formatted summary with bullet points"
}`;

  try {
    let rawJsonText = '';
    if (provider === 'gemini') {
      rawJsonText = await callGeminiGenerateContent(geminiKey, {
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: {
          temperature: 0.25,
          responseMimeType: 'application/json',
        },
      });
    } else {
      const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${groqKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: 'llama-3.3-70b-versatile',
          temperature: 0.25,
          response_format: { type: 'json_object' },
          messages: [{ role: 'user', content: prompt }],
        }),
      });
      const data = (await res.json()) as {
        choices?: { message?: { content?: string } }[];
      };
      if (!res.ok) throw new Error(`Groq error ${res.status}`);
      rawJsonText = data?.choices?.[0]?.message?.content || '';
    }

    const parsed = extractJsonObject(rawJsonText);
    return {
      ...localFallback,
      headline: String(parsed.headline || localFallback.headline).trim(),
      executiveSummary: String(parsed.executiveSummary || localFallback.executiveSummary).trim(),
      highlights: normalizeStringArray(parsed.highlights, 5).length
        ? normalizeStringArray(parsed.highlights, 5)
        : localFallback.highlights,
      risksAndGaps: normalizeStringArray(parsed.risksAndGaps, 5).length
        ? normalizeStringArray(parsed.risksAndGaps, 5)
        : localFallback.risksAndGaps,
      actionPlan: normalizeStringArray(parsed.actionPlan, 5).length
        ? normalizeStringArray(parsed.actionPlan, 5)
        : localFallback.actionPlan,
      coachingFocus: normalizeStringArray(parsed.coachingFocus, 4).length
        ? normalizeStringArray(parsed.coachingFocus, 4)
        : localFallback.coachingFocus,
      whatsappDigest: String(parsed.whatsappDigest || localFallback.whatsappDigest).trim(),
      provider,
      generatedAt: new Date().toISOString(),
    };
  } catch {
    return localFallback;
  }
}

export function buildReportInputFromCrmData(params: {
  id: string;
  reportDateIst: string;
  periodLabel: string;
  users: CRMUser[];
  calls: CallLog[];
  leads: Lead[];
  visits: SiteVisit[];
  overdueFollowUpsCount: number;
  lateCheckInsCount: number;
  fieldTravelSummary?: { name: string; distanceKm: number; pings: number; gpsStatus?: string }[];
  agentSnapshots: ReportAgentSnapshot[];
}): ExecutiveReportInput {
  const connected = params.calls.filter(
    (c) => c.callType !== 'missed' && (c.durationSeconds || 0) > 0 && c.disposition !== 'rnr' && c.disposition !== 'busy'
  );
  const totalTalkSeconds = params.calls.reduce((s, c) => s + (c.durationSeconds || 0), 0);
  const recentCallAnalyses = params.calls
    .filter((c) => Boolean(c.aiAnalysis))
    .slice(0, 6)
    .map((c) => ({
      agentName: c.agentName,
      customerName: c.callerName || c.callerNumber,
      interestLevel: c.aiAnalysis!.interestLevel,
      summary: c.aiAnalysis!.summary,
      nextAction: c.aiAnalysis!.nextAction,
    }));

  return {
    id: params.id,
    reportDateIst: params.reportDateIst,
    periodLabel: params.periodLabel,
    metrics: {
      totalCalls: params.calls.length,
      connectedCalls: connected.length,
      connectRatePct:
        params.calls.length > 0 ? Math.round((connected.length / params.calls.length) * 100) : 0,
      totalTalkSeconds,
      hotLeadsCount: params.leads.filter((l) => l.disposition === 'interested_hot').length,
      visitsOrDemosCount: params.visits.filter((v) => v.status !== 'cancelled').length,
      closedWonCount: params.leads.filter((l) => l.disposition === 'closed_won').length,
      activeStaffCount: params.users.filter((u) => u.role !== 'admin' && u.isActive).length,
      lateCheckInsCount: params.lateCheckInsCount,
      analyzedRecordingsCount: params.calls.filter((c) => Boolean(c.aiAnalysis)).length,
    },
    agentSnapshots: params.agentSnapshots,
    overdueFollowUpsCount: params.overdueFollowUpsCount,
    upcomingVisitsCount: params.visits.filter(
      (v) => v.status === 'scheduled' || v.status === 'rescheduled'
    ).length,
    unassignedHotLeadsCount: 0,
    recentCallAnalyses,
    fieldTravelSummary: params.fieldTravelSummary,
  };
}
