import { NextResponse } from 'next/server';
import { MsEdgeTTS, OUTPUT_FORMAT } from 'msedge-tts';
import { requireAuth } from '@/lib/auth';
import { isSuperAdminUser } from '@/lib/permissions';

export const dynamic = 'force-dynamic';

type VoiceGender = 'male' | 'female';

function detectVoiceForText(text: string, gender: VoiceGender): string {
  const isFemale = gender === 'female';
  if (/[\u0C80-\u0CFF]/.test(text)) return isFemale ? 'kn-IN-SapnaNeural' : 'kn-IN-GaganNeural';
  if (/[\u0900-\u097F]/.test(text)) return isFemale ? 'hi-IN-SwaraNeural' : 'hi-IN-MadhurNeural';
  if (/[\u0B80-\u0BFF]/.test(text)) return isFemale ? 'ta-IN-PallaviNeural' : 'ta-IN-ValluvarNeural';
  if (/[\u0C00-\u0C7F]/.test(text)) return isFemale ? 'te-IN-ShrutiNeural' : 'te-IN-MohanNeural';
  if (/[\u0D00-\u0D7F]/.test(text)) return isFemale ? 'ml-IN-SobhanaNeural' : 'ml-IN-MidhunNeural';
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
  const voice = detectVoiceForText(text, gender);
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
        reject(new Error('TTS generation timed out'));
      }, 9000);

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

export async function GET(request: Request) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;
  if (!isSuperAdminUser(auth.user)) {
    return NextResponse.json({ success: false, error: 'Forbidden' }, { status: 403 });
  }
  const customTtsEnabled = Boolean(
    (process.env.ELEVENLABS_API_KEY || '').trim() &&
      (process.env.ELEVENLABS_VOICE_ID || '').trim()
  );
  return NextResponse.json({ success: true, serverAudioTts: true, customTtsEnabled });
}

/**
 * Generates real MP3 speech audio (`audio/mpeg`) for Super Admin SK Voice AI.
 * 1. Optional paid ElevenLabs cloned voice if configured in env.
 * 2. Built-in ₹0 Indian Neural MP3 speech via msedge-tts (works in Android WebView, Safari, Chrome).
 */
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
    const text = String(body.text || '').trim().slice(0, 1500);
    if (!text) {
      return NextResponse.json({ success: false, error: 'Text is required.' }, { status: 400 });
    }

    const gender: VoiceGender = body.gender === 'female' ? 'female' : 'male';
    const apiKey = (process.env.ELEVENLABS_API_KEY || '').trim();
    const voiceId = (body.voiceId || process.env.ELEVENLABS_VOICE_ID || '').trim();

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
              text,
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
              'Cache-Control': 'no-store',
            },
          });
        }
      } catch {
        // Fall through to free neural Edge MP3 TTS
      }
    }

    const mp3Buffer = await synthesizeEdgeMp3(text, gender, body.rate, body.pitch);
    if (mp3Buffer.length > 0) {
      return new NextResponse(new Uint8Array(mp3Buffer), {
        status: 200,
        headers: {
          'Content-Type': 'audio/mpeg',
          'Cache-Control': 'no-store',
        },
      });
    }

    return NextResponse.json({ success: false, fallbackBrowserTts: true });
  } catch {
    return NextResponse.json({ success: false, fallbackBrowserTts: true });
  }
}
