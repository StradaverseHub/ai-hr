'use client';
/** One person's KPIs in the one-way setting round: the table, Add / Swap, Save, Check KPIs, then the remark and Done. */
import { useEffect, useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Button, inputCls } from '@/components/ui';
import type { KPI } from '@/packs/performance/onehr/model';
import { readKpiSettingForm } from '@/packs/performance/onehr/setting-form-model';
import type { KpiLibraryChoice } from '@/packs/performance/onehr/setting-default-model';
import { kpisChecked, kpisSetProblems, SETTING_REMARK_WORDS, settingDone, wordCount } from '@/packs/performance/onehr/setting27-model';
import { checkKpisForPersonAction, finishKpisForPersonAction, setKpisForPersonAction } from './setting27-actions';

type Figures = KPI['scoring'];
type Props = {
  reviewId: string; revision: number; name: string; year: number; kpis: KPI[]; library: KpiLibraryChoice[];
  reviewerEmploymentId: string | null; mechanism: 'A' | 'B'; variant: 'base' | 'excellence'; hasPlan: boolean; open: boolean;
};

export function SettingTable({ reviewId, revision: stored, name, year, kpis, library, reviewerEmploymentId, mechanism, variant, hasPlan, open }: Props) {
  const t = useTranslations('onehr.setting27'), router = useRouter();
  const done = settingDone(kpis), locked = done || !open;
  const [rows, setRows] = useState(kpis);
  const [revision, setRevision] = useState(stored);
  const [half, setHalf] = useState<'mid' | 'end'>('end');
  const [picking, setPicking] = useState<{ swap: string | null } | null>(null);
  const [live, setLive] = useState<KPI[]>(kpis);
  const [dirty, setDirty] = useState(false);
  const [checked, setChecked] = useState(kpisChecked(kpis));
  const [result, setResult] = useState<string[] | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [remark, setRemark] = useState('');
  const [status, setStatus] = useState(''), [error, setError] = useState('');
  const [pending, start] = useTransition();
  const form = useRef<HTMLFormElement>(null);

  /** The lines as the server will read them, or null while a number is half typed. */
  function read(): { data: FormData; lines: KPI[] } | null {
    if (!form.current) return null;
    const data = new FormData(form.current);
    for (const id of data.getAll('kpiId').map(String)) {
      const filled = [...data.keys()].some(k => k.startsWith(`${id}.mid.`) && /\.(target|rate\.\d|threshold|multiple|excellence)$/.test(k) && String(data.get(k)).trim() !== '');
      data.set(`${id}.midOwn`, filled ? '1' : '');
      data.set(`${id}.mid.method`, String(data.get(`${id}.method`)));
    }
    try {
      const inputs = readKpiSettingForm(data, reviewerEmploymentId);
      const lines = [
        ...rows.filter(k => k.hrOwned),
        ...inputs.map(input => ({ ...rows.find(k => k.id === input.id)!, ...input })),
      ];
      return { data, lines };
    } catch { return null; }
  }
  useEffect(() => { const now = read(); if (now) setLive(now.lines); }, [rows]);

  function touched() {
    setDirty(true); setChecked(false); setStatus(''); setError('');
    const now = read(); if (now) setLive(now.lines);
  }
  function change(next: (rows: KPI[]) => KPI[]) { setRows(next); setDirty(true); setChecked(false); setStatus(''); }

  const blank = (): Figures => mechanism === 'A'
    ? { mechanism: 'A', method: 'more', rates: [null, null, null, null, null] }
    : { mechanism: 'B', method: 'more', variant, threshold: null, target: null, multiple: null, excellence: null };

  function add(item: KpiLibraryChoice | null) {
    const line: KPI = {
      id: crypto.randomUUID(), libraryId: item?.id ?? null, title: item?.title ?? '', category: item?.category, description: item?.description ?? '',
      unit: item?.unit ?? '', weightBp: item?.weightBp ?? 0, scoring: item?.defaultScoring ?? item?.scoring ?? blank(), numberSource: item?.numberSource,
      moderatorEmploymentId: reviewerEmploymentId, setting: 'draft', settingRemark: '', actual: null, note: '', approvedActual: null, moderationRemark: '', locked: false,
    } as KPI;
    const swap = picking?.swap;
    change(list => swap ? list.map(k => k.id === swap ? { ...line, weightBp: k.weightBp } : k) : [...list, line]);
    setPicking(null);
  }

  function save() {
    const now = read();
    if (!now) return setError(t('wentWrong'));
    setError(''); setStatus(t('checking'));
    start(async () => {
      now.data.set('revision', String(revision));
      const out = await setKpisForPersonAction(now.data);
      if (!out.ok) { setStatus(''); return setError(out.error); }
      setRevision(out.revision); setDirty(false); setStatus(''); setResult(kpisSetProblems(now.lines));
    });
  }
  function next() {
    start(async () => {
      const out = await checkKpisForPersonAction(reviewId, revision);
      if (!out.ok) return setError(out.error);
      setRevision(out.revision); setChecked(true); setResult(null); setStatus(t('kpisSet')); router.refresh();
    });
  }
  function finish() {
    start(async () => {
      const out = await finishKpisForPersonAction(reviewId, revision, remark);
      setConfirming(false);
      if (!out.ok) return setError(out.error);
      router.refresh();
    });
  }

  const total = live.reduce((sum, k) => sum + k.weightBp, 0);
  const blockers = kpisSetProblems(live);
  // Save opens once every line has its weight and numbers; a scale the wrong way round is shown by Check KPIs.
  const canSave = live.length > 0 && total === 10000 && live.every(k => k.weightBp > 0 && !blockers.some(p => p.startsWith(`'${k.title}' has no`) || (p.startsWith(`'${k.title}'`) && p.includes('not all'))));
  const words = wordCount(remark);
  const goTo = (problem: string) => {
    const line = live.find(k => k.title && problem.includes(k.title));
    setResult(null);
    if (line) requestAnimationFrame(() => form.current?.querySelector<HTMLElement>(`[data-line="${line.id}"]`)?.focus());
  };

  const num = (label: string, field: string, value: number | null | undefined) => (
    <label key={field} className="block w-24 text-xs text-muted-foreground">{label}
      <input name={field} type="number" step="any" defaultValue={value ?? ''} className={inputCls} />
    </label>
  );
  const figures = (prefix: string, s: Figures | undefined) => (
    <div className="flex flex-wrap gap-2">
      {mechanism === 'A'
        ? [0, 1, 2, 3, 4].map(i => num(t('rating', { n: i + 1 }), `${prefix}.rate.${i}`, s?.mechanism === 'A' ? s.rates[i] : null))
        : <>
          {num(t('threshold'), `${prefix}.threshold`, s?.mechanism === 'B' ? s.threshold : null)}
          {num(t('target'), `${prefix}.target`, s?.mechanism === 'B' ? s.target : null)}
          {num(t('multiple'), `${prefix}.multiple`, s?.mechanism === 'B' ? s.multiple : null)}
          {variant === 'excellence' && num(t('excellence'), `${prefix}.excellence`, s?.mechanism === 'B' ? s.excellence : null)}
        </>}
    </div>
  );
  const unused = library.filter(item => !rows.some(k => k.libraryId === item.id));

  return (
    <section className="space-y-3 rounded-lg border border-border p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-semibold">{t('head', { name, year })}</h2>
        <div className="flex gap-1" role="group">
          {(['mid', 'end'] as const).map(h => (
            <Button key={h} type="button" variant={half === h ? 'primary' : 'secondary'} aria-pressed={half === h} onClick={() => setHalf(h)}>{t(h === 'mid' ? 'midYear' : 'yearEnd')}</Button>
          ))}
        </div>
      </div>
      <form ref={form} onChange={touched} onSubmit={e => { e.preventDefault(); if (canSave) save(); }}>
        <input type="hidden" name="reviewId" value={reviewId} />
        <fieldset disabled={locked || pending} className="max-h-[60vh] overflow-auto">
          <table className="w-full border-separate border-spacing-x-3 border-spacing-y-2 text-sm">
            <thead className="sticky top-0 bg-background text-left">
              <tr><th>{t('kpi')}</th><th>{t('weight')}</th><th>{t('unit')}</th><th>{t('direction')}</th><th>{t(half === 'mid' ? 'midYear' : 'yearEnd')}</th><th /></tr>
            </thead>
            <tbody>
              {rows.map(k => k.hrOwned ? (
                <tr key={k.id} className="align-top">
                  <td><p className="font-medium">{k.title}</p><p className="text-muted-foreground">{k.description}</p></td>
                  <td>{k.weightBp / 100}%</td><td>{k.unit}</td><td>{t(k.scoring.method === 'less' ? 'less' : 'more')}</td>
                  <td>{k.scoring.mechanism === 'A' ? k.scoring.rates.join(' / ') : [k.scoring.threshold, k.scoring.target, k.scoring.excellence].filter(x => x != null).join(' / ')}</td><td />
                </tr>
              ) : (
                <tr key={k.id} className="align-top">
                  <td className="min-w-56">
                    <input type="hidden" name="kpiId" value={k.id} />
                    <input type="hidden" name={`${k.id}.libraryId`} value={k.libraryId ?? ''} />
                    <input type="hidden" name={`${k.id}.category`} value={k.category ?? ''} />
                    <input type="hidden" name={`${k.id}.moderator`} value={k.moderatorEmploymentId ?? ''} />
                    <input type="hidden" name={`${k.id}.mechanism`} value={mechanism} />
                    <input type="hidden" name={`${k.id}.variant`} value={variant} />
                    <input type="hidden" name={`${k.id}.mid.mechanism`} value={mechanism} />
                    <input type="hidden" name={`${k.id}.mid.variant`} value={variant} />
                    <input data-line={k.id} name={`${k.id}.title`} aria-label={t('kpi')} defaultValue={k.title} required maxLength={200} className={inputCls} />
                    <textarea name={`${k.id}.description`} aria-label={t('description')} defaultValue={k.description} rows={2} className={inputCls} />
                  </td>
                  <td><input name={`${k.id}.weight`} aria-label={t('weight')} type="number" min={0} max={100} step="0.01" defaultValue={k.weightBp ? k.weightBp / 100 : ''} className={`${inputCls} w-20`} /></td>
                  <td><input name={`${k.id}.unit`} aria-label={t('unit')} defaultValue={k.unit} maxLength={80} className={`${inputCls} w-24`} /></td>
                  <td>
                    <select name={`${k.id}.method`} aria-label={t('direction')} defaultValue={k.scoring.method} className={inputCls}>
                      <option value="more">{t('more')}</option><option value="less">{t('less')}</option>
                    </select>
                  </td>
                  <td>
                    <div hidden={half !== 'end'}>{figures(k.id, k.scoring)}</div>
                    <div hidden={half !== 'mid'}>{figures(`${k.id}.mid`, k.mid)}<p className="mt-1 text-xs text-muted-foreground">{t('midBlank')}</p></div>
                  </td>
                  <td className="text-right">
                    {!locked && <div className="flex flex-col items-end gap-1">
                      <Button type="button" variant="secondary" onClick={() => setPicking({ swap: k.id })}>{t('swap')}</Button>
                      <Button type="button" variant="secondary" aria-label={t('remove')} onClick={() => change(list => list.filter(x => x.id !== k.id))}>×</Button>
                    </div>}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot className="sticky bottom-0 bg-background">
              <tr className="font-medium"><td>{t('totalWeight')}</td><td className={total === 10000 ? '' : 'text-destructive'}>{total / 100}%</td><td colSpan={4} /></tr>
            </tfoot>
          </table>
        </fieldset>
        {!locked && <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
          <p className="mr-auto text-sm text-muted-foreground" role="status">{status || t(canSave ? (checked ? 'below' : 'notFinal') : 'saveOpens')}</p>
          <Button type="button" variant="secondary" onClick={() => setPicking({ swap: null })}>{t('addKpi')}</Button>
          <Button type="submit" disabled={!canSave || pending} title={canSave ? undefined : t('saveTitle')}>{t('save')}</Button>
        </div>}
      </form>
      {done && <p className="text-sm font-medium">{t('final', { name })}</p>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}

      {picking && <div role="dialog" aria-modal="true" aria-label={t('addKpi')} className="space-y-2 rounded-md border border-border p-4">
        <ul className="max-h-72 space-y-1 overflow-auto">
          {unused.map(item => <li key={item.id}><button type="button" className="w-full rounded px-2 py-1 text-left hover:bg-muted" onClick={() => add(item)}>{item.title}<span className="ml-2 text-xs text-muted-foreground">{item.category}</span></button></li>)}
        </ul>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={() => setPicking(null)}>{t('back')}</Button>
          <Button type="button" onClick={() => add(null)}>{t('ownKpi')}</Button>
        </div>
      </div>}

      {result && <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
        <div className="max-h-[80vh] w-full max-w-lg space-y-3 overflow-auto rounded-lg border border-border bg-background p-5">
          <p className="text-xs text-muted-foreground">{t('kicker', { name, count: live.length })}</p>
          <h3 className="font-semibold">{result.length ? t('toFix', { count: result.length }) : t('ready')}</h3>
          {result.length ? <>
            <p className="font-medium">{t('mustFix', { count: result.length })}</p>
            <ul className="space-y-2">{result.map(p => <li key={p} className="flex items-start justify-between gap-3"><span>{p}</span><Button type="button" variant="secondary" onClick={() => goTo(p)}>{t('goToIt')}</Button></li>)}</ul>
          </> : <><p className="font-medium">{t('pass')}</p><p className="text-sm text-muted-foreground">{t('passDetail')}</p></>}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setResult(null)}>{t('back')}</Button>
            <Button type="button" disabled={!!result.length || pending} title={result.length ? t('fixFirst', { count: result.length }) : undefined} onClick={next}>{t(hasPlan ? 'nextIdp' : 'nextRemark')}</Button>
          </div>
        </div>
      </div>}

      {!locked && checked && !dirty && <div className="space-y-2 border-t border-border pt-3">
        {hasPlan && <p className="text-sm text-muted-foreground">{t('planNotHere')}</p>}
        <label className="block text-sm font-medium">{t('remark', { name, year })}
          <textarea value={remark} onChange={e => setRemark(e.target.value)} rows={4} className={inputCls} />
        </label>
        <div className="flex items-center justify-end gap-3">
          <span className={`mr-auto text-xs ${words > SETTING_REMARK_WORDS ? 'text-destructive' : 'text-muted-foreground'}`}>{t('words', { count: words, max: SETTING_REMARK_WORDS })}</span>
          <Button type="button" disabled={!words || words > SETTING_REMARK_WORDS || pending} title={words ? undefined : t('remarkFirst', { name })} onClick={() => setConfirming(true)}>{t('done')}</Button>
        </div>
      </div>}

      {confirming && <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
        <div className="w-full max-w-md space-y-3 rounded-lg border border-border bg-background p-5">
          <h3 className="font-semibold">{t('finishTitle', { name, year })}</h3>
          <p className="text-sm">{t('finishBody', { count: live.length })}</p>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setConfirming(false)}>{t('back')}</Button>
            <Button type="button" disabled={pending} onClick={finish}>{t('done')}</Button>
          </div>
        </div>
      </div>}
    </section>
  );
}
