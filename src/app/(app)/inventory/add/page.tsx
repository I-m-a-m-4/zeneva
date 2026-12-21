'use client';

import * as React from 'react';
import { createPortal } from 'react-dom';
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import * as z from "zod";
import {
  ChevronLeft,
  Search,
  Sparkles,
  Upload,
  CalendarIcon,
  QrCode,
  Info,
  Camera,
  Package,
  Layers
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Plus, Trash, Trash2, CheckCircle2 } from "lucide-react";
import { useFieldArray } from "react-hook-form";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Separator } from "@/components/ui/separator";
import { Switch } from "@/components/ui/switch";
import Link from "next/link";
import Image from "next/image";
import { useFirestore } from '@/firebase';
import { addDoc, collection, serverTimestamp, doc, updateDoc } from 'firebase/firestore';
import { getAuth } from 'firebase/auth';
import { apiBase } from '@/lib/platform';
import { useToast } from '@/hooks/use-toast';
import { Loader2, ChevronDown } from 'lucide-react';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogTrigger, DialogFooter } from "@/components/ui/dialog";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage, FormDescription } from '@/components/ui/form';
import { usePOS } from '@/context/pos-context';
import { effectivePlan, getTrialDurationDays, isTrialActive, productLimit, isCoreFeatureBlocked } from '@/lib/plan';
import { logAuditEvent } from '@/lib/audit';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Calendar } from '@/components/ui/calendar';
import { cn } from '@/lib/utils';
import { format } from 'date-fns';
import { BarcodeScanner } from '@/components/inventory/barcode-scanner';
import { useI18n } from '@/context/i18n-context';
import { getIndustryConfig } from '@/lib/industry';
import {
  normalizeMultiplier,
  resolveVariantUomConversions,
  sanitizeOptionalUomPrice,
  sanitizeUomConversions,
} from '@/lib/uom';

import { parseExpiryDate } from '@/lib/expiry';
import { toExpiryIsoDate } from '@/lib/batches';
import { Combobox } from '@/components/ui/combobox';
import { UpgradeOverlay } from '@/components/shared/upgrade-overlay';
import { UnsplashImagePicker } from '@/components/inventory/unsplash-image-picker';
import ProductVisualStockTakeDialog from '@/components/inventory/product-visual-stock-take-dialog';
/**
 * Built per render rather than at module scope because every message here is
 * user-visible and has to come from the active catalogue. `t` is memoised on
 * `[messages]` (`i18n-context.tsx`), so the caller's `useMemo` rebuilds the
 * schema only when the locale actually changes.
 */
const roundStockQty = (n: number): number => {
  const num = Number(n);
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 10000) / 10000;
};

const extractFirstFormError = (errors: Record<string, any>): string | null => {
  for (const value of Object.values(errors || {})) {
    if (!value) continue;
    if (typeof value.message === 'string' && value.message.trim()) {
      return value.message;
    }
    if (typeof value === 'object') {
      const nested = extractFirstFormError(value);
      if (nested) return nested;
    }
  }
  return null;
};

const makeProductSchema = (t: (key: string) => string) => z.object({
  name: z.string().min(3, t('inventory.valNameMin')),
  description: z.string().optional(),
  price: z.coerce.number().min(0.01, t('inventory.valPriceRequired')),
  wholesalePrice: z.preprocess(
    (val) => (val === '' || val === null || val === undefined || (typeof val === 'number' && Number.isNaN(val)) ? undefined : val),
    z.coerce.number().min(0, t('inventory.valPriceRequired')).optional()
  ),
  costPrice: z.preprocess(
    (val) => (val === '' || val === null || val === undefined || (typeof val === 'number' && Number.isNaN(val)) ? undefined : val),
    z.coerce.number().min(0).optional()
  ),
  stock: z.preprocess(
    (val) => (val === '' || val === null || val === undefined || (typeof val === 'number' && Number.isNaN(val)) ? undefined : val),
    z.coerce.number().finite().transform((n) => roundStockQty(n)).optional()
  ),
  lowStockThreshold: z.preprocess(
    (val) => (val === '' || val === null || val === undefined || (typeof val === 'number' && Number.isNaN(val)) ? undefined : val),
    z.coerce.number().min(0).optional()
  ),
  sku: z.string().optional(),
  category: z.string().optional(),
  expiryDate: z.preprocess(
    (val) => {
      if (val === '' || val === null || val === undefined) return undefined;
      return parseExpiryDate(val) ?? undefined;
    },
    z.date().optional()
  ),
  categoryType: z.enum(['product', 'service']).default('product'),

  // Advanced Features & Electronics Tracking
  type: z.enum(['single', 'variant', 'composite']).default('single'),
  baseUnit: z.string().optional(),
  isSerializable: z.boolean().optional(),
  serialNumbersInput: z.string().optional(),
  uomConversions: z.array(z.object({
    unitName: z.string().min(1, t('inventory.valUnitNameRequired')),
    multiplier: z.coerce.number().min(1, t('inventory.valMultiplierMin')),
    price: z.preprocess(
      (val) => (val === '' || val === null || val === undefined || (typeof val === 'number' && Number.isNaN(val)) ? undefined : val),
      z.coerce.number().min(0, t('inventory.valPriceRequired')).optional()
    ),
    wholesalePrice: z.preprocess(
      (val) => (val === '' || val === null || val === undefined || (typeof val === 'number' && Number.isNaN(val)) ? undefined : val),
      z.coerce.number().min(0, t('inventory.valPriceRequired')).optional()
    ),
    barcode: z.string().optional(),
  })).optional(),
  components: z.array(z.object({
    productId: z.string().min(1, t('inventory.valProductRequired')),
    quantity: z.coerce.number().min(1, t('inventory.valQuantityRequired'))
  })).optional(),
});

type ProductFormValues = z.infer<ReturnType<typeof makeProductSchema>>;


