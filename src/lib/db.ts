import { neon } from '@neondatabase/serverless';
import { Pool } from 'pg';
import {
  AttendanceRecord,
  BgSyncStatus,
  BreakEntry,
  CallAiAnalysis,
  CallLog,
  CRMUser,
  FieldTrackingMode,
  InvoiceRequest,
  InvoiceRequestStatus,
  Lead,
  LocationPingEntry,
  LocationStatus,
  PresenceStatus,
  PropertyListing,
  PropertyListingMode,
  PropertyListingStatus,
  RunoDisposition,
  ShopVisitProof,
  SiteVisit,
  SiteVisitStatus,
  TeamChatMessage,
  TeamChatSenderRole,
  UserRole,
} from '@/types/crm';
import { SECURE_STAY_SEED_PROPERTIES } from '@/lib/propertiesSeed';
import { BRAND } from '@/lib/tenantConfig';
import { INITIAL_USERS } from '@/lib/mockData';
import {
  decryptPasswordForAdmin,
  encryptPasswordForAdmin,
  hashPassword,
} from '@/lib/password';
import { isSuperAdminUser, resolveManagerPermissions, sanitizeManagedAgentIds } from '@/lib/permissions';

export type SqlClient = (
  strings: TemplateStringsArray,
  ...values: unknown[]
) => Promise<Record<string, unknown>[]>;

let _sql: SqlClient | null = null;
let _sqlConnKey: string | null = null;
let _schemaPromise: Promise<void> | null = null;

const globalForPg = globalThis as typeof globalThis & {
  __hoasPgPool?: Pool;
  __hoasPgConnStr?: string;
};

function getConnectionString(): string | undefined {
  const raw =
    process.env.SUPABASE_DB_URL ||
    process.env.DATABASE_URL ||
    process.env.POSTGRES_URL;
  const trimmed = raw?.trim();
  return trimmed || undefined;
}

function isNeonUrl(connStr: string): boolean {
  try {
    return new URL(connStr).hostname.toLowerCase().endsWith('.neon.tech');
  } catch {
    return connStr.toLowerCase().includes('.neon.tech');
  }
}

function buildPgPoolConfig(connStr: string): {
  connectionString: string;
  max: number;
  idleTimeoutMillis: number;
  connectionTimeoutMillis: number;
  ssl?: { rejectUnauthorized: boolean };
} {
  let cleanConnStr = connStr;
  let useSsl = true;
  try {
    const parsed = new URL(connStr);
    const host = parsed.hostname.toLowerCase();
    const sslMode = (parsed.searchParams.get('sslmode') || '').toLowerCase();
    if (host === 'localhost' || host === '127.0.0.1' || sslMode === 'disable') {
      useSsl = false;
    } else if (parsed.searchParams.has('sslmode')) {
      // Let node-postgres use the explicit { rejectUnauthorized: false } object for cloud poolers
      parsed.searchParams.delete('sslmode');
      cleanConnStr = parsed.toString();
    }
  } catch {
    // Keep raw connection string if URL parsing fails
  }

  return {
    connectionString: cleanConnStr,
    max: 10,
    idleTimeoutMillis: 20_000,
    connectionTimeoutMillis: 10_000,
    ...(useSsl ? { ssl: { rejectUnauthorized: false } } : {}),
  };
}

export function hasDatabaseConfigured(): boolean {
  return Boolean(getConnectionString());
}

export function getSql(): SqlClient {
  const connStr = getConnectionString();
  if (!connStr) {
    throw new Error('DATABASE_URL is not configured');
  }

  if (_sql && _sqlConnKey === connStr) {
    return _sql;
  }

  if (isNeonUrl(connStr)) {
    const neonFn = neon(connStr);
    _sql = (strings, ...values) =>
      neonFn(strings, ...values) as Promise<Record<string, unknown>[]>;
  } else {
    if (!globalForPg.__hoasPgPool || globalForPg.__hoasPgConnStr !== connStr) {
      if (globalForPg.__hoasPgPool) {
        void globalForPg.__hoasPgPool.end().catch(() => {});
      }
      globalForPg.__hoasPgPool = new Pool(buildPgPoolConfig(connStr));
      globalForPg.__hoasPgConnStr = connStr;
    }
    const pool = globalForPg.__hoasPgPool;
    _sql = async (strings, ...values) => {
      let text = strings[0] ?? '';
      const params: unknown[] = [];
      for (let i = 0; i < values.length; i += 1) {
        const val = values[i];
        params.push(val === undefined ? null : val);
        text += `$${i + 1}${strings[i + 1] ?? ''}`;
      }
      const res = await pool.query(text, params);
      return res.rows as Record<string, unknown>[];
    };
  }

  _sqlConnKey = connStr;
  return _sql;
}

