'use client';

import * as React from 'react';
import Link from 'next/link';
import MarketingHeader from '@/components/layout/marketing-header';
import MarketingFooter from '@/components/layout/marketing-footer';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import {
  Calculator, Copy, Check, ArrowRight, ShieldCheck, HelpCircle,
  Sparkles, Download, Receipt, TrendingUp, Info
} from 'lucide-react';
import { useToast } from '@/hooks/use-toast';

export default function VatCalculatorClient() {
  const { toast } = useToast();
  const [amount, setAmount] = React.useState<number | ''>(50000);
  const [costPrice, setCostPrice] = React.useState<number | ''>(35000);
  const [mode, setMode] = React.useState<'exclusive' | 'inclusive'>('exclusive');
  const [includeWht, setIncludeWht] = React.useState(false);
  const [whtRate, setWhtRate] = React.useState<number>(5);
  const [copied, setCopied] = React.useState(false);

  const numAmount = typeof amount === 'number' ? amount : 0;
  const numCost = typeof costPrice === 'number' ? costPrice : 0;

  // 7.5% Nigerian VAT Calculation
  let netAmount = 0;
  let vatAmount = 0;
  let grossTotal = 0;

  if (mode === 'exclusive') {
    netAmount = numAmount;
    vatAmount = numAmount * 0.075;
    grossTotal = netAmount + vatAmount;
  } else {
    // Inclusive: Total = Net * 1.075 => Net = Total / 1.075
    netAmount = numAmount / 1.075;
    vatAmount = numAmount - netAmount;
    grossTotal = numAmount;
  }

  const whtAmount = includeWht ? netAmount * (whtRate / 100) : 0;
  const netReceivable = grossTotal - whtAmount;

  // Margin Calculation
  const profit = netAmount > 0 && numCost > 0 ? netAmount - numCost : 0;
  const marginPercent = netAmount > 0 && numCost > 0 ? (profit / netAmount) * 100 : 0;

  const copyBreakdown = () => {
    const text = `NIGERIAN 7.5% RETAIL VAT BREAKDOWN
Calculation Mode: ${mode === 'exclusive' ? 'VAT Exclusive (Added)' : 'VAT Inclusive (Extracted)'}
----------------------------------------
Net Base Amount: ₦${netAmount.toLocaleString(undefined, { maximumFractionDigits: 2 })}
7.5% VAT: ₦${vatAmount.toLocaleString(undefined, { maximumFractionDigits: 2 })}
${includeWht ? `Withholding Tax (${whtRate}%): -₦${whtAmount.toLocaleString(undefined, { maximumFractionDigits: 2 })}\n` : ''}Total Gross Payable: ₦${grossTotal.toLocaleString(undefined, { maximumFractionDigits: 2 })}
${numCost > 0 ? `Gross Profit: ₦${profit.toLocaleString(undefined, { maximumFractionDigits: 2 })} (${marginPercent.toFixed(1)}% margin)\n` : ''}----------------------------------------
Automate VAT on receipts free with Zeneva POS: https://zeneva.space`;

    navigator.clipboard.writeText(text);
    setCopied(true);
    toast({ title: 'Copied to Clipboard!', description: 'Full tax & margin breakdown copied.' });
    setTimeout(() => setCopied(false), 2500);
  };

  return (
    <div className="min-h-screen bg-[#F9F8F6] dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col justify-between">
      <MarketingHeader />

      <main className="flex-1 py-12 px-4 sm:px-8 max-w-5xl mx-auto w-full space-y-12">
        {/* HERO TITLE */}
        <div className="text-center space-y-3 max-w-3xl mx-auto pt-6">
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-orange-100 text-orange-700 dark:bg-orange-950 dark:text-orange-300">
            <Calculator className="w-3.5 h-3.5" /> Free Retail Utility Tool
          </div>
          <h1 className="text-3xl sm:text-5xl font-black tracking-tight text-slate-900 dark:text-white">
            Nigeria 7.5% Retail VAT & Profit Calculator
          </h1>
          <p className="text-sm sm:text-base text-slate-600 dark:text-slate-400 leading-relaxed">
            Instantly calculate VAT-inclusive prices, extract VAT from gross sales, deduct withholding tax (WHT), and verify retail profit margins for FIRS compliance.
          </p>
        </div>

        {/* INTERACTIVE CALCULATOR CARD */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          {/* Input Controls (Left Column) */}
          <div className="lg:col-span-7 bg-white dark:bg-slate-900 p-6 sm:p-8 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm space-y-6">
            <div className="space-y-2">
              <label className="text-xs font-bold uppercase tracking-wider text-slate-500">
                Transaction Amount (₦)
              </label>
              <div className="relative">
                <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 font-bold text-lg">₦</span>
                <Input
                  type="number"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value === '' ? '' : Number(e.target.value))}
                  placeholder="e.g. 50,000"
                  className="pl-9 text-lg font-bold h-12 bg-slate-50/50 dark:bg-slate-950"
                />
              </div>
            </div>

            {/* Mode Selector */}
            <div className="space-y-2">
              <label className="text-xs font-bold uppercase tracking-wider text-slate-500">
                Calculation Mode
              </label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setMode('exclusive')}
                  className={`p-3 rounded-xl border text-left transition-all ${
                    mode === 'exclusive'
                      ? 'border-orange-500 bg-orange-50/50 dark:bg-orange-950/20 text-orange-900 dark:text-orange-200 shadow-sm'
                      : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-950'
                  }`}
                >
                  <p className="text-xs font-bold">VAT Exclusive (Add 7.5%)</p>
                  <p className="text-[11px] text-slate-500 mt-0.5">Amount does NOT include tax yet</p>
                </button>

                <button
                  type="button"
                  onClick={() => setMode('inclusive')}
                  className={`p-3 rounded-xl border text-left transition-all ${
                    mode === 'inclusive'
                      ? 'border-orange-500 bg-orange-50/50 dark:bg-orange-950/20 text-orange-900 dark:text-orange-200 shadow-sm'
                      : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-950'
                  }`}
                >
                  <p className="text-xs font-bold">VAT Inclusive (Extract 7.5%)</p>
                  <p className="text-[11px] text-slate-500 mt-0.5">Amount already contains 7.5% tax</p>
                </button>
              </div>
            </div>

            {/* Optional Cost Price for Margin Analysis */}
            <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-xs font-bold uppercase tracking-wider text-slate-500">
                  Item Cost Price (Optional - for Gross Margin)
                </label>
                <span className="text-[11px] text-slate-400">Unit wholesale cost</span>
              </div>
              <div className="relative">
                <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 font-bold">₦</span>
                <Input
                  type="number"
                  value={costPrice}
                  onChange={(e) => setCostPrice(e.target.value === '' ? '' : Number(e.target.value))}
                  placeholder="e.g. 35,000"
                  className="pl-9 h-10 bg-slate-50/50 dark:bg-slate-950 text-sm"
                />
              </div>
            </div>

            {/* Optional Withholding Tax (WHT) */}
            <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-3">
              <div className="flex items-center justify-between">
                <label className="text-xs font-bold text-slate-700 dark:text-slate-300 flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includeWht}
                    onChange={(e) => setIncludeWht(e.target.checked)}
                    className="w-4 h-4 rounded text-orange-600 focus:ring-orange-500"
                  />
                  Deduct Withholding Tax (WHT)
                </label>
                {includeWht && (
                  <div className="flex items-center gap-1.5 text-xs font-bold">
                    <button
                      type="button"
                      onClick={() => setWhtRate(5)}
                      className={`px-2 py-0.5 rounded ${whtRate === 5 ? 'bg-orange-500 text-white' : 'bg-slate-100 dark:bg-slate-800 text-slate-600'}`}
                    >
                      5%
                    </button>
                    <button
                      type="button"
                      onClick={() => setWhtRate(10)}
                      className={`px-2 py-0.5 rounded ${whtRate === 10 ? 'bg-orange-500 text-white' : 'bg-slate-100 dark:bg-slate-800 text-slate-600'}`}
                    >
                      10%
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Results Display Breakdown (Right Column) */}
          <div className="lg:col-span-5 bg-gradient-to-b from-slate-900 to-slate-950 text-white p-6 sm:p-8 rounded-2xl shadow-xl space-y-6">
            <div>
              <span className="text-[10px] font-bold tracking-widest uppercase text-orange-400">
                Official FIRS 7.5% Tax Breakdown
              </span>
              <p className="text-3xl sm:text-4xl font-black text-white mt-1">
                ₦{grossTotal.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </p>
              <p className="text-xs text-slate-400 mt-0.5">Total Gross Payable by Customer</p>
            </div>

            <div className="space-y-3 pt-4 border-t border-slate-800 text-sm">
              <div className="flex justify-between items-center text-slate-300">
                <span>Net Sales Amount (Pre-Tax):</span>
                <span className="font-mono font-bold text-white">
                  ₦{netAmount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </span>
              </div>

              <div className="flex justify-between items-center text-orange-400">
                <span>7.5% VAT (Remittable to FIRS):</span>
                <span className="font-mono font-bold">
                  +₦{vatAmount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </span>
              </div>

              {includeWht && (
                <div className="flex justify-between items-center text-amber-300">
                  <span>WHT Deducted ({whtRate}%):</span>
                  <span className="font-mono font-bold">
                    -₦{whtAmount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </span>
                </div>
              )}

              {numCost > 0 && (
                <div className="pt-3 border-t border-slate-800 flex justify-between items-center text-emerald-400">
                  <span className="flex items-center gap-1">
                    <TrendingUp className="w-3.5 h-3.5" /> Gross Profit Margin:
                  </span>
                  <span className="font-mono font-bold">
                    ₦{profit.toLocaleString(undefined, { maximumFractionDigits: 0 })} ({marginPercent.toFixed(1)}%)
                  </span>
                </div>
              )}
            </div>

            <Button
              onClick={copyBreakdown}
              className="w-full h-11 bg-orange-500 hover:bg-orange-600 text-white font-bold gap-2 text-sm shadow-md"
            >
              {copied ? <Check className="w-4 h-4 text-emerald-200" /> : <Copy className="w-4 h-4" />}
              {copied ? 'Copied Breakdown!' : 'Copy Tax Breakdown'}
            </Button>

            {/* Direct Software CTA */}
            <div className="p-4 rounded-xl bg-slate-800/60 border border-slate-700/60 space-y-2">
              <p className="text-xs font-bold text-white flex items-center gap-1.5">
                <Receipt className="w-3.5 h-3.5 text-orange-400" /> Tired of manual VAT calculations?
              </p>
              <p className="text-xs text-slate-400 leading-relaxed">
                Zeneva POS automatically splits 7.5% VAT on every thermal receipt and syncs with your offline cash drawer.
              </p>
              <Link href="/download" className="inline-flex items-center gap-1 text-xs font-bold text-orange-400 hover:text-orange-300 pt-1">
                Download Free POS for Windows & Android <ArrowRight className="w-3 h-3" />
              </Link>
            </div>
          </div>
        </div>

        {/* EDUCATIONAL FAQ SECTION (For AEO / AI Citations) */}
        <div className="bg-white dark:bg-slate-900 rounded-2xl p-6 sm:p-10 border border-slate-200 dark:border-slate-800 space-y-6">
          <div className="space-y-1">
            <h2 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <HelpCircle className="w-5 h-5 text-orange-500" />
              Frequently Asked Questions About Retail VAT in Nigeria
            </h2>
            <p className="text-xs sm:text-sm text-slate-500">
              Compliant with the Nigeria Finance Act and Federal Inland Revenue Service (FIRS) guidelines.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6 pt-2">
            <div className="space-y-1.5">
              <h3 className="font-bold text-sm text-slate-900 dark:text-white">
                How is VAT calculated when the price already includes tax?
              </h3>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                When displaying tax-inclusive shelf prices in supermarkets, you extract the net amount by dividing the total price by <strong>1.075</strong>. For example, an item sold at ₦10,750 has a net price of ₦10,000 (10,750 ÷ 1.075) and ₦750 VAT.
              </p>
            </div>

            <div className="space-y-1.5">
              <h3 className="font-bold text-sm text-slate-900 dark:text-white">
                Are basic food items and medicines exempt from VAT?
              </h3>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                Yes. Under Section 46 of the Value Added Tax Act, locally manufactured sanitary towels, bread, cereals, fish, fruits, medical supplies, and pharmaceutical products are zero-rated or exempt from VAT in Nigeria.
              </p>
            </div>

            <div className="space-y-1.5">
              <h3 className="font-bold text-sm text-slate-900 dark:text-white">
                What is the small-business VAT exemption threshold in Nigeria?
              </h3>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                Under the Nigeria Tax Act 2025, the small-company exemption threshold rose from ₦25 million to <strong>₦100 million</strong> in annual gross turnover (subject to statutory conditions). Even when exempt, maintaining itemized POS receipts and TIN records is essential — confirm your band with a qualified Nigerian tax practitioner.
              </p>
            </div>

            <div className="space-y-1.5">
              <h3 className="font-bold text-sm text-slate-900 dark:text-white">
                How does Zeneva POS handle VAT compliance?
              </h3>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                Zeneva POS includes built-in tax configuration. You can toggle VAT per category (e.g. 7.5% on electronics, 0% on bread and essential medicines), split taxes automatically on ESC/POS thermal receipts, and export monthly FIRS reconciliation reports in 1 click.
              </p>
            </div>
          </div>

          <div className="pt-6 border-t border-slate-100 dark:border-slate-800">
            <p className="text-xs font-bold uppercase tracking-wider text-orange-600 mb-3">
              Related Nigerian Retail Tax &amp; Margin Guides
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <Link
                href="/blog/nigeria-e-invoicing-tax-2026-retailers"
                className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 hover:border-orange-300 text-xs font-bold text-slate-900 dark:text-white transition-colors"
              >
                Nigeria E-Invoicing &amp; Tax Act Guide (2026–2027) →
              </Link>
              <Link
                href="/blog/professional-invoicing-guide"
                className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 hover:border-orange-300 text-xs font-bold text-slate-900 dark:text-white transition-colors"
              >
                B2B Retail Invoicing &amp; Receivables Playbook →
              </Link>
              <Link
                href="/blog/pos-system-price-nigeria-2026"
                className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 hover:border-orange-300 text-xs font-bold text-slate-900 dark:text-white transition-colors"
              >
                POS System Prices in Nigeria (2026 Breakdown) →
              </Link>
            </div>
          </div>
        </div>
      </main>

      <MarketingFooter />
    </div>
  );
}

