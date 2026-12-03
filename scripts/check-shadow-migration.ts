/**
 * Verification harness for the 3-Layer Zero-Cost Desktop Migration Engine
 * (hybrid snapshot conversion, $0 local Shadow entity extraction, privacy filtering,
 * and cross-day candidate field merging).
 */

import assert from 'node:assert/strict';
import {
  aiOrganizedToShadowCandidates,
  computeShadowCoverage,
  extractCandidatesFromSnapshot,
  findFuzzyCandidateMatch,
  mergeShadowCandidate,
  parseAccountingBalance,
  type ShadowCandidate,
  type ShadowCustomerPayload,
  type ShadowProductPayload,
  type ShadowSalePayload,
} from '../src/lib/import/shadow-extractor';
import {
  detectLegacyAppProfile,
  isBrowserProcess,
  snapshotToRawTable,
  suggestBrowserTabFilter,
  type DesktopSnapshot,
} from '../src/lib/import/desktop-capture';

let passed = 0;
function check(name: string, fn: () => void) {
  try {
    fn();
    passed++;
    console.log(`  PASS  ${name}`);
  } catch (err) {
    console.error(`  FAIL  ${name}`);
    throw err;
  }
}

console.log('Running Shadow Migration & Desktop Snapshot verification...');

check('1. Extracts products from structured UIA grid snapshot', () => {
  const snap: DesktopSnapshot = {
    method: 'uia_grid',
    headers: ['Product Name', 'SKU', 'Price', 'Cost', 'Stock'],
    rows: [
      ['Indomie Chicken 70g Carton', 'IND-070', '₦12,500', '₦11,000', '24'],
      ['Peak Milk 400g Tin', 'PK-400', '₦4,800', '₦4,200', '18'],
      ['Save', '', '0', '', ''], // UI chrome — must be rejected
    ],
    rawLines: [
      'Product Name\tSKU\tPrice\tCost\tStock',
      'Indomie Chicken 70g Carton\tIND-070\t₦12,500\t₦11,000\t24',
      'Peak Milk 400g Tin\tPK-400\t₦4,800\t₦4,200\t18',
    ],
    windowTitle: 'Inventory List - TallyPrime',
    appName: 'TallyPrime',
    processName: 'tally.exe',
    contentHash: 'hash_grid_1',
    truncated: false,
  };

  const candidates = extractCandidatesFromSnapshot('biz_1', snap, 1_700_000_000_000);
  const products = candidates.filter((c) => c.kind === 'product');
  assert.equal(products.length, 2, 'should extract exactly 2 valid products');
  const first = products[0].payload as ShadowProductPayload;
  assert.equal(first.name, 'Indomie Chicken 70g Carton');
  assert.equal(first.sku, 'IND-070');
  assert.equal(first.price, 12500);
  assert.equal(first.costPrice, 11000);
  assert.equal(first.stock, 24);
  assert.equal(products[0].confidence, 0.94);
});

check('2. Converts Windows OCR tab-separated snapshot into RawTable & extracts products', () => {
  const snap: DesktopSnapshot = {
    method: 'windows_ocr',
    headers: [],
    rows: [
      ['Item\tPrice\tQty'],
      ['Coca-Cola 50cl Pack\t4,500\t15'],
      ['Milo Refill 500g\t6,200\t9'],
    ],
    rawLines: [
      'Item\tPrice\tQty',
      'Coca-Cola 50cl Pack\t4,500\t15',
      'Milo Refill 500g\t6,200\t9',
    ],
    windowTitle: 'Stock Sheet - LegacyPOS',
    appName: 'LegacyPOS',
    processName: 'legacypos.exe',
    contentHash: 'hash_ocr_1',
    truncated: false,
  };

  const { table, notes } = snapshotToRawTable(snap);
  assert.equal(table.rows.length, 2);
  assert.ok(notes[0].includes('built-in Windows OCR'), 'should mention local Windows OCR');

  const candidates = extractCandidatesFromSnapshot('biz_1', snap, 1_700_000_000_000);
  const products = candidates.filter((c) => c.kind === 'product');
  assert.equal(products.length, 2);
  assert.equal((products[0].payload as ShadowProductPayload).price, 4500);
});