export async function ensureDbReady(): Promise<void> {
  if (!hasDatabaseConfigured()) return;
  if (_schemaPromise) return _schemaPromise;

  _schemaPromise = (async () => {
    const sql = getSql();

    await sql`
      CREATE TABLE IF NOT EXISTS crm_users (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        username TEXT NOT NULL UNIQUE,
        password TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT 'employee',
        avatar TEXT NOT NULL DEFAULT 'US',
        target_calls INTEGER NOT NULL DEFAULT 100,
        is_active BOOLEAN NOT NULL DEFAULT true,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `;

    await sql`
      CREATE TABLE IF NOT EXISTS crm_leads (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        phone TEXT NOT NULL,
        email TEXT,
        property_interest TEXT NOT NULL DEFAULT '',
        budget TEXT NOT NULL DEFAULT '',
        disposition TEXT,
        status TEXT DEFAULT 'new',
        source TEXT NOT NULL DEFAULT 'Direct Call',
        assigned_agent TEXT NOT NULL,
        tags JSONB NOT NULL DEFAULT '[]'::jsonb,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        last_call_timestamp TIMESTAMPTZ,
        next_follow_up JSONB,
        has_recording BOOLEAN NOT NULL DEFAULT false,
        total_calls_count INTEGER NOT NULL DEFAULT 0
      )
    `;

    await sql`
      CREATE TABLE IF NOT EXISTS crm_calls (
        id TEXT PRIMARY KEY,
        lead_id TEXT,
        caller_number TEXT NOT NULL,
        caller_name TEXT,
        callee_number TEXT NOT NULL,
        callee_name TEXT,
        call_type TEXT NOT NULL,
        duration_seconds INTEGER NOT NULL DEFAULT 0,
        ring_duration_seconds INTEGER NOT NULL DEFAULT 0,
        timestamp TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        disposition TEXT,
        next_follow_up_date TEXT,
        next_follow_up_time TEXT,
        note TEXT,
        tags JSONB NOT NULL DEFAULT '[]'::jsonb,
        is_attended BOOLEAN NOT NULL DEFAULT true,
        agent_id TEXT NOT NULL,
        agent_name TEXT NOT NULL,
        sim_slot SMALLINT NOT NULL DEFAULT 1,
        recording_url TEXT,
        has_recording BOOLEAN NOT NULL DEFAULT false,
        device_id TEXT
      )
    `;

    await sql`
      ALTER TABLE crm_calls
      ADD COLUMN IF NOT EXISTS ring_duration_seconds INTEGER NOT NULL DEFAULT 0
    `;
    await sql`
      ALTER TABLE crm_calls
      ADD COLUMN IF NOT EXISTS ai_analysis JSONB
    `;
    await sql`
      ALTER TABLE crm_calls
      ADD COLUMN IF NOT EXISTS ai_analyzed_at TIMESTAMPTZ
    `;

    await sql`
      ALTER TABLE crm_users
      ADD COLUMN IF NOT EXISTS live_status TEXT NOT NULL DEFAULT 'offline'
    `;

    await sql`
      ALTER TABLE crm_users
      ADD COLUMN IF NOT EXISTS last_seen_at TIMESTAMPTZ
    `;

    await sql`ALTER TABLE crm_users ADD COLUMN IF NOT EXISTS phone TEXT`;
    await sql`ALTER TABLE crm_users ADD COLUMN IF NOT EXISTS email TEXT`;
    await sql`ALTER TABLE crm_users ADD COLUMN IF NOT EXISTS designation TEXT`;
    await sql`ALTER TABLE crm_users ADD COLUMN IF NOT EXISTS photo_url TEXT`;
    await sql`ALTER TABLE crm_users ADD COLUMN IF NOT EXISTS work_sim_slot SMALLINT NOT NULL DEFAULT 0`;
    await sql`ALTER TABLE crm_users ADD COLUMN IF NOT EXISTS admin_enc_password TEXT`;
    await sql`ALTER TABLE crm_users ADD COLUMN IF NOT EXISTS permissions JSONB NOT NULL DEFAULT '{}'::jsonb`;
    await sql`ALTER TABLE crm_users ADD COLUMN IF NOT EXISTS managed_agent_ids JSONB NOT NULL DEFAULT '[]'::jsonb`;
    await sql`ALTER TABLE crm_users ADD COLUMN IF NOT EXISTS bg_sync_status TEXT NOT NULL DEFAULT 'unknown'`;
    await sql`ALTER TABLE crm_users ADD COLUMN IF NOT EXISTS bg_sync_updated_at TIMESTAMPTZ`;
    await sql`ALTER TABLE crm_users ADD COLUMN IF NOT EXISTS field_tracking_mode TEXT NOT NULL DEFAULT 'off'`;
    await sql`ALTER TABLE crm_users ADD COLUMN IF NOT EXISTS field_track_now BOOLEAN NOT NULL DEFAULT FALSE`;
    await sql`ALTER TABLE crm_users ADD COLUMN IF NOT EXISTS location_status TEXT NOT NULL DEFAULT 'unknown'`;
    await sql`ALTER TABLE crm_users ADD COLUMN IF NOT EXISTS location_updated_at TIMESTAMPTZ`;
    await sql`ALTER TABLE crm_users ADD COLUMN IF NOT EXISTS leads_assign_enabled BOOLEAN NOT NULL DEFAULT FALSE`;
    await sql`
      UPDATE crm_users
      SET target_calls = 0
      WHERE role = 'admin' AND (LOWER(username) = 'admin' OR id = 'admin-1') AND target_calls <> 0
    `;
    await sql`ALTER TABLE crm_users ADD COLUMN IF NOT EXISTS last_lat DOUBLE PRECISION`;
    await sql`ALTER TABLE crm_users ADD COLUMN IF NOT EXISTS last_lng DOUBLE PRECISION`;
    await sql`ALTER TABLE crm_users ADD COLUMN IF NOT EXISTS last_accuracy_m INTEGER`;
    await sql`ALTER TABLE crm_users ADD COLUMN IF NOT EXISTS last_address TEXT`;
    await sql`ALTER TABLE crm_users ADD COLUMN IF NOT EXISTS last_battery_pct SMALLINT`;

    await sql`
      CREATE TABLE IF NOT EXISTS crm_location_pings (
        id BIGSERIAL PRIMARY KEY,
        user_id TEXT NOT NULL,
        lat DOUBLE PRECISION NOT NULL,
        lng DOUBLE PRECISION NOT NULL,
        accuracy_m INTEGER,
        address_text TEXT,
        battery_pct SMALLINT,
        event_type TEXT NOT NULL DEFAULT 'ping',
        is_mock BOOLEAN NOT NULL DEFAULT FALSE,
        recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `;

    await sql`
      CREATE TABLE IF NOT EXISTS crm_shop_visits (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        user_name TEXT NOT NULL,
        lead_id TEXT,
        site_visit_id TEXT,
        shop_name TEXT NOT NULL,
        contact_number TEXT,
        outcome TEXT,
        notes TEXT,
        photo_url TEXT NOT NULL,
        lat DOUBLE PRECISION NOT NULL,
        lng DOUBLE PRECISION NOT NULL,
        accuracy_m INTEGER,
        address_text TEXT,
        distance_from_target_m INTEGER,
        verification_status TEXT NOT NULL DEFAULT 'verified',
        is_mock_location BOOLEAN NOT NULL DEFAULT FALSE,
        capture_source TEXT NOT NULL DEFAULT 'android_camera',
        captured_at_client TIMESTAMPTZ,
        server_verified_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `;

    await sql`
      ALTER TABLE crm_calls
      ADD COLUMN IF NOT EXISTS trust_score INTEGER
    `;

    await sql`
      ALTER TABLE crm_leads
      ADD COLUMN IF NOT EXISTS trust_score INTEGER
    `;

    // Reconcile stale seeded total_calls_count values against real crm_calls rows
    await sql`
      UPDATE crm_leads l
      SET total_calls_count = COALESCE((
        SELECT COUNT(*)::int
        FROM crm_calls c
        WHERE RIGHT(REGEXP_REPLACE(c.caller_number, '[^0-9]', '', 'g'), 10) =
              RIGHT(REGEXP_REPLACE(l.phone, '[^0-9]', '', 'g'), 10)
      ), 0)
      WHERE l.id IN ('lead-1','lead-2','lead-3','lead-4','lead-5','lead-6','lead-7','lead-8')
    `;

    await sql`
      CREATE TABLE IF NOT EXISTS crm_attendance (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        user_name TEXT NOT NULL,
        date TEXT NOT NULL,
        check_in_time TIMESTAMPTZ NOT NULL,
        check_out_time TIMESTAMPTZ,
        is_late BOOLEAN NOT NULL DEFAULT false,
        auto_checked_out BOOLEAN NOT NULL DEFAULT false,
        breaks JSONB NOT NULL DEFAULT '[]'::jsonb
      )
    `;
    await sql`ALTER TABLE crm_attendance ADD COLUMN IF NOT EXISTS auto_checked_out BOOLEAN NOT NULL DEFAULT false`;

    await sql`
      CREATE TABLE IF NOT EXISTS crm_sync_meta (
        key TEXT PRIMARY KEY,
        version_ms BIGINT NOT NULL DEFAULT 0
      )
    `;

    await sql`
      CREATE TABLE IF NOT EXISTS crm_invoice_requests (
        id TEXT PRIMARY KEY,
        lead_id TEXT NOT NULL,
        customer_name TEXT NOT NULL,
        customer_phone TEXT NOT NULL,
        customer_email TEXT,
        amount_label TEXT NOT NULL DEFAULT 'Booking / Payment',
        payment_ref TEXT,
        notes TEXT,
        requested_by_id TEXT NOT NULL,
        requested_by_name TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending',
        invoice_url TEXT,
        invoice_file_name TEXT,
        uploaded_by TEXT,
        sent_by TEXT,
        sent_at TIMESTAMPTZ,
        archived_at TIMESTAMPTZ,
        archived_by TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `;

    // Paid leads (₹9,999 Subscription Paid) represent verified 100% customer trust rather than 0%
    await sql`
      UPDATE crm_leads
      SET trust_score = 100
      WHERE disposition = 'closed_won' AND (trust_score IS NULL OR trust_score = 0)
    `;

    // Purge any legacy synced Super Admin calls across both Keyown & SecureStay deployments
    const purgedSuperCalls = (await sql`
      DELETE FROM crm_calls c
      WHERE c.agent_id = 'admin-1'
         OR EXISTS (
           SELECT 1 FROM crm_users u
           WHERE u.role = 'admin'
             AND (LOWER(u.username) = 'admin' OR u.id = 'admin-1')
             AND (
               c.agent_id = u.id
               OR LOWER(TRIM(COALESCE(c.agent_name, ''))) = LOWER(TRIM(COALESCE(u.name, '')))
             )
         )
      RETURNING RIGHT(REGEXP_REPLACE(c.caller_number, '[^0-9]', '', 'g'), 10) AS phone10
    `) as { phone10?: string }[];

    if (purgedSuperCalls.length > 0) {
      const affectedPhones = Array.from(
        new Set(
          purgedSuperCalls
            .map((r) => String(r.phone10 || ''))
            .filter((p) => p.length >= 7)
        )
      );
      if (affectedPhones.length > 0) {
        await sql`
          UPDATE crm_leads l
          SET total_calls_count = COALESCE((
            SELECT COUNT(*)::int FROM crm_calls c
            WHERE RIGHT(REGEXP_REPLACE(c.caller_number, '[^0-9]', '', 'g'), 10) =
                  RIGHT(REGEXP_REPLACE(l.phone, '[^0-9]', '', 'g'), 10)
          ), 0)
          WHERE RIGHT(REGEXP_REPLACE(l.phone, '[^0-9]', '', 'g'), 10) = ANY(${affectedPhones})
        `;
      }
    }

    // Clear broken local browser blob: URLs that were previously saved before cloud upload hardening
    await sql`
      UPDATE crm_calls
      SET recording_url = NULL, has_recording = false
      WHERE recording_url LIKE 'blob:%'
    `;
    await sql`
      UPDATE crm_leads l
      SET has_recording = false
      WHERE l.has_recording = true
        AND NOT EXISTS (
          SELECT 1 FROM crm_calls c
          WHERE RIGHT(REGEXP_REPLACE(c.caller_number, '[^0-9]', '', 'g'), 10) =
                RIGHT(REGEXP_REPLACE(l.phone, '[^0-9]', '', 'g'), 10)
            AND c.has_recording = true
        )
    `;

    await sql`ALTER TABLE crm_leads ADD COLUMN IF NOT EXISTS payment_ref TEXT`;
    await sql`ALTER TABLE crm_leads ADD COLUMN IF NOT EXISTS payment_screenshot_url TEXT`;
    await sql`ALTER TABLE crm_leads ADD COLUMN IF NOT EXISTS payment_screenshot_name TEXT`;
    await sql`ALTER TABLE crm_invoice_requests ADD COLUMN IF NOT EXISTS payment_screenshot_url TEXT`;
    await sql`ALTER TABLE crm_invoice_requests ADD COLUMN IF NOT EXISTS payment_screenshot_name TEXT`;
    await sql`ALTER TABLE crm_invoice_requests ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ`;
    await sql`ALTER TABLE crm_invoice_requests ADD COLUMN IF NOT EXISTS archived_by TEXT`;

    await sql`
      CREATE TABLE IF NOT EXISTS crm_push_subscriptions (
        id TEXT PRIMARY KEY,
        endpoint TEXT NOT NULL UNIQUE,
        p256dh TEXT NOT NULL,
        auth TEXT NOT NULL,
        user_id TEXT NOT NULL,
        user_name TEXT NOT NULL,
        user_role TEXT NOT NULL DEFAULT 'employee',
        user_agent TEXT,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `;

    await sql`
      CREATE TABLE IF NOT EXISTS crm_followup_notifications (
        dedupe_key TEXT PRIMARY KEY,
        sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `;

    await sql`
      CREATE TABLE IF NOT EXISTS crm_cloud_backup_config (
        key TEXT PRIMARY KEY,
        folder_id TEXT NOT NULL DEFAULT '',
        webhook_url TEXT NOT NULL DEFAULT '',
        webhook_secret TEXT NOT NULL DEFAULT '',
        live_sync_enabled BOOLEAN NOT NULL DEFAULT TRUE,
        auto_snapshot_enabled BOOLEAN NOT NULL DEFAULT TRUE,
        last_backup_at TIMESTAMPTZ,
        last_backup_status TEXT,
        last_backup_message TEXT,
        spreadsheet_url TEXT,
        folder_url TEXT,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `;

    await sql`
      CREATE TABLE IF NOT EXISTS crm_drive_synced_media (
        source_key TEXT PRIMARY KEY,
        drive_file_id TEXT,
        drive_file_url TEXT,
        synced_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `;

    await sql`
      CREATE TABLE IF NOT EXISTS crm_site_visits (
        id TEXT PRIMARY KEY,
        lead_id TEXT NOT NULL,
        customer_name TEXT NOT NULL,
        customer_phone TEXT NOT NULL,
        property_interest TEXT,
        visit_date TEXT NOT NULL,
        visit_time TEXT NOT NULL,
        location_address TEXT,
        location_url TEXT,
        location_notes TEXT,
        assigned_to_id TEXT NOT NULL,
        assigned_to_name TEXT NOT NULL,
        assigned_by_id TEXT NOT NULL,
        assigned_by_name TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'scheduled',
        completion_outcome TEXT,
        feedback_notes TEXT,
        completed_by_name TEXT,
        completed_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `;

    await sql`ALTER TABLE crm_site_visits ADD COLUMN IF NOT EXISTS location_address TEXT`;
    await sql`ALTER TABLE crm_site_visits ADD COLUMN IF NOT EXISTS location_url TEXT`;

    await sql`
      CREATE TABLE IF NOT EXISTS crm_ai_reports (
        id TEXT PRIMARY KEY,
        report_date_ist TEXT NOT NULL,
        period_key TEXT NOT NULL,
        report_json JSONB NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `;
    await sql`
      CREATE INDEX IF NOT EXISTS idx_crm_ai_reports_date
      ON crm_ai_reports (report_date_ist DESC, created_at DESC)
    `;

    await sql`
      CREATE TABLE IF NOT EXISTS crm_properties (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        locality TEXT NOT NULL,
        city TEXT NOT NULL DEFAULT 'Bangalore',
        property_type TEXT NOT NULL DEFAULT 'Independent House',
        bhk TEXT NOT NULL DEFAULT '2 BHK',
        listing_mode TEXT NOT NULL DEFAULT 'rent',
        monthly_rent INTEGER NOT NULL DEFAULT 0,
        deposit INTEGER NOT NULL DEFAULT 0,
        maintenance_text TEXT,
        area_sqft INTEGER,
        furnishing TEXT,
        facing TEXT,
        parking TEXT,
        portal_name TEXT NOT NULL DEFAULT 'Direct Owner',
        listing_url TEXT,
        owner_name TEXT,
        owner_phone TEXT,
        highlights TEXT,
        photos JSONB NOT NULL DEFAULT '[]'::jsonb,
        status TEXT NOT NULL DEFAULT 'available',
        added_by TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `;
    await sql`
      CREATE INDEX IF NOT EXISTS idx_crm_properties_mode_rent
      ON crm_properties (listing_mode, monthly_rent ASC)
    `;
    await sql`
      CREATE INDEX IF NOT EXISTS idx_crm_properties_status_updated
      ON crm_properties (status, updated_at DESC)
    `;

    await sql`
      CREATE TABLE IF NOT EXISTS crm_team_chat (
        id TEXT PRIMARY KEY,
        agent_id TEXT NOT NULL,
        agent_name TEXT NOT NULL,
        lead_id TEXT,
        lead_name TEXT,
        lead_phone TEXT,
        sender_role TEXT NOT NULL,
        sender_name TEXT NOT NULL,
        title TEXT,
        message TEXT NOT NULL,
        action_hint TEXT,
        read_by_agent BOOLEAN NOT NULL DEFAULT FALSE,
        read_by_admin BOOLEAN NOT NULL DEFAULT FALSE,
        dedupe_key TEXT UNIQUE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `;
    await sql`
      CREATE INDEX IF NOT EXISTS idx_crm_team_chat_agent_created
      ON crm_team_chat (agent_id, created_at DESC)
    `;
    await sql`
      CREATE INDEX IF NOT EXISTS idx_crm_team_chat_created
      ON crm_team_chat (created_at DESC)
    `;
    if (BRAND.isSecureStay) {
      const cntRows = (await sql`SELECT COUNT(*)::int AS cnt FROM crm_properties`) as {
        cnt?: number;
      }[];
      if ((Number(cntRows[0]?.cnt) || 0) === 0) {
        await seedChandapuraProperties(sql);
      }
    }

    // Incremental sync tracking: updated_at columns + auto-touch triggers on crm_calls and crm_leads
    await sql`ALTER TABLE crm_calls ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ`;
    await sql`UPDATE crm_calls SET updated_at = COALESCE(timestamp, NOW()) WHERE updated_at IS NULL`;
    await sql`ALTER TABLE crm_calls ALTER COLUMN updated_at SET DEFAULT NOW()`;
    await sql`ALTER TABLE crm_leads ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ`;
    await sql`UPDATE crm_leads SET updated_at = COALESCE(last_call_timestamp, created_at, NOW()) WHERE updated_at IS NULL`;
    await sql`ALTER TABLE crm_leads ALTER COLUMN updated_at SET DEFAULT NOW()`;
    await sql`
      CREATE OR REPLACE FUNCTION crm_touch_updated_at()
      RETURNS TRIGGER AS $$
      BEGIN
        NEW.updated_at := NOW();
        RETURN NEW;
      END;
      $$ LANGUAGE plpgsql
    `;
    await sql`
      DO $$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_crm_calls_updated_at') THEN
          CREATE TRIGGER trg_crm_calls_updated_at
          BEFORE INSERT OR UPDATE ON crm_calls
          FOR EACH ROW EXECUTE FUNCTION crm_touch_updated_at();
        END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_crm_leads_updated_at') THEN
          CREATE TRIGGER trg_crm_leads_updated_at
          BEFORE INSERT OR UPDATE ON crm_leads
          FOR EACH ROW EXECUTE FUNCTION crm_touch_updated_at();
        END IF;
      END $$
    `;

    await sql`
      INSERT INTO crm_sync_meta (key, version_ms)
      SELECT k, (EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT
      FROM UNNEST(ARRAY['data','v_users','v_leads','v_calls','v_attendance','v_invoices','v_visits']) AS k
      ON CONFLICT (key) DO NOTHING
    `;

    // Indexes for common timestamp, updated_at, lead, visit, and phone10 lookups
    await sql`CREATE INDEX IF NOT EXISTS idx_crm_calls_timestamp ON crm_calls (timestamp DESC)`;
    await sql`CREATE INDEX IF NOT EXISTS idx_crm_calls_updated_at ON crm_calls (updated_at DESC)`;
    await sql`CREATE INDEX IF NOT EXISTS idx_crm_leads_updated_at ON crm_leads (updated_at DESC)`;
    await sql`CREATE INDEX IF NOT EXISTS idx_crm_calls_lead_id ON crm_calls (lead_id)`;
    await sql`CREATE INDEX IF NOT EXISTS idx_crm_calls_phone10 ON crm_calls (RIGHT(REGEXP_REPLACE(caller_number, '[^0-9]', '', 'g'), 10))`;
    await sql`CREATE INDEX IF NOT EXISTS idx_crm_leads_phone10 ON crm_leads (RIGHT(REGEXP_REPLACE(phone, '[^0-9]', '', 'g'), 10))`;
    await sql`CREATE INDEX IF NOT EXISTS idx_crm_invoices_lead_id ON crm_invoice_requests (lead_id)`;
    await sql`CREATE INDEX IF NOT EXISTS idx_crm_visits_assigned_to ON crm_site_visits (assigned_to_id)`;
    await sql`CREATE INDEX IF NOT EXISTS idx_crm_visits_lead_id ON crm_site_visits (lead_id)`;
    await sql`CREATE INDEX IF NOT EXISTS idx_crm_loc_pings_user_time ON crm_location_pings (user_id, recorded_at DESC)`;
    await sql`CREATE INDEX IF NOT EXISTS idx_crm_shop_visits_user_time ON crm_shop_visits (user_id, server_verified_at DESC)`;

    // Upgrade any legacy plaintext passwords in Postgres to salted scrypt hashes
    const legacyUsers = (await sql`
      SELECT id, password FROM crm_users WHERE password NOT LIKE 'scrypt$%'
    `) as { id: string; password: string }[];
    for (const lu of legacyUsers) {
      const plain = String(lu.password || '');
      await sql`
        UPDATE crm_users
        SET
          password = ${hashPassword(plain)},
          admin_enc_password = ${encryptPasswordForAdmin(plain)}
        WHERE id = ${lu.id}
      `;
    }

    // Seed initial Admin user once if crm_users is completely empty.
    // New SaaS deployments can provide SEED_ADMIN_USERNAME & SEED_ADMIN_PASSWORD
    // (plus optional SEED_ADMIN_NAME) so internal defaults are never created.
    const userCountRows = (await sql`SELECT COUNT(*)::int AS count FROM crm_users`) as {
      count: number;
    }[];

    if ((userCountRows[0]?.count ?? 0) === 0) {
      const envAdminUser = String(process.env.SEED_ADMIN_USERNAME || '')
        .trim()
        .toLowerCase();
      const envAdminPass = String(process.env.SEED_ADMIN_PASSWORD || '').trim();
      const envAdminName = String(process.env.SEED_ADMIN_NAME || 'Workspace Admin').trim();

      if (envAdminUser && envAdminPass) {
        const avatar = envAdminName
          .split(/\s+/)
          .filter(Boolean)
          .slice(0, 2)
          .map((w) => w[0]?.toUpperCase() || '')
          .join('') || 'WA';
        const nowIso = new Date().toISOString();
        await sql`
          INSERT INTO crm_users (id, name, username, password, admin_enc_password, role, avatar, target_calls, is_active, created_at)
          VALUES (
            ${`admin-${Date.now()}`},
            ${envAdminName},
            ${envAdminUser},
            ${hashPassword(envAdminPass)},
            ${encryptPasswordForAdmin(envAdminPass)},
            'admin',
            ${avatar},
            0,
            TRUE,
            ${nowIso}
          )
          ON CONFLICT (id) DO NOTHING
        `;
      } else {
        for (const u of INITIAL_USERS.filter((usr) => usr.role === 'admin')) {
          await sql`
            INSERT INTO crm_users (id, name, username, password, role, avatar, target_calls, is_active, created_at)
            VALUES (${u.id}, ${u.name}, ${u.username}, ${hashPassword(u.password)}, ${u.role}, ${u.avatar}, ${u.targetCalls}, ${u.isActive}, ${u.createdAt})
            ON CONFLICT (id) DO NOTHING
          `;
        }
      }
    }
  })().catch((err) => {
    _schemaPromise = null;
    throw err;
  });

  return _schemaPromise;
}

