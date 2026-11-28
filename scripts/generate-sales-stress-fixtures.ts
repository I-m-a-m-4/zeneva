/**
 * Generates two hyper-complex, multi-sheet OOXML Excel (.xlsx) workbooks to
 * stress-test Zeneva's Invoice Importer (`/invoices`) and Historical Sales /
 * Receipts Importer (`/receipts`):
 *
 *   1. `test-fixtures/zeneva-invoices-hyper-stress.xlsx`
 *   2. `test-fixtures/zeneva-receipts-hyper-stress.xlsx`
 *
 * Uses `fflate` directly (zero external SheetJS dependency) and exercises real
 * OOXML features supported by `src/lib/import/spreadsheet.ts`:
 *   - Multi-sheet workbooks + empty sheet skipping
 *   - Leading accounting title-banner rows above real headers
 *   - Rich-text `<si><r><t>` shared strings (bold + regular runs)
 *   - Inline strings (`t="inlineStr"`), formula cached values (`<f>` + `<v>`),
 *     Excel error cells (`#N/A`, `#REF!`), and sparse empty cells
 *   - Excel serial dates (both built-in style `numFmtId="14"` and custom `dd-mmm-yyyy`)
 *   - Mixed text date formats (ISO, DD/MM/YYYY, US MM/DD/YYYY, "03 Nov 2026", missing)
 *   - Mixed currency & number formats (`₦`, `#`, `N`, `NGN`, `/=`, `/-`, `k`, `m`, EU `1.250,50`)
 *   - Multi-row itemized grouping with repeated grand totals, `#` prefix / case drift
 *   - Customer deduplication across phone & casing variants, Walk-in fallback, zero-total warnings
 *   - Blank separator rows + `SUBTOTAL` / `GRAND TOTAL` summary footers
 *   - Secondary sheet with cryptic column headers to stress-test the AI Column Mapper
 *
 * Run: `npx tsx scripts/generate-sales-stress-fixtures.ts`
 */

import * as fs from 'node:fs';
import * as path from 'node:path';
import { zipSync, strToU8 } from 'fflate';
import {
  mapSalesColumns,
  buildSalesDrafts,
  stageSaleDrafts,
  planSalesCommit,
  buildSaleWrites,
  type SalesImportMode,
} from '../src/lib/import/sales';
import type { RawTable } from '../src/lib/import/types';

// ─────────────────────────────────────────────────────────────────────────────
// Minimal Spec-Compliant OOXML (.xlsx) Builder
// ─────────────────────────────────────────────────────────────────────────────

type CellSpec =
  | string
  | number
  | null
  | undefined
  | { kind: 'rich'; runs: Array<{ text: string; bold?: boolean }> }
  | { kind: 'inline'; text: string }
  | { kind: 'dateSerial'; iso: string; customFormat?: boolean }
  | { kind: 'formula'; formula: string; cached: number }
  | { kind: 'error'; code: '#N/A' | '#REF!' | '#VALUE!' };

interface SheetSpec {
  name: string;
  rows: CellSpec[][];
}

