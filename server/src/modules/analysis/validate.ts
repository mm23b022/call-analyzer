import fs from 'node:fs';
import { config } from '../../config';
import { overlapRatio, parseTimestamp } from '../../lib/text';
import type { BookingRecord, Decision, Segment, Transcript } from '../../types';
import type { Analysis, EvidenceCheckResult, PenaltyEligibilityCheck, SpeakerCheck } from './schema';

const PARTY_TO_DECISION: Record<Analysis['responsibility']['responsible_party'], Decision> = {
  DRIVER: 'DRIVER_RESPONSIBLE',
  CUSTOMER: 'CUSTOMER_RESPONSIBLE',
  NEITHER: 'NEITHER_RESPONSIBLE',
  UNKNOWN: 'HUMAN_REVIEW_REQUIRED',
};

/** Penalties that follow a final (human) decision. */
export function penaltiesFor(decision: Decision) {
  return { customer: decision === 'CUSTOMER_RESPONSIBLE', driver: decision === 'DRIVER_RESPONSIBLE' };
}

type Ev = { speaker: string; timestamp: string; original_statement: string };

function checkOne(ev: Ev, segments: Segment[]) {
  const t = parseTimestamp(ev.timestamp);
  if (t === null) return { verified: false, matchedSegmentId: null, reason: 'Timestamp could not be read.' };
  const near = segments.filter((s) => t >= s.start - 2.5 && t <= s.end + 2.5);
  const pool = near.length ? near : segments;
  let best = null as { seg: Segment; score: number } | null;
  for (const seg of pool) {
    const next = segments.find((x) => x.id === seg.id + 1 && x.speakerLabel === seg.speakerLabel);
    const score = Math.max(overlapRatio(ev.original_statement, seg.text), next ? overlapRatio(ev.original_statement, `${seg.text} ${next.text}`) : 0);
    if (!best || score > best.score) best = { seg, score };
  }
  best = best as { seg: Segment; score: number } | null;
  if (!best || best.score < 0.6) return { verified: false, matchedSegmentId: best?.seg.id ?? null, reason: 'Quoted words were not found at this time in the transcript.' };
  if (!near.includes(best.seg)) return { verified: false, matchedSegmentId: best.seg.id, reason: 'Quote found, but at a different time.' };
  if (best.seg.role !== 'UNKNOWN' && ev.speaker !== 'UNKNOWN' && best.seg.role !== ev.speaker) return { verified: false, matchedSegmentId: best.seg.id, reason: `Quote found, but it was said by the ${best.seg.role.toLowerCase()}.` };
  return { verified: true, matchedSegmentId: best.seg.id, reason: 'Matches the transcript.' };
}

/** Checks every quoted statement against the transcript (time, words and speaker). */
export function checkEvidence(a: Analysis, segments: Segment[]): EvidenceCheckResult[] {
  return [
    ...a.responsibility.supporting_evidence.map((ev, index) => ({ list: 'supporting' as const, index, ...checkOne(ev, segments) })),
    ...a.responsibility.contradictory_evidence.map((ev, index) => ({ list: 'contradictory' as const, index, ...checkOne(ev, segments) })),
  ];
}

/** Compares the model's speaker roles with the speaker-identification step. */
export function checkSpeakers(a: Analysis, t: Transcript): SpeakerCheck[] {
  const ids: Record<string, Analysis['speaker_identification']['speaker_1'] | null> = {
    S1: a.speaker_identification.speaker_1,
    S2: a.speaker_identification.speaker_2,
    S3: a.speaker_identification.speaker_3,
  };
  return t.speakers.map((s) => {
    const m = ids[s.label];
    const analysisRole = m?.role ?? 'UNKNOWN';
    return { label: s.label, transcriptRole: s.role, analysisRole, agrees: analysisRole === s.role };
  });
}

/**
 * Server-side safety checks on the model's answer. Never trusts the model blindly:
 * - the dashboard outcome follows responsibility.responsible_party,
 * - the penalty may only name the responsible party (or NONE / UNKNOWN),
 * - quotes must be traceable to the transcript,
 * - low confidence, unclear or disputed speaker roles, or untraceable evidence → UNKNOWN / human review.
 */
