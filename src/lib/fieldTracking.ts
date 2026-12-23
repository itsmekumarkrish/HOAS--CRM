import { CRMUser, DailyRouteSummary, LocationPingEntry, LocationStatus, SiteVisit } from '@/types/crm';
import { toIstIsoDate } from '@/lib/dateFilter';

export interface EffectiveTrackingState {
  shouldTrack: boolean;
  reason: 'always_field' | 'admin_track_now' | 'assigned_visit_today' | 'off';
}

/**
 * Resolves whether an employee's Android APK should actively capture background
 * GPS pings right now, based on their 3-Mode setting:
 * - 'off': never track
 * - 'always': track whenever checked in (Admin toggle overrides if needed)
 * - 'on_demand': track ONLY when Admin/Manager flipped Track Now ON OR they have a scheduled visit today
 */
export function resolveEffectiveFieldTracking(
  user: Pick<CRMUser, 'id' | 'role' | 'fieldTrackingMode' | 'fieldTrackNow'>,
  visits: SiteVisit[] = [],
  todayIst = toIstIsoDate()
): EffectiveTrackingState {
  if (user.role === 'admin') {
    return { shouldTrack: false, reason: 'off' };
  }

  const mode = user.fieldTrackingMode || 'off';
  if (mode === 'off' && !user.fieldTrackNow) {
    return { shouldTrack: false, reason: 'off' };
  }

  if (user.fieldTrackNow) {
    return { shouldTrack: true, reason: 'admin_track_now' };
  }

  if (mode === 'always') {
    return { shouldTrack: true, reason: 'always_field' };
  }

  // 'on_demand' mode: activate automatically when employee has an active/scheduled visit today
  const hasVisitToday = visits.some(
    (v) =>
      v.assignedToId === user.id &&
      v.visitDate === todayIst &&
      (v.status === 'scheduled' || v.status === 'rescheduled')
  );
  if (hasVisitToday) {
    return { shouldTrack: true, reason: 'assigned_visit_today' };
  }

  return { shouldTrack: false, reason: 'off' };
}

export const LOCATION_STATUS_META: Record<
  LocationStatus,
  { label: string; badgeClass: string; isAlert: boolean }
> = {
  ok: {
    label: 'GPS Live',
    badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    isAlert: false,
  },
  foreground_only: {
    label: 'Screen-Only (Need Always Allow)',
    badgeClass: 'bg-amber-50 text-amber-700 border-amber-200',
    isAlert: true,
  },
  gps_off: {
    label: 'GPS Turned OFF',
    badgeClass: 'bg-rose-50 text-rose-700 border-rose-300',
    isAlert: true,
  },
  permission_denied: {
    label: 'Location Permission Denied',
    badgeClass: 'bg-rose-50 text-rose-700 border-rose-300',
    isAlert: true,
  },
  mock_gps: {
    label: 'Fake GPS Detected',
    badgeClass: 'bg-rose-600 text-white border-rose-700',
    isAlert: true,
  },
  unknown: {
    label: 'No GPS Fix Yet',
    badgeClass: 'bg-slate-100 text-slate-600 border-slate-200',
    isAlert: false,
  },
};

export function haversineDistanceMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return Math.round(R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
}

/**
 * Extracts lat/lng if a Google Maps link or raw coordinate string contains @lat,lng or q=lat,lng.
 */
export function extractCoordsFromLocationText(
  locationUrl?: string | null,
  locationAddress?: string | null
): { lat: number; lng: number } | null {
  const candidates = [locationUrl || '', locationAddress || ''];
  for (const text of candidates) {
    const atMatch = text.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/);
    if (atMatch) {
      const lat = Number(atMatch[1]);
      const lng = Number(atMatch[2]);
      if (Number.isFinite(lat) && Number.isFinite(lng)) return { lat, lng };
    }
    const qMatch = text.match(/[?&](?:q|ll|query)=(-?\d+\.\d+),(-?\d+\.\d+)/);
    if (qMatch) {
      const lat = Number(qMatch[1]);
      const lng = Number(qMatch[2]);
      if (Number.isFinite(lat) && Number.isFinite(lng)) return { lat, lng };
    }
  }
  return null;
}

/**
 * Lightweight reverse-geocoding via OpenStreetMap Nominatim (2.2s timeout, never blocks caller).
 */
