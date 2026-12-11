import { KeyRound, Plus } from 'lucide-react';
import { useEffect, useState } from 'react';
import { CallScreen } from './components/CallScreen';
import { NewCall } from './components/NewCall';
import { api, getToken, setToken } from './lib/api';
import type { Health } from './lib/types';

function useRoute() {
  const read = () => window.location.hash.replace(/^#\/?/, '');
  const [route, setRoute] = useState(read);
  useEffect(() => {
    const on = () => {
      setRoute(read());
      window.scrollTo({ top: 0 });
    };
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return route;
}

function Wordmark() {
  return (
    <a href="#/" className="flex items-center gap-2.5" aria-label="NURA Call Intelligence, new analysis">
      <svg width="28" height="28" viewBox="0 0 32 32" aria-hidden>
        <rect width="32" height="32" rx="9" fill="#0F2219" stroke="#1E4434" />
        <path d="M9 23V9.5l14 13V9" fill="none" stroke="#00D084" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      <span className="whitespace-nowrap text-[12px] font-bold tracking-[0.14em] text-ink sm:text-[13px] sm:tracking-[0.2em]">
        NURA <span className="font-semibold text-em">CALL INTELLIGENCE</span>
      </span>
    </a>
  );
}

export default function App() {
  const route = useRoute();
  const [health, setHealth] = useState<Health | null>(null);
  const [healthError, setHealthError] = useState(false);
  const [token, setTok] = useState(getToken());
  const callId = route.startsWith('call/') ? route.slice(5) : null;

  useEffect(() => {
    api
      .health()
      .then((h) => {
        setHealth(h);
        setHealthError(false);
      })
      .catch(() => setHealthError(true));
  }, []);

  return (
    <div className="flex min-h-screen flex-col">
      <header className="mx-auto flex w-full max-w-[680px] items-center justify-between gap-3 px-5 pb-2 pt-7">
        <Wordmark />
        {callId && (
          <a href="#/" className="btn-ghost min-h-[38px] shrink-0 px-3 text-xs" aria-label="New analysis">
            <Plus className="h-4 w-4" />
            <span className="max-sm:sr-only">New analysis</span>
          </a>
        )}
      </header>

      <main className="mx-auto w-full max-w-[680px] flex-1 px-5 pb-16 pt-8">
        {healthError && <p className="mb-6 rounded-xl border border-err/30 bg-err/10 px-4 py-3 text-sm text-err">Cannot reach the server. Start it with npm run dev, then reload this page.</p>}
        {health && !health.config.apiKeyConfigured && (
          <p className="mb-6 rounded-xl border border-err/30 bg-err/10 px-4 py-3 text-sm text-err">The server has no GEMINI_API_KEY. Add it to the .env file and restart the server.</p>
        )}
        {health && health.config.apiKeyConfigured && health.gemini && !health.gemini.keyValid && (
          <p className="mb-6 rounded-xl border border-err/30 bg-err/10 px-4 py-3 text-sm text-err">{health.gemini.message}</p>
        )}
        {health?.config.accessTokenRequired && (
          <label className="mb-6 flex items-center gap-2 rounded-xl border border-line px-3 py-2">
            <KeyRound className="h-4 w-4 shrink-0 text-ink-2" />
            <input
              type="password"
              value={token}
              onChange={(e) => {
                setTok(e.target.value);
                setToken(e.target.value);
              }}
              placeholder="Access token"
              aria-label="Access token"
              className="h-8 flex-1 bg-transparent text-sm text-ink outline-none placeholder:text-ink-2/60"
            />
          </label>
        )}
        {callId ? <CallScreen key={callId} id={callId} health={health} /> : <NewCall health={health} />}
      </main>

      <footer className="mx-auto w-full max-w-[680px] px-5 pb-8 text-center text-[11px] text-ink-2/70">
        AI recommendation only. A person makes the final decision, and no penalty is applied automatically.
      </footer>
    </div>
  );
}
