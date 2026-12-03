import { NextResponse } from 'next/server';
import {
  ensureDbReady,
  getSql,
  hasDatabaseConfigured,
  mapCallRow,
  mapInvoiceRequestRow,
  mapLeadRow,
} from '@/lib/db';
import { computeIstFollowUps } from '@/lib/followUpSchedule';

export const dynamic = 'force-dynamic';

/**
 * Returns active pending follow-ups for an agent so the Android APK can schedule exact AlarmManager alerts.
 */
export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const agentName = (searchParams.get('agentName') || '').trim();
    const role = (searchParams.get('role') || 'employee').trim().toLowerCase();

    if (!hasDatabaseConfigured()) {
      return NextResponse.json({ success: true, reminders: [] });
    }

    await ensureDbReady();
    const sql = getSql();
    const [leadRows, callRows, invoiceRows] = await Promise.all([
      sql`SELECT * FROM crm_leads ORDER BY created_at DESC`,
      sql`SELECT * FROM crm_calls ORDER BY timestamp DESC`,
      sql`SELECT * FROM crm_invoice_requests ORDER BY updated_at DESC LIMIT 30`,
    ]);

    const leads = (leadRows as Record<string, unknown>[]).map(mapLeadRow);
    const calls = (callRows as Record<string, unknown>[]).map(mapCallRow);
    const invoices = (invoiceRows as Record<string, unknown>[]).map(mapInvoiceRequestRow);
    const nowMs = Date.now();
    const all = computeIstFollowUps(leads, calls, nowMs);

    const reminders = all.filter((item) => {
      if (item.completed) return false;
      // Keep future reminders + overdue items from the last 12 hours
      if (item.scheduledAtMs < nowMs - 12 * 3600 * 1000) return false;
      if (role === 'admin' || !agentName) return true;
      return item.agentName.trim().toLowerCase() === agentName.toLowerCase();
    });

    const cutoffMs = nowMs - 12 * 3600 * 1000;
    const invoiceAlerts = invoices
      .filter((inv) => {
        const updatedMs = new Date(inv.updatedAt).getTime();
        if (!Number.isFinite(updatedMs) || updatedMs < cutoffMs) return false;
        if (role === 'admin') {
          return inv.status === 'pending';
        }
        return (
          (inv.status === 'uploaded' || inv.status === 'sent') &&
          Boolean(agentName) &&
          inv.requestedByName.trim().toLowerCase() === agentName.toLowerCase()
        );
      })
      .map((inv) => ({
        id: inv.id,
        status: inv.status,
        title:
          inv.status === 'pending'
            ? `Invoice Request: ${inv.customerName}`
            : inv.status === 'uploaded'
            ? `Invoice Ready: ${inv.customerName}`
            : `Invoice Sent: ${inv.customerName}`,
        body:
          inv.status === 'pending'
            ? `${inv.requestedByName} requested ${inv.amountLabel} invoice.`
            : inv.status === 'uploaded'
            ? `${inv.uploadedBy || 'Admin'} uploaded the invoice PDF.`
            : `${inv.sentBy || 'Admin'} marked this invoice as Sent.`,
      }));

    return NextResponse.json({
      success: true,
      serverNowMs: nowMs,
      reminders,
      invoiceAlerts,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to load agent follow-ups';
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}
