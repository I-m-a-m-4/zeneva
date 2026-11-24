import { trackCampaignApiUsage } from './zengtm-campaigns';

export type FastLlmProvider = 'cerebras' | 'groq';

export interface FastCompletionOptions {
  system: string;
  user: string;
  temperature?: number;
  maxTokens?: number;
  timeoutMs?: number;
  jsonMode?: boolean;
  campaignId?: string;
  prefer?: 'auto' | 'cerebras' | 'groq';
}

export interface FastCompletionResult<T = string> {
  ok: boolean;
  provider: FastLlmProvider | null;
  model: string | null;
  label: string | null;
  latencyMs: number;
  text: string;
  parsed?: T;
  error?: string;
}

const CEREBRAS_URL = 'https://api.cerebras.ai/v1/chat/completions';
const GROQ_URL = 'https://api.groq.com/openai/v1/chat/completions';

export function getFastLlmStatus(): {
  cerebrasConfigured: boolean;
  groqConfigured: boolean;
  activeOrder: FastLlmProvider[];
  cerebrasModel: string;
  groqModel: string;
  summary: string;
} {
  const cerebrasConfigured = Boolean((process.env.CEREBRAS_API_KEY || '').trim());
  const groqConfigured = Boolean((process.env.GROQ_API_KEY || '').trim());
  const envPref = (process.env.GTM_AI_PROVIDER || 'auto').trim().toLowerCase();
  const cerebrasModel = (process.env.CEREBRAS_MODEL || 'llama-3.3-70b').trim();
  const groqModel = (process.env.GROQ_MODEL_GTM || 'qwen/qwen3.8-27b').trim();

  const activeOrder: FastLlmProvider[] = [];
  if (envPref === 'groq') {
    if (groqConfigured) activeOrder.push('groq');
    if (cerebrasConfigured) activeOrder.push('cerebras');
  } else {
    // Default 'auto' / 'cerebras': Cerebras first (2,100+ tok/s, 1M free tokens/day), instant Groq failover!
    if (cerebrasConfigured) activeOrder.push('cerebras');
    if (groqConfigured) activeOrder.push('groq');
  }

  const summary =
    cerebrasConfigured && groqConfigured
      ? `Dual-Turbo Active: Cerebras (${cerebrasModel}) + Groq (${groqModel}) failover`
      : cerebrasConfigured
        ? `Cerebras Cloud Active (${cerebrasModel})`
        : groqConfigured
          ? `Groq Active (${groqModel}) — add CEREBRAS_API_KEY for 2,100 tok/s dual-turbo`
          : 'No fast LLM key configured (fallback to Gemini / template)';

  return {
    cerebrasConfigured,
    groqConfigured,
    activeOrder,
    cerebrasModel,
    groqModel,
    summary,
  };
}

function stripThinkingAndFences(raw: string): string {
  return String(raw || '')
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
}

function safeParseJsonObject<T>(raw: string): T | undefined {
  const cleaned = stripThinkingAndFences(raw);
  if (!cleaned) return undefined;
  try {
    return JSON.parse(cleaned) as T;
  } catch {
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(cleaned.slice(start, end + 1)) as T;
      } catch {
        return undefined;
      }
    }
    return undefined;
  }
}

