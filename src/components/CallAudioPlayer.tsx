'use client';

import React, { useState, useRef, useEffect, useCallback } from 'react';
import { Play, Pause, Download, VolumeX, Loader2 } from 'lucide-react';

interface ActivePlayerEntry {
  id: number;
  pause: () => void;
}

let nextPlayerId = 1;
let activeGlobalPlayer: ActivePlayerEntry | null = null;

function claimGlobalAudioPlayback(id: number, pause: () => void) {
  if (activeGlobalPlayer && activeGlobalPlayer.id !== id) {
    activeGlobalPlayer.pause();
  }
  activeGlobalPlayer = { id, pause };
}

function releaseGlobalAudioPlayback(id: number) {
  if (activeGlobalPlayer?.id === id) {
    activeGlobalPlayer = null;
  }
}

interface CallAudioPlayerProps {
  recordingUrl?: string;
  durationSeconds?: number;
  fileName?: string;
  compact?: boolean;
}

function isPresignedB2UrlStillValid(rawUrl: string): boolean {
  if (!rawUrl.includes('backblazeb2.com')) return true;
  if (!rawUrl.includes('X-Amz-Signature=')) return false;
  try {
    const u = new URL(rawUrl);
    const amzDate = u.searchParams.get('X-Amz-Date') || '';
    const amzExpires = Number(u.searchParams.get('X-Amz-Expires') || '0');
    const m = amzDate.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/);
    if (!m || !Number.isFinite(amzExpires) || amzExpires <= 0) return false;
    const signedAtMs = Date.UTC(
      Number(m[1]),
      Number(m[2]) - 1,
      Number(m[3]),
      Number(m[4]),
      Number(m[5]),
      Number(m[6])
    );
    // Refresh if within 5 minutes of expiry
    return Date.now() < signedAtMs + amzExpires * 1000 - 300_000;
  } catch {
    return false;
  }
}

function resolveDownloadFileName(rawFileName: string, sourceUrl?: string): string {
  const cleanName = (rawFileName || 'Call_Recording.m4a').trim() || 'Call_Recording.m4a';
  if (!sourceUrl) return cleanName;
  const cleanPath = sourceUrl.split('?')[0].split('#')[0];
  const match = cleanPath.match(/\.(m4a|mp3|wav|ogg|webm|aac|3gp|amr|awb)$/i);
  if (!match) return cleanName;
  const actualExt = match[1].toLowerCase();
  if (/\.[a-z0-9]{2,5}$/i.test(cleanName)) {
    return cleanName.replace(/\.[a-z0-9]{2,5}$/i, `.${actualExt}`);
  }
  return `${cleanName}.${actualExt}`;
}

function isAmrAudioReference(fileName: string, sourceUrl?: string): boolean {
  const urlPath = (sourceUrl || '').split('?')[0].split('#')[0].toLowerCase();
  const cleanName = (fileName || '').trim().toLowerCase();
  return (
    urlPath.endsWith('.amr') ||
    urlPath.endsWith('.awb') ||
    cleanName.endsWith('.amr') ||
    cleanName.endsWith('.awb')
  );
}

function encodePcm16Wav(samples: Float32Array, sampleRate = 8000): Blob {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);
  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i += 1) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + samples.length * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, samples.length * 2, true);
  let offset = 44;
  for (let i = 0; i < samples.length; i += 1) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
    offset += 2;
  }
  return new Blob([buffer], { type: 'audio/wav' });
}

