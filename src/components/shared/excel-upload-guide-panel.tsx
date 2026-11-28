'use client';

import * as React from 'react';
import {
  Download,
  FileSpreadsheet,
  Pause,
  Play,
  RotateCcw,
  Sparkles,
  UploadCloud,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

export type ExcelGuideVariant = 'invoices' | 'sales' | 'inventory' | 'customers';

interface GuideVariantConfig {
  title: string;
  subtitle: string;
  videoSrc: string;
  templateFileName: string;
  templateCsv: string;
  tip: string;
  columns: Array<{ label: string; key?: boolean }>;
}

const GUIDE_VARIANTS: Record<ExcelGuideVariant, GuideVariantConfig> = {
  invoices: {
    title: 'Prepare & upload your Invoices Excel / CSV',
    subtitle: 'Arrange columns cleanly left to right. Repeat the same Invoice # on multiple rows for multi-item invoices.',
    videoSrc: '/videos/import-guides/invoices-excel-guide.mp4?v=2',
    templateFileName: 'zeneva-invoices-template.csv',
    templateCsv: [
      'Invoice #,Date,Customer,Phone,Item,Qty,Unit Price,Total,Status',
      'INV-101,2026-10-12,Musa Traders,08031234567,Indomie Chicken Carton 70g,5,12500,86500,Unpaid',
      'INV-101,2026-10-12,Musa Traders,08031234567,Peak Milk 400g Tin,5,4800,86500,Unpaid',
      'INV-102,2026-10-15,Ada Ventures,08098765432,Dangote Sugar 50kg Bag,2,78000,156000,Paid',
      'INV-103,2026-10-19,Kano Central Mart,08123409911,Devon Oil 5L Keg,4,18500,74000,Pending',
    ].join('\n'),
    tip: 'Different column names or extra columns? No problem — Zeneva auto-maps QuickBooks, Zoho, Wave, and custom sheets too.',
    columns: [
      { label: 'Invoice #', key: true },
      { label: 'Date', key: true },
      { label: 'Customer', key: true },
      { label: 'Item' },
      { label: 'Qty' },
      { label: 'Unit Price' },
      { label: 'Total', key: true },
      { label: 'Status' },
    ],
  },
  sales: {
    title: 'Prepare & upload your Sales & Receipts Excel / CSV',
    subtitle: 'Include Receipt #, Date, Items, Total, and Payment Method. Historical imports keep live shelf stock untouched.',
    videoSrc: '/videos/import-guides/sales-excel-guide.mp4?v=2',
    templateFileName: 'zeneva-sales-receipts-template.csv',
    templateCsv: [
      'Receipt #,Date,Customer,Item,Qty,Unit Price,Total,Payment Method,Status',
      'REC-501,2026-10-14,Chinedu Okafor,Peak Milk 400g Tin,3,4800,26900,Bank Transfer,Paid',
      'REC-501,2026-10-14,Chinedu Okafor,Indomie Chicken Carton 70g,1,12500,26900,Bank Transfer,Paid',
      'REC-502,2026-10-15,Walk-in,Coca-Cola 50cl Pack,2,5400,10800,Cash,Paid',
      'REC-503,2026-10-16,Fatima Abubakar,Milo Refill 400g,4,5200,20800,POS Card,Paid',
    ].join('\n'),
    tip: 'Exported from Loyverse, Square, Shopify, or a cashbook? Drop it as-is — Zeneva maps any layout automatically.',
    columns: [
      { label: 'Receipt #', key: true },
      { label: 'Date', key: true },
      { label: 'Customer' },
      { label: 'Item' },
      { label: 'Qty' },
      { label: 'Total', key: true },
      { label: 'Payment Method', key: true },
      { label: 'Status' },
    ],
  },
  inventory: {
    title: 'Prepare & upload your Inventory Excel / CSV',
    subtitle: 'One product per row with Product Name, Selling Price, Cost Price, Stock Qty, and optional SKU/Category.',
    videoSrc: '/videos/import-guides/inventory-excel-guide.mp4?v=2',
    templateFileName: 'zeneva-inventory-template.csv',
    templateCsv: [
      'Product Name,SKU,Category,Selling Price,Cost Price,Stock Qty,Unit',
      'Indomie Chicken Carton 70g,IND-70,Food,12500,10200,35,Carton',
      'Peak Milk 400g Tin,PK-400,Dairy,4800,3900,64,Tin',
      'Coca-Cola 50cl Pack,COKE-50,Drinks,5400,4300,28,Pack',
      'Dangote Sugar 50kg Bag,DANG-50,Wholesale,78000,71000,12,Bag',
    ].join('\n'),
    tip: 'Already have your own Excel file with different column order? Drop it directly — Zeneva matches existing SKUs without duplicates.',
    columns: [
      { label: 'Product Name', key: true },
      { label: 'SKU' },
      { label: 'Category' },
      { label: 'Price', key: true },
      { label: 'Cost Price' },
      { label: 'Stock Qty', key: true },
      { label: 'Unit' },
    ],
  },
  customers: {
    title: 'Prepare & upload your Customers Excel / CSV',
    subtitle: 'Put one customer per row with Name, Phone, Email, Address, and optional Loyalty Points.',
    videoSrc: '/videos/import-guides/customers-excel-guide.mp4?v=2',
    templateFileName: 'zeneva-customers-template.csv',
    templateCsv: [
      'Customer Name,Phone,Email,Address,Loyalty Points',
      'Musa Traders Ltd,08031234567,accounts@musatraders.ng,"Sabon Gari, Kano",240',
      'Ada Ventures,08098765432,ada@adaventures.ng,"Wuse II, Abuja",115',
      'Chinedu Okafor,08054419021,chinedu@gmail.com,"Ikeja, Lagos",80',
      'Fatima Abubakar,08123409911,,"Barnawa, Kaduna",45',
    ].join('\n'),
    tip: 'Zeneva deduplicates by phone & email automatically — missing emails stay blank and never become fake placeholders.',
    columns: [
      { label: 'Customer Name', key: true },
      { label: 'Phone', key: true },
      { label: 'Email' },
      { label: 'Address' },
      { label: 'Loyalty Points' },
    ],
  },
};

export function ExcelUploadGuidePanel({
  variant,
  onFile,
  onBack,
}: {
  variant: ExcelGuideVariant;
  onFile: (file: File) => void;
  onBack?: () => void;
}) {
  const cfg = GUIDE_VARIANTS[variant];
  const fileRef = React.useRef<HTMLInputElement>(null);
  const videoRef = React.useRef<HTMLVideoElement>(null);
  const [dragging, setDragging] = React.useState(false);
  const [paused, setPaused] = React.useState(false);

  const togglePlay = () => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) {
      v.play().catch(() => {});
      setPaused(false);
    } else {
      v.pause();
      setPaused(true);
    }
  };

  const replay = (e: React.MouseEvent) => {
    e.stopPropagation();
    const v = videoRef.current;
    if (!v) return;
    v.currentTime = 0;
    v.play().catch(() => {});
    setPaused(false);
  };

  const downloadTemplate = () => {
    const blob = new Blob([cfg.templateCsv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = cfg.templateFileName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragging(false);
    const f = e.dataTransfer.files?.[0];
    if (f) onFile(f);
  };

  return (
    <div className="space-y-4">
      {/* Header + Template Download */}
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="space-y-0.5 min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <FileSpreadsheet className="h-4 w-4 text-primary shrink-0" />
            <h3 className="text-sm font-semibold text-foreground">{cfg.title}</h3>
            <span className="hidden sm:inline-flex items-center rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-medium text-primary">
              Free · Unlimited rows
            </span>
          </div>
          <p className="text-xs text-muted-foreground">{cfg.subtitle}</p>
        </div>

        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={downloadTemplate}
          className="h-8 gap-1.5 text-xs shrink-0"
        >
          <Download className="h-3.5 w-3.5" />
          Download template
        </Button>
      </div>

      {/* Remotion Animated Excel Format Guide Video */}
      <div
        className="relative overflow-hidden rounded-xl border border-border/80 bg-[#F9F8F6] shadow-sm group cursor-pointer"
        onClick={togglePlay}
        title={paused ? 'Click to resume guide' : 'Click to pause guide'}
      >
        <video
          ref={videoRef}
          src={cfg.videoSrc}
          autoPlay
          loop
          muted
          playsInline
          preload="auto"
          className="block w-full aspect-[1280/680] object-cover"
        />

        {/* Subtle playback controls */}
        <div className="absolute top-2.5 right-2.5 flex items-center gap-1.5 opacity-90 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              togglePlay();
            }}
            className="inline-flex h-7 items-center gap-1 rounded-full bg-slate-900/80 px-2.5 text-[11px] font-medium text-white backdrop-blur-xs hover:bg-slate-900 transition-colors"
            aria-label={paused ? 'Play guide video' : 'Pause guide video'}
          >
            {paused ? <Play className="h-3 w-3" /> : <Pause className="h-3 w-3" />}
            {paused ? 'Play' : 'Pause'}
          </button>
          <button
            type="button"
            onClick={replay}
            className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-slate-900/80 text-white backdrop-blur-xs hover:bg-slate-900 transition-colors"
            aria-label="Replay guide video"
            title="Replay from start"
          >
            <RotateCcw className="h-3 w-3" />
          </button>
        </div>
      </div>

      {/* Orderly Column Chips Reference */}
      <div className="rounded-lg border bg-muted/25 px-3 py-2.5 space-y-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] font-semibold text-muted-foreground me-1">
            Recommended column order:
          </span>
          {cfg.columns.map((col, idx) => (
            <span
              key={col.label}
              className={cn(
                'inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium',
                col.key
                  ? 'border-orange-500/35 bg-orange-500/10 text-orange-700 dark:text-orange-300'
                  : 'border-border bg-background text-muted-foreground',
              )}
            >
              <span className="font-mono text-[10px] opacity-65">{idx + 1}.</span>
              {col.label}
            </span>
          ))}
        </div>
        <p className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
          <Sparkles className="h-3 w-3 text-primary shrink-0" />
          {cfg.tip}
        </p>
      </div>

      {/* Interactive File Dropzone + Button */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={handleDrop}
        onClick={() => fileRef.current?.click()}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') fileRef.current?.click();
        }}
        className={cn(
          'flex cursor-pointer flex-col sm:flex-row items-center justify-between gap-3 rounded-xl border-2 border-dashed px-4 py-4 transition-colors',
          dragging
            ? 'border-primary bg-primary/5'
            : 'border-border hover:border-primary/60 hover:bg-muted/40',
        )}
      >
        <div className="flex items-center gap-3 text-center sm:text-start">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-primary/10 text-primary shrink-0">
            <UploadCloud className="h-5 w-5" />
          </div>
          <div>
            <p className="text-sm font-medium text-foreground">
              Drop your Excel (.xlsx) or CSV file here
            </p>
            <p className="text-xs text-muted-foreground">
              Parsed 100% on your device · Supports multi-sheet workbooks up to 20,000 rows
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {onBack && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={(e) => {
                e.stopPropagation();
                onBack();
              }}
            >
              Back
            </Button>
          )}
          <Button
            type="button"
            size="sm"
            onClick={(e) => {
              e.stopPropagation();
              fileRef.current?.click();
            }}
          >
            <FileSpreadsheet className="me-1.5 h-4 w-4" />
            Choose Excel / CSV
          </Button>
        </div>

        <input
          ref={fileRef}
          type="file"
          className="sr-only"
          accept=".csv,.tsv,.txt,.xlsx,.xlsm"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) onFile(f);
          }}
        />
      </div>
    </div>
  );
}

