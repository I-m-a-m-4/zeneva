import * as React from "react";
import type { Receipt } from "@/types";
import { format } from "date-fns";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "../ui/card";
import { Separator } from "../ui/separator";
import type { BusinessInstance } from "@/types";
import { safeToDate } from "@/lib/utils";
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

interface ReceiptDetailsProps {
    receipt: Receipt;
    business?: BusinessInstance | null;
    currencySymbol?: string;
    isInvoice?: boolean;
    /** Optional customer unpaid balance carried forward from older bills (shown on Invoices). */
    previousBalance?: number;
    amountReceived?: number;
    showAdminDetails?: boolean;
}

const Watermark = ({ businessName }: { businessName: string }) => (
    <div className="watermark absolute inset-0 flex items-center justify-center text-gray-200 text-8xl font-bold uppercase select-none -z-10 opacity-30 -rotate-45 pointer-events-none">
        {businessName.split(' ').slice(0, 2).join(' ')}
    </div>
);

const ReceiptDetails = React.memo(React.forwardRef<HTMLDivElement, ReceiptDetailsProps>(
    ({ receipt, business, currencySymbol = '₦', isInvoice = false, previousBalance, amountReceived, showAdminDetails = false }, ref) => {
        const businessName = business?.name || 'Your Business';
        const businessAddress = business?.address || '';
        const custId = receipt.customerId || receipt.customer?.id;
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
            Math.round(((previousBalance !== undefined ? previousBalance : Number(receipt.previousCustomerBalance || 0)) || 0) * 100) / 100,
        );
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

        // If it's an invoice, we use a slightly more structured layout but keep it simple as requested
        if (isInvoice) {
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
                                <p className="font-medium text-sm">#{receipt.receiptNumber || receipt.id.substring(0, 8).toUpperCase()}</p>
                                <p className="text-[10px] text-muted-foreground">
                                    {receipt.createdAt ? format(safeToDate(receipt.createdAt), 'PPP') : 'N/A'}
                                </p>
                            </div>
                        </div>

                        <Separator className="my-6" />

                        <div className="grid grid-cols-2 gap-8 mb-8">
                            <div>
                                <h3 className="text-[9px] font-bold uppercase text-muted-foreground mb-1">Billed To:</h3>
                                {custId ? (
                                    <Link
                                        href={`/customers/details?id=${encodeURIComponent(custId)}`}
                                        className="font-semibold text-sm hover:underline hover:text-primary transition-colors inline-flex items-center gap-1 group/cust print:text-inherit print:no-underline print:pointer-events-none"
                                        title="View Customer Profile & Debt Ledger"
                                    >
                                        <span>{receipt.customer?.name || 'Walk-in Customer'}</span>
                                        <ExternalLink className="h-3 w-3 opacity-0 group-hover/cust:opacity-60 transition-opacity no-print shrink-0" />
                                    </Link>
                                ) : (
                                    <p className="font-semibold text-sm">{receipt.customer?.name || 'Walk-in Customer'}</p>
                                )}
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
                                {receipt.items.map((item, index) => (
                                    <tr key={item.productId + index}>
                                        <td className="py-3 font-medium">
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
                                        </td>
                                        <td className="py-3 text-center whitespace-nowrap">{item.quantity}</td>
                                        <td className="py-3 text-right whitespace-nowrap">
                                            {showAdminDetails && item.priceOverridden && item.listPrice && item.listPrice !== item.price && (
                                                <span className="text-muted-foreground line-through mr-1 text-[9px] no-print">
                                                    {currencySymbol}{item.listPrice.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                                                </span>
                                            )}
                                            {currencySymbol}{item.price.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                                        </td>
                                        <td className="py-3 text-right whitespace-nowrap">{currencySymbol}{(item.quantity * item.price).toLocaleString(undefined, { minimumFractionDigits: 2 })}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>

                        <div className="flex justify-end mb-8 print-keep-together">
                            <div className="w-64 space-y-2">
                                <div className="flex justify-between text-[11px]">
                                    <span>Subtotal</span>
                                    <span className="tabular-nums">{currencySymbol}{receipt.subtotal.toLocaleString(undefined, { minimumFractionDigits: 2 })}</span>
                                </div>
                                <div className="flex justify-between text-[11px]">
                                    <span>Tax</span>
                                    <span className="tabular-nums">{currencySymbol}{receipt.tax.toLocaleString(undefined, { minimumFractionDigits: 2 })}</span>
                                </div>
                                {receipt.discount > 0 && (
                                    <div className="flex justify-between text-[11px] text-destructive font-medium">
                                        <span>Discount</span>
                                        <span className="tabular-nums">-{currencySymbol}{receipt.discount.toLocaleString(undefined, { minimumFractionDigits: 2 })}</span>
                                    </div>
                                )}
                                <Separator />
                                <div className="flex justify-between text-sm font-bold">
                                    <span>Total</span>
                                    <span className="tabular-nums">{currencySymbol}{receipt.total.toLocaleString(undefined, { minimumFractionDigits: 2 })}</span>
                                </div>
                                {showPartialBreakdown && (
                                    <>
                                        <div className="flex justify-between text-xs font-semibold text-emerald-700">
                                            <span>Amount Paid</span>
                                            <span className="tabular-nums">{currencySymbol}{amountPaid.toLocaleString(undefined, { minimumFractionDigits: 2 })}</span>
                                        </div>
                                        <div className="flex justify-between text-sm font-bold text-destructive border-t border-dashed pt-1">
                                            <span>{resolvedPreviousBalance > 0 ? 'Balance on This Invoice' : 'Balance Due'}</span>
                                            <span className="tabular-nums">{currencySymbol}{balanceDue.toLocaleString(undefined, { minimumFractionDigits: 2 })}</span>
                                        </div>
                                    </>
                                )}
                                {resolvedPreviousBalance > 0 && (
                                    <div className="mt-2 pt-2 border-t border-dashed border-orange-300 space-y-1.5">
                                        {!showPartialBreakdown && (
                                            <div className="flex justify-between text-[11px] font-medium text-emerald-700">
                                                <span>Paid on This Invoice</span>
                                                <span className="tabular-nums">{currencySymbol}{amountPaid.toLocaleString(undefined, { minimumFractionDigits: 2 })}</span>
                                            </div>
                                        )}
                                        <div className="flex justify-between text-xs font-medium text-muted-foreground">
                                            <span>Previous Unpaid Balance (B/F)</span>
                                            <span className="tabular-nums text-foreground font-semibold">{currencySymbol}{resolvedPreviousBalance.toLocaleString(undefined, { minimumFractionDigits: 2 })}</span>
                                        </div>
                                        <div className="flex justify-between text-sm font-bold text-destructive border-t pt-1.5">
                                            <span>Total Balance Owed</span>
                                            <span className="tabular-nums">{currencySymbol}{totalAccountBalance.toLocaleString(undefined, { minimumFractionDigits: 2 })}</span>
                                        </div>
                                    </div>
                                )}
                                {receiptRefundedAmount(receipt) > 0 && (
                                    <>
                                        <div className="flex justify-between text-xs font-semibold text-amber-600">
                                            <span>Refunded</span>
                                            <span className="tabular-nums">-{currencySymbol}{receiptRefundedAmount(receipt).toLocaleString(undefined, { minimumFractionDigits: 2 })}</span>
                                        </div>
                                        <div className="flex justify-between text-sm font-bold border-t pt-1">
                                            <span>Net Paid</span>
                                            <span className="tabular-nums">{currencySymbol}{receiptNetTotal(receipt).toLocaleString(undefined, { minimumFractionDigits: 2 })}</span>
                                        </div>
                                    </>
                                )}
                            </div>
                        </div>

                        {paymentHistory.length > 0 && (
                            <div className="mt-6 pt-4 border-t border-dashed border-emerald-300 print-keep-together">
                                <h3 className="text-[11px] font-bold uppercase tracking-wide text-emerald-700 mb-2">
                                    Payment History
                                </h3>
                                <div className="space-y-1.5 text-[10px]">
                                    {paymentHistory.map((payEntry) => (
                                        <div key={payEntry.id} className="flex justify-between gap-2 text-muted-foreground">
                                            <span className="truncate">
                                                {payEntry.createdAt ? format(safeToDate(payEntry.createdAt), 'dd MMM yyyy HH:mm') : ''} · {payEntry.method}{payEntry.note ? ` · ${payEntry.note}` : ''}
                                            </span>
                                            <span className="font-semibold text-emerald-700 shrink-0 tabular-nums">
                                                {currencySymbol}{Number(payEntry.amount || 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                                            </span>
                                        </div>
                                    ))}
                                </div>
                            </div>
                        )}

                        {Array.isArray(receipt.refunds) && receipt.refunds.length > 0 && (
                            <div className="mt-6 pt-4 border-t border-dashed border-amber-300">
                                <h3 className="text-[11px] font-bold uppercase tracking-wide text-amber-700 mb-2">
                                    {receiptRefundStatus(receipt) === 'refunded' ? 'Refunded' : 'Partial Refund History'}
                                </h3>
                                <div className="space-y-1.5 text-[10px]">
                                    {receipt.refunds.map((refEntry) => (
                                        <div key={refEntry.id} className="flex justify-between gap-2 text-muted-foreground">
                                            <span className="truncate">
                                                {refEntry.createdAt ? format(safeToDate(refEntry.createdAt), 'dd MMM yyyy HH:mm') : ''} · {refEntry.method} · {refEntry.reason}
                                            </span>
                                            <span className="font-semibold text-amber-700 shrink-0">
                                                -{currencySymbol}{Number(refEntry.amount || 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                                            </span>
                                        </div>
                                    ))}
                                </div>
                            </div>
                        )}

                        {(business?.settings?.paymentBankName || business?.settings?.paymentInstructions) && (
                            <div className="mt-8 pt-6 border-t border-dashed">
                                <h3 className="text-[11px] font-bold mb-2">Payment Details</h3>
                                <div className="text-[10px] text-muted-foreground">
                                    {business.settings.paymentBankName && (
                                        <p>{business.settings.paymentBankName} | {business.settings.paymentAccountName} | {business.settings.paymentBankAccountId}</p>
                                    )}
                                    {business.settings.paymentInstructions && (
                                        <p className="mt-2 italic">{business.settings.paymentInstructions}</p>
                                    )}
                                </div>
                            </div>
                        )}

                        <div className="mt-8 text-center text-[9px] text-muted-foreground border-t pt-2">
                            <p>Thank you for your business!</p>
                            <p>Generated by Zeneva POS</p>
                        </div>
                    </Card>
                </div>
            );
        }

        // Default Receipt View (Classic) - Optimized for 58mm & 80mm Thermal Printers
        return (
            <div ref={ref} className="w-full bg-white sm:py-4 print:py-0">
                <Card className="w-full max-w-[300px] mx-auto relative overflow-hidden print:overflow-visible print-receipt shadow-none border-dashed border-2 border-gray-200 bg-white text-black print:border-none print:shadow-none">
                    <Watermark businessName={businessName} />
                    <CardHeader className="text-center pb-2 pt-4 px-4 print:px-1 print:pt-1 print-keep-together">
                        <CardTitle className="text-sm font-bold uppercase tracking-wider break-words">{businessName}</CardTitle>
                        {businessAddress && <CardDescription className="text-[9px] break-words">{businessAddress}</CardDescription>}
                        {receiptRefundStatus(receipt) !== 'none' && (
                            <div className="mt-1.5 inline-block mx-auto rounded border border-amber-600/60 bg-amber-50 print-thermal-clean-bg px-2 py-0.5 text-[9px] font-bold uppercase tracking-wider text-amber-700">
                                {receiptRefundStatus(receipt) === 'refunded' ? 'REFUNDED' : 'PARTIALLY REFUNDED'}
                            </div>
                        )}
                    </CardHeader>
                    <CardContent className="text-[10px] px-4 pb-4 print:px-1 print:pb-2">
                        <div className="print-keep-together">
                            <div className="flex justify-between gap-2 mb-1">
                                <span className="text-gray-500 shrink-0">Receipt ID:</span>
                                <span className="font-mono text-right break-all">{receipt.receiptNumber || receipt.id.substring(0, 8).toUpperCase()}</span>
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
                            {receipt.items.map((item, index) => (
                                <div key={item.productId + index} className="flex justify-between items-start gap-2 mb-1 text-[10px] print-keep-together">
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
                                                <span className="line-through mr-1 no-print">{currencySymbol}{item.listPrice.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                                            ) : null}
                                            {currencySymbol}{item.price.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                        </p>
                                    </div>
                                    <p className="font-medium pt-0.5 shrink-0 whitespace-nowrap tabular-nums text-right">{currencySymbol}{(item.quantity * item.price).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</p>
                                </div>
                            ))}
                        </div>

                        <Separator className="my-3 border-dashed border-gray-300" />

                        <div className="print-keep-together">
                            <div className="space-y-1.5 text-[10px] font-medium text-gray-600">
                                <div className="flex justify-between gap-2">
                                    <span>Subtotal</span>
                                    <span className="shrink-0 whitespace-nowrap tabular-nums">{currencySymbol}{receipt.subtotal.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                                </div>
                                <div className="flex justify-between gap-2">
                                    <span>Tax</span>
                                    <span className="shrink-0 whitespace-nowrap tabular-nums">{currencySymbol}{receipt.tax.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                                </div>
                                {receipt.discount > 0 && (
                                    <div className="flex justify-between gap-2">
                                        <span>Discount</span>
                                        <span className="text-red-500 font-bold shrink-0 whitespace-nowrap tabular-nums">-{currencySymbol}{receipt.discount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                                    </div>
                                )}
                            </div>

                            <Separator className="my-3 border-dashed border-gray-300" />

                            <div className="flex justify-between gap-2 font-bold text-sm pt-1">
                                <span>Total</span>
                                <span className="shrink-0 whitespace-nowrap tabular-nums">{currencySymbol}{receipt.total.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                            </div>
                        </div>

                        {receiptRefundedAmount(receipt) > 0 && (
                            <div className="space-y-1 mt-2 pt-2 border-t border-dashed border-amber-400 text-[10px] print-keep-together">
                                <div className="flex justify-between gap-2 font-semibold text-amber-700">
                                    <span>Refunded</span>
                                    <span className="shrink-0 whitespace-nowrap tabular-nums">-{currencySymbol}{receiptRefundedAmount(receipt).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                                </div>
                                <div className="flex justify-between gap-2 font-bold text-xs text-black">
                                    <span>Net Paid</span>
                                    <span className="shrink-0 whitespace-nowrap tabular-nums">{currencySymbol}{receiptNetTotal(receipt).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                                </div>
                                {Array.isArray(receipt.refunds) && receipt.refunds.length > 0 && (
                                    <div className="pt-1 space-y-0.5 text-[9px] text-gray-600">
                                        {receipt.refunds.map((refEntry) => (
                                            <div key={refEntry.id} className="flex justify-between gap-2">
                                                <span className="truncate">{refEntry.method}: {refEntry.reason}</span>
                                                <span className="shrink-0 whitespace-nowrap tabular-nums">-{currencySymbol}{Number(refEntry.amount || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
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
                                        <span className="shrink-0 whitespace-nowrap tabular-nums">{currencySymbol}{Number(split.amount).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                                    </div>
                                ))}
                            </div>
                        )}

                        {receipt.paymentMethod === 'Cash' && !isReceiptPartiallyPaid(receipt) && amountReceived !== undefined && amountReceived > 0 && (
                            <div className="space-y-1 mt-3 pt-3 border-t border-dashed border-gray-300 text-[10px] font-medium text-gray-600 print-keep-together">
                                <div className="flex justify-between gap-2">
                                    <span>Cash Received</span>
                                    <span className="shrink-0 whitespace-nowrap tabular-nums">{currencySymbol}{amountReceived.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                                </div>
                                <div className="flex justify-between gap-2 font-bold">
                                    <span>Change</span>
                                    <span className="shrink-0 whitespace-nowrap tabular-nums">{currencySymbol}{Math.max(0, amountReceived - receipt.total).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                                </div>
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
