/**
 * Centralized AI Provider & Multi-Model Cascade Router for Zeneva
 *
 * Engineered to get maximum reliability, massive context, and lowest cost out
 * of the two easiest-to-provision keys (`OPENROUTER_API_KEY` + `GROQ_API_KEY`),
 * while preserving optional direct Google Gemini (`GEMINI_API_KEY`) support.
 *
 * ## Why Task-Based Routing Matters
 *
 * Every provider has a different bottleneck:
 * - **Groq (Free Tier)**: Blazing 300–500 tok/s and 1,000 RPD free, but capped
 *   at ~8,000 TPM on flagship models and lacks native PDF/strong vision.
 *   → Ideal for small-payload JSON tasks (<2,000 tokens): column mapping,
 *     bulk-ops, product matching, short text parsing, and Whisper audio.
 * - **OpenRouter**: Zero TPM cap, 128K–1M context windows, native Vision + PDF
 *   parsing (`file-parser` plugin), and automatic access to both ultra-cheap
 *   (`google/gemini-2.5-flash-lite` at $0.10/$0.40) and `:free` models
 *   (`qwen/qwen3.8-27b:free`, `google/gemma-4-31b-it:free`, `openrouter/free`).
 *   → Ideal for long-context Zen AI chat (with active tool pruning) and ALL
 *     vision/PDF document extraction (invoices, receipts, shelves, stock sheets).
 *
 * ## Environment Controls
 * - `AI_PROVIDER`: Optional override (`'openrouter' | 'groq' | 'gemini'`).
 *   When unset (or `'auto'`), chat & vision prefer OpenRouter when
 *   `OPENROUTER_API_KEY` is configured, while small JSON tasks prefer Groq.
 * - `OPENROUTER_FREE_FIRST=true`: Prioritizes zero-cost `:free` OpenRouter
 *   models before falling back to ultra-cheap paid models.
 * - `OPENROUTER_CHAT_MODEL` / `OPENROUTER_VISION_MODEL` / `GROQ_MODEL`:
 *   Optional per-workload model overrides.
 */

import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { createGroq } from '@ai-sdk/groq';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import { generateObject } from 'ai';
import type { z } from 'zod';

export type AIProvider = 'openrouter' | 'groq' | 'gemini';
export type AITask = 'chat' | 'fast-json' | 'vision';

export interface ModelCandidate {
  provider: AIProvider;
  modelId: string;
  model: any;
  isFree?: boolean;
}

const OPENROUTER_BASE_URL = 'https://openrouter.ai/api/v1';
const OPENROUTER_HEADERS = {
  'HTTP-Referer': 'https://zeneva.space',
  'X-Title': 'Zeneva POS',
};

export const AI_CONFIG = {
  openrouter: {
    name: 'OpenRouter',
    /** 1M context, native OpenAI tool calling, $0.10/1M in, $0.40/1M out. */
    defaultChatModel: 'openai/gpt-4.1-nano',
    /** Ordered low-cost paid chat fallbacks for OpenRouter server-side routing (max 3). */
    paidChatFallbacks: [
      'openai/gpt-4.1-nano',
      'openai/gpt-4o-mini',
      'google/gemini-2.5-flash-lite',
    ],
    /** 1M context, native PDF + vision, ~20x cheaper than gpt-4o. */
    defaultVisionModel: 'google/gemini-2.5-flash-lite',
    /** Zero-cost tool-capable & vision-capable fallbacks on OpenRouter. */
    freeChatModels: [
      'openrouter/free',
      'qwen/qwen3-next-80b-a3b-instruct:free',
      'google/gemma-4-31b-it:free',
    ],
    freeVisionModels: [
      'qwen/qwen3.8-27b:free',
      'google/gemma-4-31b-it:free',
      'nvidia/nemotron-3.5-super-vl:free',
      'openrouter/free',
    ],
    paidVisionFallbacks: [
      'google/gemini-2.5-flash-lite',
      'openai/gpt-4o-mini',
    ],
    pricingUrl: 'https://openrouter.ai/models',
  },
  groq: {
    name: 'Groq',
    defaultChatModel: 'openai/gpt-oss-120b',
    defaultFastModel: 'openai/gpt-oss-120b',
    defaultVisionModel: 'meta-llama/llama-4-scout-17b-16e-instruct',
    pricingUrl: 'https://groq.com/pricing',
  },
  gemini: {
    name: 'Google Gemini',
    defaultChatModel: 'gemini-2.5-flash-lite',
    defaultVisionModel: 'gemini-2.5-flash-lite',
    pricingUrl: 'https://ai.google.dev/gemini-api/docs/pricing',
  },
} as const;

