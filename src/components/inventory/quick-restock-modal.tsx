'use client';

import * as React from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useToast } from '@/hooks/use-toast';
import { usePOS } from '@/context/pos-context';
import { isCoreFeatureBlocked } from '@/lib/plan';
import type { Product } from '@/types';
import { useI18n } from '@/context/i18n-context';
import { Sparkles, TrendingUp, CalendarClock } from 'lucide-react';
import { calculateProductDemandForecast } from '@/lib/demand-forecasting';
import { formatStockBreakdown, normalizeMultiplier } from '@/lib/uom';
import { createBatchId, toExpiryIsoDate } from '@/lib/batches';

export function QuickRestockModal({ 
    product, 
    onClose 
}: { 
    product: Product | null; 
    onClose: () => void;
}) {
    const { t } = useI18n();
    const { toast } = useToast();
    const { addToQueue, isReadOnly, business, receipts } = usePOS();
    const isReadOnlyStore = isReadOnly || (business ? isCoreFeatureBlocked(business) : false);
    const [quantityToAdd, setQuantityToAdd] = React.useState('');
    const [selectedUnitKey, setSelectedUnitKey] = React.useState<string>('base');
    const [backdate, setBackdate] = React.useState('');
    const [batchExpiryDate, setBatchExpiryDate] = React.useState('');
    const [batchNumber, setBatchNumber] = React.useState('');
    const [isSaving, setIsSaving] = React.useState(false);
    const isSavingRef = React.useRef(false);

    React.useEffect(() => {
        isSavingRef.current = false;
        setIsSaving(false);
        setQuantityToAdd('');
        setSelectedUnitKey('base');
        setBatchExpiryDate('');
        setBatchNumber('');
    }, [product]);

    const uomOptions = React.useMemo(() => {
        if (!product?.uomConversions || product.uomConversions.length === 0) return [];
        return product.uomConversions
            .filter((u) => u && u.unitName?.trim() && normalizeMultiplier(u.multiplier) > 1)
            .map((u) => ({
                unitName: u.unitName.trim(),
                multiplier: normalizeMultiplier(u.multiplier),
            }));
    }, [product]);

    const activeUom = React.useMemo(
        () => uomOptions.find((u) => u.unitName === selectedUnitKey) || null,
        [uomOptions, selectedUnitKey],
    );
    const activeMultiplier = activeUom ? activeUom.multiplier : 1;
    const baseUnitLabel = product?.baseUnit?.trim() || 'units';

    // Demand Forecast Horizons (7d, 14d, 30d) calculated purely from store sales velocity
    const forecast7d = React.useMemo(() => {
        if (!product) return null;
        return calculateProductDemandForecast(product, receipts, 7);
    }, [product, receipts]);

    const forecast14d = React.useMemo(() => {
        if (!product) return null;
        return calculateProductDemandForecast(product, receipts, 14);
    }, [product, receipts]);

    const forecast30d = React.useMemo(() => {
        if (!product) return null;
        return calculateProductDemandForecast(product, receipts, 30);
    }, [product, receipts]);

    const roundStockQty = (n: number) => Math.round((Number(n) || 0) * 10000) / 10000;
    const currentStock = roundStockQty(product?.stock || 0);
    const parsedQty = parseFloat(quantityToAdd);
    const enteredQty = Number.isFinite(parsedQty) ? roundStockQty(parsedQty) : 0;
    const addedAmount = roundStockQty(enteredQty * activeMultiplier);
    const newTotal = roundStockQty(currentStock + addedAmount);
    const currentBreakdown = formatStockBreakdown(currentStock, product?.baseUnit, product?.uomConversions);
    const newTotalBreakdown = formatStockBreakdown(newTotal, product?.baseUnit, product?.uomConversions);

    const handleSave = () => {
        if (isSavingRef.current || isSaving) return;
        if (!product) return;
        if (isReadOnlyStore) {
            toast({
                title: 'Plan Expired (Read-Only Mode)',
                description: 'Your plan has expired. Stock updates are disabled.',
                variant: 'destructive',
            });
            return;
        }
        if (isNaN(addedAmount) || addedAmount === 0) {
            onClose();
            return;
        }

        isSavingRef.current = true;
        setIsSaving(true);
        const trimmedBackdate = backdate.trim();
        const customDate = trimmedBackdate
            ? (/^\d{4}-\d{2}-\d{2}$/.test(trimmedBackdate) ? new Date(`${trimmedBackdate}T12:00:00`) : new Date(trimmedBackdate))
            : new Date();
        const hasValidBackdate = !!trimmedBackdate && !isNaN(customDate.getTime());
        const dateDesc = hasValidBackdate ? ` (Backdated to ${customDate.toLocaleDateString()})` : '';
        const unitDesc = activeUom ? ` via ${enteredQty} ${activeUom.unitName}` : '';
        const normalizedExpiry = addedAmount > 0 ? toExpiryIsoDate(batchExpiryDate) : undefined;
        const cleanBatchNumber = addedAmount > 0 && batchNumber.trim() ? batchNumber.trim() : undefined;
        const batchDesc = normalizedExpiry ? ` [Exp ${normalizedExpiry}${cleanBatchNumber ? `, ${cleanBatchNumber}` : ''}]` : '';

        /*
         * Queue a *relative* adjustment, not an absolute `stock: newTotal`.
         * newTotal is derived from this device's cached stock; if another till
         * sold the item while this modal was open, writing the absolute figure
         * erases those sales. The queue applies `increment(delta)` and writes
         * the matching journal and audit rows in the same atomic batch.
         */
        addToQueue({
            type: 'adjust-stock',
            payload: {
                productId: product.id,
                productName: product.name,
                delta: addedAmount,
                date: hasValidBackdate ? customDate : undefined,
                ...(normalizedExpiry ? { batchExpiryDate: normalizedExpiry } : {}),
                ...(cleanBatchNumber ? { batchNumber: cleanBatchNumber } : {}),
                ...(normalizedExpiry || cleanBatchNumber ? { batchId: createBatchId(cleanBatchNumber || normalizedExpiry) } : {}),
            }
        }, `Restocked ${product.name} (${addedAmount > 0 ? '+' : ''}${addedAmount} ${baseUnitLabel}${unitDesc})${batchDesc}${dateDesc}`);
        
        toast({
            title: 'Stock Updated',
            description: `Successfully added ${addedAmount} ${baseUnitLabel}${unitDesc} to ${product.name}.${batchDesc ? ` New batch tracked separately (${normalizedExpiry}).` : ''} New total: ${newTotal}${newTotalBreakdown ? ` (${newTotalBreakdown})` : ''}${dateDesc}`,
        });
        
        setIsSaving(false);
        isSavingRef.current = false;
        onClose();
    };

    return (
        <Dialog open={!!product} onOpenChange={(open) => !open && onClose()}>
            <DialogContent className="sm:max-w-[430px]">
                <DialogHeader>
                    <DialogTitle>Quick Restock: {product?.name}</DialogTitle>
                </DialogHeader>
                <div className="grid gap-4 py-3">
                    <div className="flex items-center justify-between px-4 py-3 bg-muted rounded-lg">
                        <div className="text-center">
                            <p className="text-xs text-muted-foreground mb-1 uppercase tracking-wider font-semibold">Current Stock</p>
                            <p className="text-2xl font-bold">{currentStock}</p>
                            {currentBreakdown && <p className="text-[10px] text-muted-foreground">{currentBreakdown}</p>}
                        </div>
                        <div className="text-2xl font-light text-muted-foreground">+</div>
                        <div className="text-center">
                            <p className="text-xs text-primary mb-1 uppercase tracking-wider font-semibold">Adding</p>
                            <p className="text-2xl font-bold text-primary">{addedAmount}</p>
                            {activeUom && enteredQty !== 0 && (
                                <p className="text-[10px] text-primary/80">{enteredQty} {activeUom.unitName} × {activeMultiplier}</p>
                            )}
                        </div>
                        <div className="text-2xl font-light text-muted-foreground">=</div>
                        <div className="text-center">
                            <p className="text-xs text-green-600 mb-1 uppercase tracking-wider font-semibold">New Total</p>
                            <p className="text-2xl font-bold text-green-600">{newTotal}</p>
                            {newTotalBreakdown && <p className="text-[10px] text-green-700/80 dark:text-green-400/80">{newTotalBreakdown}</p>}
                        </div>
                    </div>

                    {/* Smart Demand Forecast & Quick Horizon Buttons */}
                    {forecast14d && (
                        <div className="p-3 rounded-lg bg-orange-500/5 border border-orange-500/20 space-y-2">
                            <div className="flex items-center justify-between text-xs">
                                <span className="font-semibold text-foreground flex items-center gap-1.5">
                                    <Sparkles className="w-3.5 h-3.5 text-orange-500" />
                                    <span>Demand Forecast</span>
                                </span>
                                <span className="text-[11px] text-muted-foreground font-mono">
                                    {forecast14d.dailyVelocity > 0 ? (
                                        <>⚡ {forecast14d.dailyVelocity} {baseUnitLabel}/day • {forecast14d.daysRemaining === 0 ? 'Depleted' : `~${forecast14d.daysRemaining}d left`}</>
                                    ) : (
                                        <>No 30d sales</>
                                    )}
                                </span>
                            </div>

                            <div className="grid grid-cols-3 gap-1.5">
                                <button
                                    type="button"
                                    onClick={() => {
                                        setSelectedUnitKey('base');
                                        setQuantityToAdd(String(Math.max(1, forecast7d?.recommendedQty || 5)));
                                    }}
                                    className="px-2 py-1.5 rounded-md border text-left bg-background hover:bg-orange-500/10 hover:border-orange-500/30 transition-all text-xs"
                                    title="Restock for 7 days of projected sales"
                                >
                                    <p className="text-[10px] text-muted-foreground uppercase font-medium">7 Days</p>
                                    <p className="font-bold text-foreground">+{Math.max(1, forecast7d?.recommendedQty || 5)}</p>
                                </button>
                                <button
                                    type="button"
                                    onClick={() => {
                                        setSelectedUnitKey('base');
                                        setQuantityToAdd(String(Math.max(1, forecast14d?.recommendedQty || 10)));
                                    }}
                                    className="px-2 py-1.5 rounded-md border text-left bg-background hover:bg-orange-500/10 border-orange-500/40 transition-all text-xs"
                                    title="Recommended: Restock for 14 days of projected sales"
                                >
                                    <p className="text-[10px] text-orange-600 font-semibold uppercase">14 Days (Rec)</p>
                                    <p className="font-bold text-foreground">+{Math.max(1, forecast14d?.recommendedQty || 10)}</p>
                                </button>
                                <button
                                    type="button"
                                    onClick={() => {
                                        setSelectedUnitKey('base');
                                        setQuantityToAdd(String(Math.max(1, forecast30d?.recommendedQty || 20)));
                                    }}
                                    className="px-2 py-1.5 rounded-md border text-left bg-background hover:bg-orange-500/10 hover:border-orange-500/30 transition-all text-xs"
                                    title="Restock for full month of projected sales"
                                >
                                    <p className="text-[10px] text-muted-foreground uppercase font-medium">30 Days</p>
                                    <p className="font-bold text-foreground">+{Math.max(1, forecast30d?.recommendedQty || 20)}</p>
                                </button>
                            </div>
                        </div>
                    )}

                    {uomOptions.length > 0 && (
                        <div className="grid gap-1.5">
                            <Label className="text-xs font-semibold">Restock Unit</Label>
                            <div className="flex flex-wrap gap-1.5">
                                <button
                                    type="button"
                                    onClick={() => setSelectedUnitKey('base')}
                                    className={`px-2.5 py-1.5 rounded-md border text-xs font-medium transition-all ${
                                        selectedUnitKey === 'base'
                                            ? 'border-primary bg-primary/10 text-primary'
                                            : 'border-border bg-background hover:bg-muted'
                                    }`}
                                >
                                    {baseUnitLabel} (×1)
                                </button>
                                {uomOptions.map((u) => (
                                    <button
                                        key={u.unitName}
                                        type="button"
                                        onClick={() => setSelectedUnitKey(u.unitName)}
                                        className={`px-2.5 py-1.5 rounded-md border text-xs font-medium transition-all ${
                                            selectedUnitKey === u.unitName
                                                ? 'border-primary bg-primary/10 text-primary'
                                                : 'border-border bg-background hover:bg-muted'
                                        }`}
                                    >
                                        {u.unitName} (×{u.multiplier})
                                    </button>
                                ))}
                            </div>
                        </div>
                    )}
                    
                    <div className="grid gap-2">
                        <Label htmlFor="restockQty">
                            Quantity to Add ({activeUom ? activeUom.unitName : baseUnitLabel})
                        </Label>
                        <Input
                            id="restockQty"
                            type="number"
                            step="any"
                            placeholder={activeUom ? `e.g. 5 (${5 * activeMultiplier} ${baseUnitLabel})` : 'e.g. 10 (decimals allowed)'}
                            value={quantityToAdd}
                            onChange={(e) => setQuantityToAdd(e.target.value)}
                            onKeyDown={(e) => {
                                if (e.key === 'Enter') handleSave();
                            }}
                            autoFocus
                        />
                        <p className="text-xs text-muted-foreground">
                            {activeUom
                                ? `Adds ${addedAmount} ${baseUnitLabel} to inventory (${activeUom.multiplier} ${baseUnitLabel} per ${activeUom.unitName}). Type a negative number to subtract.`
                                : 'Type a negative number to subtract stock.'}
                        </p>
                    </div>

                    {addedAmount >= 0 && (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 p-3 rounded-lg border bg-muted/20">
                            <div className="grid gap-1.5">
                                <Label htmlFor="batchExpiry" className="text-xs font-medium flex items-center gap-1">
                                    <CalendarClock className="h-3.5 w-3.5 text-primary" />
                                    <span>New Batch Expiry</span>
                                    <span className="text-muted-foreground font-normal">(Opt.)</span>
                                </Label>
                                <Input
                                    id="batchExpiry"
                                    type="date"
                                    value={batchExpiryDate}
                                    onChange={(e) => setBatchExpiryDate(e.target.value)}
                                    className="h-9 text-xs"
                                />
                            </div>
                            <div className="grid gap-1.5">
                                <Label htmlFor="batchNumber" className="text-xs font-medium flex items-center justify-between">
                                    <span>Batch / Lot #</span>
                                    <span className="text-muted-foreground font-normal">Opt.</span>
                                </Label>
                                <Input
                                    id="batchNumber"
                                    placeholder="e.g. LOT-2026-B"
                                    value={batchNumber}
                                    onChange={(e) => setBatchNumber(e.target.value)}
                                    className="h-9 text-xs"
                                />
                            </div>
                            {batchExpiryDate && currentStock > 0 && toExpiryIsoDate(product?.expiryDate) && toExpiryIsoDate(product?.expiryDate) !== batchExpiryDate && (
                                <p className="sm:col-span-2 text-[11px] text-emerald-700 dark:text-emerald-300 bg-emerald-500/10 border border-emerald-500/20 rounded-md px-2.5 py-1.5">
                                    Existing <strong>{currentStock} {baseUnitLabel}</strong> (exp {toExpiryIsoDate(product?.expiryDate)}) stays tracked separately. POS sells the earliest expiry first (FEFO).
                                </p>
                            )}
                        </div>
                    )}

                    <div className="grid gap-2">
                        <Label htmlFor="backdate" className="flex items-center justify-between text-xs font-medium">
                            <span>Entry Date (Backdate)</span>
                            <span className="text-muted-foreground font-normal">Optional</span>
                        </Label>
                        <div className="flex items-center gap-2">
                            <Input
                                id="backdate"
                                type="date"
                                value={backdate}
                                onChange={(e) => setBackdate(e.target.value)}
                            />
                            {backdate && (
                                <Button
                                    type="button"
                                    variant="ghost"
                                    size="sm"
                                    className="h-9 px-2.5 text-xs shrink-0"
                                    onClick={() => setBackdate('')}
                                >
                                    Clear
                                </Button>
                            )}
                        </div>
                        <p className="text-[11px] text-muted-foreground">Leave blank for today, or pick a past date to record stock brought in earlier.</p>
                    </div>

                    {product?.lowStockThreshold !== undefined && newTotal <= (product.lowStockThreshold ?? 5) && (
                        <div className="flex items-center gap-2 p-2.5 bg-amber-500/10 border border-amber-500/30 text-amber-600 dark:text-amber-400 rounded-md text-xs font-medium">
                            <span className="shrink-0 font-bold">⚠️</span>
                            <span>Stock will still be at or below reorder point ({product.lowStockThreshold ?? 5} units).</span>
                        </div>
                    )}
                </div>
                <DialogFooter>
                    <Button variant="outline" onClick={onClose}>Cancel</Button>
                    <Button 
                        onClick={handleSave} 
                        disabled={isSaving || !quantityToAdd || isReadOnlyStore}
                        title={isReadOnlyStore ? 'Plan expired (Read-only mode)' : undefined}
                    >
                        Save Stock
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}