export function mapUserRowForAdmin(row: Record<string, unknown>): CRMUser {
  const base = mapUserRow(row);
  const storedPwd = String(row.password || '');
  const revealedAdminPassword =
    decryptPasswordForAdmin(row.admin_enc_password ? String(row.admin_enc_password) : null) ||
    (storedPwd && !storedPwd.startsWith('scrypt$') ? storedPwd : '');
  return {
    ...base,
    password: revealedAdminPassword,
  };
}

/**
 * Maps `crm_users` rows for `actor`:
 * - Super Admin sees all accounts and decrypted passwords.
 * - Regular Admins cannot see Super Admin at all, and only see decrypted passwords for non-Admin staff.
 * - Non-Admin roles never receive Super Admin and never receive decrypted passwords.
 */
export function mapUsersForActor(
  rows: Record<string, unknown>[],
  actor: Pick<CRMUser, 'id' | 'username' | 'role'>
): CRMUser[] {
  const actorIsSuper = isSuperAdminUser(actor);
  const out: CRMUser[] = [];
  for (const row of rows) {
    const base = mapUserRow(row);
    if (!actorIsSuper && isSuperAdminUser(base)) {
      continue;
    }
    if (actorIsSuper || (actor.role === 'admin' && base.role !== 'admin')) {
      out.push(mapUserRowForAdmin(row));
    } else {
      out.push(base);
    }
  }
  return out;
}

