import { AsyncLocalStorage } from 'node:async_hooks';
import { config } from '../config';

/**
 * Client for Google's Gemini API (OpenAI-compatible endpoint).
 * Every AI step (speech-to-text, speaker identification, root-cause analysis, final decision)
 * goes through chat() below, with the one GEMINI_API_KEY. Server side only.
 */

/** Per-stage usage (tokens, time) collected for every model call. */
export interface UsageEntry {
  model: string;
  inputTokens: number;
  outputTokens: number;
  /** Gemini does not return a price; see the Google AI Studio usage page for cost. */
  costUsd: number;
  ms: number;
}
const usageStore = new AsyncLocalStorage<UsageEntry[]>();
/** Runs fn and returns every model call it made. */
export async function withUsage<T>(fn: () => Promise<T>): Promise<{ value: T; usage: UsageEntry[] }> {
  const usage: UsageEntry[] = [];
  const value = await usageStore.run(usage, fn);
  return { value, usage };
}

export type LlmErrorKind = 'config' | 'auth' | 'timeout' | 'rate_limit' | 'http' | 'malformed' | 'network' | 'refused' | 'model';

export class LlmError extends Error {
  constructor(
    public kind: LlmErrorKind,
    message: string,
    public status?: number,
  ) {
    super(message);
  }
}

type ContentPart = { type: 'text'; text: string } | { type: 'input_audio'; input_audio: { data: string; format: string } };
export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string | ContentPart[];
}

export interface ChatOptions {
  model: string;
  /** Backup Gemini models, tried in order if the main model is missing, overloaded or out of quota */
  fallbacks?: string[];
  messages: ChatMessage[];
  /** JSON schema for structured output. Falls back to plain JSON mode if the model rejects it. */
  schema?: { name: string; schema: Record<string, unknown> };
  timeoutMs?: number;
  maxTokens?: number;
  reasoningEffort?: 'low' | 'medium' | 'high';
}

