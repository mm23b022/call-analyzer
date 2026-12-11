import fs from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { config } from '../../config';
import { chat, extractJson, LlmError } from '../../lib/gemini';
import { RawTranscriptSchema, type RawTranscript, type TranscriptionInput, type TranscriptionProvider } from './types';

/**
 * Speech-to-text with Gemini (default: Gemini 3.1 Flash-Lite), using GEMINI_API_KEY.
 * The model is used ONLY to transcribe and separate voices; the analysis is a separate module.
 */
export function geminiAudioProvider(): TranscriptionProvider {
  return {
    name: 'gemini',
    model: config.transcriptionModel,
    diarizes: true,
    async transcribe(input: TranscriptionInput): Promise<RawTranscript> {
      const prompt = await fs.readFile(path.join(config.promptsDir, 'transcription-prompt.md'), 'utf8');
      const audio = await fs.readFile(input.path);
      const res = await chat({
        model: config.transcriptionModel,
        fallbacks: config.transcriptionFallbacks,
        timeoutMs: config.transcriptionTimeoutMs,
        maxTokens: 16000,
        reasoningEffort: 'low',
        schema: { name: 'transcript', schema: z.toJSONSchema(RawTranscriptSchema) as Record<string, unknown> },
        messages: [
          { role: 'system', content: prompt },
          {
            role: 'user',
            content: [
              { type: 'text', text: `Transcribe this phone call${input.durationSec ? ` (about ${Math.round(input.durationSec)} seconds long)` : ''}. Return the JSON only.` },
              { type: 'input_audio', input_audio: { data: audio.toString('base64'), format: input.format } },
            ],
          },
        ],
      });
      const parsed = RawTranscriptSchema.safeParse(extractJson(res.text));
      if (!parsed.success) throw new LlmError('malformed', `Transcription result did not match the expected format: ${parsed.error.issues[0]?.message}`);
      return parsed.data;
    },
  };
}
