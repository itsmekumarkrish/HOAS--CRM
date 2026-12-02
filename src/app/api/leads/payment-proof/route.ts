import { NextResponse } from 'next/server';
import { put } from '@vercel/blob';
import {
  ensureDbReady,
  getSql,
  hasDatabaseConfigured,
  mapLeadRow,
  touchDataSyncVersion,
} from '@/lib/db';

export async function POST(request: Request) {
  try {
    const formData = await request.formData();
    const leadId = formData.get('leadId')?.toString() || '';
    const paymentRefRaw = formData.get('paymentRef')?.toString();
    const file = formData.get('file');

    if (!leadId) {
      return NextResponse.json(
        { success: false, error: 'leadId is required.' },
        { status: 400 }
      );
    }

    let paymentScreenshotUrl: string | undefined;
    let paymentScreenshotName: string | undefined;

    if (file instanceof File && file.size > 0) {
      paymentScreenshotName = file.name || 'payment-screenshot.png';
      if (process.env.BLOB_READ_WRITE_TOKEN) {
        const safeName = paymentScreenshotName.replace(/[^a-zA-Z0-9._-]/g, '_');
        const pathname = `payment-proofs/${leadId}/${Date.now()}_${safeName}`;
        const blob = await put(pathname, file, {
          access: 'public',
          addRandomSuffix: true,
          contentType: file.type || 'image/png',
        });
        paymentScreenshotUrl = blob.url;
      } else {
        if (file.size > 1_500_000) {
          return NextResponse.json(
            { success: false, error: 'Screenshot exceeds 1.5MB fallback limit.' },
            { status: 400 }
          );
        }
        const buf = Buffer.from(await file.arrayBuffer());
        const mime = file.type || 'image/png';
        paymentScreenshotUrl = `data:${mime};base64,${buf.toString('base64')}`;
      }
    }

    if (!hasDatabaseConfigured()) {
      return NextResponse.json({
        success: true,
        paymentRef: paymentRefRaw?.trim() || undefined,
        paymentScreenshotUrl,
        paymentScreenshotName,
      });
    }

    await ensureDbReady();
    const sql = getSql();
    const nextRef = paymentRefRaw !== undefined ? paymentRefRaw.trim() || null : undefined;

    if (nextRef !== undefined) {
      await sql`
        UPDATE crm_leads
        SET payment_ref = ${nextRef}
        WHERE id = ${leadId}
      `;
    }

    if (paymentScreenshotUrl) {
      await sql`
        UPDATE crm_leads
        SET
          payment_screenshot_url = ${paymentScreenshotUrl},
          payment_screenshot_name = ${paymentScreenshotName ?? null}
        WHERE id = ${leadId}
      `;
    }

    // Keep any matching invoice request in sync with uploaded proof & reference number
    await sql`
      UPDATE crm_invoice_requests
      SET
        payment_ref = COALESCE(${nextRef ?? null}, payment_ref),
        payment_screenshot_url = COALESCE(${paymentScreenshotUrl ?? null}, payment_screenshot_url),
        payment_screenshot_name = COALESCE(${paymentScreenshotName ?? null}, payment_screenshot_name),
        updated_at = ${new Date().toISOString()}
      WHERE lead_id = ${leadId}
    `;

    await touchDataSyncVersion(sql);
    const rows = (await sql`SELECT * FROM crm_leads WHERE id = ${leadId}`) as Record<
      string,
      unknown
    >[];

    return NextResponse.json({
      success: true,
      data: rows[0] ? mapLeadRow(rows[0]) : null,
      paymentRef: nextRef ?? undefined,
      paymentScreenshotUrl,
      paymentScreenshotName,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Payment proof upload failed';
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}
