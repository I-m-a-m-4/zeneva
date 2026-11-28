import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootOutDir = path.resolve(__dirname, '../../public/videos/import-guides');
fs.mkdirSync(rootOutDir, { recursive: true });

const browserCandidates = [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
];
const browserExecutable = browserCandidates.find((p) => fs.existsSync(p));

const renders = [
  { id: 'InvoicesExcelGuide', out: 'invoices-excel-guide.mp4' },
  { id: 'SalesExcelGuide', out: 'sales-excel-guide.mp4' },
  { id: 'InventoryExcelGuide', out: 'inventory-excel-guide.mp4' },
  { id: 'CustomersExcelGuide', out: 'customers-excel-guide.mp4' },
];

const remotionCliEntry = path.join(__dirname, 'node_modules', '@remotion', 'cli', 'remotion-cli.js');
if (!fs.existsSync(remotionCliEntry)) {
  throw new Error(`Remotion CLI entry not found at ${remotionCliEntry}`);
}

for (const item of renders) {
  const outPath = path.join(rootOutDir, item.out);
  const args = [
    remotionCliEntry,
    'render',
    'src/index.ts',
    item.id,
    outPath,
    '--codec=h264',
    '--pixel-format=yuv420p',
    '--crf=22',
    '--muted',
    '--overwrite',
  ];
  if (browserExecutable) {
    args.push(`--browser-executable=${browserExecutable}`);
  }
  console.log(`\n▶ Rendering ${item.id} → ${outPath}`);
  const res = spawnSync(process.execPath, args, {
    cwd: __dirname,
    stdio: 'inherit',
    shell: false,
  });
  if (res.status !== 0) {
    throw new Error(`Remotion render failed for ${item.id} (exit ${res.status})`);
  }
  const sizeKb = (fs.statSync(outPath).size / 1024).toFixed(1);
  console.log(`✅ Rendered ${item.out} (${sizeKb} KB)`);
}

console.log('\n🎉 All 4 Remotion Excel guide videos rendered to public/videos/import-guides/!');
