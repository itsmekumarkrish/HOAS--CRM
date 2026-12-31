/**
 * Central white-label branding, subscription kill-switch, and device access policy.
 * All defaults preserve the original HOAS- CRM experience so existing deployments
 * continue working unchanged while new SaaS client deployments override via env vars.
 */

const rawShortName = (process.env.NEXT_PUBLIC_SHORT_NAME || 'HOAS').trim() || 'HOAS';
const rawAppName = (process.env.NEXT_PUBLIC_APP_NAME || `${rawShortName}- CRM`).trim();
const isSecureStayBrand = `${rawShortName} ${rawAppName}`
  .toLowerCase()
  .replace(/[^a-z0-9]/g, '')
  .includes('securestay');
const isHoasBrand =
  rawShortName.toLowerCase() === 'hoas' || rawAppName.toLowerCase().includes('hoas');
const customLogoEnv = (process.env.NEXT_PUBLIC_LOGO_URL || '').trim();

export const INDUSTRY_KEY: 'real_estate' | 'software' =
  (process.env.NEXT_PUBLIC_CRM_INDUSTRY || 'real_estate').trim().toLowerCase() === 'software'
    ? 'software'
    : 'real_estate';

export const IS_SOFTWARE_SALES = INDUSTRY_KEY === 'software';

