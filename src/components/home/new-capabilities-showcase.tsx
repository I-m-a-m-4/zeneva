import Image from 'next/image';
import Link from 'next/link';
import {
  ArrowRight,
  Check,
  ChefHat,
  Monitor,
  Sparkles,
  UtensilsCrossed,
} from 'lucide-react';
import { Button } from '@/components/ui/button';

export function NewCapabilitiesShowcase() {
  return (
    <div className="mt-12 space-y-8">
      {/* Section Header */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pt-6 border-t border-dashed border-slate-200">
        <div className="max-w-2xl text-start">
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-orange-50 border border-orange-200/80 text-primary text-xs font-semibold uppercase tracking-wider mb-3">
            <Sparkles className="w-3.5 h-3.5" />
            <span>New Platform Superpowers</span>
          </span>
          <h3 className="text-3xl sm:text-4xl font-light tracking-tight text-slate-900 font-bricolage">
            Built for High-Volume Counters, Pharmacies &amp; Kitchens
          </h3>
          <p className="text-slate-600 text-base mt-2 font-dm-sans leading-relaxed">
            Toggle specialized modules on in Settings → Personalization whenever you need them — keeping your workspace fast and uncluttered.
          </p>
        </div>
        <Button asChild variant="outline" size="sm" className="self-start md:self-auto shrink-0 gap-1.5">
          <Link href="/signup">
            Start 14-Day Free Trial
            <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        </Button>
      </div>

      {/* Dual Visual Hero Cards: Dual-Screen POS + Restaurant & Kitchen KDS */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 md:gap-8">
        {/* Card 1: Dual-Screen Customer Display */}
        <div className="group relative rounded-2xl border-2 border-dashed border-slate-200 bg-[#F9F8F6] overflow-hidden shadow-sm hover:shadow-md transition-all flex flex-col">
          <div className="absolute top-4 end-4 h-3 w-3 border-t-2 border-e-2 border-slate-300 z-10 pointer-events-none" />
          <div className="absolute bottom-4 start-4 h-3 w-3 border-b-2 border-s-2 border-slate-300 z-10 pointer-events-none" />

          <div className="relative aspect-[16/9] w-full overflow-hidden border-b border-dashed border-slate-200 bg-white">
            <Image
              src="/images/personalization/customer-display.jpg"
              alt="Zeneva Dual-Screen Customer-Facing Display showing live products and cart"
              fill
              className="object-cover transition-transform duration-500 group-hover:scale-[1.03]"
              sizes="(max-width: 1024px) 100vw, 50vw"
            />
            <span className="absolute top-3 start-3 inline-flex items-center gap-1.5 rounded-full bg-white/95 backdrop-blur-sm border border-orange-200 px-3 py-1 text-[11px] font-bold text-primary shadow-xs">
              <Monitor className="w-3.5 h-3.5" />
              Dual-Screen POS
              <span className="bg-primary text-white text-[9px] px-1.5 py-0.5 rounded-full">NEW</span>
            </span>
          </div>

          <div className="p-6 sm:p-8 flex-1 flex flex-col text-start">
            <h4 className="text-2xl font-medium tracking-tight text-slate-900 font-bricolage mb-2">
              Interactive Dual-Screen Customer Display
            </h4>
            <p className="text-sm text-slate-600 leading-relaxed mb-5 font-dm-sans">
              Turn any second monitor or rear POS touchscreen into a live customer display. Shoppers browse a 4-column product grid, adjust their cart, and tap <strong>Place Order</strong> — sending an instant chime and banner straight to the cashier&apos;s lane.
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs text-slate-700 mt-auto">
              <div className="flex items-center gap-2">
                <span className="w-4 h-4 rounded-full bg-orange-100 text-primary flex items-center justify-center shrink-0">
                  <Check className="w-2.5 h-2.5" />
                </span>
                <span>Native multi-monitor snap on Desktop</span>
              </div>
              <div className="flex items-center gap-2">
                <span className="w-4 h-4 rounded-full bg-orange-100 text-primary flex items-center justify-center shrink-0">
                  <Check className="w-2.5 h-2.5" />
                </span>
                <span>Never steals barcode scanner focus</span>
              </div>
              <div className="flex items-center gap-2">
                <span className="w-4 h-4 rounded-full bg-orange-100 text-primary flex items-center justify-center shrink-0">
                  <Check className="w-2.5 h-2.5" />
                </span>
                <span>Live cart sync &amp; Place Order handoff</span>
              </div>
              <div className="flex items-center gap-2">
                <span className="w-4 h-4 rounded-full bg-orange-100 text-primary flex items-center justify-center shrink-0">
                  <Check className="w-2.5 h-2.5" />
                </span>
                <span>Instant digital receipt QR after checkout</span>
              </div>
            </div>
          </div>
        </div>

        {/* Card 2: Restaurant & Kitchen Mode (KDS) */}
        <div className="group relative rounded-2xl border-2 border-dashed border-slate-200 bg-[#F9F8F6] overflow-hidden shadow-sm hover:shadow-md transition-all flex flex-col">
          <div className="absolute top-4 end-4 h-3 w-3 border-t-2 border-e-2 border-slate-300 z-10 pointer-events-none" />
          <div className="absolute bottom-4 start-4 h-3 w-3 border-b-2 border-s-2 border-slate-300 z-10 pointer-events-none" />

          <div className="relative aspect-[16/9] w-full overflow-hidden border-b border-dashed border-slate-200 bg-white">
            <Image
              src="/images/personalization/restaurant-kitchen.jpg"
              alt="Zeneva Restaurant Kitchen Display Screen (KDS) and Dining Table Floor Plan"
              fill
              className="object-cover transition-transform duration-500 group-hover:scale-[1.03]"
              sizes="(max-width: 1024px) 100vw, 50vw"
            />
            <span className="absolute top-3 start-3 inline-flex items-center gap-1.5 rounded-full bg-white/95 backdrop-blur-sm border border-amber-200 px-3 py-1 text-[11px] font-bold text-amber-700 shadow-xs">
              <UtensilsCrossed className="w-3.5 h-3.5" />
              Hospitality &amp; KDS
              <span className="bg-primary text-white text-[9px] px-1.5 py-0.5 rounded-full">NEW</span>
            </span>
          </div>

          <div className="p-6 sm:p-8 flex-1 flex flex-col text-start">
            <h4 className="text-2xl font-medium tracking-tight text-slate-900 font-bricolage mb-2">
              Restaurant Mode, Kitchen Display &amp; Tables
            </h4>
            <p className="text-sm text-slate-600 leading-relaxed mb-5 font-dm-sans">
              Switch on Restaurant &amp; Kitchen Mode in one toggle. Route Dine-In, Takeaway, and Delivery tickets straight from POS to a live Kitchen Display Screen (KDS) with timers, table mapping, open tabs, and custom modifiers.
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs text-slate-700 mt-auto">
              <div className="flex items-center gap-2">
                <span className="w-4 h-4 rounded-full bg-amber-100 text-amber-700 flex items-center justify-center shrink-0">
                  <ChefHat className="w-2.5 h-2.5" />
                </span>
                <span>Live Cook Queue &amp; Recently Served</span>
              </div>
              <div className="flex items-center gap-2">
                <span className="w-4 h-4 rounded-full bg-amber-100 text-amber-700 flex items-center justify-center shrink-0">
                  <Check className="w-2.5 h-2.5" />
                </span>
                <span>Dining table floor plan &amp; open tabs</span>
              </div>
              <div className="flex items-center gap-2">
                <span className="w-4 h-4 rounded-full bg-amber-100 text-amber-700 flex items-center justify-center shrink-0">
                  <Check className="w-2.5 h-2.5" />
                </span>
                <span>Spice levels, add-ons &amp; prep notes</span>
              </div>
              <div className="flex items-center gap-2">
                <span className="w-4 h-4 rounded-full bg-amber-100 text-amber-700 flex items-center justify-center shrink-0">
                  <Check className="w-2.5 h-2.5" />
                </span>
                <span>1-click Collect Payment in POS</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
