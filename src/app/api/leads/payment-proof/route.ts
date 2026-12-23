import { NextResponse } from 'next/server';
import { put } from '@vercel/blob';
import { requireAuth, sanitizePathSegment, validateUploadFile } from '@/lib/auth';
import {
  ensureDbReady,
  getSql,
  hasDatabaseConfigured,
  mapLeadRow,
  touchDataSyncVersion,
} from '@/lib/db';
import { preparePaymentProofDriveEvent, scheduleLiveDriveSync } from '@/lib/googleDriveBackup';

export async function POST(request: Request) {
  try {
    const auth = await requireAuth(request);
    if (auth.error) return auth.error;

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
      const check = validateUploadFile(file, 'image_or_pdf');
      if (!check.ok) {
        return NextResponse.json({ success: false, error: check.error }, { status: 400 });
      }
      paymentScreenshotName = file.name || `payment-proof.${check.ext}`;
      if (process.env.BLOB_READ_WRITE_TOKEN) {
        const safeLeadId = sanitizePathSegment(leadId, 'lead');
        const pathname = `payment-proofs/${safeLeadId}/${Date.now()}_proof.${check.ext}`;
        const blob = await put(pathname, file, {
          access: 'public',
          addRandomSuffix: true,
          contentType: check.contentType,
        });
        paymentScreenshotUrl = blob.url;
      } else {
        if (file.size > 250_000) {
          return NextResponse.json(
            { success: false, error: 'Screenshot exceeds 250KB fallback limit.' },
            { status: 400 }
          );
        }
        const buf = Buffer.from(await file.arrayBuffer());
        paymentScreenshotUrl = `data:${check.contentType};base64,${buf.toString('base64')}`;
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

    await touchDataSyncVersion(sql, ['leads', 'invoices']);
    const rows = (await sql`SELECT * FROM crm_leads WHERE id = ${leadId}`) as Record<
      string,
      unknown
    >[];

    const updatedLead = rows[0] ? mapLeadRow(rows[0]) : null;
    if (updatedLead) {
      scheduleLiveDriveSync(() => [preparePaymentProofDriveEvent(updatedLead)]);
    }

    return NextResponse.json({
      success: true,
      data: updatedLead,
      paymentRef: nextRef ?? undefined,
      paymentScreenshotUrl,
      paymentScreenshotName,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Payment proof upload failed';
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}
