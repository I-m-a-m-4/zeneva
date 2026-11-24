import { listTargets, Cdp } from './record/cdp.mjs';
import { writeFileSync } from 'node:fs';

const TARGET_URL = 'https://flow.google.com/project/0f97fe6e-6d33-4178-b40d-748278a36513/edit/34ef004f-0500-4d36-869e-15d530dc55f7';

async function main() {
  const targets = await listTargets(9222);
  const flow = targets.find(t => t.url && t.url.includes('flow.google.com'));
  
  const cdp = await Cdp.attach(flow.webSocketDebuggerUrl);
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');

  console.log('Navigating to target URL...');
  await cdp.send('Page.navigate', { url: TARGET_URL });

  // Poll for 15 seconds or until document body has meaningful content
  console.log('Waiting for content to render...');
  let contentLoaded = false;
  for (let i = 0; i < 15; i++) {
    await new Promise(r => setTimeout(r, 1000));
    const check = await cdp.send('Runtime.evaluate', {
      expression: 'document.body ? document.body.innerText.length : 0',
      returnByValue: true
    });
    const len = check.result.value;
    console.log(`[${i+1}s] Text length: ${len}`);
    if (len > 50) {
      contentLoaded = true;
      break;
    }
  }

  // Final check
  const state = await cdp.send('Runtime.evaluate', {
    expression: `(() => {
      return {
        title: document.title,
        url: window.location.href,
        textSnippet: document.body.innerText.slice(0, 300),
        inputs: Array.from(document.querySelectorAll('textarea, input, [contenteditable="true"]')).map(el => ({
          tag: el.tagName,
          placeholder: el.placeholder || '',
          value: el.value || el.innerText || ''
        })),
        buttons: Array.from(document.querySelectorAll('button, [role="button"]')).map(b => ({
          text: (b.innerText || b.textContent || '').trim().slice(0, 40),
          ariaLabel: b.getAttribute('aria-label') || ''
        })).filter(b => b.text || b.ariaLabel)
      };
    })()`,
    returnByValue: true
  });
  console.log('Page state:', JSON.stringify(state.result.value, null, 2));

  // Screenshot
  const shot = await cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 85 });
  if (shot?.data) {
    writeFileSync('C:\\Users\\Bello Imam\\Downloads\\zeneva\\scripts\\flow_rendered.jpg', Buffer.from(shot.data, 'base64'));
    console.log('Screenshot saved to scripts/flow_rendered.jpg');
  }

  cdp.close();
}

main().catch(console.error);

