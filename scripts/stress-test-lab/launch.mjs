import { spawn } from 'node:child_process';
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const env = {};
for (const [key, value] of Object.entries(process.env)) {
  if (/^(path|systemroot|windir|comspec|pathext|temp|tmp|tmpdir|home|userprofile|localappdata|appdata|java_home|ci|term|lang)$/i.test(key)) env[key] = value;
}
env.GCLOUD_PROJECT = 'demo-zeneva-lab';
env.GOOGLE_CLOUD_PROJECT = 'demo-zeneva-lab';
env.FIREBASE_CLI_DISABLE_TELEMETRY = '1';
const args = process.argv.slice(2);
if (args.some(arg => !/^[a-z0-9=-]+$/.test(arg))) throw new Error('Only lab option names, case names, and integer values are accepted.');

// Stage a self-contained emulator config with a fresh copy of the real root
// firestore.rules beside it so firebase-tools v15 never rejects `../../firestore.rules`
// as outside the config directory.
const stageDir = join(root, '.stress-test-lab', 'emulator-config');
mkdirSync(stageDir, { recursive: true });
copyFileSync(join(root, 'firestore.rules'), join(stageDir, 'firestore.rules'));
const baseConfig = JSON.parse(readFileSync(join(root, 'scripts/stress-test-lab/firebase.json'), 'utf8'));
const stagedConfigPath = join(stageDir, 'firebase.json');
writeFileSync(stagedConfigPath, JSON.stringify({
  ...baseConfig,
  firestore: { ...(baseConfig.firestore || {}), rules: 'firestore.rules' },
}, null, 2));

const command = `node --experimental-sqlite --import tsx scripts/stress-test-lab/run.ts ${args.join(' ')}`;
const child = spawn(process.execPath, [require.resolve('firebase-tools/lib/bin/firebase.js'), 'emulators:exec', '--only', 'firestore', '--project', 'demo-zeneva-lab', '--config', stagedConfigPath, '--non-interactive', command], {
  cwd: root, env, stdio: 'inherit', timeout: 600000,
});
child.on('error', error => { console.error(error); process.exitCode = 1; });
child.on('exit', code => { process.exitCode = code ?? 1; });
