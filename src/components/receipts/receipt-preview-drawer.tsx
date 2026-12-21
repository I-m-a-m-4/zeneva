'use client';

import * as React from 'react';
import Link from 'next/link';
import {
  Download,
  ExternalLink,
  Loader2,
  MessageCircle,
  PackageCheck,
  Printer,
  Receipt as ReceiptIcon,
  RotateCcw,
  Share2,
  Trash2,
  Wallet,
} from 'lucide-react';
import { isReceiptFullyRefunded, receiptRefundStatus } from '@/lib/refunds';
import { computeCustomerAccountSummary, hasReceiptBalanceDue, isReceiptPartiallyPaid, receiptBalanceDue } from '@/lib/payments';
import { usePOS } from '@/context/pos-context';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import ReceiptDetails, { type ReceiptDocumentVariant } from '@/components/receipts/receipt-details';
import {
  buildReceiptWhatsAppUrl,
  hasReceiptPriceOverride,
} from '@/components/receipts/receipt-analytics';
import { exportDocumentToPdf } from '@/lib/document-pdf';
import { openExternal } from '@/lib/platform';
import { trackFeature } from '@/lib/product-telemetry';
import { useToast } from '@/hooks/use-toast';
import { useI18n } from '@/context/i18n-context';
import type { BusinessInstance, Customer, Receipt } from '@/types';

interface ReceiptPreviewDrawerProps {
  receipt: Receipt | null;
  onClose: () => void;
  business: BusinessInstance | null;
  currencySymbol: string;
  customersById: Map<string, Customer>;
  cashierName: string;
  canVoid: boolean;
  onRequestVoid: (receipt: Receipt) => void;
  onRequestRefund?: (receipt: Receipt) => void;
  onRequestPayment?: (receipt: Receipt) => void;
  onShare: (receipt: Receipt) => void;
  onPrintLog?: (receipt: Receipt) => void;
}

