import crypto from 'crypto';
import { waitUntil } from '@vercel/functions';
import { resolveRecordingUrlForPlayback } from '@/lib/b2';
import { toIstIsoDate } from '@/lib/dateFilter';
import {
  ensureDbReady,
  getSql,
  hasDatabaseConfigured,
  mapAttendanceRow,
  mapCallRow,
  mapInvoiceRequestRow,
  mapLeadRow,
  mapSiteVisitRow,
} from '@/lib/db';
import { AttendanceRecord, CallLog, InvoiceRequest, Lead, SiteVisit } from '@/types/crm';
import { BRAND } from '@/lib/tenantConfig';

export interface CloudBackupConfig {
  folderId: string;
  webhookUrl: string;
  webhookSecret: string;
  liveSyncEnabled: boolean;
  autoSnapshotEnabled: boolean;
  lastBackupAt?: string;
  lastBackupStatus?: string;
  lastBackupMessage?: string;
  spreadsheetUrl?: string;
  folderUrl?: string;
  updatedAt?: string;
}

export interface DriveMediaPayload {
  sourceKey: string;
  kind: 'recording' | 'payment_proof' | 'invoice';
  leadId?: string;
  agentName?: string;
  customerName: string;
  customerPhone: string;
  fileName: string;
  downloadUrl?: string;
  base64Data?: string;
  mimeType?: string;
  refId?: string;
}

export type DriveSyncEvent =
  | { type: 'lead'; lead: Lead }
  | {
      type: 'call';
      call: CallLog;
      leadName?: string;
      agentName?: string;
      recordingMedia?: DriveMediaPayload;
    }
  | { type: 'visit'; visit: SiteVisit }
  | { type: 'attendance'; record: AttendanceRecord }
  | {
      type: 'invoice';
      invoice: InvoiceRequest;
      proofMedia?: DriveMediaPayload;
      invoiceMedia?: DriveMediaPayload;
    }
  | { type: 'payment_proof'; lead: Lead; proofMedia?: DriveMediaPayload };

function cleanStr(val: unknown): string {
  return String(val ?? '').trim();
}

export function normalizePhone10ForDrive(phone?: string | null): string {
  const digits = String(phone || '').replace(/\D/g, '');
  if (!digits) return '';
  return digits.length >= 10 ? digits.slice(-10) : digits;
}

