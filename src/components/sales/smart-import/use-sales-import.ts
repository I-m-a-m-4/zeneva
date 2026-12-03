'use client';

/**
 * State machine for the Invoice & Historical Sales / Receipts Smart Importer.
 *
 *   pick → reading → map (free; optional 1-credit AI) → review → committing → done
 *
 * Accepts Excel/CSV/TSV (free, unlimited rows), pasted tables (free),
 * PDF invoices & photos of paper invoices/receipts (OpenRouter Vision/PDF cascade),
 * and typed/pasted WhatsApp order text (Groq fast-JSON cascade).
 */

import * as React from 'react';
import { useToast } from '@/hooks/use-toast';
import { usePOS, useBusiness } from '@/context/pos-context';
import { isCoreFeatureBlocked } from '@/lib/plan';
import type { Customer, Product, Receipt } from '@/types';
import type { RawTable } from '@/lib/import/types';
import { readSpreadsheet, SpreadsheetError } from '@/lib/import/spreadsheet';
import { parseTabular } from '@/lib/import/tabular';
import { prepareDocumentForAi, isImageFile, isPdfFile } from '@/lib/import/document-prep';
import { estimateCredits } from '@/lib/import/pricing';
import {
  aiMapSalesColumns,
  aiParseSalesText,
  aiParseSalesDocument,
  AiCreditsError,
  ImportAiError,
} from '@/lib/import/client';
import {
  mapSalesColumns,
  applySalesAiMapping,
  setSalesMapping,
  buildSalesDrafts,
  aiSalesToDrafts,
  stageSaleDrafts,
  planSalesCommit,
  buildSaleWrites,
  type SalesImportMode,
  type SalesImportField,
  type SalesMappingResult,
  type DraftSaleRecord,
  type StagedSaleRow,
  type SaleRowDecision,
} from '@/lib/import/sales';

export type SalesImportStage = 'pick' | 'reading' | 'map' | 'review' | 'committing' | 'done';
export type SalesImportSource = 'spreadsheet' | 'paste' | 'document' | 'text' | 'desktop';