function xmlEscape(s: string): string {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function colLetter(colIdx: number): string {
  let n = colIdx + 1;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

/** Convert `YYYY-MM-DD` to Excel 1900 serial date (1899-12-30 epoch). */
function isoToExcelSerial(iso: string): number {
  const [y, m, d] = iso.split('-').map(Number);
  const utc = Date.UTC(y, m - 1, d);
  const epoch = Date.UTC(1899, 11, 30);
  return Math.round((utc - epoch) / 86_400_000);
}

function buildXlsxBuffer(sheets: SheetSpec[]): Uint8Array {
  const sharedStringsXml: string[] = [];
  const plainStringIndex = new Map<string, number>();

  const internPlain = (text: string): number => {
    const existing = plainStringIndex.get(text);
    if (existing !== undefined) return existing;
    const idx = sharedStringsXml.length;
    sharedStringsXml.push(`<si><t xml:space="preserve">${xmlEscape(text)}</t></si>`);
    plainStringIndex.set(text, idx);
    return idx;
  };

  const internRich = (runs: Array<{ text: string; bold?: boolean }>): number => {
    const idx = sharedStringsXml.length;
    const body = runs
      .map((r) => {
        const rPr = r.bold ? '<rPr><b/></rPr>' : '';
        return `<r>${rPr}<t xml:space="preserve">${xmlEscape(r.text)}</t></r>`;
      })
      .join('');
    sharedStringsXml.push(`<si>${body}</si>`);
    return idx;
  };

  // Style indices in styles.xml:
  // 0 = General
  // 1 = Bold header text
  // 2 = Built-in date format (numFmtId="14" mm-dd-yy)
  // 3 = Custom date format (numFmtId="164" dd-mmm-yyyy)
  const worksheetXmls: string[] = sheets.map((sheet) => {
    const rowXmls: string[] = [];
    sheet.rows.forEach((row, rIdx) => {
      const rowNum = rIdx + 1;
      const cellXmls: string[] = [];
      row.forEach((cell, cIdx) => {
        if (cell === null || cell === undefined || cell === '') return; // genuine sparse cell!
        const ref = `${colLetter(cIdx)}${rowNum}`;

        if (typeof cell === 'number') {
          cellXmls.push(`<c r="${ref}"><v>${cell}</v></c>`);
        } else if (typeof cell === 'string') {
          const sIdx = internPlain(cell);
          cellXmls.push(`<c r="${ref}" t="s"><v>${sIdx}</v></c>`);
        } else if (cell.kind === 'rich') {
          const sIdx = internRich(cell.runs);
          cellXmls.push(`<c r="${ref}" t="s"><v>${sIdx}</v></c>`);
        } else if (cell.kind === 'inline') {
          cellXmls.push(
            `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${xmlEscape(cell.text)}</t></is></c>`,
          );
        } else if (cell.kind === 'dateSerial') {
          const serial = isoToExcelSerial(cell.iso);
          const styleId = cell.customFormat ? 3 : 2;
          cellXmls.push(`<c r="${ref}" s="${styleId}"><v>${serial}</v></c>`);
        } else if (cell.kind === 'formula') {
          cellXmls.push(`<c r="${ref}"><f>${xmlEscape(cell.formula)}</f><v>${cell.cached}</v></c>`);
        } else if (cell.kind === 'error') {
          cellXmls.push(`<c r="${ref}" t="e"><v>${xmlEscape(cell.code)}</v></c>`);
        }
      });

      if (cellXmls.length > 0) {
        rowXmls.push(`<row r="${rowNum}">${cellXmls.join('')}</row>`);
      }
    });

    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>${rowXmls.join('')}</sheetData>
</worksheet>`;
  });

  const workbookSheetsXml = sheets
    .map(
      (s, i) =>
        `<sheet name="${xmlEscape(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`,
    )
    .join('');

  const workbookRelsXml = [
    ...sheets.map(
      (_, i) =>
        `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`,
    ),
    `<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>`,
    `<Relationship Id="rId${sheets.length + 2}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/>`,
  ].join('');

  const contentTypesOverrides = [
    `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>`,
    ...sheets.map(
      (_, i) =>
        `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
    ),
    `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>`,
    `<Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/>`,
  ].join('');

  const files: Record<string, Uint8Array> = {
    '[Content_Types].xml': strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  ${contentTypesOverrides}
</Types>`,
    ),
    '_rels/.rels': strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`,
    ),
    'xl/workbook.xml': strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>${workbookSheetsXml}</sheets>
</workbook>`,
    ),
    'xl/_rels/workbook.xml.rels': strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  ${workbookRelsXml}
</Relationships>`,
    ),
    'xl/styles.xml': strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <numFmts count="1">
    <numFmt numFmtId="164" formatCode="dd-mmm-yyyy"/>
  </numFmts>
  <fonts count="2">
    <font><sz val="11"/><name val="Calibri"/></font>
    <font><b/><sz val="11"/><name val="Calibri"/></font>
  </fonts>
  <fills count="2">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
  </fills>
  <borders count="1">
    <border><left/><right/><top/><bottom/><diagonal/></border>
  </borders>
  <cellStyleXfs count="1">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0"/>
  </cellStyleXfs>
  <cellXfs count="4">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
    <xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>
    <xf numFmtId="14" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
    <xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
  </cellXfs>
</styleSheet>`,
    ),
    'xl/sharedStrings.xml': strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${sharedStringsXml.length}" uniqueCount="${sharedStringsXml.length}">
  ${sharedStringsXml.join('')}
</sst>`,
    ),
  };

  worksheetXmls.forEach((xml, i) => {
    files[`xl/worksheets/sheet${i + 1}.xml`] = strToU8(xml);
  });

  return zipSync(files, { level: 6 });
}

/** Flatten a SheetSpec into RawTable string[][] identically to how `readXlsx` decodes it, for offline validation. */
function simulateSheetToTable(sheet: SheetSpec): RawTable {
  const rawRows: string[][] = [];
  for (const row of sheet.rows) {
    const cells = row.map((c) => {
      if (c === null || c === undefined || c === '') return '';
      if (typeof c === 'number') return String(c);
      if (typeof c === 'string') return c;
      if (c.kind === 'rich') return c.runs.map((r) => r.text).join('');
      if (c.kind === 'inline') return c.text;
      if (c.kind === 'dateSerial') return c.iso;
      if (c.kind === 'formula') return String(c.cached);
      if (c.kind === 'error') return '';
      return '';
    });
    if (cells.some((v) => v.trim().length > 0)) rawRows.push(cells);
  }
  const width = Math.max(...rawRows.map((r) => r.length), 0);
  const padded = rawRows.map((r) => {
    const copy = [...r];
    while (copy.length < width) copy.push('');
    return copy;
  });
  // Mirror spreadsheet.ts banner skipping
  const nonEmptyCount = (r: string[]) => r.filter((c) => c.trim().length > 0).length;
  let start = 0;
  if (width >= 4 && padded.length >= 3 && nonEmptyCount(padded[0]) <= 2) {
    for (let i = 1; i <= Math.min(5, padded.length - 2); i++) {
      if (nonEmptyCount(padded[i]) >= Math.max(3, Math.floor(width * 0.5))) {
        start = i;
        break;
      }
    }
  }
  const eff = padded.slice(start);
  return {
    headers: eff[0] ?? [],
    rows: eff.slice(1),
    hasHeaderRow: eff.length > 1,
    label: sheet.name,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// WORKBOOK 1: HYPER-COMPLEX B2B INVOICES STRESS TEST
// ─────────────────────────────────────────────────────────────────────────────

function buildInvoiceWorkbook(): SheetSpec[] {
  const mainRows: CellSpec[][] = [
    // Title banner rows (tests banner detection & skipping!)
    ['ZENEVA DEMO WHOLESALE LTD — B2B CREDIT & INVOICE REGISTER (H2 2026)'],
    ['Exported from Legacy Accounting', 'Currency: NGN (Mixed Formats)'],
    [], // blank spacer
    // Real 14-column header row
    [
      'Invoice #',
      'Billing Date',
      'Debtor / Client',
      'GSM / WhatsApp',
      'Contact Email',
      'Particulars / Item',
      'Qty Sold',
      'Rate (Unit)',
      'Line Amount',
      'VAT',
      'Discount',
      'Grand Total',
      'Invoice Status',
      'Remarks',
    ],

    // 1. 5-row multi-item enterprise invoice with repeated Grand Total, VAT, Discount, rich text & formulas
    [
      'INV-2026-1001',
      { kind: 'dateSerial', iso: '2026-09-04' },
      'Musa Traders Ltd',
      '0803 123 4567',
      'accounts@musatraders.ng',
      { kind: 'rich', runs: [{ text: 'Indomie ', bold: true }, { text: 'Chicken Carton (70g x 40)' }] },
      '10 cartons',
      '₦12,500.00',
      { kind: 'formula', formula: 'G5*H5', cached: 125000 },
      '₦21,000',
      '₦15,000',
      '₦286,000.00',
      'Overdue',
      'Net-30 wholesale credit',
    ],
    [
      'INV-2026-1001',
      { kind: 'dateSerial', iso: '2026-09-04' },
      'Musa Traders Ltd',
      '0803 123 4567',
      'accounts@musatraders.ng',
      'PEAK MILK 400G TIN (CASE)',
      '5 cases',
      'N18,000',
      90000,
      '₦21,000',
      '₦15,000',
      '₦286,000.00',
      'Overdue',
      'Delivered to Kano depot',
    ],
    [
      'INV-2026-1001',
      { kind: 'dateSerial', iso: '2026-09-04' },
      'Musa Traders Ltd',
      '0803 123 4567',
      'accounts@musatraders.ng',
      'coca cola 50cl pack',
      '6 packs',
      '#5,500',
      33000,
      '₦21,000',
      '₦15,000',
      '₦286,000.00',
      'Overdue',
      '',
    ],
    [
      'INV-2026-1001',
      { kind: 'dateSerial', iso: '2026-09-04' },
      'Musa Traders Ltd',
      '0803 123 4567',
      'accounts@musatraders.ng',
      'Milo Refill 400g',
      4,
      '5,250/=',
      21000,
      '₦21,000',
      '₦15,000',
      '₦286,000.00',
      'Overdue',
      '',
    ],
    [
      'INV-2026-1001',
      { kind: 'dateSerial', iso: '2026-09-04' },
      'Musa Traders Ltd',
      '0803 123 4567',
      'accounts@musatraders.ng',
      'N95 Respirator Mask (Box of 50)',
      '2 boxes',
      '5,500/-',
      11000,
      '₦21,000',
      '₦15,000',
      '₦286,000.00',
      'Overdue',
      '',
    ],

    // 2. Reference prefix & case drift (#inv-2026-1002 vs INV-2026-1002) + same customer different phone format
    [
      '#inv-2026-1002',
      '14/09/2026',
      'MUSA TRADERS LTD',
      '+234-803-123-4567',
      'accounts@musatraders.ng',
      'Dangote Sugar 50kg Bag',
      '3 bags',
      'NGN 78,000',
      234000,
      0,
      '4k',
      '₦255,000',
      'Partially Paid',
      'Deposit ₦100,000 received via transfer',
    ],
    [
      '  INV-2026-1002 ',
      '14/09/2026',
      'Musa Traders Ltd',
      '08031234567',
      { kind: 'error', code: '#N/A' },
      'Golden Penny Semovita 10kg',
      '2 bags',
      '12.5k',
      25000,
      0,
      '4k',
      '₦255,000',
      'Partially Paid',
      'Balance due end of month',
    ],

    // 3. Commas, quotes, apostrophes & Unicode + European decimals + inline string
    [
      'INV-2026-1003',
      { kind: 'dateSerial', iso: '2026-09-21', customFormat: true },
      `O'Connor & Sons, Ltd.`,
      '0809-876-5432',
      'orders@oconnorsons.com',
      { kind: 'inline', text: 'Café Royale Espresso 250g (Imported)' },
      '12 tins',
      '8.500,50',
      '102.006,00',
      '7.650,45',
      '',
      '109.656,45',
      'Paid',
      'Settled via corporate transfer',
    ],

    // 4. Shouting customer + mixed-case iPhone preserved + formula error in discount
    [
      'INV-2026-1004',
      '09/25/2026', // US month-first unambiguous!
      `Alhaji Bello's "Super" Mart`,
      '0701 555 8899',
      'bello@supermart.ng',
      'iPhone 15 Pro Max 256GB (Titanium)',
      1,
      '1.45m',
      1450000,
      0,
      { kind: 'error', code: '#REF!' },
      '₦1,450,000',
      'Settled',
      'Warranty card signed',
    ],

    // 5. Missing date warning + Missing customer warning (Walk-in fallback)
    [
      'INV-2026-1005',
      '',
      '',
      '',
      '',
      'Devon King\'s Vegetable Oil 5L',
      '4 kegs',
      '18,500',
      74000,
      0,
      0,
      74000,
      'Unpaid',
      'Counter credit — follow up with cashier',
    ],

    // 6. Lump-sum invoice (NO item name, only Total + Tax)
    [
      'INV-2026-1006',
      '03 Oct 2026',
      'Kano Central Pharmacy',
      '0812 340 9911',
      'procurement@kanopharm.ng',
      '',
      '',
      '',
      '',
      '15,000',
      '',
      '₦215,000',
      'Sent',
      'Bulk medical supplies batch #44',
    ],

    // 7. Unit price omitted — derived from Line Amount / Qty!
    [
      'INV-2026-1007',
      'Oct 08, 2026',
      'Ada Ventures Enterprises',
      '0805 222 1144',
      'ada@adaventures.ng',
      'Power Oil 3L Bottle',
      '6 bottles',
      '',
      '₦69,000',
      0,
      '₦3,000',
      '₦66,000',
      'Open',
      'Driver: Sani',
    ],
    [
      'INV-2026-1007',
      'Oct 08, 2026',
      'Ada Ventures Enterprises',
      '0805 222 1144',
      'ada@adaventures.ng',
      'Honeywell Pasta 500g Carton',
      '4 cartons',
      '',
      '₦48,000',
      0,
      '₦3,000',
      '₦114,000',
      'Open',
      '',
    ],

    // Blank visual separator row (must be silently skipped)
    [],

    // 8. Zero-total complimentary / warranty replacement invoice (triggers warning!)
    [
      'INV-2026-1008',
      '2026-10-11',
      'Grace & Mercy Supermarket',
      '0816 777 3322',
      'gm@supermarket.ng',
      'Damaged Carton Replacement — Indomie 70g',
      2,
      0,
      0,
      0,
      0,
      '₦0',
      'Cleared',
      'Warranty swap — zero charge',
    ],

    // 9. Unnumbered invoices (no reference #) — two with identical date+customer+total to test fuzzy dup shield!
    [
      '',
      '2026-10-14',
      'Zaria Fresh Foods',
      '0802 900 4411',
      'n/a',
      'Mama Gold Rice 50kg Bag',
      2,
      '₦88,000',
      176000,
      0,
      0,
      176000,
      'Due',
      'Dispatch batch A',
    ],
    [
      '',
      '2026-10-14',
      'Zaria Fresh Foods',
      '0802 900 4411',
      '-',
      'Mama Gold Rice 50kg Bag',
      2,
      '₦88,000',
      176000,
      0,
      0,
      176000,
      'Due',
      'Possible duplicate entry from manual log',
    ],

    // 10. Multi-line invoice with per-line totals ONLY (different numbers in Grand Total col)
    [
      'INV-2026-1009',
      '18/10/2026',
      'Lagos Island Catering Co.',
      '0809 111 2233',
      'billing@licatering.ng',
      'Golden Morn 900g Pack',
      '12 packs',
      '3,800',
      45600,
      3420,
      0,
      49020,
      'Paid',
      'Event catering order',
    ],
    [
      'INV-2026-1009',
      '18/10/2026',
      'Lagos Island Catering Co.',
      '0809 111 2233',
      'billing@licatering.ng',
      'Eva Bottled Water 75cl (12pk)',
      '20 packs',
      '2,600',
      52000,
      3900,
      0,
      55900,
      'Paid',
      '',
    ],
    [
      'INV-2026-1009',
      '18/10/2026',
      'Lagos Island Catering Co.',
      '0809 111 2233',
      'billing@licatering.ng',
      'Maltina Can 33cl Crate (24)',
      '8 crates',
      '11,500',
      92000,
      6900,
      0,
      98900,
      'Paid',
      '',
    ],
  ];

  // Add 25 more diverse realistic B2B invoices (mix of single & multi-item, various dates/statuses/currencies)
  const customers = [
    ['Abuja Horizon Hotel', '0803 444 7788', 'ap@horizonabuja.ng'],
    ['Port Harcourt Marine Supply', '0806 555 2190', 'finance@phmarine.ng'],
    ['Ibadan Agro-Allied Stores', '0814 233 9800', 'orders@ibadanagro.ng'],
    ['Enugu Summit Grocers', '0807 889 1200', 'summit@enugugrocers.ng'],
    ['Kaduna Star Provisions', '0818 601 4455', ''],
    ['Benin Royal Mart', '0802 311 7744', 'accounts@beninroyal.ng'],
    ['Jos Plateau Wholesale', '0703 998 1122', ''],
    ['Sokoto Sahara Distributors', '0803 712 8890', 'sahara@sokotodist.ng'],
    ['Warri Delta Trading', '0805 643 2219', 'delta@warritrade.ng'],
    ['Ilorin Harmony Superstore', '0813 502 6671', 'harmony@ilorinmart.ng'],
  ];
  const catalog = [
    ['Dangote Flour 50kg Bag', 58000, 'bags'],
    ['Gino Tomato Paste Carton (50x70g)', 14500, 'cartons'],
    ['Hollandia Yoghurt 1L Pack (10)', 19500, 'packs'],
    ['Titus Sardines Carton (50 tins)', 52000, 'cartons'],
    ['Bama Mayonnaise 880ml Case (12)', 46000, 'cases'],
    ['Close-Up Toothpaste 140g Dozen', 13200, 'dozen'],
    ['Ariel Detergent 2kg Carton (8)', 38400, 'cartons'],
    ['Hypo Bleach 1L Case (12)', 16800, 'cases'],
    ['Chivita Active 1L Pack (10)', 18000, 'packs'],
    ['Knorr Chicken Cubes Carton', 29500, 'cartons'],
    ['Kellogg Corn Flakes 350g Case', 24000, 'cases'],
    ['Dano Milk Powder 800g Tin (Case)', 64000, 'cases'],
  ] as const;
  const statuses = ['Unpaid', 'Overdue', 'Paid', 'Partially Paid', 'Pending', 'Not Paid', 'Settled', 'Due'];

  for (let i = 0; i < 25; i++) {
    const invNo = `INV-2026-${1010 + i}`;
    const cust = customers[i % customers.length];
    const day = 1 + ((i * 2) % 28);
    const month = i < 12 ? 10 : 11;
    const iso = `2026-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    const dateCell: CellSpec =
      i % 5 === 0
        ? { kind: 'dateSerial', iso, customFormat: i % 10 === 0 }
        : i % 5 === 1
          ? `${String(day).padStart(2, '0')}/${String(month).padStart(2, '0')}/2026`
          : i % 5 === 2
            ? iso
            : i % 5 === 3
              ? `${day} ${month === 10 ? 'Oct' : 'Nov'} 2026`
              : i === 24
                ? '' // one more missing date near the bottom
                : `${month === 10 ? 'Oct' : 'Nov'} ${day}, 2026`;

    const status = i === 19 ? '' : statuses[i % statuses.length];
    const lineCount = i % 3 === 0 ? 3 : i % 3 === 1 ? 2 : 1;
    const lineEntries: Array<{ name: string; qty: number; unit: string; price: number; lineAmt: number }> = [];
    let sub = 0;
    for (let l = 0; l < lineCount; l++) {
      const prod = catalog[(i * 3 + l) % catalog.length];
      const qty = 2 + ((i + l) % 6);
      const lineAmt = qty * prod[1];
      sub += lineAmt;
      lineEntries.push({ name: prod[0], qty, unit: prod[2], price: prod[1], lineAmt });
    }
    const vat = i % 4 === 0 ? Math.round(sub * 0.075) : 0;
    const disc = i % 6 === 0 ? 5000 : 0;
    const grand = sub + vat - disc;

    for (let l = 0; l < lineEntries.length; l++) {
      const le = lineEntries[l];
      const fmtPrice: CellSpec =
        (i + l) % 4 === 0
          ? `₦${le.price.toLocaleString()}`
          : (i + l) % 4 === 1
            ? `#${le.price.toLocaleString()}`
            : (i + l) % 4 === 2
              ? `N${le.price.toLocaleString()}/=`
              : le.price;
      const fmtGrand: CellSpec =
        i % 3 === 0 ? `₦${grand.toLocaleString()}.00` : i % 3 === 1 ? `NGN ${grand}` : grand;

      mainRows.push([
        l === 1 && i % 4 === 0 ? `#${invNo.toLowerCase()}` : invNo, // occasional ref prefix/case drift!
        dateCell,
        i === 22 && l === 0 ? '' : cust[0], // occasional missing customer
        cust[1],
        cust[2],
        l === 0 && i % 5 === 0 ? le.name.toUpperCase() : le.name, // shouting names!
        l % 2 === 0 ? `${le.qty} ${le.unit}` : le.qty,
        fmtPrice,
        le.lineAmt,
        vat || '',
        disc || '',
        fmtGrand,
        status,
        l === 0 ? `Batch #${100 + i}${i % 3 === 0 ? ' · Priority' : ''}` : '',
      ]);
    }
  }

  // Blank separator + summary footer rows (must be cleanly ignored by importer!)
  mainRows.push([]);
  mainRows.push(['SUBTOTAL', '', '', '', '', '', '', '', 11420000, 320500, 48000, '₦11,692,500.00', '', '']);
  mainRows.push(['GRAND TOTAL', '', '', '', '', '35 Invoices', '', '', '', '', '', '₦11,692,500.00', '', 'End of Report']);

  // Sheet 2: Cryptic non-standard column headers (great for testing Sheet Picker + AI Column Mapper!)
  const crypticRows: CellSpec[][] = [
    ['Bill Tag', 'When Raised', 'Buyer Co', 'Mobile Line', 'Goods Supplied', 'How Many', 'Each Cost', 'Bill Value', 'Paid Yet?', 'Extra Info'],
    ['QB-8801', '2026-10-02', 'Lagos Harbour Traders', '0803 888 1234', 'Dangote Sugar 50kg Bag', 4, '₦78,000', '₦312,000', 'No', '30-day credit'],
    ['QB-8801', '2026-10-02', 'Lagos Harbour Traders', '0803 888 1234', 'Peak Milk 400g Tin', 10, '₦4,800', '₦360,000', 'No', 'Same bill'],
    ['QB-8802', '09/10/2026', 'Abuja Civic Mart', '0809 444 9001', 'Indomie Chicken Carton', 12, '12.5k', '₦150,000', 'Yes', 'Cleared via GTBank'],
    ['QB-8803', '15 Oct 2026', 'Ikeja Tech Hub', '0706 123 7890', 'Eva Bottled Water 75cl', 30, '2,600', '₦78,000', 'Part Paid', 'Paid ₦40,000'],
    ['QB-8804', '2026-10-22', 'Victoria Island Bistro', '0812 998 3344', 'Devon King Oil 5L', 8, '18,500', '₦148,000', 'Overdue', 'Send reminder'],
    ['QB-8805', '29/10/2026', 'Surulere Family Stores', '0805 201 7766', 'Milo Refill 400g', 20, '5,200', '₦104,000', 'Settled', 'Delivered'],
    ['QB-8806', '04 Nov 2026', 'Garki Medical Clinic', '0818 330 5511', 'N95 Respirator Mask', 15, '5,500', '₦82,500', 'Unpaid', 'PO #409'],
    ['QB-8807', '11/11/2026', 'Lekki Fresh Market', '0802 661 8822', 'Golden Penny Semovita 10kg', 10, '12,500', '₦125,000', 'Paid', 'Bank transfer'],
    ['QB-8808', '2026-11-18', 'Yaba Campus Bookshop', '0803 119 4400', 'Coca-Cola 50cl Pack', 14, '5,400', '₦75,600', 'Open', 'Student week'],
    ['Total', '', '', '', '', '', '', '₦1,123,100', '', ''],
  ];

  // Sheet 3: Completely empty tab (verifies graceful empty-sheet skip + user note)
  const emptySheet: CellSpec[][] = [];

  return [
    { name: 'Q3-Q4 B2B Invoices (Stress)', rows: mainRows },
    { name: 'Cryptic Cols (AI Mapper)', rows: crypticRows },
    { name: 'Instructions (Empty)', rows: emptySheet },
  ];
}

