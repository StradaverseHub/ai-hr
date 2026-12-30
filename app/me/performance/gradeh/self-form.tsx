'use client';
/** What a Grade H staff member does on their own page: fill in, send, acknowledge, and look up a fixed answer. */
import { useEffect, useRef, useState, useTransition, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { DraftGuard } from '@/app/lifecycle/probation/draft-guard';
import { Button, Card, inputCls, tableWrapCls, tbodyCls, thCls, theadCls } from '@/components/ui';
import { ConfirmDialog } from '@/components/ui/confirm-submit';
import type { SelfLine, SelfWeighted } from '@/packs/performance/onehr/gradeh-self-model';
import { ackGradehSelfAction, askGradehSelfAction, previewGradehSelfAction, saveGradehSelfAction } from './actions';

type Line = SelfLine & { countedAs: number | null };
const WAITING = { own: 'waitOwn', shared: 'waitShared', rated: 'waitRated', weights: 'waitWeights' } as const;

export function KpiForm({ cycleId, lines, note: storedNote, weighted: first, shut, closes }: {
  cycleId: string; lines: Line[]; note: string; weighted: SelfWeighted; shut: string | null; closes: string;
}) {
  const t = useTranslations('gradehSelf'), router = useRouter(), [pending, start] = useTransition();
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(lines.filter((l) => !l.shared).map((l) => [l.id, l.staffPct === null ? '' : String(l.staffPct)])));
  const [note, setNote] = useState(storedNote), [said, setSaid] = useState<{ error?: string; saved?: boolean }>({});
  const [asking, setAsking] = useState(false), [dirty, setDirty] = useState(false), [weighted, setWeighted] = useState(first);
  const [counted, setCounted] = useState<Record<string, number | null>>(() => Object.fromEntries(lines.map((l) => [l.id, l.countedAs])));
  const latest = useRef(0);

  // Worked out by the server, a moment after the last key. An older answer never replaces a newer one.
  useEffect(() => {
    if (!dirty || shut) return;
    const mine = ++latest.current;
    const timer = setTimeout(() => {
      previewGradehSelfAction({ cycleId, values }).then((p) => {
        if (mine !== latest.current) return;
        setWeighted(p?.weighted ?? { waiting: 'own' });
        setCounted(p?.counted ?? {});
      }).catch(() => undefined);
    }, 400);
    return () => clearTimeout(timer);
  }, [cycleId, dirty, shut, values]);

  const edit = (change: () => void) => { change(); setDirty(true); setSaid({}); };
  const store = (send: boolean) => start(async () => {
    setAsking(false);
    try {
      const done = await saveGradehSelfAction({ cycleId, values, note, send });
      if (done.error) { setSaid({ error: done.error }); return; }
      setDirty(false);
      setSaid({ saved: true });
      if (send) router.refresh();
    } catch {
      setSaid({ error: t('failed') });
    }
  });
  const figures = lines.filter((l) => !l.shared).map((l) => `${l.kpiName} ${values[l.id]?.trim() ? `${values[l.id]?.trim().replace(/%$/, '')}%` : '–'}`).join(', ');

  return (
    <Card>
      <DraftGuard dirty={dirty} />
      <div className="space-y-4">
        <div>
          <h2 className="font-semibold">{t('kpiTitle')}</h2>
          <p className="mt-1 text-sm">{t('kpiHelp')}{closes && !shut ? ` ${t('closes', { date: closes })}.` : ''}</p>
        </div>
        {shut && <p role="status" className="text-sm font-medium">{shut}</p>}
        <div className={tableWrapCls}>
          <table className="w-full text-sm">
            <thead className={theadCls}><tr>
              {(['kpi', 'weight', 'target', 'multiplier', 'achievement'] as const).map((k) => <th key={k} className={thCls}>{t(k)}</th>)}
            </tr></thead>
            <tbody className={tbodyCls}>
              {lines.map((l) => (
                <tr key={l.id}>
                  <td className="px-4 py-2">{l.kpiName}</td><td className="px-4 py-2">{l.weight}%</td>
                  <td className="px-4 py-2">{l.targetText ?? '–'}</td><td className="px-4 py-2">{l.multiple ?? '–'}</td>
                  <td className="px-4 py-2">
                    {l.shared ? (l.buPct !== null ? `${l.buPct}%` : l.buRating ?? t('groupPeople')) : (
                      <>
                        <input
                          aria-label={`${t('achievement')}: ${l.kpiName}`} className={inputCls} inputMode="decimal" autoComplete="off" maxLength={40}
                          disabled={Boolean(shut) || pending} value={values[l.id] ?? ''}
                          onChange={(e) => { const typed = e.target.value; edit(() => setValues((was) => ({ ...was, [l.id]: typed }))); }}
                        />
                        {typeof counted[l.id] === 'number' && <p className="mt-1 text-xs">{t('counted', { pct: String(counted[l.id]) })}</p>}
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p aria-live="polite" className="flex flex-wrap justify-between gap-3 text-sm">
          <span>{t('weighted')}</span><b>{'value' in weighted ? `${weighted.value}%` : t(WAITING[weighted.waiting])}</b>
        </p>
        <label className="block text-sm">
          {t('note')}
          <textarea rows={3} maxLength={5000} className={inputCls} disabled={Boolean(shut) || pending} value={note} onChange={(e) => { const typed = e.target.value; edit(() => setNote(typed)); }} />
        </label>
        {!shut && (
          <div className="flex flex-wrap items-center justify-end gap-3">
            {said.error && <p role="alert" className="text-sm font-medium">{said.error}</p>}
            {said.saved && <p role="status" className="text-sm">{t('saved')}</p>}
            <Button type="button" variant="secondary" disabled={pending} onClick={() => store(false)}>{t('save')}</Button>
            <Button type="button" disabled={pending} onClick={() => setAsking(true)}>{t('send')}</Button>
          </div>
        )}
      </div>
      {asking && (
        <ConfirmDialog
          title={t('sendTitle')} description={`${t('sendConfirm', { figures })}${note.trim() ? ` ${t('sendNote')}` : ''}`}
          confirmLabel={t('send')} cancelLabel={t('cancel')} variant="default" onConfirm={() => store(true)} onCancel={() => setAsking(false)}
        />
      )}
    </Card>
  );
}

export function Acknowledge({ cycleId, perf, shut, deadline }: { cycleId: string; perf: string; shut: string | null; deadline: string }) {
  const t = useTranslations('gradehSelf'), router = useRouter(), [pending, start] = useTransition();
  const [asking, setAsking] = useState(false), [error, setError] = useState('');
  const agree = () => start(async () => {
    setAsking(false);
    try {
      const done = await ackGradehSelfAction({ cycleId, discussed: true, agree: true });
      if (done.error) { setError(done.error); return; }
      router.refresh();
    } catch {
      setError(t('failed'));
    }
  });
  return (
    <Card>
      <h2 className="font-semibold">{t('ackTitle')}</h2>
      <p className="mt-1 text-sm">{shut ?? `${t('ackHelp')}${deadline ? ` ${t('ackBy', { date: deadline })}` : ''}`}</p>
      {!shut && (
        <div className="mt-3 flex flex-wrap items-center justify-end gap-3">
          {error && <p role="alert" className="text-sm font-medium">{error}</p>}
          <Button type="button" disabled={pending} onClick={() => { setError(''); setAsking(true); }}>{t('ackButton')}</Button>
        </div>
      )}
      {asking && (
        <ConfirmDialog
          title={t('ackTitle')} description={t('ackConfirm', { perf })} confirmLabel={t('agree')} cancelLabel={t('cancel')}
          variant="default" onConfirm={agree} onCancel={() => setAsking(false)}
        />
      )}
    </Card>
  );
}

/** Fixed questions with fixed answers. Nothing typed here is kept or sent to anyone. */
export function Ask({ questions }: { questions: string[] }) {
  const t = useTranslations('gradehSelf'), [pending, start] = useTransition();
  const [typed, setTyped] = useState(''), [log, setLog] = useState<{ q: string; a: string }[]>([]);
  const ask = (q: string) => start(async () => {
    const got = await askGradehSelfAction(q).catch(() => null);
    setLog((was) => [...was, { q, a: got?.answer ?? t('askNone') }]);
    setTyped('');
  });
  const submit = (e: FormEvent) => { e.preventDefault(); if (typed.trim()) ask(typed.trim()); };
  return (
    <aside className="mb-4 lg:mb-0">
      <Card>
        <div className="space-y-3 text-sm">
          <h2 className="font-semibold">{t('askTitle')}</h2>
          <p>{t('askHelp')}</p>
          <div className="flex flex-wrap gap-2">
            {questions.map((q) => <button key={q} type="button" disabled={pending} className="rounded-full border px-3 py-1 text-left" onClick={() => ask(q)}>{q}</button>)}
          </div>
          <div aria-live="polite" className="max-h-80 space-y-3 overflow-y-auto">
            {log.map((x, i) => <div key={i}><p className="font-medium">{x.q}</p><p className="whitespace-pre-line">{x.a}</p></div>)}
          </div>
          <form onSubmit={submit} className="space-y-2">
            <input aria-label={t('askPlaceholder')} placeholder={t('askPlaceholder')} className={inputCls} maxLength={300} value={typed} onChange={(e) => setTyped(e.target.value)} />
            <div className="flex justify-end"><Button type="submit" variant="secondary" disabled={pending || !typed.trim()}>{t('askButton')}</Button></div>
          </form>
        </div>
      </Card>
    </aside>
  );
}