export function enforceRules(a: Analysis, t: Transcript, booking?: BookingRecord, policy?: string) {
  const notes: string[] = [];
  const r: Analysis = structuredClone(a);
  const clamp = (n: number) => Math.max(0, Math.min(1, n > 1 && n <= 100 ? n / 100 : n));
  r.overall_confidence = clamp(r.overall_confidence);
  for (const k of ['speaker_1', 'speaker_2', 'speaker_3'] as const) {
    const sp = r.speaker_identification[k];
    if (sp) sp.confidence = clamp(sp.confidence);
  }

  const checks = checkEvidence(r, t.segments);
  const support = checks.filter((c) => c.list === 'supporting');
  const verified = support.filter((c) => c.verified).length;
  if (checks.some((c) => !c.verified)) notes.push(`${checks.filter((c) => !c.verified).length} of ${checks.length} quoted statement(s) could not be matched to the transcript.`);

  const speakerChecks = checkSpeakers(r, t);
  const disagree = speakerChecks.filter((s) => !s.agrees && s.transcriptRole !== 'UNKNOWN' && s.analysisRole !== 'UNKNOWN');
  if (disagree.length) notes.push(`The analysis and the speaker step disagree about who is who (${disagree.map((d) => `${d.label}: ${d.transcriptRole.toLowerCase()} vs ${d.analysisRole.toLowerCase()}`).join(', ')}).`);

  // The root cause decides the outcome. The recommended party may only be the root-cause party, or UNKNOWN.
  const ca = r.cancellation_analysis;
  const reasons: string[] = [];
  if (r.responsibility.responsible_party !== 'UNKNOWN' && r.responsibility.responsible_party !== ca.root_cause_party) {
    notes.push(`The recommended party (${r.responsibility.responsible_party}) did not match the root cause party (${ca.root_cause_party}).`);
    reasons.push('The AI answer was inconsistent about who caused the cancellation.');
  }
  const party = r.responsibility.responsible_party;
  if (party !== 'UNKNOWN') {
    if (r.overall_confidence < config.confidenceThreshold) reasons.push(`AI confidence ${Math.round(r.overall_confidence * 100)}% is below the ${Math.round(config.confidenceThreshold * 100)}% threshold.`);
    if (verified === 0) reasons.push('None of the supporting evidence could be matched to the transcript.');
    const unknownRoles = t.speakers.some((s) => s.role === 'UNKNOWN') || t.warnings.some((w) => w.startsWith('Only one voice'));
    if (unknownRoles) reasons.push('Customer and driver could not be reliably told apart.');
    if (disagree.length) reasons.push('Speaker roles are disputed.');
  }

  let forced = false;
  if (reasons.length) {
    forced = true;
    notes.push(`Changed responsible party ${party} to UNKNOWN: ${reasons.join(' ')}`);
    r.responsibility.responsible_party = 'UNKNOWN';
    r.responsibility.missing_information = [...r.responsibility.missing_information, ...reasons];
  }

  // Penalty must follow the responsible party
  const finalParty = r.responsibility.responsible_party;
  const allowed = finalParty === 'DRIVER' || finalParty === 'CUSTOMER' ? [finalParty, 'NONE'] : finalParty === 'NEITHER' ? ['NONE'] : ['UNKNOWN'];
  if (!allowed.includes(r.penalty_recommendation.recommended_party)) {
    if (!forced) notes.push(`Penalty party ${r.penalty_recommendation.recommended_party} did not fit the responsible party and was corrected.`);
    r.penalty_recommendation.recommended_party = allowed[0] as Analysis['penalty_recommendation']['recommended_party'];
    if (finalParty === 'UNKNOWN') r.penalty_recommendation.recommended_action = 'No penalty. Send to a human reviewer.';
    if (finalParty === 'NEITHER') r.penalty_recommendation.recommended_action = 'No penalty for either party.';
  }
  if (finalParty === 'UNKNOWN') r.penalty_recommendation.human_review_required = true;

  // Penalty eligibility is decided separately from who caused it: a penalty needs a verified booking and a real policy rule.
  const eligibility = checkPenaltyEligibility(r, booking, policy);
  if (eligibility.invalidPolicyRules.length) notes.push(`Cited policy rule(s) not found in the policy: ${eligibility.invalidPolicyRules.join(', ')}.`);
  if (eligibility.status !== 'ELIGIBLE' && (r.penalty_recommendation.recommended_party === 'CUSTOMER' || r.penalty_recommendation.recommended_party === 'DRIVER')) {
    notes.push(`Penalty for the ${r.penalty_recommendation.recommended_party.toLowerCase()} held: ${eligibility.verificationNeeded.join(' ')}`);
    r.penalty_recommendation.recommended_party = 'NONE';
    r.penalty_recommendation.recommended_action = 'No penalty for now, pending verification.';
    r.penalty_recommendation.policy_verification_required = true;
  }
  if (eligibility.status === 'ELIGIBLE' && (finalParty === 'CUSTOMER' || finalParty === 'DRIVER') && r.penalty_recommendation.recommended_party !== finalParty) {
    notes.push(`Booking and policy checks passed, so the penalty recommendation was set to the ${finalParty.toLowerCase()} (still needs human confirmation).`);
    r.penalty_recommendation.recommended_party = finalParty;
    r.penalty_recommendation.recommended_action = `Penalty for the ${finalParty.toLowerCase()}, after human review confirms it.`;
  }
  r.penalty_eligibility.status = eligibility.status;
  r.penalty_eligibility.verification_needed = eligibility.verificationNeeded;

  const decision = PARTY_TO_DECISION[finalParty];
  const customerPenalty = r.penalty_recommendation.recommended_party === 'CUSTOMER';
  const driverPenalty = r.penalty_recommendation.recommended_party === 'DRIVER';
  return {
    existingRule: existingRuleOutcome(r, booking, customerPenalty, driverPenalty, decision, eligibility),
    penaltyEligibility: eligibility,
    result: r,
    decision,
    customerPenalty,
    driverPenalty,
    humanReviewRequired: decision === 'HUMAN_REVIEW_REQUIRED',
    reviewReasons: decision === 'HUMAN_REVIEW_REQUIRED' ? (reasons.length ? reasons : r.responsibility.missing_information.length ? r.responsibility.missing_information : ['The call does not establish who caused the cancellation.']) : [],
    checks,
    speakerChecks,
    notes,
    forced,
  };
}

