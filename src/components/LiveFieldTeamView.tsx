'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Battery,
  Camera,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Download,
  ExternalLink,
  Layers,
  LocateFixed,
  MapPin,
  Maximize2,
  Minimize2,
  Navigation,
  RefreshCw,
  Route,
  ShieldAlert,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import {
  CRMUser,
  DailyRouteSummary,
  FieldTrackingMode,
  LocationPingEntry,
  ShopVisitProof,
  TeamRouteTrail,
} from '@/types/crm';
import { toIstIsoDate } from '@/lib/dateFilter';
import {
  computeDailyRouteStats,
  filterValidRoutePings,
  LOCATION_STATUS_META,
} from '@/lib/fieldTracking';
import { RUNO_DISPOSITIONS } from '@/lib/mockData';
import { formatLastSeen } from '@/lib/presence';
import UserAvatar from '@/components/UserAvatar';

type EnrichedFieldUser = CRMUser & {
  effectiveShouldTrack?: boolean;
  effectiveTrackReason?: string;
};

interface LiveFieldTeamViewProps {
  currentUser: CRMUser;
  onUserUpdated?: (updated: CRMUser) => void;
}

const TRACK_MODES: { value: FieldTrackingMode; label: string; hint: string }[] = [
  { value: 'off', label: 'OFF', hint: 'Desk only' },
  { value: 'on_demand', label: 'Smart Auto', hint: 'Visit / Toggle' },
  { value: 'always', label: 'Always Field', hint: 'Full shift' },
];

const TEAM_ROUTE_COLORS = [
  '#2563EB', // blue
  '#059669', // emerald
  '#D97706', // amber
  '#7C3AED', // violet
  '#DB2777', // pink
  '#0891B2', // cyan
  '#DC2626', // red
  '#4F46E5', // indigo
];

function computeBestFitViewport(
  points: { lat: number; lng: number }[],
  width: number,
  height: number
): { centerLat: number; centerLng: number; zoom: number } {
  if (points.length === 0) {
    return { centerLat: 12.9716, centerLng: 77.5946, zoom: 13 };
  }
  let minLat = points[0].lat;
  let maxLat = points[0].lat;
  let minLng = points[0].lng;
  let maxLng = points[0].lng;
  for (const p of points) {
    if (p.lat < minLat) minLat = p.lat;
    if (p.lat > maxLat) maxLat = p.lat;
    if (p.lng < minLng) minLng = p.lng;
    if (p.lng > maxLng) maxLng = p.lng;
  }
  const centerLat = (minLat + maxLat) / 2;
  const centerLng = (minLng + maxLng) / 2;

  if (Math.abs(maxLat - minLat) < 0.0005 && Math.abs(maxLng - minLng) < 0.0005) {
    return { centerLat, centerLng, zoom: 16 };
  }

  for (let z = 16; z >= 8; z -= 1) {
    const n = Math.pow(2, z);
    const toWorld = (lat: number, lng: number) => {
      const x = ((lng + 180) / 360) * n * 256;
      const latRad = (lat * Math.PI) / 180;
      const y = ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n * 256;
      return { x, y };
    };
    const tl = toWorld(maxLat, minLng);
    const br = toWorld(minLat, maxLng);
    if (Math.abs(br.x - tl.x) <= width * 0.72 && Math.abs(br.y - tl.y) <= height * 0.72) {
      return { centerLat, centerLng, zoom: z };
    }
  }
  return { centerLat, centerLng, zoom: 8 };
}

/**
 * Lightweight zero-dependency OpenStreetMap interactive slippy map supporting both
 * "All Team" multi-employee view and single-employee route inspection.
 */