// ─────────────────────────────────────────────────────────────────────────────
// WORKBOOK 2: HYPER-COMPLEX HISTORICAL SALES / RECEIPTS STRESS TEST
// ─────────────────────────────────────────────────────────────────────────────

function buildReceiptsWorkbook(): SheetSpec[] {
  const mainRows: CellSpec[][] = [
    // Banner row
    ['ZENEVA MEGA MART — MULTI-LANE POS HISTORICAL RECEIPTS EXPORT (AUG–NOV 2026)'],
    [],
    // 15-column real-world POS export header
    [
      'Receipt #',
      'Transaction Date',
      'Customer Name',
      'Phone',
      'Email',
      'Product Title',
      'Qty',
      'Unit Price',
      'Line Total',
      'VAT',
      'Discount',
      'Total Paid',
      'Payment Method',
      'Status',
      'Cashier Note',
    ],

    // 1. 6-item supermarket trolley basket (repeated grand total, VAT + discount, rich text, formula, Moniepoint)
    [
      'REC-2026-5001',
      { kind: 'dateSerial', iso: '2026-08-19' },
      'Chinedu Okafor',
      '0803 777 1001',
      'chinedu.okafor@gmail.com',
      { kind: 'rich', runs: [{ text: 'Peak ', bold: true }, { text: 'Milk 400g Tin' }] },
      '3 tins',
      '₦4,800',
      { kind: 'formula', formula: 'G4*H4', cached: 14400 },
      '₦3,540',
      '₦2,000',
      '₦48,740',
      'Moniepoint Transfer',
      'Completed',
      'Lane 1 · Cashier: Tola',
    ],
    [
      'REC-2026-5001',
      { kind: 'dateSerial', iso: '2026-08-19' },
      'Chinedu Okafor',
      '0803 777 1001',
      'chinedu.okafor@gmail.com',
      'INDOMIE CHICKEN CARTON 70G X 40',
      1,
      '12.5k',
      12500,
      '₦3,540',
      '₦2,000',
      '₦48,740',
      'Moniepoint Transfer',
      'Completed',
      '',
    ],
    [
      'REC-2026-5001',
      { kind: 'dateSerial', iso: '2026-08-19' },
      'Chinedu Okafor',
      '0803 777 1001',
      'chinedu.okafor@gmail.com',
      'coca cola 50cl pack',
      '2 packs',
      '#5,400',
      10800,
      '₦3,540',
      '₦2,000',
      '₦48,740',
      'Moniepoint Transfer',
      'Completed',
      '',
    ],
    [
      'REC-2026-5001',
      { kind: 'dateSerial', iso: '2026-08-19' },
      'Chinedu Okafor',
      '0803 777 1001',
      'chinedu.okafor@gmail.com',
      'Milo Refill 400g',
      1,
      '5,200/=',
      5200,
      '₦3,540',
      '₦2,000',
      '₦48,740',
      'Moniepoint Transfer',
      'Completed',
      '',
    ],
    [
      'REC-2026-5001',
      { kind: 'dateSerial', iso: '2026-08-19' },
      'Chinedu Okafor',
      '0803 777 1001',
      'chinedu.okafor@gmail.com',
      'Golden Morn 900g',
      1,
      'N3,800',
      3800,
      '₦3,540',
      '₦2,000',
      '₦48,740',
      'Moniepoint Transfer',
      'Completed',
      '',
    ],
    [
      'REC-2026-5001',
      { kind: 'dateSerial', iso: '2026-08-19' },
      'Chinedu Okafor',
      '0803 777 1001',
      'chinedu.okafor@gmail.com',
      { kind: 'inline', text: 'Bama Mayonnaise 385ml' },
      1,
      '500/-',
      500,
      '₦3,540',
      '₦2,000',
      '₦48,740',
      'Moniepoint Transfer',
      'Completed',
      'Loyalty member',
    ],

    // 2. Prefix/case drift (#rec-2026-5002 vs REC-2026-5002) + OPay + Walk-in
    [
      '#rec-2026-5002',
      '2026-08-22 14:18:05',
      '',
      '',
      '',
      'Dangote Sugar 50kg Bag',
      '2 bags',
      '₦78,000',
      156000,
      0,
      '₦4,000',
      '₦170,500',
      'OPay',
      'Paid',
      'Wholesale walk-in',
    ],
    [
      'REC-2026-5002',
      '2026-08-22 14:18:05',
      '',
      '',
      '',
      'Devon King\'s Vegetable Oil 5L',
      1,
      '18,500',
      18500,
      0,
      '₦4,000',
      '₦170,500',
      'OPay',
      'Paid',
      '',
    ],

    // 3. Per-line totals ONLY (different amounts per row in Total Paid) + POS Debit Card + EU decimals
    [
      'REC-2026-5003',
      '28/08/2026',
      'Fatima Abubakar',
      '+234 809 331 5500',
      'fatima.a@outlook.com',
      'Café Royale Espresso 250g',
      2,
      '8.500,50',
      '17.001,00',
      0,
      0,
      '17.001,00',
      'POS Terminal (Verve)',
      'Settled',
      'Lane 2',
    ],
    [
      'REC-2026-5003',
      '28/08/2026',
      'FATIMA ABUBAKAR',
      '08093315500',
      { kind: 'error', code: '#N/A' },
      'Hollandia Yoghurt 1L',
      4,
      '2.050,00',
      '8.200,00',
      0,
      0,
      '8.200,00',
      'POS Terminal (Verve)',
      'Settled',
      '',
    ],

    // 4. High-quantity bulk historical sale (verifies stockDeducted: false protects shelf stock!)
    [
      'REC-2026-5004',
      { kind: 'dateSerial', iso: '2026-09-02', customFormat: true },
      'Tunde Bakare Stores',
      '0802 119 8877',
      'tunde@bakarestores.ng',
      'Indomie Chicken Carton (70g x 40)',
      '40 cartons',
      '₦11,800',
      472000,
      0,
      '₦12,000',
      '₦460,000',
      'Kuda Bank Transfer',
      'Cleared',
      'Bulk pallet pickup — historical (do not deduct current shelf)',
    ],

    // 5. Credit sale recorded on till (Payment Method: Store Credit → Invoice, Status: Unpaid)
    [
      'REC-2026-5005',
      '09/15/2026', // US format unambiguous!
      'Grace & Mercy Pharmacy',
      '0816 777 3322',
      'gm@pharmacy.ng',
      'N95 Respirator Mask (Box of 50)',
      '10 boxes',
      '5,500',
      55000,
      0,
      0,
      55000,
      'Store Credit',
      'Unpaid',
      'Approved by manager',
    ],

    // 6. Mixed-case high-ticket item + Paystack + missing email
    [
      'REC-2026-5006',
      '22 Sep 2026',
      `O'Connor & Sons, Ltd.`,
      '0809-876-5432',
      '',
      'iPhone 15 Pro Max 256GB',
      1,
      '1.42m',
      1420000,
      0,
      0,
      '₦1,420,000',
      'Paystack',
      'Paid',
      'Online pickup',
    ],

    // 7. Missing date + blank payment method (defaults to Cash) + blank status (defaults to paid)
    [
      'REC-2026-5007',
      '',
      '',
      '',
      '',
      'Eva Bottled Water 75cl (12pk)',
      '3 packs',
      '2,600',
      7800,
      0,
      0,
      7800,
      '',
      '',
      'Quick cash till sale — date missing in old export',
    ],

    // 8. Lump-sum till receipt (NO product title)
    [
      'REC-2026-5008',
      'Sep 29, 2026',
      'Musa Traders Ltd',
      '0803 123 4567',
      'accounts@musatraders.ng',
      '',
      '',
      '',
      '',
      0,
      0,
      '₦94,500',
      'PalmPay',
      'Paid',
      'Assorted counter groceries',
    ],

    // Blank spacer
    [],

    // 9. Zero-amount promo / free sample receipt (triggers warning)
    [
      'REC-2026-5009',
      '2026-10-01',
      'Chinedu Okafor',
      '0803 777 1001',
      'chinedu.okafor@gmail.com',
      'Promo Sample — Milo Sachet Pack',
      1,
      0,
      0,
      0,
      0,
      0,
      'Cash',
      'Completed',
      'Free loyalty gift',
    ],
  ];

  // Add 39 more diverse POS receipts across Aug–Nov 2026 spanning every payment channel & basket size
  const shoppers = [
    ['', '', ''], // Walk-in (most common in retail POS!)
    ['', '', ''],
    ['Chinedu Okafor', '0803 777 1001', 'chinedu.okafor@gmail.com'],
    ['Fatima Abubakar', '0809 331 5500', 'fatima.a@outlook.com'],
    ['Tunde Bakare Stores', '0802 119 8877', 'tunde@bakarestores.ng'],
    ['Amina Yusuf', '0814 902 1188', ''],
    ['Emeka Nwosu', '0705 334 6712', 'emeka@nwosu.ng'],
    ['Sadiq Bello', '0806 218 9043', ''],
    ['Ngozi Eze', '0812 440 7721', 'ngozi.eze@gmail.com'],
    ['', '', ''],
  ];
  const tillItems = [
    ['Peak Milk 400g Tin', 4800, 'tins'],
    ['Indomie Chicken 70g Pack (5)', 1650, 'packs'],
    ['Coca-Cola 50cl Bottle', 450, 'bottles'],
    ['Milo Refill 400g', 5200, 'packs'],
    ['Golden Penny Spaghetti 500g', 1350, 'packs'],
    ['Devon King Oil 1L', 3900, 'bottles'],
    ['Gino Tomato Paste 70g', 350, 'sachets'],
    ['Hollandia Evaporated Milk', 1100, 'packs'],
    ['Close-Up Toothpaste 140g', 1200, 'pcs'],
    ['Ariel Washing Powder 500g', 2400, 'packs'],
    ['Chivita Active 1L', 1950, 'packs'],
    ['Dangote Sugar 1kg', 1750, 'packs'],
    ['Maltina Can 33cl', 550, 'cans'],
    ['Hypo Bleach 500ml', 900, 'bottles'],
  ] as const;
  const channels = [
    'Cash',
    'POS Card',
    'Bank Transfer',
    'OPay',
    'Moniepoint',
    'PalmPay',
    'Visa Debit',
    'USSD',
    'Mobile Money',
    'Kuda',
    'Cash',
    'Mastercard',
  ];
  const statuses = ['Paid', 'Completed', 'Settled', 'Cleared', '', 'Paid', 'Pending', 'Partially Paid'];

  for (let i = 0; i < 39; i++) {
    const recNo = `REC-2026-${5010 + i}`;
    const shopper = shoppers[i % shoppers.length];
    const day = 1 + ((i * 3) % 28);
    const month = i < 13 ? 9 : i < 27 ? 10 : 11;
    const iso = `2026-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    const dateCell: CellSpec =
      i % 4 === 0
        ? { kind: 'dateSerial', iso, customFormat: i % 8 === 0 }
        : i % 4 === 1
          ? `${String(day).padStart(2, '0')}/${String(month).padStart(2, '0')}/2026`
          : i % 4 === 2
            ? `${iso} ${String(9 + (i % 10)).padStart(2, '0')}:${String((i * 7) % 60).padStart(2, '0')}:00`
            : `${day} ${month === 9 ? 'Sep' : month === 10 ? 'Oct' : 'Nov'} 2026`;

    const channel = channels[i % channels.length];
    const status = statuses[i % statuses.length];
    const basketSize = i % 5 === 0 ? 4 : i % 3 === 0 ? 2 : 1;
    const lines: Array<{ name: string; qty: number; unit: string; price: number; lineAmt: number }> = [];
    let sub = 0;
    for (let b = 0; b < basketSize; b++) {
      const it = tillItems[(i * 5 + b) % tillItems.length];
      const qty = 1 + ((i + b) % 5);
      const lineAmt = qty * it[1];
      sub += lineAmt;
      lines.push({ name: it[0], qty, unit: it[2], price: it[1], lineAmt });
    }
    const vat = i % 7 === 0 ? Math.round(sub * 0.075) : 0;
    const disc = i % 9 === 0 ? 500 : 0;
    const total = Math.max(0, sub + vat - disc);

    for (let b = 0; b < lines.length; b++) {
      const ln = lines[b];
      const fmtUnit: CellSpec =
        (i + b) % 3 === 0 ? `₦${ln.price.toLocaleString()}` : (i + b) % 3 === 1 ? `#${ln.price}` : ln.price;
      mainRows.push([
        recNo,
        dateCell,
        shopper[0],
        shopper[1],
        shopper[2],
        b === 0 && i % 6 === 0 ? ln.name.toUpperCase() : ln.name,
        b % 2 === 0 ? `${ln.qty} ${ln.unit}` : ln.qty,
        fmtUnit,
        ln.lineAmt,
        vat || '',
        disc || '',
        `₦${total.toLocaleString()}`,
        channel,
        status,
        b === 0 ? `Lane ${(i % 3) + 1}` : '',
      ]);
    }
  }

  // Blank spacer + footer rows
  mainRows.push([]);
  mainRows.push(['GRAND TOTAL', '', '', '', '', '48 Historical Receipts', '', '', '', '', '', '₦3,184,241', '', '', 'End of Export']);

  // Sheet 2: Cryptic headers (for testing Sheet Picker + live AI Column Mapper in `sale` mode!)
  const crypticRows: CellSpec[][] = [
    ['Slip Code', 'Day Sold', 'Who Bought', 'Call No', 'What They Took', 'Pcs', 'Rate Each', 'Cash In', 'How Paid', 'Done?'],
    ['TILL-901', '2026-11-01', 'Walk-in', '', 'Peak Milk 400g Tin', 2, '₦4,800', '₦9,600', 'Cash', 'Yes'],
    ['TILL-902', '02/11/2026', 'Amina Yusuf', '0814 902 1188', 'Indomie Chicken Carton', 1, '12.5k', '₦12,500', 'OPay', 'Yes'],
    ['TILL-902', '02/11/2026', 'Amina Yusuf', '0814 902 1188', 'Coca-Cola 50cl Pack', 1, '5,400', '₦17,900', 'OPay', 'Yes'],
    ['TILL-903', '03 Nov 2026', 'Emeka Nwosu', '0705 334 6712', 'Milo Refill 400g', 3, '5,200', '₦15,600', 'POS Card', 'Paid'],
    ['TILL-904', '2026-11-05', 'Sadiq Bello', '0806 218 9043', 'Dangote Sugar 50kg Bag', 1, '78,000', '₦78,000', 'Moniepoint', 'Settled'],
    ['TILL-905', '08/11/2026', '', '', 'Eva Bottled Water 75cl', 4, '2,600', '₦10,400', 'Cash', 'Done'],
    ['TILL-906', '10 Nov 2026', 'Ngozi Eze', '0812 440 7721', 'Devon King Oil 5L', 2, '18,500', '₦37,000', 'PalmPay', 'Paid'],
    ['TILL-907', '2026-11-12', 'Chinedu Okafor', '0803 777 1001', 'Hollandia Yoghurt 1L', 5, '2,050', '₦10,250', 'Visa', 'Paid'],
    ['Total', '', '', '', '', '', '', '₦173,350', '', ''],
  ];

  // Sheet 3: Empty sheet
  const emptySheet: CellSpec[][] = [];

  return [
    { name: 'POS Till Export (Stress)', rows: mainRows },
    { name: 'Cryptic Cashbook (AI Map)', rows: crypticRows },
    { name: 'Archive (Empty)', rows: emptySheet },
  ];
}

