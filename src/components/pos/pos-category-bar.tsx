'use client';

import * as React from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { cn } from '@/lib/utils';

interface PosCategoryBarProps {
  categories: string[];
  selectedCategory: string;
  onSelectCategory: (category: string) => void;
  allItemsLabel: string;
}

/**
 * Horizontal scrollable pill bar rendered beneath the POS search bar.
 * Supports touch swiping, desktop mouse-wheel horizontal scrolling, and
 * edge arrow buttons that appear automatically when categories overflow.
 */
export function PosCategoryBar({
  categories,
  selectedCategory,
  onSelectCategory,
  allItemsLabel,
}: PosCategoryBarProps) {
  const scrollRef = React.useRef<HTMLDivElement>(null);
  const pillRefs = React.useRef<Map<string, HTMLButtonElement>>(new Map());
  const [canScrollLeft, setCanScrollLeft] = React.useState(false);
  const [canScrollRight, setCanScrollRight] = React.useState(false);

  const updateScrollEdges = React.useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    setCanScrollLeft(el.scrollLeft > 4);
    setCanScrollRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 4);
  }, []);

  React.useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    updateScrollEdges();

    const ro = new ResizeObserver(updateScrollEdges);
    ro.observe(el);
    window.addEventListener('resize', updateScrollEdges);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', updateScrollEdges);
    };
  }, [categories, updateScrollEdges]);

  // Keep the active pill visible if selected via the Filter dropdown
  React.useEffect(() => {
    const btn = pillRefs.current.get(selectedCategory);
    if (btn && typeof btn.scrollIntoView === 'function') {
      btn.scrollIntoView({ behavior: 'smooth', inline: 'nearest', block: 'nearest' });
    }
  }, [selectedCategory]);

  if (categories.length === 0) return null;

  const scrollByAmount = (direction: 'left' | 'right') => {
    const el = scrollRef.current;
    if (!el) return;
    const distance = Math.max(220, Math.round(el.clientWidth * 0.6));
    el.scrollBy({ left: direction === 'left' ? -distance : distance, behavior: 'smooth' });
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    const el = scrollRef.current;
    if (!el || el.scrollWidth <= el.clientWidth) return;
    if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
      e.preventDefault();
      el.scrollLeft += e.deltaY;
    }
  };

  return (
    <div className="relative flex items-center w-full min-w-0">
      {canScrollLeft && (
        <div className="absolute start-0 top-0 bottom-0 z-10 flex items-center pe-3 bg-gradient-to-r from-background via-background/90 to-transparent pointer-events-none">
          <button
            type="button"
            onClick={() => scrollByAmount('left')}
            aria-label="Scroll categories left"
            className="pointer-events-auto h-7 w-7 rounded-full border border-border/80 bg-background/95 shadow-sm flex items-center justify-center text-muted-foreground hover:text-foreground hover:border-primary/40 transition-colors cursor-pointer"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
        </div>
      )}

      <div
        ref={scrollRef}
        onScroll={updateScrollEdges}
        onWheel={handleWheel}
        role="tablist"
        aria-label="Product categories"
        className="flex items-center gap-2 overflow-x-auto py-1 scroll-smooth w-full [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden"
      >
        <button
          ref={(node) => {
            if (node) pillRefs.current.set('all', node);
            else pillRefs.current.delete('all');
          }}
          type="button"
          role="tab"
          aria-selected={selectedCategory === 'all'}
          onClick={() => onSelectCategory('all')}
          className={cn(
            'rounded-full px-3.5 py-1.5 text-xs font-semibold whitespace-nowrap shrink-0 border transition-all cursor-pointer select-none',
            selectedCategory === 'all'
              ? 'bg-primary text-primary-foreground border-primary shadow-sm'
              : 'bg-card text-foreground/80 border-border/70 hover:border-primary/40 hover:bg-orange-50/70 dark:hover:bg-orange-950/30 hover:text-primary',
          )}
        >
          {allItemsLabel}
        </button>

        {categories.map((cat) => {
          const isActive = selectedCategory === cat;
          return (
            <button
              key={cat}
              ref={(node) => {
                if (node) pillRefs.current.set(cat, node);
                else pillRefs.current.delete(cat);
              }}
              type="button"
              role="tab"
              aria-selected={isActive}
              onClick={() => onSelectCategory(cat)}
              className={cn(
                'rounded-full px-3.5 py-1.5 text-xs font-semibold whitespace-nowrap shrink-0 border transition-all cursor-pointer select-none',
                isActive
                  ? 'bg-primary text-primary-foreground border-primary shadow-sm'
                  : 'bg-card text-foreground/80 border-border/70 hover:border-primary/40 hover:bg-orange-50/70 dark:hover:bg-orange-950/30 hover:text-primary',
              )}
            >
              {cat}
            </button>
          );
        })}
      </div>

      {canScrollRight && (
        <div className="absolute end-0 top-0 bottom-0 z-10 flex items-center ps-3 bg-gradient-to-l from-background via-background/90 to-transparent pointer-events-none">
          <button
            type="button"
            onClick={() => scrollByAmount('right')}
            aria-label="Scroll categories right"
            className="pointer-events-auto h-7 w-7 rounded-full border border-border/80 bg-background/95 shadow-sm flex items-center justify-center text-muted-foreground hover:text-foreground hover:border-primary/40 transition-colors cursor-pointer"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>
      )}
    </div>
  );
}