function OsmFieldMap({
  users,
  routePings,
  teamRoutes,
  userColorMap,
  selectedUserId,
  showAllTeam,
  onSelectUser,
  googleMapsHref,
  isViewingToday,
  dateIst,
  isFullScreen = false,
  onToggleFullScreen,
}: {
  users: EnrichedFieldUser[];
  routePings: LocationPingEntry[];
  teamRoutes: TeamRouteTrail[];
  userColorMap: Map<string, string>;
  selectedUserId: string | null;
  showAllTeam: boolean;
  onSelectUser: (uid: string) => void;
  googleMapsHref?: string;
  isViewingToday: boolean;
  dateIst: string;
  isFullScreen?: boolean;
  onToggleFullScreen?: () => void;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [mapSize, setMapSize] = useState({ width: 640, height: 360 });

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const updateSize = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width >= 200 && rect.height >= 180) {
        setMapSize({ width: Math.round(rect.width), height: Math.round(rect.height) });
      }
    };
    updateSize();
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(updateSize);
      ro.observe(el);
      return () => ro.disconnect();
    }
    window.addEventListener('resize', updateSize);
    return () => window.removeEventListener('resize', updateSize);
  }, [isFullScreen]);

  const width = mapSize.width;
  const height = mapSize.height;

  const geoUsers = users.filter(
    (u) => typeof u.lastLat === 'number' && typeof u.lastLng === 'number'
  );
  const validRoutePings = filterValidRoutePings(routePings);
  const routeEndPing = validRoutePings[validRoutePings.length - 1];
  const selectedUser = geoUsers.find((u) => u.id === selectedUserId) || geoUsers[0];

  const allFitPoints = useMemo(() => {
    const pts: { lat: number; lng: number }[] = [];
    if (isViewingToday) {
      for (const u of geoUsers) {
        pts.push({ lat: u.lastLat!, lng: u.lastLng! });
      }
    }
    for (const tr of teamRoutes) {
      if (tr.points.length > 0) {
        pts.push(tr.points[0]);
        pts.push(tr.points[tr.points.length - 1]);
      }
    }
    return pts;
  }, [geoUsers, isViewingToday, teamRoutes]);

  const fitViewport = useMemo(
    () => computeBestFitViewport(allFitPoints, width, height),
    [allFitPoints, width, height]
  );

  const centerLat = showAllTeam
    ? fitViewport.centerLat
    : !isViewingToday
      ? routeEndPing?.lat ?? selectedUser?.lastLat ?? 12.9716
      : routeEndPing?.lat && selectedUserId === routeEndPing.userId
        ? routeEndPing.lat
        : selectedUser?.lastLat ?? 12.9716;
  const centerLng = showAllTeam
    ? fitViewport.centerLng
    : !isViewingToday
      ? routeEndPing?.lng ?? selectedUser?.lastLng ?? 77.5946
      : routeEndPing?.lng && selectedUserId === routeEndPing.userId
        ? routeEndPing.lng
        : selectedUser?.lastLng ?? 77.5946;

  const [zoom, setZoom] = useState(14);
  const [mapLayer, setMapLayer] = useState<'street' | 'satellite'>('street');
  const [panOffset, setPanOffset] = useState({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const dragRef = useRef<{
    active: boolean;
    pointerId: number;
    startX: number;
    startY: number;
    origPanX: number;
    origPanY: number;
    moved: number;
  }>({ active: false, pointerId: -1, startX: 0, startY: 0, origPanX: 0, origPanY: 0, moved: 0 });

  useEffect(() => {
    setPanOffset({ x: 0, y: 0 });
    setZoom(showAllTeam ? fitViewport.zoom : 16);
  }, [showAllTeam, selectedUserId, dateIst, fitViewport.zoom]);

  const n = Math.pow(2, zoom);

  const latLngToWorldPx = (lat: number, lng: number) => {
    const x = ((lng + 180) / 360) * n * 256;
    const latRad = (lat * Math.PI) / 180;
    const y =
      ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n * 256;
    return { x, y };
  };

  const baseCenterWorld = latLngToWorldPx(centerLat, centerLng);
  const centerWorld = {
    x: baseCenterWorld.x - panOffset.x,
    y: baseCenterWorld.y - panOffset.y,
  };
  const topLeftWorld = { x: centerWorld.x - width / 2, y: centerWorld.y - height / 2 };

  const startTileX = Math.floor(topLeftWorld.x / 256);
  const endTileX = Math.floor((topLeftWorld.x + width) / 256);
  const startTileY = Math.floor(topLeftWorld.y / 256);
  const endTileY = Math.floor((topLeftWorld.y + height) / 256);

  const tiles: { tx: number; ty: number; left: number; top: number }[] = [];
  for (let tx = startTileX; tx <= endTileX; tx += 1) {
    for (let ty = startTileY; ty <= endTileY; ty += 1) {
      if (ty < 0 || ty >= n) continue;
      const wrappedTx = ((tx % n) + n) % n;
      tiles.push({
        tx: wrappedTx,
        ty,
        left: tx * 256 - topLeftWorld.x,
        top: ty * 256 - topLeftWorld.y,
      });
    }
  }

  const projectPoint = (lat: number, lng: number) => {
    const w = latLngToWorldPx(lat, lng);
    return {
      left: w.x - topLeftWorld.x,
      top: w.y - topLeftWorld.y,
    };
  };

  const projectedPings = validRoutePings.map((p) => projectPoint(p.lat, p.lng));
  const routePolyline = projectedPings
    .map((pt) => `${pt.left.toFixed(1)},${pt.top.toFixed(1)}`)
    .join(' ');
  const startPoint = projectedPings[0];
  const endPoint = projectedPings.length > 0 ? projectedPings[projectedPings.length - 1] : undefined;

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button')) return;
    dragRef.current = {
      active: true,
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      origPanX: panOffset.x,
      origPanY: panOffset.y,
      moved: 0,
    };
    setIsDragging(true);
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current.active || dragRef.current.pointerId !== e.pointerId) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const scaleX = rect.width > 0 ? width / rect.width : 1;
    const scaleY = rect.height > 0 ? height / rect.height : 1;
    const dx = (e.clientX - dragRef.current.startX) * scaleX;
    const dy = (e.clientY - dragRef.current.startY) * scaleY;
    dragRef.current.moved = Math.max(dragRef.current.moved, Math.hypot(dx, dy));
    setPanOffset({
      x: dragRef.current.origPanX + dx,
      y: dragRef.current.origPanY + dy,
    });
  };

  const endDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragRef.current.active && dragRef.current.pointerId === e.pointerId) {
      dragRef.current.active = false;
      setIsDragging(false);
    }
  };

  return (
    <div
      ref={containerRef}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      className={`relative w-full ${
        isFullScreen ? 'h-full flex-1' : 'h-[320px] sm:h-[380px] rounded-2xl border border-slate-200'
      } overflow-hidden bg-slate-100 select-none touch-none ${
        isDragging ? 'cursor-grabbing' : 'cursor-grab'
      }`}
    >
      {/* Street / Satellite Tile Grid */}
      <div className="absolute inset-0">
        {tiles.map((t) => (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            key={`${mapLayer}-${zoom}-${t.tx}-${t.ty}`}
            src={
              mapLayer === 'satellite'
                ? `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${zoom}/${t.ty}/${t.tx}`
                : `https://tile.openstreetmap.org/${zoom}/${t.tx}/${t.ty}.png`
            }
            alt=""
            draggable={false}
            style={{
              position: 'absolute',
              left: `${(t.left / width) * 100}%`,
              top: `${(t.top / height) * 100}%`,
              width: `${(256 / width) * 100}%`,
              height: `${(256 / height) * 100}%`,
            }}
          />
        ))}
      </div>

      {/* All-Team Multi-Color Trails OR Selected Employee Route */}
      {showAllTeam ? (
        <svg
          viewBox={`0 0 ${width} ${height}`}
          preserveAspectRatio="none"
          className="absolute inset-0 w-full h-full pointer-events-none"
        >
          {teamRoutes.map((tr) => {
            if (tr.points.length < 2) return null;
            const color = userColorMap.get(tr.userId) || '#2563EB';
            const pts = tr.points.map((p) => projectPoint(p.lat, p.lng));
            const poly = pts.map((pt) => `${pt.left.toFixed(1)},${pt.top.toFixed(1)}`).join(' ');
            const first = pts[0];
            return (
              <g key={tr.userId}>
                <polyline
                  fill="none"
                  stroke="rgba(255,255,255,0.85)"
                  strokeWidth="5.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  points={poly}
                />
                <polyline
                  fill="none"
                  stroke={color}
                  strokeWidth="3"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  points={poly}
                />
                {first && (
                  <circle
                    cx={first.left}
                    cy={first.top}
                    r={4}
                    fill={color}
                    stroke="#ffffff"
                    strokeWidth="1.5"
                  />
                )}
              </g>
            );
          })}
        </svg>
      ) : (
        projectedPings.length >= 2 && (
          <svg
            viewBox={`0 0 ${width} ${height}`}
            preserveAspectRatio="none"
            className="absolute inset-0 w-full h-full pointer-events-none"
          >
            <polyline
              fill="none"
              stroke="rgba(255,255,255,0.85)"
              strokeWidth="6"
              strokeLinecap="round"
              strokeLinejoin="round"
              points={routePolyline}
            />
            <polyline
              fill="none"
              stroke={userColorMap.get(selectedUserId || '') || '#2563eb'}
              strokeWidth="3.5"
              strokeLinecap="round"
              strokeLinejoin="round"
              points={routePolyline}
            />
            {projectedPings.map((pt, idx) => (
              <circle
                key={idx}
                cx={pt.left}
                cy={pt.top}
                r={idx === 0 ? 4.5 : 2.8}
                fill={idx === 0 ? '#10b981' : userColorMap.get(selectedUserId || '') || '#2563eb'}
                stroke="#ffffff"
                strokeWidth="1.5"
              />
            ))}
          </svg>
        )
      )}

      {/* Historical Single-Route Start / End Markers */}
      {!showAllTeam && startPoint && validRoutePings.length >= 2 && (
        <div
          style={{
            left: `${(startPoint.left / width) * 100}%`,
            top: `${(startPoint.top / height) * 100}%`,
          }}
          className="absolute -translate-x-1/2 -translate-y-1/2 z-10 pointer-events-none flex flex-col items-center"
        >
          <span className="px-1.5 py-0.5 rounded-full bg-emerald-600 text-white text-[9px] font-extrabold shadow border border-white">
            Start
          </span>
        </div>
      )}
      {!showAllTeam && !isViewingToday && endPoint && (
        <div
          style={{
            left: `${(endPoint.left / width) * 100}%`,
            top: `${(endPoint.top / height) * 100}%`,
          }}
          className="absolute -translate-x-1/2 -translate-y-1/2 z-20 pointer-events-none flex flex-col items-center"
        >
          <span className="px-2 py-0.5 rounded-full bg-[#0B1B3D] text-white text-[9.5px] font-extrabold shadow-md border border-blue-300">
            End · {dateIst}
          </span>
        </div>
      )}

      {/* All-Team Past-Date Endpoints */}
      {showAllTeam && !isViewingToday && teamRoutes.map((tr) => {
        const emp = users.find((u) => u.id === tr.userId);
        const lastPt = tr.points[tr.points.length - 1];
        if (!emp || !lastPt) return null;
        const pt = projectPoint(lastPt.lat, lastPt.lng);
        const pctX = (pt.left / width) * 100;
        const pctY = (pt.top / height) * 100;
        if (pctX < -10 || pctX > 110 || pctY < -10 || pctY > 110) return null;
        const color = userColorMap.get(emp.id) || '#2563EB';
        return (
          <button
            key={emp.id}
            type="button"
            onClick={() => onSelectUser(emp.id)}
            style={{ left: `${pctX}%`, top: `${pctY}%` }}
            className="absolute -translate-x-1/2 -translate-y-1/2 z-20 flex flex-col items-center cursor-pointer"
          >
            <span
              style={{ backgroundColor: color }}
              className="px-2 py-0.5 rounded-full text-white text-[10px] font-extrabold shadow border border-white whitespace-nowrap mb-1"
            >
              {emp.name.split(' ')[0]}
            </span>
            <span
              style={{ backgroundColor: color }}
              className="w-4 h-4 rounded-full border-2 border-white shadow"
            />
          </button>
        );
      })}

      {/* WhatsApp / Google Style Employee Pins (Live Today View) */}
      {isViewingToday && geoUsers.map((u) => {
        const pt = projectPoint(u.lastLat!, u.lastLng!);
        const pctX = (pt.left / width) * 100;
        const pctY = (pt.top / height) * 100;
        if (pctX < -10 || pctX > 110 || pctY < -10 || pctY > 110) return null;
        const isSel = !showAllTeam && u.id === selectedUser?.id;
        const isAlert =
          u.locationStatus === 'gps_off' ||
          u.locationStatus === 'mock_gps' ||
          u.locationStatus === 'permission_denied';
        const isLiveTracking = Boolean(u.effectiveShouldTrack) && !isAlert;
        const pinColor = userColorMap.get(u.id) || '#2563EB';

        return (
          <button
            key={u.id}
            type="button"
            onClick={() => {
              onSelectUser(u.id);
              setPanOffset({ x: 0, y: 0 });
            }}
            style={{ left: `${pctX}%`, top: `${pctY}%` }}
            className={`absolute -translate-x-1/2 -translate-y-1/2 flex flex-col items-center group cursor-pointer ${
              isDragging ? '' : 'transition-all duration-700 ease-out'
            } ${isSel ? 'z-20' : 'z-10'}`}
            title={`${u.name} · ${u.lastAddress || 'GPS Pin'}`}
          >
            <div
              style={!isAlert && showAllTeam ? { borderColor: pinColor } : undefined}
              className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold shadow-md border whitespace-nowrap mb-1 transition-transform ${
                isAlert
                  ? 'bg-rose-600 text-white border-white'
                  : isSel
                    ? 'bg-[#0B1B3D] text-white border-blue-300 scale-105'
                    : 'bg-white text-slate-900 border-slate-300 group-hover:scale-105'
              }`}
            >
              {u.name.split(' ')[0]}
            </div>
            <div className="relative flex items-center justify-center">
              {isLiveTracking && (
                <span
                  className={`absolute w-11 h-11 rounded-full animate-ping ${
                    isSel ? 'bg-blue-500/35' : 'bg-emerald-500/25'
                  }`}
                />
              )}
              <div
                style={!isAlert && !isSel ? { backgroundColor: pinColor } : undefined}
                className={`relative rounded-full p-0.5 shadow-lg ${
                  isAlert
                    ? 'bg-rose-600 ring-2 ring-white'
                    : isSel
                      ? 'bg-blue-600 ring-2 ring-white scale-110'
                      : 'ring-2 ring-white'
                }`}
              >
                <UserAvatar
                  name={u.name}
                  avatar={u.avatar}
                  photoUrl={u.photoUrl}
                  sizeClass="w-8 h-8 text-[11px]"
                />
              </div>
              <span
                className={`absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full border-2 border-white ${
                  isAlert ? 'bg-rose-500' : isLiveTracking ? 'bg-emerald-500' : 'bg-slate-400'
                }`}
              />
            </div>
          </button>
        );
      })}

      {/* Top-Left Street / Satellite Switch */}
      <div className="absolute top-2.5 left-2.5 z-20 inline-flex items-center bg-white/95 rounded-xl p-0.5 shadow border border-slate-200">
        <button
          type="button"
          onClick={() => setMapLayer('street')}
          className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-extrabold cursor-pointer ${
            mapLayer === 'street' ? 'bg-[#0B1B3D] text-white' : 'text-slate-700 hover:bg-slate-100'
          }`}
        >
          <Layers className="w-3 h-3" />
          <span>Street</span>
        </button>
        <button
          type="button"
          onClick={() => setMapLayer('satellite')}
          className={`px-2 py-1 rounded-lg text-[10px] font-extrabold cursor-pointer ${
            mapLayer === 'satellite' ? 'bg-[#0B1B3D] text-white' : 'text-slate-700 hover:bg-slate-100'
          }`}
        >
          Satellite
        </button>
      </div>

      {/* Top-Right Zoom + Re-center + Full Screen Controls */}
      <div className="absolute top-2.5 right-2.5 flex flex-col gap-1 z-20">
        {onToggleFullScreen && (
          <button
            type="button"
            onClick={onToggleFullScreen}
            className="h-8 px-2.5 rounded-xl bg-[#0B1B3D]/95 hover:bg-[#163168] text-white text-[10.5px] font-extrabold inline-flex items-center gap-1 shadow border border-blue-400/30 cursor-pointer"
            title={isFullScreen ? 'Exit Full Screen' : 'View Full Screen Map'}
          >
            {isFullScreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
            <span className="hidden sm:inline">{isFullScreen ? 'Exit Full Screen' : 'Full Screen'}</span>
          </button>
        )}
        <div className="flex flex-col gap-1 items-end">
          <button
            type="button"
            onClick={() => {
              setPanOffset({ x: 0, y: 0 });
              setZoom((z) => Math.min(18, z + 1));
            }}
            className="w-8 h-8 rounded-xl bg-white/95 hover:bg-white text-slate-800 font-extrabold text-sm shadow border border-slate-200 cursor-pointer"
            title="Zoom in"
          >
            +
          </button>
          <button
            type="button"
            onClick={() => {
              setPanOffset({ x: 0, y: 0 });
              setZoom((z) => Math.max(8, z - 1));
            }}
            className="w-8 h-8 rounded-xl bg-white/95 hover:bg-white text-slate-800 font-extrabold text-sm shadow border border-slate-200 cursor-pointer"
            title="Zoom out"
          >
            −
          </button>
          <button
            type="button"
            onClick={() => {
              setPanOffset({ x: 0, y: 0 });
              setZoom(showAllTeam ? fitViewport.zoom : 16);
            }}
            className="w-8 h-8 rounded-xl bg-white/95 hover:bg-white text-blue-700 flex items-center justify-center shadow border border-slate-200 cursor-pointer"
            title={showAllTeam ? 'Fit all employees on map' : 'Re-center on live pin'}
          >
            <LocateFixed className="w-4 h-4" />
          </button>
        </div>
      </div>

      {((isViewingToday && geoUsers.length === 0 && validRoutePings.length === 0 && teamRoutes.length === 0) ||
        (!isViewingToday && validRoutePings.length === 0 && teamRoutes.length === 0)) && (
        <div className="absolute inset-0 bg-slate-900/20 backdrop-blur-[1px] flex items-center justify-center p-4">
          <div className="bg-white/95 rounded-2xl px-4 py-3 text-center shadow-lg max-w-xs border border-slate-200">
            <MapPin className="w-5 h-5 text-blue-600 mx-auto mb-1" />
            <p className="text-xs font-bold text-slate-900">
              {isViewingToday ? 'No Live Field Pins Yet' : `No Route Saved on ${dateIst}`}
            </p>
            <p className="text-[11px] text-slate-500 mt-0.5">
              {isViewingToday
                ? 'Turn ON tracking for any employee below or wait for their next field ping.'
                : 'Select an employee from Daily Travel Report below or pick another date.'}
            </p>
          </div>
        </div>
      )}

      <div className="absolute bottom-2 left-2 text-[9px] font-semibold bg-white/90 px-2 py-0.5 rounded-md text-slate-700 shadow-2xs">
        {mapLayer === 'satellite' ? '© Esri Satellite' : '© OpenStreetMap'} · Drag to pan
      </div>
      {googleMapsHref && (
        <a
          href={googleMapsHref}
          target="_blank"
          rel="noopener noreferrer"
          className="absolute bottom-2 right-2 z-20 inline-flex items-center gap-1 text-[10px] font-extrabold px-2.5 py-1 rounded-xl bg-white/95 hover:bg-white text-blue-700 border border-blue-200 shadow-sm"
        >
          <span>Google Maps</span>
          <ExternalLink className="w-2.5 h-2.5" />
        </a>
      )}
    </div>
  );
}

function pickPreferredFieldUser(
  users: EnrichedFieldUser[],
  summaries: DailyRouteSummary[] = [],
  isToday = true
): EnrichedFieldUser | undefined {
  if (!isToday) {
    const withHistoryIds = new Set(summaries.filter((s) => s.pingCount > 0).map((s) => s.userId));
    const histMatch = users.find((u) => withHistoryIds.has(u.id));
    if (histMatch) return histMatch;
  }
  return (
    users.find((u) => u.effectiveShouldTrack && typeof u.lastLat === 'number') ||
    users.find((u) => typeof u.lastLat === 'number') ||
    users.find((u) => u.effectiveShouldTrack) ||
    users[0]
  );
}

function formatDistanceLabel(meters: number): string {
  if (meters <= 0) return '0 m';
  if (meters >= 1000) return `${(meters / 1000).toFixed(1)} km`;
  return `${meters} m`;
}

function formatDurationMinutesLabel(mins: number): string {
  if (mins <= 0) return '0m';
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h === 0) return `${m}m`;
  return m > 0 ? `${h}h ${m}m` : `${h}h`;
}

function formatIstShortTime(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleTimeString('en-IN', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
}

function escapeCsvCell(val: string | number | undefined | null): string {
  const s = String(val ?? '');
  if (s.includes(',') || s.includes('"') || s.includes('\n')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function triggerCsvDownload(filename: string, headers: string[], rows: (string | number | undefined | null)[][]) {
  const lines = [headers.map(escapeCsvCell).join(','), ...rows.map((r) => r.map(escapeCsvCell).join(','))];
  const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export default function LiveFieldTeamView({
  currentUser,
  onUserUpdated,
}: LiveFieldTeamViewProps) {
  const todayIst = toIstIsoDate();
  const [dateIst, setDateIst] = useState(todayIst);
  const isViewingToday = dateIst === todayIst;
  const [users, setUsers] = useState<EnrichedFieldUser[]>([]);
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);
  const [staffFilter, setStaffFilter] = useState<'all' | 'active' | 'off'>('all');
  const [pings, setPings] = useState<LocationPingEntry[]>([]);
  const [dailySummaries, setDailySummaries] = useState<DailyRouteSummary[]>([]);
  const [teamRoutes, setTeamRoutes] = useState<TeamRouteTrail[]>([]);
  const [tamperEvents, setTamperEvents] = useState<LocationPingEntry[]>([]);
  const [proofs, setProofs] = useState<ShopVisitProof[]>([]);
  const [loading, setLoading] = useState(true);
  const [savingUserId, setSavingUserId] = useState<string | null>(null);
  const [lightboxProof, setLightboxProof] = useState<ShopVisitProof | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [routeDetailTab, setRouteDetailTab] = useState<'none' | 'stops' | 'log'>('none');
  const [showAllTeam, setShowAllTeam] = useState(true);
  const [isFullScreen, setIsFullScreen] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const lastProofFetchAtRef = useRef<number>(0);
  const userManuallySelectedRef = useRef<boolean>(false);
  const userChoseViewModeRef = useRef<boolean>(false);

  const selectUser = useCallback((uid: string) => {
    userManuallySelectedRef.current = true;
    userChoseViewModeRef.current = true;
    setShowAllTeam(false);
    setSelectedUserId(uid);
  }, []);

  const selectAllTeamView = useCallback(() => {
    userChoseViewModeRef.current = true;
    setShowAllTeam(true);
  }, []);

  useEffect(() => {
    if (!isFullScreen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsFullScreen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isFullScreen]);

  const loadData = useCallback(async (silent = false, includeProofs = !silent) => {
    if (!silent) {
      setLoading(true);
      setErrorMsg(null);
    }
    try {
      const qs = new URLSearchParams({ date: dateIst });
      if (selectedUserId) qs.set('userId', selectedUserId);
      const shouldFetchProofs = includeProofs || Date.now() - lastProofFetchAtRef.current >= 90000;
      const [locRes, proofRes] = await Promise.all([
        fetch(`/api/location/ping?${qs.toString()}`, { cache: 'no-store' }),
        shouldFetchProofs
          ? fetch('/api/visits/shop-proof', { cache: 'no-store' })
          : Promise.resolve(null),
      ]);
      const locJson = await locRes.json().catch(() => null);
      const proofJson = proofRes ? await proofRes.json().catch(() => null) : null;

      if (locRes.ok && locJson?.success) {
        const nextUsers = (locJson.users || []) as EnrichedFieldUser[];
        const nextSummaries = (locJson.dailySummaries || []) as DailyRouteSummary[];
        const nextTrails = (locJson.teamRoutes || []) as TeamRouteTrail[];
        setUsers(nextUsers);
        setPings((locJson.pings || []) as LocationPingEntry[]);
        setDailySummaries(nextSummaries);
        setTeamRoutes(nextTrails);
        setTamperEvents((locJson.tamperEvents || []) as LocationPingEntry[]);
        setNowMs(Date.now());
        setErrorMsg(null);
        const multiCount = Math.max(
          nextUsers.filter((u) => typeof u.lastLat === 'number').length,
          nextTrails.length
        );
        if (!userChoseViewModeRef.current) {
          setShowAllTeam(multiCount >= 2);
        }
        setSelectedUserId((prev) => {
          if (prev && userManuallySelectedRef.current && nextUsers.some((u) => u.id === prev)) {
            return prev;
          }
          const prevSummary = prev ? nextSummaries.find((s) => s.userId === prev) : undefined;
          if (!isViewingToday && prevSummary && prevSummary.pingCount > 0) {
            return prev;
          }
          const prevUser = prev ? nextUsers.find((u) => u.id === prev) : undefined;
          if (isViewingToday && prevUser && typeof prevUser.lastLat === 'number') {
            return prevUser.id;
          }
          return pickPreferredFieldUser(nextUsers, nextSummaries, isViewingToday)?.id || null;
        });
      } else if (!silent) {
        setErrorMsg(locJson?.error || 'Could not load field locations.');
      }

      if (proofRes?.ok && proofJson?.success) {
        lastProofFetchAtRef.current = Date.now();
        setProofs((proofJson.data || []) as ShopVisitProof[]);
      }
    } catch {
      if (!silent) {
        setErrorMsg('Network error loading live field tracking.');
      }
    } finally {
      if (!silent) {
        setLoading(false);
      }
    }
  }, [dateIst, selectedUserId]);

  useEffect(() => {
    loadData(false, true);
    const intervalId = window.setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        loadData(true, false);
      }
    }, 25000);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        loadData(true, false);
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [loadData]);

  const handleUpdateTracking = async (
    userId: string,
    patch: { fieldTrackingMode?: FieldTrackingMode; fieldTrackNow?: boolean }
  ) => {
    setSavingUserId(userId);
    try {
      const res = await fetch('/api/location/ping', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId, ...patch }),
      });
      const json = await res.json().catch(() => null);
      if (res.ok && json?.success && json.user) {
        const updated = json.user as CRMUser;
        setUsers((prev) => prev.map((u) => (u.id === userId ? { ...u, ...updated } : u)));
        onUserUpdated?.(updated);
        loadData();
      }
    } finally {
      setSavingUserId(null);
    }
  };

  const selectedUser = useMemo(
    () => users.find((u) => u.id === selectedUserId) || null,
    [users, selectedUserId]
  );

  // Only surface GPS/permission alerts for staff whose tracking is actually ON (or Fake GPS detected)
  const alertUsers = users.filter(
    (u) =>
      u.locationStatus === 'mock_gps' ||
      (Boolean(u.effectiveShouldTrack) &&
        (u.locationStatus === 'gps_off' ||
          u.locationStatus === 'permission_denied' ||
          u.locationStatus === 'foreground_only'))
  );

  const activeTrackedCount = users.filter((u) => u.effectiveShouldTrack).length;
  const offTrackedCount = users.length - activeTrackedCount;

  const filteredStaff = useMemo(() => {
    if (staffFilter === 'active') return users.filter((u) => u.effectiveShouldTrack);
    if (staffFilter === 'off') return users.filter((u) => !u.effectiveShouldTrack);
    return users;
  }, [staffFilter, users]);

  const routeStats = useMemo(() => computeDailyRouteStats(pings), [pings]);
  const validRoutePings = routeStats.validPings;
  const routeDistanceMeters = routeStats.distanceMeters;

  const summaryByUserId = useMemo(() => {
    const map = new Map<string, DailyRouteSummary>();
    for (const s of dailySummaries) map.set(s.userId, s);
    return map;
  }, [dailySummaries]);

  const pinQuickList = useMemo(
    () =>
      users.filter(
        (u) =>
          u.effectiveShouldTrack ||
          typeof u.lastLat === 'number' ||
          (summaryByUserId.get(u.id)?.pingCount ?? 0) > 0
      ),
    [summaryByUserId, users]
  );

  const userColorMap = useMemo(() => {
    const map = new Map<string, string>();
    users.forEach((u, idx) => {
      map.set(u.id, TEAM_ROUTE_COLORS[idx % TEAM_ROUTE_COLORS.length]);
    });
    return map;
  }, [users]);

  const groupedTamperAlerts = useMemo(() => {
    const map = new Map<
      string,
      { key: string; userId: string; empName: string; eventLabel: string; timeStr: string; count: number }
    >();
    for (const ev of tamperEvents) {
      const empName = users.find((u) => u.id === ev.userId)?.name?.split(' ')[0] || ev.userId;
      const timeStr = new Date(ev.recordedAt).toLocaleTimeString('en-IN', {
        timeZone: 'Asia/Kolkata',
        hour: '2-digit',
        minute: '2-digit',
      });
      const eventLabel = (ev.eventType || 'ping').replace('_', ' ');
      const key = `${ev.userId}|${eventLabel}|${timeStr}`;
      const existing = map.get(key);
      if (existing) {
        existing.count += 1;
      } else {
        map.set(key, { key, userId: ev.userId, empName, eventLabel, timeStr, count: 1 });
      }
    }
    return Array.from(map.values()).slice(0, 5);
  }, [tamperEvents, users]);

  const selectedRoutePoint = routeStats.endPing;
  const selectedGoogleMapsHref = showAllTeam
    ? undefined
    : selectedRoutePoint
      ? `https://www.google.com/maps/search/?api=1&query=${selectedRoutePoint.lat},${selectedRoutePoint.lng}`
      : selectedUser && typeof selectedUser.lastLat === 'number' && typeof selectedUser.lastLng === 'number'
        ? `https://www.google.com/maps/search/?api=1&query=${selectedUser.lastLat},${selectedUser.lastLng}`
        : undefined;

  const renderEmployeeChips = (darkSurface = false) => {
    if (pinQuickList.length === 0) return null;
    return (
      <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
        <button
          type="button"
          onClick={selectAllTeamView}
          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-extrabold border shrink-0 transition-colors cursor-pointer ${
            showAllTeam
              ? darkSurface
                ? 'bg-emerald-500 text-white border-emerald-400 shadow-2xs'
                : 'bg-[#0B1B3D] text-white border-[#0B1B3D] shadow-2xs'
              : darkSurface
                ? 'bg-white/10 text-blue-100 border-white/20 hover:bg-white/20'
                : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
          }`}
        >
          <Users className="w-3 h-3" />
          <span>All Team ({pinQuickList.length})</span>
        </button>
        {pinQuickList.map((u) => {
          const hasPin = typeof u.lastLat === 'number' && typeof u.lastLng === 'number';
          const isSel = !showAllTeam && u.id === selectedUser?.id;
          const routeColor = userColorMap.get(u.id) || '#2563EB';
          const sum = summaryByUserId.get(u.id);
          return (
            <button
              key={u.id}
              type="button"
              onClick={() => selectUser(u.id)}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold border shrink-0 transition-colors cursor-pointer ${
                isSel
                  ? darkSurface
                    ? 'bg-blue-600 text-white border-blue-400 shadow-2xs'
                    : 'bg-[#0B1B3D] text-white border-[#0B1B3D] shadow-2xs'
                  : darkSurface
                    ? 'bg-white/10 text-white border-white/20 hover:bg-white/20'
                    : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
              }`}
            >
              <span
                style={{
                  backgroundColor: hasPin
                    ? routeColor
                    : u.effectiveShouldTrack
                      ? '#F59E0B'
                      : '#CBD5E1',
                }}
                className="w-2.5 h-2.5 rounded-full border border-white shrink-0"
              />
              <span>{u.name.split(' ')[0]}</span>
              {sum && sum.distanceMeters > 0 ? (
                <span className={isSel || darkSurface ? 'text-blue-200 text-[10px]' : 'text-slate-500 text-[10px]'}>
                  · {formatDistanceLabel(sum.distanceMeters)}
                </span>
              ) : typeof u.lastBatteryPct === 'number' ? (
                <span className={isSel || darkSurface ? 'text-blue-200 text-[10px]' : 'text-slate-400 text-[10px]'}>
                  · {u.lastBatteryPct}%
                </span>
              ) : !hasPin && u.effectiveShouldTrack ? (
                <span className={isSel || darkSurface ? 'text-amber-200 text-[10px]' : 'text-slate-400 text-[10px]'}>
                  · Pending
                </span>
              ) : null}
            </button>
          );
        })}
      </div>
    );
  };

  const handleExportEmployeeRouteCsv = () => {
    if (!selectedUser || validRoutePings.length === 0) return;
    const safeName = selectedUser.name.replace(/[^a-zA-Z0-9]+/g, '_');
    const headers = [
      'Employee',
      'Date (IST)',
      'Time (IST)',
      'Event',
      'Latitude',
      'Longitude',
      'Accuracy (m)',
      'Battery %',
      'Address',
      'Google Maps Link',
    ];
    const rows = validRoutePings.map((p) => [
      selectedUser.name,
      dateIst,
      formatIstShortTime(p.recordedAt),
      p.eventType || 'ping',
      p.lat,
      p.lng,
      p.accuracyM ?? '',
      p.batteryPct ?? '',
      p.addressText || '',
      `https://www.google.com/maps/search/?api=1&query=${p.lat},${p.lng}`,
    ]);
    triggerCsvDownload(`${safeName}_Route_${dateIst}.csv`, headers, rows);
  };

  const handleExportTeamDailyCsv = () => {
    const headers = [
      'Date (IST)',
      'Employee',
      'Role',
      'Start Time',
      'End Time',
      'Duration',
      'Start Address',
      'End Address',
      'Distance (km)',
      'Distance (m)',
      'Stops (>=3m)',
      'GPS Pings',
    ];
    const rows = users.map((u) => {
      const s = summaryByUserId.get(u.id);
      return [
        dateIst,
        u.name,
        u.role,
        formatIstShortTime(s?.startAt),
        formatIstShortTime(s?.endAt),
        formatDurationMinutesLabel(s?.durationMinutes ?? 0),
        s?.startAddress || '',
        s?.endAddress || '',
        ((s?.distanceMeters ?? 0) / 1000).toFixed(2),
        s?.distanceMeters ?? 0,
        s?.stopCount ?? 0,
        s?.pingCount ?? 0,
      ];
    });
    triggerCsvDownload(`Company_Field_Travel_${dateIst}.csv`, headers, rows);
  };

  return (
    <div className="w-full max-w-6xl mx-auto space-y-3">
      {/* Compact Dark-Navy Branded Header Card */}
      <div className="bg-gradient-to-br from-[#0B1B3D] via-[#122959] to-[#163168] text-white rounded-3xl p-3.5 sm:p-4 shadow-md border border-blue-900/40 space-y-3">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2 min-w-0">
            <Navigation className="w-4 h-4 text-emerald-300 shrink-0" />
            <h2 className="text-base sm:text-lg font-extrabold tracking-tight text-white truncate">
              Field Team Live
            </h2>
            <span className="inline-flex items-center gap-1 text-[10px] font-extrabold px-2 py-0.5 rounded-full bg-emerald-500/20 border border-emerald-400/40 text-emerald-200 shrink-0">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
              Live · 25s
            </span>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <input
              type="date"
              value={dateIst}
              onChange={(e) => setDateIst(e.target.value)}
              className="h-8 rounded-xl px-2.5 text-[11px] font-bold bg-white/10 border border-white/20 text-white outline-none"
            />
            <button
              type="button"
              onClick={() => loadData(false)}
              disabled={loading}
              title="Refresh live tracking"
              aria-label="Refresh live tracking"
              className="w-8 h-8 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 text-white inline-flex items-center justify-center cursor-pointer shadow-xs shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        <div className="grid grid-cols-3 gap-2">
          <div className="bg-white/10 rounded-xl px-2.5 py-2 border border-white/15 flex items-center justify-between gap-1">
            <span className="text-[10px] font-bold text-blue-200">Active</span>
            <span className="text-sm font-extrabold text-white tabular-nums">
              {activeTrackedCount}
              <span className="text-[11px] font-semibold text-blue-200">/{users.length}</span>
            </span>
          </div>
          <div
            className={`rounded-xl px-2.5 py-2 border flex items-center justify-between gap-1 ${
              alertUsers.length > 0
                ? 'bg-amber-500/20 border-amber-300/40'
                : 'bg-white/10 border-white/15'
            }`}
          >
            <span
              className={`text-[10px] font-bold ${
                alertUsers.length > 0 ? 'text-amber-200' : 'text-blue-200'
              }`}
            >
              GPS Alerts
            </span>
            <span
              className={`text-sm font-extrabold tabular-nums ${
                alertUsers.length > 0 ? 'text-amber-200' : 'text-emerald-300'
              }`}
            >
              {alertUsers.length}
            </span>
          </div>
          <div className="bg-white/10 rounded-xl px-2.5 py-2 border border-white/15 flex items-center justify-between gap-1">
            <span className="text-[10px] font-bold text-blue-200">Selfies</span>
            <span className="text-sm font-extrabold text-white tabular-nums">
              {proofs.length}
            </span>
          </div>
        </div>
      </div>

      {errorMsg && (
        <div className="rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 px-4 py-3 text-xs font-bold flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Slim Deduplicated Active GPS Alert Strip */}
      {(alertUsers.length > 0 || groupedTamperAlerts.length > 0) && (
        <div className="bg-amber-50 border border-amber-200 rounded-2xl px-3 py-2 flex items-center justify-between gap-2 flex-wrap">
          <span className="inline-flex items-center gap-1.5 text-[11px] font-extrabold text-amber-900 shrink-0">
            <ShieldAlert className="w-3.5 h-3.5 text-amber-700 shrink-0" />
            <span>Active GPS Alert:</span>
          </span>
          <div className="flex flex-wrap items-center gap-1.5">
            {alertUsers.map((u) => {
              const isSevere =
                u.locationStatus === 'gps_off' ||
                u.locationStatus === 'mock_gps' ||
                u.locationStatus === 'permission_denied';
              const shortLabel =
                u.locationStatus === 'foreground_only'
                  ? 'Screen-Only'
                  : LOCATION_STATUS_META[u.locationStatus || 'unknown'].label;
              return (
                <button
                  key={u.id}
                  type="button"
                  onClick={() => selectUser(u.id)}
                  className={`inline-flex items-center gap-1 text-[10px] font-extrabold px-2.5 py-1 rounded-full border cursor-pointer transition-colors ${
                    isSevere
                      ? 'bg-rose-50 border-rose-300 text-rose-800 hover:bg-rose-100'
                      : 'bg-white border-amber-300 text-amber-900 hover:bg-amber-100/60'
                  }`}
                >
                  <span>{u.name.split(' ')[0]} · {shortLabel}</span>
                </button>
              );
            })}
            {groupedTamperAlerts.map((ev) => (
              <button
                key={ev.key}
                type="button"
                onClick={() => selectUser(ev.userId)}
                className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-rose-100 hover:bg-rose-200 text-rose-800 cursor-pointer"
              >
                {ev.empName} · {ev.eventLabel} ({ev.timeStr}){ev.count > 1 ? ` ×${ev.count}` : ''}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Map-First Card + Staff Controls */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5 items-start">
        <div className="lg:col-span-7 bg-white rounded-3xl border border-slate-200/90 shadow-xs p-3 sm:p-3.5 space-y-2.5">
          {renderEmployeeChips(false)}

          <OsmFieldMap
            users={users}
            routePings={pings}
            teamRoutes={teamRoutes}
            userColorMap={userColorMap}
            selectedUserId={selectedUserId}
            showAllTeam={showAllTeam}
            onSelectUser={selectUser}
            googleMapsHref={selectedGoogleMapsHref}
            isViewingToday={isViewingToday}
            dateIst={dateIst}
            onToggleFullScreen={() => setIsFullScreen(true)}
          />

          {showAllTeam && pinQuickList.length > 0 ? (
            <div className="bg-slate-50 border border-slate-200/80 rounded-2xl p-2.5 space-y-2 text-xs">
              <div className="flex items-center justify-between gap-2 px-0.5">
                <span className="font-extrabold text-slate-800 text-[11px]">
                  All Team Live Positions ({pinQuickList.length})
                </span>
                <span className="text-[10px] font-semibold text-slate-500">
                  Tap any rep to zoom &amp; view Stops / CSV
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                {pinQuickList.map((u) => {
                  const s = summaryByUserId.get(u.id);
                  const color = userColorMap.get(u.id) || '#2563EB';
                  return (
                    <button
                      key={u.id}
                      type="button"
                      onClick={() => selectUser(u.id)}
                      className="text-left bg-white hover:bg-blue-50/60 border border-slate-200/80 rounded-xl px-2.5 py-1.5 flex items-center justify-between gap-2 cursor-pointer transition-colors"
                    >
                      <div className="min-w-0 flex items-center gap-2">
                        <span
                          style={{ backgroundColor: color }}
                          className="w-2.5 h-2.5 rounded-full shrink-0"
                        />
                        <div className="min-w-0">
                          <div className="font-bold text-slate-900 text-[11px] truncate">
                            {u.name}
                          </div>
                          <div className="text-[10px] text-slate-500 truncate">
                            {s?.endAddress || u.lastAddress || 'Waiting for GPS ping'}
                          </div>
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <div className="text-[10.5px] font-extrabold text-blue-700">
                          {formatDistanceLabel(s?.distanceMeters ?? 0)}
                        </div>
                        {typeof u.lastBatteryPct === 'number' && (
                          <div className="text-[9.5px] text-slate-400">{u.lastBatteryPct}%</div>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          ) : selectedUser && (
            <div className="space-y-2">
              <div className="bg-slate-50 border border-slate-200/80 rounded-2xl p-3 space-y-2 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <UserAvatar
                      name={selectedUser.name}
                      avatar={selectedUser.avatar}
                      photoUrl={selectedUser.photoUrl}
                      sizeClass="w-8 h-8 text-[11px]"
                    />
                    <div className="min-w-0">
                      <div className="font-extrabold text-slate-900 truncate flex items-center gap-1.5">
                        <span>{selectedUser.name}</span>
                        {!isViewingToday && (
                          <span className="text-[9.5px] font-bold px-1.5 py-0.5 rounded-full bg-blue-100 text-blue-800">
                            {dateIst}
                          </span>
                        )}
                      </div>
                      <div className="text-[10px] font-semibold text-slate-500">
                        {validRoutePings.length} {validRoutePings.length === 1 ? 'ping' : 'pings'} ·{' '}
                        {formatDistanceLabel(routeDistanceMeters)}
                        {routeStats.durationMinutes > 0
                          ? ` · ${formatDurationMinutesLabel(routeStats.durationMinutes)}`
                          : ''}
                        {routeStats.stops.length > 0 ? ` · ${routeStats.stops.length} stops` : ''}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {typeof selectedUser.lastBatteryPct === 'number' && isViewingToday && (
                      <span className="inline-flex items-center gap-1 bg-white px-2 py-1 rounded-lg border border-slate-200 text-[11px] font-semibold text-slate-700">
                        <Battery className="w-3 h-3 text-emerald-600" />
                        {selectedUser.lastBatteryPct}%
                      </span>
                    )}
                    {isViewingToday && selectedUser.locationUpdatedAt && (
                      <span className="inline-flex items-center gap-1 bg-white px-2 py-1 rounded-lg border border-slate-200 text-[11px] font-semibold text-slate-700">
                        <Clock className="w-3 h-3 text-blue-600" />
                        {formatLastSeen(selectedUser.locationUpdatedAt, nowMs)}
                      </span>
                    )}
                  </div>
                </div>

                {routeStats.startPing && routeStats.endPing && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 pt-1 border-t border-slate-200/70 text-[10.5px]">
                    <div className="bg-white rounded-xl px-2.5 py-1.5 border border-slate-200/70 truncate">
                      <span className="font-extrabold text-emerald-700">Start · {formatIstShortTime(routeStats.startPing.recordedAt)}: </span>
                      <span className="text-slate-600">
                        {routeStats.startPing.addressText || `${routeStats.startPing.lat.toFixed(4)}, ${routeStats.startPing.lng.toFixed(4)}`}
                      </span>
                    </div>
                    <div className="bg-white rounded-xl px-2.5 py-1.5 border border-slate-200/70 truncate">
                      <span className="font-extrabold text-blue-700">Last · {formatIstShortTime(routeStats.endPing.recordedAt)}: </span>
                      <span className="text-slate-600">
                        {routeStats.endPing.addressText || `${routeStats.endPing.lat.toFixed(4)}, ${routeStats.endPing.lng.toFixed(4)}`}
                      </span>
                    </div>
                  </div>
                )}

                <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-200/70 flex-wrap">
                  <p className="text-[11px] text-slate-600 leading-snug min-w-0 flex-1">
                    {routeStats.endPing?.addressText ||
                      (isViewingToday ? selectedUser.lastAddress : undefined) ||
                      'No GPS pings recorded on this date'}
                  </p>
                  {validRoutePings.length > 0 && (
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          setRouteDetailTab((prev) => (prev === 'stops' ? 'none' : 'stops'))
                        }
                        className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[11px] font-bold cursor-pointer ${
                          routeDetailTab === 'stops'
                            ? 'bg-[#0B1B3D] text-white border-[#0B1B3D]'
                            : 'bg-white hover:bg-slate-100 border-slate-200 text-slate-700'
                        }`}
                      >
                        <span>Stops ({routeStats.stops.length})</span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setRouteDetailTab((prev) => (prev === 'log' ? 'none' : 'log'))
                        }
                        className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[11px] font-bold cursor-pointer ${
                          routeDetailTab === 'log'
                            ? 'bg-[#0B1B3D] text-white border-[#0B1B3D]'
                            : 'bg-white hover:bg-slate-100 border-slate-200 text-slate-700'
                        }`}
                      >
                        <span>Route Log</span>
                        {routeDetailTab === 'log' ? (
                          <ChevronUp className="w-3 h-3" />
                        ) : (
                          <ChevronDown className="w-3 h-3" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={handleExportEmployeeRouteCsv}
                        title={`Download ${selectedUser.name}'s ${dateIst} route CSV`}
                        className="inline-flex items-center gap-1 bg-white hover:bg-blue-50 px-2.5 py-1 rounded-lg border border-blue-200 text-[11px] font-bold text-blue-700 cursor-pointer"
                      >
                        <Download className="w-3 h-3" />
                        <span>CSV</span>
                      </button>
                    </div>
                  )}
                </div>
              </div>

              {routeDetailTab === 'stops' && (
                <div className="bg-slate-50 border border-slate-200/80 rounded-2xl p-2.5 max-h-56 overflow-y-auto divide-y divide-slate-200/70">
                  {routeStats.stops.length === 0 ? (
                    <div className="py-3 text-center text-[11px] text-slate-500">
                      No stationary stops (&ge; 3 mins) detected along this route yet.
                    </div>
                  ) : (
                    routeStats.stops.map((st, idx) => (
                      <div key={idx} className="py-1.5 px-1 flex items-center justify-between gap-2 text-[11px]">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 font-bold text-slate-800">
                            <span className="px-1.5 py-0.5 rounded bg-violet-100 text-violet-800 text-[10px]">
                              Stop {idx + 1} · {formatDurationMinutesLabel(st.durationMinutes)}
                            </span>
                            <span className="text-[10px] text-slate-500">
                              {formatIstShortTime(st.arrivedAt)} – {formatIstShortTime(st.departedAt)}
                            </span>
                          </div>
                          <p className="text-[10px] text-slate-600 truncate mt-0.5">
                            {st.addressText || `${st.lat.toFixed(5)}, ${st.lng.toFixed(5)}`}
                          </p>
                        </div>
                        <a
                          href={`https://www.google.com/maps/search/?api=1&query=${st.lat},${st.lng}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="shrink-0 text-[10px] font-bold text-blue-600 hover:underline"
                        >
                          Map
                        </a>
                      </div>
                    ))
                  )}
                </div>
              )}

              {routeDetailTab === 'log' && pings.length > 0 && (
                <div className="bg-slate-50 border border-slate-200/80 rounded-2xl p-2.5 max-h-56 overflow-y-auto divide-y divide-slate-200/70">
                  {[...pings].reverse().map((p) => {
                    const timeStr = new Date(p.recordedAt).toLocaleTimeString('en-IN', {
                      timeZone: 'Asia/Kolkata',
                      hour: '2-digit',
                      minute: '2-digit',
                      second: '2-digit',
                    });
                    const hasCoords = typeof p.lat === 'number' && typeof p.lng === 'number';
                    return (
                      <div key={p.id} className="py-1.5 px-1 flex items-center justify-between gap-2 text-[11px]">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 font-bold text-slate-800">
                            <span>{timeStr}</span>
                            <span className="text-[9px] font-semibold uppercase px-1.5 py-0.5 rounded bg-slate-200/70 text-slate-700">
                              {(p.eventType || 'ping').replace('_', ' ')}
                            </span>
                            {typeof p.accuracyM === 'number' && (
                              <span className="text-[10px] font-medium text-slate-500">±{p.accuracyM}m</span>
                            )}
                            {typeof p.batteryPct === 'number' && (
                              <span className="text-[10px] font-medium text-emerald-700">{p.batteryPct}%</span>
                            )}
                          </div>
                          <p className="text-[10px] text-slate-600 truncate">
                            {p.addressText || (hasCoords ? `${p.lat.toFixed(5)}, ${p.lng.toFixed(5)}` : 'No coordinates')}
                          </p>
                        </div>
                        {hasCoords && (
                          <a
                            href={`https://www.google.com/maps/search/?api=1&query=${p.lat},${p.lng}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="shrink-0 text-[10px] font-bold text-blue-600 hover:underline"
                          >
                            Map
                          </a>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Right: Per-Employee 3-Mode Toggle + Track Now */}
        <div className="lg:col-span-5 bg-white rounded-3xl border border-slate-200/90 shadow-sm p-3.5 sm:p-4 space-y-3">
          <div className="flex items-start justify-between gap-2 flex-wrap">
            <div>
              <h3 className="text-sm font-extrabold text-slate-900">
                Field Tracking Controls ({currentUser.role === 'admin' ? 'All Staff' : 'Your Team'})
              </h3>
              <p className="text-[11px] text-slate-500">
                Flip <strong>Track Now</strong> ON anytime a rep goes on a field visit
              </p>
            </div>
            <div className="inline-flex items-center bg-slate-100 p-0.5 rounded-xl border border-slate-200 text-[10px] font-bold">
              {(
                [
                  { id: 'all', label: `All (${users.length})` },
                  { id: 'active', label: `Active (${activeTrackedCount})` },
                  { id: 'off', label: `OFF (${offTrackedCount})` },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setStaffFilter(tab.id)}
                  className={`px-2 py-1 rounded-lg cursor-pointer transition-colors ${
                    staffFilter === tab.id
                      ? 'bg-white text-slate-900 shadow-2xs'
                      : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2.5 lg:max-h-[480px] lg:overflow-y-auto lg:pr-1">
            {filteredStaff.map((u) => {
              const locMeta = LOCATION_STATUS_META[u.locationStatus || 'unknown'];
              const isSaving = savingUserId === u.id;
              const isSelected = u.id === selectedUser?.id;
              const isTracked = Boolean(u.effectiveShouldTrack);
              const showLocBadge = isTracked || u.locationStatus === 'mock_gps';
              const hasLastSeen = Boolean(u.locationUpdatedAt);

              return (
                <div
                  key={u.id}
                  onClick={() => selectUser(u.id)}
                  className={`rounded-2xl border p-3 space-y-2.5 cursor-pointer transition-colors ${
                    isSelected
                      ? 'border-blue-400 bg-blue-50/40'
                      : 'border-slate-200 hover:border-slate-300 bg-slate-50/40'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <UserAvatar
                        name={u.name}
                        avatar={u.avatar}
                        photoUrl={u.photoUrl}
                        sizeClass="w-8 h-8 text-[11px]"
                      />
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="text-xs font-extrabold text-slate-900 truncate">
                            {u.name}
                          </span>
                          {showLocBadge ? (
                            <span
                              className={`inline-block text-[9px] font-bold px-1.5 py-0.5 rounded-full border ${locMeta.badgeClass}`}
                            >
                              {locMeta.label}
                            </span>
                          ) : (
                            <span className="inline-block text-[9px] font-bold px-1.5 py-0.5 rounded-full border bg-slate-100 text-slate-500 border-slate-200">
                              Desk Only
                            </span>
                          )}
                        </div>
                        <div className="text-[10px] text-slate-500 truncate mt-0.5">
                          {u.lastAddress
                            ? `${u.lastAddress}${hasLastSeen ? ` · ${formatLastSeen(u.locationUpdatedAt, nowMs)}` : ''}`
                            : hasLastSeen
                              ? `App synced ${formatLastSeen(u.locationUpdatedAt, nowMs)}`
                              : 'App not checked in yet'}
                          {typeof u.lastBatteryPct === 'number' ? ` · ${u.lastBatteryPct}%` : ''}
                        </div>
                      </div>
                    </div>

                    {/* Quick Track Now ON/OFF */}
                    <button
                      type="button"
                      disabled={isSaving}
                      onClick={(e) => {
                        e.stopPropagation();
                        handleUpdateTracking(u.id, { fieldTrackNow: !u.fieldTrackNow });
                      }}
                      className={`px-2.5 py-1.5 rounded-xl text-[11px] font-extrabold border transition-colors cursor-pointer shrink-0 ${
                        u.fieldTrackNow
                          ? 'bg-emerald-600 text-white border-emerald-600 shadow-2xs'
                          : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      {u.fieldTrackNow ? 'Track Now: ON' : 'Track Now'}
                    </button>
                  </div>

                  {/* 3-Mode Selector */}
                  <div className="grid grid-cols-3 gap-1 bg-slate-100 p-0.5 rounded-xl border border-slate-200">
                    {TRACK_MODES.map((m) => {
                      const active = (u.fieldTrackingMode || 'off') === m.value;
                      return (
                        <button
                          key={m.value}
                          type="button"
                          disabled={isSaving}
                          onClick={(e) => {
                            e.stopPropagation();
                            handleUpdateTracking(u.id, { fieldTrackingMode: m.value });
                          }}
                          className={`py-1 px-1.5 rounded-lg text-[10px] font-bold transition-all cursor-pointer ${
                            active
                              ? 'bg-[#0B1B3D] text-white shadow-2xs'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          {m.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Date-Wise & Employee-Wise Daily Travel Summary */}
      <div className="bg-white rounded-3xl border border-slate-200/90 shadow-xs p-3.5 sm:p-4 space-y-3">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2 min-w-0">
            <Route className="w-4 h-4 text-blue-600 shrink-0" />
            <div className="min-w-0">
              <h3 className="text-sm font-extrabold text-slate-900">
                Daily Travel Report · {dateIst}
              </h3>
              <p className="text-[11px] text-slate-500">
                Saved GPS distance &amp; travel hours per employee (tap a rep to view route)
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleExportTeamDailyCsv}
            disabled={users.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#0B1B3D] hover:bg-[#163168] disabled:opacity-50 text-white text-[11px] font-bold cursor-pointer shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export Team CSV</span>
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
          {users.map((u) => {
            const s = summaryByUserId.get(u.id);
            const hasRoute = (s?.pingCount ?? 0) > 0;
            const isSel = u.id === selectedUser?.id;
            return (
              <button
                key={u.id}
                type="button"
                onClick={() => selectUser(u.id)}
                className={`text-left rounded-2xl border p-3 transition-colors cursor-pointer space-y-1.5 ${
                  isSel
                    ? 'border-blue-400 bg-blue-50/50'
                    : hasRoute
                      ? 'border-slate-200 bg-slate-50/70 hover:border-slate-300'
                      : 'border-slate-200/70 bg-white opacity-75 hover:opacity-100'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <UserAvatar
                      name={u.name}
                      avatar={u.avatar}
                      photoUrl={u.photoUrl}
                      sizeClass="w-7 h-7 text-[10px]"
                    />
                    <span className="text-xs font-extrabold text-slate-900 truncate">
                      {u.name}
                    </span>
                  </div>
                  <span
                    className={`text-[11px] font-extrabold px-2 py-0.5 rounded-full ${
                      hasRoute
                        ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                        : 'bg-slate-100 text-slate-500'
                    }`}
                  >
                    {hasRoute ? formatDistanceLabel(s?.distanceMeters ?? 0) : '0 pings'}
                  </span>
                </div>
                {hasRoute ? (
                  <div className="text-[10.5px] text-slate-600 space-y-0.5">
                    <div className="font-semibold text-slate-700">
                      {formatIstShortTime(s?.startAt)} → {formatIstShortTime(s?.endAt)} ·{' '}
                      {s?.pingCount} pings · {s?.stopCount ?? 0} stops
                    </div>
                    <div className="truncate text-slate-500">
                      {s?.endAddress || s?.startAddress || 'GPS route saved'}
                    </div>
                  </div>
                ) : (
                  <div className="text-[10px] text-slate-400">No travel route saved on {dateIst}</div>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Live Field Visit Selfie Verification Feed */}
      <div className="bg-white rounded-3xl border border-slate-200/90 shadow-xs p-3.5 sm:p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Camera className="w-4 h-4 text-violet-600 shrink-0" />
            <div className="min-w-0">
              <h3 className="text-sm font-extrabold text-slate-900">
                Field Visit Selfies
              </h3>
              <p className="text-[11px] text-slate-500 truncate">
                Camera-only proofs with verified GPS &amp; server IST time
              </p>
            </div>
          </div>
          <span className="inline-flex items-center px-2.5 py-1 rounded-full bg-violet-50 border border-violet-200 text-violet-700 text-[10px] font-extrabold shrink-0">
            {proofs.length} today
          </span>
        </div>

        {proofs.length > 0 && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {proofs.map((p) => {
              const verColor =
                p.verificationStatus === 'verified'
                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                  : p.verificationStatus === 'nearby'
                    ? 'bg-amber-50 text-amber-700 border-amber-200'
                    : 'bg-rose-50 text-rose-700 border-rose-300';
              const verText =
                p.verificationStatus === 'verified'
                  ? 'Verified GPS'
                  : p.verificationStatus === 'nearby'
                    ? `Nearby (${p.distanceFromTargetM}m)`
                    : p.verificationStatus === 'mock_flagged'
                      ? 'Fake GPS Flagged'
                      : `Mismatch (${p.distanceFromTargetM ?? '?'}m)`;
              const istTime = new Date(p.serverVerifiedAt).toLocaleString('en-IN', {
                timeZone: 'Asia/Kolkata',
                day: '2-digit',
                month: 'short',
                hour: '2-digit',
                minute: '2-digit',
              });

              return (
                <div
                  key={p.id}
                  className="rounded-2xl border border-slate-200 overflow-hidden bg-white shadow-2xs flex flex-col"
                >
                  <button
                    type="button"
                    onClick={() => setLightboxProof(p)}
                    className="relative h-44 w-full bg-slate-100 overflow-hidden cursor-pointer group"
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={p.photoUrl}
                      alt={p.shopName}
                      className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                    />
                    <span
                      className={`absolute top-2 left-2 text-[10px] font-extrabold px-2 py-0.5 rounded-full border shadow-sm inline-flex items-center gap-1 ${verColor}`}
                    >
                      <CheckCircle2 className="w-3 h-3" />
                      {verText}
                    </span>
                    <span className="absolute bottom-2 right-2 text-[10px] font-bold px-2 py-0.5 rounded-lg bg-slate-900/80 text-white">
                      {istTime} IST
                    </span>
                  </button>

                  <div className="p-3 space-y-1.5 text-xs flex-1 flex flex-col justify-between">
                    <div>
                      <div className="font-extrabold text-slate-900 truncate">{p.shopName}</div>
                      <div className="text-[11px] text-slate-500 flex items-center gap-1.5 mt-0.5">
                        <UserCheck className="w-3 h-3 text-blue-600 shrink-0" />
                        <span className="font-semibold text-slate-700">{p.userName}</span>
                        {p.contactNumber && <span>· {p.contactNumber}</span>}
                      </div>
                      {p.outcome && RUNO_DISPOSITIONS[p.outcome] && (
                        <span
                          className={`inline-block mt-1 text-[10px] font-bold px-2 py-0.5 rounded-full border ${RUNO_DISPOSITIONS[p.outcome].badge}`}
                        >
                          {RUNO_DISPOSITIONS[p.outcome].label}
                        </span>
                      )}
                      {p.notes && <p className="text-[11px] text-slate-600 mt-1 line-clamp-2">{p.notes}</p>}
                    </div>

                    <div className="pt-2 border-t border-slate-100 flex items-center justify-between gap-2 text-[10px] text-slate-500">
                      <span className="truncate">{p.addressText || `${p.lat.toFixed(4)}, ${p.lng.toFixed(4)}`}</span>
                      <a
                        href={`https://www.google.com/maps/search/?api=1&query=${p.lat},${p.lng}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="shrink-0 font-bold text-blue-600 hover:underline inline-flex items-center gap-0.5"
                      >
                        <MapPin className="w-3 h-3" />
                        Map
                      </a>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
      {/* Full Screen Desktop & Mobile Live Team Map Overlay */}
      {isFullScreen && (
        <div className="fixed inset-0 z-[85] bg-slate-950 flex flex-col">
          {/* Full Screen Top Toolbar */}
          <div className="bg-gradient-to-r from-[#0B1B3D] via-[#122959] to-[#163168] text-white px-3.5 sm:px-5 py-2.5 border-b border-blue-900/60 flex flex-wrap items-center justify-between gap-2.5 shrink-0">
            <div className="flex items-center gap-2.5 min-w-0">
              <Navigation className="w-4 h-4 text-emerald-300 shrink-0" />
              <span className="font-extrabold text-sm sm:text-base truncate">
                Live Field Map · {dateIst}
              </span>
              <span className="inline-flex items-center gap-1 text-[10px] font-extrabold px-2 py-0.5 rounded-full bg-emerald-500/20 border border-emerald-400/40 text-emerald-200 shrink-0">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                Live
              </span>
            </div>

            <div className="flex-1 min-w-[200px] max-w-2xl">
              {renderEmployeeChips(true)}
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <input
                type="date"
                value={dateIst}
                onChange={(e) => setDateIst(e.target.value)}
                className="h-8 rounded-xl px-2.5 text-[11px] font-bold bg-white/10 border border-white/20 text-white outline-none"
              />
              <button
                type="button"
                onClick={() => loadData(false)}
                disabled={loading}
                className="h-8 px-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 text-white text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
                <span className="hidden sm:inline">Refresh</span>
              </button>
              <button
                type="button"
                onClick={() => setIsFullScreen(false)}
                className="h-8 px-3 rounded-xl bg-white text-slate-900 hover:bg-slate-100 text-[11px] font-extrabold inline-flex items-center gap-1 cursor-pointer"
              >
                <Minimize2 className="w-3.5 h-3.5" />
                <span>Exit Full Screen</span>
              </button>
            </div>
          </div>

          {/* Full Viewport Map Canvas */}
          <div className="relative flex-1 min-h-0 flex flex-col">
            <OsmFieldMap
              users={users}
              routePings={pings}
              teamRoutes={teamRoutes}
              userColorMap={userColorMap}
              selectedUserId={selectedUserId}
              showAllTeam={showAllTeam}
              onSelectUser={selectUser}
              googleMapsHref={selectedGoogleMapsHref}
              isViewingToday={isViewingToday}
              dateIst={dateIst}
              isFullScreen
              onToggleFullScreen={() => setIsFullScreen(false)}
            />
          </div>

          {/* Slim Floating Bottom Staff Travel HUD */}
          {pinQuickList.length > 0 && (
            <div className="bg-slate-900/95 border-t border-slate-800 px-3.5 py-2.5 flex items-center gap-2 overflow-x-auto no-scrollbar shrink-0">
              {pinQuickList.map((u) => {
                const s = summaryByUserId.get(u.id);
                const color = userColorMap.get(u.id) || '#2563EB';
                const isSel = !showAllTeam && u.id === selectedUser?.id;
                return (
                  <button
                    key={u.id}
                    type="button"
                    onClick={() => selectUser(u.id)}
                    className={`shrink-0 rounded-xl border px-3 py-1.5 text-left transition-colors cursor-pointer min-w-[200px] ${
                      isSel
                        ? 'bg-blue-600/25 border-blue-400 text-white'
                        : 'bg-slate-800/80 border-slate-700 text-slate-100 hover:bg-slate-800'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-xs font-extrabold">
                      <span className="inline-flex items-center gap-1.5 truncate">
                        <span style={{ backgroundColor: color }} className="w-2.5 h-2.5 rounded-full shrink-0" />
                        <span className="truncate">{u.name}</span>
                      </span>
                      <span className="text-[10px] font-bold text-emerald-300 shrink-0">
                        {formatDistanceLabel(s?.distanceMeters ?? 0)}
                      </span>
                    </div>
                    <div className="text-[10px] text-slate-300 truncate mt-0.5">
                      {s?.endAddress || u.lastAddress || 'Waiting for GPS ping'}
                      {typeof u.lastBatteryPct === 'number' ? ` · ${u.lastBatteryPct}%` : ''}
                      {isViewingToday && u.locationUpdatedAt
                        ? ` · ${formatLastSeen(u.locationUpdatedAt, nowMs)}`
                        : ''}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      {lightboxProof && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setLightboxProof(null)}
        >
          <div
            className="bg-white rounded-3xl max-w-lg w-full overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-4 py-3 bg-[#0B1B3D] text-white">
              <div>
                <div className="font-extrabold text-sm">{lightboxProof.shopName}</div>
                <div className="text-[11px] text-blue-200">
                  {lightboxProof.userName} · {new Date(lightboxProof.serverVerifiedAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST
                </div>
              </div>
              <button
                type="button"
                onClick={() => setLightboxProof(null)}
                className="p-1.5 rounded-xl bg-white/10 hover:bg-white/20 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={lightboxProof.photoUrl} alt={lightboxProof.shopName} className="w-full max-h-[65vh] object-contain bg-slate-900" />
            <div className="p-3.5 text-xs text-slate-600 flex items-center justify-between gap-2">
              <span>{lightboxProof.addressText}</span>
              <a
                href={`https://www.google.com/maps/search/?api=1&query=${lightboxProof.lat},${lightboxProof.lng}`}
                target="_blank"
                rel="noopener noreferrer"
                className="shrink-0 font-bold text-blue-600 underline"
              >
                Open Google Maps
              </a>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
