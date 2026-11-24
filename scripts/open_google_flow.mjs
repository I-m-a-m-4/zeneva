import { Cdp, listTargets } from './record/cdp.mjs';
import { writeFileSync } from 'node:fs';

const TARGET_URL = 'https://flow.google.com/project/0f97fe6e-6d33-4178-b40d-748278a36513/edit/34ef004f-0500-4d36-869e-15d530dc55f7';

async function main() {
  const targets = await listTargets(9222);
  
  // Check if an existing Google Flow tab exists
  let flowTarget = targets.find(t => t.url && t.url.includes('flow.google.com'));
  
  if (!flowTarget) {
    console.log('No existing flow.google.com tab found. Creating new tab via CDP...');
    // Create new tab via CDP /json/new
    const res = await fetch(`http://127.0.0.1:9222/json/new?${encodeURIComponent(TARGET_URL)}`, { method: 'PUT' });
    flowTarget = await res.json();
    console.log('Created new tab:', flowTarget.id, flowTarget.url);
  } else {
    console.log('Found existing Google Flow tab:', flowTarget.id, flowTarget.title, flowTarget.url);
  }

  // Connect to the tab
  console.log('Attaching CDP to tab:', flowTarget.webSocketDebuggerUrl);
  const cdp = await Cdp.attach(flowTarget.webSocketDebuggerUrl);
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('DOM.enable');

  // Activate / bring tab to front
  await cdp.send('Page.bringToFront');

  console.log('Waiting 8 seconds for Google Flow canvas and assets to render...');
  await new Promise(r => setTimeout(r, 8000));

  // Check state
  const state = await cdp.send('Runtime.evaluate', {
    expression: 'JSON.stringify({ url: window.location.href, title: document.title, readyState: document.readyState })',
    returnByValue: true
  });
  console.log('Page loaded state:', JSON.parse(state.result.value));

  // Screenshot
  const shot = await cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 90 });
  const shotPath = 'C:\\Users\\Bello Imam\\Downloads\\zeneva\\scripts\\flow_screen.jpg';
  writeFileSync(shotPath, Buffer.from(shot.data, 'base64'));
  console.log('Saved screenshot to:', shotPath);

  // Inspect interactive elements (inputs, textareas, buttons, prompts)
  const domInspect = await cdp.send('Runtime.evaluate', {
    expression: `(() => {
      const items = Array.from(document.querySelectorAll('textarea, input, [contenteditable="true"], button, [role="button"]')).map(el => {
        const rect = el.getBoundingClientRect();
        return {
          tag: el.tagName,
          id: el.id,
          placeholder: el.placeholder || '',
          text: (el.innerText || el.textContent || '').trim().slice(0, 80),
          ariaLabel: el.getAttribute('aria-label') || '',
          role: el.getAttribute('role') || '',
          visible: rect.width > 0 && rect.height > 0 && rect.top >= 0,
          rect: { x: Math.round(rect.x), y: Math.round(rect.y), w: Math.round(rect.width), h: Math.round(rect.height) }
        };
      }).filter(i => i.visible);
      return JSON.stringify(items);
    })()`,
    returnByValue: true
  });
  
  const elements = JSON.parse(domInspect.result.value);
  console.log(`Discovered ${elements.length} visible interactive elements:`);
  for (const el of elements) {
    if (el.tag === 'TEXTAREA' || el.placeholder || el.text.toLowerCase().includes('generate') || el.text.toLowerCase().includes('prompt') || el.ariaLabel.toLowerCase().includes('prompt') || el.ariaLabel.toLowerCase().includes('generate')) {
      console.log('  -> CANDIDATE:', JSON.stringify(el));
    }
  }

  cdp.close();
}

main().catch(console.error);

