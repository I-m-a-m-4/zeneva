import { listTargets, Cdp } from './record/cdp.mjs';
import { writeFileSync } from 'node:fs';

const TARGET_ID = 'C3F50CA5228B7478C8EBF651E6BE16C0';

async function main() {
  const targets = await listTargets(9222);
  const flowPage = targets.find(t => t.id === TARGET_ID);

  const cdp = await Cdp.attach(flowPage.webSocketDebuggerUrl);
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');

  console.log('Checking all generation cards on the right sidebar...');
  const res = await cdp.send('Runtime.evaluate', {
    expression: `(() => {
      const cards = Array.from(document.querySelectorAll('[class*="item"], [class*="card"], [class*="history"]')).map(el => {
        const text = (el.innerText || '').trim();
        return text ? text.slice(0, 100) : null;
      }).filter(Boolean);

      const downloadOptions = Array.from(document.querySelectorAll('button, [role="menuitem"], [class*="menu"]')).map(el => ({
        text: (el.innerText || '').trim(),
        ariaLabel: el.getAttribute('aria-label') || ''
      })).filter(el => el.text.includes('720p') || el.text.includes('1080p') || el.text.includes('Download') || el.text.includes('Done'));

      return {
        cards: Array.from(new Set(cards)).slice(0, 10),
        downloadOptions
      };
    })()`,
    returnByValue: true
  });

  console.log('Canvas State:', JSON.stringify(res.result.value, null, 2));

  // If "720p Original size" is visible on screen, click it to download!
  const dlClick = await cdp.send('Runtime.evaluate', {
    expression: `(() => {
      const opt = Array.from(document.querySelectorAll('button, div, span, [role="menuitem"]')).find(el => el.innerText && el.innerText.includes('720p'));
      if (opt) {
        opt.click();
        return 'Clicked 720p download!';
      }
      return '720p option not currently in DOM';
    })()`,
    returnByValue: true
  });
  console.log('Download action:', dlClick.result.value);

  // Wait 3 seconds and take screenshot
  await new Promise(r => setTimeout(r, 3000));
  const shot = await cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 90 });
  writeFileSync('C:\\Users\\Bello Imam\\Downloads\\zeneva\\scripts\\flow_final_check.jpg', Buffer.from(shot.data, 'base64'));
  console.log('Final check screenshot saved to scripts/flow_final_check.jpg');

  cdp.close();
}

main().catch(console.error);
