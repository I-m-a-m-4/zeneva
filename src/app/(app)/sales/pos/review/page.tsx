
'use client';
import * as React from 'react';
import ReceiptDetails, { type ReceiptDocumentVariant } from "@/components/receipts/receipt-details";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { usePOS } from "@/context/pos-context";
import { hasGrowthFeatures, isCoreFeatureBlocked } from "@/lib/plan";
import { UpgradeOverlay } from "@/components/shared/upgrade-overlay";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useBusiness } from '@/context/pos-context';
import { useUser, useFirestore } from '@/firebase';
import { collection, doc, writeBatch, serverTimestamp, DocumentReference, DocumentSnapshot } from 'firebase/firestore';
import { CheckCircle2, FileText, Loader2, PackageCheck, PlusCircle, Printer, Receipt as ReceiptIcon } from 'lucide-react';
import { v4 as uuidv4 } from 'uuid'; // To generate a unique receipt number
import { sendReceiptEmail } from '@/lib/email';
import { Switch } from '@/components/ui/switch';
import { Label } from '@/components/ui/label';
import { Separator } from '@/components/ui/separator';
import { Input } from '@/components/ui/input';
import { logAuditEvent } from '@/lib/audit';
import { useI18n } from '@/context/i18n-context';
import { trackFeature } from '@/lib/product-telemetry';
import { formatNumber, formatDateTime } from '@/lib/i18n/format';
import { qualifyReferralOnSale } from '@/actions/referral';
import { getSynchronizedNow } from '@/lib/server-time';
import { buildInitialPosPaymentState, computeCustomerAccountSummary } from '@/lib/payments';
import type { Receipt } from '@/types';
import {
    formatCartItemDisplayName,
    getProductCartBaseUnits,
    normalizeMultiplier,
    resolveCatalogUnitPrice,
    resolveUomCost,
} from '@/lib/uom';
import { dispatchCustomerDisplaySaleComplete } from '@/components/pos/customer-display-sync';
import { syncCompletedSaleToKitchen } from '@/components/pos/restaurant-pos-bar';


