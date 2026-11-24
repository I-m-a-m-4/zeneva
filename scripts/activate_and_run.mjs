import { listTargets, Cdp } from './record/cdp.mjs';
import { writeFileSync } from 'node:fs';

async function main() {
  const targets = await listTargets(9222);
  const flow = targets.find(t => t.url && t.url.includes('flow.google.com'));
  if (!flow) {
    console.error('Flow tab not found!');
    return;
  }

  console.log('1. Activating Flow tab via HTTP endpoint:', flow.id);
  const actRes = await fetch(`http://127.0.0.1:9222/json/activate/${flow.id}`);
  console.log('Activation status:', actRes.status);

  // Give Chromium 500ms to unthrottle the tab
  await new Promise(r => setTimeout(r, 600));

  console.log('2. Attaching WebSocket...');
  const cdp = await Cdp.attach(flow.webSocketDebuggerUrl);
  console.log('Attached! Sending Runtime.enable...');

  const enablePromise = cdp.send('Runtime.enable');
  const timeoutPromise = new Promise((_, reject) => setTimeout(() => reject(new Error('Runtime.enable timeout')), 4000));
  await Promise.race([enablePromise, timeoutPromise]);
  console.log('Runtime.enable succeeded!');

  // Now evaluate DOM
  const res = await cdp.send('Runtime.evaluate', {
    expression: `(() => {
      return {
        title: document.title,
        url: window.location.href,
        inputs: Array.from(document.querySelectorAll('textarea, input, [contenteditable="true"]')).map(el => ({
          tag: el.tagName,
          placeholder: el.placeholder || '',
          value: el.value || el.innerText || '',
          id: el.id,
          name: el.name
        })),
        buttons: Array.from(document.querySelectorAll('button, [role="button"]')).map(b => ({
          text: (b.innerText || b.textContent || '').trim().slice(0, 30),
          ariaLabel: b.getAttribute('aria-label') || ''
        })).filter(b => b.text || b.ariaLabel)
      };
    })()`,
    returnByValue: true
  });

  console.log('DOM Evaluation Result:');
  console.log(JSON.stringify(res.result.value, null, 2));

  // Capture screenshot
  console.log('Capturing screenshot...');
  const shot = await cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 80 });
  if (shot?.data) {
    writeFileSync('C:\\Users\\Bello Imam\\Downloads\\zeneva\\scripts\\flow_active.jpg', Buffer.from(shot.data, 'base64'));
    console.log('Screenshot saved to scripts/flow_active.jpg');
  }

  cdp.close();
}

main().catch(console.error);

