'use client';

import * as React from 'react';
import Link from 'next/link';
import {
  ChefHat,
  Flame,
  Loader2,
  SlidersHorizontal,
  UtensilsCrossed,
} from 'lucide-react';
import { addDoc, collection, doc, serverTimestamp, updateDoc } from 'firebase/firestore';
import { useFirestore } from '@/firebase';
import { usePOS } from '@/context/pos-context';
import { useBranch } from '@/context/branch-context';
import { useToast } from '@/hooks/use-toast';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import type { KitchenOrderItem, RestaurantOrderType } from '@/types';
import {
  generateTicketNumber,
  normalizeRestaurantConfig,
  readPosRestaurantDraft,
  savePosRestaurantDraft,
} from '@/lib/restaurant';

/**
 * Compact Restaurant & Kitchen Dining Controls rendered inside the POS Cart
 * ONLY when `business.settings.restaurantModeEnabled === true`.
 * Lets waiters pick Dine-In / Takeaway / Delivery, assign a Table & Server,
 * attach Modifiers / Kitchen Notes, and fire tickets straight to `/kitchen`.
 */
export function RestaurantPosDiningBar({ disabled }: { disabled?: boolean }) {
  const firestore = useFirestore();
  const { toast } = useToast();
  const {
    business,
    cart,
    total,
    currencySymbol,
    users,
    currentUserProfile,
    clearCart,
    selectedCustomer,
  } = usePOS();
  const { activeBranchId } = useBranch();

  const isEnabled = business?.settings?.restaurantModeEnabled === true;
  const config = React.useMemo(
    () => normalizeRestaurantConfig(business?.settings?.restaurantConfig),
    [business?.settings?.restaurantConfig],
  );

  const [orderType, setOrderType] = React.useState<RestaurantOrderType>('dine_in');
  const [tableId, setTableId] = React.useState<string>('');
  const [serverId, setServerId] = React.useState<string>('');
  const [kitchenNote, setKitchenNote] = React.useState<string>('');
  const [selectedMods, setSelectedMods] = React.useState<
    Record<string, { groupName: string; optionName: string; priceDelta: number }[]>
  >({});
  const [modsOpen, setModsOpen] = React.useState(false);
  const [isSending, setIsSending] = React.useState(false);

  // Hydrate pending table/server context if launched from `/kitchen` floor plan
  React.useEffect(() => {
    if (!isEnabled) return;
    const draft = readPosRestaurantDraft();
    if (draft) {
      setOrderType(draft.orderType || 'dine_in');
      if (draft.tableId) setTableId(draft.tableId);
      if (draft.serverId) setServerId(draft.serverId);
      if (draft.notes) setKitchenNote(draft.notes);
    } else if (currentUserProfile?.id) {
      setServerId(currentUserProfile.id);
    }
  }, [isEnabled, currentUserProfile?.id]);

  // Keep draft synced in sessionStorage so completing checkout on `/sales/pos/review` carries dining context
  React.useEffect(() => {
    if (!isEnabled) return;
    const tableObj = config.tables.find((t) => t.id === tableId) || null;
    const serverObj = (users || []).find((u) => u.id === serverId) || currentUserProfile || null;
    const existingDraft = readPosRestaurantDraft();
    savePosRestaurantDraft({
      orderType,
      tableId: orderType === 'dine_in' ? tableObj?.id || null : null,
      tableName: orderType === 'dine_in' ? tableObj?.name || null : null,
      serverId: serverObj?.id || null,
      serverName: serverObj?.name || null,
      kitchenOrderId: existingDraft?.kitchenOrderId || null,
      notes: kitchenNote,
    });
  }, [isEnabled, orderType, tableId, serverId, kitchenNote, config.tables, users, currentUserProfile]);

  if (!isEnabled) return null;

  const flatModifiers = Object.values(selectedMods).flat();
  const activeModCount = flatModifiers.length;

  const toggleModifierOption = (
    groupId: string,
    groupName: string,
    multiSelect: boolean,
    opt: { name: string; priceDelta: number },
  ) => {
    setSelectedMods((prev) => {
      const current = prev[groupId] || [];
      const exists = current.some((m) => m.optionName === opt.name);
      if (exists) {
        return { ...prev, [groupId]: current.filter((m) => m.optionName !== opt.name) };
      }
      const nextEntry = { groupName, optionName: opt.name, priceDelta: opt.priceDelta };
      return {
        ...prev,
        [groupId]: multiSelect ? [...current, nextEntry] : [nextEntry],
      };
    });
  };

  const handleSendToKitchen = async () => {
    if (!business?.id || !firestore || cart.length === 0) return;
    setIsSending(true);
    try {
      const tableObj = config.tables.find((t) => t.id === tableId) || null;
      const serverObj = (users || []).find((u) => u.id === serverId) || currentUserProfile || null;
      const ticketNumber = generateTicketNumber();

      const items: KitchenOrderItem[] = cart.map((item, idx) => ({
        productId: item.product.id,
        name: item.product.name,
        quantity: item.quantity,
        unit: item.unit || null,
        unitPrice: Number(item.product.price || 0),
        modifiers: idx === 0 && flatModifiers.length > 0 ? flatModifiers : [],
        done: false,
      }));

      await addDoc(
        collection(firestore, 'businessInstances', business.id, 'kitchenOrders'),
        {
          businessId: business.id,
          branchId: activeBranchId && activeBranchId !== 'all' ? activeBranchId : business.id,
          ticketNumber,
          orderType,
          tableId: orderType === 'dine_in' ? tableObj?.id || null : null,
          tableName: orderType === 'dine_in' ? tableObj?.name || null : null,
          serverId: serverObj?.id || null,
          serverName: serverObj?.name || null,
          customerName: selectedCustomer?.name || null,
          notes: kitchenNote.trim() || '',
          items,
          total: Number(total || 0),
          status: 'queued',
          paymentStatus: 'unpaid',
          receiptId: null,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
      );

      toast({
        variant: 'success',
        title: `Sent to Kitchen (${ticketNumber})`,
        description: `${orderType === 'dine_in' && tableObj ? `${tableObj.name} · ` : ''}${cart.reduce((s, i) => s + i.quantity, 0)} item(s) queued in Kitchen Display.`,
      });

      clearCart();
      setKitchenNote('');
      setSelectedMods({});
      savePosRestaurantDraft(null);
    } catch (err: any) {
      toast({
        variant: 'destructive',
        title: 'Could not send to Kitchen',
        description: err?.message || 'Check your connection and try again.',
      });
    } finally {
      setIsSending(false);
    }
  };

  return (
    <div className="mb-3 rounded-xl border border-dashed border-orange-300/80 dark:border-orange-500/35 bg-orange-50/40 dark:bg-orange-950/15 p-2.5 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-[#F47125]">
          <UtensilsCrossed className="h-3.5 w-3.5" />
          Kitchen Ticket
        </span>
        <Link
          href="/kitchen"
          className="text-[10px] font-semibold text-muted-foreground hover:text-primary hover:underline"
        >
          Open KDS →
        </Link>
      </div>

      {/* Order Type Pills */}
      <div className="grid grid-cols-3 gap-1 p-0.5 rounded-lg bg-background/80 border">
        {(
          [
            { id: 'dine_in', label: 'Dine-In' },
            { id: 'takeaway', label: 'Takeaway' },
            { id: 'delivery', label: 'Delivery' },
          ] as const
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setOrderType(t.id)}
            className={cn(
              'py-1 rounded-md text-[11px] font-semibold transition-colors cursor-pointer',
              orderType === t.id
                ? 'bg-[#F47125] text-white'
                : 'text-muted-foreground hover:text-foreground',
            )}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Table + Waiter Pickers */}
      <div className="grid grid-cols-2 gap-1.5">
        {orderType === 'dine_in' && (
          <Select value={tableId || '__none__'} onValueChange={(v) => setTableId(v === '__none__' ? '' : v)}>
            <SelectTrigger className="h-8 text-[11px] bg-background">
              <SelectValue placeholder="Select Table" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="__none__">No Table</SelectItem>
              {config.tables.map((tbl) => (
                <SelectItem key={tbl.id} value={tbl.id}>
                  {tbl.name} ({tbl.capacity}p)
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}

        <Select
          value={serverId || '__none__'}
          onValueChange={(v) => setServerId(v === '__none__' ? '' : v)}
        >
          <SelectTrigger
            className={cn('h-8 text-[11px] bg-background', orderType !== 'dine_in' && 'col-span-2')}
          >
            <SelectValue placeholder="Assign Server" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="__none__">Unassigned</SelectItem>
            {(users || []).map((u) => (
              <SelectItem key={u.id} value={u.id}>
                {u.name || u.email}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {/* Note + Modifiers Trigger */}
      <div className="flex items-center gap-1.5">
        <Input
          value={kitchenNote}
          onChange={(e) => setKitchenNote(e.target.value)}
          placeholder="Prep note (e.g. extra spicy)..."
          className="h-8 text-[11px] bg-background flex-1"
        />
        {config.modifierGroups.length > 0 && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setModsOpen(true)}
            className="h-8 px-2 text-[11px] gap-1 shrink-0 bg-background"
          >
            <SlidersHorizontal className="h-3 w-3 text-[#F47125]" />
            {activeModCount > 0 ? `Mods (${activeModCount})` : 'Mods'}
          </Button>
        )}
      </div>

      {/* Fire to Kitchen CTA */}
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={disabled || cart.length === 0 || isSending}
        onClick={handleSendToKitchen}
        className="w-full h-8 text-xs font-semibold border-[#F47125]/50 text-[#F47125] hover:bg-[#F47125] hover:text-white gap-1.5"
      >
        {isSending ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
        ) : (
          <Flame className="h-3.5 w-3.5" />
        )}
        Send to Kitchen (Open Tab)
      </Button>

      {/* Modifiers Picker Modal */}
      <Dialog open={modsOpen} onOpenChange={setModsOpen}>
        <DialogContent className="sm:max-w-md max-h-[80vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <ChefHat className="h-4 w-4 text-[#F47125]" />
              Order Modifiers &amp; Prep Options
            </DialogTitle>
            <DialogDescription>
              Select customer preferences to include on the kitchen ticket.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-2">
            {config.modifierGroups.map((grp) => {
              const picked = selectedMods[grp.id] || [];
              return (
                <div key={grp.id} className="space-y-2">
                  <p className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                    {grp.name}
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {grp.options.map((opt) => {
                      const active = picked.some((m) => m.optionName === opt.name);
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() =>
                            toggleModifierOption(grp.id, grp.name, grp.multiSelect !== false, opt)
                          }
                          className={cn(
                            'px-3 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer transition-colors',
                            active
                              ? 'bg-[#F47125] border-[#F47125] text-white'
                              : 'bg-background border-border hover:border-primary/50',
                          )}
                        >
                          {opt.name}
                          {opt.priceDelta > 0
                            ? ` (+${currencySymbol}${opt.priceDelta.toLocaleString()})`
                            : ''}
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
          <DialogFooter>
            <Button onClick={() => setModsOpen(false)}>Done</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/**
 * Helper called right when a POS sale completes in `/sales/pos/review`:
 * - If the sale came from an existing Open Tab (`kitchenOrderId`), marks that kitchen ticket as `paid`.
 * - Otherwise, if `restaurantModeEnabled` + `autoSendOnCheckout` are on, auto-creates a `paid` ticket in `/kitchen`.
 */
export async function syncCompletedSaleToKitchen(params: {
  firestore: any;
  business: any;
  branchId?: string | null;
  receiptId: string;
  items: KitchenOrderItem[];
  total: number;
  customerName?: string | null;
  cashierId?: string | null;
  cashierName?: string | null;
}): Promise<void> {
  const { firestore, business, branchId, receiptId, items, total, customerName, cashierId, cashierName } = params;
  if (!firestore || !business?.id || business?.settings?.restaurantModeEnabled !== true) return;

  const config = normalizeRestaurantConfig(business.settings.restaurantConfig);
  const draft = readPosRestaurantDraft();

  try {
    if (draft?.kitchenOrderId) {
      await updateDoc(
        doc(firestore, 'businessInstances', business.id, 'kitchenOrders', draft.kitchenOrderId),
        {
          paymentStatus: 'paid',
          receiptId,
          updatedAt: serverTimestamp(),
        },
      );
      savePosRestaurantDraft(null);
      return;
    }

    if (!config.autoSendOnCheckout || items.length === 0) {
      savePosRestaurantDraft(null);
      return;
    }

    await addDoc(
      collection(firestore, 'businessInstances', business.id, 'kitchenOrders'),
      {
        businessId: business.id,
        branchId: branchId && branchId !== 'all' ? branchId : business.id,
        ticketNumber: generateTicketNumber(),
        orderType: draft?.orderType || 'dine_in',
        tableId: draft?.tableId || null,
        tableName: draft?.tableName || null,
        serverId: draft?.serverId || cashierId || null,
        serverName: draft?.serverName || cashierName || null,
        customerName: customerName || null,
        notes: draft?.notes || '',
        items,
        total,
        status: 'queued',
        paymentStatus: 'paid',
        receiptId,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
    );
    savePosRestaurantDraft(null);
  } catch (err) {
    console.warn('[Kitchen] Failed to sync completed sale to kitchenOrders:', err);
  }
}