export function hasOpenRouterKey(): boolean {
  return Boolean(process.env.OPENROUTER_API_KEY && process.env.OPENROUTER_API_KEY.trim() !== '');
}

export function hasGroqKey(): boolean {
  return Boolean(process.env.GROQ_API_KEY && process.env.GROQ_API_KEY.trim() !== '');
}

export function hasGeminiKey(): boolean {
  return Boolean(
    (process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim() !== '') ||
      (process.env.GOOGLE_GENERATIVE_AI_API_KEY && process.env.GOOGLE_GENERATIVE_AI_API_KEY.trim() !== ''),
  );
}

export function preferFreeOpenRouter(): boolean {
  return process.env.OPENROUTER_FREE_FIRST?.trim().toLowerCase() === 'true';
}

/**
 * Determine the primary AI provider for general chat / long-context workloads.
 *
 * Priority:
 * 1. Explicit `AI_PROVIDER` env override (`openrouter`, `groq`, or `gemini`) if its key exists
 * 2. OpenRouter when `OPENROUTER_API_KEY` is present (high context, zero TPM wall)
 * 3. Groq when `GROQ_API_KEY` is present
 * 4. Google Gemini when `GEMINI_API_KEY` is present
 * 5. Fallback default: `'openrouter'`
 */
export function getActiveAIProvider(): AIProvider {
  const envProvider = process.env.AI_PROVIDER?.trim().toLowerCase();

  if (envProvider === 'openrouter' && hasOpenRouterKey()) return 'openrouter';
  if (envProvider === 'gemini' && hasGeminiKey()) return 'gemini';
  if (envProvider === 'groq' && hasGroqKey()) {
    // Allow explicit AI_PROVIDER=groq when the operator intentionally pins Groq,
    // unless OPENROUTER_PRIMARY_CHAT=true overrides it for long-context chat.
    if (process.env.OPENROUTER_PRIMARY_CHAT === 'true' && hasOpenRouterKey()) {
      return 'openrouter';
    }
    return 'groq';
  }

  if (hasOpenRouterKey()) return 'openrouter';
  if (hasGroqKey()) return 'groq';
  if (hasGeminiKey()) return 'gemini';

  return 'openrouter';
}

/** Preserved Google Generative AI instance */
export const google = createGoogleGenerativeAI({
  apiKey: process.env.GEMINI_API_KEY || process.env.GOOGLE_GENERATIVE_AI_API_KEY || '',
});

/** Preserved Groq provider instance */
export const groq = createGroq({
  apiKey: process.env.GROQ_API_KEY || '',
});

/**
 * Create a fresh OpenRouter AI-SDK compatible provider instance with built-in
 * resilience:
 * - Injects OpenRouter's native server-side `models` fallback array (max 3).
 * - Automatically intercepts HTTP 402 (zero credit balance) or 429 on a paid
 *   model and retries seamlessly on OpenRouter's `:free` auto-router before
 *   the streaming caller sees a failure.
 */
