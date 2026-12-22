'use client';
import dynamic from "next/dynamic";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Separator } from "@/components/ui/separator";
import { usePOS } from "@/context/pos-context";
import { PlusCircle, Search, ShoppingCart, Trash2, Package, PackageOpen, Columns, Loader2, ChevronsUp, ListFilter, Archive, History, Clock, Shirt, Smartphone, Pill, Coffee, GripVertical, QrCode, Sparkles, Store, Boxes, X, Minus, Plus } from "lucide-react";
import { CachedImage } from "@/components/shared/cached-image";
import Link from "next/link";
import * as React from "react";
import type { PricingTier, Product } from '@/types';
import { isFashionIndustry, getIndustryConfig, type IndustryConfig } from "@/lib/industry";
import {
    findProductByScanCode,
    formatCartItemDisplayName,
    formatStockBreakdown,
    getCartItemId,
    hasWholesalePrice,
    normalizeMultiplier,
    resolveCatalogUnitPrice,
    resolveUomCost,
    resolveVariantUomConversions,
} from "@/lib/uom";
import { isCoreFeatureBlocked } from "@/lib/plan";
import { hasUserPermission, isBusinessAdminOrOwner } from "@/lib/permissions";
import { Skeleton } from "@/components/ui/skeleton";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { buildProductSearchIndex, matchesIndexedProduct, prepareSearchQuery } from "@/lib/product-search";
import { extractAvailableUnits, productMatchesUnitFilter } from "@/lib/inventory-filters";
import { useRouter } from "next/navigation";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger, SheetFooter } from "@/components/ui/sheet";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger, DialogFooter } from "@/components/ui/dialog";
import { ScrollArea } from "@/components/ui/scroll-area";
import { useToast } from "@/hooks/use-toast";
import { DropdownMenu, DropdownMenuContent, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger, DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { Badge } from "@/components/ui/badge";
const BarcodeScanner = dynamic(() => import("@/components/inventory/barcode-scanner").then(m => m.BarcodeScanner), { ssr: false });
const VisualProductScanner = dynamic(() => import("@/components/pos/visual-product-scanner").then(m => m.VisualProductScanner), { ssr: false });
import { useIncrementalList } from "@/hooks/use-incremental-list";
import { IncrementalListSentinel } from "@/components/shared/incremental-list-sentinel";

import { ImageDialog } from "@/components/shared/image-dialog";
import { CatalogUnavailable } from "@/components/shared/catalog-unavailable";
import HeldSalesDrawer from "@/components/pos/held-sales-drawer";
import { PosCategoryBar } from "@/components/pos/pos-category-bar";
import { RestaurantPosDiningBar } from "@/components/pos/restaurant-pos-bar";
import { useI18n } from "@/context/i18n-context";
import { Label } from "@/components/ui/label";
import { useUser } from "@/firebase";


const EMPTY_VARIANTS: Product[] = [];
const POS_INITIAL_RENDER_COUNT = 48;
const POS_LOAD_MORE_STEP = 48;

function ProductCardSkeleton() {
    return (
        <Card className="overflow-hidden flex flex-col h-full border-[0.5px]">
            <CardContent className="p-0">
                <Skeleton className="w-full aspect-[4/3]" />
            </CardContent>
            <CardHeader className="p-3 space-y-2">
                <Skeleton className="h-4 w-3/4" />
                <Skeleton className="h-3 w-1/2" />
            </CardHeader>
            <CardFooter className="p-3 pt-0 flex justify-between items-center mt-auto">
                <Skeleton className="h-5 w-1/3" />
                <Skeleton className="h-8 w-8 rounded-lg" />
            </CardFooter>
        </Card>
    );
}

function renderCategoryIcon(icon?: string, size = 16) {
    switch (icon) {
        case 'shirt': return <Shirt size={size} />;
        case 'smartphone': return <Smartphone size={size} />;
        case 'pill': return <Pill size={size} />;
        case 'coffee': return <Coffee size={size} />;
        default: return <Package size={size} />;
    }
}

const ProductItem = React.memo(({ product, currencySymbol, handleAddToCart, addToCart, onPreview, variants, isFashion, industryConfig, isReadOnly, pricingTier = 'retail', isWholesaleEnabled = false }: {
    product: Product,
    currencySymbol: string,
    handleAddToCart: (product: Product) => void,
    addToCart: any,
    onPreview: (src: string, alt: string) => void,
    variants?: Product[],
    isFashion?: boolean,
    industryConfig?: IndustryConfig,
    isReadOnly?: boolean,
    pricingTier?: PricingTier,
    isWholesaleEnabled?: boolean
}) => {
    const { t } = useI18n();
    const hasVariants = variants && variants.length > 0;
    const isService =
        product.categoryType === 'service' ||
        product.category?.toLowerCase() === 'service' ||
        product.category?.toLowerCase() === 'services';
    const displayStock = hasVariants
        ? variants.reduce((sum, v) => sum + (Number(v.stock) || 0), 0)
        : (Number(product.stock) || 0);
    const lowThreshold = Number(product.lowStockThreshold) || 0;
    const isLowStock = displayStock > 0 && lowThreshold > 0 && displayStock <= lowThreshold;
    const stockUnitLabel = product.baseUnit?.trim() || t('pos.pcs');
    const stockBreakdown = !isService && !hasVariants && product.uomConversions?.length
        ? formatStockBreakdown(displayStock, product.baseUnit, product.uomConversions)
        : '';
    const isWholesale = isWholesaleEnabled && pricingTier === 'wholesale';
    const activeBasePrice = resolveCatalogUnitPrice(product, undefined, 1, isWholesale ? 'wholesale' : 'retail');
    const hasDedicatedWholesale = isWholesale && hasWholesalePrice(product);

    return (
        <Card key={product.id} className="overflow-hidden flex flex-col shadow-none border-[0.5px] border-border/40 bg-card/40 rounded-xl backdrop-blur-sm h-full w-full">
            <CardContent
                className="relative aspect-[4/3] w-full cursor-pointer bg-muted/30 p-2 flex items-center justify-center group overflow-hidden shrink-0"
                onClick={() => product.imageUrl && onPreview(product.imageUrl, product.name)}
            >
                {!isService && (
                    <span
                        title={stockBreakdown ? `${displayStock.toLocaleString()} ${stockUnitLabel} (${stockBreakdown})` : `${displayStock.toLocaleString()} ${stockUnitLabel}`}
                        className={cn(
                            "absolute top-2 start-2 z-[1] max-w-[calc(100%-1rem)] truncate rounded-md border px-1.5 py-0.5 text-[10px] font-semibold leading-none tabular-nums backdrop-blur-sm shadow-2xs pointer-events-none",
                            displayStock <= 0
                                ? "bg-rose-50/95 dark:bg-rose-950/85 text-rose-700 dark:text-rose-300 border-rose-200/80 dark:border-rose-500/30"
                                : isLowStock
                                    ? "bg-amber-50/95 dark:bg-amber-950/85 text-amber-700 dark:text-amber-300 border-amber-200/80 dark:border-amber-500/30"
                                    : "bg-background/90 dark:bg-card/90 text-foreground/80 border-border/70"
                        )}
                    >
                        {displayStock.toLocaleString()} {stockUnitLabel}
                    </span>
                )}
                {product.imageUrl ? (
                    <div className="relative w-full h-full flex items-center justify-center p-1">
                        <CachedImage
                            src={product.imageUrl}
                            alt={product.name}
                            className="max-w-full max-h-full h-full object-contain hover:scale-105 transition-transform"
                        />
                    </div>

                ) : (
                    <div className="w-full h-full bg-muted/30 flex items-center justify-center text-muted-foreground/40">
                        {renderCategoryIcon(industryConfig?.fastSwitcherIcon, 32)}
                    </div>
                )}
            </CardContent>
            <CardHeader className="px-4 py-1 flex-grow">
                <CardTitle className="text-sm font-medium leading-tight line-clamp-2 min-h-[2.5rem] text-foreground flex items-center gap-1.5 flex-wrap">
                    <Link
                        href={`/inventory/details?id=${product.id}`}
                        className="hover:text-primary hover:underline transition-colors"
                        onClick={(e) => e.stopPropagation()}
                    >
                        {product.name}
                    </Link>
                    {isService ? (
                        <Badge variant="outline" className="text-[10px] h-4 bg-blue-500/10 text-blue-500 border-blue-500/20 px-1 py-0">{t('pos.serviceBadge')}</Badge>
                    ) : (
                        displayStock <= 0 && !hasVariants && <Badge variant="destructive" className="text-[10px] h-4 px-1 py-0 bg-red-500/10 text-red-500 border-red-500/20">{t('pos.outOfStock')}</Badge>
                    )}
                </CardTitle>
            </CardHeader>

            {/* Fast Size-Switching Chips on Card */}
            {hasVariants && (
                <div className="px-4 pb-2 pt-0 flex flex-wrap gap-1 items-center">
                    {variants.slice(0, 4).map(v => {
                        const inStock = (v.stock ?? 0) > 0;
                        return (
                            <button
                                key={v.id}
                                type="button"
                                disabled={isReadOnly || !inStock}
                                className={cn(
                                    "text-[10px] font-bold px-2 py-0.5 rounded-md border transition-all select-none active:scale-95",
                                    (inStock && !isReadOnly)
                                        ? "bg-secondary/60 hover:bg-primary hover:text-primary-foreground border-border/80 text-foreground cursor-pointer shadow-2xs" 
                                        : "opacity-40 line-through bg-muted/20 border-border/40 cursor-not-allowed text-muted-foreground"
                                )}
                                title={isReadOnly ? "Plan expired" : `${v.variantValue || v.name} (${v.stock} in stock)`}
                                onClick={(e) => {
                                    e.stopPropagation();
                                    if (isReadOnly) return;
                                    const variantUoms = (v.uomConversions && v.uomConversions.length > 0)
                                        ? v.uomConversions
                                        : (product.uomConversions || []);
                                    if (variantUoms.length > 0) {
                                        handleAddToCart(product);
                                    } else {
                                        addToCart(v);
                                    }
                                }}
                            >
                                {v.variantValue || v.name.replace(`${product.name} - `, '')}
                            </button>
                        );
                    })}
                    {variants.length > 4 && (
                        <button
                            type="button"
                            disabled={isReadOnly}
                            className="text-[10px] text-muted-foreground hover:text-primary px-1 font-semibold hover:underline disabled:opacity-40 disabled:cursor-not-allowed"
                            onClick={(e) => {
                                e.stopPropagation();
                                if (isReadOnly) return;
                                handleAddToCart(product);
                            }}
                        >
                            +{variants.length - 4} more
                        </button>
                    )}
                </div>
            )}

            <CardFooter className="px-4 pb-4 pt-0 flex justify-between items-end mt-auto">
                <div className="flex flex-col">
                    <div className="flex items-baseline gap-1.5 flex-wrap">
                        <span className={cn("text-lg font-bold", hasDedicatedWholesale ? "text-primary" : "text-foreground dark:text-white")}>
                            <span className="mr-0.5">{currencySymbol}</span>{activeBasePrice.toLocaleString()}
                        </span>
                        {hasDedicatedWholesale && activeBasePrice !== product.price && (
                            <span className="text-[11px] line-through text-muted-foreground/70">
                                {currencySymbol}{product.price.toLocaleString()}
                            </span>
                        )}
                    </div>
                    <div className="flex items-center gap-1.5 flex-wrap">
                        {product.baseUnit && <span className="text-[10px] text-muted-foreground">{t('pos.perUnit', { unit: product.baseUnit })}</span>}
                        {hasDedicatedWholesale && (
                            <span className="text-[9px] font-bold uppercase tracking-wider px-1.5 py-0 rounded bg-orange-50 dark:bg-orange-950/50 text-orange-700 dark:text-orange-300 border border-orange-200 dark:border-orange-500/30">
                                {t('pos.wholesaleMode')}
                            </span>
                        )}
                    </div>
                </div>

                {hasVariants ? (
                    <Button 
                        size="sm" 
                        variant="outline" 
                        disabled={isReadOnly}
                        className="h-10 px-3 rounded-lg border-primary/30 text-primary hover:bg-primary/10 flex items-center gap-1.5 text-xs font-semibold shadow-2xs cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed" 
                        onClick={() => handleAddToCart(product)}
                    >
                        {renderCategoryIcon(industryConfig?.fastSwitcherIcon, 14)}
                        <span>{industryConfig?.cardActionLabel || 'Options'} ({variants.length})</span>
                    </Button>
                ) : product.uomConversions && product.uomConversions.length > 0 ? (
                    <DropdownMenu modal={false}>
                        <DropdownMenuTrigger asChild>
                            <Button
                                size="sm"
                                variant="outline"
                                disabled={isReadOnly}
                                title={t('pos.selectUnit')}
                                className={cn(
                                    "h-10 px-2.5 rounded-lg border-border/70 hover:border-primary/60 hover:bg-orange-50 dark:hover:bg-orange-950/30 hover:text-primary flex items-center gap-1.5 cursor-pointer transition-all disabled:opacity-40 disabled:cursor-not-allowed",
                                    isWholesale && "border-primary/40 bg-orange-50/50 dark:bg-orange-950/20"
                                )}
                            >
                                <PlusCircle className={cn("h-4 w-4", isWholesale ? "text-primary" : "text-foreground dark:text-white")} />
                                <span className="text-[11px] font-semibold">
                                    Units
                                </span>
                            </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" sideOffset={6} className="w-[290px] p-2 rounded-xl shadow-lg border-border/80 bg-popover">
                            <div className="px-2 py-1.5 flex items-center justify-between gap-2">
                                <div className="min-w-0">
                                    <p className="text-xs font-semibold text-foreground leading-none">{t('pos.selectUnit')}</p>
                                    {product.categoryType !== 'service' && (
                                        <p className="text-[11px] text-muted-foreground mt-1 truncate">
                                            {product.stock || 0} {product.baseUnit || t('pos.pcs')} in stock
                                            {(() => {
                                                const bd = formatStockBreakdown(product.stock || 0, product.baseUnit, product.uomConversions);
                                                return bd ? ` (${bd})` : '';
                                            })()}
                                        </p>
                                    )}
                                </div>
                                {isWholesaleEnabled && (
                                    <span className={cn(
                                        "text-[10px] font-semibold px-2 py-0.5 rounded-full border shrink-0",
                                        isWholesale
                                            ? "bg-orange-50 dark:bg-orange-950/50 text-orange-700 dark:text-orange-300 border-orange-200 dark:border-orange-500/30"
                                            : "bg-muted text-muted-foreground border-border/60"
                                    )}>
                                        {isWholesale ? t('pos.wholesaleMode') : t('pos.retailMode')}
                                    </span>
                                )}
                            </div>
                            <DropdownMenuSeparator className="my-1.5" />
                            <div className="space-y-1">
                                {(() => {
                                    const baseUnitName = product.baseUnit || t('pos.piece');
                                    const baseLabel = /^\d/.test(baseUnitName.trim()) ? baseUnitName : `1 ${baseUnitName}`;
                                    const retailBasePrice = product.price;
                                    const savings = isWholesale ? retailBasePrice - activeBasePrice : 0;
                                    return (
                                        <DropdownMenuItem
                                            disabled={isReadOnly}
                                            onSelect={() => {
                                                if (isReadOnly) return;
                                                handleAddToCart(product);
                                            }}
                                            className="cursor-pointer rounded-lg px-2.5 py-2 flex items-center justify-between gap-3 border border-transparent hover:border-orange-200 dark:hover:border-orange-500/30 hover:bg-orange-50 focus:bg-orange-50 dark:hover:bg-orange-950/40 dark:focus:bg-orange-950/40 hover:text-foreground focus:text-foreground transition-colors"
                                        >
                                            <div className="flex flex-col min-w-0">
                                                <span className="text-xs font-semibold text-foreground truncate">{baseLabel}</span>
                                                <span className="text-[11px] text-muted-foreground">Single unit</span>
                                            </div>
                                            <div className="flex flex-col items-end shrink-0">
                                                <span className={cn(
                                                    "text-xs font-bold tabular-nums",
                                                    savings > 0 ? "text-primary" : "text-foreground"
                                                )}>
                                                    {currencySymbol}{activeBasePrice.toLocaleString()}
                                                </span>
                                                {savings > 0 && (
                                                    <span className="text-[10px] font-medium text-orange-600 dark:text-orange-400 tabular-nums">
                                                        Save {currencySymbol}{savings.toLocaleString()}
                                                    </span>
                                                )}
                                            </div>
                                        </DropdownMenuItem>
                                    );
                                })()}
                                {product.uomConversions.map((uom) => {
                                    const unit = uom.unitName;
                                    const label = /^\d/.test(unit.trim()) ? unit : `1 ${unit}`;
                                    const mult = normalizeMultiplier(uom.multiplier);
                                    const activeUnitPrice = resolveCatalogUnitPrice(product, uom.unitName, mult, pricingTier);
                                    const retailUnitPrice = resolveCatalogUnitPrice(product, uom.unitName, mult, 'retail');
                                    const perBase = mult > 0 ? Math.round((activeUnitPrice / mult) * 100) / 100 : activeUnitPrice;
                                    const savings = isWholesale ? retailUnitPrice - activeUnitPrice : 0;
                                    const baseLabel = product.baseUnit || t('pos.pcs');
                                    return (
                                        <DropdownMenuItem
                                            key={uom.unitName}
                                            disabled={isReadOnly}
                                            onSelect={() => {
                                                if (isReadOnly) return;
                                                addToCart(product, uom.unitName, mult);
                                            }}
                                            className="cursor-pointer rounded-lg px-2.5 py-2 flex items-center justify-between gap-3 border border-transparent hover:border-orange-200 dark:hover:border-orange-500/30 hover:bg-orange-50 focus:bg-orange-50 dark:hover:bg-orange-950/40 dark:focus:bg-orange-950/40 hover:text-foreground focus:text-foreground transition-colors"
                                        >
                                            <div className="flex flex-col min-w-0">
                                                <span className="text-xs font-semibold text-foreground truncate">{label}</span>
                                                <span className="text-[11px] text-muted-foreground">
                                                    {mult} {baseLabel} · {currencySymbol}{perBase.toLocaleString()}/{baseLabel}
                                                </span>
                                            </div>
                                            <div className="flex flex-col items-end shrink-0">
                                                <span className={cn(
                                                    "text-xs font-bold tabular-nums",
                                                    savings > 0 ? "text-primary" : "text-foreground"
                                                )}>
                                                    {currencySymbol}{activeUnitPrice.toLocaleString()}
                                                </span>
                                                {savings > 0 && (
                                                    <span className="text-[10px] font-medium text-orange-600 dark:text-orange-400 tabular-nums">
                                                        Save {currencySymbol}{savings.toLocaleString()}
                                                    </span>
                                                )}
                                            </div>
                                        </DropdownMenuItem>
                                    );
                                })}
                            </div>
                        </DropdownMenuContent>
                    </DropdownMenu>
                ) : (
                    <Button size="icon" variant="outline" disabled={isReadOnly} className="h-11 w-11 rounded-lg border-border/50 hover:bg-orange-50 dark:hover:bg-orange-950/30 hover:border-primary/40 flex items-center justify-center cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed" onClick={() => handleAddToCart(product)}>
                        <PlusCircle className="h-6 w-6 text-foreground dark:text-white" />
                    </Button>
                )}
            </CardFooter>
        </Card>
    );
});

ProductItem.displayName = 'ProductItem';

const CartItemRow = ({ item, cartItemId, masterProduct, currencySymbol, updateQuantity, removeFromCart, updateCartItemPrice, t, allowPosPriceOverride, allowCostPriceOverride, isReadOnly }: any) => {
    const lineMultiplier = normalizeMultiplier(item.multiplier);
    const catalogUnitCost = resolveUomCost(item.product.costPrice ?? masterProduct?.costPrice ?? 0, lineMultiplier);
    const baseCostPrice = item.costPriceOverride ?? catalogUnitCost;
    const unitLabel = item.unit || item.product.baseUnit || 'Unit';

    const safeUnitPrice = Number.isFinite(Number(item?.product?.price)) ? Number(item.product.price) : 0;
    const safeQty = Number.isFinite(Number(item?.quantity)) ? Number(item.quantity) : 0;
    const [isEditingPrice, setIsEditingPrice] = React.useState(false);
    const [editSalePrice, setEditSalePrice] = React.useState(safeUnitPrice.toString());
    const [editCostPrice, setEditCostPrice] = React.useState(baseCostPrice.toString());
    const [editOverrideNote, setEditOverrideNote] = React.useState(item.priceOverrideNote ?? '');
    const [qtyDraft, setQtyDraft] = React.useState<string | null>(null);

    React.useEffect(() => {
        if (isEditingPrice) {
            setEditSalePrice(safeUnitPrice.toString());
            setEditCostPrice(baseCostPrice.toString());
            setEditOverrideNote(item.priceOverrideNote ?? '');
        }
    }, [isEditingPrice, safeUnitPrice, baseCostPrice, item.priceOverrideNote]);

    const handleSavePrices = () => {
        const parsedSale = parseFloat(editSalePrice);
        const parsedCost = parseFloat(editCostPrice);

        const newSalePrice = (!isNaN(parsedSale) && parsedSale >= 0 && allowPosPriceOverride) ? parsedSale : undefined;
        const newCostPrice = (!isNaN(parsedCost) && parsedCost >= 0) ? parsedCost : undefined;

        updateCartItemPrice(
            cartItemId,
            newSalePrice,
            newCostPrice,
            editOverrideNote.trim() || undefined
        );
        setIsEditingPrice(false);
    };

    const currentSale = parseFloat(editSalePrice) || 0;
    const currentCost = parseFloat(editCostPrice) || 0;
    const unitProfit = currentSale - currentCost;
    const marginPercent = currentSale > 0 ? ((unitProfit / currentSale) * 100).toFixed(1) : '0';
    const canEditAny = (allowPosPriceOverride || allowCostPriceOverride) && !isReadOnly;

    return (
        <div className="flex justify-between items-center py-1">
            <div className="flex-1 me-4">
                <p className="font-medium text-sm line-clamp-1">
                    {item.product.name}
                    {item.unit && <Badge variant="secondary" className="ms-2 text-[10px] py-0 h-4">{item.unit}</Badge>}
                    {item.priceTier === 'wholesale' && (
                        <Badge variant="outline" className="ms-1.5 text-[9px] py-0 h-4 border-orange-200 dark:border-orange-500/30 bg-orange-50 dark:bg-orange-950/50 text-orange-700 dark:text-orange-300">
                            {t('pos.wholesaleMode')}
                        </Badge>
                    )}
                </p>
                {canEditAny ? (
                    <Dialog open={isEditingPrice} onOpenChange={setIsEditingPrice}>
                        <DialogTrigger asChild>
                            <p className="text-xs text-muted-foreground hover:text-primary cursor-pointer transition-colors flex items-center gap-1 group">
                                <span className="underline decoration-dotted underline-offset-2 flex items-center">
                                    {item.isPriceOverride && item.originalPrice !== undefined && Number.isFinite(item.originalPrice) && (
                                        <span className="line-through text-muted-foreground/60 mr-1.5 text-[10px]">
                                            {currencySymbol}{(item.originalPrice * safeQty).toLocaleString()}
                                        </span>
                                    )}
                                    <span className="mr-0.5 font-medium">{currencySymbol}</span>
                                    <span className="font-medium">{(safeUnitPrice * safeQty).toLocaleString()}</span>
                                </span>
                                {(item.isPriceOverride || item.costPriceOverride !== undefined) && (
                                    <span className="text-[9px] text-orange-600 bg-orange-100 dark:bg-orange-900/30 px-1 py-0 rounded flex items-center font-bold tracking-tight uppercase">
                                        (Override)
                                    </span>
                                )}
                            </p>
                        </DialogTrigger>
                        <DialogContent className="sm:max-w-[400px]">
                            <DialogHeader>
                                <DialogTitle>Override Price & Cost</DialogTitle>
                                <p className="text-xs text-muted-foreground">Adjust selling price or cost price for this specific transaction to track profit accurately.</p>
                            </DialogHeader>
                            <div className="grid gap-4 py-3">
                                <div className="grid gap-1.5">
                                    <div className="flex justify-between items-center text-xs">
                                        <Label htmlFor="salePrice" className="font-semibold">Selling Price ({unitLabel})</Label>
                                        <span className="text-muted-foreground">Orig: {currencySymbol}{(Number.isFinite(Number(item.originalPrice)) ? Number(item.originalPrice) : safeUnitPrice).toLocaleString()}</span>
                                    </div>
                                    <div className="relative">
                                        <span className="absolute left-3 top-2.5 text-muted-foreground text-sm">{currencySymbol}</span>
                                        <Input
                                            id="salePrice"
                                            type="number"
                                            step="0.01"
                                            className="pl-8 text-sm"
                                            value={editSalePrice}
                                            onChange={(e) => setEditSalePrice(e.target.value)}
                                            disabled={!allowPosPriceOverride}
                                            min="0"
                                            placeholder="Enter selling price"
                                        />
                                    </div>
                                </div>

                                <div className="grid gap-1.5">
                                    <div className="flex justify-between items-center text-xs">
                                        <Label htmlFor="costPrice" className="font-semibold">Cost Price ({unitLabel})</Label>
                                        <span className="text-muted-foreground">Orig: {currencySymbol}{catalogUnitCost.toLocaleString()}</span>
                                    </div>
                                    <div className="relative">
                                        <span className="absolute left-3 top-2.5 text-muted-foreground text-sm">{currencySymbol}</span>
                                        <Input
                                            id="costPrice"
                                            type="number"
                                            step="0.01"
                                            className="pl-8 text-sm"
                                            value={editCostPrice}
                                            onChange={(e) => setEditCostPrice(e.target.value)}
                                            min="0"
                                            placeholder="Enter cost price"
                                        />
                                    </div>
                                </div>

                                <div className={`flex items-center justify-between p-3 rounded-lg border text-xs ${unitProfit >= 0 ? 'bg-emerald-500/10 border-emerald-500/20 text-emerald-700 dark:text-emerald-400' : 'bg-rose-500/10 border-rose-500/20 text-rose-700 dark:text-rose-400'}`}>
                                    <div>
                                        <p className="font-medium uppercase text-[10px] tracking-wider opacity-80">Unit Profit</p>
                                        <p className="text-base font-bold">{currencySymbol}{unitProfit.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</p>
                                    </div>
                                    <div className="text-right">
                                        <p className="font-medium uppercase text-[10px] tracking-wider opacity-80">Margin</p>
                                        <p className="text-base font-bold">{marginPercent}%</p>
                                    </div>
                                </div>

                                <div className="grid gap-1.5">
                                    <Label htmlFor="overrideNote" className="text-xs font-semibold">Override Note (Optional)</Label>
                                    <Textarea
                                        id="overrideNote"
                                        placeholder="Reason for price change (e.g., VIP discount, clearance)"
                                        className="h-16 text-xs resize-none"
                                        value={editOverrideNote}
                                        onChange={(e) => setEditOverrideNote(e.target.value)}
                                    />
                                </div>
                            </div>
                            <DialogFooter>
                                <Button variant="outline" size="sm" onClick={() => setIsEditingPrice(false)}>Cancel</Button>
                                <Button size="sm" onClick={handleSavePrices}>{t('common.save') || "Save Changes"}</Button>
                            </DialogFooter>
                        </DialogContent>
                    </Dialog>
                ) : (
                    <p className="text-xs text-muted-foreground flex items-center gap-1 group">
                        <span className="flex items-center">
                            {item.isPriceOverride && item.originalPrice !== undefined && Number.isFinite(item.originalPrice) && (
                                <span className="line-through text-muted-foreground/60 mr-1.5 text-[10px]">
                                    {currencySymbol}{(item.originalPrice * safeQty).toLocaleString()}
                                </span>
                            )}
                            <span className="mr-0.5 font-medium">{currencySymbol}</span>
                            <span className="font-medium">{(safeUnitPrice * safeQty).toLocaleString()}</span>
                        </span>
                        {item.isPriceOverride && (
                            <span className="text-[9px] text-orange-600 bg-orange-100 dark:bg-orange-900/30 px-1 py-0 rounded flex items-center font-bold tracking-tight uppercase">
                                (Override)
                            </span>
                        )}
                    </p>
                )}
                {lineMultiplier > 1 && (
                    <p className="text-[10px] text-muted-foreground mt-0.5 tabular-nums">
                        {item.quantity} {item.unit || unitLabel} = <span className="font-semibold text-foreground/80">{(item.quantity * lineMultiplier).toLocaleString()} {item.product.baseUnit || t('pos.pcs')}</span>
                    </p>
                )}
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
                <div className="inline-flex items-center rounded-lg border bg-background overflow-hidden shadow-xs">
                    <button
                        type="button"
                        aria-label="Decrease quantity"
                        disabled={isReadOnly}
                        onClick={() => {
                            setQtyDraft(null);
                            updateQuantity(cartItemId, item.quantity - 1);
                        }}
                        className="h-8 w-8 inline-flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-muted active:bg-muted/80 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                    >
                        <Minus className="h-3.5 w-3.5" />
                    </button>
                    <Input
                        type="number"
                        inputMode="numeric"
                        aria-label="Quantity"
                        value={qtyDraft !== null ? qtyDraft : item.quantity}
                        onFocus={(e) => {
                            setQtyDraft(String(item.quantity));
                            e.currentTarget.select();
                        }}
                        onChange={(e) => {
                            const raw = e.target.value;
                            setQtyDraft(raw);
                            const parsed = parseInt(raw, 10);
                            if (!Number.isNaN(parsed) && parsed >= 1) {
                                updateQuantity(cartItemId, parsed);
                            }
                        }}
                        onBlur={() => {
                            if (qtyDraft !== null) {
                                const parsed = parseInt(qtyDraft, 10);
                                if (!Number.isNaN(parsed) && parsed <= 0) {
                                    updateQuantity(cartItemId, 0);
                                }
                                setQtyDraft(null);
                            }
                        }}
                        onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                                e.currentTarget.blur();
                            }
                        }}
                        className="w-11 h-8 px-1 border-0 border-x rounded-none bg-transparent text-center text-sm font-semibold tabular-nums focus-visible:ring-0 focus-visible:ring-offset-0 focus-visible:bg-primary/5 disabled:opacity-50 [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                        min="1"
                        disabled={isReadOnly}
                    />
                    <button
                        type="button"
                        aria-label="Increase quantity"
                        disabled={isReadOnly}
                        onClick={() => {
                            setQtyDraft(null);
                            updateQuantity(cartItemId, item.quantity + 1);
                        }}
                        className="h-8 w-8 inline-flex items-center justify-center text-primary hover:bg-primary/10 active:bg-primary/20 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                    >
                        <Plus className="h-3.5 w-3.5" />
                    </button>
                </div>
                <Button size="icon" variant="ghost" className="h-8 w-8 shrink-0 disabled:opacity-40" onClick={() => removeFromCart(cartItemId)} disabled={isReadOnly}>
                    <Trash2 className="h-4 w-4 text-destructive" />
                </Button>
            </div>
        </div>
    );
};

