import { FileAudio, RefreshCw, UploadCloud, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { bytes, clock } from '../lib/format';
import { AudioPlayer } from './AudioPlayer';

const ACCEPT = '.mp3,.wav,.m4a,.webm,audio/mpeg,audio/wav,audio/x-wav,audio/mp4,audio/x-m4a,audio/webm';

/** Drag-and-drop audio picker with file name, duration, playback, replace and remove. */
export function Uploader({ file, onFile, onDuration, duration, maxMb }: { file: File | null; onFile: (f: File | null) => void; onDuration: (d: number | null) => void; duration: number | null; maxMb: number }) {
  const [drag, setDrag] = useState(false);
  const [error, setError] = useState('');
  const [url, setUrl] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!file) return setUrl(null);
    const u = URL.createObjectURL(file);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [file]);

  const pick = (f: File | undefined) => {
    setError('');
    if (!f) return;
    if (!/\.(mp3|wav|m4a|webm)$/i.test(f.name) && !f.type.startsWith('audio/')) return setError('Please choose an MP3, WAV, M4A or WEBM file.');
    if (f.size > maxMb * 1024 * 1024) return setError(`This file is too large. The limit is ${maxMb} MB.`);
    onDuration(null);
    onFile(f);
  };

  const browse = () => input.current?.click();
  const hidden = <input ref={input} type="file" accept={ACCEPT} className="hidden" onChange={(e) => (pick(e.target.files?.[0]), (e.target.value = ''))} />;

  if (file && url)
    return (
      <div className="panel p-4">
        {hidden}
        <div className="flex items-center gap-3">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-em/10 text-em">
            <FileAudio className="h-5 w-5" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium text-ink">{file.name}</p>
            <p className="text-xs text-ink-2">
              {duration ? clock(duration) : 'Reading length…'} · {bytes(file.size)}
            </p>
          </div>
          <button type="button" onClick={browse} className="grid h-9 w-9 place-items-center rounded-lg text-ink-2 transition hover:bg-white/5 hover:text-ink" aria-label="Replace recording" title="Replace">
            <RefreshCw className="h-4 w-4" />
          </button>
          <button type="button" onClick={() => (onFile(null), onDuration(null))} className="grid h-9 w-9 place-items-center rounded-lg text-ink-2 transition hover:bg-err/10 hover:text-err" aria-label="Remove recording" title="Remove">
            <X className="h-4 w-4" />
          </button>
        </div>
        <AudioPlayer key={url} src={url} onDuration={onDuration} className="mt-4" />
        {error && <p className="mt-3 text-xs text-err">{error}</p>}
      </div>
    );

  return (
    <div>
      {hidden}
      <button
        type="button"
        onClick={browse}
        onDragOver={(e) => (e.preventDefault(), setDrag(true))}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDrag(false);
          pick(e.dataTransfer.files?.[0]);
        }}
        className={`flex w-full flex-col items-center justify-center rounded-2xl border border-dashed px-6 py-10 text-center transition ${drag ? 'border-em bg-em/[0.06]' : 'border-line bg-card/60 hover:border-em/50 hover:bg-card'}`}
      >
        <span className="grid h-12 w-12 place-items-center rounded-2xl bg-em/10 text-em">
          <UploadCloud className="h-6 w-6" />
        </span>
        <span className="mt-4 text-[15px] font-medium text-ink">Drop the call recording here</span>
        <span className="mt-1 text-sm text-ink-2">
          or <span className="text-em underline-offset-2 hover:underline">browse</span> · MP3, WAV, M4A, WEBM · up to {maxMb} MB
        </span>
      </button>
      {error && <p className="mt-2 text-xs text-err">{error}</p>}
    </div>
  );
}