export default function AddProductPage() {
  const router = useRouter();
  const { toast } = useToast();
  const { t } = useI18n();
  const productSchema = React.useMemo(() => makeProductSchema(t), [t]);
  const { business, products, currentUserProfile, isLoading, addToQueue, addProductWithImage } = usePOS();
  const isReadOnly = business ? isCoreFeatureBlocked(business) : false;
  const isWholesaleEnabled = business?.settings?.wholesaleEnabled === true;
  const industryConfig = React.useMemo(() => getIndustryConfig(business?.settings?.industry), [business?.settings?.industry]);
  const firestore = useFirestore();
  const [isSaving, setIsSaving] = React.useState(false);
  const [isAutoFilling, setIsAutoFilling] = React.useState(false);
  const isSubmitting = React.useRef(false);
  const [imageFile, setImageFile] = React.useState<File | null>(null);
  const [imagePreview, setImagePreview] = React.useState<string | null>(null);

  const [entryDateInput, setEntryDateInput] = React.useState("");
  const [isScannerOpen, setIsScannerOpen] = React.useState(false);
  const [isVisualStockDialogOpen, setIsVisualStockDialogOpen] = React.useState(false);
  const [showPackUnits, setShowPackUnits] = React.useState(false);
  const [isTauri, setIsTauri] = React.useState(false);
  const [showUpgradeOverlay, setShowUpgradeOverlay] = React.useState(false);

  // Variant Builder State
  const [variantAttributes, setVariantAttributes] = React.useState<{ name: string; values: string }[]>([
    industryConfig.variantPresets?.[0] || { name: 'Size', values: 'S, M, L' }
  ]);
  const [variantMatrix, setVariantMatrix] = React.useState<{ combo: string; sku: string; price: number; stock: number; costPrice?: number; imageUrl?: string }[]>([]);

  React.useEffect(() => {
    if (industryConfig.variantPresets?.[0]) {
      setVariantAttributes(prev => {
        if (prev.length === 1 && prev[0].name === 'Size' && prev[0].values === 'S, M, L' && industryConfig.variantPresets![0].name !== 'Size') {
          return [industryConfig.variantPresets![0]];
        }
        return prev;
      });
    }
  }, [industryConfig]);

  React.useEffect(() => {
    setIsTauri(typeof window !== 'undefined' && (window as any).__TAURI_INTERNALS__);
  }, []);

    const userProfile = currentUserProfile;

  React.useEffect(() => {
    if (userProfile) {
      const hasPermission = userProfile.permissions?.manage_inventory ?? (userProfile.role === 'admin' || userProfile.role === 'manager');
      if (!hasPermission) {
        toast({ variant: 'destructive', title: t('inventory.permissionDeniedTitle'), description: t('inventory.permissionAddProducts') });
        router.push('/inventory');
      }
    }
  }, [userProfile, router, toast, t]);

  const form = useForm<ProductFormValues>({
    resolver: zodResolver(productSchema),
    defaultValues: {
      name: "",
      description: "",
      price: undefined,
      costPrice: undefined,
      stock: undefined,
      lowStockThreshold: undefined,
      sku: "",
      category: "",
      expiryDate: undefined,
      categoryType: "product",
      type: "single",
      baseUnit: "Piece",
      uomConversions: [],
      components: [],
    },
  });

  // Update variant matrix when attributes or base price changes
  React.useEffect(() => {
    const basePrice = form.getValues('price') || 0;
    const baseCost = form.getValues('costPrice') || undefined;
    const baseStock = form.getValues('stock') || 0;
    const baseSku = form.getValues('sku') || '';
    
    // Simple matrix generation based on comma separated values
    const validAttrs = variantAttributes.filter(a => a.name.trim() && a.values.trim());
    
    if (validAttrs.length === 0) {
      setVariantMatrix([]);
      return;
    }

    // Generate cartesian product of values
    const generateCombos = (attrs: { name: string; values: string }[]) => {
      let combos: string[][] = [[]];
      for (const attr of attrs) {
        const vals = attr.values.split(',').map(v => v.trim()).filter(Boolean);
        const nextCombos: string[][] = [];
        for (const val of vals) {
          for (const combo of combos) {
            nextCombos.push([...combo, val]);
          }
        }
        combos = nextCombos;
      }
      return combos.map(c => c.join(' / '));
    };

    const newCombos = generateCombos(validAttrs);
    
    setVariantMatrix(prev => {
      return newCombos.map(combo => {
        const existing = prev.find(p => p.combo === combo);
        if (existing) {
          // If the user selected "Has Variants" before typing the base Price/Cost below,
          // fill untouched zero/empty defaults without overwriting manually entered values.
          const nextPrice = (!existing.price || existing.price === 0) && basePrice > 0 ? basePrice : existing.price;
          const nextCost = existing.costPrice === undefined && baseCost !== undefined ? baseCost : existing.costPrice;
          const nextSku = !existing.sku && baseSku ? `${baseSku}-${combo.replace(/[^a-zA-Z0-9]/g, '')}` : existing.sku;
          if (nextPrice !== existing.price || nextCost !== existing.costPrice || nextSku !== existing.sku) {
            return { ...existing, price: nextPrice, costPrice: nextCost, sku: nextSku };
          }
          return existing;
        }
        return {
          combo,
          sku: baseSku ? `${baseSku}-${combo.replace(/[^a-zA-Z0-9]/g, '')}` : '',
          price: basePrice,
          costPrice: baseCost,
          stock: baseStock,
          imageUrl: undefined
        };
      });
    });
  }, [variantAttributes, form.watch('price'), form.watch('costPrice'), form.watch('stock'), form.watch('sku')]);

  const { fields: uomFields, append: appendUom, remove: removeUom, replace: replaceUom } = useFieldArray({
    control: form.control,
    name: "uomConversions"
  });

  const { fields: componentFields, append: appendComponent, remove: removeComponent } = useFieldArray({
    control: form.control,
    name: "components"
  });

  const productType = form.watch("type");
  const categoryType = form.watch("categoryType");

  const MAX_FILE_SIZE = 5 * 1024 * 1024; // 5MB

  const handleImageChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file) {
      processImageFile(file);
    }
  };

  const handleNativeImageUpload = async () => {
    try {
      const { open } = await import('@tauri-apps/plugin-dialog');
      const { readFile } = await import('@tauri-apps/plugin-fs');
      
      const selected = await open({
        multiple: false,
        filters: [{
          name: 'Image',
          extensions: ['png', 'jpg', 'jpeg', 'webp']
        }]
      });

      if (selected && !Array.isArray(selected)) {
        const fileData = await readFile(selected);
        const fileName = selected.split(/[\\/]/).pop() || 'product.png';
        const ext = fileName.split('.').pop()?.toLowerCase();
        const mimeType = ext === 'png' ? 'image/png' : 'image/jpeg';
        
        const blob = new Blob([fileData], { type: mimeType });
        const file = new File([blob], fileName, { type: mimeType });
        processImageFile(file);
      }
    } catch (err) {
      console.error('Native upload failed:', err);
    }
  };

  const processImageFile = (file: File) => {
    if (file.size > MAX_FILE_SIZE) {
      toast({
        variant: 'destructive',
        title: t('inventory.imageTooLargeTitle'),
        description: t('inventory.imageTooLargeBody'),
      });
      return;
    }
    setImageFile(file);
    const reader = new FileReader();
    reader.onloadend = () => {
      setImagePreview(reader.result as string);
    };
    reader.readAsDataURL(file);
  };

  const [isNewCategoryModalOpen, setIsNewCategoryModalOpen] = React.useState(false);
  const [newCategoryName, setNewCategoryName] = React.useState("");
  const [isAddingCategory, setIsAddingCategory] = React.useState(false);

  const handleAddCategory = async () => {
    if (!newCategoryName.trim() || !business || !firestore) return;
    setIsAddingCategory(true);
    try {
      const updatedCategories = [...(business.settings?.productCategories || []), newCategoryName.trim()];
      await updateDoc(doc(firestore, 'businessInstances', business.id), {
        'settings.productCategories': updatedCategories
      });
      form.setValue('category', newCategoryName.trim());
      setNewCategoryName("");
      toast({ title: t('inventory.categoryCreatedTitle'), description: t('inventory.categoryCreatedBody', { name: newCategoryName.trim() }), variant: 'success' });
    } catch (err) {
      toast({ title: t('common.error'), description: t('inventory.categoryCreateFailed'), variant: 'destructive' });
    } finally {
      setIsAddingCategory(false);
    }
  };

  const handleDeleteCategory = async (catToDelete: string) => {
    if (!business || !firestore) return;
    try {
      const updatedCategories = (business.settings?.productCategories || []).filter(c => c !== catToDelete);
      await updateDoc(doc(firestore, 'businessInstances', business.id), {
        'settings.productCategories': updatedCategories
      });
      if (form.getValues('category') === catToDelete) {
        form.setValue('category', '');
      }
      toast({ title: t('inventory.categoryDeletedTitle'), description: t('inventory.categoryDeletedBody', { name: catToDelete }), variant: 'success' });
    } catch (err) {
      toast({ title: t('common.error'), description: t('inventory.categoryDeleteFailed'), variant: 'destructive' });
    }
  };

  const handleBarcodeScanned = (barcode: string) => {
    form.setValue('sku', barcode);
    setIsScannerOpen(false);
  };

  const onSubmit = async (values: ProductFormValues) => {
    if (isSaving || isSubmitting.current) return;
    isSubmitting.current = true;
    setIsSaving(true);

    if (!userProfile || !firestore || !business || !products) {
      toast({ variant: 'destructive', title: t('common.error'), description: t('inventory.sessionMissing') });
      isSubmitting.current = false;
      setIsSaving(false);
      return;
    }

    const hasInventoryPermission = userProfile.permissions?.manage_inventory ?? (userProfile.role === 'admin' || userProfile.role === 'manager');
    if (!hasInventoryPermission) {
      toast({ variant: 'destructive', title: t('inventory.permissionDeniedTitle'), description: t('inventory.permissionAddProducts') });
      isSubmitting.current = false;
      setIsSaving(false);
      router.push('/inventory');
      return;
    }

    if (isCoreFeatureBlocked(business)) {
      setShowUpgradeOverlay(true);
      isSubmitting.current = false;
      setIsSaving(false);
      return;
    }

    const currentPlan = isTrialActive(business)
      ? `${getTrialDurationDays(business)}-day Pro trial`
      : effectivePlan(business);
    const limit = productLimit(business);

    if (limit !== Infinity && products.length >= limit) {
      toast({
        variant: 'destructive',
        title: t('inventory.productLimitTitle'),
        description: t('inventory.productLimitBody', { limit: limit.toLocaleString(), plan: currentPlan }),
      });
      isSubmitting.current = false;
      setIsSaving(false);
      return;
    }

    // Optimistic Add via Context (handles background upload)
    try {
      // Parse backdate entry date if provided (plain YYYY-MM-DD at local noon avoids UTC day drift)
      let customCreatedAt: Date | undefined;
      if (entryDateInput && entryDateInput.trim()) {
        const trimmedEntry = entryDateInput.trim();
        const parsedEntry = /^\d{4}-\d{2}-\d{2}$/.test(trimmedEntry)
          ? new Date(`${trimmedEntry}T12:00:00`)
          : new Date(trimmedEntry);
        if (!isNaN(parsedEntry.getTime())) {
          customCreatedAt = parsedEntry;
        }
      }

      // 1. Prepare data
      const newProductId = crypto.randomUUID ? crypto.randomUUID() : Date.now().toString();

      const industryConfig = getIndustryConfig(business?.settings?.industry);
      const rawSerials = values.serialNumbersInput
        ? values.serialNumbersInput.split(/[\n,]+/).map(s => s.trim()).filter(Boolean)
        : [];
      
      const { serialNumbersInput: _, ...pureValues } = values;
      const cleanUoms = sanitizeUomConversions(pureValues.uomConversions);
      const cleanWholesalePrice = sanitizeOptionalUomPrice(pureValues.wholesalePrice);

      const cleanExpiryDate = toExpiryIsoDate(pureValues.expiryDate) ?? undefined;

      const dataToSave = {
        ...pureValues,
        expiryDate: cleanExpiryDate,
        wholesalePrice: cleanWholesalePrice,
        uomConversions: cleanUoms.length > 0 ? cleanUoms : undefined,
        id: newProductId,
        businessId: userProfile.businessId,
        isSerializable: rawSerials.length > 0 || !!values.isSerializable || !!industryConfig.hasSerialNumbers,
        serialNumbers: rawSerials,
        ...(imagePreview && imagePreview.startsWith('http') ? { imageUrl: imagePreview } : {}),
        ...(customCreatedAt ? { createdAt: customCreatedAt } : {}),
      };

      // Remove undefined values
      const cleanData = Object.fromEntries(Object.entries(dataToSave).filter(([_, v]) => v !== undefined));

      if (values.type === 'variant') {
        // Parent Product
        const parentData = {
          ...cleanData,
          stock: 0,
        };
        addProductWithImage(parentData, imageFile);

        // Child Variants
        variantMatrix.forEach(variant => {
          const childId = crypto.randomUUID ? crypto.randomUUID() : Date.now().toString() + Math.random();
          const variantUoms = resolveVariantUomConversions(
            Number(cleanData.price) || 0,
            Number(variant.price) || 0,
            cleanUoms,
          );
          const { uomConversions: _parentUoms, wholesalePrice: _parentWs, ...childBaseData } = cleanData as any;
          const sameAsParentPrice = Math.abs((Number(cleanData.price) || 0) - (Number(variant.price) || 0)) < 0.001;
          const childData = {
            ...childBaseData,
            ...(sameAsParentPrice && cleanWholesalePrice !== undefined ? { wholesalePrice: cleanWholesalePrice } : {}),
            ...(variantUoms && variantUoms.length > 0 ? { uomConversions: variantUoms } : {}),
            id: childId,
            type: 'single', // child is effectively a single item
            parentId: newProductId,
            variantName: 'Variant',
            variantValue: variant.combo,
            sku: variant.sku,
            price: variant.price,
            costPrice: variant.costPrice,
            stock: variant.stock,
            name: `${cleanData.name} - ${variant.combo}`,
            ...(variant.imageUrl ? { imageUrl: variant.imageUrl } : {})
          };
          addToQueue({
            type: 'add-product',
            payload: { ...childData, createdAt: Date.now(), updatedAt: Date.now() }
          }, t('inventory.queueAddedVariant', { name: childData.name }));
        });
      } else {
        // 2. Call context function (Fast/Sync initial queueing)
        addProductWithImage({
          ...cleanData,
          stock: cleanData.stock ?? 0,
        }, imageFile);
      }

      // 3. Log Audit Event (Non-blocking)
      logAuditEvent(firestore, business.id, userProfile, {
        action: 'product.create',
        entity: { type: 'Product', id: newProductId, name: values.name },
        details: { price: values.price, stock: values.stock || 0, sku: values.sku }
      }).catch(err => console.warn("Audit log background failed:", err));

      // 4. Navigate immediately
      toast({ title: t('inventory.productSavedTitle'), description: t('inventory.productSavedBody', { name: values.name }) });
      
      // We intentionally do NOT reset `isSubmitting` and `isSaving` to false here.
      // Resetting them would allow double-clicks to trigger another submission 
      // while the Next.js router is still transitioning to the new page.

      router.push('/inventory');

    } catch (error: any) {
      console.error("Failed to prepare product:", error);
      toast({ variant: 'destructive', title: t('inventory.saveFailedTitle'), description: error.message || t('inventory.saveFailedBody') });
      isSubmitting.current = false;
      setIsSaving(false);
    }
  };

  const handleAutoFillFromWeb = React.useCallback(async () => {
    const rawName = (form.getValues('name') || '').trim();
    const rawSku = (form.getValues('sku') || '').trim();
    const lookupQuery = rawName || rawSku;
    if (lookupQuery.length < 2) {
      toast({
        variant: 'destructive',
        title: t('inventory.autoFillNeedNameTitle'),
        description: t('inventory.autoFillNeedNameBody'),
      });
      return;
    }

    setIsAutoFilling(true);
    try {
      const token = await getAuth().currentUser?.getIdToken();
      if (!token) {
        throw new Error(t('inventory.autoFillAuthError'));
      }

      const res = await fetch(`${apiBase()}/api/ai/product-autofill`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          query: lookupQuery,
          barcode: rawSku || undefined,
          industry: business?.settings?.industry,
          availableCategories: business?.settings?.productCategories || [],
        }),
      });
      const data = await res.json();
      if (!res.ok || !data?.spec) {
        throw new Error(data?.error || t('inventory.autoFillFailedBody'));
      }

      const spec = data.spec;
      const filled: string[] = [];

      if (!rawName && spec.canonicalName) {
        form.setValue('name', spec.canonicalName, { shouldDirty: true });
        filled.push(t('common.name'));
      }
      if (!form.getValues('description') && spec.description) {
        form.setValue('description', spec.description, { shouldDirty: true });
        filled.push(t('common.description'));
      }
      if (!(form.getValues as any)('manufacturer') && spec.manufacturer) {
        (form.setValue as any)('manufacturer', spec.manufacturer, { shouldDirty: true });
        filled.push(spec.manufacturer);
      }
      if (!(form.getValues as any)('dosage') && spec.dosage) {
        (form.setValue as any)('dosage', spec.dosage, { shouldDirty: true });
        filled.push(spec.dosage);
      }
      if (!(form.getValues as any)('brand') && spec.brand) {
        (form.setValue as any)('brand', spec.brand, { shouldDirty: true });
      }
      if (!form.getValues('category') && spec.category) {
        form.setValue('category', spec.category, { shouldDirty: true });
        filled.push(spec.category);
      }
      const currentBase = (form.getValues('baseUnit') || '').trim();
      if ((!currentBase || currentBase.toLowerCase() === 'piece') && spec.baseUnit) {
        form.setValue('baseUnit', spec.baseUnit, { shouldDirty: true });
        filled.push(spec.baseUnit);
      }
      const currentUoms = form.getValues('uomConversions') || [];
      if (currentUoms.length === 0 && spec.suggestedUom?.unitName && spec.suggestedUom?.multiplier >= 2) {
        appendUom({
          unitName: spec.suggestedUom.unitName,
          multiplier: spec.suggestedUom.multiplier,
          price: undefined,
          wholesalePrice: undefined,
          barcode: '',
        });
        setShowPackUnits(true);
        filled.push(`1 ${spec.suggestedUom.unitName} = ${spec.suggestedUom.multiplier}`);
      }
      if (!imagePreview && spec.imageUrl) {
        setImagePreview(spec.imageUrl);
        filled.push(t('inventory.productImage'));
      }

      toast({
        variant: 'success',
        title: t('inventory.autoFillSuccessTitle'),
        description:
          filled.length > 0
            ? t('inventory.autoFillSuccessBody', { fields: filled.join(', ') })
            : t('inventory.autoFillNoNewFields'),
      });
    } catch (err: any) {
      toast({
        variant: 'destructive',
        title: t('inventory.autoFillFailedTitle'),
        description: err?.message || t('inventory.autoFillFailedBody'),
      });
    } finally {
      setIsAutoFilling(false);
    }
  }, [form, business?.settings?.industry, business?.settings?.productCategories, imagePreview, appendUom, toast, t]);

  const handleInvalidSubmit = React.useCallback((errors: any) => {
    const firstMsg = extractFirstFormError(errors) || 'Please check the highlighted fields before saving.';
    toast({
      variant: 'destructive',
      title: 'Cannot Save Product',
      description: firstMsg,
    });
    if (typeof document !== 'undefined') {
      requestAnimationFrame(() => {
        const el = document.querySelector('[aria-invalid="true"]') as HTMLElement | null;
        if (el) {
          el.scrollIntoView({ behavior: 'smooth', block: 'center' });
          el.focus?.();
        }
      });
    }
  }, [toast]);

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(onSubmit, handleInvalidSubmit)} noValidate className="grid flex-1 auto-rows-max gap-4 w-full max-w-full px-1.5 sm:px-0 overflow-x-hidden">
        <div className="flex flex-wrap items-center gap-2 sm:gap-4">
          <Button variant="outline" size="icon" className="h-7 w-7" asChild>
            <Link href="/inventory">
              <ChevronLeft className="h-4 w-4" />
              <span className="sr-only">{t('common.back')}</span>
            </Link>
          </Button>
          <h1 className="flex-1 min-w-0 text-xl font-semibold tracking-tight break-words leading-normal md:leading-relaxed">
            {categoryType === 'service' ? t('inventory.addNewService') : t('inventory.addNewProduct')}
          </h1>
          <div className="hidden items-center gap-2 md:ml-auto md:flex">
            <Button variant="outline" size="default" type="button" onClick={() => router.push('/inventory')}>
              {t('common.discard')}
            </Button>
            <Button
              size="default"
              type="submit"
              disabled={isSaving || isReadOnly}
              title={isReadOnly ? 'Plan expired (Read-only mode)' : undefined}
              className="disabled:opacity-40 disabled:cursor-not-allowed"
            >
              {isSaving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {categoryType === 'service' ? t('inventory.saveService') : t('inventory.saveProduct')}
            </Button>
          </div>
        </div>
        <div className="grid gap-4 md:grid-cols-[1fr_250px] lg:grid-cols-3 lg:gap-8">
          <div className="grid auto-rows-max items-start gap-4 lg:col-span-2 lg:gap-8">
            <Card>
              <CardHeader>
                <CardTitle>{categoryType === 'service' ? t('inventory.serviceDetails') : t('inventory.productDetails')}</CardTitle>
                <CardDescription>
                  {categoryType === 'service' ? t('inventory.serviceDetailsHint') : t('inventory.productDetailsHint')}
                </CardDescription>
              </CardHeader>
              <CardContent>
                <div className="grid gap-6">
                  <FormField
                    control={form.control}
                    name="name"
                    render={({ field }) => (
                      <FormItem>
                        <div className="flex items-center justify-between gap-2">
                          <FormLabel>{t('common.name')}</FormLabel>
                          <div className="flex items-center gap-2 flex-wrap justify-end">
                            {imagePreview && (
                              <div className="relative w-7 h-7 rounded-md overflow-hidden border border-border shadow-2xs shrink-0">
                                <Image src={imagePreview} alt="Preview" fill className="object-cover" />
                              </div>
                            )}
                            {categoryType === 'product' && (
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                disabled={isReadOnly || isAutoFilling}
                                onClick={handleAutoFillFromWeb}
                                className="h-7 text-xs gap-1.5 bg-orange-50/80 dark:bg-orange-950/40 text-primary border-orange-200 dark:border-orange-500/30 hover:bg-orange-100/80 dark:hover:bg-orange-950/70 hover:text-primary transition-all font-semibold cursor-pointer"
                              >
                                {isAutoFilling ? (
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                ) : (
                                  <Sparkles className="h-3.5 w-3.5" />
                                )}
                                <span>{isAutoFilling ? t('inventory.autoFilling') : t('inventory.autoFillWeb')}</span>
                              </Button>
                            )}
                            <UnsplashImagePicker
                              onImageSelect={(url, file) => {
                                setImagePreview(url);
                                setImageFile(file);
                              }}
                              initialSearchQuery={form.watch('name')}
                              disabled={isReadOnly}
                              trigger={
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="sm"
                                  className="h-7 text-xs gap-1.5 text-primary border-primary/30 hover:bg-primary/10 hover:text-primary transition-all font-medium"
                                >
                                  <Search className="h-3.5 w-3.5" />
                                  <span>{imagePreview ? 'Change Web Image' : 'Search Web for Image'}</span>
                                </Button>
                              }
                            />
                          </div>
                        </div>
                        <FormControl>
                          <Input placeholder={t('inventory.namePlaceholder')} {...field} />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                  <FormField
                    control={form.control}
                    name="description"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>{t('common.description')}</FormLabel>
                        <FormControl>
                          <Textarea placeholder={t('inventory.descriptionPlaceholder')} className="min-h-32" {...field} />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                </div>
              </CardContent>
            </Card>

            {categoryType === 'product' && (
              <Card>
                <CardHeader>
                  <CardTitle>{t('inventory.inventoryConfig')}</CardTitle>
                  <CardDescription>Choose whether this is a single item or comes in separate options (like Size or Color), and optionally add bulk Pack/Carton pricing.</CardDescription>
                </CardHeader>
                <CardContent className="space-y-6">
                  <FormField
                    control={form.control}
                    name="type"
                    render={({ field }) => (
                      <FormItem className="space-y-3">
                        <FormLabel>{t('inventory.productType')}</FormLabel>
                        <FormControl>
                          <RadioGroup
                            onValueChange={field.onChange}
                            value={field.value}
                            className="grid grid-cols-1 sm:grid-cols-2 gap-3"
                          >
                            <Label
                              htmlFor="add-type-single"
                              className={cn(
                                "flex items-start gap-3 rounded-xl border-2 p-3.5 cursor-pointer transition-all",
                                field.value === 'single'
                                  ? "border-primary bg-primary/5 shadow-2xs"
                                  : "border-muted bg-popover hover:bg-accent/50"
                              )}
                            >
                              <RadioGroupItem value="single" id="add-type-single" className="mt-0.5" />
                              <div className="space-y-1">
                                <span className="font-semibold text-sm flex items-center gap-1.5">
                                  <Package className="h-4 w-4 text-primary" />
                                  {t('inventory.standardItem')}
                                </span>
                                <p className="text-xs text-muted-foreground font-normal leading-relaxed">
                                  One item with one shared stock count. Still supports selling in Packs or Cartons below.
                                </p>
                              </div>
                            </Label>

                            <Label
                              htmlFor="add-type-variant"
                              className={cn(
                                "flex items-start gap-3 rounded-xl border-2 p-3.5 cursor-pointer transition-all",
                                field.value === 'variant'
                                  ? "border-primary bg-primary/5 shadow-2xs"
                                  : "border-muted bg-popover hover:bg-accent/50"
                              )}
                            >
                              <RadioGroupItem value="variant" id="add-type-variant" className="mt-0.5" />
                              <div className="space-y-1">
                                <span className="font-semibold text-sm flex items-center gap-1.5">
                                  <Layers className="h-4 w-4 text-primary" />
                                  Has Variants (Size, Color, Strength)
                                </span>
                                <p className="text-xs text-muted-foreground font-normal leading-relaxed">
                                  Separate options that each track their own stock, price, and barcode.
                                </p>
                              </div>
                            </Label>
                          </RadioGroup>
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />

                  <Separator />

                  <div className="space-y-4">
                    <div className="flex items-center justify-between gap-4 rounded-xl border bg-muted/20 p-3.5">
                      <div className="space-y-0.5">
                        <div className="flex items-center gap-1.5">
                          <Label htmlFor="sell-in-packs-toggle" className="text-sm font-semibold cursor-pointer">
                            Sell in Packs or Cartons?
                          </Label>
                          <Badge variant="outline" className="text-[10px] font-normal">Same Stock Pool</Badge>
                        </div>
                        <p className="text-xs text-muted-foreground leading-relaxed">
                          Optional — sell this same stock in larger groups (e.g. 1 Pack = 10 {form.watch('baseUnit') || 'Pieces'}, 1 Carton = 12 Packs). Selling a Pack automatically subtracts from your single stock count.
                        </p>
                      </div>
                      <Switch
                        id="sell-in-packs-toggle"
                        checked={showPackUnits || uomFields.length > 0}
                        onCheckedChange={(checked) => {
                          setShowPackUnits(checked);
                          if (checked && uomFields.length === 0) {
                            appendUom({ unitName: "Pack", multiplier: 10, price: undefined, wholesalePrice: undefined, barcode: "" });
                          } else if (!checked) {
                            replaceUom([]);
                          }
                        }}
                      />
                    </div>

                    {(showPackUnits || uomFields.length > 0) && (
                      <div className="space-y-4 pl-1 animate-in fade-in duration-200">
                        <div className="flex flex-wrap items-end justify-between gap-3">
                          <div className="w-full sm:w-64">
                            <FormField
                              control={form.control}
                              name="baseUnit"
                              render={({ field }) => (
                                <FormItem>
                                  <FormLabel className="text-xs">{t('inventory.baseUnit')}</FormLabel>
                                  <FormControl>
                                    <Input placeholder={t('inventory.baseUnitPlaceholder')} {...field} />
                                  </FormControl>
                                  <FormMessage />
                                  <FormDescription className="text-[11px] text-muted-foreground">
                                    {t('inventory.baseUnitHint')}
                                  </FormDescription>
                                </FormItem>
                              )}
                            />
                          </div>
                          <Button type="button" variant="outline" size="sm" onClick={() => appendUom({ unitName: "", multiplier: 10, price: undefined, wholesalePrice: undefined, barcode: "" })}>
                            <Plus className="h-4 w-4 mr-2" /> Add Pack / Carton
                          </Button>
                        </div>

                    {uomFields.map((field, index) => {
                      const watchedBaseUnit = form.watch('baseUnit') || 'base unit';
                      const watchedBasePrice = Number(form.watch('price')) || 0;
                      const watchedBaseWs = sanitizeOptionalUomPrice(form.watch('wholesalePrice'));
                      const watchedUnitName = form.watch(`uomConversions.${index}.unitName`) || 'pack';
                      const watchedMult = normalizeMultiplier(form.watch(`uomConversions.${index}.multiplier`));
                      const watchedPackRetail = sanitizeOptionalUomPrice(form.watch(`uomConversions.${index}.price`));
                      const watchedPackWs = sanitizeOptionalUomPrice(form.watch(`uomConversions.${index}.wholesalePrice`));
                      const autoPrice = watchedBasePrice * watchedMult;
                      const autoWsPrice = watchedBaseWs !== undefined ? watchedBaseWs * watchedMult : 0;
                      const effectiveRetailPack = watchedPackRetail ?? autoPrice;
                      const effectiveWsPack = watchedPackWs ?? (autoWsPrice > 0 ? autoWsPrice : undefined);
                      const currSym = business?.settings?.currency || '₦';

                      return (
                      <div key={field.id} className={cn("grid grid-cols-1 sm:grid-cols-2 gap-3 items-start p-3 border rounded-lg bg-muted/30", isWholesaleEnabled ? "lg:grid-cols-5" : "lg:grid-cols-4")}>
                        <FormField
                          control={form.control}
                          name={`uomConversions.${index}.unitName`}
                          render={({ field }) => (
                            <FormItem>
                              <FormLabel className="text-xs">{t('inventory.unitName')}</FormLabel>
                              <FormControl><Input placeholder={t('inventory.unitNamePlaceholder')} {...field} /></FormControl>
                              <FormMessage />
                              <FormDescription className="text-[11px] text-muted-foreground">
                                {t('inventory.uomUnitNameHint')}
                              </FormDescription>
                            </FormItem>
                          )}
                        />
                        <FormField
                          control={form.control}
                          name={`uomConversions.${index}.multiplier`}
                          render={({ field }) => (
                            <FormItem>
                              <FormLabel className="text-xs">{t('inventory.uomMultiplier')}</FormLabel>
                              <FormControl><Input type="number" min={1} {...field} /></FormControl>
                              <FormMessage />
                              <FormDescription className="text-[11px] text-muted-foreground">
                                {t('inventory.uomMultiplierHint', { baseUnit: watchedBaseUnit, unitName: watchedUnitName })}
                              </FormDescription>
                            </FormItem>
                          )}
                        />
                        <FormField
                          control={form.control}
                          name={`uomConversions.${index}.price`}
                          render={({ field }) => (
                            <FormItem>
                              <FormLabel className="text-xs">{t('inventory.priceOptional')}</FormLabel>
                              <FormControl>
                                <Input
                                  type="number"
                                  min={0}
                                  step="0.01"
                                  placeholder={autoPrice > 0 ? `${autoPrice}` : t('inventory.priceOverride')}
                                  {...field}
                                  value={field.value ?? ''}
                                />
                              </FormControl>
                              <FormMessage />
                              <FormDescription className="text-[11px] text-muted-foreground">
                                {autoPrice > 0
                                  ? t('inventory.uomPriceAutoHint', { price: `${currSym}${autoPrice.toLocaleString()}` })
                                  : t('inventory.uomPriceOptionalHint')}
                              </FormDescription>
                            </FormItem>
                          )}
                        />
                        {isWholesaleEnabled && (
                          <FormField
                            control={form.control}
                            name={`uomConversions.${index}.wholesalePrice`}
                            render={({ field }) => (
                              <FormItem>
                                <FormLabel className="text-xs">{t('inventory.wholesalePriceOptional')}</FormLabel>
                                <FormControl>
                                  <Input
                                    type="number"
                                    min={0}
                                    step="0.01"
                                    placeholder={autoWsPrice > 0 ? `${autoWsPrice}` : t('inventory.wholesalePricePlaceholder')}
                                    {...field}
                                    value={field.value ?? ''}
                                  />
                                </FormControl>
                                <FormMessage />
                                <FormDescription className="text-[11px] text-muted-foreground">
                                  {autoWsPrice > 0
                                    ? t('inventory.uomPriceAutoHint', { price: `${currSym}${autoWsPrice.toLocaleString()}` })
                                    : t('inventory.uomWholesaleHint')}
                                </FormDescription>
                              </FormItem>
                            )}
                          />
                        )}
                        <div className="flex gap-2 items-start">
                          <FormField
                            control={form.control}
                            name={`uomConversions.${index}.barcode`}
                            render={({ field }) => (
                              <FormItem className="flex-1">
                                <FormLabel className="text-xs">{t('inventory.uomBarcodeLabel')}</FormLabel>
                                <FormControl>
                                  <Input
                                    placeholder={t('inventory.uomBarcodePlaceholder')}
                                    {...field}
                                    value={field.value ?? ''}
                                  />
                                </FormControl>
                                <FormMessage />
                                <FormDescription className="text-[11px] text-muted-foreground">
                                  {t('inventory.uomBarcodeHint', { unitName: watchedUnitName })}
                                </FormDescription>
                              </FormItem>
                            )}
                          />
                          <Button type="button" variant="ghost" size="icon" onClick={() => removeUom(index)} className="text-destructive mt-6 shrink-0"><Trash className="h-4 w-4" /></Button>
                        </div>
                        <div className={cn("sm:col-span-2 pt-2 border-t border-border/50 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-muted-foreground", isWholesaleEnabled ? "lg:col-span-5" : "lg:col-span-4")}>
                          <span className="font-semibold text-foreground">
                            1 {watchedUnitName} = {watchedMult} {watchedBaseUnit}
                          </span>
                          {effectiveRetailPack > 0 && (
                            <span>
                              {isWholesaleEnabled ? t('pos.retailMode') : t('common.price')}: <strong className="text-foreground">{currSym}{effectiveRetailPack.toLocaleString()}</strong> ({currSym}{(Math.round((effectiveRetailPack / watchedMult) * 100) / 100).toLocaleString()}/{watchedBaseUnit})
                            </span>
                          )}
                          {isWholesaleEnabled && effectiveWsPack !== undefined && effectiveWsPack > 0 && (
                            <span>
                              {t('pos.wholesaleMode')}: <strong className="text-primary">{currSym}{effectiveWsPack.toLocaleString()}</strong> ({currSym}{(Math.round((effectiveWsPack / watchedMult) * 100) / 100).toLocaleString()}/{watchedBaseUnit})
                            </span>
                          )}
                        </div>
                      </div>
                      );
                    })}
                      </div>
                    )}
                  </div>

                    {productType === 'variant' && (
                      <>
                        <Separator />
                        <div className="space-y-4">
                          <div className="flex items-center justify-between">
                            <div>
                              <FormLabel className="text-sm font-semibold">{t('inventory.variantAttributes')}</FormLabel>
                              <FormDescription className="text-xs mt-0.5">{t('inventory.variantAttributesHint')}</FormDescription>
                            </div>
                            <Button type="button" variant="outline" size="sm" onClick={() => setVariantAttributes([...variantAttributes, { name: '', values: '' }])}>
                              <Plus className="h-4 w-4 mr-2" /> {t('inventory.addAttribute')}
                            </Button>
                          </div>

                          {industryConfig.variantPresets && industryConfig.variantPresets.length > 0 && (
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="text-[11px] text-muted-foreground font-medium">
                                {industryConfig.label} Presets:
                              </span>
                              {industryConfig.variantPresets.map((preset, pIdx) => (
                                <button
                                  key={pIdx}
                                  type="button"
                                  onClick={() => {
                                    setVariantAttributes(prev => {
                                      const existingIdx = prev.findIndex(a => a.name.toLowerCase() === preset.name.toLowerCase());
                                      if (existingIdx >= 0) {
                                        const updated = [...prev];
                                        updated[existingIdx] = { ...preset };
                                        return updated;
                                      }
                                      if (prev.length === 1 && !prev[0].name.trim() && !prev[0].values.trim()) {
                                        return [preset];
                                      }
                                      return [...prev, preset];
                                    });
                                  }}
                                  className="text-[11px] font-semibold px-2 py-0.5 rounded-md bg-secondary/80 hover:bg-primary hover:text-primary-foreground border border-border transition-all flex items-center gap-1 active:scale-95 cursor-pointer shadow-2xs"
                                >
                                  <span>+ {preset.name}</span>
                                  <span className="text-[10px] opacity-75 font-normal">({preset.values})</span>
                                </button>
                              ))}
                            </div>
                          )}

                          {variantAttributes.map((attr, index) => (
                            <div key={index} className="grid grid-cols-1 sm:grid-cols-5 gap-3 items-end p-3 border rounded-lg bg-muted/30">
                              <div className="sm:col-span-2">
                                <Label className="text-xs">{t('inventory.attributeName')}</Label>
                                <Input
                                  placeholder={t('inventory.attributeNamePlaceholder')}
                                  value={attr.name}
                                  onChange={(e) => {
                                    const newAttrs = [...variantAttributes];
                                    newAttrs[index].name = e.target.value;
                                    setVariantAttributes(newAttrs);
                                  }}
                                />
                              </div>
                              <div className="sm:col-span-2">
                                <Label className="text-xs">{t('inventory.attributeValues')}</Label>
                                <Input
                                  placeholder={t('inventory.attributeValuesPlaceholder')}
                                  value={attr.values}
                                  onChange={(e) => {
                                    const newAttrs = [...variantAttributes];
                                    newAttrs[index].values = e.target.value;
                                    setVariantAttributes(newAttrs);
                                  }}
                                />
                              </div>
                              <Button type="button" variant="ghost" size="icon" onClick={() => setVariantAttributes(variantAttributes.filter((_, i) => i !== index))} className="text-destructive"><Trash className="h-4 w-4" /></Button>
                            </div>
                          ))}

                          {variantMatrix.length > 0 && (
                            <div className="mt-4">
                              <Label className="mb-2 block font-semibold text-base">
                                {t('inventory.variantMatrixTitle')} ({variantMatrix.length})
                              </Label>
                              <div className="border rounded-xl overflow-x-auto shadow-sm bg-card">
                                <table className="w-full text-sm text-left">
                                  <thead className="bg-muted/80 text-muted-foreground uppercase text-[10px] tracking-wider">
                                    <tr>
                                      <th className="px-3 py-3 w-20">{t('inventory.colPhoto')}</th>
                                      <th className="px-3 py-3">{t('inventory.colVariantOption')}</th>
                                      <th className="px-3 py-3 w-28">{t('inventory.sku')}</th>
                                      <th className="px-3 py-3 w-24">{t('common.price')}</th>
                                      <th className="px-3 py-3 w-24">{t('inventory.colCost')}</th>
                                      <th className="px-3 py-3 w-20">{t('inventory.stock')}</th>
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {variantMatrix.map((v, i) => (
                                      <tr key={i} className="border-t hover:bg-muted/30 transition-colors">
                                        <td className="px-3 py-3">
                                          <div className="relative group">
                                            {v.imageUrl ? (
                                              <div className="relative h-12 w-12 rounded-lg overflow-hidden border border-border">
                                                <img src={v.imageUrl} alt={v.combo} className="h-full w-full object-cover" />
                                                <button
                                                  type="button"
                                                  onClick={() => {
                                                    const newM = [...variantMatrix];
                                                    newM[i].imageUrl = undefined;
                                                    setVariantMatrix(newM);
                                                  }}
                                                  className="absolute inset-0 bg-black/60 text-white flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity text-xs font-bold"
                                                >
                                                  {t('common.remove')}
                                                </button>
                                              </div>
                                            ) : (
                                              <label className="h-12 w-12 rounded-lg border-2 border-dashed border-muted-foreground/30 hover:border-primary flex flex-col items-center justify-center cursor-pointer bg-muted/20 hover:bg-primary/5 transition-all text-muted-foreground hover:text-primary">
                                                <Upload className="h-4 w-4" />
                                                <span className="text-[9px] font-medium mt-0.5">{t('common.upload')}</span>
                                                <input
                                                  type="file"
                                                  accept="image/*"
                                                  className="hidden"
                                                  onChange={(e) => {
                                                    const file = e.target.files?.[0];
                                                    if (file) {
                                                      const reader = new FileReader();
                                                      reader.onloadend = () => {
                                                        const newM = [...variantMatrix];
                                                        newM[i].imageUrl = reader.result as string;
                                                        setVariantMatrix(newM);
                                                      };
                                                      reader.readAsDataURL(file);
                                                    }
                                                  }}
                                                />
                                              </label>
                                            )}
                                          </div>
                                        </td>
                                        <td className="px-3 py-3 font-semibold text-foreground">{v.combo}</td>
                                        <td className="px-3 py-3">
                                          <Input className="h-9" value={v.sku} onChange={(e) => {
                                            const newM = [...variantMatrix]; newM[i].sku = e.target.value; setVariantMatrix(newM);
                                          }} />
                                        </td>
                                        <td className="px-3 py-3">
                                          <Input className="h-9" type="number" value={v.price} onChange={(e) => {
                                            const newM = [...variantMatrix]; newM[i].price = parseFloat(e.target.value) || 0; setVariantMatrix(newM);
                                          }} />
                                        </td>
                                        <td className="px-3 py-3">
                                          <Input className="h-9" type="number" value={v.costPrice || ''} onChange={(e) => {
                                            const newM = [...variantMatrix]; newM[i].costPrice = parseFloat(e.target.value) || 0; setVariantMatrix(newM);
                                          }} />
                                        </td>
                                        <td className="px-3 py-3">
                                          <Input className="h-9" type="number" step="any" value={v.stock} onChange={(e) => {
                                            const parsed = parseFloat(e.target.value);
                                            const newM = [...variantMatrix]; newM[i].stock = Number.isFinite(parsed) ? roundStockQty(parsed) : 0; setVariantMatrix(newM);
                                          }} />
                                        </td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                            </div>
                          )}
                        </div>
                      </>
                    )}
                </CardContent>
              </Card>
            )}
            <Card>
              <CardHeader>
                <CardTitle>{categoryType === 'product' ? t('inventory.pricingAndStockTitle') : t('inventory.pricingTitle')}</CardTitle>
                <CardDescription>
                  {categoryType === 'service' ? t('inventory.pricingServiceHint') : t('inventory.pricingProductHint')}
                </CardDescription>
              </CardHeader>
              <CardContent>
                <div className="grid gap-6 sm:grid-cols-2 md:grid-cols-4">
                  {categoryType === 'product' && (
                    <FormField
                      control={form.control}
                      name="sku"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>{t('inventory.barcodeSku')}</FormLabel>
                          <div className="flex gap-2">
                            <FormControl>
                              <Input placeholder={t('inventory.skuPlaceholder')} {...field} />
                            </FormControl>
                            <Button
                              type="button"
                              variant="outline"
                              size="icon"
                              onClick={() => setIsScannerOpen(true)}
                              className="shrink-0"
                            >
                              <QrCode className="h-4 w-4" />
                            </Button>
                          </div>
                          <FormDescription>
                            {t('inventory.barcodeHint')} <Link href="/support#how-barcodes-work" className="text-primary underline">{t('common.learnMore')}</Link>.
                          </FormDescription>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                  )}
                  {categoryType === 'product' && (
                    <FormField
                      control={form.control}
                      name="expiryDate"
                      render={({ field }) => (
                        <FormItem className="flex flex-col pt-2">
                          <FormLabel>{t('inventory.expiryDate')}</FormLabel>
                          <FormControl>
                            <Input
                                type="date"
                                value={toExpiryIsoDate(field.value) || ''}
                                onChange={(e) => {
                                    const val = e.target.value;
                                    field.onChange(val ? (parseExpiryDate(val) ?? undefined) : undefined);
                                }}
                            />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                  )}
                  {categoryType === 'product' && productType !== 'variant' && (
                    <FormField
                      control={form.control}
                      name="stock"
                      render={({ field }) => {
                        const rawTotal = typeof field.value === 'number' ? field.value : parseFloat(String(field.value ?? '0'));
                        const addedAmount = Number.isFinite(rawTotal) ? roundStockQty(rawTotal) : 0;

                        return (
                          <FormItem className="sm:col-span-2 md:col-span-4 border border-border/60 p-4 rounded-2xl bg-card shadow-sm">
                            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-3">
                              <div>
                                <FormLabel className="text-base font-semibold">{t('inventory.stock')}</FormLabel>
                                <p className="text-xs text-muted-foreground">
                                  Enter initial stock quantity or count units with your camera.
                                </p>
                              </div>
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                className="shrink-0 text-xs gap-1.5 border-emerald-500/40 bg-emerald-50/50 hover:bg-emerald-100/70 hover:border-emerald-500/60 dark:bg-emerald-950/20 dark:hover:bg-emerald-900/40 text-emerald-700 hover:text-emerald-800 dark:text-emerald-300 dark:hover:text-emerald-200 transition-colors font-medium shadow-none"
                                onClick={() => setIsVisualStockDialogOpen(true)}
                              >
                                <Camera className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                                <span>Visual Stock Take</span>
                              </Button>
                              <ProductVisualStockTakeDialog
                                open={isVisualStockDialogOpen}
                                onOpenChange={setIsVisualStockDialogOpen}
                                productName={form.getValues('name') || 'New Product'}
                                productImage={imagePreview}
                                currentStock={0}
                                onApplyCount={(counted) => {
                                  field.onChange(counted);
                                  toast({
                                    title: "Initial Stock Set 📦",
                                    description: `Initial stock set to ${counted} units.`,
                                    variant: "success",
                                  });
                                }}
                              />
                            </div>

                            {typeof field.value !== 'undefined' && String(field.value) !== '' && (
                              <div className="flex items-center justify-between px-4 py-3 bg-muted/60 border border-border/40 rounded-xl mb-4">
                                <div className="text-center">
                                  <p className="text-[11px] text-muted-foreground mb-0.5 uppercase tracking-wider font-semibold">Current</p>
                                  <p className="text-lg font-bold">0</p>
                                </div>
                                <div className="text-lg font-light text-muted-foreground">+</div>
                                <div className="text-center">
                                  <p className="text-[11px] text-primary mb-0.5 uppercase tracking-wider font-semibold">Initial Stock</p>
                                  <p className="text-lg font-bold text-primary">{addedAmount > 0 ? `+${addedAmount}` : addedAmount}</p>
                                </div>
                                <div className="text-lg font-light text-muted-foreground">=</div>
                                <div className="text-center">
                                  <p className="text-[11px] text-emerald-600 dark:text-emerald-400 mb-0.5 uppercase tracking-wider font-semibold">Opening Total</p>
                                  <p className="text-lg font-bold text-emerald-600 dark:text-emerald-400">{addedAmount}</p>
                                </div>
                              </div>
                            )}

                            <FormControl>
                              <Input
                                type="number"
                                step="any"
                                placeholder="25"
                                {...field}
                                value={field.value ?? ''}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  if (val === '') {
                                    field.onChange(undefined);
                                    return;
                                  }
                                  const parsed = parseFloat(val);
                                  field.onChange(Number.isFinite(parsed) ? roundStockQty(parsed) : val);
                                }}
                              />
                            </FormControl>
                            <FormMessage />
                          </FormItem>
                        );
                      }}
                    />
                  )}
                  {categoryType === 'product' && productType === 'variant' && (
                    <div className="sm:col-span-2 md:col-span-4 rounded-xl border border-dashed bg-muted/30 px-4 py-3 text-xs text-muted-foreground">
                      Each variant tracks its own stock in the <strong>Variant Image, Pricing &amp; Stock</strong> table above. The Price and Cost below act as defaults for new variants.
                    </div>
                  )}
                  {categoryType === 'product' && (
                    <FormField
                      control={form.control}
                      name="lowStockThreshold"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel className="flex items-center gap-1.5">
                            Reorder Point
                            <TooltipProvider>
                              <Tooltip delayDuration={300}>
                                <TooltipTrigger asChild>
                                  <Info className="h-4 w-4 text-muted-foreground hover:text-foreground transition-colors cursor-help" />
                                </TooltipTrigger>
                                <TooltipContent className="max-w-[250px]">
                                  <p>We&apos;ll alert you when stock falls to or below this level.</p>
                                </TooltipContent>
                              </Tooltip>
                            </TooltipProvider>
                          </FormLabel>
                          <FormControl>
                            <Input type="number" min={0} placeholder="5" {...field} value={field.value ?? ''} />
                          </FormControl>
                          <FormDescription className="text-xs">
                            Minimum threshold for low stock alert
                          </FormDescription>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                  )}
                  <FormField
                    control={form.control}
                    name="price"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>{isWholesaleEnabled ? t('inventory.retailPrice') : t('common.price')}</FormLabel>
                        <FormControl>
                          <Input type="number" step="0.01" placeholder="349.99" {...field} value={field.value ?? ''} />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                  {isWholesaleEnabled && (
                    <FormField
                      control={form.control}
                      name="wholesalePrice"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel className="flex items-center gap-1.5">
                            {t('inventory.wholesalePriceOptional')}
                            <TooltipProvider>
                              <Tooltip delayDuration={300}>
                                <TooltipTrigger asChild>
                                  <Info className="h-4 w-4 text-muted-foreground hover:text-foreground transition-colors cursor-help" />
                                </TooltipTrigger>
                                <TooltipContent className="max-w-[250px]">
                                  <p>{t('inventory.wholesalePriceTooltip')}</p>
                                </TooltipContent>
                              </Tooltip>
                            </TooltipProvider>
                          </FormLabel>
                          <FormControl>
                            <Input type="number" step="0.01" min={0} placeholder={t('inventory.wholesalePricePlaceholder')} {...field} value={field.value ?? ''} />
                          </FormControl>
                          <FormDescription className="text-[11px] text-muted-foreground">
                            {t('inventory.wholesalePriceHint')}
                          </FormDescription>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                  )}
                  <FormField
                    control={form.control}
                    name="costPrice"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel className="flex items-center gap-1.5">
                          {t('inventory.costPrice')}
                          <TooltipProvider>
                            <Tooltip delayDuration={300}>
                              <TooltipTrigger asChild>
                                <Info className="h-4 w-4 text-muted-foreground hover:text-foreground transition-colors cursor-help" />
                              </TooltipTrigger>
                              <TooltipContent className="max-w-[250px]">
                                <p>{t('inventory.costPriceTooltip')}</p>
                              </TooltipContent>
                            </Tooltip>
                          </TooltipProvider>
                        </FormLabel>
                        <FormControl>
                          <Input type="number" step="0.01" placeholder="250.00" {...field} value={field.value ?? ''} />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mt-6">
                  <div className="space-y-2">
                    <FormLabel className="flex items-center justify-between text-xs font-semibold">
                      <span>Entry Date (Backdate)</span>
                      <span className="text-[11px] text-muted-foreground font-normal">Optional</span>
                    </FormLabel>
                    <div className="flex items-center gap-2">
                      <FormControl>
                        <Input
                          type="date"
                          value={entryDateInput}
                          onChange={(e) => setEntryDateInput(e.target.value)}
                        />
                      </FormControl>
                      {entryDateInput && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="h-9 px-2.5 text-xs shrink-0"
                          onClick={() => setEntryDateInput('')}
                        >
                          Clear
                        </Button>
                      )}
                    </div>
                    <p className="text-[0.8rem] text-muted-foreground">Leave blank for today, or pick a past date if recording items brought in earlier.</p>
                  </div>
                </div>
              </CardContent>
            </Card>

            {categoryType === 'product' && (industryConfig.hasSerialNumbers || form.watch('isSerializable')) && (
              <Card className="border-blue-500/20 bg-blue-50/5 dark:bg-blue-950/10">
                <CardHeader>
                  <CardTitle className="text-base flex items-center justify-between">
                    <span className="flex items-center gap-2">
                      📱 Electronics IMEI & Serial Numbers
                    </span>
                    <Badge variant="secondary" className="text-xs">
                      {industryConfig.label}
                    </Badge>
                  </CardTitle>
                  <CardDescription className="text-xs">
                    Track unique serial numbers or IMEIs for electronics, appliances, and high-value devices.
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  <FormField
                    control={form.control}
                    name="serialNumbersInput"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel className="text-xs font-semibold">IMEI / Serial Numbers (One per line or comma-separated)</FormLabel>
                        <FormControl>
                          <Textarea
                            placeholder="e.g. 354890123456789&#10;354890123456790"
                            className="min-h-24 text-xs font-mono"
                            {...field}
                          />
                        </FormControl>
                        <FormDescription className="text-[11px] text-muted-foreground">
                          Cashiers will scan or select the exact IMEI at POS checkout, which is printed directly on the receipt.
                        </FormDescription>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                </CardContent>
              </Card>
            )}
          </div>
          <div className="grid auto-rows-max items-start gap-4 lg:gap-8">
            <Card>
              <CardHeader>
                <div className="flex items-center justify-between">
                  <CardTitle>{categoryType === 'service' ? t('inventory.serviceCategory') : t('inventory.productCategory')}</CardTitle>
                  {typeof window !== 'undefined' && isNewCategoryModalOpen && createPortal(
                    <div 
                      className="fixed inset-0 z-40 bg-black/60 backdrop-blur-[1px] transition-opacity animate-in fade-in-0" 
                      onClick={() => setIsNewCategoryModalOpen(false)} 
                    />,
                    document.body
                  )}
                  <Dialog open={isNewCategoryModalOpen} onOpenChange={setIsNewCategoryModalOpen} modal={false}>
                    <DialogTrigger asChild>
                      <Button variant="outline" size="sm" type="button" className="h-7 text-xs">
                        <Plus className="h-3 w-3 mr-1" /> {t('inventory.manageCategories')}
                      </Button>
                    </DialogTrigger>
                    <DialogContent className="sm:max-w-[480px]">
                      <DialogHeader>
                        <DialogTitle>{t('inventory.manageCategories')}</DialogTitle>
                        <DialogDescription className="text-xs text-muted-foreground">
                          {t('inventory.manageCategoriesHint')}
                        </DialogDescription>
                      </DialogHeader>

                      <div className="space-y-3 py-2 border-b pb-4">
                        <Label className="text-xs font-semibold">{t('inventory.addNewCategory')}</Label>
                        <div className="flex gap-2">
                          <Input
                            placeholder={t('inventory.newCategoryPlaceholder')}
                            value={newCategoryName}
                            onChange={(e) => setNewCategoryName(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                handleAddCategory();
                              }
                            }}
                          />
                          <Button type="button" onClick={handleAddCategory} disabled={!newCategoryName.trim() || isAddingCategory} className="shrink-0">
                            {isAddingCategory ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4 mr-1" />}
                            {t('common.add')}
                          </Button>
                        </div>
                      </div>

                      <div className="space-y-3 pt-2">
                        <Label className="text-xs font-semibold">{t('inventory.existingCategories')}</Label>
                        <div className="max-h-60 overflow-y-auto space-y-2 pr-1">
                          {business?.settings?.productCategories && business.settings.productCategories.length > 0 ? (
                            business.settings.productCategories.map((cat: string) => (
                              <div key={cat} className="flex items-center justify-between p-2 rounded-md bg-muted/50 border text-sm">
                                <span className="font-medium">{cat}</span>
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="icon"
                                  className="h-7 w-7 text-destructive hover:text-destructive hover:bg-destructive/10"
                                  onClick={() => handleDeleteCategory(cat)}
                                >
                                  <Trash2 className="h-4 w-4" />
                                  <span className="sr-only">{t('inventory.deleteCategoryAria', { name: cat })}</span>
                                </Button>
                              </div>
                            ))
                          ) : (
                            <p className="text-xs text-muted-foreground italic py-2">{t('inventory.noCategoriesYet')}</p>
                          )}
                        </div>
                      </div>

                      <DialogFooter className="pt-2">
                        <Button type="button" variant="outline" onClick={() => setIsNewCategoryModalOpen(false)}>{t('common.done')}</Button>
                      </DialogFooter>
                    </DialogContent>
                  </Dialog>
                </div>
                <div className="mt-4 space-y-4 px-2">
                  <FormField
                    control={form.control}
                    name="categoryType"
                    render={({ field }) => (
                      <FormItem className="space-y-1">
                        <FormLabel className="text-xs">{t('common.type')}</FormLabel>
                        <FormControl>
                          <RadioGroup
                            onValueChange={field.onChange}
                            defaultValue={field.value}
                            className="flex gap-4"
                          >
                            <FormItem className="flex items-center space-x-2 space-y-0">
                              <FormControl>
                                <RadioGroupItem value="product" />
                              </FormControl>
                              <FormLabel className="font-normal text-xs">{t('inventory.typeProduct')}</FormLabel>
                            </FormItem>
                            <FormItem className="flex items-center space-x-2 space-y-0">
                              <FormControl>
                                <RadioGroupItem value="service" />
                              </FormControl>
                              <FormLabel className="font-normal text-xs">{t('inventory.typeService')}</FormLabel>
                            </FormItem>
                          </RadioGroup>
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                </div>
              </CardHeader>
              <CardContent>
                <FormField
                  control={form.control}
                  name="category"
                  render={({ field }) => (
                    <FormItem>
                      <DropdownMenu modal={false}>
                        <DropdownMenuTrigger asChild>
                          <Button type="button" variant="outline" className="w-full justify-between font-normal h-10 px-3 bg-background border-input">
                            {field.value || t('inventory.selectCategory')}
                            <ChevronDown className="h-4 w-4 opacity-50" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent className="w-[var(--radix-dropdown-menu-trigger-width)]">
                          {business?.settings?.productCategories && business.settings.productCategories.length > 0 ? (
                            business.settings.productCategories.map((cat: string) => (
                              <DropdownMenuItem key={cat} onClick={() => field.onChange(cat)}>{cat}</DropdownMenuItem>
                            ))
                          ) : (
                            <div className="p-4 text-center text-sm text-muted-foreground">
                              {t('inventory.noCategoriesDefined')}
                              <Button variant="link" asChild className="p-0 h-auto ml-1">
                                <Link href="/settings">{t('inventory.createOneNow')}</Link>
                              </Button>
                            </div>
                          )}
                        </DropdownMenuContent>
                      </DropdownMenu>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </CardContent>
            </Card>
            <Card className="overflow-hidden">
              <CardHeader>
                <CardTitle>{categoryType === 'service' ? t('inventory.serviceImage') : t('inventory.productImage')}</CardTitle>
                <CardDescription>
                  {categoryType === 'service' ? t('inventory.serviceImageHint') : t('inventory.productImageHint')}
                </CardDescription>
              </CardHeader>
              <CardContent>
                <div className="grid gap-2">
                  <div
                    className="w-full aspect-square rounded-md border-2 border-dashed border-muted-foreground/50 flex items-center justify-center relative overflow-hidden group hover:border-primary/50 transition-colors"
                    onClick={() => isTauri && handleNativeImageUpload()}
                  >
                    {imagePreview ? (
                      <Image src={imagePreview} alt={t('inventory.productPreviewAlt')} fill style={{ objectFit: "cover" }} />
                    ) : (
                      <div className="text-center text-muted-foreground">
                        <Upload className="mx-auto h-8 w-8" />
                        <p className="mt-2 text-sm">{t('inventory.clickToUpload')}</p>
                      </div>
                    )}
                    {!isTauri && (
                      <Input
                        id="file-upload"
                        type="file"
                        className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
                        accept="image/png, image/jpeg, image/gif"
                        onChange={handleImageChange}
                      />
                    )}
                    {isTauri && (
                      <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity cursor-pointer">
                        <span className="text-white text-xs font-bold">{t('inventory.pickImage')}</span>
                      </div>
                    )}
                  </div>
                  {imagePreview && (
                    <Button
                      variant="ghost"
                      size="sm"
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setImagePreview(null);
                        setImageFile(null);
                      }}
                      className="w-full text-xs text-muted-foreground hover:text-destructive h-8"
                    >
                      <Trash2 className="h-3.5 w-3.5 mr-1.5" />
                      {t('common.remove') || 'Remove Image'}
                    </Button>
                  )}
                  <UnsplashImagePicker
                    onImageSelect={(url, file) => {
                      setImagePreview(url);
                      setImageFile(file);
                    }}
                    initialSearchQuery={form.watch('name')}
                    disabled={isReadOnly}
                  />
                </div>
              </CardContent>
            </Card>
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-2 w-full px-4 md:hidden">
          <Button variant="outline" size="default" type="button" onClick={() => router.push('/inventory')}>
            {t('common.discard')}
          </Button>
          <Button
            size="default"
            type="submit"
            disabled={isSaving || isReadOnly}
            title={isReadOnly ? 'Plan expired (Read-only mode)' : undefined}
            className="disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {isSaving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            {categoryType === 'service' ? t('inventory.saveService') : t('inventory.saveProduct')}
          </Button>
        </div>
      </form>
      <BarcodeScanner
        isOpen={isScannerOpen}
        onClose={() => setIsScannerOpen(false)}
        onScan={(code) => {
          form.setValue('sku', code);
          setIsScannerOpen(false);
          toast({
            title: t('inventory.barcodeScannedTitle'),
            description: t('inventory.barcodeScannedBody', { code }),
          });
        }}
      />
      <UpgradeOverlay open={showUpgradeOverlay} onOpenChange={setShowUpgradeOverlay} />
    </Form>
  );
}
