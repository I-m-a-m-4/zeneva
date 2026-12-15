'use client';

import * as React from 'react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useToast } from '@/hooks/use-toast';
import { useFirestore } from '@/firebase';
import {
  Loader2,
  Sparkles,
  Table2,
  Download,
  Wand2,
  RotateCcw,
  Layers,
} from 'lucide-react';
import { usePOS } from '@/context/pos-context';
import { useI18n } from '@/context/i18n-context';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../ui/table';
import { ScrollArea } from '../ui/scroll-area';
import { logAuditEvent } from '@/lib/audit';
import { downloadCsv } from '@/lib/csv';
import { hasUserPermission } from '@/lib/permissions';
import { createBatchId, hasActiveBatches } from '@/lib/batches';
import {
  buildBulkProductUpdates,
  COMMON_INVENTORY_UNITS,
  createInitialBulkRowDraft,
  extractAvailableCategories,
  extractAvailableUnits,
  type BulkEditRowDraft,
} from '@/lib/inventory-filters';
import type { Product } from '@/types';
import AiBulkEdit from './smart-import/ai-bulk-edit';
import { cn } from '@/lib/utils';

interface BulkEditDialogProps {
  productIds: string[];
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
  onSuccess: () => void;
  initialMode?: 'grid' | 'ai';
  initialInstruction?: string;
}

type MassApplyField =
  | 'category'
  | 'baseUnit'
  | 'price_percent'
  | 'price_exact'
  | 'wholesale_exact'
  | 'cost_exact'
  | 'stock_add'
  | 'stock_exact'
  | 'low_stock'
  | 'expiry';

