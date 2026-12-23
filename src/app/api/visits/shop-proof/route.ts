import crypto from 'crypto';
import { NextResponse } from 'next/server';
import { requireAuth, sanitizePathSegment, validateUploadFile } from '@/lib/auth';
import { isB2Configured, resolveRecordingUrlForPlayback, uploadRecordingToB2 } from '@/lib/b2';
import {
  ensureDbReady,
  getSql,
  hasDatabaseConfigured,
  mapLeadRow,
  mapShopVisitRow,
  mapUserRow,
  touchDataSyncVersion,
} from '@/lib/db';
import {
  extractCoordsFromLocationText,
  haversineDistanceMeters,
  reverseGeocodeBestEffort,
} from '@/lib/fieldTracking';
import { scheduleLiveDriveSync } from '@/lib/googleDriveBackup';
import { getScopedUsersForActor, hasManagerPermission } from '@/lib/permissions';
import { sendWebPushToTargets } from '@/lib/webPush';
import { Lead, RunoDisposition } from '@/types/crm';

export const dynamic = 'force-dynamic';

/**
 * GET /api/visits/shop-proof
 * Lists recent verified shop/restaurant visit selfies scoped to the actor.
 */
export async function GET(request: Request) {
  try {
    const auth = await requireAuth(request);
    if (auth.error) return auth.error;

    if (!hasDatabaseConfigured()) {
      return NextResponse.json({ success: true, data: [] });
    }

    await ensureDbReady();
    const sql = getSql();
    const url = new URL(request.url);
    const filterUserId = (url.searchParams.get('userId') || '').trim();

    const [rows, userRows] = await Promise.all([
      sql`SELECT * FROM crm_shop_visits ORDER BY server_verified_at DESC LIMIT 120`,
      sql`SELECT * FROM crm_users WHERE is_active = TRUE`,
    ]);

    const allUsers = (userRows as Record<string, unknown>[]).map(mapUserRow);
    const allowedUsers =
      auth.user.role === 'admin'
        ? allUsers
        : hasManagerPermission(auth.user, 'manageTeamVisits') ||
            hasManagerPermission(auth.user, 'viewTeamAttendance')
          ? getScopedUsersForActor(auth.user, allUsers, 'viewTeamAttendance')
          : [auth.user];

    const allowedIds = new Set(allowedUsers.map((u) => u.id));
    allowedIds.add(auth.user.id);

    const mapped = (rows as Record<string, unknown>[])
      .map(mapShopVisitRow)
      .filter((item) => {
        if (!allowedIds.has(item.userId)) return false;
        if (filterUserId && item.userId !== filterUserId) return false;
        return true;
      });

    const hydrated = await Promise.all(
      mapped.map(async (item) => ({
        ...item,
        photoUrl: (await resolveRecordingUrlForPlayback(item.photoUrl, 43200)) || item.photoUrl,
      }))
    );

    return NextResponse.json({ success: true, data: hydrated });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to fetch shop visit proofs';
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}

/**
 * POST /api/visits/shop-proof
 * Uploads a live-camera shop/restaurant selfie with fresh GPS coordinates & server IST timestamp.
 */
export async function POST(request: Request) {
  try {
    const auth = await requireAuth(request);
    if (auth.error) return auth.error;

    const formData = await request.formData();
    const file = formData.get('file');
    const shopName = String(formData.get('shopName') || '').trim();
    const contactNumber = String(formData.get('contactNumber') || '').trim();
    const outcomeRaw = String(formData.get('outcome') || '').trim();
    const notes = String(formData.get('notes') || '').trim();
    const leadId = String(formData.get('leadId') || '').trim() || undefined;
    const siteVisitId = String(formData.get('siteVisitId') || '').trim() || undefined;
    const captureSourceRaw = String(formData.get('captureSource') || 'android_camera').trim();
    const captureSource = captureSourceRaw === 'web_camera' ? 'web_camera' : 'android_camera';
    const isMockLocation = String(formData.get('isMock') || 'false').toLowerCase() === 'true';
    const capturedAtClient = String(formData.get('capturedAtClient') || '').trim() || undefined;

    if (captureSourceRaw === 'gallery') {
      return NextResponse.json(
        { success: false, error: 'Gallery uploads are disabled. Please capture a live selfie.' },
        { status: 400 }
      );
    }

    if (!shopName) {
      return NextResponse.json(
        { success: false, error: 'Restaurant / Shop name is required.' },
        { status: 400 }
      );
    }

    if (!(file instanceof File)) {
      return NextResponse.json(
        { success: false, error: 'Live selfie photo is required.' },
        { status: 400 }
      );
    }

    const fileCheck = validateUploadFile(file, 'image');
    if (!fileCheck.ok) {
      return NextResponse.json({ success: false, error: fileCheck.error }, { status: 400 });
    }

    const lat = Number(formData.get('lat'));
    const lng = Number(formData.get('lng'));
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
      return NextResponse.json(
        {
          success: false,
          error: 'Live GPS location is required. Please enable phone Location and retry.',
        },
        { status: 400 }
      );
    }

    const rawAccuracy = Number(formData.get('accuracyM'));
    const accuracyM = Number.isFinite(rawAccuracy) ? Math.max(0, Math.round(rawAccuracy)) : undefined;

    if (!isB2Configured()) {
      return NextResponse.json(
        { success: false, error: 'Backblaze B2 storage is not configured.' },
        { status: 500 }
      );
    }

    const safeAgent = sanitizePathSegment(auth.user.id, 'agent');
    const suffix = crypto.randomBytes(4).toString('hex');
    const objectKey = `shop-visits/${safeAgent}/${Date.now()}_${suffix}.${fileCheck.ext}`;
    const bytes = Buffer.from(await file.arrayBuffer());
    const uploaded = await uploadRecordingToB2({
      key: objectKey,
      body: bytes,
      contentType: fileCheck.contentType,
    });

    const serverVerifiedAt = new Date().toISOString();
    const addressText = await reverseGeocodeBestEffort(lat, lng);

    if (!hasDatabaseConfigured()) {
      return NextResponse.json({
        success: true,
        data: {
          id: `shop-${Date.now()}`,
          userId: auth.user.id,
          userName: auth.user.name,
          shopName,
          photoUrl: uploaded.playbackUrl,
          lat,
          lng,
          addressText,
          verificationStatus: isMockLocation ? 'mock_flagged' : 'verified',
          serverVerifiedAt,
        },
      });
    }

    await ensureDbReady();
    const sql = getSql();

    let distanceFromTargetM: number | null = null;
    if (siteVisitId) {
      const visitRows = (await sql`
        SELECT location_url, location_address FROM crm_site_visits WHERE id = ${siteVisitId} LIMIT 1
      `) as { location_url?: string | null; location_address?: string | null }[];
      const target = visitRows[0]
        ? extractCoordsFromLocationText(visitRows[0].location_url, visitRows[0].location_address)
        : null;
      if (target) {
        distanceFromTargetM = haversineDistanceMeters(lat, lng, target.lat, target.lng);
      }
    }

    let verificationStatus: 'verified' | 'nearby' | 'mismatch' | 'mock_flagged' = 'verified';
    if (isMockLocation) {
      verificationStatus = 'mock_flagged';
    } else if (distanceFromTargetM !== null) {
      if (distanceFromTargetM <= 200) verificationStatus = 'verified';
      else if (distanceFromTargetM <= 500) verificationStatus = 'nearby';
      else verificationStatus = 'mismatch';
    }

    const validOutcome: RunoDisposition | null = outcomeRaw
      ? (outcomeRaw as RunoDisposition)
      : null;

    // Optionally link or auto-create a CRM Lead when a phone number is provided for a cold walk-in shop
    let resolvedLeadId = leadId;
    let leadForDrive: Lead | null = null;
    if (!resolvedLeadId && contactNumber.replace(/\D/g, '').length >= 10) {
      const phone10 = contactNumber.replace(/\D/g, '').slice(-10);
      const existingLeadRows = (await sql`
        SELECT * FROM crm_leads
        WHERE RIGHT(REGEXP_REPLACE(phone, '[^0-9]', '', 'g'), 10) = ${phone10}
        LIMIT 1
      `) as Record<string, unknown>[];
      if (existingLeadRows[0]) {
        leadForDrive = mapLeadRow(existingLeadRows[0]);
        resolvedLeadId = leadForDrive.id;
      } else {
        const newLeadId = `lead-walkin-${Date.now()}`;
        const createdLeadRows = (await sql`
          INSERT INTO crm_leads (
            id, name, phone, property_interest, budget, disposition, status, source, assigned_agent, tags, created_at
          )
          VALUES (
            ${newLeadId},
            ${shopName},
            ${contactNumber},
            ${'Shop / Restaurant Visit'},
            ${''},
            ${validOutcome || 'interested_hot'},
            ${validOutcome === 'closed_won' ? 'won' : 'contacted'},
            ${'Field Walk-in'},
            ${auth.user.name},
            ${JSON.stringify(['Field Visit', 'Verified GPS'])}::jsonb,
            ${serverVerifiedAt}
          )
          RETURNING *
        `) as Record<string, unknown>[];
        if (createdLeadRows[0]) {
          leadForDrive = mapLeadRow(createdLeadRows[0]);
          resolvedLeadId = leadForDrive.id;
        }
      }
    } else if (resolvedLeadId) {
      const lr = (await sql`SELECT * FROM crm_leads WHERE id = ${resolvedLeadId} LIMIT 1`) as Record<
        string,
        unknown
      >[];
      if (lr[0]) leadForDrive = mapLeadRow(lr[0]);
    }

    const proofId = `shop-${Date.now()}-${suffix}`;
    const insertedRows = (await sql`
      INSERT INTO crm_shop_visits (
        id, user_id, user_name, lead_id, site_visit_id, shop_name, contact_number,
        outcome, notes, photo_url, lat, lng, accuracy_m, address_text,
        distance_from_target_m, verification_status, is_mock_location,
        capture_source, captured_at_client, server_verified_at, created_at
      )
      VALUES (
        ${proofId},
        ${auth.user.id},
        ${auth.user.name},
        ${resolvedLeadId || null},
        ${siteVisitId || null},
        ${shopName},
        ${contactNumber || null},
        ${validOutcome},
        ${notes || null},
        ${uploaded.canonicalUrl},
        ${lat},
        ${lng},
        ${accuracyM ?? null},
        ${addressText},
        ${distanceFromTargetM},
        ${verificationStatus},
        ${isMockLocation},
        ${captureSource},
        ${capturedAtClient || null},
        ${serverVerifiedAt},
        ${serverVerifiedAt}
      )
      RETURNING *
    `) as Record<string, unknown>[];

    // Update user's latest live pin & audit ping
    await sql`
      UPDATE crm_users
      SET
        location_status = ${isMockLocation ? 'mock_gps' : 'ok'},
        location_updated_at = ${serverVerifiedAt},
        last_lat = ${lat},
        last_lng = ${lng},
        last_accuracy_m = ${accuracyM ?? null},
        last_address = ${addressText}
      WHERE id = ${auth.user.id}
    `;

    await sql`
      INSERT INTO crm_location_pings (
        user_id, lat, lng, accuracy_m, address_text, event_type, is_mock, recorded_at
      )
      VALUES (
        ${auth.user.id}, ${lat}, ${lng}, ${accuracyM ?? null}, ${addressText}, 'shop_visit', ${isMockLocation}, ${serverVerifiedAt}
      )
    `;

    await touchDataSyncVersion(sql, ['visits', 'leads']);

    if (isMockLocation || verificationStatus === 'mismatch') {
      await sendWebPushToTargets(
        { role: 'admin' },
        {
          title: isMockLocation
            ? `Fake GPS Visit Alert: ${auth.user.name}`
            : `Location Mismatch: ${shopName}`,
          body: isMockLocation
            ? `${auth.user.name} submitted a visit selfie with Mock GPS enabled.`
            : `${auth.user.name} checked in ${distanceFromTargetM}m away from ${shopName}.`,
          url: '/?tab=field',
          tag: `shop-alert-${proofId}`,
        }
      ).catch(() => undefined);
    }

    if (leadForDrive) {
      scheduleLiveDriveSync(() => [
        {
          type: 'lead',
          lead: leadForDrive!,
        },
      ]);
    }

    const mapped = mapShopVisitRow(insertedRows[0]);
    return NextResponse.json({
      success: true,
      data: {
        ...mapped,
        photoUrl: uploaded.playbackUrl,
      },
      leadCreated: leadForDrive,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Shop visit proof upload failed';
    return NextResponse.json({ success: false, error: message }, { status: 400 });
  }
}