export const INDUSTRY_UI = IS_SOFTWARE_SALES
  ? {
      isSoftware: true,
      visitPlural: 'Demos',
      visitPluralLower: 'demos',
      visitSingular: 'Demo',
      visitHeading: 'Scheduled Demos & Meetings',
      visitMyHeading: 'My Scheduled Demos',
      visitTeamSubtitle: 'Track product demo assignments and post-demo closing feedback',
      visitMySubtitle: 'Update demo outcome and prospect feedback right after the session',
      visitEmptyPending: 'No pending demos or meetings scheduled.',
      visitEmptyCompleted: 'No completed demo reports yet.',
      visitEmptyBucket: 'No demos scheduled yet.',
      visitModalCreate: 'Schedule & Assign Demo',
      visitModalEdit: 'Reassign / Edit Demo',
      visitModalUpdate: 'Update Demo Status',
      visitModalCreateSub: 'Assignee gets an instant phone alert & demo reminder',
      visitModalAssignLabel: 'Assign Demo To Employee',
      visitModalSaveBtn: 'Assign Demo',
      visitModalResultLabel: 'Demo Result *',
      visitModalUpdateBtn: 'Save Demo Report',
      visitProductLabel: 'Software / Product Plan',
      visitProductPlaceholder: 'e.g. CRM Pro · 15 Users / ERP Suite',
      visitLocationLabel: 'Meeting Link or Client Office',
      visitLocationPlaceholder: 'Google Meet / Zoom link or client office...',
      visitUrlPlaceholder: 'Paste Meet / Zoom / Maps link (https://...)',
      visitNotesLabel: 'Demo Agenda & Requirements',
      visitNotesPlaceholder: 'Modules to demonstrate, team size, attendees...',
      visitOpenLinkLabel: 'Open Link',
      visitDefaultLinkLabel: 'Meeting / Map Link',
      leadInterestLabel: 'Software / Plan',
      leadInterestPlaceholder: 'e.g. CRM Pro · 10 Users',
      leadInterestCardPrefix: 'Plan:',
      leadBudgetLabel: 'Deal Value / Budget',
      leadBudgetPlaceholder: 'e.g. ₹25,000 / yr',
      leadBudgetCardPrefix: 'Deal:',
      inquiryNoun: 'software enquiry',
      postCallSources: [
        'Direct Call',
        'Website / Demo',
        'LinkedIn',
        'Meta / FB Ads',
        'Google Ads',
        'WhatsApp',
        'Referral',
        'Cold Outreach',
        'Other',
      ] as const,
      bulkSources: [
        'Google Sheet',
        'Website / Demo',
        'LinkedIn',
        'Meta Ads',
        'Google Ads',
        'Referral',
        'Direct Call',
        'Other',
      ] as const,
      bulkPastePlaceholder:
        'Select rows in Google Sheets and paste here (Ctrl+V / Cmd+V):\nName\tPhone\tSource\tProduct / Plan\tDeal Value\nRahul Verma\t9845011223\tWebsite\tCRM Pro - 15 Seats\t₹45,000/yr',
      quickNotes: [
        'Asked for live demo',
        'Send pricing & proposal',
        'Sent brochure on WhatsApp',
        'Evaluating with team / manager',
        'Call back tomorrow',
        'Busy right now — call later',
        'Already using another software',
      ] as const,
      checklist: [
        { title: '1. Need & Current Tool:', text: 'Team size, current software/Excel workflow, and main pain points.' },
        { title: '2. Plan & Budget:', text: 'Required modules/seats, billing preference (monthly/annual), and budget.' },
        { title: '3. Next Step:', text: 'Lock a clear Product Demo slot or Follow-up date & time before hanging up.' },
        { title: '4. Closure:', text: 'Capture payment proof & reference ID to issue the GST invoice & account license.' },
      ] as const,
      dispositions: {
        interested_hot: 'Interested / Hot',
        site_visit_scheduled: 'Demo / Meeting',
        follow_up: 'Call Back / Follow-up',
        rnr: 'RNR (No Answer)',
        busy: 'Busy / Call Later',
        budget_mismatch: 'Competitor / Budget Fit',
        not_interested: 'Not Interested / Junk',
        closed_won: 'Closed Won / Paid',
      },
      initialTags: [
        'Demo Requested',
        'Proposal Sent',
        '10+ Users / Team',
        'Free Trial Active',
        'Decision Maker Spoke',
        'Using Competitor',
        'Deal Paid',
      ],
      defaultWhatsAppGreeting:
        `Hello! Reaching out from ${rawShortName} regarding your software inquiry. When is a good time for a quick demo?`,
      brochureTemplateText: `Hi, please find the ${rawShortName} software brochure & features overview here: ${(process.env.NEXT_PUBLIC_WHATSAPP_BROCHURE_URL || '[link]').trim()}`,
      locationTemplateText: `Hi, you can book or join our quick product demo using this link: ${(process.env.NEXT_PUBLIC_WHATSAPP_LOCATION_URL || '[demo-link]').trim()}`,
      locationTemplateLabel: 'Demo Link',
      planTemplateText: `Hi, please find our ${rawShortName} software pricing & plan details here: ${(process.env.NEXT_PUBLIC_WHATSAPP_PAYMENT_PLAN_URL || '[link]').trim()}`,
      planTemplateLabel: 'Pricing Plan',
    }
  : {
      isSoftware: false,
      visitPlural: 'Visits',
      visitPluralLower: 'visits',
      visitSingular: 'Site Visit',
      visitHeading: 'Assigned Site Visits',
      visitMyHeading: 'My Assigned Site Visits',
      visitTeamSubtitle: 'Track field visit assignments and post-visit completion feedback across the team',
      visitMySubtitle: 'Update status and customer feedback right after completing your assigned site visit',
      visitEmptyPending: 'No pending site visits scheduled.',
      visitEmptyCompleted: 'No completed visit reports yet.',
      visitEmptyBucket: 'No site visits scheduled yet.',
      visitModalCreate: 'Schedule & Assign Site Visit',
      visitModalEdit: 'Reassign / Edit Site Visit',
      visitModalUpdate: 'Update Site Visit Status',
      visitModalCreateSub: 'Assignee gets an instant phone alert & visit alarm',
      visitModalAssignLabel: 'Assign Visit To Employee',
      visitModalSaveBtn: 'Assign Site Visit',
      visitModalResultLabel: 'Visit Result *',
      visitModalUpdateBtn: 'Save Visit Report',
      visitProductLabel: 'Project / Property',
      visitProductPlaceholder: isHoasBrand
        ? 'e.g. Keyown Habitat - 3 BHK / Plot'
        : `e.g. ${rawShortName} - 3 BHK / Plot`,
      visitLocationLabel: 'Visit Location (Visible to Employee)',
      visitLocationPlaceholder: isHoasBrand
        ? 'Site address or landmark (e.g. Keyown Greens Main Gate)'
        : `Site address or landmark (e.g. ${rawShortName} Main Gate)`,
      visitUrlPlaceholder: 'Paste Google Maps share link (https://maps.app.goo.gl/...)',
      visitNotesLabel: 'Pickup / Location Instructions',
      visitNotesPlaceholder: 'Meeting point, gate details, customer preferences...',
      visitOpenLinkLabel: 'Open Map',
      visitDefaultLinkLabel: 'Google Maps Location',
      leadInterestLabel: 'Current Stay & Rent',
      leadInterestPlaceholder: 'e.g. Rented · ₹20k/mo',
      leadInterestCardPrefix: 'Stay:',
      leadBudgetLabel: 'Family Income / Mo',
      leadBudgetPlaceholder: 'e.g. ₹85,000/mo',
      leadBudgetCardPrefix: 'Income:',
      inquiryNoun: 'property enquiry',
      postCallSources: [
        'Direct Call',
        '99acres',
        'MagicBricks',
        'Housing.com',
        'Meta / FB Ads',
        'Google Ads',
        'Justdial',
        'Referral',
        'Other',
      ] as const,
      bulkSources: [
        'Google Sheet',
        '99acres',
        'MagicBricks',
        'Housing',
        'Meta Ads',
        'Referral',
        'Direct Call',
        'Other',
      ] as const,
      bulkPastePlaceholder:
        'Select rows in Google Sheets and paste here (Ctrl+V / Cmd+V):\nName\tPhone\tSource\tProperty\tBudget\nRahul Sharma\t9845011223\t99acres\t3BHK Mysuru Rd\t85L',
      quickNotes: [
        'Confirmed site visit',
        'Needs home loan check',
        'Asked for brochure / floor plan',
        'Call back tomorrow',
        'Busy right now — call later',
        'Not looking right now',
      ] as const,
      checklist: [
        { title: '1. Requirement:', text: 'Understand preferred locality, configuration (plot / villa / flat), purpose, and timeline.' },
        { title: '2. Budget & Eligibility:', text: 'Confirm budget range, down-payment readiness, and home-loan / CIBIL / income requirements if applicable.' },
        { title: '3. Next Step:', text: 'Lock a clear Site Visit slot or Follow-up date & time before disconnecting.' },
        { title: '4. Closure:', text: 'Capture payment/booking proof and reference number to request an accounts invoice.' },
      ] as const,
      dispositions: {
        interested_hot: 'Interested / Hot',
        site_visit_scheduled: 'Site Visit',
        follow_up: 'Call Back Later / Follow-up',
        rnr: 'RNR (Ringing No Response)',
        busy: 'Busy / Disconnected',
        budget_mismatch: 'Already Owns / Low Eligibility',
        not_interested: 'Not Interested / Junk',
        closed_won: 'Deal Paid / Closed',
      },
      initialTags: [
        'Staying on Rent',
        '₹20k+ Monthly Rent',
        '3-Mo Docs Ready',
        'Site Visit Scheduled',
        'Bank Offer Comparison',
        'Existing EMIs',
        'Deal Paid',
        'Early Loan Closure',
        '99acres Lead',
        'MagicBricks Lead',
        'Housing.com',
        'Meta FB Ads',
        'Spam',
      ],
      defaultWhatsAppGreeting:
        `Hello! Reaching out from ${rawShortName} regarding your property inquiry. How may I assist you today?`,
      brochureTemplateText: `Hi, please find the ${rawShortName} project brochure here: ${(process.env.NEXT_PUBLIC_WHATSAPP_BROCHURE_URL || '[link]').trim()}`,
      locationTemplateText: `Hi, here is our project location: ${(process.env.NEXT_PUBLIC_WHATSAPP_LOCATION_URL || (isHoasBrand ? 'https://maps.google.com/?q=HOAS+Habitat' : `https://maps.google.com/?q=${encodeURIComponent(rawShortName)}`)).trim()}`,
      locationTemplateLabel: 'Location',
      planTemplateText: `Hi, please find our flexible payment plan details here: ${(process.env.NEXT_PUBLIC_WHATSAPP_PAYMENT_PLAN_URL || '[link]').trim()}`,
      planTemplateLabel: 'Payment Plan',
    };

