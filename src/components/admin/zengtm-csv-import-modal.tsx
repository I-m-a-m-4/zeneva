'use client';

import React, { useState, useMemo } from 'react';
import { adminAuthFetch } from '@/lib/admin-auth-fetch';
import {
  Upload,
  FileSpreadsheet,
  CheckCircle2,
  Loader2,
  AlertCircle,
  ShieldCheck,
  Mail,
  MessageCircle,
  UserCheck,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';

interface ParsedCsvLead {
  company: string;
  domain: string;
  email: string | null;
  phone: string | null;
  whatsapp: string | null;
  contactName: string | null;
  contactRole: string | null;
  location: string | null;
  instagram: string | null;
  description: string | null;
}

interface ZenGtmCsvImportModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  campaignId: string;
  campaignTitle: string;
  onImported: (summary: { imported: number; verifiedNow: number; skippedJunk: number }) => void;
}

// RFC-4180 compliant lightweight CSV parser (handles quoted fields containing commas & newlines)
function parseCsvRows(raw: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  const text = raw.replace(/\r\n/g, '\n').replace(/\r/g, '\n');

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field.trim());
      field = '';
    } else if (ch === '\n') {
      row.push(field.trim());
      if (row.some((cell) => cell.length > 0)) rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field.trim());
    if (row.some((cell) => cell.length > 0)) rows.push(row);
  }
  return rows;
}

function findColIdx(headers: string[], patterns: RegExp[]): number {
  for (const re of patterns) {
    const idx = headers.findIndex((h) => re.test(h));
    if (idx !== -1) return idx;
  }
  return -1;
}

