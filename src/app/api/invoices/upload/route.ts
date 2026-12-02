import { NextResponse } from 'next/server';
import { put } from '@vercel/blob';
import {
  ensureDbReady,
  getSql,
  hasDatabaseConfigured,
  mapInvoiceRequestRow,
  touchDataSyncVersion,
} from '@/lib/db';

export async function POST(request: Request) {
  try {
    const formData = await request.formData();
    const file = formData.get('file');
    const requestId = formData.get('requestId')?.toString();
    const uploadedBy = formData.get('uploadedBy')?.toString() || 'Admin / Accounts';
    const markSent = formData.get('markSent')?.toString() === 'true';

    if (!(file instanceof File)) {
      return NextResponse.json(
        { success: false, error: 'Invoice file is required.' },
        { status: 400 }
      );
    }

    let invoiceUrl = '';
    const originalName = file.name || 'invoice.pdf';

    if (process.env.BLOB_READ_WRITE_TOKEN) {
      const safeName = originalName.replace(/[^a-zA-Z0-9._-]/g, '_');
      const pathname = `invoices/${requestId || 'general'}/${Date.now()}_${safeName}`;
      const blob = await put(pathname, file, {
        access: 'public',
        addRandomSuffix: true,
        contentType: file.type || 'application/pdf',
      });
      invoiceUrl = blob.url;
    } else {
      if (file.size > 1_500_000) {
        return NextResponse.json(
          { success: false, error: 'File exceeds 1.5MB fallback limit.' },
          { status: 400 }
        );
      }
      const buf = Buffer.from(await file.arrayBuffer());
      const mime = file.type || 'application/pdf';
      invoiceUrl = `data:${mime};base64,${buf.toString('base64')}`;
    }

    let updatedRecord = null;
    if (requestId && hasDatabaseConfigured()) {
      await ensureDbReady();
      const sql = getSql();
      const nowIso = new Date().toISOString();
      const nextStatus = markSent ? 'sent' : 'uploaded';
      const rows = (await sql`
        UPDATE crm_invoice_requests
        SET
          invoice_url = ${invoiceUrl},
          invoice_file_name = ${originalName},
          uploaded_by = ${uploadedBy},
          status = ${nextStatus},
          sent_by = CASE WHEN ${markSent} THEN ${uploadedBy} ELSE sent_by END,
          sent_at = CASE WHEN ${markSent} THEN ${nowIso}::timestamptz ELSE sent_at END,
          updated_at = ${nowIso}
        WHERE id = ${requestId}
        RETURNING *
      `) as Record<string, unknown>[];
      await touchDataSyncVersion(sql);
      if (rows[0]) {
        updatedRecord = mapInvoiceRequestRow(rows[0]);
      }
    }

    return NextResponse.json({
      success: true,
      invoiceUrl,
      invoiceFileName: originalName,
      data: updatedRecord,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Invoice upload failed';
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}