check('3. Extracts product & customer from single-record key-value form screen', () => {
  const snap: DesktopSnapshot = {
    method: 'uia_text',
    headers: [],
    rows: [],
    rawLines: [
      'Product Name: Golden Penny Semovita 5kg',
      'SKU: GP-SEM-5K',
      'Selling Price: 8,900',
      'Cost Price: 7,950',
      'Stock: 32',
      'Category: Grains',
      'Customer Name: Amina Yusuf',
      'Phone: +234 803 555 0192',
      'Email: amina.yusuf@example.com',
    ],
    windowTitle: 'Edit Product Card - QuickBooks POS',
    appName: 'QuickBooks POS',
    processName: 'qbpos.exe',
    contentHash: 'hash_form_1',
    truncated: false,
  };

  const candidates = extractCandidatesFromSnapshot('biz_1', snap, 1_700_000_000_000);
  const prod = candidates.find((c) => c.kind === 'product');
  const cust = candidates.find((c) => c.kind === 'customer');
  assert.ok(prod, 'should extract form product');
  assert.ok(cust, 'should extract form customer');

  const pp = prod.payload as ShadowProductPayload;
  assert.equal(pp.price, 8900);
  assert.equal(pp.costPrice, 7950);
  assert.equal(pp.stock, 32);
  assert.equal(pp.category, 'Grains');

  const cp = cust.payload as ShadowCustomerPayload;
  assert.equal(cp.name, 'Amina Yusuf');
  assert.equal(cp.phone, '+2348035550192');
  assert.equal(cp.email, 'amina.yusuf@example.com');
});

check('4. Extracts checkout sale with receipt ref, line items & payment method', () => {
  const snap: DesktopSnapshot = {
    method: 'windows_ocr',
    headers: [],
    rows: [],
    rawLines: [
      'POS Checkout Register',
      'Receipt: REC-90482',
      'Customer: Chidi Okafor',
      'Peak Milk 400g Tin x2 9,600',
      'Milo Refill 500g x1 6,200',
      'Payment: Bank Transfer',
      'Grand Total: ₦15,800',
    ],
    windowTitle: 'Checkout Register - StoreMaster',
    appName: 'StoreMaster',
    processName: 'storemaster.exe',
    contentHash: 'hash_sale_1',
    truncated: false,
  };

  const candidates = extractCandidatesFromSnapshot('biz_1', snap, 1_700_000_000_000);
  const sale = candidates.find((c) => c.kind === 'sale');
  assert.ok(sale, 'should detect checkout sale');
  const sp = sale.payload as ShadowSalePayload;
  assert.equal(sp.receiptRef, 'REC-90482');
  assert.equal(sp.total, 15800);
  assert.equal(sp.paymentMethod, 'Bank Transfer');
  assert.equal(sp.customerName, 'Chidi Okafor');
  assert.equal(sp.items.length, 2);
});

check('5. Hard privacy gate: drops any screen containing passwords / secrets', () => {
  const snap: DesktopSnapshot = {
    method: 'uia_text',
    headers: [],
    rows: [],
    rawLines: [
      'Product Name: Indomie 70g',
      'Selling Price: 12500',
      'Admin Password: super-secret-value',
    ],
    windowTitle: 'Settings - LegacyPOS',
    appName: 'LegacyPOS',
    processName: 'legacypos.exe',
    contentHash: 'hash_secret_1',
    truncated: false,
  };

  const candidates = extractCandidatesFromSnapshot('biz_1', snap, 1_700_000_000_000);
  assert.equal(candidates.length, 0, 'must reject entire snapshot when sensitive markers appear');
});

check('6. Merges Day 1 + Day 2 sightings without losing fields or overwriting imported status', () => {
  const day1 = extractCandidatesFromSnapshot(
    'biz_1',
    {
      method: 'uia_text',
      headers: [],
      rows: [],
      rawLines: ['Product Name: Dangote Sugar 1kg', 'Selling Price: 1,800'],
      windowTitle: 'POS Till',
      appName: 'OldPOS',
      processName: 'oldpos.exe',
      contentHash: 'h1',
      truncated: false,
    },
    1_700_000_000_000,
  )[0];

  const day2 = extractCandidatesFromSnapshot(
    'biz_1',
    {
      method: 'uia_text',
      headers: [],
      rows: [],
      rawLines: [
        'Product Name: Dangote Sugar 1kg',
        'Cost Price: 1,550',
        'Stock: 45',
        'SKU: DNG-SUG-1K',
      ],
      windowTitle: 'Stock Card',
      appName: 'OldPOS',
      processName: 'oldpos.exe',
      contentHash: 'h2',
      truncated: false,
    },
    1_700_086_400_000,
  )[0];

  assert.equal(day1.id, day2.id, 'same product across days must produce deterministic ID');
  const merged = mergeShadowCandidate({ ...day1, status: 'imported' }, day2);
  const mp = merged.payload as ShadowProductPayload;
  assert.equal(mp.price, 1800, 'Day 1 price preserved');
  assert.equal(mp.costPrice, 1550, 'Day 2 costPrice merged in');
  assert.equal(mp.stock, 45, 'Day 2 stock merged in');
  assert.equal(mp.sku, 'DNG-SUG-1K', 'Day 2 SKU merged in');
  assert.equal(merged.sightings, 2);
  assert.equal(merged.status, 'imported', 'already-imported status must stay sticky');
});

