import { NextResponse } from 'next/server';
import { adminFirestore } from '@/firebase/admin';
import crypto from 'crypto';
import { verifyAndApplySubscription } from '@/lib/server/subscription-service';
import { recordFailedPaymentAndRecover, markPaymentRecovered } from '@/lib/server/gtm-intelligence';

// Webhooks must never be statically rendered — this handler verifies an HMAC over
// the raw request body and writes to Firestore.
export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  try {
    const PAYSTACK_SECRET_KEY = process.env.PAYSTACK_SECRET_KEY;
    if (!PAYSTACK_SECRET_KEY || PAYSTACK_SECRET_KEY.includes('xxx')) {
      console.error('Paystack Secret Key is not configured.');
      return new NextResponse('Webhook configuration error', { status: 500 });
    }

    const rawBody = await request.text();
    const signature = request.headers.get('x-paystack-signature');

    if (!signature) {
      console.error('Missing x-paystack-signature header.');
      return new NextResponse('Missing signature', { status: 400 });
    }

    // Secure Signature Verification (HMAC SHA512)
    const hash = crypto
      .createHmac('sha512', PAYSTACK_SECRET_KEY)
      .update(rawBody)
      .digest('hex');

    // Constant-time compare, matching the Dodo handler. A plain `!==` returns as
    // soon as it hits a differing byte, which leaks the correct prefix to an
    // attacker who can time enough requests. timingSafeEqual throws on a length
    // mismatch, so the length is checked first.
    const hashBuffer = Buffer.from(hash, 'utf8');
    const signatureBuffer = Buffer.from(signature, 'utf8');

    if (
      hashBuffer.length !== signatureBuffer.length ||
      !crypto.timingSafeEqual(hashBuffer, signatureBuffer)
    ) {
      console.error('Signature verification failed. Potential spoofing attempt.');
      return new NextResponse('Invalid signature', { status: 401 });
    }

    const payload = JSON.parse(rawBody);
    const event = payload.event;
    const data = payload.data;

    console.log(`Paystack Webhook Received & Verified: ${event}`);

    if (event === 'charge.success') {
      const subaccountCode = data.subaccount?.subaccount_code;
      const amountInNaira = data.amount / 100;
      const reference = data.reference || '';
      const customerEmail = data.customer?.email || '';

      // Check if this is a Zeneva platform subscription payment
      const metadata = data.metadata || {};
      const customFields = Array.isArray(metadata.custom_fields) ? metadata.custom_fields : [];
      const businessIdFromMeta = metadata.business_id || customFields.find((f: any) => f.variable_name === 'business_id')?.value;
      const planFromMeta = metadata.plan || customFields.find((f: any) => f.variable_name === 'plan')?.value;
      // Subscription detection requires the payment to carry NO subaccount.
      // Platform subscriptions are charged straight to the platform account
      // (subscription-section never passes `subaccount`), while storefront
      // and POS split payments always do — and the storefront checkout
      // generates `z-{businessId}-{ts}` references too. Without the
      // subaccount gate, a large storefront order (e.g. ₦102,000) matched
      // its store's own z- prefix and minted the store a free 12-month
      // Business plan. The `>= 5000` catch-all must also not swallow POS
      // bank-transfer payments: those arrive with `terminal-` customer
      // emails and belong to the reconciliation path below.
      const isSubscriptionPayment =
        !subaccountCode &&
        (reference.startsWith('z-') ||
          !!businessIdFromMeta ||
          !!planFromMeta ||
          (!customerEmail.startsWith('terminal-') && amountInNaira >= 5000));

      if (isSubscriptionPayment) {
        console.log(`[paystack-webhook] Processing platform subscription payment for ref: ${reference}`);
        const result = await verifyAndApplySubscription({
          reference,
          planId: planFromMeta,
          currency: data.currency || 'NGN',
          businessId: businessIdFromMeta,
          source: 'paystack-webhook',
        });

        if (!result.ok) {
          console.warn(`[paystack-webhook] Subscription processing warning: ${result.error}`);
          // Transient failures (Firestore blip, Paystack unreachable) must
          // surface as 500 so Paystack redelivers; a permanent refusal
          // (underpayment, unmatchable business) gets 200 so the retry
          // loop stops. The Dodo handler makes the same distinction.
          if (result.retryable) {
            return new NextResponse('Subscription processing failed; will retry', { status: 500 });
          }
        }
        if (result.ok) {
          markPaymentRecovered({
            reference,
            businessId: businessIdFromMeta,
            customerEmail,
          }).catch(() => {});
        }
        return new NextResponse('Subscription webhook processed', { status: 200 });
      }

      // 1. Locate Business Instance by Subaccount Code (For Storefront / POS Checkout)
      let businessDoc: any = null;
      let businessId = '';

      if (subaccountCode) {
        let businessQuery = await adminFirestore
          .collection('businessInstances')
          .where('settings.paystackSubaccountCode', '==', subaccountCode)
          .limit(1)
          .get();

        // Storefront setups store the code under `paystackSubaccount` while
        // terminal setups use `paystackSubaccountCode`; a storefront-only
        // store otherwise 404s here and never gets its payment notification
        // or receipt reconciliation.
        if (businessQuery.empty) {
          businessQuery = await adminFirestore
            .collection('businessInstances')
            .where('settings.paystackSubaccount', '==', subaccountCode)
            .limit(1)
            .get();
        }

        if (!businessQuery.empty) {
          businessDoc = businessQuery.docs[0];
          businessId = businessDoc.id;
        }
      }

      // Fallback matching using store customer email if subaccount query failed
      if (!businessId && customerEmail.startsWith('terminal-')) {
        const extractedPrefix = customerEmail.replace('terminal-', '').split('@')[0];
        // Query businesses starting with that ID prefix
        const businessQuery = await adminFirestore
          .collection('businessInstances')
          .get();

        const matchingDoc = businessQuery.docs.find((doc: any) => doc.id.substring(0, 8) === extractedPrefix);
        if (matchingDoc) {
          businessDoc = matchingDoc;
          businessId = matchingDoc.id;
        }
      }

      if (!businessId) {
        console.error(`Could not locate business for subaccount ${subaccountCode} or email ${customerEmail}`);
        return new NextResponse('Business not found', { status: 404 });
      }

      const businessData = businessDoc.data();
      const businessName = businessData.name || 'Your Store';

      console.log(`Processing payout for business: ${businessName} (${businessId})`);

      // 2. Locate Active Cashier / Employees for this Business
      const employeesSnapshot = await adminFirestore
        .collection('users')
        .where('businessId', '==', businessId)
        .where('role', 'in', ['owner', 'admin', 'manager', 'operator', 'cashier'])
        .get();

      // 3. Dispatch Live Notifications to Employee Feeds
      if (!employeesSnapshot.empty) {
        const notificationPromises = employeesSnapshot.docs.map((doc: any) => {
          return adminFirestore
            .collection('users')
            .doc(doc.id)
            .collection('notifications')
            .add({
              title: 'Payment Received ₦' + amountInNaira.toLocaleString(),
              body: `₦${amountInNaira.toLocaleString()} successfully received via Bank Transfer.`,
              createdAt: new Date(),
              read: false,
              type: 'payment',
              amount: amountInNaira,
              reference: reference,
              bankName: data.authorization?.bank || 'Wema Bank',
              accountNumber: data.authorization?.account_number || 'N/A'
            });
        });
        await Promise.all(notificationPromises);
      }

      // 4. POS Automated Checkout Reconciliation
      // Find a pending receipt for this business with same payment total to auto-mark as paid
      const receiptsQuery = await adminFirestore
        .collection('receipts')
        .where('businessId', '==', businessId)
        .where('paymentMethod', '==', 'Bank Transfer')
        .where('status', '==', 'pending')
        .where('total', '==', amountInNaira)
        .limit(1)
        .get();

      if (!receiptsQuery.empty) {
        const receiptDoc = receiptsQuery.docs[0];
        await adminFirestore.collection('receipts').doc(receiptDoc.id).update({
          status: 'paid',
          updatedAt: new Date(),
          paymentReference: reference
        });
        console.log(`Successfully reconciled receipt #${receiptDoc.data().receiptNumber} to Paid`);
      }
    } else if (event === 'charge.failed' || event === 'invoice.payment_failed') {
      const subaccountCode = data?.subaccount?.subaccount_code;
      const amountInNaira = Number(data?.amount || 0) / 100;
      const reference = String(data?.reference || data?.invoice_code || '');
      const customerEmail = String(data?.customer?.email || '');
      const metadata = data?.metadata || {};
      const customFields = Array.isArray(metadata.custom_fields) ? metadata.custom_fields : [];
      const businessIdFromMeta =
        metadata.business_id || customFields.find((f: any) => f.variable_name === 'business_id')?.value || null;
      const planFromMeta =
        metadata.plan || customFields.find((f: any) => f.variable_name === 'plan')?.value || 'pro';

      // Only trigger platform subscription recovery (ignore tenant POS split charges)
      const isPlatformAttempt =
        !subaccountCode &&
        !customerEmail.startsWith('terminal-') &&
        (reference.startsWith('z-') || Boolean(businessIdFromMeta) || Boolean(planFromMeta) || amountInNaira >= 5000);

      if (isPlatformAttempt && (customerEmail || businessIdFromMeta)) {
        await recordFailedPaymentAndRecover({
          gateway: 'paystack',
          reference: reference || `ps_fail_${Date.now()}`,
          businessId: businessIdFromMeta,
          customerEmail,
          planId: planFromMeta,
          amount: amountInNaira,
          currency: data?.currency || 'NGN',
          failureReason: data?.gateway_response || data?.message || 'Paystack card/bank authorization failed',
        }).catch((err) => console.warn('[paystack-webhook] Recovery error:', err));
      }
    }

    return new NextResponse('Webhook processed successfully', { status: 200 });

  } catch (error: any) {
    console.error('Webhook processing failure:', error);
    return new NextResponse(`Internal webhook error: ${error.message}`, { status: 500 });
  }
}
