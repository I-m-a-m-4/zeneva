'use client';

import * as React from 'react';
import { Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils';

export interface IncrementalListSentinelProps {
  sentinelRef: React.RefCallback<HTMLDivElement>;
  visibleCount: number;
  totalCount: number;
  label: string;
  onLoadMore: () => void;
  className?: string;
}

/**
 * Seamless auto-loading scroll sentinel rendered at the bottom of incrementally
 * loaded lists (POS, Inventory, Receipts, Customers, Invoices, Expiry Alerts).
 * Auto-loads the next batch smoothly as the user scrolls near it; clicking also
 * triggers `onLoadMore` as a zero-friction fallback.
 */
export function IncrementalListSentinel({
  sentinelRef,
  visibleCount,
  totalCount,
  label,
  onLoadMore,
  className,
}: IncrementalListSentinelProps) {
  return (
    <div
      ref={sentinelRef}
      role="status"
      aria-live="polite"
      onClick={onLoadMore}
      className={cn(
        'flex items-center justify-center gap-2 py-4 border-t text-xs text-muted-foreground select-none cursor-pointer hover:text-foreground transition-colors',
        className,
      )}
    >
      <Loader2 className="h-3.5 w-3.5 animate-spin text-primary/70 shrink-0" />
      <span>
        Loading more {label}… ({visibleCount.toLocaleString()} of {totalCount.toLocaleString()})
      </span>
    </div>
  );
}
