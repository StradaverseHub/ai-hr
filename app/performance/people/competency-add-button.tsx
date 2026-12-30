'use client';
/** Adds a library competency to one person's list: type to find it, press what to add, confirm. */
import { useEffect, useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Button, inputCls } from '@/components/ui';
import { ConfirmDialog } from '@/components/ui/confirm-submit';
import { Drawer } from '@/components/ui/drawer';
import type { CompetencyAddKind, CompetencyFind } from '@/packs/performance/onehr/competency-add-model';
import { addCompetency, findCompetencies } from './actions';

type Finds = { revision: number; total: number; rows: CompetencyFind[]; emails: boolean };
type Verb = 'add' | 'only' | 'both' | 'next' | 'stretch';

export function CompetencyAddButton({ reviewId, person }: { reviewId: string; person: string }) {
  const t = useTranslations('onehr.personPage.addCompetency');
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [finds, setFinds] = useState<Finds | null>(null);
  const [pick, setPick] = useState<{ row: CompetencyFind; kind: CompetencyAddKind; verb: Verb; revision: number; emails: boolean } | null>(null);
  const [email, setEmail] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [round, setRound] = useState(0);
  const [busy, start] = useTransition();
  const latest = useRef(0);

  useEffect(() => {
    const mine = ++latest.current;
    if (!open || query.trim().length < 2) return;
    const wait = setTimeout(async () => {
      const r = await findCompetencies(reviewId, query);
      if (mine !== latest.current) return;
      if ('error' in r) { setFinds(null); setError(r.error); } else setFinds(r.finds);
    }, 250);
    return () => clearTimeout(wait);
  }, [open, query, reviewId, round]);

  const type = (value: string) => { setQuery(value); setFinds(null); setError(''); };
  const show = () => { setOpen(true); setNotice(''); type(''); };
  const add = () => {
    if (!pick) return;
    const { row, kind, revision } = pick;
    setPick(null);
    start(async () => {
      const r = await addCompetency({ reviewId, expected: revision, skillId: row.id, kind, email });
      // Whatever changed meanwhile, the list is read again before the next press.
      if ('error' in r) { setError(r.error); setRound((n) => n + 1); return; }
      setOpen(false);
      setNotice(t(r.submitted ? 'doneSubmitted' : 'done', { title: row.title }));
      router.refresh();
    });
  };

  const verb = (row: CompetencyFind, kind: CompetencyAddKind): Verb =>
    kind === 'both' ? 'both' : kind === 'current' ? (row.nextLevel === null ? 'add' : 'only') : row.held.current === null ? 'stretch' : 'next';
  const values = (row: CompetencyFind) => ({ title: row.title, level: row.level, person, next: row.nextLevel ?? 0, current: row.held.current ?? 0 });
  const has = ({ held }: CompetencyFind) => held.current !== null && held.next !== null ? t('hasBoth', { level: held.current, next: held.next })
    : held.current !== null ? t('hasCurrent', { level: held.current }) : t('hasNext', { level: held.next ?? 0 });
  const short = query.trim().length < 2;

  return <>
    {notice && <p role="status" className="mt-2 text-sm text-emerald-700 dark:text-emerald-400">{notice}</p>}
    <div className="mt-auto flex justify-end pt-3"><Button type="button" variant="outline" size="sm" onClick={show}>{t('open')}</Button></div>
    <Drawer open={open} onOpenChange={(next) => { if (!busy) setOpen(next); }} title={t('title', { person })}>
      <div className="space-y-3">
        <input type="search" value={query} onChange={(e) => type(e.target.value)} aria-label={t('search')} placeholder={t('search')} maxLength={200} autoComplete="off" className={inputCls} />
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <p role="status" className="text-xs text-muted-foreground">
          {short ? t('type') : !finds ? (error ? '' : t('looking')) : finds.total > finds.rows.length ? t('first', { shown: finds.rows.length, total: finds.total }) : t('matches', { n: finds.total })}
        </p>
        {!short && finds && finds.rows.length > 0 && <ul className="divide-y divide-border rounded-md border border-border">
          {finds.rows.map((row) => <li key={row.id} className="space-y-2 px-3 py-2 text-sm">
            <div className="[overflow-wrap:anywhere]">
              <span className="font-medium">{row.title}</span>
              <p className="text-xs text-muted-foreground">{[t('level', { level: row.level }), row.type, row.code].filter(Boolean).join(' · ')}</p>
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2">
              {(row.held.current !== null || row.held.next !== null) && <span className="mr-auto text-xs text-muted-foreground">{has(row)}</span>}
              {row.kinds.map((kind) => <Button key={kind} type="button" variant="outline" size="sm" disabled={busy}
                onClick={() => { setError(''); setEmail(true); setPick({ row, kind, verb: verb(row, kind), revision: finds.revision, emails: finds.emails }); }}>{t(`verb.${verb(row, kind)}`, { level: row.level })}</Button>)}
            </div>
          </li>)}
        </ul>}
      </div>
      {pick && <ConfirmDialog variant="default" title={t('confirmTitle')} description={t(`confirm.${pick.verb}`, values(pick.row))}
        confirmLabel={t(`verb.${pick.verb}`, { level: pick.row.level })} onConfirm={add} onCancel={() => setPick(null)}>
        {pick.emails && <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" checked={email} onChange={(e) => setEmail(e.target.checked)} className="mt-0.5" />
          <span>{t('email', { person })}<span className="mt-0.5 block text-xs text-muted-foreground">{t(email ? 'emailOn' : 'emailOff')}</span></span>
        </label>}
      </ConfirmDialog>}
    </Drawer>
  </>;
}
