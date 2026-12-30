'use client';
/** One person's KPI lines: take one off, or type to find a KPI and add it. Every change is confirmed. */
import { useEffect, useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Button, Field, inputCls } from '@/components/ui';
import { ConfirmDialog } from '@/components/ui/confirm-submit';
import { Drawer } from '@/components/ui/drawer';
import { KPI_UNITS } from '@/packs/performance/onehr/kpi-unit-model';
import type { KpiFinds, PersonKpiCard } from '@/packs/performance/service';
import { addKpi, findKpis, readKpis, takeOffKpi } from './actions';

type Find = KpiFinds['rows'][number];
type Line = PersonKpiCard['lines'][number];
type Draft = { row: Find; focus: string; weight: string; unit: string; method: 'more' | 'less'; figures: Record<string, string> };
type Asked = { add: Draft } | { off: Line };

const figuresOf = ({ scoring: s }: Find): [string, number | null][] => s.mechanism === 'A' ? s.rates.map((n, i) => [`rate${i + 1}`, n])
  : [['threshold', s.threshold], ['target', s.target], s.variant === 'excellence' ? ['excellence', s.excellence] : ['multiple', s.multiple]];
const number = (text: string | undefined) => (text?.trim() ? Number(text) : null);

function scoringOf({ row, method, figures: f }: Draft): Find['scoring'] {
  const s = row.scoring;
  if (s.mechanism === 'A') return { ...s, method, rates: [number(f.rate1), number(f.rate2), number(f.rate3), number(f.rate4), number(f.rate5)] };
  return { ...s, method, threshold: number(f.threshold), target: number(f.target), ...(s.variant === 'excellence' ? { excellence: number(f.excellence) } : { multiple: number(f.multiple) }) };
}