export function ReceiptPreviewDrawer({
  receipt,
  onClose,
  business,
  currencySymbol,
  customersById,
  cashierName,
  canVoid,
  onRequestVoid,
  onRequestRefund,
  onRequestPayment,
  onShare,
  onPrintLog,
}: ReceiptPreviewDrawerProps) {
  const { toast } = useToast();
  const { t } = useI18n();
  const { receipts: allReceipts } = usePOS();
  const receiptRef = React.useRef<HTMLDivElement>(null);
  const scrollerRef = React.useRef<HTMLDivElement>(null);
  const [isDownloading, setIsDownloading] = React.useState(false);
  const [documentVariant, setDocumentVariant] = React.useState<ReceiptDocumentVariant>('standard');

  const accountSummary = React.useMemo(
    () => computeCustomerAccountSummary({ receipts: allReceipts, currentReceipt: receipt }),
    [allReceipts, receipt],
  );

  React.useEffect(() => {
    setDocumentVariant('standard');
  }, [receipt?.id]);

  const handlePrint = () => {
    if (!receipt) return;
    trackFeature('pos_receipt_reprinted');
    onPrintLog?.(receipt);
    window.print();
  };

  const handleDownloadPdf = async () => {
    if (!receipt || !receiptRef.current || isDownloading) return;
    setIsDownloading(true);
    try {
      await exportDocumentToPdf({
        element: receiptRef.current,
        scroller: scrollerRef.current,
        filename: `${documentVariant === 'packing-slip' ? 'packing-slip' : 'receipt'}-${receipt.receiptNumber || receipt.id.substring(0, 8)}.pdf`,
        mode: 'receipt',
      });
      toast({
        variant: 'success',
        title: t('receipts.pdfReadyTitle'),
        description: t('receipts.pdfReadyDesc'),
      });
    } catch (err) {
      console.error('Receipt PDF export failed:', err);
      toast({
        variant: 'destructive',
        title: t('common.error'),
        description: t('receipts.pdfFailedDesc'),
      });
    } finally {
      setIsDownloading(false);
    }
  };

  const handleWhatsApp = async () => {
    if (!receipt) return;
    const url = buildReceiptWhatsAppUrl({
      receipt,
      businessName: business?.name || 'Zeneva Store',
      currencySymbol,
      customersById,
    });
    await openExternal(url);
  };

  const rNumber = receipt
    ? receipt.receiptNumber || `rec-${(receipt.id || '').substring(0, 8)}`
    : '';

  return (
    <Sheet open={!!receipt} onOpenChange={(open) => { if (!open) onClose(); }}>
      <SheetContent
        side="right"
        className="w-full sm:max-w-lg p-0 flex flex-col overflow-hidden print:static print:max-w-none print:w-full print:overflow-visible"
      >
        {receipt && (
          <>
            <SheetHeader className="no-print px-5 pt-[calc(1.25rem+env(safe-area-inset-top,0px))] pb-3 border-b bg-muted/20 text-start">
              <div className="flex items-center justify-between gap-2 pe-7">
                <div className="min-w-0">
                  <SheetTitle className="font-mono text-base font-bold truncate">
                    #{rNumber}
                  </SheetTitle>
                  <SheetDescription className="text-xs mt-0.5 flex items-center gap-2 flex-wrap">
                    <span>
                      {t('receipts.soldBy')}: <strong className="text-foreground">{cashierName}</strong>
                    </span>
                    {receipt.isBackdated && (
                      <Badge variant="outline" className="h-4 px-1.5 text-[10px] bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/20">
                        {t('receipts.badgeBackdated')}
                      </Badge>
                    )}
                    {hasReceiptPriceOverride(receipt) && (
                      <Badge variant="outline" className="h-4 px-1.5 text-[10px] bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/20">
                        {t('receipts.badgeOverride')}
                      </Badge>
                    )}
                    {receipt.priceTier === 'wholesale' && (
                      <Badge variant="outline" className="h-4 px-1.5 text-[10px] bg-orange-500/10 text-orange-700 dark:text-orange-300 border-orange-500/20">
                        {t('pos.wholesaleMode')}
                      </Badge>
                    )}
                    {receiptRefundStatus(receipt) !== 'none' && (
                      <Badge variant="outline" className="h-4 px-1.5 text-[10px] bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30">
                        {receiptRefundStatus(receipt) === 'refunded' ? 'Refunded' : 'Partially Refunded'}
                      </Badge>
                    )}
                    {isReceiptPartiallyPaid(receipt) && (
                      <Badge variant="outline" className="h-4 px-1.5 text-[10px] bg-orange-500/15 text-orange-700 dark:text-orange-300 border-orange-500/30">
                        Part Paid · Owes {currencySymbol}{receiptBalanceDue(receipt).toLocaleString()}
                      </Badge>
                    )}
                  </SheetDescription>
                </div>
              </div>

              {/* Document Version Toggle (Receipt vs Packing Slip) */}
              <div className="inline-flex items-center rounded-lg border bg-background/80 p-0.5 gap-0.5 mt-2.5 self-start">
                <button
                  type="button"
                  onClick={() => setDocumentVariant('standard')}
                  className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11px] font-semibold transition-all cursor-pointer ${
                    documentVariant === 'standard'
                      ? 'bg-primary text-primary-foreground shadow-2xs'
                      : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  <ReceiptIcon className="h-3 w-3" />
                  <span>Receipt</span>
                </button>
                <button
                  type="button"
                  onClick={() => setDocumentVariant('packing-slip')}
                  className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11px] font-semibold transition-all cursor-pointer ${
                    documentVariant === 'packing-slip'
                      ? 'bg-primary text-primary-foreground shadow-2xs'
                      : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  <PackageCheck className="h-3 w-3" />
                  <span>Packing Slip</span>
                </button>
              </div>

              {/* Action Bar */}
              <div className="flex flex-wrap items-center gap-2 pt-2.5">
                <Button size="sm" onClick={handlePrint} className="h-8 gap-1.5 text-xs">
                  <Printer className="h-3.5 w-3.5" />
                  <span>{documentVariant === 'packing-slip' ? 'Print Packing Slip' : t('receipts.printReceipt')}</span>
                </Button>
                {onRequestPayment && hasReceiptBalanceDue(receipt) && (
                  <Button
                    size="sm"
                    onClick={() => onRequestPayment(receipt)}
                    className="h-8 gap-1.5 text-xs bg-emerald-600 hover:bg-emerald-700 text-white"
                  >
                    <Wallet className="h-3.5 w-3.5" />
                    <span>Record Payment</span>
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="outline"
                  onClick={handleWhatsApp}
                  className="h-8 gap-1.5 text-xs border-emerald-500/30 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-500/10 hover:text-emerald-800 dark:hover:text-emerald-300"
                >
                  <MessageCircle className="h-3.5 w-3.5" />
                  <span>WhatsApp</span>
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={handleDownloadPdf}
                  disabled={isDownloading}
                  className="h-8 gap-1.5 text-xs"
                >
                  {isDownloading ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Download className="h-3.5 w-3.5" />
                  )}
                  <span>PDF</span>
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => onShare(receipt)}
                  className="h-8 gap-1.5 text-xs"
                >
                  <Share2 className="h-3.5 w-3.5" />
                  <span>{t('common.share')}</span>
                </Button>
              </div>
            </SheetHeader>

            {/* Full Receipt Preview (prints cleanly at 58mm/80mm via .print-receipt) */}
            <div ref={scrollerRef} className="flex-1 overflow-y-auto p-4 sm:p-5 bg-muted/10 print:overflow-visible print:p-0 print:bg-white">
              <ReceiptDetails
                ref={receiptRef}
                receipt={receipt}
                business={business}
                currencySymbol={currencySymbol}
                documentVariant={documentVariant}
                previousBalance={receipt.includePreviousBalance === false ? 0 : accountSummary.previousBalance}
                showAdminDetails={true}
              />
            </div>

            <div className="no-print px-5 py-3 border-t bg-background flex items-center justify-between gap-2">
              <Button variant="outline" size="sm" asChild className="h-8 text-xs gap-1.5">
                <Link href={`/receipts/details?id=${receipt.id}${documentVariant === 'packing-slip' ? '&view=packing-slip' : ''}`}>
                  <span>{t('receipts.openFullPage')}</span>
                  <ExternalLink className="h-3.5 w-3.5" />
                </Link>
              </Button>
              {canVoid && (
                <div className="flex items-center gap-1.5">
                  {onRequestRefund && !isReceiptFullyRefunded(receipt) && (
                    <Button
                      variant="outline"
                      size="sm"
                      className="h-8 text-xs border-amber-500/40 text-amber-700 dark:text-amber-300 hover:bg-amber-500/10 hover:text-amber-800 dark:hover:text-amber-200 gap-1.5"
                      onClick={() => {
                        onClose();
                        onRequestRefund(receipt);
                      }}
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      <span>Refund</span>
                    </Button>
                  )}
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-8 text-xs text-destructive hover:text-destructive hover:bg-destructive/10 gap-1.5"
                    onClick={() => {
                      onClose();
                      onRequestVoid(receipt);
                    }}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>{t('receipts.voidSale')}</span>
                  </Button>
                </div>
              )}
            </div>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}