export function createOpenRouterProvider(fallbackModels?: string[]) {
  const resilientFetch: typeof fetch = async (input, init) => {
    let bodyObj: Record<string, any> | null = null;
    if (typeof init?.body === 'string') {
      try {
        bodyObj = JSON.parse(init.body);
      } catch {
        bodyObj = null;
      }
    }

    const requestInit: RequestInit = { ...init };
    if (bodyObj) {
      // Cap default max_tokens to 2048 so OpenRouter does not pre-reserve a
      // model's full 65K output window against remaining key credit balance.
      if (bodyObj.max_tokens == null && bodyObj.max_completion_tokens == null) {
        bodyObj.max_tokens = 2048;
      }
      if (fallbackModels && fallbackModels.length > 1) {
        // OpenRouter supports up to 3 models in its automatic fallback array.
        bodyObj.models = Array.from(new Set([bodyObj.model, ...fallbackModels].filter(Boolean))).slice(0, 3);
      }
      requestInit.body = JSON.stringify(bodyObj);
    }

    const res = await fetch(input, requestInit);

    // Retry once on transient upstream failures (502/503) using a secondary
    // reliable paid model before falling back to free tier.
    if (
      (res.status === 502 || res.status === 503) &&
      bodyObj &&
      bodyObj.model &&
      bodyObj.model !== 'openai/gpt-4o-mini'
    ) {
      const retryBody = {
        ...bodyObj,
        model: 'openai/gpt-4o-mini',
        models: ['openai/gpt-4o-mini', 'google/gemini-2.5-flash-lite', 'openrouter/free'],
      };
      console.warn(
        `[ai/provider] OpenRouter ${bodyObj.model} returned ${res.status}; retrying on openai/gpt-4o-mini.`,
      );
      const retryRes = await fetch(input, { ...init, body: JSON.stringify(retryBody) });
      if (retryRes.ok || retryRes.status !== 402) return retryRes;
    }

    // If a paid model returns 402 (insufficient credits) or 429/404, retry once
    // on OpenRouter's zero-cost auto-router so chat/imports keep flowing.
    if (
      (res.status === 402 || res.status === 429 || res.status === 404) &&
      bodyObj &&
      bodyObj.model &&
      !String(bodyObj.model).endsWith(':free') &&
      bodyObj.model !== 'openrouter/free'
    ) {
      const freeBody = {
        ...bodyObj,
        model: 'openrouter/free',
        models: ['openrouter/free', 'qwen/qwen3-next-80b-a3b-instruct:free', 'google/gemma-4-31b-it:free'],
        max_tokens: Math.min(Number(bodyObj.max_tokens) || 2048, 2048),
      };
      console.warn(
        `[ai/provider] OpenRouter ${bodyObj.model} returned ${res.status}; auto-retrying on free tier.`,
      );
      return fetch(input, { ...init, body: JSON.stringify(freeBody) });
    }

    return res;
  };

  return createOpenAICompatible({
    name: 'openrouter',
    baseURL: OPENROUTER_BASE_URL,
    apiKey: process.env.OPENROUTER_API_KEY || '',
    headers: OPENROUTER_HEADERS,
    fetch: resilientFetch,
  });
}

function makeGroqModel(modelId?: string): any {
  const client = createGroq({ apiKey: process.env.GROQ_API_KEY || '' });
  return client(modelId || process.env.GROQ_MODEL || AI_CONFIG.groq.defaultChatModel) as any;
}

function makeOpenRouterModel(modelId: string, fallbackModels?: string[]): any {
  const client = createOpenRouterProvider(fallbackModels);
  return client.chatModel(modelId) as any;
}

function makeGeminiModel(modelId?: string): any {
  const client = createGoogleGenerativeAI({
    apiKey: process.env.GEMINI_API_KEY || process.env.GOOGLE_GENERATIVE_AI_API_KEY || '',
  });
  return client(modelId || process.env.GEMINI_MODEL || AI_CONFIG.gemini.defaultChatModel) as any;
}

/**
 * Ordered candidate list for long-context Zen AI chat (`streamText` + tools).
 *
 * Uses OpenRouter first whenever configured so Zen AI gets 128K–1M context
 * without Groq's 8K TPM wall, while keeping Groq as an automatic fallback.
 */
