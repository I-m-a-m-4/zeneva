'use client';

import React, { useState } from 'react';
import { Check, Zap, Barcode, Package, Box, Tag, Sparkles, ArrowRight } from "lucide-react";
import { usePricingCurrency } from '@/hooks/use-pricing-currency';
import { motion } from 'framer-motion';
import MarketingHeader from "@/components/layout/marketing-header";
import MarketingFooter from "@/components/layout/marketing-footer";
import { Button } from "@/components/ui/button";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import Link from 'next/link';
import { InteractiveGrid } from '@/components/interactive-grid';
import { useI18n } from '@/context/i18n-context';
import { PLAN_MONTHLY_PRICE, PLAN_YEARLY_PRICE } from '@/lib/plan';

const FAQ_INDEXES = [1, 2, 3, 4, 5, 6, 7, 8] as const;

const PRO_MONTHLY_NGN = PLAN_MONTHLY_PRICE.pro.NGN;
const PRO_YEARLY_NGN = PLAN_YEARLY_PRICE.pro.NGN;
const PRO_MONTHLY_USD = PLAN_MONTHLY_PRICE.pro.USD;
const PRO_YEARLY_USD = PLAN_YEARLY_PRICE.pro.USD;

const GROWTH_MONTHLY_NGN = PLAN_MONTHLY_PRICE.growth.NGN;
const GROWTH_YEARLY_NGN = PLAN_YEARLY_PRICE.growth.NGN;
const GROWTH_MONTHLY_USD = PLAN_MONTHLY_PRICE.growth.USD;
const GROWTH_YEARLY_USD = PLAN_YEARLY_PRICE.growth.USD;

const BIZ_MONTHLY_NGN = PLAN_MONTHLY_PRICE.business.NGN;
const BIZ_YEARLY_NGN = PLAN_YEARLY_PRICE.business.NGN;
const BIZ_MONTHLY_USD = PLAN_MONTHLY_PRICE.business.USD;
const BIZ_YEARLY_USD = PLAN_YEARLY_PRICE.business.USD;