check('7. Tenant isolation: same product in two businesses produces distinct candidate IDs', () => {
  const snap: DesktopSnapshot = {
    method: 'uia_text',
    headers: [],
    rows: [],
    rawLines: ['Product Name: Milo 500g', 'Price: 6200'],
    windowTitle: 'POS',
    appName: 'OldPOS',
    processName: 'oldpos.exe',
    contentHash: 'h_iso',
    truncated: false,
  };
  const a = extractCandidatesFromSnapshot('biz_A', snap)[0];
  const b = extractCandidatesFromSnapshot('biz_B', snap)[0];
  assert.notEqual(a.id, b.id, 'candidate IDs must be tenant-scoped');
});

check('8. Stacked multi-line POS form extracts product + customer balance at $0', () => {
  const snap: DesktopSnapshot = {
    method: 'uia_text',
    headers: [],
    rows: [],
    rawLines: [
      'Product Name',
      'Bournvita 500g Jar',
      'Selling Price',
      '5,800',
      'Cost Price',
      '5,100',
      'Stock',
      '14',
      'Category',
      'Beverages',
      'Customer Name',
      'Tunde Bakare',
      'Balance Owed',
      '15,000',
    ],
    windowTitle: 'Product & Ledger - LegacyPOS',
    appName: 'LegacyPOS',
    processName: 'legacypos.exe',
    contentHash: 'h_stacked',
    truncated: false,
  };

  const candidates = extractCandidatesFromSnapshot('biz_1', snap, 1_700_000_000_000);
  const prod = candidates.find((c) => c.kind === 'product');
  const cust = candidates.find((c) => c.kind === 'customer');
  assert.ok(prod, 'should extract stacked product');
  assert.ok(cust, 'should extract stacked customer with balance');
  const pp = prod.payload as ShadowProductPayload;
  assert.equal(pp.name, 'Bournvita 500g Jar');
  assert.equal(pp.price, 5800);
  assert.equal(pp.costPrice, 5100);
  assert.equal(pp.stock, 14);
  assert.equal(pp.category, 'Beverages');
  const cp = cust.payload as ShadowCustomerPayload;
  assert.equal(cp.name, 'Tunde Bakare');
  assert.ok(cp.notes?.includes('15,000'), 'should preserve customer debt balance in notes');
});

check('9. Multi-row Sales History table extracts multiple dated sales at $0', () => {
  const snap: DesktopSnapshot = {
    method: 'uia_grid',
    headers: ['Date', 'Receipt #', 'Customer', 'Payment', 'Total'],
    rows: [
      ['2026-10-12', 'INV-401', 'Ada Ventures', 'Bank Transfer', '45,000'],
      ['2026-10-13', 'INV-402', 'Musa Traders', 'Cash', '18,500'],
    ],
    rawLines: [
      'Date\tReceipt #\tCustomer\tPayment\tTotal',
      '2026-10-12\tINV-401\tAda Ventures\tBank Transfer\t45,000',
      '2026-10-13\tINV-402\tMusa Traders\tCash\t18,500',
    ],
    windowTitle: 'Sales History - TallyPrime',
    appName: 'TallyPrime',
    processName: 'tally.exe',
    contentHash: 'h_sales_grid',
    truncated: false,
  };

  const candidates = extractCandidatesFromSnapshot('biz_1', snap, 1_700_000_000_000);
  const sales = candidates.filter((c) => c.kind === 'sale');
  assert.equal(sales.length, 2, 'should extract both historical sales rows');
  const first = sales[0].payload as ShadowSalePayload;
  assert.equal(first.receiptRef, 'INV-401');
  assert.equal(first.dateIso, '2026-10-12');
  assert.equal(first.total, 45000);
  assert.equal(first.paymentMethod, 'Bank Transfer');
});

