'use client';

import React, { useEffect, useRef, useState } from 'react';
import Navbar, { TabId } from '@/components/Navbar';
import LoginScreen from '@/components/LoginScreen';
import RunoDashboard from '@/components/RunoDashboard';
import RunoLeadBuckets, { BucketKey } from '@/components/RunoLeadBuckets';
import RunoCallLogs, { CallLogFilterKey } from '@/components/RunoCallLogs';
import RunoFollowUpView from '@/components/RunoFollowUpView';
import RunoLeaderboard from '@/components/RunoLeaderboard';
import AdminUsersView from '@/components/AdminUsersView';
import AnalyticsView from '@/components/AnalyticsView';
import MissedCallsView from '@/components/MissedCallsView';
import CloudSyncSettingsView from '@/components/CloudSyncSettingsView';
import AndroidAppGuideView from '@/components/AndroidAppGuideView';
import RunoAttendanceView, { AttendanceEditPayload } from '@/components/RunoAttendanceView';
import RunoPostCallModal, { PostCallPrefill, PostCallSaveData } from '@/components/RunoPostCallModal';
import CustomerHistoryModal, { CustomerHistoryTarget } from '@/components/CustomerHistoryModal';
import ProfileDrawer from '@/components/ProfileDrawer';
import SiteVisitModal, { SiteVisitAssignPayload, SiteVisitUpdatePayload } from '@/components/SiteVisitModal';
import LiveFieldTeamView from '@/components/LiveFieldTeamView';
import ShopVisitCameraModal from '@/components/ShopVisitCameraModal';
import AiVoiceAgentPanel from '@/components/AiVoiceAgentPanel';
import TeamChatModal from '@/components/TeamChatModal';
import PropertiesView from '@/components/PropertiesView';
import { resolveEffectiveFieldTracking } from '@/lib/fieldTracking';
import { BulkImportSummary, BulkUploadLeadPayload } from '@/components/BulkLeadUploadModal';
import { INITIAL_CALL_LOGS, INITIAL_LEADS, INITIAL_USERS } from '@/lib/mockData';
import { computeRangeTargetDays, DATE_OPTIONS, DateRangeKey, filterCallsByDateRange, getIstNowParts, toIstIsoDate } from '@/lib/dateFilter';
import { computeFollowUpItems, formatTimeDisplay, normalizePhone10 } from '@/lib/followUps';
import { computeIstFollowUps } from '@/lib/followUpSchedule';
import { getWebPushStatus, isAndroidCompanionWrapper, subscribeToWebPush } from '@/lib/pushClient';
import { getCustomerCalls } from '@/lib/callSequence';
import { BRAND } from '@/lib/tenantConfig';
import {
  DEFAULT_MANAGER_PERMISSIONS,
  getRoleLabel,
  getScopedUsersForActor,
  getVisibleLeadsForActor,
  hasManagerPermission,
  isLeadAssignableUser,
  isSuperAdminUser,
  matchesScopedUser,
} from '@/lib/permissions';
import { AttendanceRecord, BreakType, CallLog, CRMUser, InvoiceRequest, Lead, LeadStatus, ManagerPermissions, PresenceStatus, PropertyListing, RunoDisposition, SiteVisit, UserRole } from '@/types/crm';
import { Bell, Sparkles } from 'lucide-react';

const USERS_STORAGE_KEY = 'hoas_crm_users_v1';
const SESSION_STORAGE_KEY = 'hoas_crm_session_v1';
const CALLS_STORAGE_KEY = 'hoas_crm_calls_v4';
const LEADS_STORAGE_KEY = 'hoas_crm_leads_v2';
const SYNC_QUEUE_STORAGE_KEY = 'hoas_crm_sync_queue_v1';
const ATTENDANCE_STORAGE_KEY = 'hoas_crm_attendance_v1';
const INVOICE_REQUESTS_STORAGE_KEY = 'hoas_crm_invoices_v1';
const SITE_VISITS_STORAGE_KEY = 'hoas_crm_site_visits_v1';
const CURRENT_APP_BUILD = process.env.NEXT_PUBLIC_APP_BUILD || '';

