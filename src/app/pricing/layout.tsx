import { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Pricing Plans | Zeneva Retail OS',
  description: 'Start with a free 14-day Pro trial (no card required), then choose Pro (₦13,000/mo), Growth (₦22,000/mo), or Business (₦33,000/mo). Transparent retail POS & inventory pricing.',
  alternates: {
    canonical: '/pricing'
  },
  openGraph: {
    title: 'Zeneva Pricing - Pro, Growth & Business Plans for Modern Retailers',
    description: 'Every new store starts with a free 14-day Pro trial. Scale effortlessly across Pro, Growth (multi-branch), and Business (unlimited).',
  }
};

export default function PricingLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return <>{children}</>;
}