export function isSuperAdminUserRow(row: Record<string, unknown>): boolean {
  const role = row.role === 'admin' ? 'admin' : row.role === 'manager' ? 'manager' : 'employee';
  return isSuperAdminUser({
    id: String(row.id || ''),
    username: String(row.username || ''),
    role,
  });
}

export function collectSuperAdminIdentitySets(rows: Record<string, unknown>[]): {
  ids: Set<string>;
  namesLower: Set<string>;
} {
  const ids = new Set<string>(['admin-1']);
  const namesLower = new Set<string>();
  for (const row of rows) {
    if (isSuperAdminUserRow(row)) {
      if (row.id) ids.add(String(row.id));
      if (row.name) namesLower.add(String(row.name).trim().toLowerCase());
    }
  }
  return { ids, namesLower };
}

export function mapUserRow(row: Record<string, unknown>): CRMUser {
  const rawStatus = String(row.live_status || 'offline');
  const liveStatus: PresenceStatus =
    rawStatus === 'online' || rawStatus === 'calling' || rawStatus === 'idle'
      ? rawStatus
      : 'offline';
  const rawBgSync = String(row.bg_sync_status || 'unknown');
  const bgSyncStatus: BgSyncStatus =
    rawBgSync === 'active' || rawBgSync === 'restricted' || rawBgSync === 'stopped'
      ? rawBgSync
      : 'unknown';
  const rawTrackMode = String(row.field_tracking_mode || 'off');
  const fieldTrackingMode: FieldTrackingMode =
    rawTrackMode === 'always' || rawTrackMode === 'on_demand' ? rawTrackMode : 'off';
  const rawLocStatus = String(row.location_status || 'unknown');
  const locationStatus: LocationStatus =
    rawLocStatus === 'ok' ||
    rawLocStatus === 'gps_off' ||
    rawLocStatus === 'permission_denied' ||
    rawLocStatus === 'foreground_only' ||
    rawLocStatus === 'mock_gps'
      ? rawLocStatus
      : 'unknown';
  const role: UserRole =
    row.role === 'admin' ? 'admin' : row.role === 'manager' ? 'manager' : 'employee';
  const username = String(row.username);
  const id = String(row.id);
  const isSuper = isSuperAdminUser({ id, username, role });
  const rawTargetCalls = Number(row.target_calls);
  const targetCalls = isSuper
    ? 0
    : Number.isFinite(rawTargetCalls)
      ? Math.max(0, Math.round(rawTargetCalls))
      : role === 'admin'
        ? 0
        : 100;
  const leadsAssignEnabled =
    role === 'admin'
      ? Boolean(row.leads_assign_enabled)
      : row.leads_assign_enabled === false
        ? false
        : true;
  const baseUser: CRMUser = {
    id,
    name: String(row.name),
    username,
    password: '',
    role,
    avatar: String(row.avatar || 'US'),
    targetCalls,
    leadsAssignEnabled,
    isActive: Boolean(row.is_active),
    createdAt: new Date(String(row.created_at)).toISOString(),
    liveStatus,
    lastSeenAt: row.last_seen_at ? new Date(String(row.last_seen_at)).toISOString() : undefined,
    bgSyncStatus,
    bgSyncUpdatedAt: row.bg_sync_updated_at
      ? new Date(String(row.bg_sync_updated_at)).toISOString()
      : undefined,
    phone: row.phone ? String(row.phone) : undefined,
    workSimSlot: (Number(row.work_sim_slot) === 1 ? 1 : Number(row.work_sim_slot) === 2 ? 2 : 0) as
      | 0
      | 1
      | 2,
    email: row.email ? String(row.email) : undefined,
    designation: row.designation ? String(row.designation) : undefined,
    photoUrl: row.photo_url ? String(row.photo_url) : undefined,
    fieldTrackingMode,
    fieldTrackNow: Boolean(row.field_track_now),
    locationStatus,
    locationUpdatedAt: row.location_updated_at
      ? new Date(String(row.location_updated_at)).toISOString()
      : undefined,
    lastLat:
      row.last_lat !== undefined && row.last_lat !== null && Number.isFinite(Number(row.last_lat))
        ? Number(row.last_lat)
        : undefined,
    lastLng:
      row.last_lng !== undefined && row.last_lng !== null && Number.isFinite(Number(row.last_lng))
        ? Number(row.last_lng)
        : undefined,
    lastAccuracyM:
      row.last_accuracy_m !== undefined &&
      row.last_accuracy_m !== null &&
      Number.isFinite(Number(row.last_accuracy_m))
        ? Number(row.last_accuracy_m)
        : undefined,
    lastAddress: row.last_address ? String(row.last_address) : undefined,
    lastBatteryPct:
      row.last_battery_pct !== undefined &&
      row.last_battery_pct !== null &&
      Number.isFinite(Number(row.last_battery_pct))
        ? Number(row.last_battery_pct)
        : undefined,
  };
  if (role === 'manager') {
    baseUser.permissions = resolveManagerPermissions({
      role: 'manager',
      permissions:
        row.permissions && typeof row.permissions === 'object'
          ? (row.permissions as CRMUser['permissions'])
          : undefined,
    });
    baseUser.managedAgentIds = sanitizeManagedAgentIds(row.managed_agent_ids);
  }
  return baseUser;
}

