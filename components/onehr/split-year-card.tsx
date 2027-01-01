'use client';
import { useEffect, useRef, useState } from 'react';
import { btnGhost, btnPrimary } from '@/components/ui';
import type { SplitCard, SplitResult } from '@/packs/performance/onehr/split-year-service';

/** What a weighting would give (the preview service's answer). */
export type SplitPreview =
  | { ok: true; weightMid: number; weightYe: number; text: string; band: string | null; figure: string }
  | { ok: false; error: string };

type Props = {
  card: SplitCard;
  /** Server actions around markSplitYear / removeSplitYear / previewSplitYear, one `withTenant` transaction each. */
  save: (form: FormData) => Promise<SplitResult>;
  remove: (form: FormData) => Promise<SplitResult>;
  preview: (subjectId: number, weightMid: string) => Promise<SplitPreview>;
};

const field = 'mt-1 w-full rounded-md border border-border bg-card px-3 py-2 text-sm';
const label = 'block text-xs font-medium text-muted-foreground';

/** OneHR's "Transferred" card on a person's page (super admin, active Year-End cycle). Every word is production's. */
export function SplitYearCard({ card, save, remove, preview }: Props) {
  const [open, setOpen] = useState(false);
  const [weight, setWeight] = useState(String(card.weightMid));
  const [remark, setRemark] = useState('');
  const [shown, setShown] = useState<SplitPreview | null>(null);
  const [asking, setAsking] = useState<'save' | 'remove' | null>(null);
  const [said, setSaid] = useState<SplitResult | null>(null);
  const [busy, setBusy] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const weightYe = 100 - Number(weight);
  const f = card.figures;

  useEffect(() => {
    if (!open) return;
    let live = true;
    const wait = setTimeout(() => { void preview(card.subjectId, weight).then((p) => { if (live) setShown(p); }); }, 300);
    return () => { live = false; clearTimeout(wait); };
  }, [open, weight, card.subjectId, preview]);

  function ask(what: 'save' | 'remove') {
    if (what === 'remove') setRemark('');
    setSaid(null);
    setAsking(what);
    dialog.current?.showModal();
  }

  async function confirm() {
    const form = new FormData();
    form.set('subjectId', String(card.subjectId));
    form.set('weightMid', weight);
    form.set('remark', remark);
    form.set('seen', card.seen);
    setBusy(true);
    const out = await (asking === 'remove' ? remove(form) : save(form));
    setBusy(false);
    setSaid(out);
    dialog.current?.close();
    if (out.ok) setOpen(false);
  }

  const title = asking === 'remove' ? 'Remove the transferred mark?' : card.on ? 'Change the weights?' : 'Mark as transferred?';
  const question = asking === 'remove'
    ? `Remove the transferred mark from ${card.name}? Their Year-End result goes back to their Year-End lines alone.`
    : `${card.on ? 'Change ' : 'Mark '}${card.name}${card.on ? ': Mid-Year ' : ' as transferred: Mid-Year '}${weight}% / Year-End ${weightYe}%?`;
  const verb = asking === 'remove' ? 'Remove' : card.on ? 'Change weights' : 'Mark transferred';
  const result = shown?.ok ? shown : null;

  return (
    <section aria-label="Transferred" className="space-y-3 rounded-xl border border-border bg-card p-4">
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <span className="font-semibold">Transferred</span>
        {card.on ? (
          <>
            <span><b>{card.roleFrom}</b> <span aria-hidden="true">&rarr;</span> <b>{card.roleTo}</b></span>
            <span>Mid-Year {card.weightMid}% / Year-End {card.weightYe}%</span>
            {f?.band ? <span title={f.text}>{f.figure && <b>{f.figure} </b>}{f.band}</span>
              : <span className="text-xs text-muted-foreground">Blended result once every Year-End line is moderated</span>}
          </>
        ) : (
          <>
            <span>Changed role and KPIs between Mid-Year and Year-End?</span>
            {!card.can && <span className="text-xs text-muted-foreground">{card.why}</span>}
          </>
        )}
      </div>
      {card.on && <p className="text-xs text-muted-foreground">Marked by {card.setBy ?? 'the super admin'}, {card.setAt} UTC. {card.remark}</p>}
      {said && <p role="status" className={said.ok ? 'text-sm' : 'text-sm text-destructive'}>{said.ok ? said.message : said.error}</p>}
      {!open && !card.released && (card.on || card.can) && (
        <div className="flex justify-end gap-2">
          {card.on && <button type="button" className={btnGhost} onClick={() => ask('remove')}>Remove</button>}
          <button type="button" className={btnGhost} title={card.on ? undefined : 'Mark as transferred'} onClick={() => setOpen(true)}>
            {card.on ? 'Change weights' : 'Mark transferred'}
          </button>
        </div>
      )}
      {open && (
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); ask('save'); }}>
          <p className="text-sm">
            <span className={label}>Role at Mid-Year</span><b>{card.roleFrom}</b>
            <span className={label}>Role now</span><b>{card.roleTo}</b>
          </p>
          <div className="flex gap-6 text-sm">
            <label><span className={label}>Mid-Year weight</span>
              <input type="number" min={1} max={99} step={1} required inputMode="numeric" className={field} value={weight}
                onChange={(e) => setWeight(e.target.value)} /></label>
            <p><span className={label}>Year-End weight</span><b>{weightYe}%</b></p>
          </div>
          <div className="flex gap-6 text-sm">
            <p><span className={label}>Mid-Year score</span><b>{f?.mid || '—'}</b> {f?.midBand}</p>
            <p><span className={label}>Year-End score{f?.final ? '' : ' so far'}</span><b>{f?.ye || '—'}</b> {f?.yeBand}
              {f?.ye && !f.final && <span className="text-xs text-muted-foreground"> not final</span>}</p>
            <p><span className={label}>Result</span><b>{result ? result.figure : '—'}</b> {result?.band}</p>
          </div>
          <p aria-live="polite" className="text-xs text-muted-foreground">{shown?.ok ? shown.text : shown?.error}</p>
          <label className="block"><span className={label}>Remark (required, 300 words at most): why, for the audit trail</span>
            <textarea rows={3} required maxLength={1000} className={field} value={remark} onChange={(e) => setRemark(e.target.value)}
              placeholder="For example: moved from Finance to Operations on 1 Aug; KPIs reset in the new role" /></label>
          <div className="flex items-center justify-end gap-2">
            <span className="mr-auto text-xs text-muted-foreground">Only the super admin sees this. Both halves must count: 1 to 99.</span>
            <button type="button" className={btnGhost} onClick={() => setOpen(false)}>Cancel</button>
            <button type="submit" className={btnPrimary}>{card.on ? 'Save weights' : 'Save'}</button>
          </div>
        </form>
      )}
      <dialog ref={dialog} aria-labelledby="split-year-ask" onClose={() => setAsking(null)}
        className="w-[min(28rem,calc(100vw-2rem))] rounded-xl border border-border bg-card p-0 text-foreground shadow-lg backdrop:bg-black/30">
        <form className="space-y-4 p-5" onSubmit={(e) => { e.preventDefault(); void confirm(); }}>
          <h2 id="split-year-ask" className="text-base font-semibold">{title}</h2>
          <p className="text-sm">{question}</p>
          {asking === 'remove' && (
            <label className="block"><span className={label}>Remark (required): why, for the audit trail</span>
              <textarea rows={3} required maxLength={1000} className={field} value={remark} onChange={(e) => setRemark(e.target.value)} /></label>
          )}
          <div className="flex justify-end gap-2">
            <button type="button" className={btnGhost} onClick={() => dialog.current?.close()}>Cancel</button>
            <button type="submit" disabled={busy} className={btnPrimary}>{verb}</button>
          </div>
        </form>
      </dialog>
    </section>
  );
}
