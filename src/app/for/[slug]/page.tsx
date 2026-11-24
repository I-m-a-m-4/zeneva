'use client';

import React, { useEffect, useState } from 'react';
import { useParams, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { ShieldCheck, TrendingUp, Layers, ArrowRight, CheckCircle2, MessageSquare } from 'lucide-react';

function formatNgn(amount: number): string {
  return `₦${Math.round(amount).toLocaleString()}`;
}

function prettifySlug(slug: string): string {
  return slug
    .replace(/^(pharmacy_chains|supermarkets_grocers|wholesale_distributors|electronics_gadgets|fashion_boutiques|private_schools_academies)_/i, '')
    .replace(/[_-]+/g, ' ')
    .replace(/\b(?:com ng|com|ng|org|net)\b/gi, '')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

export default function ProspectAuditMicroPage() {
  const params = useParams();
  const searchParams = useSearchParams();
  const rawSlug = String(params?.slug || 'your-store');
  const companyName = searchParams.get('company') || prettifySlug(rawSlug) || 'Your Store';
  const sector = searchParams.get('sector') || 'Retail';

  const [branches, setBranches] = useState(2);
  const [monthlyRevM, setMonthlyRevM] = useState(12); // ₦12M/mo default
  const [shrinkagePct, setShrinkagePct] = useState(2.5);

  const monthlyLeakNgn = monthlyRevM * 1_000_000 * (shrinkagePct / 100);
  const annualLeakNgn = monthlyLeakNgn * 12;

  useEffect(() => {
    fetch('/api/gtm/intent', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ slug: rawSlug, company: companyName, event: 'page_view' }),
    }).catch(() => {});
  }, [rawSlug, companyName]);

  const handleCtaClick = (channel: string) => {
    fetch('/api/gtm/intent', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        slug: rawSlug,
        company: companyName,
        event: `cta_${channel}`,
        estimatedLeakage: Math.round(monthlyLeakNgn),
      }),
    }).catch(() => {});
  };

  const whatsappPrefill = encodeURIComponent(
    `Hi Bello, I just checked the Zeneva audit page for ${companyName}. Interested in seeing the 2-minute walkthrough on stopping till leakage and live multi-branch profit tracking.`,
  );

  return (
    <div className="min-h-screen bg-[#F9F8F6] text-slate-900 font-jakarta tracking-[-0.015em] antialiased">
      <header className="max-w-4xl mx-auto px-6 py-6 flex items-center justify-between">
        <Link href="/" className="flex items-center gap-2 font-extrabold text-lg tracking-tight">
          <span className="w-7 h-7 rounded-lg bg-[#F47125] text-white flex items-center justify-center text-xs">Z</span>
          <span>Zeneva</span>
        </Link>
        <span className="text-xs font-mono text-slate-500 px-2.5 py-1 rounded-full bg-white border border-slate-200">
          Prepared for {companyName}
        </span>
      </header>

      <main className="max-w-4xl mx-auto px-6 pb-20 pt-4 space-y-10">
        {/* Hero */}
        <section className="space-y-4">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-orange-50 border border-orange-200 text-orange-700 text-xs font-bold">
            <span>60-Second Profit &amp; Shrinkage Snapshot</span>
            <span>&bull;</span>
            <span>{sector}</span>
          </div>
          <h1 className="text-3xl sm:text-4xl font-extrabold text-slate-900 leading-tight tracking-tight">
            How <span className="text-[#F47125]">{companyName}</span> can stop silent cashier &amp; stock leakage in 1 afternoon
          </h1>
          <p className="text-sm sm:text-base text-slate-600 max-w-2xl leading-relaxed">
            Zeneva is a modern cloud-synced Retail Operating System (with seamless offline continuity built in) engineered for Nigerian storefronts—giving owners live daily net profit, Blind Shift Balancing, expiry/dead-stock alerts, and 3-minute AI Excel migration.
          </p>
        </section>

        {/* Interactive Monthly Leakage Estimator */}
        <section className="p-6 sm:p-8 bg-white border-2 border-dashed border-slate-200 rounded-2xl shadow-xs space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 pb-4">
            <div>
              <h2 className="text-base font-extrabold text-slate-900">Estimate Hidden Monthly Profit Leakage</h2>
              <p className="text-xs text-slate-500">Adjust the sliders to match {companyName}&apos;s approximate monthly volume.</p>
            </div>
            <div className="text-right">
              <p className="text-[11px] uppercase font-bold text-slate-400">Est. Recoverable Margin</p>
              <p className="text-2xl font-mono font-extrabold text-[#F47125]">{formatNgn(monthlyLeakNgn)}/mo</p>
              <p className="text-[11px] font-mono text-slate-400">{formatNgn(annualLeakNgn)} / year</p>
            </div>
          </div>

          <div className="grid sm:grid-cols-3 gap-6 text-xs">
            <div className="space-y-2">
              <div className="flex justify-between font-bold">
                <span>Counters / Branches</span>
                <span className="font-mono text-[#F47125]">{branches}</span>
              </div>
              <input
                type="range"
                min={1}
                max={20}
                value={branches}
                onChange={(e) => setBranches(Number(e.target.value))}
                className="w-full accent-[#F47125]"
              />
            </div>

            <div className="space-y-2">
              <div className="flex justify-between font-bold">
                <span>Monthly Revenue</span>
                <span className="font-mono text-[#F47125]">₦{monthlyRevM}M</span>
              </div>
              <input
                type="range"
                min={2}
                max={100}
                step={2}
                value={monthlyRevM}
                onChange={(e) => setMonthlyRevM(Number(e.target.value))}
                className="w-full accent-[#F47125]"
              />
            </div>

            <div className="space-y-2">
              <div className="flex justify-between font-bold">
                <span>Est. Shrinkage / Expiry</span>
                <span className="font-mono text-[#F47125]">{shrinkagePct.toFixed(1)}%</span>
              </div>
              <input
                type="range"
                min={0.5}
                max={6}
                step={0.5}
                value={shrinkagePct}
                onChange={(e) => setShrinkagePct(Number(e.target.value))}
                className="w-full accent-[#F47125]"
              />
            </div>
          </div>

          <div className="grid sm:grid-cols-3 gap-4 pt-2">
            {[
              {
                icon: ShieldCheck,
                title: 'Blind Shift Balancing',
                desc: 'Cashiers declare physical cash & transfers before seeing system totals—catching skimming & voids automatically.',
              },
              {
                icon: TrendingUp,
                title: 'Live Owner Margin Radar',
                desc: 'See exact daily net profit, slow-moving stock, and batch expiry alerts from your phone in real time.',
              },
              {
                icon: Layers,
                title: '3-Minute Excel Migration',
                desc: 'Upload your existing Excel sheet or supplier invoices—Zeneva AI builds your full catalog automatically.',
              },
            ].map((item, i) => (
              <div key={i} className="p-4 rounded-xl bg-slate-50 border border-slate-100 space-y-1.5">
                <item.icon className="w-5 h-5 text-[#F47125]" />
                <h3 className="font-bold text-xs text-slate-900">{item.title}</h3>
                <p className="text-[11px] text-slate-500 leading-relaxed">{item.desc}</p>
              </div>
            ))}
          </div>

          {/* CTAs */}
          <div className="flex flex-col sm:flex-row items-center gap-3 pt-2">
            <a
              href={`https://wa.me/2348064920042?text=${whatsappPrefill}`}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => handleCtaClick('whatsapp')}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-6 py-3 rounded-xl bg-[#059669] hover:bg-[#047857] text-white font-bold text-xs shadow-sm transition-all"
            >
              <MessageSquare className="w-4 h-4" />
              <span>Chat on WhatsApp with Bello (2-Min Demo)</span>
            </a>
            <Link
              href={`/signup?ref_lead=${encodeURIComponent(rawSlug)}&utm_source=zengtm_audit`}
              onClick={() => handleCtaClick('signup')}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-6 py-3 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-bold text-xs transition-all"
            >
              <span>Try Free Sandbox Account</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>
          <p className="text-[11px] text-slate-400 flex items-center gap-1.5">
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
            No credit card required &bull; Free 3-minute catalog import for {companyName}
          </p>
        </section>
      </main>
    </div>
  );
}