function sanitizeFileSegment(raw?: string | null, fallback = 'Customer'): string {
  const cleaned = String(raw || '')
    .replace(/[\\/:*?"<>|#%]+/g, ' ')
    .replace(/\s+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 42);
  return cleaned || fallback;
}

function formatIstStampForFile(iso?: string): string {
  const dt = iso ? new Date(iso) : new Date();
  const safeDt = Number.isNaN(dt.getTime()) ? new Date() : dt;
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(safeDt);
  const pick = (t: string) => parts.find((p) => p.type === t)?.value || '00';
  return `${pick('year')}-${pick('month')}-${pick('day')}_${pick('hour')}-${pick('minute')}`;
}

function inferExtensionFromUrlOrName(urlOrName?: string | null, fallback = 'bin'): string {
  const clean = String(urlOrName || '').split('?')[0].split('#')[0];
  if (clean.startsWith('data:')) {
    const m = clean.match(/^data:([^;]+);/i);
    const mime = (m?.[1] || '').toLowerCase();
    if (mime.includes('pdf')) return 'pdf';
    if (mime.includes('png')) return 'png';
    if (mime.includes('webp')) return 'webp';
    if (mime.includes('jpeg') || mime.includes('jpg')) return 'jpg';
    if (mime.includes('mp4') || mime.includes('m4a')) return 'm4a';
    if (mime.includes('mpeg') || mime.includes('mp3')) return 'mp3';
    if (mime.includes('wav')) return 'wav';
    if (mime.includes('ogg')) return 'ogg';
  }
  const ext = (clean.split('.').pop() || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  return ext && ext.length <= 5 ? ext : fallback;
}

function splitDataUrl(url?: string | null): { downloadUrl?: string; base64Data?: string; mimeType?: string } {
  const trimmed = String(url || '').trim();
  if (!trimmed) return {};
  if (trimmed.startsWith('data:')) {
    const match = trimmed.match(/^data:([^;]+);base64,(.+)$/i);
    if (match) {
      return { mimeType: match[1], base64Data: match[2] };
    }
    return {};
  }
  if (/^https?:\/\//i.test(trimmed)) {
    return { downloadUrl: trimmed };
  }
  return {};
}

export async function getCloudBackupConfig(): Promise<CloudBackupConfig> {
  const envFolder = cleanStr(process.env.GOOGLE_DRIVE_FOLDER_ID);
  const envWebhook = cleanStr(process.env.GOOGLE_DRIVE_WEBHOOK_URL);
  const envSecret = cleanStr(process.env.GOOGLE_DRIVE_WEBHOOK_SECRET);

  if (!hasDatabaseConfigured()) {
    return {
      folderId: envFolder,
      webhookUrl: envWebhook,
      webhookSecret: envSecret || 'hoas_drive_sync',
      liveSyncEnabled: true,
      autoSnapshotEnabled: true,
    };
  }

  await ensureDbReady();
  const sql = getSql();
  const rows = (await sql`
    SELECT * FROM crm_cloud_backup_config WHERE key = 'google_drive' LIMIT 1
  `) as Record<string, unknown>[];

  if (!rows[0]) {
    const generatedSecret = envSecret || `hoas_${crypto.randomBytes(12).toString('hex')}`;
    await sql`
      INSERT INTO crm_cloud_backup_config (
        key, folder_id, webhook_url, webhook_secret, live_sync_enabled, auto_snapshot_enabled
      )
      VALUES (
        'google_drive', ${envFolder}, ${envWebhook}, ${generatedSecret}, TRUE, TRUE
      )
      ON CONFLICT (key) DO NOTHING
    `;
    return {
      folderId: envFolder,
      webhookUrl: envWebhook,
      webhookSecret: generatedSecret,
      liveSyncEnabled: true,
      autoSnapshotEnabled: true,
    };
  }

  const r = rows[0];
  return {
    folderId: cleanStr(r.folder_id) || envFolder,
    webhookUrl: cleanStr(r.webhook_url) || envWebhook,
    webhookSecret: cleanStr(r.webhook_secret) || envSecret || `hoas_${crypto.randomBytes(12).toString('hex')}`,
    liveSyncEnabled: r.live_sync_enabled !== undefined ? Boolean(r.live_sync_enabled) : true,
    autoSnapshotEnabled: r.auto_snapshot_enabled !== undefined ? Boolean(r.auto_snapshot_enabled) : true,
    lastBackupAt: r.last_backup_at ? new Date(String(r.last_backup_at)).toISOString() : undefined,
    lastBackupStatus: r.last_backup_status ? String(r.last_backup_status) : undefined,
    lastBackupMessage: r.last_backup_message ? String(r.last_backup_message) : undefined,
    spreadsheetUrl: r.spreadsheet_url ? String(r.spreadsheet_url) : undefined,
    folderUrl: r.folder_url ? String(r.folder_url) : undefined,
    updatedAt: r.updated_at ? new Date(String(r.updated_at)).toISOString() : undefined,
  };
}

export async function saveCloudBackupConfig(
  patch: Partial<CloudBackupConfig>
): Promise<CloudBackupConfig> {
  const existing = await getCloudBackupConfig();
  const next: CloudBackupConfig = {
    folderId: patch.folderId !== undefined ? cleanStr(patch.folderId) : existing.folderId,
    webhookUrl: patch.webhookUrl !== undefined ? cleanStr(patch.webhookUrl) : existing.webhookUrl,
    webhookSecret:
      patch.webhookSecret !== undefined && cleanStr(patch.webhookSecret)
        ? cleanStr(patch.webhookSecret)
        : existing.webhookSecret,
    liveSyncEnabled:
      patch.liveSyncEnabled !== undefined ? Boolean(patch.liveSyncEnabled) : existing.liveSyncEnabled,
    autoSnapshotEnabled:
      patch.autoSnapshotEnabled !== undefined
        ? Boolean(patch.autoSnapshotEnabled)
        : existing.autoSnapshotEnabled,
    lastBackupAt: patch.lastBackupAt ?? existing.lastBackupAt,
    lastBackupStatus: patch.lastBackupStatus ?? existing.lastBackupStatus,
    lastBackupMessage: patch.lastBackupMessage ?? existing.lastBackupMessage,
    spreadsheetUrl: patch.spreadsheetUrl ?? existing.spreadsheetUrl,
    folderUrl: patch.folderUrl ?? existing.folderUrl,
  };

  if (hasDatabaseConfigured()) {
    await ensureDbReady();
    const sql = getSql();
    await sql`
      INSERT INTO crm_cloud_backup_config (
        key, folder_id, webhook_url, webhook_secret,
        live_sync_enabled, auto_snapshot_enabled,
        last_backup_at, last_backup_status, last_backup_message,
        spreadsheet_url, folder_url, updated_at
      )
      VALUES (
        'google_drive', ${next.folderId}, ${next.webhookUrl}, ${next.webhookSecret},
        ${next.liveSyncEnabled}, ${next.autoSnapshotEnabled},
        ${next.lastBackupAt ?? null}, ${next.lastBackupStatus ?? null}, ${next.lastBackupMessage ?? null},
        ${next.spreadsheetUrl ?? null}, ${next.folderUrl ?? null}, NOW()
      )
      ON CONFLICT (key) DO UPDATE SET
        folder_id = EXCLUDED.folder_id,
        webhook_url = EXCLUDED.webhook_url,
        webhook_secret = EXCLUDED.webhook_secret,
        live_sync_enabled = EXCLUDED.live_sync_enabled,
        auto_snapshot_enabled = EXCLUDED.auto_snapshot_enabled,
        last_backup_at = COALESCE(EXCLUDED.last_backup_at, crm_cloud_backup_config.last_backup_at),
        last_backup_status = COALESCE(EXCLUDED.last_backup_status, crm_cloud_backup_config.last_backup_status),
        last_backup_message = COALESCE(EXCLUDED.last_backup_message, crm_cloud_backup_config.last_backup_message),
        spreadsheet_url = COALESCE(EXCLUDED.spreadsheet_url, crm_cloud_backup_config.spreadsheet_url),
        folder_url = COALESCE(EXCLUDED.folder_url, crm_cloud_backup_config.folder_url),
        updated_at = NOW()
    `;
  }

  return getCloudBackupConfig();
}

async function resolveSyncedMediaMap(sourceKeys: string[]): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  if (!hasDatabaseConfigured() || sourceKeys.length === 0) return map;
  await ensureDbReady();
  const sql = getSql();
  const rows = (await sql`
    SELECT source_key, drive_file_url FROM crm_drive_synced_media
    WHERE source_key = ANY(${sourceKeys})
  `) as { source_key: string; drive_file_url: string | null }[];
  for (const r of rows) {
    if (r.drive_file_url) map.set(r.source_key, r.drive_file_url);
  }
  return map;
}

async function recordSyncedMedia(
  items: Array<{ sourceKey?: string; driveFileId?: string; driveFileUrl?: string }>
) {
  if (!hasDatabaseConfigured() || items.length === 0) return;
  const sql = getSql();
  for (const item of items) {
    if (!item.sourceKey || !item.driveFileUrl) continue;
    await sql`
      INSERT INTO crm_drive_synced_media (source_key, drive_file_id, drive_file_url, synced_at)
      VALUES (${item.sourceKey}, ${item.driveFileId ?? null}, ${item.driveFileUrl}, NOW())
      ON CONFLICT (source_key) DO UPDATE SET
        drive_file_id = COALESCE(EXCLUDED.drive_file_id, crm_drive_synced_media.drive_file_id),
        drive_file_url = EXCLUDED.drive_file_url,
        synced_at = NOW()
    `;
  }
}

async function buildRecordingMedia(
  call: CallLog,
  leadName?: string,
  agentName?: string
): Promise<DriveMediaPayload | undefined> {
  if (!call.recordingUrl) return undefined;
  const sourceKey = `call:${call.id}:${call.recordingUrl}`;
  const playbackUrl = await resolveRecordingUrlForPlayback(call.recordingUrl, 3600);
  if (!playbackUrl || playbackUrl.startsWith('blob:')) return undefined;
  const mediaSrc = splitDataUrl(playbackUrl);
  if (!mediaSrc.downloadUrl && !mediaSrc.base64Data) return undefined;

  const custName = leadName || call.callerName || call.callerNumber || 'Customer';
  const ext = inferExtensionFromUrlOrName(call.recordingUrl, 'm4a');
  const stamp = formatIstStampForFile(call.timestamp);
  const safeAgent = sanitizeFileSegment(call.agentName || 'Agent', 'Agent');
  const safeType = sanitizeFileSegment(call.callType || 'call', 'call');
  const fileName = `${stamp}_${safeAgent}_${safeType}_${call.durationSeconds || 0}s.${ext}`;

  return {
    sourceKey,
    kind: 'recording',
    leadId: call.leadId,
    agentName: agentName || call.agentName || 'Unassigned',
    customerName: custName,
    customerPhone: call.callerNumber,
    fileName,
    ...mediaSrc,
  };
}

function buildPaymentProofMedia(lead: Lead): DriveMediaPayload | undefined {
  if (!lead.paymentScreenshotUrl) return undefined;
  const sourceKey = `proof:${lead.id}:${lead.paymentScreenshotUrl}`;
  const mediaSrc = splitDataUrl(lead.paymentScreenshotUrl);
  if (!mediaSrc.downloadUrl && !mediaSrc.base64Data) return undefined;
  const ext = inferExtensionFromUrlOrName(lead.paymentScreenshotName || lead.paymentScreenshotUrl, 'jpg');
  const safeRef = lead.paymentRef ? `_${sanitizeFileSegment(lead.paymentRef, '')}` : '';
  const fileName = `Payment_Proof${safeRef}_${toIstIsoDate()}.${ext}`;

  return {
    sourceKey,
    kind: 'payment_proof',
    leadId: lead.id,
    agentName: lead.assignedAgent || 'Unassigned',
    customerName: lead.name,
    customerPhone: lead.phone,
    fileName,
    ...mediaSrc,
  };
}

function buildInvoiceMedia(
  inv: InvoiceRequest,
  agentName?: string
): {
  proofMedia?: DriveMediaPayload;
  invoiceMedia?: DriveMediaPayload;
} {
  let proofMedia: DriveMediaPayload | undefined;
  let invoiceMedia: DriveMediaPayload | undefined;
  const resolvedAgent = agentName || inv.requestedByName || 'Unassigned';

  if (inv.paymentScreenshotUrl) {
    const src = splitDataUrl(inv.paymentScreenshotUrl);
    if (src.downloadUrl || src.base64Data) {
      const ext = inferExtensionFromUrlOrName(inv.paymentScreenshotName || inv.paymentScreenshotUrl, 'jpg');
      proofMedia = {
        sourceKey: `proof:${inv.leadId}:${inv.paymentScreenshotUrl}`,
        kind: 'payment_proof',
        leadId: inv.leadId,
        agentName: resolvedAgent,
        customerName: inv.customerName,
        customerPhone: inv.customerPhone,
        fileName: `Payment_Proof_${sanitizeFileSegment(inv.paymentRef || inv.id, inv.id)}.${ext}`,
        ...src,
      };
    }
  }

  if (inv.invoiceUrl) {
    const src = splitDataUrl(inv.invoiceUrl);
    if (src.downloadUrl || src.base64Data) {
      const ext = inferExtensionFromUrlOrName(inv.invoiceFileName || inv.invoiceUrl, 'pdf');
      invoiceMedia = {
        sourceKey: `invoice:${inv.id}:${inv.invoiceUrl}`,
        kind: 'invoice',
        leadId: inv.leadId,
        agentName: resolvedAgent,
        customerName: inv.customerName,
        customerPhone: inv.customerPhone,
        fileName: `Invoice_${sanitizeFileSegment(inv.id, 'inv')}.${ext}`,
        ...src,
        refId: inv.id,
      };
    }
  }

  return { proofMedia, invoiceMedia };
}

async function postToAppsScript(
  config: CloudBackupConfig,
  payload: Record<string, unknown>
): Promise<{
  ok: boolean;
  error?: string;
  folderUrl?: string;
  folderName?: string;
  spreadsheetUrl?: string;
  syncedMedia?: Array<{ sourceKey?: string; driveFileId?: string; driveFileUrl?: string }>;
  stats?: Record<string, number>;
}> {
  if (!config.webhookUrl || !config.folderId) {
    return { ok: false, error: 'Google Drive Folder ID and Apps Script URL are required.' };
  }
  const res = await fetch(config.webhookUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      secret: config.webhookSecret,
      folderId: config.folderId,
      ...payload,
    }),
    redirect: 'follow',
  });
  const text = await res.text();
  try {
    const json = JSON.parse(text) as {
      ok?: boolean;
      error?: string;
      folderUrl?: string;
      folderName?: string;
      spreadsheetUrl?: string;
      syncedMedia?: Array<{ sourceKey?: string; driveFileId?: string; driveFileUrl?: string }>;
      stats?: Record<string, number>;
    };
    if (!res.ok || json.ok === false) {
      return { ok: false, error: json.error || `Drive webhook returned HTTP ${res.status}` };
    }
    return { ok: true, ...json };
  } catch {
    return {
      ok: false,
      error: res.ok
        ? 'Unexpected response from Apps Script. Make sure "Who has access" is set to Anyone.'
        : `HTTP ${res.status} from Apps Script`,
    };
  }
}

