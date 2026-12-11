import type { Booking, Call, CallSummary, Decision, Health, Sample } from './types';

const TOKEN_KEY = 'call-review-token';
export const getToken = () => {
  try {
    return localStorage.getItem(TOKEN_KEY) ?? '';
  } catch {
    return '';
  }
};
export const setToken = (t: string) => {
  try {
    localStorage.setItem(TOKEN_KEY, t);
  } catch {
    /* ignore */
  }
};

async function req<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  const token = getToken();
  if (token) headers.set('Authorization', `Bearer ${token}`);
  if (init.body && !(init.body instanceof FormData)) headers.set('Content-Type', 'application/json');
  let res: Response;
  try {
    res = await fetch(`/api${path}`, { ...init, headers });
  } catch {
    throw new Error('Cannot reach the server. Is it running?');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? `Request failed (${res.status})`);
  return data as T;
}

export const api = {
  health: () => req<Health>('/health'),
  samples: () => req<Sample[]>('/samples'),
  calls: () => req<CallSummary[]>('/calls'),
  call: (id: string) => req<Call>(`/calls/${id}`),
  upload: (file: File, durationSec: number | null, booking: Booking, onProgress?: (pct: number) => void) =>
    new Promise<Call>((resolve, reject) => {
      // XHR so we can show upload progress
      const xhr = new XMLHttpRequest();
      xhr.open('POST', '/api/calls');
      const token = getToken();
      if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`);
      xhr.upload.onprogress = (e) => e.lengthComputable && onProgress?.(Math.round((e.loaded / e.total) * 100));
      xhr.onload = () => {
        const data = JSON.parse(xhr.responseText || '{}');
        xhr.status < 300 ? resolve(data) : reject(new Error(data.error ?? `Upload failed (${xhr.status})`));
      };
      xhr.onerror = () => reject(new Error('Upload failed. Check your connection.'));
      const form = new FormData();
      // text fields first so the server can read them with the file
      if (booking.bookingId) form.append('bookingId', booking.bookingId);
      if (booking.displayedFare != null) form.append('displayedFare', String(booking.displayedFare));
      if (booking.rideAccepted) form.append('rideAccepted', booking.rideAccepted);
      if (booking.cancelledBy) form.append('cancelledBy', booking.cancelledBy);
      form.append('audio', file);
      if (durationSec) form.append('durationSec', String(durationSec));
      xhr.send(form);
    }),
  fromSample: (sampleId: string, mode: 'audio' | 'transcript', withBooking = true) => req<Call>(`/calls/from-sample/${sampleId}`, { method: 'POST', body: JSON.stringify({ mode, withBooking }) }),
  analyze: (id: string) => req<{ ok: true }>(`/calls/${id}/analyze`, { method: 'POST' }),
  review: (id: string, body: { decision: Exclude<Decision, 'HUMAN_REVIEW_REQUIRED'>; reason: string; reviewer: string; penaltyVerified?: boolean }) =>
    req<{ review: unknown; note: string }>(`/calls/${id}/review`, { method: 'POST', body: JSON.stringify(body) }),
  deleteCall: (id: string) => req<{ ok: true }>(`/calls/${id}`, { method: 'DELETE' }),
  deleteAudio: (id: string) => req<Call>(`/calls/${id}/audio`, { method: 'DELETE' }),
  /** A sample recording as a File, so it goes through the normal upload. */
  sampleFile: async (s: Sample) => {
    const token = getToken();
    const res = await fetch(`/api/samples/${s.id}/audio`, { headers: token ? { Authorization: `Bearer ${token}` } : {} }).catch(() => null);
    if (!res?.ok) throw new Error('Could not load the sample recording.');
    return new File([await res.blob()], `Sample - ${s.title}.mp3`, { type: 'audio/mpeg' });
  },
  audioUrl: (id: string) => `/api/calls/${id}/audio${getToken() ? `?token=${encodeURIComponent(getToken())}` : ''}`,
};
