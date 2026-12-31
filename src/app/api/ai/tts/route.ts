import { NextResponse } from 'next/server';
import { MsEdgeTTS, OUTPUT_FORMAT } from 'msedge-tts';
import { requireAuth } from '@/lib/auth';
import { isSuperAdminUser } from '@/lib/permissions';

export const dynamic = 'force-dynamic';

type VoiceGender = 'male' | 'female';

function detectLangForText(text: string): 'kn' | 'hi' | 'ta' | 'te' | 'ml' | 'en' {
  if (/[\u0C80-\u0CFF]/.test(text)) return 'kn';
  if (/[\u0900-\u097F]/.test(text)) return 'hi';
  if (/[\u0B80-\u0BFF]/.test(text)) return 'ta';
  if (/[\u0C00-\u0C7F]/.test(text)) return 'te';
  if (/[\u0D00-\u0D7F]/.test(text)) return 'ml';
  return 'en';
}

function detectEdgeVoiceForText(text: string, gender: VoiceGender): string {
  const isFemale = gender === 'female';
  const lang = detectLangForText(text);
  if (lang === 'kn') return isFemale ? 'kn-IN-SapnaNeural' : 'kn-IN-GaganNeural';
  if (lang === 'hi') return isFemale ? 'hi-IN-SwaraNeural' : 'hi-IN-MadhurNeural';
  if (lang === 'ta') return isFemale ? 'ta-IN-PallaviNeural' : 'ta-IN-ValluvarNeural';
  if (lang === 'te') return isFemale ? 'te-IN-ShrutiNeural' : 'te-IN-MohanNeural';
  if (lang === 'ml') return isFemale ? 'ml-IN-SobhanaNeural' : 'ml-IN-MidhunNeural';
  return isFemale ? 'en-IN-NeerjaNeural' : 'en-IN-PrabhatNeural';
}

function clampRatePercent(rate?: number): string {
  const r = typeof rate === 'number' && Number.isFinite(rate) ? Math.min(1.5, Math.max(0.7, rate)) : 1;
  const pct = Math.round((r - 1) * 100);
  return pct >= 0 ? `+${pct}%` : `${pct}%`;
}

function clampPitchHz(pitch?: number): string {
  const p = typeof pitch === 'number' && Number.isFinite(pitch) ? Math.min(1.3, Math.max(0.7, pitch)) : 1;
  const hz = Math.round((p - 1) * 20);
  return hz >= 0 ? `+${hz}Hz` : `${hz}Hz`;
}

async function synthesizeEdgeMp3(
  text: string,
  gender: VoiceGender,
  rate?: number,
  pitch?: number
): Promise<Buffer> {
  const voice = detectEdgeVoiceForText(text, gender);
  const tts = new MsEdgeTTS();
  let timeoutId: ReturnType<typeof setTimeout> | null = null;
  try {
    await tts.setMetadata(voice, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3);
    const { audioStream } = tts.toStream(text, {
      rate: clampRatePercent(rate),
      pitch: clampPitchHz(pitch),
    });

    return await new Promise<Buffer>((resolve, reject) => {
      const chunks: Buffer[] = [];
      timeoutId = setTimeout(() => {
        reject(new Error('Edge TTS timed out'));
      }, 7000);

      audioStream.on('data', (chunk: Buffer | Uint8Array) => {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      });
      audioStream.on('end', () => {
        if (timeoutId) clearTimeout(timeoutId);
        resolve(Buffer.concat(chunks));
      });
      audioStream.on('close', () => {
        if (timeoutId) clearTimeout(timeoutId);
        resolve(Buffer.concat(chunks));
      });
      audioStream.on('error', (err: Error) => {
        if (timeoutId) clearTimeout(timeoutId);
        reject(err);
      });
    });
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
    try {
      tts.close();
    } catch {
      // ignore close errors
    }
  }
}

