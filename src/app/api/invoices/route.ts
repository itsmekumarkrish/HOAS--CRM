import { NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth';
import {
  ensureDbReady,
  getSql,
  hasDatabaseConfigured,
  mapInvoiceRequestRow,
  touchDataSyncVersion,
} from '@/lib/db';
import { InvoiceRequest, InvoiceRequestStatus } from '@/types/crm';
import { findManagersForEmployee, hasManagerPermission } from '@/lib/permissions';
import { sendWebPushToTargets } from '@/lib/webPush';
import { mapUserRow } from '@/lib/db';
import { prepareInvoiceDriveEvent, scheduleLiveDriveSync } from '@/lib/googleDriveBackup';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const auth = await requireAuth(request);
    if (auth.error) return auth.error;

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
    const auth = await requireAuth(request);
    if (auth.error) return auth.error;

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
    const amountLabel = String(body.amountLabel || 'Booking / Payment');
    const customerEmail = body.customerEmail ? String(body.customerEmail) : null;
    const paymentRef = body.paymentRef ? String(body.paymentRef) : null;
    const paymentScreenshotUrl = body.paymentScreenshotUrl ? String(body.paymentScreenshotUrl) : null;
    const paymentScreenshotName = body.paymentScreenshotName ? String(body.paymentScreenshotName) : null;
    const notes = body.notes ? String(body.notes) : null;
    const requestedById = auth.user.id;
    const requestedByName = auth.user.name;
    const status: InvoiceRequestStatus = 'pending';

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
    const existingRows = (await sql`
      SELECT id FROM crm_invoice_requests WHERE id = ${id} LIMIT 1
    `) as { id: string }[];
    const isNewRequest = existingRows.length === 0;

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

    await touchDataSyncVersion(sql, 'invoices');
    const created = mapInvoiceRequestRow(rows[0]);
    const leadOwnerRows = (await sql`
      SELECT assigned_agent FROM crm_leads WHERE id = ${created.leadId} LIMIT 1
    `) as { assigned_agent?: string }[];
    const leadOwner = leadOwnerRows[0]?.assigned_agent;
    scheduleLiveDriveSync(() => [prepareInvoiceDriveEvent(created, leadOwner)]);
    if (isNewRequest && created.status === 'pending') {
      await sendWebPushToTargets(
        { role: 'admin' },
        {
          title: `New Invoice Request: ${created.customerName}`,
          body: `${created.requestedByName} requested ${created.amountLabel} invoice (${created.customerPhone}).`,
          url: '/',
          tag: `invoice-req-${created.id}`,
        }
      ).catch(() => {});

      try {
        const userRows = (await sql`SELECT * FROM crm_users WHERE is_active = TRUE`) as Record<
          string,
          unknown
        >[];
        const allUsers = userRows.map(mapUserRow);
        const permittedManagers = findManagersForEmployee(
          allUsers,
          created.requestedById,
          created.requestedByName,
          'manageInvoices'
        );
        for (const mgr of permittedManagers) {
          await sendWebPushToTargets(
            { userId: mgr.id, userName: mgr.name },
            {
              title: `New Invoice Request: ${created.customerName}`,
              body: `${created.requestedByName} requested ${created.amountLabel} invoice (${created.customerPhone}).`,
              url: '/',
              tag: `invoice-req-${created.id}-${mgr.id}`,
            }
          ).catch(() => {});
        }
      } catch {
        // Ignore manager push lookup errors
      }
    }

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
    const auth = await requireAuth(request);
    if (auth.error) return auth.error;
    if (!hasManagerPermission(auth.user, 'manageInvoices')) {
      return NextResponse.json(
        { success: false, error: 'Invoice management permission required.' },
        { status: 403 }
      );
    }

    const body = await request.json();

    if (body.action === 'archive_sent') {
      if (!hasDatabaseConfigured()) {
        return NextResponse.json({ success: true, data: [] });
      }
      await ensureDbReady();
      const sql = getSql();
      const nowIso = new Date().toISOString();
      const rows = (await sql`
        UPDATE crm_invoice_requests
        SET
          archived_at = ${nowIso}::timestamptz,
          archived_by = ${auth.user.name},
          updated_at = ${nowIso}
        WHERE archived_at IS NULL AND status = 'sent'
        RETURNING *
      `) as Record<string, unknown>[];
      await touchDataSyncVersion(sql, 'invoices');
      return NextResponse.json({
        success: true,
        data: rows.map(mapInvoiceRequestRow),
      });
    }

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
    const existing = (await sql`
      SELECT * FROM crm_invoice_requests WHERE id = ${id} LIMIT 1
    `) as Record<string, unknown>[];
    if (!existing[0]) {
      return NextResponse.json({ success: false, error: 'Invoice request not found.' }, { status: 404 });
    }
    const prevStatus = String(existing[0].status || 'pending');
    const nowIso = new Date().toISOString();

    const hasStatus = body.status !== undefined;
    const nextStatus: InvoiceRequestStatus =
      body.status === 'uploaded' || body.status === 'sent' ? body.status : 'pending';
    const hasUrl = body.invoiceUrl !== undefined;
    const nextUrl = hasUrl ? (body.invoiceUrl ? String(body.invoiceUrl) : null) : null;
    const hasFileName = body.invoiceFileName !== undefined;
    const nextFileName = hasFileName ? (body.invoiceFileName ? String(body.invoiceFileName) : null) : null;
    const hasArchived = typeof body.archived === 'boolean';
    const nextArchived = body.archived === true;
    const uploader = body.uploadedBy ? String(body.uploadedBy) : auth.user.name;
    const sender = body.sentBy ? String(body.sentBy) : auth.user.name;
    const sentAt = body.sentAt ? String(body.sentAt) : nowIso;
    const archivedBy = body.archivedBy ? String(body.archivedBy) : auth.user.name;

    const rows = (await sql`
      UPDATE crm_invoice_requests
      SET
        status = CASE WHEN ${hasStatus} THEN ${nextStatus} ELSE status END,
        invoice_url = CASE WHEN ${hasUrl} THEN ${nextUrl} ELSE invoice_url END,
        invoice_file_name = CASE WHEN ${hasFileName} THEN ${nextFileName} ELSE invoice_file_name END,
        uploaded_by = CASE WHEN ${hasUrl || hasFileName} THEN ${uploader} ELSE uploaded_by END,
        sent_by = CASE WHEN ${hasStatus && nextStatus === 'sent'} THEN ${sender} ELSE sent_by END,
        sent_at = CASE WHEN ${hasStatus && nextStatus === 'sent'} THEN ${sentAt}::timestamptz ELSE sent_at END,
        archived_at = CASE
          WHEN ${hasArchived && nextArchived} THEN ${nowIso}::timestamptz
          WHEN ${hasArchived && !nextArchived} THEN NULL
          ELSE archived_at
        END,
        archived_by = CASE
          WHEN ${hasArchived && nextArchived} THEN ${archivedBy}
          WHEN ${hasArchived && !nextArchived} THEN NULL
          ELSE archived_by
        END,
        updated_at = ${nowIso}
      WHERE id = ${id}
      RETURNING *
    `) as Record<string, unknown>[];

    await touchDataSyncVersion(sql, 'invoices');
    const updated = rows[0] ? mapInvoiceRequestRow(rows[0]) : null;
    if (updated) {
      const leadOwnerRows = (await sql`
        SELECT assigned_agent FROM crm_leads WHERE id = ${updated.leadId} LIMIT 1
      `) as { assigned_agent?: string }[];
      const leadOwner = leadOwnerRows[0]?.assigned_agent;
      scheduleLiveDriveSync(() => [prepareInvoiceDriveEvent(updated, leadOwner)]);
    }
    if (
      updated &&
      updated.status !== prevStatus &&
      (updated.status === 'uploaded' || updated.status === 'sent')
    ) {
      await sendWebPushToTargets(
        { userId: updated.requestedById, userName: updated.requestedByName },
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
      data: updated,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to update invoice request';
    return NextResponse.json({ success: false, error: message }, { status: 400 });
  }
}

export async function DELETE(request: Request) {
  try {
    const auth = await requireAuth(request);
    if (auth.error) return auth.error;
    if (auth.user.role !== 'admin') {
      return NextResponse.json(
        { success: false, error: 'Only Admin can permanently delete invoice requests.' },
        { status: 403 }
      );
    }

    const url = new URL(request.url);
    let id = url.searchParams.get('id') || '';
    if (!id) {
      try {
        const body = await request.json();
        id = String(body.id || '');
      } catch {
        // Ignore empty body when query param missing
      }
    }
    if (!id) {
      return NextResponse.json(
        { success: false, error: 'Invoice request id is required.' },
        { status: 400 }
      );
    }

    if (!hasDatabaseConfigured()) {
      return NextResponse.json({ success: true, deletedId: id });
    }

    await ensureDbReady();
    const sql = getSql();
    const deletedRows = (await sql`
      DELETE FROM crm_invoice_requests WHERE id = ${id} RETURNING id
    `) as { id: string }[];
    if (!deletedRows[0]) {
      return NextResponse.json(
        { success: false, error: 'Invoice request not found.' },
        { status: 404 }
      );
    }

    await touchDataSyncVersion(sql, 'invoices');
    return NextResponse.json({ success: true, deletedId: deletedRows[0].id });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to delete invoice request';
    return NextResponse.json({ success: false, error: message }, { status: 400 });
  }
}