export default function PricingContent() {
    const { t } = useI18n();
    const [billingCycle, setBillingCycle] = useState<'monthly' | 'yearly'>('monthly');
    const { currency, isNigeria, isResolved } = usePricingCurrency();

    const proSavingsNGN = (PRO_MONTHLY_NGN * 12) - PRO_YEARLY_NGN;
    const proSavingsUSD = (PRO_MONTHLY_USD * 12) - PRO_YEARLY_USD;
    const growthSavingsNGN = (GROWTH_MONTHLY_NGN * 12) - GROWTH_YEARLY_NGN;
    const growthSavingsUSD = (GROWTH_MONTHLY_USD * 12) - GROWTH_YEARLY_USD;
    const bizSavingsNGN = (BIZ_MONTHLY_NGN * 12) - BIZ_YEARLY_NGN;
    const bizSavingsUSD = (BIZ_MONTHLY_USD * 12) - BIZ_YEARLY_USD;

    return (
        <div className="min-h-screen bg-white">
            <MarketingHeader />

            <main>
                {/* Hero / Pricing Header */}
                <section className="relative pt-32 pb-20 px-6 bg-transparent border-b border-slate-100 overflow-hidden">
                    <div className="absolute inset-0 z-0">
                        <InteractiveGrid />
                        <div className="aura-background"></div>
                    </div>
                    <div className="max-w-6xl mx-auto text-center relative z-10">
                        {/* Doodle Icons */}
                        <div className="absolute inset-0 overflow-hidden pointer-events-none opacity-[0.1]">
                            <motion.div 
                                animate={{ y: [0, -25, 0], rotate: [0, 10, 0] }}
                                transition={{ duration: 6, repeat: Infinity, ease: "easeInOut" }}
                                className="absolute -top-10 left-[10%]"
                            >
                                <Barcode className="w-16 h-16 text-slate-400" />
                            </motion.div>
                            <motion.div 
                                animate={{ y: [0, 30, 0], rotate: [0, -15, 0] }}
                                transition={{ duration: 8, repeat: Infinity, ease: "easeInOut", delay: 1 }}
                                className="absolute top-20 right-[5%]"
                            >
                                <Package className="w-20 h-20 text-slate-400" />
                            </motion.div>
                            <motion.div 
                                animate={{ y: [0, -20, 0], scale: [1, 1.1, 1] }}
                                transition={{ duration: 7, repeat: Infinity, ease: "easeInOut", delay: 0.5 }}
                                className="absolute bottom-20 left-[5%]"
                            >
                                <Box className="w-14 h-14 text-slate-400" />
                            </motion.div>
                            <motion.div 
                                animate={{ y: [0, 35, 0], rotate: [0, 20, 0] }}
                                transition={{ duration: 9, repeat: Infinity, ease: "easeInOut", delay: 1.5 }}
                                className="absolute -bottom-10 right-[10%]"
                            >
                                <Tag className="w-24 h-24 text-slate-400" />
                            </motion.div>
                        </div>

                        <div className="inline-flex items-center gap-4 px-3 py-1 rounded-full bg-slate-100 border border-slate-200 mb-8">
                            <div className="flex items-center gap-2">
                                <Zap className="w-3.5 h-3.5 text-primary" />
                                <span className="text-[10px] font-bold text-slate-600 uppercase tracking-wider">{t('pricing.badgePricingPlans')}</span>
                            </div>
                            <div className="w-px h-3 bg-slate-300"></div>
                            <div className="flex items-center gap-2">
                                <Check className="w-3.5 h-3.5 text-emerald-500" />
                                <span className="text-[10px] font-bold text-emerald-600 uppercase tracking-wider">
                                    {!isResolved ? t('pricing.badgePricingPlans') : isNigeria ? 'Naira (NGN) Billing' : t('pricing.badgeGlobalUsd')}
                                </span>
                            </div>
                        </div>
                        <h1 className="text-4xl md:text-6xl font-light text-slate-900 tracking-tight font-bricolage max-w-3xl mx-auto mb-6">
                            {t('pricing.pageHeading')}
                        </h1>
                        <p className="text-lg text-slate-500 max-w-2xl mx-auto font-dm-sans tracking-tight mb-12">
                            {t('pricing.pageSub')}
                        </p>

                        <div className="flex flex-col md:flex-row justify-center items-center gap-4 mb-4">
                            {/* Billing Toggle */}
                            <div className="inline-flex items-center p-1 bg-neutral-100/80 border-2 border-dashed border-neutral-200 rounded-xl">
                                <button
                                    onClick={() => setBillingCycle('monthly')}
                                    className={`px-8 py-2.5 text-sm font-semibold rounded-lg transition-all ${billingCycle === 'monthly' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}
                                >
                                    {t('pricing.monthly')}
                                </button>
                                <button
                                    onClick={() => setBillingCycle('yearly')}
                                    className={`px-8 py-2.5 text-sm font-semibold rounded-lg transition-all ${billingCycle === 'yearly' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}
                                >
                                    {t('pricing.yearly')}
                                </button>
                            </div>
                        </div>
                        {billingCycle === 'yearly' && (
                            <div className="text-sm text-emerald-600 font-bold animate-bounce h-6">{t('pricing.twoMonthsFree')}</div>
                        )}
                    </div>
                </section>

                {/* Pricing Section (14-Day Trial Banner + 3 Paid Tiers: Pro, Growth, Business) */}
                <section className="py-20 px-6 bg-white">
                    <div className="max-w-6xl mx-auto">
                        {/* Clean 14-Day Free Pro Trial Banner */}
                        <div className="mb-12 rounded-2xl border-2 border-dashed border-primary/35 bg-[#FFF7ED] px-6 py-4 flex flex-col sm:flex-row items-center justify-between gap-4">
                            <div className="flex items-center gap-3 text-center sm:text-left">
                                <div className="h-10 w-10 rounded-xl bg-primary/15 text-primary flex items-center justify-center shrink-0">
                                    <Sparkles className="h-5 w-5" />
                                </div>
                                <div>
                                    <p className="text-sm sm:text-base font-semibold text-slate-900">
                                        {t('pricing.trialBannerTitle')}
                                    </p>
                                    <p className="text-xs text-slate-600 mt-0.5">
                                        {t('pricing.trialBannerSub')}
                                    </p>
                                </div>
                            </div>
                            <Button asChild size="sm" className="shrink-0 gap-1.5">
                                <Link href="/signup">
                                    {t('pricing.ctaStarter')}
                                    <ArrowRight className="h-3.5 w-3.5" />
                                </Link>
                            </Button>
                        </div>

                        <div className="grid grid-cols-1 md:grid-cols-3 gap-8 items-stretch">
                            {/* Pro Plan */}
                            <div className="relative flex flex-col p-8 bg-white border-2 border-dashed border-slate-200 rounded-xl shadow-sm">
                                <h3 className="text-lg font-semibold leading-5 text-slate-900">{t('pricing.proName')}</h3>
                                <p className="mt-3 text-slate-500 text-sm">{t('pricing.proDesc')}</p>

                                <div className="mt-5">
                                    {!isResolved ? (
                                        <span className="inline-block h-10 w-36 rounded-md bg-slate-100 animate-pulse align-middle" aria-label="Loading regional price" />
                                    ) : (
                                        <>
                                            <span className="text-4xl font-bold tracking-tight text-slate-900">
                                                {currency === 'NGN'
                                                    ? (billingCycle === 'monthly' ? `₦${PRO_MONTHLY_NGN.toLocaleString()}` : `₦${PRO_YEARLY_NGN.toLocaleString()}`)
                                                    : (billingCycle === 'monthly' ? `$${PRO_MONTHLY_USD}` : `$${PRO_YEARLY_USD}`)
                                                }
                                            </span>
                                            <span className="text-base font-medium text-slate-500">
                                                {billingCycle === 'monthly' ? t('pricing.perMoShort') : t('pricing.perYear')}
                                            </span>
                                            {billingCycle === 'yearly' && (
                                                <div className="text-xs text-emerald-600 font-bold mt-1 block">
                                                    {t('pricing.saveAmount', { amount: currency === 'NGN' ? `₦${proSavingsNGN.toLocaleString()}` : `$${proSavingsUSD}` })}
                                                </div>
                                            )}
                                        </>
                                    )}
                                </div>
                                <ul className="mt-6 space-y-3.5 text-sm flex-1">
                                    <li className="flex items-start gap-3 text-slate-700"><Check className="h-5 w-5 text-primary shrink-0 mt-0.5" /> {t('pricing.proF1')}</li>
                                    <li className="flex items-start gap-3 text-slate-700 font-semibold"><Check className="h-5 w-5 text-primary shrink-0 mt-0.5" /> {t('pricing.proF2')}</li>
                                    <li className="flex items-start gap-3 text-slate-700"><Check className="h-5 w-5 text-primary shrink-0 mt-0.5" /> {t('pricing.proF3')}</li>
                                    <li className="flex items-start gap-3 text-slate-700"><Check className="h-5 w-5 text-primary shrink-0 mt-0.5" /> {t('pricing.proF4')}</li>
                                    <li className="flex items-start gap-3 text-slate-700"><Check className="h-5 w-5 text-primary shrink-0 mt-0.5" /> {t('pricing.proF5')}</li>
                                    <li className="flex items-start gap-3 text-slate-700"><Check className="h-5 w-5 text-primary shrink-0 mt-0.5" /> {t('pricing.proF6')}</li>
                                    <li className="flex items-start gap-3 text-slate-700"><Check className="h-5 w-5 text-primary shrink-0 mt-0.5" /> {t('pricing.proF7')}</li>
                                    <li className="flex items-start gap-3 text-slate-700"><Check className="h-5 w-5 text-primary shrink-0 mt-0.5" /> {t('pricing.proF8')}</li>
                                    <li className="flex items-start gap-3 text-slate-700"><Check className="h-5 w-5 text-primary shrink-0 mt-0.5" /> {t('pricing.proF9')}</li>
                                    <li className="flex items-start gap-3 text-slate-700"><Check className="h-5 w-5 text-primary shrink-0 mt-0.5" /> {t('pricing.proF11')}</li>
                                </ul>
                                <div className="mt-auto pt-8">
                                    <Button asChild size="lg" variant="outline" className="w-full border-slate-300 hover:border-primary">
                                        <Link href="/signup">{t('pricing.ctaPro')}</Link>
                                    </Button>
                                </div>
                            </div>

                            {/* Growth Plan (Most Popular) */}
                            <div className="relative flex flex-col p-8 bg-white border-2 border-dashed border-primary rounded-xl shadow-2xl shadow-primary/10">
                                <p className="absolute top-0 -translate-y-1/2 bg-primary text-white px-3.5 py-1 text-xs font-bold tracking-wide rounded-full shadow-sm">
                                    ★ {t('pricing.mostPopular')}
                                </p>
                                <h3 className="text-lg font-semibold leading-5 text-slate-900">{t('pricing.growthName')}</h3>
                                <p className="mt-3 text-slate-500 text-sm">{t('pricing.growthDesc')}</p>

                                <div className="mt-5">
                                    {!isResolved ? (
                                        <span className="inline-block h-10 w-36 rounded-md bg-slate-100 animate-pulse align-middle" aria-label="Loading regional price" />
                                    ) : (
                                        <>
                                            <span className="text-4xl font-bold tracking-tight text-slate-900">
                                                {currency === 'NGN'
                                                    ? (billingCycle === 'monthly' ? `₦${GROWTH_MONTHLY_NGN.toLocaleString()}` : `₦${GROWTH_YEARLY_NGN.toLocaleString()}`)
                                                    : (billingCycle === 'monthly' ? `$${GROWTH_MONTHLY_USD}` : `$${GROWTH_YEARLY_USD}`)
                                                }
                                            </span>
                                            <span className="text-base font-medium text-slate-500">
                                                {billingCycle === 'monthly' ? t('pricing.perMoShort') : t('pricing.perYear')}
                                            </span>
                                            {billingCycle === 'yearly' && (
                                                <div className="text-xs text-emerald-600 font-bold mt-1 block animate-pulse">
                                                    {t('pricing.saveAmount', { amount: currency === 'NGN' ? `₦${growthSavingsNGN.toLocaleString()}` : `$${growthSavingsUSD}` })}
                                                </div>
                                            )}
                                        </>
                                    )}
                                </div>
                                <ul className="mt-6 space-y-3.5 text-sm flex-1">
                                    <li className="flex items-start gap-3 text-slate-900 font-semibold"><Check className="h-5 w-5 text-primary shrink-0 mt-0.5" /> {t('pricing.growthF1')}</li>
                                    <li className="flex items-start gap-3 text-slate-700 font-semibold"><Check className="h-5 w-5 text-primary shrink-0 mt-0.5" /> {t('pricing.growthF12')}</li>
                                    <li className="flex items-start gap-3 text-slate-700 font-semibold"><Check className="h-5 w-5 text-primary shrink-0 mt-0.5" /> {t('pricing.growthF2')}</li>
                                    <li className="flex items-start gap-3 text-slate-700"><Check className="h-5 w-5 text-primary shrink-0 mt-0.5" /> {t('pricing.growthF3')}</li>
                                    <li className="flex items-start gap-3 text-slate-700 font-semibold"><Check className="h-5 w-5 text-primary shrink-0 mt-0.5" /> {t('pricing.growthF11')}</li>
                                    <li className="flex items-start gap-3 text-slate-700"><Check className="h-5 w-5 text-primary shrink-0 mt-0.5" /> {t('pricing.growthF4')}</li>
                                    <li className="flex items-start gap-3 text-slate-700"><Check className="h-5 w-5 text-primary shrink-0 mt-0.5" /> {t('pricing.growthF5')}</li>
                                    <li className="flex items-start gap-3 text-slate-700"><Check className="h-5 w-5 text-primary shrink-0 mt-0.5" /> {t('pricing.growthF6')}</li>
                                    <li className="flex items-start gap-3 text-slate-700"><Check className="h-5 w-5 text-primary shrink-0 mt-0.5" /> {t('pricing.growthF7')}</li>
                                    <li className="flex items-start gap-3 text-slate-700"><Check className="h-5 w-5 text-primary shrink-0 mt-0.5" /> {t('pricing.growthF8')}</li>
                                    <li className="flex items-start gap-3 text-slate-700"><Check className="h-5 w-5 text-primary shrink-0 mt-0.5" /> {t('pricing.growthF9')}</li>
                                    <li className="flex items-start gap-3 text-slate-700 font-semibold"><Check className="h-5 w-5 text-primary shrink-0 mt-0.5" /> {t('pricing.growthF10')}</li>
                                </ul>
                                <div className="mt-auto pt-8">
                                    <Button asChild size="lg" className="w-full">
                                        <Link href="/signup">{t('pricing.ctaGrowth')}</Link>
                                    </Button>
                                </div>
                            </div>

                            {/* Business Plan */}
                            <div className="relative flex flex-col p-8 bg-white border-2 border-dashed border-slate-200 rounded-xl shadow-sm">
                                <h3 className="text-lg font-semibold leading-5 text-slate-900">{t('pricing.bizName')}</h3>
                                <p className="mt-3 text-slate-500 text-sm">{t('pricing.bizDesc')}</p>

                                <div className="mt-5">
                                    {!isResolved ? (
                                        <span className="inline-block h-10 w-36 rounded-md bg-slate-100 animate-pulse align-middle" aria-label="Loading regional price" />
                                    ) : (
                                        <>
                                            <span className="text-4xl font-bold tracking-tight text-slate-900">
                                                {currency === 'NGN'
                                                    ? (billingCycle === 'monthly' ? `₦${BIZ_MONTHLY_NGN.toLocaleString()}` : `₦${BIZ_YEARLY_NGN.toLocaleString()}`)
                                                    : (billingCycle === 'monthly' ? `$${BIZ_MONTHLY_USD}` : `$${BIZ_YEARLY_USD}`)
                                                }
                                            </span>
                                            <span className="text-base font-medium text-slate-500">
                                                {billingCycle === 'monthly' ? t('pricing.perMoShort') : t('pricing.perYear')}
                                            </span>
                                            {billingCycle === 'yearly' && (
                                                <div className="text-xs text-emerald-600 font-bold mt-1 block">
                                                    {t('pricing.saveAmount', { amount: currency === 'NGN' ? `₦${bizSavingsNGN.toLocaleString()}` : `$${bizSavingsUSD}` })}
                                                </div>
                                            )}
                                        </>
                                    )}
                                </div>
                                <ul className="mt-6 space-y-3.5 text-sm flex-1">
                                    <li className="flex items-start gap-3 text-slate-900 font-semibold"><Check className="h-5 w-5 text-primary shrink-0 mt-0.5" /> {t('pricing.bizF1')}</li>
                                    <li className="flex items-start gap-3 text-slate-700 font-semibold"><Check className="h-5 w-5 text-primary shrink-0 mt-0.5" /> {t('pricing.bizF2')}</li>
                                    <li className="flex items-start gap-3 text-slate-700"><Check className="h-5 w-5 text-primary shrink-0 mt-0.5" /> {t('pricing.bizF3')}</li>
                                    <li className="flex items-start gap-3 text-slate-700"><Check className="h-5 w-5 text-primary shrink-0 mt-0.5" /> {t('pricing.bizF4')}</li>
                                    <li className="flex items-start gap-3 text-slate-700"><Check className="h-5 w-5 text-primary shrink-0 mt-0.5" /> {t('pricing.bizF5')}</li>
                                    <li className="flex items-start gap-3 text-slate-700"><Check className="h-5 w-5 text-primary shrink-0 mt-0.5" /> {t('pricing.bizF6')}</li>
                                    <li className="flex items-start gap-3 text-slate-700 font-semibold text-primary"><Check className="h-5 w-5 text-primary shrink-0 mt-0.5" /> {t('pricing.bizF7')}</li>
                                    <li className="flex items-start gap-3 text-slate-700"><Check className="h-5 w-5 text-primary shrink-0 mt-0.5" /> {t('pricing.bizF8')}</li>
                                    <li className="flex items-start gap-3 text-slate-700"><Check className="h-5 w-5 text-primary shrink-0 mt-0.5" /> {t('pricing.bizF9')}</li>
                                    <li className="flex items-start gap-3 text-slate-700"><Check className="h-5 w-5 text-primary shrink-0 mt-0.5" /> {t('pricing.bizF10')}</li>
                                </ul>
                                <div className="mt-auto pt-8">
                                    <Button asChild size="lg" variant="outline" className="w-full border-slate-300 hover:border-primary">
                                        <Link href="/signup">{t('pricing.ctaBiz')}</Link>
                                    </Button>
                                </div>
                            </div>
                        </div>

                        <p className="text-center text-xs text-slate-500 mt-8">
                            {t('pricing.multiMonthNote')}
                        </p>
                    </div>
                </section>

                {/* FAQ Section */}
                <section id="faq" className="py-24 px-6 border-t bg-white border-slate-100">
                    <div className="max-w-3xl mr-auto ml-auto">
                        <h2 className="text-3xl tracking-tight mb-12 text-center font-bricolage font-light text-slate-900">{t('pricing.faqTitle')}</h2>
                        <Accordion type="multiple" className="w-full">
                            {FAQ_INDEXES.map((n) => (
                                <AccordionItem key={n} value={`item-${n}`}>
                                    <AccordionTrigger className="text-lg text-start">{t(`pricing.q${n}`)}</AccordionTrigger>
                                    <AccordionContent className="text-base text-muted-foreground leading-relaxed">
                                        {t(`pricing.a${n}`)}
                                    </AccordionContent>
                                </AccordionItem>
                            ))}
                        </Accordion>
                        <div className="text-center mt-12 bg-neutral-50 p-10 rounded-2xl border border-dashed border-neutral-200">
                            <p className="mb-4 font-dm-sans tracking-tight text-slate-600 text-lg">{t('pricing.stillQuestions')}</p>
                            <div className="flex flex-col sm:flex-row gap-4 justify-center">
                                <Button asChild size="lg" variant="outline">
                                    <Link href="/help-center">{t('pricing.browseHelp')}</Link>
                                </Button>
                                <Button asChild size="lg">
                                    <Link href="/contact">{t('pricing.contactSupport')}</Link>
                                </Button>
                            </div>
                            <div className="mt-8 pt-6 border-t border-slate-200/80 flex flex-wrap items-center justify-center gap-x-6 gap-y-2 text-xs font-semibold">
                                {isNigeria && (
                                    <Link href="/blog/pos-system-price-nigeria-2026" className="text-orange-600 hover:underline">
                                        Full 2026 Nigeria POS Cost Breakdown →
                                    </Link>
                                )}
                                <Link href="/blog/free-pos-system-small-shop-nigeria" className="text-slate-700 hover:text-orange-600 hover:underline">
                                    What a Free POS Should Include →
                                </Link>
                                <Link href="/compare" className="text-slate-700 hover:text-orange-600 hover:underline">
                                    Compare Zeneva vs Loyverse &amp; Bumpa →
                                </Link>
                            </div>
                        </div>
                    </div>
                </section>
            </main>

            <MarketingFooter />
        </div>
    );
}
