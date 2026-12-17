'use client';

import React, { useState, useRef, useEffect } from 'react';
import { Play, Pause, Download, VolumeX } from 'lucide-react';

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

export default function CallAudioPlayer({
  recordingUrl,
  durationSeconds = 0,
  fileName = 'Call_Recording.m4a',
  compact = false,
}: CallAudioPlayerProps) {
  const [isPlaying, setIsPlaying] = useState(false);
  const [audioError, setAudioError] = useState(false);
  const [activeUrl, setActiveUrl] = useState<string | undefined>(recordingUrl);
  const [retriedSign, setRetriedSign] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [playbackRate, setPlaybackRate] = useState<1 | 1.25 | 1.5 | 2>(1);
  const [totalDuration, setTotalDuration] = useState<number>(
    durationSeconds > 0 ? durationSeconds : 0
  );
  const audioRef = useRef<HTMLAudioElement | null>(null);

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
    setAudioError(false);
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
    }
  }, [durationSeconds, recordingUrl]);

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
    if (!isPlayableAudio || !audioRef.current || !activeUrl) return;
    if (isPlaying) {
      audioRef.current.pause();
      setIsPlaying(false);
      return;
    }
    try {
      const targetUrl = await resolveFreshPlaybackUrl(activeUrl);
      if (audioRef.current.src !== targetUrl) {
        audioRef.current.src = targetUrl;
      }
      await audioRef.current.play();
      setIsPlaying(true);
    } catch {
      setIsPlaying(false);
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

  const handleDownload = async () => {
    if (!isPlayableAudio || !activeUrl) return;
    try {
      const targetUrl = await resolveFreshPlaybackUrl(activeUrl);
      const res = await fetch(targetUrl);
      if (res.ok) {
        const blob = await res.blob();
        const blobUrl = URL.createObjectURL(blob);
        const element = document.createElement('a');
        element.href = blobUrl;
        element.download = fileName;
        document.body.appendChild(element);
        element.click();
        document.body.removeChild(element);
        setTimeout(() => URL.revokeObjectURL(blobUrl), 3000);
        return;
      }
    } catch {
      // fallback below
    }
    if (activeUrl.includes('backblazeb2.com') || activeUrl.startsWith('b2://')) {
      window.open(
        `/api/recordings/play?url=${encodeURIComponent(activeUrl)}&download=1&name=${encodeURIComponent(fileName)}`,
        '_blank',
        'noopener,noreferrer'
      );
      return;
    }
    window.open(activeUrl, '_blank', 'noopener,noreferrer');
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
          src={activeUrl.startsWith('b2://') ? undefined : activeUrl}
          preload="none"
          onLoadedMetadata={(e) => {
            const d = e.currentTarget.duration;
            if (Number.isFinite(d) && d > 0) setTotalDuration(Math.round(d));
          }}
          onError={() => {
            setIsPlaying(false);
            if (!retriedSign && activeUrl.includes('backblazeb2.com')) {
              setRetriedSign(true);
              fetch(`/api/recordings/play?url=${encodeURIComponent(activeUrl)}&mode=json`)
                .then((res) => (res.ok ? res.json() : null))
                .then((data: { url?: string } | null) => {
                  if (data?.url && data.url !== activeUrl) {
                    setActiveUrl(data.url);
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
          onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
          onEnded={() => {
            setIsPlaying(false);
            setCurrentTime(0);
          }}
        />
      )}

      {/* Bright Blue Play/Pause Button */}
      <button
        type="button"
        onClick={togglePlay}
        className="w-8 h-8 rounded-full bg-blue-600 hover:bg-blue-500 active:bg-blue-700 text-white flex items-center justify-center shrink-0 shadow-xs transition-transform active:scale-95 cursor-pointer"
        title={isPlaying ? 'Pause' : 'Play'}
      >
        {isPlaying ? (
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
        title={`Download ${fileName}`}
        className="p-1.5 rounded-lg hover:bg-white text-slate-500 hover:text-blue-600 shrink-0 transition-colors cursor-pointer"
      >
        <Download className="w-3.5 h-3.5" />
      </button>
    </div>
  );
}