check('10. Browser privacy lock identifies browsers and derives clean tab filter', () => {
  assert.equal(isBrowserProcess('chrome.exe'), true);
  assert.equal(isBrowserProcess('msedge.exe'), true);
  assert.equal(isBrowserProcess('tally.exe'), false);
  const suggested = suggestBrowserTabFilter({
    title: 'Items List - Loyverse Back Office - Google Chrome',
    appName: 'Google Chrome',
  });
  assert.equal(suggested, 'Loyverse Back Office');
});

check('11. Groq AI organized output normalizes products, auto-categories, customers & sales', () => {
  const candidates = aiOrganizedToShadowCandidates(
    'biz_1',
    {
      products: [
        {
          name: 'Indomie Chicken 70g',
          sku: 'IND-70',
          category: 'Noodles & Pasta',
          price: '₦12,500',
          costPrice: '₦11,200',
          stock: '18 cartons',
        },
      ],
      categories: ['Noodles & Pasta'],
      customers: [
        {
          name: 'Ibrahim Bello',
          phone: '0803 123 4567',
          notes: 'Balance owed: ₦22,000',
        },
      ],
      sales: [
        {
          reference: 'RCPT-881',
          date: '2026-11-02',
          customerName: 'Ibrahim Bello',
          paymentMethod: 'Invoice',
          status: 'unpaid',
          total: '₦25,000',
          items: [{ name: 'Indomie Chicken 70g', quantity: '2', unitPrice: '₦12,500' }],
        },
      ],
    },
    'Loyverse',
    1_700_000_000_000,
  );

  const prod = candidates.find((c) => c.kind === 'product');
  const cust = candidates.find((c) => c.kind === 'customer');
  const sale = candidates.find((c) => c.kind === 'sale');
  assert.ok(prod && cust && sale, 'should produce all 3 candidate kinds');
  assert.equal((prod.payload as ShadowProductPayload).category, 'Noodles & Pasta');
  assert.equal((prod.payload as ShadowProductPayload).price, 12500);
  assert.equal((cust.payload as ShadowCustomerPayload).phone, '08031234567');
  assert.equal((cust.payload as ShadowCustomerPayload).notes, 'Balance owed: ₦22,000');
  assert.equal((cust.payload as ShadowCustomerPayload).balanceOwed, 22000);
  assert.equal((sale.payload as ShadowSalePayload).status, 'unpaid');
  assert.equal((sale.payload as ShadowSalePayload).dateIso, '2026-11-02');
});

check('12. Checkout cart row NEVER overwrites authoritative inventory stock or unit price', () => {
  const inventorySighting = extractCandidatesFromSnapshot(
    'biz_1',
    {
      method: 'uia_grid',
      headers: ['Product Name', 'Price', 'Stock'],
      rows: [['Peak Milk 400g', '4,800', '24']],
      rawLines: ['Product Name\tPrice\tStock', 'Peak Milk 400g\t4,800\t24'],
      windowTitle: 'Inventory Catalog - OldPOS',
      appName: 'OldPOS',
      processName: 'oldpos.exe',
      contentHash: 'h_inv',
      truncated: false,
    },
    1_700_000_000_000,
  ).find((c) => c.kind === 'product');

  const checkoutSighting = extractCandidatesFromSnapshot(
    'biz_1',
    {
      method: 'uia_grid',
      headers: ['Item', 'Qty', 'Price'],
      rows: [['Peak Milk 400g', '2', '9,600']],
      rawLines: ['POS Checkout Cart', 'Item\tQty\tPrice', 'Peak Milk 400g\t2\t9,600', 'Grand Total: 9,600'],
      windowTitle: 'Checkout Register - OldPOS',
      appName: 'OldPOS',
      processName: 'oldpos.exe',
      contentHash: 'h_chk',
      truncated: false,
    },
    1_700_086_400_000,
  ).find((c) => c.kind === 'product');

  assert.ok(inventorySighting && checkoutSighting, 'both sightings should be present');
  assert.equal((checkoutSighting.payload as ShadowProductPayload).stock, undefined, 'checkout cart Qty must not become stock');
  const merged = mergeShadowCandidate(inventorySighting, checkoutSighting);
  const mp = merged.payload as ShadowProductPayload;
  assert.equal(mp.price, 4800, 'inventory unit price must NOT be overwritten by cart line total');
  assert.equal(mp.stock, 24, 'inventory shelf stock must NOT be overwritten by cart qty sold');
  assert.equal(merged.sightings, 2);
});