export async function testAndInitializeGoogleDrive(): Promise<{
  ok: boolean;
  error?: string;
  folderName?: string;
  folderUrl?: string;
  spreadsheetUrl?: string;
}> {
  const config = await getCloudBackupConfig();
  let employees: string[] = [];
  if (hasDatabaseConfigured()) {
    await ensureDbReady();
    const sql = getSql();
    const userRows = (await sql`
      SELECT name FROM crm_users WHERE is_active = TRUE AND role != 'admin' ORDER BY name ASC
    `) as { name: string }[];
    employees = userRows.map((u) => u.name).filter(Boolean);
  }
  const result = await postToAppsScript(config, { action: 'setup', employees });
  if (result.ok) {
    await saveCloudBackupConfig({
      folderUrl: result.folderUrl,
      spreadsheetUrl: result.spreadsheetUrl,
      lastBackupStatus: 'connected',
      lastBackupMessage: `Connected to "${result.folderName || 'HOAS CRM Backups'}"`,
    });
  } else {
    await saveCloudBackupConfig({
      lastBackupStatus: 'error',
      lastBackupMessage: result.error || 'Connection check failed',
    });
  }
  return result;
}

/**
 * Fires non-blocking background live sync via @vercel/functions `waitUntil`
 * so CRM requests stay instant while new calls, leads, recordings, and proofs
 * reach Google Drive within ~1-3 seconds.
 */
export function scheduleLiveDriveSync(
  buildEvents: () => Promise<DriveSyncEvent[]> | DriveSyncEvent[]
): void {
  const task = (async () => {
    try {
      const config = await getCloudBackupConfig();
      if (!config.liveSyncEnabled || !config.webhookUrl || !config.folderId) return;

      const events = await buildEvents();
      if (!events || events.length === 0) return;

      const mediaKeys: string[] = [];
      for (const ev of events) {
        if (ev.type === 'call' && ev.recordingMedia?.sourceKey) {
          mediaKeys.push(ev.recordingMedia.sourceKey);
        } else if (ev.type === 'payment_proof' && ev.proofMedia?.sourceKey) {
          mediaKeys.push(ev.proofMedia.sourceKey);
        } else if (ev.type === 'invoice') {
          if (ev.proofMedia?.sourceKey) mediaKeys.push(ev.proofMedia.sourceKey);
          if (ev.invoiceMedia?.sourceKey) mediaKeys.push(ev.invoiceMedia.sourceKey);
        }
      }
      const alreadySynced = await resolveSyncedMediaMap(mediaKeys);

      const preparedEvents = events.map((ev) => {
        if (ev.type === 'call' && ev.recordingMedia) {
          const existingUrl = alreadySynced.get(ev.recordingMedia.sourceKey);
          if (existingUrl) {
            return { ...ev, recordingDriveUrl: existingUrl, recordingMedia: undefined };
          }
        }
        if (ev.type === 'payment_proof' && ev.proofMedia) {
          const existingUrl = alreadySynced.get(ev.proofMedia.sourceKey);
          if (existingUrl) {
            return { ...ev, proofDriveUrl: existingUrl, proofMedia: undefined };
          }
        }
        if (ev.type === 'invoice') {
          const proofUrl = ev.proofMedia ? alreadySynced.get(ev.proofMedia.sourceKey) : undefined;
          const invUrl = ev.invoiceMedia ? alreadySynced.get(ev.invoiceMedia.sourceKey) : undefined;
          return {
            ...ev,
            proofDriveUrl: proofUrl,
            invoiceDriveUrl: invUrl,
            proofMedia: proofUrl ? undefined : ev.proofMedia,
            invoiceMedia: invUrl ? undefined : ev.invoiceMedia,
          };
        }
        return ev;
      });

      const res = await postToAppsScript(config, {
        action: 'sync_events',
        events: preparedEvents,
      });

      if (res.ok) {
        if (res.syncedMedia && res.syncedMedia.length > 0) {
          await recordSyncedMedia(res.syncedMedia);
        }
        await saveCloudBackupConfig({
          folderUrl: res.folderUrl,
          spreadsheetUrl: res.spreadsheetUrl,
          lastBackupAt: new Date().toISOString(),
          lastBackupStatus: 'ok',
          lastBackupMessage: `Live synced ${events.length} update(s)`,
        });
      }
    } catch {
      // Never block or break primary CRM writes if Drive webhook has a transient error
    }
  })();

  try {
    waitUntil(task);
  } catch {
    void task;
  }
}

export async function prepareCallDriveEvent(
  call: CallLog,
  lead?: Lead | null
): Promise<DriveSyncEvent> {
  const leadName = lead?.name || call.callerName || call.callerNumber;
  const agentName = lead?.assignedAgent || call.agentName || 'Unassigned';
  const recordingMedia = await buildRecordingMedia(call, leadName, agentName);
  return {
    type: 'call',
    call,
    leadName,
    agentName,
    recordingMedia,
  };
}

export function preparePaymentProofDriveEvent(lead: Lead): DriveSyncEvent {
  return {
    type: 'payment_proof',
    lead,
    proofMedia: buildPaymentProofMedia(lead),
  };
}

export function prepareInvoiceDriveEvent(
  inv: InvoiceRequest,
  leadOwnerName?: string
): DriveSyncEvent {
  const { proofMedia, invoiceMedia } = buildInvoiceMedia(inv, leadOwnerName);
  return {
    type: 'invoice',
    invoice: inv,
    proofMedia,
    invoiceMedia,
  };
}

