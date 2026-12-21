'use client';

import * as React from 'react';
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
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import { Combobox } from '@/components/ui/combobox';
import {
  Calendar,
  Check,
  Coins,
  Loader2,
  Package,
  PlusCircle,
  Sparkles,
  Trash2,
  Truck,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { normalizeMultiplier } from '@/lib/uom';
import { computePurchaseTotals, computeUnitMarginPercent } from '@/lib/purchase-restock';
import type { ExpenseDeductionSource, ExpensePaymentMethod, Product } from '@/types';
import type { PurchaseOrderItem, Supplier, SupplierPurchase } from '@/app/(app)/expenses/page';

export interface QuickProductDraft {
  name: string;
  category: string;
  baseUnit: string;
  sku: string;
  costPrice: number;
  price: number;
  wholesalePrice?: number;
  lowStockThreshold: number;
}

export interface PurchaseOrderFormValues {
  supplierId: string;
  referenceNo: string;
  orderDate: string;
  deliveryDate: string;
  receiveImmediately: boolean;
  items: PurchaseOrderItem[];
  discount: number;
  tax: number;
  shippingCost: number;
  amountPaid: number;
  paymentMethod: ExpensePaymentMethod;
  deductionSource: ExpenseDeductionSource;
  notes: string;
  autoRestock: boolean;
  autoUpdateCost: boolean;
  autoUpdateSellingPrice: boolean;
}

interface PurchaseOrderDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  editingPurchase: SupplierPurchase | null;
  suppliers: Supplier[];
  products: Product[];
  currencySymbol: string;
  isWholesaleEnabled: boolean;
  isReadOnlyStore: boolean;
  submitting: boolean;
  paymentMethods: Array<{ id: ExpensePaymentMethod; label: string }>;
  /** Optional external supplier selection override (e.g. just created via Add Supplier / AI Finder). */
  preselectedSupplierId?: string;
  /** Store categories for autocomplete in the inline Quick Create Product dialog. */
  categories?: string[];
  /** Inline new-product creator (queues via addToQueue in parent and returns the created product). */
  onCreateProduct?: (draft: QuickProductDraft) => Product | null;
  onOpenAddSupplier: () => void;
  onOpenAiSupplierFinder: () => void;
  onSubmit: (values: PurchaseOrderFormValues, editingPurchase: SupplierPurchase | null) => Promise<void> | void;
}

type EditablePurchaseRow = PurchaseOrderItem & {
  _qtyStr?: string;
  _costStr?: string;
  _sellStr?: string;
  _wsStr?: string;
};

const emptyLine = (): EditablePurchaseRow => ({
  productId: '',
  productName: '',
  sku: '',
  quantityOrdered: 1,
  quantityReceived: 0,
  unitName: '',
  unitMultiplier: 1,
  unitCost: 0,
  sellingPrice: undefined,
  wholesalePrice: undefined,
  expiryDate: '',
  batchNumber: '',
  totalCost: 0,
  _qtyStr: '1',
  _costStr: '',
  _sellStr: '',
  _wsStr: '',
});

