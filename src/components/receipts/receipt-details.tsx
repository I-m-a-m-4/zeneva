import * as React from "react";
import type { InvoiceTemplateId, Receipt } from "@/types";
import { format } from "date-fns";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "../ui/card";
import { Separator } from "../ui/separator";
import type { BusinessInstance } from "@/types";
import { cn, safeToDate } from "@/lib/utils";
import Link from "next/link";
import { ExternalLink } from "lucide-react";
import { receiptNetTotal, receiptRefundedAmount, receiptRefundStatus } from "@/lib/refunds";
import {
    hasReceiptBalanceDue,
    isReceiptPartiallyPaid,
    receiptAmountPaid,
    receiptBalanceDue,
    receiptPaymentStatus,
} from "@/lib/payments";
import { resolveInvoiceTemplate } from "@/lib/invoice-templates";

export type ReceiptDocumentVariant = 'standard' | 'packing-slip';

interface ReceiptDetailsProps {
    receipt: Receipt;
    business?: BusinessInstance | null;
    currencySymbol?: string;
    isInvoice?: boolean;
    /** Optional customer unpaid balance carried forward from older bills (shown on Invoices). */
    previousBalance?: number;
    amountReceived?: number;
    showAdminDetails?: boolean;
    /** Optional override used by Settings live preview without mutating saved business settings. */
    templateOverride?: InvoiceTemplateId;
    /** Switch between standard priced document and price-free dispatch Packing Slip. */
    documentVariant?: ReceiptDocumentVariant;
    /** Force compact 80mm thermal layout for invoices (defaults to business.settings.compactThermalInvoices). */
    compactInvoice?: boolean;
}

const Watermark = ({ businessName }: { businessName: string }) => (
    <div className="watermark absolute inset-0 flex items-center justify-center text-gray-200 text-8xl font-bold uppercase select-none -z-10 opacity-30 -rotate-45 pointer-events-none">
        {businessName.split(' ').slice(0, 2).join(' ')}
    </div>
);

function formatQty(qty: unknown): string {
    const n = Number(qty) || 0;
    const rounded = Math.round(n * 1000) / 1000;
    return Number.isInteger(rounded) ? String(rounded) : String(rounded);
}

