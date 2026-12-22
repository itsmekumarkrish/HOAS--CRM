'use client';

import React, { useMemo, useRef, useState } from 'react';
import { BRAND, INDUSTRY_UI } from '@/lib/tenantConfig';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ClipboardPaste,
  Download,
  FileSpreadsheet,
  Link2,
  Loader2,
  Upload,
  Users,
  X,
} from 'lucide-react';
import {
  buildBulkLeadPreview,
  ParsedBulkLeadCandidate,
  SAMPLE_BULK_LEADS_CSV,
} from '@/lib/bulkLeadsParser';
import { normalizePhone10 } from '@/lib/followUps';
import { CRMUser, Lead } from '@/types/crm';
import { isLeadAssignableUser } from '@/lib/permissions';
import UserAvatar from '@/components/UserAvatar';
import CustomSelect from '@/components/CustomSelect';

export interface BulkUploadLeadPayload {
  name: string;
  phone: string;
  email?: string;
  source?: string;
  propertyInterest?: string;
  budget?: string;
  assignedAgent?: string;
}

export interface BulkImportSummary {
  ok: boolean;
  insertedCount: number;
  duplicateCount: number;
  invalidCount: number;
  error?: string;
}

interface BulkLeadUploadModalProps {
  existingLeads: Lead[];
  teamUsers: CRMUser[];
  currentUser: CRMUser;
  onClose: () => void;
  onFetchSheet: (url: string) => Promise<{ ok: boolean; csvText?: string; error?: string }>;
  onImportBatch: (
    leads: BulkUploadLeadPayload[],
    defaultSource: string
  ) => Promise<BulkImportSummary>;
  fullPage?: boolean;
}

type InputTab = 'sheet_url' | 'paste' | 'csv_file';
type AssignMode = 'round_robin' | 'single' | 'csv_column';

const DEFAULT_SOURCES: readonly string[] = INDUSTRY_UI.bulkSources;

