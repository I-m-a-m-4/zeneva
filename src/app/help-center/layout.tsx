import { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Support & Help Center | Zeneva Retail OS',
  description: 'Get the support you need to run your retail business efficiently. Access documentation, tutorials, and common FAQ for the Zeneva platform.',
  alternates: {
    canonical: '/help-center'
  },
  openGraph: {
    title: 'Zeneva Help Center - Resources for Retail Success',
    description: 'Need help with Zeneva? Our support team and documentation are here to guide you through inventory management, POS setup, and more.',
    url: 'https://zeneva.space/help-center',
    type: 'website',
  }
};

const helpCenterJsonLd = {
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type': 'CollectionPage',
      '@id': 'https://zeneva.space/help-center#webpage',
      url: 'https://zeneva.space/help-center',
      name: 'Support & Help Center | Zeneva Retail OS',
      description:
        'Official documentation and frequently asked questions covering getting started, offline POS, inventory & stock, Zen AI & reports, team permissions, and billing.',
      isPartOf: { '@id': 'https://zeneva.space/#website' },
      about: { '@id': 'https://zeneva.space/#software' },
      publisher: { '@id': 'https://zeneva.space/#organization' },
    },
    {
      '@type': 'FAQPage',
      '@id': 'https://zeneva.space/help-center#faq',
      mainEntity: [
        {
          '@type': 'Question',
          name: 'What do I need to run Zeneva?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: 'A computer or phone, and nothing else. There is no server to install and no hardware you have to buy from us. Zeneva runs on Windows or macOS (native desktop app), Android or iOS, and any modern web browser. A thermal receipt printer and barcode scanner are optional.',
          },
        },
        {
          '@type': 'Question',
          name: 'Does Zeneva really work with no internet?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: 'Yes, and this is the part the whole product is designed around. Your catalogue and customers are mirrored to a local database on the device, so searching and selling read from your own drive rather than from the network. Sales, stock changes and customer edits are written to an ordered queue and uploaded when a connection returns, in the same order you made them.',
          },
        },
        {
          '@type': 'Question',
          name: 'Can I bring in the catalogue I already have in a spreadsheet?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: 'Yes. Inventory supports bulk CSV import and export. Export once to see the exact column layout, paste your existing rows into that shape, and import it back. The same route works for bulk price changes later — export, edit in a spreadsheet, re-import.',
          },
        },
        {
          '@type': 'Question',
          name: 'How does stock work across several branches?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: 'Each branch keeps its own counts, and the app shell has an active-branch switcher so you always know which location you are looking at. Reports roll every branch up into one view when you want the whole picture.',
          },
        },
        {
          '@type': 'Question',
          name: 'Can Zen AI change my data on its own?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: 'No, and this is a hard boundary rather than a setting. When the assistant suggests a change it returns a proposal card. Nothing is written until you approve it, and at that point the change is re-checked against live data before it is applied — so a proposal that went stale while you were reading it cannot quietly land.',
          },
        },
        {
          '@type': 'Question',
          name: 'Does Zeneva store what I type into Zen AI?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: 'No. Prompt text is never stored. What gets recorded for usage reporting is an intent label plus matches against a fixed keyword list — never the words you wrote. This is a deliberate privacy boundary, not a gap waiting to be filled.',
          },
        },
        {
          '@type': 'Question',
          name: 'Are permissions actually enforced, or just hidden in the interface?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: 'Enforced. Every write goes through one path that checks the acting user permissions before anything is saved, and the check is repeated on the server rather than trusted from the browser. Hiding a button is a convenience; it is not the control.',
          },
        },
        {
          '@type': 'Question',
          name: 'Can I see who changed something?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: 'Yes. The audit log records every change with who made it and when. Nothing is edited anonymously, which is what makes it possible to settle a disagreement about a price change or a stock adjustment after the fact.',
          },
        },
      ],
    },
    {
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Home', item: 'https://zeneva.space' },
        { '@type': 'ListItem', position: 2, name: 'Help Center', item: 'https://zeneva.space/help-center' },
      ],
    },
  ],
};

export default function HelpCenterLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(helpCenterJsonLd) }}
      />
      {children}
    </>
  );
}
