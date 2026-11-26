import { NextResponse } from 'next/server';
import { z } from 'zod';

const corsHeaders: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  'Access-Control-Max-Age': '86400',
};

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function OPTIONS() {
  return NextResponse.json({}, { headers: corsHeaders });
}

function fail(status: number, error: string, extra: Record<string, any> = {}) {
  return NextResponse.json({ error, ...extra }, { status, headers: corsHeaders });
}

interface NormalizedBox {
  x: number;
  y: number;
  width: number;
  height: number;
  confidence: number;
  label?: string;
}

interface CountedItem {
  name: string;
  count: number;
  confidence?: number;
  matchedProductId?: string;
}

function stripDataUrlPrefix(img: string): { rawBase64: string; mimeType: string; dataUrl: string } {
  const trimmed = String(img || '').trim();
  const match = /^data:(image\/[a-zA-Z0-9.+-]+);base64,([\s\S]*)$/i.exec(trimmed);
  if (match) {
    const mime = match[1].toLowerCase();
    const b64 = match[2].replace(/\s+/g, '');
    return {
      mimeType: mime,
      rawBase64: b64,
      dataUrl: `data:${mime};base64,${b64}`,
    };
  }
  const clean = trimmed.replace(/\s+/g, '');
  return {
    mimeType: 'image/jpeg',
    rawBase64: clean,
    dataUrl: `data:image/jpeg;base64,${clean}`,
  };
}

function extractJsonFromText(raw: string): any {
  const trimmed = String(raw || '').trim();
  if (!trimmed) throw new Error('Empty model response');
  try {
    return JSON.parse(trimmed);
  } catch {
    // continue
  }
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  if (fenced && fenced[1]) {
    try {
      return JSON.parse(fenced[1].trim());
    } catch {
      // continue
    }
  }
  const start = trimmed.indexOf('{');
  const end = trimmed.lastIndexOf('}');
  if (start !== -1 && end > start) {
    return JSON.parse(trimmed.slice(start, end + 1));
  }
  throw new Error('Model did not return valid JSON.');
}

/**
 * Converts either [ymin, xmin, ymax, xmax] on 0..1000 scale (Gemini/Qwen standard)
 * OR { x, y, width, height } on 0..1 or 0..1000 scale into clean normalized 0..1 boxes.
 */
function normalizeVisionBoxes(rawBoxes: any[], fallbackConf = 90): NormalizedBox[] {
  if (!Array.isArray(rawBoxes)) return [];
  const out: NormalizedBox[] = [];

  for (const b of rawBoxes) {
    if (!b) continue;
    let x = 0;
    let y = 0;
    let w = 0;
    let h = 0;
    let label: string | undefined;
    let conf = fallbackConf;

    if (Array.isArray(b.box_2d) && b.box_2d.length === 4) {
      const [ymin, xmin, ymax, xmax] = b.box_2d.map((n: any) => Number(n) || 0);
      const scale = Math.max(ymin, xmin, ymax, xmax) > 1.5 ? 1000 : 1;
      y = ymin / scale;
      x = xmin / scale;
      h = (ymax - ymin) / scale;
      w = (xmax - xmin) / scale;
      label = typeof b.label === 'string' ? b.label : undefined;
      if (typeof b.confidence === 'number') {
        conf = b.confidence <= 1 ? Math.round(b.confidence * 100) : Math.round(b.confidence);
      }
    } else if (Array.isArray(b) && b.length === 4) {
      const [ymin, xmin, ymax, xmax] = b.map((n: any) => Number(n) || 0);
      const scale = Math.max(ymin, xmin, ymax, xmax) > 1.5 ? 1000 : 1;
      y = ymin / scale;
      x = xmin / scale;
      h = (ymax - ymin) / scale;
      w = (xmax - xmin) / scale;
    } else if (typeof b === 'object') {
      const rx = Number(b.x ?? b.xmin ?? 0);
      const ry = Number(b.y ?? b.ymin ?? 0);
      const rw = Number(b.width ?? (b.xmax != null ? Number(b.xmax) - rx : 0));
      const rh = Number(b.height ?? (b.ymax != null ? Number(b.ymax) - ry : 0));
      const maxVal = Math.max(rx, ry, rw, rh);
      const scale = maxVal > 1.5 ? 1000 : 1;
      x = rx / scale;
      y = ry / scale;
      w = rw / scale;
      h = rh / scale;
      label = typeof b.label === 'string' ? b.label : undefined;
      if (typeof b.confidence === 'number') {
        conf = b.confidence <= 1 ? Math.round(b.confidence * 100) : Math.round(b.confidence);
      }
    } else {
      continue;
    }

    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(w) || !Number.isFinite(h)) {
      continue;
    }

    const clampedX = Math.max(0, Math.min(0.96, x));
    const clampedY = Math.max(0, Math.min(0.96, y));
    const clampedW = Math.max(0.03, Math.min(1 - clampedX, w));
    const clampedH = Math.max(0.03, Math.min(1 - clampedY, h));

    if (clampedW > 0.94 && clampedH > 0.94) continue;

    out.push({
      x: Number(clampedX.toFixed(4)),
      y: Number(clampedY.toFixed(4)),
      width: Number(clampedW.toFixed(4)),
      height: Number(clampedH.toFixed(4)),
      confidence: Math.max(1, Math.min(100, conf)),
      ...(label ? { label } : {}),
    });
  }

  return out;
}

