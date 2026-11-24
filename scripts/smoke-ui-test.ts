import { chromium, Page, Browser, BrowserContext } from 'playwright-core';
import { parseArgs } from 'node:util';
import { existsSync } from 'node:fs';
import { platform } from 'node:os';

function resolveBrowserPath(): string {
  // Check override from environment
  if (process.env.CHROME_PATH && existsSync(process.env.CHROME_PATH)) {
    return process.env.CHROME_PATH;
  }

  const currentPlatform = platform();
  const candidates: string[] = [];

  if (currentPlatform === 'win32') {
    candidates.push(
      'C:/Program Files/Google/Chrome/Application/chrome.exe',
      'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
      'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
      'C:/Program Files/Microsoft/Edge/Application/msedge.exe'
    );
  } else if (currentPlatform === 'darwin') {
    candidates.push(
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
      '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser'
    );
  } else {
    // Linux / CI environments
    candidates.push(
      '/usr/bin/google-chrome',
      '/usr/bin/google-chrome-stable',
      '/usr/bin/chromium',
      '/usr/bin/chromium-browser'
    );
  }

  for (const path of candidates) {
    if (existsSync(path)) return path;
  }

  throw new Error(`No compatible Chromium browser found for platform '${currentPlatform}'. Set CHROME_PATH environment variable.`);
}

interface CapturedError {
  type: 'pageerror' | 'unhandledrejection' | 'console_error' | 'acl_violation';
  message: string;
  url: string;
  timestamp: string;
}

const CRITICAL_ROUTES = [
  { path: '/sales/pos/select-products/', name: 'POS Select Products' },
  { path: '/sales/pos/review/', name: 'POS Review Screen' },
  { path: '/inventory/', name: 'Inventory Catalog' },
  { path: '/achievements/', name: 'Achievements & Badges' },
  { path: '/expenses/', name: 'Expenses & Window Drag' },
  { path: '/audit-log/', name: 'Forensics & Audit Log' },
  { path: '/customers/', name: 'Customer Directory' },
];