function ReviewPageContent() {
    const router = useRouter();
    const { toast } = useToast();
    const { cart, pricingTier, selectedCustomer, subtotal, tax, discount, total, paymentMethod, splitPayments = [], amountReceived, isPartialPaymentsEnabled, isPartialPayment, partialPaymentAmount, includePreviousBalance, setIncludePreviousBalance, currencySymbol, resetPOS, products, receipts, currentUserProfile, customers, autoPrint, setAutoPrint, addToQueue, holdCurrentSale, isReadOnly } = usePOS();
    const firestore = useFirestore();
    const business = useBusiness();
    const isReadOnlyStore = isReadOnly || (business ? isCoreFeatureBlocked(business) : false);
    const { user } = useUser();
    const { t, locale } = useI18n();
    const [isCompleting, setIsCompleting] = React.useState(false);
    const [completedReceipt, setCompletedReceipt] = React.useState<Receipt | null>(null);
    const [documentVariant, setDocumentVariant] = React.useState<ReceiptDocumentVariant>('standard');
    const [compactThermalOverride, setCompactThermalOverride] = React.useState<boolean | null>(null);
    const isCompactThermal = compactThermalOverride ?? Boolean(business?.settings?.compactThermalInvoices);
    const [shouldSendEmail, setShouldSendEmail] = React.useState(false);
    const searchParams = useSearchParams();
    const isAutoPrompted = searchParams.get('auto') === 'true';
    const [backdate, setBackdate] = React.useState('');
    const [backdateTime, setBackdateTime] = React.useState('');
    const isAdmin = currentUserProfile?.role === 'admin' || business?.ownerId === currentUserProfile?.id;
    const receiptContentRef = React.useRef<HTMLDivElement>(null);
    const hasPrintedRef = React.useRef(false);
    const checkoutStartedRef = React.useRef(false);

    // Hydration fix
    const [mounted, setMounted] = React.useState(false);
    React.useEffect(() => { setMounted(true); }, []);

    // Memoize the receipt number so it doesn't change on every render
    const stableReceiptNumber = React.useMemo(() => `rec-${uuidv4().split('-')[0]}`, []);

    // Parse the backdate input once. A datetime-local field can hand back a
    // partial or unparseable value while the user is still picking, and
    // `new Date('')`/`new Date('garbage')` is an Invalid Date whose
    // .toISOString() throws - which used to abort checkout after the
    // "already started" guard had latched, wedging the POS.
    const backdatedAt = React.useMemo(() => {
        if (!backdate) return null;
        // date input gives "YYYY-MM-DD" — parse at local midnight so the
        // day the admin chose is what lands on the receipt, not UTC midnight.
        const [year, month, day] = backdate.split('-').map(Number);
        if (!year || !month || !day) return null;

        let h = 0, m = 0;
        if (backdateTime) {
            const [hours, minutes] = backdateTime.split(':').map(Number);
            if (!isNaN(hours) && !isNaN(minutes)) {
                h = hours;
                m = minutes;
            }
        }

        const parsed = new Date(year, month - 1, day, h, m, 0);
        return isNaN(parsed.getTime()) ? null : parsed;
    }, [backdate, backdateTime]);

    const effectivePartialPayment =
        isPartialPaymentsEnabled &&
        isPartialPayment &&
        partialPaymentAmount > 0 &&
        partialPaymentAmount < total - 0.01;

    // Create a temporary receipt object for display before saving
    const displayReceipt = React.useMemo(() => {
        const previewPaymentState = effectivePartialPayment
            ? buildInitialPosPaymentState({
                total,
                amountPaid: partialPaymentAmount,
                paymentMethod: paymentMethod as Receipt['paymentMethod'],
                splitPayments,
                paymentIdPrefix: 'preview_pay',
                actor: { id: user?.uid, name: currentUserProfile?.name || user?.displayName || 'Staff' },
                now: backdatedAt || getSynchronizedNow(),
            })
            : null;
        return {
        id: 'temp-id',
        businessId: business?.id || 'temp-biz-id',
        receiptNumber: stableReceiptNumber,
        items: cart.map(item => {
            const mult = normalizeMultiplier(item.multiplier);
            const lineTier = item.priceTier || pricingTier || 'retail';
            return {
                productId: item.product.id,
                name: formatCartItemDisplayName(item.product.name, item.unit),
                quantity: item.quantity,
                unit: item.unit || null,
                multiplier: mult,
                priceTier: lineTier,
                price: item.product.price,
                costPrice: item.costPriceOverride ?? resolveUomCost(item.product.costPrice, mult),
                unitCostIncludesMultiplier: true,
                priceOverridden: !!item.isPriceOverride,
                listPrice: item.originalPrice ?? item.product.price,
                priceOverrideNote: item.priceOverrideNote || null
            };
        }),
        customer: selectedCustomer || undefined,
        subtotal,
        tax,
        discount,
        total,
        priceTier: pricingTier || 'retail',
        paymentMethod: paymentMethod as 'Cash' | 'Card' | 'Bank Transfer' | 'Invoice' | 'Split',
        splitPayments: paymentMethod === 'Split' ? splitPayments : undefined,
        status: (previewPaymentState
            ? previewPaymentState.status
            : (paymentMethod === 'Invoice' ? 'unpaid' : 'paid')) as Receipt['status'],
        ...(previewPaymentState
            ? {
                amountPaid: previewPaymentState.amountPaid,
                balanceDue: previewPaymentState.balanceDue,
                payments: previewPaymentState.payments,
                lastPaymentAt: previewPaymentState.lastPaymentAt,
            }
            : {}),
        createdAt: backdatedAt || getSynchronizedNow(), // Synchronized server-clock time
        };
    }, [stableReceiptNumber, business?.id, cart, pricingTier, selectedCustomer, subtotal, tax, discount, total, paymentMethod, splitPayments, backdatedAt, effectivePartialPayment, partialPaymentAmount, user?.uid, user?.displayName, currentUserProfile?.name]);

    const activeAccountSummary = React.useMemo(
        () =>
            computeCustomerAccountSummary({
                customerId: completedReceipt?.customer?.id || selectedCustomer?.id,
                receipts,
                currentReceipt: completedReceipt || (displayReceipt as any),
            }),
        [completedReceipt, selectedCustomer?.id, receipts, displayReceipt],
    );

    const isAutoPromptedRef = React.useRef(false);
    const [showUpgradeOverlay, setShowUpgradeOverlay] = React.useState(false);

    // Gate that must be true before checkout can proceed.
    const canCompleteSale = !!business && !!user && cart.length > 0 && !!products && !!currentUserProfile;

    const handleCompleteSale = React.useCallback(() => {
        if (checkoutStartedRef.current || isCompleting) return;
        checkoutStartedRef.current = true;
        setIsCompleting(true);

        if (isCoreFeatureBlocked(business)) {
            checkoutStartedRef.current = false;
            setIsCompleting(false);
            setShowUpgradeOverlay(true);
            return;
        }

        if (!canCompleteSale) {
            checkoutStartedRef.current = false;
            setIsCompleting(false);
            toast({ variant: 'destructive', title: t('errors.genericTitle'), description: t('pos.completeSaleFailed') });
            return;
        }

        if (isReadOnlyStore) {
            checkoutStartedRef.current = false;
            setIsCompleting(false);
            toast({
                title: 'Read-Only Mode',
                description: 'Your trial or subscription has expired. Please upgrade to record sales.',
                variant: 'destructive',
            });
            return;
        }

        if (!business || !user || cart.length === 0 || !products || !currentUserProfile) {
            checkoutStartedRef.current = false;
            setIsCompleting(false);
            toast({ variant: 'destructive', title: t('errors.genericTitle'), description: t('pos.completeSaleFailed') });
            return;
        }

        try {
        // 1. Validations (Backorder & Operating Hours)
        // Check combined base units per product across all lines (e.g., 1 Pack + 5 Sachets = 15 Sachets).
        const allowBackorders = business.settings?.allowBackorders ?? true;
        const checkedProductIds = new Set<string>();
        for (const cartItem of cart) {
            if (checkedProductIds.has(cartItem.product.id)) continue;
            checkedProductIds.add(cartItem.product.id);
            const productFromCache = products.find(p => p.id === cartItem.product.id);
            const isService = productFromCache?.categoryType === 'service';
            const totalBaseUnitsNeeded = getProductCartBaseUnits(cart, cartItem.product.id);
            if (!isService && (!productFromCache || (productFromCache.stock || 0) < totalBaseUnitsNeeded)) {
                if (!allowBackorders) {
                    checkoutStartedRef.current = false;
                    setIsCompleting(false);
                    toast({
                        variant: 'destructive',
                        title: 'Out of stock',
                        description: `${cartItem.product.name} requires ${totalBaseUnitsNeeded} ${productFromCache?.baseUnit || 'units'}, but only ${productFromCache?.stock || 0} available. Backorders are disabled.`
                    });
                    return;
                }
                toast({
                    variant: 'backorder' as any,
                    title: t('pos.backorderTitle'),
                    description: t('pos.backorderDescription', { name: cartItem.product.name })
                });
            }
        }

        const operatingHours = business.settings?.operatingHours;
        let isOutsideHours = false;
        if (operatingHours?.enabled) {
            const saleDate = backdatedAt || new Date();
            const [openH, openM] = operatingHours.openTime.split(':').map(Number);
            const [closeH, closeM] = operatingHours.closeTime.split(':').map(Number);
            const nowMinutes = saleDate.getHours() * 60 + saleDate.getMinutes();
            const openMinutes = openH * 60 + openM;
            const closeMinutes = closeH * 60 + closeM;

            if (closeMinutes < openMinutes) {
                isOutsideHours = !(nowMinutes >= openMinutes || nowMinutes <= closeMinutes);
            } else {
                isOutsideHours = nowMinutes < openMinutes || nowMinutes > closeMinutes;
            }

            if (isOutsideHours && operatingHours.preventSalesOutsideHours && !isAdmin) {
                toast({
                    variant: 'destructive',
                    title: t('pos.operatingHoursTitle'),
                    description: t('pos.operatingHoursDescription', { open: operatingHours.openTime, close: operatingHours.closeTime })
                });
                return;
            }
        }

        setIsCompleting(true);

        // Resolve user profile early — needed for both receipt data and audit logs
        const activeProfile = currentUserProfile;

        // 2. Prepare Data for Queue (Securely Recalculate)
        const newReceiptId = uuidv4();
        let secureSubtotal = 0;
        let secureTotalCost = 0;

        const itemsForReceipt = cart.map(cartItem => {
            const masterProduct = products.find(p => p.id === cartItem.product.id);
            const mult = normalizeMultiplier(cartItem.multiplier);
            const lineTier = cartItem.priceTier || pricingTier || 'retail';
            const catalogUnitPrice = masterProduct
                ? resolveCatalogUnitPrice(masterProduct, cartItem.unit, mult, lineTier)
                : (cartItem.originalPrice ?? cartItem.product.price);

            // Cost is ALWAYS stored per sold unit (e.g., Pack cost = sachetCost × multiplier)
            // so `costPrice * quantity` equals true COGS across reports, rating, and forensics.
            const unitCostPrice =
                cartItem.costPriceOverride !== undefined
                    ? cartItem.costPriceOverride
                    : resolveUomCost(masterProduct?.costPrice ?? cartItem.product.costPrice, mult);

            // SECURITY: If not a manual override, use the catalog unit price from the master product list
            let finalPrice = cartItem.product.price;
            if (!cartItem.isPriceOverride && masterProduct) {
                finalPrice = catalogUnitPrice;
            }

            // Detect if the price in cart was tampered with (different from expected)
            if (Math.abs(finalPrice - cartItem.product.price) > 0.001) {
                console.warn(`Price mismatch detected for ${cartItem.product.name}. Expected ${finalPrice}, got ${cartItem.product.price}. Reverting to secure price.`);
            }

            const isTrulyOverridden = !!cartItem.isPriceOverride && Math.abs(finalPrice - catalogUnitPrice) > 0.001;

            secureSubtotal += finalPrice * cartItem.quantity;
            secureTotalCost += unitCostPrice * cartItem.quantity;

            return {
                productId: cartItem.product.id,
                name: formatCartItemDisplayName(cartItem.product.name, cartItem.unit),
                quantity: cartItem.quantity,
                unit: cartItem.unit || null,
                multiplier: mult,
                priceTier: lineTier,
                price: finalPrice,
                costPrice: unitCostPrice,
                unitCostIncludesMultiplier: true,
                /*
                 * Whether the cashier typed this price in, and what the shelf
                 * said at the time (for THIS sold unit, e.g., Pack list price for a Pack).
                 *
                 * A manual price is the most direct way to under-charge without
                 * a discount showing on the receipt total — the customer can pay
                 * the full shelf price in cash while the till records less. The
                 * loss-prevention scan cannot tell that apart from a legitimate
                 * repricing unless the shelf price is captured *here*, at the
                 * moment of sale: comparing against the product's current price
                 * later flags every honest price rise as an override.
                 * See src/lib/forensics.ts, check D4.
                 */
                priceOverridden: isTrulyOverridden,
                listPrice: catalogUnitPrice,
                priceOverrideNote: cartItem.priceOverrideNote,
            };
        });

        const secureTax = secureSubtotal * (business.settings?.defaultTaxRate || 0) / 100;
        const secureTotal = secureSubtotal + secureTax - discount;
        const profit = secureTotal - secureTotalCost;
        const saleDate = backdatedAt || getSynchronizedNow();
        const usePartialCheckout =
            isPartialPaymentsEnabled &&
            isPartialPayment &&
            partialPaymentAmount > 0 &&
            partialPaymentAmount < secureTotal - 0.01;
        const partialState = usePartialCheckout
            ? buildInitialPosPaymentState({
                total: secureTotal,
                amountPaid: partialPaymentAmount,
                paymentMethod: paymentMethod as Receipt['paymentMethod'],
                splitPayments,
                paymentIdPrefix: `pay_init_${newReceiptId.slice(0, 8)}`,
                actor: { id: activeProfile?.id || user.uid, name: activeProfile?.name || user.displayName || 'Staff' },
                now: saleDate,
            })
            : null;
        const status: Receipt['status'] = partialState
            ? partialState.status
            : (paymentMethod === 'Invoice' ? 'unpaid' : 'paid');

        const wasScanned = cart.some(c => c.addedViaBarcode);
        const receiptMethod = autoPrint ? 'printed' : (shouldSendEmail ? 'digital' : 'none');

        /*
         * Product telemetry for the whole POS loop, recorded once here rather than
         * scattered across the cart, customer picker and print button.
         *
         * This is the only point where the sale is known to have actually gone
         * through, and the page has already derived everything needed — counting a
         * barcode scan when the item was added would credit abandoned carts too, and
         * "did shops choose print or email" is only answerable about completed sales.
         *
         * `pos_sale_completed` is also the denominator: adoption of every other POS
         * counter is measured against people who genuinely sell, not against every
         * account that ever signed up. See src/lib/product-telemetry.ts.
         */
        trackFeature('pos_sale_completed');
        if (wasScanned) trackFeature('pos_barcode_scan');
        if (selectedCustomer) trackFeature('pos_customer_attached');
        if (receiptMethod === 'printed') trackFeature('pos_receipt_printed');
        else if (receiptMethod === 'digital') trackFeature('pos_receipt_emailed');

        const receiptData = {
            id: newReceiptId,
            businessId: business.id,
            receiptNumber: displayReceipt.receiptNumber,
            items: itemsForReceipt,
            customer: selectedCustomer ? { id: selectedCustomer.id, name: selectedCustomer.name, email: selectedCustomer.email } : null,
            subtotal: secureSubtotal,
            tax: secureTax,
            discount,
            total: secureTotal,
            totalCost: secureTotalCost,
            profit,
            priceTier: pricingTier || 'retail',
            paymentMethod,
            ...(paymentMethod === 'Split' && splitPayments.length > 0 ? { splitPayments } : {}),
            status,
            ...(partialState
                ? {
                    amountPaid: partialState.amountPaid,
                    balanceDue: partialState.balanceDue,
                    payments: partialState.payments,
                    lastPaymentAt: partialState.lastPaymentAt,
                }
                : paymentMethod === 'Invoice'
                    ? { amountPaid: 0, balanceDue: Math.round(Math.max(0, secureTotal) * 100) / 100 }
                    : {}),
            ...(activeAccountSummary.previousBalance > 0
                ? {
                    previousCustomerBalance: activeAccountSummary.previousBalance,
                    ...(includePreviousBalance ? {} : { includePreviousBalance: false }),
                }
                : {}),
            createdAt: saleDate,
            isBackdated: !!backdatedAt,
            createdBy: user.uid,
            cashierName: activeProfile?.name || user.displayName || 'Staff',
            flagged: isOutsideHours ? { reason: 'outside_operating_hours', openTime: operatingHours?.openTime, closeTime: operatingHours?.closeTime } : null,
            wasScanned,
            isOffline: !navigator.onLine,
            receiptMethod,
        };

        const productUpdates = cart.map(cartItem => {
            const product = products.find(p => p.id === cartItem.product.id);
            const multiplier = cartItem.multiplier || 1;
            const baseQuantitySold = cartItem.quantity * multiplier;
            return {
                id: cartItem.product.id,
                /*
                 * `quantitySold` is what the queue actually writes with, as
                 * `increment(-quantitySold)`. `newStock` is an absolute figure
                 * computed from *this* device's cached stock, so two tills selling
                 * the same item both wrote a number derived from a stale read and
                 * the second one silently erased the first — which is the "stock
                 * doesn't update across users" report. The absolute value is kept
                 * because the optimistic local update and the audit log's
                 * before/after pair still want it, and because a sale queued by an
                 * older build carries only this field: the queue falls back to
                 * writing it absolutely when `quantitySold` is missing.
                 */
                quantitySold: baseQuantitySold,
                newStock: (product?.stock || 0) - baseQuantitySold,
                type: product?.type,
                components: product?.components
            };
        });

        const customerUpdate = selectedCustomer ? {
            id: selectedCustomer.id,
            loyaltyPoints: business.settings?.loyaltyProgramEnabled ? (selectedCustomer.loyaltyPoints || 0) + Math.floor(secureTotal * (business.settings.pointsPerUnit || 0)) : (selectedCustomer.loyaltyPoints || 0),
            totalSpent: secureTotal
        } : null;

        // 3. ADD TO QUEUE (This is now instant and handles SQLite)
        addToQueue({
            type: 'complete-sale',
            payload: {
                receiptData: { ...receiptData, createdAt: receiptData.createdAt.toISOString() }, // Stringify date for queue
                productUpdates,
                customerUpdate
            }
        }, t('pos.queueRecordingSale', { number: receiptData.receiptNumber }));

        // Queue audit logs for stock adjustment due to sales

        // The backdate control promises "this action will be flagged in the audit
        // log", so record it. Queued rather than written directly so it survives
        // an offline checkout like every other write on this page.
        if (backdatedAt) {
            addToQueue({
                type: 'add-audit-log',
                payload: {
                    businessId: business.id,
                    userId: activeProfile?.id || user.uid,
                    userName: activeProfile?.name || 'Staff',
                    userEmail: activeProfile?.email || user.email || '',
                    userRole: activeProfile?.role || 'staff',
                    action: 'sale.backdated',
                    entityType: 'Receipt',
                    entityId: newReceiptId,
                    details: {
                        entityName: displayReceipt.receiptNumber,
                        backdatedTo: backdatedAt.toISOString(),
                        recordedAt: new Date().toISOString(),
                        total: secureTotal,
                        reason: 'Sale recorded with an admin-selected date'
                    }
                }
            }, t('pos.queueFlaggingBackdated', { number: displayReceipt.receiptNumber }));
        }

        cart.forEach(cartItem => {
            const masterProduct = products.find(p => p.id === cartItem.product.id);
            const isService = masterProduct?.categoryType === 'service';

            const multiplier = cartItem.multiplier || 1;
            const quantitySold = cartItem.quantity * multiplier;

            if (isService) {
                addToQueue({
                    type: 'add-audit-log',
                    payload: {
                        businessId: business.id,
                        userId: activeProfile?.id || user.uid,
                        userName: activeProfile?.name || 'Staff',
                        userEmail: activeProfile?.email || user.email || '',
                        userRole: activeProfile?.role || 'staff',
                        action: 'product.sale',
                        entityType: 'Service',
                        entityId: cartItem.product.id,
                        details: {
                            entityName: cartItem.product.name,
                            adjustment: -quantitySold,
                            reason: `Sold in Sale ${displayReceipt.receiptNumber}`,
                            receiptId: newReceiptId
                        }
                    }
                }, t('pos.queueLoggingService', { name: cartItem.product.name }));
                return;
            }

            addToQueue({
                type: 'add-audit-log',
                payload: {
                    businessId: business.id,
                    userId: activeProfile?.id || user.uid,
                    userName: activeProfile?.name || 'Staff',
                    userEmail: activeProfile?.email || user.email || '',
                    userRole: activeProfile?.role || 'staff',
                    action: 'product.sale',
                    entityType: 'Product',
                    entityId: cartItem.product.id,
                    details: {
                        entityName: cartItem.product.name,
                        oldStock: masterProduct?.stock || 0,
                        newStock: (masterProduct?.stock || 0) - quantitySold,
                        adjustment: -quantitySold,
                        reason: `Sold in Sale ${displayReceipt.receiptNumber}`,
                        receiptId: newReceiptId
                    }
                }
            }, t('pos.queueLoggingDeduction', { name: cartItem.product.name }));
        });

        // 4. Handle Email Receipt (Try sending immediately if online)
        if (navigator.onLine && shouldSendEmail && selectedCustomer?.email) {
            const isEmailAllowed = hasGrowthFeatures(business);
            if (isEmailAllowed) {
                // The receipt email prefixes its own currency symbol, so this
                // formats the bare amount. Uses the seller's chosen locale
                // rather than the old hardcoded 'en-NG'.
                const money = (v: number) => formatNumber(v, locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
                const items_html = cart.map(item =>
                    `<tr>
                        <td style="padding: 5px; border-bottom: 1px solid #eee;">
                            <div style="font-weight: bold;">${formatCartItemDisplayName(item.product.name, item.unit)}</div>
                            <div style="color: #666; font-size: 12px;">${item.quantity} x ${currencySymbol}${money(item.product.price)}</div>
                        </td>
                        <td style="padding: 5px; text-align: right; border-bottom: 1px solid #eee;">
                            ${currencySymbol}${money(item.product.price * item.quantity)}
                        </td>
                    </tr>`
                ).join('');

                sendReceiptEmail({
                    to_email: selectedCustomer.email,
                    to_name: selectedCustomer.name,
                    business_name: business.name,
                    receipt_id: newReceiptId.substring(0, 8),
                    items_html,
                    currency_symbol: currencySymbol,
                    subtotal: money(secureSubtotal),
                    tax: money(secureTax),
                    discount: money(discount),
                    total: money(secureTotal),
                    payment_method:
                        paymentMethod === 'Split' && splitPayments.length > 0
                            ? splitPayments
                                  .filter(s => Number(s.amount) > 0)
                                  .map(s => `${s.method} (${currencySymbol}${money(Number(s.amount))})`)
                                  .join(' + ')
                            : paymentMethod,
                    date: formatDateTime(receiptData.createdAt, locale)
                }).catch(e => console.error("Email failed:", e?.text || e?.message || e));
            }
        }

        // 5. Cleanup & Navigation
        // Freeze the finalized receipt in local state so printing NEVER races against
        // a premature route change or resetPOS() wiping the receipt mid-dialog.
        setCompletedReceipt(receiptData as unknown as Receipt);

        // Broadcast instant sale celebration, change due & digital receipt QR to any live Customer Display
        const paidNow = Number((receiptData as any).amountPaid ?? secureTotal);
        const balDue = Number((receiptData as any).balanceDue ?? 0);
        const cashTendered = paymentMethod === 'Cash' && typeof amountReceived === 'number' && amountReceived > 0 ? amountReceived : undefined;
        const cashChange = cashTendered !== undefined ? Math.max(0, Math.round((cashTendered - paidNow) * 100) / 100) : undefined;
        const earnedPoints =
            selectedCustomer && business.settings?.loyaltyProgramEnabled
                ? Math.floor(secureTotal * (business.settings.pointsPerUnit || 0))
                : 0;
        const totalUnitsSold = cart.reduce((acc, item) => acc + (item.quantity || 0), 0);

        dispatchCustomerDisplaySaleComplete({
            receiptId: newReceiptId,
            receiptNumber: receiptData.receiptNumber,
            total: secureTotal,
            amountPaid: paidNow,
            balanceDue: balDue,
            amountReceived: cashTendered,
            changeDue: cashChange,
            paymentMethod: receiptData.paymentMethod,
            itemCount: totalUnitsSold,
            loyaltyPointsEarned: earnedPoints,
            customerName: selectedCustomer?.name || null,
            receiptUrl: `https://zeneva.space/receipts/details?id=${encodeURIComponent(newReceiptId)}`,
            completedAt: Date.now(),
        });

        // If Restaurant & Kitchen Mode is active, mark open tab paid or auto-queue ticket in /kitchen
        void syncCompletedSaleToKitchen({
            firestore,
            business,
            branchId: (receiptData as any).branchId || business.id,
            receiptId: newReceiptId,
            items: cart.map((item) => ({
                productId: item.product.id,
                name: formatCartItemDisplayName(item.product.name, item.unit),
                quantity: item.quantity,
                unit: item.unit || null,
                unitPrice: Number(item.product.price || 0),
                done: false,
            })),
            total: secureTotal,
            customerName: selectedCustomer?.name || null,
            cashierId: currentUserProfile?.id || null,
            cashierName: currentUserProfile?.name || null,
        });

        if (autoPrint && !hasPrintedRef.current) {
            hasPrintedRef.current = true;
            const handleAfterPrint = () => {
                window.removeEventListener('afterprint', handleAfterPrint);
                resetPOS();
                router.push('/sales/pos/select-products');
            };
            window.addEventListener('afterprint', handleAfterPrint);

            requestAnimationFrame(() => {
                setTimeout(() => {
                    try {
                        if (typeof window !== 'undefined' && typeof window.print === 'function') {
                            window.print();
                        } else {
                            handleAfterPrint();
                        }
                    } catch (printError) {
                        console.warn("Printing failed or unsupported on this device:", printError);
                        window.removeEventListener('afterprint', handleAfterPrint);
                    }
                }, 180);
            });
        } else if (!autoPrint) {
            resetPOS();
            router.push('/sales/pos/select-products');
        }

        toast({
            variant: navigator.onLine ? 'success' : 'default',
            title: navigator.onLine ? t('pos.saleRecorded') : t('pos.saleQueuedOffline'),
            description: navigator.onLine
                ? t('pos.saleRecordedDescription', { number: receiptData.receiptNumber })
                : undefined,
        });

        // If this business was referred and hasn't claimed reward yet, qualify on first sale
        if (business?.referredBy && !business.referredBy.rewardClaimed && user) {
            user.getIdToken().then(token => {
                qualifyReferralOnSale({ idToken: token }).then(res => {
                    if (res.ok && res.rewarded) {
                        toast({
                            variant: 'success',
                            title: '🎉 Referral Bonus Unlocked!',
                            description: 'You and your referrer have both earned 30 days of free Zeneva Pro!',
                        });
                    }
                }).catch(err => console.warn('Referral qualification error:', err));
            }).catch(() => {});
        }

        // Note: We don't set isCompleting(false) here if redirect is happening
        // to prevent the auto-submit useEffect from re-firing.
        // It will be reset when the component unmounts or POS is reset.

        } catch (error) {
            console.error('[POS Checkout] Unexpected error during sale completion:', error);
            checkoutStartedRef.current = false;
            setIsCompleting(false);
            toast({ variant: 'destructive', title: t('errors.genericTitle'), description: t('pos.completeSaleFailed') });
        }

    }, [business, user, cart, pricingTier, products, currentUserProfile, subtotal, tax, discount, total, paymentMethod, splitPayments, currencySymbol, amountReceived, isPartialPaymentsEnabled, isPartialPayment, partialPaymentAmount, includePreviousBalance, activeAccountSummary.previousBalance, resetPOS, router, autoPrint, backdatedAt, shouldSendEmail, toast, addToQueue, displayReceipt.receiptNumber, selectedCustomer, t, locale]);

    // **Auto-Submit Logic**
    // We only want to trigger this ONCE when auto-prompted
    React.useEffect(() => {
        if (isAutoPrompted && !isCompleting && cart.length > 0) {
            handleCompleteSale();
        }
    }, [isAutoPrompted, isCompleting, cart.length, handleCompleteSale]);

    const canSendEmail = React.useMemo(() => hasGrowthFeatures(business), [business]);

    if (!mounted) {
        return (
            <div className="flex flex-col items-center justify-center p-12 space-y-4">
                <Loader2 className="h-8 w-8 animate-spin text-primary" />
                <p className="text-muted-foreground animate-pulse">{t('pos.initializingCheckout')}</p>
            </div>
        );
    }

    if (cart.length === 0 && !isCompleting && !completedReceipt) {
        return (
            <div className="text-center">
                <p>{t('pos.cartEmpty')}</p>
                <Button asChild variant="link">
                    <Link href="/sales/pos/select-products">{t('pos.startNewSale')}</Link>
                </Button>
            </div>
        )
    }

    const activeReceipt = completedReceipt || (displayReceipt as any);

    return (
        <div className="grid md:grid-cols-3 gap-8">
            <div className="md:col-span-2">
                <div className="flex flex-wrap items-center justify-between gap-3 mb-4 no-print">
                    <h2 className="text-2xl font-bold font-headline">
                        {completedReceipt ? t('pos.saleRecorded') : t('pos.reviewYourSale')}
                    </h2>
                    <div className="flex flex-wrap items-center gap-2">
                        <div className="inline-flex items-center rounded-lg border bg-muted/40 p-1 gap-1">
                            <button
                                type="button"
                                onClick={() => setDocumentVariant('standard')}
                                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-semibold transition-all cursor-pointer ${
                                    documentVariant === 'standard'
                                        ? 'bg-background text-foreground shadow-sm'
                                        : 'text-muted-foreground hover:text-foreground'
                                }`}
                            >
                                {activeReceipt.paymentMethod === 'Invoice' ? <FileText className="h-3.5 w-3.5" /> : <ReceiptIcon className="h-3.5 w-3.5" />}
                                <span>{activeReceipt.paymentMethod === 'Invoice' ? 'Invoice' : 'Receipt'}</span>
                            </button>
                            <button
                                type="button"
                                onClick={() => setDocumentVariant('packing-slip')}
                                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-semibold transition-all cursor-pointer ${
                                    documentVariant === 'packing-slip'
                                        ? 'bg-background text-foreground shadow-sm'
                                        : 'text-muted-foreground hover:text-foreground'
                                }`}
                            >
                                <PackageCheck className="h-3.5 w-3.5" />
                                <span>Packing Slip</span>
                            </button>
                        </div>
                        {activeReceipt.paymentMethod === 'Invoice' && (
                            <div className="inline-flex items-center rounded-lg border bg-muted/40 p-1 gap-1" title="Switch invoice print size between A4 and compact 80mm thermal">
                                <button
                                    type="button"
                                    onClick={() => setCompactThermalOverride(false)}
                                    className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-semibold transition-all cursor-pointer ${
                                        !isCompactThermal
                                            ? 'bg-background text-foreground shadow-sm'
                                            : 'text-muted-foreground hover:text-foreground'
                                    }`}
                                >
                                    <span>A4</span>
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setCompactThermalOverride(true)}
                                    className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-semibold transition-all cursor-pointer ${
                                        isCompactThermal
                                            ? 'bg-background text-foreground shadow-sm'
                                            : 'text-muted-foreground hover:text-foreground'
                                    }`}
                                >
                                    <Printer className="h-3 w-3" />
                                    <span>Thermal (80mm)</span>
                                </button>
                            </div>
                        )}
                    </div>
                </div>
                <ReceiptDetails
                    ref={receiptContentRef}
                    receipt={activeReceipt}
                    business={business}
                    currencySymbol={currencySymbol}
                    isInvoice={activeReceipt.paymentMethod === 'Invoice'}
                    compactInvoice={isCompactThermal}
                    documentVariant={documentVariant}
                    previousBalance={
                        (completedReceipt
                            ? completedReceipt.includePreviousBalance !== false
                            : includePreviousBalance)
                            ? activeAccountSummary.previousBalance
                            : 0
                    }
                    amountReceived={amountReceived}
                    showAdminDetails={isAdmin}
                />
            </div>
            <div className="no-print">
                {completedReceipt ? (
                    <div className="p-5 rounded-lg bg-card border space-y-4">
                        <div className="flex items-center gap-2.5 text-emerald-600">
                            <CheckCircle2 className="h-6 w-6 shrink-0" />
                            <div>
                                <h3 className="text-lg font-bold text-foreground">{t('pos.saleRecorded')}</h3>
                                <p className="text-xs text-muted-foreground font-mono">#{completedReceipt.receiptNumber}</p>
                            </div>
                        </div>
                        {activeAccountSummary.previousBalance > 0 && (
                            <div className="rounded-lg border border-orange-500/30 bg-orange-500/[0.06] p-3 text-xs space-y-1">
                                <p className="font-semibold text-orange-800 dark:text-orange-300">
                                    Customer Account Balance (B/F)
                                </p>
                                <div className="flex justify-between text-muted-foreground">
                                    <span>Previous Unpaid Debt</span>
                                    <span className="font-mono font-semibold text-foreground">{currencySymbol}{activeAccountSummary.previousBalance.toLocaleString(undefined, { minimumFractionDigits: 2 })}</span>
                                </div>
                                <div className="flex justify-between text-muted-foreground">
                                    <span>This Sale Unpaid</span>
                                    <span className="font-mono font-semibold text-foreground">{currencySymbol}{activeAccountSummary.currentBalanceDue.toLocaleString(undefined, { minimumFractionDigits: 2 })}</span>
                                </div>
                                <div className="flex justify-between font-bold text-destructive border-t border-orange-500/20 pt-1">
                                    <span>Total Balance Owed</span>
                                    <span className="font-mono">{currencySymbol}{activeAccountSummary.totalAccountBalance.toLocaleString(undefined, { minimumFractionDigits: 2 })}</span>
                                </div>
                            </div>
                        )}
                        <p className="text-sm text-muted-foreground">
                            Your sale has been saved. Use the buttons below to print another copy or start the next sale.
                        </p>
                        <div className="flex flex-col gap-2 pt-1">
                            <Button
                                size="lg"
                                variant="outline"
                                className="w-full h-11"
                                onClick={() => {
                                    setDocumentVariant('standard');
                                    requestAnimationFrame(() => {
                                        setTimeout(() => {
                                            if (typeof window !== 'undefined' && typeof window.print === 'function') {
                                                window.print();
                                            }
                                        }, 80);
                                    });
                                }}
                            >
                                <Printer className="me-2 h-4 w-4" /> {completedReceipt.paymentMethod === 'Invoice' ? 'Print Invoice' : 'Print Receipt'}
                            </Button>
                            <Button
                                size="lg"
                                variant="outline"
                                className="w-full h-11"
                                onClick={() => {
                                    setDocumentVariant('packing-slip');
                                    requestAnimationFrame(() => {
                                        setTimeout(() => {
                                            if (typeof window !== 'undefined' && typeof window.print === 'function') {
                                                window.print();
                                            }
                                        }, 80);
                                    });
                                }}
                            >
                                <PackageCheck className="me-2 h-4 w-4" /> Print Packing Slip
                            </Button>
                            {completedReceipt.paymentMethod !== 'Invoice' && activeAccountSummary.previousBalance > 0 && completedReceipt.includePreviousBalance !== false && (
                                <Button
                                    size="lg"
                                    variant="outline"
                                    className="w-full h-10 text-xs border-orange-500/40 text-orange-700 dark:text-orange-300 hover:bg-orange-500/10"
                                    asChild
                                >
                                    <Link href={`/invoice/details?id=${completedReceipt.id}`}>
                                        <FileText className="me-2 h-4 w-4" /> View / Print Invoice (with Old Balance)
                                    </Link>
                                </Button>
                            )}
                            <Button
                                size="lg"
                                className="w-full h-12 text-base"
                                onClick={() => {
                                    resetPOS();
                                    router.push('/sales/pos/select-products');
                                }}
                            >
                                <PlusCircle className="me-2 h-4 w-4" /> {t('pos.startNewSale')}
                            </Button>
                        </div>
                    </div>
                ) : (
                <div className="p-4 rounded-lg bg-card border space-y-4">
                    <h3 className="text-lg font-semibold">{t('pos.readyToComplete')}</h3>
                    <p className="text-sm text-muted-foreground">
                        {t('pos.readyToCompleteBody')}
                    </p>
                    {activeAccountSummary.previousBalance > 0 && (
                        <div className="rounded-lg border border-orange-500/30 bg-orange-500/[0.06] p-3 text-xs space-y-2">
                            <p className="font-semibold text-orange-800 dark:text-orange-300">
                                {selectedCustomer?.name || 'Customer'} has existing debt
                            </p>
                            <div className="space-y-1">
                                <div className="flex justify-between text-muted-foreground">
                                    <span>Previous Unpaid Debt</span>
                                    <span className="font-mono font-semibold text-foreground">{currencySymbol}{activeAccountSummary.previousBalance.toLocaleString(undefined, { minimumFractionDigits: 2 })}</span>
                                </div>
                                <div className="flex justify-between text-muted-foreground">
                                    <span>This Sale Unpaid</span>
                                    <span className="font-mono font-semibold text-foreground">{currencySymbol}{activeAccountSummary.currentBalanceDue.toLocaleString(undefined, { minimumFractionDigits: 2 })}</span>
                                </div>
                                <div className="flex justify-between font-bold text-destructive border-t border-orange-500/20 pt-1">
                                    <span>Total Balance After Sale</span>
                                    <span className="font-mono">{currencySymbol}{activeAccountSummary.totalAccountBalance.toLocaleString(undefined, { minimumFractionDigits: 2 })}</span>
                                </div>
                            </div>
                            <div className="flex items-center justify-between gap-2 pt-2 border-t border-orange-500/20">
                                <Label htmlFor="review-include-bf" className="text-xs font-medium cursor-pointer leading-tight">
                                    Reflect old debt (B/F) on this invoice
                                </Label>
                                <Switch
                                    id="review-include-bf"
                                    checked={includePreviousBalance}
                                    onCheckedChange={setIncludePreviousBalance}
                                />
                            </div>
                            <p className="text-[11px] text-muted-foreground">
                                {paymentMethod === 'Invoice'
                                    ? (includePreviousBalance
                                        ? 'Previous unpaid balance is included on the invoice preview.'
                                        : 'Excluded — only this sale will appear on the invoice.')
                                    : (includePreviousBalance
                                        ? 'Cash thermal receipt stays clean; View/Print Invoice after sale will show this old balance.'
                                        : 'Excluded from invoice statements for this sale.')}
                            </p>
                        </div>
                    )}

                    {isAdmin && (
                        <>
                            <Separator />
                            <div className="flex flex-col gap-2 py-2">
                                <Label htmlFor="backdate" className="text-sm font-semibold flex flex-col gap-1 cursor-pointer">
                                    <span>{t('pos.backdateSale')}</span>
                                    <span className="font-normal text-muted-foreground text-xs">
                                        {t('pos.backdateSaleHint')}
                                    </span>
                                </Label>
                                <div className="flex gap-2 mt-1">
                                    <Input
                                        id="backdate"
                                        type="date"
                                        className="w-full"
                                        max={new Date().toISOString().split('T')[0]}
                                        value={backdate}
                                        onChange={(e) => setBackdate(e.target.value)}
                                    />
                                    <Input
                                        id="backdateTime"
                                        type="time"
                                        className="w-32"
                                        value={backdateTime}
                                        onChange={(e) => setBackdateTime(e.target.value)}
                                        disabled={!backdate}
                                        title="Optional Time"
                                    />
                                </div>
                            </div>
                        </>
                    )}

                    {selectedCustomer?.email && canSendEmail && (
                        <>
                            <Separator />
                            <div className="flex items-center justify-between py-2">
                                <Label htmlFor="send-email-receipt" className="flex flex-col gap-1 cursor-pointer">
                                    <span>{t('pos.emailReceipt')}</span>
                                    <span className="font-normal text-muted-foreground text-xs">
                                        {t('pos.emailReceiptHint', { email: selectedCustomer.email })}
                                    </span>
                                </Label>
                                <Switch
                                    id="send-email-receipt"
                                    checked={shouldSendEmail}
                                    onCheckedChange={setShouldSendEmail}
                                />
                            </div>
                        </>
                    )}

                    <Separator />
                    <div className="flex items-center justify-between py-2">
                        <Label htmlFor="auto-print" className="cursor-pointer font-medium text-sm">
                            {t('pos.printReceipt')}
                        </Label>
                        <input
                            type="checkbox"
                            id="auto-print"
                            className="w-4 h-4 cursor-pointer"
                            checked={autoPrint}
                            onChange={(e) => setAutoPrint(e.target.checked)}
                        />
                    </div>

                    <div className="flex flex-col gap-2 pt-2">
                        <Button 
                            size="lg" 
                            className="w-full text-lg h-12 shadow-md hover:shadow-lg transition-all disabled:opacity-40 disabled:cursor-not-allowed" 
                            onClick={handleCompleteSale} 
                            disabled={isCompleting || isReadOnlyStore}
                            title={isReadOnlyStore ? 'Plan expired (Read-only mode)' : undefined}
                        >
                            {isCompleting && <Loader2 className="me-2 h-5 w-5 animate-spin" />}
                            {isCompleting ? t('pos.finalizing') : (paymentMethod === 'Invoice' ? t('pos.issueInvoice') : t('pos.completeSale'))}
                        </Button>
                        <Button 
                            size="lg" 
                            className="w-full h-12 disabled:opacity-40 disabled:cursor-not-allowed" 
                            variant="outline" 
                            onClick={() => {
                                if (isReadOnlyStore) return;
                                holdCurrentSale();
                                router.push('/sales/pos/select-products');
                            }} 
                            disabled={isCompleting || isReadOnlyStore}
                            title={isReadOnlyStore ? 'Plan expired (Read-only mode)' : undefined}
                        >
                            {t('pos.parkSale')}
                        </Button>
                        <Button size="lg" className="w-full" variant="outline" asChild>
                            <Link href="/sales/pos/payment">{t('pos.backToPayment')}</Link>
                        </Button>
                    </div>
                </div>
                )}
            </div>

            <UpgradeOverlay open={showUpgradeOverlay} onOpenChange={setShowUpgradeOverlay} />
        </div>
    )
}

export default function ReviewPage() {
    const { t } = useI18n();
    return (
        <React.Suspense fallback={
            <div className="flex flex-col items-center justify-center p-12 space-y-4">
                <Loader2 className="h-8 w-8 animate-spin text-primary" />
                <p className="text-muted-foreground animate-pulse">{t('pos.initializingCheckout')}</p>
            </div>
        }>
            <ReviewPageContent />
        </React.Suspense>
    );
}
