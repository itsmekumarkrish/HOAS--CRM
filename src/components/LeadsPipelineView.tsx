'use client';

// This file is kept for compatibility but is no longer rendered.
// The active Leads view is RunoLeadBuckets.tsx

import React from 'react';
import { Lead } from '@/types/crm';

interface LeadsPipelineViewProps {
  leads: Lead[];
  onAddLead: (lead: Partial<Lead>) => void;
  onUpdateStatus: (id: string, newStatus: string) => void;
}

export default function LeadsPipelineView({ leads }: LeadsPipelineViewProps) {
  return (
    <div className="p-4 text-slate-500 text-sm">
      {leads.length} leads (use the Leads tab).
    </div>
  );
}
