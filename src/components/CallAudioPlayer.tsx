'use client';

import React, { useState, useRef, useEffect } from 'react';
import { Play, Pause, Download } from 'lucide-react';

interface CallAudioPlayerProps {
  recordingUrl?: string;
  durationSeconds?: number;
  fileName?: string;
  compact?: boolean;
}

export default function CallAudioPlayer({
  recordingUrl,
  durationSeconds = 175,
  fileName = 'Call_Recording.m4a',
  compact = false,
}: CallAudioPlayerProps) {
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [playbackRate, setPlaybackRate] = useState<1 | 1.25 | 1.5 | 2>(1);
  const [totalDuration, setTotalDuration] = useState<number>(
    durationSeconds > 0 ? durationSeconds : 120
  );
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const isPlayableAudio = Boolean(
    recordingUrl &&
      (recordingUrl.startsWith('blob:') ||
        recordingUrl.startsWith('data:') ||
        (recordingUrl.startsWith('http') && !recordingUrl.includes('cdn.keyown.com')))
  );

  useEffect(() => {
    setTotalDuration(durationSeconds > 0 ? durationSeconds : 120);
  }, [durationSeconds]);

  const progressPercent = Math.min((currentTime / totalDuration) * 100, 100);

  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.playbackRate = playbackRate;
    }
  }, [playbackRate]);

  useEffect(() => {
    if (isPlayableAudio) return;
    let interval: ReturnType<typeof setInterval> | undefined;
    if (isPlaying) {
      interval = setInterval(() => {
        setCurrentTime((prev) => {
          if (prev >= totalDuration) {
            setIsPlaying(false);
            return 0;
          }
          return prev + 1 * playbackRate;
        });
      }, 1000);
    }
    return () => {
      if (interval) clearInterval(interval);
    };
  }, [isPlaying, totalDuration, playbackRate, isPlayableAudio]);

  const togglePlay = () => {
    if (isPlayableAudio && audioRef.current) {
      if (isPlaying) {
        audioRef.current.pause();
        setIsPlaying(false);
      } else {
        audioRef.current.play().catch(() => {});
        setIsPlaying(true);
      }
      return;
    }
    setIsPlaying(!isPlaying);
  };

  const handleSeek = (e: React.ChangeEvent<HTMLInputElement>) => {
    const newPercent = parseFloat(e.target.value);
    const nextSec = (newPercent / 100) * totalDuration;
    setCurrentTime(nextSec);
    if (isPlayableAudio && audioRef.current) {
      audioRef.current.currentTime = nextSec;
    }
  };

  const cycleSpeed = () => {
    const speeds: (1 | 1.25 | 1.5 | 2)[] = [1, 1.25, 1.5, 2];
    const nextIdx = (speeds.indexOf(playbackRate) + 1) % speeds.length;
    setPlaybackRate(speeds[nextIdx]);
  };

  const handleDownload = () => {
    const element = document.createElement('a');
    element.setAttribute(
      'href',
      recordingUrl ||
        'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YQAAAAA='
    );
    element.setAttribute('download', fileName);
    document.body.appendChild(element);
    element.click();
    document.body.removeChild(element);
  };

  const formatSeconds = (sec: number) => {
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  };

  return (
    <div
      title={fileName}
      className={`bg-slate-100 border border-slate-200/90 rounded-2xl px-3 ${
        compact ? 'py-2' : 'py-2.5'
      } flex items-center gap-2.5`}
    >
      {isPlayableAudio && recordingUrl && (
        <audio
          ref={audioRef}
          src={recordingUrl}
          onLoadedMetadata={(e) => {
            const d = e.currentTarget.duration;
            if (Number.isFinite(d) && d > 0) setTotalDuration(Math.round(d));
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
