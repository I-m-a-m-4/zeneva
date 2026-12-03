'use client';

import * as React from 'react';
import { createPortal } from 'react-dom';
import {
  Check,
  CheckCircle2,
  Clock,
  EyeOff,
  Loader2,
  Lock,
  Monitor,
  Package,
  Pause,
  Pencil,
  Play,
  Receipt as ReceiptIcon,
  ShieldCheck,
  Sparkles,
  Square,
  Tag,
  Trash2,
  TriangleAlert,
  Undo2,
  Users,
  Wand2,
  X,
} from 'lucide-react';
import { doc, updateDoc } from 'firebase/firestore';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { cn, safeToDate } from '@/lib/utils';
import { usePOS } from '@/context/pos-context';
import { useFirestore } from '@/firebase';
import { useToast } from '@/hooks/use-toast';
import { isCoreFeatureBlocked, productLimit } from '@/lib/plan';
import { normalizeName } from '@/lib/import/normalize';
import {
  aiOrganizeShadowCapture,
  AiCreditsError,
  ImportAiError,
  type AiShadowSnippet,
} from '@/lib/import/client';
import {
  clearShadowCandidates,
  getShadowCandidates,
  getShadowObservationSnippets,
  updateShadowCandidateStatus,
  upsertShadowCandidates,
  type StoredShadowCandidate,
} from '@/lib/sqlite-sync';
import {
  closeShadowInbox,
  getShadowActions,
  useShadowStatus,
} from '@/lib/shadow-status';
import {
  aiOrganizedToShadowCandidates,
  computeShadowCoverage,
  findFuzzyCandidateMatch,
  mergeShadowCandidate,
  type ShadowCandidate,
  type ShadowCustomerPayload,
  type ShadowProductPayload,
  type ShadowSalePayload,
} from '@/lib/import/shadow-extractor';
import { clearShadowSpool } from '@/lib/import/desktop-capture';

type TabKey = 'product' | 'customer' | 'sale';

interface LastShadowImportBatch {
  batchId: string;
  businessId: string;
  importedAt: number;
  candidateIds: string[];
  createdProductIds: string[];
  updatedProducts: Array<{ productId: string; prevValues: Record<string, any> }>;
  createdCustomerIds: string[];
  updatedCustomers?: Array<{ id: string; prevValues: Record<string, any> }>;
  createdReceipts: Array<{ id: string; receiptNumber: string }>;
}

const LAST_BATCH_KEY = (bid: string) => `zeneva_shadow_last_batch_${bid}`;

