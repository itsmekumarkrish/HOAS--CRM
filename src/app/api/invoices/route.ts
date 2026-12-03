import { NextResponse } from 'next/server';
import {
  ensureDbReady,
  getSql,
  hasDatabaseConfigured,
  mapInvoiceRequestRow,
  touchDataSyncVersion,
} from '@/lib/db';
import { InvoiceRequest, InvoiceRequestStatus } from '@/types/crm';
import { sendWebPushToTargets } from '@/lib/webPush';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    if (!hasDatabaseConfigured()) {
      return NextResponse.json({ success: true, data: [] });
    }
    await ensureDbReady();
    const sql = getSql();
    const rows = (await sql`
      SELECT * FROM crm_invoice_requests ORDER BY created_at DESC
    `) as Record<string, unknown>[];
    return NextResponse.json({
      success: true,
      data: rows.map(mapInvoiceRequestRow),
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to fetch invoice requests';
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const leadId = String(body.leadId || '');
    const customerName = String(body.customerName || '');
    const customerPhone = String(body.customerPhone || '');

    if (!leadId || !customerName || !customerPhone) {
      return NextResponse.json(
        { success: false, error: 'leadId, customerName and customerPhone are required.' },
        { status: 400 }
      );
    }

    const nowIso = new Date().toISOString();
    const id = String(body.id || `inv-${Date.now()}`);
    const amountLabel = String(body.amountLabel || '₹9,999 + GST');
    const customerEmail = body.customerEmail ? String(body.customerEmail) : null;
    const paymentRef = body.paymentRef ? String(body.paymentRef) : null;
    const paymentScreenshotUrl = body.paymentScreenshotUrl ? String(body.paymentScreenshotUrl) : null;
    const paymentScreenshotName = body.paymentScreenshotName ? String(body.paymentScreenshotName) : null;
    const notes = body.notes ? String(body.notes) : null;
    const requestedById = String(body.requestedById || 'admin-1');
    const requestedByName = String(body.requestedByName || 'Employee');
    const status: InvoiceRequestStatus =
      body.status === 'uploaded' || body.status === 'sent' ? body.status : 'pending';

    if (!hasDatabaseConfigured()) {
      const fallbackItem: InvoiceRequest = {
        id,
        leadId,
        customerName,
        customerPhone,
        customerEmail: customerEmail ?? undefined,
        amountLabel,
        paymentRef: paymentRef ?? undefined,
        paymentScreenshotUrl: paymentScreenshotUrl ?? undefined,
        paymentScreenshotName: paymentScreenshotName ?? undefined,
        notes: notes ?? undefined,
        requestedById,
        requestedByName,
        status,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      return NextResponse.json({ success: true, data: fallbackItem });
    }

    await ensureDbReady();
    const sql = getSql();
    const rows = (await sql`
      INSERT INTO crm_invoice_requests (
        id, lead_id, customer_name, customer_phone, customer_email,
        amount_label, payment_ref, payment_screenshot_url, payment_screenshot_name,
        notes, requested_by_id, requested_by_name,
        status, created_at, updated_at
      )
      VALUES (
        ${id}, ${leadId}, ${customerName}, ${customerPhone}, ${customerEmail},
        ${amountLabel}, ${paymentRef}, ${paymentScreenshotUrl}, ${paymentScreenshotName},
        ${notes}, ${requestedById}, ${requestedByName},
        ${status}, ${nowIso}, ${nowIso}
      )
      ON CONFLICT (id) DO UPDATE SET
        amount_label = COALESCE(NULLIF(EXCLUDED.amount_label, ''), crm_invoice_requests.amount_label),
        payment_ref = COALESCE(EXCLUDED.payment_ref, crm_invoice_requests.payment_ref),
        payment_screenshot_url = COALESCE(EXCLUDED.payment_screenshot_url, crm_invoice_requests.payment_screenshot_url),
        payment_screenshot_name = COALESCE(EXCLUDED.payment_screenshot_name, crm_invoice_requests.payment_screenshot_name),
        notes = COALESCE(EXCLUDED.notes, crm_invoice_requests.notes),
        updated_at = ${nowIso}
      RETURNING *
    `) as Record<string, unknown>[];

    await touchDataSyncVersion(sql);
    const created = mapInvoiceRequestRow(rows[0]);
    await sendWebPushToTargets(
      { role: 'admin' },
      {
        title: `New Invoice Request: ${created.customerName}`,
        body: `${created.requestedByName} requested ${created.amountLabel} invoice (${created.customerPhone}).`,
        url: '/',
        tag: `invoice-req-${created.id}`,
      }
    ).catch(() => {});

    return NextResponse.json({
      success: true,
      message: 'Invoice request submitted to Accounts.',
      data: created,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to create invoice request';
    return NextResponse.json({ success: false, error: message }, { status: 400 });
  }
}

export async function PATCH(request: Request) {
  try {
    const body = await request.json();
    const id = String(body.id || '');
    if (!id) {
      return NextResponse.json(
        { success: false, error: 'Invoice request id is required.' },
        { status: 400 }
      );
    }

    if (!hasDatabaseConfigured()) {
      return NextResponse.json({ success: true });
    }

    await ensureDbReady();
    const sql = getSql();
    const nowIso = new Date().toISOString();

    if (body.status !== undefined) {
      const nextStatus: InvoiceRequestStatus =
        body.status === 'uploaded' || body.status === 'sent' ? body.status : 'pending';
      await sql`
        UPDATE crm_invoice_requests
        SET status = ${nextStatus}, updated_at = ${nowIso}
        WHERE id = ${id}
      `;
    }

    if (body.invoiceUrl !== undefined || body.invoiceFileName !== undefined) {
      await sql`
        UPDATE crm_invoice_requests
        SET
          invoice_url = ${body.invoiceUrl ? String(body.invoiceUrl) : null},
          invoice_file_name = ${body.invoiceFileName ? String(body.invoiceFileName) : null},
          uploaded_by = ${body.uploadedBy ? String(body.uploadedBy) : 'Admin / Accounts'},
          updated_at = ${nowIso}
        WHERE id = ${id}
      `;
    }

    if (body.status === 'sent') {
      await sql`
        UPDATE crm_invoice_requests
        SET
          sent_by = ${body.sentBy ? String(body.sentBy) : 'Admin / Accounts'},
          sent_at = ${body.sentAt ? String(body.sentAt) : nowIso},
          updated_at = ${nowIso}
        WHERE id = ${id}
      `;
    }

    await touchDataSyncVersion(sql);
    const rows = (await sql`
      SELECT * FROM crm_invoice_requests WHERE id = ${id}
    `) as Record<string, unknown>[];

    const updated = rows[0] ? mapInvoiceRequestRow(rows[0]) : null;
    if (updated && (updated.status === 'uploaded' || updated.status === 'sent')) {
      await sendWebPushToTargets(
        { userName: updated.requestedByName },
        {
          title:
            updated.status === 'sent'
              ? `Invoice Sent: ${updated.customerName}`
              : `Invoice Uploaded: ${updated.customerName}`,
          body: `${updated.amountLabel} invoice is now ${updated.status} by Accounts.`,
          url: '/?tab=leads',
          tag: `invoice-upd-${updated.id}-${updated.status}`,
        }
      ).catch(() => {});
    }

    return NextResponse.json({
      success: true,
      data: rows[0] ? mapInvoiceRequestRow(rows[0]) : null,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to update invoice request';
    return NextResponse.json({ success: false, error: message }, { status: 400 });
  }
}
