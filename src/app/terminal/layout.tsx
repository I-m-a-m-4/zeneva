import { Metadata } from 'next';

// page.tsx is a client component, so its metadata has to live here. Without
// this the page inherited the homepage title and description verbatim, which
// made a product landing page look like a duplicate of "/" to a crawler.
export const metadata: Metadata = {
  title: 'Zeneva Terminal | Shared Bank Alerts for Retail Staff',
  description:
    'Let multiple staff receive bank transfer alerts and confirm customer payments instantly — without sharing your account balance. Zeneva Terminal cuts queue time at the counter.',
  alternates: { canonical: '/terminal' },
  openGraph: {
    title: 'Zeneva Terminal | Shared Bank Alerts for Retail Staff',
    description:
      'Staff confirm bank transfers at the counter without calling you or seeing your balance.',
    url: 'https://zeneva.space/terminal',
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Zeneva Terminal | Shared Bank Alerts for Retail Staff',
    description:
      'Staff confirm bank transfers at the counter without calling you or seeing your balance.',
  },
};

const terminalJsonLd = {
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type': 'WebPage',
      '@id': 'https://zeneva.space/terminal#webpage',
      url: 'https://zeneva.space/terminal',
      name: 'Zeneva Terminal | Shared Bank Alerts for Retail Staff',
      isPartOf: { '@id': 'https://zeneva.space/#website' },
      publisher: { '@id': 'https://zeneva.space/#organization' },
      mainEntity: { '@id': 'https://zeneva.space/terminal#product' },
    },
    {
      '@type': 'SoftwareApplication',
      '@id': 'https://zeneva.space/terminal#product',
      name: 'Zeneva Terminal',
      applicationCategory: 'FinanceApplication',
      operatingSystem: 'Windows, macOS, Android, iOS, Web',
      url: 'https://zeneva.space/terminal',
      description:
        'Shared bank transfer confirmation terminal for Nigerian retail staff. Dedicated virtual account alerts appear directly on up to 5 staff registers without exposing the business account balance.',
      creator: { '@id': 'https://zeneva.space/#organization' },
      isPartOf: { '@id': 'https://zeneva.space/#software' },
      featureList: [
        'Instant shared bank transfer payment alerts for up to 5 staff members',
        'Hides owner bank account balance from counter staff',
        'Anti-fake-alert verification tied directly to bank settlement feeds',
        'Automatic T+1 next-business-day settlement to your business bank account',
      ],
    },
    {
      '@type': 'FAQPage',
      '@id': 'https://zeneva.space/terminal#faq',
      mainEntity: [
        {
          '@type': 'Question',
          name: 'What is the transaction charge on my terminal Account?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: '₦50 - For transactions below ₦1000, ₦75 - For transactions below ₦5000, ₦100 - For transactions from ₦5000 & above.',
          },
        },
        {
          '@type': 'Question',
          name: 'What would my Zeneva Terminal account name be?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: 'It will have your business name and Zeneva.',
          },
        },
        {
          '@type': 'Question',
          name: 'How many staff can I add to my terminal?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: 'You can add up to 5 staff.',
          },
        },
        {
          '@type': 'Question',
          name: 'Will my staff be able to see my account balance?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: 'No. They will only be able to see the amount sent per time.',
          },
        },
        {
          '@type': 'Question',
          name: 'Can I remove a staff I have added before?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: 'Yes and they will stop receiving payment alerts for your business.',
          },
        },
        {
          '@type': 'Question',
          name: 'How long does it take for payments to reflect in my account?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: 'Payments reflect in your Terminal account immediately. You receive the settlement automatically in your business bank account the next business day (T+1). Weekend transactions (Friday – Sunday) are settled on Monday morning.',
          },
        },
        {
          '@type': 'Question',
          name: 'Do I have to use Zeneva Terminal?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: 'No, Zeneva Terminal is completely optional. You can use Zeneva POS for standard cash, card, and manual bank transfer sales. However, if you want automated confirmation and to protect your business from employee theft or fake alerts, you can choose to activate it anytime.',
          },
        },
      ],
    },
    {
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Home', item: 'https://zeneva.space' },
        { '@type': 'ListItem', position: 2, name: 'Zeneva Terminal', item: 'https://zeneva.space/terminal' },
      ],
    },
  ],
};

export default function TerminalLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(terminalJsonLd) }}
      />
      {children}
    </>
  );
}
