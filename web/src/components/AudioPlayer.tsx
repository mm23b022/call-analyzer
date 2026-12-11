import { Pause, Play } from 'lucide-react';
import { forwardRef, useImperativeHandle, useRef, useState } from 'react';
import { clock } from '../lib/format';

export interface PlayerHandle {
  /** Jump to a moment in the call and play from there. */
  seek: (sec: number) => void;
}

/** Small dark audio player: play/pause, a seek bar and the time. */
export const AudioPlayer = forwardRef<PlayerHandle, { src: string; onTime?: (t: number) => void; onDuration?: (d: number) => void; className?: string }>(function AudioPlayer(
  { src, onTime, onDuration, className = '' },
  ref,
) {
  const a = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [t, setT] = useState(0);
  const [d, setD] = useState(0);
  const [failed, setFailed] = useState(false);

  useImperativeHandle(ref, () => ({
    seek: (sec) => {
      const el = a.current;
      if (!el) return;
      el.currentTime = Math.max(0, sec - 0.3);
      el.play().catch(() => {});
    },
  }));

  const toggle = () => {
    const el = a.current;
    if (!el) return;
    el.paused ? el.play().catch(() => setFailed(true)) : el.pause();
  };

  return (
    <div className={`flex items-center gap-3 ${className}`}>
      <audio
        ref={a}
        src={src}
        preload="metadata"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => setPlaying(false)}
        onError={() => setFailed(true)}
        onLoadedMetadata={(e) => {
          const dur = e.currentTarget.duration;
          if (Number.isFinite(dur)) {
            setD(dur);
            onDuration?.(dur);
          }
        }}
        onTimeUpdate={(e) => {
          setT(e.currentTarget.currentTime);
          onTime?.(e.currentTarget.currentTime);
        }}
      />
      <button
        type="button"
        onClick={toggle}
        disabled={failed}
        aria-label={playing ? 'Pause' : 'Play'}
        className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-em text-[#04140C] transition hover:bg-[#19DB93] disabled:bg-em-mute disabled:text-ink-2"
      >
        {playing ? <Pause className="h-4 w-4" fill="currentColor" /> : <Play className="ml-0.5 h-4 w-4" fill="currentColor" />}
      </button>
      {failed ? (
        <span className="text-xs text-ink-2">This browser cannot play this file, but it can still be analysed.</span>
      ) : (
        <>
          <input
            type="range"
            min={0}
            max={d || 1}
            step={0.1}
            value={Math.min(t, d || 1)}
            onChange={(e) => {
              if (a.current) a.current.currentTime = Number(e.target.value);
            }}
            aria-label="Seek"
            className="h-1 flex-1 cursor-pointer accent-em"
          />
          <span className="w-[78px] shrink-0 text-right font-mono text-[11px] tabular-nums text-ink-2">
            {clock(t)} / {clock(d)}
          </span>
        </>
      )}
    </div>
  );
});