export function PersonKpiButton({ reviewId, person }: { reviewId: string; person: string }) {
  const t = useTranslations('onehr.personPage.changeKpis');
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [card, setCard] = useState<PersonKpiCard | null>(null);
  const [query, setQuery] = useState('');
  const [finds, setFinds] = useState<KpiFinds | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [asked, setAsked] = useState<Asked | null>(null);
  const [reason, setReason] = useState('');
  const [email, setEmail] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [round, setRound] = useState(0);
  const [busy, start] = useTransition();
  const latest = useRef(0);

  useEffect(() => {
    if (!open) return;
    let live = true;
    void readKpis(reviewId).then((r) => { if (!live) return; if ('error' in r) { setCard(null); setError(r.error); } else setCard(r.card); });
    return () => { live = false; };
  }, [open, reviewId, round]);

  useEffect(() => {
    const mine = ++latest.current;
    if (!open || query.trim().length < 2) return;
    const wait = setTimeout(async () => {
      const r = await findKpis(reviewId, query);
      if (mine !== latest.current) return;
      if ('error' in r) { setFinds(null); setError(r.error); } else setFinds(r.finds);
    }, 250);
    return () => clearTimeout(wait);
  }, [open, query, reviewId, round]);

  const type = (value: string) => { setQuery(value); setFinds(null); setDraft(null); setError(''); };
  const show = () => { setOpen(true); setCard(null); setNotice(''); type(''); };
  const pick = (row: Find) => {
    setError('');
    setDraft({ row, focus: '', weight: '', unit: row.unit, method: row.scoring.method, figures: Object.fromEntries(figuresOf(row).map(([k, n]) => [k, n === null ? '' : String(n)])) });
  };
  const change = (patch: Partial<Draft>) => setDraft((d) => d && { ...d, ...patch });

  const go = () => {
    if (!asked || !card) return;
    const now = asked, expected = card.revision;
    setAsked(null);
    start(async () => {
      const shared = { reviewId, expected };
      const r = 'off' in now ? await takeOffKpi({ ...shared, kpiId: now.off.id, reason })
        : await addKpi({ ...shared, id: now.add.row.id, weight: Number(now.add.weight), email,
          ...(now.add.row.kind === 'unit' ? { kind: 'unit' as const } : { kind: 'library' as const, focus: now.add.focus, unit: now.add.unit, scoring: scoringOf(now.add) }) });
      // Whatever changed meanwhile, the card is read again before the next press.
      if ('error' in r) { setError(r.error); setRound((n) => n + 1); return; }
      setOpen(false);
      setNotice('returned' in r ? t(r.returned ? 'returned' : 'removed', { title: r.title }) : t(r.submitted ? (r.ofUnit ? 'addedUnitSubmitted' : 'addedSubmitted') : 'added', { title: r.title }));
      router.refresh();
    });
  };
  const ask = (next: Asked) => { setError(''); setReason(''); setEmail(true); setAsked(next); };

  const short = query.trim().length < 2;
  const emails = !!card?.emails && !!asked && 'add' in asked && !(card.submitted && asked.add.row.kind === 'unit');
  const units = draft && draft.row.unit && !KPI_UNITS.includes(draft.row.unit) ? [draft.row.unit, ...KPI_UNITS] : KPI_UNITS;

  return <>
    {notice && <p role="status" className="mt-2 text-sm text-emerald-700 dark:text-emerald-400">{notice}</p>}
    <div className="mt-auto flex justify-end pt-3"><Button type="button" variant="outline" size="sm" onClick={show}>{t('open')}</Button></div>
    <Drawer open={open} onOpenChange={(next) => { if (!busy) setOpen(next); }} title={t('title', { person })}>
      <div className="space-y-4">
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        {!card && !error && <p role="status" className="text-xs text-muted-foreground">{t('looking')}</p>}
        {card && card.lines.length > 0 && <ul className="divide-y divide-border rounded-md border border-border">
          {card.lines.map((line) => <li key={line.id} className="space-y-2 px-3 py-2 text-sm">
            <div className="flex items-baseline justify-between gap-4 [overflow-wrap:anywhere]">
              <span className="font-medium">{line.title}</span>
              <span className="shrink-0 tabular-nums">{t('weightOf', { weight: line.weightBp / 100 })}</span>
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2">
              {(line.stays || line.ofUnit) && <span className="mr-auto text-xs text-muted-foreground">{line.stays ?? t('ofUnit')}</span>}
              {!line.stays && <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => ask({ off: line })}>{t('takeOff')}</Button>}
            </div>
          </li>)}
        </ul>}
        {card && <input type="search" value={query} onChange={(e) => type(e.target.value)} aria-label={t('search')} placeholder={t('search')} maxLength={200} autoComplete="off" className={inputCls} />}
        {card && !draft && <p role="status" className="text-xs text-muted-foreground">
          {short ? t('type') : !finds ? (error ? '' : t('looking')) : finds.total > finds.rows.length ? t('first', { shown: finds.rows.length, total: finds.total }) : t('matches', { n: finds.total })}
        </p>}
        {card && !draft && !short && finds && finds.rows.length > 0 && <ul className="divide-y divide-border rounded-md border border-border">
          {finds.rows.map((row) => <li key={row.id} className="space-y-2 px-3 py-2 text-sm">
            <div className="[overflow-wrap:anywhere]">
              <span className="font-medium">{row.title}</span>
              <p className="text-xs text-muted-foreground">{[row.kind === 'unit' ? t('ofUnit') : '', row.category, row.unit].filter(Boolean).join(' · ')}</p>
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2">
              {row.why ? <span className="mr-auto text-xs text-muted-foreground">{row.why}</span>
                : <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => pick(row)}>{t('pick')}</Button>}
            </div>
          </li>)}
        </ul>}
        {card && draft && <form className="space-y-3 rounded-md border border-border p-3" onSubmit={(e) => { e.preventDefault(); ask({ add: draft }); }}>
          <p className="text-sm font-medium [overflow-wrap:anywhere]">{draft.row.title}</p>
          {draft.row.kind === 'unit' && <p className="text-xs text-muted-foreground">{t('unitFigures')}</p>}
          <Field label={t('weight')}><input type="number" step="0.01" min="0.01" max="100" required value={draft.weight} onChange={(e) => change({ weight: e.target.value })} className={inputCls} /></Field>
          {draft.row.kind === 'library' && <>
            <Field label={t('focus')}><input value={draft.focus} maxLength={60} onChange={(e) => change({ focus: e.target.value })} className={inputCls} /></Field>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label={t('method')}><select value={draft.method} onChange={(e) => change({ method: e.target.value === 'less' ? 'less' : 'more' })} className={inputCls}>
                <option value="more">{t('more')}</option><option value="less">{t('less')}</option>
              </select></Field>
              <Field label={t('unit')}><select value={draft.unit} required={!!draft.row.unit} onChange={(e) => change({ unit: e.target.value })} className={inputCls}>
                <option value="" />{units.map((u) => <option key={u} value={u}>{u}</option>)}
              </select></Field>
              {figuresOf(draft.row).map(([key]) => <Field key={key} label={key.startsWith('rate') ? t('rate', { n: key.slice(4) }) : t(`figure.${key as 'target'}`)}>
                <input type="number" step="any" required={key !== 'multiple'} value={draft.figures[key] ?? ''} onChange={(e) => change({ figures: { ...draft.figures, [key]: e.target.value } })} className={inputCls} />
              </Field>)}
            </div>
          </>}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setDraft(null)}>{t('back')}</Button>
            <Button type="submit" size="sm" disabled={busy}>{t('add')}</Button>
          </div>
        </form>}
      </div>
      {asked && 'add' in asked && <ConfirmDialog variant="default" title={t('confirmAdd')} description={t('confirmAddText', { title: asked.add.row.title, weight: Number(asked.add.weight), person })}
        confirmLabel={t('add')} onConfirm={go} onCancel={() => setAsked(null)}>
        {emails && <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" checked={email} onChange={(e) => setEmail(e.target.checked)} className="mt-0.5" />
          <span>{t('email', { person })}<span className="mt-0.5 block text-xs text-muted-foreground">{t(email ? 'emailOn' : 'emailOff')}</span></span>
        </label>}
      </ConfirmDialog>}
      {asked && 'off' in asked && <ConfirmDialog title={t('confirmOff')} description={t(asked.off.entered ? 'confirmOffEntered' : 'confirmOffText', { title: asked.off.title, weight: asked.off.weightBp / 100, person })}
        confirmLabel={t('takeOff')} onConfirm={go} onCancel={() => setAsked(null)}>
        {asked.off.entered && <Field label={t('reason')}><textarea value={reason} maxLength={300} rows={2} onChange={(e) => setReason(e.target.value)} className={inputCls} /></Field>}
      </ConfirmDialog>}
    </Drawer>
  </>;
}
