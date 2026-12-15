'use client';

import * as React from 'react';
import {
  CalendarClock,
  Layers,
  Plus,
  Trash2,
  Edit3,
  Check,
  X,
  Info,
} from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { useToast } from '@/hooks/use-toast';
import { usePOS } from '@/context/pos-context';
import type { Product, ProductBatch } from '@/types';
import {
  buildManualBatchesUpdate,
  createBatchId,
  materializeExistingBatches,
  toExpiryIsoDate,
} from '@/lib/batches';
import {
  classifyExpiryBucket,
  daysUntilExpiry,
  formatExpiryCountdown,
  parseExpiryDate,
} from '@/lib/expiry';
import { formatStockBreakdown } from '@/lib/uom';
import { cn } from '@/lib/utils';

interface ProductBatchesCardProps {
  product: Product;
  canManageProduct: boolean;
  isReadOnly: boolean;
}

const BUCKET_BADGE: Record<string, string> = {
  expired: 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30',
  critical_30: 'bg-orange-500/15 text-orange-700 dark:text-orange-300 border-orange-500/30',
  warning_90: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30',
  safe: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30',
  no_date: 'bg-muted text-muted-foreground border-border',
};

export function ProductBatchesCard({
  product,
  canManageProduct,
  isReadOnly,
}: ProductBatchesCardProps) {
  const { addToQueue } = usePOS();
  const { toast } = useToast();

  const activeBatches = React.useMemo(
    () => materializeExistingBatches(product),
    [product],
  );
  const hasExplicitBatches = Array.isArray(product.batches) && product.batches.length > 0;
  const baseUnitLabel = product.baseUnit?.trim() || 'units';

  // Add New Batch inline panel state
  const [isAdding, setIsAdding] = React.useState(false);
  const [addQty, setAddQty] = React.useState('');
  const [addExpiry, setAddExpiry] = React.useState('');
  const [addBatchNumber, setAddBatchNumber] = React.useState('');

  // Inline edit state for an existing batch
  const [editingId, setEditingId] = React.useState<string | null>(null);
  const [editQty, setEditQty] = React.useState('');
  const [editExpiry, setEditExpiry] = React.useState('');
  const [editBatchNumber, setEditBatchNumber] = React.useState('');

  const canEdit = canManageProduct && !isReadOnly;

  const handleAddBatch = () => {
    if (!canEdit) return;
    const rawQty = Number(addQty);
    const qty = Number.isFinite(rawQty) ? Math.round(rawQty * 10000) / 10000 : NaN;
    if (!Number.isFinite(qty) || qty <= 0) {
      toast({
        variant: 'destructive',
        title: 'Enter a valid quantity',
        description: 'New batch quantity must be greater than 0.',
      });
      return;
    }

    const isoExpiry = toExpiryIsoDate(addExpiry);
    const lot = addBatchNumber.trim() || undefined;
    const batchId = createBatchId(lot || isoExpiry);

    addToQueue(
      {
        type: 'adjust-stock',
        payload: {
          productId: product.id,
          productName: product.name,
          delta: qty,
          batchExpiryDate: isoExpiry,
          batchNumber: lot,
          batchId,
        },
      },
      `Added new batch to ${product.name} (+${qty} ${baseUnitLabel}${isoExpiry ? `, exp ${isoExpiry}` : ''}${lot ? `, ${lot}` : ''})`,
    );

    toast({
      variant: 'success',
      title: 'Batch Added (FEFO)',
      description: `Added +${qty} ${baseUnitLabel}${isoExpiry ? ` expiring ${isoExpiry}` : ''}. Earlier stock remains tracked separately.`,
    });

    setAddQty('');
    setAddExpiry('');
    setAddBatchNumber('');
    setIsAdding(false);
  };

  const startEditing = (batch: ProductBatch) => {
    setEditingId(batch.id);
    setEditQty(String(batch.quantity));
    setEditExpiry(batch.expiryDate || '');
    setEditBatchNumber(batch.batchNumber || '');
  };

  const cancelEditing = () => {
    setEditingId(null);
    setEditQty('');
    setEditExpiry('');
    setEditBatchNumber('');
  };

  const commitBatchList = (nextRawBatches: ProductBatch[], actionLabel: string) => {
    const res = buildManualBatchesUpdate(nextRawBatches);
    addToQueue(
      {
        type: 'update-product',
        payload: {
          productId: product.id,
          forceAbsoluteStock: true,
          values: {
            batches: res.nextBatches,
            stock: res.nextStock,
            expiryDate: res.nextExpiryDate,
          },
        },
      },
      actionLabel,
    );
  };

  const handleSaveEdit = (batchId: string) => {
    if (!canEdit) return;
    const rawQty = Number(editQty);
    const parsedQty = Number.isFinite(rawQty) ? Math.round(rawQty * 10000) / 10000 : NaN;
    if (!Number.isFinite(parsedQty) || parsedQty < 0) {
      toast({
        variant: 'destructive',
        title: 'Invalid quantity',
        description: 'Batch quantity must be 0 or greater.',
      });
      return;
    }

    const updated = activeBatches.map((b) =>
      b.id === batchId
        ? {
            ...b,
            quantity: parsedQty,
            expiryDate: toExpiryIsoDate(editExpiry),
            batchNumber: editBatchNumber.trim() || undefined,
          }
        : b,
    );

    commitBatchList(updated, `Updated expiry batch on ${product.name}`);
    toast({
      variant: 'success',
      title: 'Batch Updated',
      description: 'Batch quantities and earliest expiry date have been synced.',
    });
    cancelEditing();
  };

  const handleRemoveBatch = (batch: ProductBatch) => {
    if (!canEdit) return;
    const remaining = activeBatches.filter((b) => b.id !== batch.id);
    commitBatchList(
      remaining,
      `Removed batch (${batch.quantity} ${baseUnitLabel}${batch.expiryDate ? `, exp ${batch.expiryDate}` : ''}) from ${product.name}`,
    );
    toast({
      title: 'Batch Removed',
      description: `Removed ${batch.quantity} ${baseUnitLabel} from shelf stock and refreshed next expiry date.`,
    });
  };

  return (
    <Card className="border-border/70">
      <CardHeader className="pb-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <CardTitle className="text-base font-semibold flex items-center gap-2">
              <Layers className="h-4 w-4 text-primary" />
              <span>Expiry Batches &amp; Lots (FEFO)</span>
              {activeBatches.length > 1 && (
                <Badge variant="secondary" className="text-[11px] font-semibold">
                  {activeBatches.length} batches
                </Badge>
              )}
            </CardTitle>
            <CardDescription className="text-xs mt-0.5">
              Track different expiry dates for the same product. POS sales automatically deduct the soonest-expiring batch first.
            </CardDescription>
          </div>
          {canEdit && !isAdding && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setIsAdding(true)}
              className="shrink-0 h-8 text-xs gap-1.5 border-primary/40 text-primary hover:bg-primary/10"
            >
              <Plus className="h-3.5 w-3.5" />
              Add New Batch
            </Button>
          )}
        </div>
      </CardHeader>

      <CardContent className="space-y-3">
        {/* Inline Add New Batch form */}
        {isAdding && canEdit && (
          <div className="rounded-xl border border-primary/30 bg-primary/[0.03] p-3.5 space-y-3">
            <div className="flex items-center justify-between">
              <p className="text-xs font-semibold text-foreground flex items-center gap-1.5">
                <CalendarClock className="h-3.5 w-3.5 text-primary" />
                Receive New Stock Batch
              </p>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-6 w-6"
                onClick={() => setIsAdding(false)}
              >
                <X className="h-3.5 w-3.5" />
              </Button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div className="space-y-1">
                <Label htmlFor="new-batch-qty" className="text-xs">
                  Quantity ({baseUnitLabel})
                </Label>
                <Input
                  id="new-batch-qty"
                  type="number"
                  step="any"
                  min={0.0001}
                  placeholder="e.g. 50"
                  value={addQty}
                  onChange={(e) => setAddQty(e.target.value)}
                  className="h-9"
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="new-batch-expiry" className="text-xs">
                  Expiry Date
                </Label>
                <Input
                  id="new-batch-expiry"
                  type="date"
                  value={addExpiry}
                  onChange={(e) => setAddExpiry(e.target.value)}
                  className="h-9"
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="new-batch-lot" className="text-xs">
                  Batch / Lot # <span className="text-muted-foreground font-normal">(Optional)</span>
                </Label>
                <Input
                  id="new-batch-lot"
                  placeholder="e.g. LOT-2026-B"
                  value={addBatchNumber}
                  onChange={(e) => setAddBatchNumber(e.target.value)}
                  className="h-9"
                />
              </div>
            </div>
            {activeBatches.length > 0 && !hasExplicitBatches && (
              <p className="text-[11px] text-emerald-700 dark:text-emerald-300 bg-emerald-500/10 border border-emerald-500/20 rounded-lg px-2.5 py-1.5 flex items-start gap-1.5">
                <Info className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                <span>
                  Your current <strong>{activeBatches[0].quantity} {baseUnitLabel}</strong>
                  {activeBatches[0].expiryDate ? ` (expiring ${activeBatches[0].expiryDate})` : ''} will stay tracked as Batch 1 so you know exactly which packs to push out first.
                </span>
              </p>
            )}
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" size="sm" className="h-8 text-xs" onClick={() => setIsAdding(false)}>
                Cancel
              </Button>
              <Button type="button" size="sm" className="h-8 text-xs gap-1" onClick={handleAddBatch}>
                <Check className="h-3.5 w-3.5" />
                Save Batch
              </Button>
            </div>
          </div>
        )}

        {/* Active Batches List */}
        {activeBatches.length === 0 ? (
          <div className="rounded-xl border border-dashed py-6 px-4 text-center text-xs text-muted-foreground">
            No stock currently on hand. Click <strong>Add New Batch</strong> above or use Quick Restock to record stock with an expiry date.
          </div>
        ) : (
          <div className="divide-y rounded-xl border overflow-hidden">
            {activeBatches.map((batch, idx) => {
              const expDate = parseExpiryDate(batch.expiryDate);
              const daysLeft = expDate ? daysUntilExpiry(expDate) : null;
              const bucket = classifyExpiryBucket(daysLeft);
              const breakdown = formatStockBreakdown(batch.quantity, product.baseUnit, product.uomConversions);
              const isEditing = editingId === batch.id;

              if (isEditing) {
                return (
                  <div key={batch.id} className="p-3 bg-muted/30 space-y-2.5">
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <div>
                        <Label className="text-[11px]">Quantity ({baseUnitLabel})</Label>
                        <Input
                          type="number"
                          step="any"
                          min={0}
                          value={editQty}
                          onChange={(e) => setEditQty(e.target.value)}
                          className="h-8 text-xs mt-1"
                        />
                      </div>
                      <div>
                        <Label className="text-[11px]">Expiry Date</Label>
                        <Input
                          type="date"
                          value={editExpiry}
                          onChange={(e) => setEditExpiry(e.target.value)}
                          className="h-8 text-xs mt-1"
                        />
                      </div>
                      <div>
                        <Label className="text-[11px]">Batch / Lot #</Label>
                        <Input
                          value={editBatchNumber}
                          onChange={(e) => setEditBatchNumber(e.target.value)}
                          placeholder="Optional"
                          className="h-8 text-xs mt-1"
                        />
                      </div>
                    </div>
                    <div className="flex justify-end gap-1.5">
                      <Button type="button" variant="ghost" size="sm" className="h-7 text-xs" onClick={cancelEditing}>
                        Cancel
                      </Button>
                      <Button type="button" size="sm" className="h-7 text-xs gap-1" onClick={() => handleSaveEdit(batch.id)}>
                        <Check className="h-3 w-3" />
                        Save
                      </Button>
                    </div>
                  </div>
                );
              }

              return (
                <div
                  key={batch.id}
                  className={cn(
                    'flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-3.5 py-2.5 text-xs',
                    bucket === 'expired' && 'bg-rose-500/[0.04]',
                    bucket === 'critical_30' && 'bg-orange-500/[0.04]',
                  )}
                >
                  <div className="flex flex-wrap items-center gap-2 min-w-0">
                    <Badge variant="outline" className="font-mono text-xs font-bold">
                      {batch.quantity.toLocaleString()} {baseUnitLabel}
                    </Badge>
                    {breakdown && (
                      <span className="text-[11px] text-muted-foreground">({breakdown})</span>
                    )}
                    <span className="font-mono font-semibold text-foreground">
                      {expDate
                        ? expDate.toLocaleDateString(undefined, {
                            year: 'numeric',
                            month: 'short',
                            day: 'numeric',
                          })
                        : 'No Expiry Date'}
                    </span>
                    <Badge variant="outline" className={cn('text-[10px] font-medium', BUCKET_BADGE[bucket])}>
                      {formatExpiryCountdown(daysLeft)}
                    </Badge>
                    {batch.batchNumber && (
                      <span className="font-mono text-[10px] bg-muted px-1.5 py-0.5 rounded text-muted-foreground">
                        {batch.batchNumber}
                      </span>
                    )}
                    {activeBatches.length > 1 && idx === 0 && (
                      <Badge className="text-[10px] bg-primary/15 text-primary hover:bg-primary/15 border border-primary/30 font-semibold">
                        Sold 1st (FEFO)
                      </Badge>
                    )}
                  </div>

                  {canEdit && (
                    <div className="flex items-center gap-1 shrink-0 self-end sm:self-auto">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground"
                        onClick={() => startEditing(batch)}
                      >
                        <Edit3 className="h-3 w-3 me-1" />
                        Edit
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="h-7 w-7 text-muted-foreground hover:text-destructive"
                        title="Remove batch from stock"
                        onClick={() => handleRemoveBatch(batch)}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
