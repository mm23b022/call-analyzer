import { ChevronDown } from 'lucide-react';
import { useId, useState, type ReactNode } from 'react';

/** A section that starts closed. Only its title shows until it is opened. */
export function Collapsible({ title, hint, children }: { title: string; hint?: ReactNode; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <section className="border-b border-line last:border-b-0">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-controls={id} className="flex w-full items-center gap-3 px-5 py-4 text-left transition hover:bg-white/[0.02]">
        <ChevronDown className={`h-4 w-4 shrink-0 text-ink-2 transition-transform ${open ? 'rotate-0 text-em' : '-rotate-90'}`} />
        <span className="flex-1 text-[15px] font-medium text-ink">{title}</span>
        {hint && <span className="shrink-0 text-xs text-ink-2">{hint}</span>}
      </button>
      {open && (
        <div id={id} className="animate-fadein px-5 pb-6 sm:pl-12">
          {children}
        </div>
      )}
    </section>
  );
}
