/**
 * Runs every sample call through the real pipeline and compares the AI decision with the expected one.
 *   npm run test:samples                 # sample transcripts (skips speech-to-text)
 *   npm run test:samples -- --audio      # full pipeline from the sample audio
 *   npm run test:samples -- --both
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { config } from '../config';
import { runPipeline } from '../pipeline';
import { deleteCall, getCall, newId, paths, saveCall } from '../store';
import type { CallRecord } from '../types';

const args = process.argv.slice(2);
const modes: ('transcript' | 'audio')[] = args.includes('--both') ? ['transcript', 'audio'] : args.includes('--audio') ? ['audio'] : ['transcript'];
const only = args.find((a) => a.startsWith('--only='))?.split('=')[1];

const index: any[] = JSON.parse(await fs.readFile(path.join(config.samplesDir, 'index.json'), 'utf8'));
const rows: any[] = [];
const noBookingFor = (sample: any) => args.includes('--no-booking') || !sample.booking;
for (const mode of modes) {
  for (const s of index.filter((x) => !only || x.id.includes(only))) {
    const sample = JSON.parse(await fs.readFile(path.join(config.samplesDir, `${s.id}.json`), 'utf8'));
    const id = newId();
    const audioFile = `${id}.mp3`;
    await fs.copyFile(path.join(config.samplesDir, sample.audioFile), path.join(paths.audioDir, audioFile));
    const now = new Date().toISOString();
    const rec: CallRecord = {
      id, createdAt: now, updatedAt: now, source: 'sample', isSample: true, sampleId: s.id, sampleExpected: s.expected,
      useSampleTranscript: mode === 'transcript', fileName: `TEST ${s.id}.mp3`, mimeType: 'audio/mpeg', sizeBytes: 0,
      durationSec: s.durationSec, audioFile, audioDeleted: false, status: 'uploaded', stage: 'uploading',
      stages: [{ stage: 'uploading', startedAt: now, endedAt: now, ok: true }], reviewHistory: [],
      booking: args.includes('--no-booking') ? undefined : sample.booking ?? undefined,
    };
    await saveCall(rec);
    const t0 = Date.now();
    await runPipeline(id);
    const done = (await getCall(id))!;
    const a = done.analysis;
    const roleOk = done.transcript ? done.transcript.segments.filter((x) => x.role !== 'UNKNOWN').length : 0;
    const row = {
      mode,
      sample: s.id,
      expected: s.expected,
      got: a?.decision ?? `ERROR: ${done.error?.message}`,
      aiRaw: a?.aiOriginal.responsibility.responsible_party,
      ok: a?.decision === s.expected,
      confidence: a?.result.overall_confidence,
      rootCause: a?.result.cancellation_analysis.root_cause_category,
      rootCauseOk: a ? (sample.expectedRootCauses ?? []).includes(a.result.cancellation_analysis.root_cause_category) : false,
      initiatedBy: a?.result.cancellation_analysis.cancellation_initiated_by,
      rootParty: a?.result.cancellation_analysis.root_cause_party,
      oldRule: a?.existingRule.penalisedParty,
      corrected: a?.existingRule.differsFromNew,
      suggestedBy: a?.result.cancellation_analysis.cancellation_suggestion_by,
      suggestedOk: !sample.expectedSuggestion || a?.result.cancellation_analysis.cancellation_suggestion_by === sample.expectedSuggestion,
      cancelledBy: a?.result.cancellation_analysis.actual_cancellation_by,
      cancelledConfirmed: a?.result.cancellation_analysis.actual_cancellation_confirmed,
      // Without a booking record, "I will cancel" / "I am cancelling" is not proof the cancellation happened:
      // the right answer is "not confirmed" (UNKNOWN, or the named party with confirmed != YES).
      cancelledOk: noBookingFor(sample)
        ? a?.result.cancellation_analysis.actual_cancellation_confirmed !== 'YES' && ['UNKNOWN', sample.expectedActual].includes(a?.result.cancellation_analysis.actual_cancellation_by)
        : a?.result.cancellation_analysis.actual_cancellation_by === sample.expectedActual,
      penalty: a?.result.penalty_recommendation.recommended_party,
      penaltyStatus: a?.penaltyEligibility?.status,
      penaltyStatusExpected: noBookingFor(sample) && sample.expectedPenaltyStatus === 'ELIGIBLE' ? 'PENDING_VERIFICATION' : sample.expectedPenaltyStatus,
      policyRules: a?.penaltyEligibility?.validPolicyRules.join(','),
      speakersAgree: a?.speakerChecks.every((c) => c.agrees),
      evidenceVerified: a ? `${a.evidenceChecks.filter((c) => c.verified).length}/${a.evidenceChecks.length}` : '-',
      speakers: done.transcript?.speakers.map((x) => `${x.label}=${x.role}`).join(' '),
      segments: done.transcript?.segments.length,
      rolesAssigned: roleOk,
      notes: a?.validationNotes.join(' | '),
      seconds: Math.round((Date.now() - t0) / 1000),
      model: a?.model,
      tokens: (done.usage ?? []).reduce((a, u) => a + u.inputTokens + u.outputTokens, 0),
      stageSec: Object.fromEntries((done.usage ?? []).map((u) => [u.stage, Math.round(u.ms / 100) / 10])),
    };
    (row as any).penaltyOk = !row.penaltyStatusExpected || row.penaltyStatus === row.penaltyStatusExpected;
    rows.push(row);
    console.log(`${row.ok ? 'PASS' : 'FAIL'} [${mode}] ${s.id}: expected ${s.expected}, got ${row.got} | initiated ${row.initiatedBy} | root-cause party ${row.rootParty} | old rule penalises ${row.oldRule}${row.corrected ? ' (CORRECTED)' : ''} | cause ${row.rootCause}${row.rootCauseOk ? '' : ' (?)'} | suggested ${row.suggestedBy}${row.suggestedOk ? '' : ' (?)'} | pressed ${row.cancelledBy}/${row.cancelledConfirmed}${row.cancelledOk ? '' : ' (?)'} | penalty ${row.penalty} [${row.penaltyStatus}${(row as any).penaltyOk ? '' : ` (?) expected ${row.penaltyStatusExpected}`}${row.policyRules ? ' ' + row.policyRules : ''}] | conf ${row.confidence} | evidence ${row.evidenceVerified} | speakers agree ${row.speakersAgree} | ${row.seconds}s ${row.tokens} tokens`);
    if (!args.includes('--keep')) await deleteCall(id, 'test run cleanup');
  }
}
const pass = rows.filter((r) => r.ok).length;
const tokens = rows.reduce((a, r) => a + (r.tokens ?? 0), 0);
const secs = rows.map((r) => r.seconds).sort((a, b) => a - b);
console.log(`\n${pass}/${rows.length} decisions matched the expected outcome.`);
console.log(`Penalties the old rule would get wrong, now corrected: ${rows.filter((r) => r.corrected).length}/${rows.length}`);
console.log(`Root cause in expected set: ${rows.filter((r) => r.rootCauseOk).length}/${rows.length} | suggested-by correct: ${rows.filter((r) => r.suggestedOk).length}/${rows.length} | pressed-cancel correct: ${rows.filter((r) => r.cancelledOk).length}/${rows.length}`);
console.log(`Penalty eligibility as expected: ${rows.filter((r) => r.penaltyOk).length}/${rows.length}`);
console.log(`Models: speech-to-text ${config.transcriptionModel} | speakers ${config.speakerModel} | analysis ${config.analysisModel}`);
console.log(`Average tokens per call: ${Math.round(tokens / Math.max(1, rows.length))} | median time ${secs[Math.floor(secs.length / 2)]}s | slowest ${secs[secs.length - 1]}s`);
const out = args.find((a) => a.startsWith('--out='))?.split('=')[1] ?? 'sample-test-results.json';
await fs.writeFile(path.join(config.dataDir, out), JSON.stringify(rows, null, 2));
process.exit(0);
