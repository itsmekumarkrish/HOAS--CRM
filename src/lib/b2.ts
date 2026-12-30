import {
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import type { CallLog } from '@/types/crm';

export interface B2Config {
  bucket: string;
  endpoint: string;
  endpointHost: string;
  region: string;
  keyId: string;
  appKey: string;
}

function cleanEnvValue(raw: string | undefined): string {
  if (!raw) return '';
  return raw
    .replace(/^(?:\\r|\\n|\s)+|(?:\\r|\\n|\s)+$/g, '')
    .trim();
}

function sanitizeEndpoint(raw: string | undefined): string {
  let cleaned = cleanEnvValue(raw);
  if (!cleaned) return '';

  // Guard against accidentally concatenated duplicate endpoints (e.g. "https://s3...comhttps://s3...com")
  const protoMatches = cleaned.match(/https?:\/\//gi);
  if (protoMatches && protoMatches.length > 1) {
    const secondIdx = cleaned.indexOf('http', 8);
    if (secondIdx > 0) {
      cleaned = cleaned.slice(0, secondIdx);
    }
  }

  if (!/^https?:\/\//i.test(cleaned)) {
    cleaned = `https://${cleaned}`;
  }

  try {
    const parsed = new URL(cleaned);
    return `${parsed.protocol}//${parsed.host}`;
  } catch {
    return cleaned.replace(/\/+$/, '');
  }
}

function extractRegionFromEndpoint(endpointHost: string): string {
  // Backblaze S3 endpoints look like: s3.us-east-005.backblazeb2.com
  const match = endpointHost.match(/^s3\.([a-z0-9-]+)\.backblazeb2\.com$/i);
  if (match?.[1]) return match[1].toLowerCase();
  return cleanEnvValue(process.env.B2_REGION) || 'us-east-005';
}

export function getB2Config(): B2Config | null {
  const bucket = cleanEnvValue(process.env.B2_BUCKET);
  const endpoint = sanitizeEndpoint(process.env.B2_ENDPOINT);
  const keyId = cleanEnvValue(process.env.B2_KEY_ID);
  const appKey = cleanEnvValue(process.env.B2_APP_KEY);

  if (!bucket || !endpoint || !keyId || !appKey) {
    return null;
  }

  let endpointHost = '';
  try {
    endpointHost = new URL(endpoint).hostname.toLowerCase();
  } catch {
    endpointHost = endpoint.replace(/^https?:\/\//i, '').toLowerCase();
  }

  return {
    bucket,
    endpoint,
    endpointHost,
    region: extractRegionFromEndpoint(endpointHost),
    keyId,
    appKey,
  };
}

export function isB2Configured(): boolean {
  return getB2Config() !== null;
}

let cachedClientKey = '';
let cachedClient: S3Client | null = null;

export function getB2Client(): { client: S3Client; config: B2Config } {
  const config = getB2Config();
  if (!config) {
    throw new Error('Backblaze B2 storage is not configured.');
  }

  const cacheKey = `${config.endpoint}|${config.region}|${config.keyId}|${config.appKey}`;
  if (!cachedClient || cachedClientKey !== cacheKey) {
    cachedClient = new S3Client({
      region: config.region,
      endpoint: config.endpoint,
      forcePathStyle: true,
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
      credentials: {
        accessKeyId: config.keyId,
        secretAccessKey: config.appKey,
      },
    });
    cachedClientKey = cacheKey;
  }

  return { client: cachedClient, config };
}

export function sanitizeRecordingObjectKey(rawPathname: string): string {
  const cleaned = String(rawPathname || '')
    .trim()
    .replace(/^\/+/, '')
    .replace(/\/{2,}/g, '/');

  if (
    (!cleaned.startsWith('recordings/') && !cleaned.startsWith('shop-visits/')) ||
    cleaned.includes('..') ||
    cleaned.includes('\\')
  ) {
    throw new Error('Invalid upload path.');
  }

  return cleaned;
}

export function buildB2CanonicalUrl(key: string, explicitConfig?: B2Config): string {
  const config = explicitConfig ?? getB2Config();
  const cleanKey = sanitizeRecordingObjectKey(key);
  if (!config) {
    return `b2://${cleanKey}`;
  }
  return `${config.endpoint}/${config.bucket}/${cleanKey}`;
}

export function extractB2KeyFromUrl(rawUrl?: string | null): string | null {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return null;

  if (trimmed.startsWith('b2://')) {
    const rest = trimmed.slice('b2://'.length).replace(/^\/+/, '');
    const config = getB2Config();
    if (config && rest.startsWith(`${config.bucket}/`)) {
      return rest.slice(config.bucket.length + 1);
    }
    return rest.startsWith('recordings/') || rest.startsWith('shop-visits/') ? rest : null;
  }

  if (!/^https?:\/\//i.test(trimmed)) {
    return null;
  }

  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();

    // Never treat legacy Vercel Blob or sample CDN URLs as B2 objects
    if (host.endsWith('.vercel-storage.com') || host === 'cdn.keyown.com') {
      return null;
    }

    const config = getB2Config();
    const bucket = config?.bucket || cleanEnvValue(process.env.B2_BUCKET);
    const endpointHost = config?.endpointHost || '';
    const isB2Host =
      (endpointHost && (host === endpointHost || host === `${bucket}.${endpointHost}`)) ||
      host.endsWith('.backblazeb2.com');

    if (!isB2Host) return null;

    const path = decodeURIComponent(parsed.pathname).replace(/^\/+/, '');
    if (!path) return null;

    // Virtual-hosted style: <bucket>.s3.<region>.backblazeb2.com/<key>
    if (bucket && endpointHost && host === `${bucket}.${endpointHost}`) {
      return path.includes('..') ? null : path;
    }

    // Friendly B2 native URL: f00X.backblazeb2.com/file/<bucket>/<key>
    if (bucket && path.startsWith(`file/${bucket}/`)) {
      const key = path.slice(`file/${bucket}/`.length);
      return key && !key.includes('..') ? key : null;
    }

    // Path-style S3 URL: s3.<region>.backblazeb2.com/<bucket>/<key>
    if (bucket && path.startsWith(`${bucket}/`)) {
      const key = path.slice(bucket.length + 1);
      return key && !key.includes('..') ? key : null;
    }

    return null;
  } catch {
    return null;
  }
}

export function isLegacyVercelBlobUrl(rawUrl?: string | null): boolean {
  const trimmed = String(rawUrl || '').trim();
  if (!/^https:\/\//i.test(trimmed)) return false;
  try {
    const host = new URL(trimmed).hostname.toLowerCase();
    return host.endsWith('.vercel-storage.com');
  } catch {
    return false;
  }
}

/**
 * Normalizes a recording URL before storing it in PostgreSQL:
 * - Rejects ephemeral browser blob: URLs
 * - Strips presigned X-Amz-* query strings from Backblaze B2 URLs so DB stores permanent canonical URLs
 * - Preserves legacy vercel-storage.com URLs untouched
 */
export function normalizeRecordingUrlForStorage(rawUrl?: string | null): string | null {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed || trimmed.startsWith('blob:')) return null;

  const b2Key = extractB2KeyFromUrl(trimmed);
  if (b2Key) {
    return buildB2CanonicalUrl(b2Key);
  }

  return trimmed;
}

// Quantize presigned GET signing timestamp to 4-hour UTC buckets when using default 12h expiry
// so identical objects yield stable URLs (preventing browsers from re-downloading images/audio on polls).
const PRESIGN_BUCKET_MS = 4 * 60 * 60 * 1000;
const HYDRATE_RECENT_CALL_LIMIT = 30;

export async function getPresignedDownloadUrl(
  key: string,
  options?: { expiresIn?: number; downloadFileName?: string; fresh?: boolean }
): Promise<string> {
  const { client, config } = getB2Client();
  const cleanKey = sanitizeRecordingObjectKey(key);
  const safeFileName = options?.downloadFileName
    ? options.downloadFileName.replace(/["\\\r\n]/g, '_')
    : undefined;

  const expiresIn = options?.expiresIn ?? 43200; // 12 hours
  const signingDate =
    !options?.fresh && expiresIn >= 21600
      ? new Date(Math.floor(Date.now() / PRESIGN_BUCKET_MS) * PRESIGN_BUCKET_MS)
      : undefined;

  const command = new GetObjectCommand({
    Bucket: config.bucket,
    Key: cleanKey,
    ...(safeFileName
      ? { ResponseContentDisposition: `attachment; filename="${safeFileName}"` }
      : {}),
  });

  return getSignedUrl(client, command, {
    expiresIn,
    ...(signingDate ? { signingDate } : {}),
  });
}

export async function resolveRecordingUrlForPlayback(
  rawUrl?: string | null,
  expiresIn = 43200
): Promise<string | undefined> {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return undefined;

  const b2Key = extractB2KeyFromUrl(trimmed);
  if (b2Key && isB2Configured()) {
    try {
      return await getPresignedDownloadUrl(b2Key, { expiresIn });
    } catch {
      return trimmed;
    }
  }

  // Legacy vercel-storage.com and other URLs pass through unchanged
  return trimmed;
}

export async function hydrateCallRecordingUrls(calls: CallLog[]): Promise<CallLog[]> {
  if (!calls.length || !isB2Configured()) {
    return calls;
  }

  // Only pre-sign the most recent recorded calls to avoid AWS HMAC CPU overhead on thousands
  // of historical calls during every bootstrap/sync-pulse; older calls resolve on demand via /api/recordings/play.
  let remainingPresigns = HYDRATE_RECENT_CALL_LIMIT;
  return Promise.all(
    calls.map(async (call) => {
      if (!call.recordingUrl) return call;
      const b2Key = extractB2KeyFromUrl(call.recordingUrl);
      if (!b2Key) return call;
      if (remainingPresigns <= 0) return call;
      remainingPresigns -= 1;
      try {
        const signed = await getPresignedDownloadUrl(b2Key, { expiresIn: 43200 });
        return { ...call, recordingUrl: signed };
      } catch {
        return call;
      }
    })
  );
}

export async function uploadRecordingToB2(params: {
  key: string;
  body: Buffer | Uint8Array;
  contentType: string;
}): Promise<{ key: string; canonicalUrl: string; playbackUrl: string }> {
  const { client, config } = getB2Client();
  const cleanKey = sanitizeRecordingObjectKey(params.key);

  await client.send(
    new PutObjectCommand({
      Bucket: config.bucket,
      Key: cleanKey,
      Body: params.body,
      ContentType: params.contentType,
    })
  );

  const canonicalUrl = buildB2CanonicalUrl(cleanKey, config);
  const playbackUrl = await getPresignedDownloadUrl(cleanKey);

  return {
    key: cleanKey,
    canonicalUrl,
    playbackUrl,
  };
}

export async function createPresignedRecordingUpload(params: {
  key: string;
  contentType: string;
  expiresIn?: number;
}): Promise<{
  uploadUrl: string;
  key: string;
  canonicalUrl: string;
  playbackUrl: string;
  contentType: string;
}> {
  const { client, config } = getB2Client();
  const cleanKey = sanitizeRecordingObjectKey(params.key);

  const command = new PutObjectCommand({
    Bucket: config.bucket,
    Key: cleanKey,
    ContentType: params.contentType,
  });

  const uploadUrl = await getSignedUrl(client, command, {
    expiresIn: params.expiresIn ?? 900, // 15 minutes
  });

  const canonicalUrl = buildB2CanonicalUrl(cleanKey, config);
  const playbackUrl = await getPresignedDownloadUrl(cleanKey);

  return {
    uploadUrl,
    key: cleanKey,
    canonicalUrl,
    playbackUrl,
    contentType: params.contentType,
  };
}