export function mapLeadRow(row: Record<string, unknown>): Lead {
  const tags = Array.isArray(row.tags) ? (row.tags as string[]) : [];
  const nextFollowUp =
    row.next_follow_up && typeof row.next_follow_up === 'object'
      ? (row.next_follow_up as Lead['nextFollowUp'])
      : undefined;

  return {
    id: String(row.id),
    name: String(row.name),
    phone: String(row.phone),
    email: row.email ? String(row.email) : undefined,
    propertyInterest: String(row.property_interest ?? ''),
    budget: String(row.budget ?? ''),
    disposition: (row.disposition as RunoDisposition | undefined) ?? undefined,
    status: (row.status as Lead['status']) ?? undefined,
    source: String(row.source) as Lead['source'],
    assignedAgent: String(row.assigned_agent),
    tags,
    createdAt: new Date(String(row.created_at)).toISOString(),
    lastCallTimestamp: row.last_call_timestamp
      ? new Date(String(row.last_call_timestamp)).toISOString()
      : undefined,
    nextFollowUp,
    hasRecording: Boolean(row.has_recording),
    totalCallsCount: Number(row.total_calls_count ?? 0),
    trustScore:
      row.trust_score !== null && row.trust_score !== undefined
        ? Number(row.trust_score)
        : undefined,
    paymentRef: row.payment_ref ? String(row.payment_ref) : undefined,
    paymentScreenshotUrl: row.payment_screenshot_url ? String(row.payment_screenshot_url) : undefined,
    paymentScreenshotName: row.payment_screenshot_name ? String(row.payment_screenshot_name) : undefined,
  };
}

