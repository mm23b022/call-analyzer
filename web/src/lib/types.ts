export type Role = 'CUSTOMER' | 'DRIVER' | 'UNKNOWN';
export type Decision = 'DRIVER_RESPONSIBLE' | 'CUSTOMER_RESPONSIBLE' | 'NEITHER_RESPONSIBLE' | 'HUMAN_REVIEW_REQUIRED';
export type Stage = 'uploading' | 'transcribing' | 'identifying_speakers' | 'analysing' | 'generating_decision' | 'done';

export interface Segment { id: number; start: number; end: number; speakerLabel: string; role: Role; text: string; overlap?: boolean; unclear?: boolean }
export interface SpeakerInfo { label: string; role: Role; confidence: number; cues: string[] }
export interface Transcript {
  language: string;
  segments: Segment[];
  quality: { overall: 'good' | 'fair' | 'poor'; notes: string[]; cutOff: boolean };
  speakers: SpeakerInfo[];
  warnings: string[];
  provider: string;
  model: string;
  isSampleTranscript?: boolean;
}
export type Party4 = 'DRIVER' | 'CUSTOMER' | 'NEITHER' | 'UNKNOWN';
export interface SpeakerId { role: Role; confidence: number; evidence: string }
export interface EvidenceItem { speaker: Role; timestamp: string; original_statement: string; interpretation: string; relevance: string }
export interface Analysis {
  speaker_identification: { speaker_1: SpeakerId; speaker_2: SpeakerId; speaker_3: SpeakerId | null };
  conversation_summary: string;
  booking_context: {
    ride_acceptance_established: 'YES' | 'NO' | 'UNKNOWN';
    displayed_fare: number | null;
    displayed_fare_source: 'BOOKING_RECORD' | 'VERBAL_STATEMENT' | 'UNKNOWN';
    extra_fare_requested: number | null;
    extra_fare_requested_by: 'DRIVER' | 'CUSTOMER' | 'NONE' | 'UNKNOWN';
  };
  cancellation_analysis: {
    cancellation_initiated_by: 'CUSTOMER' | 'DRIVER' | 'MUTUAL' | 'UNKNOWN';
    root_cause_party: Party4;
    cancellation_suggestion_by: Party4;
    actual_cancellation_by: 'DRIVER' | 'CUSTOMER' | 'PLATFORM' | 'UNKNOWN';
    actual_cancellation_confirmed: 'YES' | 'NO' | 'UNKNOWN';
    root_cause_category: string;
    root_cause_explanation: string;
  };
  responsibility: { responsible_party: Party4; reasoning: string; supporting_evidence: EvidenceItem[]; contradictory_evidence: EvidenceItem[]; missing_information: string[]; unverified_claims?: string[] };
  penalty_eligibility?: { status: PenaltyStatus; policy_rules: string[]; verification_needed: string[]; explanation: string };
  penalty_recommendation: { recommended_action: string; recommended_party: 'DRIVER' | 'CUSTOMER' | 'NONE' | 'UNKNOWN'; policy_verification_required: boolean; human_review_required: boolean; explanation: string };
  overall_confidence: number;
}
export type PenaltyStatus = 'ELIGIBLE' | 'PENDING_VERIFICATION' | 'NOT_APPLICABLE';
export interface PenaltyEligibilityCheck { status: PenaltyStatus; pendingParty: 'CUSTOMER' | 'DRIVER' | null; bookingVerified: boolean; validPolicyRules: string[]; invalidPolicyRules: string[]; verificationNeeded: string[] }
export interface ValidatedAnalysis {
  result: Analysis;
  aiOriginal: Analysis;
  decision: Decision;
  customerPenalty: boolean;
  driverPenalty: boolean;
  humanReviewRequired: boolean;
  reviewReasons: string[];
  evidenceChecks: { list: 'supporting' | 'contradictory'; index: number; verified: boolean; matchedSegmentId: number | null; reason: string }[];
  speakerChecks: { label: string; transcriptRole: string; analysisRole: string; agrees: boolean }[];
  penaltyEligibility?: PenaltyEligibilityCheck;
  existingRule: { penalisedParty: 'CUSTOMER' | 'DRIVER' | 'UNKNOWN'; source: 'BOOKING_RECORD' | 'CALL' | 'UNKNOWN'; differsFromNew: boolean; note: string };
  validationNotes: string[];
  forcedReview: boolean;
  model: string;
  provider?: string;
  createdAt: string;
  piiRedacted: boolean;
}
export interface Booking { bookingId?: string; displayedFare?: number | null; rideAccepted?: 'YES' | 'NO' | 'UNKNOWN'; cancelledBy?: 'CUSTOMER' | 'DRIVER' | 'PLATFORM' | 'UNKNOWN' }
export interface Review { finalDecision: Decision; customerPenalty: boolean; driverPenalty: boolean; penaltyHeld?: boolean; penaltyVerified?: boolean; agreesWithAi: boolean; reason: string; reviewer: string; at: string }
export interface StageLog { stage: Stage; startedAt: string; endedAt?: string; ok?: boolean; note?: string }
export interface Call {
  id: string;
  createdAt: string;
  source: 'upload' | 'sample';
  isSample: boolean;
  sampleId?: string;
  sampleExpected?: Decision;
  useSampleTranscript?: boolean;
  fileName: string;
  sizeBytes: number;
  durationSec: number | null;
  hasAudio: boolean;
  audioDeleted: boolean;
  status: 'uploaded' | 'processing' | 'done' | 'error';
  stage: Stage;
  stages: StageLog[];
  transcript?: Transcript;
  analysis?: ValidatedAnalysis;
  review?: Review;
  reviewHistory: Review[];
  booking?: Booking;
  error?: { stage: Stage; message: string; kind?: string };
  usage?: { stage: Stage; models: string[]; calls: number; inputTokens: number; outputTokens: number; costUsd: number; ms: number }[];
  running: boolean;
}
export interface CallSummary { id: string; createdAt: string; fileName: string; isSample: boolean; status: Call['status']; stage: Stage; durationSec: number | null; decision: Decision | null; finalDecision: Decision | null }
export interface Sample { id: string; title: string; language: string; expected: Decision; summary: string; durationSec: number; booking?: Booking | null; expectedRootCauses?: string[] }
export interface Health {
  ok: boolean;
  ffmpeg: boolean;
  /** Result of checking GEMINI_API_KEY with Google (the key itself never reaches the browser) */
  gemini?: { keyValid: boolean; message: string };
  config: { transcriptionProvider: string; transcriptionModel: string; speakerModel: string; analysisModel: string; confidenceThreshold: number; retentionDays: number; deleteAudioAfterAnalysis: boolean; redactPii: boolean; maxUploadMb: number; apiKeyConfigured: boolean; accessTokenRequired: boolean };
}
