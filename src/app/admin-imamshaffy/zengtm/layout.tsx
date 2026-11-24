import * as React from 'react';
import { Geist } from 'next/font/google';

const geist = Geist({
  subsets: ['latin'],
  weight: ['400', '500', '600'],
  variable: '--font-zengtm-sans',
  display: 'swap',
});

export default function ZenGtmLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className={`${geist.variable} ${geist.className} zengtm-type`}>
      <style>{`
        :root {
          --font-zengtm-sans: ${geist.style.fontFamily};
        }
        .zengtm-type {
          font-family: var(--font-zengtm-sans), ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, "Noto Sans", sans-serif;
          font-synthesis-weight: none;
          font-feature-settings: "cv02", "cv03", "cv04", "cv11";
        }
      `}</style>
      {children}
    </div>
  );
}

