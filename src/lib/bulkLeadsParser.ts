import { normalizePhone10 } from '@/lib/followUps';
import { IS_SOFTWARE_SALES } from '@/lib/tenantConfig';

export interface ParsedBulkLeadCandidate {
  rowNumber: number;
  name: string;
  phone: string;
  phone10: string;
  email?: string;
  source?: string;
  propertyInterest?: string;
  budget?: string;
  assignedAgent?: string;
}

export interface RejectedBulkLeadRow {
  rowNumber: number;
  rawName: string;
  rawPhone: string;
  reason: 'missing_name' | 'invalid_phone' | 'duplicate_in_crm' | 'duplicate_in_batch';
}

export interface BulkParsePreview {
  detectedColumns: string[];
  ready: ParsedBulkLeadCandidate[];
  duplicates: RejectedBulkLeadRow[];
  invalid: RejectedBulkLeadRow[];
}

type MappedField =
  | 'name'
  | 'phone'
  | 'email'
  | 'source'
  | 'propertyInterest'
  | 'budget'
  | 'assignedAgent';

const HEADER_ALIASES: Record<string, MappedField> = {
  name: 'name',
  fullname: 'name',
  customername: 'name',
  leadname: 'name',
  clientname: 'name',
  customer: 'name',
  client: 'name',
  lead: 'name',
  phone: 'phone',
  phonenumber: 'phone',
  mobile: 'phone',
  mobilenumber: 'phone',
  contact: 'phone',
  contactno: 'phone',
  contactnumber: 'phone',
  whatsapp: 'phone',
  whatsappno: 'phone',
  number: 'phone',
  tel: 'phone',
  telephone: 'phone',
  email: 'email',
  emailid: 'email',
  emailaddress: 'email',
  mail: 'email',
  source: 'source',
  leadsource: 'source',
  channel: 'source',
  platform: 'source',
  campaign: 'source',
  property: 'propertyInterest',
  propertyinterest: 'propertyInterest',
  project: 'propertyInterest',
  product: 'propertyInterest',
  productname: 'propertyInterest',
  software: 'propertyInterest',
  plan: 'propertyInterest',
  package: 'propertyInterest',
  service: 'propertyInterest',
  requirement: 'propertyInterest',
  configuration: 'propertyInterest',
  unit: 'propertyInterest',
  stay: 'propertyInterest',
  interest: 'propertyInterest',
  note: 'propertyInterest',
  notes: 'propertyInterest',
  remark: 'propertyInterest',
  remarks: 'propertyInterest',
  budget: 'budget',
  dealvalue: 'budget',
  value: 'budget',
  ticket: 'budget',
  mrr: 'budget',
  arr: 'budget',
  price: 'budget',
  amount: 'budget',
  income: 'budget',
  assigned: 'assignedAgent',
  assignedagent: 'assignedAgent',
  assignedto: 'assignedAgent',
  agent: 'assignedAgent',
  owner: 'assignedAgent',
  staff: 'assignedAgent',
  employee: 'assignedAgent',
  telecaller: 'assignedAgent',
};

export function extractGoogleSheetExportUrl(rawUrl: string): string | null {
  try {
    const trimmed = String(rawUrl || '').trim();
    if (!trimmed) return null;
    const url = new URL(trimmed);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    if (url.hostname.toLowerCase() !== 'docs.google.com') return null;

    const match = url.pathname.match(/^\/spreadsheets\/d\/([a-zA-Z0-9_-]{10,})/);
    if (!match?.[1]) return null;
    const sheetId = match[1];

    let gid = url.searchParams.get('gid') || '';
    if (!gid && url.hash) {
      const hashMatch = url.hash.match(/gid=(\d+)/);
      if (hashMatch?.[1]) gid = hashMatch[1];
    }
    if (gid && !/^\d+$/.test(gid)) gid = '';

    return `https://docs.google.com/spreadsheets/d/${sheetId}/export?format=csv${
      gid ? `&gid=${gid}` : ''
    }`;
  } catch {
    return null;
  }
}

/**
 * Parses CSV or tab-separated Google Sheets text (RFC-4180 quotes, BOM & CRLF safe).
 */
export function parseDelimitedRows(rawText: string): string[][] {
  const cleaned = String(rawText || '').replace(/^\uFEFF/, '').trim();
  if (!cleaned) return [];

  // Detect tab vs comma using the first non-empty line outside quotes
  const firstLine = cleaned.split(/\r?\n/, 1)[0] || '';
  const tabCount = (firstLine.match(/\t/g) || []).length;
  const commaCount = (firstLine.match(/,/g) || []).length;
  const delimiter = tabCount > commaCount ? '\t' : ',';

  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < cleaned.length; i += 1) {
    const ch = cleaned[i];
    const next = cleaned[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        cell += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(cell.trim());
      cell = '';
    } else if (ch === '\r' && next === '\n') {
      row.push(cell.trim());
      if (row.some((v) => v !== '')) rows.push(row);
      row = [];
      cell = '';
      i += 1;
    } else if (ch === '\n' || ch === '\r') {
      row.push(cell.trim());
      if (row.some((v) => v !== '')) rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }

  row.push(cell.trim());
  if (row.some((v) => v !== '')) rows.push(row);
  return rows;
}

