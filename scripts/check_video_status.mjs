import { listTargets, Cdp } from './record/cdp.mjs';

const TARGET_ID = 'C3F50CA5228B7478C8EBF651E6BE16C0';

async function main() {
  const targets = await listTargets(9222);
  const flowPage = targets.find(t => t.id === TARGET_ID);

  const cdp = await Cdp.attach(flowPage.webSocketDebuggerUrl);
  await cdp.send('Runtime.enable');

  const check = await cdp.send('Runtime.evaluate', {
    expression: `(() => {
      const videos = Array.from(document.querySelectorAll('video')).map(v => ({
        src: v.src || v.currentSrc,
        duration: v.duration,
        paused: v.paused,
        ready: v.readyState
      }));

      // Check if progress or loading indicators exist
      const progress = Array.from(document.querySelectorAll('[role="progressbar"], mat-progress-bar, [class*="progress"], [class*="spinner"], [class*="loading"]')).map(p => ({
        tag: p.tagName,
        className: p.className
      }));

      // Check right sidebar cards
      const cards = Array.from(document.querySelectorAll('[class*="card"], [class*="item"]')).slice(0, 10).map(c => ({
        text: (c.innerText || '').slice(0, 50)
      }));

      return { videos, progress, cards };
    })()`,
    returnByValue: true
  });

  console.log('Status check:');
  console.log(JSON.stringify(check.result.value, null, 2));

  cdp.close();
}

main().catch(console.error);

