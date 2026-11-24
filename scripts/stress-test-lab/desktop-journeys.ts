import assert from 'node:assert/strict';
import type { Page } from 'playwright-core';
import { createAppVerifier, eventually } from './app-data';

export interface DesktopDriver {
  page: Page;
  restart(): Promise<void>;
  offline(value: boolean): Promise<void>;
}
export type JourneyResult = { name: string; status: 'passed' | 'failed' | 'blocked'; durationMs: number; error?: string };

export async function installOverlayHandlers(page: Page) {
  await page.addLocatorHandler(page.locator('.driver-popover-close-btn'), async locator => { await locator.click(); });
  await page.addLocatorHandler(page.getByText('Bulk AI Image Fetch is Here!', { exact: true }), async () => {
    await page.locator('button[title="Close"]:visible').click();
  });
  await page.addLocatorHandler(page.getByRole('button', { name: 'Dismiss offer', exact: true }), async locator => { await locator.click(); });
}

export async function nativeRows(page: Page, sql: string, values: unknown[] = []) {
  assert.match(sql, /^(SELECT|PRAGMA)\b/);
  return page.evaluate(async ({ sql, values }) => {
    const native = (window as any).__TAURI_INTERNALS__;
    if (!native) throw new Error('Actual Tauri IPC is required; browser mocks are not accepted.');
    return native.invoke('plugin:sql|select', { db: 'sqlite:zeneva.db', query: sql, values });
  }, { sql, values });
}

