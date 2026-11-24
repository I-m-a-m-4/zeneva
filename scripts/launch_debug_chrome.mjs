import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';

console.log('1. Terminating any stale Chrome background processes...');
spawnSync('taskkill', ['/F', '/IM', 'chrome.exe', '/T'], { stdio: 'ignore' });

console.log('2. Spawning Chrome with remote debugging on port 9222...');
const exe = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const userDataDir = 'C:\\Users\\Bello Imam\\AppData\\Local\\Google\\Chrome\\User Data';
const targetUrl = 'https://flow.google.com/project/0f97fe6e-6d33-4178-b40d-748278a36513/edit/34ef004f-0500-4d36-869e-15d530dc55f7';

const child = spawn(exe, [
  '--remote-debugging-port=9222',
  `--user-data-dir=${userDataDir}`,
  '--no-first-run',
  '--no-default-browser-check',
  targetUrl
], {
  detached: true,
  stdio: 'ignore'
});
child.unref();

console.log(`Spawned Chrome (PID ${child.pid}). Waiting 4 seconds for DevToolsActivePort...`);

setTimeout(async () => {
  const portFile = `${userDataDir}\\DevToolsActivePort`;
  if (existsSync(portFile)) {
    console.log('DevToolsActivePort found:');
    console.log(readFileSync(portFile, 'utf8'));
  } else {
    console.log('DevToolsActivePort not found on disk yet.');
  }

  try {
    const res = await fetch('http://127.0.0.1:9222/json/list');
    const targets = await res.json();
    console.log(`Success! CDP is active with ${targets.length} targets:`);
    for (const t of targets) {
      console.log(`- [${t.type}] ${t.title} -> ${t.url}`);
    }
  } catch (err) {
    console.log('CDP fetch failed:', err.message);
  }
}, 4000);