async function tryRoboflowDetect(rawBase64: string): Promise<NormalizedBox[]> {
  const roboflowKey = process.env.ROBOFLOW_API_KEY?.trim();
  if (!roboflowKey) return [];

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 4500);

  try {
    const rfRes = await fetch(
      `https://detect.roboflow.com/grocery-products-detection-9ympp-v0hpu/1?api_key=${encodeURIComponent(roboflowKey)}&confidence=15&overlap=45`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: rawBase64,
        signal: controller.signal,
      },
    );

    if (!rfRes.ok) return [];
    const rfData = await rfRes.json();
    const preds = Array.isArray(rfData.predictions) ? rfData.predictions : [];
    const imgW = Number(rfData.image?.width) || 1280;
    const imgH = Number(rfData.image?.height) || 720;

    return preds
      .filter((p: any) => {
        const conf = Number(p.confidence) || 0;
        const relW = Number(p.width) / imgW;
        const relH = Number(p.height) / imgH;
        return conf >= 0.15 && !(relW > 0.92 && relH > 0.92);
      })
      .map((p: any) => {
        const left = Math.max(0, (Number(p.x) - Number(p.width) / 2) / imgW);
        const top = Math.max(0, (Number(p.y) - Number(p.height) / 2) / imgH);
        const w = Math.min(1 - left, Number(p.width) / imgW);
        const h = Math.min(1 - top, Number(p.height) / imgH);
        return {
          x: Number(left.toFixed(4)),
          y: Number(top.toFixed(4)),
          width: Number(w.toFixed(4)),
          height: Number(h.toFixed(4)),
          confidence: Math.round((Number(p.confidence) || 0.75) * 100),
          label: typeof p.class === 'string' ? p.class : undefined,
        };
      });
  } catch {
    return [];
  } finally {
    clearTimeout(timeout);
  }
}

