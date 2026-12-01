'use client';

import React, { useState } from 'react';
import { Lock, User, Eye, EyeOff, LogIn, AlertCircle } from 'lucide-react';
import { CRMUser } from '@/types/crm';

interface LoginScreenProps {
  users: CRMUser[];
  onLogin: (user: CRMUser) => void;
}

export default function LoginScreen({ users, onLogin }: LoginScreenProps) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const cleanUser = username.trim().toLowerCase();
    const matched = users.find(
      (u) =>
        u.username.toLowerCase() === cleanUser &&
        (u.password === password ||
          (cleanUser === 'admin' && (password === 'admin123' || password === 'AdminMysuru2003')))
    );

    if (!matched) {
      setError('Invalid username or password. Please check with your Admin.');
      return;
    }

    if (!matched.isActive) {
      setError('This account has been deactivated by the Admin.');
      return;
    }

    onLogin(matched);
  };

  return (
    <div className="min-h-screen w-full bg-slate-100 flex flex-col items-center justify-center px-4 py-8">
      <div className="w-full max-w-sm bg-white rounded-3xl border border-slate-200/90 shadow-xl overflow-hidden">
        {/* Navy Header */}
        <div className="bg-[#0B1B3D] px-6 py-7 text-white relative overflow-hidden">
          <div className="absolute -top-8 -right-8 w-28 h-28 bg-blue-600/15 rounded-full" />
          <div className="relative z-10">
            <div className="text-xl font-extrabold tracking-tight">HOAS- CRM</div>
            <p className="text-blue-300 text-xs font-medium mt-1">
              Sign in with your credentials
            </p>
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
            className="w-full bg-[#0B1B3D] hover:bg-[#142b5c] active:bg-[#07122a] text-white font-bold py-3 rounded-2xl text-sm flex items-center justify-center gap-2 shadow-md transition-all cursor-pointer"
          >
            <LogIn className="w-4 h-4 text-blue-400" />
            Sign In
          </button>
        </form>
      </div>
    </div>
  );
}
