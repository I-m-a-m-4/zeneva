import { execSync } from 'node:child_process';

try {
  const out = execSync('netstat -ano -p tcp', { encoding: 'utf8' });
  const lines = out.split('\n').filter(l => l.includes('LISTENING'));
  console.log('Active listening ports:');
  const ports = [];
  for (const line of lines) {
    const parts = line.trim().split(/\s+/);
    if (parts.length >= 2) {
      const addr = parts[1];
      const port = addr.split(':').pop();
      ports.push(port);
      if (['9222', '9223', '9224', '9322'].includes(port)) {
        console.log('MATCH:', line.trim());
      }
    }
  }
  console.log('All listening ports:', ports.join(', '));
} catch (e) {
  console.error(e.message);
}

