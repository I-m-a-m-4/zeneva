import { listTargets, Cdp } from './record/cdp.mjs';
import { writeFileSync } from 'node:fs';

const TARGET_ID = 'C3F50CA5228B7478C8EBF651E6BE16C0';

const PROMPT_TEXT = "Cinematic documentary close-up, dimly lit modern retail checkout counter, thermal receipt printer rapidly spitting paper receipts, cashier frantically pressing buttons on numeric pad, stacks of products behind, warm industrial lighting, shallow depth of field, 35mm film aesthetic, 4k.";

async function main() {
  const targets = await listTargets(9222);
  const flowPage = targets.find(t => t.id === TARGET_ID);

  const cdp = await Cdp.attach(flowPage.webSocketDebuggerUrl);
  await cdp.send('Runtime.enable');

  console.log('1. Locating prompt element and start generation button...');
  const res = await cdp.send('Runtime.evaluate', {
    expression: `(() => {
      const el = document.querySelector('[aria-label="Describe how to edit this video…"]');
      if (!el) return { success: false, error: 'Prompt element not found' };

      el.focus();
      // Set text using document.execCommand to trigger full rich-text event cycle
      document.execCommand('selectAll', false, null);
      document.execCommand('insertText', false, ${JSON.stringify(PROMPT_TEXT)});

      // Also ensure element has text
      if (!el.innerText.includes('Cinematic')) {
        el.innerText = ${JSON.stringify(PROMPT_TEXT)};
        el.dispatchEvent(new Event('input', { bubbles: true }));
      }

      // Check start button
      const btn = document.querySelector('button[aria-label="Start generation"]');
      const btnDisabled = btn ? btn.hasAttribute('disabled') || btn.getAttribute('aria-disabled') === 'true' : true;

      return {
        success: true,
        textSet: el.innerText.slice(0, 80),
        buttonFound: !!btn,
        buttonDisabled: btnDisabled
      };
    })()`,
    returnByValue: true
  });

  console.log('Injection result:', res.result.value);

  // Take a screenshot to verify text in prompt box
  await new Promise(r => setTimeout(r, 1000));
  const shot = await cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 90 });
  writeFileSync('C:\\Users\\Bello Imam\\Downloads\\zeneva\\scripts\\prompt_injected.jpg', Buffer.from(shot.data, 'base64'));
  console.log('Screenshot saved to scripts/prompt_injected.jpg');

  // If button is enabled, click it!
  if (res.result.value.buttonFound && !res.result.value.buttonDisabled) {
    console.log('2. Clicking "Start generation" button...');
    const clickRes = await cdp.send('Runtime.evaluate', {
      expression: `(() => {
        const btn = document.querySelector('button[aria-label="Start generation"]');
        if (btn) {
          btn.click();
          return 'Clicked start generation!';
        }
        return 'Button not found';
      })()`,
      returnByValue: true
    });
    console.log(clickRes.result.value);

    // Wait 3 seconds and take another screenshot to confirm generation started
    await new Promise(r => setTimeout(r, 3000));
    const shot2 = await cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 90 });
    writeFileSync('C:\\Users\\Bello Imam\\Downloads\\zeneva\\scripts\\generation_started.jpg', Buffer.from(shot2.data, 'base64'));
    console.log('Screenshot after clicking generate saved to scripts/generation_started.jpg');
  } else {
    console.log('Start button is disabled or not found. Inspecting why...');
  }

  cdp.close();
}

main().catch(console.error);

