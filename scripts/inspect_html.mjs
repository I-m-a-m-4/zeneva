import { listTargets, Cdp } from './record/cdp.mjs';

async function main() {
  const targets = await listTargets(9222);
  const flow = targets.find(t => t.url && t.url.includes('flow.google.com'));
  
  const cdp = await Cdp.attach(flow.webSocketDebuggerUrl);
  await cdp.send('Runtime.enable');

  const res = await cdp.send('Runtime.evaluate', {
    expression: `(() => {
      return {
        htmlPreview: document.body.innerHTML.slice(0, 1000),
        htmlLength: document.body.innerHTML.length,
        scripts: Array.from(document.querySelectorAll('script')).map(s => s.src || 'inline'),
        iframes: Array.from(document.querySelectorAll('iframe')).map(f => f.src),
        readyState: document.readyState
      };
    })()`,
    returnByValue: true
  });

  console.log('Page info:', JSON.stringify(res.result.value, null, 2));
  cdp.close();
}

main().catch(console.error);

