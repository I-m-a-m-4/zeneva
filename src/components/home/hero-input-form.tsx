'use client';

import * as React from 'react';
import { useState, useEffect, useMemo } from 'react';
import { useRouter } from 'next/navigation';
import { MessageCircle } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { useI18n } from '@/context/i18n-context';
import { appendAttributionToHref, trackMetaContact } from '@/lib/meta-pixel';

export function HeroInputForm() {
    const router = useRouter();
    const { t, locale } = useI18n();
    const [email, setEmail] = useState('');
    const [placeholder, setPlaceholder] = useState('');
    const [phraseIndex, setPhraseIndex] = useState(0);
    const [isDeleting, setIsDeleting] = useState(false);
    const [charIndex, setCharIndex] = useState(0);

    const phrases = useMemo(() => [
        t('landing.heroEmailPlaceholder'),
        t('landing.heroPhrase2'),
        t('landing.heroPhrase3'),
        t('landing.heroPhrase4'),
    ], [t]);

    // Restart the typewriter cleanly when the language changes, otherwise
    // charIndex can point past the end of the new (shorter) phrase.
    useEffect(() => {
        setPhraseIndex(0);
        setCharIndex(0);
        setIsDeleting(false);
        setPlaceholder('');
    }, [locale]);

    useEffect(() => {
        const timeout = setTimeout(() => {
            const currentPhrase = phrases[phraseIndex] ?? '';

            if (!isDeleting && charIndex < currentPhrase.length) {
                setPlaceholder(currentPhrase.substring(0, charIndex + 1));
                setCharIndex(prev => prev + 1);
            } else if (isDeleting && charIndex > 0) {
                setPlaceholder(currentPhrase.substring(0, charIndex - 1));
                setCharIndex(prev => prev - 1);
            } else if (!isDeleting && charIndex === currentPhrase.length) {
                setTimeout(() => setIsDeleting(true), 2000);
            } else {
                setIsDeleting(false);
                setPhraseIndex((prev) => (prev + 1) % phrases.length);
                setCharIndex(0);
            }
        }, isDeleting ? 40 : 80);

        return () => clearTimeout(timeout);
    }, [charIndex, isDeleting, phraseIndex, phrases]);

    const handleSubmit = (e: React.FormEvent) => {
        e.preventDefault();
        const trimmed = email.trim();
        const baseHref = trimmed ? `/signup?email=${encodeURIComponent(trimmed)}` : '/signup';
        router.push(appendAttributionToHref(baseHref));
    };

    return (
        <div className="w-full max-w-md mx-auto lg:mx-0">
            <form onSubmit={handleSubmit} className="flex flex-col sm:flex-row w-full gap-2 items-stretch">
                <Input
                    type="email"
                    placeholder={placeholder || t('landing.heroEmailPlaceholder')}
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    aria-label={t('landing.heroEmailAria')}
                    className="
                        !h-auto
                        !min-h-[3.5rem]
                        sm:!min-h-[4rem]
                        !py-3
                        !leading-tight
                        placeholder-slate-400
                        focus:outline-none
                        focus:ring-2 focus:ring-primary/20
                        focus:border-primary
                        transition-all
                        text-base
                        text-slate-900
                        tracking-tight
                        font-dm-sans
                        bg-white
                        border border-slate-200
                        rounded-md
                        px-4
                        shadow-sm
                        flex-1
                        w-full
                        sm:w-auto
                    "
                />

                <div className="cta-buttons-container flex gap-4 rounded-md items-center justify-center shrink-0">
                    <div className="inline-block rounded-md h-full w-full sm:w-auto">
                        <div className="codepen-button rounded-md h-full w-full sm:w-auto">
                            <button type="submit" className="h-full w-full block cursor-pointer">
                                <span className="flex items-center justify-center w-full text-center bg-[#1e293b] text-white hover:bg-[#0f172a] transition-colors text-sm font-semibold tracking-wide font-dm-sans rounded-md py-3.5 sm:py-2 px-5 shadow-sm whitespace-nowrap h-full min-h-[3.5rem] sm:min-h-[4rem] leading-tight">
                                    {t('landing.heroGetStarted')}
                                </span>
                            </button>
                        </div>
                    </div>
                </div>
            </form>

            <div className="mt-2.5 flex flex-wrap items-center justify-center lg:justify-start gap-x-2.5 gap-y-1 text-[11px] sm:text-xs text-slate-500 font-medium tracking-tight">
                <span className="flex items-center gap-1 text-emerald-600 font-semibold">
                    <svg className="w-3.5 h-3.5 text-emerald-600 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth="2.5"><path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7"></path></svg>
                    14-Day Free Pro Trial
                </span>
                <span className="text-slate-300">•</span>
                <span>No card needed</span>
                <span className="text-slate-300">•</span>
                <span>Setup in 2 mins</span>
            </div>

            <div className="mt-3.5 flex items-center justify-center lg:justify-start">
                <a
                    href="https://wa.me/2349064233805?text=Hello%20Zeneva!%20I%20saw%20your%20POS%20system%20and%20I%27d%20like%20a%20quick%20demo%20for%20my%20store."
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => trackMetaContact({ channel: 'whatsapp', source: 'hero_whatsapp_cta' })}
                    className="inline-flex items-center gap-2 text-xs sm:text-sm font-semibold text-emerald-700 hover:text-emerald-800 bg-emerald-50/90 hover:bg-emerald-100/80 border border-emerald-200/90 rounded-full px-3.5 py-1.5 transition-colors shadow-sm"
                >
                    <MessageCircle className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                    <span>Prefer WhatsApp? Chat for a 2-min live demo</span>
                </a>
            </div>
        </div>
    );
}
