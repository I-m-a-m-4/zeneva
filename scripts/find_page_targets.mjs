import { listTargets } from './record/cdp.mjs';

async function main() {
  const targets = await listTargets(9222);
  const pages = targets.filter(t => t.type === 'page');
  console.log(`Found ${pages.length} TOP-LEVEL PAGES:`);
  for (let i = 0; i < pages.length; i++) {
    const p = pages[i];
    if (p.url.includes('flow') || p.url.includes('google') || p.title.toLowerCase().includes('flow')) {
      console.log(`[PAGE ${i}] ID: ${p.id} | TITLE: ${p.title} | URL: ${p.url}`);
    }
  }
}
main().catch(console.error);

