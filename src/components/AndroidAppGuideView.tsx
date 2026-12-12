'use client';

import React from 'react';
import {
  Smartphone,
  Download,
  PhoneCall,
  Mic,
  ShieldCheck,
  CheckCircle2,
  ExternalLink,
} from 'lucide-react';

const APK_BUILDS_URL =
  'https://github.com/itsmekumarkrish/HOAS--CRM/releases/download/latest/hoas-crm-app.apk';

export default function AndroidAppGuideView() {
  return (
    <div className="w-full max-w-2xl mx-auto space-y-4">
      {/* Hero Download Card */}
      <div className="bg-blue-50 text-slate-900 rounded-3xl p-5 sm:p-6 shadow-xs space-y-4 border border-blue-200">
        <div className="flex items-start justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-white border border-blue-200 flex items-center justify-center shrink-0">
              <Smartphone className="w-6 h-6 text-blue-600" />
            </div>
            <div>
              <h2 className="font-extrabold text-slate-900 text-base sm:text-lg leading-tight">
                HOAS- CRM Android Companion App
              </h2>
              <p className="text-xs text-blue-700 mt-0.5 font-medium">
                Auto-sync SIM call logs, call recordings &amp; live On-Call status
              </p>
            </div>
          </div>
          <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase px-2.5 py-1 rounded-full bg-emerald-100 border border-emerald-200 text-emerald-800">
            <CheckCircle2 className="w-3 h-3" />
            Staff Ready
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-[11px] font-semibold text-slate-700">
          <div className="bg-white border border-blue-100 rounded-xl px-3 py-2 flex items-center gap-2">
            <PhoneCall className="w-4 h-4 text-blue-600 shrink-0" />
            <span>1-Tap SIM Dialing</span>
          </div>
          <div className="bg-white border border-blue-100 rounded-xl px-3 py-2 flex items-center gap-2">
            <Mic className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>Auto Recording Upload</span>
          </div>
          <div className="bg-white border border-blue-100 rounded-xl px-3 py-2 flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-amber-600 shrink-0" />
            <span>Live On-Call Status</span>
          </div>
        </div>

        <a
          href={APK_BUILDS_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-extrabold shadow-xs transition-colors"
        >
          <Download className="w-4 h-4" />
          Download Latest Android APK
          <ExternalLink className="w-3.5 h-3.5 opacity-80" />
        </a>
      </div>

      {/* Simple 3-Step Employee Setup Guide */}
      <div className="bg-white rounded-3xl border border-slate-200/90 shadow-2xs p-4 sm:p-5 space-y-3">
        <h3 className="font-bold text-slate-900 text-sm">
          Quick 3-Step Phone Setup
        </h3>

        <div className="space-y-2.5 text-xs">
          <div className="flex items-start gap-3 bg-slate-50 border border-slate-100 rounded-2xl p-3">
            <span className="w-6 h-6 rounded-full bg-blue-600 text-white text-[11px] font-extrabold flex items-center justify-center shrink-0">
              1
            </span>
            <div>
              <p className="font-bold text-slate-900">Install the APK on your Android Phone</p>
              <p className="text-[11px] text-slate-500 mt-0.5 leading-relaxed">
                Tap <strong>Download Latest Android APK</strong> above to download{' '}
                <strong>hoas-crm-app.apk</strong> directly, tap it to install/update, and allow Chrome/Files when prompted.
              </p>
            </div>
          </div>

          <div className="flex items-start gap-3 bg-slate-50 border border-slate-100 rounded-2xl p-3">
            <span className="w-6 h-6 rounded-full bg-blue-600 text-white text-[11px] font-extrabold flex items-center justify-center shrink-0">
              2
            </span>
            <div>
              <p className="font-bold text-slate-900">Sign In &amp; Allow Phone Permissions</p>
              <p className="text-[11px] text-slate-500 mt-0.5 leading-relaxed">
                Log in with your staff username &amp; password, then tap <strong>Allow</strong> for Phone, Call Logs, Notifications, and your Call Recordings folder.
              </p>
            </div>
          </div>

          <div className="flex items-start gap-3 bg-slate-50 border border-slate-100 rounded-2xl p-3">
            <span className="w-6 h-6 rounded-full bg-emerald-600 text-white text-[11px] font-extrabold flex items-center justify-center shrink-0">
              3
            </span>
            <div>
              <p className="font-bold text-slate-900">Turn On Auto-Call Recording &amp; Company SIM Filter</p>
              <p className="text-[11px] text-slate-500 mt-0.5 leading-relaxed">
                Keep native SIM call recording enabled in your Android Phone dialer settings. In <strong>APK v1.7.0+</strong>, only your assigned <strong>Company SIM</strong> calls and recordings sync automatically — personal SIM calls are never recorded or uploaded. If your carrier hides the SIM number on a Dual-SIM phone, confirm <strong>SIM 1</strong> or <strong>SIM 2</strong> inside your CRM Profile once.
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
