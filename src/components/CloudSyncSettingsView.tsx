'use client';

import React, { useEffect, useRef, useState } from 'react';
import { BRAND } from '@/lib/tenantConfig';
import {
  HardDrive,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  Copy,
  Check,
  ExternalLink,
  FolderOpen,
  FileSpreadsheet,
  ChevronDown,
  Zap,
  Save,
  PlugZap,
  Mic,
  Square,
} from 'lucide-react';

interface BackupConfigState {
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
}

function fmtBackupTime(iso?: string): string {
  if (!iso) return 'Not backed up yet';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Not backed up yet';
  return d.toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
}

export default function CloudSyncSettingsView() {
  const [loading, setLoading] = useState(true);
  const [config, setConfig] = useState<BackupConfigState>({
    folderId: '',
    webhookUrl: '',
    webhookSecret: '',
    liveSyncEnabled: true,
    autoSnapshotEnabled: true,
  });
  const [appsScriptCode, setAppsScriptCode] = useState('');
  const [syncedMediaCount, setSyncedMediaCount] = useState(0);
  const [totalMediaCount, setTotalMediaCount] = useState(0);
  const stopSyncRef = useRef(false);

interface BackupResumeState {
  step: 'leads' | 'calls' | 'records' | 'media';
  offset: number;
  label?: string;
}

const BACKUP_RESUME_KEY = 'hoas_gdrive_backup_resume_v1';

  const [isSaving, setIsSaving] = useState(false);
  const [isTesting, setIsTesting] = useState(false);
  const [isBackingUp, setIsBackingUp] = useState(false);
  const [backupProgress, setBackupProgress] = useState<{ label: string; pct: number } | null>(null);
  const [resumePoint, setResumePoint] = useState<BackupResumeState | null>(null);
  const [copiedScript, setCopiedScript] = useState(false);
  const [showScriptCode, setShowScriptCode] = useState(false);
  const [banner, setBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const loadConfig = async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/backup/google-drive', { cache: 'no-store' });
      const data = await res.json();
      if (data?.success && data?.config) {
        setConfig(data.config);
        setAppsScriptCode(data.appsScriptCode || '');
        setSyncedMediaCount(Number(data.syncedMediaCount || 0));
        setTotalMediaCount(Number(data.totalMediaCount || 0));
      } else if (data?.error) {
        setBanner({ type: 'err', text: data.error });
      }
    } catch {
      setBanner({ type: 'err', text: 'Failed to load Google Drive backup settings.' });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    try {
      const raw = localStorage.getItem(BACKUP_RESUME_KEY);
      if (raw) setResumePoint(JSON.parse(raw) as BackupResumeState);
    } catch {
      // ignore
    }
    void loadConfig();
  }, []);

  const persistResume = (next: BackupResumeState | null) => {
    setResumePoint(next);
    try {
      if (next) {
        localStorage.setItem(BACKUP_RESUME_KEY, JSON.stringify(next));
      } else {
        localStorage.removeItem(BACKUP_RESUME_KEY);
      }
    } catch {
      // ignore
    }
  };

  const callBackupStep = async (
    step: 'snapshots' | 'leads' | 'calls' | 'records' | 'media',
    offset = 0,
    limit?: number
  ) => {
    const res = await fetch('/api/backup/google-drive', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'backup_step', step, offset, limit }),
    });
    const rawText = await res.text();
    let data: Record<string, unknown> | null = null;
    try {
      data = JSON.parse(rawText) as Record<string, unknown>;
    } catch {
      throw new Error(
        `Backup request timed out (HTTP ${res.status}). Copy & redeploy the faster Step 2 Apps Script, then click Resume Backup.`
      );
    }
    if (data?.config) setConfig(data.config as BackupConfigState);
    if (typeof data?.syncedMediaCount === 'number') {
      setSyncedMediaCount(data.syncedMediaCount);
    }
    if (typeof data?.totalMediaCount === 'number') {
      setTotalMediaCount(data.totalMediaCount);
    }
    const stepResult = data?.stepResult as
      | {
          ok?: boolean;
          error?: string;
          done: boolean;
          nextOffset: number;
          total: number;
          processed: number;
          mediaUploaded?: number;
          counts?: { leads: number; calls: number; attendance: number; visits: number; invoices: number };
        }
      | undefined;

    if (!res.ok || !data?.success || !stepResult?.ok) {
      throw new Error(
        String(data?.error || stepResult?.error || `Step "${step}" failed (HTTP ${res.status})`)
      );
    }
    return stepResult;
  };

  const runMediaBatches = async (
    maxLoops: number,
    basePct: number,
    labelPrefix: string,
    onProgressCount?: (count: number) => void
  ) => {
    let mediaOffset = 0;
    let totalUploaded = 0;
    let mediaDone = false;
    let safetyLoops = 0;
    const startSynced = syncedMediaCount;

    while (!mediaDone && !stopSyncRef.current && safetyLoops < maxLoops) {
      safetyLoops += 1;
      const r = await callBackupStep('media', mediaOffset, 5);
      mediaOffset = r.nextOffset;
      totalUploaded += r.mediaUploaded || 0;
      onProgressCount?.(totalUploaded);
      mediaDone = r.done;
      const completed = Math.min(r.total, startSynced + totalUploaded);
      const ratio = r.total > 0 ? completed / r.total : 1;
      const pct = Math.min(
        100,
        Math.max(basePct > 0 ? basePct : 5, basePct + Math.round(ratio * (100 - basePct)))
      );
      setBackupProgress({
        label: `${labelPrefix} (${completed}/${r.total})...`,
        pct,
      });
      if (r.processed === 0 && !r.done) break;
    }

    return totalUploaded;
  };

  const handleAction = async (
    action: 'save' | 'test' | 'backup_now',
    options?: { fresh?: boolean }
  ) => {
    setBanner(null);
    if (action === 'save') setIsSaving(true);
    if (action === 'test') setIsTesting(true);
    if (action === 'backup_now') {
      stopSyncRef.current = false;
      setIsBackingUp(true);
      const startFrom = options?.fresh ? null : resumePoint;
      if (options?.fresh) persistResume(null);

      try {
        await fetch('/api/backup/google-drive', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'save',
            folderId: config.folderId,
            webhookUrl: config.webhookUrl,
            liveSyncEnabled: config.liveSyncEnabled,
            autoSnapshotEnabled: config.autoSnapshotEnabled,
          }),
        });

        let counts = { leads: 0, calls: 0, attendance: 0, visits: 0, invoices: 0 };
        if (!startFrom) {
          setBackupProgress({ label: '1/5 Uploading Snapshots (CSV & JSON)...', pct: 10 });
          const snapRes = await callBackupStep('snapshots', 0);
          if (snapRes.counts) counts = snapRes.counts;
        }

        const shouldRunLeads = !startFrom || startFrom.step === 'leads';
        const shouldRunCalls = shouldRunLeads || startFrom?.step === 'calls';
        const shouldRunRecords = shouldRunCalls || startFrom?.step === 'records';

        if (shouldRunLeads) {
          let offset = startFrom?.step === 'leads' ? startFrom.offset : 0;
          let done = false;
          while (!done) {
            persistResume({ step: 'leads', offset });
            const r = await callBackupStep('leads', offset, 12);
            offset = r.nextOffset;
            done = r.done;
            counts.leads = r.total;
            const pct = r.total > 0 ? 15 + Math.round((offset / r.total) * 25) : 40;
            setBackupProgress({
              label: `2/5 Creating Employee & Lead Folders (${offset}/${r.total})...`,
              pct,
            });
          }
        }

        if (shouldRunCalls) {
          let offset = startFrom?.step === 'calls' ? startFrom.offset : 0;
          let done = false;
          while (!done) {
            persistResume({ step: 'calls', offset });
            const r = await callBackupStep('calls', offset, 30);
            offset = r.nextOffset;
            done = r.done;
            counts.calls = r.total;
            const pct = r.total > 0 ? 40 + Math.round((offset / r.total) * 25) : 65;
            setBackupProgress({
              label: `3/5 Syncing Call Logs to Sheet (${offset}/${r.total})...`,
              pct,
            });
          }
        }

        if (shouldRunRecords) {
          let offset = startFrom?.step === 'records' ? startFrom.offset : 0;
          let done = false;
          while (!done) {
            persistResume({ step: 'records', offset });
            const r = await callBackupStep('records', offset, 30);
            offset = r.nextOffset;
            done = r.done;
            setBackupProgress({ label: '4/5 Syncing Attendance, Visits & Invoices...', pct: 75 });
          }
        }

        const totalMediaUploaded = await runMediaBatches(
          12,
          78,
          '5/5 Mirroring Audio, Proofs & PDFs'
        );

        persistResume(null);
        setBanner({
          type: 'ok',
          text: stopSyncRef.current
            ? `Backup paused after ${totalMediaUploaded} new media file(s).`
            : `Backup complete! Synced Employee Folders, Sheet & ${totalMediaUploaded} new media file(s) to Google Drive.`,
        });
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : 'Backup step failed.';
        setBanner({ type: 'err', text: msg });
      } finally {
        setIsBackingUp(false);
        setBackupProgress(null);
      }
      return;
    }

    try {
      const res = await fetch('/api/backup/google-drive', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action,
          folderId: config.folderId,
          webhookUrl: config.webhookUrl,
          liveSyncEnabled: config.liveSyncEnabled,
          autoSnapshotEnabled: config.autoSnapshotEnabled,
        }),
      });
      const data = await res.json();
      if (data?.config) setConfig(data.config);
      if (data?.appsScriptCode) setAppsScriptCode(data.appsScriptCode);

      if (!res.ok || !data?.success) {
        setBanner({
          type: 'err',
          text: data?.error || 'Could not complete Google Drive action.',
        });
      } else if (action === 'save') {
        setBanner({ type: 'ok', text: 'Google Drive backup settings saved.' });
      } else if (action === 'test') {
        setBanner({
          type: 'ok',
          text: `Connected! "${data?.result?.folderName || BRAND.driveBackupFolderName}" & Live Google Sheet are ready.`,
        });
      }
    } catch {
      setBanner({ type: 'err', text: 'Network error communicating with backup API.' });
    } finally {
      setIsSaving(false);
      setIsTesting(false);
    }
  };

  const handleSyncMediaQueue = async () => {
    setBanner(null);
    stopSyncRef.current = false;
    setIsBackingUp(true);
    let totalUploaded = 0;

    try {
      totalUploaded = await runMediaBatches(
        350,
        0,
        'Mirroring Call Recordings & PDFs',
        (count) => {
          totalUploaded = count;
        }
      );
      setBanner({
        type: 'ok',
        text: stopSyncRef.current
          ? `Paused audio sync after uploading ${totalUploaded} file(s). Click Sync Audio anytime to continue.`
          : `Audio & media sync complete! Uploaded ${totalUploaded} new file(s) into Employee → Customer folders.`,
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Media sync stopped.';
      setBanner({ type: 'err', text: `${msg} (${totalUploaded} uploaded before pause)` });
    } finally {
      setIsBackingUp(false);
      setBackupProgress(null);
    }
  };

  const handleCopyScript = async () => {
    if (!appsScriptCode) return;
    try {
      await navigator.clipboard.writeText(appsScriptCode);
      setCopiedScript(true);
      setTimeout(() => setCopiedScript(false), 2500);
    } catch {
      setShowScriptCode(true);
    }
  };

  const isConfigured = Boolean(config.folderId && config.webhookUrl);
  const isHealthy = isConfigured && config.lastBackupStatus !== 'error';

  return (
    <div className="w-full max-w-7xl mx-auto space-y-4 sm:space-y-5 pb-8">
      {/* Full-Width Navy Status Hero Card */}
      <div className="bg-gradient-to-br from-[#0B1B3D] to-[#163168] rounded-3xl p-5 sm:p-6 text-white shadow-md border border-blue-900/40 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <HardDrive className="w-5 h-5 text-blue-300 shrink-0" />
              <h2 className="text-lg sm:text-xl font-extrabold leading-tight truncate">
                Google Drive Live Backup
              </h2>
            </div>
            <p className="text-xs text-blue-200 mt-0.5">
              Employee Folders (<code className="text-white">&lt;Employee&gt;/&lt;Customer&gt;_&lt;Phone&gt;/</code>) + Live Sheet
            </p>
          </div>
          <span
            className={`inline-flex items-center gap-1.5 text-xs font-bold px-3 py-1 rounded-full border shrink-0 ${
              isHealthy && config.liveSyncEnabled
                ? 'bg-emerald-500/20 border-emerald-400/40 text-emerald-200'
                : 'bg-amber-500/20 border-amber-400/40 text-amber-200'
            }`}
          >
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                isHealthy && config.liveSyncEnabled ? 'bg-emerald-400 animate-pulse' : 'bg-amber-400'
              }`}
            />
            {isHealthy && config.liveSyncEnabled ? 'Live Sync ON' : 'Setup Needed'}
          </span>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-center text-xs">
          <div className="lg:col-span-4 bg-white/10 border border-white/10 rounded-2xl p-3">
            <div className="text-[10px] text-blue-200 font-semibold uppercase">Last Synced</div>
            <div className="font-bold text-white text-sm mt-0.5 truncate">
              {loading ? 'Loading...' : fmtBackupTime(config.lastBackupAt)}
            </div>
            {config.lastBackupMessage && (
              <div className="text-[11px] text-blue-200 truncate mt-0.5">
                {config.lastBackupMessage}
              </div>
            )}
          </div>
          <div className="lg:col-span-2 bg-white/10 border border-white/10 rounded-2xl p-3">
            <div className="text-[10px] text-blue-200 font-semibold uppercase">Files in Drive</div>
            <div className="font-extrabold text-white text-base mt-0.5 tabular-nums">
              {syncedMediaCount}
              {totalMediaCount > 0 ? (
                <span className="text-xs font-semibold text-blue-200"> / {totalMediaCount}</span>
              ) : (
                <span className="text-xs font-semibold text-blue-200"> Media</span>
              )}
            </div>
            <div className="text-[11px] text-blue-200 truncate mt-0.5">
              {totalMediaCount > syncedMediaCount
                ? `${totalMediaCount - syncedMediaCount} audio/PDF left`
                : 'Audio · PDFs'}
            </div>
          </div>
          <div className="lg:col-span-6 flex flex-wrap items-center gap-2 lg:justify-end">
            {isBackingUp ? (
              <button
                type="button"
                onClick={() => {
                  stopSyncRef.current = true;
                }}
                className="py-2.5 px-4 rounded-xl bg-rose-500 hover:bg-rose-400 text-white font-bold text-xs flex items-center justify-center gap-1.5 shadow cursor-pointer whitespace-nowrap"
              >
                <Square className="w-3 h-3 fill-current" />
                <span>Stop Sync</span>
              </button>
            ) : (
              <>
                <button
                  type="button"
                  disabled={!isConfigured || isTesting}
                  onClick={() => handleAction('backup_now')}
                  className="py-2.5 px-3.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-45 text-white font-bold text-xs flex items-center justify-center gap-1.5 shadow cursor-pointer transition-colors whitespace-nowrap"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>
                    {resumePoint ? `Resume (${resumePoint.step})` : 'Backup Now'}
                  </span>
                </button>

                {totalMediaCount > syncedMediaCount && (
                  <button
                    type="button"
                    disabled={!isConfigured || isTesting}
                    onClick={handleSyncMediaQueue}
                    className="py-2.5 px-3.5 rounded-xl bg-blue-500 hover:bg-blue-400 disabled:opacity-45 text-white font-bold text-xs flex items-center justify-center gap-1.5 shadow cursor-pointer transition-colors whitespace-nowrap"
                  >
                    <Mic className="w-3.5 h-3.5" />
                    <span>Sync Audio ({totalMediaCount - syncedMediaCount})</span>
                  </button>
                )}

                {resumePoint && (
                  <button
                    type="button"
                    onClick={() => handleAction('backup_now', { fresh: true })}
                    title="Start full backup from the beginning"
                    className="py-2.5 px-3 rounded-xl bg-white/15 hover:bg-white/25 text-white text-xs font-bold whitespace-nowrap cursor-pointer"
                  >
                    Start Fresh
                  </button>
                )}
              </>
            )}

            {config.folderUrl && (
              <a
                href={config.folderUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="py-2.5 px-3 rounded-xl bg-white/15 hover:bg-white/25 text-white text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <FolderOpen className="w-3.5 h-3.5 text-blue-200" />
                <span>Drive Folder</span>
                <ExternalLink className="w-3 h-3 opacity-80" />
              </a>
            )}

            {config.spreadsheetUrl && (
              <a
                href={config.spreadsheetUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="py-2.5 px-3 rounded-xl bg-white/15 hover:bg-white/25 text-white text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-300" />
                <span>Live Sheet</span>
                <ExternalLink className="w-3 h-3 opacity-80" />
              </a>
            )}
          </div>
        </div>

        {backupProgress && (
          <div className="bg-white/10 border border-white/15 rounded-2xl px-3.5 py-2.5 space-y-1.5">
            <div className="flex items-center justify-between text-[11px] font-bold text-blue-100">
              <span>{backupProgress.label}</span>
              <span className="tabular-nums">{backupProgress.pct}%</span>
            </div>
            <div className="w-full h-1.5 rounded-full bg-white/15 overflow-hidden">
              <div
                className="h-full bg-emerald-400 rounded-full transition-all duration-300"
                style={{ width: `${backupProgress.pct}%` }}
              />
            </div>
          </div>
        )}
      </div>

      {banner && (
        <div
          className={`rounded-2xl border px-4 py-3 text-xs font-semibold flex items-start gap-2 ${
            banner.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          {banner.type === 'ok' ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
          ) : (
            <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
          )}
          <span>{banner.text}</span>
        </div>
      )}

      {/* Standard 2-Column Full-Page Body on Desktop */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-5 items-stretch">
      {/* Connection Form Card */}
      <div className="lg:col-span-6 h-full bg-white rounded-3xl border border-slate-200/90 shadow-sm p-4 sm:p-5 space-y-4">
        <div className="border-b border-slate-100 pb-3">
          <h3 className="text-sm font-extrabold text-slate-900">1. Drive Folder &amp; Script Connection</h3>
          <p className="text-[11px] text-slate-500 mt-0.5">
            Paste your <strong>{BRAND.driveBackupFolderName}</strong> Folder Link (or ID) and deployed Apps Script Web App URL.
          </p>
        </div>

        <div className="space-y-3">
          <div>
            <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1">
              Google Drive Folder URL or Folder ID
            </label>
            <input
              type="text"
              value={config.folderId}
              onChange={(e) => setConfig((prev) => ({ ...prev, folderId: e.target.value }))}
              placeholder="Paste folder URL or ID (e.g. 1AbCdEf...)"
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-mono text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>

          <div>
            <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1">
              Apps Script Web App URL
            </label>
            <input
              type="url"
              value={config.webhookUrl}
              onChange={(e) => setConfig((prev) => ({ ...prev, webhookUrl: e.target.value }))}
              placeholder="https://script.google.com/macros/s/.../exec"
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-mono text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
            <button
              type="button"
              onClick={() =>
                setConfig((prev) => ({ ...prev, liveSyncEnabled: !prev.liveSyncEnabled }))
              }
              className={`flex items-center justify-between p-3 rounded-2xl border text-left transition cursor-pointer ${
                config.liveSyncEnabled
                  ? 'bg-emerald-50/70 border-emerald-200'
                  : 'bg-slate-50 border-slate-200'
              }`}
            >
              <div>
                <div className="text-xs font-bold text-slate-900 flex items-center gap-1">
                  <Zap className="w-3.5 h-3.5 text-emerald-600" />
                  Live Save (1–3s)
                </div>
                <div className="text-[10px] text-slate-500 mt-0.5">
                  Auto-push new calls, leads &amp; media live
                </div>
              </div>
              <span
                className={`text-[10px] font-extrabold px-2 py-0.5 rounded-full ${
                  config.liveSyncEnabled
                    ? 'bg-emerald-600 text-white'
                    : 'bg-slate-300 text-slate-700'
                }`}
              >
                {config.liveSyncEnabled ? 'ON' : 'OFF'}
              </span>
            </button>

            <button
              type="button"
              onClick={() =>
                setConfig((prev) => ({ ...prev, autoSnapshotEnabled: !prev.autoSnapshotEnabled }))
              }
              className={`flex items-center justify-between p-3 rounded-2xl border text-left transition cursor-pointer ${
                config.autoSnapshotEnabled
                  ? 'bg-blue-50/70 border-blue-200'
                  : 'bg-slate-50 border-slate-200'
              }`}
            >
              <div>
                <div className="text-xs font-bold text-slate-900">Nightly Snapshot</div>
                <div className="text-[10px] text-slate-500 mt-0.5">
                  Daily CSV/JSON + missed media at 9:15 PM
                </div>
              </div>
              <span
                className={`text-[10px] font-extrabold px-2 py-0.5 rounded-full ${
                  config.autoSnapshotEnabled
                    ? 'bg-[#0B1B3D] text-white'
                    : 'bg-slate-300 text-slate-700'
                }`}
              >
                {config.autoSnapshotEnabled ? 'ON' : 'OFF'}
              </span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="button"
              disabled={isSaving || isTesting}
              onClick={() => handleAction('save')}
              className="px-4 py-2.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{isSaving ? 'Saving...' : 'Save Settings'}</span>
            </button>

            <button
              type="button"
              disabled={isTesting || isSaving}
              onClick={() => handleAction('test')}
              className="px-4 py-2.5 rounded-xl bg-[#0B1B3D] hover:bg-[#142c5c] text-white text-xs font-bold inline-flex items-center gap-1.5 shadow cursor-pointer"
            >
              <PlugZap className="w-3.5 h-3.5 text-emerald-300" />
              <span>{isTesting ? 'Connecting...' : 'Test & Setup Drive Folder'}</span>
            </button>
          </div>
        </div>
      </div>

      {/* 2-Minute Setup Guide + Copyable Script */}
      <div className="lg:col-span-6 h-full bg-white rounded-3xl border border-slate-200/90 shadow-sm p-4 sm:p-5 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-extrabold text-slate-900">2. Google Apps Script (Copy Once)</h3>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Creates <strong>{BRAND.driveSheetName}</strong> Sheet, <strong>&lt;Employee&gt;/&lt;Customer&gt;_&lt;Phone&gt;/</strong> folders &amp; <strong>Snapshots/</strong>.
            </p>
          </div>
          <button
            type="button"
            onClick={handleCopyScript}
            className="px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
          >
            {copiedScript ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copiedScript ? 'Copied!' : 'Copy Script'}</span>
          </button>
        </div>

        <ol className="text-xs text-slate-700 space-y-1.5 list-decimal pl-4">
          <li>
            Create a folder named <strong>{BRAND.driveBackupFolderName}</strong> in your Google Drive and paste its link/ID above.
          </li>
          <li>
            Open{' '}
            <a
              href="https://script.new"
              target="_blank"
              rel="noopener noreferrer"
              className="text-blue-600 font-bold underline"
            >
              script.new
            </a>{' '}
            (signed into the same 5 TB Google account), clear placeholder code, and paste the script copied above.
          </li>
          <li>
            Click <strong>Deploy → New deployment → Web app</strong>, choose <strong>Execute as: Me</strong> and{' '}
            <strong>Who has access: Anyone</strong>, authorize Google Drive/Sheets access, and copy the Web App URL (<code>.../exec</code>).
          </li>
          <li>
            Paste that URL above and click <strong>Test &amp; Setup Drive Folder</strong>.
          </li>
        </ol>

        <div className="pt-1">
          <button
            type="button"
            onClick={() => setShowScriptCode((v) => !v)}
            className="text-xs font-bold text-slate-600 hover:text-slate-900 inline-flex items-center gap-1 cursor-pointer"
          >
            <ChevronDown className={`w-3.5 h-3.5 transition-transform ${showScriptCode ? 'rotate-180' : ''}`} />
            <span>{showScriptCode ? 'Hide Script Code' : 'Preview Script Code'}</span>
          </button>
          {showScriptCode && (
            <pre className="mt-2 p-3 rounded-2xl bg-slate-950 text-slate-100 text-[10px] font-mono overflow-x-auto max-h-72">
              {appsScriptCode || 'Loading script...'}
            </pre>
          )}
        </div>
      </div>
      </div>
    </div>
  );
}
