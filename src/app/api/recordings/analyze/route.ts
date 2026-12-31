import { NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth';
import { analyzeCallRecordingAudio, getConfiguredAiProvider } from '@/lib/aiClient';
import { extractB2KeyFromUrl, getPresignedDownloadUrl, isB2Configured } from '@/lib/b2';
import { ensureDbReady, getSql, hasDatabaseConfigured, mapCallRow, mapUserRow, touchDataSyncVersion } from '@/lib/db';
import { auditAnalyzedCallForAgent } from '@/lib/teamCoach';
import { getScopedUsersForActor, hasManagerPermission, isSuperAdminUser, matchesScopedUser } from '@/lib/permissions';
import type { CallAiAnalysis } from '@/types/crm';

export const dynamic = 'force-dynamic';
const MAX_AUDIO_BYTES = 20 * 1024 * 1024;

export async function POST(request: Request) {
  try {
    const auth = await requireAuth(request);
    if (auth.error) return auth.error;
    if (!isSuperAdminUser(auth.user)) {
      return NextResponse.json(
        { success: false, error: 'AI Call Analysis is restricted to Super Admin only.' },
        { status: 403 }
      );
    }

    const body = (await request.json().catch(() => ({}))) as {
      callId?: string;
      force?: boolean;
    };
    const callId = String(body.callId || '').trim();
    const force = Boolean(body.force);

    if (!callId) {
      return NextResponse.json({ success: false, error: 'callId is required.' }, { status: 400 });
    }
    if (!hasDatabaseConfigured()) {
      return NextResponse.json(
        { success: false, error: 'Database is required for recording analysis.' },
        { status: 400 }
      );
    }

    await ensureDbReady();
    const sql = getSql();
    const [callRows, userRows] = await Promise.all([
      sql`SELECT * FROM crm_calls WHERE id = ${callId} LIMIT 1`,
      sql`SELECT * FROM crm_users WHERE is_active = TRUE`,
    ]);

    const rawCall = callRows[0] as Record<string, unknown> | undefined;
    if (!rawCall) {
      return NextResponse.json({ success: false, error: 'Call record not found.' }, { status: 404 });
    }

    const call = mapCallRow(rawCall);
    const allUsers = (userRows as Record<string, unknown>[]).map(mapUserRow);
    const actorIsSuper = isSuperAdminUser(auth.user);
    const targetOwner = allUsers.find(
      (u) =>
        u.id === call.agentId ||
        u.name.trim().toLowerCase() === (call.agentName || '').trim().toLowerCase()
    );
    if (targetOwner && isSuperAdminUser(targetOwner) && !actorIsSuper) {
      return NextResponse.json({ success: false, error: 'Forbidden' }, { status: 403 });
    }

    if (auth.user.role !== 'admin') {
      const scoped =
        auth.user.role === 'manager' && hasManagerPermission(auth.user, 'viewTeamCalls')
          ? getScopedUsersForActor(auth.user, allUsers, 'viewTeamCalls')
          : [auth.user];
      if (!matchesScopedUser(scoped, call.agentId, call.agentName)) {
        return NextResponse.json(
          { success: false, error: 'You do not have permission to analyze this call.' },
          { status: 403 }
        );
      }
    }

    if (!force && call.aiAnalysis) {
      return NextResponse.json({
        success: true,
        cached: true,
        analysis: call.aiAnalysis as CallAiAnalysis,
      });
    }

    const { provider } = getConfiguredAiProvider();
    if (!provider) {
      return NextResponse.json(
        {
          success: false,
          needsApiKey: true,
          error:
            'Add a free GEMINI_API_KEY (from aistudio.google.com) or GROQ_API_KEY in Render Environment Variables to enable AI Call Recording Analysis.',
        },
        { status: 503 }
      );
    }

    if (!call.recordingUrl) {
      return NextResponse.json(
        { success: false, error: 'No audio recording URL attached to this call.' },
        { status: 400 }
      );
    }

    let downloadUrl = call.recordingUrl;
    const b2Key = extractB2KeyFromUrl(call.recordingUrl);
    if (b2Key) {
      if (!isB2Configured()) {
        return NextResponse.json(
          { success: false, error: 'Backblaze B2 storage is not configured.' },
          { status: 500 }
        );
      }
      downloadUrl = await getPresignedDownloadUrl(b2Key, { expiresIn: 900, fresh: true });
    }

    const audioRes = await fetch(downloadUrl, { cache: 'no-store' });
    if (!audioRes.ok) {
      return NextResponse.json(
        { success: false, error: `Could not download recording audio (${audioRes.status}).` },
        { status: 502 }
      );
    }

    const arrayBuf = await audioRes.arrayBuffer();
    if (arrayBuf.byteLength <= 0) {
      return NextResponse.json(
        { success: false, error: 'Recording audio file is empty (0 bytes).' },
        { status: 400 }
      );
    }
    if (arrayBuf.byteLength > MAX_AUDIO_BYTES) {
      return NextResponse.json(
        { success: false, error: 'Recording exceeds 20 MB analysis limit.' },
        { status: 400 }
      );
    }

    const analysis = await analyzeCallRecordingAudio({
      audioBuffer: Buffer.from(arrayBuf),
      fileNameOrUrl: b2Key || call.recordingUrl,
      upstreamMime: audioRes.headers.get('content-type'),
      agentName: call.agentName,
      customerName: call.callerName,
      callerNumber: call.callerNumber,
      durationSeconds: call.durationSeconds,
    });

    await sql`
      UPDATE crm_calls
      SET ai_analysis = ${JSON.stringify(analysis)}::jsonb,
          ai_analyzed_at = NOW()
      WHERE id = ${call.id}
    `;
    await auditAnalyzedCallForAgent(sql, call, analysis).catch(() => {});
    await touchDataSyncVersion(sql, 'calls');

    return NextResponse.json({
      success: true,
      cached: false,
      analysis,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Call analysis failed';
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}