function loadLastBatch(businessId: string): LastShadowImportBatch | null {
  if (!businessId || typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(LAST_BATCH_KEY(businessId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as LastShadowImportBatch;
    if (parsed?.businessId !== businessId || !parsed.batchId) return null;
    return parsed;
  } catch {
    return null;
  }
}

function saveLastBatch(batch: LastShadowImportBatch | null, businessId: string) {
  if (!businessId || typeof window === 'undefined') return;
  try {
    if (!batch) localStorage.removeItem(LAST_BATCH_KEY(businessId));
    else localStorage.setItem(LAST_BATCH_KEY(businessId), JSON.stringify(batch));
  } catch {
    // Non-fatal
  }
}

const GROQ_SAFE_BATCH_CHARS = 4_600;

function formatTimeRemaining(expiresAt: number, now: number): string {
  const diffMs = Math.max(0, expiresAt - now);
  if (diffMs <= 0) return '48h complete';
  const totalMins = Math.ceil(diffMs / 60_000);
  const hours = Math.floor(totalMins / 60);
  const mins = totalMins % 60;
  if (hours >= 1) return `${hours}h ${mins}m left`;
  return `${mins}m left`;
}

function formatMoney(amount: number | undefined, symbol: string): string {
  if (typeof amount !== 'number' || Number.isNaN(amount)) return '—';
  return `${symbol}${amount.toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
}

function formatSeenAgo(ts: number, now: number): string {
  const sec = Math.max(0, Math.floor((now - ts) / 1000));
  if (sec < 60) return 'just now';
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ago`;
  return `${Math.floor(hr / 24)}d ago`;
}

function makeUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `sh_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

/** Partition snippets into ~4,600-char batches so every call stays safely under Groq's 8K TPM ceiling. */
function chunkSnippetsForGroq(snippets: AiShadowSnippet[]): AiShadowSnippet[][] {
  const batches: AiShadowSnippet[][] = [];
  let current: AiShadowSnippet[] = [];
  let chars = 0;

  for (const s of snippets) {
    const len = (s.text?.length ?? 0) + (s.windowTitle?.length ?? 0) + 80;
    if (current.length > 0 && chars + len > GROQ_SAFE_BATCH_CHARS) {
      batches.push(current);
      current = [];
      chars = 0;
    }
    current.push(s);
    chars += len;
  }
  if (current.length > 0) batches.push(current);
  return batches;
}

export function ShadowInboxDialog() {
  const shadow = useShadowStatus();
  const {
    business,
    products,
    receipts,
    allCustomersUnfiltered,
    currentUserProfile,
    user,
    addToQueue,
    triggerRefresh,
    currencySymbol,
  } = usePOS();
  const firestore = useFirestore();
  const { toast } = useToast();

  const [mounted, setMounted] = React.useState(false);
  React.useEffect(() => setMounted(true), []);

  const [activeTab, setActiveTab] = React.useState<TabKey>('product');
  const [candidates, setCandidates] = React.useState<StoredShadowCandidate[]>([]);
  const [selectedIds, setSelectedIds] = React.useState<Set<string>>(new Set());
  const [loading, setLoading] = React.useState(false);
  const [organizing, setOrganizing] = React.useState(false);
  const [organizeStep, setOrganizeStep] = React.useState<{ current: number; total: number } | null>(null);
  const [importing, setImporting] = React.useState(false);
  const [importProgress, setImportProgress] = React.useState<{ done: number; total: number } | null>(null);
  const [undoing, setUndoing] = React.useState(false);
  const [lastBatch, setLastBatch] = React.useState<LastShadowImportBatch | null>(null);
  const [snippetCount, setSnippetCount] = React.useState(0);
  const [aiSummaryNote, setAiSummaryNote] = React.useState<string | null>(null);
  const [createDebtInvoices, setCreateDebtInvoices] = React.useState(true);
  const [editingId, setEditingId] = React.useState<string | null>(null);
  const [editDraft, setEditDraft] = React.useState<Record<string, string>>({});
  const [now, setNow] = React.useState(() => Date.now());

  const isReadOnly = business ? isCoreFeatureBlocked(business) : false;
  const businessId = business?.id || '';
  const existingCategories: string[] = React.useMemo(
    () => (Array.isArray(business?.settings?.productCategories) ? business.settings.productCategories : []),
    [business?.settings?.productCategories],
  );

  // Existing lookup maps (Products, Customers, AND Receipts for duplicate-sale shield)
  const existingProductByKey = React.useMemo(() => {
    const byName = new Map<string, any>();
    const bySku = new Map<string, any>();
    for (const p of products ?? []) {
      if (p?.name) byName.set(normalizeName(p.name), p);
      if (p?.sku) bySku.set(String(p.sku).trim().toLowerCase(), p);
    }
    return { byName, bySku };
  }, [products]);

  const existingCustomerByKey = React.useMemo(() => {
    const byPhone = new Map<string, any>();
    const byEmail = new Map<string, any>();
    const byName = new Map<string, any>();
    for (const c of allCustomersUnfiltered ?? []) {
      if (c?.phone) byPhone.set(String(c.phone).replace(/[^\d+]/g, ''), c);
      if (c?.email) byEmail.set(String(c.email).trim().toLowerCase(), c);
      if (c?.name) byName.set(normalizeName(c.name), c);
    }
    return { byPhone, byEmail, byName };
  }, [allCustomersUnfiltered]);

  const existingReceiptLookup = React.useMemo(() => {
    const byRef = new Map<string, any>();
    const bySig = new Map<string, any>();
    for (const r of receipts ?? []) {
      if (!r) continue;
      const ref = String(r.receiptNumber || '').trim().toLowerCase();
      if (ref) byRef.set(ref, r);
      const dt = safeToDate(r.createdAt);
      const day = dt && !Number.isNaN(dt.getTime()) ? dt.toISOString().slice(0, 10) : '';
      const total = Math.round(Number(r.total) || 0);
      const cust = normalizeName(r.customer?.name || (r as any).customerName || '');
      if (day && total > 0) {
        bySig.set(`${day}|${total}|${cust}`, r);
      }
    }
    return { byRef, bySig };
  }, [receipts]);

  const isDuplicateSale = React.useCallback(
    (item: StoredShadowCandidate): boolean => {
      if (item.kind !== 'sale') return false;
      const s = item.payload as ShadowSalePayload;
      if (s.receiptRef && existingReceiptLookup.byRef.has(s.receiptRef.trim().toLowerCase())) {
        return true;
      }
      const day = s.dateIso || new Date(item.firstSeenAt || Date.now()).toISOString().slice(0, 10);
      const total = Math.round(Number(s.total) || 0);
      const cust = normalizeName(s.customerName || '');
      if (day && total > 0 && existingReceiptLookup.bySig.has(`${day}|${total}|${cust}`)) {
        return true;
      }
      return false;
    },
    [existingReceiptLookup],
  );

  const loadCandidates = React.useCallback(async () => {
    if (!businessId) {
      setCandidates([]);
      setSnippetCount(0);
      return;
    }
    setLoading(true);
    try {
      const [list, snips] = await Promise.all([
        getShadowCandidates(businessId),
        getShadowObservationSnippets(businessId, 80),
      ]);
      setCandidates(list);
      setSnippetCount(snips.length);
      // Pre-select staged items EXCEPT duplicate sales already in Zeneva (prevent double-counting revenue!)
      setSelectedIds((prev) => {
        const defaultSelect = new Set(
          list
            .filter((c) => c.status === 'staged' && !isDuplicateSale(c))
            .map((c) => c.id),
        );
        if (prev.size === 0) return defaultSelect;
        const stagedAllIds = new Set(list.filter((c) => c.status === 'staged').map((c) => c.id));
        const kept = new Set<string>();
        prev.forEach((id) => {
          if (stagedAllIds.has(id)) kept.add(id);
        });
        return kept.size > 0 ? kept : defaultSelect;
      });
    } finally {
      setLoading(false);
    }
  }, [businessId, isDuplicateSale]);

  React.useEffect(() => {
    if (!shadow.inboxOpen) return;
    setNow(Date.now());
    setLastBatch(loadLastBatch(businessId));
    void loadCandidates();
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, [shadow.inboxOpen, shadow.stagedProducts, shadow.stagedCustomers, shadow.stagedSales, loadCandidates, businessId]);

  // Auto-switch to the first tab that actually has staged items when opening
  React.useEffect(() => {
    if (!shadow.inboxOpen) return;
    const staged = candidates.filter((c) => c.status === 'staged');
    const counts: Record<TabKey, number> = {
      product: staged.filter((c) => c.kind === 'product').length,
      customer: staged.filter((c) => c.kind === 'customer').length,
      sale: staged.filter((c) => c.kind === 'sale').length,
    };
    if (counts[activeTab] === 0) {
      if (counts.product > 0) setActiveTab('product');
      else if (counts.customer > 0) setActiveTab('customer');
      else if (counts.sale > 0) setActiveTab('sale');
    }
  }, [shadow.inboxOpen, candidates, activeTab]);

  const stagedAll = React.useMemo(
    () => candidates.filter((c) => c.status === 'staged'),
    [candidates],
  );
  const importedCount = React.useMemo(
    () => candidates.filter((c) => c.status === 'imported').length,
    [candidates],
  );

  const stagedByKind = React.useMemo(
    () => ({
      product: stagedAll.filter((c) => c.kind === 'product'),
      customer: stagedAll.filter((c) => c.kind === 'customer'),
      sale: stagedAll.filter((c) => c.kind === 'sale'),
    }),
    [stagedAll],
  );

  const coverage = React.useMemo(
    () =>
      computeShadowCoverage(candidates as ShadowCandidate[], {
        processName: shadow.targetProcess,
        appName: shadow.targetAppName,
        windowTitle: shadow.targetTitleFilter,
      }),
    [candidates, shadow.targetProcess, shadow.targetAppName, shadow.targetTitleFilter],
  );

  const visibleItems = stagedByKind[activeTab];
  const visibleSelectedCount = visibleItems.filter((c) => selectedIds.has(c.id)).length;
  const totalSelectedCount = stagedAll.filter((c) => selectedIds.has(c.id)).length;
  const allVisibleSelected = visibleItems.length > 0 && visibleSelectedCount === visibleItems.length;

  const newCategories = React.useMemo(() => {
    const known = new Set(existingCategories.map((c) => c.trim().toLowerCase()));
    const fresh = new Map<string, string>();
    for (const item of stagedByKind.product) {
      if (!selectedIds.has(item.id)) continue;
      const cat = String((item.payload as ShadowProductPayload)?.category ?? '').trim();
      if (!cat || cat.toLowerCase() === 'uncategorized') continue;
      const key = cat.toLowerCase();
      if (!known.has(key) && !fresh.has(key)) fresh.set(key, cat);
    }
    return [...fresh.values()].sort((a, b) => a.localeCompare(b));
  }, [stagedByKind.product, selectedIds, existingCategories]);

  const customersWithDebtCount = React.useMemo(() => {
    return stagedByKind.customer.filter((c) => {
      if (!selectedIds.has(c.id)) return false;
      const bal = (c.payload as ShadowCustomerPayload)?.balanceOwed;
      return typeof bal === 'number' && bal > 0;
    }).length;
  }, [stagedByKind.customer, selectedIds]);

  // Enforce plan product limit (matching `use-smart-import.ts` — only new creates count)
  const planLimitCheck = React.useMemo(() => {
    const limit = productLimit(business);
    if (limit === Infinity) return { ok: true as const };
    let creating = 0;
    for (const item of stagedByKind.product) {
      if (!selectedIds.has(item.id)) continue;
      const p = item.payload as ShadowProductPayload;
      const matched =
        (p.sku ? existingProductByKey.bySku.get(p.sku.trim().toLowerCase()) : undefined) ||
        existingProductByKey.byName.get(normalizeName(p.name));
      if (!matched) creating++;
    }
    const after = (products?.length ?? 0) + creating;
    if (after <= limit) return { ok: true as const };
    return {
      ok: false as const,
      message: `Importing ${creating} new products would take your catalog to ${after.toLocaleString()}, above your plan limit of ${limit.toLocaleString()}. Uncheck some products or upgrade your plan.`,
    };
  }, [business, products?.length, stagedByKind.product, selectedIds, existingProductByKey]);

  const toggleOne = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleAllVisible = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allVisibleSelected) {
        visibleItems.forEach((c) => next.delete(c.id));
      } else {
        visibleItems.forEach((c) => next.add(c.id));
      }
      return next;
    });
  };

  // Inline quick-edit helpers (lets merchants fix OCR typos right inside the inbox before saving)
  const beginEdit = (item: StoredShadowCandidate) => {
    setEditingId(item.id);
    if (item.kind === 'product') {
      const p = item.payload as ShadowProductPayload;
      setEditDraft({
        name: p.name ?? '',
        price: p.price != null ? String(p.price) : '',
        costPrice: p.costPrice != null ? String(p.costPrice) : '',
        stock: p.stock != null ? String(p.stock) : '',
        sku: p.sku ?? '',
        category: p.category ?? '',
      });
    } else if (item.kind === 'customer') {
      const c = item.payload as ShadowCustomerPayload;
      setEditDraft({
        name: c.name ?? '',
        phone: c.phone ?? '',
        email: c.email ?? '',
        balanceOwed: c.balanceOwed != null ? String(c.balanceOwed) : '',
        notes: c.notes ?? '',
      });
    } else {
      const s = item.payload as ShadowSalePayload;
      setEditDraft({
        receiptRef: s.receiptRef ?? '',
        dateIso: s.dateIso ?? new Date(item.firstSeenAt || Date.now()).toISOString().slice(0, 10),
        customerName: s.customerName ?? '',
        total: s.total != null ? String(s.total) : '',
        paymentMethod: s.paymentMethod ?? 'Cash',
        status: s.status ?? (s.paymentMethod === 'Invoice' ? 'unpaid' : 'paid'),
      });
    }
  };

  const saveEdit = async (item: StoredShadowCandidate) => {
    if (!businessId) return;
    let updated: StoredShadowCandidate = item;

    if (item.kind === 'product') {
      const p = item.payload as ShadowProductPayload;
      const cleanName = (editDraft.name || '').trim() || p.name;
      const priceNum = Number(String(editDraft.price || '').replace(/[^\d.-]/g, ''));
      const costNum = Number(String(editDraft.costPrice || '').replace(/[^\d.-]/g, ''));
      const stockNum = Number(String(editDraft.stock || '').replace(/[^\d.-]/g, ''));
      const nextPayload: ShadowProductPayload = {
        ...p,
        name: cleanName,
        price: editDraft.price?.trim() && Number.isFinite(priceNum) ? Math.max(0, priceNum) : undefined,
        costPrice: editDraft.costPrice?.trim() && Number.isFinite(costNum) ? Math.max(0, costNum) : undefined,
        stock: editDraft.stock?.trim() && Number.isFinite(stockNum) ? Math.max(0, stockNum) : undefined,
        sku: editDraft.sku?.trim() || undefined,
        category: editDraft.category?.trim() || undefined,
        sourceContext: 'inventory',
      };
      updated = { ...item, name: cleanName, payload: nextPayload };
    } else if (item.kind === 'customer') {
      const c = item.payload as ShadowCustomerPayload;
      const cleanName = (editDraft.name || '').trim() || c.name;
      const balNum = Number(String(editDraft.balanceOwed || '').replace(/[^\d.-]/g, ''));
      const nextPayload: ShadowCustomerPayload = {
        ...c,
        name: cleanName,
        phone: editDraft.phone?.trim() || undefined,
        email: editDraft.email?.trim() || undefined,
        balanceOwed: editDraft.balanceOwed?.trim() && Number.isFinite(balNum) && balNum > 0 ? balNum : undefined,
        notes: editDraft.notes?.trim() || undefined,
      };
      updated = { ...item, name: cleanName, payload: nextPayload };
    } else {
      const s = item.payload as ShadowSalePayload;
      const totalNum = Number(String(editDraft.total || '').replace(/[^\d.-]/g, ''));
      const cleanRef = editDraft.receiptRef?.trim() || undefined;
      const cleanMethod = (['Cash', 'Card', 'Bank Transfer', 'Invoice', 'Split'].includes(editDraft.paymentMethod)
        ? editDraft.paymentMethod
        : s.paymentMethod) as ShadowSalePayload['paymentMethod'];
      const cleanStatus = (['paid', 'unpaid', 'pending'].includes(editDraft.status)
        ? editDraft.status
        : s.status) as ShadowSalePayload['status'];
      const nextTotal = editDraft.total?.trim() && Number.isFinite(totalNum) && totalNum > 0 ? totalNum : s.total;
      const nextPayload: ShadowSalePayload = {
        ...s,
        receiptRef: cleanRef,
        dateIso: editDraft.dateIso?.trim() || s.dateIso,
        customerName: editDraft.customerName?.trim() || undefined,
        total: nextTotal,
        paymentMethod: cleanMethod,
        status: cleanStatus,
      };
      const nextName = cleanRef
        ? `Sale ${cleanRef} (${s.sourceApp})`
        : nextPayload.customerName
          ? `Sale · ${nextPayload.customerName} (${Math.round(nextTotal).toLocaleString()})`
          : `Sale · ${Math.round(nextTotal).toLocaleString()} (${s.sourceApp})`;
      updated = { ...item, name: nextName, payload: nextPayload };
    }

    await upsertShadowCandidates(businessId, [updated]);
    setCandidates((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
    setEditingId(null);
    setEditDraft({});
  };

  const handleIgnoreSelected = async () => {
    if (!businessId) return;
    const ids = visibleItems.filter((c) => selectedIds.has(c.id)).map((c) => c.id);
    if (ids.length === 0) return;
    await updateShadowCandidateStatus(businessId, ids, 'ignored');
    setSelectedIds((prev) => {
      const next = new Set(prev);
      ids.forEach((id) => next.delete(id));
      return next;
    });
    await loadCandidates();
    await getShadowActions()?.refreshCounts();
    toast({
      title: `Ignored ${ids.length} item${ids.length === 1 ? '' : 's'}`,
      description: 'They will not be imported even if spotted again.',
    });
  };

  /**
   * Chunked Groq-First Smart Organize:
   *  - Processes ALL stored raw screen snippets (up to 80 screens across 48 hours — never drops Day 1!)
   *  - Raw OCR screens go FIRST (so staged records never crowd out messy raw screens!)
   *  - Each batch stays strictly under ~4,600 chars to stay safely inside Groq's 8K TPM budget.
   */
  const handleSmartOrganize = async () => {
    if (!businessId || organizing || importing) return;
    setOrganizing(true);
    setAiSummaryNote(null);
    setOrganizeStep(null);

    try {
      const storedSnippets = await getShadowObservationSnippets(businessId, 80);
      const rawQueue: AiShadowSnippet[] = storedSnippets.map((s) => ({
        appName: s.sourceApp,
        windowTitle: s.windowTitle,
        text: s.rawText,
      }));

      // Append uncategorized staged items AT THE END (never crowding out raw OCR screens!)
      const uncategorizedStaged = stagedAll.filter((c) => {
        if (c.kind === 'product') {
          const cat = (c.payload as ShadowProductPayload)?.category;
          return !cat || cat.toLowerCase() === 'uncategorized';
        }
        return rawQueue.length === 0;
      });
      if (uncategorizedStaged.length > 0) {
        const stagedLines = uncategorizedStaged.slice(0, 100).map((c) => {
          if (c.kind === 'product') {
            const p = c.payload as ShadowProductPayload;
            return `PRODUCT: ${p.name}${p.sku ? ` | SKU: ${p.sku}` : ''}${p.price ? ` | Price: ${p.price}` : ''}${p.costPrice ? ` | Cost: ${p.costPrice}` : ''}${p.stock != null ? ` | Stock: ${p.stock}` : ''}`;
          }
          if (c.kind === 'customer') {
            const cu = c.payload as ShadowCustomerPayload;
            return `CUSTOMER: ${cu.name}${cu.phone ? ` | Phone: ${cu.phone}` : ''}${cu.email ? ` | Email: ${cu.email}` : ''}${cu.notes ? ` | Notes: ${cu.notes}` : ''}`;
          }
          const s = c.payload as ShadowSalePayload;
          return `SALE: ${s.receiptRef || c.name} | Total: ${s.total} | Method: ${s.paymentMethod}${s.customerName ? ` | Customer: ${s.customerName}` : ''}`;
        });
        rawQueue.push({
          appName: shadow.targetAppName || 'Legacy POS',
          windowTitle: 'Uncategorized Staged Items',
          text: stagedLines.join('\n'),
        });
      }

      if (rawQueue.length === 0) {
        toast({
          title: 'Nothing captured yet',
          description: 'Browse your products, customers, or sales in your old app first so Zeneva has screen text to organize.',
        });
        return;
      }

      const batches = chunkSnippetsForGroq(rawQueue);
      const existingList = await getShadowCandidates(businessId);
      const byId = new Map(existingList.map((c) => [c.id, c]));
      const runningCategories = new Set(existingCategories);

      let totalProducts = 0;
      let totalCustomers = 0;
      let totalSales = 0;
      let totalCharged = 0;
      let lastRemaining: number | null = null;
      let lastNote: string | null = null;

      for (let i = 0; i < batches.length; i++) {
        setOrganizeStep({ current: i + 1, total: batches.length });
        const res = await aiOrganizeShadowCapture(batches[i], {
          currency: currencySymbol,
          categories: [...runningCategories],
        });

        for (const cat of res.categories ?? []) {
          if (cat) runningCategories.add(cat);
        }
        if (res.credits) {
          totalCharged += res.credits.charged;
          lastRemaining = res.credits.remaining;
        }
        if (res.note) lastNote = res.note;

        totalProducts += res.products.length;
        totalCustomers += res.customers.length;
        totalSales += res.sales.length;

        const cleaned = aiOrganizedToShadowCandidates(
          businessId,
          res,
          shadow.targetAppName || 'Legacy POS',
          Date.now(),
        );
        if (cleaned.length > 0) {
          const toUpsert: StoredShadowCandidate[] = [];
          for (const incoming of cleaned) {
            const prior = findFuzzyCandidateMatch(byId as Map<string, ShadowCandidate>, incoming);
            const merged: ShadowCandidate = prior
              ? mergeShadowCandidate(prior, incoming)
              : incoming;
            const stored = merged as StoredShadowCandidate;
            byId.set(stored.id, stored);
            toUpsert.push(stored);
          }
          await upsertShadowCandidates(businessId, toUpsert);
        }
      }

      if (lastNote) setAiSummaryNote(lastNote);
      await loadCandidates();
      await getShadowActions()?.refreshCounts();

      toast({
        title: `Organized across ${batches.length} Groq batch${batches.length === 1 ? '' : 'es'}`,
        description: `Cleaned ${totalProducts} products, ${totalCustomers} customers, and ${totalSales} sales.${totalCharged > 0 ? ` (${totalCharged} credit${totalCharged === 1 ? '' : 's'} used${lastRemaining != null ? ` · ${lastRemaining} left` : ''})` : ''}`,
      });
    } catch (err) {
      const msg =
        err instanceof AiCreditsError
          ? `${err.message} Local $0 import still works.`
          : err instanceof ImportAiError
            ? err.message
            : err instanceof Error
              ? err.message
              : 'Could not organize captured screens right now.';
      toast({
        variant: 'destructive',
        title: 'AI Organize stopped',
        description: msg,
      });
    } finally {
      setOrganizing(false);
      setOrganizeStep(null);
    }
  };

  const handleClearAll = async () => {
    if (!businessId) return;
    await clearShadowCandidates(businessId);
    await clearShadowSpool(businessId).catch(() => {});
    setCandidates([]);
    setSelectedIds(new Set());
    setSnippetCount(0);
    setAiSummaryNote(null);
    setEditingId(null);
    await getShadowActions()?.refreshCounts();
    toast({
      title: 'Staged inbox cleared',
      description: 'All locally captured items and spooled buffers have been removed from this computer.',
    });
  };

  const handleImportSelected = async () => {
    if (!businessId || importing) return;
    if (isReadOnly) {
      toast({
        variant: 'destructive',
        title: 'Read-only mode',
        description: 'Renew or activate your plan to import staged items.',
      });
      return;
    }
    if (!planLimitCheck.ok) {
      toast({
        variant: 'destructive',
        title: 'Plan product limit reached',
        description: planLimitCheck.message,
      });
      return;
    }

    const kindOrder: Record<StoredShadowCandidate['kind'], number> = {
      product: 0,
      customer: 1,
      sale: 2,
    };
    const toImport = stagedAll
      .filter((c) => selectedIds.has(c.id))
      .sort((a, b) => kindOrder[a.kind] - kindOrder[b.kind]);
    if (toImport.length === 0) return;

    setImporting(true);
    setImportProgress({ done: 0, total: toImport.length });
    try {
      const actorName = currentUserProfile?.name || user?.displayName || user?.email || 'Owner';
      const batchId = `shb_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const importedIds: string[] = [];
      const createdProductIds: string[] = [];
      const updatedProducts: Array<{ productId: string; prevValues: Record<string, any> }> = [];
      const createdCustomerIds: string[] = [];
      const updatedCustomers: Array<{ id: string; prevValues: Record<string, any> }> = [];
      const createdReceipts: Array<{ id: string; receiptNumber: string }> = [];
      // Live in-batch maps so sales imported in the same click link directly to newly created products & customers!
      const sessionProductIdByName = new Map<string, string>();
      const sessionCustomerByName = new Map<string, { id: string; name: string; email: string; phone: string }>();
      let productsCreated = 0;
      let productsUpdated = 0;
      let customersSaved = 0;
      let debtInvoicesCreated = 0;
      let salesSaved = 0;

      // Architectural Law 1: Every write goes strictly through `addToQueue()`.
      // Chunked yielding every 35 records keeps the desktop UI silky responsive on 500+ item imports.
      for (let idx = 0; idx < toImport.length; idx++) {
        const item = toImport[idx];
        if (idx > 0 && idx % 35 === 0) {
          setImportProgress({ done: idx, total: toImport.length });
          await new Promise((r) => setTimeout(r, 0));
        }
        if (item.kind === 'product') {
          const p = item.payload as ShadowProductPayload;
          const matched =
            (p.sku ? existingProductByKey.bySku.get(p.sku.trim().toLowerCase()) : undefined) ||
            existingProductByKey.byName.get(normalizeName(p.name));

          if (matched) {
            const values: Record<string, any> = {};
            const prevValues: Record<string, any> = {};
            if (typeof p.price === 'number' && p.price > 0 && Math.abs((Number(matched.price) || 0) - p.price) >= 0.01) {
              values.price = p.price;
              prevValues.price = Number(matched.price) || 0;
            }
            if (typeof p.costPrice === 'number' && p.costPrice > 0 && Math.abs((Number(matched.costPrice) || 0) - p.costPrice) >= 0.01) {
              values.costPrice = p.costPrice;
              prevValues.costPrice = Number(matched.costPrice) || 0;
            }
            if (typeof p.stock === 'number' && p.stock !== Number(matched.stock)) {
              values.stock = p.stock;
              prevValues.stock = Number(matched.stock) || 0;
            }
            if (p.sku && !matched.sku) {
              values.sku = p.sku;
              prevValues.sku = matched.sku ?? '';
            }
            if (p.category && (!matched.category || matched.category === 'Uncategorized')) {
              values.category = p.category;
              prevValues.category = matched.category ?? 'Uncategorized';
            }
            if (Object.keys(values).length > 0) {
              const qid = addToQueue(
                {
                  type: 'update-product',
                  payload: {
                    productId: matched.id,
                    values,
                    ...(values.stock !== undefined ? { forceAbsoluteStock: true } : {}),
                  },
                },
                `Shadow update ${matched.name}`,
              );
              if (qid) {
                productsUpdated++;
                updatedProducts.push({ productId: matched.id, prevValues });
                importedIds.push(item.id);
              }
            } else {
              importedIds.push(item.id);
            }
          } else {
            const prodId = makeUuid();
            const qid = addToQueue(
              {
                type: 'add-product',
                payload: {
                  id: prodId,
                  businessId,
                  name: p.name,
                  lowercaseName: p.name.toLowerCase(),
                  sku: p.sku ?? '',
                  category: p.category ?? 'Uncategorized',
                  price: typeof p.price === 'number' ? p.price : 0,
                  costPrice: typeof p.costPrice === 'number' ? p.costPrice : 0,
                  stock: typeof p.stock === 'number' ? p.stock : 0,
                  ...(p.baseUnit ? { baseUnit: p.baseUnit } : {}),
                  ...(p.expiryDate ? { expiryDate: p.expiryDate } : {}),
                  ...(p.batchNumber ? { batchNumber: p.batchNumber } : {}),
                  migrationBatchId: batchId,
                },
              },
              `Shadow import ${p.name}`,
            );
            if (qid) {
              productsCreated++;
              createdProductIds.push(prodId);
              sessionProductIdByName.set(normalizeName(p.name), prodId);
              importedIds.push(item.id);
            }
          }
        } else if (item.kind === 'customer') {
          const c = item.payload as ShadowCustomerPayload;
          const cleanPhone = c.phone ? c.phone.replace(/[^\d+]/g, '') : '';
          const matched =
            (cleanPhone ? existingCustomerByKey.byPhone.get(cleanPhone) : undefined) ||
            (c.email ? existingCustomerByKey.byEmail.get(c.email.trim().toLowerCase()) : undefined) ||
            existingCustomerByKey.byName.get(normalizeName(c.name));

          let customerId = matched?.id || '';
          let queuedCustomer = false;

          if (matched) {
            const values: Record<string, any> = {};
            const prevValues: Record<string, any> = {};
            if (c.phone && !matched.phone) { values.phone = c.phone; prevValues.phone = matched.phone ?? ''; }
            if (c.email && !matched.email) { values.email = c.email; prevValues.email = matched.email ?? ''; }
            if (c.code && !matched.code) { values.code = c.code; prevValues.code = matched.code ?? ''; }
            if (c.notes && !matched.notes) { values.notes = c.notes; prevValues.notes = matched.notes ?? ''; }
            if (Object.keys(values).length > 0) {
              const qid = addToQueue(
                {
                  type: 'update-customer',
                  payload: { id: matched.id, values },
                },
                `Shadow update customer ${matched.name}`,
              );
              if (qid) {
                customersSaved++;
                updatedCustomers.push({ id: matched.id, prevValues });
                queuedCustomer = true;
              }
            } else {
              queuedCustomer = true;
            }
            if (queuedCustomer) {
              sessionCustomerByName.set(normalizeName(matched.name), {
                id: matched.id,
                name: matched.name,
                email: c.email || matched.email || '',
                phone: c.phone || matched.phone || '',
              });
            }
          } else {
            const email = c.email || '';
            customerId = makeUuid();
            const qid = addToQueue(
              {
                type: 'add-customer',
                payload: {
                  id: customerId,
                  businessId,
                  name: c.name,
                  lowercaseName: c.name.toLowerCase(),
                  phone: c.phone || '',
                  email,
                  lowercaseEmail: email.toLowerCase(),
                  code: c.code || '',
                  ...(c.notes ? { notes: c.notes } : {}),
                  totalSpent: typeof c.totalSpent === 'number' && c.totalSpent > 0 ? c.totalSpent : 0,
                  loyaltyPoints: 0,
                },
              },
              `Shadow import customer ${c.name}`,
            );
            if (qid) {
              customersSaved++;
              createdCustomerIds.push(customerId);
              sessionCustomerByName.set(normalizeName(c.name), {
                id: customerId,
                name: c.name,
                email,
                phone: c.phone || '',
              });
              queuedCustomer = true;
            }
          }

          // Optional real receivable: turn customer balanceOwed into an unpaid opening-balance invoice
          // (NEVER fires for `Cr` credit advances because `parseAccountingBalance` keeps `balanceOwed` undefined!)
          if (queuedCustomer && createDebtInvoices && typeof c.balanceOwed === 'number' && c.balanceOwed > 0) {
            const invId = makeUuid();
            const invNumber = `BAL-${invId.slice(0, 6).toUpperCase()}`;
            const invQid = addToQueue(
              {
                type: 'complete-sale',
                payload: {
                  receiptData: {
                    id: invId,
                    businessId,
                    receiptNumber: invNumber,
                    items: [
                      {
                        productId: '',
                        name: `Opening balance carried over (${c.sourceApp})`,
                        quantity: 1,
                        price: c.balanceOwed,
                      },
                    ],
                    customer: { id: customerId, name: c.name, email: c.email || '' },
                    customerId,
                    customerName: c.name,
                    customerPhone: c.phone || '',
                    subtotal: c.balanceOwed,
                    tax: 0,
                    discount: 0,
                    total: c.balanceOwed,
                    paymentMethod: 'Invoice',
                    status: 'unpaid',
                    createdAt: new Date(item.firstSeenAt || Date.now()).toISOString(),
                    isBackdated: true,
                    isImported: true,
                    stockDeducted: false,
                    createdBy: actorName,
                    notes: c.notes || `Opening balance migrated from ${c.sourceApp}`,
                  },
                  productUpdates: [],
                  customerUpdate: null,
                  selectedCustomer: null,
                  secureTotal: c.balanceOwed,
                  pointsEarned: 0,
                },
              },
              `Opening balance invoice ${invNumber} (${c.name})`,
            );
            if (invQid) {
              debtInvoicesCreated++;
              createdReceipts.push({ id: invId, receiptNumber: invNumber });
            }
          }

          if (queuedCustomer) importedIds.push(item.id);
        } else if (item.kind === 'sale') {
          const s = item.payload as ShadowSalePayload;
          const receiptId = makeUuid();
          const custKey = s.customerName ? normalizeName(s.customerName) : '';
          const matchedCustomer = custKey
            ? sessionCustomerByName.get(custKey) || existingCustomerByKey.byName.get(custKey)
            : undefined;

          const items =
            s.items && s.items.length > 0
              ? s.items.map((it) => {
                  const key = normalizeName(it.name);
                  const matchedProdId =
                    sessionProductIdByName.get(key) ||
                    existingProductByKey.byName.get(key)?.id ||
                    '';
                  return {
                    productId: matchedProdId,
                    name: it.name,
                    quantity: Math.max(1, it.quantity || 1),
                    price: Number(it.price) || 0,
                  };
                })
              : [
                  {
                    productId: '',
                    name: s.receiptRef ? `Imported Sale ${s.receiptRef}` : `Captured Sale (${s.sourceApp})`,
                    quantity: 1,
                    price: Number(s.total) || 0,
                  },
                ];

          const receiptNumber =
            s.receiptRef || `SHD-${receiptId.slice(0, 8).toUpperCase()}`;

          const createdAtIso = s.dateIso
            ? `${s.dateIso}T12:00:00.000Z`
            : new Date(item.firstSeenAt || Date.now()).toISOString();

          const qid = addToQueue(
            {
              type: 'complete-sale',
              payload: {
                receiptData: {
                  id: receiptId,
                  businessId,
                  receiptNumber,
                  items,
                  customer: matchedCustomer
                    ? { id: matchedCustomer.id, name: matchedCustomer.name, email: matchedCustomer.email || '' }
                    : s.customerName
                      ? { id: '', name: s.customerName, email: '' }
                      : null,
                  customerId: matchedCustomer?.id || '',
                  customerName: matchedCustomer?.name || s.customerName || 'Walk-in Customer',
                  customerPhone: matchedCustomer?.phone || '',
                  subtotal: Number(s.total) || 0,
                  tax: 0,
                  discount: 0,
                  total: Number(s.total) || 0,
                  paymentMethod: s.paymentMethod || 'Cash',
                  status: s.status || (s.paymentMethod === 'Invoice' ? 'unpaid' : 'paid'),
                  createdAt: createdAtIso,
                  isBackdated: true,
                  isImported: true,
                  stockDeducted: false,
                  createdBy: actorName,
                  notes: s.notes
                    ? `${s.notes} · Captured via Shadow Watch (${s.sourceApp})`
                    : `Captured via 48h Shadow Watch (${s.sourceApp})`,
                },
                productUpdates: [],
                customerUpdate: null,
                selectedCustomer: null,
                secureTotal: Number(s.total) || 0,
                pointsEarned: 0,
              },
            },
            `Shadow import sale ${receiptNumber}`,
          );
          if (qid) {
            salesSaved++;
            createdReceipts.push({ id: receiptId, receiptNumber });
            importedIds.push(item.id);
          }
        }
      }

      setImportProgress({ done: toImport.length, total: toImport.length });

      // Save rollback manifest so merchant gets 1-Click Undo if columns/prices were swapped!
      if (
        createdProductIds.length > 0 ||
        updatedProducts.length > 0 ||
        createdCustomerIds.length > 0 ||
        updatedCustomers.length > 0 ||
        createdReceipts.length > 0
      ) {
        const manifest: LastShadowImportBatch = {
          batchId,
          businessId,
          importedAt: Date.now(),
          candidateIds: importedIds,
          createdProductIds,
          updatedProducts,
          createdCustomerIds,
          updatedCustomers,
          createdReceipts,
        };
        saveLastBatch(manifest, businessId);
        setLastBatch(manifest);
      }

      // Register newly discovered/AI-assigned categories into business settings (with offline localStorage persistence!)
      if (newCategories.length > 0 && (productsCreated > 0 || productsUpdated > 0)) {
        const pendingKey = `zeneva_shadow_pending_cats_${businessId}`;
        try {
          const existingPending: string[] = JSON.parse(localStorage.getItem(pendingKey) || '[]');
          const nextPending = [...new Set([...existingPending, ...newCategories])];
          localStorage.setItem(pendingKey, JSON.stringify(nextPending));
        } catch {}

        if (firestore) {
          const merged = [...new Set([...existingCategories, ...newCategories])].sort((a, b) =>
            a.localeCompare(b),
          );
          updateDoc(doc(firestore, 'businessInstances', businessId), {
            'settings.productCategories': merged,
          })
            .then(() => {
              try {
                localStorage.removeItem(pendingKey);
              } catch {}
            })
            .catch(() => {});
        }
      }

      if (importedIds.length > 0) {
        await updateShadowCandidateStatus(businessId, importedIds, 'imported');
        setSelectedIds((prev) => {
          const next = new Set(prev);
          importedIds.forEach((id) => next.delete(id));
          return next;
        });
      }

      await loadCandidates();
      await getShadowActions()?.refreshCounts();
      triggerRefresh();

      const parts: string[] = [];
      if (productsCreated > 0) parts.push(`${productsCreated} new product${productsCreated === 1 ? '' : 's'}`);
      if (productsUpdated > 0) parts.push(`${productsUpdated} updated product${productsUpdated === 1 ? '' : 's'}`);
      if (customersSaved > 0) parts.push(`${customersSaved} customer${customersSaved === 1 ? '' : 's'}`);
      if (debtInvoicesCreated > 0) parts.push(`${debtInvoicesCreated} debt invoice${debtInvoicesCreated === 1 ? '' : 's'}`);
      if (salesSaved > 0) parts.push(`${salesSaved} sale${salesSaved === 1 ? '' : 's'}`);

      toast({
        title: 'Imported to Zeneva',
        description:
          parts.length > 0
            ? `Queued ${parts.join(', ')}. Syncs automatically even offline — Undo is available below if needed.`
            : 'Selected items matched existing records — marked as imported.',
      });
    } catch (err) {
      console.error('Shadow import failed:', err);
      toast({
        variant: 'destructive',
        title: 'Could not import selected items',
        description: err instanceof Error ? err.message : 'Please try again.',
      });
    } finally {
      setImporting(false);
      setImportProgress(null);
    }
  };

  /**
   * 1-Click Undo Last Shadow Import:
   * Reverses the exact batch through `addToQueue()` (Law 1 compliant):
   *  - deletes created products in one `delete-product` batch,
   *  - restores exact previous fields on updated products,
   *  - deletes created customers,
   *  - deletes imported historical receipts/debt invoices with `items: []` so shelf stock is NEVER falsely restocked,
   *  - restores those candidates back to `'staged'` so the merchant can fix & re-import!
   */
  const handleUndoLastImport = async () => {
    if (!businessId || !lastBatch || undoing || importing) return;
    setUndoing(true);
    try {
      // Chunk product deletes to 200 IDs per batch so Undo NEVER hits Firestore's 500-write batch limit!
      const UNDO_DELETE_CHUNK = 200;
      for (let i = 0; i < lastBatch.createdProductIds.length; i += UNDO_DELETE_CHUNK) {
        const slice = lastBatch.createdProductIds.slice(i, i + UNDO_DELETE_CHUNK);
        addToQueue(
          {
            type: 'delete-product',
            payload: { productIds: slice },
          },
          `Undo shadow import (${slice.length} products)`,
        );
      }
      for (const u of lastBatch.updatedProducts) {
        if (Object.keys(u.prevValues).length > 0) {
          addToQueue(
            {
              type: 'update-product',
              payload: {
                productId: u.productId,
                values: u.prevValues,
                ...(u.prevValues.stock !== undefined ? { forceAbsoluteStock: true } : {}),
              },
            },
            `Undo shadow update (${u.productId.slice(0, 6)})`,
          );
        }
      }
      for (const cid of lastBatch.createdCustomerIds) {
        addToQueue(
          {
            type: 'delete-customer',
            payload: { id: cid },
          },
          `Undo shadow customer`,
        );
      }
      for (const uc of lastBatch.updatedCustomers ?? []) {
        if (Object.keys(uc.prevValues).length > 0) {
          addToQueue(
            {
              type: 'update-customer',
              payload: { id: uc.id, values: uc.prevValues },
            },
            `Undo shadow customer update`,
          );
        }
      }
      for (const r of lastBatch.createdReceipts) {
        // Empty `items: []` guarantees `delete-receipt` removes the historical record without restocking!
        addToQueue(
          {
            type: 'delete-receipt',
            payload: {
              receiptId: r.id,
              receipt: { id: r.id, receiptNumber: r.receiptNumber, items: [] },
            },
          },
          `Undo shadow receipt ${r.receiptNumber}`,
        );
      }

      if (lastBatch.candidateIds.length > 0) {
        await updateShadowCandidateStatus(businessId, lastBatch.candidateIds, 'staged');
      }
      saveLastBatch(null, businessId);
      setLastBatch(null);
      await loadCandidates();
      await getShadowActions()?.refreshCounts();
      triggerRefresh();

      toast({
        title: 'Last shadow import reverted',
        description: `${lastBatch.candidateIds.length} item${lastBatch.candidateIds.length === 1 ? '' : 's'} returned to staged inbox for editing.`,
      });
    } catch (err) {
      toast({
        variant: 'destructive',
        title: 'Could not undo last import',
        description: err instanceof Error ? err.message : 'Please try again.',
      });
    } finally {
      setUndoing(false);
    }
  };

  if (!shadow.inboxOpen) return null;

  const actions = getShadowActions();

  return (
    <>
      {mounted &&
        createPortal(
          <div
            className="fixed inset-0 z-40 bg-black/60 backdrop-blur-[1px] animate-in fade-in-0"
            onClick={() => closeShadowInbox()}
          />,
          document.body,
        )}

      <Dialog open={shadow.inboxOpen} onOpenChange={(open) => !open && closeShadowInbox()} modal={false}>
        <DialogContent className="flex max-h-[90vh] flex-col sm:max-w-3xl">
          <DialogHeader className="shrink-0 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 pe-6">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-lg border bg-card shadow-sm">
                  {shadow.targetIcon ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={shadow.targetIcon}
                      alt={shadow.targetAppName || 'Old POS'}
                      className="h-6 w-6 object-contain"
                    />
                  ) : (
                    <Monitor className="h-4 w-4 text-primary" />
                  )}
                </div>
                <div className="min-w-0">
                  <DialogTitle className="flex items-center gap-2 text-base">
                    <span className="truncate">
                      48-Hour Shadow Inbox
                      {shadow.targetAppName ? ` · ${shadow.targetAppName}` : ''}
                    </span>
                  </DialogTitle>
                  <DialogDescription className="text-xs">
                    Captured locally in the background even while minimized to tray. Edit any row or approve to import.
                  </DialogDescription>
                </div>
              </div>

              {shadow.status !== 'idle' && (
                <div className="flex items-center gap-1.5">
                  <Badge
                    variant="outline"
                    className={cn(
                      'gap-1.5 text-[11px] font-medium',
                      shadow.status === 'active' && 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400',
                      shadow.status === 'paused' && 'border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-400',
                      shadow.status === 'completed' && 'border-primary/40 bg-primary/10 text-primary',
                    )}
                  >
                    {shadow.status === 'active' && (
                      <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" />
                    )}
                    <Clock className="h-3 w-3" />
                    {shadow.status === 'active'
                      ? formatTimeRemaining(shadow.expiresAt, now)
                      : shadow.status === 'paused'
                        ? 'Paused'
                        : '48h Complete'}
                  </Badge>

                  {shadow.status === 'active' && (
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 px-2 text-xs"
                      onClick={() => void actions?.pause()}
                    >
                      <Pause className="me-1 h-3 w-3" />
                      Pause
                    </Button>
                  )}
                  {shadow.status === 'paused' && (
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 px-2 text-xs"
                      onClick={() => void actions?.resume()}
                    >
                      <Play className="me-1 h-3 w-3" />
                      Resume
                    </Button>
                  )}
                  {(shadow.status === 'active' || shadow.status === 'paused') && (
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-7 px-2 text-xs text-muted-foreground hover:text-destructive"
                      onClick={() => void actions?.stop()}
                      title="Stop watching"
                    >
                      <Square className="me-1 h-3 w-3" />
                      Stop
                    </Button>
                  )}
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-muted/40 px-3 py-2 text-[11px] text-muted-foreground">
              <span className="flex items-center gap-1.5">
                <ShieldCheck className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                Native background capture ($0) · Zero screenshots stored · Passwords &amp; banking skipped.
              </span>
              <div className="flex items-center gap-2">
                {shadow.targetTitleFilter && (
                  <span className="inline-flex items-center gap-1 rounded-full border bg-background px-2 py-0.5 text-[10px] font-medium text-foreground">
                    <Lock className="h-2.5 w-2.5 text-primary" />
                    Tab lock: {shadow.targetTitleFilter}
                  </span>
                )}
                {shadow.pagesCaptured > 0 && (
                  <span className="tabular-nums font-medium">
                    {shadow.pagesCaptured} screen{shadow.pagesCaptured === 1 ? '' : 's'} scanned
                  </span>
                )}
              </div>
            </div>

            {/* Smart Coverage Coach (Readiness Score + Tailored App-Aware Next Screen Tips) */}
            {(candidates.length > 0 || shadow.status !== 'idle') && (
              <div className="rounded-lg border bg-card px-3 py-2 space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="font-semibold text-foreground">
                      Migration Readiness: {coverage.readinessScore}%
                    </span>
                    <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] font-medium text-muted-foreground">
                      {coverage.profile.label}
                    </span>
                  </div>
                  {coverage.productCount > 0 && (
                    <div className="flex flex-wrap items-center gap-2 text-[10px] text-muted-foreground tabular-nums">
                      <span>Price {Math.round((coverage.productsWithPrice / coverage.productCount) * 100)}%</span>
                      <span>· Cost {Math.round((coverage.productsWithCost / coverage.productCount) * 100)}%</span>
                      <span>· Stock {Math.round((coverage.productsWithStock / coverage.productCount) * 100)}%</span>
                      <span>· Categorized {Math.round((coverage.productsWithCategory / coverage.productCount) * 100)}%</span>
                    </div>
                  )}
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                  <div
                    className={cn(
                      'h-full rounded-full transition-all',
                      coverage.readinessScore >= 80
                        ? 'bg-emerald-500'
                        : coverage.readinessScore >= 45
                          ? 'bg-primary'
                          : 'bg-amber-500',
                    )}
                    style={{ width: `${Math.max(4, coverage.readinessScore)}%` }}
                  />
                </div>
                {coverage.tips.length > 0 && (
                  <p className="text-[11px] text-muted-foreground">
                    <strong className="text-foreground">Tip:</strong> {coverage.tips[0]}
                  </p>
                )}
              </div>
            )}

            {/* Chunked Groq-first Text-Only Smart Organize & Auto-Categorize bar */}
            {(snippetCount > 0 || stagedAll.length > 0) && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-primary/25 bg-primary/[0.04] px-3 py-2">
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-medium text-foreground">
                    Messy screens, stacked fields, or missing categories?
                  </p>
                  <p className="text-[11px] text-muted-foreground">
                    {aiSummaryNote ||
                      `Groq AI processes all ${snippetCount || stagedAll.length} captured screens in safe batches (text-only, zero screenshots) to clean typos and auto-categorize.`}
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="secondary"
                  className="h-7 shrink-0 gap-1.5 text-xs font-semibold"
                  disabled={organizing || importing || isReadOnly}
                  onClick={() => void handleSmartOrganize()}
                >
                  {organizing ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" />
                      {organizeStep
                        ? `Groq batch ${organizeStep.current}/${organizeStep.total}…`
                        : 'Organizing…'}
                    </>
                  ) : (
                    <>
                      <Wand2 className="h-3.5 w-3.5 text-primary" />
                      Smart Organize &amp; Categorize
                    </>
                  )}
                </Button>
              </div>
            )}

            {shadow.diagnostic && (
              <div className="flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
                <TriangleAlert className="h-4 w-4 shrink-0 mt-0.5" />
                <span>{shadow.diagnostic}</span>
              </div>
            )}

            {!planLimitCheck.ok && (
              <div className="flex items-center gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                <TriangleAlert className="h-4 w-4 shrink-0" />
                <span>{planLimitCheck.message}</span>
              </div>
            )}
          </DialogHeader>

          {/* Tabs */}
          <div className="flex items-center justify-between gap-2 border-b pb-2 shrink-0">
            <div className="flex items-center gap-1.5">
              {(
                [
                  { key: 'product' as const, label: 'Products', icon: Package, count: stagedByKind.product.length },
                  { key: 'customer' as const, label: 'Customers', icon: Users, count: stagedByKind.customer.length },
                  { key: 'sale' as const, label: 'Sales', icon: ReceiptIcon, count: stagedByKind.sale.length },
                ]
              ).map((tab) => {
                const Icon = tab.icon;
                const active = activeTab === tab.key;
                return (
                  <button
                    key={tab.key}
                    type="button"
                    onClick={() => {
                      setActiveTab(tab.key);
                      setEditingId(null);
                    }}
                    className={cn(
                      'flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors',
                      active
                        ? 'bg-primary text-primary-foreground shadow-sm'
                        : 'bg-muted/50 text-muted-foreground hover:bg-muted hover:text-foreground',
                    )}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    <span>{tab.label}</span>
                    <span
                      className={cn(
                        'rounded-full px-1.5 py-0.5 text-[10px] font-semibold tabular-nums',
                        active ? 'bg-primary-foreground/20 text-primary-foreground' : 'bg-background text-foreground',
                      )}
                    >
                      {tab.count}
                    </span>
                  </button>
                );
              })}
            </div>

            {importedCount > 0 && (
              <span className="flex items-center gap-1 text-[11px] text-emerald-600 dark:text-emerald-400">
                <CheckCircle2 className="h-3.5 w-3.5" />
                {importedCount} already imported
              </span>
            )}
          </div>

          {/* Candidate List */}
          <div className="min-h-[240px] flex-1 overflow-y-auto py-2 space-y-2">
            {loading ? (
              <div className="flex flex-col items-center justify-center gap-2 py-14 text-muted-foreground">
                <Loader2 className="h-6 w-6 animate-spin text-primary" />
                <p className="text-xs">Loading locally staged items…</p>
              </div>
            ) : visibleItems.length === 0 ? (
              <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed bg-muted/20 py-14 px-6 text-center">
                <Sparkles className="h-7 w-7 text-muted-foreground/60" />
                <p className="text-sm font-medium">
                  No staged {activeTab === 'product' ? 'products' : activeTab === 'customer' ? 'customers' : 'sales'} yet
                </p>
                <p className="max-w-sm text-xs text-muted-foreground">
                  {shadow.status === 'active'
                    ? `Keep working normally in ${shadow.targetAppName || 'your old program'}. Even while Zeneva is minimized to tray, it collects products, customers, and sales here automatically.`
                    : 'Start a 48-Hour Shadow Watch from Inventory, Sales, or Customers → Import → Another program.'}
                </p>
              </div>
            ) : (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2 px-1 pb-1">
                  <label className="flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
                    <Checkbox
                      checked={allVisibleSelected}
                      onCheckedChange={toggleAllVisible}
                    />
                    <span>
                      Select all {visibleItems.length} {activeTab === 'product' ? 'products' : activeTab === 'customer' ? 'customers' : 'sales'}
                    </span>
                  </label>
                  {activeTab === 'product' && newCategories.length > 0 && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary">
                      <Tag className="h-3 w-3" />+{newCategories.length} new categor{newCategories.length === 1 ? 'y' : 'ies'}: {newCategories.slice(0, 3).join(', ')}
                      {newCategories.length > 3 ? ` +${newCategories.length - 3}` : ''}
                    </span>
                  )}
                  {activeTab === 'customer' && customersWithDebtCount > 0 && (
                    <label className="flex cursor-pointer items-center gap-1.5 text-[11px] text-amber-700 dark:text-amber-400">
                      <Checkbox
                        checked={createDebtInvoices}
                        onCheckedChange={(v) => setCreateDebtInvoices(Boolean(v))}
                      />
                      <span>
                        Create unpaid opening-balance invoice for {customersWithDebtCount} debtor{customersWithDebtCount === 1 ? '' : 's'}
                      </span>
                    </label>
                  )}
                  {activeTab === 'sale' && (
                    <span className="text-[11px] text-muted-foreground">
                      Historical sales import without deducting current shelf stock; duplicates are unchecked automatically.
                    </span>
                  )}
                </div>

                {visibleItems.map((item) => {
                  const checked = selectedIds.has(item.id);
                  const isEditing = editingId === item.id;

                  if (item.kind === 'product') {
                    const p = item.payload as ShadowProductPayload;
                    const existing =
                      (p.sku ? existingProductByKey.bySku.get(p.sku.trim().toLowerCase()) : undefined) ||
                      existingProductByKey.byName.get(normalizeName(p.name));

                    return (
                      <div
                        key={item.id}
                        onClick={() => !isEditing && toggleOne(item.id)}
                        className={cn(
                          'rounded-lg border p-3 transition-colors',
                          !isEditing && 'cursor-pointer',
                          checked
                            ? 'border-primary/40 bg-primary/[0.03]'
                            : 'bg-card hover:bg-muted/40',
                        )}
                      >
                        <div className="flex items-start gap-3">
                          <Checkbox
                            checked={checked}
                            onCheckedChange={() => toggleOne(item.id)}
                            onClick={(e) => e.stopPropagation()}
                            className="mt-0.5"
                          />
                          <div className="min-w-0 flex-1 space-y-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="text-sm font-medium truncate">{p.name}</span>
                              <Badge
                                variant="outline"
                                className={cn(
                                  'text-[10px] px-1.5 py-0',
                                  existing
                                    ? 'border-blue-500/30 bg-blue-500/10 text-blue-700 dark:text-blue-400'
                                    : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400',
                                )}
                              >
                                {existing ? 'Matches existing' : 'New'}
                              </Badge>
                              {item.sightings > 1 && (
                                <span className="text-[10px] text-muted-foreground">
                                  Seen {item.sightings}×
                                </span>
                              )}
                            </div>
                            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                              <span>
                                Price: <strong className="text-foreground">{formatMoney(p.price, currencySymbol)}</strong>
                              </span>
                              {typeof p.costPrice === 'number' && p.costPrice > 0 && (
                                <span>
                                  Cost: <strong className="text-foreground">{formatMoney(p.costPrice, currencySymbol)}</strong>
                                </span>
                              )}
                              {typeof p.stock === 'number' && (
                                <span>
                                  Stock: <strong className="text-foreground">{p.stock.toLocaleString()}</strong>
                                </span>
                              )}
                              {p.sku && <span className="font-mono text-[11px]">SKU: {p.sku}</span>}
                              {p.baseUnit && <span className="text-[11px]">Unit: {p.baseUnit}</span>}
                              {p.expiryDate && (
                                <span className="rounded bg-amber-500/10 px-1.5 py-0.5 font-mono text-[10.5px] text-amber-700 dark:text-amber-400">
                                  EXP: {p.expiryDate}
                                </span>
                              )}
                              {p.batchNumber && (
                                <span className="font-mono text-[10.5px]">BN: {p.batchNumber}</span>
                              )}
                              {p.category && (
                                <span className="rounded bg-muted px-1.5 py-0.5 text-[11px] text-foreground">
                                  {p.category}
                                </span>
                              )}
                            </div>
                          </div>
                          <div className="flex items-center gap-1 shrink-0" onClick={(e) => e.stopPropagation()}>
                            <span className="text-[10px] text-muted-foreground me-1">
                              {formatSeenAgo(item.lastSeenAt, now)}
                            </span>
                            <Button
                              type="button"
                              size="icon"
                              variant="ghost"
                              className="h-6 w-6 text-muted-foreground hover:text-foreground"
                              title="Edit product before importing"
                              onClick={() => (isEditing ? setEditingId(null) : beginEdit(item))}
                            >
                              {isEditing ? <X className="h-3.5 w-3.5" /> : <Pencil className="h-3.5 w-3.5" />}
                            </Button>
                          </div>
                        </div>

                        {isEditing && (
                          <div
                            className="mt-3 grid grid-cols-2 gap-2 border-t pt-3 sm:grid-cols-3"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <div className="col-span-2 sm:col-span-3">
                              <label className="text-[10px] font-medium text-muted-foreground">Product Name</label>
                              <Input
                                value={editDraft.name ?? ''}
                                onChange={(e) => setEditDraft((d) => ({ ...d, name: e.target.value }))}
                                className="h-7 text-xs mt-0.5"
                              />
                            </div>
                            <div>
                              <label className="text-[10px] font-medium text-muted-foreground">Selling Price</label>
                              <Input
                                value={editDraft.price ?? ''}
                                onChange={(e) => setEditDraft((d) => ({ ...d, price: e.target.value }))}
                                className="h-7 text-xs mt-0.5"
                                placeholder="0"
                              />
                            </div>
                            <div>
                              <label className="text-[10px] font-medium text-muted-foreground">Cost Price</label>
                              <Input
                                value={editDraft.costPrice ?? ''}
                                onChange={(e) => setEditDraft((d) => ({ ...d, costPrice: e.target.value }))}
                                className="h-7 text-xs mt-0.5"
                                placeholder="0"
                              />
                            </div>
                            <div>
                              <label className="text-[10px] font-medium text-muted-foreground">Stock</label>
                              <Input
                                value={editDraft.stock ?? ''}
                                onChange={(e) => setEditDraft((d) => ({ ...d, stock: e.target.value }))}
                                className="h-7 text-xs mt-0.5"
                                placeholder="0"
                              />
                            </div>
                            <div>
                              <label className="text-[10px] font-medium text-muted-foreground">SKU / Barcode</label>
                              <Input
                                value={editDraft.sku ?? ''}
                                onChange={(e) => setEditDraft((d) => ({ ...d, sku: e.target.value }))}
                                className="h-7 text-xs mt-0.5"
                              />
                            </div>
                            <div>
                              <label className="text-[10px] font-medium text-muted-foreground">Category</label>
                              <Input
                                value={editDraft.category ?? ''}
                                onChange={(e) => setEditDraft((d) => ({ ...d, category: e.target.value }))}
                                className="h-7 text-xs mt-0.5"
                              />
                            </div>
                            <div className="flex items-end justify-end gap-1.5">
                              <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => setEditingId(null)}>
                                Cancel
                              </Button>
                              <Button size="sm" className="h-7 text-xs" onClick={() => void saveEdit(item)}>
                                <Check className="me-1 h-3 w-3" /> Save
                              </Button>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  }

                  if (item.kind === 'customer') {
                    const c = item.payload as ShadowCustomerPayload;
                    const cleanPhone = c.phone ? c.phone.replace(/[^\d+]/g, '') : '';
                    const existing =
                      (cleanPhone ? existingCustomerByKey.byPhone.get(cleanPhone) : undefined) ||
                      (c.email ? existingCustomerByKey.byEmail.get(c.email.trim().toLowerCase()) : undefined) ||
                      existingCustomerByKey.byName.get(normalizeName(c.name));

                    return (
                      <div
                        key={item.id}
                        onClick={() => !isEditing && toggleOne(item.id)}
                        className={cn(
                          'rounded-lg border p-3 transition-colors',
                          !isEditing && 'cursor-pointer',
                          checked
                            ? 'border-primary/40 bg-primary/[0.03]'
                            : 'bg-card hover:bg-muted/40',
                        )}
                      >
                        <div className="flex items-start gap-3">
                          <Checkbox
                            checked={checked}
                            onCheckedChange={() => toggleOne(item.id)}
                            onClick={(e) => e.stopPropagation()}
                            className="mt-0.5"
                          />
                          <div className="min-w-0 flex-1 space-y-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="text-sm font-medium truncate">{c.name}</span>
                              <Badge
                                variant="outline"
                                className={cn(
                                  'text-[10px] px-1.5 py-0',
                                  existing
                                    ? 'border-blue-500/30 bg-blue-500/10 text-blue-700 dark:text-blue-400'
                                    : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400',
                                )}
                              >
                                {existing ? 'Already in Zeneva' : 'New customer'}
                              </Badge>
                              {typeof c.balanceOwed === 'number' && c.balanceOwed > 0 && (
                                <Badge variant="outline" className="border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-400 text-[10px] px-1.5 py-0">
                                  Owes {formatMoney(c.balanceOwed, currencySymbol)}
                                </Badge>
                              )}
                              {typeof c.creditAdvance === 'number' && c.creditAdvance > 0 && (
                                <Badge variant="outline" className="border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 text-[10px] px-1.5 py-0">
                                  Advance Credit {formatMoney(c.creditAdvance, currencySymbol)} Cr
                                </Badge>
                              )}
                            </div>
                            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                              {c.phone && <span>Phone: <strong className="text-foreground">{c.phone}</strong></span>}
                              {c.email && <span>Email: <strong className="text-foreground">{c.email}</strong></span>}
                              {c.code && <span className="font-mono text-[11px]">Code: {c.code}</span>}
                              {c.notes && <span>{c.notes}</span>}
                            </div>
                          </div>
                          <div className="flex items-center gap-1 shrink-0" onClick={(e) => e.stopPropagation()}>
                            <span className="text-[10px] text-muted-foreground me-1">
                              {formatSeenAgo(item.lastSeenAt, now)}
                            </span>
                            <Button
                              type="button"
                              size="icon"
                              variant="ghost"
                              className="h-6 w-6 text-muted-foreground hover:text-foreground"
                              title="Edit customer before importing"
                              onClick={() => (isEditing ? setEditingId(null) : beginEdit(item))}
                            >
                              {isEditing ? <X className="h-3.5 w-3.5" /> : <Pencil className="h-3.5 w-3.5" />}
                            </Button>
                          </div>
                        </div>

                        {isEditing && (
                          <div
                            className="mt-3 grid grid-cols-2 gap-2 border-t pt-3 sm:grid-cols-3"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <div>
                              <label className="text-[10px] font-medium text-muted-foreground">Name</label>
                              <Input
                                value={editDraft.name ?? ''}
                                onChange={(e) => setEditDraft((d) => ({ ...d, name: e.target.value }))}
                                className="h-7 text-xs mt-0.5"
                              />
                            </div>
                            <div>
                              <label className="text-[10px] font-medium text-muted-foreground">Phone</label>
                              <Input
                                value={editDraft.phone ?? ''}
                                onChange={(e) => setEditDraft((d) => ({ ...d, phone: e.target.value }))}
                                className="h-7 text-xs mt-0.5"
                              />
                            </div>
                            <div>
                              <label className="text-[10px] font-medium text-muted-foreground">Email</label>
                              <Input
                                value={editDraft.email ?? ''}
                                onChange={(e) => setEditDraft((d) => ({ ...d, email: e.target.value }))}
                                className="h-7 text-xs mt-0.5"
                              />
                            </div>
                            <div>
                              <label className="text-[10px] font-medium text-muted-foreground">Balance Owed</label>
                              <Input
                                value={editDraft.balanceOwed ?? ''}
                                onChange={(e) => setEditDraft((d) => ({ ...d, balanceOwed: e.target.value }))}
                                className="h-7 text-xs mt-0.5"
                                placeholder="0"
                              />
                            </div>
                            <div>
                              <label className="text-[10px] font-medium text-muted-foreground">Notes</label>
                              <Input
                                value={editDraft.notes ?? ''}
                                onChange={(e) => setEditDraft((d) => ({ ...d, notes: e.target.value }))}
                                className="h-7 text-xs mt-0.5"
                              />
                            </div>
                            <div className="flex items-end justify-end gap-1.5">
                              <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => setEditingId(null)}>
                                Cancel
                              </Button>
                              <Button size="sm" className="h-7 text-xs" onClick={() => void saveEdit(item)}>
                                <Check className="me-1 h-3 w-3" /> Save
                              </Button>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  }

                  const s = item.payload as ShadowSalePayload;
                  const dupSale = isDuplicateSale(item);
                  return (
                    <div
                      key={item.id}
                      onClick={() => !isEditing && toggleOne(item.id)}
                      className={cn(
                        'rounded-lg border p-3 transition-colors',
                        !isEditing && 'cursor-pointer',
                        checked
                          ? 'border-primary/40 bg-primary/[0.03]'
                          : 'bg-card hover:bg-muted/40',
                      )}
                    >
                      <div className="flex items-start gap-3">
                        <Checkbox
                          checked={checked}
                          onCheckedChange={() => toggleOne(item.id)}
                          onClick={(e) => e.stopPropagation()}
                          className="mt-0.5"
                        />
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-sm font-medium truncate">{item.name}</span>
                            <Badge variant="outline" className="text-[10px] px-1.5 py-0">
                              {s.paymentMethod}
                            </Badge>
                            {dupSale && (
                              <Badge variant="outline" className="border-blue-500/30 bg-blue-500/10 text-blue-700 dark:text-blue-400 text-[10px] px-1.5 py-0">
                                Already in Zeneva
                              </Badge>
                            )}
                            {s.status === 'unpaid' && (
                              <Badge variant="outline" className="border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-400 text-[10px] px-1.5 py-0">
                                Unpaid
                              </Badge>
                            )}
                            {s.dateIso && (
                              <span className="text-[10px] text-muted-foreground">{s.dateIso}</span>
                            )}
                          </div>
                          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                            <span>
                              Total: <strong className="text-foreground">{formatMoney(s.total, currencySymbol)}</strong>
                            </span>
                            {s.customerName && <span>Customer: <strong className="text-foreground">{s.customerName}</strong></span>}
                            {s.items?.length > 0 && (
                              <span className="truncate max-w-md">
                                {s.items.slice(0, 3).map((it) => `${it.name} ×${it.quantity}`).join(', ')}
                                {s.items.length > 3 ? ` +${s.items.length - 3} more` : ''}
                              </span>
                            )}
                          </div>
                        </div>
                        <div className="flex items-center gap-1 shrink-0" onClick={(e) => e.stopPropagation()}>
                          <span className="text-[10px] text-muted-foreground me-1">
                            {formatSeenAgo(item.firstSeenAt, now)}
                          </span>
                          <Button
                            type="button"
                            size="icon"
                            variant="ghost"
                            className="h-6 w-6 text-muted-foreground hover:text-foreground"
                            title="Edit sale before importing"
                            onClick={() => (isEditing ? setEditingId(null) : beginEdit(item))}
                          >
                            {isEditing ? <X className="h-3.5 w-3.5" /> : <Pencil className="h-3.5 w-3.5" />}
                          </Button>
                        </div>
                      </div>

                      {isEditing && (
                        <div
                          className="mt-3 grid grid-cols-2 gap-2 border-t pt-3 sm:grid-cols-3"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <div>
                            <label className="text-[10px] font-medium text-muted-foreground">Receipt / Invoice #</label>
                            <Input
                              value={editDraft.receiptRef ?? ''}
                              onChange={(e) => setEditDraft((d) => ({ ...d, receiptRef: e.target.value }))}
                              className="h-7 text-xs mt-0.5"
                            />
                          </div>
                          <div>
                            <label className="text-[10px] font-medium text-muted-foreground">Date (YYYY-MM-DD)</label>
                            <Input
                              value={editDraft.dateIso ?? ''}
                              onChange={(e) => setEditDraft((d) => ({ ...d, dateIso: e.target.value }))}
                              className="h-7 text-xs mt-0.5"
                            />
                          </div>
                          <div>
                            <label className="text-[10px] font-medium text-muted-foreground">Total</label>
                            <Input
                              value={editDraft.total ?? ''}
                              onChange={(e) => setEditDraft((d) => ({ ...d, total: e.target.value }))}
                              className="h-7 text-xs mt-0.5"
                            />
                          </div>
                          <div>
                            <label className="text-[10px] font-medium text-muted-foreground">Customer</label>
                            <Input
                              value={editDraft.customerName ?? ''}
                              onChange={(e) => setEditDraft((d) => ({ ...d, customerName: e.target.value }))}
                              className="h-7 text-xs mt-0.5"
                            />
                          </div>
                          <div>
                            <label className="text-[10px] font-medium text-muted-foreground">Payment Method</label>
                            <Input
                              value={editDraft.paymentMethod ?? ''}
                              onChange={(e) => setEditDraft((d) => ({ ...d, paymentMethod: e.target.value }))}
                              className="h-7 text-xs mt-0.5"
                              placeholder="Cash / Card / Bank Transfer / Invoice"
                            />
                          </div>
                          <div className="flex items-end justify-end gap-1.5">
                            <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => setEditingId(null)}>
                              Cancel
                            </Button>
                            <Button size="sm" className="h-7 text-xs" onClick={() => void saveEdit(item)}>
                              <Check className="me-1 h-3 w-3" /> Save
                            </Button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </>
            )}
          </div>

          {/* Footer */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3 shrink-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <Button
                size="sm"
                variant="outline"
                disabled={visibleSelectedCount === 0 || importing || undoing}
                onClick={() => void handleIgnoreSelected()}
              >
                <EyeOff className="me-1.5 h-3.5 w-3.5" />
                Ignore ({visibleSelectedCount})
              </Button>
              {lastBatch && (
                <Button
                  size="sm"
                  variant="outline"
                  className="border-amber-500/40 text-amber-700 hover:bg-amber-500/10 dark:text-amber-400"
                  disabled={importing || undoing || isReadOnly}
                  onClick={() => void handleUndoLastImport()}
                >
                  {undoing ? (
                    <Loader2 className="me-1.5 h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Undo2 className="me-1.5 h-3.5 w-3.5" />
                  )}
                  Undo last import ({lastBatch.candidateIds.length})
                </Button>
              )}
              {candidates.length > 0 && (
                <Button
                  size="sm"
                  variant="ghost"
                  className="text-muted-foreground hover:text-destructive"
                  disabled={importing || undoing}
                  onClick={() => void handleClearAll()}
                >
                  <Trash2 className="me-1.5 h-3.5 w-3.5" />
                  Clear all
                </Button>
              )}
            </div>

            <div className="flex items-center gap-2">
              <Button size="sm" variant="outline" onClick={() => closeShadowInbox()} disabled={importing || undoing}>
                Close
              </Button>
              <Button
                size="sm"
                disabled={totalSelectedCount === 0 || importing || undoing || isReadOnly || !planLimitCheck.ok}
                onClick={() => void handleImportSelected()}
              >
                {importing ? (
                  <>
                    <Loader2 className="me-1.5 h-3.5 w-3.5 animate-spin" />
                    {importProgress
                      ? `Importing ${importProgress.done}/${importProgress.total}…`
                      : 'Importing…'}
                  </>
                ) : (
                  <>
                    <Sparkles className="me-1.5 h-3.5 w-3.5" />
                    Import {totalSelectedCount.toLocaleString()} Selected to Zeneva
                  </>
                )}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
