export type CallType = 'incoming' | 'outgoing' | 'missed';

export type RunoDisposition =
  | 'interested_hot'
  | 'site_visit_scheduled'
  | 'follow_up'
  | 'rnr'
  | 'busy'
  | 'budget_mismatch'
  | 'not_interested'
  | 'closed_won';

export type LeadSource =
  | '99acres'
  | 'MagicBricks'
  | 'Housing.com'
  | 'Meta / FB Ads'
  | 'Google Ads'
  | 'Justdial'
  | 'Site Walk-in'
  | 'Direct Call'
  | 'Direct / Walk-in'
  | 'Direct Missed Call'
  | 'Referral'
  | 'Website'
  | 'Other'
  | (string & {});

/** Alias kept for backwards compatibility */
export type LeadStatus = 'new' | 'contacted' | 'qualified' | 'lost' | 'won';

export type RunoBucket =
  | 'all'
  | 'fresh'
  | 'follow_ups_today'
  | 'site_visits'
  | 'interested_hot'
  | 'closed_won'
  | 'junk';

export interface CallAiAnalysis {
  summary: string;
  language: string;
  sentiment: 'positive' | 'neutral' | 'hesitant' | 'negative';
  interestLevel: 'Hot' | 'Warm' | 'Cold' | 'Not Interested';
  agentScore: number; // 0-100
  keyPoints: string[];
  objections: string[];
  nextAction: string;
  coachingTips: string[];
  transcript: { speaker: string; text: string; time?: string }[];
  provider: 'gemini' | 'groq';
  analyzedAt: string;
}

export interface AiDailyReport {
  id: string;
  reportDateIst: string;
  periodLabel: string;
  headline: string;
  executiveSummary: string;
  highlights: string[];
  risksAndGaps: string[];
  actionPlan: string[];
  coachingFocus: string[];
  whatsappDigest: string;
  metrics: {
    totalCalls: number;
    connectedCalls: number;
    connectRatePct: number;
    totalTalkSeconds: number;
    hotLeadsCount: number;
    visitsOrDemosCount: number;
    closedWonCount: number;
    activeStaffCount: number;
    lateCheckInsCount: number;
    analyzedRecordingsCount: number;
  };
  provider: 'gemini' | 'groq' | 'local';
  generatedAt: string;
}

export interface CallLog {
  id: string;
  leadId?: string;
  callerNumber: string;
  callerName?: string;
  calleeNumber: string;
  calleeName?: string;
  callType: CallType;
  durationSeconds: number; // 0 for missed
  ringDurationSeconds?: number;
  timestamp: string; // ISO string
  disposition?: RunoDisposition;
  nextFollowUpDate?: string;
  nextFollowUpTime?: string;
  note?: string;
  tags: string[];
  isAttended: boolean;
  agentId: string;
  agentName: string;
  simSlot: 1 | 2;
  recordingUrl?: string;
  hasRecording?: boolean;
  trustScore?: number;
  aiAnalysis?: CallAiAnalysis;
}

export interface Lead {
  id: string;
  name: string;
  phone: string;
  email?: string;
  propertyInterest: string; // e.g. "3 BHK Habitat Greens"
  budget: string; // e.g. "₹85L - ₹1.2 Cr"
  disposition?: RunoDisposition;
  status?: LeadStatus; // legacy compat
  source: LeadSource;
  assignedAgent: string;
  tags: string[];
  createdAt: string;
  lastCallTimestamp?: string;
  nextFollowUp?: {
    date: string;
    time: string;
    note: string;
  };
  hasRecording?: boolean;
  totalCallsCount?: number;
  trustScore?: number;
  paymentRef?: string;
  paymentScreenshotUrl?: string;
  paymentScreenshotName?: string;
}

export interface TelecallerStats {
  id: string;
  name: string;
  avatar: string;
  status: 'calling' | 'online' | 'idle';
  todayCalls: number;
  targetCalls: number;
  totalDurationSeconds: number;
  connectedCalls: number;
  siteVisitsScheduled: number;
  dealsClosed: number;
}

export type UserRole = 'admin' | 'manager' | 'employee';

export type ManagerPermissionKey =
  | 'viewTeamDashboard'
  | 'viewAnalyticsLeaderboard'
  | 'viewTeamCalls'
  | 'viewTeamAttendance'
  | 'editTeamAttendance'
  | 'manageTeamLeads'
  | 'manageTeamVisits'
  | 'manageInvoices'
  | 'receiveTeamAlerts';

export type ManagerPermissions = Record<ManagerPermissionKey, boolean>;

export type PresenceStatus = 'online' | 'calling' | 'idle' | 'offline';

export type BgSyncStatus = 'active' | 'restricted' | 'stopped' | 'unknown';

export type FieldTrackingMode = 'off' | 'on_demand' | 'always';

export type LocationStatus =
  | 'ok'
  | 'gps_off'
  | 'permission_denied'
  | 'foreground_only'
  | 'mock_gps'
  | 'unknown';

