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
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import {
  Boxes,
  Calendar,
  CheckCircle2,
  Clock,
  CreditCard,
  Download,
  Pencil,
  Printer,
  ReceiptText,
  Sparkles,
  User,
} from 'lucide-react';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { safeToDate } from '@/lib/utils';
import { computePurchaseTotals } from '@/lib/purchase-restock';
import type { PurchaseOrderItem, Supplier, SupplierPurchase } from '@/app/(app)/expenses/page';

interface PurchaseDetailsDialogProps {
  purchase: SupplierPurchase | null;
  supplier?: Supplier | null;
  businessName?: string;
  businessAddress?: string;
  currencySymbol: string;
  isReadOnlyStore: boolean;
  onClose: () => void;
  onEdit: (purchase: SupplierPurchase) => void;
  onReceive: (purchase: SupplierPurchase) => void;
  onRecordPayment: (purchase: SupplierPurchase) => void;
}

const formatMoney = (symbol: string, val?: number) =>
  `${symbol}${(Number(val) || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/**
 * Standard jsPDF Type1 Helvetica does not contain Unicode glyphs like `₦` (U+20A6),
 * `₵`, `₹`, or `₱` and renders them as garbled WinAnsi symbols. Map non-Latin1 currency
 * symbols to crisp ASCII ISO prefixes for PDF exports while keeping `₦` everywhere in UI/HTML print.
 */
export function pdfCurrencyPrefix(symbol: string): string {
  switch ((symbol || '').trim()) {
    case '₦': return 'NGN ';
    case '₵': return 'GHS ';
    case '₹': return 'INR ';
    case '₱': return 'PHP ';
    case '€': return 'EUR ';
    case '£': return 'GBP ';
    case '¥': return 'JPY ';
    case 'R': return 'ZAR ';
    default: return /[^\x20-\x7E]/.test(symbol || '') ? '' : (symbol || '$');
  }
}

const formatPdfMoney = (symbol: string, val?: number) =>
  `${pdfCurrencyPrefix(symbol)}${(Number(val) || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

function escapeHtml(raw?: string | number | null): string {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const formatPaymentMethodLabel = (method?: string) => {
  switch (method) {
    case 'cash': return 'Cash';
    case 'bank_transfer': return 'Bank Transfer';
    case 'card': return 'Card / POS';
    case 'mobile_money': return 'Mobile Money';
    case 'credit': return 'Supplier Credit';
    default: return method || 'Bank Transfer';
  }
};

export function PurchaseDetailsDialog({
  purchase,
  supplier,
  businessName,
  businessAddress,
  currencySymbol,
  isReadOnlyStore,
  onClose,
  onEdit,
  onReceive,
  onRecordPayment,
}: PurchaseDetailsDialogProps) {
  if (!purchase) return null;

  const orderDateObj = safeToDate(purchase.orderDate);
  const formattedDate = orderDateObj
    ? orderDateObj.toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' })
    : 'N/A';

  const totals = computePurchaseTotals({
    items: purchase.items || [],
    discount: purchase.discount,
    tax: purchase.tax,
    shippingCost: purchase.shippingCost,
  });
  const displayGrandTotal = purchase.totalAmount ?? totals.grandTotal;
  const hasWholesaleUpdates = (purchase.items || []).some((i) => (Number(i.wholesalePrice) || 0) > 0);
  const hasAdjustments = totals.discount > 0 || totals.tax > 0 || totals.shippingCost > 0;

  const handleDownloadPdf = () => {
    const docPdf = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });
    const title = `Purchase Details (Ref: ${purchase.poNumber}${purchase.referenceNo ? ` / ${purchase.referenceNo}` : ''})`;

    docPdf.setFontSize(15);
    docPdf.setFont('helvetica', 'bold');
    docPdf.text(title, 40, 42);

    docPdf.setFontSize(9.5);
    docPdf.setFont('helvetica', 'normal');
    docPdf.text(`Business: ${businessName || 'Store'}${businessAddress ? ` — ${businessAddress}` : ''}`, 40, 62);
    docPdf.text(`Supplier: ${purchase.supplierName}${supplier?.phone ? ` (${supplier.phone})` : ''}`, 40, 76);
    docPdf.text(
      `Date: ${formattedDate}   |   Purchase Status: ${purchase.status.toUpperCase()}   |   Payment Status: ${purchase.paymentStatus.toUpperCase()}   |   Recorded By: ${purchase.createdByName || 'Staff'}`,
      40,
      90,
    );

    const rows = (purchase.items || []).map((item: PurchaseOrderItem, idx: number) => {
      const unitText = item.unitName ? `${item.quantityOrdered} ${item.unitName}` : String(item.quantityOrdered);
      const sellText = item.sellingPrice && item.sellingPrice > 0
        ? formatPdfMoney(currencySymbol, item.sellingPrice)
        : '-';
      const expText = item.expiryDate
        ? `${item.expiryDate}${item.batchNumber ? ` (${item.batchNumber})` : ''}`
        : (item.batchNumber || '-');
      return [
        String(idx + 1),
        `${item.productName}${item.sku ? `\nSKU: ${item.sku}` : ''}`,
        unitText,
        formatPdfMoney(currencySymbol, item.unitCost),
        sellText,
        expText,
        formatPdfMoney(currencySymbol, item.totalCost),
      ];
    });

    autoTable(docPdf, {
      startY: 106,
      head: [['#', 'Product Name', 'Purchase Qty', 'Unit Cost', 'Selling Price', 'Expiry / Batch', 'Subtotal']],
      body: rows,
      theme: 'grid',
      headStyles: { fillColor: [244, 113, 37], textColor: 255, fontSize: 9 },
      styles: { fontSize: 8.5, cellPadding: 5 },
      columnStyles: {
        0: { halign: 'center', cellWidth: 28 },
        2: { halign: 'center' },
        3: { halign: 'right' },
        4: { halign: 'right' },
        5: { halign: 'center' },
        6: { halign: 'right', fontStyle: 'bold' },
      },
    });

    const finalY = (docPdf as any).lastAutoTable?.finalY || 260;
    const rightX = docPdf.internal.pageSize.getWidth() - 40;
    let y = finalY + 24;

    docPdf.setFontSize(10);
    docPdf.setFont('helvetica', 'normal');
    if (hasAdjustments) {
      docPdf.text(`Net Subtotal: ${formatPdfMoney(currencySymbol, totals.subtotal)}`, rightX, y, { align: 'right' });
      y += 15;
      if (totals.discount > 0) {
        docPdf.text(`Discount (-): ${formatPdfMoney(currencySymbol, totals.discount)}`, rightX, y, { align: 'right' });
        y += 15;
      }
      if (totals.tax > 0) {
        docPdf.text(`Purchase Tax (+): ${formatPdfMoney(currencySymbol, totals.tax)}`, rightX, y, { align: 'right' });
        y += 15;
      }
      if (totals.shippingCost > 0) {
        docPdf.text(`Shipping / Waybill (+): ${formatPdfMoney(currencySymbol, totals.shippingCost)}`, rightX, y, { align: 'right' });
        y += 15;
      }
    }
    docPdf.setFont('helvetica', 'bold');
    docPdf.setFontSize(11.5);
    docPdf.text(`Purchase Grand Total: ${formatPdfMoney(currencySymbol, displayGrandTotal)}`, rightX, y, { align: 'right' });
    y += 16;
    docPdf.setFont('helvetica', 'normal');
    docPdf.setFontSize(9.5);
    docPdf.text(`Amount Paid: ${formatPdfMoney(currencySymbol, purchase.amountPaid)}   |   Balance Due: ${formatPdfMoney(currencySymbol, purchase.balanceDue)}`, rightX, y, { align: 'right' });

    if (purchase.notes) {
      docPdf.text(`Notes: ${purchase.notes}`, 40, finalY + 24, { maxWidth: 420 });
    }

    docPdf.save(`Purchase_${purchase.poNumber}_${formattedDate.replace(/\s+/g, '-')}.pdf`);
  };

  /**
   * Renders a full, unclipped multi-page A4 Supplier Purchase Invoice into an isolated
   * hidden iframe and prints it (works cleanly on both Web and Tauri Desktop WebView2).
   */
  const handlePrintInvoice = () => {
    if (typeof document === 'undefined') return;
    const itemRowsHtml = (purchase.items || [])
      .map((item, idx) => {
        const qtyCell = `${escapeHtml(item.quantityOrdered)}${item.unitName ? ` ${escapeHtml(item.unitName)}` : ''}`;
        const sellCell = item.sellingPrice && item.sellingPrice > 0
          ? `${escapeHtml(formatMoney(currencySymbol, item.sellingPrice))}${item.wholesalePrice && item.wholesalePrice > 0 ? `<br><small style="color:#4f46e5">W/S: ${escapeHtml(formatMoney(currencySymbol, item.wholesalePrice))}</small>` : ''}`
          : '—';
        const expCell = item.expiryDate
          ? `${escapeHtml(item.expiryDate)}${item.batchNumber ? `<br><small>Lot: ${escapeHtml(item.batchNumber)}</small>` : ''}`
          : (item.batchNumber ? `Lot: ${escapeHtml(item.batchNumber)}` : '—');
        return `<tr>
          <td style="text-align:center">${idx + 1}</td>
          <td><strong>${escapeHtml(item.productName)}</strong>${item.sku ? `<br><small style="color:#64748b">SKU: ${escapeHtml(item.sku)}</small>` : ''}</td>
          <td style="text-align:center">${qtyCell}</td>
          <td style="text-align:right;font-family:monospace">${escapeHtml(formatMoney(currencySymbol, item.unitCost))}</td>
          <td style="text-align:right;font-family:monospace">${sellCell}</td>
          <td style="text-align:center;font-family:monospace">${expCell}</td>
          <td style="text-align:right;font-family:monospace;font-weight:700">${escapeHtml(formatMoney(currencySymbol, item.totalCost))}</td>
        </tr>`;
      })
      .join('');

    const html = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Purchase ${escapeHtml(purchase.poNumber)}</title>
  <style>
    @page { size: A4; margin: 14mm; }
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color: #0f172a; font-size: 12px; margin: 0; }
    .header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #f47125; padding-bottom: 10px; margin-bottom: 14px; }
    .title { font-size: 18px; font-weight: 800; margin: 0 0 4px; }
    .meta { color: #475569; font-size: 11px; }
    .parties { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 10px 14px; margin-bottom: 14px; }
    .label { font-size: 9px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.06em; color: #64748b; margin-bottom: 4px; }
    table { width: 100%; border-collapse: collapse; margin-bottom: 14px; }
    th { background: #fff7ed; color: #9a3412; font-size: 10px; text-transform: uppercase; letter-spacing: 0.04em; border: 1px solid #fed7aa; padding: 6px 8px; }
    td { border: 1px solid #e2e8f0; padding: 6px 8px; vertical-align: top; }
    .totals { width: 320px; margin-left: auto; border: 1px solid #e2e8f0; border-radius: 8px; padding: 10px 14px; background: #f8fafc; }
    .totals-row { display: flex; justify-content: space-between; padding: 3px 0; }
    .totals-grand { border-top: 1px solid #cbd5e1; margin-top: 6px; padding-top: 6px; font-size: 14px; font-weight: 800; }
    .notes { margin-top: 10px; font-size: 11px; color: #334155; }
  </style>
</head>
<body>
  <div class="header">
    <div>
      <h1 class="title">Purchase Details #${escapeHtml(purchase.poNumber)}</h1>
      <div class="meta">Date: ${escapeHtml(formattedDate)}${purchase.referenceNo ? ` · Supplier Ref: ${escapeHtml(purchase.referenceNo)}` : ''} · Recorded by ${escapeHtml(purchase.createdByName || 'Staff')}</div>
    </div>
    <div style="text-align:right">
      <div style="font-weight:700;text-transform:uppercase">${escapeHtml(purchase.status)} · ${escapeHtml(purchase.paymentStatus)}</div>
      <div class="meta">${escapeHtml(formatPaymentMethodLabel(purchase.paymentMethod))}</div>
    </div>
  </div>
  <div class="parties">
    <div>
      <div class="label">Supplier / Vendor</div>
      <strong>${escapeHtml(purchase.supplierName)}</strong>
      ${supplier?.phone ? `<div>Phone: ${escapeHtml(supplier.phone)}</div>` : ''}
      ${supplier?.address ? `<div>${escapeHtml(supplier.address)}</div>` : ''}
    </div>
    <div style="text-align:right">
      <div class="label">Business / Store</div>
      <strong>${escapeHtml(businessName || 'Store')}</strong>
      ${businessAddress ? `<div>${escapeHtml(businessAddress)}</div>` : ''}
    </div>
  </div>
  <table>
    <thead>
      <tr>
        <th style="width:28px">#</th>
        <th style="text-align:left">Product Name</th>
        <th>Qty</th>
        <th style="text-align:right">Unit Cost</th>
        <th style="text-align:right">Selling Price</th>
        <th>Expiry / Batch</th>
        <th style="text-align:right">Subtotal</th>
      </tr>
    </thead>
    <tbody>${itemRowsHtml}</tbody>
  </table>
  <div class="totals">
    <div class="totals-row"><span>Net Subtotal</span><strong style="font-family:monospace">${escapeHtml(formatMoney(currencySymbol, totals.subtotal))}</strong></div>
    ${totals.discount > 0 ? `<div class="totals-row"><span>Discount (-)</span><span style="font-family:monospace">-${escapeHtml(formatMoney(currencySymbol, totals.discount))}</span></div>` : ''}
    ${totals.tax > 0 ? `<div class="totals-row"><span>Tax (+)</span><span style="font-family:monospace">+${escapeHtml(formatMoney(currencySymbol, totals.tax))}</span></div>` : ''}
    ${totals.shippingCost > 0 ? `<div class="totals-row"><span>Shipping (+)</span><span style="font-family:monospace">+${escapeHtml(formatMoney(currencySymbol, totals.shippingCost))}</span></div>` : ''}
    <div class="totals-row totals-grand"><span>Grand Total</span><span style="font-family:monospace">${escapeHtml(formatMoney(currencySymbol, displayGrandTotal))}</span></div>
    <div class="totals-row" style="color:#047857"><span>Amount Paid</span><strong style="font-family:monospace">${escapeHtml(formatMoney(currencySymbol, purchase.amountPaid))}</strong></div>
    <div class="totals-row" style="color:${(purchase.balanceDue || 0) > 0 ? '#dc2626' : '#047857'}"><span>Balance Due</span><strong style="font-family:monospace">${escapeHtml(formatMoney(currencySymbol, purchase.balanceDue))}</strong></div>
  </div>
  ${purchase.notes ? `<div class="notes"><strong>Notes:</strong> ${escapeHtml(purchase.notes)}</div>` : ''}
</body>
</html>`;

    const iframe = document.createElement('iframe');
    iframe.style.position = 'fixed';
    iframe.style.right = '0';
    iframe.style.bottom = '0';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = '0';
    document.body.appendChild(iframe);
    const win = iframe.contentWindow;
    if (!win) {
      document.body.removeChild(iframe);
      window.print();
      return;
    }
    win.document.open();
    win.document.write(html);
    win.document.close();
    setTimeout(() => {
      try {
        win.focus();
        win.print();
      } finally {
        setTimeout(() => {
          if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
        }, 1000);
      }
    }, 150);
  };

  return (
    <Dialog open={!!purchase} onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="max-w-5xl w-[96vw] max-h-[92vh] flex flex-col p-0 overflow-hidden">
        {/* Header */}
        <DialogHeader className="px-6 pt-5 pb-4 border-b bg-muted/20 shrink-0">
          <div className="flex flex-wrap items-start justify-between gap-3 pe-6">
            <div>
              <DialogTitle className="flex items-center gap-2 text-lg flex-wrap">
                <ReceiptText className="h-5 w-5 text-primary shrink-0" />
                <span>Purchase Details</span>
                <span className="font-mono text-primary">#{purchase.poNumber}</span>
                {purchase.referenceNo && (
                  <Badge variant="outline" className="font-mono text-[11px] bg-background">
                    Bill Ref: {purchase.referenceNo}
                  </Badge>
                )}
              </DialogTitle>
              <DialogDescription className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                <span className="inline-flex items-center gap-1">
                  <Calendar className="h-3.5 w-3.5" />
                  {formattedDate}
                </span>
                <span>•</span>
                <span className="inline-flex items-center gap-1">
                  <User className="h-3.5 w-3.5" />
                  Recorded by <strong className="text-foreground">{purchase.createdByName || 'Staff'}</strong>
                </span>
                {purchase.editedByName && (
                  <>
                    <span>•</span>
                    <span>Last edited by <strong className="text-foreground">{purchase.editedByName}</strong></span>
                  </>
                )}
              </DialogDescription>
            </div>

            <div className="flex items-center gap-1.5 flex-wrap">
              {purchase.status === 'received' ? (
                <Badge variant="outline" className="bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-400/50 text-xs">
                  <CheckCircle2 className="h-3 w-3 mr-1" /> Received & Restocked
                </Badge>
              ) : purchase.status === 'ordered' ? (
                <Badge variant="outline" className="bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-400/50 text-xs">
                  <Clock className="h-3 w-3 mr-1" /> Ordered
                </Badge>
              ) : (
                <Badge variant="outline" className="capitalize text-xs">{purchase.status}</Badge>
              )}

              {purchase.paymentStatus === 'paid' ? (
                <Badge variant="outline" className="bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-400/50 text-xs">
                  Paid
                </Badge>
              ) : purchase.paymentStatus === 'partial' ? (
                <Badge variant="outline" className="bg-blue-500/10 text-blue-700 dark:text-blue-300 border-blue-400/50 text-xs">
                  Partially Paid
                </Badge>
              ) : (
                <Badge variant="outline" className="bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-400/50 text-xs">
                  Unpaid (Debt)
                </Badge>
              )}

              {purchase.deductionSource === 'net_profit' ? (
                <Badge variant="outline" className="bg-purple-500/10 text-purple-700 dark:text-purple-300 border-purple-300/40 text-xs flex items-center gap-1">
                  <Sparkles className="h-3 w-3" /> Net Profit
                </Badge>
              ) : purchase.deductionSource === 'excluded' ? (
                <Badge variant="outline" className="bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-300/40 text-xs">
                  Excluded
                </Badge>
              ) : (
                <Badge variant="outline" className="bg-slate-500/10 text-slate-700 dark:text-slate-300 border-slate-300/40 text-xs">
                  Operational (COGS)
                </Badge>
              )}
            </div>
          </div>
        </DialogHeader>

        {/* Scrollable Invoice Body */}
        <div className="flex-1 overflow-y-auto px-6 py-4 space-y-5">
          {/* Supplier & Business Header Block */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 rounded-xl border bg-muted/20 p-4 text-xs">
            <div className="space-y-1">
              <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Supplier / Vendor</p>
              <p className="text-sm font-bold text-foreground">{purchase.supplierName}</p>
              {supplier?.contactPerson && <p className="text-muted-foreground">Contact: {supplier.contactPerson}</p>}
              {supplier?.phone && <p className="text-muted-foreground font-mono">Phone: {supplier.phone}</p>}
              {supplier?.address && <p className="text-muted-foreground">{supplier.address}</p>}
            </div>
            <div className="space-y-1 sm:text-right">
              <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Business / Receiving Location</p>
              <p className="text-sm font-bold text-foreground">{businessName || 'Store'}</p>
              {businessAddress && <p className="text-muted-foreground">{businessAddress}</p>}
              <p className="text-muted-foreground">
                Payment Method: <strong className="text-foreground">{formatPaymentMethodLabel(purchase.paymentMethod)}</strong>
              </p>
            </div>
          </div>

          {/* Itemized Supplier Bill Table */}
          <div className="rounded-xl border overflow-hidden">
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow className="bg-primary/10 hover:bg-primary/10">
                    <TableHead className="w-10 text-center text-[11px] font-bold uppercase">#</TableHead>
                    <TableHead className="text-[11px] font-bold uppercase">Product Name &amp; SKU</TableHead>
                    <TableHead className="text-center text-[11px] font-bold uppercase">Purchase Qty</TableHead>
                    <TableHead className="text-right text-[11px] font-bold uppercase">Unit Cost</TableHead>
                    <TableHead className="text-right text-[11px] font-bold uppercase">
                      Selling Price{hasWholesaleUpdates ? ' / W/S' : ''}
                    </TableHead>
                    <TableHead className="text-center text-[11px] font-bold uppercase">Expiry / Batch</TableHead>
                    <TableHead className="text-right text-[11px] font-bold uppercase">Subtotal</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {(purchase.items || []).map((item, idx) => {
                    const priceChanged =
                      item.sellingPrice !== undefined &&
                      item.previousSellingPrice !== undefined &&
                      Math.abs(item.sellingPrice - item.previousSellingPrice) > 0.009;
                    const costChanged =
                      item.previousCostPrice !== undefined &&
                      item.previousCostPrice > 0 &&
                      Math.abs(item.unitCost - item.previousCostPrice) > 0.009;
                    const mult = item.unitMultiplier && item.unitMultiplier > 1 ? item.unitMultiplier : 1;

                    return (
                      <TableRow key={idx} className="text-xs">
                        <TableCell className="text-center font-mono text-muted-foreground">{idx + 1}</TableCell>
                        <TableCell>
                          <div className="font-semibold text-foreground">{item.productName}</div>
                          {item.sku && <div className="text-[10px] font-mono text-muted-foreground">SKU: {item.sku}</div>}
                        </TableCell>
                        <TableCell className="text-center font-mono">
                          <span className="font-semibold text-foreground">{item.quantityOrdered}</span>
                          {item.unitName && (
                            <span className="ms-1 text-[10px] font-semibold uppercase px-1.5 py-0.5 rounded bg-muted text-muted-foreground">
                              {item.unitName}
                            </span>
                          )}
                          {mult > 1 && (
                            <div className="text-[10px] text-muted-foreground mt-0.5">
                              = {(item.quantityOrdered * mult).toLocaleString()} base units
                            </div>
                          )}
                        </TableCell>
                        <TableCell className="text-right font-mono">
                          <div className="font-medium text-foreground">{formatMoney(currencySymbol, item.unitCost)}</div>
                          {costChanged && (
                            <div className="text-[10px] text-amber-600 dark:text-amber-400">
                              was {formatMoney(currencySymbol, item.previousCostPrice)}
                            </div>
                          )}
                        </TableCell>
                        <TableCell className="text-right font-mono">
                          {item.sellingPrice && item.sellingPrice > 0 ? (
                            <div>
                              <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                                {formatMoney(currencySymbol, item.sellingPrice)}
                              </span>
                              {priceChanged && (
                                <div className="text-[10px] text-amber-600 dark:text-amber-400">
                                  was {formatMoney(currencySymbol, item.previousSellingPrice)}
                                </div>
                              )}
                              {item.wholesalePrice && item.wholesalePrice > 0 && (
                                <div className="text-[10px] text-indigo-600 dark:text-indigo-400">
                                  W/S: {formatMoney(currencySymbol, item.wholesalePrice)}
                                </div>
                              )}
                            </div>
                          ) : (
                            <span className="text-muted-foreground">—</span>
                          )}
                        </TableCell>
                        <TableCell className="text-center font-mono">
                          {item.expiryDate ? (
                            <div className="inline-flex flex-col items-center">
                              <span className="px-1.5 py-0.5 rounded bg-orange-500/10 text-orange-700 dark:text-orange-300 border border-orange-500/20 text-[11px] font-semibold">
                                {item.expiryDate}
                              </span>
                              {item.batchNumber && (
                                <span className="text-[10px] text-muted-foreground mt-0.5">Lot: {item.batchNumber}</span>
                              )}
                            </div>
                          ) : item.batchNumber ? (
                            <span className="text-[11px] text-muted-foreground">Lot: {item.batchNumber}</span>
                          ) : (
                            <span className="text-muted-foreground">—</span>
                          )}
                        </TableCell>
                        <TableCell className="text-right font-bold font-mono text-foreground">
                          {formatMoney(currencySymbol, item.totalCost)}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          </div>

          {/* Bottom Summary + Payment History */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Left: Payment History & Notes */}
            <div className="space-y-3">
              <div className="rounded-xl border p-3.5 space-y-2">
                <p className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">Payment Info</p>
                {purchase.paymentHistory && purchase.paymentHistory.length > 0 ? (
                  <div className="divide-y text-xs">
                    {purchase.paymentHistory.map((p) => (
                      <div key={p.id} className="py-1.5 flex items-center justify-between gap-2">
                        <div>
                          <span className="font-medium text-foreground">{formatPaymentMethodLabel(p.method)}</span>
                          <span className="text-[10px] text-muted-foreground ms-2">
                            {safeToDate(p.date)?.toLocaleDateString()} {p.recordedBy ? `• ${p.recordedBy}` : ''}
                          </span>
                        </div>
                        <span className="font-mono font-bold text-emerald-700 dark:text-emerald-400">
                          {formatMoney(currencySymbol, p.amount)}
                        </span>
                      </div>
                    ))}
                  </div>
                ) : purchase.amountPaid > 0 ? (
                  <div className="flex items-center justify-between text-xs py-1">
                    <span className="text-muted-foreground">
                      {formattedDate} • {formatPaymentMethodLabel(purchase.paymentMethod)}
                    </span>
                    <span className="font-mono font-bold text-emerald-700 dark:text-emerald-400">
                      {formatMoney(currencySymbol, purchase.amountPaid)}
                    </span>
                  </div>
                ) : (
                  <p className="text-xs text-muted-foreground">No payments recorded yet.</p>
                )}
              </div>

              {purchase.notes && (
                <div className="rounded-xl border p-3.5 bg-muted/15 text-xs space-y-1">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Additional Notes</p>
                  <p className="text-foreground whitespace-pre-wrap">{purchase.notes}</p>
                </div>
              )}
            </div>

            {/* Right: Totals Reconciliation Card */}
            <div className="rounded-xl border bg-muted/25 p-4 space-y-2 text-xs">
              <div className="flex justify-between text-muted-foreground">
                <span>Net Subtotal ({purchase.items?.length || 0} items)</span>
                <span className="font-mono font-medium text-foreground">{formatMoney(currencySymbol, totals.subtotal)}</span>
              </div>
              {totals.discount > 0 && (
                <div className="flex justify-between text-emerald-700 dark:text-emerald-400">
                  <span>Discount (-)</span>
                  <span className="font-mono">-{formatMoney(currencySymbol, totals.discount)}</span>
                </div>
              )}
              {totals.tax > 0 && (
                <div className="flex justify-between text-muted-foreground">
                  <span>Purchase Tax (+)</span>
                  <span className="font-mono text-foreground">+{formatMoney(currencySymbol, totals.tax)}</span>
                </div>
              )}
              {totals.shippingCost > 0 && (
                <div className="flex justify-between text-muted-foreground">
                  <span>Shipping / Transport (+)</span>
                  <span className="font-mono text-foreground">+{formatMoney(currencySymbol, totals.shippingCost)}</span>
                </div>
              )}
              <div className="flex justify-between items-baseline border-t pt-2.5 text-sm font-bold text-foreground">
                <span>Purchase Grand Total</span>
                <span className="font-mono text-lg">{formatMoney(currencySymbol, displayGrandTotal)}</span>
              </div>
              <div className="flex justify-between text-emerald-700 dark:text-emerald-400 pt-1">
                <span>Amount Paid</span>
                <span className="font-mono font-bold">{formatMoney(currencySymbol, purchase.amountPaid)}</span>
              </div>
              <div className="flex justify-between items-baseline border-t pt-2">
                <span className="font-semibold text-muted-foreground">Balance Due (Payable)</span>
                <span className={`font-mono font-bold text-sm ${(purchase.balanceDue || 0) > 0 ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-600'}`}>
                  {formatMoney(currencySymbol, purchase.balanceDue)}
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Footer Actions */}
        <DialogFooter className="px-6 py-3.5 border-t bg-muted/15 shrink-0 flex flex-wrap items-center justify-between gap-2 sm:justify-between">
          <div className="flex items-center gap-2 flex-wrap">
            <Button type="button" variant="outline" size="sm" onClick={handleDownloadPdf}>
              <Download className="h-3.5 w-3.5 mr-1.5" />
              Download PDF
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={handlePrintInvoice}>
              <Printer className="h-3.5 w-3.5 mr-1.5" />
              Print
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={isReadOnlyStore}
              onClick={() => {
                onClose();
                onEdit(purchase);
              }}
            >
              <Pencil className="h-3.5 w-3.5 mr-1.5" />
              Edit Purchase
            </Button>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {purchase.status === 'ordered' && (
              <Button
                type="button"
                size="sm"
                disabled={isReadOnlyStore}
                className="bg-emerald-600 hover:bg-emerald-700 text-white"
                onClick={() => {
                  onClose();
                  onReceive(purchase);
                }}
              >
                <Boxes className="h-3.5 w-3.5 mr-1.5" />
                Receive &amp; Restock
              </Button>
            )}
            {(purchase.balanceDue || 0) > 0 && (
              <Button
                type="button"
                size="sm"
                disabled={isReadOnlyStore}
                onClick={() => {
                  onClose();
                  onRecordPayment(purchase);
                }}
              >
                <CreditCard className="h-3.5 w-3.5 mr-1.5" />
                Record Payment
              </Button>
            )}
            <Button type="button" variant="outline" size="sm" onClick={onClose}>
              Close
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