function formatLocalDateInput(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function toDateInputString(raw: any, fallbackToday = false): string {
  if (!raw) return fallbackToday ? formatLocalDateInput(new Date()) : '';
  const d = raw?.toDate ? raw.toDate() : new Date(raw);
  if (Number.isNaN(d.getTime())) return fallbackToday ? formatLocalDateInput(new Date()) : '';
  return formatLocalDateInput(d);
}

function stripRowDrafts(row: EditablePurchaseRow): PurchaseOrderItem {
  const { _qtyStr, _costStr, _sellStr, _wsStr, ...clean } = row;
  const qty = Math.max(1, Number(clean.quantityOrdered) || 1);
  const cost = Math.max(0, Number(clean.unitCost) || 0);
  return {
    ...clean,
    quantityOrdered: qty,
    unitCost: cost,
    totalCost: Math.round(qty * cost * 100) / 100,
  };
}

export function PurchaseOrderDialog({
  open,
  onOpenChange,
  editingPurchase,
  suppliers,
  products,
  currencySymbol,
  isWholesaleEnabled,
  isReadOnlyStore,
  submitting,
  paymentMethods,
  preselectedSupplierId,
  categories = [],
  onCreateProduct,
  onOpenAddSupplier,
  onOpenAiSupplierFinder,
  onSubmit,
}: PurchaseOrderDialogProps) {
  const [supplierId, setSupplierId] = React.useState('');
  const [referenceNo, setReferenceNo] = React.useState('');
  const [orderDate, setOrderDate] = React.useState(() => formatLocalDateInput(new Date()));
  const [deliveryDate, setDeliveryDate] = React.useState('');
  const [receiveImmediately, setReceiveImmediately] = React.useState(true);
  const [items, setItems] = React.useState<EditablePurchaseRow[]>([emptyLine()]);
  const [discount, setDiscount] = React.useState('0');
  const [tax, setTax] = React.useState('0');
  const [shippingCost, setShippingCost] = React.useState('0');
  const [amountPaid, setAmountPaid] = React.useState('0');
  const [paymentMethod, setPaymentMethod] = React.useState<ExpensePaymentMethod>('bank_transfer');
  const [deductionSource, setDeductionSource] = React.useState<ExpenseDeductionSource>('revenue');
  const [notes, setNotes] = React.useState('');
  const [autoRestock, setAutoRestock] = React.useState(true);
  const [autoUpdateCost, setAutoUpdateCost] = React.useState(true);
  const [autoUpdateSellingPrice, setAutoUpdateSellingPrice] = React.useState(true);
  const prevPreselectedSupplierRef = React.useRef<string | undefined>(preselectedSupplierId);

  // Inline Quick Create Product modal state (so cashiers can register brand-new items mid-purchase)
  const [quickProductOpen, setQuickProductOpen] = React.useState(false);
  const [quickProductRowIndex, setQuickProductRowIndex] = React.useState<number | null>(null);
  const [qpName, setQpName] = React.useState('');
  const [qpCategory, setQpCategory] = React.useState('');
  const [qpUnit, setQpUnit] = React.useState('Piece');
  const [qpSku, setQpSku] = React.useState('');
  const [qpCost, setQpCost] = React.useState('');
  const [qpSell, setQpSell] = React.useState('');
  const [qpWholesale, setQpWholesale] = React.useState('');
  const [qpError, setQpError] = React.useState('');

  const openQuickProductModal = (rowIdx: number | null) => {
    setQuickProductRowIndex(rowIdx);
    setQpName('');
    setQpCategory('');
    setQpUnit('Piece');
    setQpSku('');
    setQpCost('');
    setQpSell('');
    setQpWholesale('');
    setQpError('');
    setQuickProductOpen(true);
  };

  const handleQuickProductCreate = (e: React.FormEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!onCreateProduct) return;

    const cleanName = qpName.trim();
    if (!cleanName) {
      setQpError('Product name is required.');
      return;
    }
    const parsedSell = parseFloat(qpSell);
    const parsedCost = parseFloat(qpCost);
    const safeCost = Number.isFinite(parsedCost) && parsedCost >= 0 ? parsedCost : 0;
    const safeSell = Number.isFinite(parsedSell) && parsedSell > 0 ? parsedSell : safeCost;
    if (safeSell <= 0) {
      setQpError('Please enter a valid selling price (or unit cost).');
      return;
    }
    const parsedWs = parseFloat(qpWholesale);
    const safeWs = Number.isFinite(parsedWs) && parsedWs > 0 ? parsedWs : undefined;

    const created = onCreateProduct({
      name: cleanName,
      category: qpCategory.trim() || 'Uncategorized',
      baseUnit: qpUnit.trim() || 'Piece',
      sku: qpSku.trim(),
      costPrice: safeCost,
      price: safeSell,
      wholesalePrice: safeWs,
      lowStockThreshold: 5,
    });

    if (!created) return;

    setItems((prev) => {
      const next = [...prev];
      const targetIdx =
        quickProductRowIndex !== null && quickProductRowIndex >= 0 && quickProductRowIndex < next.length
          ? quickProductRowIndex
          : next.findIndex((r) => !r.productId);

      const baseRow: EditablePurchaseRow =
        targetIdx >= 0 ? { ...next[targetIdx] } : emptyLine();

      baseRow.productId = created.id;
      baseRow.productName = created.name;
      baseRow.sku = created.sku || '';
      baseRow.unitName = created.baseUnit || 'Piece';
      baseRow.unitMultiplier = 1;
      const createdCost = Number(created.costPrice) || 0;
      const createdPrice = Number(created.price) || 0;
      const createdWs = Number(created.wholesalePrice) || 0;
      baseRow.previousCostPrice = createdCost;
      baseRow.unitCost = createdCost;
      baseRow._costStr = createdCost > 0 ? String(createdCost) : '';
      baseRow.previousSellingPrice = createdPrice;
      baseRow.sellingPrice = createdPrice > 0 ? createdPrice : undefined;
      baseRow._sellStr = createdPrice > 0 ? String(createdPrice) : '';
      baseRow.wholesalePrice = createdWs > 0 ? createdWs : undefined;
      baseRow._wsStr = createdWs > 0 ? String(createdWs) : '';
      baseRow.totalCost = Math.round((Number(baseRow.quantityOrdered) || 1) * baseRow.unitCost * 100) / 100;

      if (targetIdx >= 0) {
        next[targetIdx] = baseRow;
      } else {
        next.push(baseRow);
      }
      return next;
    });

    setQuickProductOpen(false);
  };

  const productById = React.useMemo(() => {
    const map = new Map<string, Product>();
    for (const p of products || []) {
      if (p?.id) map.set(p.id, p);
    }
    return map;
  }, [products]);

  const productOptions = React.useMemo(
    () =>
      (products || [])
        .filter((p) => p && !p.isArchived)
        .map((p) => ({
          value: p.id,
          label: `${p.name}${p.sku ? ` [${p.sku}]` : ''} — Stock: ${p.stock ?? 0} ${p.baseUnit || ''}`.trim(),
        })),
    [products],
  );

  // Hydrate form whenever the dialog opens (Create vs Edit)
  React.useEffect(() => {
    if (!open) return;
    if (editingPurchase) {
      setSupplierId(editingPurchase.supplierId || suppliers[0]?.id || '');
      setReferenceNo(editingPurchase.referenceNo || '');
      setOrderDate(toDateInputString(editingPurchase.orderDate, true));
      setDeliveryDate(toDateInputString(editingPurchase.deliveryDate, false));
      setReceiveImmediately(editingPurchase.status === 'received');
      setItems(
        editingPurchase.items && editingPurchase.items.length > 0
          ? editingPurchase.items.map((item) => ({
              ...emptyLine(),
              ...item,
              unitMultiplier: normalizeMultiplier(item.unitMultiplier),
              expiryDate: item.expiryDate || '',
              batchNumber: item.batchNumber || '',
              _qtyStr: String(item.quantityOrdered ?? 1),
              _costStr: item.unitCost !== undefined && item.unitCost !== null ? String(item.unitCost) : '',
              _sellStr: item.sellingPrice !== undefined && item.sellingPrice !== null ? String(item.sellingPrice) : '',
              _wsStr: item.wholesalePrice !== undefined && item.wholesalePrice !== null ? String(item.wholesalePrice) : '',
            }))
          : [emptyLine()],
      );
      setDiscount(String(editingPurchase.discount || 0));
      setTax(String(editingPurchase.tax || 0));
      setShippingCost(String(editingPurchase.shippingCost || 0));
      setAmountPaid(String(editingPurchase.amountPaid || 0));
      setPaymentMethod(editingPurchase.paymentMethod || 'bank_transfer');
      setDeductionSource(editingPurchase.deductionSource || 'revenue');
      setNotes(editingPurchase.notes || '');
      setAutoRestock(editingPurchase.autoRestock !== false);
      setAutoUpdateCost(editingPurchase.autoUpdateCost !== false);
      setAutoUpdateSellingPrice(editingPurchase.autoUpdateSellingPrice !== false);
    } else {
      setSupplierId(preselectedSupplierId || suppliers[0]?.id || '');
      setReferenceNo('');
      setOrderDate(formatLocalDateInput(new Date()));
      setDeliveryDate('');
      setReceiveImmediately(true);
      setItems([emptyLine()]);
      setDiscount('0');
      setTax('0');
      setShippingCost('0');
      setAmountPaid('0');
      setPaymentMethod('bank_transfer');
      setDeductionSource('revenue');
      setNotes('');
      setAutoRestock(true);
      setAutoUpdateCost(true);
      setAutoUpdateSellingPrice(true);
    }
    prevPreselectedSupplierRef.current = preselectedSupplierId;
  }, [open, editingPurchase]);

  // Sync newly added supplier into dropdown ONLY when preselectedSupplierId actually changes
  // while the modal is open (so opening Edit Purchase on Supplier B is never clobbered by a stale value).
  React.useEffect(() => {
    const prev = prevPreselectedSupplierRef.current;
    prevPreselectedSupplierRef.current = preselectedSupplierId;
    if (open && preselectedSupplierId && preselectedSupplierId !== prev) {
      setSupplierId(preselectedSupplierId);
    }
  }, [open, preselectedSupplierId]);

  const totals = React.useMemo(
    () =>
      computePurchaseTotals({
        items,
        discount: parseFloat(discount) || 0,
        tax: parseFloat(tax) || 0,
        shippingCost: parseFloat(shippingCost) || 0,
      }),
    [items, discount, tax, shippingCost],
  );

  const handleProductSelect = (index: number, productId: string) => {
    const p = productById.get(productId);
    setItems((prev) => {
      const next = [...prev];
      const row = { ...next[index] };
      const baseCost = Number(p?.costPrice) || 0;
      const baseSell = Number(p?.price) || 0;
      const baseWholesale = Number(p?.wholesalePrice) || undefined;
      row.productId = productId;
      row.productName = p?.name || 'Custom Product';
      row.sku = p?.sku || '';
      row.unitName = p?.baseUnit || 'Unit';
      row.unitMultiplier = 1;
      row.previousCostPrice = baseCost;
      row.unitCost = baseCost;
      row._costStr = baseCost > 0 ? String(baseCost) : '';
      row.previousSellingPrice = baseSell;
      row.sellingPrice = baseSell > 0 ? baseSell : undefined;
      row._sellStr = baseSell > 0 ? String(baseSell) : '';
      row.wholesalePrice = baseWholesale && baseWholesale > 0 ? baseWholesale : undefined;
      row._wsStr = baseWholesale && baseWholesale > 0 ? String(baseWholesale) : '';
      row.totalCost = Math.round((Number(row.quantityOrdered) || 0) * row.unitCost * 100) / 100;
      next[index] = row;
      return next;
    });
  };

  const handleUnitSelect = (index: number, unitKey: string) => {
    setItems((prev) => {
      const next = [...prev];
      const row = { ...next[index] };
      const p = row.productId ? productById.get(row.productId) : undefined;
      if (!p) return prev;

      if (unitKey === '__base__') {
        const baseCost = Number(p.costPrice) || (row.unitMultiplier && row.unitMultiplier > 1 ? Math.round((row.unitCost / row.unitMultiplier) * 100) / 100 : row.unitCost);
        row.unitName = p.baseUnit || 'Unit';
        row.unitMultiplier = 1;
        row.unitCost = baseCost;
        row._costStr = baseCost > 0 ? String(baseCost) : '';
      } else {
        const uom = (p.uomConversions || []).find((u) => u.unitName === unitKey);
        if (uom) {
          const mult = normalizeMultiplier(uom.multiplier);
          const baseCost = Number(p.costPrice) || (row.unitMultiplier && row.unitMultiplier > 1 ? row.unitCost / row.unitMultiplier : row.unitCost);
          row.unitName = uom.unitName;
          row.unitMultiplier = mult;
          row.unitCost = Math.round(baseCost * mult * 100) / 100;
          row._costStr = row.unitCost > 0 ? String(row.unitCost) : '';
        }
      }
      row.totalCost = Math.round((Number(row.quantityOrdered) || 0) * row.unitCost * 100) / 100;
      next[index] = row;
      return next;
    });
  };

  const handleRowField = (index: number, field: keyof PurchaseOrderItem, raw: any) => {
    setItems((prev) => {
      const next = [...prev];
      const row = { ...next[index] };
      const str = String(raw ?? '');
      if (field === 'quantityOrdered') {
        row._qtyStr = str;
        const parsed = parseFloat(str);
        const qty = Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
        row.quantityOrdered = qty;
        row.totalCost = Math.round(qty * (Number(row.unitCost) || 0) * 100) / 100;
      } else if (field === 'unitCost') {
        row._costStr = str;
        const parsed = parseFloat(str);
        const cost = Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
        row.unitCost = cost;
        row.totalCost = Math.round((Number(row.quantityOrdered) || 0) * cost * 100) / 100;
      } else if (field === 'sellingPrice') {
        row._sellStr = str;
        const parsed = parseFloat(str);
        row.sellingPrice = str.trim() === '' || !Number.isFinite(parsed) ? undefined : Math.max(0, parsed);
      } else if (field === 'wholesalePrice') {
        row._wsStr = str;
        const parsed = parseFloat(str);
        row.wholesalePrice = str.trim() === '' || !Number.isFinite(parsed) ? undefined : Math.max(0, parsed);
      } else if (field === 'expiryDate') {
        row.expiryDate = str;
      } else if (field === 'batchNumber') {
        row.batchNumber = str;
      }
      next[index] = row;
      return next;
    });
  };

  const handleQtyBlur = (index: number) => {
    setItems((prev) => {
      const next = [...prev];
      const row = { ...next[index] };
      if (!row.quantityOrdered || row.quantityOrdered < 1) {
        row.quantityOrdered = 1;
        row._qtyStr = '1';
        row.totalCost = Math.round(1 * (Number(row.unitCost) || 0) * 100) / 100;
        next[index] = row;
        return next;
      }
      return prev;
    });
  };

  const handleAddRow = () => setItems((prev) => [...prev, emptyLine()]);
  const handleRemoveRow = (idx: number) => {
    setItems((prev) => (prev.length <= 1 ? prev : prev.filter((_, i) => i !== idx)));
  };

  const handleFormSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanedItems = items.map(stripRowDrafts);
    const submitTotals = computePurchaseTotals({
      items: cleanedItems,
      discount: parseFloat(discount) || 0,
      tax: parseFloat(tax) || 0,
      shippingCost: parseFloat(shippingCost) || 0,
    });
    await onSubmit(
      {
        supplierId,
        referenceNo: referenceNo.trim(),
        orderDate,
        deliveryDate,
        receiveImmediately,
        items: cleanedItems,
        discount: submitTotals.discount,
        tax: submitTotals.tax,
        shippingCost: submitTotals.shippingCost,
        amountPaid: Math.min(submitTotals.grandTotal, Math.max(0, parseFloat(amountPaid) || 0)),
        paymentMethod,
        deductionSource,
        notes: notes.trim(),
        autoRestock,
        autoUpdateCost,
        autoUpdateSellingPrice,
      },
      editingPurchase,
    );
  };

  const numericPaid = Math.min(totals.grandTotal, Math.max(0, parseFloat(amountPaid) || 0));
  const balanceDue = Math.max(0, Math.round((totals.grandTotal - numericPaid) * 100) / 100);

  return (
    <>
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-5xl w-[96vw] max-h-[92vh] flex flex-col p-0 overflow-hidden">
        <form onSubmit={handleFormSubmit} className="flex flex-col h-full max-h-[92vh]">
          <DialogHeader className="px-6 pt-5 pb-3 border-b bg-muted/20 shrink-0">
            <DialogTitle className="flex items-center gap-2 text-lg">
              <Truck className="h-5 w-5 text-primary" />
              {editingPurchase
                ? `Edit Purchase Record #${editingPurchase.poNumber}`
                : 'New Purchase Bill & Stock Restock'}
            </DialogTitle>
            <DialogDescription className="text-xs">
              Log supplier invoices in one place — automatically restock inventory, add FEFO expiry batches, and update cost &amp; selling prices live.
            </DialogDescription>
          </DialogHeader>

          <div className="flex-1 overflow-y-auto px-6 py-4 space-y-4">
            {/* Top Metadata Row */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <Label htmlFor="po-supplier" className="text-xs font-semibold">Supplier *</Label>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={onOpenAiSupplierFinder}
                      className="text-[11px] text-orange-600 dark:text-orange-400 hover:underline inline-flex items-center gap-0.5 font-medium cursor-pointer"
                    >
                      <Sparkles className="h-3 w-3" /> AI
                    </button>
                    <button
                      type="button"
                      onClick={onOpenAddSupplier}
                      className="text-[11px] text-primary hover:underline font-medium cursor-pointer"
                    >
                      + Add New
                    </button>
                  </div>
                </div>
                <Select value={supplierId} onValueChange={setSupplierId}>
                  <SelectTrigger id="po-supplier" className="h-9 text-xs">
                    <SelectValue placeholder="Select Supplier" />
                  </SelectTrigger>
                  <SelectContent>
                    {suppliers.map((s) => (
                      <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1">
                <Label htmlFor="po-date" className="text-xs font-semibold">Purchase Date *</Label>
                <Input
                  id="po-date"
                  type="date"
                  required
                  className="h-9 text-xs"
                  value={orderDate}
                  onChange={(e) => setOrderDate(e.target.value)}
                />
              </div>

              <div className="space-y-1">
                <Label htmlFor="po-ref" className="text-xs font-semibold">Supplier Invoice / Ref #</Label>
                <Input
                  id="po-ref"
                  type="text"
                  placeholder="e.g. INV-0421 (optional)"
                  className="h-9 text-xs font-mono"
                  value={referenceNo}
                  onChange={(e) => setReferenceNo(e.target.value)}
                />
              </div>

              <div className="space-y-1">
                <Label htmlFor="po-status-mode" className="text-xs font-semibold">Stock Status</Label>
                <Select
                  value={receiveImmediately ? 'received' : 'ordered'}
                  onValueChange={(v) => setReceiveImmediately(v === 'received')}
                  disabled={!!editingPurchase && editingPurchase.status === 'received'}
                >
                  <SelectTrigger id="po-status-mode" className="h-9 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="received">Received Now (Restock Immediately)</SelectItem>
                    <SelectItem value="ordered">Ordered (Awaiting Delivery)</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            {!receiveImmediately && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="space-y-1">
                  <Label htmlFor="po-delivery-date" className="text-xs font-semibold">Expected Delivery Date</Label>
                  <Input
                    id="po-delivery-date"
                    type="date"
                    className="h-9 text-xs"
                    value={deliveryDate}
                    onChange={(e) => setDeliveryDate(e.target.value)}
                  />
                </div>
              </div>
            )}

            {/* Product Line Items Section */}
            <div className="border rounded-xl p-3.5 space-y-3 bg-muted/20">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <Label className="font-semibold text-sm flex items-center gap-1.5">
                    <Package className="h-4 w-4 text-primary" />
                    Purchased Items ({items.filter((i) => i.productName).length})
                  </Label>
                  <p className="text-[11px] text-muted-foreground">
                    Update cost price, new selling price, and FEFO expiry date per item in one pass.
                  </p>
                </div>
                {onCreateProduct && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={isReadOnlyStore}
                    onClick={() => openQuickProductModal(null)}
                    className="h-8 text-xs group border-primary/40 text-primary hover:bg-primary hover:text-white transition-colors"
                  >
                    <PlusCircle className="h-3.5 w-3.5 mr-1 text-primary group-hover:text-white transition-colors" />
                    New Product
                  </Button>
                )}
              </div>

              <div className="space-y-2.5">
                {items.map((item, idx) => {
                  const selectedProduct = item.productId ? productById.get(item.productId) : undefined;
                  const uoms = selectedProduct?.uomConversions || [];
                  const mult = normalizeMultiplier(item.unitMultiplier);
                  const baseUnitCost = mult > 1 ? Math.round((item.unitCost / mult) * 100) / 100 : item.unitCost;
                  const marginPct = computeUnitMarginPercent(baseUnitCost, item.sellingPrice);
                  const currentUnitKey =
                    mult > 1 && uoms.some((u) => u.unitName === item.unitName)
                      ? (item.unitName || '__base__')
                      : '__base__';

                  return (
                    <div key={idx} className="bg-background rounded-lg border p-3 space-y-2.5 shadow-2xs">
                      {/* Row 1: Product, Unit, Qty, Subtotal, Remove */}
                      <div className="grid grid-cols-12 gap-2 items-end">
                        <div className="col-span-12 sm:col-span-5 space-y-1">
                          <div className="flex items-center justify-between gap-2">
                            <Label className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                              #{idx + 1} Product *
                            </Label>
                            {onCreateProduct && !isReadOnlyStore && (
                              <button
                                type="button"
                                onClick={() => openQuickProductModal(idx)}
                                className="text-[10px] font-semibold text-primary hover:underline cursor-pointer"
                              >
                                + New Product
                              </button>
                            )}
                          </div>
                          <Combobox
                            options={productOptions}
                            value={item.productId || ''}
                            onChange={(val) => handleProductSelect(idx, val)}
                            placeholder="Search & pick product..."
                            searchPlaceholder="Search product name or SKU..."
                            triggerClassName="h-8 text-xs font-normal"
                            modal={true}
                          />
                        </div>

                        <div className="col-span-5 sm:col-span-2 space-y-1">
                          <Label className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                            Unit
                          </Label>
                          {uoms.length > 0 ? (
                            <Select value={currentUnitKey} onValueChange={(v) => handleUnitSelect(idx, v)}>
                              <SelectTrigger className="h-8 text-xs">
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="__base__">
                                  {selectedProduct?.baseUnit || 'Unit'} (×1)
                                </SelectItem>
                                {uoms.map((u) => (
                                  <SelectItem key={u.unitName} value={u.unitName}>
                                    {u.unitName} (×{u.multiplier})
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          ) : (
                            <div className="h-8 px-2.5 rounded-md border bg-muted/40 flex items-center text-xs text-muted-foreground truncate">
                              {item.unitName || selectedProduct?.baseUnit || 'Unit'}
                            </div>
                          )}
                        </div>

                        <div className="col-span-4 sm:col-span-2 space-y-1">
                          <Label className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                            Qty Purchased
                          </Label>
                          <Input
                            type="number"
                            min="1"
                            step="any"
                            placeholder="1"
                            className="h-8 text-center text-xs font-semibold"
                            value={item._qtyStr ?? String(item.quantityOrdered ?? '')}
                            onChange={(e) => handleRowField(idx, 'quantityOrdered', e.target.value)}
                            onBlur={() => handleQtyBlur(idx)}
                          />
                        </div>

                        <div className="col-span-2 sm:col-span-2 text-right space-y-1">
                          <Label className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                            Line Total
                          </Label>
                          <div className="h-8 flex flex-col justify-center">
                            <span className="font-mono font-bold text-xs text-foreground truncate">
                              {currencySymbol}{(item.totalCost || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                            </span>
                            {mult > 1 && (
                              <span className="text-[10px] text-muted-foreground">
                                +{(item.quantityOrdered * mult).toLocaleString()} {selectedProduct?.baseUnit || 'pcs'}
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="col-span-1 flex justify-end pb-0.5">
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="h-8 w-8 text-muted-foreground hover:text-destructive"
                            onClick={() => handleRemoveRow(idx)}
                            disabled={items.length <= 1}
                            title="Remove line"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      </div>

                      {/* Row 2: Cost, New Selling Price, Wholesale (if enabled), Expiry Date, Batch/Lot */}
                      <div className="grid grid-cols-2 sm:grid-cols-12 gap-2 pt-2 border-t border-dashed items-start">
                        <div className={cn('space-y-1', isWholesaleEnabled ? 'sm:col-span-2' : 'sm:col-span-3')}>
                          <Label className="text-[10px] text-muted-foreground flex items-center justify-between gap-1">
                            <span>Unit Cost ({currencySymbol})</span>
                            {item.previousCostPrice !== undefined && item.previousCostPrice > 0 && Math.abs(baseUnitCost - item.previousCostPrice) > 0.009 && (
                              <span className="text-[9px] text-amber-600 font-semibold">was {item.previousCostPrice.toLocaleString()}</span>
                            )}
                          </Label>
                          <Input
                            type="number"
                            step="any"
                            min="0"
                            placeholder="0.00"
                            className="h-8 text-xs font-mono"
                            value={item._costStr ?? (item.unitCost ? String(item.unitCost) : '')}
                            onChange={(e) => handleRowField(idx, 'unitCost', e.target.value)}
                          />
                        </div>

                        <div className={cn('space-y-1', isWholesaleEnabled ? 'sm:col-span-3' : 'sm:col-span-3')}>
                          <Label className="text-[10px] text-muted-foreground flex items-center justify-between gap-1">
                            <span>Selling Price ({currencySymbol})</span>
                            {marginPct !== null && (
                              <span className={cn(
                                'text-[9px] font-bold',
                                marginPct >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600',
                              )}>
                                {marginPct >= 0 ? `+${marginPct}%` : `${marginPct}%`}
                              </span>
                            )}
                          </Label>
                          <Input
                            type="number"
                            step="any"
                            min="0"
                            placeholder="Live selling price"
                            className="h-8 text-xs font-mono border-emerald-500/30 focus-visible:border-emerald-500"
                            value={item._sellStr ?? (item.sellingPrice ?? '')}
                            onChange={(e) => handleRowField(idx, 'sellingPrice', e.target.value)}
                          />
                        </div>

                        {isWholesaleEnabled && (
                          <div className="sm:col-span-2 space-y-1">
                            <Label className="text-[10px] text-muted-foreground">Wholesale ({currencySymbol})</Label>
                            <Input
                              type="number"
                              step="any"
                              min="0"
                              placeholder="Optional"
                              className="h-8 text-xs font-mono"
                              value={item._wsStr ?? (item.wholesalePrice ?? '')}
                              onChange={(e) => handleRowField(idx, 'wholesalePrice', e.target.value)}
                            />
                          </div>
                        )}

                        <div className={cn('space-y-1', isWholesaleEnabled ? 'sm:col-span-3' : 'sm:col-span-3')}>
                          <Label className="text-[10px] text-muted-foreground flex items-center gap-1">
                            <Calendar className="h-3 w-3 text-orange-500" />
                            <span>Expiry Date (FEFO)</span>
                          </Label>
                          <Input
                            type="date"
                            className="h-8 text-xs font-mono"
                            value={item.expiryDate || ''}
                            onChange={(e) => handleRowField(idx, 'expiryDate', e.target.value)}
                          />
                        </div>

                        <div className={cn('space-y-1', isWholesaleEnabled ? 'sm:col-span-2' : 'sm:col-span-3')}>
                          <Label className="text-[10px] text-muted-foreground">Batch / Lot #</Label>
                          <Input
                            type="text"
                            placeholder="Optional lot"
                            className="h-8 text-xs font-mono"
                            value={item.batchNumber || ''}
                            onChange={(e) => handleRowField(idx, 'batchNumber', e.target.value)}
                          />
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Bottom Add Item + Adjustments & Grand Total */}
              <div className="flex flex-wrap items-end justify-between gap-3 pt-2 border-t">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={handleAddRow}
                  className="h-8 text-xs text-primary hover:text-primary hover:bg-primary/10"
                >
                  <PlusCircle className="h-3.5 w-3.5 mr-1.5" />
                  Add Another Product Line
                </Button>

                <div className="flex flex-wrap items-end gap-3">
                  <div className="w-24 space-y-1">
                    <Label className="text-[10px] text-muted-foreground">Discount (-)</Label>
                    <Input
                      type="number"
                      min="0"
                      step="any"
                      className="h-8 text-xs font-mono"
                      value={discount}
                      onChange={(e) => setDiscount(e.target.value)}
                    />
                  </div>
                  <div className="w-24 space-y-1">
                    <Label className="text-[10px] text-muted-foreground">Tax (+)</Label>
                    <Input
                      type="number"
                      min="0"
                      step="any"
                      className="h-8 text-xs font-mono"
                      value={tax}
                      onChange={(e) => setTax(e.target.value)}
                    />
                  </div>
                  <div className="w-28 space-y-1">
                    <Label className="text-[10px] text-muted-foreground">Shipping (+)</Label>
                    <Input
                      type="number"
                      min="0"
                      step="any"
                      className="h-8 text-xs font-mono"
                      value={shippingCost}
                      onChange={(e) => setShippingCost(e.target.value)}
                    />
                  </div>
                  <div className="text-right pl-2">
                    <span className="text-[10px] text-muted-foreground uppercase font-bold block">Grand Total Bill</span>
                    <span className="text-xl font-bold font-mono text-foreground tabular-nums">
                      {currencySymbol}{totals.grandTotal.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </span>
                  </div>
                </div>
              </div>
            </div>

            {/* Payment & Reconciliation Row */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <Label htmlFor="po-amount-paid" className="text-xs font-semibold">Amount Paid ({currencySymbol})</Label>
                  {totals.grandTotal > 0 && (
                    <button
                      type="button"
                      onClick={() => setAmountPaid(String(totals.grandTotal))}
                      className="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400 hover:underline cursor-pointer"
                    >
                      Paid in Full
                    </button>
                  )}
                </div>
                <Input
                  id="po-amount-paid"
                  type="number"
                  step="any"
                  min="0"
                  max={totals.grandTotal}
                  className="h-9 text-xs font-mono"
                  value={amountPaid}
                  onChange={(e) => setAmountPaid(e.target.value)}
                />
                <p className="text-[10px] text-muted-foreground">
                  Balance Due:{' '}
                  <strong className={balanceDue > 0 ? 'text-rose-600' : 'text-emerald-600'}>
                    {currencySymbol}{balanceDue.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </strong>
                </p>
              </div>

              <div className="space-y-1">
                <Label htmlFor="po-pay-method" className="text-xs font-semibold">Payment Method</Label>
                <Select value={paymentMethod} onValueChange={(v: any) => setPaymentMethod(v)}>
                  <SelectTrigger id="po-pay-method" className="h-9 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {paymentMethods.map((m) => (
                      <SelectItem key={m.id} value={m.id}>{m.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1">
                <Label htmlFor="po-notes" className="text-xs font-semibold">Notes (Optional)</Label>
                <Textarea
                  id="po-notes"
                  rows={1}
                  placeholder="Waybill #, driver, supplier remark..."
                  className="min-h-9 h-9 text-xs resize-none"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                />
              </div>
            </div>

            {/* Funding Source */}
            <div className="space-y-1.5 p-3 border rounded-xl bg-muted/20">
              <div className="flex items-center justify-between">
                <Label className="text-xs font-semibold text-foreground flex items-center gap-1.5">
                  <Coins className="h-3.5 w-3.5 text-primary" />
                  Funding &amp; Deduction Source
                </Label>
                <span className="text-[10px] text-muted-foreground">Accounting source</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1">
                {([
                  { id: 'revenue', title: 'Operational (COGS)', desc: 'Paid from operating cash flow. Never reduces sales revenue.', activeClass: 'bg-primary/10 border-primary ring-1 ring-primary/30' },
                  { id: 'net_profit', title: 'Net Profit Reinvest', desc: 'Reinvested from retained earnings without reducing sales revenue.', activeClass: 'bg-purple-500/10 border-purple-500 ring-1 ring-purple-500/30 dark:bg-purple-950/30' },
                  { id: 'excluded', title: 'Do Not Deduct', desc: 'Asset stock. Not deducted from net profit or sales revenue.', activeClass: 'bg-emerald-500/10 border-emerald-500 ring-1 ring-emerald-500/30 dark:bg-emerald-950/30' },
                ] as const).map((src) => (
                  <button
                    key={src.id}
                    type="button"
                    onClick={() => setDeductionSource(src.id)}
                    className={cn(
                      'cursor-pointer p-2.5 rounded-lg border text-left transition-all',
                      deductionSource === src.id ? src.activeClass : 'bg-background border-border hover:bg-muted/40',
                    )}
                  >
                    <div className="flex items-center gap-1.5 text-xs font-semibold">
                      {deductionSource === src.id && <Check className="h-3 w-3 text-primary" />}
                      <span>{src.title}</span>
                    </div>
                    <p className="text-[10px] text-muted-foreground mt-0.5 leading-snug">{src.desc}</p>
                  </button>
                ))}
              </div>
            </div>

            {/* Automation Switches */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="flex items-center justify-between gap-3 p-3 border rounded-xl bg-muted/25 text-xs">
                <div>
                  <p className="font-semibold text-foreground">Auto-Restock &amp; Create FEFO Batches</p>
                  <p className="text-muted-foreground text-[11px]">
                    Add purchased quantities and expiry dates directly to inventory batches.
                  </p>
                </div>
                <Switch checked={autoRestock} onCheckedChange={setAutoRestock} />
              </div>

              <div className="flex items-center justify-between gap-3 p-3 border rounded-xl bg-muted/25 text-xs">
                <div>
                  <p className="font-semibold text-foreground">Auto-Update Live Cost &amp; Selling Prices</p>
                  <p className="text-muted-foreground text-[11px]">
                    Apply updated cost, selling, and wholesale prices immediately across all stock.
                  </p>
                </div>
                <Switch
                  checked={autoUpdateSellingPrice}
                  onCheckedChange={(checked) => {
                    setAutoUpdateSellingPrice(checked);
                    setAutoUpdateCost(checked);
                  }}
                />
              </div>
            </div>
          </div>

          <DialogFooter className="px-6 py-3.5 border-t bg-muted/15 shrink-0 flex items-center justify-between gap-2">
            <div className="hidden sm:flex items-center gap-2 text-xs text-muted-foreground">
              <Badge variant="outline" className="font-mono">
                {items.filter((i) => i.productName).length} item{items.filter((i) => i.productName).length === 1 ? '' : 's'}
              </Badge>
              <span>Total: <strong className="text-foreground font-mono">{currencySymbol}{totals.grandTotal.toLocaleString(undefined, { minimumFractionDigits: 2 })}</strong></span>
            </div>
            <div className="flex items-center gap-2">
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={submitting || isReadOnlyStore}
                title={isReadOnlyStore ? 'Plan expired (Read-only mode)' : undefined}
                className="disabled:opacity-40 disabled:cursor-not-allowed"
              >
                {submitting && <Loader2 className="h-4 w-4 animate-spin mr-2" />}
                {editingPurchase
                  ? 'Save Purchase Changes'
                  : receiveImmediately
                    ? 'Save & Restock Inventory'
                    : 'Create Purchase Order'}
              </Button>
            </div>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>

    {/* Inline Quick Create New Product Modal (adds to inventory without closing the Purchase Bill) */}
    <Dialog open={quickProductOpen} onOpenChange={setQuickProductOpen}>
      <DialogContent className="sm:max-w-[480px]">
        <form onSubmit={handleQuickProductCreate}>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base">
              <Package className="h-4 w-4 text-primary" />
              <span>Create New Product</span>
            </DialogTitle>
            <DialogDescription className="text-xs">
              Add a brand-new item to your inventory right now. It will be auto-selected on this purchase bill and restocked automatically when you save.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3 py-3">
            {qpError && (
              <div className="rounded-md bg-destructive/10 border border-destructive/30 px-3 py-2 text-xs text-destructive font-medium">
                {qpError}
              </div>
            )}

            <div className="space-y-1">
              <Label htmlFor="qp-name" className="text-xs font-semibold">Product Name *</Label>
              <Input
                id="qp-name"
                required
                autoFocus
                placeholder="e.g. Diclofenac 50mg Tabs"
                className="h-9 text-sm"
                value={qpName}
                onChange={(e) => { setQpName(e.target.value); if (qpError) setQpError(''); }}
              />
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div className="space-y-1">
                <Label htmlFor="qp-category" className="text-xs font-semibold">Category</Label>
                <Input
                  id="qp-category"
                  list="qp-category-options"
                  placeholder="e.g. Pain Relief"
                  className="h-9 text-xs"
                  value={qpCategory}
                  onChange={(e) => setQpCategory(e.target.value)}
                />
                {categories.length > 0 && (
                  <datalist id="qp-category-options">
                    {categories.map((cat) => (
                      <option key={cat} value={cat} />
                    ))}
                  </datalist>
                )}
              </div>
              <div className="space-y-1">
                <Label htmlFor="qp-unit" className="text-xs font-semibold">Base Unit</Label>
                <Input
                  id="qp-unit"
                  placeholder="Piece, Pack, Bottle..."
                  className="h-9 text-xs"
                  value={qpUnit}
                  onChange={(e) => setQpUnit(e.target.value)}
                />
              </div>
            </div>

            <div className={cn('grid gap-2.5', isWholesaleEnabled ? 'grid-cols-3' : 'grid-cols-2')}>
              <div className="space-y-1">
                <Label htmlFor="qp-cost" className="text-xs font-semibold">Unit Cost ({currencySymbol})</Label>
                <Input
                  id="qp-cost"
                  type="number"
                  step="any"
                  min="0"
                  placeholder="0.00"
                  className="h-9 text-xs font-mono"
                  value={qpCost}
                  onChange={(e) => setQpCost(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="qp-sell" className="text-xs font-semibold">Retail Price ({currencySymbol}) *</Label>
                <Input
                  id="qp-sell"
                  type="number"
                  step="any"
                  min="0"
                  required
                  placeholder="0.00"
                  className="h-9 text-xs font-mono"
                  value={qpSell}
                  onChange={(e) => { setQpSell(e.target.value); if (qpError) setQpError(''); }}
                />
              </div>
              {isWholesaleEnabled && (
                <div className="space-y-1">
                  <Label htmlFor="qp-ws" className="text-xs font-semibold">Wholesale ({currencySymbol})</Label>
                  <Input
                    id="qp-ws"
                    type="number"
                    step="any"
                    min="0"
                    placeholder="Optional"
                    className="h-9 text-xs font-mono"
                    value={qpWholesale}
                    onChange={(e) => setQpWholesale(e.target.value)}
                  />
                </div>
              )}
            </div>

            <div className="space-y-1">
              <Label htmlFor="qp-sku" className="text-xs font-semibold">
                SKU / Barcode <span className="text-[10px] text-muted-foreground font-normal">(Optional — auto-generated if blank)</span>
              </Label>
              <Input
                id="qp-sku"
                placeholder="Scan or type barcode..."
                className="h-9 text-xs font-mono"
                value={qpSku}
                onChange={(e) => setQpSku(e.target.value)}
              />
            </div>

            <p className="text-[11px] text-muted-foreground bg-muted/40 rounded-md px-2.5 py-2 border border-dashed">
              Initial shelf stock starts at <strong>0</strong> — when you save this purchase bill as <em>Received Now</em>, your purchased quantity and FEFO expiry batch will be restocked automatically.
            </p>
          </div>

          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" onClick={() => setQuickProductOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={isReadOnlyStore}>
              <PlusCircle className="h-3.5 w-3.5 mr-1.5" />
              Create &amp; Select Product
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
    </>
  );
}
