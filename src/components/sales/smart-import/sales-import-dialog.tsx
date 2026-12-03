'use client';

/**
 * Smart Import Dialog for Customer Invoices (`/invoices`) and Historical Sales
 * / Receipts (`/receipts`).
 *
 * Uses portal backdrop + `modal={false}` (matching Zeneva's inventory & customer
 * importers so long review tables scroll smoothly on desktop and Android phones).
 */

import * as React from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowLeft,
  CheckCircle2,
  ClipboardPaste,
  FileSpreadsheet,
  FileText,
  Loader2,
  MessageSquareText,
  Monitor,
  PartyPopper,
  Receipt as ReceiptIcon,
  ShieldCheck,
  Sparkles,
  Trash2,
  TriangleAlert,
  UploadCloud,
} from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Textarea } from '@/components/ui/textarea';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { cn } from '@/lib/utils';
import {
  SALES_IMPORT_FIELDS,
  SALES_FIELD_LABELS,
  type SalesImportField,
  type SalesImportMode,
  type NormalizedPaymentMethod,
  type NormalizedReceiptStatus,
} from '@/lib/import/sales';
import { useSalesImport, type SalesImportSource } from './use-sales-import';
import { ExcelUploadGuidePanel } from '@/components/shared/excel-upload-guide-panel';
import { DesktopPanel } from '@/components/inventory/smart-import/input-panels';
import { isNativeApp, isMobileApp } from '@/lib/platform';

