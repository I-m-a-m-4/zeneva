'use client';

/**
 * Client-side document & image preparation for Smart Import.
 *
 * Phone cameras shoot 4–10 MB JPEGs/HEICs where 85% of the pixels are wasted
 * bandwidth and vision tokens. Resizing to max 1400px on the longest edge at
 * 0.82 JPEG quality keeps tiny invoice digits and handwriting crisp while
 * shrinking payloads to ~150–350 KB — 5x faster on mobile data and dramatically
 * lower vision token spend.
 *
 * PDFs pass through untouched (up to 8 MB) so OpenRouter's free `cloudflare-ai`
 * PDF parser or Gemini native PDF reader can read every page cleanly.
 */

export const MAX_DOCUMENT_BYTES = 8 * 1024 * 1024;
const MAX_IMAGE_EDGE_PX = 1400;
const JPEG_QUALITY = 0.82;

export type PreparedDocument = {
  base64: string;
  mimeType: string;
  filename: string;
  kind: 'image' | 'pdf';
  originalBytes: number;
  preparedBytes: number;
};

export function isPdfFile(file: File): boolean {
  return file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
}

export function isImageFile(file: File): boolean {
  return file.type.startsWith('image/') || /\.(png|jpe?g|webp|heic|heif|bmp)$/i.test(file.name);
}

/**
 * Prepare an image or PDF file for `/api/import` or `/api/ai/analyze-sheet`.
 * Images are downscaled on an offscreen canvas when larger than 1400px;
 * PDFs are validated against the 8 MB cap and read as base64.
 */
export async function prepareDocumentForAi(file: File): Promise<PreparedDocument> {
  if (isPdfFile(file)) {
    if (file.size > MAX_DOCUMENT_BYTES) {
      throw new Error(
        `That PDF is ${(file.size / 1024 / 1024).toFixed(1)} MB. Please upload a PDF under ${MAX_DOCUMENT_BYTES / 1024 / 1024} MB.`,
      );
    }
    const base64 = await readFileBase64(file);
    return {
      base64,
      mimeType: 'application/pdf',
      filename: file.name || 'document.pdf',
      kind: 'pdf',
      originalBytes: file.size,
      preparedBytes: file.size,
    };
  }

  // Image: attempt client-side canvas downscale & JPEG compression.
  if (typeof window !== 'undefined' && typeof document !== 'undefined') {
    try {
      const compressed = await compressImageInBrowser(file);
      if (compressed) return compressed;
    } catch {
      // Fall back to raw read if browser cannot decode format (e.g. HEIC on desktop).
    }
  }

  if (file.size > MAX_DOCUMENT_BYTES) {
    throw new Error(
      `That image is ${(file.size / 1024 / 1024).toFixed(1)} MB. Please use an image under ${MAX_DOCUMENT_BYTES / 1024 / 1024} MB.`,
    );
  }

  const base64 = await readFileBase64(file);
  return {
    base64,
    mimeType: file.type || 'image/jpeg',
    filename: file.name || 'photo.jpg',
    kind: 'image',
    originalBytes: file.size,
    preparedBytes: file.size,
  };
}

function readFileBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('That file could not be read.'));
    reader.onloadend = () => {
      const result = String(reader.result ?? '');
      resolve(result.includes(',') ? result.slice(result.indexOf(',') + 1) : result);
    };
    reader.readAsDataURL(file);
  });
}

async function compressImageInBrowser(file: File): Promise<PreparedDocument | null> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Image decode failed'));
      el.src = objectUrl;
    });

    const srcW = img.naturalWidth || img.width;
    const srcH = img.naturalHeight || img.height;
    if (!srcW || !srcH) return null;

    const longest = Math.max(srcW, srcH);
    const scale = longest > MAX_IMAGE_EDGE_PX ? MAX_IMAGE_EDGE_PX / longest : 1;
    const dstW = Math.max(1, Math.round(srcW * scale));
    const dstH = Math.max(1, Math.round(srcH * scale));

    // Skip re-encoding if already small and compact.
    if (scale === 1 && file.size <= 350 * 1024 && /image\/(jpeg|webp)/i.test(file.type)) {
      const base64 = await readFileBase64(file);
      return {
        base64,
        mimeType: file.type,
        filename: file.name || 'photo.jpg',
        kind: 'image',
        originalBytes: file.size,
        preparedBytes: file.size,
      };
    }

    const canvas = document.createElement('canvas');
    canvas.width = dstW;
    canvas.height = dstH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    // White background so transparent PNG invoices don't turn black in JPEG.
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, dstW, dstH);
    ctx.drawImage(img, 0, 0, dstW, dstH);

    const dataUrl = canvas.toDataURL('image/jpeg', JPEG_QUALITY);
    const base64 = dataUrl.includes(',') ? dataUrl.slice(dataUrl.indexOf(',') + 1) : dataUrl;
    const approxBytes = Math.floor((base64.length * 3) / 4);

    if (approxBytes > MAX_DOCUMENT_BYTES) {
      throw new Error('That image is still too large after compression. Try cropping to one page.');
    }

    return {
      base64,
      mimeType: 'image/jpeg',
      filename: file.name || 'photo.jpg',
      kind: 'image',
      originalBytes: file.size,
      preparedBytes: approxBytes,
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

