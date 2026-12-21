import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import ts from 'typescript';
import type { Product } from '../../../src/types';
import {
  buildPurchaseDeleteReversalPatches,
  buildPurchaseEditPatches,
  buildPurchaseReceivePatches,
  computePurchaseTotals,
  computeUnitMarginPercent,
} from '../../../src/lib/purchase-restock';
import { projectRoot } from '../session';

export async function run() {
  const now = new Date('2026-12-14T10:00:00Z');

  // 1. Exact Innolight Global video scenario:
  //    Rifampicin has 17 cards in stock expiring 2027-01-31 (old cost ₦1,300, old sell ₦1,500).
  //    Store buys +10 cards from Tochi Investment at ₦1,500, updates live selling price to ₦2,000,
  //    and records new expiry 2029-08-31.
  const rifampicin: Product = {
    id: 'prod-rifampicin',
    businessId: 'biz-innolight',
    name: 'RIFAMPICIN CAPSULE',
    sku: '5551707',
    category: 'Antibiotics',
    price: 1500,
    costPrice: 1300,
    wholesalePrice: 1450,
    stock: 17,
    baseUnit: 'Card',
    expiryDate: '2027-01-31',
    categoryType: 'product',
  };

  const receivePatches = buildPurchaseReceivePatches({
    items: [
      {
        productId: rifampicin.id,
        productName: rifampicin.name,
        sku: rifampicin.sku,
        quantityOrdered: 10,
        unitName: 'Card',
        unitMultiplier: 1,
        unitCost: 1500,
        sellingPrice: 2000,
        wholesalePrice: 1850,
        expiryDate: '2029-08-31',
        batchNumber: 'P3B-0004',
        totalCost: 15000,
      },
    ],
    products: [rifampicin],
    poNumber: 'PO-0004',
    autoRestock: true,
    autoUpdateCost: true,
    autoUpdateSellingPrice: true,
    now,
  });

  assert.equal(receivePatches.length, 1);
  const p1 = receivePatches[0];
  assert.equal(p1.stockDelta, 10);
  assert.equal(p1.nextStock, 27);
  assert.equal(p1.updates.stock, 27);
  assert.equal(p1.updates.costPrice, 1500);
  assert.equal(p1.updates.price, 2000, 'Live selling price must update immediately across all stock');
  assert.equal(p1.updates.wholesalePrice, 1850, 'Live wholesale price must update when provided');
  assert.equal(p1.updates.expiryDate, '2027-01-31', 'Earliest active FEFO batch expiry must remain 2027-01-31');
  assert.equal(p1.updates.batches?.length, 2, 'Old shelf stock (17) and new restock (10) must be preserved as separate FEFO batches');
  assert.equal(p1.updates.batches?.[0].quantity, 17);
  assert.equal(p1.updates.batches?.[0].expiryDate, '2027-01-31');
  assert.equal(p1.updates.batches?.[1].quantity, 10);
  assert.equal(p1.updates.batches?.[1].expiryDate, '2029-08-31');

  // 2. UOM Carton Purchase (3 Cartons x 10 Packs = +30 base Packs; ₦12,000/Carton -> ₦1,200/Pack base cost)
  const paracetamol: Product = {
    id: 'prod-para',
    businessId: 'biz-innolight',
    name: 'PARACETAMOL 500MG',
    sku: 'PARA-500',
    category: 'Analgesic',
    price: 1500,
    costPrice: 1100,
    stock: 20,
    baseUnit: 'Pack',
    uomConversions: [{ unitName: 'Carton', multiplier: 10, price: 14000 }],
    categoryType: 'product',
  };

  const cartonPatches = buildPurchaseReceivePatches({
    items: [
      {
        productId: paracetamol.id,
        productName: paracetamol.name,
        quantityOrdered: 3,
        unitName: 'Carton',
        unitMultiplier: 10,
        unitCost: 12000,
        sellingPrice: 1600,
        expiryDate: '2028-12-31',
        totalCost: 36000,
      },
    ],
    products: [paracetamol],
    poNumber: 'PO-CARTON',
    now,
  });

  assert.equal(cartonPatches.length, 1);
  assert.equal(cartonPatches[0].stockDelta, 30);
  assert.equal(cartonPatches[0].nextStock, 50);
  assert.equal(cartonPatches[0].updates.costPrice, 1200, 'Carton unit cost must normalize to base-unit cost');
  assert.equal(cartonPatches[0].updates.price, 1600);

  // 3. Two distinct expiry batches of the SAME product on one supplier invoice fold cleanly
  const sameProdTwoLots = buildPurchaseReceivePatches({
    items: [
      {
        productId: paracetamol.id,
        productName: paracetamol.name,
        quantityOrdered: 12,
        unitCost: 1150,
        expiryDate: '2027-06-30',
        totalCost: 13800,
      },
      {
        productId: paracetamol.id,
        productName: paracetamol.name,
        quantityOrdered: 25,
        unitCost: 1200,
        expiryDate: '2029-06-30',
        totalCost: 30000,
      },
    ],
    products: [paracetamol],
    poNumber: 'PO-MULTI-LOT',
    now,
  });
  assert.equal(sameProdTwoLots.length, 1);
  assert.equal(sameProdTwoLots[0].stockDelta, 37);
  assert.equal(sameProdTwoLots[0].nextStock, 57);
  assert.equal(sameProdTwoLots[0].updates.expiryDate, '2027-06-30');
  assert.equal(sameProdTwoLots[0].updates.batches?.length, 3); // 20 undated + 12 (2027) + 25 (2029)

  // 4. Grand Total bill reconciliation math (Subtotal - Discount + Tax + Shipping)
  const totals = computePurchaseTotals({
    items: [
      { quantityOrdered: 10, unitCost: 1500, totalCost: 15000 },
      { quantityOrdered: 50, unitCost: 800, totalCost: 40000 },
    ],
    discount: 2000,
    tax: 1500,
    shippingCost: 3500,
  });
  assert.equal(totals.subtotal, 55000);
  assert.equal(totals.grandTotal, 58000);
  assert.equal(computeUnitMarginPercent(1500, 2000), 33);

  // 5. Editing an already-received purchase bill applies exact net delta (no double-counting)
  const rifampicinAfterReceive: Product = {
    ...rifampicin,
    ...p1.updates,
  };
  const editPatches = buildPurchaseEditPatches({
    previousItems: [
      {
        productId: rifampicin.id,
        productName: rifampicin.name,
        quantityOrdered: 10,
        quantityReceived: 10,
        unitCost: 1500,
        sellingPrice: 2000,
        expiryDate: '2029-08-31',
        batchNumber: 'P3B-0004',
        totalCost: 15000,
      },
    ],
    nextItems: [
      {
        productId: rifampicin.id,
        productName: rifampicin.name,
        quantityOrdered: 14,
        quantityReceived: 14,
        unitCost: 1550,
        sellingPrice: 2100,
        expiryDate: '2029-09-30',
        batchNumber: 'P3B-0004',
        totalCost: 21700,
      },
    ],
    products: [rifampicinAfterReceive],
    poNumber: 'PO-0004',
    now,
  });
  assert.equal(editPatches.length, 1);
  assert.equal(editPatches[0].stockDelta, 4, 'Editing 10 -> 14 on a received bill must add exactly +4, never +14');
  assert.equal(editPatches[0].nextStock, 31);
  assert.equal(editPatches[0].updates.costPrice, 1550);
  assert.equal(editPatches[0].updates.price, 2100);
  assert.equal(editPatches[0].updates.batches?.length, 2);
  assert.equal(editPatches[0].updates.batches?.[0].quantity, 17);
  assert.equal(editPatches[0].updates.batches?.[0].expiryDate, '2027-01-31');
  assert.equal(editPatches[0].updates.batches?.[1].quantity, 14);
  assert.equal(editPatches[0].updates.batches?.[1].expiryDate, '2029-09-30');

  // 6. Deleting a received purchase reverses stock AND cleanly removes its added FEFO batch
  const deleteReversal = buildPurchaseDeleteReversalPatches({
    items: [
      {
        productId: rifampicin.id,
        productName: rifampicin.name,
        quantityOrdered: 10,
        quantityReceived: 10,
        unitCost: 1500,
        expiryDate: '2029-08-31',
        batchNumber: 'P3B-0004',
        totalCost: 15000,
      },
    ],
    products: [rifampicinAfterReceive],
    poNumber: 'PO-0004',
  });
  assert.equal(deleteReversal.length, 1);
  assert.equal(deleteReversal[0].stockDelta, -10);
  assert.equal(deleteReversal[0].nextStock, 17);
  assert.equal(deleteReversal[0].updates.batches?.length, 1);
  assert.equal(deleteReversal[0].updates.batches?.[0].expiryDate, '2027-01-31');
  assert.equal(deleteReversal[0].updates.expiryDate, '2027-01-31');

  // 6b. Deleting a received PO whose batch was already partially sold falls back cleanly via FEFO
  const partiallySoldProduct: Product = {
    ...rifampicinAfterReceive,
    stock: 20, // 7 units sold after receiving the 10-unit PO
    batches: [
      { id: 'b-old', quantity: 14, expiryDate: '2027-01-31', receivedAt: '2026-06-01T00:00:00.000Z' },
      { id: 'b-new', quantity: 6, expiryDate: '2029-08-31', batchNumber: 'P3B-0004', receivedAt: now.toISOString() },
    ],
  };
  const fallbackReversal = buildPurchaseDeleteReversalPatches({
    items: [
      {
        productId: rifampicin.id,
        productName: rifampicin.name,
        quantityOrdered: 10,
        quantityReceived: 10,
        unitCost: 1500,
        expiryDate: '2029-08-31',
        batchNumber: 'P3B-0004',
        totalCost: 15000,
      },
    ],
    products: [partiallySoldProduct],
    poNumber: 'PO-0004',
  });
  assert.equal(fallbackReversal.length, 1);
  assert.equal(fallbackReversal[0].nextStock, 10);
  assert.equal(fallbackReversal[0].updates.batches?.length, 1);
  assert.equal(fallbackReversal[0].updates.batches?.[0].quantity, 10, 'Fallback FEFO deduction must remove the remaining 4 units from the oldest batch');

  // 6c. Editing a received bill that originally had autoRestock=false and flipping it to true
  // must add the full qty without falsely subtracting previous un-added stock.
  const toggleOnPatches = buildPurchaseEditPatches({
    previousItems: [
      {
        productId: rifampicin.id,
        productName: rifampicin.name,
        quantityOrdered: 5,
        quantityReceived: 5,
        unitCost: 1500,
        totalCost: 7500,
      },
    ],
    nextItems: [
      {
        productId: rifampicin.id,
        productName: rifampicin.name,
        quantityOrdered: 5,
        quantityReceived: 5,
        unitCost: 1500,
        sellingPrice: 2000,
        expiryDate: '2029-08-31',
        totalCost: 7500,
      },
    ],
    products: [rifampicin],
    poNumber: 'PO-0005',
    previousAutoRestock: false,
    autoRestock: true,
    now,
  });
  assert.equal(toggleOnPatches[0].stockDelta, 5, 'Enabling autoRestock on an un-restocked bill must add +5, not 0');
  assert.equal(toggleOnPatches[0].nextStock, 22);

  // 7. Architectural & UI source guards (Law 1 + Prokip Purchase Bill parity + edge-case invariants)
  const expensesSrc = readFileSync(join(projectRoot, 'src/app/(app)/expenses/page.tsx'), 'utf8');
  assert.ok(
    expensesSrc.includes('PurchaseOrderDialog') &&
      expensesSrc.includes('PurchaseDetailsDialog') &&
      expensesSrc.includes('applyProductPatchesViaQueue') &&
      expensesSrc.includes("type: 'update-product'") &&
      expensesSrc.includes('parseLocalNoonDate') &&
      expensesSrc.includes('previousAutoRestock'),
    'Expenses & Purchases must use PurchaseOrderDialog, PurchaseDetailsDialog, local-noon date parsing, previousAutoRestock edit handling, and Law 1 addToQueue mutations',
  );

  const poDialogSrc = readFileSync(join(projectRoot, 'src/components/expenses/purchase-order-dialog.tsx'), 'utf8');
  assert.ok(
    poDialogSrc.includes('Selling Price') &&
      poDialogSrc.includes('Expiry Date (FEFO)') &&
      poDialogSrc.includes('Paid in Full') &&
      poDialogSrc.includes('Received Now') &&
      poDialogSrc.includes('prevPreselectedSupplierRef') &&
      poDialogSrc.includes('stripRowDrafts'),
    'PurchaseOrderDialog must support Selling Price, FEFO Expiry Date, Paid in Full, Received Now, edit-safe supplier selection, and clean numeric typing',
  );

  const detailsDialogSrc = readFileSync(join(projectRoot, 'src/components/expenses/purchase-details-dialog.tsx'), 'utf8');
  assert.ok(
    detailsDialogSrc.includes('Download PDF') &&
      detailsDialogSrc.includes('Edit Purchase') &&
      detailsDialogSrc.includes('Purchase Grand Total') &&
      detailsDialogSrc.includes('pdfCurrencyPrefix') &&
      detailsDialogSrc.includes('handlePrintInvoice'),
    'PurchaseDetailsDialog must render full itemized supplier invoice details with ASCII-safe jsPDF currency formatting and isolated full-page iframe printing',
  );

  // 8. React Hook Temporal Dead Zone (TDZ) Guard across all app pages & components.
  //    Catches `ReferenceError: Cannot access 'toast' before initialization` when a
  //    `const`/`let` hook value is referenced in an earlier hook's dependency array or
  //    synchronous render expression (`tsc --noEmit` and `next build` do not flag this).
  const collectBindingNames = (nameNode: ts.BindingName, pos: number, out: Map<string, number>) => {
    if (ts.isIdentifier(nameNode)) {
      if (!out.has(nameNode.text)) out.set(nameNode.text, pos);
    } else if (ts.isObjectBindingPattern(nameNode) || ts.isArrayBindingPattern(nameNode)) {
      for (const el of nameNode.elements) {
        if (ts.isBindingElement(el)) collectBindingNames(el.name, pos, out);
      }
    }
  };

  const scanSourceForTdz = (filePath: string, sourceText: string) => {
    const sf = ts.createSourceFile(filePath, sourceText, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const violations: string[] = [];

    const scanBlock = (block: ts.Block) => {
      const localDecls = new Map<string, { stmtStart: number; declPos: number }>();
      for (const stmt of block.statements) {
        if (ts.isVariableStatement(stmt) && (stmt.declarationList.flags & (ts.NodeFlags.Const | ts.NodeFlags.Let))) {
          for (const decl of stmt.declarationList.declarations) {
            const names = new Map<string, number>();
            collectBindingNames(decl.name, decl.getStart(sf), names);
            for (const [n, p] of names) {
              localDecls.set(n, { stmtStart: stmt.getStart(sf), declPos: p });
            }
          }
        }
      }
      if (localDecls.size === 0) return;

      const checkSyncExpr = (node: ts.Node, currentStmtStart: number) => {
        if (ts.isIdentifier(node)) {
          const parent = node.parent;
          if (ts.isPropertyAccessExpression(parent) && parent.name === node) return;
          if (ts.isPropertyAssignment(parent) && parent.name === node) return;
          if (ts.isBindingElement(parent) && (parent.propertyName === node || parent.name === node)) return;
          if (ts.isVariableDeclaration(parent) && parent.name === node) return;
          if (ts.isParameter(parent) && parent.name === node) return;
          if (ts.isTypeReferenceNode(parent) || ts.isTypeQueryNode(parent)) return;
          if (ts.isJsxAttribute(parent) && parent.name === node) return;
          if (
            (ts.isJsxOpeningElement(parent) || ts.isJsxSelfClosingElement(parent) || ts.isJsxClosingElement(parent)) &&
            parent.tagName === node
          ) {
            return;
          }

          const decl = localDecls.get(node.text);
          if (decl && currentStmtStart < decl.stmtStart) {
            let shadowed = false;
            let cur: ts.Node | undefined = node.parent;
            while (cur && cur !== block) {
              if (ts.isBlock(cur)) {
                for (const s of cur.statements) {
                  if (ts.isVariableStatement(s)) {
                    for (const d of s.declarationList.declarations) {
                      const inner = new Map<string, number>();
                      collectBindingNames(d.name, d.getStart(sf), inner);
                      if (inner.has(node.text)) {
                        shadowed = true;
                        break;
                      }
                    }
                  }
                  if (shadowed) break;
                }
              }
              if (ts.isFunctionLike(cur)) {
                for (const p of cur.parameters) {
                  const inner = new Map<string, number>();
                  collectBindingNames(p.name, p.getStart(sf), inner);
                  if (inner.has(node.text)) {
                    shadowed = true;
                    break;
                  }
                }
              }
              if (shadowed) break;
              cur = cur.parent;
            }
            if (!shadowed) {
              const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
              const declLine = sf.getLineAndCharacterOfPosition(decl.declPos).line + 1;
              violations.push(`${relative(projectRoot, filePath)}:${line} uses '${node.text}' before declaration at line ${declLine}`);
            }
          }
          return;
        }

        if (ts.isTypeNode(node)) return;

        if (ts.isArrowFunction(node) || ts.isFunctionExpression(node) || ts.isFunctionDeclaration(node)) {
          const parent = node.parent;
          if (ts.isCallExpression(parent) && parent.arguments[0] === node) {
            const callee = parent.expression.getText(sf);
            if (callee === 'useMemo' || callee === 'React.useMemo') {
              ts.forEachChild(node.body, (child) => checkSyncExpr(child, currentStmtStart));
            }
          }
          return;
        }

        ts.forEachChild(node, (child) => checkSyncExpr(child, currentStmtStart));
      };

      for (const stmt of block.statements) {
        if (ts.isFunctionDeclaration(stmt)) continue;
        checkSyncExpr(stmt, stmt.getStart(sf));
      }
    };

    const visit = (node: ts.Node) => {
      if (ts.isBlock(node)) scanBlock(node);
      ts.forEachChild(node, visit);
    };
    visit(sf);
    return violations;
  };

  // Self-test: prove the detector catches the exact `toast` TDZ bug
  const syntheticTdz = scanSourceForTdz(
    join(projectRoot, 'synthetic-tdz.tsx'),
    `function Bad() { const cb = React.useCallback(() => toast(), [toast]); const { toast } = useToast(); return cb; }`,
  );
  assert.equal(syntheticTdz.length, 1, 'TDZ guard self-test must catch useCallback dependency used before const declaration');

  const walkTsx = (dir: string, out: string[] = []): string[] => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) walkTsx(full, out);
      else if (entry.name.endsWith('.tsx')) out.push(full);
    }
    return out;
  };

  const tsxTargets = [
    ...walkTsx(join(projectRoot, 'src/app/(app)')),
    ...walkTsx(join(projectRoot, 'src/app/invoice')),
    ...walkTsx(join(projectRoot, 'src/app/receipts')),
    ...walkTsx(join(projectRoot, 'src/components')),
  ];
  const allTdzViolations: string[] = [];
  for (const file of tsxTargets) {
    allTdzViolations.push(...scanSourceForTdz(file, readFileSync(file, 'utf8')));
  }
  assert.deepEqual(
    allTdzViolations,
    [],
    `Found Temporal Dead Zone (TDZ) render crashes:\n${allTdzViolations.join('\n')}`,
  );
}