export default function BulkLeadUploadModal({
  existingLeads,
  teamUsers,
  currentUser,
  onClose,
  onFetchSheet,
  onImportBatch,
  fullPage = false,
}: BulkLeadUploadModalProps) {
  const selectableUsers = useMemo(() => {
    const assignable = teamUsers.filter((u) => isLeadAssignableUser(u));
    if (assignable.length > 0) return assignable;
    const active = teamUsers.filter((u) => u.isActive);
    return active.length > 0 ? active : [currentUser];
  }, [teamUsers, currentUser]);

  const [inputTab, setInputTab] = useState<InputTab>('sheet_url');
  const [sheetUrl, setSheetUrl] = useState('');
  const [rawDelimitedText, setRawDelimitedText] = useState('');
  const [loadedLabel, setLoadedLabel] = useState('');
  const [isFetchingSheet, setIsFetchingSheet] = useState(false);

  const [assignMode, setAssignMode] = useState<AssignMode>(
    selectableUsers.length > 1 ? 'round_robin' : 'single'
  );
  const [roundRobinIds, setRoundRobinIds] = useState<string[]>(() =>
    selectableUsers.map((u) => u.id)
  );
  const [singleAgentName, setSingleAgentName] = useState<string>(
    selectableUsers[0]?.name || currentUser.name
  );
  const [defaultSource, setDefaultSource] = useState<string>('Google Sheet');
  const [customDefaultSource, setCustomDefaultSource] = useState<string>('');
  const [showIssues, setShowIssues] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isImporting, setIsImporting] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const existingPhone10s = useMemo(() => {
    const set = new Set<string>();
    for (const l of existingLeads) {
      const p10 = normalizePhone10(l.phone);
      if (p10.length === 10) set.add(p10);
    }
    return set;
  }, [existingLeads]);

  const preview = useMemo(
    () => buildBulkLeadPreview(rawDelimitedText, existingPhone10s),
    [rawDelimitedText, existingPhone10s]
  );

  const roundRobinPool = useMemo(() => {
    const picked = selectableUsers.filter((u) => roundRobinIds.includes(u.id));
    return picked.length > 0 ? picked : [selectableUsers[0] || currentUser];
  }, [selectableUsers, roundRobinIds, currentUser]);

  const effectiveDefaultSource =
    defaultSource === 'Other' ? customDefaultSource.trim() || 'Other' : defaultSource;

  const resolvedRows: (ParsedBulkLeadCandidate & {
    resolvedAgent: string;
    resolvedSource: string;
  })[] = useMemo(() => {
    return preview.ready.map((row, index) => {
      let resolvedAgent = singleAgentName;
      if (assignMode === 'round_robin') {
        resolvedAgent = roundRobinPool[index % roundRobinPool.length].name;
      } else if (assignMode === 'csv_column' && row.assignedAgent) {
        const matched = selectableUsers.find(
          (u) => u.name.trim().toLowerCase() === row.assignedAgent!.trim().toLowerCase()
        );
        resolvedAgent = matched ? matched.name : singleAgentName;
      }
      return {
        ...row,
        resolvedAgent,
        resolvedSource: row.source || effectiveDefaultSource,
      };
    });
  }, [preview.ready, assignMode, roundRobinPool, selectableUsers, singleAgentName, effectiveDefaultSource]);

  const splitSummary = useMemo(() => {
    const counts = new Map<string, number>();
    for (const r of resolvedRows) {
      counts.set(r.resolvedAgent, (counts.get(r.resolvedAgent) || 0) + 1);
    }
    return Array.from(counts.entries());
  }, [resolvedRows]);

  const handleFetchGoogleSheet = async () => {
    setErrorMsg(null);
    if (!sheetUrl.trim()) {
      setErrorMsg('Paste your Google Sheets link first.');
      return;
    }
    setIsFetchingSheet(true);
    try {
      const res = await onFetchSheet(sheetUrl.trim());
      if (!res.ok || !res.csvText) {
        setErrorMsg(res.error || 'Could not load Google Sheet.');
        return;
      }
      setRawDelimitedText(res.csvText);
      setLoadedLabel('Google Sheet loaded');
    } finally {
      setIsFetchingSheet(false);
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    setErrorMsg(null);
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      setErrorMsg('File exceeds 2MB limit. Please split into smaller batches.');
      return;
    }
    const text = await file.text();
    setRawDelimitedText(text);
    setLoadedLabel(file.name);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleDownloadSample = () => {
    const blob = new Blob([SAMPLE_BULK_LEADS_CSV], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${BRAND.exportPrefix}_Leads_GoogleSheet_Template.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleSubmit = async () => {
    setErrorMsg(null);
    if (defaultSource === 'Other' && !customDefaultSource.trim()) {
      setErrorMsg('Please enter the custom Lead Source name.');
      return;
    }
    if (resolvedRows.length === 0) {
      setErrorMsg('No valid new leads to import.');
      return;
    }
    if (resolvedRows.length > 500) {
      setErrorMsg('Please import up to 500 leads per batch.');
      return;
    }

    setIsImporting(true);
    try {
      const payload: BulkUploadLeadPayload[] = resolvedRows.map((r) => ({
        name: r.name,
        phone: r.phone,
        email: r.email,
        source: r.resolvedSource,
        propertyInterest: r.propertyInterest,
        budget: r.budget,
        assignedAgent: r.resolvedAgent,
      }));
      const res = await onImportBatch(payload, effectiveDefaultSource);
      if (!res.ok) {
        setErrorMsg(res.error || 'Failed to import leads.');
        return;
      }
      onClose();
    } finally {
      setIsImporting(false);
    }
  };

  return (
    <div
      className={
        fullPage
          ? 'w-full max-w-md sm:max-w-2xl mx-auto pb-6 space-y-3'
          : 'fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/60 backdrop-blur-[2px] sm:p-4'
      }
      onClick={fullPage ? undefined : onClose}
    >
      <div
        onClick={fullPage ? undefined : (e) => e.stopPropagation()}
        className={
          fullPage
            ? 'w-full flex flex-col space-y-3'
            : 'bg-slate-50 rounded-t-3xl sm:rounded-3xl w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden shadow-2xl border border-slate-200/80'
        }
      >
        {/* Navy Header Card */}
        <div
          className={
            fullPage
              ? 'bg-gradient-to-br from-[#0B1B3D] to-[#163168] text-white rounded-2xl border border-blue-900/40 shadow-md p-3.5 sm:px-5 sm:py-4 space-y-3'
              : 'bg-[#0B1B3D] text-white px-4 pt-4 pb-3 sm:px-5 shrink-0 space-y-3'
          }
        >
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-9 h-9 rounded-xl bg-blue-600/30 border border-blue-400/30 flex items-center justify-center shrink-0">
                <FileSpreadsheet className="w-4.5 h-4.5 text-emerald-300" />
              </div>
              <div className="min-w-0">
                <h3 className="font-bold text-white text-sm sm:text-base truncate">
                  Bulk Upload Leads
                </h3>
                <p className="text-[11px] text-blue-200/90 leading-snug">
                  Import from Google Sheets, paste rows, or CSV
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className={`${
                fullPage ? 'hidden lg:inline-flex' : 'inline-flex'
              } p-2 rounded-xl bg-white/10 hover:bg-white/20 text-white/90 transition-colors cursor-pointer shrink-0`}
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* 3 Input Source Tabs */}
          <div className="grid grid-cols-3 gap-1 bg-white/10 p-1 rounded-xl">
            <button
              type="button"
              onClick={() => setInputTab('sheet_url')}
              className={`flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-lg text-[11px] sm:text-xs font-bold transition-all cursor-pointer ${
                inputTab === 'sheet_url'
                  ? 'bg-white text-[#0B1B3D] shadow-xs'
                  : 'text-blue-100 hover:text-white'
              }`}
            >
              <Link2 className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">Google Sheet</span>
            </button>
            <button
              type="button"
              onClick={() => setInputTab('paste')}
              className={`flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-lg text-[11px] sm:text-xs font-bold transition-all cursor-pointer ${
                inputTab === 'paste'
                  ? 'bg-white text-[#0B1B3D] shadow-xs'
                  : 'text-blue-100 hover:text-white'
              }`}
            >
              <ClipboardPaste className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">Paste Rows</span>
            </button>
            <button
              type="button"
              onClick={() => setInputTab('csv_file')}
              className={`flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-lg text-[11px] sm:text-xs font-bold transition-all cursor-pointer ${
                inputTab === 'csv_file'
                  ? 'bg-white text-[#0B1B3D] shadow-xs'
                  : 'text-blue-100 hover:text-white'
              }`}
            >
              <Upload className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">CSV File</span>
            </button>
          </div>
        </div>

        {/* Main Content */}
        <div
          className={
            fullPage
              ? 'space-y-3'
              : 'flex-1 overflow-y-auto px-4 py-3.5 sm:px-5 space-y-3.5'
          }
        >
          {errorMsg && (
            <div className="flex items-start gap-2 text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-2xl p-3 font-semibold">
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Input Method Panel */}
          <div className="bg-white rounded-2xl border border-slate-200/90 p-3.5 space-y-2.5 shadow-2xs">
            {inputTab === 'sheet_url' && (
              <>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-800">
                    Google Sheet Link
                  </span>
                  <button
                    type="button"
                    onClick={handleDownloadSample}
                    className="inline-flex items-center gap-1 text-[11px] font-bold text-blue-600 hover:underline cursor-pointer whitespace-nowrap"
                  >
                    <Download className="w-3 h-3" />
                    Sample Template
                  </button>
                </div>
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="url"
                    placeholder="https://docs.google.com/spreadsheets/d/..."
                    value={sheetUrl}
                    onChange={(e) => setSheetUrl(e.target.value)}
                    className="flex-1 border border-slate-200 rounded-xl px-3 py-2 text-xs text-slate-800 placeholder-slate-400 outline-none focus:border-blue-400 bg-slate-50 focus:bg-white"
                  />
                  <button
                    type="button"
                    onClick={handleFetchGoogleSheet}
                    disabled={isFetchingSheet}
                    className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-60 text-white text-xs font-bold shadow-2xs shrink-0 cursor-pointer transition-colors"
                  >
                    {isFetchingSheet ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <FileSpreadsheet className="w-3.5 h-3.5" />
                    )}
                    <span>{isFetchingSheet ? 'Loading…' : 'Fetch Sheet'}</span>
                  </button>
                </div>
                <p className="text-[11px] text-slate-500 leading-snug">
                  Set Google Sheet <strong>Share → Anyone with the link (Viewer)</strong>, or copy rows directly in the <strong>Paste Rows</strong> tab.
                </p>
              </>
            )}

            {inputTab === 'paste' && (
              <>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-800">
                    Copy &amp; Paste from Google Sheets
                  </span>
                  <button
                    type="button"
                    onClick={handleDownloadSample}
                    className="inline-flex items-center gap-1 text-[11px] font-bold text-blue-600 hover:underline cursor-pointer whitespace-nowrap"
                  >
                    <Download className="w-3 h-3" />
                    Sample Template
                  </button>
                </div>
                <textarea
                  rows={4}
                  placeholder={INDUSTRY_UI.bulkPastePlaceholder}
                  value={rawDelimitedText}
                  onChange={(e) => {
                    setRawDelimitedText(e.target.value);
                    setLoadedLabel('Pasted rows');
                  }}
                  className="w-full border border-slate-200 rounded-xl px-3 py-2 text-xs font-mono text-slate-800 placeholder-slate-400 outline-none focus:border-blue-400 bg-slate-50 focus:bg-white"
                />
              </>
            )}

            {inputTab === 'csv_file' && (
              <>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-800">
                    Upload Google Sheets CSV (`.csv` / `.tsv`)
                  </span>
                  <button
                    type="button"
                    onClick={handleDownloadSample}
                    className="inline-flex items-center gap-1 text-[11px] font-bold text-blue-600 hover:underline cursor-pointer whitespace-nowrap"
                  >
                    <Download className="w-3 h-3" />
                    Sample Template
                  </button>
                </div>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".csv,.tsv,.txt,text/csv,text/tab-separated-values"
                  onChange={handleFileChange}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="w-full border-2 border-dashed border-slate-300 hover:border-blue-400 bg-slate-50 hover:bg-blue-50/40 rounded-2xl py-4 px-3 flex flex-col items-center justify-center gap-1.5 text-center transition-colors cursor-pointer"
                >
                  <Upload className="w-5 h-5 text-blue-600" />
                  <span className="text-xs font-bold text-slate-800">
                    {loadedLabel && inputTab === 'csv_file'
                      ? loadedLabel
                      : 'Tap to choose CSV / TSV exported from Google Sheets'}
                  </span>
                  <span className="text-[10px] text-slate-500">
                    Google Sheets → File → Download → Comma-separated values (.csv)
                  </span>
                </button>
              </>
            )}
          </div>

          {/* Assignment & Default Source Card */}
          <div className="bg-white rounded-2xl border border-slate-200/90 p-3.5 space-y-3 shadow-2xs">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800">
                <Users className="w-3.5 h-3.5 text-blue-600" />
                <span>Assign Leads To</span>
              </div>
              <div className="w-full sm:w-auto grid grid-cols-3 sm:inline-flex bg-slate-100 p-0.5 rounded-xl border border-slate-200 text-[11px] font-bold">
                <button
                  type="button"
                  onClick={() => setAssignMode('round_robin')}
                  className={`px-2 py-1.5 sm:px-2.5 sm:py-1 rounded-lg transition-all cursor-pointer text-center whitespace-nowrap ${
                    assignMode === 'round_robin'
                      ? 'bg-[#0B1B3D] text-white shadow-2xs'
                      : 'text-slate-600'
                  }`}
                >
                  Round-Robin
                </button>
                <button
                  type="button"
                  onClick={() => setAssignMode('single')}
                  className={`px-2 py-1.5 sm:px-2.5 sm:py-1 rounded-lg transition-all cursor-pointer text-center whitespace-nowrap ${
                    assignMode === 'single'
                      ? 'bg-[#0B1B3D] text-white shadow-2xs'
                      : 'text-slate-600'
                  }`}
                >
                  One Agent
                </button>
                <button
                  type="button"
                  onClick={() => setAssignMode('csv_column')}
                  className={`px-2 py-1.5 sm:px-2.5 sm:py-1 rounded-lg transition-all cursor-pointer text-center whitespace-nowrap ${
                    assignMode === 'csv_column'
                      ? 'bg-[#0B1B3D] text-white shadow-2xs'
                      : 'text-slate-600'
                  }`}
                >
                  Sheet Column
                </button>
              </div>
            </div>

            {assignMode === 'round_robin' ? (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-slate-500 font-medium">
                    Evenly split leads across selected staff ({roundRobinPool.length})
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setRoundRobinIds(
                        roundRobinIds.length === selectableUsers.length
                          ? [selectableUsers[0]?.id || currentUser.id]
                          : selectableUsers.map((u) => u.id)
                      )
                    }
                    className="text-blue-600 font-bold hover:underline cursor-pointer"
                  >
                    {roundRobinIds.length === selectableUsers.length ? 'Only First' : 'Select All'}
                  </button>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {selectableUsers.map((u) => {
                    const selected = roundRobinIds.includes(u.id);
                    return (
                      <button
                        key={u.id}
                        type="button"
                        onClick={() =>
                          setRoundRobinIds((prev) =>
                            prev.includes(u.id)
                              ? prev.length > 1
                                ? prev.filter((id) => id !== u.id)
                                : prev
                              : [...prev, u.id]
                          )
                        }
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl border text-[11px] font-bold transition-all cursor-pointer ${
                          selected
                            ? 'bg-blue-50 text-blue-800 border-blue-400'
                            : 'bg-slate-50 text-slate-500 border-slate-200 hover:bg-slate-100'
                        }`}
                      >
                        <UserAvatar
                          name={u.name}
                          avatar={u.avatar}
                          photoUrl={u.photoUrl}
                          sizeClass="w-4 h-4 text-[8px]"
                        />
                        <span>{u.name.split(' ')[0]}</span>
                        {selected && <Check className="w-3 h-3 text-blue-600" />}
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="text-[11px] font-bold text-slate-600 block mb-1">
                    {assignMode === 'csv_column' ? 'Fallback Agent (if blank in sheet)' : 'Assign All Leads To'}
                  </label>
                  <CustomSelect
                    value={singleAgentName}
                    onChange={setSingleAgentName}
                    menuTitle="Select Staff Member"
                    options={selectableUsers.map((u) => ({
                      value: u.name,
                      label: u.name,
                      avatar: u.avatar || u.name.slice(0, 2),
                    }))}
                  />
                </div>
                <div>
                  <label className="text-[11px] font-bold text-slate-600 block mb-1">
                    Default Source (if not in sheet)
                  </label>
                  <CustomSelect
                    value={defaultSource}
                    onChange={setDefaultSource}
                    menuTitle="Default Source"
                    menuPlacement={fullPage ? 'bottom' : 'top'}
                    options={DEFAULT_SOURCES.map((s) => ({ value: s, label: s }))}
                  />
                </div>
              </div>
            )}

            {assignMode === 'round_robin' && (
              <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100">
                <span className="text-[11px] font-semibold text-slate-500">
                  Default Source (if not in sheet):
                </span>
                <CustomSelect
                  value={defaultSource}
                  onChange={setDefaultSource}
                  menuTitle="Default Source"
                  menuAlign="right"
                  menuPlacement={fullPage ? 'bottom' : 'top'}
                  menuWidthClass="w-44"
                  buttonClassName="inline-flex items-center gap-1.5 border border-slate-200 hover:border-slate-300 rounded-xl px-2.5 py-1.5 text-[11px] font-bold text-slate-800 bg-slate-50 hover:bg-slate-100 outline-none cursor-pointer transition-colors"
                  options={DEFAULT_SOURCES.map((s) => ({ value: s, label: s }))}
                />
              </div>
            )}

            {defaultSource === 'Other' && (
              <div className="pt-2 border-t border-slate-100">
                <label className="text-[11px] font-bold text-slate-700 block mb-1">
                  Enter Custom Lead Source *
                </label>
                <input
                  type="text"
                  placeholder="e.g. Newspaper, Exhibition, Cold Call, Pamphlet…"
                  value={customDefaultSource}
                  onChange={(e) => setCustomDefaultSource(e.target.value)}
                  className="w-full border border-blue-300 rounded-xl px-3 py-2 text-xs text-slate-900 bg-blue-50/30 outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
                  autoFocus
                />
              </div>
            )}
          </div>

          {/* Live Validation & Preview */}
          {(rawDelimitedText.trim() || preview.ready.length > 0) && (
            <div className="bg-white rounded-2xl border border-slate-200/90 p-3.5 space-y-3 shadow-2xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-[11px] font-extrabold">
                    <CheckCircle2 className="w-3 h-3" />
                    {resolvedRows.length} Ready
                  </span>
                  {preview.duplicates.length > 0 && (
                    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-amber-50 text-amber-800 border border-amber-200 text-[11px] font-bold">
                      {preview.duplicates.length} Duplicates Skipped
                    </span>
                  )}
                  {preview.invalid.length > 0 && (
                    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-rose-50 text-rose-700 border border-rose-200 text-[11px] font-bold">
                      {preview.invalid.length} Invalid
                    </span>
                  )}
                </div>

                {(preview.duplicates.length > 0 || preview.invalid.length > 0) && (
                  <button
                    type="button"
                    onClick={() => setShowIssues((prev) => !prev)}
                    className="text-[11px] font-bold text-blue-600 hover:underline cursor-pointer"
                  >
                    {showIssues ? 'Hide Skipped' : 'View Skipped Rows'}
                  </button>
                )}
              </div>

              {splitSummary.length > 1 && (
                <div className="text-[11px] text-slate-600 bg-slate-50 border border-slate-200/80 rounded-xl px-3 py-1.5 flex flex-wrap gap-x-3 gap-y-1">
                  <span className="font-bold text-slate-700">Split:</span>
                  {splitSummary.map(([agent, count]) => (
                    <span key={agent} className="font-medium">
                      <strong className="text-slate-900">{agent.split(' ')[0]}</strong>: {count}
                    </span>
                  ))}
                </div>
              )}

              {showIssues && (
                <div className="max-h-32 overflow-y-auto bg-slate-50 border border-slate-200 rounded-xl p-2 space-y-1 text-[11px]">
                  {[...preview.duplicates, ...preview.invalid].slice(0, 40).map((issue) => (
                    <div key={`${issue.rowNumber}-${issue.reason}`} className="flex items-center justify-between gap-2 text-slate-600">
                      <span className="truncate">
                        Row {issue.rowNumber}: <strong>{issue.rawName || '(No name)'}</strong> ·{' '}
                        <span className="font-mono">{issue.rawPhone || 'No phone'}</span>
                      </span>
                      <span className="shrink-0 font-bold text-[10px] uppercase text-amber-700">
                        {issue.reason === 'duplicate_in_crm'
                          ? 'In CRM'
                          : issue.reason === 'duplicate_in_batch'
                          ? 'Dup Row'
                          : issue.reason === 'missing_name'
                          ? 'No Name'
                          : 'Bad Phone'}
                      </span>
                    </div>
                  ))}
                </div>
              )}

              {resolvedRows.length > 0 && (
                <div className="max-h-44 overflow-y-auto border border-slate-200/80 rounded-xl divide-y divide-slate-100">
                  {resolvedRows.slice(0, 50).map((r) => (
                    <div
                      key={`${r.rowNumber}-${r.phone10}`}
                      className="flex items-center justify-between gap-2 px-3 py-2 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="font-bold text-slate-900 truncate">{r.name}</div>
                        <div className="text-[11px] text-slate-500 font-mono truncate">
                          {r.phone}
                          {r.propertyInterest && ` · ${r.propertyInterest}`}
                        </div>
                      </div>
                      <div className="shrink-0 text-right">
                        <span className="inline-block text-[10px] font-bold px-2 py-0.5 rounded-md bg-blue-50 text-blue-700 border border-blue-200">
                          {r.resolvedAgent.split(' ')[0]}
                        </span>
                        <div className="text-[10px] text-slate-400 mt-0.5">{r.resolvedSource}</div>
                      </div>
                    </div>
                  ))}
                  {resolvedRows.length > 50 && (
                    <div className="px-3 py-1.5 text-center text-[11px] font-semibold text-slate-500 bg-slate-50">
                      + {resolvedRows.length - 50} more leads ready to import
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer / Primary Import & Cancel Actions */}
        <div
          className={
            fullPage
              ? 'bg-white rounded-2xl border border-slate-200/90 p-3 shadow-2xs flex items-center gap-2.5'
              : 'shrink-0 bg-white border-t border-slate-200 px-4 py-3 sm:px-5 flex items-center gap-2.5'
          }
        >
          <button
            type="button"
            onClick={onClose}
            className="px-4 sm:px-5 py-2.5 rounded-xl border border-slate-200 bg-slate-100 hover:bg-slate-200 text-xs font-bold text-slate-700 cursor-pointer transition-colors"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleSubmit}
            disabled={isImporting || resolvedRows.length === 0}
            className="flex-1 py-2.5 px-4 rounded-xl bg-blue-600 hover:bg-blue-500 disabled:bg-slate-200 disabled:text-slate-400 disabled:shadow-none text-white text-xs font-bold shadow-sm inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:cursor-not-allowed transition-colors"
          >
            {isImporting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            <span>
              {isImporting
                ? 'Importing Leads…'
                : `Import ${resolvedRows.length} ${resolvedRows.length === 1 ? 'Lead' : 'Leads'} to Fresh`}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
