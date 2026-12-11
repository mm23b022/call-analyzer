import fs from 'node:fs/promises';
import path from 'node:path';
import { waitUntil } from '@vercel/functions';
import express, { type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import { config, publicConfig } from './config';
import { hasFfmpeg, looksLikeAudio, probeDuration } from './lib/audio';
import { recordReview, ReviewInput } from './modules/review';
import { isRunning, runPipeline } from './pipeline';
import { audit, deleteAudio, deleteCall, getCall, listCalls, newId, paths, readAudio, saveAudioFromPath, saveCall } from './store';
import type { BookingRecord, CallRecord } from './types';
import { checkGeminiKey } from './lib/gemini';

// The key check is cached for 5 minutes so health polling does not call Google every time.
let keyCache: { at: number; value: Awaited<ReturnType<typeof checkGeminiKey>> } | undefined;
async function keyStatus(fresh = false) {
  if (!fresh && keyCache && Date.now() - keyCache.at < 300_000) return keyCache.value;
  const value = await checkGeminiKey();
  keyCache = { at: Date.now(), value };
  return value;
}

const ALLOWED = ['.mp3', '.wav', '.m4a', '.webm', '.mp4', '.ogg'];

const upload = multer({
  dest: paths.tmpDir,
  limits: { fileSize: config.maxUploadMb * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (ALLOWED.includes(ext) || file.mimetype.startsWith('audio/')) cb(null, true);
    else cb(new Error(`Unsupported file type. Please upload MP3, WAV, M4A or WebM audio.`));
  },
});

function summary(rec: CallRecord) {
  return {
    id: rec.id,
    createdAt: rec.createdAt,
    fileName: rec.fileName,
    isSample: rec.isSample,
    status: rec.status,
    stage: rec.stage,
    durationSec: rec.durationSec,
    decision: rec.analysis?.decision ?? null,
    finalDecision: rec.review?.finalDecision ?? null,
  };
}

/** What the browser may see. Hides internal file names. */
function publicCall(rec: CallRecord) {
  const { audioFile, ...rest } = rec;
  return { ...rest, hasAudio: Boolean(audioFile) && !rec.audioDeleted, running: isRunning(rec.id) || rec.status === 'processing' };
}

/** Optional booking-system data sent with an upload (form fields). */
function parseBooking(body: any): BookingRecord | undefined {
  if (!body) return undefined;
  const fare = body.displayedFare !== undefined && body.displayedFare !== '' ? Number(body.displayedFare) : null;
  const pick = <T extends string>(v: unknown, ok: readonly T[]) => (typeof v === 'string' && (ok as readonly string[]).includes(v) ? (v as T) : undefined);
  const b: BookingRecord = {
    bookingId: typeof body.bookingId === 'string' && body.bookingId.trim() ? body.bookingId.trim().slice(0, 60) : undefined,
    displayedFare: fare !== null && Number.isFinite(fare) && fare >= 0 && fare < 100000 ? fare : null,
    rideAccepted: pick(body.rideAccepted, ['YES', 'NO', 'UNKNOWN'] as const),
    cancelledBy: pick(body.cancelledBy, ['CUSTOMER', 'DRIVER', 'PLATFORM', 'UNKNOWN'] as const),
  };
  return b.bookingId || b.displayedFare !== null || b.rideAccepted || b.cancelledBy ? b : undefined;
}

function auth(req: Request, res: Response, next: NextFunction) {
  if (!config.accessToken) return next();
  const header = req.headers.authorization?.replace(/^Bearer\s+/i, '') ?? (req.headers['x-access-token'] as string | undefined) ?? (req.query.token as string | undefined);
  if (header === config.accessToken) return next();
  res.status(401).json({ error: 'Access token required.' });
}

export function apiRouter() {
  const r = express.Router();
  r.use(express.json({ limit: '200kb' }));

  r.get('/health', async (_req, res) => {
    const key = await keyStatus();
    res.json({ ok: true, ffmpeg: await hasFfmpeg(), gemini: { keyValid: key.ok, message: key.message }, config: publicConfig() });
  });

  r.use(auth);

  r.get('/samples', async (_req, res) => {
    const index = JSON.parse(await fs.readFile(path.join(config.samplesDir, 'index.json'), 'utf8'));
    res.json(index);
  });

  // A sample recording's audio, so the UI can load it into the uploader like any other file.
  r.get('/samples/:sampleId/audio', async (req, res) => {
    const sid = req.params.sampleId.replace(/[^a-z0-9-]/gi, '');
    try {
      const sample = JSON.parse(await fs.readFile(path.join(config.samplesDir, `${sid}.json`), 'utf8'));
      res.setHeader('Content-Type', 'audio/mpeg');
      res.sendFile(path.join(config.samplesDir, path.basename(sample.audioFile)));
    } catch {
      res.status(404).json({ error: 'Sample not found.' });
    }
  });

  r.get('/calls', async (_req, res) => res.json((await listCalls()).map(summary)));

  r.get('/calls/:id', async (req, res) => {
    const rec = await getCall(req.params.id);
    if (!rec) return res.status(404).json({ error: 'Call not found.' });
    res.json(publicCall(rec));
  });

  r.get('/calls/:id/audio', async (req, res) => {
    const rec = await getCall(req.params.id);
    const audio = rec ? await readAudio(rec) : null;
    if (!rec || !audio) return res.status(404).json({ error: 'Audio not available.' });
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', audio.contentType);
    if (audio.path) return res.sendFile(audio.path);
    audio.stream!.on('error', () => {
      if (!res.headersSent) res.status(500).end();
    });
    audio.stream!.pipe(res);
  });

  // Step 1: upload
  r.post('/calls', (req, res) => {
    upload.single('audio')(req, res, async (err: unknown) => {
      if (err) {
        const msg = (err as any)?.code === 'LIMIT_FILE_SIZE' ? `File is too large. The limit is ${config.maxUploadMb} MB.` : (err as Error).message;
        return res.status(400).json({ error: msg });
      }
      const f = req.file;
      if (!f) return res.status(400).json({ error: 'Please choose an audio file.' });
      const cleanup = () => fs.rm(f.path, { force: true });
      const isAudio = await looksLikeAudio(f.path);
      if (isAudio === false) {
        await cleanup();
        return res.status(400).json({ error: 'This file does not contain readable audio.' });
      }
      const duration = (await probeDuration(f.path)) ?? (Number(req.body?.durationSec) || null);
      if (duration && duration > config.maxDurationSec) {
        await cleanup();
        return res.status(400).json({ error: `Recording is too long (${Math.round(duration / 60)} min). The limit is ${Math.round(config.maxDurationSec / 60)} min.` });
      }
      const id = newId();
      const booking = parseBooking(req.body);
      const ext = path.extname(f.originalname).toLowerCase() || '.mp3';
      const audioFile = `${id}${ext}`;
      await saveAudioFromPath(audioFile, f.path, f.mimetype);
      await cleanup();
      const now = new Date().toISOString();
      const rec: CallRecord = {
        id,
        createdAt: now,
        updatedAt: now,
        source: 'upload',
        isSample: false,
        fileName: f.originalname.slice(0, 200),
        mimeType: f.mimetype,
        sizeBytes: f.size,
        durationSec: duration,
        audioFile,
        audioDeleted: false,
        status: 'uploaded',
        stage: 'uploading',
        stages: [{ stage: 'uploading', startedAt: now, endedAt: now, ok: true }],
        reviewHistory: [],
        booking,
      };
      await saveCall(rec);
      await audit({ action: 'uploaded', callId: id, sizeBytes: f.size });
      res.status(201).json(publicCall(rec));
    });
  });

  // Load a sample call (clearly marked as sample data)
  r.post('/calls/from-sample/:sampleId', async (req, res) => {
    const sid = req.params.sampleId.replace(/[^a-z0-9-]/gi, '');
    let sample: any;
    try {
      sample = JSON.parse(await fs.readFile(path.join(config.samplesDir, `${sid}.json`), 'utf8'));
    } catch {
      return res.status(404).json({ error: 'Sample not found.' });
    }
    const id = newId();
    const audioFile = `${id}.mp3`;
    const sampleAudioPath = path.join(config.samplesDir, sample.audioFile);
    await saveAudioFromPath(audioFile, sampleAudioPath, 'audio/mpeg');
    const now = new Date().toISOString();
    const rec: CallRecord = {
      id,
      createdAt: now,
      updatedAt: now,
      source: 'sample',
      isSample: true,
      sampleId: sid,
      sampleExpected: sample.expected,
      useSampleTranscript: req.body?.mode === 'transcript',
      fileName: `SAMPLE – ${sample.title}.mp3`,
      mimeType: 'audio/mpeg',
      sizeBytes: (await fs.stat(sampleAudioPath)).size,
      durationSec: sample.durationSec,
      audioFile,
      audioDeleted: false,
      status: 'uploaded',
      stage: 'uploading',
      stages: [{ stage: 'uploading', startedAt: now, endedAt: now, ok: true, note: 'Sample recording' }],
      reviewHistory: [],
      booking: req.body?.withBooking === false ? undefined : sample.booking ?? undefined,
    };
    await saveCall(rec);
    res.status(201).json(publicCall(rec));
  });

  // Steps 2–5: start the pipeline (runs in the background; poll GET /calls/:id)
  r.post('/calls/:id/analyze', async (req, res) => {
    const rec = await getCall(req.params.id);
    if (!rec) return res.status(404).json({ error: 'Call not found.' });
    const activeRun = rec.status === 'processing' && Date.now() - new Date(rec.updatedAt).getTime() < 5 * 60_000;
    if (isRunning(rec.id) || activeRun) return res.status(409).json({ error: 'Analysis is already running.' });
    if (!config.geminiKey) return res.status(503).json({ error: 'The server has no GEMINI_API_KEY. Add it to .env and restart.' });
    if (!rec.useSampleTranscript && (!rec.audioFile || rec.audioDeleted)) return res.status(410).json({ error: 'The audio was deleted, so this call cannot be analysed again.' });
    waitUntil(runPipeline(rec.id));
    res.status(202).json({ ok: true });
  });

  // Human review: confirm or override. Records the decision only; no penalty is executed.
  r.post('/calls/:id/review', async (req, res) => {
    const rec = await getCall(req.params.id);
    if (!rec) return res.status(404).json({ error: 'Call not found.' });
    if (rec.status !== 'done' || !rec.analysis) return res.status(409).json({ error: 'The call has not been analysed yet.' });
    const parsed = ReviewInput.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid review.' });
    try {
      const review = await recordReview(rec, parsed.data);
      res.json({ review, note: review.penaltyHeld ? 'Decision recorded. The penalty is on hold until the booking and policy are verified.' : 'Decision recorded. No penalty has been applied automatically.' });
    } catch (e) {
      res.status(400).json({ error: (e as Error).message });
    }
  });

  r.delete('/calls/:id/audio', async (req, res) => {
    const rec = await getCall(req.params.id);
    if (!rec) return res.status(404).json({ error: 'Call not found.' });
    await deleteAudio(rec);
    await saveCall(rec);
    await audit({ action: 'audio_deleted_by_user', callId: rec.id });
    res.json(publicCall(rec));
  });

  r.delete('/calls/:id', async (req, res) => {
    if (isRunning(req.params.id)) return res.status(409).json({ error: 'Wait for the analysis to finish before deleting.' });
    const ok = await deleteCall(req.params.id, 'deleted by user');
    if (!ok) return res.status(404).json({ error: 'Call not found.' });
    res.json({ ok: true });
  });

  return r;
}
