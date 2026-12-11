import { AlertTriangle, Check, Loader2, RotateCcw } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../lib/api';
import { clock, STAGES, who } from '../lib/format';
import { outcome, STATUS_TEXT } from '../lib/outcome';
import type { Call, Health } from '../lib/types';
import { AudioPlayer, type PlayerHandle } from './AudioPlayer';
import { Collapsible } from './Collapsible';
import { ConfidenceSection, EvidenceSection, JsonSection, RootCauseSection, TranscriptSection } from './Sections';

export function CallScreen({ id, health }: { id: string; health: Health | null }) {
  const [call, setCall] = useState<Call | null>(null);
  const [error, setError] = useState('');
  const [time, setTime] = useState(0);
  const player = useRef<PlayerHandle>(null);

  const load = useCallback(async () => {
    try {
      const c = await api.call(id);
      setCall(c);
      setError('');
      return c;
    } catch (e) {
      setError((e as Error).message);
      return null;
    }
  }, [id]);

  useEffect(() => {
    load();
  }, [load]);

  // Poll while the analysis runs
  useEffect(() => {
    if (!call || (call.status !== 'processing' && !call.running)) return;
    const t = setInterval(load, 1200);
    return () => clearInterval(t);
  }, [call?.status, call?.running, load]);

  const retry = async () => {
    setError('');
    try {
      await api.analyze(id);
      await load();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  if (!call)
    return error ? (
      <Notice title="Could not open this call" body={error} />
    ) : (
      <div className="grid place-items-center py-24 text-ink-2">
        <Loader2 className="h-6 w-6 animate-spin" />
      </div>
    );

  const fileLine = (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-ink-2">
      <span className="max-w-full truncate text-ink">{call.fileName}</span>
      <span>· {clock(call.durationSec)}</span>
      {call.booking?.cancelledBy && <span>· Cancelled in the app by {who(call.booking.cancelledBy).toLowerCase()}</span>}
    </div>
  );

  if (call.status === 'error')
    return (
      <div className="animate-fadein space-y-6">
        {fileLine}
        <div className="panel p-6">
          <p className="flex items-center gap-2 text-[15px] font-semibold text-ink">
            <AlertTriangle className="h-5 w-5 text-err" /> The analysis did not finish
          </p>
          <p className="mt-2 text-sm text-ink-2">
            It stopped while {call.error?.stage.replace('_', ' ') ?? 'working'}: {call.error?.message ?? 'unknown error'}
          </p>
          <div className="mt-5 flex flex-wrap gap-3">
            <button onClick={retry} className="btn-primary" disabled={!call.hasAudio}>
              <RotateCcw className="h-4 w-4" /> Try again
            </button>
            <a href="#/" className="btn-ghost">
              New analysis
            </a>
          </div>
          {error && <p className="mt-3 text-sm text-err">{error}</p>}
        </div>
      </div>
    );

  if (!call.analysis || call.status !== 'done') return <Working call={call} onStart={retry} error={error} fileLine={fileLine} />;
  if (!call.analysis.result?.cancellation_analysis)
    return (
      <div className="space-y-6">
        {fileLine}
        <Notice title="Analysed with an older version" body="Run it again to see the result in this format." action={<button onClick={retry} className="btn-primary mt-5">Analyse again</button>} />
      </div>
    );

  const o = outcome(call);
  const word = o.headline;
  const accent = word === 'UNKNOWN' ? 'text-warn' : word === 'NEITHER' ? 'text-ink' : 'text-em';
  const statusCls = o.status === 'RECOMMENDED' ? 'border-em/40 bg-em/10 text-em' : o.status === 'PENDING' ? 'border-warn/40 bg-warn/10 text-warn' : 'border-line bg-white/[0.03] text-ink-2';
  const review = call.review;

  return (
    <div className="animate-fadein space-y-6">
      <div className="space-y-3">
        {fileLine}
        {call.hasAudio && <AudioPlayer ref={player} src={api.audioUrl(call.id)} onTime={setTime} />}
      </div>

      <section className="panel relative overflow-hidden px-6 py-9 text-center sm:px-10">
        <div className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-em/60 to-transparent" />
        <p className="eyebrow">Who should be penalised?</p>
        <p className={`mt-4 text-[44px] font-bold leading-none tracking-[-0.02em] sm:text-[56px] ${accent}`}>{word}</p>
        {word === 'UNKNOWN' && <p className="mt-2 text-sm font-semibold uppercase tracking-[0.12em] text-warn">Human review required</p>}
        <p className="mx-auto mt-5 max-w-md text-[15px] leading-relaxed text-ink/85">{o.reason}</p>
        <p className={`mx-auto mt-6 inline-flex items-center gap-2 rounded-2xl border px-4 py-2 text-center text-sm font-medium ${statusCls}`}>
          <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-current" />
          {STATUS_TEXT[o.status]}
          {word === 'UNKNOWN' && ' · a person must decide'}
        </p>
        <p className="mt-3 text-xs text-ink-2">No penalty is applied automatically.</p>
        {review && (
          <p className="mx-auto mt-4 flex max-w-md items-center justify-center gap-1.5 text-xs text-ink-2">
            <Check className="h-3.5 w-3.5 text-em" />
            Reviewed by {review.reviewer}: {review.finalDecision.replace('_RESPONSIBLE', '').toLowerCase()} responsible
            {review.penaltyHeld ? ', penalty on hold' : review.customerPenalty || review.driverPenalty ? ', penalty approved' : ''}
          </p>
        )}
      </section>

      <div className="panel overflow-hidden">
        <Collapsible title="View Transcript" hint={call.transcript ? `${call.transcript.segments.length} lines` : undefined}>
          {call.transcript ? <TranscriptSection call={call} time={time} onSeek={(s) => player.current?.seek(s)} canPlay={call.hasAudio} /> : <p className="text-sm text-ink-2">No transcript.</p>}
        </Collapsible>
        <Collapsible title="View Root Cause Analysis">
          <RootCauseSection call={call} />
        </Collapsible>
        <Collapsible title="View Supporting Evidence" hint={`${call.analysis.result.responsibility.supporting_evidence.length} excerpts`}>
          <EvidenceSection call={call} onSeek={call.hasAudio ? (s) => player.current?.seek(s) : undefined} />
        </Collapsible>
        <Collapsible title="View AI Confidence & Review" hint={`${Math.round(call.analysis.result.overall_confidence * 100)}%`}>
          <ConfidenceSection call={call} health={health} onSaved={load} />
        </Collapsible>
        <Collapsible title="View Technical Details (JSON)">
          <JsonSection call={call} />
        </Collapsible>
      </div>
    </div>
  );
}

function Working({ call, onStart, error, fileLine }: { call: Call; onStart: () => void; error: string; fileLine: React.ReactNode }) {
  const idx = STAGES.findIndex((s) => s.key === call.stage);
  return (
    <div className="animate-fadein space-y-6">
      {fileLine}
      <section className="panel px-6 py-8">
        <p className="eyebrow text-center">Analysing the call</p>
        <ol className="mx-auto mt-6 max-w-xs space-y-3.5">
          {STAGES.map((s, i) => {
            const done = i < idx || call.stages.some((x) => x.stage === s.key && x.ok);
            const now = i === idx && call.status === 'processing' && !done;
            return (
              <li key={s.key} className="flex items-center gap-3 text-sm">
                <span className={`grid h-6 w-6 shrink-0 place-items-center rounded-full border ${done ? 'border-em bg-em text-[#04140C]' : now ? 'border-em text-em' : 'border-line text-ink-2'}`}>
                  {done ? <Check className="h-3.5 w-3.5" strokeWidth={3} /> : now ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <span className="h-1 w-1 rounded-full bg-current" />}
                </span>
                <span className={done || now ? 'text-ink' : 'text-ink-2'}>{s.label}</span>
              </li>
            );
          })}
        </ol>
        <p className="mt-7 text-center text-xs text-ink-2">Usually 15–40 seconds. You can leave this page; it keeps running.</p>
        {call.status === 'uploaded' && !call.running && (
          <div className="mt-5 text-center">
            <button onClick={onStart} className="btn-primary">
              Start analysis
            </button>
          </div>
        )}
        {error && <p className="mt-3 text-center text-sm text-err">{error}</p>}
      </section>
    </div>
  );
}

export function Notice({ title, body, action }: { title: string; body: string; action?: React.ReactNode }) {
  return (
    <div className="panel p-8 text-center">
      <p className="text-[15px] font-semibold text-ink">{title}</p>
      <p className="mt-1 text-sm text-ink-2">{body}</p>
      {action}
      <div className="mt-5">
        <a href="#/" className="btn-link">
          Start a new analysis
        </a>
      </div>
    </div>
  );
}
