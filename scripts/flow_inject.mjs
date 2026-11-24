import { listTargets, Cdp } from './record/cdp.mjs';
import { writeFileSync } from 'node:fs';

const PROMPT_1 = "Cinematic close-up, dimly lit modern retail checkout counter, thermal receipt printer rapidly spitting paper receipts, cashier frantically pressing buttons on numeric pad, stacks of products behind, warm industrial lighting, shallow depth of field, 35mm film aesthetic, 4k.";

async function run() {
  const targets = await listTargets(9222);
  const flowTarget = targets.find(t => t.url && t.url.includes('flow.google.com'));
  if (!flowTarget) {
    console.error('No Google Flow tab found among targets!');
    return;
  }
  console.log(`Connecting to: ${flowTarget.title} (${flowTarget.url})`);

  const cdp = await Cdp.attach(flowTarget.webSocketDebuggerUrl);
  await cdp.send('Runtime.enable');

  console.log('Inspecting DOM in Google Flow...');
  const probe = await cdp.send('Runtime.evaluate', {
    expression: `(() => {
      const inputs = Array.from(document.querySelectorAll('textarea, input, [contenteditable="true"]')).map((el, i) => ({
        index: i,
        tag: el.tagName,
        type: el.type,
        placeholder: el.placeholder || '',
        value: el.value || el.innerText || '',
        className: el.className
      }));
      const buttons = Array.from(document.querySelectorAll('button, [role="button"]')).map((b, i) => ({
        index: i,
        text: (b.innerText || b.textContent || '').trim().slice(0, 40),
        ariaLabel: b.getAttribute('aria-label') || ''
      }));
      return JSON.stringify({ title: document.title, url: window.location.href, inputs, buttons });
    })()`,
    returnByValue: true
  });

  const data = JSON.parse(probe.result.value);
  console.log('Page Title:', data.title);
  console.log('Page URL:', data.url);
  console.log('Found Inputs:', data.inputs);
  console.log('Found Buttons:', data.buttons.filter(b => b.text || b.ariaLabel));

  // Take screenshot
  const shot = await cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 85 }).catch(() => null);
  if (shot?.data) {
    writeFileSync('C:\\Users\\Bello Imam\\Downloads\\zeneva\\scripts\\flow_current.jpg', Buffer.from(shot.data, 'base64'));
    console.log('Saved screenshot to C:\\Users\\Bello Imam\\Downloads\\zeneva\\scripts\\flow_current.jpg');
  }

  cdp.close();
}

run().catch(e => console.error('Error:', e));

