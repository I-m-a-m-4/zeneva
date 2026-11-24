import { listTargets, Cdp } from './record/cdp.mjs';

const TARGET_ID = 'C3F50CA5228B7478C8EBF651E6BE16C0';

async function main() {
  const targets = await listTargets(9222);
  const flowPage = targets.find(t => t.id === TARGET_ID);

  const cdp = await Cdp.attach(flowPage.webSocketDebuggerUrl);
  await cdp.send('Runtime.enable');

  const probe = await cdp.send('Runtime.evaluate', {
    expression: `(() => {
      // Find the prompt input element
      const promptEl = document.querySelector('[aria-label="Describe how to edit this video…"]') ||
                       document.querySelector('[contenteditable="true"]') ||
                       document.querySelector('textarea');

      // Find the submit/arrow button next to it
      const promptContainer = promptEl ? promptEl.closest('div') : null;
      
      // Find all buttons in the bottom container
      const bottomButtons = Array.from(document.querySelectorAll('button, [role="button"]')).map(b => {
        const r = b.getBoundingClientRect();
        return {
          text: (b.innerText || b.textContent || '').trim().replace(/\\n/g, ' '),
          ariaLabel: b.getAttribute('aria-label') || '',
          className: String(b.className).slice(0, 40),
          rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) }
        };
      }).filter(b => b.rect.y > 700); // bottom area

      // Find timeline buttons (especially the + add clip button)
      const timelineButtons = Array.from(document.querySelectorAll('button, [role="button"], mat-icon, svg')).map(b => {
        const r = b.getBoundingClientRect();
        return {
          tag: b.tagName,
          text: (b.innerText || b.textContent || '').trim().replace(/\\n/g, ' '),
          ariaLabel: b.getAttribute('aria-label') || '',
          rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) }
        };
      }).filter(b => b.rect.y > 680 && b.rect.y < 820);

      return {
        promptEl: promptEl ? {
          tag: promptEl.tagName,
          ariaLabel: promptEl.getAttribute('aria-label'),
          contentEditable: promptEl.getAttribute('contenteditable'),
          rect: promptEl.getBoundingClientRect()
        } : null,
        bottomButtons,
        timelineButtons
      };
    })()`,
    returnByValue: true
  });

  console.log('PROBE RESULT:');
  console.log(JSON.stringify(probe.result.value, null, 2));

  cdp.close();
}

main().catch(console.error);

