import { z } from 'zod';
import { audit, saveCall } from '../store';
import type { CallRecord, ReviewRecord } from '../types';
import { penaltiesFor } from './analysis/validate';

export const ReviewInput = z.object({
  decision: z.enum(['DRIVER_RESPONSIBLE', 'CUSTOMER_RESPONSIBLE', 'NEITHER_RESPONSIBLE']),
  reason: z.string().trim().max(2000).default(''),
  reviewer: z.string().trim().min(2, 'Please enter the reviewer name.').max(120),
  /** Reviewer confirms they checked the booking record and policy. Needed when the penalty was pending verification. */
  penaltyVerified: z.boolean().default(false),
});

/**
 * Records the human reviewer's final decision. This only RECORDS a recommendation;
 * no penalty is executed by this system.
 */
export async function recordReview(rec: CallRecord, input: z.infer<typeof ReviewInput>) {
  const ai = rec.analysis?.decision;
  const agrees = ai === input.decision;
  if (!agrees && input.reason.length < 10) throw new Error('Please explain why you are changing the AI recommendation (at least 10 characters).');
  const p = penaltiesFor(input.decision);
  // Who caused it and whether a penalty may be applied are separate. Without verified booking and policy
  // evidence, the reviewer's decision is recorded but the penalty stays on hold until they confirm the check.
  const pe = rec.analysis?.penaltyEligibility;
  const aiEligibleSame = pe?.status === 'ELIGIBLE' && agrees;
  const penaltyAllowed = !pe || aiEligibleSame || input.penaltyVerified;
  const penaltyHeld = !penaltyAllowed && (p.customer || p.driver);
  const review: ReviewRecord = {
    finalDecision: input.decision,
    customerPenalty: penaltyAllowed && p.customer,
    driverPenalty: penaltyAllowed && p.driver,
    penaltyHeld,
    penaltyVerified: input.penaltyVerified,
    agreesWithAi: agrees,
    reason: input.reason,
    reviewer: input.reviewer,
    at: new Date().toISOString(),
  };
  rec.review = review;
  rec.reviewHistory = [...(rec.reviewHistory ?? []), review];
  await saveCall(rec);
  await audit({ action: agrees ? 'review_confirmed' : 'review_overridden', callId: rec.id, aiDecision: ai, finalDecision: input.decision, penaltyHeld, penaltyVerified: input.penaltyVerified, reviewer: input.reviewer });
  return review;
}
