'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import {
  Calculator,
  ShieldAlert,
  Clock,
  TrendingUp,
  Sparkles,
  ArrowRight,
} from 'lucide-react';

interface Props {
  marketName: string;
  city: string;
  primaryNiche: string;
}

export default function MarketRoiCalculator({ marketName, city, primaryNiche }: Props) {
  const [dailySales, setDailySales] = useState<number>(350000); // ₦350,000/day
  const [cashierCount, setCashierCount] = useState<number>(2);

  // Industry benchmark math:
  // Retail shrinkage without audit logs: ~3.8% of gross turnover
  // Cashier queue speed improvement: 4.5 minutes saved per 10 transactions
  const monthlyTurnover = dailySales * 30;
  const estimatedMonthlyLossPrevented = Math.round(monthlyTurnover * 0.038);
  const estimatedHoursSavedMonthly = Math.round((dailySales / 8000) * 0.05 * 30);

  return (
    <div className="bg-white rounded-3xl p-8 sm:p-12 border border-slate-200 shadow-sm">
      <div className="flex items-center justify-between mb-8 pb-4 border-b border-slate-100 flex-wrap gap-4">
        <div>
          <span className="text-xs font-bold uppercase tracking-wider text-orange-600 mb-1 block">
            Interactive Store Economics
          </span>
          <h2 className="text-2xl font-extrabold text-slate-900 tracking-tight">
            Estimated Savings & Shrinkage Prevention for {city} Merchants
          </h2>
          <p className="text-xs sm:text-sm text-slate-500 mt-1">
            See how much your business loses annually to unrecorded sales, queue drop-offs, and cashier imbalances.
          </p>
        </div>
        <div className="flex items-center gap-1.5 px-3 py-1 rounded-full bg-orange-50 border border-orange-200 text-orange-700 text-xs font-bold">
          <Sparkles className="w-3.5 h-3.5 text-orange-600" />
          Live Calculator
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
        {/* Controls */}
        <div className="lg:col-span-5 space-y-6">
          <div>
            <div className="flex items-center justify-between mb-2">
              <label className="text-xs font-bold uppercase tracking-wider text-slate-700">
                Average Daily Sales (₦)
              </label>
              <span className="text-sm font-black text-orange-600 font-mono">
                ₦ {dailySales.toLocaleString()}
              </span>
            </div>
            <input
              type="range"
              min="50000"
              max="3000000"
              step="50000"
              value={dailySales}
              onChange={(e) => setDailySales(Number(e.target.value))}
              className="w-full accent-orange-600 cursor-pointer h-2 bg-slate-100 rounded-lg"
            />
            <div className="flex justify-between text-[11px] text-slate-600 font-semibold mt-1">
              <span>₦50k/day</span>
              <span>₦1.5M/day</span>
              <span>₦3M/day</span>
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between mb-2">
              <label className="text-xs font-bold uppercase tracking-wider text-slate-700">
                Number of Cashier Registers
              </label>
              <span className="text-sm font-black text-slate-900 font-mono">
                {cashierCount} Lane{cashierCount > 1 ? 's' : ''}
              </span>
            </div>
            <div className="grid grid-cols-4 gap-2">
              {[1, 2, 4, 8].map((count) => (
                <button
                  key={count}
                  type="button"
                  onClick={() => setCashierCount(count)}
                  className={`py-2 rounded-xl text-xs font-bold transition-all border ${
                    cashierCount === count
                      ? 'bg-slate-900 text-white border-slate-900 shadow-sm'
                      : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  {count} {count === 1 ? 'Lane' : 'Lanes'}
                </button>
              ))}
            </div>
          </div>

          <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-600 leading-relaxed">
            <span className="font-bold text-slate-800">Local Benchmark:</span> Typical retail stores in {marketName} experience between 2.5% and 5% shrinkage annually due to manual paper billing, unrecorded stock handouts, and cashier price discounts.
          </div>
        </div>

        {/* Results Metrics */}
        <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="p-6 rounded-2xl bg-gradient-to-br from-emerald-50 to-emerald-100/50 border border-emerald-200">
            <div className="w-10 h-10 rounded-xl bg-emerald-200/80 text-emerald-800 flex items-center justify-center mb-3">
              <ShieldAlert className="w-5 h-5 text-emerald-700" />
            </div>
            <div className="text-xs font-bold uppercase tracking-wider text-emerald-800 mb-1">
              Monthly Theft & Leakage Prevented
            </div>
            <div className="text-2xl sm:text-3xl font-black text-emerald-950 font-mono">
              ₦ {estimatedMonthlyLossPrevented.toLocaleString()}
            </div>
            <p className="text-[11px] text-emerald-800/80 mt-1.5 leading-relaxed font-medium">
              Based on Zeneva&apos;s blind cash counting, role permissions, and cashier median theft detection.
            </p>
          </div>

          <div className="p-6 rounded-2xl bg-gradient-to-br from-orange-50 to-orange-100/50 border border-orange-200">
            <div className="w-10 h-10 rounded-xl bg-orange-200/80 text-orange-800 flex items-center justify-center mb-3">
              <Clock className="w-5 h-5 text-orange-700" />
            </div>
            <div className="text-xs font-bold uppercase tracking-wider text-orange-800 mb-1">
              Cashier Hours Saved Monthly
            </div>
            <div className="text-2xl sm:text-3xl font-black text-orange-950 font-mono">
              ~{estimatedHoursSavedMonthly} Hours
            </div>
            <p className="text-[11px] text-orange-800/80 mt-1.5 leading-relaxed font-medium">
              0.1s barcode lookups eliminate manual calculator typing and queue drop-offs during rush hour.
            </p>
          </div>

          <div className="sm:col-span-2 p-5 rounded-2xl bg-slate-900 text-white flex flex-col sm:flex-row items-center justify-between gap-4">
            <div>
              <div className="text-sm font-bold flex items-center gap-1.5">
                <TrendingUp className="w-4 h-4 text-orange-400" />
                Annual Bottom-Line Protection
              </div>
              <div className="text-xl sm:text-2xl font-black text-orange-400 font-mono mt-0.5">
                ₦ {(estimatedMonthlyLossPrevented * 12).toLocaleString()} / year
              </div>
            </div>
            <Link
              href="/signup"
              className="shrink-0 px-4 py-2.5 rounded-xl bg-orange-600 hover:bg-orange-500 text-white font-bold text-xs tracking-tight transition-all flex items-center gap-1.5"
            >
              Protect My Store Free
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}