export function getChatModelCandidates(): ModelCandidate[] {
  const candidates: ModelCandidate[] = [];
  const envProvider = process.env.AI_PROVIDER?.trim().toLowerCase();
  const freeFirst = preferFreeOpenRouter();

  const addOpenRouter = () => {
    if (!hasOpenRouterKey()) return;
    const custom = process.env.OPENROUTER_CHAT_MODEL?.trim();
    const paidId = custom || AI_CONFIG.openrouter.defaultChatModel;

    const fallbackList = Array.from(
      new Set([paidId, ...AI_CONFIG.openrouter.paidChatFallbacks]),
    ).slice(0, 3);

    if (freeFirst) {
      for (const freeId of AI_CONFIG.openrouter.freeChatModels) {
        candidates.push({
          provider: 'openrouter',
          modelId: freeId,
          model: makeOpenRouterModel(freeId, AI_CONFIG.openrouter.freeChatModels as unknown as string[]),
          isFree: true,
        });
      }
      if (!paidId.endsWith(':free') && paidId !== 'openrouter/free') {
        candidates.push({
          provider: 'openrouter',
          modelId: paidId,
          model: makeOpenRouterModel(paidId, fallbackList),
          isFree: false,
        });
      }
    } else {
      candidates.push({
        provider: 'openrouter',
        modelId: paidId,
        model: makeOpenRouterModel(paidId, fallbackList),
        isFree: paidId.endsWith(':free') || paidId === 'openrouter/free',
      });
      for (const freeId of AI_CONFIG.openrouter.freeChatModels) {
        if (freeId === paidId) continue;
        candidates.push({
          provider: 'openrouter',
          modelId: freeId,
          model: makeOpenRouterModel(freeId, AI_CONFIG.openrouter.freeChatModels as unknown as string[]),
          isFree: true,
        });
      }
    }
  };

  const addGroq = () => {
    if (!hasGroqKey()) return;
    const modelId = process.env.GROQ_MODEL || AI_CONFIG.groq.defaultChatModel;
    candidates.push({
      provider: 'groq',
      modelId,
      model: makeGroqModel(modelId),
      isFree: true,
    });
  };

  const addGemini = () => {
    if (!hasGeminiKey()) return;
    const modelId = process.env.GEMINI_MODEL || AI_CONFIG.gemini.defaultChatModel;
    candidates.push({
      provider: 'gemini',
      modelId,
      model: makeGeminiModel(modelId),
      isFree: false,
    });
  };

  if (envProvider === 'gemini') {
    addGemini();
    addOpenRouter();
    addGroq();
  } else if (envProvider === 'groq' && process.env.OPENROUTER_PRIMARY_CHAT !== 'true') {
    // Even if AI_PROVIDER=groq is set in legacy .env, OpenRouter has zero TPM cap
    // for long conversations, so prefer OpenRouter when available unless explicitly locked.
    if (process.env.FORCE_GROQ_CHAT === 'true') {
      addGroq();
      addOpenRouter();
    } else {
      addOpenRouter();
      addGroq();
    }
    addGemini();
  } else {
    addOpenRouter();
    addGroq();
    addGemini();
  }

  return candidates;
}

/**
 * Ordered candidate list for small-payload structured JSON tasks (<2,000 tokens):
 * column mapping, bulk-op parsing, product matching, short text extraction.
 *
 * Uses Groq FIRST here to exploit its free 30 RPM / 1,000 RPD and 400+ tok/s speed
 * safely inside its 8K TPM budget, with seamless fallback to OpenRouter.
 */
export function getFastJsonCandidates(): ModelCandidate[] {
  const candidates: ModelCandidate[] = [];
  const freeFirst = preferFreeOpenRouter();

  if (hasGroqKey()) {
    const modelId = process.env.GROQ_FAST_MODEL || process.env.GROQ_MODEL || AI_CONFIG.groq.defaultFastModel;
    candidates.push({
      provider: 'groq',
      modelId,
      model: makeGroqModel(modelId),
      isFree: true,
    });
  }

  if (hasOpenRouterKey()) {
    const paidId = process.env.OPENROUTER_FAST_MODEL || AI_CONFIG.openrouter.defaultChatModel;
    const freeIds = AI_CONFIG.openrouter.freeChatModels;
    const ordered = freeFirst
      ? [...freeIds, paidId]
      : [paidId, ...freeIds];
    const seen = new Set<string>();
    for (const id of ordered) {
      if (seen.has(id)) continue;
      seen.add(id);
      candidates.push({
        provider: 'openrouter',
        modelId: id,
        model: makeOpenRouterModel(id),
        isFree: id.endsWith(':free') || id === 'openrouter/free',
      });
    }
  }

  if (hasGeminiKey()) {
    const modelId = process.env.GEMINI_MODEL || AI_CONFIG.gemini.defaultChatModel;
    candidates.push({
      provider: 'gemini',
      modelId,
      model: makeGeminiModel(modelId),
      isFree: false,
    });
  }

  return candidates;
}

