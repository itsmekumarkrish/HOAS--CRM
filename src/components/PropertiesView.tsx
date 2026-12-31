'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  Building2,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Image as ImageIcon,
  MapPin,
  MessageCircle,
  Phone,
  Plus,
  Search,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  CRMUser,
  Lead,
  PropertyListing,
  PropertyListingMode,
  PropertyListingStatus,
} from '@/types/crm';

interface PropertiesViewProps {
  properties: PropertyListing[];
  currentUser: CRMUser;
  authToken?: string | null;
  matchedLead?: Lead | null;
  onClearMatchedLead?: () => void;
  onPropertiesUpdated: React.Dispatch<React.SetStateAction<PropertyListing[]>>;
  onShowToast?: (msg: string) => void;
}

const MAX_RENT_PRESETS = [
  { label: 'All Budgets', value: 'all' },
  { label: '≤ ₹10,000', value: '10000' },
  { label: '≤ ₹12,000', value: '12000' },
  { label: '≤ ₹15,000', value: '15000' },
  { label: '≤ ₹20,000', value: '20000' },
  { label: '₹20,000+', value: '20000+' },
] as const;

type BudgetPresetKey = (typeof MAX_RENT_PRESETS)[number]['value'] | 'custom';

function extractAreaKeywords(lead?: Lead | null): string[] {
  if (!lead) return [];
  const text = `${lead.propertyInterest || ''} ${lead.nextFollowUp?.note || ''} ${(lead.tags || []).join(' ')}`.toLowerCase();
  const knownAreas = [
    'chandapura',
    'bommasandra',
    'mahadevapura',
    'narayanapura',
    'kr puram',
    'banashankari',
    'jayanagar',
    'malleshwaram',
    'rt nagar',
    'fraser town',
    'wilson garden',
    'lakkasandra',
    'jp nagar',
    'kaval byrasandra',
    'nagavara',
    'kengeri',
    'airport',
  ];
  return knownAreas.filter((a) => text.includes(a));
}

function fileToCompressedDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const maxDim = 1000;
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(String(reader.result || ''));
          return;
        }
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL('image/jpeg', 0.78));
      };
      img.onerror = () => reject(new Error('Invalid image file'));
      img.src = String(reader.result || '');
    };
    reader.onerror = () => reject(new Error('Failed to read image'));
    reader.readAsDataURL(file);
  });
}

