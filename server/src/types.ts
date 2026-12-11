export type Role = 'CUSTOMER' | 'DRIVER' | 'UNKNOWN';
export type Decision = 'DRIVER_RESPONSIBLE' | 'CUSTOMER_RESPONSIBLE' | 'NEITHER_RESPONSIBLE' | 'HUMAN_REVIEW_REQUIRED';
export const DECISIONS: Decision[] = ['DRIVER_RESPONSIBLE', 'CUSTOMER_RESPONSIBLE', 'NEITHER_RESPONSIBLE', 'HUMAN_REVIEW_REQUIRED'];

export type Stage = 'uploading' | 'transcribing' | 'identifying_speakers' | 'analysing' | 'generating_decision' | 'done';

export interface Segment {
  id: number;
  start: number; // seconds
  end: number;
  speakerLabel: string; // S1, S2 … (from diarization)
  role: Role; // filled by speaker identification
  text: string;
  overlap?: boolean;
  unclear?: boolean;
}

export interface SpeakerInfo {
  label: string;
  role: Role;
  confidence: number;
  cues: string[];
}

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

export interface EvidenceCheck {
  index: number;
  verified: boolean;
  matchedSegmentId: number | null;
  reason: string;
}

export interface StageLog {
  stage: Stage;
  startedAt: string;
  endedAt?: string;
  ok?: boolean;
  note?: string;
}

export interface ReviewRecord {
  finalDecision: Decision;
  customerPenalty: boolean;
  driverPenalty: boolean;
  /** Decision recorded, but the penalty is held until booking and policy are verified. */
  penaltyHeld?: boolean;
  penaltyVerified?: boolean;
  agreesWithAi: boolean;
  reason: string;
  reviewer: string;
  at: string;
}

export interface StageUsage {
  stage: Stage;
  models: string[];
  calls: number;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  ms: number;
}

/** Optional data from the booking system. The prompt treats it as reliable, unlike what is said in the call. */
export interface BookingRecord {
  bookingId?: string;
  displayedFare?: number | null;
  rideAccepted?: 'YES' | 'NO' | 'UNKNOWN';
  cancelledBy?: 'CUSTOMER' | 'DRIVER' | 'PLATFORM' | 'UNKNOWN';
}

export interface CallRecord {
  id: string;
  createdAt: string;
  updatedAt: string;
  source: 'upload' | 'sample';
  isSample: boolean;
  sampleId?: string;
  sampleExpected?: Decision;
  useSampleTranscript?: boolean;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  durationSec: number | null;
  audioFile: string | null; // file name inside data/audio
  audioDeleted: boolean;
  status: 'uploaded' | 'processing' | 'done' | 'error';
  stage: Stage;
  stages: StageLog[];
  transcript?: Transcript;
  analysis?: import('./modules/analysis/schema').ValidatedAnalysis;
  review?: ReviewRecord;
  reviewHistory: ReviewRecord[];
  booking?: BookingRecord;
  usage?: StageUsage[];
  error?: { stage: Stage; message: string; kind?: string };
}
