import { listTargets, Cdp } from './record/cdp.mjs';
import { writeFileSync } from 'node:fs';

const TARGET_ID = 'C3F50CA5228B7478C8EBF651E6BE16C0';

async function main() {
  const targets = await listTargets(9222);
  const flowPage = targets.find(t => t.id === TARGET_ID && t.type === 'page');
  if (!flowPage) {
    console.error('Target page not found by ID:', TARGET_ID);
    return;
  }

  console.log('Activating tab in browser window...');
  await fetch(`http://127.0.0.1:9222/json/activate/${TARGET_ID}`);
  await new Promise(r => setTimeout(r, 1000));

  console.log('Connecting to WebSocket:', flowPage.webSocketDebuggerUrl);
  const cdp = await Cdp.attach(flowPage.webSocketDebuggerUrl);
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');

  console.log('Taking full page screenshot...');
  const shot = await cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 90 });
  const shotPath = 'C:\\Users\\Bello Imam\\Downloads\\zeneva\\scripts\\google_flow_real.jpg';
  writeFileSync(shotPath, Buffer.from(shot.data, 'base64'));
  console.log('Screenshot successfully saved to:', shotPath);

  // Inspect the canvas and elements
  const evalRes = await cdp.send('Runtime.evaluate', {
    expression: `(() => {
      // Look for textareas, inputs, contenteditables
      const promptInputs = Array.from(document.querySelectorAll('textarea, input, [contenteditable="true"]')).map(el => {
        const r = el.getBoundingClientRect();
        return {
          tag: el.tagName,
          placeholder: el.placeholder || '',
          value: el.value || el.innerText || '',
          id: el.id,
          ariaLabel: el.getAttribute('aria-label') || '',
          rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) }
        };
      });

      // Look for buttons
      const buttons = Array.from(document.querySelectorAll('button, [role="button"]')).map(b => {
        const r = b.getBoundingClientRect();
        return {
          text: (b.innerText || b.textContent || '').trim().slice(0, 40),
          ariaLabel: b.getAttribute('aria-label') || '',
          rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) }
        };
      }).filter(b => (b.text || b.ariaLabel) && b.rect.w > 0 && b.rect.h > 0);

      // Check canvas / editor nodes
      const customNodes = Array.from(document.querySelectorAll('[data-node-id], [class*="node"], [class*="card"], [class*="flow"]')).map(n => ({
        tag: n.tagName,
        className: String(n.className).slice(0, 50),
        text: (n.innerText || '').slice(0, 60)
      })).slice(0, 10);

      return {
        title: document.title,
        url: window.location.href,
        promptInputs,
        buttons: buttons.slice(0, 25),
        customNodes
      };
    })()`,
    returnByValue: true
  });

  console.log('DOM Inspection:');
  console.log(JSON.stringify(evalRes.result.value, null, 2));

  cdp.close();
}

main().catch(console.error);

