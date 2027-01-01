'use client';
/** One person's line manager or matrix manager: pick the person, see who holds it, pick who takes over, confirm. */
import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Button, Field, inputCls } from '@/components/ui';
import { Segmented } from '@/components/ui/segmented';
import { ConfirmDialog } from '@/components/ui/confirm-submit';
import { EmployeeSearchField, type EmployeeSearchOption } from '@/components/employee-search-field';
import { applyPersonLineAction, previewPersonLineAction, readPersonLineAction } from './actions';
import { ListPanel, type ListPanelRow } from '@/components/list-panel';
import type { LineKind, PersonLinePreviewView, PersonLineView } from './model';

export function LineTab({ options, label, needs, needRows }: { options: EmployeeSearchOption[]; label: (id: string, fallback?: string | null) => string; needs: string[]; needRows: ListPanelRow[] }) {
  const [listed, setListed] = useState(false);
  const t = useTranslations('onehr.leaders');
  const router = useRouter();
  const [busy, start] = useTransition();
  const [kind, setKind] = useState<LineKind>('lm');
  const [person, setPerson] = useState('');
  const [current, setCurrent] = useState<PersonLineView | null>(null);
  const [next, setNext] = useState('');
  const [reason, setReason] = useState('');
  const [plan, setPlan] = useState<PersonLinePreviewView | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [round, setRound] = useState(0);
  const search = { placeholder: t('search.placeholder'), ariaLabel: t('search.ariaLabel'), resultsLabel: t('search.results'), noMatches: t('search.noMatches'), clear: t('search.clear') };

  const load = (subject: string, which: LineKind) => {
    setPerson(subject); setKind(which); setCurrent(null); setNext(''); setPlan(null); setError(''); setNotice('');
    if (!subject) return;
    start(async () => {
      const r = await readPersonLineAction({ subjectEmploymentId: subject, kind: which });
      if ('error' in r) setError(r.error); else setCurrent(r.data);
    });
  };
  const review = () => start(async () => {
    setError('');
    const r = await previewPersonLineAction({ subjectEmploymentId: person, kind, managerEmploymentId: next });
    if ('error' in r) setError(r.error); else setPlan(r.data);
  });
  const apply = () => {
    if (!current) return;
    setPlan(null);
    start(async () => {
      const r = await applyPersonLineAction({ subjectEmploymentId: person, kind, managerEmploymentId: next, expectedManagerEmploymentId: current.managerEmploymentId, reason });
      if ('error' in r) { setError(r.error); return; }
      setPerson(''); setCurrent(null); setNext(''); setReason(''); setRound((n) => n + 1); setNotice(t('line.done', { count: r.data.moved }));
      router.refresh();
    });
  };
  const holder = current?.managerEmploymentId ? label(current.managerEmploymentId, current.name) : t('line.nobody');
  const description = (p: PersonLinePreviewView) => [
    t('line.confirmWho', { person: label(person), from: holder, to: label(next) }),
    kind === 'matrix' ? t('line.matrixStays') : p.moves.length ? t('line.moves', { list: p.moves.join(', ') }) : t('line.movesNothing'),
    ...p.stays.map((s) => t(`line.stays.${s.why}`, { cycle: s.cycle })),
    t('line.submittedStays'),
  ].join(' ');

  return (
    <div className="space-y-4">
      <Segmented label={t('line.kindLabel')} value={kind} onChange={(k) => load(person, k)} options={[{ value: 'lm', label: t('line.lm') }, { value: 'matrix', label: t('line.matrix') }]} />
      {notice && <p role="status" className="text-sm text-emerald-700 dark:text-emerald-400">{notice}</p>}
      {needs.length > 0 && (
        <section className="space-y-1">
          <h3 className="text-sm font-medium"><button type="button" aria-haspopup="dialog" onClick={() => setListed(true)} className="rounded text-primary underline underline-offset-4">{t('line.needs', { count: needs.length })}</button></h3>
          {listed && <ListPanel title={t('line.needsTitle')} rows={needRows} searchLabel={t('list.search')} emptyText={t('list.empty')} noMatchText={t('search.noMatches')} onClose={() => setListed(false)} />}
          <ul className="max-h-48 space-y-1 overflow-y-auto">
            {needs.map((id) => (
              <li key={id} className="flex items-center justify-between gap-3 text-sm">
                <span>{label(id)}</span>
                <Button type="button" variant="outline" disabled={busy} onClick={() => { setRound((n) => n + 1); load(id, 'lm'); }}>{t('line.change')}</Button>
              </li>
            ))}
          </ul>
        </section>
      )}
      <div className="space-y-1">
        <span className="text-sm font-medium">{t('line.person')}</span>
        <EmployeeSearchField key={`person-${round}-${person}`} value={person} employees={options} onValueChange={(v) => load(v, kind)} labels={search} />
      </div>
      {current && (
        <>
          <p className="text-sm">{t('line.current')} <span className="font-medium">{holder}</span></p>
          <div className="space-y-1">
            <span className="text-sm font-medium">{t('line.next')}</span>
            <EmployeeSearchField key={`next-${round}-${person}-${kind}`} employees={options.filter((o) => o.value !== person && o.value !== current.managerEmploymentId)} onValueChange={(v) => { setNext(v); setPlan(null); }} labels={search} />
          </div>
          <Field label={t('line.reason')}>
            <input value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} className={inputCls} />
          </Field>
          <div className="flex justify-end">
            <Button type="button" disabled={busy || !next || !reason.trim()} onClick={review}>{t('save')}</Button>
          </div>
        </>
      )}
      {plan && <ConfirmDialog title={t('line.confirmTitle')} description={description(plan)} confirmLabel={t('save')} variant="default" onConfirm={apply} onCancel={() => setPlan(null)} />}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    </div>
  );
}
