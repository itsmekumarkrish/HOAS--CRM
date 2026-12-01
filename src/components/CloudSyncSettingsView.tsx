'use client';

import React, { useState } from 'react';
import {
  HardDrive,
  RefreshCw,
  Key,
  ChevronRight,
} from 'lucide-react';

export default function CloudSyncSettingsView() {
  const [period, setPeriod] = useState('daily');
  const [sim, setSim] = useState('both');
  const [googleAccount] = useState('sales.keyown@gmail.com');
  const [lastBackup, setLastBackup] = useState('Yesterday, 7:24 PM');
  const [isBackingUp, setIsBackingUp] = useState(false);

  const handleBackupNow = () => {
    setIsBackingUp(true);
    setTimeout(() => {
      setIsBackingUp(false);
      setLastBackup('Just now');
      alert('Cloud sync completed! All call logs and notes backed up successfully.');
    }, 1200);
  };

  return (
    <div className="w-full max-w-xl mx-auto space-y-4 sm:space-y-5">
      {/* Main Container Card */}
      <div className="bg-white rounded-2xl border border-slate-200/90 shadow-sm p-4 sm:p-5 space-y-4">
        <div className="flex items-center gap-2 pb-3.5 border-b border-slate-100">
          <HardDrive className="w-4 h-4 text-slate-700" />
          <h2 className="text-base sm:text-lg font-bold text-slate-900">Cloud Backup Settings</h2>
        </div>

        {/* Last Backup Card */}
        <div className="bg-slate-50/80 rounded-xl p-4 border border-slate-200/80 space-y-3">
          <div>
            <h3 className="font-bold text-slate-900 text-sm">Last Backup</h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Backup your call logs and client dispositions to cloud.
            </p>
          </div>

          <div className="text-xs font-semibold text-slate-700">
            Last Backup: <span className="font-bold text-slate-900">{lastBackup}</span>
          </div>

          <button
            onClick={handleBackupNow}
            disabled={isBackingUp}
            className="w-full sm:w-auto px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 font-semibold text-white text-xs shadow-xs transition-all flex items-center justify-center gap-1.5"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isBackingUp ? 'animate-spin' : ''}`} />
            <span>{isBackingUp ? 'Backing up...' : 'Backup now'}</span>
          </button>
        </div>

        {/* Google Drive / Cloud Settings Options */}
        <div className="space-y-2.5">
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">Device & Frequency Config</h3>

          {/* Backup Frequency */}
          <div className="flex items-center justify-between p-3 rounded-xl border border-slate-200 hover:border-slate-300 transition-colors">
            <div>
              <span className="block text-xs font-semibold text-slate-800">Backup Frequency</span>
              <span className="text-[11px] text-slate-500">Auto background sync interval</span>
            </div>
            <select
              value={period}
              onChange={(e) => setPeriod(e.target.value)}
              className="text-xs font-semibold bg-slate-50 border border-slate-200 rounded-lg px-2 py-1 focus:outline-none"
            >
              <option value="realtime">Real-Time (Instant)</option>
              <option value="daily">Daily</option>
              <option value="weekly">Weekly</option>
              <option value="manual">Manual only</option>
            </select>
          </div>

          {/* Select SIM */}
          <div className="flex items-center justify-between p-3 rounded-xl border border-slate-200 hover:border-slate-300 transition-colors">
            <div>
              <span className="block text-xs font-semibold text-slate-800">SIM Selection</span>
              <span className="text-[11px] text-slate-500">Filter work vs personal numbers</span>
            </div>
            <select
              value={sim}
              onChange={(e) => setSim(e.target.value)}
              className="text-xs font-semibold bg-slate-50 border border-slate-200 rounded-lg px-2 py-1 focus:outline-none"
            >
              <option value="both">Both SIM 1 & SIM 2</option>
              <option value="sim1">SIM 1 Only (Work)</option>
              <option value="sim2">SIM 2 Only</option>
            </select>
          </div>

          {/* Connected Account */}
          <div className="flex items-center justify-between p-3 rounded-xl border border-slate-200 hover:border-slate-300 transition-colors">
            <div>
              <span className="block text-xs font-semibold text-slate-800">Connected Account</span>
              <span className="text-[11px] text-emerald-600 font-semibold">{googleAccount}</span>
            </div>
            <button
              onClick={() => alert("Google Drive API OAuth connection active.")}
              className="text-xs font-semibold text-slate-700 hover:text-slate-900 flex items-center gap-0.5"
            >
              <span>Manage</span>
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* API Endpoint for Mobile App */}
        <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5">
          <div className="flex items-center gap-1.5 text-xs font-bold text-slate-900">
            <Key className="w-3.5 h-3.5 text-slate-700" />
            <span>Mobile App Sync API Endpoint</span>
          </div>
          <div className="bg-white p-2 rounded-lg border border-slate-200 font-mono text-[11px] text-slate-700 select-all overflow-x-auto">
            POST /api/calls/sync
          </div>
        </div>
      </div>
    </div>
  );
}
