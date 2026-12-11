export function hms(sec: number) {
  const s = Math.max(0, Math.round(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

export function parseTimestamp(ts: string | null | undefined): number | null {
  if (!ts) return null;
  const parts = ts.trim().split(':').map(Number);
  if (parts.some((p) => Number.isNaN(p))) return null;
  return parts.reduce((acc, p) => acc * 60 + p, 0);
}

const STOP = new Set(['the', 'a', 'an', 'is', 'to', 'i', 'you', 'and', 'of', 'it', 'in', 'on', 'for', 'no', 'yes', 'sir', 'madam']);
export function tokens(s: string) {
  return s
    .toLowerCase()
    .normalize('NFKC')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter((t) => t.length > 1 && !STOP.has(t));
}

/** Share of the quote's words that appear in the source text (0–1). */
export function overlapRatio(quote: string, source: string) {
  const q = tokens(quote);
  if (q.length === 0) return 0;
  const src = new Set(tokens(source));
  return q.filter((t) => src.has(t)).length / q.length;
}

/** Masks phone numbers, emails, UPI IDs and OTP-like codes before text leaves the server for analysis. */
export function redactPii(text: string) {
  return text
    .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '[email]')
    .replace(/\b[\w.-]{2,}@(?:ok\w+|ybl|paytm|upi|ibl|axl|apl|icici|sbi|hdfcbank)\b/gi, '[upi-id]')
    .replace(/(?:\+?91[\s-]?)?\b[6-9]\d{4}[\s-]?\d{5}\b/g, '[phone]')
    .replace(/\b(otp|pin|code)\b(\s*(?:is|:)?\s*)\d{4,6}\b/gi, '$1$2[code]');
}