function normalizeHeaderToken(raw: string): string {
  return String(raw || '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

function cleanPhoneDisplay(raw: string): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  // Strip spreadsheet accidental formatting like spaces or tabs inside numbers cleanly
  return trimmed.replace(/\s+/g, ' ');
}

export function buildBulkLeadPreview(
  rawText: string,
  existingPhone10s: Set<string>
): BulkParsePreview {
  const rows = parseDelimitedRows(rawText);
  if (rows.length === 0) {
    return { detectedColumns: [], ready: [], duplicates: [], invalid: [] };
  }

  // Detect whether row 0 is a header row
  const headerMap = new Map<number, MappedField>();
  const detectedColumns: string[] = [];
  rows[0].forEach((cell, idx) => {
    const mapped = HEADER_ALIASES[normalizeHeaderToken(cell)];
    if (mapped && !Array.from(headerMap.values()).includes(mapped)) {
      headerMap.set(idx, mapped);
      detectedColumns.push(mapped);
    }
  });

  const hasHeaderRow = headerMap.size >= 1;
  let dataStartIdx = hasHeaderRow ? 1 : 0;

  // Fallback headerless heuristic: infer columns from row 0 if no header matched
  if (!hasHeaderRow) {
    rows[0].forEach((cell, idx) => {
      if (normalizePhone10(cell).length === 10 && !Array.from(headerMap.values()).includes('phone')) {
        headerMap.set(idx, 'phone');
        detectedColumns.push('phone');
      } else if (/@/.test(cell) && !Array.from(headerMap.values()).includes('email')) {
        headerMap.set(idx, 'email');
        detectedColumns.push('email');
      } else if (!Array.from(headerMap.values()).includes('name')) {
        headerMap.set(idx, 'name');
        detectedColumns.push('name');
      }
    });
    dataStartIdx = 0;
  }

  const ready: ParsedBulkLeadCandidate[] = [];
  const duplicates: RejectedBulkLeadRow[] = [];
  const invalid: RejectedBulkLeadRow[] = [];
  const seenBatchPhones = new Set<string>();

  for (let i = dataStartIdx; i < rows.length; i += 1) {
    const cols = rows[i];
    const rowNumber = i + 1;
    const record: Partial<Record<MappedField, string>> = {};
    headerMap.forEach((field, colIdx) => {
      if (colIdx < cols.length) {
        record[field] = cols[colIdx];
      }
    });

    const name = String(record.name || '').trim();
    const rawPhone = cleanPhoneDisplay(record.phone || '');
    const phone10 = normalizePhone10(rawPhone);

    if (!name && !rawPhone) continue;

    if (!name) {
      invalid.push({
        rowNumber,
        rawName: '',
        rawPhone,
        reason: 'missing_name',
      });
      continue;
    }

    if (phone10.length !== 10) {
      invalid.push({
        rowNumber,
        rawName: name,
        rawPhone,
        reason: 'invalid_phone',
      });
      continue;
    }

    if (existingPhone10s.has(phone10)) {
      duplicates.push({
        rowNumber,
        rawName: name,
        rawPhone,
        reason: 'duplicate_in_crm',
      });
      continue;
    }

    if (seenBatchPhones.has(phone10)) {
      duplicates.push({
        rowNumber,
        rawName: name,
        rawPhone,
        reason: 'duplicate_in_batch',
      });
      continue;
    }

    seenBatchPhones.add(phone10);

    ready.push({
      rowNumber,
      name,
      phone: rawPhone,
      phone10,
      email: record.email?.trim() || undefined,
      source: record.source?.trim() || undefined,
      propertyInterest: record.propertyInterest?.trim() || undefined,
      budget: record.budget?.trim() || undefined,
      assignedAgent: record.assignedAgent?.trim() || undefined,
    });
  }

  return {
    detectedColumns,
    ready,
    duplicates,
    invalid,
  };
}

export const SAMPLE_BULK_LEADS_CSV = IS_SOFTWARE_SALES
  ? [
      'Name,Phone,Email,Source,Product,Deal Value,Assigned Agent',
      'Rahul Verma,+91 98450 11223,rahul@techcorp.in,Website,CRM Pro (15 Users),₹45,000/yr,',
      'Priya Nair,98801 44556,priya@cloudops.io,LinkedIn,ERP Suite Basic,₹30,000/yr,',
      'Karthik Gowda,97410 77889,karthik@retailx.in,Google Sheet,POS Billing Pro,₹18,000/yr,',
    ].join('\n')
  : [
      'Name,Phone,Email,Source,Property,Budget,Assigned Agent',
      'Rahul Sharma,+91 98450 11223,rahul@example.com,99acres,3BHK Mysuru Road,85 Lakhs - 1.2 Cr,',
      'Priya Nair,98801 44556,,MagicBricks,2BHK Whitefield,65 Lakhs,',
      'Karthik Gowda,97410 77889,karthik@example.com,Google Sheet,Villa Plot Sarjapur,1.1 Cr,',
    ].join('\n');
