'use client';

import * as React from 'react';
import { useState } from 'react';
import Link from 'next/link';
import { ArrowRight, Check, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { track } from '@vercel/analytics';
import { trackMetaInitiateCheckout } from '@/lib/meta-pixel';
import { useI18n } from '@/context/i18n-context';
import { usePricingCurrency } from '@/hooks/use-pricing-currency';
import { PLAN_MONTHLY_PRICE, PLAN_YEARLY_PRICE } from '@/lib/plan';

export function PricingPlans() {
    const { t } = useI18n();
    const [billingCycle, setBillingCycle] = useState<'monthly' | 'yearly'>('monthly');
    const { currency, isResolved } = usePricingCurrency();

    const proSavingsNGN = (PLAN_MONTHLY_PRICE.pro.NGN * 12) - PLAN_YEARLY_PRICE.pro.NGN;
    const proSavingsUSD = (PLAN_MONTHLY_PRICE.pro.USD * 12) - PLAN_YEARLY_PRICE.pro.USD;
    const growthSavingsNGN = (PLAN_MONTHLY_PRICE.growth.NGN * 12) - PLAN_YEARLY_PRICE.growth.NGN;
    const growthSavingsUSD = (PLAN_MONTHLY_PRICE.growth.USD * 12) - PLAN_YEARLY_PRICE.growth.USD;
    const bizSavingsNGN = (PLAN_MONTHLY_PRICE.business.NGN * 12) - PLAN_YEARLY_PRICE.business.NGN;
    const bizSavingsUSD = (PLAN_MONTHLY_PRICE.business.USD * 12) - PLAN_YEARLY_PRICE.business.USD;

    const handlePlanClick = (planName: 'Pro' | 'Growth' | 'Business') => {
        try {
            track('pricing_plan_clicked', {
                plan: planName,
                cycle: billingCycle,
            });
            const planKey = planName.toLowerCase() as 'pro' | 'growth' | 'business';
            const value =
                billingCycle === 'monthly'
                    ? PLAN_MONTHLY_PRICE[planKey][currency]
                    : PLAN_YEARLY_PRICE[planKey][currency];
            trackMetaInitiateCheckout({
                plan: planName,
                cycle: billingCycle,
                value,
                currency,
            });
        } catch (err) {
            console.error('Tracking failed:', err);
        }
    };

    return (
        <div className="w-full">
            {/* Clean 14-Day Free Pro Trial Banner */}
            <div className="mb-8 rounded-2xl border-2 border-dashed border-primary/35 bg-[#FFF7ED] px-6 py-4 flex flex-col sm:flex-row items-center justify-between gap-4">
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

            <div className="flex flex-col justify-center items-center gap-3 mb-12">
                {/* Billing Toggle */}
                <div className="inline-flex items-center p-1 bg-neutral-100/80 border-2 border-dashed border-neutral-200 rounded-xl">
                    <button
                        onClick={() => setBillingCycle('monthly')}
                        className={`px-8 py-2.5 text-sm font-semibold rounded-lg transition-all duration-200 ${billingCycle === 'monthly' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}
                    >
                        {t('pricing.monthly')}
                    </button>
                    <button
                        onClick={() => setBillingCycle('yearly')}
                        className={`px-8 py-2.5 text-sm font-semibold rounded-lg transition-all duration-200 ${billingCycle === 'yearly' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}
                    >
                        {t('pricing.yearly')}
                    </button>
                </div>
                {billingCycle === 'yearly' && (
                    <div className="text-sm text-emerald-600 font-bold">
                        {t('pricing.twoMonthsFree')}
                    </div>
                )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-8 items-stretch">
                {/* Pro Plan */}
                <div className="relative flex flex-col p-8 bg-white border-2 border-dashed border-slate-200 rounded-xl shadow-sm">
                    <h3 className="text-lg font-semibold leading-5 text-slate-900">{t('pricing.proName')}</h3>
                    <p className="mt-3 text-slate-600 text-sm">{t('pricing.proDesc')}</p>

                    <div className="mt-5">
                        {!isResolved ? (
                            <span className="inline-block h-10 w-36 rounded-md bg-slate-100 animate-pulse align-middle" aria-label="Loading regional price" />
                        ) : (
                            <>
                                <span className="text-4xl font-bold tracking-tight text-slate-900">
                                    {currency === 'NGN'
                                        ? (billingCycle === 'monthly' ? `₦${PLAN_MONTHLY_PRICE.pro.NGN.toLocaleString()}` : `₦${PLAN_YEARLY_PRICE.pro.NGN.toLocaleString()}`)
                                        : (billingCycle === 'monthly' ? `$${PLAN_MONTHLY_PRICE.pro.USD}` : `$${PLAN_YEARLY_PRICE.pro.USD}`)}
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
                    <ul className="mt-6 space-y-3.5 text-sm text-slate-700 flex-1">
                        <li className="flex items-start gap-3"><Check className="h-5 w-5 text-primary shrink-0 mt-0.5" /> {t('pricing.proF1')}</li>
                        <li className="flex items-start gap-3 font-semibold"><Check className="h-5 w-5 text-primary shrink-0 mt-0.5" /> {t('pricing.proF2')}</li>
                        <li className="flex items-start gap-3"><Check className="h-5 w-5 text-primary shrink-0 mt-0.5" /> {t('pricing.proF3')}</li>
                        <li className="flex items-start gap-3"><Check className="h-5 w-5 text-primary shrink-0 mt-0.5" /> {t('pricing.proF4')}</li>
                        <li className="flex items-start gap-3"><Check className="h-5 w-5 text-primary shrink-0 mt-0.5" /> {t('pricing.proF5')}</li>
                        <li className="flex items-start gap-3"><Check className="h-5 w-5 text-primary shrink-0 mt-0.5" /> {t('pricing.proF6')}</li>
                        <li className="flex items-start gap-3"><Check className="h-5 w-5 text-primary shrink-0 mt-0.5" /> {t('pricing.proF7')}</li>
                        <li className="flex items-start gap-3"><Check className="h-5 w-5 text-primary shrink-0 mt-0.5" /> {t('pricing.proF8')}</li>
                        <li className="flex items-start gap-3"><Check className="h-5 w-5 text-primary shrink-0 mt-0.5" /> {t('pricing.proF9')}</li>
                        <li className="flex items-start gap-3"><Check className="h-5 w-5 text-primary shrink-0 mt-0.5" /> {t('pricing.proF11')}</li>
                    </ul>
                    <div className="mt-auto pt-6">
                        <Button asChild size="lg" variant="outline" className="w-full border-slate-300 hover:border-primary">
                            <Link href="/signup" onClick={() => handlePlanClick('Pro')}>{t('pricing.ctaPro')}</Link>
                        </Button>
                    </div>
                </div>

                {/* Growth Plan (Most Popular) */}
                <div className="relative flex flex-col p-8 bg-white border-2 border-dashed border-primary rounded-xl shadow-2xl shadow-primary/10">
                    <p className="absolute top-0 -translate-y-1/2 bg-primary text-white px-3.5 py-1 text-xs font-bold tracking-wide rounded-full shadow-sm">
                        ★ {t('pricing.mostPopular')}
                    </p>
                    <h3 className="text-lg font-semibold leading-5 text-slate-900">{t('pricing.growthName')}</h3>
                    <p className="mt-3 text-slate-600 text-sm">{t('pricing.growthDesc')}</p>

                    <div className="mt-5">
                        {!isResolved ? (
                            <span className="inline-block h-10 w-36 rounded-md bg-slate-100 animate-pulse align-middle" aria-label="Loading regional price" />
                        ) : (
                            <>
                                <span className="text-4xl font-bold tracking-tight text-slate-900">
                                    {currency === 'NGN'
                                        ? (billingCycle === 'monthly' ? `₦${PLAN_MONTHLY_PRICE.growth.NGN.toLocaleString()}` : `₦${PLAN_YEARLY_PRICE.growth.NGN.toLocaleString()}`)
                                        : (billingCycle === 'monthly' ? `$${PLAN_MONTHLY_PRICE.growth.USD}` : `$${PLAN_YEARLY_PRICE.growth.USD}`)}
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
                    <ul className="mt-6 space-y-3.5 text-sm text-slate-700 flex-1">
                        <li className="flex items-start gap-3 font-semibold text-slate-900"><Check className="h-5 w-5 text-primary shrink-0 mt-0.5" /> {t('pricing.growthF1')}</li>
                        <li className="flex items-start gap-3 font-semibold"><Check className="h-5 w-5 text-primary shrink-0 mt-0.5" /> {t('pricing.growthF12')}</li>
                        <li className="flex items-start gap-3 font-semibold"><Check className="h-5 w-5 text-primary shrink-0 mt-0.5" /> {t('pricing.growthF2')}</li>
                        <li className="flex items-start gap-3"><Check className="h-5 w-5 text-primary shrink-0 mt-0.5" /> {t('pricing.growthF3')}</li>
                        <li className="flex items-start gap-3 font-semibold"><Check className="h-5 w-5 text-primary shrink-0 mt-0.5" /> {t('pricing.growthF11')}</li>
                        <li className="flex items-start gap-3"><Check className="h-5 w-5 text-primary shrink-0 mt-0.5" /> {t('pricing.growthF4')}</li>
                        <li className="flex items-start gap-3"><Check className="h-5 w-5 text-primary shrink-0 mt-0.5" /> {t('pricing.growthF5')}</li>
                        <li className="flex items-start gap-3"><Check className="h-5 w-5 text-primary shrink-0 mt-0.5" /> {t('pricing.growthF6')}</li>
                        <li className="flex items-start gap-3"><Check className="h-5 w-5 text-primary shrink-0 mt-0.5" /> {t('pricing.growthF7')}</li>
                        <li className="flex items-start gap-3"><Check className="h-5 w-5 text-primary shrink-0 mt-0.5" /> {t('pricing.growthF8')}</li>
                        <li className="flex items-start gap-3"><Check className="h-5 w-5 text-primary shrink-0 mt-0.5" /> {t('pricing.growthF9')}</li>
                        <li className="flex items-start gap-3 font-semibold"><Check className="h-5 w-5 text-primary shrink-0 mt-0.5" /> {t('pricing.growthF10')}</li>
                    </ul>
                    <div className="mt-auto pt-6">
                        <Button asChild size="lg" className="w-full">
                            <Link href="/signup" onClick={() => handlePlanClick('Growth')}>{t('pricing.ctaGrowth')}</Link>
                        </Button>
                    </div>
                </div>

                {/* Business Plan */}
                <div className="relative flex flex-col p-8 bg-white border-2 border-dashed border-slate-200 rounded-xl shadow-sm">
                    <h3 className="text-lg font-semibold leading-5 text-slate-900">{t('pricing.bizName')}</h3>
                    <p className="mt-3 text-slate-600 text-sm">{t('pricing.bizDesc')}</p>

                    <div className="mt-5">
                        {!isResolved ? (
                            <span className="inline-block h-10 w-36 rounded-md bg-slate-100 animate-pulse align-middle" aria-label="Loading regional price" />
                        ) : (
                            <>
                                <span className="text-4xl font-bold tracking-tight text-slate-900">
                                    {currency === 'NGN'
                                        ? (billingCycle === 'monthly' ? `₦${PLAN_MONTHLY_PRICE.business.NGN.toLocaleString()}` : `₦${PLAN_YEARLY_PRICE.business.NGN.toLocaleString()}`)
                                        : (billingCycle === 'monthly' ? `$${PLAN_MONTHLY_PRICE.business.USD}` : `$${PLAN_YEARLY_PRICE.business.USD}`)}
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
                    <ul className="mt-6 space-y-3.5 text-sm text-slate-700 flex-1">
                        <li className="flex items-start gap-3 font-semibold text-slate-900"><Check className="h-5 w-5 text-primary shrink-0 mt-0.5" /> {t('pricing.bizF1')}</li>
                        <li className="flex items-start gap-3 font-semibold"><Check className="h-5 w-5 text-primary shrink-0 mt-0.5" /> {t('pricing.bizF2')}</li>
                        <li className="flex items-start gap-3"><Check className="h-5 w-5 text-primary shrink-0 mt-0.5" /> {t('pricing.bizF3')}</li>
                        <li className="flex items-start gap-3"><Check className="h-5 w-5 text-primary shrink-0 mt-0.5" /> {t('pricing.bizF4')}</li>
                        <li className="flex items-start gap-3"><Check className="h-5 w-5 text-primary shrink-0 mt-0.5" /> {t('pricing.bizF5')}</li>
                        <li className="flex items-start gap-3"><Check className="h-5 w-5 text-primary shrink-0 mt-0.5" /> {t('pricing.bizF6')}</li>
                        <li className="flex items-start gap-3 font-semibold text-primary"><Check className="h-5 w-5 text-primary shrink-0 mt-0.5" /> {t('pricing.bizF7')}</li>
                        <li className="flex items-start gap-3"><Check className="h-5 w-5 text-primary shrink-0 mt-0.5" /> {t('pricing.bizF8')}</li>
                        <li className="flex items-start gap-3"><Check className="h-5 w-5 text-primary shrink-0 mt-0.5" /> {t('pricing.bizF9')}</li>
                        <li className="flex items-start gap-3"><Check className="h-5 w-5 text-primary shrink-0 mt-0.5" /> {t('pricing.bizF10')}</li>
                    </ul>
                    <div className="mt-auto pt-6">
                        <Button asChild size="lg" variant="outline" className="w-full border-slate-300 hover:border-primary">
                            <Link href="/signup" onClick={() => handlePlanClick('Business')}>{t('pricing.ctaBiz')}</Link>
                        </Button>
                    </div>
                </div>
            </div>

            <p className="text-center text-xs text-slate-500 mt-8">
                {t('pricing.multiMonthNote')}
            </p>
        </div>
    );
}
