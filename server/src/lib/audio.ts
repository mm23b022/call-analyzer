import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const run = promisify(execFile);

let ffmpegOk: boolean | null = null;
export async function hasFfmpeg() {
  if (ffmpegOk !== null) return ffmpegOk;
  try {
    await run('ffprobe', ['-version']);
    await run('ffmpeg', ['-version']);
    ffmpegOk = true;
  } catch {
    ffmpegOk = false;
  }
  return ffmpegOk;
}

export async function probeDuration(file: string): Promise<number | null> {
  if (!(await hasFfmpeg())) return null;
  try {
    const { stdout } = await run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file]);
    const n = Number(stdout.trim());
    return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
  } catch {
    return null;
  }
}

/** True if ffprobe finds at least one audio stream (guards against fake/broken files). */
export async function looksLikeAudio(file: string): Promise<boolean | null> {
  if (!(await hasFfmpeg())) return null;
  try {
    const { stdout } = await run('ffprobe', ['-v', 'error', '-select_streams', 'a', '-show_entries', 'stream=codec_type', '-of', 'csv=p=0', file]);
    return stdout.includes('audio');
  } catch {
    return false;
  }
}

/** Mono 16 kHz MP3 — small and accepted by every transcription provider. */
export async function toSpeechMp3(file: string): Promise<{ path: string; cleanup: () => Promise<void> }> {
  const out = path.join(os.tmpdir(), `ca-${Date.now()}-${Math.random().toString(36).slice(2)}.mp3`);
  await run('ffmpeg', ['-y', '-loglevel', 'error', '-i', file, '-ac', '1', '-ar', '16000', '-b:a', '48k', out]);
  return { path: out, cleanup: () => fs.rm(out, { force: true }) };
}

export function formatFromName(name: string) {
  const ext = path.extname(name).toLowerCase().replace('.', '');
  return ext === 'm4a' ? 'm4a' : ext === 'webm' ? 'webm' : ext === 'wav' ? 'wav' : 'mp3';
}