export interface ChatResult {
  text: string;
  model: string;
  usage?: Record<string, unknown>;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The one place the API key is used. */
function geminiHeaders(): Record<string, string> {
  const key = config.geminiKey.trim();
  if (!key) throw new LlmError('config', 'GEMINI_API_KEY is not set on the server. Add it to .env and restart.');
  return { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' };
}

/** Google sometimes wraps errors in an array: [{ error: {...} }]. */
function readError(json: any): { message: string; status?: string; code?: number } | undefined {
  const e = Array.isArray(json) ? json[0]?.error : json?.error;
  if (!e) return undefined;
  return { message: String(e.message ?? 'Unknown error'), status: e.status, code: typeof e.code === 'number' ? e.code : undefined };
}

/** Plain-English message for errors that mean the key or account is the problem (not worth retrying). */
function accountProblem(httpStatus: number, msg: string): string | undefined {
  if (/valid api key|api key not valid|api_key_invalid|invalid api key|api key expired/i.test(msg) || httpStatus === 401)
    return `Google rejected GEMINI_API_KEY (${httpStatus}: ${msg}). The key is wrong, deleted or expired. Put a valid key from Google AI Studio in .env and restart.`;
  if (httpStatus === 403)
    return `Google refused this request (403: ${msg}). The Gemini API may not be enabled for this key's project, or the key is restricted.`;
  return undefined;
}

/** Checks the key and the configured models with Gemini's models list. Used at start-up and by /api/health. */
export async function checkGeminiKey(): Promise<{ ok: boolean; message: string; missingModels?: string[] }> {
  if (!config.geminiKey.trim()) return { ok: false, message: 'GEMINI_API_KEY is not set. Analysis will not run.' };
  try {
    const res = await fetch(`${config.geminiBaseUrl}/models`, { headers: geminiHeaders(), signal: AbortSignal.timeout(10_000) });
    const json: any = await res.json().catch(() => ({}));
    if (!res.ok) {
      const e = readError(json);
      return { ok: false, message: accountProblem(res.status, e?.message ?? '') ?? `Gemini key check failed (HTTP ${res.status}: ${e?.message ?? 'no details'}).` };
    }
    const available = new Set<string>((json?.data ?? []).map((m: any) => String(m.id ?? '').replace(/^models\//, '')));
    const wanted = [config.transcriptionModel, config.speakerModel, config.analysisModel];
    const missing = available.size ? wanted.filter((m) => !available.has(m)) : [];
    if (missing.length) return { ok: true, message: `Gemini key is valid, but these models are not available to it: ${missing.join(', ')}. Their backup models will be used.`, missingModels: missing };
    return { ok: true, message: 'Gemini key is valid.' };
  } catch (e) {
    return { ok: false, message: `Could not reach the Gemini API to check the key: ${(e as Error).message}` };
  }
}

async function once(model: string, opts: ChatOptions, useSchema: boolean): Promise<ChatResult> {
  const headers = geminiHeaders();
  let messages = opts.messages;
  if (opts.schema && !useSchema) {
    // Plain JSON mode: put the schema in the instructions so the model still knows the exact shape.
    const note = `\n\nThe JSON must follow this JSON Schema exactly:\n${JSON.stringify(opts.schema.schema)}`;
    messages = messages.map((m, i) => (i === 0 && m.role === 'system' && typeof m.content === 'string' ? { ...m, content: m.content + note } : m));
  }
  const body: Record<string, unknown> = { model, messages, max_tokens: opts.maxTokens ?? 4000 };
  if (opts.schema) {
    body.response_format = useSchema
      ? { type: 'json_schema', json_schema: { name: opts.schema.name, strict: true, schema: cleanSchema(opts.schema.schema) } }
      : { type: 'json_object' };
  }
  if (opts.reasoningEffort) body.reasoning_effort = opts.reasoningEffort;

  const started = Date.now();
  const timeoutMs = opts.timeoutMs ?? config.llmTimeoutMs;
  let res: Response;
  try {
    res = await fetch(`${config.geminiBaseUrl}/chat/completions`, { method: 'POST', headers, body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs) });
  } catch (e) {
    const name = (e as Error).name;
    if (name === 'TimeoutError' || name === 'AbortError') throw new LlmError('timeout', `Gemini (${model}) did not answer within ${Math.round(timeoutMs / 1000)} s.`);
    throw new LlmError('network', `Could not reach the Gemini API: ${(e as Error).message}`);
  }

  const raw = await res.text();
  let json: any;
  try {
    json = JSON.parse(raw);
  } catch {
    throw new LlmError(res.ok ? 'malformed' : 'http', `Gemini returned a non-JSON response (HTTP ${res.status}).`, res.status);
  }
  const apiErr = readError(json);
  if (!res.ok || apiErr) {
    const msg = apiErr?.message ?? `HTTP ${res.status}`;
    const code = res.ok ? apiErr?.code ?? 500 : res.status;
    const account = accountProblem(code, msg);
    if (account) throw new LlmError('auth', account, code);
    if (code === 429) {
      const err = new LlmError('rate_limit', `Gemini quota or rate limit reached for ${model} (429: ${msg}).`, 429);
      const retryAfter = Number(res.headers.get('retry-after'));
      (err as any).retryAfterMs = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : undefined;
      throw err;
    }
    if (code === 404) throw new LlmError('model', `Gemini model "${model}" was not found or is not available to this key (404: ${msg}).`, 404);
    throw new LlmError('http', `Gemini error for ${model} (${code}): ${msg}`, code);
  }
  const choice = json.choices?.[0];
  let text: string = choice?.message?.content ?? '';
  if (Array.isArray(text)) text = (text as any[]).map((p) => p.text ?? '').join('');
  if (choice?.finish_reason === 'content_filter' || choice?.message?.refusal) throw new LlmError('refused', 'The Gemini model refused to answer this request (safety filter).');
  if (!text) throw new LlmError('malformed', `Gemini (${model}) returned an empty answer.`);
  if (choice?.finish_reason === 'length' && opts.schema) throw new LlmError('malformed', 'The AI answer was cut off because it was too long.');
  const u = json.usage ?? {};
  usageStore.getStore()?.push({ model, inputTokens: u.prompt_tokens ?? 0, outputTokens: u.completion_tokens ?? 0, costUsd: 0, ms: Date.now() - started });
  return { text, model, usage: json.usage };
}

/** Drops keywords Gemini's schema support does not need ($schema). */
function cleanSchema(schema: Record<string, unknown>): Record<string, unknown> {
  const { $schema: _drop, ...rest } = schema as Record<string, unknown> & { $schema?: unknown };
  return rest;
}

const schemaUnsupported = new Set<string>();

/** One model, with retries (429 / 5xx / network / timeout) and a plain-JSON fallback if strict schema is rejected. */
async function withRetries(model: string, opts: ChatOptions): Promise<ChatResult> {
  const mode = (process.env.STRUCTURED_OUTPUT ?? 'auto').toLowerCase();
  let useSchema = Boolean(opts.schema) && mode !== 'json_object' && !schemaUnsupported.has(model);
  let lastErr: unknown;
  for (let attempt = 0; attempt <= config.llmMaxRetries; attempt++) {
    try {
      return await once(model, opts, useSchema);
    } catch (e) {
      lastErr = e;
      if (!(e instanceof LlmError)) throw e;
      if (useSchema && e.kind === 'http' && e.status === 400 && /schema|response_format|json/i.test(e.message)) {
        useSchema = false;
        schemaUnsupported.add(model);
        attempt--;
        continue;
      }
      const retryable = e.kind === 'rate_limit' || e.kind === 'timeout' || e.kind === 'network' || (e.kind === 'http' && (e.status ?? 0) >= 500);
      if (!retryable || attempt === config.llmMaxRetries) throw e;
      const wait = (e as any).retryAfterMs ?? 1000 * 2 ** attempt + Math.random() * 300;
      await sleep(Math.min(wait, 20_000));
    }
  }
  throw lastErr;
}

/** Chat completion. Tries the main model, then each backup model if the main one is missing, busy or out of quota. */
export async function chat(opts: ChatOptions): Promise<ChatResult> {
  const models = [opts.model, ...(opts.fallbacks ?? [])].filter((m, i, a) => m && a.indexOf(m) === i);
  let lastErr: unknown;
  for (const model of models) {
    try {
      return await withRetries(model, opts);
    } catch (e) {
      lastErr = e;
      // A bad key, a refusal or a broken answer will not be fixed by another model.
      const tryNext = e instanceof LlmError && (e.kind === 'model' || e.kind === 'rate_limit' || e.kind === 'timeout' || (e.kind === 'http' && (e.status ?? 0) >= 500));
      if (!tryNext) throw e;
      if (process.env.DEBUG_ANALYSIS) console.error(`[gemini] ${model} failed (${(e as Error).message}); trying the next model`);
    }
  }
  throw lastErr;
}

/** Pulls a JSON object out of a model answer (handles code fences and extra text). */
export function extractJson(text: string): unknown {
  const cleaned = text.replace(/^\s*```(?:json)?/i, '').replace(/```\s*$/i, '').trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    const a = cleaned.indexOf('{');
    const b = cleaned.lastIndexOf('}');
    if (a >= 0 && b > a) {
      try {
        return JSON.parse(cleaned.slice(a, b + 1));
      } catch {
        /* fall through */
      }
    }
    throw new LlmError('malformed', 'The AI answer was not valid JSON.');
  }
}