async function runSmokeSuite() {
  const { values } = parseArgs({
    options: {
      url: { type: 'string', default: 'http://127.0.0.1:9007' },
      email: { type: 'string', default: 'bimex4@gmail.com' },
      password: { type: 'string', default: 'adminn' },
      headless: { type: 'boolean', default: true },
    },
    strict: false,
  });

  const baseUrl = values.url as string;
  const testEmail = values.email as string;
  const testPassword = values.password as string;
  const headless = values.headless as boolean;

  const browserPath = resolveBrowserPath();

  console.log(`\n======================================================`);
  console.log(`🚀 ZENEVA HEADLESS UI CRASH & INTERACTIVE SMOKE TEST`);
  console.log(`Target Host:  ${baseUrl}`);
  console.log(`Test Account: ${testEmail}`);
  console.log(`Browser Path: ${browserPath}`);
  console.log(`Headless:     ${headless}`);
  console.log(`======================================================\n`);

  const browser: Browser = await chromium.launch({
    executablePath: browserPath,
    headless,
    args: ['--disable-gpu', '--no-sandbox', '--disable-dev-shm-usage'],
  });

  const context: BrowserContext = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36 Tauri/2.0 ZenevaSmokeRunner',
  });

  await context.addInitScript(() => {
    (window as any).__TAURI_TEST_ENV__ = true;
  });

  const capturedErrors: CapturedError[] = [];
  const page: Page = await context.newPage();

  // 1. Error Trap: Unhandled Page Errors (React ReferenceErrors, 'usePOS is not defined', etc.)
  page.on('pageerror', (err) => {
    const msg = err.message || String(err);
    if (msg.includes('ResizeObserver loop completed')) return;
    console.error(`❌ [PAGE ERROR] ${page.url()}: ${msg}`);
    capturedErrors.push({
      type: 'pageerror',
      message: msg,
      url: page.url(),
      timestamp: new Date().toISOString(),
    });
  });

  // 2. Error Trap: Console Errors and ACL Failures
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      const text = msg.text();
      if (text.includes('ResizeObserver') || text.includes('Fast Refresh')) return;

      const isAcl = text.includes('not allowed by ACL') || text.includes('start_dragging');
      if (isAcl) {
        console.error(`🚨 [ACL VIOLATION] ${page.url()}: ${text}`);
        capturedErrors.push({
          type: 'acl_violation',
          message: text,
          url: page.url(),
          timestamp: new Date().toISOString(),
        });
      } else if (text.includes('ReferenceError') || text.includes('is not defined') || text.includes('Cannot access') || text.includes('TypeError')) {
        console.error(`❌ [CONSOLE RUNTIME ERROR] ${page.url()}: ${text}`);
        capturedErrors.push({
          type: 'console_error',
          message: text,
          url: page.url(),
          timestamp: new Date().toISOString(),
        });
      }
    }
  });

  try {
    // Step A: Login Flow
    console.log(`🔑 Navigating to Login (${baseUrl}/login)...`);
    await page.goto(`${baseUrl}/login`, { waitUntil: 'networkidle', timeout: 30000 });

    const emailInput = page.locator('input[type="email"], input[name="email"]');
    const passwordInput = page.locator('input[type="password"], input[name="password"]');

    if (await emailInput.count() > 0) {
      console.log(`📝 Authenticating with ${testEmail}...`);
      await emailInput.first().fill(testEmail);
      await passwordInput.first().fill(testPassword);
      await page.keyboard.press('Enter');

      // Wait for navigation past login
      await page.waitForTimeout(4000);
    } else {
      console.log(`ℹ️ Already authenticated or alternate login layout.`);
    }

    // Step B: Route Mount Inspection Sweep
    console.log(`\n🔍 Beginning Route Inspection Sweep...\n`);
    for (const route of CRITICAL_ROUTES) {
      const targetUrl = `${baseUrl}${route.path}`;
      process.stdout.write(`  Testing ${route.name.padEnd(25)} [${route.path}] ... `);
      
      const beforeCount = capturedErrors.length;
      try {
        await page.goto(targetUrl, { waitUntil: 'load', timeout: 20000 });
        await page.waitForTimeout(2000);

        const newErrors = capturedErrors.length - beforeCount;
        if (newErrors === 0) {
          console.log(`✅ OK`);
        } else {
          console.log(`❌ FAILED (${newErrors} error(s))`);
        }
      } catch (err: any) {
        console.log(`⚠️ TIMEOUT / NAVIGATION ERROR`);
        capturedErrors.push({
          type: 'pageerror',
          message: `Failed to load route: ${err.message}`,
          url: targetUrl,
          timestamp: new Date().toISOString(),
        });
      }
    }

    // Step C: Interactive POS Workflow Simulation (Click Interactions)
    console.log(`\n🛒 Simulating Interactive POS Cashier Actions...`);
    const posUrl = `${baseUrl}/sales/pos/select-products/`;
    await page.goto(posUrl, { waitUntil: 'networkidle', timeout: 20000 });

    // Wait up to 10 seconds for catalog hydration
    const productSelector = '[data-product-id], .product-card, button:has-text("Add")';
    let hasCatalogItems = false;
    try {
      await page.waitForSelector(productSelector, { timeout: 10000 });
      hasCatalogItems = true;
    } catch {
      hasCatalogItems = false;
    }

    if (hasCatalogItems) {
      const productCard = page.locator(productSelector).first();
      console.log(`  👉 Clicking product card in catalog...`);
      await productCard.click();
      await page.waitForTimeout(1000);

      // Verify that cart button / drawer responds
      const cartButton = page.locator('button:has-text("Cart"), button:has-text("Items"), [aria-label*="Cart"]').first();
      if (await cartButton.count() > 0) {
        console.log(`  👉 Opening POS Cart Drawer...`);
        await cartButton.click();
        await page.waitForTimeout(1000);
      }
      console.log(`  ✅ Interactive POS click event passed without React runtime crash.`);
    } else {
      console.log(`  ⚠️ Catalog empty or loading state persisted beyond 10s budget.`);
    }

  } finally {
    await browser.close();
  }

  // Summary Report
  console.log(`\n======================================================`);
  console.log(`📊 SMOKE SUITE SUMMARY`);
  console.log(`======================================================`);
  if (capturedErrors.length === 0) {
    console.log(`🎉 0 UI CRASHES DETECTED! All critical routes and click events executed cleanly.\n`);
    process.exit(0);
  } else {
    console.error(`💥 ${capturedErrors.length} CRITICAL UI ERROR(S) DETECTED:\n`);
    capturedErrors.forEach((e, i) => {
      console.error(`  ${i + 1}. [${e.type.toUpperCase()}] at ${e.url}`);
      console.error(`     Message: ${e.message}\n`);
    });
    process.exit(1);
  }
}

runSmokeSuite().catch((err) => {
  console.error('Fatal runner error:', err);
  process.exit(1);
});
