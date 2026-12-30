'use client';

import React, { useState, useRef, useEffect } from 'react';
import { BRAND } from '@/lib/tenantConfig';
import {
  Home,
  Users,
  Phone,
  Calendar,
  BarChart2,
  Trophy,
  Cloud,
  PhoneMissed,
  LogIn,
  ShieldCheck,
  Clock,
  ChevronDown,
  RefreshCw,
  MapPin,
  Sparkles,
} from 'lucide-react';
import { CRMUser, PresenceStatus } from '@/types/crm';
import { hasManagerPermission, isSuperAdminUser } from '@/lib/permissions';
import { PRESENCE_BADGE } from '@/lib/presence';

export type TabId =
  | 'dashboard'
  | 'leads'
  | 'calls'
  | 'followups'
  | 'attendance'
  | 'team'
  | 'analytics'
  | 'field'
  | 'missed'
  | 'users'
  | 'cloud'
  | 'mobile_guide';

interface NavbarProps {
  activeTab: TabId;
  setActiveTab: (tab: TabId) => void;
  onOpenPostCallModal: () => void;
  missedCallsCount: number;
  overdueFollowUpsCount?: number;
  currentUser: CRMUser;
  agentStatus?: PresenceStatus;
  onOpenProfile?: () => void;
  onOpenAiVoice?: () => void;
  onLogout?: () => void;
  onRefreshApp?: () => void;
  isRefreshingApp?: boolean;
}

const EMPLOYEE_BOTTOM_NAV: { id: TabId; label: string; icon: React.ReactNode }[] = [
  { id: 'dashboard', label: 'Home', icon: <Home className="w-5 h-5" /> },
  { id: 'leads', label: 'Leads', icon: <Users className="w-5 h-5" /> },
  { id: 'calls', label: 'Calls', icon: <Phone className="w-5 h-5" /> },
  { id: 'followups', label: 'Follow-ups', icon: <Calendar className="w-5 h-5" /> },
  { id: 'attendance', label: 'Attendance', icon: <Clock className="w-5 h-5" /> },
];

const ADMIN_BOTTOM_NAV: { id: TabId | 'admin_menu'; label: string; icon: React.ReactNode }[] = [
  { id: 'dashboard', label: 'Home', icon: <Home className="w-5 h-5" /> },
  { id: 'leads', label: 'Leads', icon: <Users className="w-5 h-5" /> },
  { id: 'calls', label: 'Calls', icon: <Phone className="w-5 h-5" /> },
  { id: 'field', label: 'Field Map', icon: <MapPin className="w-5 h-5" /> },
  { id: 'admin_menu', label: 'Menu', icon: <ShieldCheck className="w-5 h-5" /> },
];

const EMPLOYEE_DESKTOP_NAV: { id: TabId; label: string; icon: React.ReactNode }[] = [
  { id: 'dashboard', label: 'Dashboard', icon: <Home className="w-3.5 h-3.5" /> },
  { id: 'leads', label: 'Leads', icon: <Users className="w-3.5 h-3.5" /> },
  { id: 'calls', label: 'Call Logs', icon: <Phone className="w-3.5 h-3.5" /> },
  { id: 'followups', label: 'Follow-ups', icon: <Calendar className="w-3.5 h-3.5" /> },
  { id: 'attendance', label: 'Attendance', icon: <Clock className="w-3.5 h-3.5" /> },
];

const ADMIN_PRIMARY_NAV: { id: TabId; label: string; shortLabel?: string; icon: React.ReactNode }[] = [
  { id: 'dashboard', label: 'Dashboard', shortLabel: 'Home', icon: <Home className="w-3.5 h-3.5" /> },
  { id: 'leads', label: 'Leads', icon: <Users className="w-3.5 h-3.5" /> },
  { id: 'calls', label: 'Call Logs', shortLabel: 'Calls', icon: <Phone className="w-3.5 h-3.5" /> },
  { id: 'followups', label: 'Follow-ups', icon: <Calendar className="w-3.5 h-3.5" /> },
  { id: 'attendance', label: 'Attendance', icon: <Clock className="w-3.5 h-3.5" /> },
  { id: 'missed', label: 'Never Attended', shortLabel: 'Missed', icon: <PhoneMissed className="w-3.5 h-3.5" /> },
];

