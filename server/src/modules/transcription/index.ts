import { geminiAudioProvider } from './geminiAudio';
import type { TranscriptionProvider } from './types';

/** Speech-to-text always runs on Gemini, with the same GEMINI_API_KEY as every other AI step. */
export function getTranscriber(): TranscriptionProvider {
  return geminiAudioProvider();
}

export * from './types';