check('13. Accounting Dr vs Cr safety: Dr becomes debt receivable, Cr stays advance credit (NEVER debt!)', () => {
  const dr = parseAccountingBalance('45,000 Dr');
  assert.equal(dr.balanceOwed, 45000);
  assert.equal(dr.creditAdvance, undefined);

  const cr = parseAccountingBalance('32,500 Cr');
  assert.equal(cr.balanceOwed, undefined, 'Cr advance must NEVER become customer debt');
  assert.equal(cr.creditAdvance, 32500);

  const neg = parseAccountingBalance('-12,000');
  assert.equal(neg.balanceOwed, undefined);
  assert.equal(neg.creditAdvance, 12000);

  const snap: DesktopSnapshot = {
    method: 'uia_grid',
    headers: ['Customer', 'Phone', 'Closing Balance'],
    rows: [
      ['Ada Ventures', '0803 555 0192', '45,000 Dr'],
      ['Kola Wholesale', '0809 111 2233', '18,000 Cr'],
    ],
    rawLines: [
      'Customer\tPhone\tClosing Balance',
      'Ada Ventures\t0803 555 0192\t45,000 Dr',
      'Kola Wholesale\t0809 111 2233\t18,000 Cr',
    ],
    windowTitle: 'Sundry Debtors - TallyPrime',
    appName: 'TallyPrime',
    processName: 'tally.exe',
    contentHash: 'h_drcr',
    truncated: false,
  };
  const customers = extractCandidatesFromSnapshot('biz_1', snap).filter((c) => c.kind === 'customer');
  assert.equal(customers.length, 2);
  const ada = customers.find((c) => c.name === 'Ada Ventures')?.payload as ShadowCustomerPayload;
  const kola = customers.find((c) => c.name === 'Kola Wholesale')?.payload as ShadowCustomerPayload;
  assert.equal(ada.balanceOwed, 45000);
  assert.equal(kola.balanceOwed, undefined, 'Cr customer must NOT get a debt invoice');
  assert.equal(kola.creditAdvance, 18000);
});

check('14. Pharmacy & wholesale extraction captures Expiry Date, Batch Number, and Unit', () => {
  const snap: DesktopSnapshot = {
    method: 'uia_text',
    headers: [],
    rows: [],
    rawLines: [
      'Product Name: Amoxicillin 500mg Caps',
      'SKU: AMX-500',
      'Price: 3,200',
      'Cost: 2,400',
      'Stock: 45 strips',
      'Expiry: 08/27',
      'Batch No: BN-4419A',
    ],
    windowTitle: 'Item Master - Marg Pharmacy ERP',
    appName: 'Marg ERP',
    processName: 'marg.exe',
    contentHash: 'h_pharm',
    truncated: false,
  };
  const prod = extractCandidatesFromSnapshot('biz_1', snap).find((c) => c.kind === 'product');
  assert.ok(prod);
  const pp = prod.payload as ShadowProductPayload;
  assert.equal(pp.expiryDate, '2027-08-31');
  assert.equal(pp.batchNumber, 'BN-4419A');
  assert.equal(pp.baseUnit, 'Strip');
});

check('15. Cross-day fuzzy OCR dedupe merges 70g vs 7Og while NEVER merging 400g vs 900g', () => {
  const day1 = extractCandidatesFromSnapshot('biz_1', {
    method: 'windows_ocr',
    headers: [],
    rows: [],
    rawLines: ['Product Name: Indomie Chicken 70g', 'Price: 12500'],
    windowTitle: 'Stock',
    appName: 'OldPOS',
    processName: 'oldpos.exe',
    contentHash: 'h_f1',
    truncated: false,
  })[0];
  const day2Typo = extractCandidatesFromSnapshot('biz_1', {
    method: 'windows_ocr',
    headers: [],
    rows: [],
    rawLines: ['Product Name: Indomie Chicken 7Og', 'Cost Price: 11000', 'Stock: 24'],
    windowTitle: 'Stock',
    appName: 'OldPOS',
    processName: 'oldpos.exe',
    contentHash: 'h_f2',
    truncated: false,
  })[0];

  const byId = new Map<string, ShadowCandidate>([[day1.id, day1]]);
  const matchedTypo = findFuzzyCandidateMatch(byId, day2Typo);
  assert.ok(matchedTypo, 'OCR 0->O typo should fuzzy-match existing Indomie 70g');
  assert.equal(matchedTypo.id, day1.id);

  const milk400 = extractCandidatesFromSnapshot('biz_1', {
    method: 'windows_ocr',
    headers: [],
    rows: [],
    rawLines: ['Product Name: Peak Milk 400g Tin', 'Price: 4800'],
    windowTitle: 'Stock',
    appName: 'OldPOS',
    processName: 'oldpos.exe',
    contentHash: 'h_m4',
    truncated: false,
  })[0];
  const milk900 = extractCandidatesFromSnapshot('biz_1', {
    method: 'windows_ocr',
    headers: [],
    rows: [],
    rawLines: ['Product Name: Peak Milk 900g Tin', 'Price: 9800'],
    windowTitle: 'Stock',
    appName: 'OldPOS',
    processName: 'oldpos.exe',
    contentHash: 'h_m9',
    truncated: false,
  })[0];
  const milkMap = new Map<string, ShadowCandidate>([[milk400.id, milk400]]);
  assert.equal(
    findFuzzyCandidateMatch(milkMap, milk900),
    undefined,
    'distinct pack sizes (400g vs 900g) must NEVER fuzzy-merge',
  );
});