const CartContents = () => {
    const {
        cart,
        products,
        removeFromCart,
        updateQuantity,
        updateCartItemPrice,
        subtotal,
        currencySymbol,
        clearCart,
        holdCurrentSale,
        heldSales,
        resumeHeldSale,
        deleteHeldSale,
        business,
        currentUserProfile
    } = usePOS();
    const productById = React.useMemo(() => {
        const map = new Map<string, Product>();
        (products || []).forEach((p) => {
            if (p?.id) map.set(p.id, p);
        });
        return map;
    }, [products]);
    const { t } = useI18n();

    const isReadOnly = business ? isCoreFeatureBlocked(business) : false;
    const isAdmin = isBusinessAdminOrOwner(currentUserProfile, business?.ownerId);
    const canOverridePrice = hasUserPermission(currentUserProfile, 'override_prices', {
        businessOwnerId: business?.ownerId,
        storeSettingFallback: business?.settings?.allowPosPriceOverride === true,
    });
    const canOverrideCostPrice = isAdmin;

    // Suppress SSR/client hydration mismatch: cart is read from localStorage which
    // doesn't exist on the server. Render a neutral placeholder until mounted.
    const [isMounted, setIsMounted] = React.useState(false);
    React.useEffect(() => { setIsMounted(true); }, []);

    if (!isMounted) {
        return (
            <div className="flex flex-col items-center justify-center text-center text-muted-foreground p-8">
                <ShoppingCart className="h-12 w-12 opacity-20" />
            </div>
        );
    }

    return (
        <>
            {cart.length === 0 ? (
                <div className="flex flex-col items-center justify-center text-center text-muted-foreground p-8">
                    <ShoppingCart className="h-12 w-12" />
                    <p className="mt-4">{t('pos.cartEmpty')}</p>
                </div>
            ) : (
                <div className="space-y-4">
                    <div className="flex justify-between items-center mb-2">
                        <div className="flex gap-2">
                            <Button
                                variant="outline"
                                size="sm"
                                onClick={() => holdCurrentSale()}
                                disabled={isReadOnly}
                                className="h-8 gap-1.5 px-2 text-xs font-medium border-dashed disabled:opacity-40"
                            >
                                <Archive className="h-3.5 w-3.5" />
                                {t('pos.hold')}
                            </Button>
                        </div>
                        <Button
                            variant="ghost"
                            size="sm"
                            onClick={clearCart}
                            disabled={isReadOnly}
                            className="text-destructive hover:text-destructive hover:bg-destructive/10 h-8 gap-1.5 px-2 text-xs font-medium disabled:opacity-40"
                        >
                            <Trash2 className="h-3.5 w-3.5" />
                            {t('pos.clearCart')}
                        </Button>
                    </div>
                    {cart.map(item => {
                        const cartItemId = getCartItemId(item);
                        const masterProduct = productById.get(item.product.parentId || item.product.id);
                        return (
                            <CartItemRow
                                key={cartItemId}
                                item={item}
                                cartItemId={cartItemId}
                                masterProduct={masterProduct}
                                currencySymbol={currencySymbol}
                                updateQuantity={updateQuantity}
                                removeFromCart={removeFromCart}
                                updateCartItemPrice={updateCartItemPrice}
                                t={t}
                                allowPosPriceOverride={canOverridePrice}
                                allowCostPriceOverride={canOverrideCostPrice}
                                isReadOnly={isReadOnly}
                            />
                        );
                    })}
                </div>
            )}
        </>
    );
};


