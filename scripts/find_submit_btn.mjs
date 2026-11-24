import { listTargets, Cdp } from './record/cdp.mjs';

const TARGET_ID = 'C3F50CA5228B7478C8EBF651E6BE16C0';

async function main() {
  const targets = await listTargets(9222);
  const flowPage = targets.find(t => t.id === TARGET_ID);

  const cdp = await Cdp.attach(flowPage.webSocketDebuggerUrl);
  await cdp.send('Runtime.enable');

  const info = await cdp.send('Runtime.evaluate', {
    expression: `(() => {
      // Find all buttons in the bottom right of the prompt container
      const promptEl = document.querySelector('[aria-label="Describe how to edit this video…"]') ||
                       Array.from(document.querySelectorAll('div')).find(d => d.innerText && d.innerText.includes('Cinematic documentary'));
      
      const parent = promptEl ? promptEl.closest('div').parentElement : document.body;
      const buttons = Array.from(parent.querySelectorAll('button, [role="button"], mat-icon, svg')).map(b => {
        const r = b.getBoundingClientRect();
        return {
          tag: b.tagName,
          text: (b.innerText || '').trim(),
          ariaLabel: b.getAttribute('aria-label') || '',
          disabled: b.hasAttribute('disabled') || b.getAttribute('aria-disabled') === 'true',
          rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) }
        };
      });

      return { buttons };
    })()`,
    returnByValue: true
  });

  console.log('Buttons near prompt:', JSON.stringify(info.result.value, null, 2));
  cdp.close();
}

main().catch(console.error);