export function mapCallRow(row: Record<string, unknown>): CallLog {
  const tags = Array.isArray(row.tags) ? (row.tags as string[]) : [];
  return {
    id: String(row.id),
    leadId: row.lead_id ? String(row.lead_id) : undefined,
    callerNumber: String(row.caller_number),
    callerName: row.caller_name ? String(row.caller_name) : undefined,
    calleeNumber: String(row.callee_number),
    calleeName: row.callee_name ? String(row.callee_name) : undefined,
    callType: String(row.call_type) as CallLog['callType'],
    durationSeconds: Number(row.duration_seconds ?? 0),
    ringDurationSeconds: Number(row.ring_duration_seconds ?? 0),
    timestamp: new Date(String(row.timestamp)).toISOString(),
    disposition: (row.disposition as RunoDisposition | undefined) ?? undefined,
    nextFollowUpDate: row.next_follow_up_date ? String(row.next_follow_up_date) : undefined,
    nextFollowUpTime: row.next_follow_up_time ? String(row.next_follow_up_time) : undefined,
    note: row.note ? String(row.note) : undefined,
    tags,
    isAttended: Boolean(row.is_attended),
    agentId: String(row.agent_id),
    agentName: String(row.agent_name),
    simSlot: (Number(row.sim_slot) === 2 ? 2 : 1) as 1 | 2,
    recordingUrl: row.recording_url ? String(row.recording_url) : undefined,
    hasRecording: Boolean(row.has_recording),
    trustScore:
      row.trust_score !== null && row.trust_score !== undefined
        ? Number(row.trust_score)
        : undefined,
    aiAnalysis:
      row.ai_analysis && typeof row.ai_analysis === 'object'
        ? (row.ai_analysis as CallAiAnalysis)
        : undefined,
  };
}

export function mapAttendanceRow(row: Record<string, unknown>): AttendanceRecord {
  const breaks = Array.isArray(row.breaks) ? (row.breaks as BreakEntry[]) : [];
  return {
    id: String(row.id),
    userId: String(row.user_id),
    userName: String(row.user_name),
    date: String(row.date),
    checkInTime: new Date(String(row.check_in_time)).toISOString(),
    checkOutTime: row.check_out_time
      ? new Date(String(row.check_out_time)).toISOString()
      : undefined,
    isLate: Boolean(row.is_late),
    autoCheckedOut: Boolean(row.auto_checked_out),
    breaks,
  };
}

export function mapInvoiceRequestRow(row: Record<string, unknown>): InvoiceRequest {
  const rawStatus = String(row.status || 'pending');
  const status: InvoiceRequestStatus =
    rawStatus === 'uploaded' || rawStatus === 'sent' ? rawStatus : 'pending';
  return {
    id: String(row.id),
    leadId: String(row.lead_id),
    customerName: String(row.customer_name),
    customerPhone: String(row.customer_phone),
    customerEmail: row.customer_email ? String(row.customer_email) : undefined,
    amountLabel: String(row.amount_label || 'Booking / Payment'),
    paymentRef: row.payment_ref ? String(row.payment_ref) : undefined,
    paymentScreenshotUrl: row.payment_screenshot_url ? String(row.payment_screenshot_url) : undefined,
    paymentScreenshotName: row.payment_screenshot_name ? String(row.payment_screenshot_name) : undefined,
    notes: row.notes ? String(row.notes) : undefined,
    requestedById: String(row.requested_by_id),
    requestedByName: String(row.requested_by_name),
    status,
    invoiceUrl: row.invoice_url ? String(row.invoice_url) : undefined,
    invoiceFileName: row.invoice_file_name ? String(row.invoice_file_name) : undefined,
    uploadedBy: row.uploaded_by ? String(row.uploaded_by) : undefined,
    sentBy: row.sent_by ? String(row.sent_by) : undefined,
    sentAt: row.sent_at ? new Date(String(row.sent_at)).toISOString() : undefined,
    archivedAt: row.archived_at ? new Date(String(row.archived_at)).toISOString() : undefined,
    archivedBy: row.archived_by ? String(row.archived_by) : undefined,
    createdAt: new Date(String(row.created_at)).toISOString(),
    updatedAt: new Date(String(row.updated_at)).toISOString(),
  };
}

export function mapSiteVisitRow(row: Record<string, unknown>): SiteVisit {
  const rawStatus = String(row.status || 'scheduled');
  const status: SiteVisitStatus =
    rawStatus === 'completed' ||
    rawStatus === 'rescheduled' ||
    rawStatus === 'no_show' ||
    rawStatus === 'cancelled'
      ? rawStatus
      : 'scheduled';
  return {
    id: String(row.id),
    leadId: String(row.lead_id),
    customerName: String(row.customer_name),
    customerPhone: String(row.customer_phone),
    propertyInterest: row.property_interest ? String(row.property_interest) : undefined,
    visitDate: String(row.visit_date),
    visitTime: String(row.visit_time),
    locationAddress: row.location_address ? String(row.location_address) : undefined,
    locationUrl: row.location_url ? String(row.location_url) : undefined,
    locationNotes: row.location_notes ? String(row.location_notes) : undefined,
    assignedToId: String(row.assigned_to_id),
    assignedToName: String(row.assigned_to_name),
    assignedById: String(row.assigned_by_id),
    assignedByName: String(row.assigned_by_name),
    status,
    completionOutcome: row.completion_outcome
      ? (String(row.completion_outcome) as RunoDisposition)
      : undefined,
    feedbackNotes: row.feedback_notes ? String(row.feedback_notes) : undefined,
    completedByName: row.completed_by_name ? String(row.completed_by_name) : undefined,
    completedAt: row.completed_at ? new Date(String(row.completed_at)).toISOString() : undefined,
    createdAt: new Date(String(row.created_at)).toISOString(),
    updatedAt: new Date(String(row.updated_at)).toISOString(),
  };
}

