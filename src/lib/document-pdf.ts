'use client';

export type DocumentPdfMode = 'invoice' | 'receipt';

export interface ExportDocumentPdfOptions {
    element: HTMLElement;
    filename: string;
    mode: DocumentPdfMode;
    scroller?: HTMLElement | null;
}

export interface InvoicePagePlan {
    pageWidthMm: number;
    pageHeightMm: number;
    marginMm: number;
    contentWidthMm: number;
    contentHeightMm: number;
    pxPerMm: number;
    totalHeightMm: number;
    maxSliceHeightPx: number;
}

export interface ReceiptPageDimensions {
    orientation: 'portrait' | 'landscape';
    pageWidthMm: number;
    pageHeightMm: number;
    marginMm: number;
    contentWidthMm: number;
    contentHeightMm: number;
}

export const A4_WIDTH_MM = 210;
export const A4_HEIGHT_MM = 297;
export const INVOICE_MARGIN_MM = 10;
export const INVOICE_CAPTURE_WIDTH_PX = 672; // Tailwind max-w-2xl

export const RECEIPT_PAGE_WIDTH_MM = 80;
export const RECEIPT_MARGIN_MM = 3;
export const RECEIPT_CAPTURE_WIDTH_PX = 320;

/**
 * Computes A4 portrait scaling metrics for a captured invoice canvas.
 * Always targets standard A4 (210mm x 297mm) portrait so the PDF opens at
 * normal zoom, prints cleanly on A4 paper, and never clips horizontally when
 * short (1-2 item) invoices are wider than they are tall.
 */
export function computeInvoicePagePlan(
    canvasWidth: number,
    canvasHeight: number,
    marginMm: number = INVOICE_MARGIN_MM
): InvoicePagePlan {
    const safeWidth = Math.max(1, canvasWidth);
    const safeHeight = Math.max(1, canvasHeight);
    const contentWidthMm = A4_WIDTH_MM - marginMm * 2;
    const contentHeightMm = A4_HEIGHT_MM - marginMm * 2;
    const pxPerMm = safeWidth / contentWidthMm;
    const totalHeightMm = safeHeight / pxPerMm;
    const maxSliceHeightPx = Math.max(1, Math.floor(contentHeightMm * pxPerMm));

    return {
        pageWidthMm: A4_WIDTH_MM,
        pageHeightMm: A4_HEIGHT_MM,
        marginMm,
        contentWidthMm,
        contentHeightMm,
        pxPerMm,
        totalHeightMm,
        maxSliceHeightPx,
    };
}

/**
 * Computes physical page dimensions and matching orientation for an 80mm
 * thermal-style receipt PDF. Matching `orientation` to the actual width/height
 * ratio prevents jsPDF from swapping the page dimensions and cropping content.
 */
export function computeReceiptPageDimensions(
    canvasWidth: number,
    canvasHeight: number,
    marginMm: number = RECEIPT_MARGIN_MM
): ReceiptPageDimensions {
    const safeWidth = Math.max(1, canvasWidth);
    const safeHeight = Math.max(1, canvasHeight);
    const pageWidthMm = RECEIPT_PAGE_WIDTH_MM;
    const contentWidthMm = pageWidthMm - marginMm * 2;
    const contentHeightMm = (safeHeight / safeWidth) * contentWidthMm;
    const pageHeightMm = Math.max(contentHeightMm + marginMm * 2, 40);
    const orientation: 'portrait' | 'landscape' =
        pageWidthMm > pageHeightMm ? 'landscape' : 'portrait';

    return {
        orientation,
        pageWidthMm,
        pageHeightMm,
        marginMm,
        contentWidthMm,
        contentHeightMm,
    };
}

/**
 * Scans slightly upward from `targetY` in a rendered white-background canvas
 * to find a blank white horizontal band between table rows / sections so
 * multi-page invoices do not slice directly through a line of text.
 */
function findCleanBreakY(
    ctx: CanvasRenderingContext2D,
    canvasWidth: number,
    offsetY: number,
    maxSliceHeightPx: number
): number {
    const targetY = offsetY + maxSliceHeightPx;
    const searchBandPx = Math.min(Math.floor(maxSliceHeightPx * 0.18), 320);
    const minY = Math.max(offsetY + 1, targetY - searchBandPx);
    const bandHeight = targetY - minY;
    if (bandHeight <= 1) return targetY;

    try {
        const imgData = ctx.getImageData(0, minY, canvasWidth, bandHeight).data;
        const stepX = Math.max(1, Math.floor(canvasWidth / 250));
        let bestY = targetY;
        let bestNonWhiteCount = Number.POSITIVE_INFINITY;

        for (let row = bandHeight - 1; row >= 0; row--) {
            const rowOffset = row * canvasWidth * 4;
            let nonWhite = 0;

            for (let x = 0; x < canvasWidth; x += stepX) {
                const idx = rowOffset + x * 4;
                const r = imgData[idx];
                const g = imgData[idx + 1];
                const b = imgData[idx + 2];
                const a = imgData[idx + 3];
                if (a > 10 && (r < 248 || g < 248 || b < 248)) {
                    nonWhite++;
                    if (nonWhite >= bestNonWhiteCount) break;
                }
            }

            if (nonWhite === 0) {
                return minY + row;
            }
            if (nonWhite < bestNonWhiteCount) {
                bestNonWhiteCount = nonWhite;
                bestY = minY + row;
            }
        }

        return bestY;
    } catch {
        // Fallback if canvas pixel read is blocked for any reason.
        return targetY;
    }
}