const ReceiptDetails = React.memo(React.forwardRef<HTMLDivElement, ReceiptDetailsProps>(
    ({
        receipt,
        business,
        currencySymbol = '₦',
        isInvoice = false,
        previousBalance,
        amountReceived,
        showAdminDetails = false,
        templateOverride,
        documentVariant = 'standard',
        compactInvoice,
    }, ref) => {
        const businessName = business?.name || 'Your Business';
        const businessAddress = business?.address || '';
        const businessPhone = business?.settings?.phone || '';
        const businessEmail = business?.settings?.email || '';
        const businessLogoUrl = business?.settings?.logoUrl || '';
        const custId = receipt.customerId || receipt.customer?.id;
        const docNumber = receipt.receiptNumber || receipt.id.substring(0, 8).toUpperCase();
        const items = Array.isArray(receipt.items) ? receipt.items : [];
        const totalLineItems = items.length;
        const totalUnits = Math.round(items.reduce((sum, item) => sum + Math.max(0, Number(item?.quantity) || 0), 0) * 1000) / 1000;

        const activeSplits: { method: string; amount: number }[] = React.useMemo(() => {
            const raw = (receipt as any).splitPayments;
            if (Array.isArray(raw)) {
                return raw
                    .filter((s) => s && s.method && Number(s.amount) > 0)
                    .map((s) => ({ method: String(s.method), amount: Number(s.amount) }));
            }
            if (raw && typeof raw === 'object') {
                const labels: Record<string, string> = {
                    cash: 'Cash',
                    transfer: 'Bank Transfer',
                    bankTransfer: 'Bank Transfer',
                    card: 'Card',
                };
                return Object.entries(raw)
                    .filter(([, amt]) => Number(amt) > 0)
                    .map(([k, amt]) => ({ method: labels[k] || k, amount: Number(amt) }));
            }
            return [];
        }, [receipt]);
        const formattedPaymentMethod =
            activeSplits.length > 0
                ? activeSplits.map((s) => s.method).join(' + ')
                : receipt.paymentMethod || 'N/A';

        const paymentStatus = receiptPaymentStatus(receipt);
        const amountPaid = receiptAmountPaid(receipt);
        const balanceDue = receiptBalanceDue(receipt);
        const resolvedPreviousBalance = Math.max(
            0,
            Math.round(
                ((previousBalance !== undefined
                    ? previousBalance
                    : receipt.includePreviousBalance === false
                        ? 0
                        : Number(receipt.previousCustomerBalance || 0)) || 0) * 100
            ) / 100,
        );
        const useCompactThermalInvoice =
            isInvoice && (compactInvoice !== undefined ? compactInvoice : Boolean(business?.settings?.compactThermalInvoices));
        const totalAccountBalance = Math.round((resolvedPreviousBalance + balanceDue) * 100) / 100;
        const showPartialBreakdown =
            isReceiptPartiallyPaid(receipt) ||
            hasReceiptBalanceDue(receipt) ||
            (Array.isArray(receipt.payments) && receipt.payments.length > 0 && (receipt.payments.length > 1 || balanceDue > 0));
        const paymentHistory = Array.isArray(receipt.payments) ? receipt.payments : [];
        const statusLabel =
            paymentStatus === 'partially_paid'
                ? 'Partially Paid'
                : paymentStatus === 'partially_refunded'
                    ? 'Partially Refunded'
                    : paymentStatus;

        const invoiceTemplate: InvoiceTemplateId = resolveInvoiceTemplate(
            templateOverride ?? business?.settings?.invoiceTemplate
        );

        const fmtMoney = (v: number) =>
            `${currencySymbol}${Number(v || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

        // ════════════════════════════════════════════════════════════════════════
        // PACKING SLIP VARIANT (Price-free dispatch / counter pick-and-pack slip)
        // ════════════════════════════════════════════════════════════════════════
        if (documentVariant === 'packing-slip') {
            if (isInvoice && !useCompactThermalInvoice) {
                // A4 / Letter Dispatch Packing Slip for Invoices
                return (
                    <div ref={ref}>
                        <Card className="w-full max-w-2xl mx-auto relative overflow-hidden print:overflow-visible print-receipt print-invoice p-6 bg-white text-slate-900">
                            <div className="flex justify-between items-start gap-6 pb-5 border-b-2 border-slate-900">
                                <div className="min-w-0 flex-1 flex items-start gap-3">
                                    {businessLogoUrl && (
                                        <img
                                            src={businessLogoUrl}
                                            alt={businessName}
                                            crossOrigin="anonymous"
                                            className="h-10 w-10 rounded object-contain border border-slate-200 bg-white shrink-0"
                                        />
                                    )}
                                    <div className="min-w-0">
                                        <h1 className="text-xl font-bold text-slate-900">{businessName}</h1>
                                        {businessAddress && (
                                            <p className="text-slate-600 whitespace-pre-wrap text-[11px]">{businessAddress}</p>
                                        )}
                                        {businessPhone && <p className="text-[10px] text-slate-600">Tel: {businessPhone}</p>}
                                    </div>
                                </div>
                                <div className="text-right shrink-0">
                                    <div className="inline-block border-2 border-slate-900 px-2.5 py-0.5 text-sm font-black uppercase tracking-widest text-slate-900">
                                        Packing Slip
                                    </div>
                                    <p className="font-mono font-semibold text-xs mt-1.5">Order #{docNumber}</p>
                                    <p className="text-[10px] text-slate-600">
                                        {receipt.createdAt ? format(safeToDate(receipt.createdAt), 'PPP') : 'N/A'}
                                    </p>
                                </div>
                            </div>

                            <div className="grid grid-cols-2 gap-6 my-6 text-[11px]">
                                <div className="rounded-md border border-slate-200 p-3 bg-slate-50/60 print-thermal-clean-bg">
                                    <h3 className="text-[9px] font-bold uppercase tracking-wider text-slate-500 mb-1">
                                        Deliver / Release To
                                    </h3>
                                    <p className="font-semibold text-sm text-slate-900">
                                        {receipt.customer?.name || 'Walk-in Customer'}
                                    </p>
                                    {receipt.customer?.email && (
                                        <p className="text-[10px] text-slate-600 break-all">{receipt.customer.email}</p>
                                    )}
                                </div>
                                <div className="rounded-md border border-slate-200 p-3 bg-slate-50/60 print-thermal-clean-bg">
                                    <h3 className="text-[9px] font-bold uppercase tracking-wider text-slate-500 mb-1">
                                        Dispatch Summary
                                    </h3>
                                    <div className="space-y-0.5 text-[11px]">
                                        <div className="flex justify-between">
                                            <span className="text-slate-600">Reference:</span>
                                            <span className="font-mono font-semibold">#{docNumber}</span>
                                        </div>
                                        {receipt.cashierName && (
                                            <div className="flex justify-between">
                                                <span className="text-slate-600">Issued By:</span>
                                                <span className="font-medium">{receipt.cashierName}</span>
                                            </div>
                                        )}
                                        <div className="flex justify-between">
                                            <span className="text-slate-600">Items / Units:</span>
                                            <span className="font-bold tabular-nums">
                                                {totalLineItems} item{totalLineItems === 1 ? '' : 's'} ({formatQty(totalUnits)} units)
                                            </span>
                                        </div>
                                    </div>
                                </div>
                            </div>

                            <table className="w-full mb-6 text-[11px] border border-slate-300 border-collapse">
                                <thead>
                                    <tr className="bg-slate-100 border-b border-slate-300 text-left text-[10px] uppercase tracking-wider text-slate-700">
                                        <th className="py-2 px-2.5 w-10 text-center border-r border-slate-200">Chk</th>
                                        <th className="py-2 px-2.5 w-8 text-center border-r border-slate-200">#</th>
                                        <th className="py-2 px-3 border-r border-slate-200">Item Description</th>
                                        <th className="py-2 px-3 text-center w-24 border-r border-slate-200">Qty Ordered</th>
                                        <th className="py-2 px-3 text-center w-24">Qty Packed</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-200">
                                    {items.map((item, index) => (
                                        <tr key={(item.productId || 'item') + index}>
                                            <td className="py-2.5 px-2.5 text-center border-r border-slate-200">
                                                <span className="inline-block h-3.5 w-3.5 border border-slate-700 rounded-[2px] align-middle" />
                                            </td>
                                            <td className="py-2.5 px-2.5 text-center text-slate-500 font-mono border-r border-slate-200">
                                                {index + 1}
                                            </td>
                                            <td className="py-2.5 px-3 font-medium text-slate-900 border-r border-slate-200">
                                                <span>{item.name}</span>
                                                {(item as any).unit && !item.name?.toLowerCase().includes(String((item as any).unit).toLowerCase()) && (
                                                    <span className="ml-1.5 text-[10px] text-slate-500">({(item as any).unit})</span>
                                                )}
                                            </td>
                                            <td className="py-2.5 px-3 text-center font-bold text-sm tabular-nums border-r border-slate-200">
                                                {formatQty(item.quantity)}
                                            </td>
                                            <td className="py-2.5 px-3 text-center">
                                                <span className="inline-block w-14 border-b border-dashed border-slate-400">&nbsp;</span>
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>

                            <div className="flex items-center justify-between rounded-md border border-slate-300 bg-slate-50 px-4 py-2.5 mb-8 text-xs font-semibold print-keep-together">
                                <span>Total Line Items: <strong className="tabular-nums">{totalLineItems}</strong></span>
                                <span>Total Quantity to Pack: <strong className="text-sm tabular-nums">{formatQty(totalUnits)}</strong></span>
                            </div>

                            <div className="grid grid-cols-3 gap-6 pt-4 text-[10px] text-slate-600 print-keep-together">
                                <div>
                                    <div className="border-b border-slate-400 h-8 mb-1.5" />
                                    <p className="font-semibold text-slate-800">Packed By</p>
                                    <p className="text-[9px] text-slate-500">Name &amp; Signature</p>
                                </div>
                                <div>
                                    <div className="border-b border-slate-400 h-8 mb-1.5" />
                                    <p className="font-semibold text-slate-800">Checked / Dispatched By</p>
                                    <p className="text-[9px] text-slate-500">Name &amp; Signature</p>
                                </div>
                                <div>
                                    <div className="border-b border-slate-400 h-8 mb-1.5" />
                                    <p className="font-semibold text-slate-800">Received By</p>
                                    <p className="text-[9px] text-slate-500">Customer / Rider Signature</p>
                                </div>
                            </div>

                            <div className="mt-8 text-center text-[9px] text-slate-500 border-t border-slate-200 pt-2">
                                <p>Packing Slip — Prices intentionally omitted for dispatch verification</p>
                                <p>Generated by Zeneva POS</p>
                            </div>
                        </Card>
                    </div>
                );
            }

            // Thermal 58mm / 80mm Receipt Packing Slip
            return (
                <div ref={ref} className="w-full bg-white sm:py-4 print:py-0">
                    <Card className="w-full max-w-[300px] mx-auto relative overflow-hidden print:overflow-visible print-receipt shadow-none border-dashed border-2 border-gray-200 bg-white text-black print:border-none print:shadow-none">
                        <CardHeader className="text-center pb-2 pt-4 px-4 print:px-1 print:pt-1 print-keep-together">
                            <div className="mx-auto mb-1.5 inline-block border-2 border-black px-2.5 py-0.5 text-[10px] font-black uppercase tracking-widest text-black">
                                PACKING SLIP
                            </div>
                            <CardTitle className="text-sm font-bold uppercase tracking-wider break-words">{businessName}</CardTitle>
                            {businessAddress && <CardDescription className="text-[9px] break-words text-gray-600">{businessAddress}</CardDescription>}
                            <p className="text-[8px] uppercase tracking-wider text-gray-500 pt-0.5">
                                Pick &amp; Pack Copy · No Prices Shown
                            </p>
                        </CardHeader>

                        <CardContent className="text-[10px] px-4 pb-4 print:px-1 print:pb-2">
                            <div className="print-keep-together">
                                <div className="flex justify-between gap-2 mb-1">
                                    <span className="text-gray-500 shrink-0">Order Ref:</span>
                                    <span className="font-mono font-semibold text-right break-all">#{docNumber}</span>
                                </div>
                                <div className="flex justify-between gap-2 mb-1">
                                    <span className="text-gray-500 shrink-0">Date:</span>
                                    <span className="font-mono text-right tabular-nums">
                                        {receipt.createdAt ? format(safeToDate(receipt.createdAt), 'dd/MM/yyyy HH:mm') : 'N/A'}
                                    </span>
                                </div>
                                {receipt.cashierName && (
                                    <div className="flex justify-between gap-2 mb-1">
                                        <span className="text-gray-500 shrink-0">Cashier:</span>
                                        <span className="font-medium text-gray-800 text-right break-words min-w-0">{receipt.cashierName}</span>
                                    </div>
                                )}
                                {receipt.priceTier === 'wholesale' && (
                                    <div className="flex justify-between gap-2 mb-1">
                                        <span className="text-gray-500 shrink-0">Order Type:</span>
                                        <span className="font-semibold uppercase text-black">Wholesale</span>
                                    </div>
                                )}
                            </div>

                            {receipt.customer && (
                                <div className="print-keep-together">
                                    <Separator className="my-2 border-dashed border-gray-300" />
                                    <div className="mb-1">
                                        <h3 className="font-semibold text-gray-500 uppercase text-[9px]">Customer / Pick-Up:</h3>
                                        <p className="font-semibold text-[11px] break-words">{receipt.customer.name}</p>
                                        {receipt.customer.email && (
                                            <p className="text-gray-500 text-[9px] break-all">{receipt.customer.email}</p>
                                        )}
                                    </div>
                                </div>
                            )}

                            <Separator className="my-2.5 border-dashed border-gray-400" />

                            <div className="flex items-center justify-between text-[9px] font-bold uppercase tracking-wider text-gray-600 pb-1.5 border-b border-gray-300 mb-2">
                                <span>[ ] Item</span>
                                <span>Qty</span>
                            </div>

                            <div className="space-y-2">
                                {items.map((item, index) => (
                                    <div key={(item.productId || 'item') + index} className="flex items-start justify-between gap-2 text-[10px] print-keep-together">
                                        <div className="flex items-start gap-2 flex-1 min-w-0">
                                            <span
                                                aria-hidden="true"
                                                className="mt-0.5 inline-block h-3 w-3 border border-black rounded-[2px] shrink-0"
                                            />
                                            <div className="min-w-0 flex-1">
                                                <p className="font-medium leading-tight break-words text-black">{item.name}</p>
                                                {(item as any).unit && !item.name?.toLowerCase().includes(String((item as any).unit).toLowerCase()) && (
                                                    <p className="text-[9px] text-gray-500">Unit: {(item as any).unit}</p>
                                                )}
                                            </div>
                                        </div>
                                        <span className="font-mono font-bold text-xs shrink-0 whitespace-nowrap tabular-nums text-right">
                                            x{formatQty(item.quantity)}
                                        </span>
                                    </div>
                                ))}
                            </div>

                            <Separator className="my-3 border-dashed border-gray-400" />

                            <div className="space-y-1 text-[10px] print-keep-together">
                                <div className="flex justify-between gap-2">
                                    <span className="text-gray-600">Total Items:</span>
                                    <span className="font-bold tabular-nums">{totalLineItems}</span>
                                </div>
                                <div className="flex justify-between gap-2 text-xs font-bold">
                                    <span>Total Qty / Units:</span>
                                    <span className="font-mono tabular-nums">{formatQty(totalUnits)}</span>
                                </div>
                            </div>

                            <Separator className="my-3 border-dashed border-gray-300" />

                            <div className="space-y-2.5 text-[9px] text-gray-700 pt-1 print-keep-together">
                                <div className="flex items-end justify-between gap-2">
                                    <span className="shrink-0">Packed by:</span>
                                    <span className="flex-1 border-b border-dashed border-gray-500">&nbsp;</span>
                                </div>
                                <div className="flex items-end justify-between gap-2">
                                    <span className="shrink-0">Checked by:</span>
                                    <span className="flex-1 border-b border-dashed border-gray-500">&nbsp;</span>
                                </div>
                                <div className="flex items-end justify-between gap-2">
                                    <span className="shrink-0">Received by:</span>
                                    <span className="flex-1 border-b border-dashed border-gray-500">&nbsp;</span>
                                </div>
                            </div>
                        </CardContent>

                        <div className="bg-gray-50/50 print-thermal-clean-bg p-3 pt-2 print:px-1 print:pb-2 text-center text-[8px] text-gray-500 border-t border-dashed border-gray-200 print-keep-together">
                            <p className="font-medium text-gray-600">Please verify all items before leaving</p>
                            <p className="mt-1 text-gray-400">Generated by Zeneva POS</p>
                        </div>
                    </Card>
                </div>
            );
        }

        // ════════════════════════════════════════════════════════════════════════
        // SHARED INVOICE SUB-BLOCKS (used by the 4 new invoice templates; Classic
        // below stays 100% identical to the original default layout).
        // ════════════════════════════════════════════════════════════════════════
        const renderCustomerNameNode = (className = "font-semibold text-sm") =>
            custId ? (
                <Link
                    href={`/customers/details?id=${encodeURIComponent(custId)}`}
                    className={cn(
                        className,
                        "hover:underline hover:text-primary transition-colors inline-flex items-center gap-1 group/cust print:text-inherit print:no-underline print:pointer-events-none"
                    )}
                    title="View Customer Profile & Debt Ledger"
                >
                    <span>{receipt.customer?.name || 'Walk-in Customer'}</span>
                    <ExternalLink className="h-3 w-3 opacity-0 group-hover/cust:opacity-60 transition-opacity no-print shrink-0" />
                </Link>
            ) : (
                <p className={className}>{receipt.customer?.name || 'Walk-in Customer'}</p>
            );

        const renderItemNameCell = (item: Receipt['items'][number]) => (
            <>
                {item.productId && item.productId !== 'custom' ? (
                    <Link
                        href={`/inventory/details?id=${encodeURIComponent(item.productId)}`}
                        className="hover:underline hover:text-primary transition-colors inline-flex items-center gap-1 group/link print:text-inherit print:no-underline print:pointer-events-none"
                        title="View Product Details & Inventory"
                    >
                        <span>{item.name}</span>
                        <ExternalLink className="h-2.5 w-2.5 opacity-0 group-hover/link:opacity-60 transition-opacity no-print shrink-0" />
                    </Link>
                ) : (
                    <span>{item.name}</span>
                )}
                {showAdminDetails && item.priceOverridden && (
                    <span className="ml-2 text-[9px] text-orange-500 font-normal bg-orange-50 dark:bg-orange-500/10 px-1 py-0.5 rounded no-print">
                        Overridden
                    </span>
                )}
                {showAdminDetails && item.priceOverridden && item.priceOverrideNote && (
                    <div className="text-[10px] text-muted-foreground italic font-normal mt-0.5 no-print">
                        Note: {item.priceOverrideNote}
                    </div>
                )}
            </>
        );

        const renderUnitPriceCell = (item: Receipt['items'][number]) => (
            <>
                {showAdminDetails && item.priceOverridden && item.listPrice && item.listPrice !== item.price && (
                    <span className="text-muted-foreground line-through mr-1 text-[9px] no-print">
                        {fmtMoney(item.listPrice)}
                    </span>
                )}
                {fmtMoney(item.price)}
            </>
        );

        const renderTotalsBreakdown = (variant: 'modern' | 'minimal' | 'executive' | 'bold') => {
            const boxClass =
                variant === 'modern'
                    ? 'w-72 rounded-lg border border-orange-200/80 bg-orange-50/40 p-4 space-y-2 text-slate-900'
                    : variant === 'executive'
                        ? 'w-72 border border-slate-300 bg-slate-50/70 p-4 space-y-2 text-slate-900'
                        : variant === 'bold'
                            ? 'w-72 rounded-lg border border-slate-200 bg-slate-50 p-4 space-y-2 text-slate-900'
                            : 'w-64 space-y-2 text-slate-900';

            const totalRowClass =
                variant === 'bold'
                    ? 'flex justify-between text-sm font-bold bg-slate-900 text-white print-on-dark px-3 py-2 rounded-md mt-2'
                    : variant === 'modern'
                        ? 'flex justify-between text-sm font-bold text-[#F47125] pt-1.5 border-t border-orange-200'
                        : variant === 'executive'
                            ? 'flex justify-between text-sm font-bold text-slate-900 pt-2 border-t-2 border-slate-900'
                            : 'flex justify-between text-sm font-semibold text-slate-900 pt-2 border-t border-slate-200';

            return (
                <div className="flex justify-end mb-8 print-keep-together">
                    <div className={boxClass}>
                        <div className="flex justify-between text-[11px]">
                            <span className="text-slate-500">Subtotal</span>
                            <span className="tabular-nums font-medium text-slate-900">{fmtMoney(receipt.subtotal)}</span>
                        </div>
                        <div className="flex justify-between text-[11px]">
                            <span className="text-slate-500">Tax</span>
                            <span className="tabular-nums font-medium text-slate-900">{fmtMoney(receipt.tax)}</span>
                        </div>
                        {receipt.discount > 0 && (
                            <div className="flex justify-between text-[11px] text-red-600 font-medium">
                                <span>Discount</span>
                                <span className="tabular-nums">-{fmtMoney(receipt.discount)}</span>
                            </div>
                        )}
                        <div className={totalRowClass}>
                            <span>Total</span>
                            <span className="tabular-nums">{fmtMoney(receipt.total)}</span>
                        </div>
                        {showPartialBreakdown && (
                            <>
                                <div className="flex justify-between text-xs font-semibold text-emerald-700 pt-1">
                                    <span>Amount Paid</span>
                                    <span className="tabular-nums">{fmtMoney(amountPaid)}</span>
                                </div>
                                <div className="flex justify-between text-sm font-bold text-red-600 border-t border-dashed border-slate-300 pt-1">
                                    <span>{resolvedPreviousBalance > 0 ? 'Balance on This Invoice' : 'Balance Due'}</span>
                                    <span className="tabular-nums">{fmtMoney(balanceDue)}</span>
                                </div>
                            </>
                        )}
                        {resolvedPreviousBalance > 0 && (
                            <div className="mt-2 pt-2 border-t border-dashed border-orange-300 space-y-1.5">
                                {!showPartialBreakdown && (
                                    <div className="flex justify-between text-[11px] font-medium text-emerald-700">
                                        <span>Paid on This Invoice</span>
                                        <span className="tabular-nums">{fmtMoney(amountPaid)}</span>
                                    </div>
                                )}
                                <div className="flex justify-between text-xs font-medium text-slate-600">
                                    <span>Previous Unpaid Balance (B/F)</span>
                                    <span className="tabular-nums text-slate-900 font-semibold">{fmtMoney(resolvedPreviousBalance)}</span>
                                </div>
                                <div className="flex justify-between text-sm font-bold text-red-600 border-t border-slate-200 pt-1.5">
                                    <span>Total Balance Owed</span>
                                    <span className="tabular-nums">{fmtMoney(totalAccountBalance)}</span>
                                </div>
                            </div>
                        )}
                        {receiptRefundedAmount(receipt) > 0 && (
                            <>
                                <div className="flex justify-between text-xs font-semibold text-amber-600">
                                    <span>Refunded</span>
                                    <span className="tabular-nums">-{fmtMoney(receiptRefundedAmount(receipt))}</span>
                                </div>
                                <div className="flex justify-between text-sm font-bold text-slate-900 border-t border-slate-200 pt-1">
                                    <span>Net Paid</span>
                                    <span className="tabular-nums">{fmtMoney(receiptNetTotal(receipt))}</span>
                                </div>
                            </>
                        )}
                    </div>
                </div>
            );
        };

        const renderPostTotalsSections = (paperMode = false) => (
            <>
                {paymentHistory.length > 0 && (
                    <div className="mt-6 pt-4 border-t border-dashed border-emerald-300 print-keep-together">
                        <h3 className="text-[11px] font-bold uppercase tracking-wide text-emerald-700 mb-2">
                            Payment History
                        </h3>
                        <div className="space-y-1.5 text-[10px]">
                            {paymentHistory.map((payEntry) => (
                                <div key={payEntry.id} className={cn("flex justify-between gap-2", paperMode ? "text-slate-600" : "text-muted-foreground")}>
                                    <span className="truncate">
                                        {payEntry.createdAt ? format(safeToDate(payEntry.createdAt), 'dd MMM yyyy HH:mm') : ''} · {payEntry.method}{payEntry.note ? ` · ${payEntry.note}` : ''}
                                    </span>
                                    <span className="font-semibold text-emerald-700 shrink-0 tabular-nums">
                                        {fmtMoney(Number(payEntry.amount || 0))}
                                    </span>
                                </div>
                            ))}
                        </div>
                    </div>
                )}

                {Array.isArray(receipt.refunds) && receipt.refunds.length > 0 && (
                    <div className="mt-6 pt-4 border-t border-dashed border-amber-300 print-keep-together">
                        <h3 className="text-[11px] font-bold uppercase tracking-wide text-amber-700 mb-2">
                            {receiptRefundStatus(receipt) === 'refunded' ? 'Refunded' : 'Partial Refund History'}
                        </h3>
                        <div className="space-y-1.5 text-[10px]">
                            {receipt.refunds.map((refEntry) => (
                                <div key={refEntry.id} className={cn("flex justify-between gap-2", paperMode ? "text-slate-600" : "text-muted-foreground")}>
                                    <span className="truncate">
                                        {refEntry.createdAt ? format(safeToDate(refEntry.createdAt), 'dd MMM yyyy HH:mm') : ''} · {refEntry.method} · {refEntry.reason}
                                    </span>
                                    <span className="font-semibold text-amber-700 shrink-0 tabular-nums">
                                        -{fmtMoney(Number(refEntry.amount || 0))}
                                    </span>
                                </div>
                            ))}
                        </div>
                    </div>
                )}

                {(business?.settings?.paymentBankName || business?.settings?.paymentInstructions) && (
                    <div className={cn("mt-6 pt-5 border-t border-dashed print-keep-together", paperMode && "border-slate-300")}>
                        <h3 className={cn("text-[11px] font-bold mb-1.5", paperMode && "text-slate-900")}>Payment Details</h3>
                        <div className={cn("text-[10px]", paperMode ? "text-slate-600" : "text-muted-foreground")}>
                            {business.settings.paymentBankName && (
                                <p>{business.settings.paymentBankName} | {business.settings.paymentAccountName} | {business.settings.paymentBankAccountId}</p>
                            )}
                            {business.settings.paymentInstructions && (
                                <p className="mt-1.5 italic">{business.settings.paymentInstructions}</p>
                            )}
                        </div>
                    </div>
                )}
            </>
        );

        const invoiceStatusBadgeClass =
            paymentStatus === 'paid'
                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                : paymentStatus === 'partially_paid'
                    ? 'bg-orange-50 text-orange-700 border-orange-200'
                    : paymentStatus === 'refunded' || paymentStatus === 'partially_refunded'
                        ? 'bg-amber-50 text-amber-700 border-amber-200'
                        : 'bg-red-50 text-red-700 border-red-200';

        // ════════════════════════════════════════════════════════════════════════
        // INVOICE VIEWS (5 Templates — Classic is the untouched default)
        // ════════════════════════════════════════════════════════════════════════
        if (isInvoice && !useCompactThermalInvoice) {
            // Template 2: Modern Accent
            if (invoiceTemplate === 'modern') {
                return (
                    <div ref={ref}>
                        <Card className="w-full max-w-2xl mx-auto relative overflow-hidden print:overflow-visible print-receipt print-invoice p-0 bg-white text-slate-900 border-slate-200">
                            <div className="h-2 w-full bg-[#F47125]" />
                            <div className="p-6">
                                <div className="rounded-xl bg-orange-50/70 border border-orange-100 p-4 mb-6 flex justify-between items-start gap-6">
                                    <div className="min-w-0 flex-1 flex items-start gap-3">
                                        {businessLogoUrl && (
                                            <img
                                                src={businessLogoUrl}
                                                alt={businessName}
                                                crossOrigin="anonymous"
                                                className="h-11 w-11 rounded-lg object-contain border border-orange-200/70 bg-white p-0.5 shrink-0"
                                            />
                                        )}
                                        <div className="min-w-0">
                                            <h1 className="text-xl font-bold text-slate-900 tracking-tight">{businessName}</h1>
                                            {businessAddress && (
                                                <p className="text-slate-600 whitespace-pre-wrap text-[11px] mt-0.5">{businessAddress}</p>
                                            )}
                                            {(businessPhone || businessEmail) && (
                                                <p className="text-[10px] text-slate-600 mt-1">
                                                    {[businessPhone ? `Tel: ${businessPhone}` : '', businessEmail].filter(Boolean).join(' · ')}
                                                </p>
                                            )}
                                        </div>
                                    </div>
                                    <div className="text-right shrink-0">
                                        <span className="inline-block text-[10px] font-bold uppercase tracking-[0.2em] text-[#F47125]">
                                            Invoice
                                        </span>
                                        <p className="font-mono font-bold text-base text-slate-900 mt-0.5">#{docNumber}</p>
                                        <p className="text-[10px] text-slate-500 mt-0.5">
                                            {receipt.createdAt ? format(safeToDate(receipt.createdAt), 'PPP') : 'N/A'}
                                        </p>
                                    </div>
                                </div>

                                <div className="grid grid-cols-2 gap-6 mb-6">
                                    <div className="rounded-lg border border-slate-200 p-3.5">
                                        <h3 className="text-[9px] font-bold uppercase tracking-wider text-slate-500 mb-1">Billed To</h3>
                                        {renderCustomerNameNode("font-semibold text-sm text-slate-900")}
                                        {receipt.customer?.email && (
                                            <p className="text-[11px] text-slate-500 mt-0.5">{receipt.customer.email}</p>
                                        )}
                                    </div>
                                    <div className="rounded-lg border border-slate-200 p-3.5 text-right">
                                        <h3 className="text-[9px] font-bold uppercase tracking-wider text-slate-500 mb-1">Payment Status</h3>
                                        <span className={cn("inline-block text-[10px] font-bold uppercase tracking-wide px-2 py-0.5 rounded-full border capitalize", invoiceStatusBadgeClass)}>
                                            {statusLabel}
                                        </span>
                                        <p className="text-[11px] text-slate-500 mt-1">Via {formattedPaymentMethod}</p>
                                        {receipt.priceTier === 'wholesale' && (
                                            <span className="inline-block mt-1 text-[9px] font-semibold uppercase tracking-wider px-1.5 py-0.5 rounded bg-orange-50 text-orange-700 border border-orange-200">
                                                Wholesale Rate
                                            </span>
                                        )}
                                    </div>
                                </div>

                                <div className="rounded-lg border border-slate-200 overflow-hidden mb-6">
                                    <table className="w-full text-[11px]">
                                        <thead className="bg-orange-50/80 border-b border-orange-100 text-slate-700">
                                            <tr className="text-left text-[10px] uppercase tracking-wider">
                                                <th className="py-2.5 px-3">Item</th>
                                                <th className="py-2.5 px-3 text-center">Qty</th>
                                                <th className="py-2.5 px-3 text-right">Unit Price</th>
                                                <th className="py-2.5 px-3 text-right">Line Total</th>
                                            </tr>
                                        </thead>
                                        <tbody className="divide-y divide-slate-200">
                                            {items.map((item, index) => (
                                                <tr key={(item.productId || 'item') + index} className={index % 2 === 1 ? 'bg-slate-50/70' : ''}>
                                                    <td className="py-2.5 px-3 font-medium text-slate-900">{renderItemNameCell(item)}</td>
                                                    <td className="py-2.5 px-3 text-center whitespace-nowrap tabular-nums text-slate-700">{item.quantity}</td>
                                                    <td className="py-2.5 px-3 text-right whitespace-nowrap tabular-nums text-slate-700">{renderUnitPriceCell(item)}</td>
                                                    <td className="py-2.5 px-3 text-right whitespace-nowrap font-semibold tabular-nums text-slate-900">{fmtMoney(item.quantity * item.price)}</td>
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                </div>

                                {renderTotalsBreakdown('modern')}
                                {renderPostTotalsSections(true)}

                                <div className="mt-8 text-center text-[9px] text-slate-500 border-t border-slate-200 pt-3">
                                    <p className="font-medium text-slate-700">Thank you for your business!</p>
                                    <p>Generated by Zeneva POS</p>
                                </div>
                            </div>
                        </Card>
                    </div>
                );
            }

            // Template 3: Minimal Studio
            if (invoiceTemplate === 'minimal') {
                return (
                    <div ref={ref}>
                        <Card className="w-full max-w-2xl mx-auto relative overflow-hidden print:overflow-visible print-receipt print-invoice p-8 bg-white text-slate-900 border-slate-200">
                            <div className="flex justify-between items-start gap-6 pb-6 border-b border-slate-200">
                                <div className="min-w-0 flex-1">
                                    {businessLogoUrl && (
                                        <img
                                            src={businessLogoUrl}
                                            alt={businessName}
                                            crossOrigin="anonymous"
                                            className="h-9 w-auto max-w-[120px] object-contain mb-2"
                                        />
                                    )}
                                    <h1 className="text-lg font-semibold tracking-tight text-slate-900">{businessName}</h1>
                                    {businessAddress && (
                                        <p className="text-slate-500 whitespace-pre-wrap text-[10px] mt-1 leading-relaxed">{businessAddress}</p>
                                    )}
                                    {businessPhone && <p className="text-[10px] text-slate-500 mt-0.5">{businessPhone}</p>}
                                </div>
                                <div className="text-right shrink-0">
                                    <p className="text-[10px] uppercase tracking-[0.25em] text-slate-500 font-medium">Invoice</p>
                                    <p className="font-mono text-base font-semibold text-slate-900 mt-1">#{docNumber}</p>
                                    <p className="text-[10px] text-slate-500 mt-1">
                                        {receipt.createdAt ? format(safeToDate(receipt.createdAt), 'PPP') : 'N/A'}
                                    </p>
                                </div>
                            </div>

                            <div className="grid grid-cols-3 gap-6 py-6 border-b border-slate-200 mb-6 text-[11px]">
                                <div className="col-span-2">
                                    <p className="text-[9px] uppercase tracking-[0.18em] text-slate-400 mb-1">Billed To</p>
                                    {renderCustomerNameNode("font-medium text-sm text-slate-900")}
                                    {receipt.customer?.email && (
                                        <p className="text-[10px] text-slate-500 mt-0.5">{receipt.customer.email}</p>
                                    )}
                                </div>
                                <div className="text-right">
                                    <p className="text-[9px] uppercase tracking-[0.18em] text-slate-400 mb-1">Status</p>
                                    <p className="font-medium capitalize text-xs text-slate-900">{statusLabel}</p>
                                    <p className="text-[10px] text-slate-500 mt-0.5">{formattedPaymentMethod}</p>
                                    {receipt.priceTier === 'wholesale' && (
                                        <p className="text-[9px] uppercase tracking-wider text-orange-700 font-semibold mt-1">Wholesale Rate</p>
                                    )}
                                </div>
                            </div>

                            <table className="w-full mb-8 text-[11px]">
                                <thead>
                                    <tr className="border-b border-slate-300 text-left text-[9px] uppercase tracking-[0.16em] text-slate-500">
                                        <th className="py-2 font-medium">Description</th>
                                        <th className="py-2 text-center font-medium">Qty</th>
                                        <th className="py-2 text-right font-medium">Rate</th>
                                        <th className="py-2 text-right font-medium">Amount</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-200/70">
                                    {items.map((item, index) => (
                                        <tr key={(item.productId || 'item') + index}>
                                            <td className="py-3 font-medium text-slate-900">{renderItemNameCell(item)}</td>
                                            <td className="py-3 text-center whitespace-nowrap tabular-nums text-slate-600">{item.quantity}</td>
                                            <td className="py-3 text-right whitespace-nowrap tabular-nums text-slate-600">{renderUnitPriceCell(item)}</td>
                                            <td className="py-3 text-right whitespace-nowrap tabular-nums font-medium text-slate-900">{fmtMoney(item.quantity * item.price)}</td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>

                            {renderTotalsBreakdown('minimal')}
                            {renderPostTotalsSections(true)}

                            <div className="mt-10 pt-3 border-t border-slate-200 flex items-center justify-between text-[9px] text-slate-500">
                                <span>Thank you for your business.</span>
                                <span>Zeneva POS</span>
                            </div>
                        </Card>
                    </div>
                );
            }

            // Template 4: Executive Formal
            if (invoiceTemplate === 'executive') {
                return (
                    <div ref={ref}>
                        <Card className="w-full max-w-2xl mx-auto relative overflow-hidden print:overflow-visible print-receipt print-invoice p-6 bg-white text-slate-900 border-2 border-slate-300">
                            <div className="border-b-4 border-double border-slate-800 pb-4 mb-5 flex justify-between items-center gap-6">
                                <div className="flex items-center gap-3 min-w-0">
                                    {businessLogoUrl && (
                                        <img
                                            src={businessLogoUrl}
                                            alt={businessName}
                                            crossOrigin="anonymous"
                                            className="h-12 w-12 rounded object-contain border border-slate-200 bg-white p-0.5 shrink-0"
                                        />
                                    )}
                                    <div className="min-w-0">
                                        <h1 className="text-xl font-black uppercase tracking-wide text-slate-900">{businessName}</h1>
                                        {businessAddress && (
                                            <p className="text-slate-600 whitespace-pre-wrap text-[10px] leading-snug">{businessAddress}</p>
                                        )}
                                        {(businessPhone || businessEmail) && (
                                            <p className="text-[10px] text-slate-600">
                                                {[businessPhone ? `Tel: ${businessPhone}` : '', businessEmail].filter(Boolean).join(' | ')}
                                            </p>
                                        )}
                                    </div>
                                </div>
                                <div className="text-right shrink-0">
                                    <h2 className="text-base font-black uppercase tracking-[0.2em] text-slate-900">Tax Invoice</h2>
                                    <p className="font-mono text-xs font-bold text-slate-700 mt-0.5">NO: #{docNumber}</p>
                                </div>
                            </div>

                            <div className="grid grid-cols-2 gap-0 border border-slate-300 mb-6 text-[11px]">
                                <div className="p-3 border-r border-slate-300">
                                    <h3 className="text-[9px] font-bold uppercase tracking-wider text-slate-500 mb-1">Bill To</h3>
                                    {renderCustomerNameNode("font-bold text-sm text-slate-900")}
                                    {receipt.customer?.email && (
                                        <p className="text-[10px] text-slate-600">{receipt.customer.email}</p>
                                    )}
                                </div>
                                <div className="p-3 bg-slate-50/70 space-y-1">
                                    <div className="flex justify-between">
                                        <span className="text-slate-500">Invoice Date:</span>
                                        <span className="font-semibold text-slate-900">{receipt.createdAt ? format(safeToDate(receipt.createdAt), 'dd MMM yyyy') : 'N/A'}</span>
                                    </div>
                                    <div className="flex justify-between">
                                        <span className="text-slate-500">Status:</span>
                                        <span className="font-bold capitalize text-slate-900">{statusLabel}</span>
                                    </div>
                                    <div className="flex justify-between">
                                        <span className="text-slate-500">Payment Mode:</span>
                                        <span className="font-medium text-slate-900">{formattedPaymentMethod}</span>
                                    </div>
                                    {receipt.priceTier === 'wholesale' && (
                                        <div className="flex justify-between">
                                            <span className="text-slate-500">Pricing Tier:</span>
                                            <span className="font-bold uppercase text-orange-700 text-[10px]">Wholesale</span>
                                        </div>
                                    )}
                                </div>
                            </div>

                            <table className="w-full mb-6 text-[11px] border border-slate-300 border-collapse">
                                <thead>
                                    <tr className="bg-slate-100 border-b border-slate-300 text-left text-[10px] font-bold uppercase tracking-wider text-slate-800">
                                        <th className="py-2 px-2.5 w-8 text-center border-r border-slate-200">#</th>
                                        <th className="py-2 px-3 border-r border-slate-200">Item Description</th>
                                        <th className="py-2 px-3 text-center w-16 border-r border-slate-200">Qty</th>
                                        <th className="py-2 px-3 text-right w-28 border-r border-slate-200">Unit Price</th>
                                        <th className="py-2 px-3 text-right w-28">Amount</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-200">
                                    {items.map((item, index) => (
                                        <tr key={(item.productId || 'item') + index} className={index % 2 === 1 ? 'bg-slate-50/50' : ''}>
                                            <td className="py-2.5 px-2.5 text-center text-slate-500 font-mono border-r border-slate-200">{index + 1}</td>
                                            <td className="py-2.5 px-3 font-medium text-slate-900 border-r border-slate-200">{renderItemNameCell(item)}</td>
                                            <td className="py-2.5 px-3 text-center whitespace-nowrap tabular-nums text-slate-700 border-r border-slate-200">{item.quantity}</td>
                                            <td className="py-2.5 px-3 text-right whitespace-nowrap tabular-nums text-slate-700 border-r border-slate-200">{renderUnitPriceCell(item)}</td>
                                            <td className="py-2.5 px-3 text-right whitespace-nowrap font-semibold tabular-nums text-slate-900">{fmtMoney(item.quantity * item.price)}</td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>

                            {renderTotalsBreakdown('executive')}
                            {renderPostTotalsSections(true)}

                            <div className="grid grid-cols-2 gap-10 mt-8 pt-4 text-[10px] text-slate-600 print-keep-together">
                                <div>
                                    <div className="border-b border-slate-400 h-7 mb-1" />
                                    <p className="font-semibold text-slate-800">Authorized Signature</p>
                                    <p className="text-[9px] text-slate-500">{businessName}</p>
                                </div>
                                <div>
                                    <div className="border-b border-slate-400 h-7 mb-1" />
                                    <p className="font-semibold text-slate-800">Customer Acknowledgement</p>
                                    <p className="text-[9px] text-slate-500">{receipt.customer?.name || 'Customer Signature & Date'}</p>
                                </div>
                            </div>

                            <div className="mt-6 text-center text-[9px] text-slate-500 border-t border-slate-200 pt-2">
                                <p>Thank you for your business! · Generated by Zeneva POS</p>
                            </div>
                        </Card>
                    </div>
                );
            }

            // Template 5: Bold Ledger
            if (invoiceTemplate === 'bold') {
                return (
                    <div ref={ref}>
                        <Card className="w-full max-w-2xl mx-auto relative overflow-hidden print:overflow-visible print-receipt print-invoice p-0 bg-white text-slate-900 border-slate-200">
                            <div className="bg-slate-900 text-white print-on-dark px-6 py-5 border-b-4 border-[#F47125]">
                                <div className="flex justify-between items-start gap-6">
                                    <div className="min-w-0 flex-1 flex items-start gap-3">
                                        {businessLogoUrl && (
                                            <img
                                                src={businessLogoUrl}
                                                alt={businessName}
                                                crossOrigin="anonymous"
                                                className="h-11 w-11 rounded-md object-contain bg-white p-0.5 shrink-0"
                                            />
                                        )}
                                        <div className="min-w-0">
                                            <h1 className="text-xl font-extrabold tracking-tight text-white">{businessName}</h1>
                                            {businessAddress && (
                                                <p className="text-slate-300 whitespace-pre-wrap text-[11px] mt-0.5">{businessAddress}</p>
                                            )}
                                            {businessPhone && <p className="text-[10px] text-slate-300 mt-0.5">Tel: {businessPhone}</p>}
                                        </div>
                                    </div>
                                    <div className="text-right shrink-0">
                                        <h2 className="text-lg font-black uppercase tracking-[0.18em] text-orange-400">Invoice</h2>
                                        <p className="font-mono font-bold text-sm text-white mt-0.5">#{docNumber}</p>
                                        <p className="text-[10px] text-slate-300 mt-0.5">
                                            {receipt.createdAt ? format(safeToDate(receipt.createdAt), 'PPP') : 'N/A'}
                                        </p>
                                    </div>
                                </div>
                            </div>

                            <div className="p-6">
                                <div className="grid grid-cols-2 gap-8 mb-6">
                                    <div>
                                        <h3 className="text-[9px] font-bold uppercase tracking-wider text-slate-500 mb-1">Billed To</h3>
                                        {renderCustomerNameNode("font-bold text-sm text-slate-900")}
                                        {receipt.customer?.email && (
                                            <p className="text-[11px] text-slate-500">{receipt.customer.email}</p>
                                        )}
                                    </div>
                                    <div className="text-right">
                                        <h3 className="text-[9px] font-bold uppercase tracking-wider text-slate-500 mb-1">Payment Status</h3>
                                        <span className={cn("inline-block text-[10px] font-bold uppercase tracking-wide px-2.5 py-0.5 rounded border capitalize", invoiceStatusBadgeClass)}>
                                            {statusLabel}
                                        </span>
                                        <p className="text-[11px] text-slate-500 mt-1">Via {formattedPaymentMethod}</p>
                                        {receipt.priceTier === 'wholesale' && (
                                            <span className="inline-block mt-1 text-[9px] font-semibold uppercase tracking-wider px-1.5 py-0.5 rounded bg-orange-50 text-orange-700 border border-orange-200">
                                                Wholesale Rate
                                            </span>
                                        )}
                                    </div>
                                </div>

                                <div className="rounded-lg overflow-hidden border border-slate-200 mb-6">
                                    <table className="w-full text-[11px]">
                                        <thead className="bg-slate-800 text-white print-on-dark">
                                            <tr className="text-left text-[10px] uppercase tracking-wider">
                                                <th className="py-2.5 px-3">Item</th>
                                                <th className="py-2.5 px-3 text-center">Qty</th>
                                                <th className="py-2.5 px-3 text-right">Price</th>
                                                <th className="py-2.5 px-3 text-right">Total</th>
                                            </tr>
                                        </thead>
                                        <tbody className="divide-y divide-slate-200">
                                            {items.map((item, index) => (
                                                <tr key={(item.productId || 'item') + index} className={index % 2 === 1 ? 'bg-slate-50/70' : ''}>
                                                    <td className="py-2.5 px-3 font-medium text-slate-900">{renderItemNameCell(item)}</td>
                                                    <td className="py-2.5 px-3 text-center whitespace-nowrap tabular-nums text-slate-700">{item.quantity}</td>
                                                    <td className="py-2.5 px-3 text-right whitespace-nowrap tabular-nums text-slate-700">{renderUnitPriceCell(item)}</td>
                                                    <td className="py-2.5 px-3 text-right whitespace-nowrap font-bold tabular-nums text-slate-900">{fmtMoney(item.quantity * item.price)}</td>
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                </div>

                                {renderTotalsBreakdown('bold')}
                                {renderPostTotalsSections(true)}

                                <div className="mt-8 text-center text-[9px] text-slate-500 border-t border-slate-200 pt-2.5">
                                    <p>Thank you for your business!</p>
                                    <p>Generated by Zeneva POS</p>
                                </div>
                            </div>
                        </Card>
                    </div>
                );
            }

            // Template 1: Classic (Default — exact original Zeneva invoice layout untouched)
            return (
                <div ref={ref}>
                    <Card className="w-full max-w-2xl mx-auto relative overflow-hidden print:overflow-visible print-receipt print-invoice p-6">
                        <div className="flex justify-between items-start gap-6 mb-8">
                            <div className="min-w-0 flex-1">
                                <h1 className="text-xl font-bold text-primary">{businessName}</h1>
                                <p className="text-muted-foreground whitespace-pre-wrap text-[11px]">{businessAddress}</p>
                                {business?.settings?.phone && <p className="text-[10px]">Tel: {business.settings.phone}</p>}
                            </div>
                            <div className="text-right shrink-0">
                                <h2 className="text-lg font-bold uppercase text-primary">Invoice</h2>
                                <p className="font-medium text-sm">#{docNumber}</p>
                                <p className="text-[10px] text-muted-foreground">
                                    {receipt.createdAt ? format(safeToDate(receipt.createdAt), 'PPP') : 'N/A'}
                                </p>
                            </div>
                        </div>

                        <Separator className="my-6" />

                        <div className="grid grid-cols-2 gap-8 mb-8">
                            <div>
                                <h3 className="text-[9px] font-bold uppercase text-muted-foreground mb-1">Billed To:</h3>
                                {renderCustomerNameNode("font-semibold text-sm")}
                                <p className="text-[11px] text-muted-foreground">{receipt.customer?.email || ''}</p>
                            </div>
                            <div className="text-right">
                                <h3 className="text-[9px] font-bold uppercase text-muted-foreground mb-1">Payment Status:</h3>
                                <p className="font-semibold capitalize text-sm">{statusLabel}</p>
                                <p className="text-[11px] text-muted-foreground">Via {formattedPaymentMethod}</p>
                                {receipt.priceTier === 'wholesale' && (
                                    <span className="inline-block mt-1 text-[9px] font-semibold uppercase tracking-wider px-1.5 py-0.5 rounded bg-orange-50 text-orange-700 border border-orange-200">
                                        Wholesale Rate
                                    </span>
                                )}
                            </div>
                        </div>

                        <table className="w-full mb-8 text-[11px]">
                            <thead className="border-b">
                                <tr className="text-left">
                                    <th className="py-2">Item</th>
                                    <th className="py-2 text-center">Qty</th>
                                    <th className="py-2 text-right">Price</th>
                                    <th className="py-2 text-right">Total</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y">
                                {items.map((item, index) => (
                                    <tr key={(item.productId || 'item') + index}>
                                        <td className="py-3 font-medium">
                                            {renderItemNameCell(item)}
                                        </td>
                                        <td className="py-3 text-center whitespace-nowrap">{item.quantity}</td>
                                        <td className="py-3 text-right whitespace-nowrap">
                                            {renderUnitPriceCell(item)}
                                        </td>
                                        <td className="py-3 text-right whitespace-nowrap">{fmtMoney(item.quantity * item.price)}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>

                        <div className="flex justify-end mb-8 print-keep-together">
                            <div className="w-64 space-y-2">
                                <div className="flex justify-between text-[11px]">
                                    <span>Subtotal</span>
                                    <span className="tabular-nums">{fmtMoney(receipt.subtotal)}</span>
                                </div>
                                <div className="flex justify-between text-[11px]">
                                    <span>Tax</span>
                                    <span className="tabular-nums">{fmtMoney(receipt.tax)}</span>
                                </div>
                                {receipt.discount > 0 && (
                                    <div className="flex justify-between text-[11px] text-destructive font-medium">
                                        <span>Discount</span>
                                        <span className="tabular-nums">-{fmtMoney(receipt.discount)}</span>
                                    </div>
                                )}
                                <Separator />
                                <div className="flex justify-between text-sm font-bold">
                                    <span>Total</span>
                                    <span className="tabular-nums">{fmtMoney(receipt.total)}</span>
                                </div>
                                {showPartialBreakdown && (
                                    <>
                                        <div className="flex justify-between text-xs font-semibold text-emerald-700">
                                            <span>Amount Paid</span>
                                            <span className="tabular-nums">{fmtMoney(amountPaid)}</span>
                                        </div>
                                        <div className="flex justify-between text-sm font-bold text-destructive border-t border-dashed pt-1">
                                            <span>{resolvedPreviousBalance > 0 ? 'Balance on This Invoice' : 'Balance Due'}</span>
                                            <span className="tabular-nums">{fmtMoney(balanceDue)}</span>
                                        </div>
                                    </>
                                )}
                                {resolvedPreviousBalance > 0 && (
                                    <div className="mt-2 pt-2 border-t border-dashed border-orange-300 space-y-1.5">
                                        {!showPartialBreakdown && (
                                            <div className="flex justify-between text-[11px] font-medium text-emerald-700">
                                                <span>Paid on This Invoice</span>
                                                <span className="tabular-nums">{fmtMoney(amountPaid)}</span>
                                            </div>
                                        )}
                                        <div className="flex justify-between text-xs font-medium text-muted-foreground">
                                            <span>Previous Unpaid Balance (B/F)</span>
                                            <span className="tabular-nums text-foreground font-semibold">{fmtMoney(resolvedPreviousBalance)}</span>
                                        </div>
                                        <div className="flex justify-between text-sm font-bold text-destructive border-t pt-1.5">
                                            <span>Total Balance Owed</span>
                                            <span className="tabular-nums">{fmtMoney(totalAccountBalance)}</span>
                                        </div>
                                    </div>
                                )}
                                {receiptRefundedAmount(receipt) > 0 && (
                                    <>
                                        <div className="flex justify-between text-xs font-semibold text-amber-600">
                                            <span>Refunded</span>
                                            <span className="tabular-nums">-{fmtMoney(receiptRefundedAmount(receipt))}</span>
                                        </div>
                                        <div className="flex justify-between text-sm font-bold border-t pt-1">
                                            <span>Net Paid</span>
                                            <span className="tabular-nums">{fmtMoney(receiptNetTotal(receipt))}</span>
                                        </div>
                                    </>
                                )}
                            </div>
                        </div>

                        {renderPostTotalsSections()}

                        <div className="mt-8 text-center text-[9px] text-muted-foreground border-t pt-2">
                            <p>Thank you for your business!</p>
                            <p>Generated by Zeneva POS</p>
                        </div>
                    </Card>
                </div>
            );
        }

        // Default Thermal View (58mm & 80mm Thermal Printers) — used for Cash/Card/Transfer
        // receipts AND compact thermal debtor invoices when compactThermalInvoices is enabled.
        return (
            <div ref={ref} className="w-full bg-white sm:py-4 print:py-0">
                <Card className="w-full max-w-[300px] mx-auto relative overflow-hidden print:overflow-visible print-receipt shadow-none border-dashed border-2 border-gray-200 bg-white text-black print:border-none print:shadow-none">
                    <Watermark businessName={businessName} />
                    <CardHeader className="text-center pb-2 pt-4 px-4 print:px-1 print:pt-1 print-keep-together">
                        {useCompactThermalInvoice && (
                            <div className="mx-auto mb-1 inline-block border border-black px-2 py-0.5 text-[9px] font-black uppercase tracking-widest text-black">
                                INVOICE
                            </div>
                        )}
                        <CardTitle className="text-sm font-bold uppercase tracking-wider break-words">{businessName}</CardTitle>
                        {businessAddress && <CardDescription className="text-[9px] break-words">{businessAddress}</CardDescription>}
                        {businessPhone && useCompactThermalInvoice && (
                            <p className="text-[9px] text-gray-600">Tel: {businessPhone}</p>
                        )}
                        {useCompactThermalInvoice && (
                            <div className="mt-1 inline-block mx-auto rounded border border-gray-700 px-2 py-0.5 text-[8px] font-bold uppercase tracking-wider text-black">
                                {statusLabel}
                            </div>
                        )}
                        {receiptRefundStatus(receipt) !== 'none' && (
                            <div className="mt-1.5 inline-block mx-auto rounded border border-amber-600/60 bg-amber-50 print-thermal-clean-bg px-2 py-0.5 text-[9px] font-bold uppercase tracking-wider text-amber-700">
                                {receiptRefundStatus(receipt) === 'refunded' ? 'REFUNDED' : 'PARTIALLY REFUNDED'}
                            </div>
                        )}
                    </CardHeader>
                    <CardContent className="text-[10px] px-4 pb-4 print:px-1 print:pb-2">
                        <div className="print-keep-together">
                            <div className="flex justify-between gap-2 mb-1">
                                <span className="text-gray-500 shrink-0">{useCompactThermalInvoice ? 'Invoice #:' : 'Receipt ID:'}</span>
                                <span className="font-mono text-right break-all">{docNumber}</span>
                            </div>
                            <div className="flex justify-between gap-2 mb-1">
                                <span className="text-gray-500 shrink-0">Date:</span>
                                <span className="font-mono text-right tabular-nums">{receipt.createdAt ? format(safeToDate(receipt.createdAt), 'dd/MM/yyyy HH:mm') : 'N/A'}</span>
                            </div>
                            {receipt.cashierName && (
                                <div className="flex justify-between gap-2 mb-1">
                                    <span className="text-gray-500 shrink-0">Cashier:</span>
                                    <span className="font-medium text-gray-800 text-right break-words min-w-0">{receipt.cashierName}</span>
                                </div>
                            )}
                            {receipt.priceTier === 'wholesale' && (
                                <div className="flex justify-between gap-2 mb-3">
                                    <span className="text-gray-500 shrink-0">Price Tier:</span>
                                    <span className="font-semibold uppercase text-orange-600">Wholesale</span>
                                </div>
                            )}
                        </div>

                        {receipt.customer && (
                            <div className="print-keep-together">
                                <Separator className="my-2 border-dashed border-gray-300" />
                                <div className="mb-2">
                                    <h3 className="font-semibold text-gray-500 uppercase text-[9px]">Billed To:</h3>
                                    {custId ? (
                                        <Link
                                            href={`/customers/details?id=${encodeURIComponent(custId)}`}
                                            className="font-medium text-[11px] hover:underline hover:text-primary transition-colors inline-flex items-center gap-1 group/cust print:text-inherit print:no-underline print:pointer-events-none break-words"
                                            title="View Customer Profile & Debt Ledger"
                                        >
                                            <span>{receipt.customer.name}</span>
                                            <ExternalLink className="h-2.5 w-2.5 opacity-0 group-hover/cust:opacity-60 transition-opacity no-print shrink-0" />
                                        </Link>
                                    ) : (
                                        <p className="font-medium text-[11px] break-words">{receipt.customer.name}</p>
                                    )}
                                    <p className="text-gray-500 text-[9px] break-all">{receipt.customer.email}</p>
                                </div>
                            </div>
                        )}

                        <Separator className="my-3 border-dashed border-gray-300" />

                        <div className="space-y-2">
                            {items.map((item, index) => (
                                <div key={(item.productId || 'item') + index} className="flex justify-between items-start gap-2 mb-1 text-[10px] print-keep-together">
                                    <div className="flex-1 min-w-0 pr-1">
                                        <p className="font-medium leading-tight break-words">
                                            {item.productId && item.productId !== 'custom' ? (
                                                <Link
                                                    href={`/inventory/details?id=${encodeURIComponent(item.productId)}`}
                                                    className="hover:underline hover:text-primary transition-colors group/item inline-flex items-center gap-1 print:text-inherit print:no-underline print:pointer-events-none break-words"
                                                    title="View Product Details & Stock"
                                                >
                                                    <span className="break-words">{item.name}</span>
                                                    <ExternalLink className="h-2 w-2 opacity-0 group-hover/item:opacity-60 transition-opacity no-print shrink-0" />
                                                </Link>
                                            ) : (
                                                <span className="break-words">{item.name}</span>
                                            )}
                                            {showAdminDetails && item.priceOverridden && (
                                                <span className="ml-1 text-[8px] text-orange-500 font-normal no-print">
                                                    (Overridden)
                                                </span>
                                            )}
                                        </p>
                                        {showAdminDetails && item.priceOverridden && item.priceOverrideNote && (
                                            <p className="text-gray-500 text-[8px] italic mt-0.5 no-print leading-tight">
                                                Note: {item.priceOverrideNote}
                                            </p>
                                        )}
                                        <p className="text-gray-500 text-[9px] mt-0.5 tabular-nums">
                                            {item.quantity} x {showAdminDetails && item.priceOverridden && item.listPrice && item.listPrice !== item.price ? (
                                                <span className="line-through mr-1 no-print">{fmtMoney(item.listPrice)}</span>
                                            ) : null}
                                            {fmtMoney(item.price)}
                                        </p>
                                    </div>
                                    <p className="font-medium pt-0.5 shrink-0 whitespace-nowrap tabular-nums text-right">{fmtMoney(item.quantity * item.price)}</p>
                                </div>
                            ))}
                        </div>

                        <Separator className="my-3 border-dashed border-gray-300" />

                        <div className="print-keep-together">
                            <div className="space-y-1.5 text-[10px] font-medium text-gray-600">
                                <div className="flex justify-between gap-2">
                                    <span>Subtotal</span>
                                    <span className="shrink-0 whitespace-nowrap tabular-nums">{fmtMoney(receipt.subtotal)}</span>
                                </div>
                                <div className="flex justify-between gap-2">
                                    <span>Tax</span>
                                    <span className="shrink-0 whitespace-nowrap tabular-nums">{fmtMoney(receipt.tax)}</span>
                                </div>
                                {receipt.discount > 0 && (
                                    <div className="flex justify-between gap-2">
                                        <span>Discount</span>
                                        <span className="text-red-500 font-bold shrink-0 whitespace-nowrap tabular-nums">-{fmtMoney(receipt.discount)}</span>
                                    </div>
                                )}
                            </div>

                            <Separator className="my-3 border-dashed border-gray-300" />

                            <div className="flex justify-between gap-2 font-bold text-sm pt-1">
                                <span>Total</span>
                                <span className="shrink-0 whitespace-nowrap tabular-nums">{fmtMoney(receipt.total)}</span>
                            </div>
                        </div>

                        {receiptRefundedAmount(receipt) > 0 && (
                            <div className="space-y-1 mt-2 pt-2 border-t border-dashed border-amber-400 text-[10px] print-keep-together">
                                <div className="flex justify-between gap-2 font-semibold text-amber-700">
                                    <span>Refunded</span>
                                    <span className="shrink-0 whitespace-nowrap tabular-nums">-{fmtMoney(receiptRefundedAmount(receipt))}</span>
                                </div>
                                <div className="flex justify-between gap-2 font-bold text-xs text-black">
                                    <span>Net Paid</span>
                                    <span className="shrink-0 whitespace-nowrap tabular-nums">{fmtMoney(receiptNetTotal(receipt))}</span>
                                </div>
                                {Array.isArray(receipt.refunds) && receipt.refunds.length > 0 && (
                                    <div className="pt-1 space-y-0.5 text-[9px] text-gray-600">
                                        {receipt.refunds.map((refEntry) => (
                                            <div key={refEntry.id} className="flex justify-between gap-2">
                                                <span className="truncate">{refEntry.method}: {refEntry.reason}</span>
                                                <span className="shrink-0 whitespace-nowrap tabular-nums">-{fmtMoney(Number(refEntry.amount || 0))}</span>
                                            </div>
                                        ))}
                                    </div>
                                )}
                            </div>
                        )}

                        {activeSplits.length > 0 && (
                            <div className="space-y-1 mt-3 pt-3 border-t border-dashed border-gray-300 text-[10px] font-medium text-gray-600 print-keep-together">
                                {activeSplits.map((split, idx) => (
                                    <div key={`${split.method}-${idx}`} className="flex justify-between gap-2">
                                        <span>{split.method}</span>
                                        <span className="shrink-0 whitespace-nowrap tabular-nums">{fmtMoney(Number(split.amount))}</span>
                                    </div>
                                ))}
                            </div>
                        )}

                        {receipt.paymentMethod === 'Cash' && !isReceiptPartiallyPaid(receipt) && amountReceived !== undefined && amountReceived > 0 && (
                            <div className="space-y-1 mt-3 pt-3 border-t border-dashed border-gray-300 text-[10px] font-medium text-gray-600 print-keep-together">
                                <div className="flex justify-between gap-2">
                                    <span>Cash Received</span>
                                    <span className="shrink-0 whitespace-nowrap tabular-nums">{fmtMoney(amountReceived)}</span>
                                </div>
                                <div className="flex justify-between gap-2 font-bold">
                                    <span>Change</span>
                                    <span className="shrink-0 whitespace-nowrap tabular-nums">{fmtMoney(Math.max(0, amountReceived - receipt.total))}</span>
                                </div>
                            </div>
                        )}

                        {showPartialBreakdown && (
                            <div className="space-y-1 mt-3 pt-2.5 border-t border-dashed border-gray-300 text-[10px] print-keep-together">
                                <div className="flex justify-between gap-2 font-semibold text-emerald-700">
                                    <span>Amount Paid</span>
                                    <span className="shrink-0 whitespace-nowrap tabular-nums">{fmtMoney(amountPaid)}</span>
                                </div>
                                <div className={cn("flex justify-between gap-2 font-bold", balanceDue > 0 ? "text-orange-600" : "text-emerald-700")}>
                                    <span>Balance Due</span>
                                    <span className="shrink-0 whitespace-nowrap tabular-nums">{fmtMoney(balanceDue)}</span>
                                </div>
                            </div>
                        )}

                        {resolvedPreviousBalance > 0 && (
                            <div className="space-y-1 mt-3 pt-2.5 border-t border-dashed border-gray-400 text-[10px] print-keep-together">
                                <div className="flex justify-between gap-2 text-gray-700">
                                    <span>Previous Balance (B/F)</span>
                                    <span className="shrink-0 whitespace-nowrap tabular-nums font-medium">{fmtMoney(resolvedPreviousBalance)}</span>
                                </div>
                                <div className="flex justify-between gap-2 font-bold text-xs text-destructive pt-0.5">
                                    <span>Total Account Balance</span>
                                    <span className="shrink-0 whitespace-nowrap tabular-nums">{fmtMoney(totalAccountBalance)}</span>
                                </div>
                            </div>
                        )}

                        {useCompactThermalInvoice && (business?.settings?.paymentBankName || business?.settings?.paymentInstructions) && (
                            <div className="mt-3 pt-2.5 border-t border-dashed border-gray-300 text-[9px] text-gray-600 space-y-0.5 print-keep-together">
                                <p className="font-bold text-gray-800 uppercase tracking-wide">Payment Details</p>
                                {business.settings.paymentBankName && (
                                    <p className="break-words">
                                        {[business.settings.paymentBankName, business.settings.paymentAccountName, business.settings.paymentBankAccountId]
                                            .filter(Boolean)
                                            .join(' · ')}
                                    </p>
                                )}
                                {business.settings.paymentInstructions && (
                                    <p className="italic break-words">{business.settings.paymentInstructions}</p>
                                )}
                            </div>
                        )}

                    </CardContent>
                    <div className="bg-gray-50/50 print-thermal-clean-bg p-4 pt-2 print:px-1 print:pb-2 text-center text-[9px] border-t border-dashed border-gray-200 print-keep-together">
                        <p className="font-medium text-gray-600 mb-1">Thank you for your business!</p>
                        <p className="text-gray-500">Method: <span className="font-semibold uppercase">{formattedPaymentMethod}</span></p>
                        <p className="text-[8px] text-gray-400 mt-1.5">Generated by Zeneva POS</p>
                    </div>
                </Card>
            </div>
        );
    }
));
ReceiptDetails.displayName = "ReceiptDetails";

export default ReceiptDetails;