export const BRAND = {
  appName: rawAppName,
  shortName: rawShortName,
  isSecureStay: isSecureStayBrand,
  isHoas: isHoasBrand,
  crmLabel: `${rawShortName} CRM`,
  tagline: (process.env.NEXT_PUBLIC_APP_TAGLINE || 'Telecalling & Lead Management').trim(),
  logoUrl: customLogoEnv || (isSecureStayBrand ? '/logos/securestay-logo.png' : ''),
  icon192Url: isSecureStayBrand ? '/logos/securestay-192.png' : '/icon-192.png',
  icon512Url: isSecureStayBrand ? '/logos/securestay-512.png' : '/icon-512.png',
  faviconUrl: isSecureStayBrand ? '/logos/securestay-favicon.ico' : '/favicon.ico',
  exportPrefix: rawShortName.replace(/[^a-zA-Z0-9_-]/g, '') || 'CRM',
  brochureUrl: (process.env.NEXT_PUBLIC_WHATSAPP_BROCHURE_URL || '[link]').trim(),
  locationUrl: (
    process.env.NEXT_PUBLIC_WHATSAPP_LOCATION_URL || 'https://maps.google.com/?q=HOAS+Habitat'
  ).trim(),
  paymentPlanUrl: (process.env.NEXT_PUBLIC_WHATSAPP_PAYMENT_PLAN_URL || '[link]').trim(),
  apkDownloadUrl: (
    process.env.NEXT_PUBLIC_APK_DOWNLOAD_URL ||
    'https://github.com/itsmekumarkrish/HOAS--CRM/releases/download/latest/hoas-crm-app.apk'
  ).trim(),
  driveBackupFolderName: (
    process.env.NEXT_PUBLIC_DRIVE_FOLDER_NAME || `${rawShortName} CRM Backups`
  ).trim(),
  driveSheetName: (
    process.env.NEXT_PUBLIC_DRIVE_SHEET_NAME || `${rawShortName} CRM Live Data`
  ).trim(),
  supportContact: (
    process.env.NEXT_PUBLIC_SUPPORT_CONTACT || 'your platform administrator'
  ).trim(),
} as const;

