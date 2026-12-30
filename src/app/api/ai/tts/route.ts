import { NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth';
import { isSuperAdminUser } from '@/lib/permissions';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;
  if (!isSuperAdminUser(auth.user)) {
    return NextResponse.json({ success: false, error: 'Forbidden' }, { status: 403 });
  }
  const enabled = Boolean(
    (process.env.ELEVENLABS_API_KEY || '').trim() &&
      (process.env.ELEVENLABS_VOICE_ID || '').trim()
  );
  return NextResponse.json({ success: true, customTtsEnabled: enabled });
}

/**
 * Optional neural/cloned voice synthesis via ElevenLabs when ELEVENLABS_API_KEY + ELEVENLABS_VOICE_ID
 * are configured in Render. Returns `{ fallbackBrowserTts: true }` at ₹0 when not configured.
 */
export async function POST(request: Request) {
  try {
    const auth = await requireAuth(request);
    if (auth.error) return auth.error;
    if (!isSuperAdminUser(auth.user)) {
      return NextResponse.json({ success: false, error: 'Forbidden' }, { status: 403 });
    }

    const body = (await request.json().catch(() => ({}))) as { text?: string; voiceId?: string };
    const text = String(body.text || '').trim().slice(0, 1500);
    if (!text) {
      return NextResponse.json({ success: false, error: 'Text is required.' }, { status: 400 });
    }

    const apiKey = (process.env.ELEVENLABS_API_KEY || '').trim();
    const voiceId = (body.voiceId || process.env.ELEVENLABS_VOICE_ID || '').trim();
    if (!apiKey || !voiceId) {
      return NextResponse.json({ success: false, fallbackBrowserTts: true });
    }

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
    if (!res.ok) {
      return NextResponse.json({ success: false, fallbackBrowserTts: true });
    }

    const audioBytes = await res.arrayBuffer();
    return new NextResponse(audioBytes, {
      status: 200,
      headers: {
        'Content-Type': 'audio/mpeg',
        'Cache-Control': 'no-store',
      },
    });
  } catch {
    return NextResponse.json({ success: false, fallbackBrowserTts: true });
  }
}