function escapeCsvCell(val: unknown): string {
  const s = String(val ?? '');
  if (/[",\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function toCsv(headers: string[], rows: unknown[][]): string {
  return [
    headers.map(escapeCsvCell).join(','),
    ...rows.map((r) => r.map(escapeCsvCell).join(',')),
  ].join('\n');
}

export async function runFullGoogleDriveBackup(options?: {
  maxMediaPerRun?: number;
}): Promise<{
  ok: boolean;
  error?: string;
  folderUrl?: string;
  spreadsheetUrl?: string;
  summary?: {
    leads: number;
    calls: number;
    attendance: number;
    visits: number;
    invoices: number;
    mediaUploaded: number;
  };
}> {
  const config = await getCloudBackupConfig();
  if (!config.webhookUrl || !config.folderId) {
    return { ok: false, error: 'Google Drive Folder ID and Apps Script URL are required.' };
  }
  if (!hasDatabaseConfigured()) {
    return { ok: false, error: 'Database is not configured.' };
  }

  await ensureDbReady();
  const sql = getSql();
  const [leadRows, callRows, attRows, visitRows, invRows] = await Promise.all([
    sql`SELECT * FROM crm_leads ORDER BY created_at DESC`,
    sql`SELECT * FROM crm_calls ORDER BY timestamp DESC`,
    sql`SELECT * FROM crm_attendance ORDER BY date DESC, check_in_time DESC`,
    sql`SELECT * FROM crm_site_visits ORDER BY visit_date DESC, created_at DESC`,
    sql`SELECT * FROM crm_invoice_requests ORDER BY created_at DESC`,
  ]);

  const leads = (leadRows as Record<string, unknown>[]).map(mapLeadRow);
  const calls = (callRows as Record<string, unknown>[]).map(mapCallRow);
  const attendance = (attRows as Record<string, unknown>[]).map(mapAttendanceRow);
  const visits = (visitRows as Record<string, unknown>[]).map(mapSiteVisitRow);
  const invoices = (invRows as Record<string, unknown>[]).map(mapInvoiceRequestRow);

  const leadsByPhone10 = new Map<string, Lead>();
  for (const l of leads) {
    const p10 = normalizePhone10ForDrive(l.phone);
    if (p10 && !leadsByPhone10.has(p10)) leadsByPhone10.set(p10, l);
  }

  // Gather candidate media items (recordings, payment proofs, invoices) without resolving B2 URLs yet
  const callCandidates: { call: CallLog; sourceKey: string; leadName?: string; agentName?: string }[] = [];
  const staticMediaCandidates: DriveMediaPayload[] = [];
  for (const c of calls) {
    if (!c.recordingUrl) continue;
    const matchedLead =
      (c.leadId ? leads.find((l) => l.id === c.leadId) : undefined) ||
      leadsByPhone10.get(normalizePhone10ForDrive(c.callerNumber));
    callCandidates.push({
      call: c,
      sourceKey: `call:${c.id}:${c.recordingUrl}`,
      leadName: matchedLead?.name,
      agentName: matchedLead?.assignedAgent || c.agentName,
    });
  }
  for (const l of leads) {
    const proof = buildPaymentProofMedia(l);
    if (proof) staticMediaCandidates.push(proof);
  }
  for (const inv of invoices) {
    const matchedLead =
      (inv.leadId ? leads.find((l) => l.id === inv.leadId) : undefined) ||
      leadsByPhone10.get(normalizePhone10ForDrive(inv.customerPhone));
    const { proofMedia, invoiceMedia } = buildInvoiceMedia(inv, matchedLead?.assignedAgent);
    if (proofMedia) staticMediaCandidates.push(proofMedia);
    if (invoiceMedia) staticMediaCandidates.push(invoiceMedia);
  }

  const allSourceKeys = [
    ...callCandidates.map((c) => c.sourceKey),
    ...staticMediaCandidates.map((m) => m.sourceKey),
  ];
  const syncedMap = await resolveSyncedMediaMap(allSourceKeys);
  const maxMedia = Math.max(1, Math.min(25, options?.maxMediaPerRun ?? 15));

  const pendingMedia: DriveMediaPayload[] = [];
  for (const item of callCandidates) {
    if (pendingMedia.length >= maxMedia) break;
    if (syncedMap.has(item.sourceKey)) continue;
    const media = await buildRecordingMedia(item.call, item.leadName, item.agentName);
    if (media) pendingMedia.push(media);
  }
  for (const m of staticMediaCandidates) {
    if (pendingMedia.length >= maxMedia) break;
    if (!syncedMap.has(m.sourceKey)) pendingMedia.push(m);
  }

  const todayIst = toIstIsoDate();
  const snapshots = {
    date: todayIst,
    leadsCsv: toCsv(
      ['ID', 'Name', 'Phone', 'Email', 'Stage', 'Source', 'Owner', 'Trust', 'Follow-Up Date', 'Follow-Up Time', 'Payment Ref', 'Created At'],
      leads.map((l) => [
        l.id,
        l.name,
        l.phone,
        l.email || '',
        l.disposition || l.status || '',
        l.source,
        l.assignedAgent,
        l.trustScore ?? '',
        l.nextFollowUp?.date || '',
        l.nextFollowUp?.time || '',
        l.paymentRef || '',
        l.createdAt,
      ])
    ),
    callsCsv: toCsv(
      ['ID', 'Timestamp', 'Customer Name', 'Phone', 'Agent', 'Type', 'Duration (sec)', 'Ring (sec)', 'Stage', 'Note', 'Has Recording', 'Drive Recording Link'],
      calls.map((c) => [
        c.id,
        c.timestamp,
        c.callerName || '',
        c.callerNumber,
        c.agentName,
        c.callType,
        c.durationSeconds,
        c.ringDurationSeconds ?? 0,
        c.disposition || '',
        c.note || '',
        c.hasRecording ? 'Yes' : 'No',
        c.recordingUrl ? syncedMap.get(`call:${c.id}:${c.recordingUrl}`) || '' : '',
      ])
    ),
    attendanceCsv: toCsv(
      ['ID', 'Date', 'Employee', 'Check In', 'Check Out', 'Status', 'Auto Out', 'Breaks'],
      attendance.map((a) => [
        a.id,
        a.date,
        a.userName,
        a.checkInTime,
        a.checkOutTime || '',
        a.isLate ? 'Late' : 'On Time',
        a.autoCheckedOut ? 'Yes' : 'No',
        a.breaks.length,
      ])
    ),
    visitsCsv: toCsv(
      ['ID', 'Visit Date', 'Visit Time', 'Customer', 'Phone', 'Assigned To', 'Status', 'Outcome', 'Notes'],
      visits.map((v) => [
        v.id,
        v.visitDate,
        v.visitTime,
        v.customerName,
        v.customerPhone,
        v.assignedToName,
        v.status,
        v.completionOutcome || '',
        v.feedbackNotes || '',
      ])
    ),
    invoicesCsv: toCsv(
      ['ID', 'Created At', 'Customer', 'Phone', 'Amount', 'Payment Ref', 'Status', 'Requested By', 'Uploaded By'],
      invoices.map((i) => [
        i.id,
        i.createdAt,
        i.customerName,
        i.customerPhone,
        i.amountLabel,
        i.paymentRef || '',
        i.status,
        i.requestedByName,
        i.uploadedBy || '',
      ])
    ),
    fullJson: JSON.stringify({
      exportedAt: new Date().toISOString(),
      leads,
      calls,
      attendance,
      visits,
      invoices,
    }),
  };

  const result = await postToAppsScript(config, {
    action: 'full_backup',
    leads: leads.slice(0, 15),
    calls: calls.slice(0, 30).map((c) => ({
      ...c,
      driveUrl: c.recordingUrl ? syncedMap.get(`call:${c.id}:${c.recordingUrl}`) || '' : '',
    })),
    attendance: attendance.slice(0, 20),
    visits: visits.slice(0, 20),
    invoices: invoices.slice(0, 20),
    mediaQueue: pendingMedia.slice(0, 4),
    snapshots,
  });

  if (!result.ok) {
    await saveCloudBackupConfig({
      lastBackupStatus: 'error',
      lastBackupMessage: result.error || 'Backup failed',
    });
    return { ok: false, error: result.error };
  }

  if (result.syncedMedia && result.syncedMedia.length > 0) {
    await recordSyncedMedia(result.syncedMedia);
  }

  const uploadedCount = result.syncedMedia?.length ?? 0;
  await saveCloudBackupConfig({
    folderUrl: result.folderUrl,
    spreadsheetUrl: result.spreadsheetUrl,
    lastBackupAt: new Date().toISOString(),
    lastBackupStatus: 'ok',
    lastBackupMessage: `Saved ${leads.length} leads, ${calls.length} calls, ${uploadedCount} media file(s)`,
  });

  return {
    ok: true,
    folderUrl: result.folderUrl,
    spreadsheetUrl: result.spreadsheetUrl,
    summary: {
      leads: leads.length,
      calls: calls.length,
      attendance: attendance.length,
      visits: visits.length,
      invoices: invoices.length,
      mediaUploaded: uploadedCount,
    },
  };
}

export type BackupStepName = 'snapshots' | 'leads' | 'calls' | 'records' | 'media';

export async function runGoogleDriveBackupStep(params: {
  step: BackupStepName;
  offset?: number;
  limit?: number;
}): Promise<{
  ok: boolean;
  error?: string;
  done: boolean;
  nextOffset: number;
  total: number;
  processed: number;
  mediaUploaded?: number;
  folderUrl?: string;
  spreadsheetUrl?: string;
  counts?: {
    leads: number;
    calls: number;
    attendance: number;
    visits: number;
    invoices: number;
  };
}> {
  const config = await getCloudBackupConfig();
  if (!config.webhookUrl || !config.folderId) {
    return {
      ok: false,
      error: 'Google Drive Folder ID and Apps Script URL are required.',
      done: true,
      nextOffset: 0,
      total: 0,
      processed: 0,
    };
  }
  if (!hasDatabaseConfigured()) {
    return {
      ok: false,
      error: 'Database is not configured.',
      done: true,
      nextOffset: 0,
      total: 0,
      processed: 0,
    };
  }

  await ensureDbReady();
  const sql = getSql();
  const offset = Math.max(0, Math.floor(params.offset ?? 0));

  if (params.step === 'snapshots') {
    const [leadRows, callRows, attRows, visitRows, invRows] = await Promise.all([
      sql`SELECT * FROM crm_leads ORDER BY created_at DESC`,
      sql`SELECT * FROM crm_calls ORDER BY timestamp DESC`,
      sql`SELECT * FROM crm_attendance ORDER BY date DESC, check_in_time DESC`,
      sql`SELECT * FROM crm_site_visits ORDER BY visit_date DESC, created_at DESC`,
      sql`SELECT * FROM crm_invoice_requests ORDER BY created_at DESC`,
    ]);
    const leads = (leadRows as Record<string, unknown>[]).map(mapLeadRow);
    const calls = (callRows as Record<string, unknown>[]).map(mapCallRow);
    const attendance = (attRows as Record<string, unknown>[]).map(mapAttendanceRow);
    const visits = (visitRows as Record<string, unknown>[]).map(mapSiteVisitRow);
    const invoices = (invRows as Record<string, unknown>[]).map(mapInvoiceRequestRow);

    const callSourceKeys = calls
      .filter((c) => Boolean(c.recordingUrl))
      .map((c) => `call:${c.id}:${c.recordingUrl}`);
    const syncedMap = await resolveSyncedMediaMap(callSourceKeys);

    const todayIst = toIstIsoDate();
    const snapshots = {
      date: todayIst,
      leadsCsv: toCsv(
        ['ID', 'Name', 'Phone', 'Email', 'Stage', 'Source', 'Owner', 'Trust', 'Follow-Up Date', 'Follow-Up Time', 'Payment Ref', 'Created At'],
        leads.map((l) => [
          l.id, l.name, l.phone, l.email || '', l.disposition || l.status || '', l.source,
          l.assignedAgent, l.trustScore ?? '', l.nextFollowUp?.date || '', l.nextFollowUp?.time || '',
          l.paymentRef || '', l.createdAt,
        ])
      ),
      callsCsv: toCsv(
        ['ID', 'Timestamp', 'Customer Name', 'Phone', 'Agent', 'Type', 'Duration (sec)', 'Ring (sec)', 'Stage', 'Note', 'Has Recording', 'Drive Recording Link'],
        calls.map((c) => [
          c.id, c.timestamp, c.callerName || '', c.callerNumber, c.agentName, c.callType,
          c.durationSeconds, c.ringDurationSeconds ?? 0, c.disposition || '', c.note || '',
          c.hasRecording ? 'Yes' : 'No',
          c.recordingUrl ? syncedMap.get(`call:${c.id}:${c.recordingUrl}`) || '' : '',
        ])
      ),
      attendanceCsv: toCsv(
        ['ID', 'Date', 'Employee', 'Check In', 'Check Out', 'Status', 'Auto Out', 'Breaks'],
        attendance.map((a) => [
          a.id, a.date, a.userName, a.checkInTime, a.checkOutTime || '',
          a.isLate ? 'Late' : 'On Time', a.autoCheckedOut ? 'Yes' : 'No', a.breaks.length,
        ])
      ),
      visitsCsv: toCsv(
        ['ID', 'Visit Date', 'Visit Time', 'Customer', 'Phone', 'Assigned To', 'Status', 'Outcome', 'Notes'],
        visits.map((v) => [
          v.id, v.visitDate, v.visitTime, v.customerName, v.customerPhone,
          v.assignedToName, v.status, v.completionOutcome || '', v.feedbackNotes || '',
        ])
      ),
      invoicesCsv: toCsv(
        ['ID', 'Created At', 'Customer', 'Phone', 'Amount', 'Payment Ref', 'Status', 'Requested By', 'Uploaded By'],
        invoices.map((i) => [
          i.id, i.createdAt, i.customerName, i.customerPhone, i.amountLabel,
          i.paymentRef || '', i.status, i.requestedByName, i.uploadedBy || '',
        ])
      ),
      fullJson: JSON.stringify({
        exportedAt: new Date().toISOString(),
        leads, calls, attendance, visits, invoices,
      }),
    };

    const result = await postToAppsScript(config, {
      action: 'full_backup',
      leads: [], calls: [], attendance: [], visits: [], invoices: [], mediaQueue: [],
      snapshots,
    });
    if (!result.ok) {
      await saveCloudBackupConfig({ lastBackupStatus: 'error', lastBackupMessage: result.error });
      return { ok: false, error: result.error, done: true, nextOffset: 0, total: 1, processed: 0 };
    }
    await saveCloudBackupConfig({
      folderUrl: result.folderUrl,
      spreadsheetUrl: result.spreadsheetUrl,
      lastBackupAt: new Date().toISOString(),
      lastBackupStatus: 'ok',
      lastBackupMessage: `Saved CSV/JSON snapshots (${leads.length} leads, ${calls.length} calls)`,
    });
    return {
      ok: true,
      done: true,
      nextOffset: 1,
      total: 1,
      processed: 1,
      folderUrl: result.folderUrl,
      spreadsheetUrl: result.spreadsheetUrl,
      counts: {
        leads: leads.length,
        calls: calls.length,
        attendance: attendance.length,
        visits: visits.length,
        invoices: invoices.length,
      },
    };
  }

  if (params.step === 'leads') {
    const limit = Math.max(1, Math.min(15, params.limit ?? 10));
    const leadRows = (await sql`SELECT * FROM crm_leads ORDER BY created_at DESC`) as Record<string, unknown>[];
    const leads = leadRows.map(mapLeadRow);
    const batch = leads.slice(offset, offset + limit);
    if (batch.length === 0) {
      return { ok: true, done: true, nextOffset: leads.length, total: leads.length, processed: 0 };
    }
    const result = await postToAppsScript(config, {
      action: 'full_backup',
      leads: batch, calls: [], attendance: [], visits: [], invoices: [], mediaQueue: [],
    });
    if (!result.ok) {
      return { ok: false, error: result.error, done: true, nextOffset: offset, total: leads.length, processed: 0 };
    }
    const nextOffset = offset + batch.length;
    const done = nextOffset >= leads.length;
    await saveCloudBackupConfig({
      lastBackupAt: new Date().toISOString(),
      lastBackupStatus: 'ok',
      lastBackupMessage: `Synced ${nextOffset}/${leads.length} lead folders`,
    });
    return { ok: true, done, nextOffset, total: leads.length, processed: batch.length };
  }

  if (params.step === 'calls') {
    const limit = Math.max(1, Math.min(40, params.limit ?? 25));
    const callRows = (await sql`SELECT * FROM crm_calls ORDER BY timestamp DESC`) as Record<string, unknown>[];
    const calls = callRows.map(mapCallRow);
    const batch = calls.slice(offset, offset + limit);
    if (batch.length === 0) {
      return { ok: true, done: true, nextOffset: calls.length, total: calls.length, processed: 0 };
    }
    const syncedMap = await resolveSyncedMediaMap(
      batch.filter((c) => Boolean(c.recordingUrl)).map((c) => `call:${c.id}:${c.recordingUrl}`)
    );
    const result = await postToAppsScript(config, {
      action: 'full_backup',
      leads: [],
      calls: batch.map((c) => ({
        ...c,
        driveUrl: c.recordingUrl ? syncedMap.get(`call:${c.id}:${c.recordingUrl}`) || '' : '',
      })),
      attendance: [], visits: [], invoices: [], mediaQueue: [],
    });
    if (!result.ok) {
      return { ok: false, error: result.error, done: true, nextOffset: offset, total: calls.length, processed: 0 };
    }
    const nextOffset = offset + batch.length;
    const done = nextOffset >= calls.length;
    await saveCloudBackupConfig({
      lastBackupAt: new Date().toISOString(),
      lastBackupStatus: 'ok',
      lastBackupMessage: `Synced ${nextOffset}/${calls.length} calls to Sheet`,
    });
    return { ok: true, done, nextOffset, total: calls.length, processed: batch.length };
  }

  if (params.step === 'records') {
    const limit = Math.max(1, Math.min(35, params.limit ?? 25));
    const [attRows, visitRows, invRows] = await Promise.all([
      sql`SELECT * FROM crm_attendance ORDER BY date DESC, check_in_time DESC`,
      sql`SELECT * FROM crm_site_visits ORDER BY visit_date DESC, created_at DESC`,
      sql`SELECT * FROM crm_invoice_requests ORDER BY created_at DESC`,
    ]);
    const attendance = (attRows as Record<string, unknown>[]).map(mapAttendanceRow);
    const visits = (visitRows as Record<string, unknown>[]).map(mapSiteVisitRow);
    const invoices = (invRows as Record<string, unknown>[]).map(mapInvoiceRequestRow);
    const total = Math.max(attendance.length, visits.length, invoices.length);

    const attBatch = attendance.slice(offset, offset + limit);
    const visitBatch = visits.slice(offset, offset + limit);
    const invBatch = invoices.slice(offset, offset + limit);
    if (attBatch.length === 0 && visitBatch.length === 0 && invBatch.length === 0) {
      return { ok: true, done: true, nextOffset: total, total, processed: 0 };
    }
    const result = await postToAppsScript(config, {
      action: 'full_backup',
      leads: [], calls: [],
      attendance: attBatch, visits: visitBatch, invoices: invBatch, mediaQueue: [],
    });
    if (!result.ok) {
      return { ok: false, error: result.error, done: true, nextOffset: offset, total, processed: 0 };
    }
    const nextOffset = Math.min(total, offset + limit);
    const done = nextOffset >= total;
    return {
      ok: true,
      done,
      nextOffset,
      total,
      processed: attBatch.length + visitBatch.length + invBatch.length,
    };
  }

  // step === 'media'
  const limit = Math.max(1, Math.min(6, params.limit ?? 5));
  const [leadRows, callRows, invRows] = await Promise.all([
    sql`SELECT * FROM crm_leads ORDER BY created_at DESC`,
    sql`SELECT * FROM crm_calls WHERE has_recording = true AND recording_url IS NOT NULL ORDER BY timestamp DESC`,
    sql`SELECT * FROM crm_invoice_requests ORDER BY created_at DESC`,
  ]);
  const leads = (leadRows as Record<string, unknown>[]).map(mapLeadRow);
  const calls = (callRows as Record<string, unknown>[]).map(mapCallRow);
  const invoices = (invRows as Record<string, unknown>[]).map(mapInvoiceRequestRow);

  const leadsByPhone10 = new Map<string, Lead>();
  for (const l of leads) {
    const p10 = normalizePhone10ForDrive(l.phone);
    if (p10 && !leadsByPhone10.has(p10)) leadsByPhone10.set(p10, l);
  }

  // Gather descriptors first without signing URLs for already-synced files
  const allDescriptors: Array<{ sourceKey: string; build: () => Promise<DriveMediaPayload | undefined> }> = [];
  for (const c of calls) {
    if (!c.recordingUrl) continue;
    const matchedLead =
      (c.leadId ? leads.find((l) => l.id === c.leadId) : undefined) ||
      leadsByPhone10.get(normalizePhone10ForDrive(c.callerNumber));
    allDescriptors.push({
      sourceKey: `call:${c.id}:${c.recordingUrl}`,
      build: () => buildRecordingMedia(c, matchedLead?.name, matchedLead?.assignedAgent || c.agentName),
    });
  }
  for (const l of leads) {
    if (!l.paymentScreenshotUrl) continue;
    allDescriptors.push({
      sourceKey: `proof:${l.id}:${l.paymentScreenshotUrl}`,
      build: async () => buildPaymentProofMedia(l),
    });
  }
  for (const inv of invoices) {
    const matchedLead =
      (inv.leadId ? leads.find((l) => l.id === inv.leadId) : undefined) ||
      leadsByPhone10.get(normalizePhone10ForDrive(inv.customerPhone));
    if (inv.paymentScreenshotUrl) {
      allDescriptors.push({
        sourceKey: `proof:${inv.leadId}:${inv.paymentScreenshotUrl}`,
        build: async () => buildInvoiceMedia(inv, matchedLead?.assignedAgent).proofMedia,
      });
    }
    if (inv.invoiceUrl) {
      allDescriptors.push({
        sourceKey: `invoice:${inv.id}:${inv.invoiceUrl}`,
        build: async () => buildInvoiceMedia(inv, matchedLead?.assignedAgent).invoiceMedia,
      });
    }
  }

  const syncedMap = await resolveSyncedMediaMap(allDescriptors.map((d) => d.sourceKey));
  const pendingDescriptors = allDescriptors.filter((d) => !syncedMap.has(d.sourceKey));
  if (pendingDescriptors.length === 0 || offset >= pendingDescriptors.length) {
    await saveCloudBackupConfig({
      lastBackupAt: new Date().toISOString(),
      lastBackupStatus: 'ok',
      lastBackupMessage: `All ${allDescriptors.length} media files synced to Drive`,
    });
    return {
      ok: true,
      done: true,
      nextOffset: allDescriptors.length,
      total: allDescriptors.length,
      processed: 0,
      mediaUploaded: 0,
    };
  }

  const sliceToBuild = pendingDescriptors.slice(offset, offset + limit);
  const mediaQueue: DriveMediaPayload[] = [];
  for (const item of sliceToBuild) {
    const built = await item.build();
    if (built) mediaQueue.push(built);
  }

  if (mediaQueue.length === 0) {
    const nextSkipOffset = offset + sliceToBuild.length;
    return {
      ok: true,
      done: nextSkipOffset >= pendingDescriptors.length,
      nextOffset: nextSkipOffset,
      total: allDescriptors.length,
      processed: 0,
      mediaUploaded: 0,
    };
  }

  const result = await postToAppsScript(config, {
    action: 'full_backup',
    leads: [], calls: [], attendance: [], visits: [], invoices: [],
    mediaQueue,
  });
  if (!result.ok) {
    await saveCloudBackupConfig({ lastBackupStatus: 'error', lastBackupMessage: result.error });
    return {
      ok: false,
      error: result.error,
      done: true,
      nextOffset: offset,
      total: allDescriptors.length,
      processed: 0,
    };
  }
  if (result.syncedMedia && result.syncedMedia.length > 0) {
    await recordSyncedMedia(result.syncedMedia);
  }
  const uploaded = result.syncedMedia?.length ?? 0;
  const skippedInSlice = Math.max(0, sliceToBuild.length - uploaded);
  const nextSkipOffset = offset + skippedInSlice;
  const remainingAfter = Math.max(0, pendingDescriptors.length - uploaded);
  const done = remainingAfter === 0 || nextSkipOffset >= Math.max(0, pendingDescriptors.length - uploaded);
  await saveCloudBackupConfig({
    lastBackupAt: new Date().toISOString(),
    lastBackupStatus: 'ok',
    lastBackupMessage:
      remainingAfter === 0
        ? `Backup complete (${leads.length} leads, ${calls.length} calls, ${allDescriptors.length} files)`
        : `Synced ${allDescriptors.length - remainingAfter}/${allDescriptors.length} media (${remainingAfter} left)`,
  });

  return {
    ok: true,
    done,
    nextOffset: nextSkipOffset,
    total: allDescriptors.length,
    processed: sliceToBuild.length,
    mediaUploaded: uploaded,
  };
}

/**
 * Generates ready-to-paste Google Apps Script (Code.gs) configured with the user's
 * Folder ID and secret for Per-Lead Folders + HOAS CRM Live Data Google Sheet.
 */
export function buildAppsScriptTemplate(folderId: string, secret: string): string {
  const safeFolder = (folderId || 'PASTE_YOUR_CRM_BACKUPS_FOLDER_ID').replace(/['"\\]/g, '');
  const safeSecret = (secret || 'crm_drive_sync').replace(/['"\\]/g, '');
  const safeApp = BRAND.appName.replace(/['"\\]/g, '');
  const safeFolderLabel = BRAND.driveBackupFolderName.replace(/['"\\]/g, '');
  const safeSheetName = BRAND.driveSheetName.replace(/['"\\]/g, '');
  const safeSnapPrefix = `${BRAND.exportPrefix}_CRM_Backup_`.replace(/['"\\]/g, '');

  return `// =========================================================================
// ${safeApp} -> Google Drive Live Backup (Option A: Employee -> Customer Lead)
// Folder structure directly inside "${safeFolderLabel}":
//   - <EmployeeName>/<CustomerName>_<Phone10>/
//       ├── Recordings/
//       ├── Payment_Proof_*
//       ├── Invoice_*
//       └── Lead_Summary.json
//   - Snapshots/ (CSV + Daily JSON backups)
//   - ${safeSheetName} (Google Sheet: Leads, Calls, Attendance, SiteVisits, Invoices)
// =========================================================================

var DEFAULT_FOLDER_ID = '${safeFolder}';
var BACKUP_SECRET = '${safeSecret}';

function doPost(e) {
  try {
    _EMP_CACHE = {};
    _PHONE_MAP = null;
    _SHEET_CACHE = {};
    var payload = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    if (BACKUP_SECRET && payload.secret !== BACKUP_SECRET) {
      return jsonOut({ ok: false, error: 'Invalid backup secret token.' });
    }

    var folderId = payload.folderId || DEFAULT_FOLDER_ID;
    if (!folderId || folderId.indexOf('PASTE_') === 0) {
      return jsonOut({ ok: false, error: 'Please set your Google Drive Folder ID.' });
    }

    var root = DriveApp.getFolderById(folderId);
    var snapshotsFolder = getOrCreateSubfolder(root, 'Snapshots');
    var ss = getOrCreateLiveSpreadsheet(root);

    if (payload.action === 'setup' || payload.action === 'ping') {
      var empList = payload.employees || [];
      for (var ei = 0; ei < empList.length; ei++) {
        if (empList[ei]) getOrCreateEmployeeFolder(root, empList[ei]);
      }
      return jsonOut({
        ok: true,
        folderName: root.getName(),
        folderUrl: root.getUrl(),
        spreadsheetUrl: ss.getUrl(),
      });
    }

    var syncedMedia = [];

    if (payload.action === 'sync_events') {
      var events = payload.events || [];
      for (var i = 0; i < events.length; i++) {
        var ev = events[i];
        if (!ev) continue;

        if (ev.type === 'lead' && ev.lead) {
          upsertLeadRow(ss, ev.lead, '', '');
          writeLeadSummaryFile(root, ev.lead);
        } else if (ev.type === 'call' && ev.call) {
          var driveRecUrl = ev.recordingDriveUrl || '';
          if (!driveRecUrl && ev.recordingMedia) {
            var savedRec = saveMediaIntoLeadFolder(root, ev.recordingMedia);
            if (savedRec) {
              driveRecUrl = savedRec.driveFileUrl;
              syncedMedia.push(savedRec);
            }
          }
          upsertCallRow(ss, ev.call, ev.leadName, driveRecUrl);
        } else if (ev.type === 'payment_proof' && ev.lead) {
          var proofUrl = ev.proofDriveUrl || '';
          if (!proofUrl && ev.proofMedia) {
            var savedProof = saveMediaIntoLeadFolder(root, ev.proofMedia);
            if (savedProof) {
              proofUrl = savedProof.driveFileUrl;
              syncedMedia.push(savedProof);
            }
          }
          upsertLeadRow(ss, ev.lead, proofUrl, '');
          writeLeadSummaryFile(root, ev.lead);
        } else if (ev.type === 'invoice' && ev.invoice) {
          var invProofUrl = ev.proofDriveUrl || '';
          var invFileUrl = ev.invoiceDriveUrl || '';
          if (!invProofUrl && ev.proofMedia) {
            var sp = saveMediaIntoLeadFolder(root, ev.proofMedia);
            if (sp) { invProofUrl = sp.driveFileUrl; syncedMedia.push(sp); }
          }
          if (!invFileUrl && ev.invoiceMedia) {
            var si = saveMediaIntoLeadFolder(root, ev.invoiceMedia);
            if (si) { invFileUrl = si.driveFileUrl; syncedMedia.push(si); }
          }
          upsertInvoiceRow(ss, ev.invoice, invFileUrl, invProofUrl);
        } else if (ev.type === 'visit' && ev.visit) {
          upsertVisitRow(ss, ev.visit);
        } else if (ev.type === 'attendance' && ev.record) {
          upsertAttendanceRow(ss, ev.record);
        }
      }

      return jsonOut({
        ok: true,
        folderUrl: root.getUrl(),
        spreadsheetUrl: ss.getUrl(),
        syncedMedia: syncedMedia,
      });
    }

    if (payload.action === 'full_backup') {
      var mediaQueue = payload.mediaQueue || [];
      var mediaUrlByKey = {};
      for (var m = 0; m < mediaQueue.length; m++) {
        var uploaded = saveMediaIntoLeadFolder(root, mediaQueue[m]);
        if (uploaded) {
          syncedMedia.push(uploaded);
          mediaUrlByKey[uploaded.sourceKey] = uploaded.driveFileUrl;
        }
      }

      var leads = payload.leads || [];
      for (var li = 0; li < leads.length; li++) {
        var l = leads[li];
        var pUrl = l.paymentScreenshotUrl ? (mediaUrlByKey['proof:' + l.id + ':' + l.paymentScreenshotUrl] || '') : '';
        upsertLeadRow(ss, l, pUrl, '');
        writeLeadSummaryFile(root, l);
      }

      var calls = payload.calls || [];
      for (var ci = 0; ci < calls.length; ci++) {
        var c = calls[ci];
        var recLink = c.driveUrl || (c.recordingUrl ? (mediaUrlByKey['call:' + c.id + ':' + c.recordingUrl] || '') : '');
        upsertCallRow(ss, c, c.callerName, recLink);
      }

      var attendance = payload.attendance || [];
      for (var ai = 0; ai < attendance.length; ai++) {
        upsertAttendanceRow(ss, attendance[ai]);
      }

      var visits = payload.visits || [];
      for (var vi = 0; vi < visits.length; vi++) {
        upsertVisitRow(ss, visits[vi]);
      }

      var invoices = payload.invoices || [];
      for (var ii = 0; ii < invoices.length; ii++) {
        var inv = invoices[ii];
        var iUrl = inv.invoiceUrl ? (mediaUrlByKey['invoice:' + inv.id + ':' + inv.invoiceUrl] || '') : '';
        var ipUrl = inv.paymentScreenshotUrl ? (mediaUrlByKey['proof:' + inv.leadId + ':' + inv.paymentScreenshotUrl] || '') : '';
        upsertInvoiceRow(ss, inv, iUrl, ipUrl);
      }

      var snap = payload.snapshots || {};
      if (snap.leadsCsv) replaceOrCreateFile(snapshotsFolder, 'Leads_latest.csv', snap.leadsCsv, MimeType.CSV);
      if (snap.callsCsv) replaceOrCreateFile(snapshotsFolder, 'Calls_latest.csv', snap.callsCsv, MimeType.CSV);
      if (snap.attendanceCsv) replaceOrCreateFile(snapshotsFolder, 'Attendance_latest.csv', snap.attendanceCsv, MimeType.CSV);
      if (snap.visitsCsv) replaceOrCreateFile(snapshotsFolder, 'SiteVisits_latest.csv', snap.visitsCsv, MimeType.CSV);
      if (snap.invoicesCsv) replaceOrCreateFile(snapshotsFolder, 'Invoices_latest.csv', snap.invoicesCsv, MimeType.CSV);
      if (snap.fullJson) replaceOrCreateFile(snapshotsFolder, '${safeSnapPrefix}' + (snap.date || 'latest') + '.json', snap.fullJson, MimeType.PLAIN_TEXT);

      return jsonOut({
        ok: true,
        folderUrl: root.getUrl(),
        spreadsheetUrl: ss.getUrl(),
        syncedMedia: syncedMedia,
      });
    }

    return jsonOut({ ok: false, error: 'Unknown action: ' + payload.action });
  } catch (err) {
    return jsonOut({ ok: false, error: String(err) });
  }
}

var _EMP_CACHE = {};
var _PHONE_MAP = null;
var _SHEET_CACHE = {};

function jsonOut(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function getOrCreateSubfolder(parent, name) {
  var it = parent.getFoldersByName(name);
  if (it.hasNext()) return it.next();
  return parent.createFolder(name);
}

function sanitizeAgentFolderName(rawAgent) {
  var clean = String(rawAgent || '').replace(/[\\\\/:*?"<>|#%]+/g, ' ').trim();
  if (!clean) return 'Unassigned';
  if (clean === 'Snapshots' || clean === 'Leads') return clean + '_Staff';
  return clean;
}

function getOrCreateEmployeeFolder(root, agentName) {
  var cleanEmp = sanitizeAgentFolderName(agentName);
  if (_EMP_CACHE[cleanEmp]) return _EMP_CACHE[cleanEmp];
  var folder = getOrCreateSubfolder(root, cleanEmp);
  _EMP_CACHE[cleanEmp] = folder;
  return folder;
}

function ensurePhoneFolderCache(root) {
  if (_PHONE_MAP !== null) return _PHONE_MAP;
  _PHONE_MAP = {};
  var empFolders = root.getFolders();
  while (empFolders.hasNext()) {
    var empFolder = empFolders.next();
    var empName = empFolder.getName();
    if (empName === 'Snapshots') continue;
    _EMP_CACHE[empName] = empFolder;
    var custFolders = empFolder.getFolders();
    while (custFolders.hasNext()) {
      var cf = custFolders.next();
      var cname = cf.getName();
      var m = cname.match(/_(\\d{6,15})$/);
      if (m && m[1]) {
        _PHONE_MAP[m[1]] = { folder: cf, parent: empFolder };
      }
    }
  }
  return _PHONE_MAP;
}

function getOrCreateLeadFolder(root, agentName, custName, phone) {
  var digits = String(phone || '').replace(/\\D/g, '');
  var phone10 = digits.length >= 10 ? digits.slice(-10) : digits;
  var safeCust = String(custName || 'Customer').replace(/[\\\\/:*?"<>|#%]+/g, ' ').trim().replace(/\\s+/g, '_').slice(0, 40) || 'Customer';
  var cleanEmp = sanitizeAgentFolderName(agentName);
  var targetEmpFolder = getOrCreateEmployeeFolder(root, cleanEmp);

  if (phone10) {
    var suffix = '_' + phone10;
    var cache = ensurePhoneFolderCache(root);
    var found = cache[phone10];
    if (found) {
      var cf = found.folder;
      if (cleanEmp !== 'Unassigned' && found.parent.getId() !== targetEmpFolder.getId()) {
        cf.moveTo(targetEmpFolder);
        found.parent = targetEmpFolder;
      }
      var fname = cf.getName();
      if (safeCust && safeCust !== 'Customer' && !/^\\d+$/.test(safeCust) && fname !== safeCust + suffix) {
        if (/^(Customer|\\d+|New_Inquirer|Unknown)_/.test(fname)) {
          cf.setName(safeCust + suffix);
        }
      }
      return cf;
    }
    var created = targetEmpFolder.createFolder(safeCust + suffix);
    cache[phone10] = { folder: created, parent: targetEmpFolder };
    return created;
  }
  return getOrCreateSubfolder(targetEmpFolder, safeCust || 'General_Unmatched');
}

function writeLeadSummaryFile(root, lead) {
  var folder = getOrCreateLeadFolder(root, lead.assignedAgent, lead.name, lead.phone);
  var summary = JSON.stringify({
    id: lead.id,
    name: lead.name,
    phone: lead.phone,
    email: lead.email || '',
    stage: lead.disposition || lead.status || 'new',
    source: lead.source || '',
    owner: lead.assignedAgent || '',
    propertyInterest: lead.propertyInterest || '',
    budget: lead.budget || '',
    trustScore: lead.trustScore ?? null,
    nextFollowUp: lead.nextFollowUp || null,
    paymentRef: lead.paymentRef || '',
    updatedAt: new Date().toISOString(),
  }, null, 2);
  replaceOrCreateFile(folder, 'Lead_Summary.json', summary, MimeType.PLAIN_TEXT);
}

function saveMediaIntoLeadFolder(root, media) {
  try {
    var leadFolder = getOrCreateLeadFolder(
      root,
      media.agentName || 'Unassigned',
      media.customerName,
      media.customerPhone
    );
    var targetFolder = media.kind === 'recording' ? getOrCreateSubfolder(leadFolder, 'Recordings') : leadFolder;

    var existing = targetFolder.getFilesByName(media.fileName);
    if (existing.hasNext()) {
      var ef = existing.next();
      return { sourceKey: media.sourceKey, driveFileId: ef.getId(), driveFileUrl: ef.getUrl() };
    }

    var blob = null;
    if (media.base64Data) {
      var bytes = Utilities.base64Decode(media.base64Data);
      blob = Utilities.newBlob(bytes, media.mimeType || 'application/octet-stream', media.fileName);
    } else if (media.downloadUrl) {
      var resp = UrlFetchApp.fetch(media.downloadUrl, { muteHttpExceptions: true, followRedirects: true });
      if (resp.getResponseCode() >= 200 && resp.getResponseCode() < 300) {
        blob = resp.getBlob().setName(media.fileName);
      }
    }
    if (!blob) return null;

    var created = targetFolder.createFile(blob);
    return {
      sourceKey: media.sourceKey,
      driveFileId: created.getId(),
      driveFileUrl: created.getUrl(),
    };
  } catch (e) {
    return null;
  }
}

function replaceOrCreateFile(folder, fileName, content, mimeType) {
  var it = folder.getFilesByName(fileName);
  if (it.hasNext()) {
    var existing = it.next();
    existing.setContent(content);
    return existing;
  }
  return folder.createFile(fileName, content, mimeType || MimeType.PLAIN_TEXT);
}

function getOrCreateLiveSpreadsheet(root) {
  var name = '${safeSheetName}';
  var files = root.getFilesByName(name);
  var ss = files.hasNext() ? SpreadsheetApp.openById(files.next().getId()) : null;
  if (!ss) {
    ss = SpreadsheetApp.create(name);
    var file = DriveApp.getFileById(ss.getId());
    file.moveTo(root);
  }
  ensureSheetTab(ss, 'Leads', ['Lead ID', 'Name', 'Phone', 'Email', 'Stage', 'Source', 'Owner', 'Trust', 'Follow-Up Date', 'Follow-Up Time', 'Payment Ref', 'Payment Proof Drive Link', 'Invoice Drive Link', 'Updated At']);
  ensureSheetTab(ss, 'Calls', ['Call ID', 'Timestamp', 'Customer', 'Phone', 'Agent', 'Type', 'Duration (s)', 'Ring (s)', 'Stage', 'Note', 'Recording Drive Link']);
  ensureSheetTab(ss, 'Attendance', ['ID', 'Date', 'Employee', 'Check In', 'Check Out', 'Status', 'Auto Out', 'Breaks']);
  ensureSheetTab(ss, 'SiteVisits', ['Visit ID', 'Date', 'Time', 'Customer', 'Phone', 'Assigned To', 'Status', 'Outcome', 'Notes']);
  ensureSheetTab(ss, 'Invoices', ['Invoice ID', 'Date', 'Customer', 'Phone', 'Amount', 'Payment Ref', 'Status', 'Requested By', 'Invoice Drive Link', 'Payment Proof Drive Link']);
  var def = ss.getSheetByName('Sheet1');
  if (def && ss.getSheets().length > 1) ss.deleteSheet(def);
  return ss;
}

function ensureSheetTab(ss, title, headers) {
  var sh = ss.getSheetByName(title);
  if (!sh) {
    sh = ss.insertSheet(title);
    sh.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold').setBackground('#0B1B3D').setFontColor('#FFFFFF');
    sh.setFrozenRows(1);
  }
  return sh;
}

function getSheetIndex(sheet) {
  var name = sheet.getName();
  if (_SHEET_CACHE[name]) return _SHEET_CACHE[name];
  var lastRow = sheet.getLastRow();
  var lastCol = sheet.getLastColumn();
  var rowMap = {};
  var existingRows = {};
  if (lastRow > 1 && lastCol > 0) {
    var data = sheet.getRange(2, 1, lastRow - 1, lastCol).getValues();
    for (var i = 0; i < data.length; i++) {
      var idStr = String(data[i][0] || '');
      if (idStr) {
        rowMap[idStr] = i + 2;
        existingRows[idStr] = data[i];
      }
    }
  }
  _SHEET_CACHE[name] = { rowMap: rowMap, existingRows: existingRows, nextRow: Math.max(2, lastRow + 1) };
  return _SHEET_CACHE[name];
}

function upsertRowById(sheet, idVal, rowValues, preserveColsIfEmpty) {
  var idxInfo = getSheetIndex(sheet);
  var key = String(idVal);
  var rowNum = idxInfo.rowMap[key];
  if (rowNum) {
    var existing = idxInfo.existingRows[key] || [];
    if (preserveColsIfEmpty && preserveColsIfEmpty.length > 0) {
      for (var c = 0; c < preserveColsIfEmpty.length; c++) {
        var idx = preserveColsIfEmpty[c];
        if (!rowValues[idx] && existing[idx]) {
          rowValues[idx] = existing[idx];
        }
      }
    }
    sheet.getRange(rowNum, 1, 1, rowValues.length).setValues([rowValues]);
    idxInfo.existingRows[key] = rowValues;
    return;
  }
  sheet.appendRow(rowValues);
  idxInfo.rowMap[key] = idxInfo.nextRow;
  idxInfo.existingRows[key] = rowValues;
  idxInfo.nextRow += 1;
}

function upsertLeadRow(ss, lead, proofLink, invoiceLink) {
  var sh = ss.getSheetByName('Leads');
  if (!sh) return;
  upsertRowById(sh, lead.id, [
    lead.id,
    lead.name || '',
    lead.phone || '',
    lead.email || '',
    lead.disposition || lead.status || '',
    lead.source || '',
    lead.assignedAgent || '',
    lead.trustScore != null ? lead.trustScore : '',
    (lead.nextFollowUp && lead.nextFollowUp.date) || '',
    (lead.nextFollowUp && lead.nextFollowUp.time) || '',
    lead.paymentRef || '',
    proofLink || '',
    invoiceLink || '',
    new Date().toISOString(),
  ], [11, 12]);
}

function upsertCallRow(ss, call, leadName, driveRecLink) {
  var sh = ss.getSheetByName('Calls');
  if (!sh) return;
  upsertRowById(sh, call.id, [
    call.id,
    call.timestamp || '',
    leadName || call.callerName || '',
    call.callerNumber || '',
    call.agentName || '',
    call.callType || '',
    call.durationSeconds || 0,
    call.ringDurationSeconds || 0,
    call.disposition || '',
    call.note || '',
    driveRecLink || '',
  ], [10]);
}

function upsertAttendanceRow(ss, rec) {
  var sh = ss.getSheetByName('Attendance');
  if (!sh) return;
  upsertRowById(sh, rec.id, [
    rec.id,
    rec.date || '',
    rec.userName || '',
    rec.checkInTime || '',
    rec.checkOutTime || '',
    rec.isLate ? 'Late' : 'On Time',
    rec.autoCheckedOut ? 'Yes' : 'No',
    (rec.breaks && rec.breaks.length) || 0,
  ]);
}

function upsertVisitRow(ss, v) {
  var sh = ss.getSheetByName('SiteVisits');
  if (!sh) return;
  upsertRowById(sh, v.id, [
    v.id,
    v.visitDate || '',
    v.visitTime || '',
    v.customerName || '',
    v.customerPhone || '',
    v.assignedToName || '',
    v.status || '',
    v.completionOutcome || '',
    v.feedbackNotes || '',
  ]);
}

function upsertInvoiceRow(ss, inv, invoiceDriveUrl, proofDriveUrl) {
  var sh = ss.getSheetByName('Invoices');
  if (!sh) return;
  upsertRowById(sh, inv.id, [
    inv.id,
    inv.createdAt || '',
    inv.customerName || '',
    inv.customerPhone || '',
    inv.amountLabel || '',
    inv.paymentRef || '',
    inv.status || '',
    inv.requestedByName || '',
    invoiceDriveUrl || '',
    proofDriveUrl || '',
  ], [8, 9]);
}
`;
}
