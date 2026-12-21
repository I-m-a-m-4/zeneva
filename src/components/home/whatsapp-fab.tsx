'use client';

import { useI18n } from '@/context/i18n-context';
import { trackMetaContact } from '@/lib/meta-pixel';

const WHATSAPP_HREF =
  "https://wa.me/2349064233805?text=Hello%20Zeneva!%20I%20saw%20your%20POS%20system%20and%20I%27d%20like%20a%20quick%20demo%20for%20my%20store.";

/**
 * The floating WhatsApp button with circular orbiting CTA copy, split out of
 * the landing page so it can call `useI18n` and fire client click tracking
 * while keeping `src/app/page.tsx` a server component.
 */
export default function WhatsappFab() {
  const { t } = useI18n();

  return (
    <a
      href={WHATSAPP_HREF}
      target="_blank"
      rel="noopener noreferrer"
      onClick={() => trackMetaContact({ channel: 'whatsapp', source: 'floating_whatsapp_fab' })}
      aria-label={`${t('landing.whatsappAria')} — Prefer WhatsApp? Chat for a 2-min live demo`}
      title="Prefer WhatsApp? Chat for a 2-min live demo"
      className="fixed bottom-4 right-4 sm:bottom-6 sm:right-6 z-50 group flex items-center justify-center w-[114px] h-[114px] sm:w-[126px] sm:h-[126px] rounded-full bg-white/95 backdrop-blur-md border border-emerald-200/90 shadow-[0_10px_30px_rgba(15,23,42,0.16)] hover:shadow-[0_14px_36px_rgba(37,211,102,0.28)] transition-all duration-300 hover:scale-105 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-2"
    >
      {/* Circular orbiting CTA text */}
      <svg
        viewBox="0 0 140 140"
        aria-hidden="true"
        className="absolute inset-0 w-full h-full animate-[spin_20s_linear_infinite] group-hover:[animation-play-state:paused] motion-reduce:animate-none pointer-events-none select-none"
      >
        <defs>
          <path
            id="whatsapp-demo-circle"
            d="M 70,70 m -49.5,0 a 49.5,49.5 0 1,1 99,0 a 49.5,49.5 0 1,1 -99,0"
          />
        </defs>
        <text
          fill="#065f46"
          fontSize="9.2"
          fontWeight="700"
          letterSpacing="0.55"
          className="font-dm-sans uppercase"
        >
          <textPath
            href="#whatsapp-demo-circle"
            startOffset="0%"
            textLength="302"
            lengthAdjust="spacing"
          >
            PREFER WHATSAPP? • CHAT FOR A 2-MIN LIVE DEMO •
          </textPath>
        </text>
      </svg>

      {/* Center WhatsApp Icon Button */}
      <span
        className="relative z-10 w-14 h-14 sm:w-[60px] sm:h-[60px] rounded-full bg-[#25D366] flex items-center justify-center shadow-md transition-transform duration-200 group-hover:scale-105 animate-[whatsapp-pulse_2.4s_infinite] group-hover:[animation-play-state:paused]"
      >
        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" className="w-7 h-7 sm:w-8 sm:h-8" aria-hidden="true">
          <path
            d="M19.11 17.205c-.372 0-1.088 1.39-1.518 1.39a.63.63 0 0 1-.315-.1c-.802-.402-1.504-.817-2.163-1.447-.545-.516-1.146-1.29-1.46-1.963a.426.426 0 0 1-.073-.215c0-.33.99-.945.99-1.49 0-.143-.73-2.09-.832-2.335-.143-.372-.214-.487-.6-.487-.187 0-.36-.043-.53-.043-.302 0-.53.115-.746.315-.688.645-1.032 1.318-1.06 2.264v.114c-.015.99.472 1.977 1.017 2.78 1.23 1.82 2.506 3.41 4.554 4.34.616.287 2.035.888 2.722.888.817 0 2.15-.515 2.478-1.318.13-.33.244-.73.244-1.088 0-.058 0-.144-.03-.215-.1-.172-2.434-1.39-2.678-1.39zm-2.908 7.593c-1.747 0-3.48-.53-4.942-1.49L7.793 24.41l1.132-3.337a8.955 8.955 0 0 1-1.72-5.272c0-4.955 4.04-8.995 8.997-8.995S25.2 10.845 25.2 15.8c0 4.958-4.04 8.998-8.998 8.998zm0-19.798c-5.96 0-10.8 4.842-10.8 10.8 0 1.964.53 3.898 1.546 5.574L5 27.176l5.974-1.92a10.807 10.807 0 0 0 16.03-9.455c0-5.958-4.842-10.8-10.802-10.8z"
            fillRule="evenodd"
            fill="#ffffff"
          />
        </svg>
      </span>
    </a>
  );
}