async function callOpenAiCompatible(params: {
  url: string;
  apiKey: string;
  model: string;
  system: string;
  user: string;
  temperature: number;
  maxTokens: number;
  timeoutMs: number;
  jsonMode: boolean;
}): Promise<{ ok: boolean; content?: string; error?: string }> {
  try {
    const payload: Record<string, any> = {
      model: params.model,
      messages: [
        { role: 'system', content: params.system },
        { role: 'user', content: params.user },
      ],
      temperature: params.temperature,
      max_tokens: params.maxTokens,
    };
    if (params.jsonMode) {
      payload.response_format = { type: 'json_object' };
    }

    const res = await fetch(params.url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${params.apiKey}`,
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(params.timeoutMs),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      return { ok: false, error: `HTTP ${res.status}: ${errText.slice(0, 140)}` };
    }
    const data = await res.json();
    const content = data?.choices?.[0]?.message?.content;
    if (!content || typeof content !== 'string') {
      return { ok: false, error: 'Empty model response' };
    }
    return { ok: true, content };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Request failed' };
  }
}

/**
 * Ultra-fast Cerebras + Groq Dual-Engine JSON Completion.
 * Tries Cerebras Cloud (2,100+ tok/s, 1M free tokens/day) first when CEREBRAS_API_KEY is set,
 * with automatic zero-downtime failover to Groq (qwen/qwen3.8-27b & llama-3.3-70b-versatile).
 */
export async function fastJsonCompletion<T = Record<string, any>>(
  opts: FastCompletionOptions,
): Promise<FastCompletionResult<T>> {
  const started = Date.now();
  const status = getFastLlmStatus();
  const cerebrasKey = (process.env.CEREBRAS_API_KEY || '').trim();
  const groqKey = (process.env.GROQ_API_KEY || '').trim();

  const order: FastLlmProvider[] =
    opts.prefer === 'groq'
      ? (['groq', 'cerebras'] as FastLlmProvider[]).filter((p) => (p === 'groq' ? Boolean(groqKey) : Boolean(cerebrasKey)))
      : opts.prefer === 'cerebras'
        ? (['cerebras', 'groq'] as FastLlmProvider[]).filter((p) => (p === 'groq' ? Boolean(groqKey) : Boolean(cerebrasKey)))
        : status.activeOrder;

  if (order.length === 0) {
    return {
      ok: false,
      provider: null,
      model: null,
      label: null,
      latencyMs: Date.now() - started,
      text: '',
      error: 'Neither CEREBRAS_API_KEY nor GROQ_API_KEY is configured',
    };
  }

  const attempts: Array<{ provider: FastLlmProvider; url: string; key: string; model: string; label: string }> = [];
  for (const prov of order) {
    if (prov === 'cerebras' && cerebrasKey) {
      attempts.push({
        provider: 'cerebras',
        url: CEREBRAS_URL,
        key: cerebrasKey,
        model: status.cerebrasModel,
        label: `Cerebras ${status.cerebrasModel}`,
      });
      if (status.cerebrasModel !== 'gpt-oss-120b') {
        attempts.push({
          provider: 'cerebras',
          url: CEREBRAS_URL,
          key: cerebrasKey,
          model: 'gpt-oss-120b',
          label: 'Cerebras GPT-OSS 120B',
        });
      }
    } else if (prov === 'groq' && groqKey) {
      attempts.push({
        provider: 'groq',
        url: GROQ_URL,
        key: groqKey,
        model: status.groqModel,
        label: `Groq ${status.groqModel}`,
      });
      if (status.groqModel !== 'llama-3.3-70b-versatile') {
        attempts.push({
          provider: 'groq',
          url: GROQ_URL,
          key: groqKey,
          model: 'llama-3.3-70b-versatile',
          label: 'Groq Llama 3.3 70B',
        });
      }
    }
  }

  let lastError = 'All fast LLM attempts failed';
  const jsonMode = opts.jsonMode !== false;

  for (const attempt of attempts) {
    const res = await callOpenAiCompatible({
      url: attempt.url,
      apiKey: attempt.key,
      model: attempt.model,
      system: opts.system,
      user: opts.user,
      temperature: opts.temperature ?? 0.3,
      maxTokens: opts.maxTokens ?? 550,
      timeoutMs: opts.timeoutMs ?? 8000,
      jsonMode,
    });

    if (!res.ok || !res.content) {
      lastError = `${attempt.label}: ${res.error || 'empty'}`;
      continue;
    }

    const cleanedText = stripThinkingAndFences(res.content);
    if (jsonMode) {
      const parsed = safeParseJsonObject<T>(cleanedText);
      if (parsed !== undefined) {
        trackCampaignApiUsage(opts.campaignId, attempt.provider, 1).catch(() => {});
        return {
          ok: true,
          provider: attempt.provider,
          model: attempt.model,
          label: attempt.label,
          latencyMs: Date.now() - started,
          text: cleanedText,
          parsed,
        };
      }
      lastError = `${attempt.label}: returned non-JSON output`;
      continue;
    }

    trackCampaignApiUsage(opts.campaignId, attempt.provider, 1).catch(() => {});
    return {
      ok: true,
      provider: attempt.provider,
      model: attempt.model,
      label: attempt.label,
      latencyMs: Date.now() - started,
      text: cleanedText,
    };
  }

  return {
    ok: false,
    provider: null,
    model: null,
    label: null,
    latencyMs: Date.now() - started,
    text: '',
    error: lastError,
  };
}