/**
 * Ordered OpenRouter vision/document model cascade.
 * Replaces expensive `openai/gpt-4o` with `google/gemini-2.5-flash-lite` (~20x cheaper)
 * and automatic `:free` vision fallbacks if credits run out (HTTP 402) or rate limit (429).
 */
export function getOpenRouterVisionChain(): { modelId: string; isFree: boolean }[] {
  const custom = process.env.OPENROUTER_VISION_MODEL?.trim();
  const freeFirst = preferFreeOpenRouter();

  const paid = [
    ...(custom && !custom.endsWith(':free') && custom !== 'openrouter/free' ? [custom] : []),
    ...AI_CONFIG.openrouter.paidVisionFallbacks,
  ];
  const free = [
    ...(custom && (custom.endsWith(':free') || custom === 'openrouter/free') ? [custom] : []),
    ...AI_CONFIG.openrouter.freeVisionModels,
  ];

  const ordered = freeFirst
    ? [...free.map((m) => ({ modelId: m, isFree: true })), ...paid.map((m) => ({ modelId: m, isFree: false }))]
    : [...paid.map((m) => ({ modelId: m, isFree: false })), ...free.map((m) => ({ modelId: m, isFree: true }))];

  const seen = new Set<string>();
  return ordered.filter((entry) => {
    if (seen.has(entry.modelId)) return false;
    seen.add(entry.modelId);
    return true;
  });
}

/** Return the primary chat model (for streaming chat, structured output, and tools). */
export function getChatModel(): any {
  const candidates = getChatModelCandidates();
  if (candidates.length > 0) return candidates[0].model;
  return makeGroqModel();
}

/** Return the primary vision model (for AI-SDK vision calls). */
export function getVisionModel(): any {
  if (hasOpenRouterKey()) {
    const first = getOpenRouterVisionChain()[0];
    return makeOpenRouterModel(first.modelId);
  }
  if (hasGeminiKey()) {
    const modelName = process.env.GEMINI_VISION_MODEL || AI_CONFIG.gemini.defaultVisionModel;
    return makeGeminiModel(modelName);
  }
  const modelName = process.env.GROQ_VISION_MODEL || AI_CONFIG.groq.defaultVisionModel;
  return makeGroqModel(modelName);
}

/** Checks if ANY configured AI provider has an API key available. */
export function isAIConfigured(): boolean {
  return hasOpenRouterKey() || hasGroqKey() || hasGeminiKey();
}

/** Get the API key for the active primary provider. */
export function getActiveApiKey(): string | undefined {
  const provider = getActiveAIProvider();
  if (provider === 'openrouter') return process.env.OPENROUTER_API_KEY;
  if (provider === 'groq') return process.env.GROQ_API_KEY;
  return process.env.GEMINI_API_KEY || process.env.GOOGLE_GENERATIVE_AI_API_KEY;
}

/** Helper to get active primary model name (for logging / metadata). */
export function getActiveModelName(): string {
  const first = getChatModelCandidates()[0];
  if (first) return `${first.provider}/${first.modelId}`;
  return AI_CONFIG.groq.defaultChatModel;
}

// ─────────────────────────────────────────────────────────────────────────────
// Resilient Structured Execution Helpers (Auto-Fallback Across Groq ↔ OpenRouter)
// ─────────────────────────────────────────────────────────────────────────────

function isBillingError(err: any): boolean {
  const status = err?.statusCode ?? err?.status ?? err?.cause?.statusCode;
  const msg = String(err?.message || err || '');
  return status === 402 || /insufficient credits|payment required|402/i.test(msg);
}

