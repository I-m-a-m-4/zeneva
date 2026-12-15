'use client';

import * as React from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useToast } from '@/hooks/use-toast';
import { adminAuthFetch } from '@/lib/admin-auth-fetch';
import { AppConfig } from '@/lib/config';
import type { BusinessInstance, UserProfile } from '@/types';
import { formatDuration, toDate, UserPresence } from './user-primitives';
import { planOf, segmentOf, SEGMENT_LABELS, SEGMENT_BADGE_CLASS } from './user-segments';
import { formatDistanceToNow } from 'date-fns';
import {
  Search,
  Sparkles,
  Phone,
  Copy,
  Check,
  Edit3,
  ExternalLink,
  Loader2,
  AlertTriangle,
  Laptop,
  Smartphone,
  Globe,
  Radio,
  Clock,
  ShieldCheck,
  RefreshCw,
  Send,
} from 'lucide-react';

export function getCleanWhatsAppDigits(phone: string): string {
  let clean = phone.replace(/[^\d+]/g, '');
  if (clean.startsWith('+')) {
    clean = clean.substring(1);
  }
  // Nigerian local: 080..., 081..., 070..., 090...
  if (clean.startsWith('0') && clean.length === 11) {
    clean = '234' + clean.substring(1);
  }
  // UAE local: 05...
  if (clean.startsWith('05') && clean.length === 10) {
    clean = '9715' + clean.substring(2);
  }
  // Pakistan local: 03...
  if (clean.startsWith('03') && clean.length === 11) {
    clean = '923' + clean.substring(2);
  }
  // UK local: 07...
  if (clean.startsWith('07') && clean.length === 11) {
    clean = '447' + clean.substring(2);
  }
  return clean;
}

export function buildWhatsAppLink(
  phone: string,
  merchantName?: string,
  businessName?: string,
  usageHours?: number,
  isOutdated?: boolean,
  currentVersion?: string
): string {
  const clean = getCleanWhatsAppDigits(phone);
  const name = merchantName || businessName || 'there';
  const biz = businessName ? ` (${businessName})` : '';

  let message = `Hello ${name}, this is Bello from Zeneva POS! I noticed your store setup on Zeneva${biz} and wanted to check in to see how everything is running for your business!`;

  if (usageHours && usageHours > 30) {
    message = `Hello ${name}, this is Bello, founder of Zeneva POS. I noticed your team has spent over ${usageHours}h on Zeneva${biz}! We just rolled out some great new retail features. Are there any specific improvements or tools your business needs?`;
  } else if (isOutdated && currentVersion) {
    message = `Hello ${name}, this is Bello from Zeneva POS. I noticed ${businessName || 'your store'} is running an older desktop version (v${currentVersion}). We just released a high-speed update (v${AppConfig.version})! Would you like help updating?`;
  }

  return `https://wa.me/${clean}?text=${encodeURIComponent(message)}`;
}

export function getCountryFlag(country?: string): string {
  if (!country) return '🌐';
  const c = country.toLowerCase().trim();
  if (c.includes('emirates') || c.includes('uae') || c.includes('fujairah') || c.includes('dubai') || c.includes('sharjah') || c.includes('abu dhabi')) return '🇦🇪';
  if (c.includes('pakistan') || c.includes('punjab') || c.includes('multan') || c.includes('lahore') || c.includes('karachi')) return '🇵🇰';
  if (c.includes('nigeria') || c.includes('lagos') || c.includes('abuja') || c.includes('kano') || c.includes('ibadan')) return '🇳🇬';
  if (c.includes('kingdom') || c.includes('uk') || c.includes('great britain') || c.includes('london')) return '🇬🇧';
  if (c.includes('united states') || c.includes('usa') || c.includes('us')) return '🇺🇸';
  if (c.includes('canada')) return '🇨🇦';
  if (c.includes('kenya')) return '🇰🇪';
  if (c.includes('ghana')) return '🇬🇭';
  if (c.includes('south africa')) return '🇿🇦';
  if (c.includes('india')) return '🇮🇳';
  return '📍';
}

