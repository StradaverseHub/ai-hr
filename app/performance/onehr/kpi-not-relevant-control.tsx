'use client';

/**
 * OneHR's "Not relevant" control for one KPI line on the line manager's card. Not rendered anywhere yet: the writer
 * (kpi-not-relevant-service) has no Postgres side, so the three calls are handed in. The server decides every refusal
 * and every weight; this only shows them.
 */
import { useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { NR_REASON_WORDS, nrG, type NrMode } from '@/packs/performance/onehr/kpi-not-relevant-model';
import { NR_WORDS as W } from '@/packs/performance/onehr/kpi-not-relevant-words';
import type { nrApply, nrPreview, nrPutBack } from '@/packs/performance/onehr/kpi-not-relevant-service';

type Ask = { lineId: number; mode: NrMode; weights: Record<string, string> | null };
export type NrCalls = {
  preview: (ask: Ask) => ReturnType<typeof nrPreview>;
  apply: (ask: Ask & { reason: string; seen: string }) => ReturnType<typeof nrApply>;
  putBack: (ask: { lineId: number; eventId: number; seen: string }) => ReturnType<typeof nrPutBack>;
};
type Preview = Extract<Awaited<ReturnType<typeof nrPreview>>, { ok: true }>;

const pct = (w: number) => `${nrG(w)}%`;
const button = 'min-h-11 rounded px-3 text-sm font-medium disabled:opacity-50';
const plain = `${button} text-primary hover:bg-muted`;
const primary = `${button} bg-primary text-primary-foreground`;
const overlay = 'fixed inset-0 z-40 bg-black/40';
const panel = 'fixed left-1/2 top-1/2 z-40 max-h-[85dvh] w-[calc(100%_-_2rem)] max-w-xl -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-lg border border-border bg-card p-5 text-foreground shadow-xl';

export function KpiNotRelevantControl({ line, lines, who, ok, why, event, calls, onDone }: {
  line: { id: number; name: string; weight: number };
  lines: readonly { id: number; name: string }[];
  who: string;
  /** Whether this line can be marked, and why not. Refused with no words (a unit's line, the gate) shows no control. */
  ok: boolean;
  why: string;
  event: { id: number; reason: string; was: number; locked: boolean; seen: string } | null;
  calls: NrCalls;
  onDone: () => void;
}) {
  if (event) return <PutBack line={line} event={event} calls={calls} onDone={onDone} />;
  if (!ok && !why) return null;
  return <Mark line={line} lines={lines} who={who} ok={ok} why={why} calls={calls} onDone={onDone} />;
}

function Mark({ line, lines, who, ok, why, calls, onDone }: Omit<Parameters<typeof KpiNotRelevantControl>[0], 'event'>) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [mode, setMode] = useState<NrMode>('equal');
  const [weights, setWeights] = useState<Record<string, string>>({});
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const words = reason.split(/\s+/).filter(Boolean).length;

  const ask = (m: NrMode, w: Record<string, string>): Ask => ({ lineId: line.id, mode: m, weights: m === 'own' ? w : null });
  const [latest] = useState(() => ({ n: 0 }));
  async function check(m: NrMode, w: Record<string, string>) {
    const n = ++latest.n;
    setPreview(null);
    try {
      // The first check is always the equal spread: it names the lines that take weight, which the own mode then types.
      const r = await calls.preview(ask(m, w));
      if (n !== latest.n) return;
      if (r.ok) { setPreview(r); setError(''); } else setError(r.error);
    } catch {
      if (n === latest.n) setError(W.checkFailed);
    }
  }
  // The equal-spread plan of the open dialog: who takes weight and what each line holds now.
  const [base, setBase] = useState<Preview['plan'] | null>(null);
  async function start() {
    setOpen(true); setReason(''); setMode('equal'); setWeights({}); setError(''); setPreview(null); setBase(null);
    const n = ++latest.n;
    try {
      const r = await calls.preview(ask('equal', {}));
      if (n !== latest.n) return;
      if (r.ok) { setPreview(r); setBase(r.plan); } else setError(r.error);
    } catch {
      if (n === latest.n) setError(W.checkFailed);
    }
  }
  async function confirm() {
    if (!preview) return;
    setBusy(true);
    try {
      const r = await calls.apply({ ...ask(mode, weights), reason, seen: preview.seen });
      if (r.ok) { setOpen(false); onDone(); } else setError(r.error);
    } catch {
      setError(W.checkFailed);
    } finally {
      setBusy(false);
    }
  }
  function pick(m: NrMode) {
    setMode(m);
    void check(m, weights);
  }
  function type(id: number, value: string) {
    const next = { ...weights, [String(id)]: value };
    setWeights(next);
    void check('own', next);
  }

  return <Dialog.Root open={open} onOpenChange={(o) => { if (!busy) setOpen(o); }}>
    <button type="button" className={plain} disabled={!ok} title={why || W.openTitle} onClick={() => void start()}>{W.open}</button>
    <Dialog.Portal><Dialog.Overlay className={overlay} /><Dialog.Content className={panel}>
      <Dialog.Title className="text-base font-semibold">{W.heading}</Dialog.Title>
      <Dialog.Description className="mt-2 text-sm text-muted-foreground">{W.intro(line.name, pct(line.weight), who)}</Dialog.Description>
      <label className="mt-4 block text-sm font-medium">{W.why}
        <span className="block text-xs font-normal text-muted-foreground">{W.whyNote(who)}</span>
        <textarea className="mt-1 w-full rounded border border-border bg-card p-2 text-sm" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} />
        <span className="block text-right text-xs font-normal text-muted-foreground">{W.words(words, NR_REASON_WORDS)}</span>
      </label>
      <fieldset className="mt-3 space-y-2"><legend className="text-sm font-medium">{W.where(pct(line.weight))}</legend>
        {(['equal', 'own'] as const).map((m) => <label key={m} className="flex min-h-11 items-center gap-2 text-sm">
          <input type="radio" name={`nr-${line.id}`} checked={mode === m} onChange={() => pick(m)} />
          <span>{m === 'equal' ? W.equal : W.own}<span className="block text-xs text-muted-foreground">{m === 'equal' ? W.equalSub : W.ownSub}</span></span>
        </label>)}
      </fieldset>
      {base && <table className="mt-3 w-full text-right text-sm tabular-nums">
        <thead><tr><th scope="col" className="py-2 text-left">{W.kpi}</th><th scope="col" className="px-2">{W.now}</th><th scope="col" className="px-2">{W.next}</th></tr></thead>
        <tbody>{lines.map((l) => {
          const takes = base.receivers.includes(l.id), now = base.now.get(l.id), next = preview?.plan.next.get(l.id);
          return <tr key={l.id} className="border-t border-border">
            <th scope="row" className="py-2 text-left font-normal">{l.name}{!takes && l.id !== line.id && <span className="block text-xs text-muted-foreground">{W.keeps}</span>}</th>
            <td className="px-2">{now === undefined ? '' : pct(now)}</td>
            <td className="px-2">{mode === 'own' && takes
              ? <input className="w-20 rounded border border-border bg-card p-1 text-right" inputMode="decimal" aria-label={W.newWeight(l.name)} value={weights[String(l.id)] ?? ''} onChange={(e) => type(l.id, e.target.value)} />
              : next === undefined ? '' : pct(next)}</td>
          </tr>;
        })}</tbody>
        <tfoot><tr className="border-t border-border font-semibold"><th scope="row" className="py-2 text-left">{W.total}</th><td className="px-2">{pct(base.totalNow)}</td><td className="px-2">{preview ? pct(preview.plan.totalAfter) : ''}</td></tr></tfoot>
      </table>}
      {error && <p role="alert" className="mt-3 text-sm text-destructive">{error}</p>}
      <div className="mt-4 flex justify-end gap-2">
        <Dialog.Close asChild><button type="button" className={plain} disabled={busy}>{W.cancel}</button></Dialog.Close>
        <button type="button" className={primary} disabled={busy || !preview || !words || words > NR_REASON_WORDS} onClick={() => void confirm()}>{W.confirm}</button>
      </div>
    </Dialog.Content></Dialog.Portal>
  </Dialog.Root>;
}

