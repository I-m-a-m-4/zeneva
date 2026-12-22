'use client';

import * as React from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Bell,
  BellOff,
  Check,
  CheckCircle2,
  ChefHat,
  Clock,
  ClipboardList,
  Edit3,
  Flame,
  LayoutGrid,
  Loader2,
  Plus,
  RotateCcw,
  Search,
  ShoppingCart,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  User,
  Users,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import {
  collection,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  updateDoc,
} from 'firebase/firestore';
import { useFirestore } from '@/firebase';
import { usePOS } from '@/context/pos-context';
import { useBranch } from '@/context/branch-context';
import { useToast } from '@/hooks/use-toast';
import { cn, safeToDate } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import type {
  KitchenOrder,
  KitchenOrderStatus,
  RestaurantConfig,
  RestaurantModifierGroup,
  RestaurantModifierOption,
  RestaurantOrderType,
  RestaurantTable,
} from '@/types';
import {
  createStarterModifierGroups,
  createStarterTables,
  formatElapsedClock,
  formatOrderTypeLabel,
  getElapsedMinutes,
  normalizeRestaurantConfig,
  playKitchenOrderBell,
  readCachedKitchenOrders,
  savePosRestaurantDraft,
  writeCachedKitchenOrders,
} from '@/lib/restaurant';

const STATUS_STYLE: Record<
  KitchenOrderStatus,
  { label: string; badge: string; border: string }
> = {
  queued: {
    label: 'New Ticket',
    badge: 'bg-orange-500/10 text-orange-700 dark:text-orange-300 border-orange-500/25',
    border: 'border-orange-300/70 dark:border-orange-500/40',
  },
  preparing: {
    label: 'Cooking',
    badge: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30',
    border: 'border-amber-400/70 dark:border-amber-500/50',
  },
  ready: {
    label: 'Ready to Serve',
    badge: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30',
    border: 'border-emerald-400/70 dark:border-emerald-500/50',
  },
  served: {
    label: 'Served',
    badge: 'bg-slate-500/10 text-slate-600 dark:text-slate-300 border-slate-300/60',
    border: 'border-border',
  },
  cancelled: {
    label: 'Cancelled',
    badge: 'bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-500/25',
    border: 'border-rose-300/50',
  },
};