/**
 * The current NURA rule: whoever presses Cancel gets the penalty. Shown next to the new
 * recommendation so reviewers can see where the old rule would have been unfair. Never used to decide.
 */
function existingRuleOutcome(r: Analysis, booking: BookingRecord | undefined, customerPenalty: boolean, driverPenalty: boolean, decision: Decision, elig: PenaltyEligibilityCheck): ValidatedExisting {
  let penalisedParty: ValidatedExisting['penalisedParty'] = 'UNKNOWN';
  let source: ValidatedExisting['source'] = 'UNKNOWN';
  if (booking?.cancelledBy === 'CUSTOMER' || booking?.cancelledBy === 'DRIVER') {
    penalisedParty = booking.cancelledBy;
    source = 'BOOKING_RECORD';
  } else {
    const by = r.cancellation_analysis.actual_cancellation_by;
    if ((by === 'CUSTOMER' || by === 'DRIVER') && r.cancellation_analysis.actual_cancellation_confirmed === 'YES') {
      penalisedParty = by;
      source = 'CALL';
    }
  }
  const newParty = customerPenalty ? 'CUSTOMER' : driverPenalty ? 'DRIVER' : elig.pendingParty ?? 'NONE';
  const differsFromNew = penalisedParty !== 'UNKNOWN' && penalisedParty !== newParty;
  const name = (p: string) => p.toLowerCase();
  let note: string;
  if (penalisedParty === 'UNKNOWN') note = 'It is not known who pressed Cancel, so the old rule cannot be applied.';
  else if (!differsFromNew && elig.status === 'PENDING_VERIFICATION') note = `The old rule would also penalise the ${name(penalisedParty)}. The new system agrees the ${name(penalisedParty)} caused it, but holds the penalty until it is verified.`;
  else if (!differsFromNew) note = `The old rule would also penalise the ${name(penalisedParty)}. Here that matches who caused the cancellation.`;
  else if (decision === 'HUMAN_REVIEW_REQUIRED') note = `The old rule would penalise the ${name(penalisedParty)} just for pressing Cancel. The new system holds any penalty until a person reviews the call.`;
  else if (newParty === 'NONE') note = `The old rule would penalise the ${name(penalisedParty)} for pressing Cancel, but neither party caused this cancellation.`;
  else note = `The old rule would penalise the ${name(penalisedParty)} for pressing Cancel, but the ${name(newParty)} caused the cancellation. This penalty would be corrected${elig.status === 'PENDING_VERIFICATION' ? ' (any penalty for the ' + name(newParty) + ' is held until verified)' : ''}.`;
  return { penalisedParty, source, differsFromNew, note };
}
type ValidatedExisting = import('./schema').ValidatedAnalysis['existingRule'];