function PutBack({ line, event, calls, onDone }: {
  line: { id: number; name: string }; event: NonNullable<Parameters<typeof KpiNotRelevantControl>[0]['event']>; calls: NrCalls; onDone: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function confirm() {
    setBusy(true);
    try {
      const r = await calls.putBack({ lineId: line.id, eventId: event.id, seen: event.seen });
      if (r.ok) { setOpen(false); onDone(); } else setError(r.error);
    } catch {
      setError(W.putBackFailed);
    } finally {
      setBusy(false);
    }
  }
  return <div className="rounded border border-border bg-muted p-3 text-sm">
    <p className="font-medium">{W.heading}</p>
    <p className="mt-1 text-muted-foreground">{event.reason}</p>
    {!event.locked && <Dialog.Root open={open} onOpenChange={(o) => { if (!busy) { setOpen(o); setError(''); } }}>
      <div className="mt-2 flex justify-end"><Dialog.Trigger asChild><button type="button" className={plain}>{W.putBack}</button></Dialog.Trigger></div>
      <Dialog.Portal><Dialog.Overlay className={overlay} /><Dialog.Content className={panel}>
        <Dialog.Title className="text-base font-semibold">{W.putBack}</Dialog.Title>
        <Dialog.Description className="mt-2 text-sm">{W.putBackMessage(line.name, pct(event.was))}</Dialog.Description>
        {error && <p role="alert" className="mt-3 text-sm text-destructive">{error}</p>}
        <div className="mt-4 flex justify-end gap-2">
          <Dialog.Close asChild><button type="button" className={plain} disabled={busy}>{W.cancel}</button></Dialog.Close>
          <button type="button" className={primary} disabled={busy} onClick={() => void confirm()}>{W.putBack}</button>
        </div>
      </Dialog.Content></Dialog.Portal>
    </Dialog.Root>}
  </div>;
}