function extractLeadsFromCsv(raw: string): { leads: ParsedCsvLead[]; detectedFormat: string } {
  const rows = parseCsvRows(raw);
  if (rows.length < 2) return { leads: [], detectedFormat: 'Unknown' };

  const headers = rows[0].map((h) => h.toLowerCase().replace(/[^a-z0-9_ ]/g, '').trim());

  const isApollo = headers.some((h) => /apollo|email status|person linkedin/.test(h));
  const isOutscraper = headers.some((h) => /google_id|place_id|reviews_count|site|full_address/.test(h));
  const detectedFormat = isApollo
    ? 'Apollo / Clay Export'
    : isOutscraper
      ? 'Outscraper / Google Maps Export'
      : 'Standard CSV List';

  const companyIdx = findColIdx(headers, [/^company(\s*name)?$/, /^organization/, /^business(\s*name)?$/, /^store/, /^name$/, /^title$/]);
  const domainIdx = findColIdx(headers, [/^website$/, /^company\s*website$/, /^domain$/, /^site$/, /^url$/]);
  const emailIdx = findColIdx(headers, [/^work\s*email$/, /^email(\s*address)?$/, /^email_1$/, /^contact\s*email$/]);
  const phoneIdx = findColIdx(headers, [/^phone$/, /^mobile/, /^corporate\s*phone$/, /^phone_1$/, /^telephone$/]);
  const waIdx = findColIdx(headers, [/^whatsapp/, /^wa$/]);
  const firstIdx = findColIdx(headers, [/^first\s*name$/, /^firstname$/]);
  const lastIdx = findColIdx(headers, [/^last\s*name$/, /^lastname$/]);
  const fullNameIdx = findColIdx(headers, [/^full\s*name$/, /^contact(\s*name)?$/, /^owner/, /^founder/, /^person\s*name$/]);
  const roleIdx = findColIdx(headers, [/^title$/, /^job\s*title$/, /^role$/, /^position$/]);
  const cityIdx = findColIdx(headers, [/^city$/, /^location$/, /^full_address$/, /^address$/]);
  const countryIdx = findColIdx(headers, [/^country$/]);
  const igIdx = findColIdx(headers, [/^instagram/, /^ig$/]);
  const descIdx = findColIdx(headers, [/^description$/, /^category$/, /^subtypes$/, /^industry$/, /^notes$/]);

  const leads: ParsedCsvLead[] = [];

  for (let r = 1; r < rows.length && leads.length < 1000; r++) {
    const cols = rows[r];
    const get = (idx: number) => (idx >= 0 && idx < cols.length ? cols[idx].trim() : '');

    const rawEmail = get(emailIdx).toLowerCase();
    const email = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(rawEmail) ? rawEmail : null;

    const rawDom = get(domainIdx);
    let domain = rawDom
      .replace(/^https?:\/\//i, '')
      .replace(/^www\./i, '')
      .split('/')[0]
      .toLowerCase()
      .trim();
    if (!domain && email && !/@(?:gmail|yahoo|outlook|hotmail|icloud)\.com$/i.test(email)) {
      domain = email.split('@')[1];
    }

    const first = get(firstIdx);
    const last = get(lastIdx);
    const contactName = get(fullNameIdx) || `${first} ${last}`.trim() || null;

    const company = get(companyIdx) || domain || (email ? email.split('@')[0] : '');
    if (!company && !email && !get(phoneIdx)) continue;

    const phone = get(phoneIdx) || null;
    const rawWa = get(waIdx) || phone || '';
    const digits = rawWa.replace(/[^0-9]/g, '');
    const whatsapp =
      digits.startsWith('0') && digits.length === 11
        ? `234${digits.slice(1)}`
        : digits.length >= 10 && digits.length <= 15 && !digits.startsWith('0')
          ? digits
          : null;

    const city = get(cityIdx);
    const country = get(countryIdx);
    const location = [city, country].filter(Boolean).join(', ') || null;

    const rawIg = get(igIdx);
    const igMatch = rawIg.match(/(?:instagram\.com\/|@)([a-zA-Z0-9._]{2,30})/i);
    const instagram = igMatch ? `@${igMatch[1]}` : rawIg.startsWith('@') ? rawIg : null;

    leads.push({
      company: company || domain || 'Retail Store',
      domain: domain || (email ? email.replace(/[^a-z0-9]/g, '').slice(0, 32) : company.toLowerCase().replace(/[^a-z0-9]+/g, '')),
      email,
      phone,
      whatsapp,
      contactName,
      contactRole: get(roleIdx) || (contactName ? 'Owner / Decision Maker' : null),
      location,
      instagram,
      description: get(descIdx) || null,
    });
  }

  return { leads, detectedFormat };
}

export function ZenGtmCsvImportModal({
  open,
  onOpenChange,
  campaignId,
  campaignTitle,
  onImported,
}: ZenGtmCsvImportModalProps) {
  const [csvText, setCsvText] = useState('');
  const [fileName, setFileName] = useState('');
  const [verifyImmediate, setVerifyImmediate] = useState(true);
  const [importing, setImporting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const parsed = useMemo(() => extractLeadsFromCsv(csvText), [csvText]);
  const withEmail = parsed.leads.filter((l) => Boolean(l.email)).length;
  const withWa = parsed.leads.filter((l) => Boolean(l.whatsapp)).length;
  const withBoss = parsed.leads.filter((l) => Boolean(l.contactName)).length;

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setFileName(file.name);
    setErrorMsg(null);
    const reader = new FileReader();
    reader.onload = (ev) => {
      setCsvText(String(ev.target?.result || ''));
    };
    reader.readAsText(file);
  };

  const handleImport = async () => {
    if (parsed.leads.length === 0 || importing) return;
    setImporting(true);
    setErrorMsg(null);
    try {
      const res = await adminAuthFetch('/api/admin/seo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'import_csv_leads',
          campaignId,
          campaignTitle,
          leads: parsed.leads,
          verifyImmediate,
        }),
      });
      const data = await res.json();
      if (!data.success) {
        setErrorMsg(data.error || 'Import failed.');
        return;
      }
      onImported({
        imported: Number(data.imported || 0),
        verifiedNow: Number(data.verifiedNow || 0),
        skippedJunk: Number(data.skippedJunk || 0),
      });
      setCsvText('');
      setFileName('');
      onOpenChange(false);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to upload CSV leads.');
    } finally {
      setImporting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl bg-white dark:bg-[#09090b] font-zengtm zengtm-type tracking-[-0.015em]">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-sm font-semibold">
            <FileSpreadsheet className="w-4 h-4 text-orange-600" />
            <span>Import CSV Leads (Google Maps / Outscraper / Apollo / Clay) &bull; {campaignTitle}</span>
          </DialogTitle>
          <DialogDescription className="text-xs">
            Upload or paste up to <strong>1,000 rows</strong>. Auto-maps Company, Boss Name, Email, WhatsApp/Phone, Website, and Instagram — auto-strips junk mailboxes &amp; verifies over Port 443.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3 text-xs py-1">
          {/* File Drop Input */}
          <label className="flex items-center justify-between gap-3 p-3 rounded-xl border-2 border-dashed border-slate-200 dark:border-zinc-800 hover:border-orange-400 cursor-pointer bg-slate-50/70 dark:bg-zinc-900/40 transition-colors">
            <div className="flex items-center gap-2.5">
              <Upload className="w-4 h-4 text-orange-600 shrink-0" />
              <div>
                <p className="font-semibold text-slate-800 dark:text-zinc-100">
                  {fileName || 'Choose CSV file (.csv)'}
                </p>
                <p className="text-[11px] text-slate-500">
                  Works out-of-the-box with Outscraper Google Maps, Apollo, Clay, Apify &amp; Excel CSV exports
                </p>
              </div>
            </div>
            <input type="file" accept=".csv,text/csv" onChange={handleFileChange} className="hidden" />
            <span className="px-2.5 py-1 rounded-md bg-white dark:bg-[#111113] border border-slate-200 dark:border-zinc-700 text-[11px] font-medium">
              Browse
            </span>
          </label>

          {/* Or Paste CSV */}
          <div className="space-y-1">
            <label className="font-medium text-slate-600 dark:text-zinc-400 text-[11px]">
              Or paste raw CSV rows directly (with header row):
            </label>
            <Textarea
              value={csvText}
              onChange={(e) => setCsvText(e.target.value)}
              rows={5}
              placeholder="company,first_name,last_name,email,phone,website,city&#10;MedPlus Pharmacy,Joke,Bakare,joke@medplus.com,+2348012345678,medplus.com,Lagos"
              className="font-mono text-[11px] bg-slate-50 dark:bg-[#111113]"
            />
          </div>

          {/* Live Parsed Stats */}
          {parsed.leads.length > 0 && (
            <div className="rounded-xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/60 dark:bg-zinc-900/80 p-3 space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-emerald-800 dark:text-emerald-300 flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Detected {parsed.leads.length} stores ({parsed.detectedFormat})
                </span>
              </div>
              <div className="flex flex-wrap gap-2 text-[11px]">
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white dark:bg-[#111113] border border-slate-200 dark:border-zinc-800">
                  <Mail className="w-3 h-3 text-blue-600" />
                  <strong>{withEmail}</strong> with Email
                </span>
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white dark:bg-[#111113] border border-slate-200 dark:border-zinc-800">
                  <MessageCircle className="w-3 h-3 text-emerald-600" />
                  <strong>{withWa}</strong> with WhatsApp/Phone
                </span>
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white dark:bg-[#111113] border border-slate-200 dark:border-zinc-800">
                  <UserCheck className="w-3 h-3 text-orange-600" />
                  <strong>{withBoss}</strong> named Decision Makers
                </span>
              </div>
              <div className="text-[10px] text-slate-500 font-mono truncate">
                Preview: {parsed.leads.slice(0, 3).map((l) => `${l.company}${l.email ? ` (${l.email})` : ''}`).join(' • ')}
              </div>
            </div>
          )}

          <label className="flex items-center gap-2 text-[11px] text-slate-600 dark:text-zinc-400 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={verifyImmediate}
              onChange={(e) => setVerifyImmediate(e.target.checked)}
              className="rounded border-slate-300 text-orange-600 focus:ring-orange-500"
            />
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
            <span>Immediately verify first 30 imported emails over Port 443 ($0 M365 + Free Mesh) on upload</span>
          </label>

          {errorMsg && (
            <div className="p-2.5 rounded-lg bg-red-50 border border-red-200 text-red-700 text-[11px] flex items-center gap-1.5">
              <AlertCircle className="w-3.5 h-3.5 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" size="sm" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            size="sm"
            disabled={parsed.leads.length === 0 || importing}
            onClick={handleImport}
            className="bg-orange-600 hover:bg-orange-700 text-white text-xs font-semibold gap-1.5"
          >
            {importing ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                Importing {parsed.leads.length} Leads...
              </>
            ) : (
              <>
                <Upload className="w-3.5 h-3.5" />
                Import {parsed.leads.length || ''} Into {campaignTitle.split(' ')[0]}
              </>
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