function isRetryableProviderError(err: any): boolean {
  const status = err?.statusCode ?? err?.status ?? err?.cause?.statusCode;
  const msg = String(err?.message || err || '');
  if (status && [402, 404, 408, 429, 500, 502, 503, 504].includes(Number(status))) return true;
  return /rate.?limit|429|402|quota|tpm|tokens per minute|overloaded|timeout|temporarily unavailable|no endpoints|schema|json/i.test(msg);
}

/**
 * Run `generateObject` across the task's provider cascade until one succeeds.
 * On HTTP 402 (zero OpenRouter credit balance), immediately skips remaining
 * paid OpenRouter models and falls through to `:free` models or Groq.
 */
export async function generateObjectWithCascade<T extends z.ZodTypeAny>(args: {
  task: 'fast-json' | 'chat';
  schema: T;
  system: string;
  prompt: string;
}): Promise<{
  object: z.infer<T>;
  usage: { inputTokens?: number; outputTokens?: number; promptTokens?: number; completionTokens?: number };
  provider: AIProvider;
  modelId: string;
}> {
  const candidates = args.task === 'fast-json' ? getFastJsonCandidates() : getChatModelCandidates();
  if (candidates.length === 0) {
    throw new Error('No AI provider API key is configured (set OPENROUTER_API_KEY or GROQ_API_KEY).');
  }

  let skipPaidOpenRouter = false;
  let lastError: unknown;

  for (const candidate of candidates) {
    if (skipPaidOpenRouter && candidate.provider === 'openrouter' && !candidate.isFree) {
      continue;
    }

    try {
      const result = await generateObject({
        model: candidate.model,
        schema: args.schema,
        system: args.system,
        prompt: args.prompt,
      });
      return {
        object: result.object as z.infer<T>,
        usage: (result.usage as any) ?? {},
        provider: candidate.provider,
        modelId: candidate.modelId,
      };
    } catch (err: any) {
      lastError = err;
      console.warn(
        `[ai/provider] generateObject failed on ${candidate.provider}/${candidate.modelId}:`,
        err?.message || err,
      );
      if (candidate.provider === 'openrouter' && isBillingError(err)) {
        skipPaidOpenRouter = true;
      }
      if (!isRetryableProviderError(err) && candidates.length === 1) {
        throw err;
      }
    }
  }

  throw lastError instanceof Error ? lastError : new Error('All AI providers failed for this request.');
}

/** Strip markdown code fences or prose surrounding a JSON object. */
export function extractJsonFromText(raw: string): any {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) throw new Error('Empty model response');

  // 1. Direct parse
  try {
    return JSON.parse(trimmed);
  } catch {
    // continue
  }

  // 2. Strip ```json ... ``` fences
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  if (fenced?.[1]) {
    try {
      return JSON.parse(fenced[1].trim());
    } catch {
      // continue
    }
  }

  // 3. Slice outermost { ... }
  const start = trimmed.indexOf('{');
  const end = trimmed.lastIndexOf('}');
  if (start !== -1 && end > start) {
    return JSON.parse(trimmed.slice(start, end + 1));
  }

  throw new Error('Model did not return valid JSON.');
}

export interface OpenRouterDocumentCallArgs<T extends z.ZodTypeAny> {
  system?: string;
  prompt: string;
  /** Data URLs or raw base64 image strings. */
  images?: { base64: string; mimeType?: string }[];
  /** Optional PDF file payload (base64 without data prefix or full data URL). */
  pdf?: { base64: string; filename?: string };
  schema?: T;
  maxTokens?: number;
}

/**
 * Vision & PDF extraction via OpenRouter's multi-model cascade.
 *
 * - Supports single/multi images AND native PDF uploads (using OpenRouter's
 *   `cloudflare-ai` free PDF text/layout parser plugin so digital PDFs cost $0 to parse).
 * - Automatically cascades across cost-efficient models (`google/gemini-2.5-flash-lite`
 *   → `openai/gpt-4o-mini` → `:free` vision fallbacks).
 * - Skips paid models instantly if OpenRouter returns 402 (empty balance).
 * - Returns real `inputTokens` / `outputTokens` so `ai-credits.ts` settles accurately.
 */