export interface SubscriptionState {
  active: boolean;
  reason: string;
}

const LICENSE_CACHE_TTL_MS = 45_000;
let cachedLicenseState: { checkedAt: number; state: SubscriptionState } | null = null;

export function getLocalSubscriptionState(): SubscriptionState {
  const rawStatus = (
    process.env.SERVICE_STATUS ||
    process.env.NEXT_PUBLIC_SERVICE_STATUS ||
    'active'
  )
    .trim()
    .toLowerCase();

  const customReason = (process.env.SERVICE_SUSPENDED_REASON || '').trim();

  if (
    rawStatus === 'suspended' ||
    rawStatus === 'paused' ||
    rawStatus === 'inactive' ||
    rawStatus === 'disabled' ||
    rawStatus === 'stopped' ||
    rawStatus === 'false'
  ) {
    return {
      active: false,
      reason:
        customReason ||
        'Your subscription service has been paused. Please complete renewal payment to restore CRM and Android app access.',
    };
  }

  const expiresRaw = (
    process.env.SERVICE_EXPIRES_AT ||
    process.env.NEXT_PUBLIC_SERVICE_EXPIRES_AT ||
    ''
  ).trim();
  if (expiresRaw) {
    const expiresMs = Date.parse(expiresRaw);
    if (Number.isFinite(expiresMs) && Date.now() > expiresMs) {
      return {
        active: false,
        reason:
          customReason ||
          'Your CRM subscription validity period has expired. Please renew to restore access.',
      };
    }
  }

  return { active: true, reason: '' };
}

export async function getLiveSubscriptionState(): Promise<SubscriptionState> {
  const local = getLocalSubscriptionState();
  if (!local.active) return local;

  const remoteUrl = (process.env.LICENSE_CHECK_URL || '').trim();
  if (!remoteUrl) return local;

  const now = Date.now();
  if (cachedLicenseState && now - cachedLicenseState.checkedAt < LICENSE_CACHE_TTL_MS) {
    return cachedLicenseState.state;
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3000);
    const res = await fetch(remoteUrl, {
      method: 'GET',
      cache: 'no-store',
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (res.ok) {
      const data = (await res.json()) as {
        active?: boolean;
        status?: string;
        reason?: string;
        expiresAt?: string;
      };
      const statusLower = String(data.status || '').trim().toLowerCase();
      const expired =
        data.expiresAt && Number.isFinite(Date.parse(data.expiresAt))
          ? Date.now() > Date.parse(data.expiresAt)
          : false;
      const isSuspended =
        data.active === false ||
        statusLower === 'suspended' ||
        statusLower === 'paused' ||
        expired;

      const state: SubscriptionState = isSuspended
        ? {
            active: false,
            reason:
              (data.reason || '').trim() ||
              'Your subscription service has been paused. Please contact support to renew.',
          }
        : { active: true, reason: '' };

      cachedLicenseState = { checkedAt: now, state };
      return state;
    }
  } catch {
    // Keep last known good or fail open on transient network hiccup unless LICENSE_FAIL_CLOSED=true
    if (
      cachedLicenseState &&
      (process.env.LICENSE_FAIL_CLOSED || '').trim().toLowerCase() === 'true'
    ) {
      return cachedLicenseState.state;
    }
  }

  return local;
}

export function isEnforceApkOnly(): boolean {
  const val = (
    process.env.ENFORCE_APK_ONLY ||
    process.env.NEXT_PUBLIC_ENFORCE_APK_ONLY ||
    'false'
  )
    .trim()
    .toLowerCase();
  return val === 'true' || val === '1' || val === 'yes';
}

export function getExpectedAppClientKey(): string {
  return (process.env.CRM_APP_CLIENT_KEY || '').trim();
}
