/**
 * Normalizes and validates pasted Google Maps links so unsafe schemes (e.g. javascript:)
 * are stripped and links lacking https:// (like maps.app.goo.gl/...) still resolve cleanly.
 */
export function sanitizeMapUrl(raw?: string | null): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;

  const candidate = /^(https?:|geo:)/i.test(trimmed)
    ? trimmed
    : /^(maps\.|www\.google\.com\/maps|goo\.gl\/maps)/i.test(trimmed)
    ? `https://${trimmed}`
    : '';

  if (!candidate) return undefined;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:' || parsed.protocol === 'geo:') {
      return parsed.toString();
    }
    return undefined;
  } catch {
    return undefined;
  }
}

/**
 * Returns a safe Google Maps navigation URL from a pasted link or fallback text address.
 */
export function buildVisitMapHref(
  locationUrl?: string | null,
  locationAddress?: string | null
): string | undefined {
  const safeUrl = sanitizeMapUrl(locationUrl);
  if (safeUrl) return safeUrl;
  const cleanAddr = locationAddress?.trim();
  if (!cleanAddr) return undefined;
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(cleanAddr)}`;
}