/**
 * Links a newly synced/saved CallLog to any matching Lead by normalized phone
 * (last 10 digits), backfills missing caller_name / lead_id on crm_calls,
 * and recalculates real total_calls_count, has_recording & last_call_timestamp on crm_leads.
 */
export async function syncLeadAndCallLink(
  sql: ReturnType<typeof getSql>,
  call: CallLog
): Promise<{ call: CallLog; lead: Lead | null }> {
  const digits = (call.callerNumber || '').replace(/\D/g, '');
  const phone10 = digits.length >= 10 ? digits.slice(-10) : digits;
  if (!phone10) {
    return { call, lead: null };
  }

  // Match by explicit call.leadId first, then fallback to normalized 10-digit phone
  let leadRows: Record<string, unknown>[] = [];
  if (call.leadId) {
    leadRows = (await sql`
      SELECT * FROM crm_leads WHERE id = ${call.leadId} LIMIT 1
    `) as Record<string, unknown>[];
  }
  if (!leadRows[0]) {
    leadRows = (await sql`
      SELECT * FROM crm_leads
      WHERE RIGHT(REGEXP_REPLACE(phone, '[^0-9]', '', 'g'), 10) = ${phone10}
      ORDER BY created_at DESC
      LIMIT 1
    `) as Record<string, unknown>[];
  }

  if (!leadRows[0]) {
    return { call, lead: null };
  }

  const matchedLead = mapLeadRow(leadRows[0]);
  const updatedCallTags =
    call.tags && call.tags.length > 0 && !(call.tags.length === 1 && call.tags[0] === 'Synced Call')
      ? call.tags
      : matchedLead.source
        ? [matchedLead.source]
        : call.tags;

  // Backfill lead_id, missing caller_name, and lead source tag on crm_calls
  const callRows = (await sql`
    UPDATE crm_calls
    SET
      lead_id = COALESCE(lead_id, ${matchedLead.id}),
      caller_name = COALESCE(NULLIF(caller_name, ''), ${matchedLead.name}),
      tags = CASE
        WHEN tags IS NULL OR jsonb_array_length(tags) = 0 OR tags = '["Synced Call"]'::jsonb
        THEN ${JSON.stringify(updatedCallTags ?? [])}::jsonb
        ELSE tags
      END
    WHERE id = ${call.id}
    RETURNING *
  `) as Record<string, unknown>[];

  const finalCall = callRows[0] ? mapCallRow(callRows[0]) : call;

  // Recompute real call totals directly from crm_calls for this customer phone number
  const aggRows = (await sql`
    SELECT
      COUNT(*)::int AS total_calls,
      BOOL_OR(has_recording) AS any_recording,
      MAX(timestamp) AS latest_ts,
      (
        SELECT trust_score
        FROM crm_calls
        WHERE RIGHT(REGEXP_REPLACE(caller_number, '[^0-9]', '', 'g'), 10) = ${phone10}
          AND trust_score IS NOT NULL
        ORDER BY timestamp DESC
        LIMIT 1
      ) AS latest_trust_score
    FROM crm_calls
    WHERE RIGHT(REGEXP_REPLACE(caller_number, '[^0-9]', '', 'g'), 10) = ${phone10}
  `) as Record<string, unknown>[];

  const totalCalls = Number(aggRows[0]?.total_calls ?? matchedLead.totalCallsCount ?? 1);
  const anyRecording = Boolean(aggRows[0]?.any_recording ?? matchedLead.hasRecording);
  const latestTs = aggRows[0]?.latest_ts
    ? new Date(String(aggRows[0].latest_ts)).toISOString()
    : finalCall.timestamp;
  const latestTrustRaw = aggRows[0]?.latest_trust_score;
  const latestTrust =
    latestTrustRaw !== null && latestTrustRaw !== undefined
      ? Math.max(0, Math.min(100, Math.round(Number(latestTrustRaw))))
      : null;

  const updatedLeadRows = (await sql`
    UPDATE crm_leads
    SET
      total_calls_count = ${totalCalls},
      has_recording = ${anyRecording},
      last_call_timestamp = ${latestTs},
      trust_score = CASE
        WHEN disposition = 'closed_won' THEN 100
        ELSE COALESCE(${latestTrust}, crm_leads.trust_score)
      END
    WHERE id = ${matchedLead.id}
    RETURNING *
  `) as Record<string, unknown>[];

  return {
    call: finalCall,
    lead: updatedLeadRows[0] ? mapLeadRow(updatedLeadRows[0]) : matchedLead,
  };
}

export type SyncScope = 'users' | 'leads' | 'calls' | 'attendance' | 'invoices' | 'visits';

export interface SyncVersionMap {
  data: number;
  users: number;
  leads: number;
  calls: number;
  attendance: number;
  invoices: number;
  visits: number;
}

const ALL_SYNC_SCOPES: SyncScope[] = ['users', 'leads', 'calls', 'attendance', 'invoices', 'visits'];

export async function touchDataSyncVersion(
  sql: ReturnType<typeof getSql>,
  scope: SyncScope | SyncScope[] | 'all' = 'all'
): Promise<number> {
  const versionMs = Date.now();
  const targetScopes =
    scope === 'all' ? ALL_SYNC_SCOPES : Array.isArray(scope) ? scope : [scope];
  const keys = Array.from(new Set(['data', ...targetScopes.map((s) => `v_${s}`)]));

  await sql`
    INSERT INTO crm_sync_meta (key, version_ms)
    SELECT k, ${versionMs}
    FROM UNNEST(${keys}::text[]) AS k
    ON CONFLICT (key) DO UPDATE SET version_ms = GREATEST(crm_sync_meta.version_ms + 1, EXCLUDED.version_ms)
  `;
  return versionMs;
}

export async function getSyncVersions(sql: ReturnType<typeof getSql>): Promise<SyncVersionMap> {
  const rows = (await sql`
    SELECT key, version_ms
    FROM crm_sync_meta
    WHERE key = ANY(ARRAY['data','v_users','v_leads','v_calls','v_attendance','v_invoices','v_visits'])
  `) as { key: string; version_ms: number | string }[];

  const map = new Map<string, number>();
  for (const r of rows) {
    map.set(String(r.key), Number(r.version_ms) || 0);
  }
  const fallback = map.get('data') ?? Date.now();
  return {
    data: fallback,
    users: map.get('v_users') ?? fallback,
    leads: map.get('v_leads') ?? fallback,
    calls: map.get('v_calls') ?? fallback,
    attendance: map.get('v_attendance') ?? fallback,
    invoices: map.get('v_invoices') ?? fallback,
    visits: map.get('v_visits') ?? fallback,
  };
}

export function getDataSyncVersion(sql: ReturnType<typeof getSql>): Promise<number> {
  return sql`
    SELECT version_ms FROM crm_sync_meta WHERE key = 'data' LIMIT 1
  `.then((rows) => Number((rows as Record<string, unknown>[])[0]?.version_ms ?? Date.now()));
}

