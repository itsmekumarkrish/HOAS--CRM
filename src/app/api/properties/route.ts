import { NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth';
import {
  ensureDbReady,
  getSql,
  hasDatabaseConfigured,
  mapPropertyRow,
  seedChandapuraProperties,
} from '@/lib/db';
import { SECURE_STAY_SEED_PROPERTIES } from '@/lib/propertiesSeed';
import { PropertyListing, PropertyListingMode, PropertyListingStatus } from '@/types/crm';

export const dynamic = 'force-dynamic';

function sanitizePhotos(input: unknown): string[] {
  if (!Array.isArray(input)) return [];
  return input
    .map((item) => String(item || '').trim())
    .filter((s) => Boolean(s) && s.length <= 2_500_000)
    .slice(0, 12);
}

export async function GET(request: Request) {
  try {
    const auth = await requireAuth(request);
    if (auth.error) return auth.error;

    if (!hasDatabaseConfigured()) {
      return NextResponse.json({
        success: true,
        data: SECURE_STAY_SEED_PROPERTIES,
      });
    }

    await ensureDbReady();
    const sql = getSql();
    const rows = (await sql`
      SELECT * FROM crm_properties
      ORDER BY updated_at DESC, monthly_rent ASC, title ASC
    `) as Record<string, unknown>[];

    return NextResponse.json({
      success: true,
      data: rows.map(mapPropertyRow),
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to load properties';
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const auth = await requireAuth(request);
    if (auth.error) return auth.error;

    const body = (await request.json()) as Record<string, unknown>;

    if (body.seedChandapura === true) {
      if (!hasDatabaseConfigured()) {
        return NextResponse.json({
          success: true,
          inserted: SECURE_STAY_SEED_PROPERTIES.length,
          data: SECURE_STAY_SEED_PROPERTIES,
        });
      }
      await ensureDbReady();
      const sql = getSql();
      const inserted = await seedChandapuraProperties(sql);
      const rows = (await sql`
        SELECT * FROM crm_properties
        ORDER BY updated_at DESC, monthly_rent ASC, title ASC
      `) as Record<string, unknown>[];
      return NextResponse.json({
        success: true,
        inserted,
        data: rows.map(mapPropertyRow),
      });
    }

    if (auth.user.role !== 'admin' && auth.user.role !== 'manager') {
      return NextResponse.json(
        { success: false, error: 'Only Admins or Managers can add new properties.' },
        { status: 403 }
      );
    }

    const title = String(body.title || '').trim();
    const locality = String(body.locality || '').trim();
    if (!title || !locality) {
      return NextResponse.json(
        { success: false, error: 'Property title and locality are required.' },
        { status: 400 }
      );
    }

    const rawMode = String(body.listingMode || 'rent').toLowerCase();
    const listingMode: PropertyListingMode =
      rawMode === 'lease' || rawMode === 'sale' ? rawMode : 'rent';
    const rawStatus = String(body.status || 'available').toLowerCase();
    const status: PropertyListingStatus =
      rawStatus === 'shortlisted' || rawStatus === 'rented' ? rawStatus : 'available';

    const nowIso = new Date().toISOString();
    const record: PropertyListing = {
      id: String(body.id || `prop-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`),
      title,
      locality,
      city: String(body.city || 'Bangalore').trim() || 'Bangalore',
      propertyType: String(body.propertyType || 'Independent House').trim() || 'Independent House',
      bhk: String(body.bhk || '2 BHK').trim() || '2 BHK',
      listingMode,
      monthlyRent: Math.max(0, Math.round(Number(body.monthlyRent || 0))),
      deposit: Math.max(0, Math.round(Number(body.deposit || 0))),
      maintenanceText: body.maintenanceText ? String(body.maintenanceText).trim() : undefined,
      areaSqft:
        body.areaSqft !== undefined && body.areaSqft !== null && Number(body.areaSqft) > 0
          ? Math.round(Number(body.areaSqft))
          : undefined,
      furnishing: body.furnishing ? String(body.furnishing).trim() : undefined,
      facing: body.facing ? String(body.facing).trim() : undefined,
      parking: body.parking ? String(body.parking).trim() : undefined,
      portalName: String(body.portalName || 'Direct Owner').trim() || 'Direct Owner',
      listingUrl: body.listingUrl ? String(body.listingUrl).trim() : undefined,
      ownerName: body.ownerName ? String(body.ownerName).trim() : undefined,
      ownerPhone: body.ownerPhone ? String(body.ownerPhone).trim() : undefined,
      highlights: body.highlights ? String(body.highlights).trim() : undefined,
      photos: sanitizePhotos(body.photos),
      status,
      addedBy: auth.user.name,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    if (!hasDatabaseConfigured()) {
      return NextResponse.json({ success: true, data: record });
    }

    await ensureDbReady();
    const sql = getSql();
    const rows = (await sql`
      INSERT INTO crm_properties (
        id, title, locality, city, property_type, bhk, listing_mode,
        monthly_rent, deposit, maintenance_text, area_sqft, furnishing,
        facing, parking, portal_name, listing_url, owner_name, owner_phone,
        highlights, photos, status, added_by, created_at, updated_at
      ) VALUES (
        ${record.id},
        ${record.title},
        ${record.locality},
        ${record.city},
        ${record.propertyType},
        ${record.bhk},
        ${record.listingMode},
        ${record.monthlyRent},
        ${record.deposit},
        ${record.maintenanceText ?? null},
        ${record.areaSqft ?? null},
        ${record.furnishing ?? null},
        ${record.facing ?? null},
        ${record.parking ?? null},
        ${record.portalName},
        ${record.listingUrl ?? null},
        ${record.ownerName ?? null},
        ${record.ownerPhone ?? null},
        ${record.highlights ?? null},
        ${JSON.stringify(record.photos)}::jsonb,
        ${record.status},
        ${record.addedBy ?? null},
        ${record.createdAt}::timestamptz,
        ${record.updatedAt}::timestamptz
      )
      ON CONFLICT (id) DO UPDATE SET
        title = EXCLUDED.title,
        locality = EXCLUDED.locality,
        city = EXCLUDED.city,
        property_type = EXCLUDED.property_type,
        bhk = EXCLUDED.bhk,
        listing_mode = EXCLUDED.listing_mode,
        monthly_rent = EXCLUDED.monthly_rent,
        deposit = EXCLUDED.deposit,
        maintenance_text = EXCLUDED.maintenance_text,
        area_sqft = EXCLUDED.area_sqft,
        furnishing = EXCLUDED.furnishing,
        facing = EXCLUDED.facing,
        parking = EXCLUDED.parking,
        portal_name = EXCLUDED.portal_name,
        listing_url = EXCLUDED.listing_url,
        owner_name = EXCLUDED.owner_name,
        owner_phone = EXCLUDED.owner_phone,
        highlights = EXCLUDED.highlights,
        photos = EXCLUDED.photos,
        status = EXCLUDED.status,
        updated_at = NOW()
      RETURNING *
    `) as Record<string, unknown>[];

    return NextResponse.json({
      success: true,
      data: mapPropertyRow(rows[0]),
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to save property';
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}