export async function reverseGeocodeBestEffort(lat: number, lng: number): Promise<string> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2200);
    const res = await fetch(
      `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lng}&zoom=16&addressdetails=1`,
      {
        headers: { 'User-Agent': 'HOAS-CRM-FieldTracker/1.0' },
        signal: controller.signal,
        cache: 'no-store',
      }
    );
    clearTimeout(timer);
    if (!res.ok) return `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
    const data = (await res.json()) as {
      display_name?: string;
      address?: {
        road?: string;
        neighbourhood?: string;
        suburb?: string;
        city?: string;
        town?: string;
      };
    };
    const a = data.address;
    if (a) {
      const shortParts = [a.road, a.neighbourhood || a.suburb, a.city || a.town].filter(Boolean);
      if (shortParts.length > 0) return shortParts.join(', ');
    }
    return data.display_name ? data.display_name.slice(0, 120) : `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
  } catch {
    return `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
  }
}

export interface RouteStopEntry {
  lat: number;
  lng: number;
  addressText?: string;
  arrivedAt: string;
  departedAt: string;
  durationMinutes: number;
}

export interface ComputedDailyRoute {
  validPings: LocationPingEntry[];
  distanceMeters: number;
  durationMinutes: number;
  stops: RouteStopEntry[];
  startPing?: LocationPingEntry;
  endPing?: LocationPingEntry;
}

/** Filters raw location pings to valid travel coordinates sorted chronologically. */
export function filterValidRoutePings(pings: LocationPingEntry[]): LocationPingEntry[] {
  return pings
    .filter(
      (p) =>
        Number.isFinite(p.lat) &&
        Number.isFinite(p.lng) &&
        !(p.lat === 0 && p.lng === 0) &&
        p.eventType !== 'gps_off' &&
        p.eventType !== 'mock_detected'
    )
    .slice()
    .sort((a, b) => new Date(a.recordedAt).getTime() - new Date(b.recordedAt).getTime());
}

/** Detects stationary stops (>= 3 minutes within 80m radius) along a route. */
export function extractRouteStops(validPings: LocationPingEntry[]): RouteStopEntry[] {
  if (validPings.length < 2) return [];
  const stops: RouteStopEntry[] = [];
  let anchor = validPings[0];
  let lastInCluster = validPings[0];

  const flushCluster = () => {
    const startMs = new Date(anchor.recordedAt).getTime();
    const endMs = new Date(lastInCluster.recordedAt).getTime();
    const mins = Math.round((endMs - startMs) / 60000);
    if (mins >= 3) {
      stops.push({
        lat: anchor.lat,
        lng: anchor.lng,
        addressText: lastInCluster.addressText || anchor.addressText,
        arrivedAt: anchor.recordedAt,
        departedAt: lastInCluster.recordedAt,
        durationMinutes: mins,
      });
    }
  };

  for (let i = 1; i < validPings.length; i += 1) {
    const cur = validPings[i];
    const dist = haversineDistanceMeters(anchor.lat, anchor.lng, cur.lat, cur.lng);
    if (dist <= 80) {
      lastInCluster = cur;
    } else {
      flushCluster();
      anchor = cur;
      lastInCluster = cur;
    }
  }
  flushCluster();
  return stops;
}

/** Computes total distance traveled, active span, and stops for a day's pings. */
export function computeDailyRouteStats(pings: LocationPingEntry[]): ComputedDailyRoute {
  const validPings = filterValidRoutePings(pings);
  let distanceMeters = 0;
  for (let i = 1; i < validPings.length; i += 1) {
    const step = haversineDistanceMeters(
      validPings[i - 1].lat,
      validPings[i - 1].lng,
      validPings[i].lat,
      validPings[i].lng
    );
    // Ignore <15m stationary GPS jitter and >25km GPS jumps
    if (step >= 15 && step <= 25000) {
      distanceMeters += step;
    }
  }

  const startPing = validPings[0];
  const endPing = validPings[validPings.length - 1];
  const durationMinutes =
    startPing && endPing
      ? Math.max(
          0,
          Math.round(
            (new Date(endPing.recordedAt).getTime() - new Date(startPing.recordedAt).getTime()) /
              60000
          )
        )
      : 0;
  const stops = extractRouteStops(validPings);

  return {
    validPings,
    distanceMeters,
    durationMinutes,
    stops,
    startPing,
    endPing,
  };
}

export function buildDailyRouteSummary(
  userId: string,
  pings: LocationPingEntry[]
): DailyRouteSummary {
  const stats = computeDailyRouteStats(pings);
  return {
    userId,
    pingCount: stats.validPings.length,
    distanceMeters: stats.distanceMeters,
    durationMinutes: stats.durationMinutes,
    startAt: stats.startPing?.recordedAt,
    endAt: stats.endPing?.recordedAt,
    startAddress: stats.startPing?.addressText,
    endAddress: stats.endPing?.addressText,
    startLat: stats.startPing?.lat,
    startLng: stats.startPing?.lng,
    endLat: stats.endPing?.lat,
    endLng: stats.endPing?.lng,
    stopCount: stats.stops.length,
  };
}

/** Downsamples a day's GPS trail for lightweight multi-employee map display while preserving start & end points. */
export function downsampleRoutePoints(
  pings: LocationPingEntry[],
  maxPoints = 160
): { lat: number; lng: number; recordedAt: string }[] {
  const valid = filterValidRoutePings(pings);
  if (valid.length <= maxPoints) {
    return valid.map((p) => ({ lat: p.lat, lng: p.lng, recordedAt: p.recordedAt }));
  }
  const result: { lat: number; lng: number; recordedAt: string }[] = [];
  const step = (valid.length - 1) / (maxPoints - 1);
  for (let i = 0; i < maxPoints; i += 1) {
    const idx = i === maxPoints - 1 ? valid.length - 1 : Math.round(i * step);
    const p = valid[idx];
    result.push({ lat: p.lat, lng: p.lng, recordedAt: p.recordedAt });
  }
  return result;
}