export default function KitchenWorkspacePage() {
  const router = useRouter();
  const firestore = useFirestore();
  const { toast } = useToast();
  const {
    business,
    products,
    currencySymbol,
    addToQueue,
    addToCart,
    clearCart,
    currentUserProfile,
  } = usePOS();
  const { activeBranchId } = useBranch();

  const isRestaurantEnabled = business?.settings?.restaurantModeEnabled === true;
  const config = React.useMemo(
    () => normalizeRestaurantConfig(business?.settings?.restaurantConfig),
    [business?.settings?.restaurantConfig],
  );

  const [activeTab, setActiveTab] = React.useState<'kitchen' | 'orders' | 'tables' | 'modifiers'>('kitchen');
  const [kdsSubView, setKdsSubView] = React.useState<'queue' | 'served'>('queue');
  const [ordersFilterStatus, setOrdersFilterStatus] = React.useState<'active' | 'unpaid' | 'ready' | 'served' | 'cancelled'>('active');
  const [ordersFilterType, setOrdersFilterType] = React.useState<'all' | RestaurantOrderType>('all');
  const [ordersSearch, setOrdersSearch] = React.useState('');

  const [orders, setOrders] = React.useState<KitchenOrder[]>([]);
  const [isLoadingOrders, setIsLoadingOrders] = React.useState(true);
  const [nowMs, setNowMs] = React.useState<number>(() => Date.now());
  const [updatingOrderId, setUpdatingOrderId] = React.useState<string | null>(null);
  const seenTicketIdsRef = React.useRef<Set<string>>(new Set());
  const initialSnapshotDoneRef = React.useRef(false);

  // Table Dialog State
  const [tableModalOpen, setTableModalOpen] = React.useState(false);
  const [editingTable, setEditingTable] = React.useState<RestaurantTable | null>(null);
  const [tableName, setTableName] = React.useState('');
  const [tableSection, setTableSection] = React.useState('Main Hall');
  const [tableCapacity, setTableCapacity] = React.useState('4');

  // Modifier Group Dialog State
  const [modModalOpen, setModModalOpen] = React.useState(false);
  const [editingMod, setEditingMod] = React.useState<RestaurantModifierGroup | null>(null);
  const [modName, setModName] = React.useState('');
  const [modRequired, setModRequired] = React.useState(false);
  const [modMultiSelect, setModMultiSelect] = React.useState(true);
  const [modCategories, setModCategories] = React.useState<string[]>([]);
  const [modOptions, setModOptions] = React.useState<RestaurantModifierOption[]>([
    { id: 'opt-1', name: '', priceDelta: 0 },
  ]);

  // Live 1-second timer for KDS ticket elapsed clocks
  React.useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  // Subscribe to real-time kitchen orders under businessInstances/{businessId}/kitchenOrders
  React.useEffect(() => {
    if (!business?.id) return;
    const cached = readCachedKitchenOrders(business.id);
    if (cached.length > 0) {
      setOrders(cached);
      setIsLoadingOrders(false);
    }

    if (!firestore) {
      setIsLoadingOrders(false);
      return;
    }

    initialSnapshotDoneRef.current = false;
    const q = query(
      collection(firestore, 'businessInstances', business.id, 'kitchenOrders'),
      orderBy('createdAt', 'desc'),
      limit(150),
    );

    const unsub = onSnapshot(
      q,
      (snap) => {
        const next: KitchenOrder[] = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as any),
        }));

        // Ring kitchen bell if a brand-new queued ticket arrived after initial mount
        if (initialSnapshotDoneRef.current && config.kdsSoundEnabled) {
          const hasBrandNew = next.some(
            (o) => o.status === 'queued' && !seenTicketIdsRef.current.has(o.id),
          );
          if (hasBrandNew) {
            playKitchenOrderBell();
          }
        }
        for (const o of next) seenTicketIdsRef.current.add(o.id);
        initialSnapshotDoneRef.current = true;

        setOrders(next);
        writeCachedKitchenOrders(business.id, next);
        setIsLoadingOrders(false);
      },
      (err) => {
        console.warn('[Kitchen] Failed to listen to kitchenOrders:', err);
        setIsLoadingOrders(false);
      },
    );

    return () => unsub();
  }, [business?.id, firestore, config.kdsSoundEnabled]);

  // Branch-scoped orders
  const branchOrders = React.useMemo(() => {
    if (!activeBranchId || activeBranchId === 'all' || activeBranchId === business?.id) {
      return orders;
    }
    return orders.filter((o) => !o.branchId || o.branchId === activeBranchId);
  }, [orders, activeBranchId, business?.id]);

  const cookQueueOrders = React.useMemo(
    () =>
      branchOrders
        .filter((o) => o.status === 'queued' || o.status === 'preparing' || o.status === 'ready')
        .sort((a, b) => {
          const tA = safeToDate(a.createdAt)?.getTime() || 0;
          const tB = safeToDate(b.createdAt)?.getTime() || 0;
          return tA - tB; // Oldest ticket first for FIFO kitchen cooking!
        }),
    [branchOrders],
  );

  const recentlyServedOrders = React.useMemo(
    () =>
      branchOrders
        .filter((o) => o.status === 'served')
        .slice(0, 40),
    [branchOrders],
  );

  // Active occupied table map (derived from live open/active dine-in orders)
  const occupiedTableMap = React.useMemo(() => {
    const map = new Map<string, KitchenOrder>();
    for (const ord of branchOrders) {
      if (
        ord.tableId &&
        ord.status !== 'cancelled' &&
        (ord.status !== 'served' || ord.paymentStatus === 'unpaid')
      ) {
        if (!map.has(ord.tableId)) {
          map.set(ord.tableId, ord);
        }
      }
    }
    return map;
  }, [branchOrders]);

  const persistRestaurantConfig = React.useCallback(
    (nextConfig: RestaurantConfig, successMessage?: string) => {
      if (!business?.id) return;
      addToQueue(
        {
          type: 'update-settings',
          payload: { 'settings.restaurantConfig': nextConfig },
        },
        'Update restaurant configuration',
      );
      if (successMessage) {
        toast({ variant: 'success', title: 'Saved', description: successMessage });
      }
    },
    [business?.id, addToQueue, toast],
  );

  const handleEnableRestaurantMode = () => {
    if (!business?.id) return;
    const starterConfig: RestaurantConfig =
      config.tables.length === 0 && config.modifierGroups.length === 0
        ? {
            tables: createStarterTables(),
            modifierGroups: createStarterModifierGroups(),
            autoSendOnCheckout: true,
            kdsSoundEnabled: true,
          }
        : config;

    addToQueue(
      {
        type: 'update-settings',
        payload: {
          'settings.restaurantModeEnabled': true,
          'settings.restaurantConfig': starterConfig,
        },
      },
      'Enable Restaurant & Kitchen Mode',
    );
    toast({
      variant: 'success',
      title: 'Restaurant & Kitchen Mode Enabled',
      description: 'Kitchen Display, tables, and modifiers are now live across POS.',
    });
  };

  const updateOrderStatus = async (order: KitchenOrder, nextStatus: KitchenOrderStatus) => {
    if (!business?.id || !firestore) return;
    setUpdatingOrderId(order.id);
    const patch: Record<string, any> = {
      status: nextStatus,
      updatedAt: serverTimestamp(),
    };
    if (nextStatus === 'preparing') patch.startedAt = serverTimestamp();
    if (nextStatus === 'ready') patch.readyAt = serverTimestamp();
    if (nextStatus === 'served') patch.servedAt = serverTimestamp();

    // Optimistic UI update
    setOrders((prev) =>
      prev.map((o) => (o.id === order.id ? { ...o, status: nextStatus } : o)),
    );

    try {
      await updateDoc(
        doc(firestore, 'businessInstances', business.id, 'kitchenOrders', order.id),
        patch,
      );
    } catch (err: any) {
      toast({
        variant: 'destructive',
        title: 'Could not update ticket',
        description: err?.message || 'Please check your connection and try again.',
      });
    } finally {
      setUpdatingOrderId(null);
    }
  };

  const toggleDishDone = async (order: KitchenOrder, itemIdx: number) => {
    if (!business?.id || !firestore) return;
    const nextItems = order.items.map((it, i) =>
      i === itemIdx ? { ...it, done: !it.done } : it,
    );
    setOrders((prev) =>
      prev.map((o) => (o.id === order.id ? { ...o, items: nextItems } : o)),
    );
    try {
      await updateDoc(
        doc(firestore, 'businessInstances', business.id, 'kitchenOrders', order.id),
        { items: nextItems, updatedAt: serverTimestamp() },
      );
    } catch {}
  };

  const handleLoadOrderIntoPos = (order: KitchenOrder) => {
    clearCart();
    const productList = Array.isArray(products) ? products : [];
    let loaded = 0;
    for (const item of order.items) {
      const prod = productList.find((p) => p && p.id === item.productId);
      if (prod) {
        const modPriceSum = (item.modifiers || []).reduce((s, m) => s + (m.priceDelta || 0), 0);
        const modSuffix =
          item.modifiers && item.modifiers.length > 0
            ? ` [${item.modifiers.map((m) => m.optionName).join(', ')}]`
            : '';
        const adjustedProduct = {
          ...prod,
          name: `${prod.name}${modSuffix}`,
          price: item.unitPrice || prod.price + modPriceSum,
        };
        for (let q = 0; q < Math.max(1, item.quantity); q++) {
          addToCart(adjustedProduct);
        }
        loaded++;
      }
    }
    savePosRestaurantDraft({
      orderType: order.orderType,
      tableId: order.tableId || null,
      tableName: order.tableName || null,
      serverId: order.serverId || null,
      serverName: order.serverName || null,
      kitchenOrderId: order.id,
      notes: order.notes || '',
    });
    toast({
      variant: 'success',
      title: `Loaded ${order.ticketNumber} into POS`,
      description:
        loaded > 0
          ? 'Review items and proceed to payment to close the tab.'
          : 'Table context attached — add items in POS to complete payment.',
    });
    router.push('/sales/pos/select-products');
  };

  const handleStartOrderForTable = (table: RestaurantTable) => {
    savePosRestaurantDraft({
      orderType: 'dine_in',
      tableId: table.id,
      tableName: table.name,
      serverId: currentUserProfile?.id || null,
      serverName: currentUserProfile?.name || null,
    });
    router.push('/sales/pos/select-products');
  };

  // Table CRUD
  const openAddTable = () => {
    setEditingTable(null);
    setTableName(`Table ${config.tables.length + 1}`);
    setTableSection('Main Hall');
    setTableCapacity('4');
    setTableModalOpen(true);
  };

  const openEditTable = (t: RestaurantTable) => {
    setEditingTable(t);
    setTableName(t.name);
    setTableSection(t.section || 'Main Hall');
    setTableCapacity(String(t.capacity || 4));
    setTableModalOpen(true);
  };

  const handleSaveTable = () => {
    const cleanName = tableName.trim();
    if (!cleanName) {
      toast({ variant: 'destructive', title: 'Table name required' });
      return;
    }
    const cap = Math.max(1, Math.min(50, parseInt(tableCapacity, 10) || 4));
    const nextTables = editingTable
      ? config.tables.map((t) =>
          t.id === editingTable.id
            ? { ...t, name: cleanName, section: tableSection.trim() || 'Main Hall', capacity: cap }
            : t,
        )
      : [
          ...config.tables,
          {
            id: `tbl-${Date.now().toString(36)}`,
            name: cleanName,
            section: tableSection.trim() || 'Main Hall',
            capacity: cap,
            status: 'available' as const,
          },
        ];

    persistRestaurantConfig({ ...config, tables: nextTables }, `${cleanName} saved.`);
    setTableModalOpen(false);
  };

  const handleDeleteTable = (tableId: string) => {
    const nextTables = config.tables.filter((t) => t.id !== tableId);
    persistRestaurantConfig({ ...config, tables: nextTables }, 'Table removed.');
  };

  const handleToggleTableReserved = (table: RestaurantTable) => {
    const nextStatus: RestaurantTable['status'] = table.status === 'reserved' ? 'available' : 'reserved';
    const nextTables: RestaurantTable[] = config.tables.map((t) =>
      t.id === table.id ? { ...t, status: nextStatus } : t,
    );
    persistRestaurantConfig(
      { ...config, tables: nextTables },
      `${table.name} marked ${nextStatus}.`,
    );
  };

  // Modifier Group CRUD
  const openAddModifier = () => {
    setEditingMod(null);
    setModName('');
    setModRequired(false);
    setModMultiSelect(true);
    setModCategories([]);
    setModOptions([
      { id: `opt-${Date.now()}-1`, name: '', priceDelta: 0 },
      { id: `opt-${Date.now()}-2`, name: '', priceDelta: 0 },
    ]);
    setModModalOpen(true);
  };

  const openEditModifier = (group: RestaurantModifierGroup) => {
    setEditingMod(group);
    setModName(group.name);
    setModRequired(Boolean(group.required));
    setModMultiSelect(group.multiSelect !== false);
    setModCategories(group.applicableCategories || []);
    setModOptions(
      group.options.length > 0
        ? group.options.map((o) => ({ ...o }))
        : [{ id: `opt-${Date.now()}`, name: '', priceDelta: 0 }],
    );
    setModModalOpen(true);
  };

  const handleSaveModifier = () => {
    const cleanName = modName.trim();
    const cleanedOptions = modOptions
      .map((o) => ({
        id: o.id || `opt-${Math.random().toString(36).slice(2, 7)}`,
        name: o.name.trim(),
        priceDelta: Math.max(0, Number(o.priceDelta) || 0),
      }))
      .filter((o) => o.name.length > 0);

    if (!cleanName || cleanedOptions.length === 0) {
      toast({
        variant: 'destructive',
        title: 'Incomplete Modifier Group',
        description: 'Enter a group name and at least one option.',
      });
      return;
    }

    const payload: RestaurantModifierGroup = {
      id: editingMod?.id || `mod-${Date.now().toString(36)}`,
      name: cleanName,
      required: modRequired,
      multiSelect: modMultiSelect,
      applicableCategories: modCategories,
      options: cleanedOptions,
    };

    const nextGroups = editingMod
      ? config.modifierGroups.map((g) => (g.id === editingMod.id ? payload : g))
      : [...config.modifierGroups, payload];

    persistRestaurantConfig(
      { ...config, modifierGroups: nextGroups },
      `${cleanName} modifier group saved.`,
    );
    setModModalOpen(false);
  };

  const handleDeleteModifier = (groupId: string) => {
    const nextGroups = config.modifierGroups.filter((g) => g.id !== groupId);
    persistRestaurantConfig({ ...config, modifierGroups: nextGroups }, 'Modifier group removed.');
  };

  const availableCategories = React.useMemo(() => {
    const set = new Set<string>(business?.settings?.productCategories || []);
    (products || []).forEach((p) => {
      if (p?.category) set.add(p.category);
    });
    return Array.from(set).sort();
  }, [business?.settings?.productCategories, products]);

  // Filtered Orders for the Orders tab
  const filteredOrdersTab = React.useMemo(() => {
    const q = ordersSearch.trim().toLowerCase();
    return branchOrders.filter((ord) => {
      if (ordersFilterStatus === 'active') {
        if (ord.status === 'served' && ord.paymentStatus === 'paid') return false;
        if (ord.status === 'cancelled') return false;
      } else if (ordersFilterStatus === 'unpaid') {
        if (ord.paymentStatus !== 'unpaid' || ord.status === 'cancelled') return false;
      } else if (ordersFilterStatus === 'ready') {
        if (ord.status !== 'ready') return false;
      } else if (ordersFilterStatus === 'served') {
        if (ord.status !== 'served') return false;
      } else if (ordersFilterStatus === 'cancelled') {
        if (ord.status !== 'cancelled') return false;
      }

      if (ordersFilterType !== 'all' && ord.orderType !== ordersFilterType) return false;

      if (!q) return true;
      return (
        ord.ticketNumber.toLowerCase().includes(q) ||
        (ord.tableName || '').toLowerCase().includes(q) ||
        (ord.serverName || '').toLowerCase().includes(q) ||
        (ord.customerName || '').toLowerCase().includes(q) ||
        ord.items.some((i) => i.name.toLowerCase().includes(q))
      );
    });
  }, [branchOrders, ordersFilterStatus, ordersFilterType, ordersSearch]);

  // Grouped tables by section
  const tablesBySection = React.useMemo(() => {
    const map = new Map<string, RestaurantTable[]>();
    for (const t of config.tables) {
      const sec = (t.section || 'Main Hall').trim();
      const arr = map.get(sec) || [];
      arr.push(t);
      map.set(sec, arr);
    }
    return Array.from(map.entries());
  }, [config.tables]);

  // KDS KPI counts
  const queuedCount = cookQueueOrders.filter((o) => o.status === 'queued').length;
  const preparingCount = cookQueueOrders.filter((o) => o.status === 'preparing').length;
  const readyCount = cookQueueOrders.filter((o) => o.status === 'ready').length;
  const unpaidTabsCount = branchOrders.filter(
    (o) => o.paymentStatus === 'unpaid' && o.status !== 'cancelled',
  ).length;

  // Opt-In Activation Gate when toggled OFF
  if (!isRestaurantEnabled) {
    return (
      <div className="max-w-3xl mx-auto py-12 px-4">
        <div className="relative p-8 sm:p-10 bg-white dark:bg-card border-2 border-dashed border-slate-200 dark:border-border rounded-2xl overflow-hidden shadow-sm">
          <div className="absolute top-4 right-4 h-3 w-3 border-t-2 border-r-2 border-slate-300 dark:border-slate-600 pointer-events-none" />
          <div className="absolute bottom-4 left-4 h-3 w-3 border-b-2 border-l-2 border-slate-300 dark:border-slate-600 pointer-events-none" />

          <div className="w-14 h-14 bg-orange-100 dark:bg-orange-950/60 text-[#F47125] rounded-2xl flex items-center justify-center mb-6">
            <UtensilsCrossed className="w-7 h-7" />
          </div>

          <h1 className="font-bricolage text-2xl sm:text-3xl font-bold tracking-tight text-foreground">
            Restaurant &amp; Kitchen Mode is Off
          </h1>
          <p className="text-muted-foreground text-sm sm:text-base mt-2 max-w-xl leading-relaxed">
            Turn on Restaurant &amp; Kitchen Mode to run a live Kitchen Display Screen (KDS),
            map dining tables, attach food modifiers &amp; add-ons, and send dine-in orders
            straight from POS to your kitchen team.
          </p>

          <div className="flex flex-wrap items-center gap-3 mt-7">
            <Button onClick={handleEnableRestaurantMode} className="gap-2">
              <Flame className="h-4 w-4" />
              Enable Restaurant &amp; Kitchen Mode
            </Button>
            <Button variant="outline" asChild>
              <Link href="/settings?tab=personalization">Manage in Personalization</Link>
            </Button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6 pb-10">
      {/* Zeneva Header Bar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b pb-5">
        <div className="flex items-start gap-3.5">
          <div className="h-11 w-11 rounded-xl bg-orange-100 dark:bg-orange-950/60 text-[#F47125] flex items-center justify-center shrink-0">
            <ChefHat className="h-6 w-6" />
          </div>
          <div>
            <div className="flex items-center gap-2.5 flex-wrap">
              <h1 className="font-bricolage text-2xl font-bold tracking-tight">
                Kitchen &amp; Floor Operations
              </h1>
              <Badge
                variant="outline"
                className="gap-1.5 border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 text-[11px]"
              >
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" />
                Live Sync
              </Badge>
            </div>
            <p className="text-sm text-muted-foreground mt-0.5">
              Track kitchen prep tickets, dining orders, table floor plan, and menu modifiers.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap shrink-0">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() =>
              persistRestaurantConfig({
                ...config,
                kdsSoundEnabled: !config.kdsSoundEnabled,
              })
            }
            className="gap-1.5 text-xs"
          >
            {config.kdsSoundEnabled ? (
              <>
                <Bell className="h-3.5 w-3.5 text-[#F47125]" />
                Bell On
              </>
            ) : (
              <>
                <BellOff className="h-3.5 w-3.5 text-muted-foreground" />
                Bell Muted
              </>
            )}
          </Button>
          <Button asChild size="sm" className="gap-1.5">
            <Link href="/sales/pos/select-products">
              <ShoppingCart className="h-3.5 w-3.5" />
              New POS Order
            </Link>
          </Button>
        </div>
      </div>

      {/* Live Operations KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="rounded-xl border bg-card p-4 flex items-center justify-between">
          <div>
            <p className="text-xs font-medium text-muted-foreground">Waiting to Cook</p>
            <p className="font-bricolage text-2xl font-bold mt-0.5 tabular-nums">{queuedCount}</p>
          </div>
          <div className="h-10 w-10 rounded-xl bg-orange-500/10 text-[#F47125] flex items-center justify-center">
            <Clock className="h-5 w-5" />
          </div>
        </div>

        <div className="rounded-xl border bg-card p-4 flex items-center justify-between">
          <div>
            <p className="text-xs font-medium text-muted-foreground">Cooking Now</p>
            <p className="font-bricolage text-2xl font-bold mt-0.5 tabular-nums text-amber-600 dark:text-amber-400">
              {preparingCount}
            </p>
          </div>
          <div className="h-10 w-10 rounded-xl bg-amber-500/10 text-amber-600 dark:text-amber-400 flex items-center justify-center">
            <Flame className="h-5 w-5" />
          </div>
        </div>

        <div className="rounded-xl border bg-card p-4 flex items-center justify-between">
          <div>
            <p className="text-xs font-medium text-muted-foreground">Ready for Pickup</p>
            <p className="font-bricolage text-2xl font-bold mt-0.5 tabular-nums text-emerald-600 dark:text-emerald-400">
              {readyCount}
            </p>
          </div>
          <div className="h-10 w-10 rounded-xl bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
            <CheckCircle2 className="h-5 w-5" />
          </div>
        </div>

        <div className="rounded-xl border bg-card p-4 flex items-center justify-between">
          <div>
            <p className="text-xs font-medium text-muted-foreground">Open Unpaid Tabs</p>
            <p className="font-bricolage text-2xl font-bold mt-0.5 tabular-nums">{unpaidTabsCount}</p>
          </div>
          <div className="h-10 w-10 rounded-xl bg-slate-500/10 text-slate-600 dark:text-slate-300 flex items-center justify-center">
            <ClipboardList className="h-5 w-5" />
          </div>
        </div>
      </div>

      {/* 4 Functional Tabs: Kitchen, Orders, Tables Configuration, Modifiers */}
      <Tabs value={activeTab} onValueChange={(v) => setActiveTab(v as any)} className="space-y-5">
        <TabsList className="bg-muted/70 p-1 h-auto flex-wrap justify-start gap-1 border">
          <TabsTrigger value="kitchen" className="gap-2 px-4 py-2 text-xs font-semibold">
            <ChefHat className="h-3.5 w-3.5" />
            <span>Kitchen</span>
            {cookQueueOrders.length > 0 && (
              <span className="rounded-full bg-[#F47125] text-white px-1.5 py-0.2 text-[10px] font-bold tabular-nums">
                {cookQueueOrders.length}
              </span>
            )}
          </TabsTrigger>
          <TabsTrigger value="orders" className="gap-2 px-4 py-2 text-xs font-semibold">
            <ClipboardList className="h-3.5 w-3.5" />
            <span>Orders</span>
            {unpaidTabsCount > 0 && (
              <span className="rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-300 px-1.5 py-0.2 text-[10px] font-bold tabular-nums">
                {unpaidTabsCount}
              </span>
            )}
          </TabsTrigger>
          <TabsTrigger value="tables" className="gap-2 px-4 py-2 text-xs font-semibold">
            <LayoutGrid className="h-3.5 w-3.5" />
            <span>Tables Configuration</span>
            <span className="text-[10px] text-muted-foreground tabular-nums">
              ({config.tables.length})
            </span>
          </TabsTrigger>
          <TabsTrigger value="modifiers" className="gap-2 px-4 py-2 text-xs font-semibold">
            <SlidersHorizontal className="h-3.5 w-3.5" />
            <span>Modifiers</span>
            <span className="text-[10px] text-muted-foreground tabular-nums">
              ({config.modifierGroups.length})
            </span>
          </TabsTrigger>
        </TabsList>

        {/* ═══════════════════ TAB 1: KITCHEN DISPLAY (KDS) ═══════════════════ */}
        <TabsContent value="kitchen" className="space-y-4 mt-0">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div className="inline-flex items-center rounded-xl border bg-muted/40 p-1 gap-1">
              <button
                type="button"
                onClick={() => setKdsSubView('queue')}
                className={cn(
                  'px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer',
                  kdsSubView === 'queue'
                    ? 'bg-slate-900 text-white dark:bg-primary dark:text-primary-foreground shadow-2xs'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                Cook Queue ({cookQueueOrders.length})
              </button>
              <button
                type="button"
                onClick={() => setKdsSubView('served')}
                className={cn(
                  'px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer',
                  kdsSubView === 'served'
                    ? 'bg-slate-900 text-white dark:bg-primary dark:text-primary-foreground shadow-2xs'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                Recently Served ({recentlyServedOrders.length})
              </button>
            </div>

            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <Switch
                id="auto-send-checkout"
                checked={config.autoSendOnCheckout}
                onCheckedChange={(checked) =>
                  persistRestaurantConfig(
                    { ...config, autoSendOnCheckout: checked },
                    checked
                      ? 'Completed POS sales will automatically appear in the Cook Queue.'
                      : 'Only tickets sent via "Send to Kitchen" will appear in the Cook Queue.',
                  )
                }
                className="scale-90"
              />
              <Label htmlFor="auto-send-checkout" className="text-xs cursor-pointer">
                Auto-send paid POS orders to Kitchen
              </Label>
            </div>
          </div>

          {isLoadingOrders ? (
            <div className="flex items-center justify-center py-20 text-muted-foreground gap-2 text-sm">
              <Loader2 className="h-4 w-4 animate-spin text-primary" />
              Loading kitchen queue...
            </div>
          ) : (kdsSubView === 'queue' ? cookQueueOrders : recentlyServedOrders).length === 0 ? (
            <div className="relative p-12 bg-white dark:bg-card border-2 border-dashed border-slate-200 dark:border-border rounded-2xl text-center">
              <div className="absolute top-4 right-4 h-3 w-3 border-t-2 border-r-2 border-slate-300 dark:border-slate-700 pointer-events-none" />
              <div className="absolute bottom-4 left-4 h-3 w-3 border-b-2 border-l-2 border-slate-300 dark:border-slate-700 pointer-events-none" />
              <div className="mx-auto w-14 h-14 rounded-2xl bg-orange-50 dark:bg-orange-950/50 text-[#F47125] flex items-center justify-center mb-4">
                <ChefHat className="h-7 w-7" />
              </div>
              <h3 className="font-bricolage text-lg font-bold">
                {kdsSubView === 'queue'
                  ? 'All caught up — no active tickets in the kitchen'
                  : 'No recently served tickets yet'}
              </h3>
              <p className="text-sm text-muted-foreground mt-1 max-w-md mx-auto">
                {kdsSubView === 'queue'
                  ? 'When waiters send dine-in, takeaway, or delivery orders from POS, prep tickets appear here instantly with live timers.'
                  : 'Completed orders marked as Served will be logged here for quick review or recall.'}
              </p>
              {kdsSubView === 'queue' && (
                <Button asChild size="sm" className="mt-5 gap-1.5">
                  <Link href="/sales/pos/select-products">
                    <Plus className="h-3.5 w-3.5" />
                    Ring Up an Order in POS
                  </Link>
                </Button>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4 items-start">
              {(kdsSubView === 'queue' ? cookQueueOrders : recentlyServedOrders).map((order) => {
                const elapsedMin = getElapsedMinutes(order.createdAt, nowMs);
                const urgencyClass =
                  order.status === 'served' || order.status === 'ready'
                    ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                    : elapsedMin >= 20
                      ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300 animate-pulse'
                      : elapsedMin >= 10
                        ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                        : 'bg-slate-100 text-slate-700 dark:bg-zinc-800 dark:text-zinc-200';
                const st = STATUS_STYLE[order.status] || STATUS_STYLE.queued;
                const doneItemsCount = order.items.filter((i) => i.done).length;

                return (
                  <Card
                    key={order.id}
                    className={cn(
                      'overflow-hidden flex flex-col border-2 transition-all shadow-xs',
                      st.border,
                    )}
                  >
                    {/* Ticket Header */}
                    <div className="px-4 py-3 border-b bg-muted/25 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-bricolage font-bold text-base tracking-tight">
                            {order.ticketNumber}
                          </span>
                          <Badge variant="outline" className={cn('text-[10px] font-semibold', st.badge)}>
                            {st.label}
                          </Badge>
                        </div>
                        <div className="flex items-center gap-2 text-xs text-muted-foreground mt-0.5 flex-wrap">
                          <span className="font-semibold text-foreground">
                            {formatOrderTypeLabel(order.orderType)}
                            {order.tableName ? ` · ${order.tableName}` : ''}
                          </span>
                          {order.serverName && (
                            <span className="inline-flex items-center gap-1">
                              <User className="h-3 w-3" />
                              {order.serverName}
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="text-right shrink-0">
                        <span
                          className={cn(
                            'inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-mono font-bold tabular-nums',
                            urgencyClass,
                          )}
                        >
                          <Clock className="h-3 w-3" />
                          {formatElapsedClock(order.createdAt, nowMs)}
                        </span>
                      </div>
                    </div>

                    {/* Interactive Dish Checklist */}
                    <CardContent className="p-4 space-y-2.5 flex-1">
                      <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                        <span>Tap dishes to mark prepped</span>
                        <span className="tabular-nums font-medium">
                          {doneItemsCount}/{order.items.length} done
                        </span>
                      </div>
                      <div className="space-y-2">
                        {order.items.map((item, idx) => (
                          <button
                            key={`${order.id}-item-${idx}`}
                            type="button"
                            onClick={() => toggleDishDone(order, idx)}
                            className={cn(
                              'w-full text-left rounded-xl border p-2.5 transition-all flex items-start gap-2.5 cursor-pointer',
                              item.done
                                ? 'bg-emerald-50/60 dark:bg-emerald-950/25 border-emerald-200 dark:border-emerald-800/60 opacity-75'
                                : 'bg-background hover:border-primary/50',
                            )}
                          >
                            <span
                              className={cn(
                                'mt-0.5 h-5 w-5 rounded-md border flex items-center justify-center shrink-0 transition-colors',
                                item.done
                                  ? 'bg-emerald-600 border-emerald-600 text-white'
                                  : 'border-muted-foreground/35',
                              )}
                            >
                              {item.done && <Check className="h-3.5 w-3.5 stroke-[2.75]" />}
                            </span>

                            <div className="min-w-0 flex-1">
                              <p
                                className={cn(
                                  'text-sm font-semibold leading-snug',
                                  item.done && 'line-through text-muted-foreground',
                                )}
                              >
                                <span className="text-[#F47125] font-bold mr-1.5 tabular-nums">
                                  {item.quantity}×
                                </span>
                                {item.name}
                              </p>
                              {item.modifiers && item.modifiers.length > 0 && (
                                <div className="flex flex-wrap gap-1 mt-1">
                                  {item.modifiers.map((m, mi) => (
                                    <span
                                      key={mi}
                                      className="inline-flex items-center rounded-md bg-orange-50 dark:bg-orange-950/40 text-orange-700 dark:text-orange-300 border border-orange-200/80 dark:border-orange-500/30 px-1.5 py-0.5 text-[10px] font-medium"
                                    >
                                      {m.optionName}
                                    </span>
                                  ))}
                                </div>
                              )}
                              {item.note && (
                                <p className="text-[11px] text-amber-700 dark:text-amber-300 mt-1 italic">
                                  Note: {item.note}
                                </p>
                              )}
                            </div>
                          </button>
                        ))}
                      </div>

                      {order.notes && (
                        <div className="rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200/80 dark:border-amber-700/40 px-3 py-2 text-xs text-amber-900 dark:text-amber-200">
                          <strong>Kitchen Note:</strong> {order.notes}
                        </div>
                      )}
                    </CardContent>

                    {/* Ticket Actions */}
                    <div className="px-4 py-3 border-t bg-muted/20 flex items-center justify-between gap-2">
                      <Badge
                        variant="outline"
                        className={cn(
                          'text-[10px] font-semibold',
                          order.paymentStatus === 'paid'
                            ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/25'
                            : 'bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/25',
                        )}
                      >
                        {order.paymentStatus === 'paid' ? 'Paid' : 'Open Tab'} · {currencySymbol}
                        {(order.total || 0).toLocaleString()}
                      </Badge>

                      <div className="flex items-center gap-1.5">
                        {order.status === 'queued' && (
                          <Button
                            size="sm"
                            variant="default"
                            disabled={updatingOrderId === order.id}
                            onClick={() => updateOrderStatus(order, 'preparing')}
                            className="h-8 text-xs gap-1"
                          >
                            <Flame className="h-3.5 w-3.5" />
                            Start Cooking
                          </Button>
                        )}
                        {order.status === 'preparing' && (
                          <Button
                            size="sm"
                            disabled={updatingOrderId === order.id}
                            onClick={() => updateOrderStatus(order, 'ready')}
                            className="h-8 text-xs gap-1 bg-emerald-600 hover:bg-emerald-700 text-white"
                          >
                            <Check className="h-3.5 w-3.5" />
                            Mark Ready
                          </Button>
                        )}
                        {order.status === 'ready' && (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={updatingOrderId === order.id}
                            onClick={() => updateOrderStatus(order, 'served')}
                            className="h-8 text-xs gap-1 border-emerald-500/40 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/10"
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            Mark Served
                          </Button>
                        )}
                        {order.status === 'served' && (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={updatingOrderId === order.id}
                            onClick={() => updateOrderStatus(order, 'preparing')}
                            className="h-8 text-xs gap-1"
                          >
                            <RotateCcw className="h-3.5 w-3.5" />
                            Recall
                          </Button>
                        )}
                      </div>
                    </div>
                  </Card>
                );
              })}
            </div>
          )}
        </TabsContent>

        {/* ═══════════════════ TAB 2: ORDERS & OPEN TABS ═══════════════════ */}
        <TabsContent value="orders" className="space-y-4 mt-0">
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
            <div className="flex items-center gap-1.5 flex-wrap">
              {(
                [
                  { id: 'active', label: 'Active' },
                  { id: 'unpaid', label: 'Open Tabs (Unpaid)' },
                  { id: 'ready', label: 'Ready' },
                  { id: 'served', label: 'Served' },
                  { id: 'cancelled', label: 'Cancelled' },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setOrdersFilterStatus(f.id)}
                  className={cn(
                    'px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer',
                    ordersFilterStatus === f.id
                      ? 'bg-[#F47125] border-[#F47125] text-white'
                      : 'bg-background border-border text-muted-foreground hover:text-foreground',
                  )}
                >
                  {f.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2">
              <Select
                value={ordersFilterType}
                onValueChange={(v) => setOrdersFilterType(v as any)}
              >
                <SelectTrigger className="h-9 w-[135px] text-xs">
                  <SelectValue placeholder="All Types" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Order Types</SelectItem>
                  <SelectItem value="dine_in">Dine-In</SelectItem>
                  <SelectItem value="takeaway">Takeaway</SelectItem>
                  <SelectItem value="delivery">Delivery</SelectItem>
                </SelectContent>
              </Select>
              <div className="relative w-52">
                <Search className="h-3.5 w-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={ordersSearch}
                  onChange={(e) => setOrdersSearch(e.target.value)}
                  placeholder="Ticket, table, waiter..."
                  className="h-9 pl-8 text-xs"
                />
              </div>
            </div>
          </div>

          {filteredOrdersTab.length === 0 ? (
            <Card className="border-2 border-dashed">
              <CardContent className="py-14 text-center">
                <ClipboardList className="h-10 w-10 mx-auto text-muted-foreground/40 mb-3" />
                <p className="font-semibold text-base">No matching orders found</p>
                <p className="text-xs text-muted-foreground mt-1">
                  Send orders from POS or switch filter tabs above.
                </p>
              </CardContent>
            </Card>
          ) : (
            <div className="space-y-2.5">
              {filteredOrdersTab.map((order) => {
                const st = STATUS_STYLE[order.status] || STATUS_STYLE.queued;
                return (
                  <Card key={order.id} className="overflow-hidden">
                    <CardContent className="p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                      <div className="space-y-1 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-bricolage font-bold text-base">
                            {order.ticketNumber}
                          </span>
                          <Badge variant="outline" className={cn('text-[10px]', st.badge)}>
                            {st.label}
                          </Badge>
                          <Badge variant="secondary" className="text-[10px]">
                            {formatOrderTypeLabel(order.orderType)}
                            {order.tableName ? ` · ${order.tableName}` : ''}
                          </Badge>
                          <Badge
                            variant="outline"
                            className={cn(
                              'text-[10px]',
                              order.paymentStatus === 'paid'
                                ? 'border-emerald-500/30 text-emerald-700 dark:text-emerald-300 bg-emerald-500/10'
                                : 'border-amber-500/30 text-amber-700 dark:text-amber-300 bg-amber-500/10',
                            )}
                          >
                            {order.paymentStatus === 'paid' ? 'Paid' : 'Unpaid Tab'}
                          </Badge>
                        </div>

                        <p className="text-xs text-muted-foreground">
                          {order.items
                            .map((it) => `${it.quantity}× ${it.name}`)
                            .join(', ')}
                        </p>

                        <div className="flex items-center gap-3 text-[11px] text-muted-foreground">
                          {order.serverName && <span>Server: {order.serverName}</span>}
                          <span>{formatElapsedClock(order.createdAt, nowMs)} ago</span>
                        </div>
                      </div>

                      <div className="flex items-center gap-2.5 shrink-0 flex-wrap">
                        <span className="font-bricolage font-bold text-lg tabular-nums mr-2">
                          {currencySymbol}
                          {(order.total || 0).toLocaleString(undefined, {
                            minimumFractionDigits: 2,
                            maximumFractionDigits: 2,
                          })}
                        </span>

                        {order.paymentStatus === 'unpaid' && order.status !== 'cancelled' && (
                          <Button
                            size="sm"
                            onClick={() => handleLoadOrderIntoPos(order)}
                            className="h-8 text-xs gap-1.5"
                          >
                            <ShoppingCart className="h-3.5 w-3.5" />
                            Collect Payment in POS
                          </Button>
                        )}

                        {order.status !== 'served' && order.status !== 'cancelled' && (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => updateOrderStatus(order, 'cancelled')}
                            className="h-8 text-xs text-destructive hover:text-destructive"
                          >
                            Cancel
                          </Button>
                        )}
                      </div>
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          )}
        </TabsContent>

        {/* ═══════════════════ TAB 3: TABLES CONFIGURATION ═══════════════════ */}
        <TabsContent value="tables" className="space-y-5 mt-0">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-bricolage text-lg font-bold">Dining Floor Plan &amp; Tables</h2>
              <p className="text-xs text-muted-foreground">
                Configure tables by section and launch dine-in POS orders directly from any table.
              </p>
            </div>
            <div className="flex items-center gap-2">
              {config.tables.length === 0 && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    persistRestaurantConfig(
                      { ...config, tables: createStarterTables() },
                      'Added 6 starter dining tables.',
                    )
                  }
                  className="gap-1.5 text-xs"
                >
                  <Sparkles className="h-3.5 w-3.5 text-[#F47125]" />
                  Load 6 Starter Tables
                </Button>
              )}
              <Button type="button" size="sm" onClick={openAddTable} className="gap-1.5">
                <Plus className="h-3.5 w-3.5" />
                Add Table
              </Button>
            </div>
          </div>

          {config.tables.length === 0 ? (
            <Card className="border-2 border-dashed">
              <CardContent className="py-14 text-center space-y-3">
                <LayoutGrid className="h-10 w-10 mx-auto text-muted-foreground/40" />
                <div>
                  <p className="font-semibold text-base">No dining tables configured yet</p>
                  <p className="text-xs text-muted-foreground mt-1 max-w-md mx-auto">
                    Add your tables (e.g. Table 1, VIP 1, Patio 2) so waiters can assign dine-in orders and track occupied seats.
                  </p>
                </div>
                <div className="flex items-center justify-center gap-2 pt-1">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      persistRestaurantConfig(
                        { ...config, tables: createStarterTables() },
                        'Added 6 starter tables.',
                      )
                    }
                  >
                    Load Starter Floor Plan
                  </Button>
                  <Button size="sm" onClick={openAddTable}>
                    + Add First Table
                  </Button>
                </div>
              </CardContent>
            </Card>
          ) : (
            <div className="space-y-6">
              {tablesBySection.map(([section, secTables]) => (
                <div key={section} className="space-y-3">
                  <div className="flex items-center gap-2">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                      {section}
                    </h3>
                    <span className="text-[11px] text-muted-foreground">({secTables.length})</span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3.5">
                    {secTables.map((table) => {
                      const activeOrder = occupiedTableMap.get(table.id);
                      const liveStatus = activeOrder
                        ? 'occupied'
                        : table.status === 'reserved'
                          ? 'reserved'
                          : 'available';

                      return (
                        <div
                          key={table.id}
                          className={cn(
                            'group relative rounded-xl border-2 p-4 bg-card transition-all flex flex-col justify-between gap-4',
                            liveStatus === 'occupied'
                              ? 'border-[#F47125]/70 bg-orange-50/30 dark:bg-orange-950/15'
                              : liveStatus === 'reserved'
                                ? 'border-amber-400/70 bg-amber-50/30 dark:bg-amber-950/15'
                                : 'border-dashed border-border hover:border-primary/50',
                          )}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <h4 className="font-bricolage font-bold text-base">{table.name}</h4>
                              <p className="text-xs text-muted-foreground flex items-center gap-1 mt-0.5">
                                <Users className="h-3 w-3" />
                                {table.capacity} seats
                              </p>
                            </div>
                            <Badge
                              variant="outline"
                              className={cn(
                                'text-[10px] font-semibold capitalize',
                                liveStatus === 'occupied'
                                  ? 'bg-[#F47125]/15 text-[#F47125] border-[#F47125]/35'
                                  : liveStatus === 'reserved'
                                    ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/35'
                                    : 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/30',
                              )}
                            >
                              {liveStatus}
                            </Badge>
                          </div>

                          {activeOrder ? (
                            <div className="rounded-lg bg-background/80 border p-2.5 text-xs space-y-1">
                              <div className="flex items-center justify-between font-semibold">
                                <span>{activeOrder.ticketNumber}</span>
                                <span className="tabular-nums text-[#F47125]">
                                  {currencySymbol}
                                  {(activeOrder.total || 0).toLocaleString()}
                                </span>
                              </div>
                              <p className="text-[11px] text-muted-foreground truncate">
                                {activeOrder.items.length} item(s) ·{' '}
                                {STATUS_STYLE[activeOrder.status]?.label}
                              </p>
                            </div>
                          ) : null}

                          <div className="flex items-center justify-between gap-1.5 pt-2 border-t">
                            {activeOrder && activeOrder.paymentStatus === 'unpaid' ? (
                              <Button
                                size="sm"
                                className="h-8 text-xs flex-1"
                                onClick={() => handleLoadOrderIntoPos(activeOrder)}
                              >
                                Checkout Tab
                              </Button>
                            ) : (
                              <Button
                                size="sm"
                                variant={liveStatus === 'available' ? 'default' : 'outline'}
                                className="h-8 text-xs flex-1"
                                onClick={() => handleStartOrderForTable(table)}
                              >
                                Start Order
                              </Button>
                            )}

                            {!activeOrder && (
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() => handleToggleTableReserved(table)}
                                className="h-8 px-2 text-[11px]"
                                title={liveStatus === 'reserved' ? 'Mark Available' : 'Mark Reserved'}
                              >
                                {liveStatus === 'reserved' ? 'Free' : 'Reserve'}
                              </Button>
                            )}
                            <Button
                              size="icon"
                              variant="ghost"
                              className="h-8 w-8"
                              onClick={() => openEditTable(table)}
                              aria-label={`Edit ${table.name}`}
                            >
                              <Edit3 className="h-3.5 w-3.5" />
                            </Button>
                            <Button
                              size="icon"
                              variant="ghost"
                              className="h-8 w-8 text-destructive hover:text-destructive"
                              onClick={() => handleDeleteTable(table.id)}
                              aria-label={`Delete ${table.name}`}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
        </TabsContent>

        {/* ═══════════════════ TAB 4: MODIFIERS ═══════════════════ */}
        <TabsContent value="modifiers" className="space-y-5 mt-0">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-bricolage text-lg font-bold">Menu Modifiers &amp; Add-ons</h2>
              <p className="text-xs text-muted-foreground">
                Create prep preferences (Spice Level, No Onions) and paid add-ons (Extra Protein, Takeaway Pack) usable in POS.
              </p>
            </div>
            <div className="flex items-center gap-2">
              {config.modifierGroups.length === 0 && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    persistRestaurantConfig(
                      { ...config, modifierGroups: createStarterModifierGroups() },
                      'Added 3 starter modifier groups.',
                    )
                  }
                  className="gap-1.5 text-xs"
                >
                  <Sparkles className="h-3.5 w-3.5 text-[#F47125]" />
                  Load Starter Modifiers
                </Button>
              )}
              <Button type="button" size="sm" onClick={openAddModifier} className="gap-1.5">
                <Plus className="h-3.5 w-3.5" />
                Add Modifier Group
              </Button>
            </div>
          </div>

          {config.modifierGroups.length === 0 ? (
            <Card className="border-2 border-dashed">
              <CardContent className="py-14 text-center space-y-3">
                <SlidersHorizontal className="h-10 w-10 mx-auto text-muted-foreground/40" />
                <div>
                  <p className="font-semibold text-base">No modifier groups configured yet</p>
                  <p className="text-xs text-muted-foreground mt-1 max-w-md mx-auto">
                    Modifiers let waiters customize dishes in seconds and print/display clear instructions in the kitchen.
                  </p>
                </div>
                <div className="flex items-center justify-center gap-2 pt-1">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      persistRestaurantConfig(
                        { ...config, modifierGroups: createStarterModifierGroups() },
                        'Added starter modifiers.',
                      )
                    }
                  >
                    Load Starter Modifiers
                  </Button>
                  <Button size="sm" onClick={openAddModifier}>
                    + Create Modifier Group
                  </Button>
                </div>
              </CardContent>
            </Card>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
              {config.modifierGroups.map((group) => (
                <Card key={group.id} className="flex flex-col">
                  <CardHeader className="pb-3">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <CardTitle className="text-base">{group.name}</CardTitle>
                        <CardDescription className="text-xs mt-1 flex items-center gap-1.5 flex-wrap">
                          <Badge variant="secondary" className="text-[10px]">
                            {group.multiSelect !== false ? 'Multi-select' : 'Single choice'}
                          </Badge>
                          {group.required && (
                            <Badge variant="outline" className="text-[10px] border-primary/40 text-primary">
                              Required
                            </Badge>
                          )}
                          <span>
                            {group.applicableCategories && group.applicableCategories.length > 0
                              ? group.applicableCategories.join(', ')
                              : 'All menu items'}
                          </span>
                        </CardDescription>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <Button
                          size="icon"
                          variant="ghost"
                          className="h-7 w-7"
                          onClick={() => openEditModifier(group)}
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          size="icon"
                          variant="ghost"
                          className="h-7 w-7 text-destructive hover:text-destructive"
                          onClick={() => handleDeleteModifier(group.id)}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </div>
                  </CardHeader>
                  <CardContent className="pt-0 space-y-1.5 flex-1">
                    {group.options.map((opt) => (
                      <div
                        key={opt.id}
                        className="flex items-center justify-between rounded-lg border bg-muted/20 px-3 py-2 text-xs"
                      >
                        <span className="font-medium">{opt.name}</span>
                        <span className="font-mono font-semibold text-muted-foreground tabular-nums">
                          {opt.priceDelta > 0
                            ? `+${currencySymbol}${opt.priceDelta.toLocaleString()}`
                            : 'Free'}
                        </span>
                      </div>
                    ))}
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
        </TabsContent>
      </Tabs>

      {/* Add / Edit Table Dialog */}
      <Dialog open={tableModalOpen} onOpenChange={setTableModalOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{editingTable ? 'Edit Table' : 'Add Dining Table'}</DialogTitle>
            <DialogDescription>
              Tables appear in POS when ringing up Dine-In orders.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="space-y-1.5">
              <Label htmlFor="tbl-name">Table Name / Number</Label>
              <Input
                id="tbl-name"
                value={tableName}
                onChange={(e) => setTableName(e.target.value)}
                placeholder="e.g. Table 1, VIP 2, Bar 4"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="tbl-section">Section / Zone</Label>
                <Input
                  id="tbl-section"
                  value={tableSection}
                  onChange={(e) => setTableSection(e.target.value)}
                  placeholder="Main Hall"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="tbl-cap">Seats</Label>
                <Input
                  id="tbl-cap"
                  type="number"
                  min={1}
                  max={50}
                  value={tableCapacity}
                  onChange={(e) => setTableCapacity(e.target.value)}
                />
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setTableModalOpen(false)}>
              Cancel
            </Button>
            <Button onClick={handleSaveTable}>
              {editingTable ? 'Save Changes' : 'Add Table'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Add / Edit Modifier Group Dialog */}
      <Dialog open={modModalOpen} onOpenChange={setModModalOpen}>
        <DialogContent className="sm:max-w-lg max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {editingMod ? 'Edit Modifier Group' : 'Create Modifier Group'}
            </DialogTitle>
            <DialogDescription>
              Define choices waiters can attach to menu items before sending to the kitchen.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-2">
            <div className="space-y-1.5">
              <Label htmlFor="mod-group-name">Group Name</Label>
              <Input
                id="mod-group-name"
                value={modName}
                onChange={(e) => setModName(e.target.value)}
                placeholder="e.g. Spice Level, Protein Add-ons, Sides"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="flex items-center justify-between rounded-lg border p-3">
                <div>
                  <p className="text-xs font-semibold">Multi-Select</p>
                  <p className="text-[11px] text-muted-foreground">Pick multiple options</p>
                </div>
                <Switch checked={modMultiSelect} onCheckedChange={setModMultiSelect} />
              </div>
              <div className="flex items-center justify-between rounded-lg border p-3">
                <div>
                  <p className="text-xs font-semibold">Required</p>
                  <p className="text-[11px] text-muted-foreground">Must choose at least 1</p>
                </div>
                <Switch checked={modRequired} onCheckedChange={setModRequired} />
              </div>
            </div>

            {availableCategories.length > 0 && (
              <div className="space-y-1.5">
                <Label className="text-xs">
                  Apply to Categories (leave empty for all items)
                </Label>
                <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto p-2 rounded-lg border bg-muted/20">
                  {availableCategories.map((cat) => {
                    const active = modCategories.includes(cat);
                    return (
                      <button
                        key={cat}
                        type="button"
                        onClick={() =>
                          setModCategories((prev) =>
                            active ? prev.filter((c) => c !== cat) : [...prev, cat],
                          )
                        }
                        className={cn(
                          'px-2.5 py-1 rounded-full text-[11px] font-medium border cursor-pointer transition-colors',
                          active
                            ? 'bg-primary text-primary-foreground border-primary'
                            : 'bg-background border-border text-muted-foreground hover:text-foreground',
                        )}
                      >
                        {cat}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label className="text-xs">Options &amp; Extra Charge ({currencySymbol})</Label>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-7 text-xs gap-1"
                  onClick={() =>
                    setModOptions((prev) => [
                      ...prev,
                      { id: `opt-${Date.now()}-${prev.length}`, name: '', priceDelta: 0 },
                    ])
                  }
                >
                  <Plus className="h-3 w-3" />
                  Add Option
                </Button>
              </div>
              <div className="space-y-2">
                {modOptions.map((opt, idx) => (
                  <div key={opt.id} className="flex items-center gap-2">
                    <Input
                      value={opt.name}
                      onChange={(e) =>
                        setModOptions((prev) =>
                          prev.map((o, i) => (i === idx ? { ...o, name: e.target.value } : o)),
                        )
                      }
                      placeholder={`Option ${idx + 1} (e.g. Extra Plantain)`}
                      className="h-9 text-xs flex-1"
                    />
                    <Input
                      type="number"
                      min={0}
                      value={opt.priceDelta}
                      onChange={(e) =>
                        setModOptions((prev) =>
                          prev.map((o, i) =>
                            i === idx ? { ...o, priceDelta: Number(e.target.value) || 0 } : o,
                          ),
                        )
                      }
                      placeholder="0"
                      className="h-9 text-xs w-24"
                    />
                    {modOptions.length > 1 && (
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        className="h-9 w-9 text-destructive shrink-0"
                        onClick={() =>
                          setModOptions((prev) => prev.filter((_, i) => i !== idx))
                        }
                      >
                        <X className="h-3.5 w-3.5" />
                      </Button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setModModalOpen(false)}>
              Cancel
            </Button>
            <Button onClick={handleSaveModifier}>
              {editingMod ? 'Save Changes' : 'Create Group'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
