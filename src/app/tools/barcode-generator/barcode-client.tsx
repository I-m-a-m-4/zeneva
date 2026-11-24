'use client';

import React, { useState, useId, useRef, useEffect } from 'react';
import Link from 'next/link';
import {
  Barcode,
  Printer,
  Download,
  Copy,
  Check,
  RefreshCw,
  Sparkles,
  ArrowRight,
  ShieldCheck,
  Tag,
  Store,
  Layers,
  HelpCircle,
} from 'lucide-react';
import { generateBarcodeSVG } from '@/lib/barcode';

type SheetFormat = '24-a4' | '30-a4' | 'thermal-58' | 'thermal-80';

export default function BarcodeClient() {
  const [productName, setProductName] = useState('Indomie Super Pack 120g');
  const [storeName, setStoreName] = useState('Metro Supermarket');
  const [sku, setSku] = useState('ZEN-89021');
  const [price, setPrice] = useState('1,250');
  const [currency, setCurrency] = useState('₦');
  const [quantity, setQuantity] = useState(24);
  const [sheetFormat, setSheetFormat] = useState<SheetFormat>('24-a4');
  const [copied, setCopied] = useState(false);
  const [svgOutput, setSvgOutput] = useState('');
  const printAreaRef = useRef<HTMLDivElement>(null);

  // Generate SVG on input change
  useEffect(() => {
    const svg = generateBarcodeSVG(sku.trim() || 'ZEN-00000', {
      height: 65,
      includeText: true,
      quietZone: 8,
      barColor: '#0f172a',
      bgColor: '#ffffff',
    });
    setSvgOutput(svg);
  }, [sku]);

  const generateRandomSku = () => {
    const prefix = 'ZEN';
    const rand = Math.floor(100000 + Math.random() * 900000);
    setSku(`${prefix}-${rand}`);
  };

  const copySvg = () => {
    if (!svgOutput) return;
    navigator.clipboard.writeText(svgOutput);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const downloadPng = () => {
    if (!svgOutput) return;
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    const img = new Image();
    const svgBlob = new Blob([svgOutput], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(svgBlob);

    img.onload = () => {
      canvas.width = img.width * 2;
      canvas.height = img.height * 2;
      if (ctx) {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.scale(2, 2);
        ctx.drawImage(img, 0, 0);
        const pngUrl = canvas.toDataURL('image/png');
        const a = document.createElement('a');
        a.href = pngUrl;
        a.download = `barcode-${sku || 'product'}.png`;
        a.click();
      }
      URL.revokeObjectURL(url);
    };
    img.src = url;
  };

  const handlePrint = () => {
    window.print();
  };

  return (
    <div className="min-h-screen bg-[#F9F8F6] text-slate-800 font-sans pb-24">
      {/* Print-Only CSS Styles */}
      <style jsx global>{`
        @media print {
          body * {
            visibility: hidden;
          }
          #print-section,
          #print-section * {
            visibility: visible;
          }
          #print-section {
            position: absolute;
            left: 0;
            top: 0;
            width: 100%;
            background: white;
            padding: 10mm;
          }
          .no-print {
            display: none !important;
          }
        }
      `}</style>

      {/* Navigation Bar */}
      <header className="border-b border-slate-200/80 bg-white/80 backdrop-blur-md sticky top-0 z-30 no-print">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between">
          <Link href="/" className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-lg bg-orange-600 flex items-center justify-center text-white font-bold text-lg shadow-sm">
              Z
            </div>
            <span className="font-bold text-xl tracking-tight text-slate-900">
              Zeneva <span className="text-orange-600 text-sm font-medium">Tools</span>
            </span>
          </Link>

          <div className="flex items-center gap-4">
            <Link
              href="/tools/nigeria-vat-calculator"
              className="text-xs sm:text-sm font-medium text-slate-600 hover:text-slate-900 transition-colors"
            >
              7.5% VAT Tool
            </Link>
            <Link
              href="/signup"
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-orange-600 hover:bg-orange-500 text-white text-xs sm:text-sm font-semibold transition-all shadow-sm"
            >
              Launch POS
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="max-w-6xl mx-auto px-4 sm:px-6 pt-10 sm:pt-14">
        {/* Header Breadcrumbs & Title */}
        <div className="text-center max-w-3xl mx-auto mb-10 no-print">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-orange-100/80 text-orange-700 text-xs font-semibold mb-4 border border-orange-200">
            <Barcode className="w-3.5 h-3.5 text-orange-600" />
            <span>Free Retail Utility Magnet</span>
            <span className="w-1 h-1 rounded-full bg-orange-400" />
            <span>Code 128 & Sticker Sheets</span>
          </div>

          <h1 className="text-3xl sm:text-4xl lg:text-5xl font-extrabold text-slate-900 tracking-tight leading-tight mb-4">
            Free Retail Barcode & Label Sheet Generator
          </h1>
          <p className="text-base sm:text-lg text-slate-600 leading-relaxed">
            Create scannable retail barcodes, product price tags, and multi-label printable sheets. 
            Compatible with <strong>Zebra, Honeywell, USB scanners, thermal rolls (58mm/80mm),</strong> and <strong>A4 sticker sheets</strong>.
          </p>
        </div>

        {/* Studio Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start mb-16 no-print">
          {/* Left Column: Configuration Controls */}
          <div className="lg:col-span-5 bg-white rounded-2xl p-6 sm:p-7 border border-slate-200 shadow-sm space-y-6">
            <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2">
              <Tag className="w-5 h-5 text-orange-600" />
              Product & Tag Details
            </h2>

            <div className="space-y-4">
              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-slate-600 mb-1.5">
                  Store / Brand Name
                </label>
                <div className="relative">
                  <Store className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
                  <input
                    type="text"
                    value={storeName}
                    onChange={(e) => setStoreName(e.target.value)}
                    placeholder="e.g. Metro Mart"
                    className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-slate-300 focus:outline-none focus:ring-2 focus:ring-orange-500 font-medium"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-slate-600 mb-1.5">
                  Product Name / Title
                </label>
                <input
                  type="text"
                  value={productName}
                  onChange={(e) => setProductName(e.target.value)}
                  placeholder="e.g. Indomie Super Pack 120g"
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 focus:outline-none focus:ring-2 focus:ring-orange-500 font-medium"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-slate-600 mb-1.5">
                    Currency
                  </label>
                  <select
                    value={currency}
                    onChange={(e) => setCurrency(e.target.value)}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 focus:outline-none focus:ring-2 focus:ring-orange-500 font-medium bg-white"
                  >
                    <option value="₦">₦ (Naira)</option>
                    <option value="$">$ (USD)</option>
                    <option value="£">£ (GBP)</option>
                    <option value="€">€ (Euro)</option>
                    <option value="GH₵">GH₵ (Cedi)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-slate-600 mb-1.5">
                    Selling Price
                  </label>
                  <input
                    type="text"
                    value={price}
                    onChange={(e) => setPrice(e.target.value)}
                    placeholder="1,250"
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 focus:outline-none focus:ring-2 focus:ring-orange-500 font-bold text-slate-900"
                  />
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="block text-xs font-bold uppercase tracking-wider text-slate-600">
                    SKU / Barcode Code
                  </label>
                  <button
                    type="button"
                    onClick={generateRandomSku}
                    className="inline-flex items-center gap-1 text-xs text-orange-600 hover:text-orange-700 font-semibold"
                  >
                    <RefreshCw className="w-3 h-3" />
                    Auto-Generate
                  </button>
                </div>
                <input
                  type="text"
                  value={sku}
                  onChange={(e) => setSku(e.target.value.toUpperCase())}
                  placeholder="ZEN-89021"
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 focus:outline-none focus:ring-2 focus:ring-orange-500 font-mono font-bold tracking-wider uppercase text-slate-900"
                />
                <p className="text-xs text-slate-500 mt-1">
                  Standard Code-128 format. Letters, numbers, and dashes are supported.
                </p>
              </div>

              <div className="pt-2 border-t border-slate-100">
                <label className="block text-xs font-bold uppercase tracking-wider text-slate-600 mb-2">
                  Label Sheet Format
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setSheetFormat('24-a4');
                      setQuantity(24);
                    }}
                    className={`p-2.5 rounded-lg border text-xs font-semibold text-left transition-all ${
                      sheetFormat === '24-a4'
                        ? 'border-orange-500 bg-orange-50/50 text-orange-800'
                        : 'border-slate-200 text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <div className="font-bold">A4 (24 Labels)</div>
                    <div className="text-[11px] text-slate-500">3 × 8 grid standard</div>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setSheetFormat('30-a4');
                      setQuantity(30);
                    }}
                    className={`p-2.5 rounded-lg border text-xs font-semibold text-left transition-all ${
                      sheetFormat === '30-a4'
                        ? 'border-orange-500 bg-orange-50/50 text-orange-800'
                        : 'border-slate-200 text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <div className="font-bold">A4 (30 Labels)</div>
                    <div className="text-[11px] text-slate-500">3 × 10 compact grid</div>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setSheetFormat('thermal-58');
                      setQuantity(10);
                    }}
                    className={`p-2.5 rounded-lg border text-xs font-semibold text-left transition-all ${
                      sheetFormat === 'thermal-58'
                        ? 'border-orange-500 bg-orange-50/50 text-orange-800'
                        : 'border-slate-200 text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <div className="font-bold">58mm Thermal</div>
                    <div className="text-[11px] text-slate-500">Single tag roll</div>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setSheetFormat('thermal-80');
                      setQuantity(10);
                    }}
                    className={`p-2.5 rounded-lg border text-xs font-semibold text-left transition-all ${
                      sheetFormat === 'thermal-80'
                        ? 'border-orange-500 bg-orange-50/50 text-orange-800'
                        : 'border-slate-200 text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <div className="font-bold">80mm Thermal</div>
                    <div className="text-[11px] text-slate-500">Wide shelf tag</div>
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* Right Column: Live Label Preview & Actions */}
          <div className="lg:col-span-7 space-y-6">
            {/* Live Tag Card */}
            <div className="bg-white rounded-2xl p-6 sm:p-8 border border-slate-200 shadow-sm">
              <div className="flex items-center justify-between mb-4">
                <span className="text-xs font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                  <Layers className="w-4 h-4 text-orange-600" />
                  Live Label Tag Preview
                </span>
                <span className="text-xs px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 font-semibold border border-emerald-200">
                  Crisp Vector Quality
                </span>
              </div>

              {/* Individual Tag Visual */}
              <div className="max-w-md mx-auto p-5 rounded-xl border-2 border-dashed border-slate-300 bg-white shadow-md text-center">
                {storeName && (
                  <p className="text-xs font-semibold tracking-wider uppercase text-slate-600 mb-1">
                    {storeName}
                  </p>
                )}
                <h3 className="text-base font-extrabold text-slate-900 leading-snug line-clamp-2">
                  {productName || 'Product Title'}
                </h3>

                {price && (
                  <p className="text-lg font-black text-orange-600 mt-1 mb-2 font-mono">
                    {currency} {price}
                  </p>
                )}

                {/* SVG Render Container */}
                <div
                  className="my-3 flex justify-center overflow-hidden"
                  dangerouslySetInnerHTML={{ __html: svgOutput }}
                />

                <p className="text-[11px] font-mono text-slate-500 tracking-wider">
                  SKU: {sku || 'ZEN-00000'}
                </p>
              </div>

              {/* Action Buttons */}
              <div className="mt-8 grid grid-cols-1 sm:grid-cols-3 gap-3">
                <button
                  type="button"
                  onClick={handlePrint}
                  className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-orange-600 hover:bg-orange-500 text-white font-bold text-sm transition-all shadow-md hover:shadow-lg"
                >
                  <Printer className="w-4 h-4" />
                  Print Label Sheet
                </button>

                <button
                  type="button"
                  onClick={downloadPng}
                  className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-bold text-sm transition-all shadow-sm"
                >
                  <Download className="w-4 h-4" />
                  Download PNG
                </button>

                <button
                  type="button"
                  onClick={copySvg}
                  className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold text-sm transition-all"
                >
                  {copied ? <Check className="w-4 h-4 text-emerald-600" /> : <Copy className="w-4 h-4" />}
                  {copied ? 'Copied SVG!' : 'Copy Vector SVG'}
                </button>
              </div>
            </div>

            {/* Seamless Hardware Banner */}
            <div className="p-6 rounded-2xl bg-gradient-to-br from-orange-50 to-orange-100/60 border border-orange-200/80 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
              <div>
                <h4 className="text-sm font-bold text-orange-950 flex items-center gap-1.5">
                  <Sparkles className="w-4 h-4 text-orange-600" />
                  Need Lightning-Fast POS Barcode Scanning?
                </h4>
                <p className="text-xs text-orange-900/80 mt-1 max-w-lg leading-relaxed">
                  Zeneva connects directly to USB laser scanners, Bluetooth scanners, and phone cameras. Scan barcodes in 0.1 seconds with <strong>zero cloud lag</strong>.
                </p>
              </div>
              <Link
                href="/signup"
                className="shrink-0 px-4 py-2 rounded-lg bg-orange-600 hover:bg-orange-500 text-white text-xs font-bold tracking-tight shadow-sm transition-all"
              >
                Get Free Zeneva POS
              </Link>
            </div>
          </div>
        </div>

        {/* Printable Sheet View (Visible on Print or Below) */}
        <div id="print-section" ref={printAreaRef} className="no-print">
          <div className="bg-white rounded-2xl p-6 sm:p-8 border border-slate-200 mb-16 shadow-sm">
            <div className="flex items-center justify-between mb-6 pb-4 border-b border-slate-100">
              <div>
                <h3 className="text-lg font-bold text-slate-900 flex items-center gap-2">
                  <Printer className="w-5 h-5 text-orange-600" />
                  Printable Sheet Preview ({quantity} Labels)
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Click &ldquo;Print Label Sheet&rdquo; to send this grid directly to your standard A4 sticker paper or thermal printer.
                </p>
              </div>

              <div className="flex items-center gap-2">
                <span className="text-xs text-slate-500 font-medium">Quantity:</span>
                <input
                  type="number"
                  min="1"
                  max="120"
                  value={quantity}
                  onChange={(e) => setQuantity(Math.max(1, parseInt(e.target.value) || 1))}
                  className="w-16 px-2 py-1 text-xs rounded border border-slate-300 font-bold text-center"
                />
              </div>
            </div>

            {/* Grid of barcode stickers */}
            <div
              className={`grid gap-3 ${
                sheetFormat === 'thermal-58' || sheetFormat === 'thermal-80'
                  ? 'grid-cols-1 sm:grid-cols-2 max-w-md mx-auto'
                  : 'grid-cols-2 sm:grid-cols-3'
              }`}
            >
              {Array.from({ length: quantity }).map((_, index) => (
                <div
                  key={index}
                  className="p-3 border border-slate-200 rounded-lg bg-white text-center flex flex-col justify-between items-center"
                >
                  <p className="text-[10px] font-bold uppercase tracking-wider text-slate-600 truncate w-full">
                    {storeName}
                  </p>
                  <p className="text-xs font-extrabold text-slate-900 truncate w-full">
                    {productName}
                  </p>
                  <div
                    className="my-1.5 flex justify-center scale-90 origin-center"
                    dangerouslySetInnerHTML={{ __html: svgOutput }}
                  />
                  <div className="w-full flex justify-between items-center px-2 text-[10px] font-bold text-slate-700">
                    <span>{sku}</span>
                    <span className="text-orange-600 font-mono">
                      {currency} {price}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Informational & SEO Content Section */}
        <section className="bg-white rounded-3xl p-8 sm:p-12 border border-slate-200/90 shadow-sm space-y-10 no-print">
          <div>
            <h2 className="text-2xl font-extrabold text-slate-900 tracking-tight mb-4">
              How Retailers Use Barcodes to Stop Stock Losses & Speed Up Cashiers
            </h2>
            <p className="text-slate-600 leading-relaxed text-sm sm:text-base">
              Manual price entry is the #1 cause of cashier errors, queue bottlenecks, and internal inventory shrinkage in Nigerian retail stores. 
              By labeling items with Code-128 or EAN-13 barcodes, cashiers scan products in milliseconds. 
              Price and stock deductions happen automatically, eliminating cashier tampering or missed items.
            </p>
          </div>

          {/* 3 Pillars of Barcode Success */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            <div className="p-6 rounded-2xl bg-slate-50 border border-slate-100">
              <div className="w-10 h-10 rounded-xl bg-orange-100 text-orange-600 flex items-center justify-center font-bold mb-4">
                1
              </div>
              <h3 className="font-bold text-slate-900 text-base mb-2">
                0.1-Second Checkout
              </h3>
              <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                Customers hate long supermarket queues. Barcode scanning speeds up transactions by 400%, allowing single cashiers to process 80+ shoppers per hour during rush hours.
              </p>
            </div>

            <div className="p-6 rounded-2xl bg-slate-50 border border-slate-100">
              <div className="w-10 h-10 rounded-xl bg-orange-100 text-orange-600 flex items-center justify-center font-bold mb-4">
                2
              </div>
              <h3 className="font-bold text-slate-900 text-base mb-2">
                Loss Prevention & Fraud Control
              </h3>
              <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                Stops dishonest cashiers from typing lower prices for friends or pocketing cash from unrecorded items. Every scanned barcode is locked to your master price list.
              </p>
            </div>

            <div className="p-6 rounded-2xl bg-slate-50 border border-slate-100">
              <div className="w-10 h-10 rounded-xl bg-orange-100 text-orange-600 flex items-center justify-center font-bold mb-4">
                3
              </div>
              <h3 className="font-bold text-slate-900 text-base mb-2">
                100% Offline Accuracy
              </h3>
              <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                Combined with Zeneva&apos;s local-first SQLite architecture, your barcode scanners work seamlessly even when internet, fiber cables, or mobile networks go down.
              </p>
            </div>
          </div>

          {/* Frequently Asked Questions */}
          <div className="pt-6 border-t border-slate-100">
            <h3 className="text-xl font-bold text-slate-900 mb-6 flex items-center gap-2">
              <HelpCircle className="w-5 h-5 text-orange-600" />
              Frequently Asked Questions (FAQ)
            </h3>

            <div className="space-y-4">
              <div className="p-4 rounded-xl bg-slate-50 border border-slate-200">
                <h4 className="font-bold text-sm text-slate-900 mb-1">
                  What is the difference between Code 128 and EAN-13 barcodes?
                </h4>
                <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                  <strong>EAN-13</strong> is a 13-digit numeric code primarily used by major FMCG manufacturers who purchase official GS1 barcodes to sell across international supermarkets. 
                  <strong>Code 128</strong> is the gold standard for independent retail, internal store inventory, boutique clothing tags, and pharmacy batch labeling because it encodes letters, numbers, and dashes freely without paying GS1 registration fees.
                </p>
              </div>

              <div className="p-4 rounded-xl bg-slate-50 border border-slate-200">
                <h4 className="font-bold text-sm text-slate-900 mb-1">
                  Do I need a special printer to print these barcodes?
                </h4>
                <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                  No. You can print our A4 sheet layouts using any standard HP, Canon, or Epson office laser/inkjet printer onto die-cut sticker paper. 
                  Alternatively, you can select the 58mm or 80mm thermal preset to print continuous labels directly on Xprinter, Rongta, or Zebra thermal label printers.
                </p>
              </div>

              <div className="p-4 rounded-xl bg-slate-50 border border-slate-200">
                <h4 className="font-bold text-sm text-slate-900 mb-1">
                  How does Zeneva POS integrate with barcode scanners?
                </h4>
                <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                  Zeneva has zero-configuration plug-and-play support for all USB and wireless Bluetooth barcode scanners. 
                  Just plug the scanner into your PC or laptop running Zeneva Desktop, and every scan instantly pulls up the product, verifies stock levels, and adds it to the cart in 0.1 seconds.
                </p>
              </div>
            </div>
          </div>

          {/* Related Inventory & Setup Guides */}
          <div className="pt-6 border-t border-slate-100">
            <p className="text-xs font-bold uppercase tracking-wider text-orange-600 mb-3">
              Related Inventory, Stocktake &amp; Hardware Guides
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <Link
                href="/blog/retail-stocktake-checklist"
                className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 hover:border-orange-300 text-xs font-bold text-slate-900 transition-colors"
              >
                Retail Stocktake &amp; Cycle-Count Checklist →
              </Link>
              <Link
                href="/blog/excel-to-pos-migration-guide"
                className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 hover:border-orange-300 text-xs font-bold text-slate-900 transition-colors"
              >
                Excel to POS Inventory Migration Guide →
              </Link>
              <Link
                href="/blog/imei-serial-number-inventory-pos-nigeria"
                className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 hover:border-orange-300 text-xs font-bold text-slate-900 transition-colors"
              >
                IMEI &amp; Serial Number Tracking for Gadget Shops →
              </Link>
              <a
                href="/templates/zeneva-retail-stocktake-import-template.csv"
                download
                className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 hover:border-emerald-400 text-xs font-bold text-emerald-900 transition-colors"
              >
                Download Free Stocktake CSV Template ↓
              </a>
            </div>
          </div>

          {/* Bottom Conversion Banner */}
          <div className="p-8 rounded-2xl bg-slate-950 text-white flex flex-col sm:flex-row items-center justify-between gap-6">
            <div>
              <h3 className="text-xl font-extrabold tracking-tight">
                Ready to Run Your Store Like a High-Speed Supermarket?
              </h3>
              <p className="text-xs sm:text-sm text-slate-400 mt-1 max-w-xl">
                Start managing products, cashiers, offline sales, and thermal receipt printing with Zeneva POS. Start free on 1 till — no credit card required.
              </p>
            </div>
            <Link
              href="/signup"
              className="px-6 py-3 rounded-xl bg-orange-600 hover:bg-orange-500 text-white font-bold text-sm transition-all shadow-lg shrink-0"
            >
              Start Free Today
            </Link>
          </div>
        </section>
      </main>
    </div>
  );
}