function unclipAncestorScrollers(el: HTMLElement) {
    const view = el.ownerDocument.defaultView;
    let parent = el.parentElement;
    while (parent && parent !== el.ownerDocument.body) {
        const computed = view ? view.getComputedStyle(parent) : null;
        const hasClippingOverflow =
            computed !== null &&
            (computed.overflowY === 'auto' ||
                computed.overflowY === 'scroll' ||
                computed.overflowY === 'hidden' ||
                computed.overflowX === 'auto' ||
                computed.overflowX === 'scroll' ||
                computed.overflowX === 'hidden');
        const hasMaxHeight = computed !== null && computed.maxHeight !== 'none';

        if (
            parent.classList.contains('invoice-preview-scroll') ||
            hasClippingOverflow ||
            hasMaxHeight
        ) {
            parent.style.maxHeight = 'none';
            parent.style.height = 'auto';
            parent.style.overflow = 'visible';
            parent.style.overflowX = 'visible';
            parent.style.overflowY = 'visible';
            parent.scrollTop = 0;
            parent.scrollLeft = 0;
        }
        parent = parent.parentElement;
    }
}

/**
 * Renders an invoice or receipt DOM subtree to a crisp, uncropped PDF and
 * triggers a browser download.
 */
export async function exportDocumentToPdf({
    element,
    filename,
    mode,
    scroller,
}: ExportDocumentPdfOptions): Promise<void> {
    if (typeof document !== 'undefined' && document.fonts?.ready) {
        await document.fonts.ready;
    }

    // Tailwind Preflight sets `img { display: block }`, which breaks html2canvas's
    // internal FontMetrics baseline probe (it appends an <img> next to a <span> on
    // document.body and expects them on the same line, pushing every exported glyph down).
    const baselineFixStyle = document.createElement('style');
    baselineFixStyle.id = 'zeneva-doc-pdf-baseline-fix';
    baselineFixStyle.textContent = 'body > div > img { display: inline !important; }';
    document.head.appendChild(baselineFixStyle);

    // Also unclip any explicitly provided live scroller briefly if needed? No —
    // html2canvas measures bounds on the cloned iframe AFTER `onclone`, so unclipping
    // inside `onclone` captures the full document without causing layout flicker.
    // We still accept `scroller` so any scrolled element inside the live DOM can be
    // matched via data attribute if it isn't marked `.invoice-preview-scroll`.
    const prevScrollerAttr = scroller?.getAttribute('data-pdf-scroller') ?? null;
    if (scroller) {
        scroller.setAttribute('data-pdf-scroller', 'true');
    }

    try {
        const [{ default: html2canvas }, { jsPDF }] = await Promise.all([
            import('html2canvas'),
            import('jspdf'),
        ]);

        const targetWidthPx =
            mode === 'invoice' ? INVOICE_CAPTURE_WIDTH_PX : RECEIPT_CAPTURE_WIDTH_PX;
        const captureWindowWidth = Math.max(
            typeof window !== 'undefined' ? window.innerWidth : targetWidthPx + 160,
            mode === 'invoice' ? 960 : 480
        );

        const canvas = await html2canvas(element, {
            scale: 2,
            useCORS: true,
            logging: false,
            backgroundColor: '#ffffff',
            scrollX: 0,
            scrollY: 0,
            windowWidth: captureWindowWidth,
            ignoreElements: (node) =>
                Boolean((node as Element | null)?.classList?.contains?.('no-print')),
            onclone: (clonedDoc, clonedEl) => {
                const isHtmlEl = (node: unknown): node is HTMLElement =>
                    Boolean(node && typeof node === 'object' && 'style' in node);

                // Force light palette so dark-mode users still export crisp black-on-white documents.
                clonedDoc.documentElement.classList.remove('dark');
                clonedDoc.documentElement.style.colorScheme = 'light';
                if (clonedDoc.body) {
                    clonedDoc.body.style.backgroundColor = '#ffffff';
                }

                const clonedFix = clonedDoc.createElement('style');
                clonedFix.textContent = 'body > div > img { display: inline !important; }';
                clonedDoc.head?.appendChild(clonedFix);

                // Unclip all scroll ancestors in the clone so long multi-page invoices are never truncated.
                const markedScroller = clonedDoc.querySelector('[data-pdf-scroller="true"]');
                if (isHtmlEl(markedScroller)) {
                    markedScroller.style.maxHeight = 'none';
                    markedScroller.style.height = 'auto';
                    markedScroller.style.overflow = 'visible';
                    markedScroller.style.width = 'auto';
                    markedScroller.style.maxWidth = 'none';
                    markedScroller.scrollTop = 0;
                    markedScroller.scrollLeft = 0;
                }
                unclipAncestorScrollers(clonedEl);

                // Lock capture width to desktop layout so mobile/narrow windows produce full-width PDFs.
                clonedEl.style.width = `${targetWidthPx}px`;
                clonedEl.style.minWidth = `${targetWidthPx}px`;
                clonedEl.style.maxWidth = `${targetWidthPx}px`;
                clonedEl.style.border = 'none';
                clonedEl.style.borderRadius = '0';
                clonedEl.style.boxShadow = 'none';
                clonedEl.style.backgroundColor = '#ffffff';
                clonedEl.style.overflow = 'visible';

                if (mode === 'invoice') {
                    // Render the invoice as a clean borderless A4 sheet rather than a boxed web card.
                    const card = clonedEl.querySelector('.print-receipt, .print-invoice');
                    if (isHtmlEl(card)) {
                        card.style.width = '100%';
                        card.style.maxWidth = 'none';
                        card.style.border = 'none';
                        card.style.borderRadius = '0';
                        card.style.boxShadow = 'none';
                        card.style.backgroundColor = '#ffffff';
                        card.style.overflow = 'visible';
                    }
                }
            },
        });

        if (mode === 'invoice') {
            const plan = computeInvoicePagePlan(canvas.width, canvas.height);
            const pdf = new jsPDF({
                orientation: 'portrait',
                unit: 'mm',
                format: 'a4',
                compress: true,
            });

            if (plan.totalHeightMm <= plan.contentHeightMm) {
                const imgData = canvas.toDataURL('image/png');
                pdf.addImage(
                    imgData,
                    'PNG',
                    plan.marginMm,
                    plan.marginMm,
                    plan.contentWidthMm,
                    plan.totalHeightMm,
                    undefined,
                    'FAST'
                );
            } else {
                const srcCtx = canvas.getContext('2d', { willReadFrequently: true });
                let offsetY = 0;
                let pageIndex = 0;

                while (offsetY < canvas.height) {
                    const remainingPx = canvas.height - offsetY;
                    let sliceHeightPx = remainingPx;

                    if (remainingPx > plan.maxSliceHeightPx) {
                        const breakY = srcCtx
                            ? findCleanBreakY(srcCtx, canvas.width, offsetY, plan.maxSliceHeightPx)
                            : offsetY + plan.maxSliceHeightPx;
                        sliceHeightPx = Math.max(1, breakY - offsetY);
                    }

                    const sliceCanvas = document.createElement('canvas');
                    sliceCanvas.width = canvas.width;
                    sliceCanvas.height = sliceHeightPx;
                    const sliceCtx = sliceCanvas.getContext('2d');
                    if (!sliceCtx) {
                        throw new Error('Could not initialize PDF page slice canvas');
                    }

                    sliceCtx.fillStyle = '#ffffff';
                    sliceCtx.fillRect(0, 0, sliceCanvas.width, sliceCanvas.height);
                    sliceCtx.drawImage(
                        canvas,
                        0,
                        offsetY,
                        canvas.width,
                        sliceHeightPx,
                        0,
                        0,
                        canvas.width,
                        sliceHeightPx
                    );

                    if (pageIndex > 0) {
                        pdf.addPage('a4', 'portrait');
                    }

                    const sliceHeightMm = sliceHeightPx / plan.pxPerMm;
                    pdf.addImage(
                        sliceCanvas.toDataURL('image/png'),
                        'PNG',
                        plan.marginMm,
                        plan.marginMm,
                        plan.contentWidthMm,
                        sliceHeightMm,
                        undefined,
                        'FAST'
                    );

                    offsetY += sliceHeightPx;
                    pageIndex++;
                }
            }

            pdf.save(filename);
            return;
        }

        // Thermal-style receipt PDF (continuous 80mm roll width, orientation-matched).
        const dims = computeReceiptPageDimensions(canvas.width, canvas.height);
        const pdf = new jsPDF({
            orientation: dims.orientation,
            unit: 'mm',
            format: [dims.pageWidthMm, dims.pageHeightMm],
            compress: true,
        });
        pdf.addImage(
            canvas.toDataURL('image/png'),
            'PNG',
            dims.marginMm,
            dims.marginMm,
            dims.contentWidthMm,
            dims.contentHeightMm,
            undefined,
            'FAST'
        );
        pdf.save(filename);
    } finally {
        baselineFixStyle.remove();
        if (scroller) {
            if (prevScrollerAttr === null) {
                scroller.removeAttribute('data-pdf-scroller');
            } else {
                scroller.setAttribute('data-pdf-scroller', prevScrollerAttr);
            }
        }
    }
}
