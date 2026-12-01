'use client';

import React, { useState } from 'react';
import {
  X,
  PhoneCall,
  Clock,
  Mic,
  Plus,
  ArrowRight,
  Check,
  Disc,
} from 'lucide-react';
import { INITIAL_TAGS } from '@/lib/mockData';
import CallAudioPlayer from '@/components/CallAudioPlayer';

interface PostCallModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSave: (data: {
    callerNumber: string;
    callerName?: string;
    calleeNumber: string;
    calleeName?: string;
    callType: 'incoming' | 'outgoing';
    durationSeconds: number;
    note: string;
    tags: string[];
  }) => void;
}

export default function PostCallModal({
  isOpen,
  onClose,
  onSave,
}: PostCallModalProps) {
  const [callerNumber, setCallerNumber] = useState('+91 99999 00001');
  const [calleeName, setCalleeName] = useState('Nikunj Rajkot');
  const [calleeNumber, setCalleeNumber] = useState('+91 98251 78901');
  const [callType, setCallType] = useState<'incoming' | 'outgoing'>('outgoing');
  const [durationSeconds, setDurationSeconds] = useState(10595); // 02h 56m 35s
  const [note, setNote] = useState(
    'He has some queries related to the price and features. I offered him a price of ₹250 per product with a 20% discount.'
  );
  const [availableTags, setAvailableTags] = useState<string[]>(INITIAL_TAGS);
  const [selectedTags, setSelectedTags] = useState<string[]>([
    'Real Estate',
    'Residential-Real-Estate',
    'Justdial',
    'Property',
  ]);
  const [newTagInput, setNewTagInput] = useState('');
  const [isRecording, setIsRecording] = useState(false);

  if (!isOpen) return null;

  const toggleTag = (tag: string) => {
    if (selectedTags.includes(tag)) {
      setSelectedTags(selectedTags.filter((t) => t !== tag));
    } else {
      setSelectedTags([...selectedTags, tag]);
    }
  };

  const handleAddTag = () => {
    const trimmed = newTagInput.trim();
    if (!trimmed) return;
    if (!availableTags.includes(trimmed)) {
      setAvailableTags([...availableTags, trimmed]);
    }
    if (!selectedTags.includes(trimmed)) {
      setSelectedTags([...selectedTags, trimmed]);
    }
    setNewTagInput('');
  };

  const handleVoiceInput = () => {
    const windowWithSpeech = window as any;
    const SpeechRecognition =
      windowWithSpeech.SpeechRecognition || windowWithSpeech.webkitSpeechRecognition;

    if (!SpeechRecognition) {
      alert("Speech-to-text is supported on Google Chrome, Edge, and Android browsers.");
      return;
    }

    try {
      const recognition = new SpeechRecognition();
      recognition.continuous = false;
      recognition.interimResults = false;
      recognition.lang = 'en-IN';

      recognition.onstart = () => setIsRecording(true);
      recognition.onend = () => setIsRecording(false);
      recognition.onerror = () => setIsRecording(false);

      recognition.onresult = (event: any) => {
        const transcript = event.results[0][0].transcript;
        setNote((prev) => (prev ? `${prev} ${transcript}` : transcript));
        setIsRecording(false);
      };

      recognition.start();
    } catch (e) {
      setIsRecording(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSave({
      callerNumber,
      callerName: 'HOAS Sales Desk',
      calleeNumber,
      calleeName,
      callType,
      durationSeconds,
      note,
      tags: selectedTags,
    });
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4">
      {/* Corporate Modal Card */}
      <div className="relative bg-white rounded-2xl max-w-md w-full shadow-2xl border border-slate-200 overflow-hidden animate-in fade-in zoom-in-95 duration-150">
        {/* Sleek Corporate Header */}
        <div className="bg-slate-900 px-5 py-3.5 flex items-center justify-between text-white">
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-bold tracking-tight">Last Call Details</h2>
            <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-slate-800 text-slate-300 border border-slate-700">
              Post-Call Log
            </span>
          </div>

          <button
            onClick={onClose}
            className="w-7 h-7 rounded-lg bg-slate-800 hover:bg-slate-700 flex items-center justify-center text-slate-300 hover:text-white transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Modal Body */}
        <form onSubmit={handleSubmit} className="p-4 sm:p-5 space-y-4">
          {/* Caller Details Card */}
          <div className="bg-slate-50/80 rounded-xl p-3 border border-slate-200/80 space-y-2.5">
            <div className="flex items-center justify-between text-[11px] font-semibold text-slate-500">
              <div className="flex items-center gap-1">
                <span>Call from</span>
                <span className="px-1.5 py-0.2 rounded bg-slate-200 text-slate-700 text-[10px] font-mono">SIM 1</span>
              </div>
              <ArrowRight className="w-3.5 h-3.5 text-slate-400" />
              <span>Call to</span>
            </div>

            <div className="flex items-center justify-between">
              <div>
                <p className="text-xs text-slate-500 font-mono">123 456 7890</p>
                <p className="text-xs font-bold text-slate-900">Sales Agent</p>
              </div>

              <div className="text-right">
                <input
                  type="text"
                  value={calleeName}
                  onChange={(e) => setCalleeName(e.target.value)}
                  className="font-bold text-slate-900 text-xs sm:text-sm text-right bg-transparent border-b border-dashed border-slate-300 focus:outline-none focus:border-slate-900"
                />
                <input
                  type="text"
                  value={calleeNumber}
                  onChange={(e) => setCalleeNumber(e.target.value)}
                  className="block text-[11px] text-slate-500 font-mono text-right bg-transparent focus:outline-none"
                />
              </div>
            </div>

            {/* Call Metrics Row */}
            <div className="grid grid-cols-3 gap-2 pt-2 border-t border-slate-200/60 text-xs">
              <div className="p-2 rounded-lg bg-white border border-slate-200/60">
                <span className="text-[10px] text-slate-400 block font-medium">Call Type</span>
                <span className="font-bold text-blue-700 flex items-center gap-1 mt-0.5 text-[11px]">
                  <PhoneCall className="w-3 h-3 text-blue-600" />
                  <span>Outgoing</span>
                </span>
              </div>

              <div className="p-2 rounded-lg bg-white border border-slate-200/60">
                <span className="text-[10px] text-slate-400 block font-medium">Duration</span>
                <span className="font-bold text-slate-800 flex items-center gap-1 mt-0.5 text-[11px]">
                  <Clock className="w-3 h-3 text-slate-400" />
                  <span>02h 56m 35s</span>
                </span>
              </div>

              <div className="p-2 rounded-lg bg-white border border-slate-200/60">
                <span className="text-[10px] text-slate-400 block font-medium">Call Time</span>
                <span className="font-bold text-slate-800 block mt-0.5 text-[11px]">07:48 PM</span>
              </div>
            </div>
          </div>

          {/* Call Recording Audio Player (Option 1: Phone Recorder Auto-Sync) */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
                <Disc className="w-3.5 h-3.5 text-blue-600 animate-spin" style={{ animationDuration: '4s' }} />
                <span>Call Recording (Native Auto-Synced)</span>
              </label>
              <span className="text-[10px] font-mono text-emerald-600 bg-emerald-50 px-1.5 py-0.2 rounded border border-emerald-200">
                HD Audio
              </span>
            </div>

            <CallAudioPlayer
              fileName={`REC_${calleeName.replace(/\s+/g, '_')}_0748PM.m4a`}
              durationSeconds={176} // 2m 56s
            />
          </div>

          {/* Notes / Comment */}
          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-xs font-bold text-slate-700">Call Comment / Summary</label>
              <button
                type="button"
                onClick={handleVoiceInput}
                className={`flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded transition-colors ${isRecording
                  ? 'bg-rose-500 text-white animate-pulse'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
              >
                <Mic className="w-3 h-3" />
                <span>{isRecording ? 'Listening...' : 'Voice Note'}</span>
              </button>
            </div>
            <textarea
              rows={3}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Add conversation notes..."
              className="w-full text-xs p-2.5 rounded-xl border border-slate-200 focus:outline-none focus:ring-1 focus:ring-slate-900 text-slate-800 bg-slate-50/50"
            />
          </div>

          {/* Tags Chips Section */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label className="text-xs font-bold text-slate-700">Add Tags & Dispositions</label>
              <span className="text-[10px] text-slate-500">{selectedTags.length} selected</span>
            </div>

            <div className="flex flex-wrap gap-1 max-h-32 overflow-y-auto p-1">
              {availableTags.map((tag) => {
                const isSelected = selectedTags.includes(tag);
                return (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => toggleTag(tag)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-medium transition-all border ${isSelected
                      ? 'bg-slate-900 border-slate-900 text-white font-semibold'
                      : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                      }`}
                  >
                    {tag}
                  </button>
                );
              })}
            </div>

            <div className="flex gap-1.5 pt-1">
              <input
                type="text"
                placeholder="Add tag..."
                value={newTagInput}
                onChange={(e) => setNewTagInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddTag();
                  }
                }}
                className="flex-1 text-xs px-2.5 py-1.5 rounded-lg border border-slate-200 focus:outline-none focus:ring-1 focus:ring-slate-900"
              />
              <button
                type="button"
                onClick={handleAddTag}
                className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-semibold rounded-lg transition-colors flex items-center gap-1"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add</span>
              </button>
            </div>
          </div>

          {/* Corporate Action Button */}
          <div className="pt-2">
            <button
              type="submit"
              className="w-full py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-bold text-xs uppercase tracking-wider shadow-sm transition-all flex items-center justify-center gap-1.5"
            >
              <Check className="w-4 h-4 stroke-[2.5]" />
              <span>SAVE AND EXIT</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
