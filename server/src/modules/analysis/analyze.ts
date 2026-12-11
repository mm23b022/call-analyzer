import fs from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { config } from '../../config';
import { chat, extractJson, LlmError, type ChatMessage } from '../../lib/gemini';
import { hms, redactPii } from '../../lib/text';
import type { BookingRecord, Transcript } from '../../types';
import { AnalysisSchema, type Analysis, type ValidatedAnalysis } from './schema';
import { enforceRules } from './validate';

export function formatTranscript(t: Transcript, redact: boolean) {
  return t.segments
    .map((s) => {
      const sp = t.speakers.find((x) => x.label === s.speakerLabel);
      const who = `${s.speakerLabel} [suggested: ${s.role}${sp ? `, ${Math.round(sp.confidence * 100)}%` : ''}]`;
      const flags = [s.overlap ? 'overlapping speech' : '', s.unclear ? 'unclear audio' : ''].filter(Boolean).join(', ');
      return `[${hms(s.start)}] ${who}: ${redact ? redactPii(s.text) : s.text}${flags ? `  {${flags}}` : ''}`;
    })
    .join('\n');
}

function formatBooking(b?: BookingRecord) {
  if (!b || (b.displayedFare == null && !b.cancelledBy && !b.rideAccepted && !b.bookingId)) return 'No booking record available.';
  return [
    b.bookingId ? `Booking ID: ${b.bookingId}` : '',
    b.displayedFare != null ? `Fare displayed in the app at booking: ₹${b.displayedFare}` : 'Displayed fare: not in the record',
    `Driver accepted the ride: ${b.rideAccepted ?? 'unknown'}`,
    `Cancelled in the system by: ${b.cancelledBy ?? 'unknown'}`,
    'Source: booking system (reliable record).',
  ]
    .filter(Boolean)
    .join('\n');
}

export interface ModelAnswer {
  parsed: Analysis;
  model: string;
  provider?: string;
  /** Policy text the model was given; used to check cited rule IDs. */
  policy?: string;
}

/** Stage 4: sends the speaker-labelled transcript + policy to the analysis model and checks the JSON format. */
export async function requestAnalysis(t: Transcript, booking?: BookingRecord): Promise<ModelAnswer> {
  const speakerWarnings = t.warnings;
  const [prompt, business, update, rules, policy] = await Promise.all([
    fs.readFile(path.join(config.promptsDir, 'analysis-system-prompt.md'), 'utf8'),
    fs.readFile(path.join(config.promptsDir, 'business-context.md'), 'utf8'),
    fs.readFile(path.join(config.promptsDir, 'responsibility-vs-penalty.md'), 'utf8'),
    fs.readFile(path.join(config.promptsDir, 'analysis-output-rules.md'), 'utf8'),
    fs.readFile(config.policyFile, 'utf8'),
  ]);
  const system = `${business.trim()}\n\n---\n\n${prompt.trim()}\n\n---\n\n${update.trim()}\n\n---\n\n${rules.trim()}`;
  const duration = t.segments.length ? t.segments[t.segments.length - 1].end : 0;
  const user = [
    '## Cancellation policy',
    policy.trim(),
    '',
    '## Booking record',
    formatBooking(booking),
    '',
    '## Call details',
    `Language: ${t.language}`,
    `Length: about ${Math.round(duration)} seconds`,
    `Audio quality: ${t.quality.overall}${t.quality.notes.length ? ` (${t.quality.notes.join('; ')})` : ''}`,
    `Call cut off before the end: ${t.quality.cutOff ? 'yes' : 'no'}`,
    speakerWarnings.length ? `Speaker identification warnings: ${speakerWarnings.join(' ')}` : 'Speaker identification warnings: none',
    config.redactPii ? 'Personal details such as phone numbers have been replaced with [phone], [email] and similar tags.' : '',
    '',
    `Voices found: ${t.speakers.map((s) => `${s.label} (suggested role ${s.role}, ${Math.round(s.confidence * 100)}%)`).join(', ') || 'not separated'}`,
    '',
    '## Transcript (timestamps are HH:MM:SS from the start of the call)',
    formatTranscript(t, config.redactPii),
    '',
    'Analyse the call and return the JSON object.',
  ]
    .filter((x) => x !== '')
    .join('\n');

  const messages: ChatMessage[] = [
    { role: 'system', content: system },
    { role: 'user', content: user },
  ];
  const schema = { name: 'cancellation_analysis', schema: z.toJSONSchema(AnalysisSchema) as Record<string, unknown> };

  const call = (msgs: ChatMessage[]) => chat({ model: config.analysisModel, fallbacks: config.analysisFallbacks, messages: msgs, schema, maxTokens: 8000 });
  let res = await call(messages).catch(async (e) => {
    // A cut-off answer: ask once more, plainly, for a shorter one.
    if (e instanceof LlmError && /cut off/.test(e.message)) return call([...messages, { role: 'user', content: 'Your last answer was too long and was cut off. Answer again with shorter text in every field.' }]);
    throw e;
  });
  let parsed = AnalysisSchema.safeParse(safeJson(res.text));
  if (!parsed.success) {
    // One repair attempt: show the model what was wrong.
    const issues = parsed.error.issues.slice(0, 5).map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    if (process.env.DEBUG_ANALYSIS) console.error('[analysis] first answer failed validation:', issues);
    res = await chat({
      model: config.analysisModel,
      fallbacks: config.analysisFallbacks,
      schema,
      maxTokens: 8000,
      messages: [...messages, { role: 'assistant', content: res.text.slice(0, 6000) }, { role: 'user', content: `That answer did not match the required JSON format (${issues}). Return the corrected JSON object only.` }],
    });
    parsed = AnalysisSchema.safeParse(safeJson(res.text));
    if (!parsed.success) throw new LlmError('malformed', `The analysis model returned JSON in the wrong format twice: ${parsed.error.issues[0]?.message}`);
  }

  return { parsed: parsed.data, model: res.model, provider: 'gemini', policy };
}

/** Stage 5: applies the server-side rules (penalty consistency, evidence checks, review triggers). */
export function finaliseDecision(answer: ModelAnswer, t: Transcript, booking?: BookingRecord): ValidatedAnalysis {
  const v = enforceRules(answer.parsed, t, booking, answer.policy);
  const { result, checks, notes, forced } = v;
  return {
    result,
    aiOriginal: answer.parsed,
    decision: v.decision,
    customerPenalty: v.customerPenalty,
    driverPenalty: v.driverPenalty,
    humanReviewRequired: v.humanReviewRequired,
    reviewReasons: v.reviewReasons,
    speakerChecks: v.speakerChecks,
    existingRule: v.existingRule,
    penaltyEligibility: v.penaltyEligibility,
    evidenceChecks: checks,
    validationNotes: notes,
    forcedReview: forced,
    model: answer.model,
    provider: answer.provider,
    createdAt: new Date().toISOString(),
    piiRedacted: config.redactPii,
  };
}

const TOP_KEYS = Object.keys(AnalysisSchema.shape);

/** Fixes a common model slip: a top-level section written inside another section. */
function hoistSections(obj: unknown) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return obj;
  const o = obj as Record<string, any>;
  for (const key of TOP_KEYS) {
    if (o[key] !== undefined) continue;
    for (const parent of TOP_KEYS) {
      const child = o[parent];
      if (child && typeof child === 'object' && !Array.isArray(child) && child[key] !== undefined) {
        o[key] = child[key];
        delete child[key];
        break;
      }
    }
  }
  return o;
}

function safeJson(text: string) {
  try {
    return hoistSections(extractJson(text));
  } catch {
    return null;
  }
}
