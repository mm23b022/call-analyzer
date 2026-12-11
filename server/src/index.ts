import { createApp } from './app';
import { ignoredLegacySettings, config } from './config';
import { hasFfmpeg } from './lib/audio';
import { checkGeminiKey } from './lib/gemini';
import { sweepRetention } from './store';

const app = createApp();

app.listen(config.port, async () => {
  console.log(`Call analysis server on http://localhost:${config.port}`);
  console.log(`  all AI steps use the Gemini API (${config.geminiBaseUrl}) with GEMINI_API_KEY`);
  console.log(`  speech-to-text: ${config.transcriptionModel}; speakers: ${config.speakerModel}; analysis: ${config.analysisModel}`);
  const legacy = ignoredLegacySettings();
  if (legacy.length) console.warn(`  NOTE: ignored old settings (only GEMINI_API_KEY and Gemini models are used now): ${legacy.join(', ')}`);
  const key = await checkGeminiKey();
  if (!key.ok) console.warn(`  WARNING: ${key.message}`);
  else console.log(`  ${key.message}`);
  if (!(await hasFfmpeg())) console.warn('  WARNING: ffmpeg/ffprobe not found. Install it for duration checks and audio conversion.');
  const n = await sweepRetention();
  if (n) console.log(`  retention: deleted ${n} old call(s)`);
  setInterval(() => sweepRetention().catch((e) => console.error('[retention]', e.message)), 3600_000).unref();
});