export default function SelectProductsPage() {
    const {
        cart,
        pricingTier,
        setPricingTier,
        isWholesaleEnabled,
        canUseWholesalePricing,
        addToCart,
        subtotal,
        currencySymbol,
        products,
        isLoading: isPosLoading,
        business,
        searchProducts,
        searchProductsByField,
        findProductBySku,
        fetchMoreProducts,
        isSyncing,
        isFullSyncingProducts,
        isProductCatalogPending,
        productSyncError,
        isCatalogUnverified,
        retryProductSync,
        currentUserProfile,
        heldSales,
        resumeHeldSale,
        deleteHeldSale,
        holdCurrentSale
    } = usePOS();
    const router = useRouter();
    const { toast } = useToast();
    const { t } = useI18n();

    const isReadOnly = business ? isCoreFeatureBlocked(business) : false;
    const [searchTerm, setSearchTerm] = React.useState('');
    const deferredSearchTerm = React.useDeferredValue(searchTerm);
    const searchInputRef = React.useRef<HTMLInputElement | null>(null);
    const [categoryFilter, setCategoryFilter] = React.useState('all');
    const [unitFilter, setUnitFilter] = React.useState('all');
    const [categorySearch, setCategorySearch] = React.useState('');
    const [columns, setColumns] = React.useState<'auto' | '3' | '4' | '5' | '6'>('4');

    const availableCategories = React.useMemo(() => {
        const seen = new Map<string, string>();
        const add = (raw?: string | null) => {
            const trimmed = (raw || '').trim();
            if (!trimmed) return;
            const key = trimmed.toLowerCase();
            if (!seen.has(key)) seen.set(key, trimmed);
        };
        (business?.settings?.productCategories || []).forEach(add);
        (products || []).forEach((p) => {
            if (p && !p.parentId && !p.isArchived) add(p.category);
        });
        return Array.from(seen.values());
    }, [business?.settings?.productCategories, products]);

    const availableUnits = React.useMemo(
        () => extractAvailableUnits(products),
        [products],
    );

    const activePosFilterCount = (categoryFilter !== 'all' ? 1 : 0) + (unitFilter !== 'all' ? 1 : 0);

    const filteredDropdownCategories = React.useMemo(() => {
        const q = categorySearch.trim().toLowerCase();
        if (!q) return availableCategories;
        return availableCategories.filter((cat) => cat.toLowerCase().includes(q));
    }, [availableCategories, categorySearch]);
    
    const gridClassName = React.useMemo(() => {
        switch (columns) {
            case '3': return 'grid grid-cols-2 sm:grid-cols-3 gap-3.5 w-full';
            case '4': return 'grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3.5 w-full';
            case '5': return 'grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3.5 w-full';
            case '6': return 'grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-3.5 w-full';
            default: return 'grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6 gap-3.5 w-full';
        }
    }, [columns]);

    const [isNavigating, setIsNavigating] = React.useState(false);
    const [isScannerOpen, setIsScannerOpen] = React.useState(false);
    const [isVisionScannerOpen, setIsVisionScannerOpen] = React.useState(false);
    
    // Custom drag resize logic for the cart
    const [cartWidth, setCartWidth] = React.useState(350);
    const [isDragging, setIsDragging] = React.useState(false);

    React.useEffect(() => {
        const handleMouseMove = (e: MouseEvent) => {
            if (!isDragging) return;
            // Calculate new width based on distance from right edge
            const newWidth = window.innerWidth - e.clientX;
            // Constrain width between 280px and 60% of the screen
            setCartWidth(Math.max(280, Math.min(newWidth, window.innerWidth * 0.6)));
        };

        const handleMouseUp = () => {
            if (isDragging) setIsDragging(false);
        };

        if (isDragging) {
            window.addEventListener('mousemove', handleMouseMove);
            window.addEventListener('mouseup', handleMouseUp);
            // Prevent text selection while dragging
            document.body.style.userSelect = 'none';
        } else {
            document.body.style.userSelect = '';
        }

        return () => {
            window.removeEventListener('mousemove', handleMouseMove);
            window.removeEventListener('mouseup', handleMouseUp);
            document.body.style.userSelect = '';
        };
    }, [isDragging]);


    const [previewImage, setPreviewImage] = React.useState<{ src: string, alt: string } | null>(null);


    // Subscription status is now managed by the background glassmorphism overlay in layout.tsx.

    const [isFetchingMore, setIsFetchingMore] = React.useState(false);
    const [hasMore, setHasMore] = React.useState(products ? products.length >= 50 : true);

    const isNative = typeof window !== 'undefined' && (window as any).__TAURI_INTERNALS__;
    /*
     * The grid keeps its skeleton until the catalogue is genuinely resolved.
     *
     * `isProductCatalogPending` is the context's single answer to "still coming?"
     * — it stays true through the local-mirror hydration, the full sync and the
     * gap before a scheduled retry, and it goes false only on a completed sync, a
     * recorded failure, or going offline. The old rule inferred loading from
     * `isPosLoading`, which resolved as soon as a sync *finished in any way*
     * including a failure, so a shop with a full catalogue dropped straight
     * through to "No products found".
     *
     * `products.length === 0` deliberately does not appear here on its own: it
     * cannot tell an empty shop from a catalogue that never arrived, and that
     * conflation is the bug.
     */
    const isLoading = isProductCatalogPending ||
        ((isPosLoading || (!isNative && isFullSyncingProducts)) && (!products || products.length === 0));

    /**
     * The grid is empty because the catalogue could not be loaded, not because the
     * shop has nothing.
     *
     * This tested `!!productSyncError`, which misses the case that actually reached
     * users: a shell pinned offline by a bad OS connectivity flag has no *recorded*
     * error — it simply never got to sync — so the till fell through to "No products
     * found" with a cashier standing at it. `isCatalogUnverified` covers both, and
     * `productSyncError` is passed on to `<CatalogUnavailable />` to pick the wording.
     *
     * Note that `isCatalogUnverified` is now false once the server has answered
     * "no products" for this shop, so a shop that genuinely has none gets the
     * empty state below rather than this one — which is what a brand-new shop
     * should see, and what it was not seeing.
     */
    const isCatalogUnavailable = !isLoading && isCatalogUnverified && (!products || products.length === 0);

    /** A search, category, or unit is narrowing the grid, so "nothing here" is about the filter. */
    const isFiltered = !!searchTerm || categoryFilter !== 'all' || unitFilter !== 'all';

    /*
     * Same fallback as the Inventory page: an explicit permission wins, otherwise
     * the role decides. A cashier without it must not be shown "Add Product" —
     * `/inventory/add` redirects them straight back out again.
     */
    const canManageStock = currentUserProfile?.permissions?.manage_inventory
        ?? (currentUserProfile?.role === 'admin' || currentUserProfile?.role === 'manager');

    const performManualSearch = () => {
        if (!searchTerm.trim()) return;

        const scanMatch = findProductByScanCode(products, searchTerm);
        const exactMatch =
            scanMatch?.product ||
            products?.find(p =>
                p.sku?.toLowerCase() === searchTerm.trim().toLowerCase() ||
                p.name.toLowerCase() === searchTerm.trim().toLowerCase()
            );

        if (exactMatch) {
            if (exactMatch.isArchived) {
                toast({
                    variant: "destructive",
                    title: "Product Discontinued / Archived",
                    description: `${exactMatch.name} is archived. Restore it in Inventory to sell.`
                });
                return;
            }
            if (scanMatch?.uom) {
                addToCart(
                    exactMatch,
                    scanMatch.uom.unitName,
                    normalizeMultiplier(scanMatch.uom.multiplier),
                );
                setSearchTerm('');
                toast({
                    title: t('pos.addedToCart'),
                    description: formatCartItemDisplayName(exactMatch.name, scanMatch.uom.unitName),
                });
                return;
            }
            const childVariants = products?.filter(p => p.parentId === exactMatch.id) || [];
            if (childVariants.length > 0) {
                setVariantParent(exactMatch);
                setSearchTerm('');
                return;
            }
            addToCart(exactMatch);
            setSearchTerm('');
            toast({
                title: t('pos.addedToCart'),
                description: exactMatch.name
            });
        }
    };


    const productSearchIndex = React.useMemo(
        () => buildProductSearchIndex(products),
        [products],
    );

    const baseSellableProducts = React.useMemo(
        () => (products || []).filter((p) => !p.parentId && !p.isArchived),
        [products],
    );

    const filteredProducts = React.useMemo(() => {
        let base = baseSellableProducts;

        if (categoryFilter !== 'all') {
            const target = categoryFilter.trim().toLowerCase();
            base = base.filter((p) => (p.category || '').trim().toLowerCase() === target);
        }

        if (unitFilter !== 'all') {
            base = base.filter((p) => productMatchesUnitFilter(p, unitFilter));
        }

        const prepared = prepareSearchQuery(deferredSearchTerm);
        if (prepared) {
            base = base.filter((p) => matchesIndexedProduct(productSearchIndex, p, prepared));
        }

        return base;
    }, [baseSellableProducts, productSearchIndex, deferredSearchTerm, categoryFilter, unitFilter]);

    // Reset visible window when search/category/unit changes so clearing a search (e.g.
    // pressing Backspace on a 1,600+ SKU catalog) mounts only the first page instead
    // of blocking the UI thread mounting thousands of cards at once.
    const {
        visibleItems: visibleProducts,
        hasMore: hasMoreProducts,
        loadMore: loadMoreProducts,
        sentinelRef: loadMoreSentinelRef,
    } = useIncrementalList(filteredProducts, {
        initialCount: POS_INITIAL_RENDER_COUNT,
        step: POS_LOAD_MORE_STEP,
        resetKey: `${deferredSearchTerm}|${categoryFilter}|${unitFilter}`,
    });



    const industryConfig = React.useMemo(() => {
        return getIndustryConfig(business?.settings?.industry || (business as any)?.category);
    }, [business]);

    const isFashion = React.useMemo(() => {
        return isFashionIndustry(business?.settings?.industry || (business as any)?.category);
    }, [business]);

    const productVariants = React.useMemo(() => {
        const map = new Map<string, Product[]>();
        (products || []).forEach(p => {
            if (p.parentId) {
                const list = map.get(p.parentId) || [];
                list.push(p);
                map.set(p.parentId, list);
            }
        });
        return map;
    }, [products]);

    const [variantParent, setVariantParent] = React.useState<Product | null>(null);

    const handlePreviewImage = React.useCallback((src: string, alt: string) => {
        setPreviewImage({ src, alt });
    }, []);

    const handleAddToCart = React.useCallback((product: Product) => {
        if (isReadOnly) {
            toast({
                title: "Plan Expired",
                description: "Your 30-day trial or plan has ended. Please upgrade your plan to record new sales.",
                variant: "destructive"
            });
            return;
        }
        const childVariants = productVariants.get(product.id);
        if (childVariants && childVariants.length > 0) {
            setVariantParent(product);
        } else {
            addToCart(product);
        }
    }, [addToCart, productVariants, isReadOnly, toast]);

    const handleVisionProductSelect = React.useCallback((product: Product) => {
        if (isReadOnly) {
            toast({
                title: "Plan Expired",
                description: "Your 30-day trial or plan has ended. Please upgrade your plan to record new sales.",
                variant: "destructive"
            });
            return;
        }

        if (product.isArchived) {
            toast({
                variant: "destructive",
                title: "Product Discontinued / Archived",
                description: `${product.name} is archived. Restore it in Inventory to sell.`
            });
            return;
        }

        handleAddToCart(product);
        toast({
            title: "Added via AI Vision",
            description: `${product.name} added to cart`,
        });
    }, [handleAddToCart, isReadOnly, toast]);

    const handleScan = (sku: string) => {
        if (isReadOnly) {
            toast({
                title: "Plan Expired",
                description: "Your 30-day trial or plan has ended. Please upgrade your plan to record new sales.",
                variant: "destructive"
            });
            return;
        }
        const scanMatch = findProductByScanCode(products, sku);
        const product = scanMatch?.product;

        if (product) {
            if (product.isArchived) {
                toast({
                    variant: "destructive",
                    title: "Product Discontinued / Archived",
                    description: `${product.name} is archived. Restore it in Inventory to sell.`
                });
                return;
            }
            if (scanMatch?.uom) {
                addToCart(
                    product,
                    scanMatch.uom.unitName,
                    normalizeMultiplier(scanMatch.uom.multiplier),
                );
                toast({
                    title: t('pos.productAdded'),
                    description: t('pos.productAddedDescription', { name: formatCartItemDisplayName(product.name, scanMatch.uom.unitName) }),
                });
                setIsScannerOpen(false);
                return;
            }
            const childVariants = products?.filter(p => p.parentId === product.id) || [];
            if (childVariants.length > 0) {
                setVariantParent(product);
                setIsScannerOpen(false);
                return;
            }
            addToCart(product);
            toast({
                title: t('pos.productAdded'),
                description: t('pos.productAddedDescription', { name: product.name }),
            });
            setIsScannerOpen(false);
        } else {
            toast({
                variant: "destructive",
                title: t('pos.productNotFound'),
                description: t('pos.productNotFoundDescription', { sku }),
            });
        }
    };


    const handleNext = () => {
        if (isReadOnly) {
            toast({
                title: "Plan Expired",
                description: "Your 30-day trial or plan has ended. Please upgrade your plan to record new sales.",
                variant: "destructive"
            });
            return;
        }
        setIsNavigating(true);
        router.push('/sales/pos/customer');
    };

    return (
        <div className="flex flex-col md:flex-row w-full gap-4 md:gap-4">
            <div className="flex-1 min-w-0 pr-0 md:pr-2">
                <div className="flex flex-col mb-4 gap-2 sticky top-0 bg-background py-2 z-10 border-b">
                    <div className="flex flex-wrap items-center gap-2">
                        <div className="relative flex-1 min-w-[180px] group">
                            <Search className="absolute start-2.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground group-focus-within:text-primary transition-colors pointer-events-none" />
                            <Input
                                ref={searchInputRef}
                                placeholder={t('pos.searchNameOrSku')}
                                className="ps-8 pe-9 ring-offset-background focus-visible:ring-primary h-11"
                                value={searchTerm}
                                onChange={(e) => setSearchTerm(e.target.value)}
                                onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                        performManualSearch();
                                    } else if (e.key === 'Escape' && searchTerm) {
                                        e.preventDefault();
                                        setSearchTerm('');
                                    }
                                }}
                            />
                            {searchTerm && (
                                <button
                                    type="button"
                                    aria-label={t('pos.clearSearch')}
                                    onClick={() => {
                                        setSearchTerm('');
                                        searchInputRef.current?.focus();
                                    }}
                                    className="absolute end-2 top-1/2 -translate-y-1/2 h-7 w-7 rounded-md inline-flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-muted transition-colors cursor-pointer"
                                >
                                    <X className="h-3.5 w-3.5" />
                                </button>
                            )}
                        </div>
                        {/* 1-Click Retail <-> Wholesale Mode Switcher (opt-in via Settings -> Appearance) */}
                        {isWholesaleEnabled && (
                        <div
                            role="radiogroup"
                            aria-label={t('pos.pricingModeLabel')}
                            className="inline-flex items-center rounded-lg border bg-muted/40 p-0.5 h-11 shrink-0"
                        >
                            <button
                                type="button"
                                role="radio"
                                aria-checked={pricingTier === 'retail'}
                                disabled={isReadOnly}
                                onClick={() => setPricingTier('retail')}
                                className={cn(
                                    "inline-flex items-center gap-1.5 px-3 h-9 rounded-md text-xs font-semibold transition-all cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed",
                                    pricingTier === 'retail'
                                        ? "bg-background text-foreground shadow-sm border border-border/60"
                                        : "text-muted-foreground hover:text-foreground"
                                )}
                            >
                                <Store className="h-3.5 w-3.5" />
                                <span>{t('pos.retailMode')}</span>
                            </button>
                            <button
                                type="button"
                                role="radio"
                                aria-checked={pricingTier === 'wholesale'}
                                disabled={isReadOnly || !canUseWholesalePricing}
                                title={!canUseWholesalePricing ? t('pos.wholesaleRestrictedHint') : t('pos.switchToWholesaleHint')}
                                onClick={() => setPricingTier('wholesale')}
                                className={cn(
                                    "inline-flex items-center gap-1.5 px-3 h-9 rounded-md text-xs font-semibold transition-all cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed",
                                    pricingTier === 'wholesale'
                                        ? "bg-primary text-primary-foreground shadow-sm"
                                        : "text-muted-foreground hover:text-foreground"
                                )}
                            >
                                <Boxes className="h-3.5 w-3.5" />
                                <span>{t('pos.wholesaleMode')}</span>
                            </button>
                        </div>
                        )}
                        <Button
                            variant="secondary"
                            size="icon"
                            className="h-11 w-11 shrink-0 border shadow-sm hover:shadow-md transition-all active:scale-95"
                            onClick={performManualSearch}
                            aria-label={t('common.search')}
                        >
                            <Search className="h-4 w-4" />
                        </Button>
                        <Button
                            variant="outline"
                            size="icon"
                            className="h-11 w-11 md:hidden shrink-0 border-primary/20 text-primary hover:bg-primary/5"
                            onClick={() => setIsScannerOpen(true)}
                            aria-label={t('pos.scanBarcode')}
                        >
                            <QrCode className="h-6 w-6" />
                        </Button>
                        <Button
                            variant="outline"
                            size="icon"
                            className="h-11 w-11 shrink-0 border-orange-500/30 text-orange-600 dark:text-orange-400 bg-orange-500/5 hover:bg-orange-500/10"
                            onClick={() => setIsVisionScannerOpen(true)}
                            title="AI Visual Product Scanner"
                            aria-label="AI Visual Product Scanner"
                        >
                            <Sparkles className="h-5 w-5" />
                        </Button>
                        <DropdownMenu modal={false} onOpenChange={(open) => { if (!open) setCategorySearch(''); }}>
                            <DropdownMenuTrigger asChild>
                                <Button variant="outline" size="sm" className="h-11 gap-1.5 min-w-[44px]">
                                    <ListFilter className="h-4 w-4" />
                                    <span className="sr-only sm:not-sr-only">{t('inventory.filter')}</span>
                                    {activePosFilterCount > 0 && (
                                        <Badge variant="secondary" className="rounded-full h-5 w-5 p-0 flex items-center justify-center ms-1">
                                            {activePosFilterCount}
                                        </Badge>
                                    )}
                                </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end" className="w-56">
                                <DropdownMenuLabel>{t('inventory.filter')}</DropdownMenuLabel>
                                <DropdownMenuSeparator />
                                <DropdownMenuSub>
                                    <DropdownMenuSubTrigger className="flex items-center justify-between gap-2">
                                        <span>{t('inventory.category')}</span>
                                        {categoryFilter !== 'all' && (
                                            <span className="ms-auto text-[11px] font-medium text-primary truncate max-w-[90px]">
                                                {categoryFilter}
                                            </span>
                                        )}
                                    </DropdownMenuSubTrigger>
                                    <DropdownMenuSubContent className="w-60 p-0 overflow-hidden">
                                        {availableCategories.length > 6 && (
                                            <div className="p-2 pb-1.5 border-b">
                                                <div className="relative">
                                                    <Search className="absolute start-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
                                                    <Input
                                                        value={categorySearch}
                                                        onChange={(e) => setCategorySearch(e.target.value)}
                                                        onKeyDown={(e) => e.stopPropagation()}
                                                        placeholder={t('pos.searchCategories')}
                                                        className="h-8 ps-8 text-xs"
                                                    />
                                                </div>
                                            </div>
                                        )}
                                        <div className="max-h-72 overflow-y-auto p-1">
                                            <DropdownMenuRadioGroup value={categoryFilter} onValueChange={setCategoryFilter}>
                                                {!categorySearch.trim() && (
                                                    <DropdownMenuRadioItem value="all">{t('inventory.allCategories')}</DropdownMenuRadioItem>
                                                )}
                                                {filteredDropdownCategories.length > 0 ? (
                                                    filteredDropdownCategories.map(cat => (
                                                        <DropdownMenuRadioItem key={cat} value={cat} className="truncate">
                                                            {cat}
                                                        </DropdownMenuRadioItem>
                                                    ))
                                                ) : (
                                                    <p className="px-2 py-4 text-center text-xs text-muted-foreground">
                                                        {t('common.noResults')}
                                                    </p>
                                                )}
                                            </DropdownMenuRadioGroup>
                                        </div>
                                    </DropdownMenuSubContent>
                                </DropdownMenuSub>
                                <DropdownMenuSub>
                                    <DropdownMenuSubTrigger className="flex items-center justify-between gap-2">
                                        <span>Unit</span>
                                        {unitFilter !== 'all' && (
                                            <span className="ms-auto text-[11px] font-medium text-primary truncate max-w-[90px]">
                                                {unitFilter}
                                            </span>
                                        )}
                                    </DropdownMenuSubTrigger>
                                    <DropdownMenuSubContent className="w-52 max-h-72 overflow-y-auto">
                                        <DropdownMenuRadioGroup value={unitFilter} onValueChange={setUnitFilter}>
                                            <DropdownMenuRadioItem value="all">All Units</DropdownMenuRadioItem>
                                            {availableUnits.length > 0 ? (
                                                availableUnits.map((u) => (
                                                    <DropdownMenuRadioItem key={u} value={u} className="truncate">
                                                        {u}
                                                    </DropdownMenuRadioItem>
                                                ))
                                            ) : (
                                                <p className="px-2 py-3 text-center text-xs text-muted-foreground">
                                                    No units set yet
                                                </p>
                                            )}
                                        </DropdownMenuRadioGroup>
                                    </DropdownMenuSubContent>
                                </DropdownMenuSub>
                                {activePosFilterCount > 0 && (
                                    <>
                                        <DropdownMenuSeparator />
                                        <DropdownMenuItem
                                            onSelect={() => {
                                                setCategoryFilter('all');
                                                setUnitFilter('all');
                                            }}
                                            className="text-destructive focus:text-destructive focus:bg-destructive/10"
                                        >
                                            {t('inventory.clearFilters')}
                                        </DropdownMenuItem>
                                    </>
                                )}
                            </DropdownMenuContent>
                        </DropdownMenu>
                        <DropdownMenu modal={false}>
                            <DropdownMenuTrigger asChild>
                                <Button variant="outline" className="w-[160px] h-11 hidden lg:flex justify-between font-normal bg-background">
                                    <span className="flex items-center">
                                        <Columns className="h-4 w-4 me-2" />
                                        {columns === 'auto' ? 'Auto (Responsive)' : t('pos.columnsCount', { n: parseInt(columns) })}
                                    </span>
                                </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent className="w-[160px]">
                                <DropdownMenuItem onClick={() => setColumns('auto')}>
                                    <span className={columns === 'auto' ? 'font-semibold text-primary' : ''}>Auto (Responsive)</span>
                                </DropdownMenuItem>
                                <DropdownMenuSeparator />
                                <DropdownMenuItem onClick={() => setColumns('3')}>{t('pos.columnsCount', { n: 3 })}</DropdownMenuItem>
                                <DropdownMenuItem onClick={() => setColumns('4')}>{t('pos.columnsCount', { n: 4 })}</DropdownMenuItem>
                                <DropdownMenuItem onClick={() => setColumns('5')}>{t('pos.columnsCount', { n: 5 })}</DropdownMenuItem>
                                <DropdownMenuItem onClick={() => setColumns('6')}>{t('pos.columnsCount', { n: 6 })}</DropdownMenuItem>
                            </DropdownMenuContent>
                        </DropdownMenu>
                    </div>
                    <PosCategoryBar
                        categories={availableCategories}
                        selectedCategory={categoryFilter}
                        onSelectCategory={setCategoryFilter}
                        allItemsLabel={t('pos.allItems')}
                    />
                    {unitFilter !== 'all' && (
                        <div className="flex items-center gap-2 text-xs">
                            <Badge variant="secondary" className="gap-1 pe-1 bg-primary/10 text-primary border border-primary/25">
                                <span>Unit: {unitFilter}</span>
                                <button
                                    type="button"
                                    onClick={() => setUnitFilter('all')}
                                    className="hover:text-foreground rounded p-0.5 cursor-pointer"
                                    aria-label="Clear unit filter"
                                >
                                    <X className="h-3 w-3" />
                                </button>
                            </Badge>
                        </div>
                    )}
                    {isWholesaleEnabled && pricingTier === 'wholesale' && (
                        <div className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-lg bg-orange-50 dark:bg-orange-950/30 border border-orange-200 dark:border-orange-500/30 text-slate-800 dark:text-orange-200 text-xs">
                            <span className="flex items-center gap-1.5 font-medium">
                                <Boxes className="h-3.5 w-3.5 shrink-0 text-primary" />
                                <span>{t('pos.wholesaleActiveBanner')}</span>
                            </span>
                            <button
                                type="button"
                                onClick={() => setPricingTier('retail')}
                                className="text-[11px] font-semibold text-primary underline underline-offset-2 hover:opacity-80 shrink-0 cursor-pointer"
                            >
                                {t('pos.switchToRetail')}
                            </button>
                        </div>
                    )}
                    {isSyncing && (
                        <div className="flex items-center gap-2 ms-1">
                            <div className="w-1.5 h-1.5 rounded-full bg-primary animate-pulse" />
                            <span className="text-[10px] text-muted-foreground font-medium uppercase tracking-widest leading-none">{t('pos.globalCatalogSyncing')}</span>
                        </div>
                    )}
                </div>
                <div className="pb-24 md:pb-0">
                    {isLoading || products === null ? (
                        // Skeleton tiles rather than a spinner: on a first login the
                        // catalogue streams in from Firestore, and an empty grid used
                        // to read as "you have no products". Tiles in the grid's own
                        // shape say "these are loading" without claiming a count.
                        <div className={gridClassName}>
                            {Array.from({ length: 8 }).map((_, i) => (
                                <ProductCardSkeleton key={i} />
                            ))}
                        </div>
                    ) : (
                        <>
                            {filteredProducts && filteredProducts.length > 0 ? (
                                <div className="space-y-4">
                                    <div className={filteredProducts.length === 1 ? "flex w-full" : gridClassName}>
                                        {visibleProducts.map(product => (
                                            <div key={product.id} className={filteredProducts.length === 1 ? "w-[200px] sm:w-[250px]" : "w-full"}>
                                                <ProductItem
                                                    product={product}
                                                    currencySymbol={currencySymbol}
                                                    handleAddToCart={handleAddToCart}
                                                    addToCart={addToCart}
                                                    onPreview={handlePreviewImage}
                                                    variants={productVariants.get(product.id) ?? EMPTY_VARIANTS}
                                                    isFashion={isFashion}
                                                    industryConfig={industryConfig}
                                                    isReadOnly={isReadOnly}
                                                    pricingTier={pricingTier}
                                                    isWholesaleEnabled={isWholesaleEnabled}
                                                />
                                            </div>
                                        ))}
                                    </div>
                                    {hasMoreProducts && (
                                        <IncrementalListSentinel
                                            sentinelRef={loadMoreSentinelRef}
                                            visibleCount={visibleProducts.length}
                                            totalCount={filteredProducts.length}
                                            label="products"
                                            onLoadMore={loadMoreProducts}
                                            className="border-t-0"
                                        />
                                    )}
                                </div>
                            ) : isCatalogUnavailable ? (
                                /*
                                 * A load that failed is not a shop with no stock.
                                 *
                                 * This branch used to fall through to "No products found /
                                 * This category is currently empty", which told a cashier
                                 * standing at a till that their employer's catalogue was
                                 * empty and offered them an Add Product button they may not
                                 * even have permission to use. Name the actual reason and
                                 * give them the one action that helps.
                                 *
                                 * The drawing itself lives in `<CatalogUnavailable />`,
                                 * shared with the Inventory page. It was duplicated here,
                                 * and the copy in both copies told owners they lacked a
                                 * permission that does not exist — see
                                 * `src/lib/product-catalog-state.ts`.
                                 */
                                <CatalogUnavailable
                                    kind={productSyncError}
                                    onRetry={retryProductSync}
                                    messageClassName="max-w-[320px]"
                                />
                            ) : (
                                <div className="flex flex-col items-center justify-center p-12 text-center border-2 border-dashed rounded-lg min-h-[400px]">
                                    <Package className="h-16 w-16 text-muted-foreground opacity-30 mb-4" />
                                    <h3 className="text-xl font-semibold">
                                        {isFiltered ? t('pos.noProductsFound') : t('inventory.noProducts')}
                                    </h3>
                                    <p className="text-muted-foreground mt-2 mb-6 max-w-[280px] mx-auto">
                                        {/* `categoryEmpty` only applies when a category is actually
                                            selected. It used to be the fallback for *every* empty
                                            grid, so a shop with no products at all was told one of
                                            its categories was empty. */}
                                        {searchTerm
                                            ? t('pos.noProductsSearchHint', { term: searchTerm })
                                            : categoryFilter !== 'all'
                                                ? t('pos.categoryEmpty')
                                                : canManageStock
                                                    ? t('inventory.noProductsHint')
                                                    : t('pos.noProductsStaffHint')}
                                    </p>
                                    {searchTerm ? (
                                        <Button variant="outline" size="sm" onClick={() => { setSearchTerm(''); }}>
                                            {t('pos.clearSearch')}
                                        </Button>
                                    ) : (categoryFilter !== 'all' || unitFilter !== 'all') ? (
                                        <Button variant="outline" size="sm" onClick={() => { setCategoryFilter('all'); setUnitFilter('all'); }}>
                                            {t('inventory.clearFilters')}
                                        </Button>
                                    ) : canManageStock ? (
                                        <Button size="sm" asChild>
                                            <Link href="/inventory/add">
                                                <PlusCircle className="h-4 w-4 me-2" /> {t('inventory.addProduct')}
                                            </Link>
                                        </Button>
                                    ) : null}
                                </div>
                            )}

                            {/* Pagination removed as per user request for full catalog search */}
                        </>
                    )}
                </div>
            </div>


            {/* Draggable Divider (Desktop only) */}
            <div 
                className={cn(
                    "hidden md:flex w-2 -mx-1 cursor-col-resize items-center justify-center transition-colors rounded-full z-20 group hover:bg-primary/10",
                    isDragging && "bg-primary/20"
                )}
                onMouseDown={() => setIsDragging(true)}
            >
                <div className={cn(
                    "w-[2px] h-12 rounded-full transition-colors",
                    isDragging ? "bg-primary/50" : "bg-border group-hover:bg-primary/30"
                )} />
            </div>

            {/* Desktop Cart */}
            <div 
                className={cn("hidden md:block shrink-0 transition-[width] duration-75 ease-out", isDragging && "transition-none")} 
                style={{ width: `${cartWidth}px` }}
            >
                <Card className="sticky top-6 flex flex-col max-h-[calc(100vh-5rem)]">
                    <CardHeader className="flex flex-row items-center justify-between pb-3 gap-2 shrink-0">
                        <CardTitle className="flex items-center gap-2">
                            <ShoppingCart className="h-5 w-5" />
                            <span>{t('pos.cart')}</span>
                            {cart.length > 0 && (
                                <Badge variant="secondary" className="text-[11px] font-mono h-5 px-1.5">
                                    {cart.reduce((acc, item) => acc + item.quantity, 0)}
                                </Badge>
                            )}
                        </CardTitle>
                        {canUseWholesalePricing && (
                            <button
                                type="button"
                                disabled={isReadOnly}
                                onClick={() => setPricingTier(pricingTier === 'wholesale' ? 'retail' : 'wholesale')}
                                className={cn(
                                    "inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold border transition-all cursor-pointer disabled:opacity-40",
                                    pricingTier === 'wholesale'
                                        ? "bg-primary text-primary-foreground border-primary"
                                        : "bg-muted/50 text-muted-foreground border-border hover:text-foreground hover:bg-muted"
                                )}
                                title={pricingTier === 'wholesale' ? t('pos.switchToRetail') : t('pos.switchToWholesaleHint')}
                            >
                                {pricingTier === 'wholesale' ? <Boxes className="h-3 w-3" /> : <Store className="h-3 w-3" />}
                                <span>{pricingTier === 'wholesale' ? t('pos.wholesaleMode') : t('pos.retailMode')}</span>
                            </button>
                        )}
                    </CardHeader>
                    <CardContent className="flex-1 min-h-0 pb-3">
                        <RestaurantPosDiningBar disabled={isReadOnly} />
                        <ScrollArea className="h-[min(26rem,calc(100vh-19rem))] pe-3">
                            <CartContents />
                        </ScrollArea>
                    </CardContent>
                    <CardFooter className="flex-col gap-3 border-t bg-muted/20 pt-3.5 pb-4 shrink-0">
                        {cart.length > 0 && (
                            <div className="flex items-center justify-between w-full font-semibold text-base">
                                <span>{t('common.subtotal')}</span>
                                <span className="font-mono tabular-nums text-foreground">
                                    <span className="mr-0.5">{currencySymbol}</span>
                                    {(Number.isFinite(subtotal) ? subtotal : 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                </span>
                            </div>
                        )}
                        <Button className="w-full" onClick={handleNext} disabled={cart.length === 0 || isNavigating || isReadOnly}>
                            {isNavigating && <Loader2 className="me-2 h-4 w-4 animate-spin" />}
                            {t('pos.nextCustomer')}
                        </Button>
                    </CardFooter>
                </Card>
            </div>

            {/* Mobile Cart Sheet */}
            <div className="md:hidden">
                <Sheet>
                    <SheetTrigger asChild>
                        <Button variant="default" className="fixed bottom-[calc(4rem+env(safe-area-inset-bottom)+6px)] start-4 end-4 z-20 h-16 shadow-lg rounded-xl text-lg">
                            <div className="flex justify-between items-center w-full">
                                <div className="flex items-center gap-2">
                                    <ChevronsUp className="h-5 w-5" />
                                    <span>{t('pos.viewCart', { n: cart.reduce((acc, item) => acc + item.quantity, 0) })}</span>
                                </div>
                                <span>{currencySymbol}{subtotal.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                            </div>
                        </Button>
                    </SheetTrigger>
                    <SheetContent side="bottom" className="h-[75%] flex flex-col">
                        <SheetHeader className="p-4 border-b text-start flex flex-row items-center justify-between gap-2">
                            <SheetTitle>{t('pos.yourCart')}</SheetTitle>
                            {canUseWholesalePricing && (
                                <button
                                    type="button"
                                    disabled={isReadOnly}
                                    onClick={() => setPricingTier(pricingTier === 'wholesale' ? 'retail' : 'wholesale')}
                                    className={cn(
                                        "inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold border transition-all mr-6 cursor-pointer",
                                        pricingTier === 'wholesale'
                                            ? "bg-primary text-primary-foreground border-primary"
                                            : "bg-muted/50 text-muted-foreground border-border"
                                    )}
                                >
                                    {pricingTier === 'wholesale' ? <Boxes className="h-3 w-3" /> : <Store className="h-3 w-3" />}
                                    <span>{pricingTier === 'wholesale' ? t('pos.wholesaleMode') : t('pos.retailMode')}</span>
                                </button>
                            )}
                        </SheetHeader>
                        <ScrollArea className="flex-1 p-4">
                            <CartContents />
                        </ScrollArea>
                        <SheetFooter className="flex-col gap-3 border-t pt-3 mt-2 sm:flex-col">
                            {cart.length > 0 && (
                                <div className="flex items-center justify-between w-full font-semibold text-base">
                                    <span>{t('common.subtotal')}</span>
                                    <span className="font-mono tabular-nums text-foreground">
                                        <span className="mr-0.5">{currencySymbol}</span>
                                        {(Number.isFinite(subtotal) ? subtotal : 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                    </span>
                                </div>
                            )}
                            <Button className="w-full" onClick={handleNext} disabled={cart.length === 0 || isNavigating || isReadOnly}>
                                {isNavigating && <Loader2 className="me-2 h-4 w-4 animate-spin" />}
                                {t('pos.nextCustomer')}
                            </Button>
                        </SheetFooter>
                    </SheetContent>
                </Sheet>
            </div>

            <Dialog open={!!variantParent} onOpenChange={(open) => !open && setVariantParent(null)}>
                <DialogContent className="sm:max-w-md p-0 overflow-hidden">
                    <DialogHeader className="p-4 pb-3 border-b bg-muted/20">
                        <div className="flex items-center gap-3">
                            <div className="h-14 w-14 rounded-xl bg-muted border overflow-hidden relative shrink-0 flex items-center justify-center shadow-xs">
                                {variantParent?.imageUrl ? (
                                    <CachedImage
                                        src={variantParent.imageUrl}
                                        alt={variantParent.name}
                                        className="w-full h-full object-contain"
                                    />
                                ) : (
                                    <span className="text-muted-foreground/60">
                                        {renderCategoryIcon(industryConfig?.fastSwitcherIcon, 28)}
                                    </span>
                                )}
                            </div>
                            <div className="min-w-0 flex-1 pr-6">
                                <div className="flex items-center gap-2">
                                    <DialogTitle className="text-base font-bold truncate">
                                        {variantParent?.name}
                                    </DialogTitle>
                                    <Badge variant="secondary" className="text-[10px] font-bold h-4 shrink-0 bg-primary/10 text-primary border border-primary/20">
                                        {industryConfig?.fastSwitcherBadge || '⚡ Fast Switcher'}
                                    </Badge>
                                </div>
                                <p className="text-xs text-muted-foreground mt-0.5">
                                    Base: <span className="font-semibold text-foreground">{currencySymbol}{variantParent?.price?.toLocaleString()}</span> • Tap any {industryConfig?.fastSwitcherIcon === 'shirt' ? 'size' : industryConfig?.fastSwitcherIcon === 'smartphone' ? 'spec' : industryConfig?.fastSwitcherIcon === 'pill' ? 'dosage' : 'option'} to add to cart
                                </p>
                            </div>
                        </div>
                    </DialogHeader>

                    <div className="p-4 max-h-[60vh] overflow-y-auto">
                        {(() => {
                            const modalVariants = products?.filter(p => p.parentId === variantParent?.id) || [];
                            if (modalVariants.length === 0 && variantParent) {
                                return (
                                    <div className="space-y-3 text-center py-2">
                                        <p className="text-xs text-muted-foreground">
                                            No separate options are configured for this item.
                                        </p>
                                        <Button
                                            type="button"
                                            className="w-full"
                                            disabled={isReadOnly}
                                            onClick={() => {
                                                addToCart(variantParent);
                                                setVariantParent(null);
                                            }}
                                        >
                                            Add {variantParent.name} to Cart
                                        </Button>
                                    </div>
                                );
                            }
                            const allowBackorders = business?.settings?.allowBackorders ?? true;
                            const anyHasUom = modalVariants.some(
                                v => (v.uomConversions && v.uomConversions.length > 0) || (variantParent?.uomConversions && variantParent.uomConversions.length > 0)
                            );

                            if (!anyHasUom) {
                                return (
                                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                                        {modalVariants.map(variant => {
                                            const inStock = (variant.stock ?? 0) > 0;
                                            return (
                                                <button
                                                    key={variant.id}
                                                    type="button"
                                                    disabled={!inStock || isReadOnly}
                                                    onClick={() => {
                                                        if (isReadOnly) {
                                                            toast({
                                                                title: t('pos.readOnlyTitle', 'Read-Only Mode'),
                                                                description: t('pos.readOnlyDesc', 'Your trial or subscription has expired. Please upgrade to record sales.'),
                                                                variant: 'destructive',
                                                            });
                                                            return;
                                                        }
                                                        addToCart(variant);
                                                        setVariantParent(null);
                                                        toast({ 
                                                            title: t('pos.addedToCart'), 
                                                            description: `${variant.name} (${variant.variantValue || 'Selected size'})` 
                                                        });
                                                    }}
                                                    className={cn(
                                                        "flex flex-col items-center justify-center p-3 rounded-xl border-2 transition-all text-center relative group select-none",
                                                        !inStock || isReadOnly
                                                            ? "border-border/30 bg-muted/20 opacity-50 cursor-not-allowed"
                                                            : "border-border/80 hover:border-primary hover:bg-primary/5 active:scale-95 cursor-pointer bg-card shadow-2xs"
                                                    )}
                                                >
                                                    <span className="text-base font-bold text-foreground group-hover:text-primary tracking-tight">
                                                        {variant.variantValue || variant.name.replace(`${variantParent?.name} - `, '')}
                                                    </span>
                                                    <span className="text-xs font-semibold text-muted-foreground mt-0.5">
                                                        {currencySymbol}{resolveCatalogUnitPrice(variant, undefined, 1, pricingTier).toLocaleString()}
                                                    </span>
                                                    <div className="mt-1.5 flex items-center gap-1.5">
                                                        <span className={cn(
                                                            "h-1.5 w-1.5 rounded-full",
                                                            inStock ? (variant.stock > 5 ? "bg-emerald-500" : "bg-amber-500") : "bg-rose-500"
                                                        )} />
                                                        <span className="text-[10px] text-muted-foreground font-medium">
                                                            {inStock ? `${variant.stock} in stock` : 'Sold out'}
                                                        </span>
                                                    </div>
                                                </button>
                                            );
                                        })}
                                    </div>
                                );
                            }

                            return (
                                <div className="space-y-3">
                                    {modalVariants.map(variant => {
                                        const stock = variant.stock ?? 0;
                                        const inStock = stock > 0;
                                        const baseUnit = variant.baseUnit || variantParent?.baseUnit || t('pos.piece');
                                        const effectiveUoms =
                                            variant.uomConversions && variant.uomConversions.length > 0
                                                ? variant.uomConversions
                                                : (resolveVariantUomConversions(
                                                    variantParent?.price || 0,
                                                    variant.price,
                                                    variantParent?.uomConversions,
                                                ) || []);
                                        const variantForCart =
                                            variant.uomConversions && variant.uomConversions.length > 0
                                                ? variant
                                                : { ...variant, uomConversions: effectiveUoms };
                                        const breakdown = formatStockBreakdown(stock, baseUnit, effectiveUoms);

                                        return (
                                            <div
                                                key={variant.id}
                                                className={cn(
                                                    "p-3 rounded-xl border-2 bg-card space-y-2.5",
                                                    !inStock && !allowBackorders ? "border-border/30 bg-muted/20 opacity-60" : "border-border/80"
                                                )}
                                            >
                                                <div className="flex items-center justify-between gap-2">
                                                    <span className="text-sm font-bold text-foreground">
                                                        {variant.variantValue || variant.name.replace(`${variantParent?.name} - `, '')}
                                                    </span>
                                                    <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground font-medium">
                                                        <span className={cn(
                                                            "h-1.5 w-1.5 rounded-full",
                                                            inStock ? (stock > 5 ? "bg-emerald-500" : "bg-amber-500") : "bg-rose-500"
                                                        )} />
                                                        <span>
                                                            {inStock
                                                                ? `${stock} ${baseUnit}${breakdown ? ` (${breakdown})` : ''}`
                                                                : 'Sold out'}
                                                        </span>
                                                    </div>
                                                </div>

                                                <div className="flex flex-wrap gap-2">
                                                    <button
                                                        type="button"
                                                        disabled={(!inStock && !allowBackorders) || isReadOnly}
                                                        onClick={() => {
                                                            if (isReadOnly) return;
                                                            addToCart(variant);
                                                            setVariantParent(null);
                                                            toast({
                                                                title: t('pos.addedToCart'),
                                                                description: `${variant.name} (1 ${baseUnit})`,
                                                            });
                                                        }}
                                                        className={cn(
                                                            "flex-1 min-w-[110px] px-3 py-2 rounded-lg border text-left transition-all",
                                                            (!inStock && !allowBackorders) || isReadOnly
                                                                ? "border-border/40 bg-muted/30 opacity-50 cursor-not-allowed"
                                                                : "border-border hover:border-primary hover:bg-primary/5 active:scale-95 cursor-pointer"
                                                        )}
                                                    >
                                                        <div className="text-xs font-bold text-foreground">1 {baseUnit}</div>
                                                        <div className="text-[11px] font-semibold text-primary">
                                                            {currencySymbol}{resolveCatalogUnitPrice(variantForCart, undefined, 1, pricingTier).toLocaleString()}
                                                        </div>
                                                    </button>

                                                    {effectiveUoms.map((uom) => {
                                                        const mult = normalizeMultiplier(uom.multiplier);
                                                        const unitPrice = resolveCatalogUnitPrice(variantForCart, uom.unitName, mult, pricingTier);
                                                        const canSellUnit = allowBackorders || stock >= mult;
                                                        return (
                                                            <button
                                                                key={uom.unitName}
                                                                type="button"
                                                                disabled={!canSellUnit || isReadOnly}
                                                                onClick={() => {
                                                                    if (isReadOnly) return;
                                                                    addToCart(variantForCart, uom.unitName, mult);
                                                                    setVariantParent(null);
                                                                    toast({
                                                                        title: t('pos.addedToCart'),
                                                                        description: `${formatCartItemDisplayName(variant.name, uom.unitName)} (${mult} ${baseUnit})`,
                                                                    });
                                                                }}
                                                                className={cn(
                                                                    "flex-1 min-w-[125px] px-3 py-2 rounded-lg border text-left transition-all",
                                                                    !canSellUnit || isReadOnly
                                                                        ? "border-border/40 bg-muted/30 opacity-50 cursor-not-allowed"
                                                                        : "border-primary/30 bg-primary/5 hover:border-primary hover:bg-primary/10 active:scale-95 cursor-pointer"
                                                                )}
                                                            >
                                                                <div className="text-xs font-bold text-foreground">
                                                                    1 {uom.unitName} <span className="font-normal text-muted-foreground">({mult})</span>
                                                                </div>
                                                                <div className="text-[11px] font-semibold text-primary">
                                                                    {canSellUnit
                                                                        ? `${currencySymbol}${unitPrice.toLocaleString()}`
                                                                        : `Needs ${mult} ${baseUnit}`}
                                                                </div>
                                                            </button>
                                                        );
                                                    })}
                                                </div>
                                            </div>
                                        );
                                    })}
                                </div>
                            );
                        })()}
                    </div>
                </DialogContent>
            </Dialog>

            {isScannerOpen && (
                <BarcodeScanner
                    isOpen={isScannerOpen}
                    onClose={() => setIsScannerOpen(false)}
                    onScan={handleScan}
                />
            )}
            {isVisionScannerOpen && (
                <VisualProductScanner
                    isOpen={isVisionScannerOpen}
                    onClose={() => setIsVisionScannerOpen(false)}
                    products={products || []}
                    onProductSelect={handleVisionProductSelect}
                    currencySymbol={business?.settings?.currency || '₦'}
                />
            )}
            <ImageDialog
                isOpen={!!previewImage}
                onClose={() => setPreviewImage(null)}
                src={previewImage?.src || null}
                alt={previewImage?.alt || ''}
            />
        </div>

    )
}
