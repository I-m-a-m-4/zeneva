'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import { ShieldAlert } from 'lucide-react';
import { usePOS } from '@/context/pos-context';
import { hasUserPermission, isBusinessAdminOrOwner } from '@/lib/permissions';
import { computeYearWrap } from '@/lib/year-wrap';
import { YearWrapExperience } from '@/components/wrap/year-wrap-experience';
import { Button } from '@/components/ui/button';
import type { Receipt } from '@/types';

export default function YearWrapPage() {
  const router = useRouter();
  const {
    business,
    products,
    customers,
    receipts,
    currencySymbol,
    currentUserProfile,
    fetchReceiptsInRange,
  } = usePOS();

  const currentYear = new Date().getFullYear();
  const defaultYear = new Date().getMonth() === 0 ? currentYear - 1 : currentYear;
  const [selectedYear, setSelectedYear] = React.useState<number>(defaultYear);
  const [yearReceipts, setYearReceipts] = React.useState<Receipt[]>([]);
  const [isLoadingYear, setIsLoadingYear] = React.useState<boolean>(true);

  const canView =
    !currentUserProfile ||
    isBusinessAdminOrOwner(currentUserProfile, business?.ownerId) ||
    hasUserPermission(currentUserProfile, 'view_reports');

  const availableYears = React.useMemo(() => {
    const yrs = new Set<number>([defaultYear, currentYear]);
    if (defaultYear - 1 >= 2024) yrs.add(defaultYear - 1);
    return Array.from(yrs).sort((a, b) => b - a);
  }, [defaultYear, currentYear]);

  React.useEffect(() => {
    if (!canView || !business?.id) return;
    let active = true;
    setIsLoadingYear(true);

    const start = new Date(selectedYear, 0, 1, 0, 0, 0, 0);
    const end = new Date(selectedYear, 11, 31, 23, 59, 59, 999);

    fetchReceiptsInRange(start, end)
      .then((rows) => {
        if (!active) return;
        setYearReceipts(Array.isArray(rows) ? rows : []);
      })
      .catch(() => {
        if (!active) return;
        setYearReceipts(Array.isArray(receipts) ? receipts : []);
      })
      .finally(() => {
        if (active) setIsLoadingYear(false);
      });

    return () => {
      active = false;
    };
  }, [business?.id, selectedYear, canView, fetchReceiptsInRange]);

  const mergedReceipts = React.useMemo(() => {
    const map = new Map<string, Receipt>();
    for (const r of yearReceipts) {
      if (r?.id) map.set(r.id, r);
    }
    for (const r of receipts || []) {
      if (r?.id && !map.has(r.id)) map.set(r.id, r);
    }
    return Array.from(map.values());
  }, [yearReceipts, receipts]);

  const wrapData = React.useMemo(
    () =>
      computeYearWrap({
        year: selectedYear,
        businessName: business?.name || 'Your Store',
        currencySymbol: currencySymbol || '₦',
        receipts: mergedReceipts,
        products: products || [],
        customers: customers || [],
      }),
    [selectedYear, business?.name, currencySymbol, mergedReceipts, products, customers],
  );

  if (!canView) {
    return (
      <div className="max-w-md mx-auto py-20 text-center space-y-4">
        <ShieldAlert className="h-10 w-10 text-destructive mx-auto" />
        <h1 className="font-sans text-xl font-bold tracking-tight">Owner / Admin Access Required</h1>
        <p className="text-sm text-muted-foreground">
          Year Wrapped contains annual store revenue and profit totals and is restricted to store owners and admins.
        </p>
        <Button onClick={() => router.push('/dashboard')}>Return to Dashboard</Button>
      </div>
    );
  }

  return (
    <YearWrapExperience
      data={wrapData}
      availableYears={availableYears}
      onYearChange={setSelectedYear}
      isLoadingYear={isLoadingYear}
      onClose={() => router.push('/dashboard')}
    />
  );
}
