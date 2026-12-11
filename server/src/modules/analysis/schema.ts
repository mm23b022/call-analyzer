import { z } from 'zod';
import type { Decision } from '../../types';

const Party4 = z.enum(['DRIVER', 'CUSTOMER', 'NEITHER', 'UNKNOWN']);
const Role = z.enum(['CUSTOMER', 'DRIVER', 'UNKNOWN']);

export const ROOT_CAUSES = [
  'DRIVER_REQUESTED_EXTRA_FARE',
  'DRIVER_REFUSED_TO_PROCEED',
  'DRIVER_DID_NOT_ARRIVE',
  'DRIVER_REQUESTED_CUSTOMER_TO_CANCEL',
  'CUSTOMER_CHANGED_MIND',
  'CUSTOMER_REQUESTED_CANCELLATION',
  'CUSTOMER_NOT_AVAILABLE',
  'INCORRECT_PICKUP_LOCATION',
  'INCORRECT_DESTINATION',
  'FARE_DISAGREEMENT',
  'PAYMENT_DISAGREEMENT',
  'LONG_WAITING_TIME',
  'CUSTOMER_REQUESTED_ADDITIONAL_WAITING_TIME',
  'VEHICLE_OR_DRIVER_ISSUE',
  'SAFETY_CONCERN',
  'MUTUAL_AGREEMENT',
  'EXTERNAL_CIRCUMSTANCE',
  'OTHER',
  'UNKNOWN',
] as const;

const SpeakerId = z.strictObject({ role: Role, confidence: z.number(), evidence: z.string() });

const EvidenceItem = z.strictObject({
  speaker: Role,
  timestamp: z.string(),
  original_statement: z.string(),
  interpretation: z.string(),
  relevance: z.string(),
});

/** The JSON the analysis model must return (prompts/analysis-system-prompt.md, section 9, plus timestamps on evidence). */
export const AnalysisSchema = z.strictObject({
  speaker_identification: z.strictObject({
    speaker_1: SpeakerId,
    speaker_2: SpeakerId,
    speaker_3: SpeakerId.nullable(),
  }),
  conversation_summary: z.string(),
  booking_context: z.strictObject({
    ride_acceptance_established: z.enum(['YES', 'NO', 'UNKNOWN']),
    displayed_fare: z.number().nullable(),
    displayed_fare_source: z.enum(['BOOKING_RECORD', 'VERBAL_STATEMENT', 'UNKNOWN']),
    extra_fare_requested: z.number().nullable(),
    extra_fare_requested_by: z.enum(['DRIVER', 'CUSTOMER', 'NONE', 'UNKNOWN']),
  }),
  cancellation_analysis: z.strictObject({
    cancellation_initiated_by: z.enum(['CUSTOMER', 'DRIVER', 'MUTUAL', 'UNKNOWN']),
    root_cause_party: Party4,
    cancellation_suggestion_by: Party4,
    actual_cancellation_by: z.enum(['DRIVER', 'CUSTOMER', 'PLATFORM', 'UNKNOWN']),
    actual_cancellation_confirmed: z.enum(['YES', 'NO', 'UNKNOWN']),
    root_cause_category: z.enum(ROOT_CAUSES),
    root_cause_explanation: z.string(),
  }),
  responsibility: z.strictObject({
    responsible_party: Party4,
    reasoning: z.string(),
    supporting_evidence: z.array(EvidenceItem),
    contradictory_evidence: z.array(EvidenceItem),
    missing_information: z.array(z.string()),
    unverified_claims: z.array(z.string()),
  }),
  penalty_eligibility: z.strictObject({
    status: z.enum(['ELIGIBLE', 'PENDING_VERIFICATION', 'NOT_APPLICABLE']),
    policy_rules: z.array(z.string()),
    verification_needed: z.array(z.string()),
    explanation: z.string(),
  }),
  penalty_recommendation: z.strictObject({
    recommended_action: z.string(),
    recommended_party: z.enum(['DRIVER', 'CUSTOMER', 'NONE', 'UNKNOWN']),
    policy_verification_required: z.boolean(),
    human_review_required: z.boolean(),
    explanation: z.string(),
  }),
  overall_confidence: z.number(),
});
export type Analysis = z.infer<typeof AnalysisSchema>;

export interface EvidenceCheckResult {
  list: 'supporting' | 'contradictory';
  index: number;
  verified: boolean;
  matchedSegmentId: number | null;
  reason: string;
}

export interface SpeakerCheck {
  label: string;
  transcriptRole: string;
  analysisRole: string;
  agrees: boolean;
}

/** Analysis after server-side checks, plus what the dashboard and review need. */
export interface ValidatedAnalysis {
  result: Analysis; // validated JSON shown to the reviewer
  aiOriginal: Analysis; // exactly what the model returned (after schema validation)
  /** Dashboard outcome derived from responsibility.responsible_party (UNKNOWN → HUMAN_REVIEW_REQUIRED). */
  decision: Decision;
  customerPenalty: boolean;
  driverPenalty: boolean;
  humanReviewRequired: boolean;
  reviewReasons: string[];
  evidenceChecks: EvidenceCheckResult[];
  speakerChecks: SpeakerCheck[];
  /** What the current "whoever presses Cancel is penalised" rule would do, for comparison only. */
  /** Server-checked penalty eligibility, separate from who caused it. */
  penaltyEligibility: PenaltyEligibilityCheck;
  existingRule: { penalisedParty: 'CUSTOMER' | 'DRIVER' | 'UNKNOWN'; source: 'BOOKING_RECORD' | 'CALL' | 'UNKNOWN'; differsFromNew: boolean; note: string };
  validationNotes: string[];
  forcedReview: boolean;
  model: string;
  provider?: string;
  createdAt: string;
  piiRedacted: boolean;
}

export interface PenaltyEligibilityCheck {
  status: 'ELIGIBLE' | 'PENDING_VERIFICATION' | 'NOT_APPLICABLE';
  /** The party the penalty would apply to once verified (CUSTOMER/DRIVER), else null. */
  pendingParty: 'CUSTOMER' | 'DRIVER' | null;
  bookingVerified: boolean;
  validPolicyRules: string[];
  invalidPolicyRules: string[];
  verificationNeeded: string[];
}
