import React from 'react';
import { Composition } from 'remotion';
import { ExcelGuideVideo, type ExcelGuideProps } from './ExcelGuideVideo';

export const GUIDE_CONFIGS: ExcelGuideProps[] = [
  {
    id: 'InvoicesExcelGuide',
    fileName: 'zeneva-invoices-template.xlsx — Excel',
    sheetTab: 'Invoices',
    headline: 'How to Organize Your Invoices Excel Sheet',
    subheadline: 'Keep one header row at the top — repeat the same Invoice # for multi-item bills',
    groupCalloutTitle: 'Same Invoice # rows auto-merge into one invoice',
    groupCalloutDetail: 'Rows 2 & 3 share INV-101, so Zeneva combines both items under Musa Traders automatically.',
    formulaPreview: 'Invoice # | Date | Customer | Item | Qty | Unit Price | Total | Status',
    columns: [
      { letter: 'A', label: 'Invoice #', required: true, width: 14 },
      { letter: 'B', label: 'Date', required: true, width: 13 },
      { letter: 'C', label: 'Customer', required: true, width: 18 },
      { letter: 'D', label: 'Item', width: 22 },
      { letter: 'E', label: 'Qty', width: 7, align: 'center' },
      { letter: 'F', label: 'Unit Price', width: 12, align: 'right' },
      { letter: 'G', label: 'Total', required: true, width: 13, align: 'right' },
      { letter: 'H', label: 'Status', width: 12, align: 'center' },
    ],
    rows: [
      {
        rowNumber: 2,
        highlightGroup: true,
        cells: ['INV-101', '2026-10-12', 'Musa Traders', 'Indomie Carton 70g', '5', '12,500', '₦86,500', 'Unpaid'],
      },
      {
        rowNumber: 3,
        highlightGroup: true,
        cells: ['INV-101', '2026-10-12', 'Musa Traders', 'Peak Milk 400g Tin', '5', '4,800', '₦86,500', 'Unpaid'],
      },
      {
        rowNumber: 4,
        cells: ['INV-102', '2026-10-15', 'Ada Ventures', 'Dangote Sugar 50kg', '2', '78,000', '₦156,000', 'Paid'],
      },
      {
        rowNumber: 5,
        cells: ['INV-103', '2026-10-19', 'Kano Central Mart', 'Devon Oil 5L Keg', '4', '18,500', '₦74,000', 'Pending'],
      },
    ],
  },
  {
    id: 'SalesExcelGuide',
    fileName: 'zeneva-sales-receipts-template.xlsx — Excel',
    sheetTab: 'Receipts',
    headline: 'How to Organize Your Sales & Receipts Excel Sheet',
    subheadline: 'Include Receipt #, Date, Item, Total, and Payment Method — shelf stock stays safe',
    groupCalloutTitle: 'Multi-item baskets merge · Current shelf stock stays untouched',
    groupCalloutDetail: 'Rows 2 & 3 share REC-501 into one receipt. Historical imports never reduce live stock by default.',
    formulaPreview: 'Receipt # | Date | Customer | Item | Qty | Total | Payment Method | Status',
    columns: [
      { letter: 'A', label: 'Receipt #', required: true, width: 14 },
      { letter: 'B', label: 'Date', required: true, width: 13 },
      { letter: 'C', label: 'Customer', width: 16 },
      { letter: 'D', label: 'Item', width: 21 },
      { letter: 'E', label: 'Qty', width: 7, align: 'center' },
      { letter: 'F', label: 'Total', required: true, width: 13, align: 'right' },
      { letter: 'G', label: 'Payment', required: true, width: 15 },
      { letter: 'H', label: 'Status', width: 11, align: 'center' },
    ],
    rows: [
      {
        rowNumber: 2,
        highlightGroup: true,
        cells: ['REC-501', '2026-10-14', 'Chinedu Okafor', 'Peak Milk 400g Tin', '3', '₦26,900', 'Bank Transfer', 'Paid'],
      },
      {
        rowNumber: 3,
        highlightGroup: true,
        cells: ['REC-501', '2026-10-14', 'Chinedu Okafor', 'Indomie Carton 70g', '1', '₦26,900', 'Bank Transfer', 'Paid'],
      },
      {
        rowNumber: 4,
        cells: ['REC-502', '2026-10-15', 'Walk-in', 'Coca-Cola 50cl Pack', '2', '₦10,800', 'Cash', 'Paid'],
      },
      {
        rowNumber: 5,
        cells: ['REC-503', '2026-10-16', 'Fatima Abubakar', 'Milo Refill 400g', '4', '₦20,800', 'POS Card', 'Paid'],
      },
    ],
  },
  {
    id: 'InventoryExcelGuide',
    fileName: 'zeneva-inventory-template.xlsx — Excel',
    sheetTab: 'Products',
    headline: 'How to Organize Your Inventory Excel Sheet',
    subheadline: 'Put one product per row with Name, Price, Cost Price, Stock Qty, and Category',
    groupCalloutTitle: 'Clean rows prevent duplicates & calculate live profit margins',
    groupCalloutDetail: 'Include Cost Price to unlock automatic profit analytics. Existing SKUs match without duplicating.',
    formulaPreview: 'Product Name | SKU | Category | Selling Price | Cost Price | Stock Qty | Unit',
    columns: [
      { letter: 'A', label: 'Product Name', required: true, width: 25 },
      { letter: 'B', label: 'SKU / Code', width: 12 },
      { letter: 'C', label: 'Category', width: 13 },
      { letter: 'D', label: 'Price', required: true, width: 13, align: 'right' },
      { letter: 'E', label: 'Cost Price', width: 13, align: 'right' },
      { letter: 'F', label: 'Stock Qty', required: true, width: 11, align: 'center' },
      { letter: 'G', label: 'Unit', width: 10, align: 'center' },
    ],
    rows: [
      {
        rowNumber: 2,
        highlightGroup: true,
        cells: ['Indomie Chicken Carton 70g', 'IND-70', 'Food', '₦12,500', '₦10,200', '35', 'Carton'],
      },
      {
        rowNumber: 3,
        cells: ['Peak Milk 400g Tin', 'PK-400', 'Dairy', '₦4,800', '₦3,900', '64', 'Tin'],
      },
      {
        rowNumber: 4,
        cells: ['Coca-Cola 50cl Pack', 'COKE-50', 'Drinks', '₦5,400', '₦4,300', '28', 'Pack'],
      },
      {
        rowNumber: 5,
        cells: ['Dangote Sugar 50kg Bag', 'DANG-50', 'Wholesale', '₦78,000', '₦71,000', '12', 'Bag'],
      },
    ],
  },
  {
    id: 'CustomersExcelGuide',
    fileName: 'zeneva-customers-template.xlsx — Excel',
    sheetTab: 'Customers',
    headline: 'How to Organize Your Customers Excel Sheet',
    subheadline: 'List Name, Phone, Email, Address, and optional Loyalty Points — one customer per row',
    groupCalloutTitle: 'Phone numbers & emails auto-deduplicate against your book',
    groupCalloutDetail: 'Missing emails stay blank (never fake placeholders) and existing buyers update safely.',
    formulaPreview: 'Customer Name | Phone | Email | Address | Loyalty Points',
    columns: [
      { letter: 'A', label: 'Customer Name', required: true, width: 22 },
      { letter: 'B', label: 'Phone', required: true, width: 17 },
      { letter: 'C', label: 'Email', width: 23 },
      { letter: 'D', label: 'Address / Area', width: 22 },
      { letter: 'E', label: 'Points', width: 11, align: 'center' },
    ],
    rows: [
      {
        rowNumber: 2,
        highlightGroup: true,
        cells: ['Musa Traders Ltd', '0803 123 4567', 'accounts@musatraders.ng', 'Sabon Gari, Kano', '240'],
      },
      {
        rowNumber: 3,
        cells: ['Ada Ventures', '0809 876 5432', 'ada@adaventures.ng', 'Wuse II, Abuja', '115'],
      },
      {
        rowNumber: 4,
        cells: ['Chinedu Okafor', '0805 441 9021', 'chinedu@gmail.com', 'Ikeja, Lagos', '80'],
      },
      {
        rowNumber: 5,
        cells: ['Fatima Abubakar', '0812 340 9911', '', 'Barnawa, Kaduna', '45'],
      },
    ],
  },
];

export const RemotionRoot: React.FC = () => {
  return (
    <>
      {GUIDE_CONFIGS.map((cfg) => (
        <Composition
          key={cfg.id}
          id={cfg.id}
          component={ExcelGuideVideo as unknown as React.FC<Record<string, unknown>>}
          durationInFrames={300}
          fps={30}
          width={1280}
          height={680}
          defaultProps={cfg as unknown as Record<string, unknown>}
        />
      ))}
    </>
  );
};

