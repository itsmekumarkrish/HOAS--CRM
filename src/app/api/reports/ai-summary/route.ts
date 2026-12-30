import { NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth';
import { getConfiguredAiProvider } from '@/lib/aiClient';
import type { DateRangeKey } from '@/lib/dateFilter';
import { generateAndMaybeSaveAiReport, listSavedAiReports } from '@/lib/dailyReportRunner';
import { isSuperAdminUser } from '@/lib/permissions';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const auth = await requireAuth(request);
    if (auth.error) return auth.error;
    if (!isSuperAdminUser(auth.user)) {
      return NextResponse.json(
        { success: false, error: 'AI Reports are restricted to Super Admin only.' },
        { status: 403 }
      );
    }

    const reports = await listSavedAiReports(20);
    const { provider } = getConfiguredAiProvider();
    return NextResponse.json({
      success: true,
      aiProvider: provider,
      reports,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to load AI reports';
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const auth = await requireAuth(request);
    if (auth.error) return auth.error;
    if (!isSuperAdminUser(auth.user)) {
      return NextResponse.json(
        { success: false, error: 'AI Reports are restricted to Super Admin only.' },
        { status: 403 }
      );
    }

    const body = (await request.json().catch(() => ({}))) as {
      dateRange?: DateRangeKey;
      customFrom?: string;
      customTo?: string;
      save?: boolean;
    };

    const dateRange: DateRangeKey = body.dateRange || 'today';
    const result = await generateAndMaybeSaveAiReport({
      actor: auth.user,
      dateRange,
      customFrom: body.customFrom,
      customTo: body.customTo,
      save: body.save !== false,
    });

    return NextResponse.json({
      success: true,
      aiProvider: result.aiProvider,
      report: result.report,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to generate AI report';
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}