check('16. App profile detection recognizes TallyPrime, QuickBooks, Marg Pharmacy & Web POS', () => {
  assert.equal(detectLegacyAppProfile('tally.exe', 'TallyPrime', 'Stock Summary').id, 'tally');
  assert.equal(detectLegacyAppProfile('tally.exe', 'TallyPrime', 'Stock Summary').usesAccountingDrCr, true);
  assert.equal(detectLegacyAppProfile('qbpos.exe', 'QuickBooks POS', 'Item List').id, 'quickbooks');
  assert.equal(detectLegacyAppProfile('chrome.exe', 'Google Chrome', 'Loyverse Back Office').id, 'loyverse');
  assert.equal(detectLegacyAppProfile('marg.exe', 'Marg ERP', 'Pharmacy Stock').id, 'marg_pharmacy');
});

check('17. Smart Coverage Coach computes readiness score & app-specific tips', () => {
  const snap: DesktopSnapshot = {
    method: 'uia_grid',
    headers: ['Product Name', 'Price', 'Stock'],
    rows: [
      ['Indomie Chicken 70g', '12,500', '24'],
      ['Peak Milk 400g', '4,800', '18'],
    ],
    rawLines: [
      'Product Name\tPrice\tStock',
      'Indomie Chicken 70g\t12,500\t24',
      'Peak Milk 400g\t4,800\t18',
    ],
    windowTitle: 'Stock Summary - TallyPrime',
    appName: 'TallyPrime',
    processName: 'tally.exe',
    contentHash: 'h_cov',
    truncated: false,
  };
  const candidates = extractCandidatesFromSnapshot('biz_1', snap);
  const report = computeShadowCoverage(candidates, {
    processName: 'tally.exe',
    appName: 'TallyPrime',
  });
  assert.equal(report.profile.id, 'tally');
  assert.equal(report.productCount, 2);
  assert.equal(report.productsWithPrice, 2);
  assert.equal(report.productsWithCost, 0);
  assert.equal(report.readinessScore, 65);
  assert.ok(report.tips.some((t) => t.toLowerCase().includes('purchase register')), 'should coach Tally cost screen');
});

check('18. Multi-card vertical screen extracts ALL product cards (not just the first)', () => {
  const snap: DesktopSnapshot = {
    method: 'uia_text',
    headers: [],
    rows: [],
    rawLines: [
      'Product Name: Milo 500g Jar',
      'Price: 6,200',
      'Stock: 19',
      'Product Name: Peak Milk 400g',
      'Price: 4,800',
      'Stock: 24',
      'Product Name: Dangote Sugar 1kg',
      'Price: 1,850',
      'Stock: 65',
    ],
    windowTitle: 'Product Cards - WebPOS',
    appName: 'WebPOS',
    processName: 'chrome.exe',
    contentHash: 'h_multicard',
    truncated: false,
  };
  const products = extractCandidatesFromSnapshot('biz_1', snap).filter((c) => c.kind === 'product');
  assert.equal(products.length, 3, 'must capture all 3 stacked product cards on the screen');
  assert.equal((products[2].payload as ShadowProductPayload).name, 'Dangote Sugar 1kg');
  assert.equal((products[2].payload as ShadowProductPayload).stock, 65);
});

console.log(`\nAll ${passed} Shadow Migration checks PASSED.`);
