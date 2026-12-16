'use client';

import * as React from 'react';
import { MessageCircle } from 'lucide-react';
import { trackMetaContact } from '@/lib/meta-pixel';
import { cn } from '@/lib/utils';

const DEFAULT_WA_TEXT =
  "Hello Zeneva! I saw your POS system and I'd like a quick 2-minute demo for my store.";

export function WhatsappCtaLink({
  source,
  label = 'Chat on WhatsApp',
  message = DEFAULT_WA_TEXT,
  className,
}: {
  source: string;
  label?: string;
  message?: string;
  className?: string;
}) {
  const href = `https://wa.me/2349064233805?text=${encodeURIComponent(message)}`;
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      onClick={() => trackMetaContact({ channel: 'whatsapp', source })}
      className={cn(
        'inline-flex items-center justify-center gap-2 rounded-md border border-emerald-600/30 bg-emerald-50/90 px-4 py-2.5 text-sm font-semibold text-emerald-800 hover:bg-emerald-100 transition-colors',
        className
      )}
    >
      <MessageCircle className="w-4 h-4 text-emerald-600 shrink-0" />
      <span>{label}</span>
    </a>
  );
}