// ─────────────────────────────────────────────────────────────────────────────
// Generate & Dry-Run Stress Verification
// ─────────────────────────────────────────────────────────────────────────────

function verifyWorkbook(label: string, sheets: SheetSpec[], mode: SalesImportMode) {
  console.log(`\n━━━ Dry-Run Stress Verification: ${label} (${mode} mode) ━━━`);
  for (const sheet of sheets) {
    if (sheet.rows.length === 0) {
      console.log(`  • Sheet "${sheet.name}": empty (skipped gracefully ✓)`);
      continue;
    }
    const table = simulateSheetToTable(sheet);
    const mapping = mapSalesColumns(table);
    const mappedPairs = mapping.columns
      .filter((c) => c.field)
      .map((c) => `${c.source}→${c.field}(${c.via})`);
    const unmapped = mapping.columns.filter((c) => !c.field).map((c) => c.source);

    const { drafts, skippedRows } = buildSalesDrafts(table, mapping, mode, '2026-11-25');
    const staged = stageSaleDrafts(drafts, [], [], []);
    const plan = planSalesCommit(staged, true);
    const bundle = buildSaleWrites(plan, [], {
      businessId: 'stress-biz',
      actorName: 'Stress Tester',
      deductStock: false,
      createMissingCustomers: true,
      updateCustomerTotals: false,
      newId: (() => {
        let n = 0;
        return () => `stress_${++n}`;
      })(),
    });

    const totalItems = drafts.reduce((a, d) => a + d.items.length, 0);
    const multiItemCount = drafts.filter((d) => d.items.length > 1).length;
    const warningCount = drafts.filter((d) => d.issues.length > 0).length;
    const dupCount = staged.filter((s) => s.verdict.kind !== 'new').length;
    const sumRevenue = drafts.reduce((a, d) => a + d.total, 0);
    const paymentSplit = drafts.reduce<Record<string, number>>((acc, d) => {
      acc[d.paymentMethod] = (acc[d.paymentMethod] || 0) + 1;
      return acc;
    }, {});
    const statusSplit = drafts.reduce<Record<string, number>>((acc, d) => {
      acc[d.status] = (acc[d.status] || 0) + 1;
      return acc;
    }, {});

    console.log(`  • Sheet "${sheet.name}":`);
    console.log(`    Raw data rows: ${table.rows.length} | Skipped blank/footer rows: ${skippedRows}`);
    console.log(`    Mapped (${mappedPairs.length}/${mapping.columns.length}): ${mappedPairs.join(', ')}`);
    if (unmapped.length > 0) {
      console.log(`    Unmapped (triggers AI Column Mapper!): [${unmapped.join(', ')}] (needsAi=${mapping.needsAi})`);
    }
    console.log(
      `    Drafts collapsed: ${drafts.length} records (${multiItemCount} multi-item, ${totalItems} total line items) | Warnings: ${warningCount} | Dup flags: ${dupCount}`,
    );
    console.log(
      `    Commit plan: ${bundle.importedCount} ${mode}s queued, ${bundle.createdCustomersCount} deduplicated new customers, stockDeducted=false ✓`,
    );
    console.log(
      `    Value sum: ₦${sumRevenue.toLocaleString()} | Methods: ${JSON.stringify(paymentSplit)} | Statuses: ${JSON.stringify(statusSplit)}`,
    );
  }
}

function main() {
  const outDir = path.resolve(process.cwd(), 'test-fixtures');
  fs.mkdirSync(outDir, { recursive: true });

  const invoiceSheets = buildInvoiceWorkbook();
  const invoiceBuf = buildXlsxBuffer(invoiceSheets);
  const invoicePath = path.join(outDir, 'zeneva-invoices-hyper-stress.xlsx');
  fs.writeFileSync(invoicePath, invoiceBuf);

  const receiptSheets = buildReceiptsWorkbook();
  const receiptBuf = buildXlsxBuffer(receiptSheets);
  const receiptPath = path.join(outDir, 'zeneva-receipts-hyper-stress.xlsx');
  fs.writeFileSync(receiptPath, receiptBuf);

  console.log(`\n✅ Generated hyper-complex Excel workbooks:`);
  console.log(`   1. ${invoicePath} (${(invoiceBuf.byteLength / 1024).toFixed(1)} KB)`);
  console.log(`   2. ${receiptPath} (${(receiptBuf.byteLength / 1024).toFixed(1)} KB)`);

  verifyWorkbook('Invoices Workbook', invoiceSheets, 'invoice');
  verifyWorkbook('Receipts Workbook', receiptSheets, 'sale');
}

main();

