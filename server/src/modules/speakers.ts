import fs from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { config } from '../config';
import { chat, extractJson } from '../lib/gemini';
import { hms } from '../lib/text';
import type { Role, Segment, SpeakerInfo } from '../types';

const RolesSchema = z.strictObject({
  speakers: z.array(
    z.strictObject({
      label: z.string(),
      role: z.enum(['CUSTOMER', 'DRIVER', 'UNKNOWN']),
      confidence: z.number(),
      cues: z.array(z.string()),
    }),
  ),
  segment_roles: z.array(z.strictObject({ id: z.number(), role: z.enum(['CUSTOMER', 'DRIVER', 'UNKNOWN']) })),
});

export interface SpeakerResult {
  segments: Segment[];
  speakers: SpeakerInfo[];
  warnings: string[];
}

const MIN_ROLE_CONFIDENCE = 0.6;

/**
 * Decides which voice is the customer and which is the driver, from what each one says.
 * Never assumes the first speaker is the customer.
 */
export async function identifySpeakers(segments: Segment[]): Promise<SpeakerResult> {
  const warnings: string[] = [];
  const labels = [...new Set(segments.map((s) => s.speakerLabel))];
  const diarized = !labels.includes('S?');
  if (diarized && labels.length < 2) warnings.push('Only one voice was found in the recording. The other party may be missing.');
  if (diarized && labels.length > 2) warnings.push(`${labels.length} different voices were found. Check that the right people are labelled.`);

  const prompt = await fs.readFile(path.join(config.promptsDir, 'speaker-roles-prompt.md'), 'utf8');
  const lines = segments.map((s) => `#${s.id} [${hms(s.start)}] ${s.speakerLabel}: ${s.text}`).join('\n');
  const res = await chat({
    model: config.speakerModel,
        fallbacks: config.speakerFallbacks,
    schema: { name: 'speaker_roles', schema: z.toJSONSchema(RolesSchema) as Record<string, unknown> },
    maxTokens: 2000,
    messages: [
      { role: 'system', content: prompt },
      {
        role: 'user',
        content: `${diarized ? 'Speakers are separated by voice.' : 'The transcription service could NOT separate voices (all lines are "S?"). Fill segment_roles with a role for EVERY line id, and return an empty speakers list.'}\nIf speakers are separated, leave segment_roles empty.\n\nTranscript:\n${lines}`,
      },
    ],
  });
  const parsed = RolesSchema.parse(extractJson(res.text));

  const info: SpeakerInfo[] = labels
    .filter((l) => l !== 'S?')
    .map((label) => {
      const found = parsed.speakers.find((s) => s.label === label);
      const confidence = Math.max(0, Math.min(1, found?.confidence ?? 0));
      const role: Role = found && confidence >= MIN_ROLE_CONFIDENCE ? found.role : 'UNKNOWN';
      return { label, role, confidence, cues: found?.cues ?? [] };
    });

  // Two voices given the same role is suspicious unless there are more than two voices.
  const roleCount = (r: Role) => info.filter((s) => s.role === r).length;
  if (labels.length === 2 && (roleCount('CUSTOMER') > 1 || roleCount('DRIVER') > 1)) {
    warnings.push('Both voices were given the same role, so roles were set to Unknown.');
    info.forEach((s) => (s.role = 'UNKNOWN'));
  }
  if (info.some((s) => s.role === 'UNKNOWN')) warnings.push('At least one speaker could not be identified as customer or driver.');

  const byLabel = new Map(info.map((s) => [s.label, s.role] as const));
  const perSeg = new Map(parsed.segment_roles.map((r) => [r.id, r.role] as const));
  return {
    segments: segments.map((s) => ({ ...s, role: s.speakerLabel === 'S?' ? perSeg.get(s.id) ?? 'UNKNOWN' : byLabel.get(s.speakerLabel) ?? 'UNKNOWN' })),
    speakers: info,
    warnings,
  };
}
