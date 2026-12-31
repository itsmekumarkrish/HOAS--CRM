'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bell,
  Bot,
  Loader2,
  Send,
  Sparkles,
  Volume2,
  X,
} from 'lucide-react';
import { CRMUser, TeamChatMessage } from '@/types/crm';
import { isSuperAdminUser } from '@/lib/permissions';

interface TeamChatModalProps {
  currentUser: CRMUser;
  staffUsers: CRMUser[];
  authToken?: string | null;
  onUnreadCountChange: (count: number) => void;
  onClose: () => void;
  onShowToast?: (msg: string) => void;
}

export default function TeamChatModal({
  currentUser,
  staffUsers,
  authToken,
  onUnreadCountChange,
  onClose,
  onShowToast,
}: TeamChatModalProps) {
  const isManagerOrAdmin = currentUser.role === 'admin' || currentUser.role === 'manager';
  const nonAdminStaff = useMemo(
    () => staffUsers.filter((u) => u.isActive && u.role !== 'admin' && !isSuperAdminUser(u)),
    [staffUsers]
  );

  const [messages, setMessages] = useState<TeamChatMessage[]>([]);
  const [unreadByAgent, setUnreadByAgent] = useState<Record<string, number>>({});
  const [selectedAgentId, setSelectedAgentId] = useState<string>(
    isManagerOrAdmin ? 'ALL' : currentUser.id
  );
  const [draft, setDraft] = useState('');
  const [isLoading, setIsLoading] = useState(true);
  const [isSending, setIsSending] = useState(false);
  const [isAuditing, setIsAuditing] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const listBottomRef = useRef<HTMLDivElement | null>(null);

  const authHeaders = useMemo(
    () => ({
      'Content-Type': 'application/json',
      ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
    }),
    [authToken]
  );

  const loadMessages = async (markAsRead = true) => {
    try {
      const res = await fetch('/api/team-chat', {
        headers: authToken ? { Authorization: `Bearer ${authToken}` } : undefined,
        cache: 'no-store',
      });
      const json = await res.json().catch(() => null);
      if (json?.success) {
        setMessages(json.messages || []);
        setUnreadByAgent(json.unreadByAgent || {});
        onUnreadCountChange(Number(json.unreadCount || 0));

        if (markAsRead && Number(json.unreadCount || 0) > 0) {
          const markRes = await fetch('/api/team-chat', {
            method: 'POST',
            headers: authHeaders,
            body: JSON.stringify({
              action: 'mark_read',
              agentId: isManagerOrAdmin ? selectedAgentId : currentUser.id,
            }),
          });
          const markJson = await markRes.json().catch(() => null);
          if (markJson?.success) {
            setMessages(markJson.messages || []);
            setUnreadByAgent(markJson.unreadByAgent || {});
            onUnreadCountChange(Number(markJson.unreadCount || 0));
          }
        }
      }
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    void loadMessages(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    listBottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, selectedAgentId]);

  const visibleMessages = useMemo(() => {
    if (!isManagerOrAdmin) return messages;
    if (selectedAgentId === 'ALL') return messages;
    return messages.filter((m) => m.agentId === selectedAgentId);
  }, [messages, isManagerOrAdmin, selectedAgentId]);

  const handleSelectAgent = async (agentId: string) => {
    setSelectedAgentId(agentId);
    if (isManagerOrAdmin && agentId !== 'ALL' && (unreadByAgent[agentId] || 0) > 0) {
      const res = await fetch('/api/team-chat', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ action: 'mark_read', agentId }),
      });
      const json = await res.json().catch(() => null);
      if (json?.success) {
        setMessages(json.messages || []);
        setUnreadByAgent(json.unreadByAgent || {});
        onUnreadCountChange(Number(json.unreadCount || 0));
      }
    }
  };

  const handleRunAuditNow = async () => {
    setIsAuditing(true);
    try {
      const res = await fetch('/api/team-chat', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          action: 'audit_now',
          agentId: selectedAgentId,
        }),
      });
      const json = await res.json().catch(() => null);
      if (json?.success) {
        setMessages(json.messages || []);
        setUnreadByAgent(json.unreadByAgent || {});
        onUnreadCountChange(Number(json.unreadCount || 0));
        onShowToast?.(
          json.createdCount > 0
            ? `Sent ${json.createdCount} new AI Coach alert(s) to team.`
            : 'All team follow-ups & calls are already up to date with AI Coach.'
        );
      }
    } finally {
      setIsAuditing(false);
    }
  };

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = draft.trim();
    if (!text) return;
    setIsSending(true);
    try {
      const res = await fetch('/api/team-chat', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          action: 'send',
          agentId: isManagerOrAdmin ? selectedAgentId : currentUser.id,
          message: text,
        }),
      });
      const json = await res.json().catch(() => null);
      if (json?.success) {
        setDraft('');
        setMessages(json.messages || []);
        setUnreadByAgent(json.unreadByAgent || {});
        onUnreadCountChange(Number(json.unreadCount || 0));
        onShowToast?.(
          isManagerOrAdmin
            ? selectedAgentId === 'ALL'
              ? 'Broadcast sent to all active staff'
              : 'Message sent with phone notification'
            : 'Reply sent to management & AI Coach'
        );
      }
    } finally {
      setIsSending(false);
    }
  };

  const handleSpeakReplies = () => {
    const replies = messages.filter((m) => m.senderRole === 'employee').slice(-5);
    const speechText =
      replies.length > 0
        ? replies
            .map((r) => `${r.agentName} replied${r.leadName ? ` regarding ${r.leadName}` : ''}: ${r.message}`)
            .join('. ')
        : 'No salesperson replies in Team Coach yet. Tap Auto-Audit Team to send coaching questions first.';

    if (audioRef.current) {
      audioRef.current.pause();
    }
    setIsSpeaking(true);
    const url = `/api/ai/tts?text=${encodeURIComponent(speechText.slice(0, 750))}&gender=male`;
    const audio = new Audio(url);
    audioRef.current = audio;
    audio.onended = () => setIsSpeaking(false);
    audio.onerror = () => setIsSpeaking(false);
    audio.play().catch(() => setIsSpeaking(false));
  };

  return (
    <div
      className="fixed inset-0 z-[85] bg-slate-950/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-lg rounded-t-3xl sm:rounded-3xl shadow-2xl overflow-hidden max-h-[88vh] flex flex-col bg-white border border-slate-200"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="bg-[#0B1B3D] text-white px-4 py-3.5 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-2xl bg-gradient-to-br from-rose-500 to-indigo-600 flex items-center justify-center shrink-0">
              <Bell className="w-4 h-4 text-white" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-extrabold truncate">
                {isManagerOrAdmin ? 'AI Team Coach & Alerts' : 'Coaching & Action Alerts'}
              </h3>
              <p className="text-[11px] text-blue-200 truncate">
                {isManagerOrAdmin
                  ? 'Fact-checked coaching + staff replies'
                  : 'Action items & guidance from AI Coach'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {isManagerOrAdmin && (
              <>
                <button
                  type="button"
                  onClick={handleSpeakReplies}
                  title="Speak latest salesperson replies aloud"
                  className="p-2 rounded-xl bg-white/10 hover:bg-white/20 text-white cursor-pointer"
                >
                  <Volume2 className={`w-4 h-4 ${isSpeaking ? 'text-emerald-300 animate-pulse' : ''}`} />
                </button>
                <button
                  type="button"
                  onClick={handleRunAuditNow}
                  disabled={isAuditing}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-white text-[11px] font-bold cursor-pointer disabled:opacity-60"
                >
                  {isAuditing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                  <span>Auto-Audit</span>
                </button>
              </>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-xl hover:bg-white/15 text-blue-100 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Staff Filter Strip (Admin / Manager) */}
        {isManagerOrAdmin && (
          <div className="px-3 py-2 bg-slate-50 border-b border-slate-200 flex items-center gap-1.5 overflow-x-auto">
            <button
              type="button"
              onClick={() => handleSelectAgent('ALL')}
              className={`px-2.5 py-1 rounded-full text-[11px] font-bold whitespace-nowrap cursor-pointer ${
                selectedAgentId === 'ALL'
                  ? 'bg-blue-600 text-white'
                  : 'bg-white border border-slate-200 text-slate-700'
              }`}
            >
              All Staff ({messages.length})
            </button>
            {nonAdminStaff.map((u) => {
              const unread = unreadByAgent[u.id] || 0;
              return (
                <button
                  key={u.id}
                  type="button"
                  onClick={() => handleSelectAgent(u.id)}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold whitespace-nowrap cursor-pointer ${
                    selectedAgentId === u.id
                      ? 'bg-blue-600 text-white'
                      : 'bg-white border border-slate-200 text-slate-700'
                  }`}
                >
                  <span>{u.name}</span>
                  {unread > 0 && (
                    <span className="px-1.5 rounded-full bg-rose-500 text-white text-[10px] font-extrabold">
                      {unread}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        )}

        {/* Messages Thread */}
        <div className="flex-1 overflow-y-auto p-3.5 space-y-2.5 bg-slate-50">
          {isLoading ? (
            <div className="py-10 flex items-center justify-center gap-2 text-xs text-slate-500">
              <Loader2 className="w-4 h-4 animate-spin" /> Loading alerts...
            </div>
          ) : visibleMessages.length === 0 ? (
            <div className="py-10 text-center space-y-2">
              <p className="text-xs font-bold text-slate-700">No coaching messages yet</p>
              {isManagerOrAdmin ? (
                <p className="text-[11px] text-slate-500 max-w-xs mx-auto">
                  Tap <strong>Auto-Audit</strong> above to check missed follow-ups, call issues, and missing dates and notify staff automatically.
                </p>
              ) : (
                <p className="text-[11px] text-slate-500">
                  Any AI Coach reminders or manager messages will appear here.
                </p>
              )}
            </div>
          ) : (
            visibleMessages.map((msg) => {
              const isFromStaff = msg.senderRole === 'employee';
              const isAi = msg.senderRole === 'ai_coach';
              return (
                <div
                  key={msg.id}
                  className={`rounded-2xl p-3 border text-xs space-y-1.5 ${
                    isFromStaff
                      ? 'bg-emerald-50 border-emerald-200 ml-6'
                      : isAi
                      ? 'bg-white border-rose-200 mr-4 shadow-xs'
                      : 'bg-blue-50 border-blue-200 mr-4'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1 font-extrabold text-slate-900">
                      {isAi && <Bot className="w-3.5 h-3.5 text-rose-600" />}
                      {isFromStaff ? msg.agentName : msg.senderName}
                      {isManagerOrAdmin && !isFromStaff ? ` → ${msg.agentName}` : ''}
                    </span>
                    <span className="text-[10px] text-slate-400">
                      {new Date(msg.createdAt).toLocaleTimeString('en-IN', {
                        hour: '2-digit',
                        minute: '2-digit',
                        timeZone: 'Asia/Kolkata',
                      })}
                    </span>
                  </div>

                  {msg.title && (
                    <div className={`font-bold ${isAi ? 'text-rose-700' : 'text-blue-800'}`}>
                      {msg.title}
                    </div>
                  )}

                  <p className="text-slate-700 leading-relaxed whitespace-pre-wrap">{msg.message}</p>

                  {msg.actionHint && (
                    <div className="px-2.5 py-1.5 rounded-xl bg-amber-50 border border-amber-200 text-[11px] text-amber-900">
                      <span className="font-bold">Guidance: </span>
                      {msg.actionHint}
                    </div>
                  )}
                </div>
              );
            })
          )}
          <div ref={listBottomRef} />
        </div>

        {/* Compose / Reply Footer */}
        <form onSubmit={handleSend} className="p-3 bg-white border-t border-slate-200 flex items-center gap-2">
          <input
            type="text"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder={
              isManagerOrAdmin
                ? selectedAgentId === 'ALL'
                  ? 'Message all salespeople...'
                  : `Send coaching / instruction to ${nonAdminStaff.find((u) => u.id === selectedAgentId)?.name || 'agent'}...`
                : 'Reply with update or reason (management sees this)...'
            }
            className="flex-1 px-3 py-2 rounded-xl border border-slate-200 text-xs focus:outline-none focus:border-blue-500"
          />
          <button
            type="submit"
            disabled={isSending || !draft.trim()}
            className="inline-flex items-center gap-1 px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold cursor-pointer disabled:opacity-50 shrink-0"
          >
            {isSending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
            <span>Send</span>
          </button>
        </form>
      </div>
    </div>
  );
}
