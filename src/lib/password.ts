import crypto from 'crypto';

export function hashPassword(plain: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(plain, salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

export function verifyPassword(plain: string, stored: string): boolean {
  if (!stored) return false;
  if (stored.startsWith('scrypt$')) {
    const parts = stored.split('$');
    if (parts.length !== 3) return false;
    const [, salt, hashHex] = parts;
    const expectedBuf = Buffer.from(hashHex, 'hex');
    const actualBuf = crypto.scryptSync(plain, salt, 64);
    if (expectedBuf.length !== actualBuf.length) return false;
    return crypto.timingSafeEqual(expectedBuf, actualBuf);
  }
  const a = Buffer.from(plain, 'utf8');
  const b = Buffer.from(stored, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function getVaultKey(): Buffer | null {
  const secret =
    process.env.AUTH_SECRET ||
    process.env.VAPID_PRIVATE_KEY ||
    process.env.DATABASE_URL ||
    '';
  if (!secret) return null;
  return crypto.createHash('sha256').update(`hoas-admin-pwd-vault:${secret}`).digest();
}

/**
 * Encrypts a user password with AES-256-GCM so Admins can still view/copy credentials
 * in User Management while keeping `crm_users.password` as a one-way scrypt hash.
 */
export function encryptPasswordForAdmin(plain: string): string | null {
  if (!plain) return null;
  const key = getVaultKey();
  if (!key) return null;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('base64url')}:${tag.toString('base64url')}:${encrypted.toString('base64url')}`;
}

export function decryptPasswordForAdmin(blob?: string | null): string {
  if (!blob || !blob.startsWith('v1:')) return '';
  const key = getVaultKey();
  if (!key) return '';
  try {
    const [, ivB64, tagB64, encB64] = blob.split(':');
    if (!ivB64 || !tagB64 || !encB64) return '';
    const decipher = crypto.createDecipheriv(
      'aes-256-gcm',
      key,
      Buffer.from(ivB64, 'base64url')
    );
    decipher.setAuthTag(Buffer.from(tagB64, 'base64url'));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(encB64, 'base64url')),
      decipher.final(),
    ]);
    return decrypted.toString('utf8');
  } catch {
    return '';
  }
}
