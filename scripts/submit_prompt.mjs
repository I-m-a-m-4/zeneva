import { listTargets, Cdp } from './record/cdp.mjs';
import { writeFileSync } from 'node:fs';

const TARGET_ID = 'C3F50CA5228B7478C8EBF651E6BE16C0';

async function main() {
  const targets = await listTargets(9222);
  const flowPage = targets.find(t => t.id === TARGET_ID);

  const cdp = await Cdp.attach(flowPage.webSocketDebuggerUrl);
  await cdp.send('Runtime.enable');

  console.log('Finding arrow_forward submit button...');
  const res = await cdp.send('Runtime.evaluate', {
    expression: `(() => {
      // Find all buttons on the page
      const allButtons = Array.from(document.querySelectorAll('button'));
      const arrowBtn = allButtons.find(b => {
        const text = (b.innerText || '').trim();
        const label = b.getAttribute('aria-label') || '';
        return text.includes('arrow_forward') || label.includes('generation') || label.includes('Submit');
      });

      if (arrowBtn) {
        const r = arrowBtn.getBoundingClientRect();
        arrowBtn.click();
        return { clicked: true, text: arrowBtn.innerText, rect: { x: r.x, y: r.y, w: r.width, h: r.height } };
      }

      // Try pressing Enter inside the contenteditable element
      const promptEl = document.querySelector('[contenteditable="true"]');
      if (promptEl) {
        promptEl.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true }));
        return { clicked: false, triedEnter: true };
      }

      return { clicked: false, error: 'Button and prompt not found' };
    })()`,
    returnByValue: true
  });

  console.log('Click result:', res.result.value);

  // Wait 4 seconds to observe UI changes
  console.log('Waiting 4 seconds for generation pipeline...');
  await new Promise(r => setTimeout(r, 4000));

  const shot = await cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 90 });
  const shotPath = 'C:\\Users\\Bello Imam\\Downloads\\zeneva\\scripts\\generation_status.jpg';
  writeFileSync(shotPath, Buffer.from(shot.data, 'base64'));
  console.log('Screenshot saved to:', shotPath);

  cdp.close();
}

main().catch(console.error);