export const WhatsAppIcon = ({ className = 'h-4 w-4' }: { className?: string }) => (
  <svg
    viewBox="0 0 24 24"
    className={className}
    fill="currentColor"
    aria-hidden="true"
  >
    <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z" />
  </svg>
);

interface CustomerIntelligenceTabProps {
  users: UserProfile[];
  businesses: BusinessInstance[];
  onOpenUser: (id: string) => void;
}

export function CustomerIntelligenceTab({
  users,
  businesses,
  onOpenUser,
}: CustomerIntelligenceTabProps) {
  const { toast } = useToast();
  const [search, setSearch] = React.useState('');
  const [filter, setFilter] = React.useState<'all' | 'has_whatsapp' | 'needs_phone' | 'churn_risk' | 'outdated' | 'power'>('all');
  const [countryFilter, setCountryFilter] = React.useState<string>('all');
  const [lookingUpId, setLookingUpId] = React.useState<string | null>(null);
  const [editingUser, setEditingUser] = React.useState<UserProfile | null>(null);
  const [inputPhone, setInputPhone] = React.useState('');
  const [isSavingPhone, setIsSavingPhone] = React.useState(false);
  const [copiedId, setCopiedId] = React.useState<string | null>(null);

  const bizIndex = React.useMemo(() => {
    const map = new Map<string, BusinessInstance>();
    for (const b of businesses) {
      if (b.id) map.set(b.id, b);
    }
    return map;
  }, [businesses]);

  const registeredUsers = React.useMemo(() => {
    return users.filter(u => Boolean(u.email || u.name || u.phone));
  }, [users]);

  // Telemetry aggregates
  const stats = React.useMemo(() => {
    const total = registeredUsers.length;
    const withPhone = registeredUsers.filter(u => Boolean(u.phone && u.phone.trim() !== ''));
    const missingPhone = registeredUsers.filter(u => !u.phone || u.phone.trim() === '');
    
    // Churn risk: Has >10h usage, but last seen >14 days ago
    const now = Date.now();
    const churnRisk = registeredUsers.filter(u => {
      const usageHours = (u.totalUsageSeconds ?? 0) / 3600;
      const seen = toDate(u.lastSeen)?.getTime() ?? 0;
      const daysSinceSeen = (now - seen) / (1000 * 60 * 60 * 24);
      return usageHours >= 5 && daysSinceSeen >= 14;
    });

    // Outdated version: Desktop or mobile on version < AppConfig.version
    const curV = (AppConfig.version || '').replace(/^v/i, '').trim();
    const outdated = registeredUsers.filter(u => {
      const v = (u.appVersion || '').replace(/^v/i, '').trim();
      return Boolean(v) && v !== 'unknown' && v !== curV;
    });

    // Power users: >20h usage
    const power = registeredUsers.filter(u => (u.totalUsageSeconds ?? 0) >= 20 * 3600);

    // Country distribution
    const countries = new Map<string, number>();
    for (const u of registeredUsers) {
      const biz = u.businessId ? bizIndex.get(u.businessId) : undefined;
      const c = (biz as any)?.settings?.country || u.country || 'Unknown';
      countries.set(c, (countries.get(c) || 0) + 1);
    }

    return {
      total,
      withPhoneCount: withPhone.length,
      reachablePercent: total > 0 ? Math.round((withPhone.length / total) * 100) : 0,
      missingPhoneCount: missingPhone.length,
      churnRiskCount: churnRisk.length,
      outdatedCount: outdated.length,
      powerCount: power.length,
      countries: Array.from(countries.entries()).sort((a, b) => b[1] - a[1]),
    };
  }, [registeredUsers, bizIndex]);

  // Filtered rows
  const filteredUsers = React.useMemo(() => {
    const term = search.trim().toLowerCase();
    const curV = (AppConfig.version || '').replace(/^v/i, '').trim();
    const now = Date.now();

    return registeredUsers.filter(u => {
      const biz = u.businessId ? bizIndex.get(u.businessId) : undefined;
      const bizName = biz?.name || u.businessName || '';
      const country = (biz as any)?.settings?.country || u.country || '';
      const hasPhone = Boolean(u.phone && u.phone.trim() !== '');

      if (filter === 'has_whatsapp' && !hasPhone) return false;
      if (filter === 'needs_phone' && hasPhone) return false;
      if (filter === 'churn_risk') {
        const usageHours = (u.totalUsageSeconds ?? 0) / 3600;
        const seen = toDate(u.lastSeen)?.getTime() ?? 0;
        const daysSinceSeen = (now - seen) / (1000 * 60 * 60 * 24);
        if (usageHours < 5 || daysSinceSeen < 14) return false;
      }
      if (filter === 'outdated') {
        const v = (u.appVersion || '').replace(/^v/i, '').trim();
        if (!v || v === 'unknown' || v === curV) return false;
      }
      if (filter === 'power') {
        if ((u.totalUsageSeconds ?? 0) < 20 * 3600) return false;
      }

      if (countryFilter !== 'all' && country.toLowerCase() !== countryFilter.toLowerCase()) {
        return false;
      }

      if (!term) return true;
      return (
        (u.name || '').toLowerCase().includes(term) ||
        bizName.toLowerCase().includes(term) ||
        (u.email || '').toLowerCase().includes(term) ||
        (u.phone || '').toLowerCase().includes(term) ||
        country.toLowerCase().includes(term)
      );
    });
  }, [registeredUsers, bizIndex, search, filter, countryFilter]);

  const handleCopyPhone = (id: string, phone: string, e: React.MouseEvent) => {
    e.stopPropagation();
    navigator.clipboard.writeText(phone);
    setCopiedId(id);
    toast({ title: 'Phone Copied', description: `${phone} copied to clipboard.` });
    setTimeout(() => setCopiedId(null), 2500);
  };

  const handleNeuralLookup = async (user: UserProfile, e: React.MouseEvent) => {
    e.stopPropagation();
    const biz = user.businessId ? bizIndex.get(user.businessId) : undefined;
    const bizName = biz?.name || user.businessName || user.name;
    const city = (biz as any)?.settings?.city || (biz as any)?.settings?.state || '';
    const country = (biz as any)?.settings?.country || user.country || '';

    if (!bizName) {
      toast({ title: 'Missing Name', description: 'User does not have a business or name to search.', variant: 'destructive' });
      return;
    }

    setLookingUpId(user.id);
    try {
      const res = await adminAuthFetch('/api/admin/seo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'lookup_merchant_phone',
          businessName: bizName,
          city,
          country,
          userId: user.id,
          businessId: user.businessId || undefined,
          autoSave: true,
        }),
      });

      const data = await res.json();
      if (data.success && data.found && data.phone) {
        toast({
          title: '🎯 WhatsApp Found & Saved!',
          description: `Discovered verified number ${data.phone} for ${bizName}.`,
          variant: 'success',
        });
      } else {
        toast({
          title: 'Not Found in Public Directories',
          description: `Could not find a public phone number for "${bizName}". You can manually add one with the Edit button.`,
        });
      }
    } catch (err: any) {
      toast({
        title: 'Lookup Error',
        description: err?.message || 'Failed to execute neural lookup.',
        variant: 'destructive',
      });
    } finally {
      setLookingUpId(null);
    }
  };

  const handleSavePhone = async () => {
    if (!editingUser || !inputPhone.trim()) return;
    setIsSavingPhone(true);
    try {
      const res = await adminAuthFetch('/api/admin/seo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'update_user_phone',
          userId: editingUser.id,
          businessId: editingUser.businessId || undefined,
          phone: inputPhone.trim(),
        }),
      });

      const data = await res.json();
      if (data.success) {
        toast({
          title: 'Phone Saved',
          description: `Updated phone number for ${editingUser.name || 'user'}.`,
          variant: 'success',
        });
        setEditingUser(null);
      } else {
        toast({ title: 'Failed to Save', description: data.error || 'Server error', variant: 'destructive' });
      }
    } catch (e: any) {
      toast({ title: 'Error', description: e.message || 'Network error', variant: 'destructive' });
    } finally {
      setIsSavingPhone(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Top Banner KPI Grid */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-5">
        <Card className="p-4 bg-gradient-to-br from-emerald-500/10 via-emerald-500/5 to-transparent border-emerald-500/30">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-emerald-800 dark:text-emerald-400">WhatsApp Reach</span>
            <span className="p-1 rounded-full bg-emerald-500/20 text-emerald-600 dark:text-emerald-400">
              <WhatsAppIcon className="h-4 w-4" />
            </span>
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <p className="text-2xl font-extrabold text-emerald-950 dark:text-emerald-100">{stats.reachablePercent}%</p>
            <span className="text-xs text-muted-foreground font-medium">({stats.withPhoneCount}/{stats.total})</span>
          </div>
          <p className="mt-1 text-[11px] text-emerald-700/80 dark:text-emerald-400/80">Direct WhatsApp ready</p>
        </Card>

        <Card className="p-4 bg-gradient-to-br from-amber-500/10 via-amber-500/5 to-transparent border-amber-500/30">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-amber-800 dark:text-amber-400">Churn Risk Radar</span>
            <span className="p-1 rounded-full bg-amber-500/20 text-amber-600 dark:text-amber-400">
              <AlertTriangle className="h-4 w-4" />
            </span>
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <p className="text-2xl font-extrabold text-amber-950 dark:text-amber-100">{stats.churnRiskCount}</p>
            <span className="text-xs text-muted-foreground font-medium">merchants</span>
          </div>
          <p className="mt-1 text-[11px] text-amber-700/80 dark:text-amber-400/80">&gt;5h usage · Quiet &gt;14 days</p>
        </Card>

        <Card className="p-4 bg-gradient-to-br from-purple-500/10 via-purple-500/5 to-transparent border-purple-500/30">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-purple-800 dark:text-purple-400">Outdated App Builds</span>
            <span className="p-1 rounded-full bg-purple-500/20 text-purple-600 dark:text-purple-400">
              <Radio className="h-4 w-4" />
            </span>
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <p className="text-2xl font-extrabold text-purple-950 dark:text-purple-100">{stats.outdatedCount}</p>
            <span className="text-xs text-muted-foreground font-medium">stores</span>
          </div>
          <p className="mt-1 text-[11px] text-purple-700/80 dark:text-purple-400/80">Needs v{AppConfig.version} reminder</p>
        </Card>

        <Card className="p-4 bg-gradient-to-br from-blue-500/10 via-blue-500/5 to-transparent border-blue-500/30">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-blue-800 dark:text-blue-400">Power Merchants</span>
            <span className="p-1 rounded-full bg-blue-500/20 text-blue-600 dark:text-blue-400">
              <ShieldCheck className="h-4 w-4" />
            </span>
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <p className="text-2xl font-extrabold text-blue-950 dark:text-blue-100">{stats.powerCount}</p>
            <span className="text-xs text-muted-foreground font-medium">stores</span>
          </div>
          <p className="mt-1 text-[11px] text-blue-700/80 dark:text-blue-400/80">&gt;20 hours logged in POS</p>
        </Card>

        <Card className="p-4 col-span-2 sm:col-span-4 lg:col-span-1 bg-gradient-to-br from-slate-500/10 via-slate-500/5 to-transparent border-slate-300 dark:border-slate-800">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-800 dark:text-slate-300">Missing Phone</span>
            <span className="p-1 rounded-full bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-400">
              <Search className="h-4 w-4" />
            </span>
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <p className="text-2xl font-extrabold text-slate-900 dark:text-slate-100">{stats.missingPhoneCount}</p>
            <span className="text-xs text-muted-foreground font-medium">unresolved</span>
          </div>
          <p className="mt-1 text-[11px] text-slate-600 dark:text-slate-400">Click 🔍 to neural lookup</p>
        </Card>
      </div>

      {/* Filter and Search Bar */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between bg-card p-3 rounded-xl border">
        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            size="sm"
            variant={filter === 'all' ? 'default' : 'outline'}
            onClick={() => setFilter('all')}
            className="h-8 text-xs font-medium"
          >
            All Merchants ({registeredUsers.length})
          </Button>
          <Button
            size="sm"
            variant={filter === 'has_whatsapp' ? 'default' : 'outline'}
            onClick={() => setFilter('has_whatsapp')}
            className={`h-8 text-xs font-medium ${filter === 'has_whatsapp' ? 'bg-emerald-600 hover:bg-emerald-700 text-white' : 'text-emerald-700 dark:text-emerald-400'}`}
          >
            <WhatsAppIcon className="h-3.5 w-3.5 mr-1" />
            Reachable on WhatsApp ({stats.withPhoneCount})
          </Button>
          <Button
            size="sm"
            variant={filter === 'needs_phone' ? 'default' : 'outline'}
            onClick={() => setFilter('needs_phone')}
            className="h-8 text-xs font-medium"
          >
            🔍 Missing Phone ({stats.missingPhoneCount})
          </Button>
          <Button
            size="sm"
            variant={filter === 'churn_risk' ? 'default' : 'outline'}
            onClick={() => setFilter('churn_risk')}
            className={`h-8 text-xs font-medium ${filter === 'churn_risk' ? 'bg-amber-600 hover:bg-amber-700 text-white' : 'text-amber-700 dark:text-amber-400'}`}
          >
            ⚠️ Churn Risk ({stats.churnRiskCount})
          </Button>
          <Button
            size="sm"
            variant={filter === 'outdated' ? 'default' : 'outline'}
            onClick={() => setFilter('outdated')}
            className="h-8 text-xs font-medium"
          >
            🚀 Outdated Build ({stats.outdatedCount})
          </Button>
          <Button
            size="sm"
            variant={filter === 'power' ? 'default' : 'outline'}
            onClick={() => setFilter('power')}
            className="h-8 text-xs font-medium"
          >
            ⚡ Power ({stats.powerCount})
          </Button>
        </div>

        <div className="relative min-w-[220px]">
          <Search className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Search business, owner, phone…"
            className="h-8 pl-8 text-xs"
          />
        </div>
      </div>

      {/* Intelligence Cards / Rows Grid */}
      <div className="grid gap-3">
        {filteredUsers.length === 0 ? (
          <div className="rounded-xl border border-dashed p-12 text-center">
            <Radio className="mx-auto h-10 w-10 text-muted-foreground/50" />
            <h3 className="mt-3 text-base font-semibold">No merchants match this filter</h3>
            <p className="mt-1 text-sm text-muted-foreground">Try selecting "All Merchants" or clearing your search term.</p>
          </div>
        ) : (
          filteredUsers.map(user => {
            const biz = user.businessId ? bizIndex.get(user.businessId) : undefined;
            const bizName = biz?.name || user.businessName || 'Business Name Pending';
            const country = (biz as any)?.settings?.country || user.country || '';
            const city = (biz as any)?.settings?.city || (biz as any)?.settings?.state || '';
            const flag = getCountryFlag(country || city);
            const usageHours = Math.round((user.totalUsageSeconds ?? 0) / 3600);
            const curV = (AppConfig.version || '').replace(/^v/i, '').trim();
            const userV = (user.appVersion || '').replace(/^v/i, '').trim();
            const isOutdated = Boolean(userV) && userV !== 'unknown' && userV !== curV;
            const hasPhone = Boolean(user.phone && user.phone.trim() !== '');
            const cleanPhone = hasPhone ? getCleanWhatsAppDigits(user.phone!) : '';
            const waUrl = hasPhone
              ? buildWhatsAppLink(user.phone!, user.name, bizName, usageHours, isOutdated, userV)
              : '';

            return (
              <div
                key={user.id}
                onClick={() => onOpenUser(user.id)}
                className="group relative flex flex-col md:flex-row items-start md:items-center justify-between gap-4 p-4 rounded-xl border bg-card hover:border-orange-500/50 hover:shadow-md transition-all duration-200 cursor-pointer"
              >
                {/* Left: Merchant & Store Identity */}
                <div className="flex items-start gap-3 min-w-0 flex-1">
                  <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-orange-100 dark:bg-orange-950/40 text-orange-600 dark:text-orange-400 font-bold text-lg border border-orange-200/60 shadow-2xs">
                    {flag}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h4 className="font-semibold text-sm sm:text-base text-slate-900 dark:text-slate-100 truncate">
                        {bizName}
                      </h4>
                      <Badge variant="outline" className="text-[10px] capitalize font-medium">
                        {planOf(user, bizIndex)}
                      </Badge>
                      {usageHours >= 20 && (
                        <span className="inline-flex items-center gap-1 rounded bg-amber-500/10 text-amber-700 dark:text-amber-400 px-1.5 py-0.5 text-[10px] font-semibold border border-amber-500/20">
                          ⚡ {usageHours}h Logged
                        </span>
                      )}
                      {isOutdated && (
                        <span className="inline-flex items-center gap-1 rounded bg-rose-500/10 text-rose-700 dark:text-rose-400 px-1.5 py-0.5 text-[10px] font-semibold border border-rose-500/20">
                          ⚠️ v{userV} (Update to v{curV})
                        </span>
                      )}
                    </div>

                    <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                      <span className="font-medium text-slate-700 dark:text-slate-300">
                        {user.name || 'Owner Name Pending'}
                      </span>
                      <span>·</span>
                      <span className="truncate">{user.email || 'No email'}</span>
                      {city && (
                        <>
                          <span>·</span>
                          <span>{city}, {country}</span>
                        </>
                      )}
                    </div>

                    <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
                      <span className="flex items-center gap-1 font-mono">
                        <Clock className="h-3 w-3 text-slate-400" />
                        Total: {formatDuration(user.totalUsageSeconds ?? 0)}
                      </span>
                      <span>·</span>
                      <UserPresence lastSeen={user.lastSeen} />
                      {user.deviceType && (
                        <>
                          <span>·</span>
                          <span className="inline-flex items-center gap-1">
                            {user.deviceType.toLowerCase().includes('desktop') ? <Laptop className="h-3 w-3" /> : <Smartphone className="h-3 w-3" />}
                            {user.deviceType}
                          </span>
                        </>
                      )}
                    </div>
                  </div>
                </div>

                {/* Right: Direct WhatsApp Actions & Phone Status */}
                <div
                  className="flex flex-wrap sm:flex-nowrap items-center gap-2 shrink-0 w-full md:w-auto pt-2 md:pt-0 border-t md:border-t-0"
                  onClick={e => e.stopPropagation()}
                >
                  {hasPhone ? (
                    <div className="flex items-center gap-1.5 w-full sm:w-auto">
                      <a
                        href={waUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center justify-center gap-2 px-3.5 py-2 rounded-lg bg-[#25D366] hover:bg-[#1EBE5D] text-white text-xs font-bold shadow-xs hover:shadow-md transition-all active:scale-95 flex-1 sm:flex-initial"
                        title={`Open WhatsApp chat with ${user.phone}`}
                      >
                        <WhatsAppIcon className="h-4 w-4" />
                        <span>Chat on WhatsApp</span>
                      </a>

                      <Button
                        size="sm"
                        variant="outline"
                        className="h-8 px-2 text-xs gap-1 text-muted-foreground hover:text-foreground"
                        onClick={(e) => handleCopyPhone(user.id, user.phone!, e)}
                        title="Copy phone number"
                      >
                        {copiedId === user.id ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                        <span className="hidden sm:inline font-mono">{user.phone}</span>
                      </Button>

                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-8 w-8 p-0 text-muted-foreground hover:text-foreground"
                        onClick={() => {
                          setEditingUser(user);
                          setInputPhone(user.phone || '');
                        }}
                        title="Edit phone number"
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  ) : (
                    <div className="flex items-center gap-1.5 w-full sm:w-auto">
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={lookingUpId === user.id}
                        onClick={(e) => handleNeuralLookup(user, e)}
                        className="h-8 gap-1.5 text-xs font-semibold bg-orange-100/80 hover:bg-orange-100 text-orange-700 dark:bg-orange-950/40 dark:text-orange-300 border border-orange-200/60 flex-1 sm:flex-initial"
                      >
                        {lookingUpId === user.id ? (
                          <>
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            <span>Scanning Web…</span>
                          </>
                        ) : (
                          <>
                            <Sparkles className="h-3.5 w-3.5 text-orange-500" />
                            <span>Lookup WhatsApp 🔍</span>
                          </>
                        )}
                      </Button>

                      <Button
                        size="sm"
                        variant="outline"
                        className="h-8 text-xs gap-1"
                        onClick={() => {
                          setEditingUser(user);
                          setInputPhone('');
                        }}
                      >
                        <Phone className="h-3 w-3" />
                        <span>Add Phone</span>
                      </Button>
                    </div>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Edit Phone Dialog */}
      <Dialog open={!!editingUser} onOpenChange={(open) => !open && setEditingUser(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-lg">
              <Phone className="h-5 w-5 text-emerald-600" />
              Verified WhatsApp Phone
            </DialogTitle>
            <DialogDescription>
              Set the direct contact phone for{' '}
              <strong>{editingUser?.name || editingUser?.businessName || 'this merchant'}</strong>.
              Include country code (e.g. +971 55 907 5433 or +92 300 1234567 or +234 801 234 5678).
            </DialogDescription>
          </DialogHeader>

          <div className="py-2">
            <label className="text-xs font-bold text-muted-foreground uppercase tracking-wider">
              Phone Number / WhatsApp
            </label>
            <div className="mt-1.5 relative">
              <Input
                placeholder="+971 55 907 5433"
                value={inputPhone}
                onChange={(e) => setInputPhone(e.target.value)}
                className="font-mono text-sm pl-3 pr-9"
                autoFocus
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleSavePhone();
                  }
                }}
              />
              <WhatsAppIcon className="absolute right-2.5 top-1/2 -translate-y-1/2 h-4 w-4 text-[#25D366]" />
            </div>
            {inputPhone && (
              <p className="mt-2 text-xs text-muted-foreground">
                Target link:{' '}
                <span className="font-mono text-[11px] text-emerald-600 dark:text-emerald-400">
                  https://wa.me/{getCleanWhatsAppDigits(inputPhone)}
                </span>
              </p>
            )}
          </div>

          <DialogFooter className="gap-2 sm:gap-0">
            <Button variant="outline" onClick={() => setEditingUser(null)} disabled={isSavingPhone}>
              Cancel
            </Button>
            <Button
              onClick={handleSavePhone}
              disabled={isSavingPhone || !inputPhone.trim()}
              className="bg-[#25D366] hover:bg-[#1EBE5D] text-white font-semibold gap-1.5"
            >
              {isSavingPhone ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
              Save Verified Phone
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