export default function HomePage() {
  const [users, setUsers] = useState<CRMUser[]>(INITIAL_USERS);
  const [currentUser, setCurrentUser] = useState<CRMUser | null>(null);
  const [hydrated, setHydrated] = useState(false);
  const [apkOnlyStaff, setApkOnlyStaff] = useState(false);

  const [isOnline, setIsOnline] = useState(true);
  const [agentStatus, setAgentStatus] = useState<'online' | 'calling' | 'idle' | 'offline'>('online');
  const [pendingSyncQueue, setPendingSyncQueue] = useState<CallLog[]>([]);

  const [activeTab, setActiveTab] = useState<TabId>('dashboard');
  const [leadsNavSeq, setLeadsNavSeq] = useState(0);

  const navigateTab = (tab: TabId) => {
    if (tab === 'leads') {
      setLeadsNavSeq((s) => s + 1);
    }
    setActiveTab(tab);
    if (typeof window !== 'undefined') {
      try {
        const url = new URL(window.location.href);
        if (tab === 'dashboard') {
          url.searchParams.delete('tab');
        } else {
          url.searchParams.set('tab', tab);
        }
        const nextUrl = `${url.pathname}${url.search}${url.hash}`;
        window.history.replaceState(null, '', nextUrl);
      } catch {
        // ignore URL update errors
      }
    }
  };
  const [dateRange, setDateRange] = useState<DateRangeKey>('today');
  const [customFrom, setCustomFrom] = useState<string>('2026-11-25');
  const [customTo, setCustomTo] = useState<string>('2026-12-02');
  const [leadBucket, setLeadBucket] = useState<BucketKey>('fresh');
  const [followUpFocus, setFollowUpFocus] = useState<{
    date?: string;
    leadId?: string;
    nonce: number;
  } | null>(null);
  const [callLogFilter, setCallLogFilter] = useState<CallLogFilterKey>('all');
  const [callLogAgentFilter, setCallLogAgentFilter] = useState<string>('all');
  const [calls, setCalls] = useState<CallLog[]>(INITIAL_CALL_LOGS);
  const [leads, setLeads] = useState<Lead[]>(INITIAL_LEADS);
  const [attendanceRecords, setAttendanceRecords] = useState<AttendanceRecord[]>([]);
  const [invoiceRequests, setInvoiceRequests] = useState<InvoiceRequest[]>([]);
  const [siteVisits, setSiteVisits] = useState<SiteVisit[]>([]);
  const [properties, setProperties] = useState<PropertyListing[]>([]);
  const [matchedLeadForProperties, setMatchedLeadForProperties] = useState<Lead | null>(null);
  const [siteVisitModalState, setSiteVisitModalState] = useState<{
    mode: 'assign' | 'complete';
    lead?: Lead | null;
    visit?: SiteVisit | null;
  } | null>(null);
  const [isShopVisitModalOpen, setIsShopVisitModalOpen] = useState(false);
  const [isAiVoiceModalOpen, setIsAiVoiceModalOpen] = useState(false);
  const [isTeamChatOpen, setIsTeamChatOpen] = useState(false);
  const [teamChatUnreadCount, setTeamChatUnreadCount] = useState(0);
  const [analyticsInitialSubTab, setAnalyticsInitialSubTab] = useState<'employees' | 'statement' | 'summary' | 'recordings' | 'ai'>('employees');
  const [analyticsAutoSpeak, setAnalyticsAutoSpeak] = useState(false);
  const [isPostCallModalOpen, setIsPostCallModalOpen] = useState(false);
  const [postCallPrefill, setPostCallPrefill] = useState<PostCallPrefill | undefined>(undefined);
  const [historyTarget, setHistoryTarget] = useState<CustomerHistoryTarget | null>(null);
  const [isProfileOpen, setIsProfileOpen] = useState(false);
  const [isRefreshingApp, setIsRefreshingApp] = useState(false);
  const [isCloudSyncing, setIsCloudSyncing] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [showPushPromptBanner, setShowPushPromptBanner] = useState(false);
  const [attendanceBannerDismissed, setAttendanceBannerDismissed] = useState(false);
  const pushPromptDismissedRef = useRef(false);
  const activeDialRef = useRef<{ name?: string; phone: string; startedAt: number; wentHidden: boolean } | null>(
    null
  );
  const currentUserRef = useRef<CRMUser | null>(null);
  currentUserRef.current = currentUser;
  const leadsRef = useRef<Lead[]>(leads);
  leadsRef.current = leads;
  const callsRef = useRef<CallLog[]>(calls);
  callsRef.current = calls;
  const pendingSyncQueueRef = useRef<CallLog[]>(pendingSyncQueue);
  pendingSyncQueueRef.current = pendingSyncQueue;
  const authTokenRef = useRef<string | null>(null);
  const lastLocalMutationAtRef = useRef<number>(0);
  const isPostCallOpenRef = useRef(false);
  isPostCallOpenRef.current = isPostCallModalOpen;
  const agentStatusRef = useRef<PresenceStatus>(agentStatus);
  agentStatusRef.current = agentStatus;
  const dataVersionRef = useRef<number>(0);
  const syncCursorMsRef = useRef<number>(0);
  const scopeVersionsRef = useRef<Record<string, number> | null>(null);
  const lastPulseAtRef = useRef<number>(0);
  const lastNativeSyncAtRef = useRef<number>(0);
  const lastResumeAtRef = useRef<number>(0);
  const storageTimerRef = useRef<Record<string, number>>({});

  const scheduleLocalCache = (key: string, value: unknown) => {
    if (typeof window === 'undefined') return;
    if (storageTimerRef.current[key]) {
      window.clearTimeout(storageTimerRef.current[key]);
    }
    storageTimerRef.current[key] = window.setTimeout(() => {
      try {
        localStorage.setItem(key, JSON.stringify(value));
      } catch {
        // ignore storage quota errors on mobile WebView
      }
    }, 150);
  };

  const triggerNativeCallSync = (minIntervalMs = 4000) => {
    if (typeof window === 'undefined') return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) return;
    if (currentUserRef.current && isSuperAdminUser(currentUserRef.current)) return;
    const now = Date.now();
    if (minIntervalMs > 0 && now - lastNativeSyncAtRef.current < minIntervalMs) return;
    const bridge = (window as unknown as {
      HoasAndroidBridge?: { syncCallsNow?: () => void };
    }).HoasAndroidBridge;
    if (bridge?.syncCallsNow) {
      lastNativeSyncAtRef.current = now;
      bridge.syncCallsNow();
    }
  };

  const [simBannerDismissed, setSimBannerDismissed] = useState(false);
  const [fieldGpsBannerDismissed, setFieldGpsBannerDismissed] = useState(false);

  const syncAndroidSession = (user: CRMUser, token?: string | null) => {
    if (typeof window === 'undefined') return;
    const bridge = (window as unknown as {
      HoasAndroidBridge?: {
        setAgentSession?: (id: string, name: string) => void;
        setAgentSessionWithToken?: (id: string, name: string, token: string) => void;
        setAgentSessionWithConfig?: (
          id: string,
          name: string,
          token: string,
          companyPhone: string,
          workSimSlot: number
        ) => void;
        setCallSyncEnabled?: (enabled: boolean) => void;
      };
    }).HoasAndroidBridge;
    if (!bridge) return;
    const callSyncAllowed = !isSuperAdminUser(user);
    bridge.setCallSyncEnabled?.(callSyncAllowed);
    const effectiveToken = token ?? authTokenRef.current ?? '';
    const companyPhone = user.phone || '';
    const workSimSlot = typeof user.workSimSlot === 'number' ? user.workSimSlot : 0;
    if (bridge.setAgentSessionWithConfig) {
      bridge.setAgentSessionWithConfig(user.id, user.name, effectiveToken, companyPhone, workSimSlot);
    } else {
      bridge.setAgentSession?.(user.id, user.name);
      if (effectiveToken) {
        bridge.setAgentSessionWithToken?.(user.id, user.name, effectiveToken);
      }
    }
    bridge.setCallSyncEnabled?.(callSyncAllowed);
  };

  const getAndroidBgSyncStatus = (): string | undefined => {
    if (typeof window === 'undefined') return undefined;
    const bridge = (window as unknown as {
      HoasAndroidBridge?: { getDeviceSimInfo?: () => string };
    }).HoasAndroidBridge;
    if (!bridge?.getDeviceSimInfo) return undefined;
    try {
      const parsed = JSON.parse(bridge.getDeviceSimInfo()) as { bgSyncStatus?: string };
      if (
        parsed.bgSyncStatus === 'active' ||
        parsed.bgSyncStatus === 'restricted' ||
        parsed.bgSyncStatus === 'stopped'
      ) {
        return parsed.bgSyncStatus;
      }
    } catch {
      // Ignore malformed bridge JSON
    }
    return undefined;
  };

  const sendPresenceHeartbeat = async (
    status: PresenceStatus,
    userId: string | undefined = currentUserRef.current?.id
  ) => {
    if (!userId) return;
    const nowIso = new Date().toISOString();
    const bgSyncStatus = getAndroidBgSyncStatus();
    setUsers((prev) =>
      prev.map((u) =>
        u.id === userId
          ? {
              ...u,
              liveStatus: status,
              lastSeenAt: nowIso,
              ...(bgSyncStatus
                ? {
                    bgSyncStatus: bgSyncStatus as CRMUser['bgSyncStatus'],
                    bgSyncUpdatedAt: nowIso,
                  }
                : {}),
            }
          : u
      )
    );
    try {
      if (typeof navigator !== 'undefined' && !navigator.onLine) return;
      await fetch('/api/users/presence', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: userId,
          liveStatus: status,
          ...(bgSyncStatus ? { bgSyncStatus } : {}),
        }),
        keepalive: status === 'offline' || status === 'idle',
      });
    } catch {
      // ignore transient network error
    }
  };

  const reloadIfNewerBuild = (serverBuildId?: string, force = false) => {
    if (!serverBuildId || !CURRENT_APP_BUILD || serverBuildId === CURRENT_APP_BUILD) return false;
    if (!force && isPostCallOpenRef.current) return false;
    try {
      if (!force && sessionStorage.getItem('hoas_reloaded_build') === serverBuildId) return false;
      sessionStorage.setItem('hoas_reloaded_build', serverBuildId);
    } catch {
      // ignore sessionStorage failure
    }
    const finishReload = () => window.location.reload();
    if ('caches' in window) {
      caches
        .keys()
        .then((keys) => Promise.all(keys.map((k) => caches.delete(k))))
        .finally(finishReload);
    } else {
      finishReload();
    }
    return true;
  };

  const applyCloudPayload = (data: Record<string, unknown>, activeSessionId?: string | null) => {
    if (typeof data.dataVersion === 'number' && data.dataVersion > 0) {
      dataVersionRef.current = data.dataVersion;
    }
    if (typeof data.syncCursorMs === 'number' && data.syncCursorMs > 0) {
      syncCursorMsRef.current = data.syncCursorMs;
    }
    if (data.syncVersions && typeof data.syncVersions === 'object') {
      scopeVersionsRef.current = data.syncVersions as Record<string, number>;
    }

    if (Array.isArray(data.users) && data.users.length > 0) {
      setUsers(data.users as CRMUser[]);
      try {
        localStorage.setItem(USERS_STORAGE_KEY, JSON.stringify(data.users));
      } catch {
        // ignore
      }
      if (activeSessionId) {
        const matched = (data.users as CRMUser[]).find(
          (u) => u.id === activeSessionId && u.isActive
        );
        if (matched) {
          setCurrentUser(matched);
        } else {
          // User was deactivated or removed -> force logout cleanly
          setCurrentUser(null);
          try {
            localStorage.removeItem(SESSION_STORAGE_KEY);
          } catch {
            // ignore
          }
        }
      }
    } else if (Array.isArray(data.userPresence) && data.userPresence.length > 0) {
      const presenceMap = new Map<
        string,
        {
          liveStatus: PresenceStatus;
          lastSeenAt?: string;
          isActive: boolean;
          bgSyncStatus?: CRMUser['bgSyncStatus'];
          bgSyncUpdatedAt?: string;
          fieldTrackingMode?: CRMUser['fieldTrackingMode'];
          fieldTrackNow?: boolean;
          locationStatus?: CRMUser['locationStatus'];
          locationUpdatedAt?: string;
        }
      >();
      for (const p of data.userPresence as {
        id: string;
        liveStatus: PresenceStatus;
        lastSeenAt?: string;
        isActive: boolean;
        bgSyncStatus?: CRMUser['bgSyncStatus'];
        bgSyncUpdatedAt?: string;
        fieldTrackingMode?: CRMUser['fieldTrackingMode'];
        fieldTrackNow?: boolean;
        locationStatus?: CRMUser['locationStatus'];
        locationUpdatedAt?: string;
      }[]) {
        if (p?.id) presenceMap.set(p.id, p);
      }
      setUsers((prev) => {
        const next = prev.map((u) => {
          const p = presenceMap.get(u.id);
          return p
            ? {
                ...u,
                liveStatus: p.liveStatus,
                lastSeenAt: p.lastSeenAt ?? u.lastSeenAt,
                isActive: p.isActive,
                bgSyncStatus: p.bgSyncStatus ?? u.bgSyncStatus,
                bgSyncUpdatedAt: p.bgSyncUpdatedAt ?? u.bgSyncUpdatedAt,
                fieldTrackingMode: p.fieldTrackingMode ?? u.fieldTrackingMode,
                fieldTrackNow: p.fieldTrackNow ?? u.fieldTrackNow,
                locationStatus: p.locationStatus ?? u.locationStatus,
                locationUpdatedAt: p.locationUpdatedAt ?? u.locationUpdatedAt,
              }
            : u;
        });
        try {
          localStorage.setItem(USERS_STORAGE_KEY, JSON.stringify(next));
        } catch {
          // ignore
        }
        return next;
      });
      if (activeSessionId) {
        const mePresence = presenceMap.get(activeSessionId);
        if (mePresence) {
          if (!mePresence.isActive) {
            setCurrentUser(null);
            try {
              localStorage.removeItem(SESSION_STORAGE_KEY);
            } catch {
              // ignore
            }
          } else {
            setCurrentUser((prev) =>
              prev && prev.id === activeSessionId
                ? {
                    ...prev,
                    liveStatus: mePresence.liveStatus,
                    lastSeenAt: mePresence.lastSeenAt ?? prev.lastSeenAt,
                    fieldTrackingMode: mePresence.fieldTrackingMode ?? prev.fieldTrackingMode,
                    fieldTrackNow: mePresence.fieldTrackNow ?? prev.fieldTrackNow,
                    locationStatus: mePresence.locationStatus ?? prev.locationStatus,
                    locationUpdatedAt: mePresence.locationUpdatedAt ?? prev.locationUpdatedAt,
                  }
                : prev
            );
          }
        }
      }
    }
    if (Array.isArray(data.leads)) {
      const incomingLeads = data.leads as Lead[];
      let nextLeads: Lead[];
      if (data.leadsDelta === true) {
        const mergedMap = new Map<string, Lead>();
        for (const l of leadsRef.current) mergedMap.set(l.id, l);
        for (const l of incomingLeads) mergedMap.set(l.id, l);
        nextLeads = Array.from(mergedMap.values()).sort(
          (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
        );
      } else {
        nextLeads = incomingLeads;
      }
      setLeads(nextLeads);
      scheduleLocalCache(LEADS_STORAGE_KEY, nextLeads.slice(0, 450));
    }
    if (Array.isArray(data.calls)) {
      const pending = pendingSyncQueueRef.current;
      const incomingCalls = data.calls as CallLog[];
      let cloudCalls: CallLog[];
      if (data.callsDelta === true) {
        const mergedMap = new Map<string, CallLog>();
        for (const c of callsRef.current) mergedMap.set(c.id, c);
        for (const c of incomingCalls) mergedMap.set(c.id, c);
        cloudCalls = Array.from(mergedMap.values()).sort(
          (a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()
        );
      } else {
        cloudCalls = incomingCalls;
      }
      const cloudIds = new Set(cloudCalls.map((c) => c.id));
      const mergedCalls =
        pending.length > 0
          ? [...pending.filter((p) => !cloudIds.has(p.id)), ...cloudCalls]
          : cloudCalls;
      setCalls(mergedCalls);
      scheduleLocalCache(CALLS_STORAGE_KEY, mergedCalls.slice(0, 350));
    }
    if (Array.isArray(data.attendance)) {
      setAttendanceRecords(data.attendance as AttendanceRecord[]);
      try {
        localStorage.setItem(ATTENDANCE_STORAGE_KEY, JSON.stringify(data.attendance));
      } catch {
        // ignore
      }
    }
    if (Array.isArray(data.invoiceRequests)) {
      setInvoiceRequests(data.invoiceRequests as InvoiceRequest[]);
      try {
        localStorage.setItem(INVOICE_REQUESTS_STORAGE_KEY, JSON.stringify(data.invoiceRequests));
      } catch {
        // ignore
      }
    }
    if (Array.isArray(data.siteVisits)) {
      setSiteVisits(data.siteVisits as SiteVisit[]);
      try {
        localStorage.setItem(SITE_VISITS_STORAGE_KEY, JSON.stringify(data.siteVisits));
      } catch {
        // ignore
      }
    }
    if (Array.isArray(data.properties)) {
      setProperties(data.properties as PropertyListing[]);
    }
    if (typeof data.teamChatUnreadCount === 'number') {
      setTeamChatUnreadCount(data.teamChatUnreadCount);
    }
  };

  const refreshFromCloud = async (activeSessionId?: string | null, forceReload = false) => {
    setIsCloudSyncing(true);
    try {
      if (typeof navigator !== 'undefined' && !navigator.onLine) return;
      const res = await fetch('/api/crm/bootstrap', { cache: 'no-store' });
      const data = res.ok ? await res.json() : null;
      if (reloadIfNewerBuild(data?.buildId, forceReload)) return;
      if (res.status === 401) {
        setCurrentUser(null);
        return;
      }
      if (!data?.success || data.source !== 'postgres') return;
      applyCloudPayload(data, activeSessionId);
    } catch {
      // fallback silently to localStorage when offline
    } finally {
      setIsCloudSyncing(false);
    }
  };

  const syncPulseFromCloud = async (force = false) => {
    try {
      if (typeof navigator !== 'undefined' && !navigator.onLine) return;
      if (!currentUserRef.current) return;
      if (!force && Date.now() - lastLocalMutationAtRef.current < 4000) return;
      if (!force && Date.now() - lastPulseAtRef.current < 15000) return;
      lastPulseAtRef.current = Date.now();
      if (dataVersionRef.current <= 0) {
        await refreshFromCloud(currentUserRef.current?.id);
        return;
      }
      const qs = new URLSearchParams({ since: String(dataVersionRef.current) });
      if (syncCursorMsRef.current > 0) {
        qs.set('syncCursorMs', String(syncCursorMsRef.current));
      }
      const sv = scopeVersionsRef.current;
      if (sv) {
        if (sv.users) qs.set('vUsers', String(sv.users));
        if (sv.leads) qs.set('vLeads', String(sv.leads));
        if (sv.calls) qs.set('vCalls', String(sv.calls));
        if (sv.attendance) qs.set('vAttendance', String(sv.attendance));
        if (sv.invoices) qs.set('vInvoices', String(sv.invoices));
        if (sv.visits) qs.set('vVisits', String(sv.visits));
      }
      const res = await fetch(`/api/crm/sync-pulse?${qs.toString()}`, {
        cache: 'no-store',
      });
      if (res.status === 401) {
        setCurrentUser(null);
        return;
      }
      const data = res.ok ? await res.json() : null;
      if (reloadIfNewerBuild(data?.buildId)) return;
      if (!data?.success || data.source !== 'postgres') return;
      applyCloudPayload(data, currentUserRef.current?.id);
    } catch {
      // ignore transient network error
    }
  };

  const buildPostCallPrefill = (
    phone: string,
    base: PostCallPrefill,
    callsList: CallLog[] = callsRef.current,
    leadsList: Lead[] = leadsRef.current
  ): PostCallPrefill => {
    const phoneKey = normalizePhone10(phone);
    const matchedLead = phoneKey
      ? leadsList.find((l) => normalizePhone10(l.phone) === phoneKey)
      : undefined;
    const customerCalls = getCustomerCalls(callsList, phone);
    const existingIdx = base.id ? customerCalls.findIndex((c) => c.id === base.id) : -1;
    const attemptNumber = existingIdx !== -1 ? existingIdx + 1 : customerCalls.length + 1;
    const latestPriorCall = [...customerCalls]
      .reverse()
      .find((c) => !base.id || c.id !== base.id);
    const priorNamedCall = [...customerCalls].reverse().find((c) => Boolean(c.callerName));

    return {
      ...base,
      attemptNumber,
      previousDisposition: matchedLead?.disposition ?? latestPriorCall?.disposition,
      hasExistingFollowUp: Boolean(matchedLead?.nextFollowUp),
      previousTrustScore: latestPriorCall?.trustScore ?? matchedLead?.trustScore,
      callerName: base.callerName || matchedLead?.name || priorNamedCall?.callerName,
      email: base.email ?? matchedLead?.email,
      leadSource:
        base.leadSource ??
        matchedLead?.source ??
        (latestPriorCall?.tags?.[0] as Lead['source'] | undefined),
      propertyInterest: base.propertyInterest ?? matchedLead?.propertyInterest,
      budget: base.budget ?? matchedLead?.budget,
      disposition: base.disposition ?? (base.isEdit ? matchedLead?.disposition : undefined),
      trustScore: base.trustScore ?? (base.isEdit ? matchedLead?.trustScore : undefined),
    };
  };

  const apiSyncJson = async (url: string, method: 'POST' | 'PATCH', payload: unknown) => {
    lastLocalMutationAtRef.current = Date.now();
    try {
      if (typeof navigator !== 'undefined' && !navigator.onLine) return;
      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => null);
        if (err?.error) showToast(String(err.error));
      }
    } catch {
      // Keep local state optimistic; offline queue handles retry for calls
    }
  };

  // Hydrate from localStorage first, verify signed session cookie, then sync live shared data
  useEffect(() => {
    const now = new Date();
    const weekAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
    setCustomFrom(toIstIsoDate(weekAgo));
    setCustomTo(toIstIsoDate(now));

    let activeSessionId: string | null = null;
    try {
      const savedUsers = localStorage.getItem(USERS_STORAGE_KEY);
      const parsedUsers: CRMUser[] = savedUsers ? JSON.parse(savedUsers) : INITIAL_USERS;
      setUsers(parsedUsers);

      activeSessionId = localStorage.getItem(SESSION_STORAGE_KEY);
      if (activeSessionId) {
        const found = parsedUsers.find((u) => u.id === activeSessionId && u.isActive);
        if (found) setCurrentUser(found);
      }

      const savedCalls = localStorage.getItem(CALLS_STORAGE_KEY);
      if (savedCalls) setCalls(JSON.parse(savedCalls));

      const savedLeads = localStorage.getItem(LEADS_STORAGE_KEY);
      if (savedLeads) setLeads(JSON.parse(savedLeads));

      const savedQueue = localStorage.getItem(SYNC_QUEUE_STORAGE_KEY);
      if (savedQueue) setPendingSyncQueue(JSON.parse(savedQueue));

      const savedAttendance = localStorage.getItem(ATTENDANCE_STORAGE_KEY);
      if (savedAttendance) setAttendanceRecords(JSON.parse(savedAttendance));

      const savedInvoices = localStorage.getItem(INVOICE_REQUESTS_STORAGE_KEY);
      if (savedInvoices) setInvoiceRequests(JSON.parse(savedInvoices));

      const savedVisits = localStorage.getItem(SITE_VISITS_STORAGE_KEY);
      if (savedVisits) setSiteVisits(JSON.parse(savedVisits));

      setIsOnline(typeof navigator !== 'undefined' ? navigator.onLine : true);

      const urlParams = new URLSearchParams(window.location.search);
      const tabParam = urlParams.get('tab') as TabId | null;
      const validTabs: TabId[] = [
        'dashboard',
        'leads',
        'properties',
        'calls',
        'followups',
        'attendance',
        'team',
        'analytics',
        'missed',
        'users',
        'cloud',
        'field',
        'mobile_guide',
      ];
      if (tabParam && validTabs.includes(tabParam)) {
        setActiveTab(tabParam);
      }
      if (urlParams.get('sub') === 'ai') {
        setAnalyticsInitialSubTab('ai');
      }
      if (urlParams.get('autospeak') === '1') {
        setAnalyticsAutoSpeak(true);
      }
      if (urlParams.get('openChat') === '1') {
        setIsTeamChatOpen(true);
      }
    } catch {
      // fallback to defaults
    } finally {
      setHydrated(true);
    }

    (async () => {
      try {
        if (typeof navigator !== 'undefined' && !navigator.onLine) return;
        if (activeSessionId) {
          triggerNativeCallSync(0);
          // Fetch session validation and cloud dataset in parallel to eliminate 2-step cold-start lag
          const [meRes] = await Promise.all([
            fetch('/api/auth/me', { cache: 'no-store' }),
            refreshFromCloud(activeSessionId),
          ]);
          const meJson = meRes.ok ? await meRes.json().catch(() => null) : null;
          if (meJson?.apkOnlyStaff) setApkOnlyStaff(true);
          if (meJson?.authenticated && meJson.user) {
            const authUser = meJson.user as CRMUser;
            authTokenRef.current = meJson.token ? String(meJson.token) : null;
            setCurrentUser(authUser);
            try {
              localStorage.setItem(SESSION_STORAGE_KEY, authUser.id);
            } catch {
              // ignore
            }
            syncAndroidSession(authUser, authTokenRef.current);
          } else if (meJson && meJson.authenticated === false) {
            setCurrentUser(null);
            try {
              localStorage.removeItem(SESSION_STORAGE_KEY);
            } catch {
              // ignore
            }
          }
          return;
        }

        const meRes = await fetch('/api/auth/me', { cache: 'no-store' });
        const meJson = meRes.ok ? await meRes.json().catch(() => null) : null;
        if (meJson?.apkOnlyStaff) setApkOnlyStaff(true);
        if (meJson?.authenticated && meJson.user) {
          const authUser = meJson.user as CRMUser;
          authTokenRef.current = meJson.token ? String(meJson.token) : null;
          setCurrentUser(authUser);
          try {
            localStorage.setItem(SESSION_STORAGE_KEY, authUser.id);
          } catch {
            // ignore
          }
          syncAndroidSession(authUser, authTokenRef.current);
          await refreshFromCloud(authUser.id);
        } else if (meJson && meJson.authenticated === false) {
          setCurrentUser(null);
          try {
            localStorage.removeItem(SESSION_STORAGE_KEY);
          } catch {
            // ignore
          }
        }
      } catch {
        if (activeSessionId) refreshFromCloud(activeSessionId);
      }
    })();

    const intervalId = setInterval(() => {
      if (document.visibilityState === 'visible') {
        syncPulseFromCloud();
      }
    }, 45000);

    const onResumeSync = () => {
      if (document.visibilityState === 'visible') {
        const nowTs = Date.now();
        if (nowTs - lastResumeAtRef.current < 2500) return;
        lastResumeAtRef.current = nowTs;
        triggerNativeCallSync(6000);
        void syncPulseFromCloud(false);
      }
    };
    document.addEventListener('visibilitychange', onResumeSync);
    window.addEventListener('focus', onResumeSync);
    window.addEventListener('pageshow', onResumeSync);

    const win = window as unknown as { hoasCheckAppUpdate?: () => void };
    win.hoasCheckAppUpdate = () => {
      void syncPulseFromCloud(false);
    };

    return () => {
      clearInterval(intervalId);
      document.removeEventListener('visibilitychange', onResumeSync);
      window.removeEventListener('focus', onResumeSync);
      window.removeEventListener('pageshow', onResumeSync);
      delete win.hoasCheckAppUpdate;
    };
  }, []);

  // Sync active user session & Company SIM filter config to native Android Companion App
  useEffect(() => {
    if (!currentUser) return;
    syncAndroidSession(currentUser, authTokenRef.current);
  }, [currentUser?.id, currentUser?.name, currentUser?.phone, currentUser?.workSimSlot]);

  // Maintain automatic WhatsApp-style presence heartbeat
  useEffect(() => {
    if (!currentUser) return;

    const activeUserId = currentUser.id;
    const initialStatus: PresenceStatus =
      agentStatusRef.current === 'calling' ? 'calling' : 'online';
    sendPresenceHeartbeat(initialStatus, activeUserId);

    const heartbeatTimer = setInterval(() => {
      if (document.visibilityState === 'visible') {
        const current: PresenceStatus = activeDialRef.current
          ? 'calling'
          : agentStatusRef.current === 'calling'
            ? 'calling'
            : 'online';
        sendPresenceHeartbeat(current, activeUserId);
      }
    }, 60000);

    const handleVisibilityPresence = () => {
      if (document.visibilityState === 'visible') {
        const nextStatus: PresenceStatus = activeDialRef.current ? 'calling' : 'online';
        setAgentStatus(nextStatus);
        sendPresenceHeartbeat(nextStatus, activeUserId);
      } else if (!activeDialRef.current) {
        // App closed/minimized without active call -> immediately mark Offline with Last seen timing
        navigator.sendBeacon?.(
          '/api/users/presence',
          JSON.stringify({ id: activeUserId, liveStatus: 'offline' })
        );
      }
    };

    const handlePageHide = () => {
      if (!activeDialRef.current) {
        navigator.sendBeacon?.(
          '/api/users/presence',
          JSON.stringify({ id: activeUserId, liveStatus: 'offline' })
        );
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityPresence);
    window.addEventListener('pagehide', handlePageHide);

    return () => {
      clearInterval(heartbeatTimer);
      document.removeEventListener('visibilitychange', handleVisibilityPresence);
      window.removeEventListener('pagehide', handlePageHide);
    };
  }, [currentUser?.id, currentUser?.name]);

  // Keep Web Push subscription user mapping synced & prompt once if disabled on web/PWA
  useEffect(() => {
    if (!currentUser) {
      setShowPushPromptBanner(false);
      return;
    }

    const bridge = (window as unknown as {
      HoasAndroidBridge?: {
        setAgentRole?: (role: string) => void;
      };
    }).HoasAndroidBridge;
    bridge?.setAgentRole?.(currentUser.role);

    if (isAndroidCompanionWrapper()) {
      setShowPushPromptBanner(false);
      return;
    }

    let cancelled = false;
    (async () => {
      const status = await getWebPushStatus();
      if (cancelled) return;
      if (status === 'enabled') {
        setShowPushPromptBanner(false);
        await subscribeToWebPush(currentUser);
      } else if (status === 'disabled' && !pushPromptDismissedRef.current) {
        setShowPushPromptBanner(true);
      } else {
        setShowPushPromptBanner(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [currentUser?.id, currentUser?.name, currentUser?.role]);

  // Push live follow-up reminder schedules to Native Android AlarmManager whenever leads/calls update
  useEffect(() => {
    if (!currentUser) return;
    const bridge = (window as unknown as {
      HoasAndroidBridge?: {
        syncFollowUpReminders?: (json: string) => void;
      };
    }).HoasAndroidBridge;
    if (!bridge?.syncFollowUpReminders) return;

    const alertScopeUsers =
      currentUser.role === 'admin'
        ? users
        : hasManagerPermission(currentUser, 'receiveTeamAlerts')
          ? getScopedUsersForActor(currentUser, users, 'receiveTeamAlerts')
          : [currentUser];

    const scopedLeads =
      currentUser.role === 'admin'
        ? leads
        : leads.filter((l) => matchesScopedUser(alertScopeUsers, null, l.assignedAgent));
    const scopedCalls =
      currentUser.role === 'admin'
        ? calls
        : calls.filter((c) => matchesScopedUser(alertScopeUsers, c.agentId, c.agentName));

    const reminders = computeIstFollowUps(scopedLeads, scopedCalls)
      .filter((item) => !item.completed && item.scheduledAtMs > Date.now() - 2 * 3600000)
      .slice(0, 25)
      .map((item) => ({
        leadId: item.leadId,
        leadName: item.leadName,
        phone: item.phone,
        scheduledAtMs: item.scheduledAtMs,
        date: item.date,
        timeLabel: item.timeLabel,
        agentName: item.agentName,
        note: item.note,
      }));

    try {
      bridge.syncFollowUpReminders(JSON.stringify(reminders));
    } catch {
      // Ignore bridge serialization errors on older APKs
    }
  }, [currentUser?.id, currentUser?.name, currentUser?.role, leads, calls]);

  // Listen for return from native SIM dialer & native Android background recording sync
  useEffect(() => {
    const win = window as unknown as {
      HoasAndroidBridge?: { isAndroidApp?: () => boolean };
      onHoasNativeCallEnded?: (payload: {
        id?: string;
        callerNumber?: string;
        callerName?: string;
        durationSeconds?: number;
        ringDurationSeconds?: number;
        callType?: 'incoming' | 'outgoing';
        recordingUrl?: string;
      }) => void;
    };

    win.onHoasNativeCallEnded = (payload) => {
      activeDialRef.current = null;
      setAgentStatus('online');
      sendPresenceHeartbeat('online');
      const activeUser = currentUserRef.current;
      if (activeUser && isSuperAdminUser(activeUser)) return;
      const syncedId = payload.id || `android-${Date.now()}`;
      const hasRec = Boolean(payload.recordingUrl);
      const callerNum = payload.callerNumber || 'Unknown';
      const phoneKey = normalizePhone10(callerNum);
      const matchedLead = phoneKey
        ? leadsRef.current.find((l) => normalizePhone10(l.phone) === phoneKey)
        : undefined;
      const nowIso = new Date().toISOString();

      // Recording is already auto-uploaded & saved on server; immediately reflect in local Call Logs & Lead counts
      const autoSavedCall: CallLog = {
        id: syncedId,
        leadId: matchedLead?.id,
        callerNumber: callerNum,
        callerName: payload.callerName || matchedLead?.name || undefined,
        calleeNumber: '+91 99999 00001',
        calleeName: activeUser?.name || 'Telecaller',
        callType: payload.callType ?? 'outgoing',
        durationSeconds: payload.durationSeconds ?? 0,
        ringDurationSeconds: payload.ringDurationSeconds ?? 0,
        timestamp: nowIso,
        tags: matchedLead?.source ? [matchedLead.source] : ['Synced Call'],
        isAttended: true,
        agentId: activeUser?.id || 'admin-1',
        agentName: activeUser?.name || 'Telecaller',
        simSlot: 1,
        recordingUrl: payload.recordingUrl || undefined,
        hasRecording: hasRec,
      };

      const nextCalls = [autoSavedCall, ...callsRef.current.filter((c) => c.id !== syncedId)];
      setCalls(nextCalls);
      try {
        localStorage.setItem(CALLS_STORAGE_KEY, JSON.stringify(nextCalls));
      } catch {
        // ignore
      }

      if (matchedLead) {
        const trueCount = getCustomerCalls(nextCalls, callerNum).length;
        const nextLeads = leadsRef.current.map((l) =>
          l.id === matchedLead.id
            ? {
              ...l,
              lastCallTimestamp: nowIso,
              hasRecording: l.hasRecording || hasRec,
              totalCallsCount: Math.max(l.totalCallsCount ?? 0, trueCount),
            }
            : l
        );
        setLeads(nextLeads);
        try {
          localStorage.setItem(LEADS_STORAGE_KEY, JSON.stringify(nextLeads));
        } catch {
          // ignore
        }
      }

      setPostCallPrefill(
        buildPostCallPrefill(
          callerNum,
          {
            id: syncedId,
            callerName: payload.callerName || matchedLead?.name,
            callerNumber: callerNum,
            callType: payload.callType ?? 'outgoing',
            durationSeconds: payload.durationSeconds ?? 0,
            ringDurationSeconds: payload.ringDurationSeconds ?? 0,
            hasRecording: hasRec,
            recordingUrl: payload.recordingUrl || undefined,
          },
          nextCalls,
          leadsRef.current
        )
      );
      setIsPostCallModalOpen(true);
      setTimeout(() => refreshFromCloud(), 1200);
    };

    const handleVisibility = () => {
      // Inside the Android APK, wait for RecordingSyncWorker's native event (with real recording URL)
      if (win.HoasAndroidBridge?.isAndroidApp?.()) return;

      const dial = activeDialRef.current;
      if (!dial) return;
      if (document.visibilityState === 'hidden') {
        dial.wentHidden = true;
      } else if (document.visibilityState === 'visible' && dial.wentHidden) {
        const elapsed = Math.max(1, Math.round((Date.now() - dial.startedAt) / 1000));
        activeDialRef.current = null;
        setAgentStatus('online');
        sendPresenceHeartbeat('online');
        setPostCallPrefill(
          buildPostCallPrefill(dial.phone, {
            callerName: dial.name,
            callerNumber: dial.phone,
            callType: 'outgoing',
            durationSeconds: elapsed,
          })
        );
        setIsPostCallModalOpen(true);
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      delete win.onHoasNativeCallEnded;
    };
  }, []);

  // Flush offline sync queue to /api/calls/sync when online
  const flushSyncQueue = async (queueToSync: CallLog[], user: CRMUser | null) => {
    if (!queueToSync.length || !user) return;
    const superIds = new Set<string>(['admin-1', ...users.filter((u) => isSuperAdminUser(u)).map((u) => u.id)]);
    const allowedQueue = queueToSync.filter((c) => {
      const ownerId = c.agentId || user.id;
      return !superIds.has(ownerId);
    });
    if (!allowedQueue.length) {
      setPendingSyncQueue([]);
      try {
        localStorage.removeItem(SYNC_QUEUE_STORAGE_KEY);
      } catch {
        // ignore
      }
      return;
    }
    const targetOwnerId = allowedQueue[0].agentId || user.id;
    const targetOwnerName = allowedQueue[0].agentName || user.name;
    try {
      const res = await fetch('/api/calls/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          deviceId: 'web-browser',
          agentId: targetOwnerId,
          agentName: targetOwnerName,
          batch: allowedQueue.map((c) => ({
            id: c.id,
            leadId: c.leadId,
            number: c.callerNumber,
            cachedName: c.callerName,
            calleeNumber: c.calleeNumber,
            calleeName: c.calleeName,
            type: c.callType === 'incoming' ? 1 : c.callType === 'outgoing' ? 2 : 3,
            duration: c.durationSeconds,
            ringDuration: c.ringDurationSeconds ?? 0,
            timestamp: c.timestamp,
            disposition: c.disposition,
            nextFollowUpDate: c.nextFollowUpDate,
            nextFollowUpTime: c.nextFollowUpTime,
            note: c.note,
            tags: c.tags,
            recordingUrl:
              c.recordingUrl && !c.recordingUrl.startsWith('blob:')
                ? c.recordingUrl
                : undefined,
            hasRecording: Boolean(
              c.recordingUrl && !c.recordingUrl.startsWith('blob:')
            ),
            trustScore: c.trustScore,
          })),
        }),
      });
      if (res.ok) {
        const result = await res.json().catch(() => null);
        if (Array.isArray(result?.data) && result.data.length > 0) {
          const syncedMap = new Map<string, CallLog>(
            (result.data as CallLog[]).map((c) => [c.id, c])
          );
          setCalls((prev) => {
            const next = prev.map((c) => syncedMap.get(c.id) ?? c);
            try {
              localStorage.setItem(CALLS_STORAGE_KEY, JSON.stringify(next));
            } catch {
              // ignore
            }
            return next;
          });
        }
        if (Array.isArray(result?.updatedLeads) && result.updatedLeads.length > 0) {
          const leadMap = new Map<string, Lead>(
            (result.updatedLeads as Lead[]).map((l) => [l.id, l])
          );
          setLeads((prev) => {
            const next = prev.map((l) => leadMap.get(l.id) ?? l);
            try {
              localStorage.setItem(LEADS_STORAGE_KEY, JSON.stringify(next));
            } catch {
              // ignore
            }
            return next;
          });
        }
        setPendingSyncQueue((prev) => {
          const syncedIds = new Set(queueToSync.map((q) => q.id));
          const nextQueue = prev.filter((item) => !syncedIds.has(item.id));
          try {
            if (nextQueue.length > 0) {
              localStorage.setItem(SYNC_QUEUE_STORAGE_KEY, JSON.stringify(nextQueue));
            } else {
              localStorage.removeItem(SYNC_QUEUE_STORAGE_KEY);
            }
          } catch {
            // ignore
          }
          return nextQueue;
        });
        showToast(`Synced ${queueToSync.length} call record(s) to cloud.`);
      } else {
        setPendingSyncQueue((prev) => {
          const prevIds = new Set(prev.map((p) => p.id));
          const merged = [...prev, ...queueToSync.filter((q) => !prevIds.has(q.id))];
          try {
            localStorage.setItem(SYNC_QUEUE_STORAGE_KEY, JSON.stringify(merged));
          } catch {
            // ignore
          }
          return merged;
        });
        showToast('Cloud sync delayed — saved locally and will retry.');
      }
    } catch {
      setPendingSyncQueue((prev) => {
        const prevIds = new Set(prev.map((p) => p.id));
        const merged = [...prev, ...queueToSync.filter((q) => !prevIds.has(q.id))];
        try {
          localStorage.setItem(SYNC_QUEUE_STORAGE_KEY, JSON.stringify(merged));
        } catch {
          // ignore
        }
        return merged;
      });
    }
  };

  // Listen to browser online/offline events
  useEffect(() => {
    const handleOnline = () => {
      setIsOnline(true);
      setAgentStatus('online');
      triggerNativeCallSync(0);
      const queued = pendingSyncQueueRef.current;
      if (queued.length > 0) {
        void flushSyncQueue(queued, currentUserRef.current);
      } else {
        showToast('Back online.');
      }
      void syncPulseFromCloud(true);
    };
    const handleOffline = () => {
      setIsOnline(false);
      showToast('You are offline. Changes will sync when reconnected.');
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [currentUser]);

  const persistUsers = (nextUsers: CRMUser[]) => {
    setUsers(nextUsers);
    try {
      localStorage.setItem(USERS_STORAGE_KEY, JSON.stringify(nextUsers));
    } catch {
      // ignore storage errors
    }
  };

  const persistCalls = (nextCalls: CallLog[]) => {
    setCalls(nextCalls);
    scheduleLocalCache(CALLS_STORAGE_KEY, nextCalls.slice(0, 350));
  };

  const persistLeads = (nextLeads: Lead[]) => {
    setLeads(nextLeads);
    scheduleLocalCache(LEADS_STORAGE_KEY, nextLeads.slice(0, 450));
  };

  const persistAttendance = (next: AttendanceRecord[]) => {
    setAttendanceRecords(next);
    try {
      localStorage.setItem(ATTENDANCE_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore storage errors
    }
  };

  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 3000);
  };

  const handleLogin = (user: CRMUser, token?: string) => {
    authTokenRef.current = token ?? null;
    setCurrentUser(user);
    setAgentStatus('online');
    navigateTab('dashboard');
    try {
      localStorage.setItem(SESSION_STORAGE_KEY, user.id);
    } catch {
      // ignore
    }
    syncAndroidSession(user, token);
    void refreshFromCloud(user.id);
    sendPresenceHeartbeat('online', user.id);
    showToast(`Signed in as ${user.name} (${getRoleLabel(user.role)})`);
  };

  const handleLogout = async () => {
    const prevUserId = currentUser?.id;
    if (prevUserId) {
      sendPresenceHeartbeat('offline', prevUserId);
    }
    if (typeof window !== 'undefined') {
      const bridge = (window as unknown as {
        HoasAndroidBridge?: { clearAgentSession?: () => void };
      }).HoasAndroidBridge;
      bridge?.clearAgentSession?.();
    }
    authTokenRef.current = null;
    setCurrentUser(null);
    navigateTab('dashboard');
    try {
      localStorage.removeItem(SESSION_STORAGE_KEY);
      await fetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore
    }
  };

  // Admin User Management handlers
  const handleAddUser = (data: Omit<CRMUser, 'id' | 'avatar' | 'createdAt'>) => {
    const initials = data.name
      .split(' ')
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0].toUpperCase())
      .join('');

    const newUser: CRMUser = {
      id: `user-${Date.now()}`,
      ...data,
      avatar: initials || 'US',
      createdAt: new Date().toISOString(),
    };
    persistUsers([...users, newUser]);
    apiSyncJson('/api/users', 'POST', newUser);
    showToast(`Account created for ${newUser.name} (@${newUser.username}).`);
  };

  const handleUpdateUserRole = (userId: string, role: UserRole) => {
    const next = users.map((u) => {
      if (u.id !== userId) return u;
      if (role === 'manager') {
        return {
          ...u,
          role,
          permissions: u.permissions || { ...DEFAULT_MANAGER_PERMISSIONS },
          managedAgentIds: u.managedAgentIds || [],
        };
      }
      return { ...u, role };
    });
    persistUsers(next);
    apiSyncJson('/api/users', 'PATCH', { id: userId, role });
    showToast('User role updated.');
  };

  const handleUpdateManagerAccess = (
    userId: string,
    permissions: ManagerPermissions,
    managedAgentIds: string[]
  ) => {
    const next = users.map((u) =>
      u.id === userId ? { ...u, permissions, managedAgentIds } : u
    );
    persistUsers(next);
    if (currentUser?.id === userId) {
      setCurrentUser({ ...currentUser, permissions, managedAgentIds });
    }
    apiSyncJson('/api/users', 'PATCH', { id: userId, permissions, managedAgentIds });
    showToast('Manager permissions & team saved.');
  };

  const handleUpdateUserSim = (
    userId: string,
    phone: string,
    workSimSlot: 0 | 1 | 2
  ) => {
    const cleanedPhone = phone.trim() || undefined;
    const next = users.map((u) =>
      u.id === userId ? { ...u, phone: cleanedPhone, workSimSlot } : u
    );
    persistUsers(next);
    if (currentUser?.id === userId) {
      const updated = { ...currentUser, phone: cleanedPhone, workSimSlot };
      setCurrentUser(updated);
      syncAndroidSession(updated, authTokenRef.current);
    }
    apiSyncJson('/api/users', 'PATCH', {
      id: userId,
      phone: cleanedPhone ?? '',
      workSimSlot,
    });
    showToast('Company SIM settings saved & synced.');
  };

  const handleReassignLead = (leadId: string, newAgentName: string) => {
    const trimmed = newAgentName.trim();
    if (!trimmed) return;
    persistLeads(
      leads.map((l) => (l.id === leadId ? { ...l, assignedAgent: trimmed } : l))
    );
    apiSyncJson('/api/leads', 'PATCH', { id: leadId, assignedAgent: trimmed });
    showToast(`Lead assigned to ${trimmed}.`);
  };

  const handleToggleLeadsAssign = (userId: string) => {
    if (!currentUser || !isSuperAdminUser(currentUser)) return;
    const target = users.find((u) => u.id === userId);
    if (!target || target.role !== 'admin') return;
    const nextEnabled = !Boolean(target.leadsAssignEnabled);
    const next = users.map((u) =>
      u.id === userId ? { ...u, leadsAssignEnabled: nextEnabled } : u
    );
    persistUsers(next);
    if (currentUser.id === userId) {
      setCurrentUser({ ...currentUser, leadsAssignEnabled: nextEnabled });
    }
    apiSyncJson('/api/users', 'PATCH', { id: userId, leadsAssignEnabled: nextEnabled });
    showToast(
      `Leads Assign turned ${nextEnabled ? 'ON' : 'OFF'} for ${target.name}.`
    );
  };

  const handleToggleUserActive = (userId: string) => {
    const target = users.find((u) => u.id === userId);
    if (target && isSuperAdminUser(target)) return;
    const nextActive = target ? !target.isActive : true;
    const next = users.map((u) => (u.id === userId ? { ...u, isActive: nextActive } : u));
    persistUsers(next);
    apiSyncJson('/api/users', 'PATCH', { id: userId, isActive: nextActive });
    showToast('User status updated.');
  };

  const handleResetPassword = (userId: string, newPassword: string) => {
    const next = users.map((u) => (u.id === userId ? { ...u, password: newPassword } : u));
    persistUsers(next);
    apiSyncJson('/api/users', 'PATCH', { id: userId, password: newPassword });
    showToast('Password updated.');
  };

  if (!hydrated) {
    if (BRAND.logoUrl) {
      return (
        <div className="min-h-screen bg-[#0B1B3D] flex items-center justify-center p-6">
          <div className="flex flex-col items-center gap-4 text-center">
            <img
              src={BRAND.logoUrl}
              alt={BRAND.appName}
              className="w-28 h-28 rounded-full object-contain shadow-2xl ring-2 ring-amber-300/40"
            />
            <div className="space-y-1">
              <div className="text-lg font-extrabold tracking-tight text-white">
                {BRAND.appName}
              </div>
              <div className="flex items-center justify-center gap-2 text-xs font-semibold text-blue-200">
                <span className="w-3.5 h-3.5 rounded-full border-2 border-amber-300 border-t-transparent animate-spin" />
                <span>Loading CRM...</span>
              </div>
            </div>
          </div>
        </div>
      );
    }
    return (
      <div className="min-h-screen bg-slate-100 flex items-center justify-center p-6">
        <div className="flex flex-col items-center gap-3 text-center">
          <div className="w-8 h-8 rounded-full border-3 border-blue-600 border-t-transparent animate-spin" />
          <p className="text-xs font-bold text-slate-600">Loading CRM...</p>
        </div>
      </div>
    );
  }

  if (!currentUser) {
    return <LoginScreen users={users} apkOnlyStaff={apkOnlyStaff} onLogin={handleLogin} />;
  }

  const isAdmin = currentUser.role === 'admin';
  const canViewTeamDashboard = hasManagerPermission(currentUser, 'viewTeamDashboard');
  const canViewAnalytics = hasManagerPermission(currentUser, 'viewAnalyticsLeaderboard');
  const canViewTeamCalls = hasManagerPermission(currentUser, 'viewTeamCalls');
  const canManageTeamLeads = hasManagerPermission(currentUser, 'manageTeamLeads');
  const canManageInvoices = hasManagerPermission(currentUser, 'manageInvoices');
  const canViewFieldTeam =
    isAdmin ||
    hasManagerPermission(currentUser, 'viewTeamAttendance') ||
    hasManagerPermission(currentUser, 'manageTeamVisits');
  const myTrackingState = resolveEffectiveFieldTracking(currentUser, siteVisits);
  const isAndroidGpsLocked =
    typeof window !== 'undefined' &&
    isAndroidCompanionWrapper() &&
    myTrackingState.shouldTrack &&
    (currentUser.locationStatus === 'gps_off' ||
      currentUser.locationStatus === 'permission_denied' ||
      currentUser.locationStatus === 'mock_gps');

  const actorIsSuperAdmin = isSuperAdminUser(currentUser);
  const scopedAllUsers = actorIsSuperAdmin
    ? users
    : users.filter((u) => !isSuperAdminUser(u));
  const superAdminUsers = actorIsSuperAdmin
    ? []
    : users.filter((u) => isSuperAdminUser(u));
  const superAdminIds = new Set<string>(['admin-1', ...superAdminUsers.map((u) => u.id)]);
  const superAdminNamesLower = new Set<string>(
    superAdminUsers.map((u) => u.name.trim().toLowerCase())
  );

  const dashboardTeamUsers = getScopedUsersForActor(currentUser, scopedAllUsers, 'viewTeamDashboard');
  const analyticsTeamUsers = isAdmin
    ? scopedAllUsers
    : getScopedUsersForActor(currentUser, scopedAllUsers, 'viewAnalyticsLeaderboard');
  const callTeamUsers = getScopedUsersForActor(currentUser, scopedAllUsers, 'viewTeamCalls');
  const leadTeamUsers = getScopedUsersForActor(currentUser, scopedAllUsers, 'manageTeamLeads');

  // Scope leads & calls per user role and granted Manager permissions
  const visibleLeads = getVisibleLeadsForActor(currentUser, scopedAllUsers, leads, siteVisits);

  const nonSuperCalls = actorIsSuperAdmin
    ? calls
    : calls.filter(
        (c) =>
          !superAdminIds.has(c.agentId) &&
          !superAdminNamesLower.has((c.agentName || '').trim().toLowerCase())
      );

  const visibleCalls = isAdmin
    ? nonSuperCalls
    : nonSuperCalls.filter((c) => matchesScopedUser(callTeamUsers, c.agentId, c.agentName));

  const visibleAttendance = actorIsSuperAdmin
    ? attendanceRecords
    : attendanceRecords.filter(
        (a) =>
          !superAdminIds.has(a.userId) &&
          !superAdminNamesLower.has((a.userName || '').trim().toLowerCase())
      );

  const dashboardLeads = isAdmin
    ? leads
    : canViewTeamDashboard
      ? leads.filter(
        (l) =>
          matchesScopedUser(dashboardTeamUsers, null, l.assignedAgent) ||
          siteVisits.some(
            (v) =>
              v.leadId === l.id &&
              v.status !== 'cancelled' &&
              matchesScopedUser(dashboardTeamUsers, v.assignedToId, v.assignedToName)
          )
      )
      : visibleLeads;

  const dashboardCalls = isAdmin
    ? calls
    : canViewTeamDashboard
      ? calls.filter((c) => matchesScopedUser(dashboardTeamUsers, c.agentId, c.agentName))
      : visibleCalls;

  const analyticsLeads = isAdmin
    ? leads
    : leads.filter((l) => matchesScopedUser(analyticsTeamUsers, null, l.assignedAgent));

  const analyticsCalls = isAdmin
    ? calls
    : calls.filter((c) => matchesScopedUser(analyticsTeamUsers, c.agentId, c.agentName));

  const scopedInvoiceRequests = isAdmin
    ? invoiceRequests
    : canManageInvoices
      ? invoiceRequests.filter((inv) =>
        matchesScopedUser(
          getScopedUsersForActor(currentUser, users),
          inv.requestedById,
          inv.requestedByName
        )
      )
      : invoiceRequests.filter(
        (inv) =>
          inv.requestedById === currentUser.id ||
          inv.requestedByName.trim().toLowerCase() === currentUser.name.trim().toLowerCase()
      );

  const neverAttendedCalls = visibleCalls.filter((c) => c.callType === 'missed' && !c.isAttended);
  const overdueFollowUpsCount = computeFollowUpItems(visibleLeads, visibleCalls).filter(
    (f) => f.status === 'overdue'
  ).length;

  const handleOpenEditCall = (call: CallLog) => {
    setPostCallPrefill(
      buildPostCallPrefill(call.callerNumber, {
        id: call.id,
        isEdit: true,
        callerName: call.callerName,
        callerNumber: call.callerNumber,
        callType: call.callType === 'incoming' ? 'incoming' : 'outgoing',
        durationSeconds: call.durationSeconds,
        ringDurationSeconds: call.ringDurationSeconds,
        timestamp: call.timestamp,
        hasRecording: Boolean(call.recordingUrl && !call.recordingUrl.startsWith('blob:')),
        recordingUrl:
          call.recordingUrl && !call.recordingUrl.startsWith('blob:')
            ? call.recordingUrl
            : undefined,
        disposition: call.disposition,
        trustScore: call.trustScore,
        note: call.note,
        nextFollowUpDate: call.nextFollowUpDate,
        nextFollowUpTime: call.nextFollowUpTime,
        leadSource: (call.tags?.[0] as Lead['source'] | undefined),
      })
    );
    setIsPostCallModalOpen(true);
  };

  const resolveLeadOwnerForCall = (
    explicitAgentName?: string | null,
    phoneNumber?: string
  ): string => {
    const pickAssignable = (name?: string | null): string | null => {
      const clean = String(name || '').trim();
      if (!clean) return null;
      const matched = users.find((u) => u.name.trim().toLowerCase() === clean.toLowerCase());
      if (matched) {
        return isLeadAssignableUser(matched) ? matched.name : null;
      }
      return clean;
    };

    const direct = pickAssignable(explicitAgentName);
    if (direct) return direct;

    const cleanPhone10 = String(phoneNumber || '').replace(/\D/g, '').slice(-10);
    if (cleanPhone10.length >= 7) {
      const matchingStaffCall = calls.find(
        (c) =>
          c.callerNumber.replace(/\D/g, '').slice(-10) === cleanPhone10 &&
          Boolean(pickAssignable(c.agentName))
      );
      const fromHistory = pickAssignable(matchingStaffCall?.agentName);
      if (fromHistory) return fromHistory;
    }

    if (isLeadAssignableUser(currentUser)) return currentUser.name;
    return users.find((u) => isLeadAssignableUser(u))?.name || currentUser.name;
  };

  const handleSavePostCall = (callData: PostCallSaveData) => {
    const nowIso = new Date().toISOString();
    const targetId = callData.id || postCallPrefill?.id || `call-${Date.now()}`;
    const existingCall = calls.find((c) => c.id === targetId);

    // Match lead first so leadId & customer profile stay linked immediately
    const cleanTargetPhone = callData.callerNumber.replace(/\D/g, '').slice(-10);
    const matchedIdx = leads.findIndex((l) => {
      const cleanLeadPhone = l.phone.replace(/\D/g, '').slice(-10);
      return (
        (cleanTargetPhone && cleanLeadPhone === cleanTargetPhone) ||
        (callData.callerName && l.name.toLowerCase() === callData.callerName.toLowerCase())
      );
    });
    const matchedLead = matchedIdx !== -1 ? leads[matchedIdx] : undefined;

    const newCall: CallLog = {
      id: targetId,
      leadId: existingCall?.leadId || matchedLead?.id,
      callerNumber: callData.callerNumber,
      callerName: callData.callerName || existingCall?.callerName || matchedLead?.name,
      calleeNumber: existingCall?.calleeNumber || callData.calleeNumber,
      calleeName: existingCall?.calleeName || callData.calleeName,
      callType: callData.callType,
      durationSeconds: callData.durationSeconds,
      ringDurationSeconds:
        callData.ringDurationSeconds ??
        existingCall?.ringDurationSeconds ??
        postCallPrefill?.ringDurationSeconds,
      note: callData.note,
      tags: callData.tags.length ? callData.tags : existingCall?.tags ?? [],
      disposition: callData.disposition ?? existingCall?.disposition,
      nextFollowUpDate: callData.nextFollowUpDate ?? existingCall?.nextFollowUpDate,
      nextFollowUpTime: callData.nextFollowUpTime ?? existingCall?.nextFollowUpTime,
      timestamp: callData.timestamp || existingCall?.timestamp || nowIso,
      isAttended: true,
      agentId: existingCall?.agentId || currentUser.id,
      agentName: existingCall?.agentName || currentUser.name,
      simSlot: existingCall?.simSlot ?? 1,
      recordingUrl:
        callData.recordingUrl && !callData.recordingUrl.startsWith('blob:')
          ? callData.recordingUrl
          : existingCall?.recordingUrl && !existingCall.recordingUrl.startsWith('blob:')
            ? existingCall.recordingUrl
            : undefined,
      hasRecording: Boolean(
        (callData.recordingUrl && !callData.recordingUrl.startsWith('blob:')) ||
        (existingCall?.recordingUrl && !existingCall.recordingUrl.startsWith('blob:'))
      ),
      trustScore:
        callData.trustScore !== undefined && callData.trustScore !== null
          ? callData.trustScore
          : existingCall?.trustScore,
    };

    const updatedCallList = [newCall, ...calls.filter((c) => c.id !== newCall.id)];
    persistCalls(updatedCallList);

    if (!isOnline) {
      const nextQueue = [newCall, ...pendingSyncQueue.filter((q) => q.id !== newCall.id)];
      setPendingSyncQueue(nextQueue);
      try {
        localStorage.setItem(SYNC_QUEUE_STORAGE_KEY, JSON.stringify(nextQueue));
      } catch {
        // ignore
      }
    } else {
      flushSyncQueue([newCall], currentUser);
    }

    const trueTotalCalls = Math.max(
      1,
      getCustomerCalls(updatedCallList, callData.callerNumber).length
    );

    let savedLeadForVisit: Lead | null = null;
    if (matchedIdx !== -1) {
      let updatedLeadRecord: Lead | null = null;
      const updatedLeads = leads.map((l, idx) => {
        if (idx !== matchedIdx) return l;
        const preserveFollowUpStage =
          (callData.disposition === 'rnr' || callData.disposition === 'busy') &&
          Boolean(callData.nextFollowUpDate) &&
          (l.disposition === 'follow_up' ||
            l.disposition === 'site_visit_scheduled' ||
            l.disposition === 'interested_hot');
        const nextFollowUp = callData.clearFollowUpOnPool
          ? undefined
          : callData.nextFollowUpDate
            ? {
              date: callData.nextFollowUpDate,
              time: callData.nextFollowUpTime || '11:00 AM',
              note: callData.note || l.nextFollowUp?.note || 'Follow-up call',
            }
            : l.nextFollowUp;
        updatedLeadRecord = {
          ...l,
          name: callData.callerName || l.name,
          email: callData.email ?? l.email,
          source: callData.leadSource ?? l.source,
          propertyInterest: callData.propertyInterest ?? l.propertyInterest,
          budget: callData.budget ?? l.budget,
          disposition: preserveFollowUpStage
            ? l.disposition
            : callData.disposition ?? l.disposition,
          trustScore:
            callData.trustScore !== undefined && callData.trustScore !== null
              ? callData.trustScore
              : l.trustScore,
          lastCallTimestamp: newCall.timestamp,
          hasRecording: l.hasRecording || newCall.hasRecording,
          totalCallsCount: Math.max(l.totalCallsCount ?? 0, trueTotalCalls),
          nextFollowUp,
        };
        return updatedLeadRecord;
      });
      persistLeads(updatedLeads);
      if (updatedLeadRecord) {
        savedLeadForVisit = updatedLeadRecord;
        // Explicitly allow clearing next_follow_up in Postgres when moving to RNR pool
        apiSyncJson('/api/leads', 'POST', updatedLeadRecord);
        if (callData.clearFollowUpOnPool) {
          apiSyncJson('/api/leads', 'PATCH', {
            id: (updatedLeadRecord as Lead).id,
            disposition: (updatedLeadRecord as Lead).disposition,
            nextFollowUp: null,
          });
        }
      }
    } else if (callData.disposition || callData.callerName || callData.leadSource) {
      const createdLead: Lead = {
        id: `lead-${Date.now()}`,
        name: callData.callerName || `Caller (${callData.callerNumber.slice(-4)})`,
        phone: callData.callerNumber,
        email: callData.email,
        propertyInterest: callData.propertyInterest ?? '',
        budget: callData.budget ?? '',
        disposition: callData.disposition,
        trustScore: callData.trustScore ?? undefined,
        source: callData.leadSource || 'Direct Call',
        assignedAgent: resolveLeadOwnerForCall(existingCall?.agentName, callData.callerNumber),
        tags: callData.tags.length ? callData.tags : ['New Leads'],
        createdAt: nowIso,
        lastCallTimestamp: newCall.timestamp,
        hasRecording: newCall.hasRecording,
        totalCallsCount: 1,
        nextFollowUp: callData.nextFollowUpDate
          ? {
            date: callData.nextFollowUpDate,
            time: callData.nextFollowUpTime || '11:00 AM',
            note: callData.note || 'Follow-up call',
          }
          : undefined,
      };
      savedLeadForVisit = createdLead;
      persistLeads([createdLead, ...leads]);
      apiSyncJson('/api/leads', 'POST', createdLead);
    }

    if (
      callData.disposition === 'site_visit_scheduled' &&
      callData.visitAssignedToId &&
      savedLeadForVisit
    ) {
      void handleAssignSiteVisit({
        leadId: savedLeadForVisit.id,
        customerName: savedLeadForVisit.name,
        customerPhone: savedLeadForVisit.phone,
        propertyInterest: savedLeadForVisit.propertyInterest || undefined,
        visitDate: callData.nextFollowUpDate || toIstIsoDate(),
        visitTime: callData.nextFollowUpTime || '11:00',
        locationAddress: callData.visitLocationAddress || undefined,
        locationUrl: callData.visitLocationUrl || undefined,
        locationNotes: callData.visitLocationNotes || callData.note || undefined,
        assignedToId: callData.visitAssignedToId,
        assignedToName: callData.visitAssignedToName || currentUser.name,
      });
    }

    showToast(
      isOnline
        ? `Call & lead details for ${callData.callerName || callData.callerNumber} saved.`
        : `Saved offline — will sync when online.`
    );
  };

  const handleMarkAsAttended = (callId: string) => {
    persistCalls(calls.map((c) => (c.id === callId ? { ...c, isAttended: true } : c)));
    apiSyncJson('/api/calls', 'PATCH', { id: callId, isAttended: true });
    showToast('Missed call marked as attended.');
  };

  const handleCreateLeadFromCall = (call: CallLog) => {
    const newLead: Lead = {
      id: `lead-${Date.now()}`,
      name: call.callerName || `Caller (${call.callerNumber.slice(-4)})`,
      phone: call.callerNumber,
      propertyInterest: `${BRAND.crmLabel} - Enquiry`,
      budget: '₹75L - ₹1 Cr',
      status: 'new' as LeadStatus,
      source: 'Direct Missed Call' as const,
      assignedAgent: resolveLeadOwnerForCall(call.agentName, call.callerNumber),
      tags: ['New Leads', ...call.tags],
      createdAt: new Date().toISOString(),
      lastCallTimestamp: call.timestamp,
    };
    persistLeads([newLead, ...leads]);
    apiSyncJson('/api/leads', 'POST', newLead);
    handleMarkAsAttended(call.id);
    navigateTab('leads');
    showToast(`Lead created for ${call.callerNumber}.`);
  };

  const handleAddLead = (leadData: Partial<Lead>) => {
    const fallbackOwner =
      users.find((u) => isLeadAssignableUser(u))?.name || currentUser.name;
    const newLead: Lead = {
      id: `lead-${Date.now()}`,
      name: leadData.name || 'Enquirer',
      phone: leadData.phone || '',
      email: leadData.email || undefined,
      propertyInterest: leadData.propertyInterest ?? '',
      budget: leadData.budget ?? '',
      status: leadData.status || 'new',
      source: (leadData.source || 'Website') as Lead['source'],
      assignedAgent: leadData.assignedAgent?.trim() || fallbackOwner,
      tags: leadData.tags || ['New Leads'],
      createdAt: new Date().toISOString(),
    };
    persistLeads([newLead, ...leads]);
    apiSyncJson('/api/leads', 'POST', newLead);
    showToast(`Lead "${newLead.name}" added & saved.`);
  };

  const handleFetchGoogleSheet = async (
    url: string
  ): Promise<{ ok: boolean; csvText?: string; error?: string }> => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      return { ok: false, error: 'Internet connection required to fetch a Google Sheet.' };
    }
    try {
      const res = await fetch('/api/leads/fetch-sheet', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(authTokenRef.current ? { Authorization: `Bearer ${authTokenRef.current}` } : {}),
        },
        body: JSON.stringify({ url }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) {
        return { ok: false, error: json?.error || 'Could not load Google Sheet.' };
      }
      return { ok: true, csvText: String(json.csvText || '') };
    } catch {
      return { ok: false, error: 'Network error while fetching Google Sheet.' };
    }
  };

  const handleBulkImportLeads = async (
    batch: BulkUploadLeadPayload[],
    defaultSource: string
  ): Promise<BulkImportSummary> => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      return {
        ok: false,
        insertedCount: 0,
        duplicateCount: 0,
        invalidCount: 0,
        error: 'Internet connection required for bulk upload.',
      };
    }
    try {
      lastLocalMutationAtRef.current = Date.now();
      const res = await fetch('/api/leads/bulk', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(authTokenRef.current ? { Authorization: `Bearer ${authTokenRef.current}` } : {}),
        },
        body: JSON.stringify({ leads: batch, defaultSource }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) {
        return {
          ok: false,
          insertedCount: 0,
          duplicateCount: 0,
          invalidCount: 0,
          error: json?.error || 'Bulk lead upload failed.',
        };
      }
      const inserted = Array.isArray(json.inserted) ? (json.inserted as Lead[]) : [];
      if (inserted.length > 0) {
        persistLeads([...inserted, ...leads]);
      }
      const insertedCount = Number(json.insertedCount ?? inserted.length);
      const duplicateCount = Number(json.duplicateCount ?? 0);
      const invalidCount = Number(json.invalidCount ?? 0);
      showToast(
        duplicateCount > 0
          ? `Added ${insertedCount} new leads (${duplicateCount} duplicates skipped).`
          : `Added ${insertedCount} new leads to Fresh.`
      );
      return { ok: true, insertedCount, duplicateCount, invalidCount };
    } catch {
      return {
        ok: false,
        insertedCount: 0,
        duplicateCount: 0,
        invalidCount: 0,
        error: 'Network error during bulk lead upload.',
      };
    }
  };

  const handleDispositionChange = (leadId: string, d: RunoDisposition) => {
    const targetLead = leads.find((l) => l.id === leadId);
    const shouldAutoVerifyTrust =
      d === 'closed_won' && (!targetLead?.trustScore || targetLead.trustScore === 0);
    const nextTrustScore = shouldAutoVerifyTrust ? 100 : targetLead?.trustScore;
    persistLeads(
      leads.map((l) =>
        l.id === leadId
          ? {
            ...l,
            disposition: d,
            trustScore: shouldAutoVerifyTrust ? 100 : l.trustScore,
          }
          : l
      )
    );
    apiSyncJson('/api/leads', 'PATCH', {
      id: leadId,
      disposition: d,
      ...(shouldAutoVerifyTrust ? { trustScore: nextTrustScore } : {}),
    });
    showToast(
      shouldAutoVerifyTrust
        ? 'Marked Deal Paid / Closed (100% Verified).'
        : 'Disposition updated & synced.'
    );
  };

  const persistInvoiceRequests = (next: InvoiceRequest[]) => {
    setInvoiceRequests(next);
    try {
      localStorage.setItem(INVOICE_REQUESTS_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore
    }
  };

  const handleRequestInvoice = async (payload: {
    leadId: string;
    customerName: string;
    customerPhone: string;
    customerEmail?: string;
    amountLabel: string;
    paymentRef?: string;
    paymentScreenshotUrl?: string;
    paymentScreenshotName?: string;
    notes?: string;
  }) => {
    const activeUser = currentUserRef.current;
    if (!activeUser) return;
    const matchedLead = leads.find((l) => l.id === payload.leadId);
    const resolvedRef = payload.paymentRef ?? matchedLead?.paymentRef;
    const resolvedShotUrl = payload.paymentScreenshotUrl ?? matchedLead?.paymentScreenshotUrl;
    const resolvedShotName = payload.paymentScreenshotName ?? matchedLead?.paymentScreenshotName;

    const nowIso = new Date().toISOString();
    const newReq: InvoiceRequest = {
      id: `inv-${Date.now()}`,
      leadId: payload.leadId,
      customerName: payload.customerName,
      customerPhone: payload.customerPhone,
      customerEmail: payload.customerEmail,
      amountLabel: payload.amountLabel || 'Booking / Payment',
      paymentRef: resolvedRef,
      paymentScreenshotUrl: resolvedShotUrl,
      paymentScreenshotName: resolvedShotName,
      notes: payload.notes,
      requestedById: activeUser.id,
      requestedByName: activeUser.name,
      status: 'pending',
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    const nextList = [newReq, ...invoiceRequests.filter((r) => r.id !== newReq.id)];
    persistInvoiceRequests(nextList);
    showToast(`Invoice request for ${payload.customerName} sent to Accounts.`);

    try {
      if (typeof navigator !== 'undefined' && !navigator.onLine) return;
      const res = await fetch('/api/invoices', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(newReq),
      });
      const json = res.ok ? await res.json() : null;
      if (json?.success && json.data) {
        setInvoiceRequests((prev) => {
          const next = [json.data as InvoiceRequest, ...prev.filter((r) => r.id !== newReq.id)];
          try {
            localStorage.setItem(INVOICE_REQUESTS_STORAGE_KEY, JSON.stringify(next));
          } catch {
            // ignore
          }
          return next;
        });
      }
    } catch {
      // optimistic state kept
    }
  };

  const persistSiteVisits = (next: SiteVisit[]) => {
    setSiteVisits(next);
    try {
      localStorage.setItem(SITE_VISITS_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore
    }
  };

  const handleAssignSiteVisit = async (payload: SiteVisitAssignPayload) => {
    const activeUser = currentUserRef.current;
    if (!activeUser) return;
    lastLocalMutationAtRef.current = Date.now();
    const isReassign = Boolean(payload.existingVisitId);

    try {
      const endpoint = '/api/visits';
      const method = isReassign ? 'PATCH' : 'POST';
      const bodyPayload = isReassign
        ? {
          id: payload.existingVisitId,
          status: 'scheduled',
          visitDate: payload.visitDate,
          visitTime: payload.visitTime,
          locationAddress: payload.locationAddress,
          locationUrl: payload.locationUrl,
          locationNotes: payload.locationNotes,
          assignedToId: payload.assignedToId,
        }
        : {
          id: `visit-${Date.now()}`,
          leadId: payload.leadId,
          customerName: payload.customerName,
          customerPhone: payload.customerPhone,
          propertyInterest: payload.propertyInterest,
          visitDate: payload.visitDate,
          visitTime: payload.visitTime,
          locationAddress: payload.locationAddress,
          locationUrl: payload.locationUrl,
          locationNotes: payload.locationNotes,
          assignedToId: payload.assignedToId,
          assignedToName: payload.assignedToName,
        };

      const res = await fetch(endpoint, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(bodyPayload),
      });
      const json = res.ok ? await res.json().catch(() => null) : null;
      if (!res.ok || !json?.success || !json.data) {
        showToast(json?.error || 'Failed to assign site visit.');
        return;
      }

      const savedVisit = json.data as SiteVisit;
      persistSiteVisits([savedVisit, ...siteVisits.filter((v) => v.id !== savedVisit.id)]);

      if (json.lead) {
        const syncedLead = json.lead as Lead;
        persistLeads(leads.map((l) => (l.id === syncedLead.id ? syncedLead : l)));
      } else {
        persistLeads(
          leads.map((l) =>
            l.id === payload.leadId
              ? {
                ...l,
                disposition: l.disposition === 'closed_won' ? l.disposition : 'site_visit_scheduled',
                propertyInterest: payload.propertyInterest || l.propertyInterest,
                nextFollowUp: {
                  date: payload.visitDate,
                  time: payload.visitTime,
                  note: payload.locationNotes || `Site Visit (${payload.assignedToName})`,
                },
              }
              : l
          )
        );
      }

      showToast(
        isReassign
          ? `Visit updated & assigned to ${savedVisit.assignedToName}.`
          : `Site Visit assigned to ${savedVisit.assignedToName}.`
      );
    } catch {
      showToast('Network error while assigning site visit.');
    }
  };

  const handleUpdateSiteVisit = async (payload: SiteVisitUpdatePayload) => {
    lastLocalMutationAtRef.current = Date.now();
    try {
      const res = await fetch('/api/visits', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: payload.visitId,
          status: payload.status,
          visitDate: payload.visitDate,
          visitTime: payload.visitTime,
          assignedToId: payload.assignedToId,
          locationAddress: payload.locationAddress,
          locationUrl: payload.locationUrl,
          locationNotes: payload.locationNotes,
          completionOutcome: payload.completionOutcome,
          feedbackNotes: payload.feedbackNotes,
          nextFollowUpDate: payload.nextFollowUpDate,
          nextFollowUpTime: payload.nextFollowUpTime,
        }),
      });
      const json = res.ok ? await res.json().catch(() => null) : null;
      if (!res.ok || !json?.success || !json.data) {
        showToast(json?.error || 'Failed to update site visit.');
        return;
      }
      const updatedVisit = json.data as SiteVisit;
      persistSiteVisits([updatedVisit, ...siteVisits.filter((v) => v.id !== updatedVisit.id)]);
      if (json.lead) {
        const syncedLead = json.lead as Lead;
        persistLeads(leads.map((l) => (l.id === syncedLead.id ? syncedLead : l)));
      }
      showToast(
        updatedVisit.status === 'completed'
          ? 'Visit completion feedback saved & Admin notified.'
          : updatedVisit.status === 'no_show'
            ? 'Marked visit as No-Show & notified team.'
            : `Site Visit rescheduled to ${updatedVisit.visitDate}.`
      );
    } catch {
      showToast('Network error while updating site visit.');
    }
  };

  const handleSavePaymentProof = async (
    leadId: string,
    paymentRef?: string,
    file?: File
  ): Promise<{ paymentScreenshotUrl?: string; paymentScreenshotName?: string } | null> => {
    lastLocalMutationAtRef.current = Date.now();
    const cleanRef = paymentRef !== undefined ? paymentRef.trim() : undefined;
    if (cleanRef !== undefined) {
      setLeads((prev) => {
        const next = prev.map((l) =>
          l.id === leadId ? { ...l, paymentRef: cleanRef || undefined } : l
        );
        try {
          localStorage.setItem(LEADS_STORAGE_KEY, JSON.stringify(next));
        } catch {
          // ignore
        }
        return next;
      });
    }

    const formData = new FormData();
    formData.append('leadId', leadId);
    if (cleanRef !== undefined) formData.append('paymentRef', cleanRef);
    if (file) formData.append('file', file);

    try {
      const res = await fetch('/api/leads/payment-proof', {
        method: 'POST',
        body: formData,
      });
      const rawText = await res.text();
      let json: {
        success?: boolean;
        error?: string;
        data?: Lead | null;
        paymentScreenshotUrl?: string;
        paymentScreenshotName?: string;
      } | null = null;
      if (rawText) {
        try {
          json = JSON.parse(rawText);
        } catch {
          json = null;
        }
      }
      if (!res.ok || !json?.success) {
        const msg =
          res.status === 413
            ? 'Screenshot file is too large.'
            : json?.error || 'Failed to save payment proof.';
        showToast(msg);
        return null;
      }

      const updatedLead = json.data as Lead | null;
      if (updatedLead) {
        setLeads((prev) => {
          const next = prev.map((l) => (l.id === leadId ? updatedLead : l));
          try {
            localStorage.setItem(LEADS_STORAGE_KEY, JSON.stringify(next));
          } catch {
            // ignore
          }
          return next;
        });
      } else if (json.paymentScreenshotUrl) {
        const shotUrl = json.paymentScreenshotUrl;
        const shotName = json.paymentScreenshotName;
        setLeads((prev) => {
          const next = prev.map((l) =>
            l.id === leadId
              ? {
                ...l,
                paymentRef: cleanRef ?? l.paymentRef,
                paymentScreenshotUrl: shotUrl,
                paymentScreenshotName: shotName,
              }
              : l
          );
          try {
            localStorage.setItem(LEADS_STORAGE_KEY, JSON.stringify(next));
          } catch {
            // ignore
          }
          return next;
        });
      }

      if (cleanRef !== undefined || json.paymentScreenshotUrl) {
        const shotUrl = json.paymentScreenshotUrl;
        const shotName = json.paymentScreenshotName;
        setInvoiceRequests((prev) => {
          const next = prev.map((r) =>
            r.leadId === leadId
              ? {
                ...r,
                paymentRef: cleanRef ?? r.paymentRef,
                paymentScreenshotUrl: shotUrl ?? r.paymentScreenshotUrl,
                paymentScreenshotName: shotName ?? r.paymentScreenshotName,
              }
              : r
          );
          try {
            localStorage.setItem(INVOICE_REQUESTS_STORAGE_KEY, JSON.stringify(next));
          } catch {
            // ignore
          }
          return next;
        });
      }

      showToast(
        file ? 'Payment screenshot & ref saved.' : 'Payment reference number saved.'
      );
      return {
        paymentScreenshotUrl: json.paymentScreenshotUrl,
        paymentScreenshotName: json.paymentScreenshotName,
      };
    } catch {
      showToast('Network error saving payment proof.');
      return null;
    }
  };

  const handleUploadInvoice = async (requestId: string, file: File, markSent = false) => {
    const activeUser = currentUserRef.current;
    if (!activeUser) return;
    lastLocalMutationAtRef.current = Date.now();
    const formData = new FormData();
    formData.append('file', file);
    formData.append('requestId', requestId);
    formData.append('uploadedBy', activeUser.name);
    formData.append('markSent', markSent ? 'true' : 'false');

    try {
      const res = await fetch('/api/invoices/upload', {
        method: 'POST',
        body: formData,
      });
      const rawText = await res.text();
      let json: {
        success?: boolean;
        error?: string;
        data?: InvoiceRequest | null;
        invoiceUrl?: string;
        invoiceFileName?: string;
      } | null = null;
      if (rawText) {
        try {
          json = JSON.parse(rawText);
        } catch {
          json = null;
        }
      }
      if (!res.ok || !json?.success) {
        showToast(
          res.status === 413
            ? 'Invoice file is too large.'
            : json?.error || 'Failed to upload invoice.'
        );
        return;
      }
      const updated = json.data as InvoiceRequest | null;
      setInvoiceRequests((prev) => {
        const next = prev.map((r) =>
          r.id === requestId
            ? updated ?? {
              ...r,
              status: markSent ? ('sent' as const) : ('uploaded' as const),
              invoiceUrl: json?.invoiceUrl,
              invoiceFileName: json?.invoiceFileName,
              uploadedBy: activeUser.name,
              updatedAt: new Date().toISOString(),
            }
            : r
        );
        try {
          localStorage.setItem(INVOICE_REQUESTS_STORAGE_KEY, JSON.stringify(next));
        } catch {
          // ignore
        }
        return next;
      });
      showToast(
        markSent
          ? 'Invoice uploaded & marked as Sent to customer.'
          : 'Invoice uploaded! Ready to send to customer.'
      );
    } catch {
      showToast('Network error uploading invoice.');
    }
  };

  const handleMarkInvoiceSent = async (requestId: string) => {
    const activeUser = currentUserRef.current;
    lastLocalMutationAtRef.current = Date.now();
    const nowIso = new Date().toISOString();
    const sentBy = activeUser?.name || 'Admin / Accounts';
    setInvoiceRequests((prev) => {
      const next = prev.map((r) =>
        r.id === requestId
          ? { ...r, status: 'sent' as const, sentBy, sentAt: nowIso, updatedAt: nowIso }
          : r
      );
      try {
        localStorage.setItem(INVOICE_REQUESTS_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
    showToast('Reported: Invoice Sent to customer.');
    try {
      if (typeof navigator !== 'undefined' && !navigator.onLine) return;
      const res = await fetch('/api/invoices', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: requestId, status: 'sent', sentBy, sentAt: nowIso }),
      });
      const json = res.ok ? await res.json() : null;
      if (json?.success && json.data) {
        setInvoiceRequests((prev) => {
          const next = prev.map((r) =>
            r.id === requestId ? (json.data as InvoiceRequest) : r
          );
          try {
            localStorage.setItem(INVOICE_REQUESTS_STORAGE_KEY, JSON.stringify(next));
          } catch {
            // ignore
          }
          return next;
        });
      }
    } catch {
      // optimistic state kept
    }
  };

  const handleSetInvoiceArchived = async (requestId: string, archived: boolean) => {
    const activeUser = currentUserRef.current;
    lastLocalMutationAtRef.current = Date.now();
    const nowIso = new Date().toISOString();
    const archivedBy = activeUser?.name || 'Admin / Accounts';
    setInvoiceRequests((prev) => {
      const next = prev.map((r) =>
        r.id === requestId
          ? {
              ...r,
              archivedAt: archived ? nowIso : undefined,
              archivedBy: archived ? archivedBy : undefined,
              updatedAt: nowIso,
            }
          : r
      );
      try {
        localStorage.setItem(INVOICE_REQUESTS_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
    showToast(archived ? 'Cleared from Home Requests (moved to History).' : 'Restored to Home Requests.');
    try {
      if (typeof navigator !== 'undefined' && !navigator.onLine) return;
      const res = await fetch('/api/invoices', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: requestId, archived, archivedBy }),
      });
      const json = res.ok ? await res.json() : null;
      if (json?.success && json.data) {
        setInvoiceRequests((prev) => {
          const next = prev.map((r) =>
            r.id === requestId ? (json.data as InvoiceRequest) : r
          );
          try {
            localStorage.setItem(INVOICE_REQUESTS_STORAGE_KEY, JSON.stringify(next));
          } catch {
            // ignore
          }
          return next;
        });
      }
    } catch {
      // optimistic state kept
    }
  };

  const handleArchiveAllSentInvoices = async () => {
    const activeUser = currentUserRef.current;
    lastLocalMutationAtRef.current = Date.now();
    const nowIso = new Date().toISOString();
    const archivedBy = activeUser?.name || 'Admin / Accounts';
    setInvoiceRequests((prev) => {
      const next = prev.map((r) =>
        r.status === 'sent' && !r.archivedAt
          ? { ...r, archivedAt: nowIso, archivedBy, updatedAt: nowIso }
          : r
      );
      try {
        localStorage.setItem(INVOICE_REQUESTS_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
    showToast('Cleared all Sent requests to History.');
    try {
      if (typeof navigator !== 'undefined' && !navigator.onLine) return;
      const res = await fetch('/api/invoices', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'archive_sent' }),
      });
      const json = res.ok ? await res.json() : null;
      if (json?.success && Array.isArray(json.data)) {
        const updatedById = new Map<string, InvoiceRequest>(
          (json.data as InvoiceRequest[]).map((r) => [r.id, r])
        );
        setInvoiceRequests((prev) => {
          const next = prev.map((r) => updatedById.get(r.id) ?? r);
          try {
            localStorage.setItem(INVOICE_REQUESTS_STORAGE_KEY, JSON.stringify(next));
          } catch {
            // ignore
          }
          return next;
        });
      }
    } catch {
      // optimistic state kept
    }
  };

  const handleDeleteInvoiceRequest = async (requestId: string) => {
    lastLocalMutationAtRef.current = Date.now();
    setInvoiceRequests((prev) => {
      const next = prev.filter((r) => r.id !== requestId);
      try {
        localStorage.setItem(INVOICE_REQUESTS_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
    showToast('Invoice request permanently deleted.');
    try {
      if (typeof navigator !== 'undefined' && !navigator.onLine) return;
      await fetch(`/api/invoices?id=${encodeURIComponent(requestId)}`, {
        method: 'DELETE',
      });
    } catch {
      // optimistic removal kept
    }
  };

  const handleTrustScoreChange = (leadId: string, trustScore: number) => {
    const safe = Math.max(0, Math.min(100, Math.round(trustScore)));
    const targetLead = leadsRef.current.find((l) => l.id === leadId);
    const targetPhone10 = normalizePhone10(targetLead?.phone || '');
    setLeads((prev) => {
      const next = prev.map((l) => (l.id === leadId ? { ...l, trustScore: safe } : l));
      try {
        localStorage.setItem(LEADS_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
    const latestMatchingCall = [...callsRef.current]
      .filter(
        (c) =>
          c.leadId === leadId ||
          (targetPhone10 && normalizePhone10(c.callerNumber) === targetPhone10)
      )
      .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())[0];
    if (latestMatchingCall) {
      setCalls((prev) => {
        const next = prev.map((c) =>
          c.id === latestMatchingCall.id ? { ...c, trustScore: safe } : c
        );
        try {
          localStorage.setItem(CALLS_STORAGE_KEY, JSON.stringify(next));
        } catch {
          // ignore
        }
        return next;
      });
    }
    apiSyncJson('/api/leads', 'PATCH', { id: leadId, trustScore: safe });
    showToast(`Trust Score (${safe}%) saved & synced.`);
  };

  const handleRescheduleFollowUp = (
    leadId: string,
    nextFollowUp: { date: string; time: string; note: string }
  ) => {
    setLeads((prev) => {
      const next = prev.map((l) => (l.id === leadId ? { ...l, nextFollowUp } : l));
      try {
        localStorage.setItem(LEADS_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
    apiSyncJson('/api/leads', 'PATCH', { id: leadId, nextFollowUp });
    showToast(`Follow-up rescheduled to ${nextFollowUp.date} at ${formatTimeDisplay(nextFollowUp.time)}.`);
  };

  const handleUpdateFollowUpStage = (
    leadId: string,
    disposition?: RunoDisposition,
    clearFollowUp = false,
    closingNote?: string
  ) => {
    const cleanClosingNote = (closingNote || '').trim();
    if (clearFollowUp && !disposition && currentUser?.role !== 'admin') {
      showToast('Select an outcome first before clearing this follow-up.');
      return;
    }
    const targetLead = leads.find((l) => l.id === leadId);
    const shouldAutoVerifyTrust =
      disposition === 'closed_won' && (!targetLead?.trustScore || targetLead.trustScore === 0);
    setLeads((prev) => {
      const next = prev.map((l) => {
        if (l.id !== leadId) return l;
        return {
          ...l,
          ...(disposition ? { disposition } : {}),
          ...(clearFollowUp ? { nextFollowUp: undefined } : {}),
          ...(shouldAutoVerifyTrust ? { trustScore: 100 } : {}),
        };
      });
      try {
        localStorage.setItem(LEADS_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
    if (cleanClosingNote && targetLead) {
      const leadPhone10 = normalizePhone10(targetLead.phone);
      const actorLabel = currentUser?.name || 'Agent';
      const auditNote = `${cleanClosingNote} (${actorLabel})`;
      setCalls((prev) => {
        let updatedLatest = false;
        return prev.map((c) => {
          if (updatedLatest) return c;
          const matchesLead =
            c.leadId === leadId || (leadPhone10.length === 10 && normalizePhone10(c.callerNumber) === leadPhone10);
          if (!matchesLead) return c;
          updatedLatest = true;
          return {
            ...c,
            ...(disposition ? { disposition } : {}),
            note: c.note?.trim() ? `${c.note.trim()} · ${auditNote}` : auditNote,
          };
        });
      });
    }
    apiSyncJson('/api/leads', 'PATCH', {
      id: leadId,
      ...(disposition ? { disposition } : {}),
      ...(clearFollowUp ? { nextFollowUp: null } : {}),
      ...(cleanClosingNote ? { closingNote: cleanClosingNote } : {}),
      ...(shouldAutoVerifyTrust ? { trustScore: 100 } : {}),
    });
    if (clearFollowUp && !disposition) {
      showToast('Follow-up reminder cleared by Admin.');
    } else if (disposition === 'closed_won') {
      showToast('Marked Paid / Closed (100% Verified) & cleared follow-up.');
    } else if (clearFollowUp) {
      showToast('Outcome saved & follow-up cleared.');
    } else {
      showToast('Follow-up stage updated & synced.');
    }
  };

  const handleStartSimCall = (target: { name?: string; phone: string }) => {
    const cleanTel = target.phone.replace(/[^\d+]/g, '');
    setAgentStatus('calling');
    sendPresenceHeartbeat('calling');
    activeDialRef.current = {
      name: target.name,
      phone: target.phone,
      startedAt: Date.now(),
      wentHidden: false,
    };

    const bridge = (window as unknown as {
      HoasAndroidBridge?: { isAndroidApp?: () => boolean; dialNumber?: (phone: string) => void };
    }).HoasAndroidBridge;
    const isAndroidApp = Boolean(bridge?.isAndroidApp?.());

    showToast(`Opening SIM dialer for ${target.name || target.phone}…`);
    if (isAndroidApp && bridge?.dialNumber && cleanTel) {
      bridge.dialNumber(cleanTel);
      return;
    }

    if (cleanTel) {
      window.location.href = `tel:${cleanTel}`;
    }

    // If running on desktop where no external dialer backgrounds the browser tab, open Post-Call modal
    setTimeout(() => {
      const dial = activeDialRef.current;
      if (dial && !dial.wentHidden && document.visibilityState === 'visible') {
        activeDialRef.current = null;
        setPostCallPrefill(
          buildPostCallPrefill(target.phone, {
            callerName: target.name,
            callerNumber: target.phone,
            callType: 'outgoing',
            durationSeconds: 0,
          })
        );
        setIsPostCallModalOpen(true);
      }
    }, 1200);
  };

  const getTodayDateStr = () => toIstIsoDate(new Date());

  const handleCheckIn = () => {
    const now = new Date();
    const { iso: todayStr, hours, minutes: istMin } = getIstNowParts(now);
    if (attendanceRecords.some((r) => r.userId === currentUser.id && r.date === todayStr)) return;
    // Shift starts at 9:30 AM IST -> > 9:30 AM IST is Late
    const isLate = hours * 60 + istMin > 9 * 60 + 30;
    const rec: AttendanceRecord = {
      id: `att-${Date.now()}`,
      userId: currentUser.id,
      userName: currentUser.name,
      date: todayStr,
      checkInTime: now.toISOString(),
      isLate,
      breaks: [],
    };
    persistAttendance([rec, ...attendanceRecords]);
    apiSyncJson('/api/attendance', 'POST', rec);
    setAgentStatus('online');
    showToast(isLate ? 'Checked in (Marked Late after 9:30 AM).' : 'Checked in On Time!');
  };

  const handleStartBreak = (type: BreakType, label: string) => {
    const todayStr = getTodayDateStr();
    const nowIso = new Date().toISOString();
    let updatedRec: AttendanceRecord | null = null;
    const next = attendanceRecords.map((r) => {
      if (r.userId !== currentUser.id || r.date !== todayStr) return r;
      updatedRec = {
        ...r,
        breaks: [...r.breaks, { id: `brk-${Date.now()}`, type, label, startTime: nowIso }],
      };
      return updatedRec;
    });
    persistAttendance(next);
    if (updatedRec) apiSyncJson('/api/attendance', 'POST', updatedRec);
    setAgentStatus('idle');
    showToast(`${label} started.`);
  };

  const handleEndBreak = () => {
    const todayStr = getTodayDateStr();
    const nowIso = new Date().toISOString();
    let updatedRec: AttendanceRecord | null = null;
    const next = attendanceRecords.map((r) => {
      if (r.userId !== currentUser.id || r.date !== todayStr) return r;
      updatedRec = {
        ...r,
        breaks: r.breaks.map((b) => (!b.endTime ? { ...b, endTime: nowIso } : b)),
      };
      return updatedRec;
    });
    persistAttendance(next);
    if (updatedRec) apiSyncJson('/api/attendance', 'POST', updatedRec);
    setAgentStatus('online');
    showToast('Resumed work — status Online.');
  };

  const handleCheckOut = () => {
    const todayStr = getTodayDateStr();
    const nowIso = new Date().toISOString();
    let updatedRec: AttendanceRecord | null = null;
    const next = attendanceRecords.map((r) => {
      if (r.userId !== currentUser.id || r.date !== todayStr) return r;
      updatedRec = {
        ...r,
        checkOutTime: nowIso,
        autoCheckedOut: false,
        breaks: r.breaks.map((b) => (!b.endTime ? { ...b, endTime: nowIso } : b)),
      };
      return updatedRec;
    });
    persistAttendance(next);
    if (updatedRec) apiSyncJson('/api/attendance', 'POST', updatedRec);
    setAgentStatus('offline');
    showToast('Checked out. Shift completed!');
  };

  const handleEditAttendance = async (payload: AttendanceEditPayload): Promise<boolean> => {
    lastLocalMutationAtRef.current = Date.now();
    try {
      if (payload.status === 'absent') {
        if (!payload.existingId) {
          return true;
        }
        const res = await fetch(
          `/api/attendance?userId=${encodeURIComponent(payload.userId)}&date=${encodeURIComponent(payload.date)}`,
          { method: 'DELETE' }
        );
        const data = await res.json().catch(() => null);
        if (!res.ok || !data?.success) {
          showToast(data?.error || 'Could not clear attendance record.');
          return false;
        }
        persistAttendance(
          attendanceRecords.filter(
            (r) => !(r.userId === payload.userId && r.date === payload.date)
          )
        );
        showToast(`Marked ${payload.userName} Absent for ${payload.date}.`);
        return true;
      }

      const body = {
        id: payload.existingId || `att-${Date.now()}`,
        userId: payload.userId,
        userName: payload.userName,
        date: payload.date,
        checkInTime: payload.checkInTime,
        checkOutTime: payload.checkOutTime ?? null,
        isLate: Boolean(payload.isLate),
        autoCheckedOut: false,
        breaks: payload.breaks || [],
        adminEdit: true,
      };
      const res = await fetch('/api/attendance', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success || !data?.data) {
        showToast(data?.error || 'Failed to save attendance update.');
        return false;
      }
      const saved = data.data as AttendanceRecord;
      const filtered = attendanceRecords.filter(
        (r) => r.id !== saved.id && !(r.userId === saved.userId && r.date === saved.date)
      );
      persistAttendance([saved, ...filtered]);
      showToast(`Updated attendance for ${payload.userName}.`);
      return true;
    } catch {
      showToast('Network error saving attendance update.');
      return false;
    }
  };

  const handleDashboardNavigate = (tab: string, subFilter?: string) => {
    if (tab === 'leads' && subFilter) {
      setLeadBucket(subFilter as BucketKey);
    }
    if (tab === 'followups') {
      if (subFilter && subFilter.includes('|')) {
        const [date, leadId] = subFilter.split('|');
        setFollowUpFocus({
          date: date || undefined,
          leadId: leadId || undefined,
          nonce: Date.now(),
        });
      } else {
        setFollowUpFocus({
          date: subFilter || toIstIsoDate(),
          leadId: undefined,
          nonce: Date.now(),
        });
      }
    }
    if (tab === 'calls' && subFilter) {
      setCallLogFilter(subFilter as CallLogFilterKey);
    }
    navigateTab(tab as TabId);
  };

  const handleManualSync = () => {
    if (!isOnline) {
      showToast(`Offline — ${pendingSyncQueue.length} item(s) waiting to sync.`);
      return;
    }
    if (pendingSyncQueue.length > 0) {
      flushSyncQueue(pendingSyncQueue, currentUser);
    } else {
      refreshFromCloud(currentUser.id);
      showToast('Synced latest live CRM data.');
    }
  };

  const handleRefreshApp = async () => {
    if (!isOnline) {
      showToast('You are offline. Connect to internet to refresh.');
      return;
    }
    setIsRefreshingApp(true);
    try {
      const bridge = (window as unknown as {
        HoasAndroidBridge?: { syncCallsNow?: () => void };
      }).HoasAndroidBridge;
      bridge?.syncCallsNow?.();
      if ('caches' in window) {
        const keys = await caches.keys();
        await Promise.all(keys.map((k) => caches.delete(k)));
      }
      await refreshFromCloud(currentUser.id, true);
      showToast('Synced with latest live CRM!');
    } finally {
      setIsRefreshingApp(false);
    }
  };

  const handleUpdateProfile = async (updates: {
    phone?: string;
    email?: string;
    designation?: string;
    workSimSlot?: 0 | 1 | 2;
  }) => {
    const active = currentUserRef.current;
    if (!active) return;
    const updatedUser: CRMUser = {
      ...active,
      ...(updates.phone !== undefined ? { phone: updates.phone || undefined } : {}),
      ...(updates.email !== undefined ? { email: updates.email || undefined } : {}),
      ...(updates.designation !== undefined ? { designation: updates.designation || undefined } : {}),
      ...(updates.workSimSlot !== undefined ? { workSimSlot: updates.workSimSlot } : {}),
    };
    setCurrentUser(updatedUser);
    syncAndroidSession(updatedUser, authTokenRef.current);
    if (updates.workSimSlot !== undefined) {
      setSimBannerDismissed(false);
    }
    setUsers((prev) => {
      const next = prev.map((u) => (u.id === active.id ? updatedUser : u));
      try {
        localStorage.setItem(USERS_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
    showToast('Profile details saved & synced.');
    try {
      if (typeof navigator !== 'undefined' && !navigator.onLine) return;
      const payload: Record<string, unknown> = { id: active.id };
      if (updates.phone !== undefined) payload.phone = updates.phone;
      if (updates.email !== undefined) payload.email = updates.email;
      if (updates.designation !== undefined) payload.designation = updates.designation;
      if (updates.workSimSlot !== undefined) payload.workSimSlot = updates.workSimSlot;
      const res = await fetch('/api/users', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = res.ok ? await res.json() : null;
      if (json?.success && json.data) {
        const saved = json.data as CRMUser;
        setCurrentUser(saved);
        syncAndroidSession(saved, authTokenRef.current);
        setUsers((prev) => {
          const next = prev.map((u) => (u.id === active.id ? saved : u));
          try {
            localStorage.setItem(USERS_STORAGE_KEY, JSON.stringify(next));
          } catch {
            // ignore
          }
          return next;
        });
      }
    } catch {
      // optimistic state kept
    }
  };

  const handleUploadProfilePhoto = async (
    file: File
  ): Promise<{ ok: boolean; error?: string }> => {
    const active = currentUserRef.current;
    if (!active) return { ok: false, error: 'No active session found.' };
    const formData = new FormData();
    formData.append('userId', active.id);
    formData.append('file', file);
    try {
      const res = await fetch('/api/users/photo', {
        method: 'POST',
        body: formData,
      });
      const rawText = await res.text();
      let json: { success?: boolean; photoUrl?: string; data?: CRMUser | null; error?: string } | null = null;
      if (rawText) {
        try {
          json = JSON.parse(rawText);
        } catch {
          json = null;
        }
      }
      if (!res.ok || !json?.success) {
        const errMsg =
          res.status === 413
            ? 'Image file is too large (max 4MB). Try a smaller photo.'
            : json?.error || `Upload failed (${res.status || 'network error'}).`;
        showToast(errMsg);
        return { ok: false, error: errMsg };
      }
      const nextUser: CRMUser = (json.data as CRMUser | null) ?? {
        ...active,
        photoUrl: json.photoUrl,
      };
      setCurrentUser(nextUser);
      setUsers((prev) => {
        const nextUsers = prev.map((u) => (u.id === active.id ? nextUser : u));
        try {
          localStorage.setItem(USERS_STORAGE_KEY, JSON.stringify(nextUsers));
        } catch {
          // ignore
        }
        return nextUsers;
      });
      showToast('Profile photo updated.');
      return { ok: true };
    } catch {
      const errMsg = 'Failed to upload profile photo. Check your internet connection.';
      showToast(errMsg);
      return { ok: false, error: errMsg };
    }
  };

  return (
    <div className="min-h-screen w-full max-w-full overflow-x-hidden flex flex-col bg-slate-100 selection:bg-slate-900 selection:text-white">
      {/* Top Navbar */}
      <Navbar
        activeTab={activeTab}
        setActiveTab={navigateTab}
        onOpenPostCallModal={() => {
          setPostCallPrefill(undefined);
          setAgentStatus('calling');
          setIsPostCallModalOpen(true);
        }}
        missedCallsCount={neverAttendedCalls.length}
        overdueFollowUpsCount={overdueFollowUpsCount}
        currentUser={currentUser}
        agentStatus={isOnline ? agentStatus : 'offline'}
        onOpenProfile={() => setIsProfileOpen(true)}
        onOpenAiVoice={actorIsSuperAdmin ? () => setIsAiVoiceModalOpen(true) : undefined}
        onLogout={handleLogout}
        onRefreshApp={handleRefreshApp}
        isRefreshingApp={isRefreshingApp || isCloudSyncing}
      />

      {/* Offline / Pending Sync / Live Startup Sync Banner */}
      {(!isOnline || pendingSyncQueue.length > 0 || isCloudSyncing) && (
        <div
          className={`w-full px-4 py-1.5 text-center text-xs font-bold ${!isOnline
            ? 'bg-rose-600 text-white'
            : pendingSyncQueue.length > 0
              ? 'bg-amber-500 text-slate-950'
              : 'bg-blue-50 text-blue-800 border-b border-blue-200'
            }`}
        >
          {!isOnline
            ? `Offline Mode — ${pendingSyncQueue.length} pending change(s) saved locally`
            : pendingSyncQueue.length > 0
              ? `Syncing ${pendingSyncQueue.length} pending item(s)…`
              : 'Syncing live CRM data…'}
        </div>
      )}

      {/* Compact Web Push Opt-In Banner (browser / installed PWA) */}
      {showPushPromptBanner && (
        <div className="w-full bg-blue-50 border-b border-blue-200 px-3 sm:px-4 py-2 flex items-center justify-between gap-2 text-xs">
          <p className="text-blue-900 font-semibold truncate">
            Get lock-screen alerts on your phone for due follow-ups &amp; invoices.
          </p>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={async () => {
                if (!currentUser) return;
                const res = await subscribeToWebPush(currentUser);
                if (res.ok) {
                  setShowPushPromptBanner(false);
                  showToast('Phone notifications enabled!');
                } else {
                  setShowPushPromptBanner(false);
                  showToast(res.error || 'Enable notifications in Profile.');
                }
              }}
              className="px-2.5 py-1 rounded-lg bg-blue-600 text-white font-bold hover:bg-blue-700 transition cursor-pointer"
            >
              Enable Alerts
            </button>
            <button
              type="button"
              onClick={() => {
                pushPromptDismissedRef.current = true;
                setShowPushPromptBanner(false);
              }}
              className="px-2 py-1 rounded-lg text-blue-700 hover:bg-blue-100 font-semibold cursor-pointer"
            >
              Later
            </button>
          </div>
        </div>
      )}

      {/* Android Dual-SIM & Permission Privacy Guard Banner */}
      {(() => {
        if (simBannerDismissed || typeof window === 'undefined' || !currentUser) return null;
        const bridge = (window as unknown as {
          HoasAndroidBridge?: {
            getDeviceSimInfo?: () => string;
            openAppSettings?: () => void;
            openAllFilesSettings?: () => void;
            requestIgnoreBatteryOptimizations?: () => void;
          };
        }).HoasAndroidBridge;
        if (!bridge?.getDeviceSimInfo) return null;
        try {
          const parsed = JSON.parse(bridge.getDeviceSimInfo()) as {
            sims?: Array<{ slot: number }>;
            matchedSlot?: number | null;
            hasPhonePermission?: boolean;
            hasAudioPermission?: boolean;
            hasAllFilesAccess?: boolean;
            batteryUnrestricted?: boolean;
          };
          const simCount = Array.isArray(parsed.sims) ? parsed.sims.length : 0;
          const autoMatched = parsed.matchedSlot === 1 || parsed.matchedSlot === 2;
          const missingPhonePerm = parsed.hasPhonePermission === false;
          const missingAudioPerm = parsed.hasAudioPermission === false;
          const missingAllFiles = parsed.hasAllFilesAccess === false;
          const batteryRestricted = parsed.batteryUnrestricted === false;
          const needSlotConfirm =
            currentUser.workSimSlot !== 1 &&
            currentUser.workSimSlot !== 2 &&
            simCount > 1 &&
            !autoMatched;
          if (
            !missingPhonePerm &&
            !missingAudioPerm &&
            !missingAllFiles &&
            !batteryRestricted &&
            !needSlotConfirm
          )
            return null;
          return (
            <div className="w-full bg-amber-50 border-b border-amber-200 px-3 sm:px-4 py-2 flex items-center justify-between gap-2 text-xs">
              <p className="text-amber-950 font-semibold truncate">
                {missingPhonePerm
                  ? 'Allow Phone & Phone Numbers permission so Company SIM calls can sync privately.'
                  : missingAudioPerm
                    ? 'Allow Music & Audio permission in App Settings so call recordings can upload.'
                    : missingAllFiles
                      ? 'Enable All Files Access so Android 15 Vivo/OEM call recording folders can upload.'
                      : batteryRestricted
                        ? 'Allow Unrestricted Battery so calls & recordings sync 24/7 even when CRM is closed.'
                        : currentUser.phone
                          ? `Dual-SIM privacy pause: confirm if ${currentUser.phone} is SIM 1 or SIM 2 to sync calls.`
                          : 'Dual-SIM phone detected: select your Company SIM in Profile so personal calls are never synced.'}
              </p>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    if ((missingPhonePerm || missingAudioPerm) && bridge.openAppSettings) {
                      bridge.openAppSettings();
                    } else if (missingAllFiles && bridge.openAllFilesSettings) {
                      bridge.openAllFilesSettings();
                    } else if (batteryRestricted && bridge.requestIgnoreBatteryOptimizations) {
                      bridge.requestIgnoreBatteryOptimizations();
                    } else {
                      setIsProfileOpen(true);
                    }
                  }}
                  className="px-2.5 py-1 rounded-lg bg-amber-600 text-white font-bold hover:bg-amber-700 transition cursor-pointer"
                >
                  {missingPhonePerm || missingAudioPerm
                    ? 'Open Settings'
                    : missingAllFiles
                      ? 'Allow Files'
                      : batteryRestricted
                        ? 'Allow 24/7 Sync'
                        : 'Select SIM'}
                </button>
                <button
                  type="button"
                  onClick={() => setSimBannerDismissed(true)}
                  className="px-2 py-1 rounded-lg text-amber-800 hover:bg-amber-100 font-semibold cursor-pointer"
                >
                  Dismiss
                </button>
              </div>
            </div>
          );
        } catch {
          return null;
        }
      })()}

      {/* Field Duty "Allow all the time" Background Location Prompt */}
      {!fieldGpsBannerDismissed &&
        typeof window !== 'undefined' &&
        isAndroidCompanionWrapper() &&
        myTrackingState.shouldTrack &&
        currentUser?.locationStatus === 'foreground_only' && (
          <div className="w-full bg-amber-50 border-b border-amber-200 px-3 sm:px-4 py-2 flex items-center justify-between gap-2 text-xs">
            <p className="text-amber-950 font-semibold truncate">
              Field GPS is Screen-Only: set Location permission to &ldquo;Allow all the time&rdquo; so routes record with screen off.
            </p>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => {
                  const b = (
                    window as unknown as {
                      HoasAndroidBridge?: { openAppSettings?: () => void };
                    }
                  ).HoasAndroidBridge;
                  b?.openAppSettings?.();
                }}
                className="px-2.5 py-1 rounded-lg bg-amber-600 text-white font-bold hover:bg-amber-700 transition cursor-pointer"
              >
                Allow All Time
              </button>
              <button
                type="button"
                onClick={() => setFieldGpsBannerDismissed(true)}
                className="px-2 py-1 rounded-lg text-amber-800 hover:bg-amber-100 font-semibold cursor-pointer"
              >
                Later
              </button>
            </div>
          </div>
        )}

      {/* Attendance Option 1: 1-Tap Check-In Reminder Banner (9:00 AM – 6:00 PM IST, Staff & Managers) */}
      {(() => {
        if (attendanceBannerDismissed || !currentUser || currentUser.role === 'admin') {
          return null;
        }
        const istNow = getIstNowParts();
        const istMinutes = istNow.hours * 60 + istNow.minutes;
        if (istMinutes < 9 * 60 || istMinutes >= 18 * 60) return null;
        const normalizedSelfName = currentUser.name.trim().toLowerCase();
        const checkedInToday = attendanceRecords.some(
          (r) =>
            r.date === istNow.iso &&
            (r.userId === currentUser.id ||
              r.userName.trim().toLowerCase() === normalizedSelfName)
        );
        if (checkedInToday) return null;
        return (
          <div className="w-full bg-emerald-50 border-b border-emerald-200 px-3 sm:px-4 py-2 flex items-center justify-between gap-2 text-xs">
            <p className="text-emerald-950 font-semibold truncate">
              Shift started at 9:30 AM — tap to Check In for today&apos;s attendance.
            </p>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={handleCheckIn}
                className="px-3 py-1 rounded-lg bg-emerald-600 text-white font-bold hover:bg-emerald-700 transition cursor-pointer"
              >
                Check In Now
              </button>
              <button
                type="button"
                onClick={() => setAttendanceBannerDismissed(true)}
                className="px-2 py-1 rounded-lg text-emerald-800 hover:bg-emerald-100 font-semibold cursor-pointer"
              >
                Dismiss
              </button>
            </div>
          </div>
        );
      })()}

      {/* Floating Toast */}
      {toastMessage && (
        <div className="fixed bottom-24 md:bottom-6 left-1/2 -translate-x-1/2 z-[70] bg-slate-900 text-white px-4 py-2.5 rounded-2xl shadow-xl font-semibold text-xs border border-slate-700 max-w-[90vw] text-center">
          {toastMessage}
        </div>
      )}

      {/* Main Content */}
      <main className="flex-1 w-full flex flex-col items-center justify-start px-3 sm:px-4 py-4 sm:py-6 pb-24 md:pb-6 box-border">
        {activeTab === 'dashboard' && (
          <RunoDashboard
            currentUser={currentUser}
            users={scopedAllUsers}
            leads={dashboardLeads}
            calls={dashboardCalls}
            dateRange={dateRange}
            onChangeDateRange={setDateRange}
            customFrom={customFrom}
            onChangeCustomFrom={setCustomFrom}
            customTo={customTo}
            onChangeCustomTo={setCustomTo}
            isOnline={isOnline}
            agentStatus={agentStatus}
            pendingSyncCount={pendingSyncQueue.length}
            onManualSync={handleManualSync}
            onNavigate={handleDashboardNavigate}
            onCallLead={handleStartSimCall}
            onViewHistory={(t) => setHistoryTarget(t)}
            invoiceRequests={scopedInvoiceRequests}
            onUploadInvoice={handleUploadInvoice}
            onMarkInvoiceSent={handleMarkInvoiceSent}
            onArchiveInvoiceRequest={(id) => handleSetInvoiceArchived(id, true)}
            onRestoreInvoiceRequest={(id) => handleSetInvoiceArchived(id, false)}
            onArchiveAllSentInvoices={handleArchiveAllSentInvoices}
            onDeleteInvoiceRequest={handleDeleteInvoiceRequest}
            siteVisits={siteVisits}
            onOpenUpdateVisit={(visit) =>
              setSiteVisitModalState({ mode: 'complete', visit })
            }
            onOpenReassignVisit={(visit) => {
              const matchedLead = leads.find((l) => l.id === visit.leadId);
              setSiteVisitModalState({ mode: 'assign', lead: matchedLead, visit });
            }}
            onOpenShopVisit={() => setIsShopVisitModalOpen(true)}
          />
        )}
        {activeTab === 'leads' && (
          <RunoLeadBuckets
            leads={visibleLeads}
            allLeadsForDedup={leads}
            calls={calls}
            currentUser={currentUser}
            siteVisits={siteVisits}
            teamUsers={
              canManageTeamLeads
                ? leadTeamUsers.filter((u) => u.isActive)
                : undefined
            }
            onReassignLead={canManageTeamLeads ? handleReassignLead : undefined}
            onFetchSheetForBulk={canManageTeamLeads ? handleFetchGoogleSheet : undefined}
            onBulkImportLeads={canManageTeamLeads ? handleBulkImportLeads : undefined}
            initialBucket={leadBucket}
            navResetKey={leadsNavSeq}
            onAddLead={handleAddLead}
            onDispositionChange={handleDispositionChange}
            onTrustScoreChange={handleTrustScoreChange}
            onCallLead={handleStartSimCall}
            onViewHistory={(t) => setHistoryTarget(t)}
            onMatchProperties={(lead) => {
              setMatchedLeadForProperties(lead);
              navigateTab('properties');
            }}
            invoiceRequests={invoiceRequests}
            onRequestInvoice={handleRequestInvoice}
            onSavePaymentProof={handleSavePaymentProof}
            onOpenAssignVisit={(lead, visit) =>
              setSiteVisitModalState({ mode: 'assign', lead, visit })
            }
            onOpenUpdateVisit={(visit) =>
              setSiteVisitModalState({ mode: 'complete', visit })
            }
            onRescheduleFollowUp={handleRescheduleFollowUp}
          />
        )}
        {activeTab === 'properties' && (
          <PropertiesView
            properties={properties}
            currentUser={currentUser}
            authToken={authTokenRef.current}
            matchedLead={matchedLeadForProperties}
            onClearMatchedLead={() => setMatchedLeadForProperties(null)}
            onPropertiesUpdated={setProperties}
            onShowToast={showToast}
          />
        )}
        {activeTab === 'calls' && (
          <RunoCallLogs
            calls={filterCallsByDateRange(visibleCalls, dateRange, customFrom, customTo)}
            allCustomerCalls={calls}
            users={callTeamUsers}
            initialFilter={callLogFilter}
            initialAgentFilter={callLogAgentFilter}
            isAdmin={canViewTeamCalls}
            isSuperAdmin={actorIsSuperAdmin}
            dateRangeLabel={DATE_OPTIONS.find((o) => o.id === dateRange)?.label}
            onEditCall={handleOpenEditCall}
            onViewHistory={(t) => setHistoryTarget(t)}
            onCallLead={handleStartSimCall}
          />
        )}
        {activeTab === 'followups' && (
          <RunoFollowUpView
            currentUser={currentUser}
            users={users}
            leads={visibleLeads}
            calls={calls}
            focusTarget={followUpFocus}
            onCallLead={handleStartSimCall}
            onViewHistory={(t) => setHistoryTarget(t)}
            onRescheduleFollowUp={handleRescheduleFollowUp}
            onUpdateLeadStage={handleUpdateFollowUpStage}
          />
        )}
        {activeTab === 'attendance' && (
          <RunoAttendanceView
            currentUser={currentUser}
            allUsers={scopedAllUsers}
            records={visibleAttendance}
            onCheckIn={handleCheckIn}
            onStartBreak={handleStartBreak}
            onEndBreak={handleEndBreak}
            onCheckOut={handleCheckOut}
            onEditAttendance={handleEditAttendance}
          />
        )}

        {/* Admin & Permitted Manager screens */}
        {canViewAnalytics && activeTab === 'team' && (
          <RunoLeaderboard
            users={analyticsTeamUsers}
            calls={analyticsCalls}
            leads={analyticsLeads}
            dateRange={dateRange}
            onChangeDateRange={setDateRange}
            customFrom={customFrom}
            customTo={customTo}
          />
        )}
        {canViewAnalytics && activeTab === 'analytics' && (
          <AnalyticsView
            calls={analyticsCalls}
            leads={analyticsLeads}
            users={analyticsTeamUsers}
            attendanceRecords={visibleAttendance}
            siteVisits={siteVisits}
            dateRange={dateRange}
            onChangeDateRange={setDateRange}
            customFrom={customFrom}
            customTo={customTo}
            isSuperAdmin={actorIsSuperAdmin}
            initialSubTab={analyticsInitialSubTab}
            autoSpeakBrief={analyticsAutoSpeak}
            onViewEmployeeCalls={(empName) => {
              setCallLogAgentFilter(empName);
              setCallLogFilter('all');
              navigateTab('calls');
            }}
          />
        )}
        {canViewTeamCalls && activeTab === 'missed' && (
          <MissedCallsView
            missedCalls={neverAttendedCalls}
            onMarkAsAttended={handleMarkAsAttended}
            onCreateLeadFromCall={handleCreateLeadFromCall}
            onCallLead={handleStartSimCall}
          />
        )}
        {isAdmin && activeTab === 'users' && (
          <AdminUsersView
            users={scopedAllUsers}
            currentUserId={currentUser.id}
            onAddUser={handleAddUser}
            onUpdateUserRole={handleUpdateUserRole}
            onUpdateManagerAccess={handleUpdateManagerAccess}
            onUpdateUserSim={handleUpdateUserSim}
            onToggleLeadsAssign={
              isSuperAdminUser(currentUser) ? handleToggleLeadsAssign : undefined
            }
            onToggleUserActive={handleToggleUserActive}
            onResetPassword={handleResetPassword}
          />
        )}
        {isAdmin && activeTab === 'cloud' && <CloudSyncSettingsView />}
        {canViewFieldTeam && activeTab === 'field' && (
          <LiveFieldTeamView
            currentUser={currentUser}
            onUserUpdated={(updated) =>
              setUsers((prev) => prev.map((u) => (u.id === updated.id ? { ...u, ...updated } : u)))
            }
          />
        )}
        {activeTab === 'mobile_guide' && (
          <AndroidAppGuideView currentUser={currentUser} users={scopedAllUsers} />
        )}
        {/* Fallback dashboard if user hits an unpermitted tab URL */}
        {((!canViewAnalytics && (activeTab === 'team' || activeTab === 'analytics')) ||
          (!canViewTeamCalls && activeTab === 'missed') ||
          (!canViewFieldTeam && activeTab === 'field') ||
          (!isAdmin && (activeTab === 'users' || activeTab === 'cloud'))) && (
            <RunoDashboard
              currentUser={currentUser}
              users={scopedAllUsers}
              leads={dashboardLeads}
              calls={dashboardCalls}
              dateRange={dateRange}
              onChangeDateRange={setDateRange}
              customFrom={customFrom}
              onChangeCustomFrom={setCustomFrom}
              customTo={customTo}
              onChangeCustomTo={setCustomTo}
              isOnline={isOnline}
              agentStatus={agentStatus}
              pendingSyncCount={pendingSyncQueue.length}
              onManualSync={handleManualSync}
              onNavigate={handleDashboardNavigate}
              onCallLead={handleStartSimCall}
              onViewHistory={(t) => setHistoryTarget(t)}
              invoiceRequests={scopedInvoiceRequests}
              onUploadInvoice={handleUploadInvoice}
              onMarkInvoiceSent={handleMarkInvoiceSent}
              siteVisits={siteVisits}
              onOpenUpdateVisit={(visit) =>
                setSiteVisitModalState({ mode: 'complete', visit })
              }
              onOpenReassignVisit={(visit) => {
                const matchedLead = leads.find((l) => l.id === visit.leadId);
                setSiteVisitModalState({ mode: 'assign', lead: matchedLead, visit });
              }}
            />
          )}
      </main>

      {/* Post-Call Modal */}
      <RunoPostCallModal
        isOpen={isPostCallModalOpen}
        autoRecordEnabled={true}
        agentId={currentUser.id}
        agentName={currentUser.name}
        users={users}
        prefill={postCallPrefill}
        onClose={() => {
          setIsPostCallModalOpen(false);
          setPostCallPrefill(undefined);
          setAgentStatus('online');
          sendPresenceHeartbeat('online');
        }}
        onSave={handleSavePostCall}
      />

      {/* Single-Card Customer History (1st Call, 2nd Call, 3rd Call...) */}
      <CustomerHistoryModal
        target={historyTarget}
        leads={leads}
        calls={calls}
        invoiceRequests={invoiceRequests}
        isSuperAdmin={actorIsSuperAdmin}
        onSavePaymentProof={handleSavePaymentProof}
        onRequestInvoice={handleRequestInvoice}
        onTrustScoreChange={handleTrustScoreChange}
        onClose={() => setHistoryTarget(null)}
        onCallLead={handleStartSimCall}
        onEditCall={(call) => {
          setHistoryTarget(null);
          handleOpenEditCall(call);
        }}
      />

      {/* User Profile Slide-Over Drawer */}
      <ProfileDrawer
        isOpen={isProfileOpen}
        onClose={() => setIsProfileOpen(false)}
        currentUser={currentUser}
        agentStatus={agentStatus}
        isOnline={isOnline}
        calls={calls}
        attendanceRecords={attendanceRecords}
        onChangeStatus={(st) => {
          setAgentStatus(st);
          sendPresenceHeartbeat(st, currentUser.id);
          showToast(`Status updated to ${st}.`);
        }}
        onUpdateProfile={handleUpdateProfile}
        onUploadPhoto={handleUploadProfilePhoto}
        onChangePassword={async (newPwd, curPwd) => {
          lastLocalMutationAtRef.current = Date.now();
          try {
            const res = await fetch('/api/users', {
              method: 'PATCH',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                id: currentUser.id,
                password: newPwd,
                currentPassword: curPwd,
              }),
            });
            const json = await res.json().catch(() => null);
            if (!res.ok || !json?.success) {
              return { ok: false, error: json?.error || 'Could not update password.' };
            }
            showToast('Password updated.');
            return { ok: true };
          } catch {
            return { ok: false, error: 'Network error updating password.' };
          }
        }}
        onLogout={handleLogout}
      />

      {siteVisitModalState && (
        <SiteVisitModal
          mode={siteVisitModalState.mode}
          lead={siteVisitModalState.lead}
          visit={siteVisitModalState.visit}
          users={users}
          currentUser={currentUser}
          onClose={() => setSiteVisitModalState(null)}
          onAssignVisit={handleAssignSiteVisit}
          onUpdateVisit={handleUpdateSiteVisit}
        />
      )}

      <ShopVisitCameraModal
        isOpen={isShopVisitModalOpen}
        onClose={() => setIsShopVisitModalOpen(false)}
        onSubmitted={() => {
          showToast('Verified shop visit selfie uploaded with GPS & timestamp!');
          handleRefreshApp();
        }}
      />

      {activeTab === 'dashboard' && !isAiVoiceModalOpen && !isTeamChatOpen && (
        <div className="fixed right-4 bottom-20 md:right-6 md:bottom-6 z-40 flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => setIsTeamChatOpen(true)}
            title="Team Coach & Alerts"
            aria-label="Open Team Coach & Alerts"
            className="relative w-12 h-12 rounded-full bg-gradient-to-br from-blue-600 to-indigo-700 hover:from-blue-500 hover:to-indigo-600 hover:scale-105 active:scale-95 text-white shadow-lg shadow-blue-950/35 ring-2 ring-white flex items-center justify-center cursor-pointer transition-all"
          >
            <Bell className="w-5 h-5" />
            {teamChatUnreadCount > 0 && (
              <span className="absolute -top-1 -right-1 min-w-[20px] h-5 px-1.5 rounded-full bg-rose-500 text-white text-[11px] font-extrabold ring-2 ring-white flex items-center justify-center animate-pulse">
                {teamChatUnreadCount}
              </span>
            )}
          </button>

          {actorIsSuperAdmin && (
            <button
              type="button"
              onClick={() => setIsAiVoiceModalOpen(true)}
              title="SK Voice AI Agent (Super Admin Only)"
              aria-label="Open SK Voice AI Agent"
              className="relative w-12 h-12 rounded-full bg-gradient-to-br from-indigo-500 via-violet-600 to-purple-700 hover:from-indigo-400 hover:to-purple-600 hover:scale-105 active:scale-95 text-white shadow-lg shadow-indigo-950/35 ring-2 ring-white flex flex-col items-center justify-center cursor-pointer transition-all"
            >
              <span className="absolute -top-0.5 -right-0.5 flex h-3 w-3">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-300 opacity-75" />
                <span className="relative inline-flex rounded-full h-3 w-3 bg-emerald-400 border-2 border-white" />
              </span>
              <Sparkles className="w-3.5 h-3.5 text-amber-200 leading-none" />
              <span className="text-[10px] font-extrabold leading-none tracking-wide mt-0.5">
                SK
              </span>
            </button>
          )}
        </div>
      )}

      {isTeamChatOpen && (
        <TeamChatModal
          currentUser={currentUser}
          staffUsers={scopedAllUsers}
          authToken={authTokenRef.current}
          onUnreadCountChange={setTeamChatUnreadCount}
          onClose={() => setIsTeamChatOpen(false)}
          onShowToast={showToast}
        />
      )}

      {actorIsSuperAdmin && isAiVoiceModalOpen && (
        <div
          className="fixed inset-0 z-[85] bg-slate-950/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setIsAiVoiceModalOpen(false)}
        >
          <div
            className="w-full sm:max-w-lg rounded-t-3xl sm:rounded-3xl shadow-2xl overflow-hidden max-h-[90vh] flex flex-col bg-white"
            onClick={(e) => e.stopPropagation()}
          >
            <AiVoiceAgentPanel onClose={() => setIsAiVoiceModalOpen(false)} />
          </div>
        </div>
      )}

      {isAndroidGpsLocked && (
        <div className="fixed inset-0 z-[90] bg-slate-950/85 backdrop-blur-xs flex items-center justify-center p-5">
          <div className="w-full max-w-sm bg-white rounded-3xl overflow-hidden shadow-2xl border border-slate-200">
            <div className="bg-rose-600 px-5 py-4 text-white">
              <div className="text-[11px] font-extrabold uppercase tracking-wider text-rose-100">
                Field Duty Location Lock
              </div>
              <h3 className="text-lg font-extrabold mt-0.5">
                {currentUser.locationStatus === 'mock_gps'
                  ? 'Fake / Mock GPS Detected'
                  : currentUser.locationStatus === 'permission_denied'
                    ? 'Location Permission Required'
                    : 'Phone Location is Turned OFF'}
              </h3>
            </div>
            <div className="p-5 space-y-4 text-xs text-slate-600 leading-relaxed">
              <p>
                {currentUser.locationStatus === 'mock_gps'
                  ? 'Please disable any Fake GPS / Mock Location app in Developer Options to continue field work.'
                  : 'Your Manager/Admin has enabled Field Tracking for your shift. Please turn on phone GPS (and grant "Allow all the time" location access) to continue.'}
              </p>
              <div className="flex flex-col gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const b = (
                      window as unknown as {
                        HoasAndroidBridge?: {
                          openLocationSettings?: () => void;
                          openAppSettings?: () => void;
                        };
                      }
                    ).HoasAndroidBridge;
                    if (currentUser.locationStatus === 'permission_denied' && b?.openAppSettings) {
                      b.openAppSettings();
                    } else {
                      b?.openLocationSettings?.();
                    }
                  }}
                  className="w-full py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-extrabold text-xs cursor-pointer"
                >
                  {currentUser.locationStatus === 'permission_denied'
                    ? 'Allow Location Permission'
                    : 'Turn On GPS Location'}
                </button>
                <button
                  type="button"
                  onClick={() => handleRefreshApp()}
                  className="w-full py-2 rounded-xl border border-slate-200 text-slate-700 font-bold text-xs hover:bg-slate-50 cursor-pointer"
                >
                  I Turned It On — Recheck
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