export function useSalesImport(mode: SalesImportMode, onFinished: () => void) {
  const { toast } = useToast();
  const business = useBusiness();
  const {
    receipts,
    products,
    allCustomersUnfiltered,
    currentUserProfile,
    user,
    addToQueue,
    triggerRefresh,
    triggerConfetti,
    currencySymbol,
  } = usePOS();

  const isReadOnly = business ? isCoreFeatureBlocked(business) : false;

  const [stage, setStage] = React.useState<SalesImportStage>('pick');
  const [source, setSource] = React.useState<SalesImportSource>('spreadsheet');
  const [busy, setBusy] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [notes, setNotes] = React.useState<string[]>([]);

  const [table, setTable] = React.useState<RawTable | null>(null);
  const [sheets, setSheets] = React.useState<RawTable[]>([]);
  const [mapping, setMappingState] = React.useState<SalesMappingResult | null>(null);
  const [rows, setRows] = React.useState<StagedSaleRow[]>([]);
  const [skippedRows, setSkippedRows] = React.useState(0);
  const [creditsLeft, setCreditsLeft] = React.useState<number | null>(null);

  // Migration safety options — safe defaults prevent corrupting live stock or double-counting LTV.
  const [deductStock, setDeductStock] = React.useState(false);
  const [createMissingCustomers, setCreateMissingCustomers] = React.useState(true);
  const [updateCustomerTotals, setUpdateCustomerTotals] = React.useState(false);

  const [committed, setCommitted] = React.useState({
    imported: 0,
    createdCustomers: 0,
    skipped: 0,
  });

  const existingReceipts: Receipt[] = React.useMemo(() => receipts ?? [], [receipts]);
  const existingCustomers: Customer[] = React.useMemo(
    () => allCustomersUnfiltered ?? [],
    [allCustomersUnfiltered],
  );
  const existingProducts: Product[] = React.useMemo(() => products ?? [], [products]);

  const reset = React.useCallback(() => {
    setStage('pick');
    setBusy(null);
    setError(null);
    setNotes([]);
    setTable(null);
    setSheets([]);
    setMappingState(null);
    setRows([]);
    setSkippedRows(0);
    setDeductStock(false);
    setCreateMissingCustomers(true);
    setUpdateCustomerTotals(false);
  }, []);

  const stageDrafts = React.useCallback(
    (drafts: DraftSaleRecord[], previous: StagedSaleRow[] = []) => {
      const staged = stageSaleDrafts(drafts, existingReceipts, existingCustomers, existingProducts).map(
        (row) => {
          const prior = previous.find((p) => p.draft.key === row.draft.key);
          return prior?.decidedByUser
            ? { ...row, decision: prior.decision, decidedByUser: true }
            : row;
        },
      );
      setRows(staged);
      setStage('review');
    },
    [existingReceipts, existingCustomers, existingProducts],
  );

  const stageFromTable = React.useCallback(
    (incoming: RawTable, result: SalesMappingResult, previous: StagedSaleRow[] = []) => {
      const { drafts, skippedRows: skipped } = buildSalesDrafts(incoming, result, mode);
      if (drafts.length === 0) {
        setError(
          skipped > 0
            ? `No ${mode === 'invoice' ? 'invoices' : 'sales'} could be read — check that the Total / Amount column is mapped below.`
            : `No ${mode === 'invoice' ? 'invoices' : 'sales'} were found in that data.`,
        );
        setStage('map');
        return;
      }
      setSkippedRows(skipped);
      stageDrafts(drafts, previous);
    },
    [mode, stageDrafts],
  );

  const acceptTable = React.useCallback(
    (incoming: RawTable, forSource: SalesImportSource, extraNotes: string[] = []) => {
      const result = mapSalesColumns(incoming);
      setTable(incoming);
      setMappingState(result);
      setNotes((prev) => [...prev, ...extraNotes]);
      setSource(forSource);

      const hasMoney = result.columns.some(
        (c) =>
          c.field === 'total' ||
          c.field === 'lineTotal' ||
          c.field === 'unitPrice' ||
          c.field === 'subtotal',
      );
      if (!hasMoney) {
        setStage('map');
        return;
      }
      stageFromTable(incoming, result);
    },
    [stageFromTable],
  );

  // ───────────────────────────────────────────────────────────────────────────
  // Sources
  // ───────────────────────────────────────────────────────────────────────────

  const loadSpreadsheetFile = React.useCallback(
    async (file: File) => {
      setError(null);
      setNotes([]);
      setStage('reading');
      setBusy('Reading spreadsheet on your device…');
      try {
        const result = await readSpreadsheet(file);
        setBusy(null);
        if (result.sheets.length > 1) {
          setSheets(result.sheets);
          setNotes(result.notes);
          setSource('spreadsheet');
          setStage('map');
          return;
        }
        acceptTable(result.sheets[0], 'spreadsheet', result.notes);
      } catch (err) {
        setBusy(null);
        setStage('pick');
        setError(err instanceof SpreadsheetError ? err.message : 'That file could not be read.');
      }
    },
    [acceptTable],
  );

  const chooseSheet = React.useCallback(
    (index: number) => {
      const chosen = sheets[index];
      if (!chosen) return;
      setSheets([]);
      acceptTable(chosen, 'spreadsheet');
    },
    [sheets, acceptTable],
  );

  const loadPaste = React.useCallback(
    (text: string) => {
      setError(null);
      setNotes([]);
      const parsed = parseTabular(text);
      if (!parsed) {
        setError('There was nothing in that paste.');
        return;
      }
      if (parsed.confidence < 0.45) {
        setTable(parsed.table);
        setSource('paste');
        setNotes([
          'That paste looks like free text rather than a table. Check the columns or use "Describe / Paste text (AI)".',
        ]);
        setMappingState(mapSalesColumns(parsed.table));
        setStage('map');
        return;
      }
      acceptTable(parsed.table, 'paste');
    },
    [acceptTable],
  );

  const loadCaptured = React.useCallback(
    (captured: RawTable, captureNotes: string[] = []) => {
      setError(null);
      setNotes([]);
      acceptTable(captured, 'desktop', captureNotes);
    },
    [acceptTable],
  );

  const loadDocument = React.useCallback(
    async (file: File) => {
      setError(null);
      setNotes([]);
      setSource('document');
      setStage('reading');
      setBusy(isPdfFile(file) ? 'Reading PDF document with AI…' : 'Optimizing & reading photo with AI…');
      try {
        const prepared = await prepareDocumentForAi(file);
        const result = await aiParseSalesDocument(prepared.base64, {
          mode,
          mimeType: prepared.mimeType,
          filename: prepared.filename,
          currency: currencySymbol,
        });
        if (result.credits) setCreditsLeft(result.credits.remaining);
        setBusy(null);

        const drafts = aiSalesToDrafts(result.records ?? [], mode);
        if (drafts.length === 0) {
          setStage('pick');
          setError(
            result.note ||
              `Zeneva could not read any ${mode === 'invoice' ? 'invoices' : 'sales'} from that file. Try a clearer photo or digital PDF.`,
          );
          return;
        }
        if (result.note) setNotes([result.note]);
        setSkippedRows(0);
        stageDrafts(drafts);
      } catch (err) {
        setBusy(null);
        setStage('pick');
        setError(messageFor(err));
      }
    },
    [mode, currencySymbol, stageDrafts],
  );

  /** Route any dropped file automatically: PDF/image → AI document reader, Excel/CSV → free local reader. */
  const loadAnyFile = React.useCallback(
    (file: File) => {
      if (isPdfFile(file) || isImageFile(file)) {
        loadDocument(file);
      } else {
        loadSpreadsheetFile(file);
      }
    },
    [loadDocument, loadSpreadsheetFile],
  );

  const loadText = React.useCallback(
    async (text: string) => {
      setError(null);
      setNotes([]);
      setSource('text');
      setStage('reading');
      setBusy('Extracting records from text…');
      try {
        const result = await aiParseSalesText(text, { mode, currency: currencySymbol });
        if (result.credits) setCreditsLeft(result.credits.remaining);
        setBusy(null);

        const drafts = aiSalesToDrafts(result.records ?? [], mode);
        if (drafts.length === 0) {
          setStage('pick');
          setError(
            result.note ||
              `Zeneva could not find any ${mode === 'invoice' ? 'invoices' : 'sales'} in that text.`,
          );
          return;
        }
        if (result.note) setNotes([result.note]);
        setSkippedRows(0);
        stageDrafts(drafts);
      } catch (err) {
        setBusy(null);
        setStage('pick');
        setError(messageFor(err));
      }
    },
    [mode, currencySymbol, stageDrafts],
  );

  // ───────────────────────────────────────────────────────────────────────────
  // Mapping & Review Edits
  // ───────────────────────────────────────────────────────────────────────────

  const runAiMapping = React.useCallback(async () => {
    if (!table || !mapping) return;
    const unresolved = mapping.columns.filter((c) => !c.field);
    if (unresolved.length === 0) return;

    setError(null);
    setBusy('Identifying columns with AI…');
    try {
      const result = await aiMapSalesColumns(
        unresolved.map((c) => ({ index: c.index, header: c.source })),
        table.rows.slice(0, 8),
        mode,
      );
      if (result.credits) setCreditsLeft(result.credits.remaining);
      const next = applySalesAiMapping(mapping, result.mappings);
      setMappingState(next);
      setBusy(null);
      if (!next.needsAi) {
        stageFromTable(table, next, rows);
      }
    } catch (err) {
      setBusy(null);
      setError(messageFor(err));
    }
  }, [table, mapping, mode, rows, stageFromTable]);

  const changeMapping = React.useCallback(
    (index: number, field: SalesImportField | null) => {
      if (!mapping) return;
      const next = setSalesMapping(mapping, index, field);
      setMappingState(next);
    },
    [mapping],
  );

  const proceedToReview = React.useCallback(() => {
    if (!table || !mapping) return;
    stageFromTable(table, mapping, rows);
  }, [table, mapping, rows, stageFromTable]);

  const decideRow = React.useCallback((key: string, decision: SaleRowDecision) => {
    setRows((prev) =>
      prev.map((row) => (row.draft.key === key ? { ...row, decision, decidedByUser: true } : row)),
    );
  }, []);

  const editDraft = React.useCallback((key: string, patch: Partial<DraftSaleRecord>) => {
    setRows((prev) =>
      prev.map((row) => {
        if (row.draft.key !== key) return row;
        const nextDraft = { ...row.draft, ...patch };
        return { ...row, draft: nextDraft };
      }),
    );
  }, []);

  const removeRow = React.useCallback((key: string) => {
    setRows((prev) => prev.filter((r) => r.draft.key !== key));
  }, []);

  // ───────────────────────────────────────────────────────────────────────────
  // Commit (Strictly via `addToQueue` — Law 1)
  // ───────────────────────────────────────────────────────────────────────────

  const plan = React.useMemo(
    () => planSalesCommit(rows, createMissingCustomers),
    [rows, createMissingCustomers],
  );

  const commit = React.useCallback(() => {
    if (!business?.id) return;
    if (isReadOnly) {
      const msg = 'Your plan has expired. Importing records is disabled in read-only mode.';
      setError(msg);
      toast({ title: 'Plan Expired (Read-Only Mode)', description: msg, variant: 'destructive' });
      return;
    }

    const actorName =
      currentUserProfile?.name || user?.displayName || user?.email || 'Import';

    const bundle = buildSaleWrites(plan, existingProducts, {
      businessId: business.id,
      actorName,
      deductStock,
      createMissingCustomers,
      updateCustomerTotals,
      newId: () =>
        typeof crypto !== 'undefined' && crypto.randomUUID
          ? crypto.randomUUID()
          : `${Date.now()}-${Math.random().toString(36).slice(2)}`,
    });

    if (bundle.writes.length === 0) {
      setError('Nothing to import — every row is marked Skip.');
      return;
    }

    setStage('committing');
    setError(null);

    let queued = 0;
    for (const write of bundle.writes) {
      const id = addToQueue({ type: write.type, payload: write.payload }, write.description);
      if (id) queued++;
    }

    if (queued === 0) {
      setStage('review');
      setError('None of those records could be queued — check that you have permission to record sales.');
      return;
    }

    setCommitted({
      imported: bundle.importedCount,
      createdCustomers: bundle.createdCustomersCount,
      skipped: bundle.skippedCount,
    });
    if (bundle.importedCount > 0) triggerConfetti();
    triggerRefresh();
    setStage('done');

    const noun = mode === 'invoice' ? 'invoice' : 'sale';
    toast({
      variant: 'success',
      title: `${mode === 'invoice' ? 'Invoices' : 'Sales'} queued`,
      description: [
        `${bundle.importedCount.toLocaleString()} ${noun}${bundle.importedCount === 1 ? '' : 's'} imported`,
        bundle.createdCustomersCount > 0
          ? `${bundle.createdCustomersCount} new customer${bundle.createdCustomersCount === 1 ? '' : 's'}`
          : '',
      ]
        .filter(Boolean)
        .join(' · '),
    });

    onFinished();
  }, [
    business,
    isReadOnly,
    currentUserProfile,
    user,
    plan,
    existingProducts,
    deductStock,
    createMissingCustomers,
    updateCustomerTotals,
    addToQueue,
    triggerConfetti,
    triggerRefresh,
    toast,
    mode,
    onFinished,
  ]);

  return {
    mode,
    stage,
    source,
    busy,
    error,
    notes,
    table,
    sheets,
    mapping,
    rows,
    skippedRows,
    creditsLeft,
    plan,
    committed,
    currencySymbol,
    isReadOnly,
    deductStock,
    setDeductStock,
    createMissingCustomers,
    setCreateMissingCustomers,
    updateCustomerTotals,
    setUpdateCustomerTotals,
    mappingQuote: estimateCredits('map-sales-columns'),
    documentQuote: estimateCredits('parse-sales-document'),
    textQuote: estimateCredits('parse-sales-text'),
    loadAnyFile,
    loadSpreadsheetFile,
    loadPaste,
    loadCaptured,
    loadDocument,
    loadText,
    chooseSheet,
    runAiMapping,
    changeMapping,
    proceedToReview,
    decideRow,
    editDraft,
    removeRow,
    commit,
    reset,
    setError,
    setStage,
  };
}

function messageFor(err: unknown): string {
  if (err instanceof AiCreditsError) {
    return `${err.message}${err.hint ? ` ${err.hint}` : ''}`;
  }
  if (err instanceof ImportAiError) return err.message;
  if (err instanceof Error && err.message) return err.message;
  return 'Something went wrong. Please try again.';
}

