import { listTargets, Cdp } from './record/cdp.mjs';
import { writeFileSync } from 'node:fs';

const TARGET_URL = 'https://flow.google.com/project/0f97fe6e-6d33-4178-b40d-748278a36513/edit/34ef004f-0500-4d36-869e-15d530dc55f7';

async function run() {
  const targets = await listTargets(9222);
  let pageTarget = targets.find(t => t.type === 'page' && t.webSocketDebuggerUrl);
  if (!pageTarget) {
    console.error('No page target found!');
    process.exit(1);
  }

  console.log(`Connecting to page: "${pageTarget.title}" (${pageTarget.url})`);
  const cdp = await Cdp.attach(pageTarget.webSocketDebuggerUrl);
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('DOM.enable');

  console.log(`Navigating to Google Flow project: ${TARGET_URL}`);
  await cdp.send('Page.navigate', { url: TARGET_URL });

  // Wait 7 seconds for the flow editor to load
  console.log('Waiting for Google Flow editor to load...');
  await new Promise(r => setTimeout(r, 7000));

  // Evaluate page title and URL
  const state = await cdp.send('Runtime.evaluate', {
    expression: 'JSON.stringify({ url: window.location.href, title: document.title, bodyLength: document.body.innerHTML.length })',
    returnByValue: true
  });
  console.log('Current page state:', JSON.parse(state.result.value));

  // Take a screenshot to inspect what is on screen
  const screenshot = await cdp.send('Page.captureScreenshot', { format: 'png' });
  const shotPath = 'C:\\Users\\Bello Imam\\Downloads\\zeneva\\scripts\\flow_loaded.png';
  writeFileSync(shotPath, Buffer.from(screenshot.data, 'base64'));
  console.log('Saved screenshot to:', shotPath);

  // Inspect available inputs, textareas, and buttons
  const elements = await cdp.send('Runtime.evaluate', {
    expression: `(() => {
      const inputs = Array.from(document.querySelectorAll('textarea, input, [contenteditable="true"], button')).map(el => ({
        tag: el.tagName,
        type: el.type || '',
        placeholder: el.placeholder || '',
        text: (el.innerText || el.textContent || '').trim().slice(0, 50),
        ariaLabel: el.getAttribute('aria-label') || '',
        role: el.getAttribute('role') || '',
        className: el.className ? String(el.className).slice(0, 40) : ''
      }));
      return JSON.stringify(inputs.slice(0, 30));
    })()`,
    returnByValue: true
  });
  console.log('Found UI elements:');
  console.log(JSON.parse(elements.result.value));

  cdp.close();
}

run().catch(e => console.error('Execution error:', e));

