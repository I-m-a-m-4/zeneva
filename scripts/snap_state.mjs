import { listTargets, Cdp } from './record/cdp.mjs';
import { writeFileSync } from 'node:fs';

const TARGET_ID = 'C3F50CA5228B7478C8EBF651E6BE16C0';

async function main() {
  const targets = await listTargets(9222);
  const flowPage = targets.find(t => t.id === TARGET_ID);

  const cdp = await Cdp.attach(flowPage.webSocketDebuggerUrl);
  await cdp.send('Page.enable');

  const shot = await cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 90 });
  writeFileSync('C:\\Users\\Bello Imam\\Downloads\\zeneva\\scripts\\flow_current_state.jpg', Buffer.from(shot.data, 'base64'));
  console.log('Saved to scripts/flow_current_state.jpg');

  cdp.close();
}

main().catch(console.error);
