import 'dotenv/config';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const relRoot = path.resolve(here, '..', '..');
export const ROOT = fs.existsSync(path.join(relRoot, 'prompts')) ? relRoot : process.cwd();

// Also read the .env at the project root (one level above /server).
import dotenv from 'dotenv';
dotenv.config({ path: path.join(ROOT, '.env') });

const num = (v: string | undefined, d: number) => (v !== undefined && v !== '' && !Number.isNaN(Number(v)) ? Number(v) : d);
const list = (v: string | undefined, d: string[]) => (v === undefined ? d : v.split(',').map((x) => x.trim()).filter(Boolean));
// Gemini model ids. "google/gemini-x" (OpenRouter style) is accepted and shortened; non-Gemini ids are ignored.
const toGemini = (m: string) => m.trim().replace(/^(models|google)\//, '');
const isGemini = (m: string) => /^gemini-/.test(m);
const gm = (v: string | undefined, d: string) => (v && isGemini(toGemini(v)) ? toGemini(v) : d);
const gms = (v: string | undefined, d: string[]) => (v === undefined ? d : list(v, d).map(toGemini).filter(isGemini));
const bool = (v: string | undefined, d: boolean) => (v === undefined || v === '' ? d : ['1', 'true', 'yes', 'on'].includes(v.toLowerCase()));

export const config = {
  port: num(process.env.PORT, 8787),
  // The only AI key. Used for every AI step, on the server only.
  geminiKey: process.env.GEMINI_API_KEY ?? '',
  geminiBaseUrl: (process.env.GEMINI_BASE_URL ?? 'https://generativelanguage.googleapis.com/v1beta/openai').replace(/\/$/, ''),
  appUrl: process.env.APP_PUBLIC_URL ?? (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : 'http://localhost:5173'),

  // Speech-to-text: Gemini hears the audio and writes the transcript (same key as every other step)
  transcriptionModel: gm(process.env.TRANSCRIPTION_MODEL, 'gemini-3.1-flash-lite'),
  transcriptionFallbacks: gms(process.env.TRANSCRIPTION_FALLBACK_MODELS, ['gemini-3.5-flash-lite']),
  transcriptionTimeoutMs: num(process.env.TRANSCRIPTION_TIMEOUT_MS, 180_000),

  // Speaker role identification and conversation analysis
  speakerModel: gm(process.env.SPEAKER_MODEL, 'gemini-3.5-flash-lite'),
  speakerFallbacks: gms(process.env.SPEAKER_FALLBACK_MODELS, ['gemini-3.1-flash-lite']),
  analysisModel: gm(process.env.ANALYSIS_MODEL, 'gemini-3.8-flash'),
  analysisFallbacks: gms(process.env.ANALYSIS_FALLBACK_MODELS, ['gemini-3.6-flash']),
  llmTimeoutMs: num(process.env.LLM_TIMEOUT_MS, 90_000),
  llmMaxRetries: num(process.env.LLM_MAX_RETRIES, 2),
  confidenceThreshold: num(process.env.CONFIDENCE_THRESHOLD, 0.7),
  policyFile: path.resolve(ROOT, process.env.POLICY_FILE ?? 'policy/cancellation-policy.md'),
  promptsDir: path.join(ROOT, 'prompts'),

  // Privacy
  dataDir: process.env.DATA_DIR
    ? path.resolve(ROOT, process.env.DATA_DIR)
    : process.env.VERCEL
      ? path.join(os.tmpdir(), 'call-analyzer-data')
      : path.join(ROOT, 'data'),
  retentionDays: num(process.env.RETENTION_DAYS, 30),
  deleteAudioAfterAnalysis: bool(process.env.DELETE_AUDIO_AFTER_ANALYSIS, false),
  redactPii: bool(process.env.REDACT_PII, true),
  maxUploadMb: num(process.env.MAX_UPLOAD_MB, 25),
  maxDurationSec: num(process.env.MAX_AUDIO_SECONDS, 900),
  accessToken: process.env.ACCESS_TOKEN ?? '',

  samplesDir: path.join(ROOT, 'samples'),
};

/** Settings from older versions that would have used another provider or key. They are ignored now. */
export function ignoredLegacySettings(): string[] {
  const out: string[] = [];
  for (const k of ['OPENROUTER_API_KEY', 'OPENAI_API_KEY', 'DEEPGRAM_API_KEY', 'TRANSCRIPTION_PROVIDER', 'PROVIDER_SORT']) if (process.env[k]) out.push(k);
  for (const k of ['TRANSCRIPTION_MODEL', 'SPEAKER_MODEL', 'ANALYSIS_MODEL']) {
    const v = process.env[k];
    if (v && !isGemini(toGemini(v))) out.push(`${k}=${v} (not a Gemini model, default used)`);
  }
  return out;
}

/** Safe summary for the UI (never includes secrets). */
export function publicConfig() {
  return {
    transcriptionProvider: 'gemini',
    transcriptionModel: config.transcriptionModel,
    speakerModel: config.speakerModel,
    analysisModel: config.analysisModel,
    fallbacks: { transcription: config.transcriptionFallbacks, speakers: config.speakerFallbacks, analysis: config.analysisFallbacks },
    confidenceThreshold: config.confidenceThreshold,
    retentionDays: config.retentionDays,
    deleteAudioAfterAnalysis: config.deleteAudioAfterAnalysis,
    redactPii: config.redactPii,
    maxUploadMb: config.maxUploadMb,
    apiKeyConfigured: Boolean(config.geminiKey),
    accessTokenRequired: Boolean(config.accessToken),
  };
}
