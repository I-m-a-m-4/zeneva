/**
 * Smoke checks for the authored-outreach renderer.
 *
 * No network and no Firebase: the model writer is disabled, so this only proves
 * that generated paragraphs are escaped, that the source citation and the
 * unsubscribe token survive, and that the writer declines instead of throwing
 * when it is switched off.
 */

import { renderAuthoredOutreachHtml, generateRetailOutreachHtml } from '../src/lib/server/retail-outreach-email';
import { draftOutreachEmail, isOutreachWriterEnabled } from '../src/lib/server/outreach-writer';

let failures = 0;

function check(name: string, condition: boolean) {
  if (condition) {
    console.log(`  ok   ${name}`);
  } else {
    failures += 1;
    console.error(`  FAIL ${name}`);
  }
}

async function main() {
  const hostile = '<script>alert(1)</script> "quoted" & <b>bold</b>';
  const rendered = renderAuthoredOutreachHtml({
    subject: 'Quick note about Lugold Store',
    headline: 'Keep the till selling when the network drops',
    paragraphs: [`Hi there, ${hostile}`, 'Second paragraph with details.', 'P.S. Reply "not now" if irrelevant.'],
    businessName: 'Lu Gold Store - Lagos',
    category: 'Electrical & Electronics',
    recipientEmail: 'shop@example.com',
    location: 'Lagos, Nigeria',
    step: 0,
    sourceUrl: 'https://lugoldstore.com/about',
    evidence: 'Showrooms in Abuja & Lagos, same-day delivery.',
  });

  check('subject is carried through', rendered.subject.includes('Lugold Store'));
  check('script tags are escaped', !rendered.html.includes('<script>') && rendered.html.includes('&lt;script&gt;'));
  check('quotes and ampersands are escaped', rendered.html.includes('&quot;quoted&quot;') && rendered.html.includes('&amp;'));
  check('source card cites the hostname', rendered.html.includes('lugoldstore.com'));
  check('source evidence is shown verbatim', rendered.html.includes('same-day delivery'));
  check('unsubscribe token is preserved', rendered.html.includes('unsubscribe') && rendered.html.includes('%%UNSUBSCRIBE_URL%%'));
  check('demo call to action is present', rendered.html.includes('https://zeneva.space/sales/pos'));
  check('plain-text version exists', rendered.text.includes('Second paragraph') && rendered.text.includes('Unsubscribe'));
  check('editable body excludes the unsubscribe footer', !rendered.bodyText.includes('Unsubscribe'));
  check('editable body keeps the signature', rendered.bodyText.includes('Bello Imam'));

  const followUp = renderAuthoredOutreachHtml({
    subject: 'Following up',
    headline: 'One more angle',
    paragraphs: ['Hi there,', 'Short follow-up.', 'P.S. Reply "not now" if irrelevant.'],
    businessName: 'Lu Gold Store',
    category: 'Electrical & Electronics',
    recipientEmail: 'shop@example.com',
    step: 1,
    sourceUrl: 'https://lugoldstore.com',
    evidence: 'Showrooms in Abuja & Lagos.',
  });
  check('source card is reserved for the first touch', !followUp.html.includes('Where I found you'));

  const template = generateRetailOutreachHtml({
    businessName: 'Lu Gold Store - Lagos',
    category: 'Electrical & Electronics',
    recipientEmail: 'shop@example.com',
    step: 0,
    sourceUrl: 'https://lugoldstore.com',
    evidence: 'Showrooms in Abuja & Lagos.',
  });
  check('template fallback still renders', template.html.includes('lu gold store') || template.html.includes('Lu Gold Store'));

  process.env.OUTREACH_AI_WRITER = 'off';
  check('writer reports disabled when switched off', isOutreachWriterEnabled() === false);
  const draft = await draftOutreachEmail({
    businessName: 'Lu Gold Store',
    category: 'Electrical & Electronics',
    step: 0,
  });
  check('writer returns null instead of throwing when disabled', draft === null);

  if (failures > 0) {
    console.error(`\n${failures} check(s) failed.`);
    process.exit(1);
  }
  console.log('\nAll authored-outreach checks passed.');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