const ADMIN_DROPDOWN_NAV: {
  id: TabId;
  label: string;
  sublabel: string;
  icon: React.ReactNode;
}[] = [
  {
    id: 'team',
    label: 'Leaderboard',
    sublabel: 'Team rankings & target progress',
    icon: <Trophy className="w-4 h-4 text-amber-400" />,
  },
  {
    id: 'analytics',
    label: 'Employee Report',
    sublabel: 'Per-employee calls, talk time & CSV export',
    icon: <BarChart2 className="w-4 h-4 text-emerald-400" />,
  },
  {
    id: 'field',
    label: 'Live Field Map',
    sublabel: 'GPS tracking toggles & shop visit selfies',
    icon: <MapPin className="w-4 h-4 text-violet-400" />,
  },
  {
    id: 'users',
    label: 'Users & Roles',
    sublabel: 'Manage staff, roles & credentials',
    icon: <ShieldCheck className="w-4 h-4 text-blue-400" />,
  },
  {
    id: 'cloud',
    label: 'Backup',
    sublabel: 'Cloud sync & CRM database export',
    icon: <Cloud className="w-4 h-4 text-blue-400" />,
  },
];

export default function Navbar({
  activeTab,
  setActiveTab,
  onOpenPostCallModal,
  missedCallsCount,
  overdueFollowUpsCount = 0,
  currentUser,
  agentStatus = 'online',
  onOpenProfile,
  onOpenAiVoice,
  onRefreshApp,
  isRefreshingApp = false,
}: NavbarProps) {
  const isAdmin = currentUser.role === 'admin';
  const isManager = currentUser.role === 'manager';
  const managerHasAnalytics = isManager && hasManagerPermission(currentUser, 'viewAnalyticsLeaderboard');
  const managerHasField =
    isManager &&
    (hasManagerPermission(currentUser, 'viewTeamAttendance') ||
      hasManagerPermission(currentUser, 'manageTeamVisits'));
  const managerHasMissed = isManager && hasManagerPermission(currentUser, 'viewTeamCalls');

  const managerPrimaryNav = [
    ...EMPLOYEE_DESKTOP_NAV,
    ...(managerHasMissed
      ? [{ id: 'missed' as TabId, label: 'Never Attended', icon: <PhoneMissed className="w-3.5 h-3.5" /> }]
      : []),
  ];
  const managerDropdownNav = ADMIN_DROPDOWN_NAV.filter(
    (item) =>
      ((item.id === 'team' || item.id === 'analytics') && managerHasAnalytics) ||
      (item.id === 'field' && managerHasField)
  );

  const bottomNav: { id: TabId | 'manager_menu' | 'admin_menu'; label: string; icon: React.ReactNode }[] = isAdmin
    ? ADMIN_BOTTOM_NAV
    : isManager && (managerHasAnalytics || managerHasMissed || managerHasField)
    ? [
        { id: 'dashboard', label: 'Home', icon: <Home className="w-5 h-5" /> },
        { id: 'leads', label: 'Leads', icon: <Users className="w-5 h-5" /> },
        { id: 'calls', label: 'Calls', icon: <Phone className="w-5 h-5" /> },
        { id: 'attendance', label: 'Attendance', icon: <Clock className="w-5 h-5" /> },
        { id: 'manager_menu', label: 'Team Tools', icon: <BarChart2 className="w-5 h-5" /> },
      ]
    : EMPLOYEE_BOTTOM_NAV;

  const [isAdminMenuOpen, setIsAdminMenuOpen] = useState(false);
  const [isMobileManagerMenuOpen, setIsMobileManagerMenuOpen] = useState(false);
  const [isMobileAdminMenuOpen, setIsMobileAdminMenuOpen] = useState(false);
  const adminMenuRef = useRef<HTMLDivElement>(null);

  const visibleDropdownItems = isAdmin ? ADMIN_DROPDOWN_NAV : managerDropdownNav;
  // Check if current active tab is inside the Admin / Manager dropdown
  const activeDropdownItem = visibleDropdownItems.find((item) => item.id === activeTab);
  const isDropdownActive = Boolean(activeDropdownItem);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (adminMenuRef.current && !adminMenuRef.current.contains(e.target as Node)) {
        setIsAdminMenuOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsAdminMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  return (
    <>
      {/* ── Top Header Bar ── */}
      <header className="sticky top-0 z-40 bg-[#0B1B3D] w-full shadow-lg border-b border-blue-950/60">
        <div className="max-w-7xl mx-auto px-2.5 sm:px-5 lg:px-6 w-full box-border">
          <div className="flex items-center justify-between h-14 sm:h-16 gap-1.5 sm:gap-2 lg:gap-4 w-full">
            {/* Brand */}
            <button
              onClick={() => setActiveTab('dashboard')}
              className="flex items-center gap-1.5 sm:gap-2 min-w-0 sm:shrink-0 cursor-pointer group"
            >
              {BRAND.logoUrl && (
                <img
                  src={BRAND.logoUrl}
                  alt={BRAND.appName}
                  className="w-7 h-7 sm:w-8 sm:h-8 rounded-full object-contain shrink-0 ring-1 ring-amber-300/40"
                />
              )}
              <span className="font-extrabold text-white tracking-tight text-sm sm:text-lg truncate sm:whitespace-nowrap group-hover:text-blue-200 transition-colors">
                <span className="sm:hidden">{BRAND.shortName}</span>
                <span className="hidden sm:inline">{BRAND.appName}</span>
              </span>
            </button>

            {/* Desktop Navigation */}
            <nav className="hidden md:flex items-center gap-0.5 xl:gap-1.5 text-[11px] xl:text-xs font-semibold">
              {/* Employee Tabs */}
              {!isAdmin && !isManager &&
                EMPLOYEE_DESKTOP_NAV.map((tab) => (
                  <button
                    key={tab.id}
                    onClick={() => setActiveTab(tab.id)}
                    className={`relative px-2 xl:px-3 py-1.5 xl:py-2 rounded-xl transition-all flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
                      activeTab === tab.id
                        ? 'bg-blue-600 text-white font-bold shadow-sm'
                        : 'text-blue-200 hover:text-white hover:bg-white/10'
                    }`}
                  >
                    {tab.icon}
                    <span>{tab.label}</span>
                    {tab.id === 'followups' && overdueFollowUpsCount > 0 && (
                      <span className="ml-0.5 px-1.5 py-0.2 rounded-full bg-rose-500 text-white text-[9px] font-bold animate-pulse">
                        {overdueFollowUpsCount}
                      </span>
                    )}
                  </button>
                ))}

              {/* Manager Primary Tabs */}
              {isManager &&
                managerPrimaryNav.map((tab) => (
                  <button
                    key={tab.id}
                    onClick={() => {
                      setActiveTab(tab.id);
                      setIsAdminMenuOpen(false);
                    }}
                    className={`relative px-2 xl:px-3 py-1.5 xl:py-2 rounded-xl transition-all flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
                      activeTab === tab.id
                        ? 'bg-blue-600 text-white font-bold shadow-sm'
                        : 'text-blue-200 hover:text-white hover:bg-white/10'
                    }`}
                  >
                    {tab.icon}
                    <span>{tab.label}</span>
                    {tab.id === 'missed' && missedCallsCount > 0 && (
                      <span className="ml-0.5 px-1.5 py-0.2 rounded-full bg-rose-500 text-white text-[9px] font-bold">
                        {missedCallsCount}
                      </span>
                    )}
                    {tab.id === 'followups' && overdueFollowUpsCount > 0 && (
                      <span className="ml-0.5 px-1.5 py-0.2 rounded-full bg-rose-500 text-white text-[9px] font-bold animate-pulse">
                        {overdueFollowUpsCount}
                      </span>
                    )}
                  </button>
                ))}

              {/* Admin Primary Tabs */}
              {isAdmin &&
                ADMIN_PRIMARY_NAV.map((tab) => {
                  const isSelected = activeTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      onClick={() => {
                        setActiveTab(tab.id);
                        setIsAdminMenuOpen(false);
                      }}
                      className={`relative px-2 xl:px-3 py-1.5 xl:py-2 rounded-xl transition-all flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
                        isSelected
                          ? 'bg-blue-600 text-white font-bold shadow-sm'
                          : 'text-blue-200 hover:text-white hover:bg-white/10'
                      }`}
                    >
                      {tab.icon}
                      {tab.shortLabel ? (
                        <>
                          <span className="xl:hidden">{tab.shortLabel}</span>
                          <span className="hidden xl:inline">{tab.label}</span>
                        </>
                      ) : (
                        <span>{tab.label}</span>
                      )}
                      {tab.id === 'missed' && missedCallsCount > 0 && (
                        <span className="ml-0.5 px-1.5 py-0.2 rounded-full bg-rose-500 text-white text-[9px] font-bold">
                          {missedCallsCount}
                        </span>
                      )}
                      {tab.id === 'followups' && overdueFollowUpsCount > 0 && (
                        <span className="ml-0.5 px-1.5 py-0.2 rounded-full bg-rose-500 text-white text-[9px] font-bold animate-pulse">
                          {overdueFollowUpsCount}
                        </span>
                      )}
                    </button>
                  );
                })}

              {/* Admin / Manager Tools Dropdown */}
              {(isAdmin || managerDropdownNav.length > 0) && (
                <div ref={adminMenuRef} className="relative shrink-0">
                  <button
                    type="button"
                    onClick={() => setIsAdminMenuOpen((prev) => !prev)}
                    className={`px-2 xl:px-3 py-1.5 xl:py-2 rounded-xl transition-all flex items-center gap-1 whitespace-nowrap cursor-pointer text-[11px] xl:text-xs ${
                      isDropdownActive
                        ? 'bg-blue-600 text-white font-bold shadow-sm'
                        : 'text-blue-200 hover:text-white hover:bg-white/10'
                    }`}
                    title={isAdmin ? 'Admin Management Tools' : 'Manager Team Tools'}
                  >
                    {isDropdownActive && activeDropdownItem ? (
                      <>
                        <span className="scale-90">{activeDropdownItem.icon}</span>
                        <span>{activeDropdownItem.label}</span>
                      </>
                    ) : (
                      <>
                        <ShieldCheck className="w-3.5 h-3.5" />
                        <span>{isAdmin ? 'Admin' : 'Team'}</span>
                      </>
                    )}
                    <ChevronDown
                      className={`w-3.5 h-3.5 transition-transform duration-200 ${
                        isAdminMenuOpen ? 'rotate-180' : ''
                      }`}
                    />
                  </button>

                  {/* Dropdown Popover */}
                  {isAdminMenuOpen && (
                    <div className="absolute right-0 top-full mt-2 w-64 bg-[#08142E] border border-blue-900/60 rounded-2xl shadow-2xl p-2 z-50 backdrop-blur-xl animate-in fade-in slide-in-from-top-2 duration-150">
                      <div className="px-3 py-1.5 text-[10px] font-black uppercase tracking-wider text-blue-300/70 border-b border-white/5 mb-1 flex items-center justify-between">
                        <span>{isAdmin ? 'Admin Management' : 'Manager Team Tools'}</span>
                        <span className="text-[9px] bg-blue-500/20 text-blue-300 px-1.5 py-0.5 rounded font-mono">
                          {BRAND.shortName}
                        </span>
                      </div>

                      <div className="space-y-1">
                        {visibleDropdownItems.map((item) => {
                          const isSelected = activeTab === item.id;
                          return (
                            <button
                              key={item.id}
                              onClick={() => {
                                setActiveTab(item.id);
                                setIsAdminMenuOpen(false);
                              }}
                              className={`w-full text-left px-3 py-2 rounded-xl transition-all flex items-center gap-3 cursor-pointer ${
                                isSelected
                                  ? 'bg-blue-600 text-white font-bold shadow-md'
                                  : 'text-slate-200 hover:bg-white/10 hover:text-white'
                              }`}
                            >
                              <div
                                className={`p-1.5 rounded-lg shrink-0 ${
                                  isSelected ? 'bg-white/20 text-white' : 'bg-white/5'
                                }`}
                              >
                                {item.icon}
                              </div>
                              <div className="min-w-0 flex-1">
                                <div className="text-xs font-semibold leading-tight">
                                  {item.label}
                                </div>
                                <div
                                  className={`text-[10px] truncate leading-tight mt-0.5 ${
                                    isSelected ? 'text-blue-100' : 'text-slate-400'
                                  }`}
                                >
                                  {item.sublabel}
                                </div>
                              </div>
                              {isSelected && (
                                <span className="w-1.5 h-1.5 rounded-full bg-white shrink-0 ml-auto" />
                              )}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </nav>

            {/* Right Actions: SuperAdmin AI Voice + Refresh + Log Call + Profile */}
            <div className="shrink-0 flex items-center gap-1 sm:gap-2">
              {isSuperAdminUser(currentUser) && onOpenAiVoice && (
                <button
                  type="button"
                  onClick={onOpenAiVoice}
                  title="SK Voice AI Agent (Super Admin Only)"
                  className="inline-flex items-center gap-1 sm:gap-1.5 rounded-full bg-gradient-to-r from-indigo-500 via-violet-500 to-purple-600 hover:from-indigo-400 hover:to-purple-500 border border-indigo-200/60 text-white px-2 sm:px-3 py-1 sm:py-1.5 shadow-sm shadow-indigo-950/40 ring-1 ring-white/15 transition-all shrink-0 cursor-pointer"
                >
                  <span className="relative flex h-1.5 w-1.5 sm:h-2 sm:w-2 shrink-0">
                    <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-300 opacity-75" />
                    <span className="relative inline-flex rounded-full h-1.5 w-1.5 sm:h-2 sm:w-2 bg-emerald-400" />
                  </span>
                  <Sparkles className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-amber-200 shrink-0" />
                  <span className="text-[10.5px] sm:text-[11px] font-extrabold tracking-wide whitespace-nowrap">
                    SK AI
                  </span>
                </button>
              )}

              {onRefreshApp && (
                <button
                  type="button"
                  onClick={onRefreshApp}
                  disabled={isRefreshingApp}
                  title="Sync latest data & app update"
                  className="flex items-center justify-center bg-white/10 hover:bg-white/20 text-blue-100 hover:text-white p-1.5 sm:p-2 rounded-xl transition-all shrink-0 cursor-pointer disabled:opacity-60"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isRefreshingApp ? 'animate-spin' : ''}`} />
                </button>
              )}

              <button
                onClick={onOpenPostCallModal}
                title="Log Post-Call Disposition"
                className="flex items-center gap-1 sm:gap-1.5 bg-blue-600 hover:bg-blue-500 active:bg-blue-700 text-white text-[11px] sm:text-xs font-bold px-2 sm:px-3 xl:px-3.5 py-1.5 xl:py-2 rounded-xl shadow transition-all shrink-0 cursor-pointer"
              >
                <LogIn className="w-3.5 h-3.5 shrink-0" />
                <span className="whitespace-nowrap">Log Call</span>
              </button>

              {onOpenProfile && (
                <button
                  type="button"
                  onClick={onOpenProfile}
                  title={`${currentUser.name} — Open Profile`}
                  className="relative flex items-center gap-1.5 bg-white/10 hover:bg-white/20 text-white p-1 xl:pr-2.5 rounded-xl border border-white/10 transition-all shrink-0 cursor-pointer"
                >
                  <div className="relative shrink-0">
                    {currentUser.photoUrl ? (
                      <img
                        src={currentUser.photoUrl}
                        alt={currentUser.name}
                        className="w-6 h-6 rounded-lg object-cover"
                      />
                    ) : (
                      <div className="w-6 h-6 rounded-lg bg-blue-500 text-white flex items-center justify-center text-[10px] font-extrabold">
                        {currentUser.avatar}
                      </div>
                    )}
                    <span
                      className={`absolute -bottom-0.5 -right-0.5 w-2 h-2 rounded-full border border-[#0B1B3D] ${PRESENCE_BADGE[agentStatus].dotClass}`}
                    />
                  </div>
                  <span className="hidden xl:inline text-[11px] font-bold max-w-[90px] truncate">
                    {currentUser.name.split(' ')[0]}
                  </span>
                </button>
              )}
            </div>
          </div>
        </div>
      </header>

      {/* ── Mobile Bottom Navigation Bar ── */}
      {isAdmin && isMobileAdminMenuOpen && (
        <div
          className="md:hidden fixed inset-0 z-40 bg-black/30"
          onClick={() => setIsMobileAdminMenuOpen(false)}
        >
          <div
            className="absolute bottom-16 right-3 w-60 bg-white rounded-2xl border border-slate-200 shadow-2xl p-2 space-y-1"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
              Admin Menu
            </div>
            {(
              [
                { id: 'field' as TabId, label: 'Live Field Map', icon: <MapPin className="w-4 h-4 text-violet-600" /> },
                { id: 'attendance' as TabId, label: 'Attendance', icon: <Clock className="w-4 h-4 text-emerald-600" /> },
                { id: 'users' as TabId, label: 'Users & Roles', icon: <ShieldCheck className="w-4 h-4 text-blue-600" /> },
                { id: 'followups' as TabId, label: 'Follow-ups', icon: <Calendar className="w-4 h-4 text-blue-600" />, badge: overdueFollowUpsCount },
                { id: 'missed' as TabId, label: 'Never Attended', icon: <PhoneMissed className="w-4 h-4 text-rose-600" />, badge: missedCallsCount },
                { id: 'analytics' as TabId, label: 'Employee Report', icon: <BarChart2 className="w-4 h-4 text-emerald-600" /> },
                { id: 'team' as TabId, label: 'Leaderboard', icon: <Trophy className="w-4 h-4 text-amber-500" /> },
                { id: 'cloud' as TabId, label: 'Backup & Sheets', icon: <Cloud className="w-4 h-4 text-blue-600" /> },
              ] as { id: TabId; label: string; icon: React.ReactNode; badge?: number }[]
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setActiveTab(item.id);
                  setIsMobileAdminMenuOpen(false);
                }}
                className={`w-full flex items-center justify-between px-3 py-2 rounded-xl text-xs font-bold cursor-pointer ${
                  activeTab === item.id ? 'bg-blue-50 text-blue-700' : 'text-slate-700 hover:bg-slate-50'
                }`}
              >
                <span className="flex items-center gap-2">
                  {item.icon}
                  {item.label}
                </span>
                {item.badge && item.badge > 0 ? (
                  <span className="px-1.5 py-0.5 rounded-full bg-rose-500 text-white text-[10px]">
                    {item.badge}
                  </span>
                ) : null}
              </button>
            ))}
          </div>
        </div>
      )}

      {isManager && isMobileManagerMenuOpen && (
        <div
          className="md:hidden fixed inset-0 z-40 bg-black/30"
          onClick={() => setIsMobileManagerMenuOpen(false)}
        >
          <div
            className="absolute bottom-16 right-3 w-56 bg-white rounded-2xl border border-slate-200 shadow-2xl p-2 space-y-1"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
              Manager Tools
            </div>
            {managerHasField && (
              <button
                type="button"
                onClick={() => {
                  setActiveTab('field');
                  setIsMobileManagerMenuOpen(false);
                }}
                className={`w-full flex items-center gap-2 px-3 py-2 rounded-xl text-xs font-bold cursor-pointer ${
                  activeTab === 'field' ? 'bg-blue-50 text-blue-700' : 'text-slate-700 hover:bg-slate-50'
                }`}
              >
                <MapPin className="w-4 h-4 text-violet-600" />
                Live Field Map
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setActiveTab('followups');
                setIsMobileManagerMenuOpen(false);
              }}
              className={`w-full flex items-center justify-between px-3 py-2 rounded-xl text-xs font-bold cursor-pointer ${
                activeTab === 'followups' ? 'bg-blue-50 text-blue-700' : 'text-slate-700 hover:bg-slate-50'
              }`}
            >
              <span className="flex items-center gap-2">
                <Calendar className="w-4 h-4 text-blue-600" />
                Follow-ups
              </span>
              {overdueFollowUpsCount > 0 && (
                <span className="px-1.5 py-0.5 rounded-full bg-rose-500 text-white text-[10px]">
                  {overdueFollowUpsCount}
                </span>
              )}
            </button>
            {managerHasAnalytics && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab('analytics');
                    setIsMobileManagerMenuOpen(false);
                  }}
                  className={`w-full flex items-center gap-2 px-3 py-2 rounded-xl text-xs font-bold cursor-pointer ${
                    activeTab === 'analytics' ? 'bg-blue-50 text-blue-700' : 'text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <BarChart2 className="w-4 h-4 text-emerald-600" />
                  Employee Report
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab('team');
                    setIsMobileManagerMenuOpen(false);
                  }}
                  className={`w-full flex items-center gap-2 px-3 py-2 rounded-xl text-xs font-bold cursor-pointer ${
                    activeTab === 'team' ? 'bg-blue-50 text-blue-700' : 'text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <Trophy className="w-4 h-4 text-amber-500" />
                  Leaderboard
                </button>
              </>
            )}
            {managerHasMissed && (
              <button
                type="button"
                onClick={() => {
                  setActiveTab('missed');
                  setIsMobileManagerMenuOpen(false);
                }}
                className={`w-full flex items-center justify-between px-3 py-2 rounded-xl text-xs font-bold cursor-pointer ${
                  activeTab === 'missed' ? 'bg-blue-50 text-blue-700' : 'text-slate-700 hover:bg-slate-50'
                }`}
              >
                <span className="flex items-center gap-2">
                  <PhoneMissed className="w-4 h-4 text-rose-600" />
                  Never Attended
                </span>
                {missedCallsCount > 0 && (
                  <span className="px-1.5 py-0.5 rounded-full bg-rose-500 text-white text-[10px]">
                    {missedCallsCount}
                  </span>
                )}
              </button>
            )}
          </div>
        </div>
      )}

      <nav className="md:hidden fixed bottom-0 left-0 right-0 z-40 bg-white border-t border-slate-200/90 shadow-xl">
        <div className="flex items-center justify-around px-2 py-1 max-w-xl mx-auto">
          {bottomNav.map((tab) => {
            const isSelected =
              tab.id === 'admin_menu'
                ? isMobileAdminMenuOpen ||
                  activeTab === 'attendance' ||
                  activeTab === 'users' ||
                  activeTab === 'followups' ||
                  activeTab === 'missed' ||
                  activeTab === 'analytics' ||
                  activeTab === 'team' ||
                  activeTab === 'cloud'
                : tab.id === 'manager_menu'
                  ? isMobileManagerMenuOpen ||
                    activeTab === 'field' ||
                    activeTab === 'analytics' ||
                    activeTab === 'team' ||
                    activeTab === 'missed' ||
                    activeTab === 'followups'
                  : activeTab === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => {
                  if (tab.id === 'admin_menu') {
                    setIsMobileAdminMenuOpen((prev) => !prev);
                  } else if (tab.id === 'manager_menu') {
                    setIsMobileManagerMenuOpen((prev) => !prev);
                  } else {
                    setIsMobileAdminMenuOpen(false);
                    setIsMobileManagerMenuOpen(false);
                    setActiveTab(tab.id);
                  }
                }}
                className={`relative flex flex-col items-center gap-0.5 px-2 py-2 rounded-2xl transition-all min-w-0 ${
                  isSelected
                    ? 'text-blue-600'
                    : 'text-slate-400 hover:text-slate-600'
                }`}
              >
                {isSelected && (
                  <span className="absolute -top-0 left-1/2 -translate-x-1/2 w-5 h-0.5 bg-blue-600 rounded-full" />
                )}
                {tab.icon}
                <span className="text-[9px] font-bold tracking-tight">{tab.label}</span>
                {tab.id === 'followups' && overdueFollowUpsCount > 0 && (
                  <span className="absolute top-1 right-1 w-3.5 h-3.5 rounded-full bg-rose-500 text-white text-[8px] font-bold flex items-center justify-center animate-pulse">
                    {overdueFollowUpsCount}
                  </span>
                )}
                {tab.id === 'manager_menu' && (overdueFollowUpsCount > 0 || missedCallsCount > 0) && (
                  <span className="absolute top-1 right-1 w-2 h-2 rounded-full bg-rose-500" />
                )}
              </button>
            );
          })}
        </div>
        <div className="h-safe-b" />
      </nav>
    </>
  );
}