async function tryOpenRouterVisionJson<T extends z.ZodTypeAny>(
  prompt: string,
  imageUrls: string[],
  schema: T,
): Promise<{ data: z.infer<T>; modelUsed: string } | null> {
  const apiKey = process.env.OPENROUTER_API_KEY?.trim();
  if (!apiKey) return null;

  const customModel = process.env.OPENROUTER_VISION_MODEL?.trim();
  const candidates: Array<{ modelId: string; isFree: boolean }> = [
    ...(customModel
      ? [{ modelId: customModel, isFree: customModel.endsWith(':free') || customModel === 'openrouter/free' }]
      : []),
    { modelId: 'google/gemini-2.5-flash-lite', isFree: false },
    { modelId: 'openai/gpt-4o-mini', isFree: false },
    { modelId: 'qwen/qwen3.8-27b:free', isFree: true },
    { modelId: 'google/gemma-4-31b-it:free', isFree: true },
    { modelId: 'openrouter/free', isFree: true },
  ];

  const contentParts: any[] = [{ type: 'text', text: prompt }];
  for (const url of imageUrls) {
    if (!url) continue;
    contentParts.push({ type: 'image_url', image_url: { url } });
  }

  let skipPaid = false;
  const seen = new Set<string>();

  for (const cand of candidates) {
    if (seen.has(cand.modelId)) continue;
    seen.add(cand.modelId);
    if (skipPaid && !cand.isFree) continue;

    try {
      const payload: Record<string, any> = {
        model: cand.modelId,
        temperature: 0.1,
        max_tokens: 2000,
        messages: [{ role: 'user', content: contentParts }],
      };
      if (!cand.isFree) {
        payload.response_format = { type: 'json_object' };
      }

      const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          'HTTP-Referer': 'https://zeneva.space',
          'X-Title': 'Zeneva POS',
        },
        body: JSON.stringify(payload),
      });

      if (!res.ok) {
        if (res.status === 402) skipPaid = true;
        continue;
      }

      const json = await res.json();
      const rawContent = json?.choices?.[0]?.message?.content;
      const textContent = Array.isArray(rawContent)
        ? rawContent.map((p: any) => p?.text ?? '').join('\n')
        : String(rawContent ?? '');
      if (!textContent.trim()) continue;

      const parsed = extractJsonFromText(textContent);
      return {
        data: schema.parse(parsed),
        modelUsed: String(json?.model || cand.modelId),
      };
    } catch (err) {
      console.warn(`[visual-count-product] OpenRouter ${cand.modelId} failed:`, err);
    }
  }

  return null;
}

async function tryGroqVisionJson<T extends z.ZodTypeAny>(
  prompt: string,
  dataUrl: string,
  schema: T,
): Promise<{ data: z.infer<T>; modelUsed: string } | null> {
  const apiKey = process.env.GROQ_API_KEY?.trim();
  if (!apiKey) return null;

  const models = [
    process.env.GROQ_VISION_MODEL?.trim(),
    'meta-llama/llama-4-scout-17b-16e-instruct',
    'meta-llama/llama-4-maverick-17b-128e-instruct',
  ].filter(Boolean) as string[];

  for (const modelId of models) {
    try {
      const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: modelId,
          temperature: 0.1,
          max_tokens: 1800,
          response_format: { type: 'json_object' },
          messages: [
            {
              role: 'user',
              content: [
                { type: 'text', text: prompt },
                { type: 'image_url', image_url: { url: dataUrl } },
              ],
            },
          ],
        }),
      });

      if (!res.ok) continue;
      const json = await res.json();
      const content = json?.choices?.[0]?.message?.content;
      if (!content) continue;
      const parsed = extractJsonFromText(String(content));
      return { data: schema.parse(parsed), modelUsed: `groq/${modelId}` };
    } catch (err) {
      console.warn(`[visual-count-product] Groq ${modelId} failed:`, err);
    }
  }

  return null;
}

async function tryDirectGeminiVisionJson<T extends z.ZodTypeAny>(
  prompt: string,
  rawBase64: string,
  mimeType: string,
  schema: T,
): Promise<{ data: z.infer<T>; modelUsed: string } | null> {
  const apiKey = (process.env.GEMINI_API_KEY || process.env.GOOGLE_GENERATIVE_AI_API_KEY || '').trim();
  if (!apiKey) return null;

  const models = [
    process.env.GEMINI_VISION_MODEL?.trim(),
    'gemini-2.5-flash-lite',
    'gemini-2.0-flash',
  ].filter(Boolean) as string[];

  for (const modelId of models) {
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelId)}:generateContent?key=${encodeURIComponent(apiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [
              {
                parts: [
                  { text: prompt },
                  { inline_data: { mime_type: mimeType, data: rawBase64 } },
                ],
              },
            ],
            generationConfig: {
              temperature: 0.1,
              responseMimeType: 'application/json',
            },
          }),
        },
      );

      if (!res.ok) continue;
      const json = await res.json();
      const text = json?.candidates?.[0]?.content?.parts
        ?.map((p: any) => p?.text ?? '')
        .join('\n');
      if (!text) continue;
      const parsed = extractJsonFromText(text);
      return { data: schema.parse(parsed), modelUsed: `gemini/${modelId}` };
    } catch (err) {
      console.warn(`[visual-count-product] Gemini ${modelId} failed:`, err);
    }
  }

  return null;
}

