import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { projectRoot } from '../session';
import {
  ALL_PERMISSION_IDS,
  buildDefaultPermissionsForRole,
  countCustomPermissions,
  getDefaultPermissionForRole,
  hasUserPermission,
  isBusinessAdminOrOwner,
  isBusinessOwner,
  type PermissionId,
} from '../../../src/lib/permissions';
import {
  classifyExpiryBucket,
  daysUntilExpiry,
  parseExpiryDate,
  summarizeInventoryExpiry,
} from '../../../src/lib/expiry';

export async function run() {
  const OWNER_ID = 'uid-owner-1';

  // ── 1. Role Baselines ─────────────────────────────────────────────────────
  const admin = { id: 'uid-admin', role: 'admin' as const, email: 'admin@shop.test' };
  const owner = { id: OWNER_ID, role: 'admin' as const, email: 'owner@shop.test' };
  const manager = { id: 'uid-mgr', role: 'manager' as const, email: 'mgr@shop.test' };
  const cashier = { id: 'uid-cashier', role: 'vendor_operator' as const, email: 'cashier@shop.test' };

  // Admin gets everything by default
  for (const perm of ALL_PERMISSION_IDS) {
    assert.equal(hasUserPermission(admin, perm, { businessOwnerId: OWNER_ID }), true, `Admin default must allow ${perm}`);
  }

  // Manager gets operations but NOT reports / audit logs / export by default
  assert.equal(hasUserPermission(manager, 'record_sales', { businessOwnerId: OWNER_ID }), true);
  assert.equal(hasUserPermission(manager, 'manage_inventory', { businessOwnerId: OWNER_ID }), true);
  assert.equal(hasUserPermission(manager, 'view_customers', { businessOwnerId: OWNER_ID }), true);
  assert.equal(hasUserPermission(manager, 'apply_discounts', { businessOwnerId: OWNER_ID }), true);
  assert.equal(hasUserPermission(manager, 'override_prices', { businessOwnerId: OWNER_ID }), true);
  assert.equal(hasUserPermission(manager, 'void_sales', { businessOwnerId: OWNER_ID }), true);
  assert.equal(hasUserPermission(manager, 'manage_online_orders', { businessOwnerId: OWNER_ID }), true);
  assert.equal(hasUserPermission(manager, 'view_reports', { businessOwnerId: OWNER_ID }), false);
  assert.equal(hasUserPermission(manager, 'view_audit_logs', { businessOwnerId: OWNER_ID }), false);
  assert.equal(hasUserPermission(manager, 'export_data', { businessOwnerId: OWNER_ID }), false);

  // Vendor Operator gets POS + Customers ONLY by default
  assert.equal(hasUserPermission(cashier, 'record_sales', { businessOwnerId: OWNER_ID }), true);
  assert.equal(hasUserPermission(cashier, 'view_customers', { businessOwnerId: OWNER_ID }), true);
  const deniedForCashier: PermissionId[] = [
    'view_reports',
    'manage_inventory',
    'apply_discounts',
    'override_prices',
    'void_sales',
    'view_audit_logs',
    'manage_online_orders',
    'export_data',
  ];
  for (const perm of deniedForCashier) {
    assert.equal(
      hasUserPermission(cashier, perm, { businessOwnerId: OWNER_ID }),
      false,
      `Vendor operator default must deny ${perm}`,
    );
  }

  // ── 2. Explicit Grants & Explicit Revokes ─────────────────────────────────
  // Admin explicitly grants a Cashier `apply_discounts`, `override_prices`, `void_sales`, `view_audit_logs`, `export_data`
  const promotedCashier = {
    ...cashier,
    permissions: {
      apply_discounts: true,
      override_prices: true,
      void_sales: true,
      view_audit_logs: true,
      export_data: true,
      manage_inventory: true,
    },
  };
  assert.equal(hasUserPermission(promotedCashier, 'apply_discounts', { businessOwnerId: OWNER_ID }), true);
  assert.equal(
    hasUserPermission(promotedCashier, 'override_prices', { businessOwnerId: OWNER_ID, storeSettingFallback: false }),
    true,
    'Explicit override_prices: true must work even when store-wide allowPosPriceOverride is OFF',
  );
  assert.equal(hasUserPermission(promotedCashier, 'void_sales', { businessOwnerId: OWNER_ID }), true);
  assert.equal(hasUserPermission(promotedCashier, 'view_audit_logs', { businessOwnerId: OWNER_ID }), true);
  assert.equal(hasUserPermission(promotedCashier, 'export_data', { businessOwnerId: OWNER_ID }), true);
  assert.equal(hasUserPermission(promotedCashier, 'manage_inventory', { businessOwnerId: OWNER_ID }), true);
  assert.equal(countCustomPermissions(promotedCashier), 6);

  // Admin explicitly revokes `void_sales`, `apply_discounts`, `override_prices`, `manage_inventory` from a Manager
  const restrictedManager = {
    ...manager,
    permissions: {
      void_sales: false,
      apply_discounts: false,
      override_prices: false,
      manage_inventory: false,
    },
  };
  assert.equal(hasUserPermission(restrictedManager, 'void_sales', { businessOwnerId: OWNER_ID }), false);
  assert.equal(hasUserPermission(restrictedManager, 'apply_discounts', { businessOwnerId: OWNER_ID }), false);
  assert.equal(
    hasUserPermission(restrictedManager, 'override_prices', { businessOwnerId: OWNER_ID, storeSettingFallback: true }),
    false,
    'Explicit override_prices: false must block even when store-wide allowPosPriceOverride is ON',
  );
  assert.equal(hasUserPermission(restrictedManager, 'manage_inventory', { businessOwnerId: OWNER_ID }), false);
  assert.equal(countCustomPermissions(restrictedManager), 4);

  // Store-wide fallback only applies when permission is UNSET
  assert.equal(
    hasUserPermission(cashier, 'override_prices', { businessOwnerId: OWNER_ID, storeSettingFallback: true }),
    true,
  );
  assert.equal(
    hasUserPermission(cashier, 'override_prices', { businessOwnerId: OWNER_ID, storeSettingFallback: false }),
    false,
  );

  // ── 3. Owner Safety & Role Demotion Reset ─────────────────────────────────
  const tamperedOwner = {
    ...owner,
    permissions: { void_sales: false, export_data: false, view_reports: false },
  };
  assert.equal(isBusinessOwner(tamperedOwner, OWNER_ID), true);
  assert.equal(isBusinessAdminOrOwner(tamperedOwner, OWNER_ID), true);
  assert.equal(hasUserPermission(tamperedOwner, 'void_sales', { businessOwnerId: OWNER_ID }), true);
  assert.equal(hasUserPermission(tamperedOwner, 'export_data', { businessOwnerId: OWNER_ID }), true);

  // Demoting a Manager -> Vendor Operator resets every elevated Manager permission
  const demotedPerms = buildDefaultPermissionsForRole('vendor_operator');
  assert.equal(demotedPerms.record_sales, true);
  assert.equal(demotedPerms.view_customers, true);
  assert.equal(demotedPerms.manage_inventory, false);
  assert.equal(demotedPerms.void_sales, false);
  assert.equal(demotedPerms.apply_discounts, false);
  assert.equal(demotedPerms.override_prices, false);
  assert.equal(demotedPerms.view_audit_logs, false);
  assert.equal(demotedPerms.export_data, false);
  assert.equal(
    countCustomPermissions({ ...cashier, permissions: demotedPerms }),
    0,
    'Reset permissions for vendor_operator must show 0 custom overrides',
  );
  assert.equal(getDefaultPermissionForRole('view_audit_logs', 'manager'), false);

  // ── 4. Expiry Classifier Regression Check ─────────────────────────────────
  const now = new Date('2026-12-05T12:00:00Z');
  assert.equal(classifyExpiryBucket(daysUntilExpiry(new Date('2026-12-01T00:00:00Z'), now)), 'expired');
  assert.equal(classifyExpiryBucket(daysUntilExpiry(new Date('2026-12-10T00:00:00Z'), now)), 'critical_30');
  assert.equal(classifyExpiryBucket(daysUntilExpiry(new Date('2027-01-25T00:00:00Z'), now)), 'warning_90');
  assert.equal(classifyExpiryBucket(daysUntilExpiry(new Date('2027-08-01T00:00:00Z'), now)), 'safe');
  assert.equal(classifyExpiryBucket(null), 'no_date');
  assert.equal(parseExpiryDate(undefined), null);
  const expSummary = summarizeInventoryExpiry(
    [
      { id: 'p1', name: 'Expired Cream', price: 1000, stock: 5, expiryDate: new Date('2026-12-01T00:00:00Z') } as any,
      { id: 'p2', name: 'Urgent Serum', price: 2000, stock: 3, expiryDate: new Date('2026-12-20T00:00:00Z') } as any,
      { id: 'p3', name: 'Safe Lotion', price: 1500, stock: 10, expiryDate: new Date('2027-09-01T00:00:00Z') } as any,
      { id: 'p4', name: 'Consultation', price: 5000, stock: 0, categoryType: 'service' } as any,
    ],
    now,
  );
  assert.equal(expSummary.expiredCount, 1);
  assert.equal(expSummary.critical30Count, 1);
  assert.equal(expSummary.urgentCount, 2);
  assert.equal(expSummary.safeCount, 1);
  assert.equal(expSummary.urgentRetailValue, 1000 * 5 + 2000 * 3);

  // ── 5. Permanent Source-Code Regression Invariants ────────────────────────
  const readSrc = (rel: string) => readFileSync(join(projectRoot, rel), 'utf8');

  // Every permission surface wired to canonical hasUserPermission
  assert.ok(readSrc('src/app/(app)/sales/pos/payment/page.tsx').includes("hasUserPermission(currentUserProfile, 'apply_discounts'"), 'POS payment must enforce apply_discounts');
  assert.ok(readSrc('src/app/(app)/sales/pos/select-products/page.tsx').includes("hasUserPermission(currentUserProfile, 'override_prices'"), 'POS select-products must enforce override_prices');
  assert.ok(readSrc('src/app/(app)/receipts/page.tsx').includes("hasUserPermission(currentUser, 'void_sales'"), 'Receipts list must enforce void_sales via hasUserPermission');
  assert.ok(readSrc('src/app/(app)/invoices/page.tsx').includes("hasUserPermission(currentUser, 'void_sales'"), 'Invoices list must enforce void_sales via hasUserPermission');
  assert.ok(readSrc('src/app/receipts/details/page.tsx').includes("hasUserPermission(currentUserProfile, 'void_sales'"), 'Receipt details must enforce void_sales via hasUserPermission');
  assert.ok(readSrc('src/app/invoice/details/page.tsx').includes("hasUserPermission(currentUserProfile, 'void_sales'"), 'Invoice details must enforce void_sales via hasUserPermission');
  assert.ok(readSrc('src/app/(app)/reports/page.tsx').includes("hasUserPermission(currentUserProfile, 'export_data'"), 'Reports page must enforce export_data');
  assert.ok(readSrc('src/app/(app)/users/page.tsx').includes('permissions: {}'), 'Users role change must clear stale custom permission overrides');

  // pos-context addToQueue enforces all 4 mutation gates & processQueue handles update-settings
  const posContextSrc = readSrc('src/context/pos-context.tsx');
  assert.ok(posContextSrc.includes("hasUserPermission(effectiveProfile, 'record_sales'"), 'addToQueue must enforce record_sales');
  assert.ok(posContextSrc.includes("hasUserPermission(effectiveProfile, 'manage_inventory'"), 'addToQueue must enforce manage_inventory');
  assert.ok(posContextSrc.includes("hasUserPermission(effectiveProfile, 'view_customers'"), 'addToQueue must enforce view_customers');
  assert.ok(posContextSrc.includes("hasUserPermission(effectiveProfile, 'void_sales'"), 'addToQueue must enforce void_sales');
  assert.ok(posContextSrc.includes("case 'update-settings':"), 'processQueue must handle update-settings so Desktop settings sync to Firestore');
  assert.ok(posContextSrc.includes("where(\"createdAt\", \">=\", Timestamp.fromMillis(0))"), 'reconcileStats must use the live (businessId, createdAt, total) composite index');

  // firestore.rules aligned with UI permission grants/revokes
  const rulesSrc = readSrc('firestore.rules');
  assert.ok(rulesSrc.includes("hasPermission('view_audit_logs')"), 'firestore.rules auditLogs must check hasPermission(view_audit_logs)');
  assert.ok(rulesSrc.includes("hasPermission('void_sales')"), 'firestore.rules receipts delete must check hasPermission(void_sales)');
  assert.ok(rulesSrc.includes("permission in ['view_audit_logs', 'view_reports', 'export_data']"), 'firestore.rules rolePermits must restrict admin-only defaults');

  // Settings batched auto-save & Add Product deduplication guards
  const settingsSrc = readSrc('src/app/(app)/settings/page.tsx');
  assert.ok(settingsSrc.includes('queueAutoSave') && settingsSrc.includes('flushAutoSave') && settingsSrc.includes('flushAutoSaveRef'), 'Settings must use ref-stabilized batched debounced auto-save');
  const addProductSrc = readSrc('src/app/(app)/inventory/add/page.tsx');
  assert.ok(!addProductSrc.includes('Product Type & Variants'), 'Add Product must not contain duplicate Product Type & Variants card');
  assert.ok(!addProductSrc.includes('expiryDateInput'), 'Add Product must not contain duplicate expiryDateInput field');
  assert.ok(addProductSrc.includes('replaceUom([])'), 'Add Product must clear UoM field array via replaceUom([])');
  assert.ok(addProductSrc.includes('ProductVisualStockTakeDialog'), 'Add Product must expose Visual Stock Take parity with Edit Product');
}
