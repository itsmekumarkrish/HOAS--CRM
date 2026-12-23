import { NextResponse } from 'next/server';
import { put } from '@vercel/blob';
import { requireAuth, sanitizePathSegment, validateUploadFile } from '@/lib/auth';
import { hasManagerPermission } from '@/lib/permissions';
import {
  ensureDbReady,
  getSql,
  hasDatabaseConfigured,
  mapInvoiceRequestRow,
  touchDataSyncVersion,
} from '@/lib/db';
import { sendWebPushToTargets } from '@/lib/webPush';
import { prepareInvoiceDriveEvent, scheduleLiveDriveSync } from '@/lib/googleDriveBackup';

export async function POST(request: Request) {
  try {
    const auth = await requireAuth(request);
    if (auth.error) return auth.error;
    if (!hasManagerPermission(auth.user, 'manageInvoices')) {
      return NextResponse.json(
        { success: false, error: 'Invoice management permission required.' },
        { status: 403 }
      );
    }

    const formData = await request.formData();
    const file = formData.get('file');
    const requestId = formData.get('requestId')?.toString();
    const uploadedBy = formData.get('uploadedBy')?.toString() || auth.user.name;
    const markSent = formData.get('markSent')?.toString() === 'true';

    if (!(file instanceof File) || file.size === 0) {
      return NextResponse.json(
        { success: false, error: 'Non-empty invoice file is required.' },
        { status: 400 }
      );
    }

    const check = validateUploadFile(file, 'image_or_pdf');
    if (!check.ok) {
      return NextResponse.json({ success: false, error: check.error }, { status: 400 });
    }

    let invoiceUrl = '';
    const originalName = file.name || `invoice.${check.ext}`;

    if (process.env.BLOB_READ_WRITE_TOKEN) {
      const safeReq = sanitizePathSegment(requestId || 'general', 'general');
      const pathname = `invoices/${safeReq}/${Date.now()}_invoice.${check.ext}`;
      const blob = await put(pathname, file, {
        access: 'public',
        addRandomSuffix: true,
        contentType: check.contentType,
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
      invoiceUrl = `data:${check.contentType};base64,${buf.toString('base64')}`;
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
      await touchDataSyncVersion(sql, 'invoices');
      if (rows[0]) {
        const uploadedRecord = mapInvoiceRequestRow(rows[0]);
        updatedRecord = uploadedRecord;
        const leadOwnerRows = (await sql`
          SELECT assigned_agent FROM crm_leads WHERE id = ${uploadedRecord.leadId} LIMIT 1
        `) as { assigned_agent?: string }[];
        const leadOwner = leadOwnerRows[0]?.assigned_agent;
        scheduleLiveDriveSync(() => [prepareInvoiceDriveEvent(uploadedRecord, leadOwner)]);
        await sendWebPushToTargets(
          { userId: updatedRecord.requestedById, userName: updatedRecord.requestedByName },
          {
            title: markSent
              ? `Invoice Sent: ${updatedRecord.customerName}`
              : `Invoice Uploaded: ${updatedRecord.customerName}`,
            body: `${updatedRecord.amountLabel} invoice is now ${updatedRecord.status} by Accounts.`,
            url: '/?tab=leads',
            tag: `invoice-upd-${updatedRecord.id}-${updatedRecord.status}`,
          }
        ).catch(() => {});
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
