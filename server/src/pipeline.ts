import fs from 'node:fs/promises';
import path from 'node:path';
import { config } from './config';
import { formatFromName, hasFfmpeg, toSpeechMp3 } from './lib/audio';
import { LlmError, withUsage } from './lib/gemini';
import { finaliseDecision, requestAnalysis } from './modules/analysis/analyze';
import { identifySpeakers } from './modules/speakers';
import { getTranscriber } from './modules/transcription';
import { audit, deleteAudio, getCall, saveCall, withLocalAudioFile } from './store';
import type { CallRecord, Segment, Stage, StageUsage, Transcript } from './types';

const running = new Set<string>();

/** Runs one stage and records which models it used, tokens, cost and time. */
async function tracked<T>(rec: CallRecord, stage: Stage, fn: () => Promise<T>): Promise<T> {
  const t0 = Date.now();
  const { value, usage } = await withUsage(fn);
  const entry: StageUsage = {
    stage,
    models: [...new Set(usage.map((u) => u.model))],
    calls: usage.length,
    inputTokens: usage.reduce((a, u) => a + u.inputTokens, 0),
    outputTokens: usage.reduce((a, u) => a + u.outputTokens, 0),
    costUsd: usage.reduce((a, u) => a + u.costUsd, 0),
    ms: Date.now() - t0,
  };
  rec.usage = [...(rec.usage ?? []).filter((u) => u.stage !== stage), entry];
  return value;
}

async function enter(rec: CallRecord, stage: Stage, note?: string) {
  const now = new Date().toISOString();
  const prev = rec.stages[rec.stages.length - 1];
  if (prev && !prev.endedAt) {
    prev.endedAt = now;
    prev.ok = true;
  }
  rec.stage = stage;
  if (stage !== 'done') rec.stages.push({ stage, startedAt: now, note });
  await saveCall(rec);
}

async function loadSampleTranscript(rec: CallRecord): Promise<Omit<Transcript, 'speakers' | 'warnings'>> {
  const sample = JSON.parse(await fs.readFile(path.join(config.samplesDir, `${rec.sampleId}.json`), 'utf8'));
  // Hide the true roles: label voices S1/S2 in order of appearance so the speaker module still has to work them out.
  const order: string[] = [];
  const segments: Segment[] = sample.transcript.segments.map((s: any, i: number) => {
    if (!order.includes(s.role)) order.push(s.role);
    return { id: i + 1, start: s.start, end: s.end, speakerLabel: `S${order.indexOf(s.role) + 1}`, role: 'UNKNOWN', text: s.text };
  });
  return {
    language: sample.transcript.language,
    segments,
    quality: { overall: sample.transcript.quality.overall, notes: sample.transcript.quality.notes, cutOff: sample.transcript.quality.notes.some((n: string) => /cut|drop/i.test(n)) },
    provider: 'sample',
    model: 'written script (sample)',
    isSampleTranscript: true,
  };
}

async function transcribe(rec: CallRecord): Promise<Omit<Transcript, 'speakers' | 'warnings'>> {
  return withLocalAudioFile(rec, async (file) => {
    const provider = getTranscriber();
    let input = { path: file, format: formatFromName(rec.fileName), durationSec: rec.durationSec };
    let cleanup: (() => Promise<void>) | null = null;
    if (await hasFfmpeg()) {
      const conv = await toSpeechMp3(file);
      input = { ...input, path: conv.path, format: 'mp3' };
      cleanup = conv.cleanup;
    }
    try {
      const raw = await provider.transcribe(input);
      const segments: Segment[] = raw.segments
        .filter((s) => s.text.trim())
        .sort((a, b) => a.start - b.start)
        .map((s, i) => ({ id: i + 1, start: Math.max(0, s.start), end: Math.max(s.start, s.end), speakerLabel: s.speaker || 'S?', role: 'UNKNOWN', text: s.text.trim(), overlap: s.overlap, unclear: s.unclear }));
      if (!segments.length) throw new Error('No speech was found in the recording.');
      return {
        language: raw.language,
        segments,
        quality: { overall: raw.quality.overall, notes: raw.quality.notes, cutOff: raw.call_cut_off },
        provider: provider.name,
        model: provider.model,
      };
    } finally {
      await cleanup?.();
    }
  });
}

/** Runs the full pipeline for one call. Each stage is saved so the UI can show progress. */
export async function runPipeline(id: string) {
  if (running.has(id)) return;
  const rec = await getCall(id);
  if (!rec) return;
  running.add(id);
  rec.status = 'processing';
  rec.error = undefined;
  rec.stages = rec.stages.filter((s) => s.stage === 'uploading');
  rec.transcript = undefined;
  rec.analysis = undefined;
  rec.usage = [];
  try {
    await enter(rec, 'transcribing', rec.useSampleTranscript ? 'Using the sample transcript (speech-to-text skipped)' : undefined);
    const base = await tracked(rec, 'transcribing', () => (rec.useSampleTranscript ? loadSampleTranscript(rec) : transcribe(rec)));

    await enter(rec, 'identifying_speakers');
    const sp = await tracked(rec, 'identifying_speakers', () => identifySpeakers(base.segments));
    const warnings = [...sp.warnings];
    if (base.quality.overall === 'poor') warnings.push('Audio quality is poor.');
    if (base.quality.cutOff) warnings.push('The call seems to end suddenly.');
    if (base.segments.some((s) => s.overlap)) warnings.push('Some speech overlaps.');
    rec.transcript = { ...base, segments: sp.segments, speakers: sp.speakers, warnings };

    await enter(rec, 'analysing');
    const answer = await tracked(rec, 'analysing', () => requestAnalysis(rec.transcript!, rec.booking));

    await enter(rec, 'generating_decision');
    rec.analysis = finaliseDecision(answer, rec.transcript, rec.booking);

    await enter(rec, 'done');
    rec.status = 'done';
    if (config.deleteAudioAfterAnalysis && !rec.isSample) {
      await deleteAudio(rec);
      await audit({ action: 'audio_deleted_after_analysis', callId: id });
    }
    await saveCall(rec);
    await audit({ action: 'analysed', callId: id, decision: rec.analysis.decision, rootCause: rec.analysis.result.cancellation_analysis.root_cause_category, initiatedBy: rec.analysis.result.cancellation_analysis.cancellation_initiated_by, oldRulePenalised: rec.analysis.existingRule.penalisedParty, corrected: rec.analysis.existingRule.differsFromNew, confidence: rec.analysis.result.overall_confidence, forcedReview: rec.analysis.forcedReview, model: rec.analysis.model });
  } catch (e) {
    const err = e as Error;
    const last = rec.stages[rec.stages.length - 1];
    if (last && !last.endedAt) {
      last.endedAt = new Date().toISOString();
      last.ok = false;
    }
    rec.status = 'error';
    rec.error = { stage: rec.stage, message: err.message, kind: err instanceof LlmError ? err.kind : undefined };
    await saveCall(rec);
    await audit({ action: 'analysis_failed', callId: id, stage: rec.stage, kind: rec.error.kind });
  } finally {
    running.delete(id);
  }
}

export const isRunning = (id: string) => running.has(id);
