'use client';

import * as React from 'react';
import {
  Sparkles,
  Search,
  MapPin,
  Globe,
  Phone,
  Mail,
  PlusCircle,
  CheckCircle2,
  Loader2,
  ExternalLink,
  AlertCircle,
  Building2,
  Package,
  RefreshCw,
} from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import { apiBase } from '@/lib/platform';
import { idToken } from '@/lib/id-token';
import type { BusinessInstance, Product } from '@/types';

export interface SuggestedSupplier {
  name: string;
  location: string | null;
  specialty: string | null;
  website: string;
  phone: string | null;
  email: string | null;
  whyRelevant: string;
}

interface AiSupplierFinderProps {
  business: BusinessInstance | null | undefined;
  products: Product[] | null | undefined;
  existingSupplierNames: string[];
  isReadOnlyStore?: boolean;
  onSaveSupplier: (supplier: SuggestedSupplier) => Promise<void>;
  compact?: boolean;
  initialFocusProducts?: string[];
}

function normalizeName(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, ' ');
}

function safeExternalUrl(raw: string): string | null {
  try {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    const parsed = new URL(withProto);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

export function AiSupplierFinder({
  business,
  products,
  existingSupplierNames,
  isReadOnlyStore = false,
  onSaveSupplier,
  compact = false,
  initialFocusProducts,
}: AiSupplierFinderProps) {
  const settings = (business?.settings || {}) as Record<string, any>;
  const defaultIndustry = typeof settings.industry === 'string' ? settings.industry : '';
  const defaultCountry = typeof settings.country === 'string' && settings.country.trim() ? settings.country.trim() : 'Nigeria';
  const defaultState = typeof settings.state === 'string' ? settings.state.trim() : '';

  const [industry, setIndustry] = React.useState(defaultIndustry);
  const [locationState, setLocationState] = React.useState(defaultState);
  const [country, setCountry] = React.useState(defaultCountry);
  const [customQuery, setCustomQuery] = React.useState(
    initialFocusProducts && initialFocusProducts.length > 0 ? initialFocusProducts.join(', ') : '',
  );
  const [selectedChips, setSelectedChips] = React.useState<string[]>([]);

  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [results, setResults] = React.useState<SuggestedSupplier[] | null>(null);
  const [querySummary, setQuerySummary] = React.useState<string>('');
  const [wasCached, setWasCached] = React.useState(false);
  const [savingKey, setSavingKey] = React.useState<string | null>(null);
  const [savedNames, setSavedNames] = React.useState<Set<string>>(() => new Set());

  // Sync defaults when business profile loads
  React.useEffect(() => {
    if (!industry && defaultIndustry) setIndustry(defaultIndustry);
    if (!locationState && defaultState) setLocationState(defaultState);
    if (defaultCountry && country === 'Nigeria' && defaultCountry !== 'Nigeria') setCountry(defaultCountry);
  }, [defaultIndustry, defaultState, defaultCountry]); // eslint-disable-line react-hooks/exhaustive-deps

  // Pick up to 6 high-signal quick-pick products (low-stock first, then catalog sample)
  const quickProductChips = React.useMemo(() => {
    const list = Array.isArray(products) ? products : [];
    if (list.length === 0) return [];
    const sorted = [...list]
      .filter((p) => p?.name && p.name.trim().length >= 3)
      .sort((a, b) => (a.stock ?? 0) - (b.stock ?? 0));
    const seen = new Set<string>();
    const picked: { name: string; stock: number }[] = [];
    for (const p of sorted) {
      const clean = p.name.trim();
      const key = clean.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      picked.push({ name: clean, stock: Number(p.stock ?? 0) });
      if (picked.length >= 6) break;
    }
    return picked;
  }, [products]);

  const existingNameSet = React.useMemo(() => {
    const s = new Set<string>();
    for (const n of existingSupplierNames) {
      if (n) s.add(normalizeName(n));
    }
    for (const n of savedNames) {
      s.add(n);
    }
    return s;
  }, [existingSupplierNames, savedNames]);

  const toggleChip = (name: string) => {
    setSelectedChips((prev) =>
      prev.includes(name) ? prev.filter((item) => item !== name) : [...prev, name].slice(0, 5),
    );
  };

  const handleDiscover = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setError(null);

    const typedTerms = customQuery
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const productNames = Array.from(new Set([...selectedChips, ...typedTerms])).slice(0, 8);

    const trimmedIndustry = industry.trim();
    if (productNames.length === 0 && !trimmedIndustry) {
      setError('Pick a product chip, enter what you want to restock, or enter your business industry.');
      return;
    }

    setLoading(true);
    try {
      const token = await idToken();
      if (!token) {
        setError('Please sign in again to run Keenable AI supplier discovery.');
        return;
      }

      const res = await fetch(`${apiBase()}/api/ai/find-suppliers`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          productNames,
          industry: trimmedIndustry || undefined,
          country: country.trim() || 'Nigeria',
          state: locationState.trim() || undefined,
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data?.error || 'Could not search wholesale suppliers right now. Please try again.');
        return;
      }

      const list: SuggestedSupplier[] = Array.isArray(data?.suppliers) ? data.suppliers : [];
      setResults(list);
      setQuerySummary(String(data?.querySummary || ''));
      setWasCached(Boolean(data?.cached));
      if (list.length === 0) {
        setError('No verified wholesale distributors matched that query. Try a broader product category or state.');
      }
    } catch (err: any) {
      setError(err?.message || 'Network error while contacting Keenable AI. Check your internet connection.');
    } finally {
      setLoading(false);
    }
  };

  const handleSave = async (supplier: SuggestedSupplier) => {
    if (isReadOnlyStore) return;
    const key = normalizeName(supplier.name);
    if (existingNameSet.has(key)) return;
    setSavingKey(key);
    try {
      await onSaveSupplier(supplier);
      setSavedNames((prev) => new Set(prev).add(key));
    } finally {
      setSavingKey(null);
    }
  };

  const body = (
    <div className="space-y-4">
      <form onSubmit={handleDiscover} className="space-y-3">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
          <div className="md:col-span-5 space-y-1">
            <Label htmlFor="ai-sup-query" className="text-xs font-medium">
              Products or Stock Category
            </Label>
            <div className="relative">
              <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
              <Input
                id="ai-sup-query"
                value={customQuery}
                onChange={(e) => setCustomQuery(e.target.value)}
                placeholder="e.g. Amoxicillin, baby formula, phone chargers..."
                className="pl-8 h-9 text-xs bg-background"
              />
            </div>
          </div>

          <div className="md:col-span-3 space-y-1">
            <Label htmlFor="ai-sup-industry" className="text-xs font-medium">
              Business Type / Industry
            </Label>
            <Input
              id="ai-sup-industry"
              value={industry}
              onChange={(e) => setIndustry(e.target.value)}
              placeholder="e.g. Pharmacy, Supermarket"
              className="h-9 text-xs bg-background"
            />
          </div>

          <div className="md:col-span-2 space-y-1">
            <Label htmlFor="ai-sup-state" className="text-xs font-medium">
              City / State
            </Label>
            <Input
              id="ai-sup-state"
              value={locationState}
              onChange={(e) => setLocationState(e.target.value)}
              placeholder="e.g. Lagos, Abuja"
              className="h-9 text-xs bg-background"
            />
          </div>

          <div className="md:col-span-2 flex items-end">
            <Button
              type="submit"
              disabled={loading}
              className="w-full h-9 text-xs font-semibold bg-primary text-white hover:bg-primary/90 gap-1.5"
            >
              {loading ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Searching...
                </>
              ) : (
                <>
                  <Sparkles className="h-3.5 w-3.5" />
                  Find Suppliers
                </>
              )}
            </Button>
          </div>
        </div>

        {quickProductChips.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
            <span className="text-[11px] text-muted-foreground flex items-center gap-1 mr-1">
              <Package className="h-3 w-3 text-orange-500" />
              Low-stock / catalog picks:
            </span>
            {quickProductChips.map((chip) => {
              const active = selectedChips.includes(chip.name);
              return (
                <button
                  key={chip.name}
                  type="button"
                  onClick={() => toggleChip(chip.name)}
                  className={cn(
                    'text-[11px] px-2.5 py-1 rounded-full border transition-colors cursor-pointer flex items-center gap-1.5',
                    active
                      ? 'bg-orange-500/15 border-orange-500/50 text-orange-700 dark:text-orange-300 font-medium'
                      : 'bg-background hover:bg-muted border-border text-muted-foreground hover:text-foreground',
                  )}
                >
                  <span className="truncate max-w-[160px]">{chip.name}</span>
                  {chip.stock <= 5 && (
                    <span className="text-[10px] font-mono text-rose-600 dark:text-rose-400">
                      ({chip.stock})
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        )}
      </form>

      {error && (
        <div className="flex items-start gap-2 rounded-lg border border-rose-500/30 bg-rose-500/5 p-3 text-xs text-rose-700 dark:text-rose-300">
          <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {loading && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 pt-1">
          {[0, 1, 2].map((i) => (
            <div key={i} className="rounded-xl border bg-background/70 p-4 space-y-2.5 animate-pulse">
              <div className="h-4 w-2/3 rounded bg-muted" />
              <div className="h-3 w-1/2 rounded bg-muted" />
              <div className="h-10 w-full rounded bg-muted/70" />
              <div className="h-8 w-full rounded bg-muted/60" />
            </div>
          ))}
        </div>
      )}

      {!loading && results && results.length > 0 && (
        <div className="space-y-3 pt-1">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
            <div className="flex items-center gap-2">
              <span>
                Found <strong className="text-foreground">{results.length}</strong> wholesale{' '}
                {results.length === 1 ? 'supplier' : 'suppliers'} for{' '}
                <strong className="text-foreground">{querySummary || industry || 'your business'}</strong>
              </span>
              {wasCached && (
                <Badge variant="secondary" className="text-[10px] h-4 px-1.5 font-normal">
                  Cached
                </Badge>
              )}
            </div>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => handleDiscover()}
              className="h-7 text-xs gap-1 text-muted-foreground hover:text-foreground"
            >
              <RefreshCw className="h-3 w-3" />
              Refresh
            </Button>
          </div>

          <div className={cn('grid grid-cols-1 gap-3', compact ? 'md:grid-cols-2' : 'md:grid-cols-2 lg:grid-cols-3')}>
            {results.map((sup, idx) => {
              const norm = normalizeName(sup.name);
              const alreadySaved = existingNameSet.has(norm);
              const isSaving = savingKey === norm;
              const safeUrl = safeExternalUrl(sup.website);

              return (
                <div
                  key={`${sup.name}-${idx}`}
                  className="flex flex-col justify-between rounded-xl border bg-background p-4 shadow-xs hover:border-orange-400/50 transition-colors space-y-3"
                >
                  <div className="space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h4 className="text-sm font-semibold text-foreground leading-snug line-clamp-2">
                          {sup.name}
                        </h4>
                        {sup.location && (
                          <p className="text-[11px] text-muted-foreground flex items-center gap-1 mt-0.5">
                            <MapPin className="h-3 w-3 shrink-0 text-orange-500" />
                            <span className="truncate">{sup.location}</span>
                          </p>
                        )}
                      </div>
                      {sup.specialty && (
                        <Badge
                          variant="outline"
                          className="text-[10px] shrink-0 max-w-[130px] truncate bg-orange-500/10 text-orange-700 dark:text-orange-300 border-orange-500/20"
                        >
                          {sup.specialty}
                        </Badge>
                      )}
                    </div>

                    {sup.whyRelevant && (
                      <p className="text-xs text-muted-foreground leading-relaxed line-clamp-3">
                        {sup.whyRelevant}
                      </p>
                    )}

                    <div className="space-y-1 text-[11px] text-muted-foreground pt-1">
                      {sup.phone && (
                        <div className="flex items-center gap-1.5">
                          <Phone className="h-3 w-3 shrink-0" />
                          <span className="font-mono text-foreground">{sup.phone}</span>
                        </div>
                      )}
                      {sup.email && (
                        <div className="flex items-center gap-1.5">
                          <Mail className="h-3 w-3 shrink-0" />
                          <span className="truncate text-foreground">{sup.email}</span>
                        </div>
                      )}
                      {safeUrl && (
                        <a
                          href={safeUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-orange-600 dark:text-orange-400 hover:underline truncate max-w-full"
                        >
                          <Globe className="h-3 w-3 shrink-0" />
                          <span className="truncate">{safeUrl.replace(/^https?:\/\/(www\.)?/, '')}</span>
                          <ExternalLink className="h-2.5 w-2.5 shrink-0" />
                        </a>
                      )}
                    </div>
                  </div>

                  <div className="pt-2 border-t flex items-center justify-between gap-2">
                    {alreadySaved ? (
                      <Badge
                        variant="outline"
                        className="w-full justify-center py-1.5 text-xs bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-500/30 gap-1.5"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Saved to Suppliers
                      </Badge>
                    ) : (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={isSaving || isReadOnlyStore}
                        title={isReadOnlyStore ? 'Plan expired (Read-only mode)' : undefined}
                        onClick={() => handleSave(sup)}
                        className="w-full h-8 text-xs font-medium group hover:bg-primary hover:text-white transition-colors"
                      >
                        {isSaving ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" />
                        ) : (
                          <PlusCircle className="h-3.5 w-3.5 mr-1.5 text-orange-500 group-hover:text-white transition-colors" />
                        )}
                        Save to Suppliers
                      </Button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          <p className="text-[11px] text-muted-foreground">
            Powered by Keenable AI live web search. Always verify current wholesale price lists, business registration, and delivery terms directly with the distributor before making payment.
          </p>
        </div>
      )}
    </div>
  );

  if (compact) {
    return body;
  }

  return (
    <Card className="border-2 border-dashed border-orange-500/25 bg-gradient-to-br from-orange-500/[0.04] via-background to-background shadow-xs">
      <CardHeader className="pb-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="h-9 w-9 rounded-xl bg-orange-500/15 text-orange-600 dark:text-orange-400 flex items-center justify-center border border-orange-500/20 shrink-0">
              <Sparkles className="h-4 w-4" />
            </div>
            <div>
              <CardTitle className="text-base font-semibold flex items-center gap-2">
                AI Wholesale Supplier Finder
                <Badge
                  variant="secondary"
                  className="text-[10px] font-medium bg-orange-500/10 text-orange-700 dark:text-orange-300 border border-orange-500/20"
                >
                  Keenable AI
                </Badge>
              </CardTitle>
              <CardDescription className="text-xs">
                Discover real wholesale distributors for your industry or low-stock products and save them in one click.
              </CardDescription>
            </div>
          </div>
          {business?.name && (
            <Badge variant="outline" className="text-[11px] w-fit gap-1 text-muted-foreground">
              <Building2 className="h-3 w-3" />
              {industry || business.name}
            </Badge>
          )}
        </div>
      </CardHeader>
      <CardContent>{body}</CardContent>
    </Card>
  );
}
