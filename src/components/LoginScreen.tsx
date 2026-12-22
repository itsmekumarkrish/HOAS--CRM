'use client';

import React, { useState } from 'react';
import { Lock, User, Eye, EyeOff, LogIn, AlertCircle } from 'lucide-react';
import { CRMUser } from '@/types/crm';
import { BRAND } from '@/lib/tenantConfig';

interface LoginScreenProps {
  users?: CRMUser[];
  apkOnlyStaff?: boolean;
  onLogin: (user: CRMUser, token?: string) => void;
}

export default function LoginScreen({ onLogin, apkOnlyStaff = false }: LoginScreenProps) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    setError(null);

    const cleanUser = username.trim().toLowerCase();
    if (!cleanUser || !password) {
      setError('Enter your username and password.');
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: cleanUser, password }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success || !json.user) {
        setError(json?.error || 'Invalid username or password. Please check with your Admin.');
        return;
      }
      onLogin(json.user as CRMUser, json.token ? String(json.token) : undefined);
    } catch {
      setError('Network error while signing in. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen w-full bg-slate-100 flex flex-col items-center justify-center px-4 py-8">
      <div className="w-full max-w-sm bg-white rounded-3xl border border-slate-200/90 shadow-xl overflow-hidden">
        {/* Navy Header */}
        <div className="bg-[#0B1B3D] px-6 py-7 text-white relative overflow-hidden">
          <div className="absolute -top-8 -right-8 w-28 h-28 bg-blue-600/15 rounded-full" />
          <div className="relative z-10 flex items-center gap-3.5">
            {BRAND.logoUrl && (
              <img
                src={BRAND.logoUrl}
                alt={BRAND.appName}
                className="w-14 h-14 rounded-full object-contain shrink-0 shadow-lg ring-1 ring-amber-300/40"
              />
            )}
            <div className="min-w-0">
              <div className="text-xl font-extrabold tracking-tight">{BRAND.appName}</div>
              <p className="text-blue-300 text-xs font-medium mt-1">
                Sign in with your credentials
              </p>
            </div>
          </div>
        </div>

        {/* Form */}
        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          {error && (
            <div className="flex items-start gap-2 bg-rose-50 border border-rose-200 text-rose-700 rounded-2xl p-3 text-xs font-medium">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          <div>
            <label className="text-xs font-bold text-slate-600 block mb-1.5">
              Username
            </label>
            <div className="flex items-center gap-2 border border-slate-200 rounded-xl px-3 py-2.5 focus-within:ring-2 focus-within:ring-blue-500/30 focus-within:border-blue-400 bg-slate-50/50">
              <User className="w-4 h-4 text-slate-400 shrink-0" />
              <input
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="Enter username"
                autoComplete="username"
                className="flex-1 text-sm bg-transparent outline-none text-slate-900 placeholder-slate-400"
                required
              />
            </div>
          </div>

          <div>
            <label className="text-xs font-bold text-slate-600 block mb-1.5">
              Password
            </label>
            <div className="flex items-center gap-2 border border-slate-200 rounded-xl px-3 py-2.5 focus-within:ring-2 focus-within:ring-blue-500/30 focus-within:border-blue-400 bg-slate-50/50">
              <Lock className="w-4 h-4 text-slate-400 shrink-0" />
              <input
                type={showPassword ? 'text' : 'password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter password"
                autoComplete="current-password"
                className="flex-1 text-sm bg-transparent outline-none text-slate-900 placeholder-slate-400"
                required
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                className="text-slate-400 hover:text-slate-600 cursor-pointer"
                title={showPassword ? 'Hide password' : 'Show password'}
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <button
            type="submit"
            disabled={isSubmitting}
            className="w-full bg-[#0B1B3D] hover:bg-[#163168] active:bg-[#08142E] disabled:opacity-60 disabled:cursor-not-allowed text-white font-bold py-3 rounded-2xl text-sm flex items-center justify-center gap-2 shadow-md transition-all cursor-pointer"
          >
            <LogIn className="w-4 h-4 text-blue-400" />
            {isSubmitting ? 'Signing in…' : 'Sign In'}
          </button>

          {apkOnlyStaff && (
            <p className="text-[11px] text-center text-slate-500 pt-1">
              Web login is for <strong className="text-slate-700">Admin &amp; Managers</strong> only. Staff use the Android CRM app.
            </p>
          )}
        </form>
      </div>
    </div>
  );
}
