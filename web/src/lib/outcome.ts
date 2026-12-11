// Turns the server's checked analysis into the four headline outcomes and three penalty statuses.
// The server already enforces the rules (evidence checks, confidence threshold, UNKNOWN → no penalty,
// penalty eligibility). This file only maps them to plain words; it never changes a decision.
import type { Call, Decision } from './types';

export type Headline = 'DRIVER' | 'CUSTOMER' | 'NEITHER' | 'UNKNOWN';
export type PenaltyStatus = 'RECOMMENDED' | 'NONE' | 'PENDING';

export const HEADLINE: Record<Decision, Headline> = {
  DRIVER_RESPONSIBLE: 'DRIVER',
  CUSTOMER_RESPONSIBLE: 'CUSTOMER',
  NEITHER_RESPONSIBLE: 'NEITHER',
  HUMAN_REVIEW_REQUIRED: 'UNKNOWN',
};

export const STATUS_TEXT: Record<PenaltyStatus, string> = {
  RECOMMENDED: 'Recommended — Pending human approval',
  NONE: 'No penalty recommended',
  PENDING: 'Pending verification',
};

/** First one or two sentences, so the reason stays short. */
export function shortReason(text: string, max = 260) {
  // Policy rule codes such as "(F1)" or "(rule D3)" are useful in the details, not in the headline.
  const clean = text.replace(/\s*\((?:rules?\s*)?[A-Z]\d+(?:\s*(?:,|and)\s*[A-Z]\d+)*\)/g, '').replace(/\s+/g, ' ').trim();
  const parts = clean.match(/[^.!?]+[.!?]+(\s|$)/g) ?? [clean];
  let out = '';
  for (const p of parts) {
    if ((out + p).length > max && out) break;
    out += p;
    if (out.length > max * 0.6) break;
  }
  return out.trim() || clean.slice(0, max);
}

export function outcome(call: Call) {
  const a = call.analysis!;
  const headline = HEADLINE[a.decision];
  const elig = a.penaltyEligibility?.status;
  let status: PenaltyStatus;
  if (headline === 'NEITHER' || headline === 'UNKNOWN') status = 'NONE';
  else if (elig === 'ELIGIBLE' || a.customerPenalty || a.driverPenalty) status = 'RECOMMENDED';
  else status = 'PENDING';
  const r = a.result;
  const reason = shortReason(headline === 'UNKNOWN' && a.reviewReasons.length ? `${r.responsibility.reasoning} ${a.reviewReasons[0]}` : r.responsibility.reasoning || r.cancellation_analysis.root_cause_explanation);
  return { headline, status, reason, humanReview: a.humanReviewRequired || headline === 'UNKNOWN' };
}
