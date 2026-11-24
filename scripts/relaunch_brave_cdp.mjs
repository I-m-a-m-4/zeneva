import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';

console.log('1. Stopping existing Brave processes...');
spawnSync('taskkill', ['/F', '/IM', 'brave.exe', '/T'], { stdio: 'ignore' });

// Wait 2 seconds for locks to clear
spawnSync('powershell', ['-Command', 'Start-Sleep -Seconds 2']);

console.log('2. Launching Brave with remote debugging on port 9222...');
const exe = 'C:\\Users\\Bello Imam\\AppData\\Local\\BraveSoftware\\Brave-Browser\\Application\\brave.exe';

const child = spawn(exe, [
  '--remote-debugging-port=9222',
  '--restore-last-session'
], {
  detached: true,
  stdio: 'ignore'
});
child.unref();

console.log(`Brave spawned (PID ${child.pid}). Waiting for CDP port 9222...`);

async function poll(retries = 15) {
  for (let i = 0; i < retries; i++) {
    await new Promise(r => setTimeout(r, 1000));
    try {
      const res = await fetch('http://127.0.0.1:9222/json/list');
      if (res.ok) {
        const targets = await res.json();
        console.log(`\n>>> SUCCESS: CDP Port 9222 is active with ${targets.length} targets!`);
        for (let j = 0; j < targets.length; j++) {
          const t = targets[j];
          console.log(`[${j}] ${t.type} | ${t.title} | ${t.url}`);
        }
        return targets;
      }
    } catch (e) {
      process.stdout.write('.');
    }
  }
  console.log('\nTimed out waiting for port 9222.');
  return null;
}

poll();

