// CI entrypoint without changing repository workflows or package scripts.
// node scripts/stress-test-lab/native-ci.mjs [--native]
import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const directory = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
if (args.length > 1 || (args.length === 1 && args[0] !== '--native')) {
  console.error('Usage: node scripts/stress-test-lab/native-ci.mjs [--native]');
  process.exitCode = 1;
} else {
  function run(nodeArgs) {
    return new Promise((resolve, reject) => {
      const child = spawn(process.execPath, nodeArgs, { stdio: 'inherit', shell: false });
      child.once('error', reject);
      child.once('exit', (code, signal) => code === 0 ? resolve() : reject(new Error(`Check exited ${code ?? signal}`)));
    });
  }
  try {
    await run(['--test', join(directory, 'native-safety.test.mjs')]);
    if (args[0] === '--native') {
      await run([join(directory, 'native.mjs'), 'check']);
    } else {
      console.log('Native compilation not requested. Use --native on a runner with cached Rust dependencies and desktop build tools.');
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
