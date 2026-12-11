import { Car, Loader2, UserRound } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import type { Health, Sample } from '../lib/types';
import { Uploader } from './Uploader';

type Canceller = 'DRIVER' | 'CUSTOMER';

export function NewCall({ health }: { health: Health | null }) {
  const [file, setFile] = useState<File | null>(null);
  const [duration, setDuration] = useState<number | null>(null);
  const [cancelledBy, setCancelledBy] = useState<Canceller | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [samples, setSamples] = useState<Sample[]>([]);
  const [showSamples, setShowSamples] = useState(false);
  const [loadingSample, setLoadingSample] = useState<string | null>(null);
  const maxMb = health?.config.maxUploadMb ?? 25;
  const ready = !!file && !!cancelledBy && progress === null;

  useEffect(() => {
    api.samples().then(setSamples).catch(() => setSamples([]));
  }, []);

  const useSample = async (s: Sample) => {
    setError('');
    setLoadingSample(s.id);
    try {
      setDuration(null);
      setFile(await api.sampleFile(s));
      const c = s.booking?.cancelledBy;
      if (c === 'DRIVER' || c === 'CUSTOMER') setCancelledBy(c);
      setShowSamples(false);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoadingSample(null);
    }
  };

  const analyse = async () => {
    if (!file || !cancelledBy) return;
    setError('');
    setProgress(0);
    try {
      // "Who cancelled" is booking metadata only: it tells the AI who pressed Cancel in the app, never who caused it.
      // A driver–customer call happens only after a driver has accepted the booking, so the ride is marked as accepted.
      const call = await api.upload(file, duration, { cancelledBy, rideAccepted: 'YES' }, setProgress);
      await api.analyze(call.id);
      window.location.hash = `#/call/${call.id}`;
    } catch (e) {
      setError((e as Error).message);
      setProgress(null);
    }
  };

  return (
    <div className="animate-fadein space-y-8">
      <section>
        <h2 className="mb-3 text-[15px] font-semibold text-ink">Upload call recording</h2>
        <Uploader file={file} onFile={setFile} duration={duration} onDuration={setDuration} maxMb={maxMb} />
        {samples.length > 0 && !file && (
          <div className="mt-3">
            <button type="button" onClick={() => setShowSamples((s) => !s)} className="btn-link">
              {showSamples ? 'Hide sample calls' : 'No recording at hand? Use a sample call'}
            </button>
            {showSamples && (
              <ul className="panel mt-2 divide-y divide-line overflow-hidden">
                {samples.map((s) => (
                  <li key={s.id}>
                    <button type="button" onClick={() => useSample(s)} disabled={!!loadingSample} className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition hover:bg-white/[0.03]">
                      <span className="min-w-0">
                        <span className="block truncate text-sm text-ink">{s.title}</span>
                        <span className="block text-xs text-ink-2">{s.language} · synthetic voices</span>
                      </span>
                      {loadingSample === s.id && <Loader2 className="h-4 w-4 animate-spin text-em" />}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </section>

      <section>
        <h2 className="text-[15px] font-semibold text-ink">Who cancelled the ride?</h2>
        <p className="mb-3 mt-1 text-sm text-ink-2">Who pressed Cancel in the app. This may not be the person who caused it.</p>
        <div className="grid grid-cols-2 gap-3" role="radiogroup" aria-label="Who cancelled the ride">
          {(
            [
              ['DRIVER', 'Driver', Car],
              ['CUSTOMER', 'Customer', UserRound],
            ] as const
          ).map(([v, label, Icon]) => {
            const on = cancelledBy === v;
            return (
              <button
                key={v}
                type="button"
                role="radio"
                aria-checked={on}
                onClick={() => setCancelledBy(v)}
                className={`flex h-16 items-center justify-center gap-2.5 rounded-2xl border text-[15px] font-medium transition ${on ? 'border-em bg-em/[0.08] text-ink' : 'border-line bg-card/60 text-ink-2 hover:border-em/40 hover:text-ink'}`}
              >
                <Icon className={`h-5 w-5 ${on ? 'text-em' : ''}`} />
                {label}
              </button>
            );
          })}
        </div>
      </section>

      <div>
        <button type="button" onClick={analyse} disabled={!ready || (health ? !health.config.apiKeyConfigured : false)} className="btn-primary h-14 w-full text-base">
          {progress !== null ? (
            <>
              <Loader2 className="h-5 w-5 animate-spin" /> {progress < 100 ? `Uploading ${progress}%` : 'Starting analysis…'}
            </>
          ) : (
            'Analyse Call'
          )}
        </button>
        {!ready && progress === null && <p className="mt-2 text-center text-xs text-ink-2">{!file ? 'Add a call recording to continue.' : 'Choose who cancelled the ride to continue.'}</p>}
        {error && <p className="mt-3 rounded-xl border border-err/30 bg-err/10 px-4 py-3 text-sm text-err">{error}</p>}
      </div>
    </div>
  );
}