async function synthesizeGeminiAudio(text: string, gender: VoiceGender): Promise<{ buf: Buffer; mime: string } | null> {
  const geminiKey = (process.env.GEMINI_API_KEY || process.env.GOOGLE_AI_API_KEY || '').trim();
  if (!geminiKey) return null;

  const voiceName = gender === 'female' ? 'Kore' : 'Puck';
  for (const model of ['gemini-3.8-flash-lite-tts', 'gemini-3.8-flash-tts']) {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(geminiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text }] }],
          generationConfig: {
            responseModalities: ['AUDIO'],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: { voiceName },
              },
            },
          },
        }),
      }
    );
    if (!res.ok) continue;
    const data = (await res.json()) as {
      candidates?: { content?: { parts?: { inlineData?: { data?: string; mimeType?: string } }[] } }[];
    };
    const inline = data?.candidates?.[0]?.content?.parts?.[0]?.inlineData;
    if (!inline?.data) continue;
    const buf = Buffer.from(inline.data, 'base64');
    if (buf.length > 0) return { buf, mime: inline.mimeType || 'audio/wav' };
  }
  return null;
}

function splitTextForChunks(text: string, maxLen = 175): string[] {
  const words = text.trim().split(/\s+/);
  const chunks: string[] = [];
  let cur = '';
  for (const w of words) {
    if ((cur ? `${cur} ${w}` : w).length <= maxLen) {
      cur = cur ? `${cur} ${w}` : w;
    } else {
      if (cur) chunks.push(cur);
      cur = w.slice(0, maxLen);
    }
  }
  if (cur) chunks.push(cur);
  return chunks;
}

async function synthesizeGoogleTranslateMp3(text: string): Promise<Buffer> {
  const lang = detectLangForText(text);
  const tl = lang === 'en' ? 'en-IN' : lang;
  const pieces = splitTextForChunks(text, 175);
  const buffers: Buffer[] = [];
  for (const piece of pieces) {
    const url = `https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob&tl=${encodeURIComponent(tl)}&q=${encodeURIComponent(piece)}`;
    const res = await fetch(url, {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        Referer: 'https://translate.google.com/',
      },
    });
    if (!res.ok) {
      throw new Error(`Google TTS HTTP ${res.status}`);
    }
    const arr = await res.arrayBuffer();
    if (arr.byteLength > 0) buffers.push(Buffer.from(arr));
  }
  return Buffer.concat(buffers);
}

