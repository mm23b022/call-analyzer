import { z } from 'zod';

/** What every speech-to-text provider must return (speakers labelled by voice only: S1, S2 …). */
export const RawTranscriptSchema = z.strictObject({
  language: z.string(),
  segments: z.array(
    z.strictObject({
      start: z.number(),
      end: z.number(),
      speaker: z.string(),
      text: z.string(),
      overlap: z.boolean(),
      unclear: z.boolean(),
    }),
  ),
  quality: z.strictObject({
    overall: z.enum(['good', 'fair', 'poor']),
    notes: z.array(z.string()),
  }),
  call_cut_off: z.boolean(),
});
export type RawTranscript = z.infer<typeof RawTranscriptSchema>;

export interface TranscriptionInput {
  /** Path to a mono speech-friendly audio file (mp3) */
  path: string;
  format: string;
  durationSec: number | null;
}

export interface TranscriptionProvider {
  name: string;
  model: string;
  /** true if the provider separates speakers by voice */
  diarizes: boolean;
  transcribe(input: TranscriptionInput): Promise<RawTranscript>;
}
