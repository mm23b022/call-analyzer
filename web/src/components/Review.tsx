import { CheckCircle2, Loader2 } from 'lucide-react';
import { useState } from 'react';
import { api } from '../lib/api';
import { DECISION_LABEL, when } from '../lib/format';
import type { Call, Decision } from '../lib/types';

type Final = Exclude<Decision, 'HUMAN_REVIEW_REQUIRED'>;
const OPTIONS: [Final, string][] = [
  ['DRIVER_RESPONSIBLE', 'Driver'],
  ['CUSTOMER_RESPONSIBLE', 'Customer'],
  ['NEITHER_RESPONSIBLE', 'Neither'],
];

/** Human decision. Records the decision only; nothing is applied automatically. */
export function Review({ call, onSaved }: { call: Call; onSaved: () => void }) {
  const ai = call.analysis!.decision;
  const [choice, setChoice] = useState<Final | null>((call.review?.finalDecision as Final | undefined) ?? (ai !== 'HUMAN_REVIEW_REQUIRED' ? ai : null));
  const [reason, setReason] = useState('');
  const [reviewer, setReviewer] = useState(() => {
    try {
      return localStorage.getItem('reviewer-name') ?? '';
    } catch {
      return '';
    }
  });
  const [verified, setVerified] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const overriding = choice !== null && choice !== ai;
  const pe = call.analysis!.penaltyEligibility;
  const blames = choice === 'CUSTOMER_RESPONSIBLE' || choice === 'DRIVER_RESPONSIBLE';
  const needsCheck = !!pe && blames && !(pe.status === 'ELIGIBLE' && !overriding);

  const submit = async () => {
    if (!choice) return setMsg({ ok: false, text: 'Choose who is responsible.' });
    if (reviewer.trim().length < 2) return setMsg({ ok: false, text: 'Enter your name.' });
    if (overriding && reason.trim().length < 10) return setMsg({ ok: false, text: 'Explain why you are changing the AI result (at least 10 characters).' });
    setBusy(true);
    setMsg(null);
    try {
      try {
        localStorage.setItem('reviewer-name', reviewer.trim());
      } catch {
        /* ignore */
      }
      const res = await api.review(call.id, { decision: choice, reason: reason.trim(), reviewer: reviewer.trim(), penaltyVerified: needsCheck && verified });
      setMsg({ ok: true, text: res.note });
      setReason('');
      onSaved();
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-7 rounded-xl border border-line p-4">
      <p className="text-sm font-semibold text-ink">Human decision</p>
      {call.review ? (
        <p className="mt-1 text-xs text-ink-2">
          Recorded by {call.review.reviewer}, {when(call.review.at)}: {DECISION_LABEL[call.review.finalDecision].toLowerCase()}
          {call.review.penaltyHeld ? ' · penalty on hold' : call.review.customerPenalty || call.review.driverPenalty ? ' · penalty approved' : ' · no penalty'}. You can change it below.
        </p>
      ) : (
        <p className="mt-1 text-xs text-ink-2">Listen to the call, then confirm or change who is responsible.</p>
      )}
      <div className="mt-3 grid grid-cols-3 gap-2" role="radiogroup" aria-label="Who is responsible">
        {OPTIONS.map(([v, l]) => (
          <button key={v} type="button" role="radio" aria-checked={choice === v} onClick={() => setChoice(v)} className={`h-10 rounded-lg border text-sm font-medium transition ${choice === v ? 'border-em bg-em/10 text-ink' : 'border-line text-ink-2 hover:text-ink'}`}>
            {l}
            {v === ai && <span className="ml-1 text-[10px] text-ink-2">AI</span>}
          </button>
        ))}
      </div>
      {needsCheck && (
        <label className="mt-3 flex cursor-pointer items-start gap-2 text-xs text-ink-2">
          <input type="checkbox" checked={verified} onChange={(e) => setVerified(e.target.checked)} className="mt-0.5 h-4 w-4 accent-em" />
          <span>I checked the booking record and the policy, and a penalty is allowed. (Leave unticked to save the decision with the penalty on hold.)</span>
        </label>
      )}
      <div className="mt-3 grid gap-2 sm:grid-cols-[180px_minmax(0,1fr)]">
        <input value={reviewer} onChange={(e) => setReviewer(e.target.value)} placeholder="Your name" aria-label="Your name" className="field" />
        <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder={overriding ? 'Why are you changing it? (required)' : 'Note (optional)'} aria-label="Reason" className="field" />
      </div>
      {msg && (
        <p className={`mt-3 flex gap-2 text-xs ${msg.ok ? 'text-em' : 'text-err'}`}>
          {msg.ok && <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />}
          {msg.text}
        </p>
      )}
      <button type="button" onClick={submit} disabled={busy} className="btn-primary mt-3 w-full">
        {busy && <Loader2 className="h-4 w-4 animate-spin" />}
        {ai === 'HUMAN_REVIEW_REQUIRED' ? 'Save decision' : overriding ? 'Save changed decision' : call.review ? 'Save decision again' : 'Approve AI result'}
      </button>
    </div>
  );
}