export default function SalesImportDialog({
  mode,
  isOpen,
  onOpenChange,
  onSuccess,
}: {
  mode: SalesImportMode;
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  onSuccess: () => void;
}) {
  const importer = useSalesImport(mode, onSuccess);
  const [picked, setPicked] = React.useState<SalesImportSource | null>(null);
  const [pasteText, setPasteText] = React.useState('');
  const [freeText, setFreeText] = React.useState('');
  const [dragging, setDragging] = React.useState(false);
  const [mounted, setMounted] = React.useState(false);

  const anyFileRef = React.useRef<HTMLInputElement>(null);
  const docFileRef = React.useRef<HTMLInputElement>(null);

  React.useEffect(() => setMounted(true), []);

  const isInvoice = mode === 'invoice';
  const titleText = isInvoice ? 'Import invoices into Zeneva' : 'Import sales & receipts into Zeneva';
  const nounSingular = isInvoice ? 'invoice' : 'sale';
  const nounPlural = isInvoice ? 'invoices' : 'sales';

  const close = (open: boolean) => {
    if (!open) {
      importer.reset();
      setPicked(null);
      setPasteText('');
      setFreeText('');
    }
    onOpenChange(open);
  };

  const backToPicker = () => {
    importer.reset();
    setPicked(null);
  };

  const { stage } = importer;
  const showBack =
    stage !== 'committing' && stage !== 'done' && (picked !== null || stage !== 'pick');

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) importer.loadAnyFile(file);
  };

  return (
    <>
      {mounted &&
        isOpen &&
        createPortal(
          <div
            className="fixed inset-0 z-40 bg-black/60 backdrop-blur-[1px] animate-in fade-in-0"
            onClick={() => close(false)}
          />,
          document.body,
        )}

      <Dialog open={isOpen} onOpenChange={close} modal={false}>
        <DialogContent className="flex max-h-[92vh] flex-col sm:max-w-4xl">
          <DialogHeader className="shrink-0">
            <DialogTitle className="flex items-center gap-2">
              {showBack && (
                <Button
                  variant="ghost"
                  size="icon"
                  className="-ms-2 h-7 w-7"
                  onClick={backToPicker}
                  aria-label="Start over"
                >
                  <ArrowLeft className="h-4 w-4" />
                </Button>
              )}
              {isInvoice ? (
                <FileText className="h-4 w-4 text-primary" />
              ) : (
                <ReceiptIcon className="h-4 w-4 text-primary" />
              )}
              {titleText}
            </DialogTitle>
            <DialogDescription>
              {stage === 'review'
                ? 'Review every record before saving. Historical migration mode keeps your current shelf stock untouched by default.'
                : 'Migrating from Excel, QuickBooks, Square, Loyverse, PDFs, or paper books? Drop anything — Zeneva maps it for you.'}
            </DialogDescription>
          </DialogHeader>

          <div className="min-h-0 flex-1 overflow-y-auto px-0.5 py-1">
            {importer.error && (
              <div className="mb-3 flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">
                <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
                <p className="min-w-0 flex-1">{importer.error}</p>
                <button
                  type="button"
                  onClick={() => importer.setError(null)}
                  className="text-xs underline underline-offset-2"
                >
                  Dismiss
                </button>
              </div>
            )}

            {/* ── STAGE 1: PICK SOURCE ── */}
            {stage === 'pick' && picked === null && (
              <div className="space-y-5">
                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragging(true);
                  }}
                  onDragLeave={() => setDragging(false)}
                  onDrop={handleDrop}
                  onClick={() => anyFileRef.current?.click()}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') anyFileRef.current?.click();
                  }}
                  className={cn(
                    'flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed px-6 py-8 text-center transition-colors',
                    dragging
                      ? 'border-primary bg-primary/5'
                      : 'border-border hover:border-primary/50 hover:bg-muted/40',
                  )}
                >
                  <UploadCloud
                    className={cn('h-9 w-9', dragging ? 'text-primary' : 'text-muted-foreground')}
                  />
                  <p className="text-sm font-medium">Drop any spreadsheet, PDF, or photo here</p>
                  <p className="text-xs text-muted-foreground">
                    Excel (.xlsx), CSV, PDF {nounPlural}, or photos of paper books — Zeneva detects the format automatically
                  </p>
                  <input
                    ref={anyFileRef}
                    type="file"
                    className="sr-only"
                    accept=".csv,.tsv,.txt,.xlsx,.xlsm,.pdf,application/pdf,image/*"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      e.target.value = '';
                      if (f) importer.loadAnyFile(f);
                    }}
                  />
                </div>

                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                  <button
                    type="button"
                    onClick={() => setPicked('spreadsheet')}
                    className="flex flex-col items-start gap-1.5 rounded-lg border bg-card p-3 text-start transition-colors hover:border-primary/60 hover:bg-muted/50"
                  >
                    <FileSpreadsheet className="h-5 w-5 text-primary" />
                    <span className="text-sm font-medium leading-tight">Excel / CSV</span>
                    <span className="text-xs leading-tight text-muted-foreground">
                      QuickBooks, Zoho, Loyverse, Square, or any sheet
                    </span>
                    <span className="mt-0.5 inline-flex items-center rounded-full bg-emerald-500/10 px-2 py-0.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-400">
                      Free · Unlimited rows
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setPicked('paste')}
                    className="flex flex-col items-start gap-1.5 rounded-lg border bg-card p-3 text-start transition-colors hover:border-primary/60 hover:bg-muted/50"
                  >
                    <ClipboardPaste className="h-5 w-5 text-primary" />
                    <span className="text-sm font-medium leading-tight">Paste table</span>
                    <span className="text-xs leading-tight text-muted-foreground">
                      Copy straight from Excel or Google Sheets
                    </span>
                    <span className="mt-0.5 inline-flex items-center rounded-full bg-emerald-500/10 px-2 py-0.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-400">
                      Free · Offline
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => docFileRef.current?.click()}
                    className="flex flex-col items-start gap-1.5 rounded-lg border bg-card p-3 text-start transition-colors hover:border-primary/60 hover:bg-muted/50"
                  >
                    <FileText className="h-5 w-5 text-primary" />
                    <span className="text-sm font-medium leading-tight">PDF or Photo</span>
                    <span className="text-xs leading-tight text-muted-foreground">
                      Scan PDF {nounPlural}, paper receipt books, or screenshots
                    </span>
                    <span className="mt-0.5 inline-flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-medium text-primary">
                      <Sparkles className="h-2.5 w-2.5" /> AI · ~{importer.documentQuote} credits
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setPicked('text')}
                    className="flex flex-col items-start gap-1.5 rounded-lg border bg-card p-3 text-start transition-colors hover:border-primary/60 hover:bg-muted/50"
                  >
                    <MessageSquareText className="h-5 w-5 text-primary" />
                    <span className="text-sm font-medium leading-tight">Paste text / notes</span>
                    <span className="text-xs leading-tight text-muted-foreground">
                      WhatsApp order chats or typed {nounSingular} summaries
                    </span>
                    <span className="mt-0.5 inline-flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-medium text-primary">
                      <Sparkles className="h-2.5 w-2.5" /> AI · ~{importer.textQuote} credit
                    </span>
                  </button>

                  {isNativeApp() && !isMobileApp() && (
                    <button
                      type="button"
                      onClick={() => setPicked('desktop')}
                      className="col-span-2 sm:col-span-4 flex items-center justify-between gap-3 rounded-lg border border-primary/30 bg-primary/[0.04] p-3 text-start transition-colors hover:border-primary/60 hover:bg-primary/[0.08]"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                          <Monitor className="h-5 w-5" />
                        </div>
                        <div className="min-w-0">
                          <span className="block text-sm font-medium leading-tight">
                            Pull from another desktop program
                          </span>
                          <span className="block text-xs leading-tight text-muted-foreground">
                            Instant read, supervised auto-scroll, or 48h Shadow Watch on your old POS / accounting app
                          </span>
                        </div>
                      </div>
                      <span className="shrink-0 inline-flex items-center rounded-full bg-emerald-500/10 px-2 py-0.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-400">
                        Free · Local
                      </span>
                    </button>
                  )}
                </div>

                <input
                  ref={docFileRef}
                  type="file"
                  className="sr-only"
                  accept=".pdf,application/pdf,image/*"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    e.target.value = '';
                    if (f) importer.loadDocument(f);
                  }}
                />
              </div>
            )}

            {/* ── DESKTOP CAPTURE PANEL (WINDOWS DESKTOP) ── */}
            {stage === 'pick' && picked === 'desktop' && (
              <DesktopPanel
                entityKind="sales"
                busy={importer.busy}
                onDone={importer.loadCaptured}
              />
            )}

            {/* ── EXCEL / CSV FORMAT GUIDE PANEL ── */}
            {stage === 'pick' && picked === 'spreadsheet' && (
              <ExcelUploadGuidePanel
                variant={isInvoice ? 'invoices' : 'sales'}
                onFile={importer.loadSpreadsheetFile}
                onBack={backToPicker}
              />
            )}

            {/* ── PASTE TABLE PANEL ── */}
            {stage === 'pick' && picked === 'paste' && (
              <div className="space-y-3">
                <p className="text-sm text-muted-foreground">
                  Copy rows from Excel, Google Sheets, or your old software and paste them below. Multiple rows sharing the same {isInvoice ? 'Invoice #' : 'Receipt #'} automatically combine into one itemized record.
                </p>
                <Textarea
                  rows={8}
                  value={pasteText}
                  onChange={(e) => setPasteText(e.target.value)}
                  placeholder={`Invoice #\tDate\tCustomer\tItem\tQty\tPrice\tStatus\nINV-101\t2026-08-12\tMusa Traders\tIndomie Carton\t5\t12000\tUnpaid`}
                  className="font-mono text-xs"
                />
                <div className="flex justify-end gap-2">
                  <Button variant="outline" onClick={backToPicker}>
                    Cancel
                  </Button>
                  <Button
                    disabled={!pasteText.trim()}
                    onClick={() => importer.loadPaste(pasteText)}
                  >
                    Continue (Free)
                  </Button>
                </div>
              </div>
            )}

            {/* ── AI FREE-TEXT PANEL ── */}
            {stage === 'pick' && picked === 'text' && (
              <div className="space-y-3">
                <p className="text-sm text-muted-foreground">
                  Paste WhatsApp orders, emailed invoice text, or type out past {nounPlural}. AI will structure customers, dates, items, and totals for you to verify.
                </p>
                <Textarea
                  rows={7}
                  value={freeText}
                  onChange={(e) => setFreeText(e.target.value)}
                  placeholder={
                    isInvoice
                      ? 'Example: Invoice #204 to Ada Ventures on 14 Aug 2026 (unpaid): 10 bags Dangote Sugar at 78,000 each, 5 Peak Milk cartons at 32,000.'
                      : 'Example: Sold 3 Peak Milk 400g at 4,500 each to Walk-in via Bank Transfer on 10 Aug 2026. Sold 2 Milo tins at 5,200 cash to Emeka.'
                  }
                />
                <div className="flex items-center justify-between">
                  <span className="text-xs text-muted-foreground">
                    Uses ~{importer.textQuote} AI credit
                    {importer.creditsLeft != null && ` · ${importer.creditsLeft} left`}
                  </span>
                  <div className="flex gap-2">
                    <Button variant="outline" onClick={backToPicker}>
                      Cancel
                    </Button>
                    <Button
                      disabled={!freeText.trim()}
                      onClick={() => importer.loadText(freeText)}
                    >
                      <Sparkles className="me-2 h-4 w-4" />
                      Extract with AI
                    </Button>
                  </div>
                </div>
              </div>
            )}

            {/* ── STAGE 2: READING ── */}
            {stage === 'reading' && (
              <div className="flex flex-col items-center justify-center gap-3 py-16">
                <Loader2 className="h-8 w-8 animate-spin text-primary" />
                <p className="text-sm font-medium">{importer.busy ?? 'Reading your data…'}</p>
                <p className="max-w-sm text-center text-xs text-muted-foreground">
                  Nothing is saved until you review and approve every {nounSingular}.
                </p>
              </div>
            )}

            {/* ── STAGE 3: SHEET PICKER OR COLUMN MAPPING ── */}
            {stage === 'map' && importer.sheets.length > 0 && (
              <div className="space-y-3">
                <p className="text-sm font-medium">
                  This Excel workbook has {importer.sheets.length} sheets. Which one holds your {nounPlural}?
                </p>
                <div className="grid gap-2 sm:grid-cols-2">
                  {importer.sheets.map((s, idx) => (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => importer.chooseSheet(idx)}
                      className="flex flex-col items-start rounded-lg border p-3 text-start transition-colors hover:border-primary hover:bg-muted/50"
                    >
                      <span className="font-medium text-sm">{s.label || `Sheet ${idx + 1}`}</span>
                      <span className="text-xs text-muted-foreground">
                        {s.rows.length.toLocaleString()} rows · {s.headers.length || s.rows[0]?.length || 0} columns
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {stage === 'map' && importer.sheets.length === 0 && importer.mapping && importer.table && (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-muted/30 p-3">
                  <div>
                    <p className="text-sm font-medium">Match your columns to Zeneva fields</p>
                    <p className="text-xs text-muted-foreground">
                      Mapping by hand is always free. AI only inspects 8 sample rows (~{importer.mappingQuote} credit flat, even for 20,000 rows).
                    </p>
                  </div>
                  {importer.mapping.columns.some((c) => !c.field) && (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={Boolean(importer.busy)}
                      onClick={importer.runAiMapping}
                    >
                      {importer.busy ? (
                        <Loader2 className="me-2 h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Sparkles className="me-2 h-3.5 w-3.5 text-primary" />
                      )}
                      Auto-map with AI ({importer.mappingQuote} credit)
                    </Button>
                  )}
                </div>

                <div className="space-y-2">
                  {importer.mapping.columns.map((col) => {
                    const samples = importer.table!.rows
                      .slice(0, 3)
                      .map((r) => String(r[col.index] ?? '').trim())
                      .filter(Boolean);
                    return (
                      <div
                        key={col.index}
                        className="flex flex-col gap-2 rounded-lg border p-2.5 sm:flex-row sm:items-center sm:justify-between"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <span className="font-medium text-sm truncate">{col.source}</span>
                            {col.field && (
                              <Badge variant="outline" className="text-[10px]">
                                {col.via}
                              </Badge>
                            )}
                          </div>
                          <p className="truncate text-xs text-muted-foreground">
                            {samples.length > 0 ? samples.join(' · ') : '(empty)'}
                          </p>
                        </div>
                        <Select
                          value={col.field ?? '__ignore__'}
                          onValueChange={(val) =>
                            importer.changeMapping(
                              col.index,
                              val === '__ignore__' ? null : (val as SalesImportField),
                            )
                          }
                        >
                          <SelectTrigger className="w-full sm:w-52 h-8 text-xs">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="__ignore__">Ignore column</SelectItem>
                            {SALES_IMPORT_FIELDS.map((field) => (
                              <SelectItem key={field} value={field}>
                                {SALES_FIELD_LABELS[field]}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                    );
                  })}
                </div>

                <div className="flex justify-end gap-2 pt-2">
                  <Button variant="outline" onClick={backToPicker}>
                    Back
                  </Button>
                  <Button onClick={importer.proceedToReview}>Preview {nounPlural}</Button>
                </div>
              </div>
            )}

            {/* ── STAGE 4: REVIEW & SAFETY CONTROLS ── */}
            {stage === 'review' && (
              <div className="space-y-4">
                {importer.notes.length > 0 && (
                  <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-2.5 text-xs text-amber-800 dark:text-amber-300 space-y-1">
                    {importer.notes.map((n, i) => (
                      <p key={i}>{n}</p>
                    ))}
                  </div>
                )}

                {/* Summary strip */}
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  <div className="rounded-lg border bg-card p-2.5">
                    <p className="text-[11px] text-muted-foreground">Ready to import</p>
                    <p className="text-lg font-bold">{importer.plan.toImport.length.toLocaleString()}</p>
                  </div>
                  <div className="rounded-lg border bg-card p-2.5">
                    <p className="text-[11px] text-muted-foreground">Total value</p>
                    <p className="text-lg font-bold">
                      {importer.currencySymbol}
                      {importer.plan.totalAmount.toLocaleString(undefined, {
                        minimumFractionDigits: 2,
                        maximumFractionDigits: 2,
                      })}
                    </p>
                  </div>
                  <div className="rounded-lg border bg-card p-2.5">
                    <p className="text-[11px] text-muted-foreground">Skipped / duplicates</p>
                    <p className="text-lg font-bold">{importer.plan.skipped.length.toLocaleString()}</p>
                  </div>
                  <div className="rounded-lg border bg-card p-2.5">
                    <p className="text-[11px] text-muted-foreground">New customers</p>
                    <p className="text-lg font-bold">{importer.plan.newCustomerNames.length.toLocaleString()}</p>
                  </div>
                </div>

                {/* Migration safety controls */}
                <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-3 space-y-2.5">
                  <div className="flex items-center gap-2 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                    <ShieldCheck className="h-4 w-4" />
                    Migration Safety Options
                  </div>
                  <div className="grid gap-2 sm:grid-cols-3 text-xs">
                    <label className="flex items-start gap-2 cursor-pointer">
                      <Checkbox
                        checked={!importer.deductStock}
                        onCheckedChange={(v) => importer.setDeductStock(!Boolean(v))}
                        className="mt-0.5"
                      />
                      <span>
                        <span className="font-medium block">Keep current stock untouched</span>
                        <span className="text-muted-foreground">Recommended for past/migrated {nounPlural}</span>
                      </span>
                    </label>
                    <label className="flex items-start gap-2 cursor-pointer">
                      <Checkbox
                        checked={importer.createMissingCustomers}
                        onCheckedChange={(v) => importer.setCreateMissingCustomers(Boolean(v))}
                        className="mt-0.5"
                      />
                      <span>
                        <span className="font-medium block">Auto-create missing customers</span>
                        <span className="text-muted-foreground">Links client names without fake emails</span>
                      </span>
                    </label>
                    <label className="flex items-start gap-2 cursor-pointer">
                      <Checkbox
                        checked={importer.updateCustomerTotals}
                        onCheckedChange={(v) => importer.setUpdateCustomerTotals(Boolean(v))}
                        className="mt-0.5"
                      />
                      <span>
                        <span className="font-medium block">Add to customer total spent</span>
                        <span className="text-muted-foreground">Leave off if customer totals were already imported</span>
                      </span>
                    </label>
                  </div>
                </div>

                {/* Staged rows list */}
                <div className="space-y-2 max-h-[38vh] overflow-y-auto pr-1">
                  {importer.rows.map((row) => {
                    const isSkipped = row.decision.action === 'skip';
                    const d = row.draft;
                    return (
                      <div
                        key={d.key}
                        className={cn(
                          'rounded-lg border p-3 transition-colors space-y-2',
                          isSkipped ? 'opacity-55 bg-muted/30' : 'bg-card',
                        )}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <Checkbox
                              checked={!isSkipped}
                              onCheckedChange={(checked) =>
                                importer.decideRow(d.key, { action: checked ? 'import' : 'skip' })
                              }
                            />
                            <Input
                              value={d.reference || ''}
                              onChange={(e) =>
                                importer.editDraft(d.key, { reference: e.target.value })
                              }
                              placeholder={isInvoice ? 'Auto INV #' : 'Auto REC #'}
                              className="h-7 w-28 font-mono text-xs"
                            />
                            <Input
                              type="date"
                              value={d.dateIso}
                              onChange={(e) =>
                                importer.editDraft(d.key, {
                                  dateIso: e.target.value || d.dateIso,
                                  dateWasMissing: false,
                                })
                              }
                              className="h-7 w-36 text-xs"
                            />
                            <Input
                              value={d.customerName || ''}
                              onChange={(e) =>
                                importer.editDraft(d.key, { customerName: e.target.value })
                              }
                              placeholder="Walk-in Customer"
                              className="h-7 w-40 text-xs"
                            />
                          </div>

                          <div className="flex items-center gap-2">
                            {!isInvoice && (
                              <Select
                                value={d.paymentMethod}
                                onValueChange={(v) =>
                                  importer.editDraft(d.key, {
                                    paymentMethod: v as NormalizedPaymentMethod,
                                  })
                                }
                              >
                                <SelectTrigger className="h-7 w-28 text-xs">
                                  <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                  <SelectItem value="Cash">Cash</SelectItem>
                                  <SelectItem value="Card">Card</SelectItem>
                                  <SelectItem value="Bank Transfer">Bank Transfer</SelectItem>
                                  <SelectItem value="Invoice">Invoice</SelectItem>
                                </SelectContent>
                              </Select>
                            )}

                            <Select
                              value={d.status}
                              onValueChange={(v) =>
                                importer.editDraft(d.key, {
                                  status: v as NormalizedReceiptStatus,
                                })
                              }
                            >
                              <SelectTrigger className="h-7 w-24 text-xs">
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="paid">Paid</SelectItem>
                                <SelectItem value="unpaid">Unpaid</SelectItem>
                                <SelectItem value="pending">Pending</SelectItem>
                              </SelectContent>
                            </Select>

                            <div className="flex items-center gap-1">
                              <span className="text-xs text-muted-foreground">
                                {importer.currencySymbol}
                              </span>
                              <Input
                                type="number"
                                min={0}
                                step="0.01"
                                value={d.total}
                                onChange={(e) => {
                                  const nextTotal = Math.max(0, Number(e.target.value) || 0);
                                  importer.editDraft(d.key, {
                                    total: nextTotal,
                                    subtotal: nextTotal,
                                  });
                                }}
                                className="h-7 w-24 text-right font-semibold text-xs"
                              />
                            </div>

                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-7 w-7 text-muted-foreground hover:text-destructive"
                              onClick={() => importer.removeRow(d.key)}
                              aria-label="Remove row"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                          </div>
                        </div>

                        {/* Line items + status badges */}
                        <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground pl-6">
                          <span>
                            {d.items.length} item{d.items.length === 1 ? '' : 's'}:{' '}
                            {d.items
                              .slice(0, 3)
                              .map((it) => `${it.name} ×${it.quantity}`)
                              .join(', ')}
                            {d.items.length > 3 ? ` +${d.items.length - 3} more` : ''}
                          </span>
                          {row.matchedCustomer && (
                            <Badge variant="outline" className="text-[10px] border-emerald-500/40 text-emerald-700 dark:text-emerald-400">
                              <CheckCircle2 className="me-1 h-2.5 w-2.5" /> Linked customer
                            </Badge>
                          )}
                          {row.matchedProductCount > 0 && (
                            <Badge variant="outline" className="text-[10px]">
                              {row.matchedProductCount} catalog item{row.matchedProductCount === 1 ? '' : 's'} linked
                            </Badge>
                          )}
                          {row.verdict.kind === 'duplicate' && (
                            <Badge variant="outline" className="text-[10px] border-amber-500/50 text-amber-700 dark:text-amber-400">
                              Duplicate · {row.verdict.explanation}
                            </Badge>
                          )}
                          {row.verdict.kind === 'possible-duplicate' && (
                            <Badge variant="outline" className="text-[10px] border-amber-500/50 text-amber-700 dark:text-amber-400">
                              Possible duplicate · {row.verdict.explanation}
                            </Badge>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>

                {importer.skippedRows > 0 && (
                  <p className="text-xs text-muted-foreground">
                    {importer.skippedRows} empty or footer row{importer.skippedRows === 1 ? '' : 's'} automatically ignored.
                  </p>
                )}

                <div className="flex items-center justify-between gap-2 border-t pt-3">
                  <Button
                    variant="outline"
                    onClick={() => (importer.table ? importer.setStage('map') : backToPicker())}
                  >
                    {importer.table ? 'Adjust columns' : 'Start over'}
                  </Button>
                  <Button
                    disabled={importer.plan.toImport.length === 0 || importer.isReadOnly}
                    onClick={importer.commit}
                  >
                    Import {importer.plan.toImport.length.toLocaleString()}{' '}
                    {importer.plan.toImport.length === 1 ? nounSingular : nounPlural}
                  </Button>
                </div>
              </div>
            )}

            {/* ── STAGE 5: COMMITTING ── */}
            {stage === 'committing' && (
              <div className="flex flex-col items-center justify-center gap-3 py-16">
                <Loader2 className="h-8 w-8 animate-spin text-primary" />
                <p className="text-sm font-medium">Saving your {nounPlural}…</p>
              </div>
            )}

            {/* ── STAGE 6: DONE ── */}
            {stage === 'done' && (
              <div className="flex flex-col items-center justify-center gap-3 py-12 text-center">
                <PartyPopper className="h-10 w-10 text-primary" />
                <p className="text-base font-semibold">
                  {importer.committed.imported.toLocaleString()}{' '}
                  {importer.committed.imported === 1 ? nounSingular : nounPlural} imported!
                </p>
                <p className="max-w-md text-sm text-muted-foreground">
                  {importer.committed.createdCustomers > 0 &&
                    `${importer.committed.createdCustomers} new customer${importer.committed.createdCustomers === 1 ? '' : 's'} linked automatically. `}
                  {!importer.deductStock
                    ? 'Your current shelf stock was left untouched.'
                    : 'Matched product stock was updated.'}{' '}
                  Queued writes sync automatically online and offline.
                </p>
                <div className="mt-2 flex gap-2">
                  <Button variant="outline" onClick={backToPicker}>
                    Import more
                  </Button>
                  <Button onClick={() => close(false)}>Done</Button>
                </div>
              </div>
            )}
          </div>

          {stage === 'pick' && picked === null && (
            <p className="shrink-0 border-t pt-3 text-center text-xs text-muted-foreground">
              <Sparkles className="mr-1 inline h-3 w-3 text-primary" />
              Excel, CSV, and pasted tables are always free — no matter how many rows. Only PDFs, photos, and free text use AI credits.
              {importer.creditsLeft != null && ` (${importer.creditsLeft.toLocaleString()} credits left)`}
            </p>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