const BoxInputSchema = z.union([
  z.object({
    box_2d: z.array(z.number()).length(4),
    label: z.string().optional(),
    confidence: z.number().optional(),
  }),
  z.object({
    x: z.number(),
    y: z.number(),
    width: z.number(),
    height: z.number(),
    label: z.string().optional(),
    confidence: z.number().optional(),
  }),
  z.array(z.number()).length(4),
]);

const SingleProductCountSchema = z.object({
  count: z.number().int().nonnegative(),
  confidence: z.number().min(0).max(100).optional().default(88),
  explanation: z.string().optional().default('Counted visually.'),
  boxes: z.array(BoxInputSchema).optional().default([]),
});

const ShelfMultiCountSchema = z.object({
  totalCount: z.number().int().nonnegative().optional(),
  confidence: z.number().min(0).max(100).optional().default(88),
  explanation: z.string().optional().default('Shelf items counted visually.'),
  items: z
    .array(
      z.object({
        name: z.string(),
        count: z.number().int().nonnegative(),
        matchedProductId: z.string().optional(),
        confidence: z.number().optional(),
      }),
    )
    .default([]),
  boxes: z.array(BoxInputSchema).optional().default([]),
});

async function runVisionCascade<T extends z.ZodTypeAny>(
  prompt: string,
  imageUrls: string[],
  rawBase64: string,
  mimeType: string,
  schema: T,
): Promise<{ data: z.infer<T>; engineLabel: string } | null> {
  const orRes = await tryOpenRouterVisionJson(prompt, imageUrls, schema);
  if (orRes) {
    return { data: orRes.data, engineLabel: `Zen Vision (${orRes.modelUsed.split('/').pop()})` };
  }

  const groqRes = await tryGroqVisionJson(prompt, imageUrls[0], schema);
  if (groqRes) {
    return { data: groqRes.data, engineLabel: `Zen Vision (${groqRes.modelUsed.split('/').pop()})` };
  }

  const gemRes = await tryDirectGeminiVisionJson(prompt, rawBase64, mimeType, schema);
  if (gemRes) {
    return { data: gemRes.data, engineLabel: `Zen Vision (${gemRes.modelUsed.split('/').pop()})` };
  }

  return null;
}

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const {
      image,
      productName,
      productImage,
      mode = 'single',
      catalogProducts,
    } = body as {
      image?: string;
      productName?: string;
      productImage?: string | null;
      mode?: 'single' | 'shelf';
      catalogProducts?: Array<{ id: string; name: string }>;
    };

    if (!image) {
      return fail(400, 'Missing image payload');
    }

    const isShelfMode =
      mode === 'shelf' ||
      !productName ||
      String(productName).trim().toLowerCase() === 'all' ||
      String(productName).trim() === '';

    const cleanName = String(productName || 'All visible products').trim();
    const { rawBase64, mimeType, dataUrl } = stripDataUrlPrefix(image);

    // Run Roboflow spatial detector in parallel (strict 4.5s timeout, never blocks AI)
    const roboflowPromise = tryRoboflowDetect(rawBase64);

    // ── MODE A: Multi-Product Shelf / Counter Count ──────────────────────────
    if (isShelfMode) {
      const catalogHint =
        Array.isArray(catalogProducts) && catalogProducts.length > 0
          ? `\nKnown store catalog items (prefer matching to these exact names & IDs when visible):\n${catalogProducts
              .slice(0, 120)
              .map((p) => `- ${p.name} [id:${p.id}]`)
              .join('\n')}`
          : '';

      const shelfPrompt = `You are a precision retail inventory visual counter.
Carefully inspect the entire photo (front rows, back rows, stacks, bottles, cans, boxes, pouches, accessories, or any physical merchandise) and count EVERY visible sellable item.${catalogHint}

Rules:
1. Group identical units under the same product name and give the exact integer count of visible units.
2. For each visible individual unit (up to 40 units), provide its tight bounding box in "boxes" as { "box_2d": [ymin, xmin, ymax, xmax], "label": "product name" } on a 0 to 1000 normalized coordinate scale (0=top/left, 1000=bottom/right).
3. If the photo is blank or has no countable physical products, return items: [] and totalCount: 0.
4. Return ONLY valid JSON matching:
{
  "totalCount": number,
  "confidence": number,
  "explanation": "1 short sentence summarizing what you counted",
  "items": [{ "name": string, "count": number, "matchedProductId": string, "confidence": number }],
  "boxes": [{ "box_2d": [ymin, xmin, ymax, xmax], "label": string }]
}`;

      const [visionRes, rfBoxes] = await Promise.all([
        runVisionCascade(shelfPrompt, [dataUrl], rawBase64, mimeType, ShelfMultiCountSchema),
        roboflowPromise,
      ]);

      if (visionRes) {
        const aiData = visionRes.data;
        let engineLabel = visionRes.engineLabel;
        const items: CountedItem[] = (aiData.items || [])
          .filter((it) => it.count > 0 && it.name.trim())
          .map((it) => ({
            name: it.name.trim(),
            count: it.count,
            confidence: it.confidence ?? aiData.confidence ?? 88,
            ...(it.matchedProductId ? { matchedProductId: it.matchedProductId } : {}),
          }));
        const sumItems = items.reduce((s, it) => s + it.count, 0);
        const totalCount = sumItems > 0 ? sumItems : aiData.totalCount ?? 0;

        let boxes = normalizeVisionBoxes(aiData.boxes || [], aiData.confidence ?? 88);
        if (boxes.length === 0 && totalCount > 0 && rfBoxes.length > 0) {
          boxes = rfBoxes;
          engineLabel = `${engineLabel} + Roboflow`;
        }

        if (totalCount === 0 && rfBoxes.length > 0) {
          return NextResponse.json(
            {
              result: {
                count: rfBoxes.length,
                confidence: 78,
                explanation: `Detected ${rfBoxes.length} physical item${rfBoxes.length === 1 ? '' : 's'} on shelf via Roboflow spatial detector.`,
                boxes: rfBoxes,
                items: [{ name: 'Detected Shelf Item', count: rfBoxes.length, confidence: 78 }],
                engine: 'Roboflow Spatial Fallback',
              },
            },
            { headers: corsHeaders },
          );
        }

        return NextResponse.json(
          {
            result: {
              count: totalCount,
              confidence: aiData.confidence ?? (totalCount > 0 ? 90 : 85),
              explanation:
                aiData.explanation ||
                (totalCount > 0
                  ? `Counted ${totalCount} unit${totalCount === 1 ? '' : 's'} across ${items.length} item${items.length === 1 ? '' : 's'}.`
                  : 'No countable physical products detected in frame.'),
              items,
              boxes,
              engine: engineLabel,
            },
          },
          { headers: corsHeaders },
        );
      }

      if (rfBoxes.length > 0) {
        return NextResponse.json(
          {
            result: {
              count: rfBoxes.length,
              confidence: 80,
              explanation: `Roboflow detected ${rfBoxes.length} physical unit${rfBoxes.length === 1 ? '' : 's'} on shelf.`,
              items: [{ name: 'Detected Item', count: rfBoxes.length, confidence: 80 }],
              boxes: rfBoxes,
              engine: 'Roboflow Vision',
            },
          },
          { headers: corsHeaders },
        );
      }

      return NextResponse.json(
        {
          result: {
            count: 0,
            confidence: 50,
            explanation: 'Could not detect products clearly. Move closer with good lighting and try again.',
            items: [],
            boxes: [],
            engine: 'Zen Vision',
          },
        },
        { headers: corsHeaders },
      );
    }

    // ── MODE B: Specific Product Visual Counter ──────────────────────────────
    const imageUrls: string[] = [dataUrl];
    const hasRefImage =
      typeof productImage === 'string' &&
      (productImage.startsWith('http://') ||
        productImage.startsWith('https://') ||
        productImage.startsWith('data:image/'));
    if (hasRefImage) {
      imageUrls.push(productImage!);
    }

    const singlePrompt = `You are a precision retail visual inventory counter.
${hasRefImage ? 'Image 1 is the live shelf/counter photo to count. Image 2 is the reference photo of the target product.' : 'Inspect this live retail photo carefully.'}

Target product to count: "${cleanName}"

Instructions:
1. Count EVERY visible physical unit of "${cleanName}" in Image 1 (check front row, behind items, stacked units, and angled units).
2. Ignore unrelated products, empty background, hands, price tags, and shelves.
3. If the user is pointing the camera at a group of physical units matching the target category/name (even if labels are partially turned), count every visible unit carefully.
4. For EACH counted unit (up to 45 units), output its bounding box in "boxes" as { "box_2d": [ymin, xmin, ymax, xmax], "confidence": 0-100 } where coordinates are integers from 0 to 1000 (0=top/left, 1000=bottom/right).
5. Make sure "count" equals the true number of visible units you see.

Return ONLY valid JSON:
{
  "count": number,
  "confidence": number,
  "explanation": "1 concise sentence explaining what you counted and where",
  "boxes": [{ "box_2d": [ymin, xmin, ymax, xmax], "confidence": number }]
}`;

    const [visionRes, rfBoxes] = await Promise.all([
      runVisionCascade(singlePrompt, imageUrls, rawBase64, mimeType, SingleProductCountSchema),
      roboflowPromise,
    ]);

    if (visionRes) {
      const aiResult = visionRes.data;
      let engineLabel = visionRes.engineLabel;
      let boxes = normalizeVisionBoxes(aiResult.boxes || [], aiResult.confidence ?? 90);
      const aiCount = Math.max(0, Math.round(aiResult.count));

      if (boxes.length === 0 && aiCount > 0 && rfBoxes.length > 0) {
        const diff = Math.abs(rfBoxes.length - aiCount);
        if (diff <= Math.max(2, Math.ceil(aiCount * 0.35))) {
          boxes = rfBoxes;
          engineLabel = `${engineLabel} + Roboflow`;
        }
      }

      const finalCount = aiCount > 0 ? aiCount : boxes.length;

      return NextResponse.json(
        {
          result: {
            count: finalCount,
            confidence: aiResult.confidence ?? (finalCount > 0 ? 91 : 90),
            explanation:
              aiResult.explanation ||
              (finalCount === 0
                ? `No physical units of "${cleanName}" found in frame.`
                : `Counted ${finalCount} unit${finalCount === 1 ? '' : 's'} of "${cleanName}".`),
            boxes,
            engine: engineLabel,
          },
        },
        { headers: corsHeaders },
      );
    }

    if (rfBoxes.length > 0) {
      return NextResponse.json(
        {
          result: {
            count: rfBoxes.length,
            confidence: 82,
            explanation: `Roboflow spatial detector identified ${rfBoxes.length} unit${rfBoxes.length === 1 ? '' : 's'}. Tap the photo to adjust if needed.`,
            boxes: rfBoxes,
            engine: 'Roboflow Vision',
          },
        },
        { headers: corsHeaders },
      );
    }

    return NextResponse.json(
      {
        result: {
          count: 0,
          confidence: 50,
          explanation: `No physical units of "${cleanName}" detected. Ensure good lighting or tap on the photo to mark items manually.`,
          boxes: [],
          engine: 'Zen Vision',
        },
      },
      { headers: corsHeaders },
    );
  } catch (error: any) {
    console.error('Error in product visual count:', error);
    return fail(500, error.message || 'Failed to count product visually');
  }
}