async function generateSpeechAudioResponse(params: {
  text: string;
  voiceId?: string;
  gender: VoiceGender;
  rate?: number;
  pitch?: number;
}) {
  const cleanText = params.text.trim().slice(0, 1200);
  const errors: string[] = [];

  // 1. Optional paid ElevenLabs cloned voice if configured in Render
  const apiKey = (process.env.ELEVENLABS_API_KEY || '').trim();
  const voiceId = (params.voiceId || process.env.ELEVENLABS_VOICE_ID || '').trim();
  if (apiKey && voiceId) {
    try {
      const res = await fetch(
        `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}`,
        {
          method: 'POST',
          headers: {
            'xi-api-key': apiKey,
            'Content-Type': 'application/json',
            Accept: 'audio/mpeg',
          },
          body: JSON.stringify({
            text: cleanText,
            model_id: 'eleven_multilingual_v2',
            voice_settings: { stability: 0.5, similarity_boost: 0.8 },
          }),
        }
      );
      if (res.ok) {
        const audioBytes = await res.arrayBuffer();
        return new NextResponse(audioBytes, {
          status: 200,
          headers: {
            'Content-Type': 'audio/mpeg',
            'Content-Length': String(audioBytes.byteLength),
            'Cache-Control': 'no-store',
          },
        });
      }
      errors.push(`ElevenLabs HTTP ${res.status}`);
    } catch (e) {
      errors.push(`ElevenLabs: ${e instanceof Error ? e.message : 'failed'}`);
    }
  }

  // 2. Microsoft Edge Neural MP3 TTS (₹0)
  try {
    const mp3Buffer = await synthesizeEdgeMp3(cleanText, params.gender, params.rate, params.pitch);
    if (mp3Buffer.length > 0) {
      return new NextResponse(new Uint8Array(mp3Buffer), {
        status: 200,
        headers: {
          'Content-Type': 'audio/mpeg',
          'Content-Length': String(mp3Buffer.length),
          'Cache-Control': 'no-store',
        },
      });
    }
    errors.push('Edge TTS returned empty buffer');
  } catch (e) {
    errors.push(`Edge TTS: ${e instanceof Error ? e.message : 'failed'}`);
  }

  // 3. Google Translate MP3 TTS fallback (₹0, works cleanly when datacenter IP blocks Edge WS)
  try {
    const gMp3 = await synthesizeGoogleTranslateMp3(cleanText);
    if (gMp3.length > 0) {
      return new NextResponse(new Uint8Array(gMp3), {
        status: 200,
        headers: {
          'Content-Type': 'audio/mpeg',
          'Content-Length': String(gMp3.length),
          'Cache-Control': 'no-store',
        },
      });
    }
    errors.push('Google TTS returned empty buffer');
  } catch (e) {
    errors.push(`Google TTS: ${e instanceof Error ? e.message : 'failed'}`);
  }

  // 4. Gemini TTS (when GEMINI_API_KEY is configured in Render)
  try {
    const gem = await synthesizeGeminiAudio(cleanText, params.gender);
    if (gem) {
      return new NextResponse(new Uint8Array(gem.buf), {
        status: 200,
        headers: {
          'Content-Type': gem.mime,
          'Content-Length': String(gem.buf.length),
          'Cache-Control': 'no-store',
        },
      });
    }
  } catch (e) {
    errors.push(`Gemini TTS: ${e instanceof Error ? e.message : 'failed'}`);
  }

  return NextResponse.json(
    {
      success: false,
      fallbackBrowserTts: true,
      reason: errors.join(' | ') || 'Server audio TTS unavailable',
    },
    { status: 502 }
  );
}

export async function GET(request: Request) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;
  if (!isSuperAdminUser(auth.user)) {
    return NextResponse.json({ success: false, error: 'Forbidden' }, { status: 403 });
  }

  const url = new URL(request.url);
  const text = (url.searchParams.get('text') || '').trim();
  if (!text) {
    const customTtsEnabled = Boolean(
      (process.env.ELEVENLABS_API_KEY || '').trim() &&
        (process.env.ELEVENLABS_VOICE_ID || '').trim()
    );
    return NextResponse.json({ success: true, serverAudioTts: true, customTtsEnabled });
  }

  const gender: VoiceGender = url.searchParams.get('gender') === 'female' ? 'female' : 'male';
  const rate = Number(url.searchParams.get('rate') || '1') || 1;
  const pitch = Number(url.searchParams.get('pitch') || '1') || 1;
  return generateSpeechAudioResponse({ text, gender, rate, pitch });
}

export async function POST(request: Request) {
  try {
    const auth = await requireAuth(request);
    if (auth.error) return auth.error;
    if (!isSuperAdminUser(auth.user)) {
      return NextResponse.json({ success: false, error: 'Forbidden' }, { status: 403 });
    }

    const body = (await request.json().catch(() => ({}))) as {
      text?: string;
      voiceId?: string;
      gender?: string;
      rate?: number;
      pitch?: number;
    };
    const text = String(body.text || '').trim();
    if (!text) {
      return NextResponse.json({ success: false, error: 'Text is required.' }, { status: 400 });
    }
    const gender: VoiceGender = body.gender === 'female' ? 'female' : 'male';
    return generateSpeechAudioResponse({
      text,
      voiceId: body.voiceId,
      gender,
      rate: body.rate,
      pitch: body.pitch,
    });
  } catch (err) {
    return NextResponse.json(
      {
        success: false,
        fallbackBrowserTts: true,
        reason: err instanceof Error ? err.message : 'TTS failed',
      },
      { status: 500 }
    );
  }
}