export function mapLocationPingRow(row: Record<string, unknown>): LocationPingEntry {
  const rawEvent = String(row.event_type || 'ping');
  const eventType: LocationPingEntry['eventType'] =
    rawEvent === 'gps_off' ||
    rawEvent === 'gps_on' ||
    rawEvent === 'mock_detected' ||
    rawEvent === 'checkin_pin' ||
    rawEvent === 'shop_visit'
      ? rawEvent
      : 'ping';

  return {
    id: Number(row.id),
    userId: String(row.user_id),
    lat: Number(row.lat),
    lng: Number(row.lng),
    accuracyM:
      row.accuracy_m !== undefined && row.accuracy_m !== null
        ? Number(row.accuracy_m)
        : undefined,
    addressText: row.address_text ? String(row.address_text) : undefined,
    batteryPct:
      row.battery_pct !== undefined && row.battery_pct !== null
        ? Number(row.battery_pct)
        : undefined,
    eventType,
    isMock: Boolean(row.is_mock),
    recordedAt: new Date(String(row.recorded_at)).toISOString(),
  };
}

export function mapShopVisitRow(row: Record<string, unknown>): ShopVisitProof {
  const rawVer = String(row.verification_status || 'verified');
  const verificationStatus: ShopVisitProof['verificationStatus'] =
    rawVer === 'nearby' || rawVer === 'mismatch' || rawVer === 'mock_flagged'
      ? rawVer
      : 'verified';
  const rawSrc = String(row.capture_source || 'android_camera');
  const captureSource: ShopVisitProof['captureSource'] =
    rawSrc === 'web_camera' ? 'web_camera' : 'android_camera';

  return {
    id: String(row.id),
    userId: String(row.user_id),
    userName: String(row.user_name),
    leadId: row.lead_id ? String(row.lead_id) : undefined,
    siteVisitId: row.site_visit_id ? String(row.site_visit_id) : undefined,
    shopName: String(row.shop_name),
    contactNumber: row.contact_number ? String(row.contact_number) : undefined,
    outcome: row.outcome ? (String(row.outcome) as RunoDisposition) : undefined,
    notes: row.notes ? String(row.notes) : undefined,
    photoUrl: String(row.photo_url),
    lat: Number(row.lat),
    lng: Number(row.lng),
    accuracyM:
      row.accuracy_m !== undefined && row.accuracy_m !== null
        ? Number(row.accuracy_m)
        : undefined,
    addressText: row.address_text ? String(row.address_text) : undefined,
    distanceFromTargetM:
      row.distance_from_target_m !== undefined && row.distance_from_target_m !== null
        ? Number(row.distance_from_target_m)
        : undefined,
    verificationStatus,
    isMockLocation: Boolean(row.is_mock_location),
    captureSource,
    capturedAtClient: row.captured_at_client
      ? new Date(String(row.captured_at_client)).toISOString()
      : undefined,
    serverVerifiedAt: new Date(String(row.server_verified_at)).toISOString(),
    createdAt: new Date(String(row.created_at)).toISOString(),
  };
}

export function mapPropertyRow(row: Record<string, unknown>): PropertyListing {
  const rawMode = String(row.listing_mode || 'rent');
  const listingMode: PropertyListingMode =
    rawMode === 'lease' || rawMode === 'sale' ? rawMode : 'rent';
  const rawStatus = String(row.status || 'available');
  const status: PropertyListingStatus =
    rawStatus === 'shortlisted' || rawStatus === 'rented' ? rawStatus : 'available';

  return {
    id: String(row.id),
    title: String(row.title),
    locality: String(row.locality),
    city: String(row.city || 'Bangalore'),
    propertyType: String(row.property_type || 'Independent House'),
    bhk: String(row.bhk || '2 BHK'),
    listingMode,
    monthlyRent: Number(row.monthly_rent ?? 0),
    deposit: Number(row.deposit ?? 0),
    maintenanceText: row.maintenance_text ? String(row.maintenance_text) : undefined,
    areaSqft:
      row.area_sqft !== undefined && row.area_sqft !== null ? Number(row.area_sqft) : undefined,
    furnishing: row.furnishing ? String(row.furnishing) : undefined,
    facing: row.facing ? String(row.facing) : undefined,
    parking: row.parking ? String(row.parking) : undefined,
    portalName: String(row.portal_name || 'Direct Owner'),
    listingUrl: row.listing_url ? String(row.listing_url) : undefined,
    ownerName: row.owner_name ? String(row.owner_name) : undefined,
    ownerPhone: row.owner_phone ? String(row.owner_phone) : undefined,
    highlights: row.highlights ? String(row.highlights) : undefined,
    photos: Array.isArray(row.photos) ? (row.photos as string[]) : [],
    status,
    addedBy: row.added_by ? String(row.added_by) : undefined,
    createdAt: new Date(String(row.created_at || Date.now())).toISOString(),
    updatedAt: new Date(String(row.updated_at || Date.now())).toISOString(),
  };
}

export async function seedChandapuraProperties(sql: ReturnType<typeof getSql>): Promise<number> {
  let inserted = 0;
  for (const p of SECURE_STAY_SEED_PROPERTIES) {
    const res = await sql`
      INSERT INTO crm_properties (
        id, title, locality, city, property_type, bhk, listing_mode,
        monthly_rent, deposit, maintenance_text, area_sqft, furnishing,
        facing, parking, portal_name, listing_url, owner_name, owner_phone,
        highlights, photos, status, added_by, created_at, updated_at
      ) VALUES (
        ${p.id},
        ${p.title},
        ${p.locality},
        ${p.city},
        ${p.propertyType},
        ${p.bhk},
        ${p.listingMode},
        ${p.monthlyRent},
        ${p.deposit},
        ${p.maintenanceText ?? null},
        ${p.areaSqft ?? null},
        ${p.furnishing ?? null},
        ${p.facing ?? null},
        ${p.parking ?? null},
        ${p.portalName},
        ${p.listingUrl ?? null},
        ${p.ownerName ?? null},
        ${p.ownerPhone ?? null},
        ${p.highlights ?? null},
        ${JSON.stringify(p.photos || [])}::jsonb,
        ${p.status},
        ${p.addedBy ?? 'SecureStay Catalog'},
        ${p.createdAt}::timestamptz,
        ${p.updatedAt}::timestamptz
      )
      ON CONFLICT (id) DO NOTHING
      RETURNING id
    `;
    if ((res as unknown[]).length > 0) inserted++;
  }
  return inserted;
}

export function mapTeamChatRow(row: Record<string, unknown>): TeamChatMessage {
  const rawRole = String(row.sender_role || 'ai_coach');
  const senderRole: TeamChatSenderRole =
    rawRole === 'super_admin' ||
    rawRole === 'admin' ||
    rawRole === 'manager' ||
    rawRole === 'employee'
      ? rawRole
      : 'ai_coach';

  return {
    id: String(row.id),
    agentId: String(row.agent_id),
    agentName: String(row.agent_name),
    leadId: row.lead_id ? String(row.lead_id) : undefined,
    leadName: row.lead_name ? String(row.lead_name) : undefined,
    leadPhone: row.lead_phone ? String(row.lead_phone) : undefined,
    senderRole,
    senderName: String(row.sender_name || 'SK AI Coach'),
    title: row.title ? String(row.title) : undefined,
    message: String(row.message || ''),
    actionHint: row.action_hint ? String(row.action_hint) : undefined,
    readByAgent: Boolean(row.read_by_agent),
    readByAdmin: Boolean(row.read_by_admin),
    dedupeKey: row.dedupe_key ? String(row.dedupe_key) : undefined,
    createdAt: new Date(String(row.created_at || Date.now())).toISOString(),
  };
}