export async function callOpenRouterDocumentJson<T extends z.ZodTypeAny = any>(
  args: OpenRouterDocumentCallArgs<T>,
): Promise<{
  data: T extends z.ZodTypeAny ? z.infer<T> : any;
  usage: { inputTokens: number; outputTokens: number };
  modelUsed: string;
}> {
  const apiKey = process.env.OPENROUTER_API_KEY?.trim();
  if (!apiKey) {
    throw new Error('OPENROUTER_API_KEY is not configured for vision/document extraction.');
  }

  const contentParts: any[] = [{ type: 'text', text: args.prompt }];

  for (const img of args.images ?? []) {
    const raw = img.base64.trim();
    if (!raw) continue;
    const url = raw.startsWith('data:') || raw.startsWith('http')
      ? raw
      : `data:${img.mimeType || 'image/jpeg'};base64,${raw}`;
    contentParts.push({
      type: 'image_url',
      image_url: { url },
    });
  }

  const hasPdf = Boolean(args.pdf?.base64?.trim());
  if (args.pdf?.base64?.trim()) {
    const raw = args.pdf.base64.trim();
    const dataUrl = raw.startsWith('data:')
      ? raw
      : `data:application/pdf;base64,${raw}`;
    contentParts.push({
      type: 'file',
      file: {
        filename: args.pdf.filename || 'document.pdf',
        file_data: dataUrl,
      },
    });
  }

  const messages: any[] = [];
  if (args.system) {
    messages.push({ role: 'system', content: args.system });
  }
  messages.push({ role: 'user', content: contentParts });

  const chain = getOpenRouterVisionChain();
  let skipPaid = false;
  let lastError: unknown;

  for (const candidate of chain) {
    if (skipPaid && !candidate.isFree) continue;

    try {
      const payload: Record<string, any> = {
        model: candidate.modelId,
        max_tokens: args.maxTokens ?? 4096,
        temperature: 0.1,
        messages,
      };

      // Gemini & OpenAI models handle json_object reliably; some free open models
      // reject response_format when combined with multimodal parts, so only force
      // it on non-free models and rely on our prompt + JSON extractor on free ones.
      if (!candidate.isFree) {
        payload.response_format = { type: 'json_object' };
      }

      if (hasPdf) {
        // Free Cloudflare AI PDF parser on OpenRouter extracts clean text/tables
        // from digital PDFs at $0 cost; Gemini models also support native PDFs.
        payload.plugins = [
          {
            id: 'file-parser',
            pdf: {
              engine: candidate.modelId.startsWith('google/gemini') ? 'native' : 'cloudflare-ai',
            },
          },
        ];
      }

      const response = await fetch(`${OPENROUTER_BASE_URL}/chat/completions`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          ...OPENROUTER_HEADERS,
        },
        body: JSON.stringify(payload),
      });

      if (!response.ok) {
        const errText = await response.text().catch(() => '');
        console.warn(
          `[ai/provider] OpenRouter vision/doc ${candidate.modelId} returned ${response.status}: ${errText.slice(0, 300)}`,
        );
        if (response.status === 402) {
          skipPaid = true;
        }
        lastError = new Error(`OpenRouter ${candidate.modelId} HTTP ${response.status}: ${errText.slice(0, 200)}`);
        continue;
      }

      const json = await response.json();
      const rawContent = json?.choices?.[0]?.message?.content;
      const textContent = Array.isArray(rawContent)
        ? rawContent.map((p: any) => p?.text ?? '').join('\n')
        : String(rawContent ?? '');

      const parsed = extractJsonFromText(textContent);
      const validated = args.schema ? args.schema.parse(parsed) : parsed;

      return {
        data: validated,
        usage: {
          inputTokens: Number(json?.usage?.prompt_tokens) || 0,
          outputTokens: Number(json?.usage?.completion_tokens) || 0,
        },
        modelUsed: json?.model || candidate.modelId,
      };
    } catch (err: any) {
      lastError = err;
      console.warn(`[ai/provider] OpenRouter vision/doc failed on ${candidate.modelId}:`, err?.message || err);
    }
  }

  throw lastError instanceof Error ? lastError : new Error('Vision/document extraction failed across all OpenRouter models.');
}
