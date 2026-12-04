import { NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth';
import { extractGoogleSheetExportUrl } from '@/lib/bulkLeadsParser';
import { hasManagerPermission } from '@/lib/permissions';

export const dynamic = 'force-dynamic';

const MAX_SHEET_BYTES = 2 * 1024 * 1024;

export async function POST(request: Request) {
  try {
    const auth = await requireAuth(request);
    if (auth.error) return auth.error;

    if (!hasManagerPermission(auth.user, 'manageTeamLeads')) {
      return NextResponse.json(
        { success: false, error: 'Only Admin or permitted Managers can import Google Sheets.' },
        { status: 403 }
      );
    }

    const body = await request.json().catch(() => ({}));
    const rawUrl = String(body.url || '').trim();
    const exportUrl = extractGoogleSheetExportUrl(rawUrl);

    if (!exportUrl) {
      return NextResponse.json(
        {
          success: false,
          error:
            'Paste a valid Google Sheets URL (https://docs.google.com/spreadsheets/d/...).',
        },
        { status: 400 }
      );
    }

    const upstream = await fetch(exportUrl, {
      method: 'GET',
      cache: 'no-store',
      headers: {
        Accept: 'text/csv,text/plain,*/*',
        'User-Agent': 'HOAS-CRM-Sheet-Importer/1.0',
      },
    });

    if (upstream.status === 401 || upstream.status === 403) {
      return NextResponse.json(
        {
          success: false,
          error:
            'Google Sheet is private. Click Share → Anyone with the link (Viewer), or paste rows directly.',
        },
        { status: 400 }
      );
    }

    if (!upstream.ok) {
      return NextResponse.json(
        {
          success: false,
          error: `Could not fetch Google Sheet (HTTP ${upstream.status}). Check link sharing or copy-paste rows.`,
        },
        { status: 400 }
      );
    }

    const contentType = (upstream.headers.get('content-type') || '').toLowerCase();
    const text = await upstream.text();

    if (text.length > MAX_SHEET_BYTES) {
      return NextResponse.json(
        { success: false, error: 'Google Sheet exceeds 2MB import limit. Split into smaller batches.' },
        { status: 400 }
      );
    }

    // Google returns an HTML login wall instead of CSV when the sheet is restricted
    if (
      contentType.includes('text/html') ||
      text.trimStart().toLowerCase().startsWith('<!doctype html') ||
      text.trimStart().toLowerCase().startsWith('<html')
    ) {
      return NextResponse.json(
        {
          success: false,
          error:
            'This Google Sheet requires sign-in. Set Share → Anyone with the link (Viewer), or copy-paste rows directly.',
        },
        { status: 400 }
      );
    }

    return NextResponse.json({
      success: true,
      csvText: text,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to fetch Google Sheet';
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}
