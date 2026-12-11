import { AlertTriangle, Check, Copy, Play, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { clock, parseTs, ROLE, ROOT_CAUSE_LABEL, who } from '../lib/format';
import type { Call, EvidenceItem, Health } from '../lib/types';
import { Review } from './Review';

const hasTamil = (s: string) => /[஀-௿]/.test(s);

function Sub({ children }: { children: ReactNode }) {
  return <h4 className="eyebrow mb-2 mt-6 first:mt-0">{children}</h4>;
}
function Bullets({ items, empty }: { items: string[]; empty?: string }) {
  if (!items.length) return empty ? <p className="text-sm text-ink-2">{empty}</p> : null;
  return (
    <ul className="space-y-1.5 text-sm text-ink/90">
      {items.map((x, i) => (
        <li key={i} className="flex gap-2">
          <span className="mt-2 h-1 w-1 shrink-0 rounded-full bg-ink-2" />
          {x}
        </li>
      ))}
    </ul>
  );
}

/* ---------- 1. Transcript ---------- */
export function TranscriptSection({ call, time, onSeek, canPlay }: { call: Call; time: number; onSeek: (s: number) => void; canPlay: boolean }) {
  const t = call.transcript!;
  const evidenceIds = useMemo(() => {
    const ids = new Set<number>();
    call.analysis?.evidenceChecks.forEach((c) => c.matchedSegmentId && ids.add(c.matchedSegmentId));
    return ids;
  }, [call.analysis]);
  const active = t.segments.find((s) => time >= s.start && time < s.end + 0.2)?.id;
  const box = useRef<HTMLOListElement>(null);
  useEffect(() => {
    if (!active || !box.current) return;
    const el = box.current.querySelector<HTMLElement>(`[data-seg="${active}"]`);
    if (el) box.current.scrollTo({ top: el.offsetTop - box.current.clientHeight / 3, behavior: 'smooth' });
  }, [active]);

  return (
    <div>
      <p className="text-xs text-ink-2">
        Language: {t.language} · Audio quality: {t.quality.overall}
        {t.speakers.length > 0 && <> · {t.speakers.map((s) => `${s.label} = ${ROLE[s.role].label} (${Math.round(s.confidence * 100)}%)`).join(', ')}</>}
      </p>
      {t.warnings.length > 0 && (
        <div className="mt-3 space-y-1 text-xs text-warn">
          {t.warnings.map((w) => (
            <p key={w} className="flex gap-1.5">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" /> {w}
            </p>
          ))}
        </div>
      )}
      <ol ref={box} className="relative mt-4 max-h-[460px] space-y-1 overflow-y-auto pr-1">
        {t.segments.map((s) => (
          <li key={s.id} data-seg={s.id}>
            <button
              type="button"
              onClick={() => canPlay && onSeek(s.start)}
              className={`grid w-full grid-cols-[48px_72px_minmax(0,1fr)] gap-x-3 rounded-lg border-l-2 px-3 py-2 text-left transition max-sm:grid-cols-[44px_minmax(0,1fr)] ${s.id === active ? 'border-em bg-em/[0.07]' : evidenceIds.has(s.id) ? 'border-em/50 bg-white/[0.02]' : 'border-transparent hover:bg-white/[0.03]'} ${canPlay ? 'cursor-pointer' : 'cursor-default'}`}
              title={canPlay ? 'Play from here' : undefined}
            >
              <span className="pt-0.5 font-mono text-[11px] tabular-nums text-ink-2">{clock(s.start)}</span>
              <span className={`pt-0.5 text-xs font-semibold ${ROLE[s.role].cls}`}>
                {ROLE[s.role].label}
                {(s.overlap || s.unclear) && <span className="ml-1 font-normal text-warn">{s.unclear ? '· unclear' : '· overlap'}</span>}
              </span>
              <span lang={hasTamil(s.text) ? 'ta' : undefined} className="text-[15px] leading-relaxed text-ink max-sm:col-span-2 max-sm:mt-0.5">
                {s.text}
              </span>
            </button>
          </li>
        ))}
      </ol>
      <p className="mt-3 text-xs text-ink-2">
        {canPlay ? 'Click a line to play from there. ' : ''}Lines used as evidence are marked in green. Original Tamil script is kept as spoken.
      </p>
    </div>
  );
}

/* ---------- 2. Root cause ---------- */
export function RootCauseSection({ call }: { call: Call }) {
  const r = call.analysis!.result;
  const ca = r.cancellation_analysis;
  const responsible = r.responsibility.responsible_party;
  const inApp = call.booking?.cancelledBy;
  const rows: [string, string, string?][] = [
    ['Cancelled in the app', inApp ? who(inApp) : 'Not given', 'From your input (booking record)'],
    ['Suggested cancelling', who(ca.cancellation_suggestion_by), 'From the call'],
    ['Started the cancellation', who(ca.cancellation_initiated_by), 'From the call'],
    ['Caused it (root cause)', who(ca.root_cause_party), 'From the call'],
    ['Responsible', who(responsible), 'After evidence checks'],
  ];
  const differs = inApp && inApp !== 'UNKNOWN' && (responsible === 'DRIVER' || responsible === 'CUSTOMER' || responsible === 'NEITHER') && inApp !== responsible;
  const bc = r.booking_context;
  return (
    <div>
      <Sub>What happened</Sub>
      <p className="text-sm leading-relaxed text-ink/90">{r.conversation_summary}</p>
      <Sub>Actual root cause</Sub>
      <p className="text-sm font-medium text-ink">{ROOT_CAUSE_LABEL[ca.root_cause_category] ?? ca.root_cause_category}</p>
      <p className="mt-1 text-sm leading-relaxed text-ink/90">{ca.root_cause_explanation}</p>
      {bc.extra_fare_requested != null && (
        <p className="mt-2 text-sm text-ink-2">
          Extra fare asked: ₹{bc.extra_fare_requested} by {who(bc.extra_fare_requested_by).toLowerCase()}
          {bc.displayed_fare != null ? ` (app fare ₹${bc.displayed_fare})` : ''}
        </p>
      )}
      <Sub>Who did what</Sub>
      <dl className="divide-y divide-line rounded-xl border border-line">
        {rows.map(([k, v, src]) => (
          <div key={k} className="flex items-center justify-between gap-3 px-4 py-2.5">
            <dt className="text-sm text-ink-2">
              {k}
              {src && <span className="block text-[11px] text-ink-2/70">{src}</span>}
            </dt>
            <dd className={`text-sm font-semibold ${k === 'Responsible' ? 'text-em' : 'text-ink'}`}>{v}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-3 text-xs leading-relaxed text-ink-2">
        {differs
          ? `The ${who(inApp!).toLowerCase()} pressed Cancel, but the call shows the ${responsible === 'NEITHER' ? 'cancellation was not caused by either person' : `${who(responsible).toLowerCase()} caused it`}. Responsibility follows the cause, not who pressed the button.`
          : 'Responsibility follows who caused the cancellation, not who pressed the button.'}
      </p>
    </div>
  );
}

/* ---------- 3. Evidence ---------- */
export function EvidenceSection({ call, onSeek }: { call: Call; onSeek?: (s: number) => void }) {
  const a = call.analysis!;
  const checks = (list: 'supporting' | 'contradictory', i: number) => a.evidenceChecks.find((c) => c.list === list && c.index === i);
  const item = (e: EvidenceItem, i: number, list: 'supporting' | 'contradictory') => {
    const c = checks(list, i);
    const ts = parseTs(e.timestamp);
    return (
      <li key={`${list}${i}`} className="rounded-xl border border-line p-4">
        <p lang={hasTamil(e.original_statement) ? 'ta' : undefined} className="text-[15px] leading-relaxed text-ink">
          “{e.original_statement}”
        </p>
        <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink-2">
          <span className={`font-semibold ${ROLE[e.speaker].cls}`}>{ROLE[e.speaker].label}</span>
          <span>·</span>
          {onSeek && ts !== null ? (
            <button type="button" onClick={() => onSeek(ts)} className="inline-flex items-center gap-1 font-mono hover:text-em">
              <Play className="h-3 w-3" /> {e.timestamp}
            </button>
          ) : (
            <span className="font-mono">{e.timestamp}</span>
          )}
          {c && (
            <span className={`inline-flex items-center gap-1 ${c.verified ? 'text-em' : 'text-warn'}`} title={c.reason}>
              · {c.verified ? <Check className="h-3 w-3" /> : <X className="h-3 w-3" />}
              {c.verified ? 'found in transcript' : 'not found in transcript'}
            </span>
          )}
        </p>
        <p className="mt-2 text-sm leading-relaxed text-ink/85">{e.interpretation}</p>
      </li>
    );
  };
  const sup = a.result.responsibility.supporting_evidence;
  const con = a.result.responsibility.contradictory_evidence;
  return (
    <div>
      {sup.length ? <ul className="space-y-3">{sup.map((e, i) => item(e, i, 'supporting'))}</ul> : <p className="text-sm text-ink-2">The AI found no excerpt that clearly supports a decision.</p>}
      {con.length > 0 && (
        <>
          <Sub>Points against the decision</Sub>
          <ul className="space-y-3">{con.map((e, i) => item(e, i, 'contradictory'))}</ul>
        </>
      )}
      <p className="mt-4 text-xs text-ink-2">Each quote is checked against the transcript. Quotes that cannot be found are not counted as evidence.</p>
    </div>
  );
}

/* ---------- 4. Confidence & review ---------- */
export function ConfidenceSection({ call, health, onSaved }: { call: Call; health: Health | null; onSaved: () => void }) {
  const a = call.analysis!;
  const r = a.result;
  const conf = r.overall_confidence;
  const threshold = health?.config.confidenceThreshold ?? 0.7;
  const pe = a.penaltyEligibility;
  const t = call.transcript;
  const limitations = [
    ...(t?.quality.notes ?? []),
    ...(t?.quality.cutOff ? ['The call was cut off before the end.'] : []),
    ...a.speakerChecks.filter((s) => !s.agrees).map((s) => `Voice ${s.label}: speaker step said ${who(s.transcriptRole).toLowerCase()}, analysis said ${who(s.analysisRole).toLowerCase()}.`),
    ...a.validationNotes,
  ];
  return (
    <div>
      <Sub>Confidence</Sub>
      <div className="flex items-center gap-4">
        <span className="text-3xl font-semibold tabular-nums text-ink">{Math.round(conf * 100)}%</span>
        <div className="flex-1">
          <div className="h-1.5 overflow-hidden rounded-full bg-white/[0.06]">
            <div className={`h-full rounded-full ${conf >= threshold ? 'bg-em' : 'bg-warn'}`} style={{ width: `${Math.round(conf * 100)}%` }} />
          </div>
          <p className="mt-1.5 text-xs text-ink-2">Below {Math.round(threshold * 100)}%, the result becomes Unknown and a person decides.</p>
        </div>
      </div>

      <Sub>Human verification</Sub>
      <p className="text-sm text-ink">{a.humanReviewRequired ? 'Required before any decision.' : 'Required only to approve a penalty. The AI result looks complete.'}</p>
      {a.reviewReasons.length > 0 && (
        <div className="mt-2">
          <Bullets items={a.reviewReasons} />
        </div>
      )}

      {pe && pe.status !== 'NOT_APPLICABLE' && (
        <>
          <Sub>Before any penalty</Sub>
          <p className="text-sm text-ink">
            {pe.status === 'ELIGIBLE' ? `Booking and policy checks passed${pe.validPolicyRules.length ? ` (policy rule ${pe.validPolicyRules.join(', ')})` : ''}. A person must still approve.` : 'These still need checking:'}
          </p>
          {pe.status !== 'ELIGIBLE' && (
            <div className="mt-2">
              <Bullets items={pe.verificationNeeded} />
            </div>
          )}
        </>
      )}

      <Sub>Missing information</Sub>
      <Bullets items={r.responsibility.missing_information} empty="Nothing important is missing." />

      {(r.responsibility.unverified_claims?.length ?? 0) > 0 && (
        <>
          <Sub>Said in the call, not verified</Sub>
          <Bullets items={r.responsibility.unverified_claims!} />
        </>
      )}

      <Sub>Limitations</Sub>
      <Bullets items={limitations} empty="No problems found with the audio, speakers or evidence." />
      <p className="mt-2 text-xs text-ink-2">The ride is treated as accepted because a driver–customer call only happens after a driver accepts the booking.</p>

      <Review call={call} onSaved={onSaved} />
    </div>
  );
}

/* ---------- 5. JSON ---------- */
export function JsonSection({ call }: { call: Call }) {
  const [view, setView] = useState<'analysis' | 'full'>('analysis');
  const [copied, setCopied] = useState(false);
  const text = useMemo(() => JSON.stringify(view === 'analysis' ? call.analysis?.result : call, null, 2), [view, call]);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  };
  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex rounded-lg border border-line p-0.5 text-xs">
          {(
            [
              ['analysis', 'AI analysis'],
              ['full', 'Full API response'],
            ] as const
          ).map(([v, l]) => (
            <button key={v} type="button" onClick={() => setView(v)} className={`rounded-md px-3 py-1.5 font-medium transition ${view === v ? 'bg-em/15 text-em' : 'text-ink-2 hover:text-ink'}`}>
              {l}
            </button>
          ))}
        </div>
        <button type="button" onClick={copy} className="btn-ghost min-h-[34px] px-3 text-xs">
          {copied ? <Check className="h-3.5 w-3.5 text-em" /> : <Copy className="h-3.5 w-3.5" />}
          {copied ? 'Copied' : 'Copy JSON'}
        </button>
      </div>
      <pre className="max-h-[480px] overflow-auto rounded-xl border border-line bg-bg-2 p-4 font-mono text-[12px] leading-relaxed text-ink/85">{text}</pre>
      <p className="mt-2 text-xs text-ink-2">{view === 'analysis' ? 'The structured JSON returned by the analysis model, after the server’s evidence and safety checks.' : 'The complete record returned by GET /api/calls/:id.'}</p>
    </div>
  );
}
