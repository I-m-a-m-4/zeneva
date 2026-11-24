import { Metadata } from 'next';

// page.tsx is a client component, so its metadata has to live here — the same
// reason /terminal/layout.tsx exists. Without it this page inherits the
// homepage title verbatim and reads to a crawler as a duplicate of "/".
export const metadata: Metadata = {
  title: 'Zen AI | Ask Your Shop Anything — Built Into Zeneva',
  description:
    'Zen AI is the assistant inside Zeneva. Ask about stock, sales, customers and cash in plain words. It reads your live data, proposes changes as cards, and writes nothing until you approve.',
  alternates: { canonical: '/zen-ai' },
  openGraph: {
    title: 'Zen AI | Ask Your Shop Anything',
    description:
      'Stock, sales, customers and forecasts in plain words. Zen AI proposes; you approve. Nothing is written without you.',
    url: 'https://zeneva.space/zen-ai',
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Zen AI | Ask Your Shop Anything',
    description:
      'Stock, sales, customers and forecasts in plain words. Zen AI proposes; you approve.',
  },
};

const zenAiJsonLd = {
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type': 'WebPage',
      '@id': 'https://zeneva.space/zen-ai#webpage',
      url: 'https://zeneva.space/zen-ai',
      name: 'Zen AI | Ask Your Shop Anything — Built Into Zeneva',
      isPartOf: { '@id': 'https://zeneva.space/#website' },
      publisher: { '@id': 'https://zeneva.space/#organization' },
      mainEntity: { '@id': 'https://zeneva.space/zen-ai#product' },
    },
    {
      '@type': 'SoftwareApplication',
      '@id': 'https://zeneva.space/zen-ai#product',
      name: 'Zen AI',
      applicationCategory: 'BusinessApplication',
      applicationSubCategory: 'Retail Analytics & AI Assistant',
      operatingSystem: 'Windows, macOS, Android, iOS, Web',
      url: 'https://zeneva.space/zen-ai',
      description:
        'Built-in retail AI assistant inside Zeneva Retail OS. Reads live store inventory, sales, margins, and customer data through typed server tools, returns approval cards for any proposed write, and never archives raw merchant prompt text.',
      creator: { '@id': 'https://zeneva.space/#organization' },
      isPartOf: { '@id': 'https://zeneva.space/#software' },
      featureList: [
        'Plain-language queries over live sales velocity, margins, trapped cash, and reorder points',
        'Strict proposal-only write boundary: Zen AI proposes cards and never writes to the database on the server',
        'Live re-validation on approval before committing through the POS queue',
        'Zero raw prompt retention privacy boundary',
        'Role-aware permissions respected for every staff member',
      ],
    },
    {
      '@type': 'FAQPage',
      '@id': 'https://zeneva.space/zen-ai#faq',
      mainEntity: [
        {
          '@type': 'Question',
          name: 'Do I have to learn special commands?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: 'No. Type the way you would ask a shop assistant — "what did I sell today", "am I running out of anything". There is no syntax, and nothing to memorise. If a question is ambiguous, Zen AI asks rather than guessing.',
          },
        },
        {
          '@type': 'Question',
          name: 'Can it change my data by mistake?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: 'It cannot change anything on its own. Every change arrives as a card showing exactly what would happen, and nothing is written until you approve it. At the instant you approve, the change is re-checked against your live data — if a cashier sold three of that item while you were reading the card, the change is refused and the real figure is named rather than quietly applied.',
          },
        },
        {
          '@type': 'Question',
          name: 'Does it work offline?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: 'Asking a question needs a connection, because the answer is generated in the cloud. Anything you approve does not: approved sales and stock changes go into the same queue as the POS page and sync when you are back online.',
          },
        },
        {
          '@type': 'Question',
          name: 'Are my conversations private?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: 'Your chats are saved to your own business so you can pick one back up later. What leaves your business for platform reporting is a category label — "asked about stock", "asked about sales" — and never the words you typed. There is no archive of merchant prompts, by design.',
          },
        },
        {
          '@type': 'Question',
          name: 'Can my staff use it?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: 'Yes, and it respects their role. Zen AI proposes; the approval goes through the same permission checks as the rest of the app, so a staff member cannot approve something their role does not allow them to do on the normal pages.',
          },
        },
        {
          '@type': 'Question',
          name: 'What about product names in Hausa, Yoruba, Igbo or Pidgin?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: 'They are safe. The filter that blocks attempts to manipulate the assistant was tuned against real Nigerian catalogues specifically so that ordinary product names — and the shorthand you actually use on the shelf label — are never mistaken for something suspicious.',
          },
        },
        {
          '@type': 'Question',
          name: 'Is it an extra subscription?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: 'No. Zen AI is included in every Zeneva plan. Plans differ only in how many questions a day they carry, and you can top up with bonus credits if you run out on a busy day.',
          },
        },
        {
          '@type': 'Question',
          name: 'What happens if it does not know?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: 'It says so. Where a figure would be misleading — a forecast on three days of sales, a margin with cost prices missing — Zen AI names the gap instead of presenting a confident wrong number. Walkthroughs for "how do I…" questions are hand-written from the real screens, so it never sends you hunting for a button that is not there.',
          },
        },
      ],
    },
    {
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Home', item: 'https://zeneva.space' },
        { '@type': 'ListItem', position: 2, name: 'Zen AI', item: 'https://zeneva.space/zen-ai' },
      ],
    },
  ],
};

export default function ZenAiLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(zenAiJsonLd) }}
      />
      {children}
    </>
  );
}
