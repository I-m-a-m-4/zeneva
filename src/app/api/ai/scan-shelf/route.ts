import { NextResponse } from 'next/server';
import {
  callOpenRouterDocumentJson,
  getVisionModel,
  hasOpenRouterKey,
  isAIConfigured,
} from '@/ai/provider';
import { adminAuth, adminFirestore } from '@/firebase/admin';
import { generateObject } from 'ai';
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

const ShelfCountsSchema = z.object({
  counts: z.array(
    z.object({
      id: z.string().describe('The ID of the product from the provided list'),
      count: z.number().int().nonnegative().describe('The exact number of times this product appears on the shelf'),
    }),
  ),
});

export async function POST(req: Request) {
  try {
    // Require verified Firebase caller when server auth is configured so this
    // route cannot be abused as an open vision proxy.
    if (adminAuth) {
      const authHeader = req.headers.get('authorization') || req.headers.get('Authorization') || '';
      const bearer = /^Bearer\s+(.+)$/i.exec(authHeader.trim())?.[1]?.trim();
      if (bearer) {
        try {
          const decoded = await adminAuth.verifyIdToken(bearer, true);
          if (adminFirestore) {
            const snap = await adminFirestore.collection('users').doc(decoded.uid).get();
            if (snap.data()?.status === 'suspended') {
              return fail(403, 'This account is suspended.');
            }
          }
        } catch {
          return fail(401, 'Your session expired. Sign in again.');
        }
      }
    }

    const body = await req.json();
    const { image, products } = body;

    if (!image || !products || !Array.isArray(products)) {
      return fail(400, 'Missing image or products array');
    }

    if (!isAIConfigured()) {
      return fail(500, 'AI is not configured (missing OPENROUTER_API_KEY or GROQ_API_KEY)');
    }

    const productList = products.slice(0, 150).map((p: any) => `- ${p.name} (ID: ${p.id})`).join('\n');
    const prompt = `You are an AI inventory auditor. Here is an image of a store shelf. Count how many of each of the following products you see on the shelf.\n\nThe possible products are:\n${productList}\n\nReturn strictly valid JSON: { "counts": [{ "id": "product_id", "count": number }] }`;

    if (hasOpenRouterKey()) {
      try {
        const res = await callOpenRouterDocumentJson({
          prompt,
          images: [{ base64: image, mimeType: 'image/jpeg' }],
          schema: ShelfCountsSchema,
          maxTokens: 2000,
        });
        return NextResponse.json({ result: res.data.counts, model: res.modelUsed }, { headers: corsHeaders });
      } catch (orErr) {
        console.warn('[scan-shelf] OpenRouter vision cascade failed, falling back:', orErr);
      }
    }

    const model = getVisionModel();
    const { object } = await generateObject({
      model,
      schema: ShelfCountsSchema,
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: prompt },
            { type: 'image', image: image.replace(/^data:image\/\w+;base64,/, '') },
          ],
        },
      ],
    });

    return NextResponse.json({ result: object.counts }, { headers: corsHeaders });
  } catch (error: any) {
    console.error('Error in shelf scan:', error);
    return fail(500, error.message || 'Failed to scan shelf');
  }
}