export default function PropertiesView({
  properties,
  currentUser,
  authToken,
  matchedLead,
  onClearMatchedLead,
  onPropertiesUpdated,
  onShowToast,
}: PropertiesViewProps) {
  const canManage = currentUser.role === 'admin' || currentUser.role === 'manager';

  const initialAreaKeywords = extractAreaKeywords(matchedLead);
  const [search, setSearch] = useState(initialAreaKeywords[0] || '');

  useEffect(() => {
    const kw = extractAreaKeywords(matchedLead);
    if (kw[0]) setSearch(kw[0]);
  }, [matchedLead]);
  const [modeFilter, setModeFilter] = useState<'all' | PropertyListingMode>('all');
  const [budgetPreset, setBudgetPreset] = useState<BudgetPresetKey>('all');
  const [customMinBudget, setCustomMinBudget] = useState<string>('');
  const [customMaxBudget, setCustomMaxBudget] = useState<string>('');
  const [furnishingFilter, setFurnishingFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | PropertyListingStatus>('all');
  const [photoIdxById, setPhotoIdxById] = useState<Record<string, number>>({});
  const [lightboxPhotos, setLightboxPhotos] = useState<{ title: string; photos: string[]; index: number } | null>(null);
  const [editingPhoneId, setEditingPhoneId] = useState<string | null>(null);
  const [phoneDraft, setPhoneDraft] = useState('');
  const [savingId, setSavingId] = useState<string | null>(null);
  const [isSeeding, setIsSeeding] = useState(false);

  const [isAddOpen, setIsAddOpen] = useState(false);
  const [isSubmittingNew, setIsSubmittingNew] = useState(false);
  const [formTitle, setFormTitle] = useState('');
  const [formLocality, setFormLocality] = useState('');
  const [formType, setFormType] = useState('Independent House');
  const [formBhk, setFormBhk] = useState('2 BHK');
  const [formMode, setFormMode] = useState<PropertyListingMode>('rent');
  const [formRent, setFormRent] = useState('');
  const [formDeposit, setFormDeposit] = useState('');
  const [formSqft, setFormSqft] = useState('');
  const [formFurnishing, setFormFurnishing] = useState('Semi-Furnished');
  const [formParking, setFormParking] = useState('');
  const [formOwnerName, setFormOwnerName] = useState('');
  const [formOwnerPhone, setFormOwnerPhone] = useState('');
  const [formPortalName, setFormPortalName] = useState('Direct Owner');
  const [formPortalUrl, setFormPortalUrl] = useState('');
  const [formHighlights, setFormHighlights] = useState('');
  const [formPhotos, setFormPhotos] = useState<string[]>([]);

  const authHeaders = useMemo(
    () => ({
      'Content-Type': 'application/json',
      ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
    }),
    [authToken]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return properties
      .filter((p) => {
        if (modeFilter !== 'all' && p.listingMode !== modeFilter) return false;
        if (statusFilter !== 'all' && p.status !== statusFilter) return false;
        if (budgetPreset === '20000+') {
          if (p.monthlyRent < 20000) return false;
        } else if (budgetPreset === 'custom') {
          const minVal = Number(customMinBudget);
          const maxVal = Number(customMaxBudget);
          if (customMinBudget.trim() && Number.isFinite(minVal) && p.monthlyRent < minVal) {
            return false;
          }
          if (customMaxBudget.trim() && Number.isFinite(maxVal) && maxVal > 0 && p.monthlyRent > maxVal) {
            return false;
          }
        } else if (budgetPreset !== 'all') {
          const cap = Number(budgetPreset);
          if (Number.isFinite(cap) && cap > 0 && p.monthlyRent > cap) return false;
        }
        if (furnishingFilter !== 'all') {
          if (!(p.furnishing || '').toLowerCase().includes(furnishingFilter.toLowerCase())) {
            return false;
          }
        }
        if (!q) return true;
        return [
          p.title,
          p.locality,
          p.city,
          p.propertyType,
          p.bhk,
          p.portalName,
          p.ownerName,
          p.ownerPhone,
          p.highlights,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase()
          .includes(q);
      })
      .sort((a, b) => {
        const aHas = (a.photos?.length || 0) > 0 ? 1 : 0;
        const bHas = (b.photos?.length || 0) > 0 ? 1 : 0;
        if (bHas !== aHas) return bHas - aHas;
        return a.monthlyRent - b.monthlyRent;
      });
  }, [properties, search, modeFilter, statusFilter, budgetPreset, customMinBudget, customMaxBudget, furnishingFilter]);

  const handleSeedChandapura = async () => {
    setIsSeeding(true);
    try {
      const res = await fetch('/api/properties', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ seedChandapura: true }),
      });
      const json = await res.json();
      if (json.success && Array.isArray(json.data)) {
        onPropertiesUpdated(json.data);
        onShowToast?.(`Imported Chandapura properties (${json.data.length} total in catalog)`);
      }
    } finally {
      setIsSeeding(false);
    }
  };

  const handleSaveOwnerPhone = async (prop: PropertyListing) => {
    setSavingId(prop.id);
    try {
      const cleaned = phoneDraft.trim();
      const res = await fetch(`/api/properties/${encodeURIComponent(prop.id)}`, {
        method: 'PATCH',
        headers: authHeaders,
        body: JSON.stringify({ ownerPhone: cleaned }),
      });
      const json = await res.json();
      if (json.success) {
        onPropertiesUpdated((prev) =>
          prev.map((item) => (item.id === prop.id ? { ...item, ownerPhone: cleaned || undefined } : item))
        );
        setEditingPhoneId(null);
        onShowToast?.('Owner contact number saved to CRM');
      }
    } finally {
      setSavingId(null);
    }
  };

  const handleStatusChange = async (prop: PropertyListing, nextStatus: PropertyListingStatus) => {
    setSavingId(prop.id);
    try {
      const res = await fetch(`/api/properties/${encodeURIComponent(prop.id)}`, {
        method: 'PATCH',
        headers: authHeaders,
        body: JSON.stringify({ status: nextStatus }),
      });
      const json = await res.json();
      if (json.success) {
        onPropertiesUpdated((prev) =>
          prev.map((item) => (item.id === prop.id ? { ...item, status: nextStatus } : item))
        );
      }
    } finally {
      setSavingId(null);
    }
  };

  const handleDeleteProperty = async (prop: PropertyListing) => {
    setSavingId(prop.id);
    try {
      const res = await fetch(`/api/properties/${encodeURIComponent(prop.id)}`, {
        method: 'DELETE',
        headers: authHeaders,
      });
      const json = await res.json();
      if (json.success) {
        onPropertiesUpdated((prev) => prev.filter((item) => item.id !== prop.id));
        onShowToast?.(`Removed "${prop.title}"`);
      }
    } finally {
      setSavingId(null);
    }
  };

  const handlePhotoFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []).slice(0, 6);
    if (files.length === 0) return;
    const encoded = await Promise.all(files.map(fileToCompressedDataUrl));
    setFormPhotos((prev) => [...prev, ...encoded].slice(0, 8));
  };

  const handleCreateProperty = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formTitle.trim() || !formLocality.trim()) return;
    setIsSubmittingNew(true);
    try {
      const res = await fetch('/api/properties', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          title: formTitle.trim(),
          locality: formLocality.trim(),
          city: 'Bangalore',
          propertyType: formType,
          bhk: formBhk,
          listingMode: formMode,
          monthlyRent: Number(formRent || 0),
          deposit: Number(formDeposit || 0),
          areaSqft: formSqft ? Number(formSqft) : undefined,
          furnishing: formFurnishing,
          parking: formParking.trim() || undefined,
          ownerName: formOwnerName.trim() || undefined,
          ownerPhone: formOwnerPhone.trim() || undefined,
          portalName: formPortalName,
          listingUrl: formPortalUrl.trim() || undefined,
          highlights: formHighlights.trim() || undefined,
          photos: formPhotos,
          status: 'available',
        }),
      });
      const json = await res.json();
      if (json.success && json.data) {
        onPropertiesUpdated((prev) => [json.data, ...prev]);
        setIsAddOpen(false);
        setFormTitle('');
        setFormLocality('');
        setFormRent('');
        setFormDeposit('');
        setFormSqft('');
        setFormParking('');
        setFormOwnerName('');
        setFormOwnerPhone('');
        setFormPortalUrl('');
        setFormHighlights('');
        setFormPhotos([]);
        onShowToast?.('New property added to SecureStay Catalog');
      }
    } finally {
      setIsSubmittingNew(false);
    }
  };

  const buildWhatsAppHref = (prop: PropertyListing) => {
    const lines = [
      `Hi${matchedLead?.name ? ` ${matchedLead.name}` : ''}, sharing a matching property from SecureStay:`,
      `*${prop.title}*`,
      `Location: ${prop.locality}`,
      `Rent: ₹${prop.monthlyRent.toLocaleString('en-IN')}/mo${prop.deposit ? ` | Deposit: ₹${prop.deposit.toLocaleString('en-IN')}` : ''}`,
      `${prop.bhk} ${prop.propertyType}${prop.areaSqft ? ` | ${prop.areaSqft} sqft` : ''}${prop.furnishing ? ` | ${prop.furnishing}` : ''}`,
    ];
    if (prop.highlights) lines.push(prop.highlights);
    const cleanPhone = (matchedLead?.phone || '').replace(/\D/g, '');
    const waPhone = cleanPhone.length === 10 ? `91${cleanPhone}` : cleanPhone;
    const text = encodeURIComponent(lines.join('\n'));
    return waPhone ? `https://wa.me/${waPhone}?text=${text}` : `https://wa.me/?text=${text}`;
  };

  const hasAllChandapuraSeed = properties.some((p) => p.id.startsWith('seed-chandapura-'));

  return (
    <div className="w-full max-w-6xl min-w-0 mx-auto space-y-3 sm:space-y-4 pb-8 overflow-x-hidden">
      {/* Header */}
      <div className="w-full min-w-0 bg-white rounded-2xl border border-slate-200 shadow-sm p-3.5 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-blue-600 text-white flex items-center justify-center shrink-0">
              <Building2 className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base sm:text-lg font-extrabold text-slate-900 truncate">
                Properties Catalog
              </h2>
              <p className="text-xs text-slate-500 truncate">
                {properties.length} saved listings &middot; {filtered.length} matching right now
              </p>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canManage && !hasAllChandapuraSeed && (
            <button
              type="button"
              onClick={handleSeedChandapura}
              disabled={isSeeding}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-sm cursor-pointer disabled:opacity-60"
            >
              <Upload className="w-3.5 h-3.5" />
              {isSeeding ? 'Importing 29...' : 'Import 29 Chandapura'}
            </button>
          )}
          {canManage && (
            <button
              type="button"
              onClick={() => setIsAddOpen(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold shadow-sm cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              Add Property
            </button>
          )}
        </div>
      </div>

      {/* Matched Lead Banner */}
      {matchedLead && (
        <div className="bg-indigo-50 border border-indigo-200 rounded-2xl px-4 py-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs text-indigo-900">
            <Sparkles className="w-4 h-4 text-indigo-600 shrink-0" />
            <span>
              Matching properties for <strong>{matchedLead.name}</strong> ({matchedLead.phone})
              {matchedLead.propertyInterest ? ` — ${matchedLead.propertyInterest}` : ''}
              {matchedLead.budget ? ` (${matchedLead.budget})` : ''}
            </span>
          </div>
          {onClearMatchedLead && (
            <button
              type="button"
              onClick={() => {
                onClearMatchedLead();
                setSearch('');
              }}
              className="text-xs font-bold text-indigo-700 hover:text-indigo-900 cursor-pointer flex items-center gap-1"
            >
              <X className="w-3.5 h-3.5" /> Clear Lead
            </button>
          )}
        </div>
      )}

      {/* Search & Filters */}
      <div className="w-full min-w-0 bg-white rounded-2xl border border-slate-200 p-3 sm:p-3.5 space-y-2.5 shadow-sm">
        <div className="flex flex-col sm:flex-row gap-2 w-full min-w-0">
          <div className="relative flex-1 min-w-0">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search area, layout, portal..."
              className="w-full min-w-0 pl-9 pr-3 py-2 text-xs rounded-xl border border-slate-200 bg-slate-50 focus:bg-white focus:outline-none focus:border-blue-500"
            />
          </div>
          <div className="grid grid-cols-3 gap-1.5 sm:flex sm:items-center sm:gap-2 min-w-0">
            <select
              value={modeFilter}
              onChange={(e) => setModeFilter(e.target.value as 'all' | PropertyListingMode)}
              className="w-full min-w-0 px-2 sm:px-3 py-2 text-[11px] sm:text-xs font-semibold rounded-xl border border-slate-200 bg-slate-50 text-slate-700 truncate"
            >
              <option value="all">All Types</option>
              <option value="rent">Rent</option>
              <option value="lease">Lease</option>
              <option value="sale">Sale</option>
            </select>
            <select
              value={furnishingFilter}
              onChange={(e) => setFurnishingFilter(e.target.value)}
              className="w-full min-w-0 px-2 sm:px-3 py-2 text-[11px] sm:text-xs font-semibold rounded-xl border border-slate-200 bg-slate-50 text-slate-700 truncate"
            >
              <option value="all">Furnishing</option>
              <option value="Semi-Furnished">Semi-Furnished</option>
              <option value="Fully Furnished">Fully Furnished</option>
              <option value="Unfurnished">Unfurnished</option>
            </select>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as 'all' | PropertyListingStatus)}
              className="w-full min-w-0 px-2 sm:px-3 py-2 text-[11px] sm:text-xs font-semibold rounded-xl border border-slate-200 bg-slate-50 text-slate-700 truncate"
            >
              <option value="all">All Status</option>
              <option value="available">Available</option>
              <option value="shortlisted">Shortlisted</option>
              <option value="rented">Rented</option>
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 w-full min-w-0">
          {MAX_RENT_PRESETS.map((preset) => (
            <button
              key={preset.value}
              type="button"
              onClick={() => setBudgetPreset(preset.value)}
              className={`px-2.5 sm:px-3 py-1 rounded-full text-[11px] sm:text-xs font-bold whitespace-nowrap cursor-pointer transition-colors ${
                budgetPreset === preset.value
                  ? 'bg-blue-600 text-white'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              {preset.label}
            </button>
          ))}
          <button
            type="button"
            onClick={() =>
              setBudgetPreset((prev) => (prev === 'custom' ? 'all' : 'custom'))
            }
            className={`px-2.5 sm:px-3 py-1 rounded-full text-[11px] sm:text-xs font-bold whitespace-nowrap cursor-pointer transition-colors ${
              budgetPreset === 'custom'
                ? 'bg-indigo-600 text-white'
                : 'bg-indigo-50 text-indigo-700 border border-indigo-200 hover:bg-indigo-100'
            }`}
          >
            + Any Budget
          </button>
        </div>

        {budgetPreset === 'custom' && (
          <div className="grid grid-cols-2 sm:flex sm:items-center gap-2 pt-1 w-full min-w-0">
            <input
              type="number"
              min={0}
              inputMode="numeric"
              value={customMinBudget}
              onChange={(e) => setCustomMinBudget(e.target.value)}
              placeholder="Min Budget (₹)"
              className="w-full min-w-0 sm:w-40 px-3 py-1.5 text-xs rounded-xl border border-indigo-200 bg-indigo-50/40 focus:bg-white focus:outline-none focus:border-indigo-500"
            />
            <input
              type="number"
              min={0}
              inputMode="numeric"
              value={customMaxBudget}
              onChange={(e) => setCustomMaxBudget(e.target.value)}
              placeholder="Max Budget (₹)"
              className="w-full min-w-0 sm:w-40 px-3 py-1.5 text-xs rounded-xl border border-indigo-200 bg-indigo-50/40 focus:bg-white focus:outline-none focus:border-indigo-500"
            />
            {(customMinBudget || customMaxBudget) && (
              <button
                type="button"
                onClick={() => {
                  setCustomMinBudget('');
                  setCustomMaxBudget('');
                  setBudgetPreset('all');
                }}
                className="col-span-2 sm:col-span-1 px-3 py-1.5 text-xs font-bold rounded-xl bg-slate-100 text-slate-600 hover:bg-slate-200 cursor-pointer"
              >
                Reset Budget
              </button>
            )}
          </div>
        )}
      </div>

      {/* Cards Grid */}
      {filtered.length === 0 ? (
        <div className="w-full min-w-0 bg-white rounded-2xl border border-slate-200 p-8 text-center space-y-2">
          <p className="text-sm font-bold text-slate-700">No matching properties found</p>
          <p className="text-xs text-slate-500">
            Clear filters or click <strong>+ Add Property</strong> to add a new unit.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 sm:gap-4 w-full min-w-0">
          {filtered.map((prop) => {
            const photos = prop.photos || [];
            const activePhotoIdx = Math.min(photoIdxById[prop.id] || 0, Math.max(0, photos.length - 1));
            const currentPhoto = photos[activePhotoIdx];

            return (
              <div
                key={prop.id}
                className="w-full min-w-0 bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden flex flex-col justify-between"
              >
                <div>
                  {/* Photo Header */}
                  <div className="relative h-44 bg-slate-100 flex items-center justify-center overflow-hidden">
                    {currentPhoto ? (
                      <img
                        src={currentPhoto}
                        alt={prop.title}
                        onClick={() => setLightboxPhotos({ title: prop.title, photos, index: activePhotoIdx })}
                        className="w-full h-full object-cover cursor-pointer"
                      />
                    ) : (
                      <div className="flex flex-col items-center gap-1 text-slate-400">
                        <ImageIcon className="w-8 h-8" />
                        <span className="text-[11px] font-medium">No photo on portal</span>
                      </div>
                    )}

                    <span className="absolute top-2.5 left-2.5 px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-slate-900/80 text-white backdrop-blur-sm">
                      {prop.portalName}
                    </span>

                    <select
                      value={prop.status}
                      disabled={savingId === prop.id}
                      onChange={(e) => handleStatusChange(prop, e.target.value as PropertyListingStatus)}
                      className={`absolute top-2.5 right-2.5 px-2 py-0.5 rounded-full text-[10px] font-extrabold border cursor-pointer ${
                        prop.status === 'available'
                          ? 'bg-emerald-50 text-emerald-700 border-emerald-300'
                          : prop.status === 'shortlisted'
                          ? 'bg-amber-50 text-amber-700 border-amber-300'
                          : 'bg-slate-200 text-slate-700 border-slate-300'
                      }`}
                    >
                      <option value="available">Available</option>
                      <option value="shortlisted">Shortlisted</option>
                      <option value="rented">Rented</option>
                    </select>

                    {photos.length > 1 && (
                      <>
                        <button
                          type="button"
                          onClick={() =>
                            setPhotoIdxById((prev) => ({
                              ...prev,
                              [prop.id]: (activePhotoIdx - 1 + photos.length) % photos.length,
                            }))
                          }
                          className="absolute left-2 top-1/2 -translate-y-1/2 w-7 h-7 rounded-full bg-black/55 text-white flex items-center justify-center hover:bg-black/75 cursor-pointer"
                        >
                          <ChevronLeft className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setPhotoIdxById((prev) => ({
                              ...prev,
                              [prop.id]: (activePhotoIdx + 1) % photos.length,
                            }))
                          }
                          className="absolute right-2 top-1/2 -translate-y-1/2 w-7 h-7 rounded-full bg-black/55 text-white flex items-center justify-center hover:bg-black/75 cursor-pointer"
                        >
                          <ChevronRight className="w-4 h-4" />
                        </button>
                        <span className="absolute bottom-2 right-2 px-2 py-0.5 rounded-full text-[10px] font-bold bg-black/65 text-white">
                          {activePhotoIdx + 1}/{photos.length}
                        </span>
                      </>
                    )}
                  </div>

                  {/* Body */}
                  <div className="p-3.5 space-y-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <h3 className="text-sm font-extrabold text-slate-900 leading-snug">
                          {prop.title}
                        </h3>
                        <p className="text-xs text-slate-500 flex items-start gap-1 mt-1">
                          <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                          <span>{prop.locality}</span>
                        </p>
                      </div>
                      {canManage && (
                        <button
                          type="button"
                          title="Delete Property"
                          onClick={() => handleDeleteProperty(prop)}
                          className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer shrink-0"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>

                    <div className="grid grid-cols-2 gap-2 bg-slate-50 rounded-xl p-2.5 border border-slate-100">
                      <div>
                        <div className="text-[10px] font-semibold text-slate-500 uppercase">
                          {prop.listingMode === 'rent' ? 'Monthly Rent' : 'Amount'}
                        </div>
                        <div className="text-sm font-extrabold text-blue-700">
                          ₹{prop.monthlyRent.toLocaleString('en-IN')}
                          {prop.listingMode === 'rent' ? '/mo' : ''}
                        </div>
                      </div>
                      <div>
                        <div className="text-[10px] font-semibold text-slate-500 uppercase">Deposit</div>
                        <div className="text-sm font-bold text-slate-800">
                          {prop.deposit > 0 ? `₹${prop.deposit.toLocaleString('en-IN')}` : 'Check portal'}
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-1.5 text-[11px] font-semibold text-slate-600">
                      <span className="px-2 py-0.5 rounded-lg bg-slate-100">{prop.bhk} {prop.propertyType}</span>
                      {prop.areaSqft ? <span className="px-2 py-0.5 rounded-lg bg-slate-100">{prop.areaSqft} sqft</span> : null}
                      {prop.furnishing ? <span className="px-2 py-0.5 rounded-lg bg-slate-100">{prop.furnishing}</span> : null}
                      {prop.parking ? <span className="px-2 py-0.5 rounded-lg bg-slate-100">{prop.parking}</span> : null}
                    </div>

                    {prop.highlights && (
                      <p className="text-xs text-slate-600 line-clamp-2">{prop.highlights}</p>
                    )}

                    {/* Owner Phone Inline */}
                    <div className="pt-1 border-t border-slate-100 text-xs">
                      {editingPhoneId === prop.id ? (
                        <div className="flex items-center gap-1.5">
                          <input
                            type="text"
                            value={phoneDraft}
                            onChange={(e) => setPhoneDraft(e.target.value)}
                            placeholder="Enter unlocked owner number..."
                            className="flex-1 px-2.5 py-1.5 rounded-lg border border-blue-300 text-xs focus:outline-none"
                          />
                          <button
                            type="button"
                            onClick={() => handleSaveOwnerPhone(prop)}
                            disabled={savingId === prop.id}
                            className="px-2.5 py-1.5 rounded-lg bg-blue-600 text-white font-bold text-xs cursor-pointer"
                          >
                            Save
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingPhoneId(null)}
                            className="px-2 py-1.5 rounded-lg bg-slate-100 text-slate-600 text-xs cursor-pointer"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <div className="flex items-center justify-between gap-2">
                          <div className="text-slate-600 truncate">
                            <span className="font-semibold">Owner:</span>{' '}
                            {prop.ownerName || 'Portal Owner'}
                            {prop.ownerPhone ? ` · ${prop.ownerPhone}` : ''}
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingPhoneId(prop.id);
                              setPhoneDraft(prop.ownerPhone || '');
                            }}
                            className="text-blue-600 hover:underline font-bold shrink-0 cursor-pointer"
                          >
                            {prop.ownerPhone ? 'Edit #' : '+ Save Owner #'}
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                {/* Action Footer */}
                <div className="px-3.5 pb-3.5 flex items-center gap-1.5">
                  {prop.ownerPhone ? (
                    <a
                      href={`tel:${prop.ownerPhone.replace(/[^\d+]/g, '')}`}
                      className="flex-1 flex items-center justify-center gap-1 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold"
                    >
                      <Phone className="w-3.5 h-3.5" />
                      Call Owner
                    </a>
                  ) : prop.listingUrl ? (
                    <a
                      href={prop.listingUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex-1 flex items-center justify-center gap-1 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      Unlock Owner
                    </a>
                  ) : null}
                  <a
                    href={buildWhatsAppHref(prop)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex-1 flex items-center justify-center gap-1 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold"
                  >
                    <MessageCircle className="w-3.5 h-3.5" />
                    WhatsApp
                  </a>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Photo Lightbox */}
      {lightboxPhotos && (
        <div
          className="fixed inset-0 z-50 bg-black/85 flex items-center justify-center p-4"
          onClick={() => setLightboxPhotos(null)}
        >
          <div
            className="max-w-3xl w-full bg-slate-950 rounded-2xl overflow-hidden border border-white/15"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-4 py-3 border-b border-white/10 text-white">
              <span className="text-xs font-bold truncate">{lightboxPhotos.title}</span>
              <button
                type="button"
                onClick={() => setLightboxPhotos(null)}
                className="p-1 rounded-lg hover:bg-white/10 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="relative bg-black flex items-center justify-center max-h-[75vh]">
              <img
                src={lightboxPhotos.photos[lightboxPhotos.index]}
                alt={lightboxPhotos.title}
                className="max-h-[72vh] w-auto object-contain"
              />
              {lightboxPhotos.photos.length > 1 && (
                <>
                  <button
                    type="button"
                    onClick={() =>
                      setLightboxPhotos((prev) =>
                        prev
                          ? {
                              ...prev,
                              index: (prev.index - 1 + prev.photos.length) % prev.photos.length,
                            }
                          : null
                      )
                    }
                    className="absolute left-3 p-2 rounded-full bg-black/70 text-white cursor-pointer"
                  >
                    <ChevronLeft className="w-5 h-5" />
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setLightboxPhotos((prev) =>
                        prev ? { ...prev, index: (prev.index + 1) % prev.photos.length } : null
                      )
                    }
                    className="absolute right-3 p-2 rounded-full bg-black/70 text-white cursor-pointer"
                  >
                    <ChevronRight className="w-5 h-5" />
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Add Property Modal */}
      {isAddOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
          onClick={() => setIsAddOpen(false)}
        >
          <form
            onSubmit={handleCreateProperty}
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-2xl max-w-lg w-full max-h-[90vh] overflow-y-auto p-5 space-y-3 shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
              <h3 className="text-base font-extrabold text-slate-900">Add Property Listing</h3>
              <button
                type="button"
                onClick={() => setIsAddOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
              <input
                required
                value={formTitle}
                onChange={(e) => setFormTitle(e.target.value)}
                placeholder="Property Title (e.g. 2 BHK Independent House)"
                className="sm:col-span-2 px-3 py-2 rounded-xl border border-slate-200"
              />
              <input
                required
                value={formLocality}
                onChange={(e) => setFormLocality(e.target.value)}
                placeholder="Locality / Landmark (e.g. Chandapura)"
                className="sm:col-span-2 px-3 py-2 rounded-xl border border-slate-200"
              />
              <select
                value={formMode}
                onChange={(e) => setFormMode(e.target.value as PropertyListingMode)}
                className="px-3 py-2 rounded-xl border border-slate-200"
              >
                <option value="rent">Rent</option>
                <option value="lease">Lease</option>
                <option value="sale">Sale</option>
              </select>
              <input
                value={formBhk}
                onChange={(e) => setFormBhk(e.target.value)}
                placeholder="BHK (e.g. 2 BHK)"
                className="px-3 py-2 rounded-xl border border-slate-200"
              />
              <input
                value={formType}
                onChange={(e) => setFormType(e.target.value)}
                placeholder="Type (Independent House / Flat)"
                className="px-3 py-2 rounded-xl border border-slate-200"
              />
              <select
                value={formFurnishing}
                onChange={(e) => setFormFurnishing(e.target.value)}
                className="px-3 py-2 rounded-xl border border-slate-200"
              >
                <option value="Semi-Furnished">Semi-Furnished</option>
                <option value="Fully Furnished">Fully Furnished</option>
                <option value="Unfurnished">Unfurnished</option>
              </select>
              <input
                type="number"
                value={formRent}
                onChange={(e) => setFormRent(e.target.value)}
                placeholder="Monthly Rent / Price (₹)"
                className="px-3 py-2 rounded-xl border border-slate-200"
              />
              <input
                type="number"
                value={formDeposit}
                onChange={(e) => setFormDeposit(e.target.value)}
                placeholder="Deposit (₹)"
                className="px-3 py-2 rounded-xl border border-slate-200"
              />
              <input
                type="number"
                value={formSqft}
                onChange={(e) => setFormSqft(e.target.value)}
                placeholder="Area (sqft)"
                className="px-3 py-2 rounded-xl border border-slate-200"
              />
              <input
                value={formParking}
                onChange={(e) => setFormParking(e.target.value)}
                placeholder="Parking (Bike / Car)"
                className="px-3 py-2 rounded-xl border border-slate-200"
              />
              <input
                value={formOwnerName}
                onChange={(e) => setFormOwnerName(e.target.value)}
                placeholder="Owner Name"
                className="px-3 py-2 rounded-xl border border-slate-200"
              />
              <input
                value={formOwnerPhone}
                onChange={(e) => setFormOwnerPhone(e.target.value)}
                placeholder="Owner Phone Number"
                className="px-3 py-2 rounded-xl border border-slate-200"
              />
              <input
                value={formPortalName}
                onChange={(e) => setFormPortalName(e.target.value)}
                placeholder="Source (Direct Owner / NoBroker)"
                className="px-3 py-2 rounded-xl border border-slate-200"
              />
              <input
                value={formPortalUrl}
                onChange={(e) => setFormPortalUrl(e.target.value)}
                placeholder="Portal Listing URL (optional)"
                className="px-3 py-2 rounded-xl border border-slate-200"
              />
              <textarea
                rows={2}
                value={formHighlights}
                onChange={(e) => setFormHighlights(e.target.value)}
                placeholder="Highlights / notes..."
                className="sm:col-span-2 px-3 py-2 rounded-xl border border-slate-200"
              />
              <div className="sm:col-span-2">
                <label className="block font-bold text-slate-700 mb-1">
                  Upload Property Photos (up to 8)
                </label>
                <input type="file" accept="image/*" multiple onChange={handlePhotoFiles} className="text-xs" />
                {formPhotos.length > 0 && (
                  <p className="text-[11px] text-emerald-700 font-semibold mt-1">
                    {formPhotos.length} photo(s) attached
                  </p>
                )}
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setIsAddOpen(false)}
                className="px-3.5 py-2 rounded-xl bg-slate-100 text-slate-700 text-xs font-bold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isSubmittingNew}
                className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold cursor-pointer disabled:opacity-60"
              >
                {isSubmittingNew ? 'Saving...' : 'Save Property'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