export interface CRMUser {
  id: string;
  name: string;
  username: string;
  password: string;
  role: UserRole;
  avatar: string;
  targetCalls: number;
  leadsAssignEnabled?: boolean;
  isActive: boolean;
  createdAt: string;
  liveStatus?: PresenceStatus;
  lastSeenAt?: string;
  bgSyncStatus?: BgSyncStatus;
  bgSyncUpdatedAt?: string;
  phone?: string;
  workSimSlot?: 0 | 1 | 2;
  email?: string;
  designation?: string;
  photoUrl?: string;
  permissions?: ManagerPermissions;
  managedAgentIds?: string[];
  fieldTrackingMode?: FieldTrackingMode;
  fieldTrackNow?: boolean;
  locationStatus?: LocationStatus;
  locationUpdatedAt?: string;
  lastLat?: number;
  lastLng?: number;
  lastAccuracyM?: number;
  lastAddress?: string;
  lastBatteryPct?: number;
}

export type BreakType = 'morning_break' | 'lunch' | 'evening_break';

export interface BreakEntry {
  id: string;
  type: BreakType;
  label: string;
  startTime: string; // ISO
  endTime?: string; // ISO
}

export interface AttendanceRecord {
  id: string;
  userId: string;
  userName: string;
  date: string; // YYYY-MM-DD
  checkInTime: string; // ISO
  checkOutTime?: string; // ISO
  isLate: boolean;
  autoCheckedOut?: boolean;
  breaks: BreakEntry[];
}

export type InvoiceRequestStatus = 'pending' | 'uploaded' | 'sent';

export interface InvoiceRequest {
  id: string;
  leadId: string;
  customerName: string;
  customerPhone: string;
  customerEmail?: string;
  amountLabel: string;
  paymentRef?: string;
  paymentScreenshotUrl?: string;
  paymentScreenshotName?: string;
  notes?: string;
  requestedById: string;
  requestedByName: string;
  status: InvoiceRequestStatus;
  invoiceUrl?: string;
  invoiceFileName?: string;
  uploadedBy?: string;
  sentBy?: string;
  sentAt?: string;
  archivedAt?: string;
  archivedBy?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ShopVisitProof {
  id: string;
  userId: string;
  userName: string;
  leadId?: string;
  siteVisitId?: string;
  shopName: string;
  contactNumber?: string;
  outcome?: RunoDisposition;
  notes?: string;
  photoUrl: string;
  lat: number;
  lng: number;
  accuracyM?: number;
  addressText?: string;
  distanceFromTargetM?: number;
  verificationStatus: 'verified' | 'nearby' | 'mismatch' | 'mock_flagged';
  isMockLocation: boolean;
  captureSource: 'android_camera' | 'web_camera';
  capturedAtClient?: string;
  serverVerifiedAt: string;
  createdAt: string;
}

export type SiteVisitStatus = 'scheduled' | 'completed' | 'rescheduled' | 'no_show' | 'cancelled';

export interface SiteVisit {
  id: string;
  leadId: string;
  customerName: string;
  customerPhone: string;
  propertyInterest?: string;
  visitDate: string; // YYYY-MM-DD (IST)
  visitTime: string; // HH:mm
  locationAddress?: string;
  locationUrl?: string;
  locationNotes?: string;
  assignedToId: string;
  assignedToName: string;
  assignedById: string;
  assignedByName: string;
  status: SiteVisitStatus;
  completionOutcome?: RunoDisposition;
  feedbackNotes?: string;
  completedByName?: string;
  completedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface LocationPingEntry {
  id: number;
  userId: string;
  lat: number;
  lng: number;
  accuracyM?: number;
  addressText?: string;
  batteryPct?: number;
  eventType: 'ping' | 'gps_off' | 'gps_on' | 'mock_detected' | 'checkin_pin' | 'shop_visit';
  isMock: boolean;
  recordedAt: string;
}

export interface DailyRouteSummary {
  userId: string;
  pingCount: number;
  distanceMeters: number;
  durationMinutes: number;
  startAt?: string;
  endAt?: string;
  startAddress?: string;
  endAddress?: string;
  startLat?: number;
  startLng?: number;
  endLat?: number;
  endLng?: number;
  stopCount: number;
}

export interface TeamRouteTrail {
  userId: string;
  points: { lat: number; lng: number; recordedAt: string }[];
}

export type PropertyListingMode = 'rent' | 'lease' | 'sale';
export type PropertyListingStatus = 'available' | 'shortlisted' | 'rented';

export interface PropertyListing {
  id: string;
  title: string;
  locality: string;
  city: string;
  propertyType: string;
  bhk: string;
  listingMode: PropertyListingMode;
  monthlyRent: number;
  deposit: number;
  maintenanceText?: string;
  areaSqft?: number;
  furnishing?: string;
  facing?: string;
  parking?: string;
  portalName: string;
  listingUrl?: string;
  ownerName?: string;
  ownerPhone?: string;
  highlights?: string;
  photos: string[];
  status: PropertyListingStatus;
  addedBy?: string;
  createdAt: string;
  updatedAt: string;
}

export type TeamChatSenderRole = 'ai_coach' | 'super_admin' | 'admin' | 'manager' | 'employee';

export interface TeamChatMessage {
  id: string;
  agentId: string;
  agentName: string;
  leadId?: string;
  leadName?: string;
  leadPhone?: string;
  senderRole: TeamChatSenderRole;
  senderName: string;
  title?: string;
  message: string;
  actionHint?: string;
  readByAgent: boolean;
  readByAdmin: boolean;
  dedupeKey?: string;
  createdAt: string;
}
