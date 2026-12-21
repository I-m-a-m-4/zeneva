'use client';

import * as React from 'react';
import { Monitor, Sparkles } from 'lucide-react';
import { CustomerDisplayScreen } from '@/components/pos/customer-display-screen';
import {
  DEFAULT_CUSTOMER_DISPLAY_SETTINGS,
  readStoredCustomerDisplayState,
  sendCustomerDisplayCommand,
  subscribeCustomerDisplayState,
  type CustomerDisplayCommandPayload,
  type CustomerDisplayPayload,
} from '@/lib/customer-display';

function createInitialStandbyPayload(): CustomerDisplayPayload {
  return {
    version: 1,
    businessId: '',
    businessName: 'Zeneva POS',
    currencySymbol: '₦',
    mode: 'idle',
    items: [],
    itemCount: 0,
    subtotal: 0,
    tax: 0,
    taxRate: 0,
    discount: 0,
    total: 0,
    savingsTotal: 0,
    settings: DEFAULT_CUSTOMER_DISPLAY_SETTINGS,
    isOnline: typeof navigator !== 'undefined' ? navigator.onLine : true,
    timestamp: Date.now(),
  };
}

export default function CustomerDisplayPage() {
  const [payload, setPayload] = React.useState<CustomerDisplayPayload>(() => {
    return readStoredCustomerDisplayState() || createInitialStandbyPayload();
  });
  const [hasReceivedLiveSync, setHasReceivedLiveSync] = React.useState<boolean>(() => {
    return !!readStoredCustomerDisplayState();
  });

  React.useEffect(() => {
    // Hydrate from latest stored snapshot on mount in case SSR initialized standby
    const stored = readStoredCustomerDisplayState();
    if (stored) {
      setPayload(stored);
      setHasReceivedLiveSync(true);
    }

    const unsubscribe = subscribeCustomerDisplayState((nextPayload) => {
      setPayload(nextPayload);
      setHasReceivedLiveSync(true);
    });

    const onOnline = () =>
      setPayload((prev) => ({ ...prev, isOnline: true }));
    const onOffline = () =>
      setPayload((prev) => ({ ...prev, isOnline: false }));
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);

    return () => {
      unsubscribe();
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  const handleThankYouExpire = React.useCallback(() => {
    setPayload((prev) => {
      if (prev.mode !== 'thank_you') return prev;
      return {
        ...prev,
        mode: 'idle',
        items: [],
        itemCount: 0,
        subtotal: 0,
        tax: 0,
        discount: 0,
        total: 0,
        savingsTotal: 0,
        thankYou: null,
        customer: null,
        amountReceived: undefined,
        changeDue: undefined,
        timestamp: Date.now(),
      };
    });
  }, []);

  const handleCommand = React.useCallback((command: CustomerDisplayCommandPayload) => {
    sendCustomerDisplayCommand(command);
  }, []);

  if (!hasReceivedLiveSync && !payload.businessId) {
    return (
      <div className="h-screen w-screen bg-[#F9F8F6] text-slate-900 flex flex-col items-center justify-center p-8 text-center select-none font-dm-sans">
        <div className="max-w-md w-full rounded-2xl bg-white border-2 border-dashed border-stone-200 p-8 shadow-sm flex flex-col items-center">
          <div className="h-14 w-14 rounded-2xl bg-orange-50 border border-orange-200/80 flex items-center justify-center mb-5">
            <Monitor className="h-7 w-7 text-[#F47125]" />
          </div>
          <h1 className="text-2xl font-bricolage font-bold tracking-tight text-slate-900">
            Zeneva Customer Display
          </h1>
          <p className="text-slate-500 mt-2 text-sm leading-relaxed">
            Waiting for your cashier counter to connect. Open the POS screen in your main Zeneva
            window and items will appear here automatically.
          </p>
          <div className="mt-5 inline-flex items-center gap-2 rounded-full bg-[#F7F6F2] border border-stone-200 px-3.5 py-1.5 text-xs font-medium text-slate-600">
            <Sparkles className="h-3.5 w-3.5 text-[#F47125] animate-pulse" />
            <span>Listening for live checkout updates…</span>
          </div>
        </div>
      </div>
    );
  }

  return (
    <CustomerDisplayScreen
      payload={payload}
      onThankYouExpire={handleThankYouExpire}
      onCommand={handleCommand}
    />
  );
}
