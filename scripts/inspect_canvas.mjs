import { listTargets, Cdp } from './record/cdp.mjs';
import { writeFileSync } from 'node:fs';

async function main() {
  const targets = await listTargets(9222);
  const flow = targets.find(t => t.url && t.url.includes('flow.google.com'));
  
  const cdp = await Cdp.attach(flow.webSocketDebuggerUrl);
  await cdp.send('Runtime.enable');

  console.log('1. Dismissing banner...');
  await cdp.send('Runtime.evaluate', {
    expression: `(() => {
      const dismiss = document.querySelector('button[aria-label="Dismiss announcement"]') ||
                      Array.from(document.querySelectorAll('button')).find(b => b.innerText.includes('close') || b.innerText.includes('Opt in'));
      if (dismiss) {
        dismiss.click();
        return 'Dismissed banner';
      }
      return 'No banner found';
    })()`
  });

  console.log('2. Waiting 6 seconds for project canvas to hydrate...');
  await new Promise(r => setTimeout(r, 6000));

  // Inspect all visible elements including custom elements
  const info = await cdp.send('Runtime.evaluate', {
    expression: `(() => {
      const all = Array.from(document.querySelectorAll('*')).filter(el => {
        const r = el.getBoundingClientRect();
        return r.width > 20 && r.height > 20;
      });

      const interactives = Array.from(document.querySelectorAll('textarea, input, [contenteditable="true"], button, [role="button"], a, [tabindex]')).map(el => {
        const r = el.getBoundingClientRect();
        return {
          tag: el.tagName,
          text: (el.innerText || el.textContent || '').trim().slice(0, 50),
          placeholder: el.placeholder || '',
          ariaLabel: el.getAttribute('aria-label') || '',
          role: el.getAttribute('role') || '',
          className: String(el.className).slice(0, 50),
          rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) }
        };
      });

      return {
        totalElements: all.length,
        text: document.body.innerText.slice(0, 500),
        interactives
      };
    })()`,
    returnByValue: true
  });

  console.log('Hydrated DOM info:');
  console.log('Total visible elements:', info.result.value.totalElements);
  console.log('Page text snippet:', info.result.value.text);
  console.log('Interactives found:', info.result.value.interactives.length);
  for (const item of info.result.value.interactives) {
    console.log(' -', JSON.stringify(item));
  }

  // Screenshot
  const shot = await cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 90 });
  if (shot?.data) {
    writeFileSync('C:\\Users\\Bello Imam\\Downloads\\zeneva\\scripts\\flow_hydrated.jpg', Buffer.from(shot.data, 'base64'));
    console.log('Saved screenshot to scripts/flow_hydrated.jpg');
  }

  cdp.close();
}

main().catch(console.error);