export async function runDesktopJourneys(driver: DesktopDriver, runId: string, artifact: (name: string) => string): Promise<JourneyResult[]> {
  const email = `desktop-${runId}@stress-lab.invalid`;
  const password = `Synthetic-${runId}-Only!`;
  const name = `Lab Item ${runId.slice(0, 8)}`;
  const businessName = `Lab Retail ${runId.slice(0, 8)}`;
  const verify = await createAppVerifier(email);
  const results: JourneyResult[] = [];
  let blockedBy = '';
  const page = () => driver.page;
  const go = async (path: string) => {
    await page().goto(new URL(path, page().url()).href);
  };
  async function step(title: string, run: () => Promise<void>) {
    if (blockedBy) { results.push({ name: title, status: 'blocked', durationMs: 0, error: `Prerequisite failed: ${blockedBy}` }); return; }
    const start = Date.now();
    try {
      await run();
      const crash = page().getByRole('heading', { name: 'Something went wrong', exact: true });
      assert.equal(await crash.isVisible(), false, 'The application entered its crash screen.');
      results.push({ name: title, status: 'passed', durationMs: Date.now() - start });
      console.log(`PASS desktop: ${title}`);
    } catch (error) {
      blockedBy = title;
      results.push({ name: title, status: 'failed', durationMs: Date.now() - start, error: String(error) });
      await page().screenshot({ path: artifact('desktop-failure.png'), fullPage: true }).catch(() => {});
      console.error(`FAIL desktop: ${title}: ${String(error)}`);
    }
  }
  async function assertStock(stock: number) {
    await eventually(() => verify.product(name), product => assert.equal(product.stock, stock));
    await eventually(() => nativeRows(page(), 'SELECT data FROM products WHERE business_id = $1', [verify.businessId]), rows => {
      const product = rows.map((row: any) => JSON.parse(row.data)).find((row: any) => row.name === name);
      assert.equal(product?.stock, stock, 'Actual Tauri SQLite mirror must agree with cloud stock.');
    });
  }
  async function checkout(kind: 'cash' | 'invoice' = 'cash') {
    await go('/sales/pos/select-products/');
    const search = page().getByPlaceholder('Search name or SKU...', { exact: true });
    await search.fill(name);
    await search.press('Enter');
    await page().locator('input[type="number"][min="1"]:visible').fill('3');
    await page().getByRole('button', { name: 'Next: Customer', exact: true }).click();
    await page().getByRole('button', { name: 'Next: Payment', exact: true }).click();
    await page().locator(`label[for="${kind}"]`).click();
    if (kind === 'cash') await page().locator('#amountReceived').fill('75');
    await page().locator('#discount').fill('0');
    await page().locator('#tax').fill('0');
    const print = page().locator('#auto-print');
    if ((await print.getAttribute('data-state')) === 'checked' || await print.isChecked()) await print.click();
    await page().getByRole('button', { name: 'Review & Complete', exact: true }).click();
    await page().getByRole('button', { name: kind === 'cash' ? 'Complete Sale' : 'Issue Professional Invoice', exact: true }).dblclick();
    await page().waitForURL('**/sales/pos/select-products/**');
  }
  try {
    await installOverlayHandlers(page());
    await step('signup and onboarding through real screens', async () => {
      await go('/signup/');
      await page().locator('input[name="email"]').fill(email);
      await page().locator('input[name="password"]').fill(password);
      await page().getByRole('button', { name: 'Create an account', exact: true }).click();
      await page().waitForURL('**/onboarding/**');
      await page().locator('input[name="organizationName"]').fill(businessName);
      await page().getByRole('radio', { name: 'Retail & E-commerce', exact: true }).click();
      await page().getByRole('button', { name: 'Next', exact: true }).click();
      await page().locator('input[name="state"]').fill('Lagos');
      const country = page().getByRole('combobox').filter({ hasText: /Select Country|Nigeria/ });
      if (!(await country.innerText()).includes('Nigeria')) {
        await country.click();
        await page().getByPlaceholder('Search countries...').fill('Nigeria');
        await page().getByRole('option', { name: 'Nigeria', exact: true }).click();
      }
      await page().getByRole('button', { name: 'Next', exact: true }).click();
      await page().getByRole('button', { name: 'Finish Setup', exact: true }).click();
      await page().waitForURL('**/inventory/**');
      await eventually(() => verify.owner(), ({ profile, business }) => {
        assert.equal(profile.surveyCompleted, true);
        assert.equal(business?.name, businessName);
      });
    });
    await step('logout, rejected password, and successful login', async () => {
      await page().locator('[data-sidebar="footer"] button[aria-haspopup="menu"]').click();
      await page().getByRole('menuitem', { name: 'Logout', exact: true }).click();
      await go('/login/');
      await page().locator('#email').fill(email);
      await page().locator('#password').fill(`${password}-wrong`);
      await page().getByRole('button', { name: 'Login', exact: true }).click();
      await page().getByText(/invalid.*credentials|incorrect.*password|Login Failed|Invalid Credentials/i).first().waitFor();
      assert.ok(new URL(page().url()).pathname.startsWith('/login'));
      await page().locator('#password').fill(password);
      await page().getByRole('button', { name: 'Login', exact: true }).click();
      await page().waitForURL('**/sales/pos/select-products/**');
    });
    await step('save product through UI and persist through real SQLite', async () => {
      await go('/inventory/add/');
      for (const [field, value] of Object.entries({ name, stock: '100', price: '25', costPrice: '10' })) {
        await page().locator(`input[name="${field}"]`).fill(value);
      }
      await page().getByRole('button', { name: 'Save Product', exact: true }).filter({ visible: true }).click();
      await page().waitForURL('**/inventory/**');
      await assertStock(100);
    });
    await step('close and reopen actual desktop preserving login and catalogue', async () => {
      await driver.restart();
      await installOverlayHandlers(page());
      await go('/inventory/');
      await page().getByText(name, { exact: true }).first().waitFor();
      await assertStock(100);
      const integrity = await nativeRows(page(), 'PRAGMA integrity_check');
      assert.deepEqual(integrity, [{ integrity_check: 'ok' }]);
    });
    await step('restock updates stock and history exactly once', async () => {
      const row = page().getByRole('row').filter({ hasText: name });
      await row.locator('button[aria-haspopup="menu"]').click();
      await page().getByRole('menuitem', { name: 'Quick Restock', exact: true }).click();
      await page().locator('#restockQty').fill('5');
      await page().getByRole('button', { name: 'Save Stock', exact: true }).click();
      await assertStock(105);
      const product = await verify.product(name);
      await eventually(() => verify.rows('inventory_transactions'), rows => {
        const restocks = rows.filter(row => row.productId === product.id && row.type === 'in');
        assert.equal(restocks.filter(row => row.quantity === 5).length, 1);
      });
    });
    await step('checkout double-click creates one sale and one deduction', async () => {
      await checkout();
      await assertStock(102);
      await eventually(() => verify.rows('receipts'), rows => {
        assert.equal(rows.length, 1);
        assert.equal(rows[0].total, 75);
        assert.equal(rows[0].items[0].quantity, 3);
      });
      const [receipt] = await verify.rows('receipts');
      const journals = (await verify.rows('inventory_transactions')).filter(row => row.referenceId === receipt.id);
      assert.equal(journals.length, 1);
      assert.equal(journals[0].unitsMoved, 3);
      const product = await verify.product(name);
      await go(`/inventory/details/?id=${product.id}`);
      await page().getByRole('tab', { name: 'Stock & Sales History', exact: true }).click();
      await page().getByText('Stock Out', { exact: true }).first().waitFor();
    });
    await step('offline checkout survives desktop restart and reconnect', async () => {
      await driver.offline(true);
      await checkout();
      await eventually(() => nativeRows(page(), 'SELECT * FROM sync_queue WHERE business_id = $1', [verify.businessId]), rows => {
        assert.ok(rows.some((row: any) => row.action_type === 'complete-sale'), 'Unsent sale must reach actual SQLite before restart.');
      });
      assert.equal((await verify.product(name)).stock, 102, 'Cloud stock must not change while the desktop is offline.');
      await driver.restart();
      await installOverlayHandlers(page());
      await go('/inventory/');
      await page().getByText(name, { exact: true }).first().waitFor();
      await driver.offline(false);
      await assertStock(99);
      await eventually(() => verify.rows('receipts'), rows => assert.equal(rows.length, 2));
      await eventually(() => nativeRows(page(), 'SELECT * FROM sync_queue WHERE business_id = $1', [verify.businessId]), rows => assert.equal(rows.length, 0));
      await driver.restart();
      await installOverlayHandlers(page());
      await go('/inventory/');
      await assertStock(99);
      assert.equal((await verify.rows('receipts')).length, 2);
    });
    await step('void restores stock once and removes the original receipt', async () => {
      const [receipt] = await verify.rows('receipts');
      await go('/receipts/');
      const row = page().getByRole('row').filter({ hasText: receipt.receiptNumber });
      await row.getByRole('button', { name: 'Toggle menu', exact: true }).click();
      await page().getByRole('menuitem', { name: 'Void Sale', exact: true }).click();
      await page().getByRole('alertdialog').getByRole('button', { name: 'Void Sale', exact: true }).click();
      await assertStock(102);
      await eventually(() => verify.rows('receipts'), rows => { assert.equal(rows.length, 1); assert.ok(rows.every(row => row.id !== receipt.id)); });
    });
    await step('invoice settlement does not deduct stock twice', async () => {
      await checkout('invoice');
      await assertStock(99);
      const invoices = await eventually(() => verify.rows('invoices'), rows => assert.equal(rows.length, 1));
      assert.equal(invoices[0].status, 'unpaid');
      await go(`/invoice/details/?id=${invoices[0].id}`);
      await page().getByRole('button', { name: 'Mark as Paid', exact: true }).click();
      await eventually(() => verify.rows('invoices'), rows => assert.equal(rows[0].status, 'paid'));
      await assertStock(99);
    });
  } finally {
    await verify.close();
  }
  return results;
}