async function decodeAmrToWavUrl(targetUrl: string, rawRecordingUrl?: string): Promise<string> {
  let arrayBuffer: ArrayBuffer | null = null;
  try {
    const directRes = await fetch(targetUrl, { cache: 'no-store' });
    if (directRes.ok) {
      arrayBuffer = await directRes.arrayBuffer();
    }
  } catch {
    // Fall back to same-origin proxy when external bucket CORS blocks direct fetch
  }

  if (!arrayBuffer && rawRecordingUrl) {
    const proxyRes = await fetch(
      `/api/recordings/play?url=${encodeURIComponent(rawRecordingUrl)}&proxy=1`,
      { cache: 'no-store' }
    );
    if (proxyRes.ok) {
      arrayBuffer = await proxyRes.arrayBuffer();
    }
  }

  if (!arrayBuffer) {
    throw new Error('Could not fetch AMR recording');
  }

  const { default: decodeAmr } = await import('@audio/decode-amr');
  const { channelData, sampleRate } = await decodeAmr(arrayBuffer);
  const samples = channelData?.[0];
  if (!samples || samples.length === 0) {
    throw new Error('Unsupported or empty AMR audio');
  }
  return URL.createObjectURL(encodePcm16Wav(samples, sampleRate || 8000));
}

export default function CallAudioPlayer({
  recordingUrl,
  durationSeconds = 0,
  fileName = 'Call_Recording.m4a',
  compact = false,
}: CallAudioPlayerProps) {
  const [isPlaying, setIsPlaying] = useState(false);
  const [isDecoding, setIsDecoding] = useState(false);
  const [isDownloading, setIsDownloading] = useState(false);
  const [audioError, setAudioError] = useState(false);
  const [activeUrl, setActiveUrl] = useState<string | undefined>(recordingUrl);
  const [retriedSign, setRetriedSign] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [playbackRate, setPlaybackRate] = useState<1 | 1.25 | 1.5 | 2>(1);
  const [totalDuration, setTotalDuration] = useState<number>(
    durationSeconds > 0 ? durationSeconds : 0
  );
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const decodedWavUrlRef = useRef<string | null>(null);
  const playerIdRef = useRef<number | null>(null);
  if (playerIdRef.current === null) {
    playerIdRef.current = nextPlayerId++;
  }

  const pauseSelf = useCallback(() => {
    if (audioRef.current && !audioRef.current.paused) {
      audioRef.current.pause();
    }
    setIsPlaying(false);
    setIsDecoding(false);
  }, []);

  const isPlayableAudio = Boolean(
    activeUrl &&
      !audioError &&
      (activeUrl.startsWith('blob:') ||
        activeUrl.startsWith('data:') ||
        activeUrl.startsWith('b2://') ||
        (activeUrl.startsWith('http') && !activeUrl.includes('cdn.keyown.com')))
  );

  useEffect(() => {
    setActiveUrl(recordingUrl);
    setRetriedSign(false);
    setTotalDuration(durationSeconds > 0 ? durationSeconds : 0);
    setCurrentTime(0);
    setIsPlaying(false);
    setIsDecoding(false);
    setAudioError(false);
    if (decodedWavUrlRef.current) {
      URL.revokeObjectURL(decodedWavUrlRef.current);
      decodedWavUrlRef.current = null;
    }
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
      audioRef.current.removeAttribute('src');
      audioRef.current.load();
    }
    if (playerIdRef.current !== null) {
      releaseGlobalAudioPlayback(playerIdRef.current);
    }
  }, [durationSeconds, recordingUrl]);

  useEffect(() => {
    const playerId = playerIdRef.current;
    return () => {
      const audioEl = audioRef.current;
      if (audioEl && !audioEl.paused) {
        audioEl.pause();
      }
      if (playerId !== null) {
        releaseGlobalAudioPlayback(playerId);
      }
      if (decodedWavUrlRef.current) {
        URL.revokeObjectURL(decodedWavUrlRef.current);
        decodedWavUrlRef.current = null;
      }
    };
  }, []);

  const progressPercent =
    totalDuration > 0 ? Math.min((currentTime / totalDuration) * 100, 100) : 0;

  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.playbackRate = playbackRate;
    }
  }, [playbackRate]);

  const resolveFreshPlaybackUrl = async (currentUrl: string): Promise<string> => {
    if (
      !currentUrl.startsWith('b2://') &&
      (!currentUrl.includes('backblazeb2.com') || isPresignedB2UrlStillValid(currentUrl))
    ) {
      return currentUrl;
    }
    const res = await fetch(
      `/api/recordings/play?url=${encodeURIComponent(currentUrl)}&mode=json`,
      { cache: 'no-store' }
    );
    if (!res.ok) throw new Error('Failed to sign recording URL');
    const data = (await res.json()) as { url?: string };
    if (!data?.url) throw new Error('Missing signed URL');
    setActiveUrl(data.url);
    return data.url;
  };

  const togglePlay = async () => {
    if (!isPlayableAudio || !audioRef.current || !activeUrl || isDecoding) return;
    const playerId = playerIdRef.current ?? 0;
    if (isPlaying) {
      audioRef.current.pause();
      setIsPlaying(false);
      releaseGlobalAudioPlayback(playerId);
      return;
    }
    claimGlobalAudioPlayback(playerId, pauseSelf);
    try {
      const targetUrl = await resolveFreshPlaybackUrl(activeUrl);
      if (activeGlobalPlayer?.id !== playerId) return;
      if (isAmrAudioReference(fileName, targetUrl)) {
        if (!decodedWavUrlRef.current) {
          setIsDecoding(true);
          decodedWavUrlRef.current = await decodeAmrToWavUrl(targetUrl, activeUrl);
          setIsDecoding(false);
        }
        if (activeGlobalPlayer?.id !== playerId || !audioRef.current) return;
        if (audioRef.current.src !== decodedWavUrlRef.current) {
          audioRef.current.src = decodedWavUrlRef.current;
        }
      } else if (audioRef.current.src !== targetUrl) {
        audioRef.current.src = targetUrl;
      }
      if (activeGlobalPlayer?.id !== playerId) return;
      await audioRef.current.play();
      setIsPlaying(true);
    } catch (err) {
      setIsDecoding(false);
      setIsPlaying(false);
      releaseGlobalAudioPlayback(playerId);
      if (err instanceof DOMException && err.name === 'AbortError') {
        return;
      }
      setAudioError(true);
    }
  };

  const handleSeek = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!isPlayableAudio || totalDuration <= 0) return;
    const newPercent = parseFloat(e.target.value);
    const nextSec = (newPercent / 100) * totalDuration;
    setCurrentTime(nextSec);
    if (audioRef.current) {
      audioRef.current.currentTime = nextSec;
    }
  };

  const cycleSpeed = () => {
    const speeds: (1 | 1.25 | 1.5 | 2)[] = [1, 1.25, 1.5, 2];
    const nextIdx = (speeds.indexOf(playbackRate) + 1) % speeds.length;
    setPlaybackRate(speeds[nextIdx]);
  };

  const triggerBrowserAnchorDownload = (url: string, targetName: string, includeDownloadAttr: boolean) => {
    const element = document.createElement('a');
    element.href = url;
    if (includeDownloadAttr) {
      element.download = targetName;
    }
    element.rel = 'noopener noreferrer';
    element.style.display = 'none';
    document.body.appendChild(element);
    element.click();
    document.body.removeChild(element);
  };

  const handleDownload = async () => {
    if (!isPlayableAudio || !activeUrl || isDownloading) return;
    setIsDownloading(true);
    const targetName = resolveDownloadFileName(fileName, activeUrl);

    try {
      const win = window as Window & {
        HoasAndroidBridge?: {
          downloadFile?: (url: string, name: string) => void;
          isAndroidApp?: () => boolean;
        };
      };
      const isAndroidWebView =
        Boolean(win.HoasAndroidBridge?.isAndroidApp?.()) ||
        (typeof navigator !== 'undefined' && navigator.userAgent.includes('HoasAndroidApp'));

      // Local blob/data URLs (newly recorded/attached audio before cloud upload)
      if (activeUrl.startsWith('blob:') || activeUrl.startsWith('data:')) {
        triggerBrowserAnchorDownload(activeUrl, targetName, true);
        return;
      }

      // Resolve a fresh Content-Disposition: attachment URL from /api/recordings/play
      let attachmentUrl = '';
      if (activeUrl.includes('backblazeb2.com') || activeUrl.startsWith('b2://')) {
        try {
          const signRes = await fetch(
            `/api/recordings/play?url=${encodeURIComponent(activeUrl)}&download=1&name=${encodeURIComponent(targetName)}&mode=json`,
            { cache: 'no-store' }
          );
          if (signRes.ok) {
            const signData = (await signRes.json()) as { url?: string };
            if (signData?.url) {
              attachmentUrl = signData.url;
            }
          }
        } catch {
          // Fall back to direct play redirect below
        }
      }

      const finalDownloadUrl =
        attachmentUrl ||
        (activeUrl.includes('backblazeb2.com') || activeUrl.startsWith('b2://')
          ? `/api/recordings/play?url=${encodeURIComponent(activeUrl)}&download=1&name=${encodeURIComponent(targetName)}`
          : activeUrl);

      // Android APK v1.8.4+: use native DownloadManager directly into Phone/Downloads
      if (win.HoasAndroidBridge?.downloadFile && /^https?:\/\//i.test(finalDownloadUrl)) {
        win.HoasAndroidBridge.downloadFile(finalDownloadUrl, targetName);
        return;
      }

      // Existing Android APK (<= v1.8.3): omit `download` attribute on external B2 signed URL so
      // WebView.shouldOverrideUrlLoading hands off to Intent.ACTION_VIEW for system download.
      if (isAndroidWebView) {
        triggerBrowserAnchorDownload(finalDownloadUrl, targetName, false);
        return;
      }

      // Desktop & mobile browsers: try Blob download when CORS permits (ensures filename & no navigation),
      // then fall back to direct anchor click on the signed attachment URL (avoids popup blockers).
      try {
        const res = await fetch(finalDownloadUrl, { cache: 'no-store' });
        if (res.ok) {
          const blob = await res.blob();
          const blobUrl = URL.createObjectURL(blob);
          triggerBrowserAnchorDownload(blobUrl, targetName, true);
          setTimeout(() => URL.revokeObjectURL(blobUrl), 5000);
          return;
        }
      } catch {
        // Fall through to direct anchor click
      }

      triggerBrowserAnchorDownload(finalDownloadUrl, targetName, true);
    } finally {
      setIsDownloading(false);
    }
  };

  const formatSeconds = (sec: number) => {
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  };

  if (!isPlayableAudio) {
    return (
      <div
        className={`bg-slate-100 border border-slate-200/90 rounded-2xl px-3 ${
          compact ? 'py-2' : 'py-2.5'
        } flex items-center gap-2.5 text-slate-500`}
      >
        <div className="w-8 h-8 rounded-full bg-slate-200 text-slate-400 flex items-center justify-center shrink-0">
          <VolumeX className="w-3.5 h-3.5" />
        </div>
        <div className="flex-1 min-w-0">
          <p className="text-[11px] font-semibold text-slate-600 truncate">
            {audioError
              ? 'Recording unavailable — open Edit Call to re-upload audio'
              : totalDuration === 0
              ? 'No audio — call was not answered (0s)'
              : 'Sample call — no live audio file uploaded'}
          </p>
        </div>
        <div className="text-[10px] font-mono tabular-nums text-slate-400 shrink-0">
          {formatSeconds(totalDuration)}
        </div>
      </div>
    );
  }

  return (
    <div
      title={fileName}
      className={`bg-slate-100 border border-slate-200/90 rounded-2xl px-3 ${
        compact ? 'py-2' : 'py-2.5'
      } flex items-center gap-2.5`}
    >
      {activeUrl && (
        <audio
          ref={audioRef}
          preload="none"
          onLoadedMetadata={(e) => {
            const d = e.currentTarget.duration;
            if (Number.isFinite(d) && d > 0) setTotalDuration(Math.round(d));
          }}
          onError={() => {
            if (!audioRef.current?.currentSrc && !audioRef.current?.getAttribute('src')) {
              return;
            }
            setIsPlaying(false);
            if (!retriedSign && activeUrl.includes('backblazeb2.com')) {
              setRetriedSign(true);
              fetch(`/api/recordings/play?url=${encodeURIComponent(activeUrl)}&mode=json`)
                .then((res) => (res.ok ? res.json() : null))
                .then((data: { url?: string } | null) => {
                  if (data?.url && data.url !== activeUrl) {
                    setActiveUrl(data.url);
                    if (audioRef.current) {
                      audioRef.current.src = data.url;
                    }
                    setAudioError(false);
                  } else {
                    setAudioError(true);
                  }
                })
                .catch(() => {
                  setAudioError(true);
                });
              return;
            }
            setAudioError(true);
          }}
          onPlay={() => {
            if (playerIdRef.current !== null) {
              claimGlobalAudioPlayback(playerIdRef.current, pauseSelf);
            }
            setIsPlaying(true);
          }}
          onPause={() => {
            setIsPlaying(false);
            if (playerIdRef.current !== null) {
              releaseGlobalAudioPlayback(playerIdRef.current);
            }
          }}
          onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
          onEnded={() => {
            setIsPlaying(false);
            setCurrentTime(0);
            if (playerIdRef.current !== null) {
              releaseGlobalAudioPlayback(playerIdRef.current);
            }
          }}
        />
      )}

      {/* Bright Blue Play/Pause Button */}
      <button
        type="button"
        onClick={togglePlay}
        disabled={isDecoding}
        className="w-8 h-8 rounded-full bg-blue-600 hover:bg-blue-500 active:bg-blue-700 disabled:opacity-70 text-white flex items-center justify-center shrink-0 shadow-xs transition-transform active:scale-95 cursor-pointer"
        title={isDecoding ? 'Converting AMR audio...' : isPlaying ? 'Pause' : 'Play'}
      >
        {isDecoding ? (
          <Loader2 className="w-3.5 h-3.5 animate-spin" />
        ) : isPlaying ? (
          <Pause className="w-3.5 h-3.5 fill-current" />
        ) : (
          <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
        )}
      </button>

      {/* Sleek Horizontal Progress Bar */}
      <div className="flex-1 min-w-0 flex items-center">
        <input
          type="range"
          min="0"
          max="100"
          step="0.1"
          value={progressPercent}
          onChange={handleSeek}
          style={{
            background: `linear-gradient(to right, #2563EB ${progressPercent}%, #CBD5E1 ${progressPercent}%)`,
          }}
          className="w-full h-1.5 rounded-full appearance-none cursor-pointer accent-blue-600 focus:outline-none"
        />
      </div>

      {/* Timestamp */}
      <div className="text-[10px] font-mono tabular-nums text-slate-500 shrink-0 whitespace-nowrap">
        <span className="text-slate-900 font-bold">{formatSeconds(currentTime)}</span>
        <span> / {formatSeconds(totalDuration)}</span>
      </div>

      {/* Speed Pill */}
      <button
        type="button"
        onClick={cycleSpeed}
        title="Change Playback Speed"
        className="px-2 py-1 rounded-lg bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 text-[10px] font-mono font-bold shrink-0 transition-colors cursor-pointer"
      >
        {playbackRate}x
      </button>

      {/* Download Icon */}
      <button
        type="button"
        onClick={handleDownload}
        disabled={isDownloading}
        title={`Download ${resolveDownloadFileName(fileName, activeUrl)}`}
        className="p-1.5 rounded-lg hover:bg-white text-slate-500 hover:text-blue-600 disabled:opacity-50 shrink-0 transition-colors cursor-pointer"
      >
        {isDownloading ? (
          <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-600" />
        ) : (
          <Download className="w-3.5 h-3.5" />
        )}
      </button>
    </div>
  );
}
