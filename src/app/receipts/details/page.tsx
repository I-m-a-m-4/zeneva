'use client';
import ReceiptDetails, { type ReceiptDocumentVariant } from "@/components/receipts/receipt-details";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { useSearchParams, notFound, useRouter } from "next/navigation";
import { ArrowLeft, Download, PackageCheck, Printer, Receipt as ReceiptIcon, RotateCcw, Share2, Loader2, PlusCircle, Trash2, Wallet } from "lucide-react";
import { ProcessRefundDialog } from "@/components/receipts/process-refund-dialog";
import { RecordPaymentDialog } from "@/components/invoices/record-payment-dialog";
import { isReceiptFullyRefunded } from "@/lib/refunds";
import { computeCustomerAccountSummary, hasReceiptBalanceDue } from "@/lib/payments";
import * as React from "react";
import { useRef, Suspense } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
// Dynamic imports for browser-only libraries handled in the function to avoid SSR initialization errors
import { useDoc, useFirestore, useMemoFirebase } from "@/firebase";
import { doc, addDoc, serverTimestamp, collection, runTransaction } from "firebase/firestore";
import type { Receipt, BusinessInstance } from "@/types";
import { usePOS } from "@/context/pos-context";
import { hasUserPermission } from "@/lib/permissions";
import { CURRENCY_SYMBOLS } from "@/lib/constants";
import { logAuditEvent } from "@/lib/audit";
import { exportDocumentToPdf } from "@/lib/document-pdf";
import { safeToDate } from "@/lib/utils";
import { trackFeature } from "@/lib/product-telemetry";
import Link from 'next/link';
import NProgress from 'nprogress';