let policyCache: string | undefined;
function policyText(given?: string) {
  if (given) return given;
  try {
    policyCache ??= fs.readFileSync(config.policyFile, 'utf8');
  } catch {
    policyCache = '';
  }
  return policyCache;
}

/**
 * Penalty eligibility, kept separate from conversational responsibility.
 * A penalty may be recommended only when the responsible party is CUSTOMER or DRIVER AND:
 * - a booking record shows the ride was accepted,
 * - the booking record shows the cancellation actually happened (who cancelled is known),
 * - at least one cited policy rule exists in the policy file and the model marks it ELIGIBLE.
 * Otherwise the penalty is held as PENDING_VERIFICATION. A missing booking never changes who caused it.
 */
export function checkPenaltyEligibility(r: Analysis, booking?: BookingRecord, policy?: string): PenaltyEligibilityCheck {
  const party = r.responsibility.responsible_party;
  const ids = new Set([...policyText(policy).matchAll(/^\s*-\s*([A-Z]\d+)\./gm)].map((m) => m[1]));
  const cited = [...new Set(r.penalty_eligibility.policy_rules.map((x) => x.trim().toUpperCase().replace(/^RULE\s*/, '')))];
  const validPolicyRules = cited.filter((x) => ids.has(x));
  const invalidPolicyRules = cited.filter((x) => !ids.has(x));
  const hasBooking = !!booking && (booking.displayedFare != null || !!booking.bookingId || !!booking.rideAccepted || !!booking.cancelledBy);
  const accepted = booking?.rideAccepted === 'YES';
  const cancelLogged = !!booking?.cancelledBy && booking.cancelledBy !== 'UNKNOWN';
  const bookingVerified = hasBooking && accepted && cancelLogged;
  if (party !== 'CUSTOMER' && party !== 'DRIVER') {
    return { status: 'NOT_APPLICABLE', pendingParty: null, bookingVerified, validPolicyRules, invalidPolicyRules, verificationNeeded: [] };
  }
  const need: string[] = [];
  if (!hasBooking) need.push('No booking record: check that the ride was accepted and who actually cancelled.');
  else {
    if (!accepted) need.push('Booking record does not show the ride was accepted.');
    if (!cancelLogged) need.push('Booking record does not show who actually cancelled.');
  }
  // Model items: drop human-review items (P1 always applies) and booking items (the server lines above cover them).
  const isHumanReview = (v: string) => /human review|reviewer|\bP1\b/i.test(v);
  const isBooking = (v: string) => /booking|cancel(l)?ation log|who (actually )?cancel|ride was accepted/i.test(v);
  const modelItems = r.penalty_eligibility.verification_needed.filter((v) => !isHumanReview(v) && !isBooking(v));
  const modelPolicyItems = modelItems.filter((v) => /polic|rule/i.test(v));
  if (!validPolicyRules.length && !modelPolicyItems.length) need.push(`No policy rule found that covers what the ${party.toLowerCase()} did.`);
  // Any remaining doubt the model raised (for example "confirm the waiting-time policy") keeps the penalty on hold.
  for (const v of modelItems) if (!need.includes(v)) need.push(v);
  // All evidence checks pass on the server side: booking verified and a real policy rule cited. Then the penalty is allowed
  // even if the model was over-cautious; the human reviewer still confirms it (P1).
  const status = need.length === 0 ? 'ELIGIBLE' : 'PENDING_VERIFICATION';
  return { status, pendingParty: status === 'PENDING_VERIFICATION' ? party : null, bookingVerified, validPolicyRules, invalidPolicyRules, verificationNeeded: status === 'ELIGIBLE' ? [] : need };
}
