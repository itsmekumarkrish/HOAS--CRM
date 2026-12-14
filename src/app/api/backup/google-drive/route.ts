import { NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth';
import { ensureDbReady, getSql, hasDatabaseConfigured } from '@/lib/db';
import {
  BackupStepName,
  buildAppsScriptTemplate,
  getCloudBackupConfig,
  runFullGoogleDriveBackup,
  runGoogleDriveBackupStep,
  saveCloudBackupConfig,
  testAndInitializeGoogleDrive,
} from '@/lib/googleDriveBackup';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

function extractDriveFolderId(raw?: string | null): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  const match = trimmed.match(/\/folders\/([a-zA-Z0-9_-]+)/);
  if (match?.[1]) return match[1];
  const idParam = trimmed.match(/[?&]id=([a-zA-Z0-9_-]+)/);
  if (idParam?.[1]) return idParam[1];
  return trimmed.split('?')[0].split('/')[0].trim();
}

export async function GET(request: Request) {
  try {
    const auth = await requireAuth(request, { adminOnly: true });
    if (auth.error) return auth.error;

    const config = await getCloudBackupConfig();
    let syncedMediaCount = 0;
    let totalMediaCount = 0;
    if (hasDatabaseConfigured()) {
      await ensureDbReady();
      const sql = getSql();
      const [syncRows, callMediaRows, proofRows, invRows] = await Promise.all([
        sql`SELECT COUNT(*)::int AS cnt FROM crm_drive_synced_media`,
        sql`SELECT COUNT(*)::int AS cnt FROM crm_calls WHERE has_recording = true AND recording_url IS NOT NULL`,
        sql`SELECT COUNT(*)::int AS cnt FROM crm_leads WHERE payment_screenshot_url IS NOT NULL`,
        sql`SELECT COUNT(*)::int AS cnt FROM crm_invoice_requests WHERE invoice_url IS NOT NULL OR payment_screenshot_url IS NOT NULL`,
      ]);
      syncedMediaCount = Number((syncRows as { cnt: number }[])[0]?.cnt ?? 0);
      totalMediaCount =
        Number((callMediaRows as { cnt: number }[])[0]?.cnt ?? 0) +
        Number((proofRows as { cnt: number }[])[0]?.cnt ?? 0) +
        Number((invRows as { cnt: number }[])[0]?.cnt ?? 0);
    }

    return NextResponse.json({
      success: true,
      config,
      syncedMediaCount,
      totalMediaCount,
      appsScriptCode: buildAppsScriptTemplate(config.folderId, config.webhookSecret),
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to load backup settings';
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const auth = await requireAuth(request, { adminOnly: true });
    if (auth.error) return auth.error;

    const body = (await request.json()) as {
      action?: 'save' | 'test' | 'backup_now' | 'backup_step';
      step?: BackupStepName;
      offset?: number;
      limit?: number;
      folderId?: string;
      webhookUrl?: string;
      webhookSecret?: string;
      liveSyncEnabled?: boolean;
      autoSnapshotEnabled?: boolean;
    };

    const action = body.action || 'save';
    const patch = {
      ...(body.folderId !== undefined ? { folderId: extractDriveFolderId(body.folderId) } : {}),
      ...(body.webhookUrl !== undefined ? { webhookUrl: String(body.webhookUrl).trim() } : {}),
      ...(body.webhookSecret !== undefined
        ? { webhookSecret: String(body.webhookSecret).trim() }
        : {}),
      ...(body.liveSyncEnabled !== undefined
        ? { liveSyncEnabled: Boolean(body.liveSyncEnabled) }
        : {}),
      ...(body.autoSnapshotEnabled !== undefined
        ? { autoSnapshotEnabled: Boolean(body.autoSnapshotEnabled) }
        : {}),
    };

    const config = await saveCloudBackupConfig(patch);

    if (action === 'test') {
      const testRes = await testAndInitializeGoogleDrive();
      const refreshed = await getCloudBackupConfig();
      return NextResponse.json(
        {
          success: testRes.ok,
          error: testRes.error,
          result: testRes,
          config: refreshed,
          appsScriptCode: buildAppsScriptTemplate(refreshed.folderId, refreshed.webhookSecret),
        },
        { status: testRes.ok ? 200 : 400 }
      );
    }

    if (action === 'backup_step' && body.step) {
      const stepRes = await runGoogleDriveBackupStep({
        step: body.step,
        offset: body.offset,
        limit: body.limit,
      });
      const refreshed = await getCloudBackupConfig();
      let syncedMediaCount: number | undefined;
      let totalMediaCount: number | undefined;
      if (hasDatabaseConfigured()) {
        const [cntRows, callMediaRows, proofRows, invRows] = await Promise.all([
          getSql()`SELECT COUNT(*)::int AS cnt FROM crm_drive_synced_media`,
          getSql()`SELECT COUNT(*)::int AS cnt FROM crm_calls WHERE has_recording = true AND recording_url IS NOT NULL`,
          getSql()`SELECT COUNT(*)::int AS cnt FROM crm_leads WHERE payment_screenshot_url IS NOT NULL`,
          getSql()`SELECT COUNT(*)::int AS cnt FROM crm_invoice_requests WHERE invoice_url IS NOT NULL OR payment_screenshot_url IS NOT NULL`,
        ]);
        syncedMediaCount = Number((cntRows as { cnt: number }[])[0]?.cnt ?? 0);
        totalMediaCount =
          Number((callMediaRows as { cnt: number }[])[0]?.cnt ?? 0) +
          Number((proofRows as { cnt: number }[])[0]?.cnt ?? 0) +
          Number((invRows as { cnt: number }[])[0]?.cnt ?? 0);
      }
      return NextResponse.json(
        {
          success: stepRes.ok,
          error: stepRes.error,
          stepResult: stepRes,
          config: refreshed,
          syncedMediaCount,
          totalMediaCount,
        },
        { status: stepRes.ok ? 200 : 400 }
      );
    }

    if (action === 'backup_now') {
      const backupRes = await runFullGoogleDriveBackup({ maxMediaPerRun: 8 });
      const refreshed = await getCloudBackupConfig();
      return NextResponse.json(
        {
          success: backupRes.ok,
          error: backupRes.error,
          summary: backupRes.summary,
          config: refreshed,
          appsScriptCode: buildAppsScriptTemplate(refreshed.folderId, refreshed.webhookSecret),
        },
        { status: backupRes.ok ? 200 : 400 }
      );
    }

    return NextResponse.json({
      success: true,
      config,
      appsScriptCode: buildAppsScriptTemplate(config.folderId, config.webhookSecret),
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Backup action failed';
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}
