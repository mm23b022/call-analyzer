import type { Decision, Role, Stage } from './types';

export const clock = (sec: number | null | undefined) => {
  if (sec === null || sec === undefined || !Number.isFinite(sec)) return '—';
  const s = Math.max(0, Math.round(sec));
  const m = Math.floor(s / 60);
  return `${m}:${String(s % 60).padStart(2, '0')}`;
};
export const hms = (sec: number) => {
  const s = Math.max(0, Math.round(sec));
  return `${String(Math.floor(s / 3600)).padStart(2, '0')}:${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
};
export const parseTs = (ts: string) => {
  const p = ts.split(':').map(Number);
  return p.some(Number.isNaN) ? null : p.reduce((a, b) => a * 60 + b, 0);
};
export const bytes = (n: number) => (n > 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`);
export const when = (iso: string) => new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

export const ROLE: Record<Role, { label: string; cls: string }> = {
  CUSTOMER: { label: 'Customer', cls: 'text-sky-300' },
  DRIVER: { label: 'Driver', cls: 'text-em' },
  UNKNOWN: { label: 'Unknown speaker', cls: 'text-ink-2' },
};

export const DECISION_LABEL: Record<Decision, string> = {
  DRIVER_RESPONSIBLE: 'Driver responsible',
  CUSTOMER_RESPONSIBLE: 'Customer responsible',
  NEITHER_RESPONSIBLE: 'Neither responsible',
  HUMAN_REVIEW_REQUIRED: 'Unknown — human review required',
};

export const STAGES: { key: Stage; label: string }[] = [
  { key: 'uploading', label: 'Uploading recording' },
  { key: 'transcribing', label: 'Transcribing the call' },
  { key: 'identifying_speakers', label: 'Identifying customer and driver' },
  { key: 'analysing', label: 'Finding the root cause' },
  { key: 'generating_decision', label: 'Checking evidence and penalty rules' },
];

/** Plain-English names for the root-cause categories. */
export const ROOT_CAUSE_LABEL: Record<string, string> = {
  DRIVER_REQUESTED_EXTRA_FARE: 'Driver asked for extra fare',
  DRIVER_REFUSED_TO_PROCEED: 'Driver refused to continue',
  DRIVER_DID_NOT_ARRIVE: 'Driver did not arrive',
  DRIVER_REQUESTED_CUSTOMER_TO_CANCEL: 'Driver asked customer to cancel',
  CUSTOMER_CHANGED_MIND: 'Customer changed their mind',
  CUSTOMER_REQUESTED_CANCELLATION: 'Customer asked to cancel',
  CUSTOMER_NOT_AVAILABLE: 'Customer not available',
  INCORRECT_PICKUP_LOCATION: 'Wrong pickup location',
  INCORRECT_DESTINATION: 'Wrong destination',
  FARE_DISAGREEMENT: 'Fare disagreement',
  PAYMENT_DISAGREEMENT: 'Payment disagreement',
  LONG_WAITING_TIME: 'Long waiting time',
  CUSTOMER_REQUESTED_ADDITIONAL_WAITING_TIME: 'Customer asked driver to wait longer',
  VEHICLE_OR_DRIVER_ISSUE: 'Vehicle or driver issue',
  SAFETY_CONCERN: 'Safety concern',
  MUTUAL_AGREEMENT: 'Mutual agreement',
  EXTERNAL_CIRCUMSTANCE: 'Outside circumstances',
  OTHER: 'Other',
  UNKNOWN: 'Unknown',
};
export const who = (p: string) => ({ DRIVER: 'Driver', CUSTOMER: 'Customer', NEITHER: 'Neither', MUTUAL: 'Both', PLATFORM: 'Platform', NONE: 'No one', UNKNOWN: 'Unknown' } as Record<string, string>)[p] ?? p;
