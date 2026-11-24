import { listTargets, Cdp } from './record/cdp.mjs';
import { writeFileSync, existsSync } from 'node:fs';

const TARGET_ID = 'C3F50CA5228B7478C8EBF651E6BE16C0';

const PROMPTS = [
  // Clip 1 is currently generating
  {
    num: 1,
    title: "Opening Friction",
    text: "Cinematic documentary close-up, dimly lit modern retail checkout counter, thermal receipt printer rapidly spitting paper receipts, cashier frantically pressing buttons on numeric pad, stacks of products behind, warm industrial lighting, shallow depth of field, 35mm film aesthetic, 4k."
  },
  {
    num: 2,
    title: "Paperwork Trap",
    text: "High-angle top-down shot of a store manager overwhelmed at a back-office desk, surrounded by chaotic stacks of paper invoices, handwritten stock tally books, blue glow from laptop screen, photorealistic, documentary feel."
  },
  {
    num: 3,
    title: "Busy Store Reality",
    text: "Smooth gliding camera through bright convenience store aisles packed with shoppers picking items off shelves, lively retail bustle, golden hour light through storefront windows, 4k."
  },
  {
    num: 4,
    title: "Founders Credibility",
    text: "Eye-level two-shot of two young retail tech founders sitting side-by-side in an empty boutique store, wearing clean dark navy sweaters, natural warm cinematic lighting, authentic conversational documentary style."
  },
  {
    num: 5,
    title: "AI Camera Scan",
    text: "First-person POV holding modern smartphone, camera lens scanning retail shelves lined with grocery and beverage packages, clean bright ambient lighting, sharp focus."
  },
  {
    num: 6,
    title: "Fast Tablet Checkout",
    text: "Over-the-shoulder medium shot of cashier briskly tapping a sleek tablet POS interface, instant responsive checkout, customer receiving digital receipt on phone, smiling."
  },
  {
    num: 7,
    title: "Owner Peace of Mind",
    text: "Cinematic tracking shot following store owner switching off office lights, locking glass storefront doors, smiling calmly into warm evening sunset, uplifting cinematic resolution, 4k."
  }
];

async function sleep(ms) {
  return new Promise(r => setTimeout(r, ms));
}

async function main() {
  const targets = await listTargets(9222);
  const flowPage = targets.find(t => t.id === TARGET_ID);
  if (!flowPage) {
    console.error('Flow page target not found!');
    return;
  }

  const cdp = await Cdp.attach(flowPage.webSocketDebuggerUrl);
  await cdp.send('Runtime.enable');
  await cdp.send('Page.enable');

  console.log('=== ZENEVA LAUNCH VIDEO GENERATION PIPELINE ===');

  // Helper: wait for generation to complete
  async function waitForGeneration(clipNum) {
    console.log(`[Clip ${clipNum}] Monitoring generation progress...`);
    let rendering = true;
    let pollCount = 0;
    while (rendering) {
      await sleep(4000);
      pollCount++;
      const res = await cdp.send('Runtime.evaluate', {
        expression: `(() => {
          const progressBars = document.querySelectorAll('.progress-bar-fill, .progress-bar-dot, [class*="spinner"]');
          const video = document.querySelector('video');
          const hasVideo = !!video && (video.src || video.currentSrc);
          return {
            isGenerating: progressBars.length > 0,
            hasVideo: hasVideo,
            videoSrc: hasVideo ? (video.src || video.currentSrc) : null
          };
        })()`,
        returnByValue: true
      });

      const { isGenerating, hasVideo, videoSrc } = res.result.value;
      if (pollCount % 3 === 0) {
        console.log(`[Clip ${clipNum}] Status: generating=${isGenerating}, videoReady=${hasVideo}`);
      }

      if (!isGenerating && pollCount > 3) {
        console.log(`>>> [Clip ${clipNum}] GENERATION COMPLETE! Video URL: ${videoSrc || 'Ready on canvas'}`);
        rendering = false;
        break;
      }

      if (pollCount > 60) { // 4 minutes timeout
        console.log(`[Clip ${clipNum}] Timeout reached. Proceeding to inspect state...`);
        break;
      }
    }

    // Take screenshot
    const shot = await cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 85 });
    writeFileSync(`C:\\Users\\Bello Imam\\Downloads\\zeneva\\scripts\\clip_${clipNum}_done.jpg`, Buffer.from(shot.data, 'base64'));
    console.log(`Screenshot saved for Clip ${clipNum}.`);

    // Download clip
    console.log(`[Clip ${clipNum}] Triggering download...`);
    await cdp.send('Runtime.evaluate', {
      expression: `(() => {
        const dlBtn = document.querySelector('button[aria-label="Download media"]');
        if (dlBtn) dlBtn.click();
      })()`
    });
    await sleep(2500);
  }

  // Wait for Clip 1 (which was already started)
  await waitForGeneration(1);

  // Generate Clips 2 through 7
  for (let i = 1; i < PROMPTS.length; i++) {
    const prompt = PROMPTS[i];
    console.log(`\n========================================`);
    console.log(`Starting Clip ${prompt.num}: ${prompt.title}`);
    console.log(`Prompt: "${prompt.text.slice(0, 60)}..."`);
    console.log(`========================================`);

    // 1. Click "Add clip" button on timeline
    console.log(`[Clip ${prompt.num}] Clicking "Add clip" on timeline...`);
    await cdp.send('Runtime.evaluate', {
      expression: `(() => {
        const addBtn = document.querySelector('button[aria-label="Add clip"]');
        if (addBtn) addBtn.click();
      })()`
    });
    await sleep(1500);

    // 2. Inject prompt into prompt box
    console.log(`[Clip ${prompt.num}] Injecting prompt text...`);
    await cdp.send('Runtime.evaluate', {
      expression: `(() => {
        const el = document.querySelector('[aria-label="Describe how to edit this video…"]') ||
                 document.querySelector('[contenteditable="true"]');
        if (!el) return false;
        el.focus();
        document.execCommand('selectAll', false, null);
        document.execCommand('insertText', false, ${JSON.stringify(prompt.text)});
        if (!el.innerText.includes('${prompt.text.slice(0, 15)}')) {
          el.innerText = ${JSON.stringify(prompt.text)};
          el.dispatchEvent(new Event('input', { bubbles: true }));
        }
        return true;
      })()`
    });
    await sleep(1200);

    // 3. Click "Start generation" button
    console.log(`[Clip ${prompt.num}] Clicking "Start generation"...`);
    const clickRes = await cdp.send('Runtime.evaluate', {
      expression: `(() => {
        const allButtons = Array.from(document.querySelectorAll('button'));
        const arrowBtn = allButtons.find(b => {
          const text = (b.innerText || '').trim();
          const label = b.getAttribute('aria-label') || '';
          return text.includes('arrow_forward') || label.includes('generation');
        });
        if (arrowBtn) {
          arrowBtn.click();
          return true;
        }
        return false;
      })()`,
      returnByValue: true
    });
    console.log(`[Clip ${prompt.num}] Start clicked:`, clickRes.result.value);

    // 4. Wait for generation to complete and download
    await waitForGeneration(prompt.num);
  }

  console.log('\n🎉 ALL 7 CLIPS GENERATED AND INITIATED FOR DOWNLOAD SUCCESSFULLY! 🎉');
  cdp.close();
}

main().catch(console.error);