export default function BulkEditDialog({
  productIds,
  isOpen,
  onOpenChange,
  onSuccess,
  initialMode = 'grid',
  initialInstruction = '',
}: BulkEditDialogProps) {
  const {
    products,
    business,
    currentUserProfile,
    currencySymbol,
    triggerRefresh,
    addToQueue,
  } = usePOS();
  const firestore = useFirestore();
  const { toast } = useToast();
  const { t } = useI18n();

  const [isSaving, setIsSaving] = React.useState(false);
  const [editedProducts, setEditedProducts] = React.useState<Record<string, BulkEditRowDraft>>({});
  const [mode, setMode] = React.useState<'grid' | 'ai'>(initialMode);

  // "Apply to all selected" bar state
  const [massField, setMassField] = React.useState<MassApplyField>('category');
  const [massValue, setMassValue] = React.useState('');

  const isWholesaleEnabled = business?.settings?.wholesaleEnabled === true;
  const userRole = currentUserProfile?.role;
  const canViewCostPrice =
    userRole === 'admin' ||
    (userRole as string) === 'owner' ||
    (userRole === 'manager' && business?.settings?.allowManagerCostPriceView !== false) ||
    currentUserProfile?.permissions?.view_cost_price === true;

  const productsToEdit = React.useMemo(() => {
    if (!products) return [];
    const byId = new Map(products.map((p) => [p.id, p]));
    return productIds
      .map((id) => byId.get(id))
      .filter((p): p is Product => !!p);
  }, [products, productIds]);

  const categorySuggestions = React.useMemo(
    () => extractAvailableCategories(products, business?.settings?.productCategories),
    [products, business?.settings?.productCategories],
  );

  const unitSuggestions = React.useMemo(() => {
    const existing = extractAvailableUnits(products);
    const seen = new Set(existing.map((u) => u.toLowerCase()));
    const combined = [...existing];
    for (const u of COMMON_INVENTORY_UNITS) {
      if (!seen.has(u.toLowerCase())) {
        combined.push(u);
        seen.add(u.toLowerCase());
      }
    }
    return combined;
  }, [products]);

  const resetDrafts = React.useCallback(() => {
    const initial: Record<string, BulkEditRowDraft> = {};
    for (const p of productsToEdit) {
      initial[p.id] = createInitialBulkRowDraft(p);
    }
    setEditedProducts(initial);
  }, [productsToEdit]);

  React.useEffect(() => {
    if (isOpen) {
      setMode(initialMode);
      setMassValue('');
      resetDrafts();
    }
  }, [isOpen, initialMode, resetDrafts]);

  const handleFieldChange = (
    productId: string,
    field: keyof BulkEditRowDraft,
    value: string,
  ) => {
    setEditedProducts((prev) => {
      const current = prev[productId];
      if (!current) return prev;
      if (field === 'price' || field === 'stock') {
        const parsed = field === 'stock' ? parseFloat(value) : parseFloat(value);
        return {
          ...prev,
          [productId]: {
            ...current,
            [field]: value === '' ? 0 : (Number.isFinite(parsed) ? parsed : current[field]),
          },
        };
      }
      return {
        ...prev,
        [productId]: {
          ...current,
          [field]: value,
        },
      };
    });
  };

  const handleApplyToAll = () => {
    const trimmed = massValue.trim();
    if (!trimmed) {
      toast({
        variant: 'destructive',
        title: 'Enter a value first',
        description: 'Type or choose a value to apply across all selected products.',
      });
      return;
    }

    setEditedProducts((prev) => {
      const next: Record<string, BulkEditRowDraft> = { ...prev };
      for (const product of productsToEdit) {
        const row = next[product.id];
        if (!row) continue;

        switch (massField) {
          case 'category':
            next[product.id] = { ...row, category: trimmed };
            break;
          case 'baseUnit':
            next[product.id] = { ...row, baseUnit: trimmed };
            break;
          case 'price_percent': {
            const pct = parseFloat(trimmed);
            if (Number.isFinite(pct)) {
              const updated = Math.max(0, Math.round(row.price * (1 + pct / 100) * 100) / 100);
              next[product.id] = { ...row, price: updated };
            }
            break;
          }
          case 'price_exact': {
            const val = parseFloat(trimmed);
            if (Number.isFinite(val) && val >= 0) {
              next[product.id] = { ...row, price: val };
            }
            break;
          }
          case 'wholesale_exact': {
            const val = parseFloat(trimmed);
            if (Number.isFinite(val) && val >= 0) {
              next[product.id] = { ...row, wholesalePrice: String(val) };
            }
            break;
          }
          case 'cost_exact': {
            const val = parseFloat(trimmed);
            if (Number.isFinite(val) && val >= 0) {
              next[product.id] = { ...row, costPrice: String(val) };
            }
            break;
          }
          case 'stock_add': {
            const delta = parseFloat(trimmed);
            if (Number.isFinite(delta)) {
              next[product.id] = { ...row, stock: Math.round((row.stock + delta) * 10000) / 10000 };
            }
            break;
          }
          case 'stock_exact': {
            const val = parseFloat(trimmed);
            if (Number.isFinite(val)) {
              next[product.id] = { ...row, stock: Math.round(val * 10000) / 10000 };
            }
            break;
          }
          case 'low_stock': {
            const val = parseInt(trimmed, 10);
            if (Number.isFinite(val) && val >= 0) {
              next[product.id] = { ...row, lowStockThreshold: String(val) };
            }
            break;
          }
          case 'expiry':
            next[product.id] = { ...row, expiryDate: trimmed };
            break;
        }
      }
      return next;
    });

    toast({
      title: 'Applied to all selected rows',
      description: `Updated ${productsToEdit.length} products in the table below. Click Save Changes to commit.`,
    });
  };

  const pendingPlan = React.useMemo(
    () =>
      buildBulkProductUpdates(productsToEdit, editedProducts, {
        isWholesaleEnabled,
        canViewCostPrice,
      }),
    [productsToEdit, editedProducts, isWholesaleEnabled, canViewCostPrice],
  );

  const modifiedIds = React.useMemo(
    () => new Set(pendingPlan.map((item) => item.productId)),
    [pendingPlan],
  );

  const handleExportSelectedCsv = () => {
    if (productsToEdit.length === 0) return;
    const headers = [
      'Name',
      'SKU',
      'Category',
      'Unit',
      'Price',
      ...(isWholesaleEnabled ? ['WholesalePrice'] : []),
      ...(canViewCostPrice ? ['CostPrice'] : []),
      'Stock',
      'ReorderPoint',
      'ExpiryDate',
    ];
    const rows: (string | number)[][] = [headers];
    for (const p of productsToEdit) {
      const d = editedProducts[p.id] || createInitialBulkRowDraft(p);
      rows.push([
        p.name,
        p.sku || '',
        d.category,
        d.baseUnit,
        d.price,
        ...(isWholesaleEnabled ? [d.wholesalePrice] : []),
        ...(canViewCostPrice ? [d.costPrice] : []),
        d.stock,
        d.lowStockThreshold,
        d.expiryDate,
      ]);
    }
    downloadCsv(
      `zeneva-group-edit-${productsToEdit.length}-items-${new Date().toISOString().split('T')[0]}.csv`,
      rows,
    );
    toast({
      title: 'Exported selected products',
      description: `Downloaded ${productsToEdit.length} products as CSV. You can also edit in Excel and re-upload via Import.`,
    });
  };

  const handleSaveChanges = async () => {
    if (!currentUserProfile || productsToEdit.length === 0) return;

    const canManage =
      currentUserProfile.role === 'admin' ||
      currentUserProfile.role === 'manager' ||
      hasUserPermission(currentUserProfile, 'manage_inventory', { businessOwnerId: business?.ownerId });
    if (!canManage) {
      toast({
        variant: 'destructive',
        title: t('inventory.permissionDeniedTitle'),
        description: t('inventory.permissionBulkEdit'),
      });
      return;
    }

    if (pendingPlan.length === 0) {
      toast({
        title: 'No changes to save',
        description: 'Edit any cell or use "Apply to all selected" above before saving.',
      });
      return;
    }

    setIsSaving(true);

    try {
      for (const item of pendingPlan) {
        if (Object.keys(item.nonStockChanges).length > 0) {
          addToQueue(
            {
              type: 'update-product',
              payload: {
                productId: item.productId,
                values: item.nonStockChanges,
              },
            },
            `Group edit: ${item.productName}`,
          );
        }

        if (item.stockDelta !== 0) {
          addToQueue(
            {
              type: 'adjust-stock',
              payload: {
                productId: item.productId,
                productName: item.productName,
                delta: item.stockDelta,
                ...(item.batchExpiryDate
                  ? {
                      batchExpiryDate: item.batchExpiryDate,
                      batchId: createBatchId(item.batchExpiryDate),
                    }
                  : {}),
              },
            },
            `Group stock edit: ${item.productName} (${item.stockDelta > 0 ? '+' : ''}${item.stockDelta})${item.batchExpiryDate ? ` [Exp ${item.batchExpiryDate}]` : ''}`,
          );
        }
      }

      if (firestore && currentUserProfile?.businessId) {
        logAuditEvent(firestore, currentUserProfile.businessId, currentUserProfile, {
          action: 'product.bulk_update',
          entity: { type: 'Product', id: 'multiple', name: `${pendingPlan.length} products` },
          details: {
            productCount: pendingPlan.length,
            selectedCount: productsToEdit.length,
            ids: pendingPlan.map((p) => p.productId),
          },
        }).catch(() => {});
      }

      toast({
        variant: 'success',
        title: t('inventory.bulkUpdatedTitle'),
        description: t('inventory.bulkUpdatedBody', { count: pendingPlan.length }),
      });
      onSuccess();
      onOpenChange(false);
      triggerRefresh();
    } catch {
      toast({
        variant: 'destructive',
        title: t('inventory.updateFailedTitle'),
        description: t('inventory.bulkSaveFailedBody'),
      });
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <Dialog open={isOpen} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-6xl max-h-[92vh] flex flex-col">
        <DialogHeader>
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pe-6">
            <div>
              <DialogTitle className="flex items-center gap-2">
                <span>Group Edit ({productsToEdit.length} products)</span>
                {mode === 'grid' && pendingPlan.length > 0 && (
                  <Badge className="bg-primary/15 text-primary hover:bg-primary/15 border border-primary/30 text-xs">
                    {pendingPlan.length} modified
                  </Badge>
                )}
              </DialogTitle>
              <DialogDescription>
                {mode === 'grid'
                  ? 'Edit categories, units (Card, Pack, Sachet, Carton…), prices, stock, and expiry dates for all selected items at once.'
                  : t('inventory.bulkEditAiHint')}
              </DialogDescription>
            </div>
            {mode === 'grid' && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleExportSelectedCsv}
                className="h-8 text-xs gap-1.5 shrink-0"
                title="Download these selected items as CSV to edit in Excel and re-upload via Import"
              >
                <Download className="h-3.5 w-3.5" />
                Export Selected CSV
              </Button>
            )}
          </div>
        </DialogHeader>

        <div className="flex gap-1 rounded-lg bg-muted p-1">
          {(
            [
              {
                id: 'grid' as const,
                label: `Group Edit Table (${productsToEdit.length})`,
                icon: Table2,
              },
              { id: 'ai' as const, label: t('inventory.bulkEditTabAi'), icon: Sparkles },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setMode(tab.id)}
              aria-pressed={mode === tab.id}
              className={cn(
                'flex flex-1 items-center justify-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer',
                mode === tab.id
                  ? 'bg-background shadow-sm text-foreground'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              <tab.icon className="h-3.5 w-3.5" />
              {tab.label}
            </button>
          ))}
        </div>

        {mode === 'ai' ? (
          <div className="py-2 overflow-y-auto">
            <AiBulkEdit
              selectedIds={productIds}
              initialInstruction={initialInstruction}
              onDone={() => {
                onSuccess();
                onOpenChange(false);
              }}
            />
          </div>
        ) : (
          <>
            {/* Quick Apply-to-All Bar */}
            <div className="rounded-xl border bg-muted/30 p-3 flex flex-col lg:flex-row lg:items-center gap-2.5">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground shrink-0">
                <Wand2 className="h-3.5 w-3.5 text-primary" />
                <span>Apply to all {productsToEdit.length}:</span>
              </div>
              <div className="flex flex-1 flex-wrap items-center gap-2">
                <Select
                  value={massField}
                  onValueChange={(v) => {
                    setMassField(v as MassApplyField);
                    setMassValue('');
                  }}
                >
                  <SelectTrigger className="h-8 w-[180px] text-xs bg-background">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="category">Set Category</SelectItem>
                    <SelectItem value="baseUnit">Set Unit (Card / Pack / …)</SelectItem>
                    <SelectItem value="price_percent">Adjust Price by % (e.g. 10 or -5)</SelectItem>
                    <SelectItem value="price_exact">Set Retail Price</SelectItem>
                    {isWholesaleEnabled && (
                      <SelectItem value="wholesale_exact">Set Wholesale Price</SelectItem>
                    )}
                    {canViewCostPrice && (
                      <SelectItem value="cost_exact">Set Cost Price</SelectItem>
                    )}
                    <SelectItem value="stock_add">Add / Subtract Stock (+/-)</SelectItem>
                    <SelectItem value="stock_exact">Set Exact Stock</SelectItem>
                    <SelectItem value="low_stock">Set Reorder Point</SelectItem>
                    <SelectItem value="expiry">Set Expiry Date</SelectItem>
                  </SelectContent>
                </Select>

                {massField === 'expiry' ? (
                  <Input
                    type="date"
                    value={massValue}
                    onChange={(e) => setMassValue(e.target.value)}
                    className="h-8 w-[165px] text-xs bg-background"
                  />
                ) : (
                  <Input
                    type={
                      massField === 'category' || massField === 'baseUnit' ? 'text' : 'number'
                    }
                    list={
                      massField === 'category'
                        ? 'bulk-category-suggestions'
                        : massField === 'baseUnit'
                          ? 'bulk-unit-suggestions'
                          : undefined
                    }
                    placeholder={
                      massField === 'category'
                        ? 'e.g. Analgesics, Antibiotics'
                        : massField === 'baseUnit'
                          ? 'e.g. Card, Pack, Sachet, Carton'
                          : massField === 'price_percent'
                            ? 'e.g. 10 for +10%, -15 for -15%'
                            : massField === 'stock_add'
                              ? 'e.g. 20 or -5'
                              : 'Enter value…'
                    }
                    value={massValue}
                    onChange={(e) => setMassValue(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleApplyToAll();
                      }
                    }}
                    className="h-8 flex-1 min-w-[170px] text-xs bg-background"
                  />
                )}

                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={handleApplyToAll}
                  className="h-8 text-xs font-semibold shrink-0"
                >
                  Apply to All
                </Button>

                {pendingPlan.length > 0 && (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={resetDrafts}
                    className="h-8 text-xs text-muted-foreground gap-1 shrink-0"
                    title="Reset all unsaved edits in this table"
                  >
                    <RotateCcw className="h-3 w-3" />
                    Reset
                  </Button>
                )}
              </div>
            </div>

            {/* Shared datalists for fast autocomplete */}
            <datalist id="bulk-category-suggestions">
              {categorySuggestions.map((cat) => (
                <option key={cat} value={cat} />
              ))}
            </datalist>
            <datalist id="bulk-unit-suggestions">
              {unitSuggestions.map((u) => (
                <option key={u} value={u} />
              ))}
            </datalist>

            {/* Spreadsheet Grid */}
            <div className="flex-1 min-h-0 border rounded-xl overflow-hidden">
              <ScrollArea className="h-[48vh] max-h-[440px]">
                <Table>
                  <TableHeader className="sticky top-0 bg-muted/90 backdrop-blur z-10">
                    <TableRow>
                      <TableHead className="min-w-[180px]">{t('inventory.colProduct')}</TableHead>
                      <TableHead className="min-w-[140px]">Category</TableHead>
                      <TableHead className="min-w-[115px]">Unit</TableHead>
                      <TableHead className="min-w-[115px]">
                        {isWholesaleEnabled ? 'Retail Price' : t('common.price')}
                      </TableHead>
                      {isWholesaleEnabled && (
                        <TableHead className="min-w-[115px]">Wholesale</TableHead>
                      )}
                      {canViewCostPrice && (
                        <TableHead className="min-w-[105px]">Cost</TableHead>
                      )}
                      <TableHead className="min-w-[85px]">{t('inventory.stock')}</TableHead>
                      <TableHead className="min-w-[140px]">Expiry Date</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {productsToEdit.map((product) => {
                      const row = editedProducts[product.id];
                      if (!row) return null;
                      const isDirty = modifiedIds.has(product.id);
                      const isMultiBatch = hasActiveBatches(product);

                      return (
                        <TableRow
                          key={product.id}
                          className={cn(isDirty && 'bg-primary/[0.04]')}
                        >
                          <TableCell className="py-2">
                            <div className="font-medium text-xs leading-snug line-clamp-2">
                              {product.name}
                            </div>
                            {product.sku && (
                              <div className="text-[10px] font-mono text-muted-foreground">
                                {product.sku}
                              </div>
                            )}
                          </TableCell>
                          <TableCell className="py-2">
                            <Input
                              list="bulk-category-suggestions"
                              value={row.category}
                              onChange={(e) =>
                                handleFieldChange(product.id, 'category', e.target.value)
                              }
                              placeholder="Category"
                              className="h-8 text-xs"
                            />
                          </TableCell>
                          <TableCell className="py-2">
                            <Input
                              list="bulk-unit-suggestions"
                              value={row.baseUnit}
                              onChange={(e) =>
                                handleFieldChange(product.id, 'baseUnit', e.target.value)
                              }
                              placeholder="Pack / Card"
                              className="h-8 text-xs"
                            />
                          </TableCell>
                          <TableCell className="py-2">
                            <div className="relative">
                              <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground text-xs">
                                {currencySymbol}
                              </span>
                              <Input
                                type="number"
                                step="0.01"
                                value={row.price}
                                onChange={(e) =>
                                  handleFieldChange(product.id, 'price', e.target.value)
                                }
                                className="h-8 pl-6 text-xs"
                              />
                            </div>
                          </TableCell>
                          {isWholesaleEnabled && (
                            <TableCell className="py-2">
                              <div className="relative">
                                <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground text-xs">
                                  {currencySymbol}
                                </span>
                                <Input
                                  type="number"
                                  step="0.01"
                                  placeholder="—"
                                  value={row.wholesalePrice}
                                  onChange={(e) =>
                                    handleFieldChange(product.id, 'wholesalePrice', e.target.value)
                                  }
                                  className="h-8 pl-6 text-xs"
                                />
                              </div>
                            </TableCell>
                          )}
                          {canViewCostPrice && (
                            <TableCell className="py-2">
                              <div className="relative">
                                <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground text-xs">
                                  {currencySymbol}
                                </span>
                                <Input
                                  type="number"
                                  step="0.01"
                                  placeholder="—"
                                  value={row.costPrice}
                                  onChange={(e) =>
                                    handleFieldChange(product.id, 'costPrice', e.target.value)
                                  }
                                  className="h-8 pl-6 text-xs"
                                />
                              </div>
                            </TableCell>
                          )}
                          <TableCell className="py-2">
                            <Input
                              type="number"
                              step="any"
                              value={row.stock}
                              onChange={(e) =>
                                handleFieldChange(product.id, 'stock', e.target.value)
                              }
                              className="h-8 text-xs"
                            />
                          </TableCell>
                          <TableCell className="py-2">
                            {isMultiBatch ? (
                              <div
                                className="flex items-center gap-1 text-[11px] text-primary font-medium"
                                title="Multi-batch product — manage individual expiry batches on Product Details"
                              >
                                <Layers className="h-3.5 w-3.5 shrink-0" />
                                <span>{product.batches?.length} batches</span>
                              </div>
                            ) : (
                              <Input
                                type="date"
                                value={row.expiryDate}
                                onChange={(e) =>
                                  handleFieldChange(product.id, 'expiryDate', e.target.value)
                                }
                                className="h-8 text-xs"
                              />
                            )}
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </ScrollArea>
            </div>

            <DialogFooter className="flex-col sm:flex-row sm:items-center sm:justify-between gap-2 pt-2">
              <p className="text-xs text-muted-foreground">
                {pendingPlan.length > 0
                  ? `${pendingPlan.length} of ${productsToEdit.length} products will be updated in one batch.`
                  : 'No changes yet — edit cells directly or use "Apply to all" above.'}
              </p>
              <div className="flex items-center justify-end gap-2">
                <Button variant="outline" onClick={() => onOpenChange(false)}>
                  {t('common.cancel')}
                </Button>
                <Button
                  onClick={handleSaveChanges}
                  disabled={isSaving || pendingPlan.length === 0}
                >
                  {isSaving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                  Save {pendingPlan.length > 0 ? `${pendingPlan.length} ` : ''}Changes
                </Button>
              </div>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
