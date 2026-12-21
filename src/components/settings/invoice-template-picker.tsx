'use client';

import * as React from 'react';
import { Check, Eye, FileText, Printer } from 'lucide-react';
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { Label } from '@/components/ui/label';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import ReceiptDetails from '@/components/receipts/receipt-details';
import { INVOICE_TEMPLATES, resolveInvoiceTemplate } from '@/lib/invoice-templates';
import { CURRENCY_SYMBOLS } from '@/lib/constants';
import { cn } from '@/lib/utils';
import type { BusinessInstance, InvoiceTemplateId, Receipt } from '@/types';

interface InvoiceTemplatePickerProps {
  value: InvoiceTemplateId;
  onChange: (next: InvoiceTemplateId) => void;
  business: BusinessInstance | null;
  disabled?: boolean;
  compactThermalInvoices?: boolean;
  onCompactThermalChange?: (next: boolean) => void;
}

function TemplateMiniPreview({ id }: { id: InvoiceTemplateId }) {
  if (id === 'modern') {
    return (
      <div className="w-full h-full bg-white text-slate-800 rounded-md border border-slate-200 overflow-hidden shadow-2xs flex flex-col text-[5px]">
        <div className="h-1.5 w-full bg-[#F47125]" />
        <div className="p-2 flex-1 flex flex-col gap-1.5">
          <div className="rounded bg-orange-50 border border-orange-100 p-1.5 flex justify-between items-start">
            <div className="space-y-0.5">
              <div className="h-1.5 w-12 rounded-xs bg-slate-800" />
              <div className="h-1 w-9 rounded-xs bg-slate-300" />
            </div>
            <div className="space-y-0.5 text-right flex flex-col items-end">
              <div className="h-1 w-6 rounded-xs bg-[#F47125]" />
              <div className="h-1 w-8 rounded-xs bg-slate-400" />
            </div>
          </div>
          <div className="rounded border border-slate-100 overflow-hidden flex-1">
            <div className="h-2 bg-orange-50/90 border-b border-orange-100" />
            <div className="p-1 space-y-1">
              <div className="flex justify-between">
                <div className="h-1 w-12 bg-slate-300 rounded-xs" />
                <div className="h-1 w-5 bg-slate-400 rounded-xs" />
              </div>
              <div className="flex justify-between">
                <div className="h-1 w-10 bg-slate-200 rounded-xs" />
                <div className="h-1 w-5 bg-slate-300 rounded-xs" />
              </div>
            </div>
          </div>
          <div className="flex justify-end">
            <div className="w-12 rounded bg-orange-50 border border-orange-200 p-1 space-y-0.5">
              <div className="h-1 w-full bg-[#F47125]/80 rounded-xs" />
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (id === 'minimal') {
    return (
      <div className="w-full h-full bg-white text-slate-800 rounded-md border border-slate-200 overflow-hidden shadow-2xs p-2.5 flex flex-col gap-2">
        <div className="flex justify-between items-start pb-1.5 border-b border-slate-200">
          <div className="space-y-1">
            <div className="h-1.5 w-11 rounded-xs bg-slate-700" />
            <div className="h-0.5 w-8 rounded-xs bg-slate-300" />
          </div>
          <div className="space-y-1 flex flex-col items-end">
            <div className="h-0.5 w-6 rounded-xs bg-slate-400" />
            <div className="h-1 w-8 rounded-xs bg-slate-600" />
          </div>
        </div>
        <div className="space-y-1.5 flex-1">
          <div className="h-0.5 w-full bg-slate-300" />
          <div className="flex justify-between">
            <div className="h-1 w-14 bg-slate-300 rounded-xs" />
            <div className="h-1 w-5 bg-slate-400 rounded-xs" />
          </div>
          <div className="h-px w-full bg-slate-100" />
          <div className="flex justify-between">
            <div className="h-1 w-11 bg-slate-200 rounded-xs" />
            <div className="h-1 w-5 bg-slate-300 rounded-xs" />
          </div>
        </div>
        <div className="flex justify-end pt-1 border-t border-slate-200">
          <div className="h-1.5 w-10 bg-slate-700 rounded-xs" />
        </div>
      </div>
    );
  }

  if (id === 'executive') {
    return (
      <div className="w-full h-full bg-white text-slate-800 rounded-md border-2 border-slate-300 overflow-hidden shadow-2xs p-2 flex flex-col gap-1.5">
        <div className="border-b-2 border-double border-slate-800 pb-1 flex justify-between items-center">
          <div className="h-1.5 w-12 rounded-xs bg-slate-900" />
          <div className="h-1.5 w-8 rounded-xs bg-slate-600" />
        </div>
        <div className="grid grid-cols-2 border border-slate-300 h-4">
          <div className="p-0.5 border-r border-slate-300">
            <div className="h-1 w-8 bg-slate-300 rounded-xs" />
          </div>
          <div className="p-0.5 bg-slate-50">
            <div className="h-1 w-8 bg-slate-400 rounded-xs ml-auto" />
          </div>
        </div>
        <div className="border border-slate-300 flex-1 overflow-hidden">
          <div className="h-2 bg-slate-100 border-b border-slate-300" />
          <div className="p-1 space-y-1">
            <div className="h-1 w-full bg-slate-200 rounded-xs" />
            <div className="h-1 w-4/5 bg-slate-100 rounded-xs" />
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3 pt-0.5">
          <div className="border-b border-slate-400 h-1.5" />
          <div className="border-b border-slate-400 h-1.5" />
        </div>
      </div>
    );
  }

  if (id === 'bold') {
    return (
      <div className="w-full h-full bg-white text-slate-800 rounded-md border border-slate-200 overflow-hidden shadow-2xs flex flex-col">
        <div className="bg-slate-900 px-2 py-2 border-b-2 border-[#F47125] flex justify-between items-center">
          <div className="space-y-0.5">
            <div className="h-1.5 w-11 rounded-xs bg-white" />
            <div className="h-0.5 w-7 rounded-xs bg-slate-400" />
          </div>
          <div className="space-y-0.5 flex flex-col items-end">
            <div className="h-1 w-7 rounded-xs bg-[#F47125]" />
            <div className="h-0.5 w-6 rounded-xs bg-slate-300" />
          </div>
        </div>
        <div className="p-2 flex-1 flex flex-col gap-1.5">
          <div className="rounded border border-slate-200 overflow-hidden flex-1">
            <div className="h-2 bg-slate-800" />
            <div className="p-1 space-y-1">
              <div className="flex justify-between">
                <div className="h-1 w-12 bg-slate-300 rounded-xs" />
                <div className="h-1 w-5 bg-slate-500 rounded-xs" />
              </div>
              <div className="flex justify-between">
                <div className="h-1 w-9 bg-slate-200 rounded-xs" />
                <div className="h-1 w-5 bg-slate-400 rounded-xs" />
              </div>
            </div>
          </div>
          <div className="flex justify-end">
            <div className="h-2.5 w-12 rounded-xs bg-slate-900" />
          </div>
        </div>
      </div>
    );
  }

  // Classic (Default)
  return (
    <div className="w-full h-full bg-white text-slate-800 rounded-md border border-slate-200 overflow-hidden shadow-2xs p-2 flex flex-col gap-1.5">
      <div className="flex justify-between items-start pb-1.5 border-b border-slate-200">
        <div className="space-y-0.5">
          <div className="h-1.5 w-12 rounded-xs bg-[#F47125]" />
          <div className="h-1 w-9 rounded-xs bg-slate-300" />
        </div>
        <div className="space-y-0.5 flex flex-col items-end">
          <div className="h-1.5 w-7 rounded-xs bg-[#F47125]" />
          <div className="h-1 w-8 rounded-xs bg-slate-400" />
        </div>
      </div>
      <div className="flex justify-between py-0.5">
        <div className="h-1 w-10 bg-slate-300 rounded-xs" />
        <div className="h-1 w-8 bg-slate-300 rounded-xs" />
      </div>
      <div className="border-t border-slate-200 pt-1 space-y-1 flex-1">
        <div className="flex justify-between">
          <div className="h-1 w-12 bg-slate-300 rounded-xs" />
          <div className="h-1 w-5 bg-slate-400 rounded-xs" />
        </div>
        <div className="flex justify-between">
          <div className="h-1 w-10 bg-slate-200 rounded-xs" />
          <div className="h-1 w-5 bg-slate-300 rounded-xs" />
        </div>
      </div>
      <div className="flex justify-end border-t border-slate-200 pt-1">
        <div className="h-1.5 w-10 bg-slate-700 rounded-xs" />
      </div>
    </div>
  );
}

export function InvoiceTemplatePicker({
  value,
  onChange,
  business,
  disabled = false,
  compactThermalInvoices = false,
  onCompactThermalChange,
}: InvoiceTemplatePickerProps) {
  const activeId = resolveInvoiceTemplate(value);
  const [previewId, setPreviewId] = React.useState<InvoiceTemplateId | null>(null);
  const [previewThermal, setPreviewThermal] = React.useState(false);
  const currencySymbol = business?.settings?.currency
    ? CURRENCY_SYMBOLS[business.settings.currency] || '₦'
    : '₦';

  const sampleReceipt = React.useMemo<Receipt>(
    () => ({
      id: 'preview-invoice-001',
      businessId: business?.id || 'preview',
      receiptNumber: 'INV-2026-0148',
      items: [
        {
          productId: 'custom',
          name: 'Vitamin C 1000mg (Pack of 10)',
          quantity: 4,
          price: 4500,
        },
        {
          productId: 'custom',
          name: 'Paracetamol Extra 500mg Box',
          quantity: 10,
          price: 1200,
        },
        {
          productId: 'custom',
          name: 'Digital Blood Pressure Monitor',
          quantity: 1,
          price: 28500,
        },
      ],
      customer: {
        id: '',
        name: 'Grace Medical Clinic',
        email: 'accounts@gracemedical.example',
      },
      subtotal: 58500,
      tax: 0,
      discount: 1500,
      total: 57000,
      paymentMethod: 'Invoice',
      status: 'partially_paid',
      amountPaid: 30000,
      balanceDue: 27000,
      payments: [
        {
          id: 'pay-sample-1',
          amount: 30000,
          method: 'Bank Transfer',
          createdAt: new Date().toISOString(),
          recordedByName: 'Cashier',
          note: 'Initial deposit',
          via: 'invoices',
        },
      ],
      createdAt: new Date(),
    }),
    [business?.id],
  );

  const previewMeta = previewId
    ? INVOICE_TEMPLATES.find((t) => t.id === previewId) || null
    : null;

  return (
    <>
      <Card id="invoice-templates">
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle className="flex items-center gap-2">
                <FileText className="h-5 w-5 text-primary" />
                Invoice Template
              </CardTitle>
              <CardDescription className="mt-1">
                Choose the design used when viewing, printing, or exporting PDF invoices. Existing stores stay on <strong>Classic (Default)</strong> until you choose another template.
              </CardDescription>
            </div>
            <Badge variant="outline" className="border-primary/30 bg-primary/5 text-primary text-xs">
              Active: {INVOICE_TEMPLATES.find((t) => t.id === activeId)?.name || 'Classic'}
            </Badge>
          </div>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-3">
            {INVOICE_TEMPLATES.map((tpl) => {
              const isSelected = activeId === tpl.id;
              return (
                <Card
                  key={tpl.id}
                  className={cn(
                    'group overflow-hidden flex flex-col rounded-xl transition-all duration-200 h-full',
                    isSelected
                      ? 'border-2 !border-primary bg-card shadow-sm ring-1 ring-primary/20'
                      : 'border bg-card/70 hover:!border-primary/40 hover:shadow-sm',
                    disabled && 'opacity-60 pointer-events-none',
                  )}
                >
                  <button
                    type="button"
                    onClick={() => onChange(tpl.id)}
                    aria-pressed={isSelected}
                    className="relative aspect-[4/3] w-full p-2.5 bg-muted/40 dark:bg-muted/20 border-b cursor-pointer text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                  >
                    {isSelected && (
                      <span className="absolute top-2 end-2 z-10 inline-flex items-center gap-1 rounded-full bg-primary text-primary-foreground px-2 py-0.5 text-[10px] font-bold shadow-sm">
                        <Check className="h-3 w-3" />
                        Selected
                      </span>
                    )}
                    {tpl.badge && !isSelected && (
                      <span className="absolute top-2 end-2 z-10 rounded-full border border-border bg-background/90 px-2 py-0.5 text-[10px] font-semibold text-muted-foreground">
                        {tpl.badge}
                      </span>
                    )}
                    <div className="w-full h-full transition-transform duration-200 group-hover:scale-[1.02]">
                      <TemplateMiniPreview id={tpl.id} />
                    </div>
                  </button>

                  <div className="p-3 flex-1 flex flex-col gap-1">
                    <div className="flex items-center justify-between gap-1.5">
                      <span className="text-[13px] font-semibold leading-tight text-foreground">
                        {tpl.name}
                      </span>
                      {tpl.badge && isSelected && (
                        <span className="text-[10px] font-medium text-muted-foreground">
                          ({tpl.badge})
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-muted-foreground leading-snug line-clamp-2">
                      {tpl.tagline}
                    </p>
                  </div>

                  <CardFooter className="px-3 py-2 border-t bg-muted/20 flex items-center justify-between gap-2 mt-auto">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => setPreviewId(tpl.id)}
                      className="h-7 px-2 text-[11px] gap-1 text-muted-foreground hover:text-foreground"
                    >
                      <Eye className="h-3.5 w-3.5" />
                      Preview
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant={isSelected ? 'secondary' : 'outline'}
                      onClick={() => onChange(tpl.id)}
                      className={cn(
                        'h-7 px-2.5 text-[11px] font-semibold',
                        isSelected && 'bg-primary/10 text-primary hover:bg-primary/15 border-primary/20',
                      )}
                    >
                      {isSelected ? 'Active' : 'Use'}
                    </Button>
                  </CardFooter>
                </Card>
              );
            })}
          </div>

          {onCompactThermalChange && (
            <div className="mt-5 rounded-xl border bg-muted/20 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <Printer className="h-4 w-4 text-primary shrink-0" />
                  <Label htmlFor="compact-thermal-invoices-switch" className="text-sm font-semibold cursor-pointer">
                    Compact Thermal Invoice Printing (80mm)
                  </Label>
                  {compactThermalInvoices && (
                    <Badge variant="outline" className="text-[10px] border-primary/30 text-primary bg-primary/5">
                      Saves Paper
                    </Badge>
                  )}
                </div>
                <p className="text-xs text-muted-foreground leading-relaxed">
                  Print debtor/credit invoices in the same compact 80mm thermal roll width as cash receipts (while keeping Amount Paid, Balance Due, and Previous Balance B/F). You can still switch between A4 and Thermal on any individual invoice.
                </p>
              </div>
              <div className="flex items-center gap-2.5 shrink-0 self-end sm:self-center">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setPreviewThermal(true)}
                  className="h-8 px-2.5 text-xs gap-1 text-muted-foreground hover:text-foreground"
                >
                  <Eye className="h-3.5 w-3.5" />
                  Preview 80mm
                </Button>
                <Switch
                  id="compact-thermal-invoices-switch"
                  checked={compactThermalInvoices}
                  onCheckedChange={onCompactThermalChange}
                  disabled={disabled}
                />
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      <Dialog open={previewThermal} onOpenChange={setPreviewThermal}>
        <DialogContent className="max-w-md max-h-[90vh] flex flex-col p-0 overflow-hidden">
          <DialogHeader className="px-6 pt-5 pb-3 border-b bg-muted/20 shrink-0">
            <DialogTitle className="flex items-center gap-2 text-base">
              <Printer className="h-4 w-4 text-primary" />
              <span>Compact Thermal Invoice (80mm)</span>
            </DialogTitle>
            <DialogDescription className="text-xs">
              Matches the compact size of cash receipts while displaying payment balance and old debt (B/F).
            </DialogDescription>
          </DialogHeader>
          <div className="flex-1 overflow-y-auto p-4 bg-muted/30">
            <ReceiptDetails
              receipt={sampleReceipt}
              business={business}
              currencySymbol={currencySymbol}
              isInvoice={true}
              compactInvoice={true}
              previousBalance={148200}
            />
          </div>
          <DialogFooter className="px-6 py-3 border-t bg-background shrink-0 gap-2">
            <Button type="button" variant="outline" onClick={() => setPreviewThermal(false)}>
              Close
            </Button>
            {onCompactThermalChange && (
              <Button
                type="button"
                disabled={compactThermalInvoices || disabled}
                onClick={() => {
                  onCompactThermalChange(true);
                  setPreviewThermal(false);
                }}
              >
                {compactThermalInvoices ? 'Enabled by Default' : 'Enable Compact Thermal Invoices'}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!previewId} onOpenChange={(open) => !open && setPreviewId(null)}>
        <DialogContent className="max-w-3xl max-h-[90vh] flex flex-col p-0 overflow-hidden">
          <DialogHeader className="px-6 pt-5 pb-3 border-b bg-muted/20 shrink-0">
            <DialogTitle className="flex items-center gap-2">
              <FileText className="h-4 w-4 text-primary" />
              <span>{previewMeta?.name} Invoice Template</span>
              {previewMeta?.badge && (
                <Badge variant="outline" className="text-[10px]">
                  {previewMeta.badge}
                </Badge>
              )}
            </DialogTitle>
            <DialogDescription className="text-xs">
              {previewMeta?.description}
            </DialogDescription>
          </DialogHeader>

          <div className="flex-1 overflow-y-auto p-4 sm:p-6 bg-muted/30">
            {previewId && (
              <ReceiptDetails
                receipt={sampleReceipt}
                business={business}
                currencySymbol={currencySymbol}
                isInvoice={true}
                templateOverride={previewId}
              />
            )}
          </div>

          <DialogFooter className="px-6 py-3.5 border-t bg-background shrink-0 gap-2">
            <Button type="button" variant="outline" onClick={() => setPreviewId(null)}>
              Close
            </Button>
            {previewId && (
              <Button
                type="button"
                disabled={activeId === previewId}
                onClick={() => {
                  onChange(previewId);
                  setPreviewId(null);
                }}
              >
                {activeId === previewId ? 'Currently Active' : `Use ${previewMeta?.name} Template`}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
