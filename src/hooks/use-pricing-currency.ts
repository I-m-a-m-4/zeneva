'use client';

import * as React from 'react';
import {
  getCachedPricingRegionSync,
  resolvePricingRegion,
  type PricingCurrency,
  type PricingRegionResult,
} from '@/lib/geo-pricing';

export interface UsePricingCurrencyResult {
  currency: PricingCurrency;
  isNigeria: boolean;
  isResolved: boolean;
  country: string;
  countryCode: string;
}

/**
 * Locks pricing display & billing gateway strictly by geographic location:
 * - Nigeria (`NG`) -> `'NGN'` (₦)
 * - Everywhere else -> `'USD'` ($)
 *
 * Starts unresolved on SSR to guarantee zero hydration mismatch, then immediately
 * resolves synchronously from the Vercel edge cookie (`zeneva_geo_country`) or
 * session cache, falling back to first-party `GET /api/geo` + GeoIP chain.
 */
export function usePricingCurrency(fallbackCountry?: string | null): UsePricingCurrencyResult {
  const [state, setState] = React.useState<UsePricingCurrencyResult>({
    currency: 'USD',
    isNigeria: false,
    isResolved: false,
    country: 'Unknown',
    countryCode: '',
  });

  React.useEffect(() => {
    let active = true;

    const apply = (region: PricingRegionResult) => {
      if (!active) return;
      setState({
        currency: region.currency,
        isNigeria: region.isNigeria,
        isResolved: true,
        country: region.country,
        countryCode: region.countryCode,
      });
    };

    const cached = getCachedPricingRegionSync();
    if (cached) {
      apply(cached);
      return () => {
        active = false;
      };
    }

    resolvePricingRegion({ fallbackCountry })
      .then(apply)
      .catch(() => {
        if (!active) return;
        setState((prev) => ({ ...prev, isResolved: true }));
      });

    return () => {
      active = false;
    };
  }, [fallbackCountry]);

  return state;
}
