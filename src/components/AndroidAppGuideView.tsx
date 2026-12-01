'use client';

import React from 'react';
import {
  Smartphone,
  Cpu,
  Layers,
  ShieldCheck,
  Code2,
  Terminal,
} from 'lucide-react';

export default function AndroidAppGuideView() {
  return (
    <div className="w-full max-w-xl mx-auto space-y-4">
      {/* 3 Core Architecture Pillars */}
      <div className="space-y-2.5">
        <div className="bg-white p-3.5 rounded-xl border border-slate-200/80 shadow-2xs flex items-start gap-3">
          <div className="w-7 h-7 rounded-lg bg-slate-100 flex items-center justify-center text-slate-800 shrink-0 mt-0.5">
            <Cpu className="w-4 h-4" />
          </div>
          <div>
            <h3 className="font-bold text-slate-900 text-xs">1. Call State Listener</h3>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Android <code className="text-slate-800 font-mono bg-slate-100 px-1 py-0.2 rounded">BroadcastReceiver</code> catches{' '}
              <code className="text-slate-800 font-mono bg-slate-100 px-1 py-0.2 rounded">EXTRA_STATE_IDLE</code> on call termination.
            </p>
          </div>
        </div>

        <div className="bg-white p-3.5 rounded-xl border border-slate-200/80 shadow-2xs flex items-start gap-3">
          <div className="w-7 h-7 rounded-lg bg-blue-50 flex items-center justify-center text-blue-700 shrink-0 mt-0.5">
            <Layers className="w-4 h-4" />
          </div>
          <div>
            <h3 className="font-bold text-slate-900 text-xs">2. Post-Call Overlay</h3>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Uses <code className="text-slate-800 font-mono bg-slate-100 px-1 py-0.2 rounded">SYSTEM_ALERT_WINDOW</code> permission to render the{' '}
              <strong>"Last Call Details"</strong> modal immediately over the home screen or native phone dialer.
            </p>
          </div>
        </div>

        <div className="bg-white p-3.5 rounded-xl border border-slate-200/80 shadow-2xs flex items-start gap-3">
          <div className="w-7 h-7 rounded-lg bg-emerald-50 flex items-center justify-center text-emerald-700 shrink-0 mt-0.5">
            <ShieldCheck className="w-4 h-4" />
          </div>
          <div>
            <h3 className="font-bold text-slate-900 text-xs">3. Background Cloud & Audio Sync (Option 1)</h3>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Watches native recorder directory (<code className="text-slate-800 font-mono bg-slate-100 px-1 py-0.2 rounded">/Recordings/Call/</code>) on Samsung/OnePlus/Xiaomi/Vivo, matches audio timestamp, and syncs recording file to{' '}
              <code className="text-slate-800 font-mono bg-slate-100 px-1 py-0.2 rounded">POST /api/calls/sync</code>.
            </p>
          </div>
        </div>
      </div>

      {/* Permissions */}
      <div className="bg-white p-4 rounded-xl border border-slate-200/90 shadow-2xs space-y-2">
        <h3 className="font-bold text-slate-900 text-xs flex items-center gap-1.5">
          <Code2 className="w-4 h-4 text-slate-700" />
          <span>Android Permissions (`AndroidManifest.xml`)</span>
        </h3>

        <div className="bg-slate-900 text-slate-200 p-3 rounded-lg text-[11px] font-mono overflow-x-auto space-y-1">
          <p className="text-emerald-400">&lt;uses-permission android:name=&quot;android.permission.READ_CALL_LOG&quot; /&gt;</p>
          <p className="text-emerald-400">&lt;uses-permission android:name=&quot;android.permission.READ_PHONE_STATE&quot; /&gt;</p>
          <p className="text-emerald-400">&lt;uses-permission android:name=&quot;android.permission.SYSTEM_ALERT_WINDOW&quot; /&gt;</p>
          <p className="text-emerald-400">&lt;uses-permission android:name=&quot;android.permission.FOREGROUND_SERVICE&quot; /&gt;</p>
        </div>
      </div>
    </div>
  );
}