function ReceiptContent() {
  const { toast } = useToast();
  const searchParams = useSearchParams();
  const receiptId = searchParams.get('id');
  const { queuedActions, business: posBusiness, user, receipts, voidReceipt, currentUserProfile } = usePOS();

  const firestore = useFirestore();
  const receiptRef = useMemoFirebase(() => (firestore && receiptId ? doc(firestore, 'receipts', receiptId) : null), [firestore, receiptId]);
  const { data: firestoreReceipt, isLoading: isReceiptLoading } = useDoc<Receipt>(receiptRef);

  const receipt = React.useMemo(() => {
      if (firestoreReceipt) return firestoreReceipt;
      if (!receiptId) return null;
      const cached = receipts?.find(r => r.id === receiptId);
      if (cached) return cached;
      const action = queuedActions?.find(a => a.type === 'complete-sale' && a.payload.receiptData.id === receiptId);
      if (action) return action.payload.receiptData;
      return null;
  }, [firestoreReceipt, receiptId, queuedActions, receipts]);

  // Fetch business info directly from Firestore if not provided by global POS context (e.g. public link)
  const businessRef = useMemoFirebase(() => (firestore && receipt?.businessId ? doc(firestore, 'businessInstances', receipt.businessId) : null), [firestore, receipt?.businessId]);
  const { data: dbBusiness, isLoading: isBusinessLoading } = useDoc<BusinessInstance>(businessRef);

  const business = posBusiness || dbBusiness;
  const currencySymbol = business?.settings?.currency ? CURRENCY_SYMBOLS[business.settings.currency] : '₦';

  const router = useRouter();
  const receiptContentRef = useRef<HTMLDivElement>(null);
  // The viewport-height scroll wrapper around the document. The document
  // itself stays full-height inside it (that is what PDF capture and print
  // render), so before capturing we temporarily unclip the wrapper.
  const receiptScrollerRef = useRef<HTMLDivElement>(null);
  const [mounted, setMounted] = React.useState(false);
  const [isVoidDialogOpen, setIsVoidDialogOpen] = React.useState(false);
  const [isRefundDialogOpen, setIsRefundDialogOpen] = React.useState(false);
  const [isPaymentDialogOpen, setIsPaymentDialogOpen] = React.useState(false);
  const [isVoiding, setIsVoiding] = React.useState(false);
  const [hasVoided, setHasVoided] = React.useState(false);
  const [isDownloading, setIsDownloading] = React.useState(false);
  const [documentVariant, setDocumentVariant] = React.useState<ReceiptDocumentVariant>(() =>
    searchParams.get('view') === 'packing-slip' ? 'packing-slip' : 'standard'
  );

  React.useEffect(() => {
      setMounted(true);
  }, []);

  React.useEffect(() => {
    if (receipt && receipt.paymentMethod === 'Invoice') {
      router.replace(`/invoice/details?id=${receipt.id}`);
    }
  }, [receipt, router]);

  const accountSummary = React.useMemo(
    () => computeCustomerAccountSummary({ receipts, currentReceipt: receipt }),
    [receipts, receipt],
  );

  const isLoading = isReceiptLoading || (receipt && !business && isBusinessLoading);

  if (hasVoided || isVoiding) {
    return (
      <div className="flex flex-col justify-center items-center h-64 gap-3">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
        <span className="text-sm text-muted-foreground">Voiding sale and returning to receipts...</span>
      </div>
    );
  }

  if (!mounted || (isLoading && !receipt) || !firestore) {
      return <div className="flex justify-center items-center h-64"><Loader2 className="h-8 w-8 animate-spin text-primary" /> <span className="ml-2">Loading document...</span></div>;
  }

  if (!receiptId || !receipt) {
    notFound();
  }

  // If this is an invoice, yield to redirect effect
  if (receipt.paymentMethod === 'Invoice') {
    return null;
  }

  const isInvoice = false;

  const handlePrint = () => {
    trackFeature('pos_receipt_reprinted');
    if (firestore && receipt && user) {
      addDoc(collection(firestore, 'receipt_prints'), {
        receiptId: receipt.id,
        receiptNumber: receipt.receiptNumber || `rec-${receipt.id.substring(0, 8)}`,
        businessId: receipt.businessId,
        businessName: business?.name || 'Unknown',
        userId: user.uid,
        source: documentVariant === 'packing-slip' ? 'packing_slip' : 'reprint',
        totalAmount: receipt.total || 0,
        customerName: receipt.customer?.name || 'Walk-in',
        timestamp: serverTimestamp(),
      }).catch(() => {});
    }
    window.print();
  };

  const handleDownload = async () => {
    if (!receiptContentRef.current || isDownloading) return;
    setIsDownloading(true);
    toast({ title: "Generating PDF...", description: "Please wait while we prepare your document." });

    try {
      const filename = documentVariant === 'packing-slip'
        ? `packing-slip-${receipt.id.substring(0, 8)}.pdf`
        : isInvoice
          ? `invoice-${receipt.id.substring(0, 8)}.pdf`
          : `receipt-${receipt.id.substring(0, 8)}.pdf`;
      await exportDocumentToPdf({
        element: receiptContentRef.current,
        scroller: receiptScrollerRef.current,
        filename,
        mode: isInvoice ? 'invoice' : 'receipt',
      });
      toast({
        title: "Download Started",
        description: `${documentVariant === 'packing-slip' ? 'Packing slip' : (isInvoice ? 'Invoice' : 'Receipt')} has been generated.`,
        variant: 'success',
      });
    } catch (err) {
      console.error('Receipt PDF generation failed:', err);
      toast({
        title: "Download Failed",
        description: "Could not generate the PDF right now. Please refresh or use Print.",
        variant: 'destructive'
      });
    } finally {
      setIsDownloading(false);
    }
  };

  const getPublicShareUrl = (id: string, isInvoiceDoc: boolean) => {
    const baseUrl = 'https://zeneva.space';
    const path = isInvoiceDoc ? '/invoice/details' : '/receipts/details';
    return `${baseUrl}${path}?id=${id}`;
  };

  const copyToClipboard = () => {
    if (!receipt) return;
    const publicUrl = getPublicShareUrl(receipt.id, isInvoice);
    navigator.clipboard.writeText(publicUrl).then(() => {
      toast({
        title: "Link Copied",
        description: `${isInvoice ? 'Invoice' : 'Receipt'} link has been copied to your clipboard.`,
        variant: 'success'
      });

      // Track receipt share in Firestore
      if (firestore) {
          addDoc(collection(firestore, 'receipt_shares'), {
              receiptId: receipt.id,
              receiptNumber: receipt.receiptNumber || `rec-${receipt.id.substring(0, 8)}`,
              businessId: receipt.businessId,
              businessName: business?.name || 'Unknown',
              timestamp: serverTimestamp(),
              type: 'copy',
              totalAmount: receipt.total,
              customerName: receipt.customer?.name || 'Walk-in'
          }).catch(e => console.error("Failed to log receipt share:", e));
      }
    }, () => {
      toast({
        title: "Copy Failed",
        description: "Could not copy link to clipboard.",
        variant: 'destructive'
      });
    });
  };

  const handleShare = async () => {
    if (!receipt || !firestore) return;
    const publicUrl = getPublicShareUrl(receipt.id, isInvoice);
    const shareData = {
      title: `${isInvoice ? 'Invoice' : 'Receipt'} ${receipt.id.substring(0, 8)}`,
      text: `Here is your ${isInvoice ? 'invoice' : 'receipt'} from ${business?.name || 'our store'} for ${currencySymbol}${receipt.total.toFixed(2)}.`,
      url: publicUrl,
    };

    // Track receipt share in Firestore
    addDoc(collection(firestore, 'receipt_shares'), {
        receiptId: receipt.id,
        receiptNumber: receipt.receiptNumber || `rec-${receipt.id.substring(0, 8)}`,
        businessId: receipt.businessId,
        businessName: business?.name || 'Unknown',
        timestamp: serverTimestamp(),
        type: 'share',
        totalAmount: receipt.total,
        customerName: receipt.customer?.name || 'Walk-in'
    }).catch(e => console.error("Failed to log receipt share:", e));

    if (navigator.share) {
      try {
        await navigator.share(shareData);
      } catch (error) {
        if ((error as DOMException).name !== 'AbortError') {
          toast({
            title: "Share failed",
            description: "Link copied to clipboard instead.",
            variant: 'warning',
          });
          copyToClipboard();
        }
      }
    } else {
      copyToClipboard();
    }
  };

  const canVoid = hasUserPermission(currentUserProfile, 'void_sales', {
    businessOwnerId: business?.ownerId,
  });

  const handleVoidSale = async () => {
    if (!receipt || !firestore || !business) return;
    setIsVoiding(true);
    setHasVoided(true);

    try {
      await runTransaction(firestore, async (transaction) => {
        const receiptRef = doc(firestore, 'receipts', receipt.id);
        const receiptDoc = await transaction.get(receiptRef);

        if (!receiptDoc.exists()) {
          throw new Error("Receipt not found. It may have already been deleted.");
        }

        const receiptData = receiptDoc.data() as Receipt;

        // 1. Read product docs and customer doc
        const validItems = (receiptData.items || []).filter(item => Boolean(item && item.productId));
        const productRefs = validItems.map(item => doc(firestore, 'products', item.productId));
        const productDocs = await Promise.all(productRefs.map(ref => transaction.get(ref)));

        let customerDoc = null;
        if (receiptData.customer?.id && business.settings?.loyaltyProgramEnabled) {
          const customerRef = doc(firestore, 'customers', receiptData.customer.id);
          customerDoc = await transaction.get(customerRef);
        }

        // 2. Perform write operations
        // 2a. Restore product stock (skip for imported historical sales that never deducted stock)
        if (receiptData.stockDeducted !== false) {
          productDocs.forEach((pDoc, index) => {
            if (pDoc.exists()) {
              const item = validItems[index];
              const newStock = (pDoc.data().stock || 0) + item.quantity;
              transaction.update(pDoc.ref, { stock: newStock });
            }
          });
        }


        // 2b. Revert customer loyalty points
        if (customerDoc && customerDoc.exists()) {
          const pointsPerUnit = business.settings?.pointsPerUnit || 0;
          const pointsEarned = Math.floor(receiptData.total * pointsPerUnit);
          const currentPoints = customerDoc.data()?.loyaltyPoints || 0;
          transaction.update(customerDoc.ref, { loyaltyPoints: Math.max(0, currentPoints - pointsEarned) });
        }

        // 2c. Delete receipt
        transaction.delete(receiptRef);
      });

      // Audit log
      const actor = currentUserProfile || (user as any);
      if (actor) {
        await logAuditEvent(firestore, business.id, actor, {
          action: 'sale.void',
          entity: { type: 'Receipt', id: receipt.id, name: `Receipt ${receipt.id.substring(0, 8)}` },
          details: {
            total: receipt.total,
            reason: 'Manual void by user on details page',
            saleCreatedAt: safeToDate(receipt.createdAt).toISOString(),
            soldBy: receipt.createdBy || undefined,
            receiptNumber: receipt.receiptNumber || null,
            paymentMethod: receipt.paymentMethod || null,
            discount: receipt.discount || 0,
            itemCount: receipt.items?.length || 0,
            customerId: receipt.customer?.id || null,
          }
        });
      }

      toast({
        title: "Sale Voided",
        description: `Receipt ${receipt.receiptNumber || receipt.id.substring(0, 8)} has been cancelled and stock restored.`,
        variant: 'success'
      });
      await voidReceipt(receipt.id);
      NProgress.start();
      router.replace('/receipts');
    } catch (e: any) {
      console.error("Failed to void sale:", e);
      await voidReceipt(receipt.id);
      toast({
        title: "Offline Void Queued",
        description: "The void has been queued and will synchronize when online.",
      });
      NProgress.start();
      router.replace('/receipts');
    } finally {
      setIsVoiding(false);
      setIsVoidDialogOpen(false);
    }
  };

  return (
    <div className="flex flex-col items-center gap-6 py-4 min-h-screen">
      {user && (
        <div className="w-full max-w-2xl flex justify-start no-print">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              NProgress.start();
              if (typeof window !== 'undefined' && window.history.length > 1) {
                router.back();
              } else {
                router.push('/receipts');
              }
            }}
          >
            <ArrowLeft className="mr-2 h-4 w-4" /> Back
          </Button>
        </div>
      )}

      <div className="inline-flex items-center rounded-lg border bg-muted/40 p-1 gap-1 no-print">
        <button
          type="button"
          onClick={() => setDocumentVariant('standard')}
          className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-all cursor-pointer ${
            documentVariant === 'standard'
              ? 'bg-background text-foreground shadow-sm'
              : 'text-muted-foreground hover:text-foreground'
          }`}
        >
          <ReceiptIcon className="h-3.5 w-3.5" />
          <span>Receipt</span>
        </button>
        <button
          type="button"
          onClick={() => setDocumentVariant('packing-slip')}
          className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-all cursor-pointer ${
            documentVariant === 'packing-slip'
              ? 'bg-background text-foreground shadow-sm'
              : 'text-muted-foreground hover:text-foreground'
          }`}
        >
          <PackageCheck className="h-3.5 w-3.5" />
          <span>Packing Slip</span>
        </button>
      </div>

      <div
        ref={receiptScrollerRef}
        className="invoice-preview-scroll max-h-[calc(100vh-280px)] overflow-y-auto print:max-h-none print:overflow-visible"
      >
        <div ref={receiptContentRef} className="border rounded-lg bg-card overflow-hidden print:border-none print:rounded-none print:overflow-visible">
          <ReceiptDetails
            receipt={receipt}
            business={business}
            currencySymbol={currencySymbol}
            isInvoice={isInvoice}
            documentVariant={documentVariant}
            previousBalance={receipt.includePreviousBalance === false ? 0 : accountSummary.previousBalance}
            showAdminDetails={!!user && (user.role === 'admin' || user.role === 'manager')}
          />
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-center gap-3 no-print">
        {user && hasReceiptBalanceDue(receipt) && (
          <Button
            onClick={() => setIsPaymentDialogOpen(true)}
            className="bg-emerald-600 hover:bg-emerald-700 text-white"
            disabled={isVoiding}
          >
            <Wallet className="mr-2 h-4 w-4" /> Record Payment
          </Button>
        )}
        {user && (
          <Button asChild variant="outline">
            <Link href="/sales/pos/select-products"><PlusCircle className="mr-2 h-4 w-4" /> New Sale</Link>
          </Button>
        )}
        <Button onClick={handlePrint} variant="outline">
          <Printer className="mr-2 h-4 w-4" /> {documentVariant === 'packing-slip' ? 'Print Packing Slip' : 'Print'}
        </Button>
        <Button onClick={handleDownload} variant="default" disabled={isDownloading}>
          {isDownloading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Download className="mr-2 h-4 w-4" />}
          {isDownloading ? 'Generating...' : 'Download PDF'}
        </Button>
        <Button onClick={handleShare} variant="outline">
          <Share2 className="mr-2 h-4 w-4" /> Share
        </Button>
        {canVoid && !isReceiptFullyRefunded(receipt) && (
          <Button
            onClick={() => setIsRefundDialogOpen(true)}
            variant="outline"
            className="border-amber-500/40 text-amber-700 dark:text-amber-300 hover:bg-amber-500/10 hover:text-amber-800 dark:hover:text-amber-200"
            disabled={isVoiding}
          >
            <RotateCcw className="mr-2 h-4 w-4" /> Process Refund
          </Button>
        )}
        {canVoid && (
          <Button onClick={() => setIsVoidDialogOpen(true)} variant="destructive" disabled={isVoiding}>
            <Trash2 className="mr-2 h-4 w-4" /> Void Sale
          </Button>
        )}
      </div>

      <ProcessRefundDialog
        receipt={receipt}
        open={isRefundDialogOpen}
        onOpenChange={setIsRefundDialogOpen}
      />

      <RecordPaymentDialog
        receipt={receipt}
        open={isPaymentDialogOpen}
        onOpenChange={setIsPaymentDialogOpen}
        via="receipts"
      />

      <Dialog open={isVoidDialogOpen} onOpenChange={(open) => !open && !isVoiding && setIsVoidDialogOpen(false)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Void Sale</DialogTitle>
            <DialogDescription>
              Are you sure you want to void receipt {receipt.receiptNumber || `rec-${receipt.id.substring(0, 8)}`}? 
              This will restore stock quantities back to inventory and deduct any loyalty points earned. This action cannot be undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setIsVoidDialogOpen(false)} disabled={isVoiding}>Cancel</Button>
            <Button onClick={handleVoidSale} disabled={isVoiding} variant="destructive">
              {isVoiding && <Loader2 className="me-2 h-4 w-4 animate-spin" />}
              Void Sale
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default function ReceiptPage() {
  return (
    <Suspense fallback={<div className="flex justify-center items-center h-64"><Loader2 className="h-8 w-8 animate-spin text-primary" /></div>}>
      <ReceiptContent />
    </Suspense>
  );
}
