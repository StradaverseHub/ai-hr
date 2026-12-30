'use client';
/**
 * One step of the appraisal. Typed words stay in this component, so a refused save loses nothing. It sends answers
 * only: every score on screen is the one the server worked out.
 */
import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { DraftGuard } from '@/app/lifecycle/probation/draft-guard';
import { Button, Card, inputCls, tableWrapCls, tbodyCls, thCls, theadCls } from '@/components/ui';
import type { Draft, draftScores } from '@/packs/performance/onehr/gradeh-appraisal-model';
import { exampleKeys, type FormText } from '@/packs/performance/onehr/form-text-model';
import { GRADEH_ATTRIBUTES, GRADEH_STATEMENTS } from '@/packs/performance/onehr/gradeh-model';
import { ConfirmDialog } from '@/components/ui/confirm-submit';
import { saveGradehAction, submitGradehAction } from '../actions';

export type Step = 'attributes' | 'kpis' | 'statements' | 'comments' | 'results';
type Values = Record<string, string>;
type KpiAnswer = { pct?: string; rating?: string; reason?: string };
type Payload =
  | { name: 'attributes'; ratings: Values }
  | { name: 'statements'; answers: Values }
  | { name: 'kpis'; lines: Record<string, KpiAnswer> }
  | {
    name: 'comments'; achievements?: string; strengths?: string; development?: string;
    promo?: 'no' | 'yes'; promoReason?: string; conversationHeld?: boolean;
  };

/** The stored draft as field values, one name per field of the step. */
function stored(step: Step, d: Draft): Values {
  const r = d.record;
  if (step === 'attributes') return Object.fromEntries(GRADEH_ATTRIBUTES.map((k) => [k, String(d.ratings[k] ?? '')]));
  if (step === 'statements') return Object.fromEntries(GRADEH_STATEMENTS.map(([lp, n]) => [`${lp}.${n}`, d.answers[`${lp}.${n}`] ?? '']));
  if (step === 'kpis') {
    return Object.fromEntries(d.lines.flatMap((l): [string, string][] => [
      [`pct:${l.id}`, String(l.lmPct ?? l.staffPct ?? '')], [`rating:${l.id}`, String(l.lmRating ?? '')], [`reason:${l.id}`, l.lmReason ?? ''],
    ]));
  }
  if (step === 'comments') return { achievements: r.achievements ?? '', strengths: r.strengths ?? '', development: r.development ?? '' };
  return { promo: r.promo ?? '', promoReason: r.promoReason ?? '', conversationHeld: r.conversationHeld ? '1' : '' };
}

/** What one save sends: only what has an answer. */
function payload(step: Step, d: Draft, v: Values): Payload {
  const filled = () => Object.fromEntries(Object.entries(v).filter(([, x]) => x !== ''));
  if (step === 'attributes') return { name: 'attributes', ratings: filled() };
  if (step === 'statements') return { name: 'statements', answers: filled() };
  if (step === 'kpis') {
    const lines = d.lines.filter((l) => !l.shared).flatMap((l): [string, KpiAnswer][] => {
      const pct = v[`pct:${l.id}`] ?? '', rating = v[`rating:${l.id}`] ?? '', reason = v[`reason:${l.id}`] ?? '';
      if (l.groupScale === 'OTHER') return rating ? [[l.id, { rating }]] : [];
      return pct.trim() || reason.trim() || l.staffPct !== null ? [[l.id, { pct, reason }]] : [];
    });
    return { name: 'kpis', lines: Object.fromEntries(lines) };
  }
  if (step === 'comments') return { name: 'comments', ...v };
  return {
    name: 'comments', conversationHeld: v.conversationHeld === '1',
    ...(v.promo === 'yes' ? { promo: v.promo, promoReason: v.promoReason } : v.promo === 'no' ? { promo: v.promo } : {}),
  };
}

export function AppraisalForm({ employmentId, cycleId, name, step, next, text, draft, scores, blockers, closed, closedNote }: {
  employmentId: string; cycleId: string; name: string; step: Step; next: Step | null; text: FormText;
  draft: Draft; scores: ReturnType<typeof draftScores>; blockers: string[]; closed: boolean; closedNote: string;
}) {
  const t = useTranslations('gradehAppraisal'), router = useRouter();
  const words = (key: string) => text[key] ?? '';
  const [values, setValues] = useState(() => stored(step, draft));
  const [baseline, setBaseline] = useState(values);
  // The version the page was opened on: never taken from a refresh, so an older page is refused.
  const [version, setVersion] = useState(draft.record.version);
  const [error, setError] = useState(''), [saved, setSaved] = useState(false);
  const [pending, start] = useTransition();
  const [asking, setAsking] = useState(false);
  const dirty = Object.keys(values).some((k) => values[k] !== baseline[k]);
  const get = (k: string) => values[k] ?? '';
  const set = (k: string, x: string) => { setSaved(false); setValues((old) => ({ ...old, [k]: x })); };

  const save = () => start(async () => {
    setError('');
    setSaved(false);
    try {
      const done = await saveGradehAction({ employmentId, cycleId, version, step: payload(step, draft, values) });
      if (done.error !== undefined) { setError(done.error); return; }
      setVersion(done.version);
      setBaseline(values);
      setSaved(true);
      if (step !== 'results' && next) router.push(`/performance/team/gradeh/${employmentId}?step=${next}`);
    } catch {
      setError(t('saveFailed'));
    }
  });

  const submit = () => start(async () => {
    setAsking(false);
    setError('');
    setSaved(false);
    const sent = payload(step, draft, values);
    if (sent.name !== 'comments') return;
    try {
      const { conversationHeld, promo, promoReason } = sent;
      const done = await submitGradehAction({ employmentId, cycleId, version, conversationHeld, promo, promoReason });
      if (done.error !== undefined) { setError(done.error); return; }
      setBaseline(values);
      router.refresh();
    } catch {
      setError(t('saveFailed'));
    }
  });

  const radio = (field: string, value: string, label: string, detail?: string) => (
    <label key={value} className="flex items-start gap-2 text-sm">
      <input type="radio" name={field} checked={get(field) === value} onChange={() => set(field, value)} />
      <span><span className="font-medium">{label}</span>{detail && <span className="block opacity-70">{detail}</span>}</span>
    </label>
  );
  const area = (field: string, label: string, placeholder: string, rows = 4) => (
    <label className="block space-y-1 text-sm">
      <span className="font-medium">{label}</span>
      <textarea className={inputCls} rows={rows} maxLength={5000} placeholder={placeholder} value={get(field)} onChange={(e) => set(field, e.target.value)} />
    </label>
  );
  const card = (label: string, figure: string | null, wait: string, note?: string) => (
    <Card className="p-4">
      <div className="text-sm opacity-70">{label}</div>
      <div className={figure ? 'text-xl font-semibold' : 'text-sm'}>{figure ?? wait}</div>
      {figure && note && <div className="text-sm opacity-70">{note}</div>}
    </Card>
  );
  const perf = (label = t('perf')) => card(
    label,
    scores.perfRating === null ? null : `${scores.perfRating} · ${scores.perfBand}`,
    scores.sharedWait.length ? t('sharedWait', { names: scores.sharedWait.join(', ') })
      : t(draft.route === 'A' ? 'perfWaitKpis' : 'perfWaitAttributes'),
    scores.perfValue === null ? undefined : `${scores.perfValue}%`,
  );
  const pot = (label = t('potential')) => card(
    label, scores.potBand, t('potWait'), scores.potScore === null ? undefined : t('potNote', { score: scores.potScore }),
  );

  const other = draft.lines.some((l) => l.groupScale === 'OTHER');
  const topics = [...new Set(GRADEH_STATEMENTS.map(([lp]) => lp))];

  return (
    <div className="space-y-4">
      <DraftGuard dirty={dirty && !closed} />
      {closed && <p className="text-sm font-medium">{closedNote}</p>}
      <fieldset disabled={closed || pending} className="space-y-4">
        {step === 'attributes' && GRADEH_ATTRIBUTES.map((key, i) => (
          <Card key={key} className="space-y-2 p-4">
            <h2 className="font-semibold">{i + 1} · {words(`attribute.${key}.title`)}</h2>
            <p className="text-sm">{words(`attribute.${key}.question`)}</p>
            <div role="radiogroup" aria-label={words(`attribute.${key}.title`)} className="grid gap-2 sm:grid-cols-5">
              {['1', '2', '3', '4', '5'].map((r) => radio(key, r, `${r} · ${words(`level.${r}`)}`, words(`attribute.${key}.level.${r}`)))}
            </div>
          </Card>
        ))}

        {step === 'kpis' && (
          <div className={tableWrapCls}>
            <table className="w-full text-sm">
              <thead className={theadCls}>
                <tr>
                  {[t('kpi'), t('weight'), t('target'), t('multiplier'), t('theirFigure'), t(other ? 'yourRating' : 'yourFigure'), ...(other ? [] : [t('why')])]
                    .map((h) => <th key={h} className={thCls}>{h}</th>)}
                </tr>
              </thead>
              <tbody className={tbodyCls}>
                {draft.lines.map((l) => (
                  <tr key={l.id}>
                    <td className="px-4 py-3 font-medium">{l.kpiName}</td>
                    <td className="px-4 py-3">{l.weight}%</td>
                    <td className="px-4 py-3">{l.targetText || '—'}</td>
                    <td className="px-4 py-3">{l.multiple ?? '—'}</td>
                    <td className="px-4 py-3">{l.shared ? '—' : l.staffPct === null ? t('notEntered') : `${l.staffPct}%`}</td>
                    <td className="px-4 py-3">
                      {l.shared ? (l.groupScale === 'OTHER' ? l.buRating : l.buPct === null ? null : `${l.buPct}%`) ?? t('filled')
                        : l.groupScale === 'OTHER' ? (
                          <select className={inputCls} aria-label={l.kpiName} value={get(`rating:${l.id}`)} onChange={(e) => set(`rating:${l.id}`, e.target.value)}>
                            <option value="">–</option>
                            {['1', '2', '3', '4', '5'].map((r) => <option key={r} value={r}>{r}</option>)}
                          </select>
                        ) : (
                          <span className="flex items-center gap-1">
                            <input className={inputCls} inputMode="decimal" autoComplete="off" maxLength={40} aria-label={`${t('yourFigure')}: ${l.kpiName}`} value={get(`pct:${l.id}`)} onChange={(e) => set(`pct:${l.id}`, e.target.value)} />%
                          </span>
                        )}
                    </td>
                    {!other && (
                      <td className="px-4 py-3">
                        {l.shared ? t('filled') : (
                          <input className={inputCls} maxLength={1800} placeholder={t('whyPlaceholder')} aria-label={`${t('why')}: ${l.kpiName}`} value={get(`reason:${l.id}`)} onChange={(e) => set(`reason:${l.id}`, e.target.value)} />
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {step === 'statements' && topics.map((lp) => (
          <Card key={lp} className="space-y-3 p-4">
            <h2 className="font-semibold">LP{lp} · {words(`topic.${lp}.title`)}</h2>
            {GRADEH_STATEMENTS.filter(([topic]) => topic === lp).map(([, n]) => (
              <div key={n} className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1 text-sm">
                  <p>{words(`topic.${lp}.statement.${n}.text`)}</p>
                  <details>
                    <summary>{t('examples')}</summary>
                    <ul className="list-disc pl-5">
                      {exampleKeys(lp, n).map((k) => <li key={k}>{words(k)}</li>)}
                    </ul>
                  </details>
                </div>
                <div role="radiogroup" aria-label={words(`topic.${lp}.statement.${n}.text`)} className="flex gap-3">
                  {radio(`${lp}.${n}`, 'yes', t('yes'))}
                  {radio(`${lp}.${n}`, 'not_yet', t('notYet'))}
                </div>
              </div>
            ))}
            <p className="text-sm opacity-70"><span className="font-medium">{t('noteForYou')}:</span> {words(`topic.${lp}.note`)}</p>
          </Card>
        ))}

        {step === 'comments' && (
          <Card className="space-y-3 p-4">
            <h2 className="font-semibold">{t('commentsTitle')}</h2>
            {area('achievements', words('comment.achievements'), words('comment.achievements.placeholder'))}
            {area('strengths', words('comment.strengths'), t('placeholder'))}
            {area('development', words('comment.development'), t('placeholder'))}
            <p className="text-sm opacity-70">{t('commentsNote')}</p>
          </Card>
        )}

        {step === 'results' && (
          <div className="grid gap-4 md:grid-cols-2">
            <div className="space-y-2">
              <h2 className="font-semibold">{t('resultsTitle')}</h2>
              {perf(t('perfRoman'))}
              {pot(t('potRoman'))}
              <p className="text-sm">{t('notFinal')}</p>
            </div>
            <Card className="space-y-2 p-4">
              <h2 className="font-semibold">{t('promoTitle')}</h2>
              <div role="radiogroup" aria-label={t('promoTitle')} className="space-y-2">
                {radio('promo', 'no', t('promoNo'))}
                {radio('promo', 'yes', words('promotion.yes'))}
              </div>
              {get('promo') === 'yes' && area('promoReason', t('promoReason'), t('placeholder'), 3)}
              <p className="text-sm opacity-70">{t('promoNote', { name })}</p>
            </Card>
            <Card className="space-y-2 p-4">
              <h2 className="font-semibold">{t('commentsTitle')}</h2>
              <dl className="space-y-1 text-sm">
                {(['achievements', 'strengths', 'development'] as const).map((k) => (
                  <div key={k}><dt className="font-medium">{words(`comment.${k}`)}</dt><dd>{draft.record[k] || '–'}</dd></div>
                ))}
              </dl>
            </Card>
            <Card className="space-y-2 p-4">
              {!closed && blockers.length > 0 && (
                <div className="text-sm">
                  <h2 className="font-semibold">{t('todo')}</h2>
                  <ul className="list-disc pl-5">{blockers.map((b) => <li key={b}>{b}</li>)}</ul>
                </div>
              )}
              <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" checked={get('conversationHeld') === '1'} onChange={(e) => set('conversationHeld', e.target.checked ? '1' : '')} />
                <span>{words('conversation').replace('{name}', () => name)}</span>
              </label>
            </Card>
          </div>
        )}
      </fieldset>
      {(step === 'attributes' || step === 'kpis') && perf()}
      {step === 'statements' && <div className="grid gap-4 sm:grid-cols-2">{perf()}{pot()}</div>}
      {!closed && (
        <div className="flex flex-wrap items-center justify-end gap-3">
          {error && <p role="alert" className="text-sm font-medium">{error}</p>}
          {saved && <p role="status" className="text-sm">{t('saved')}</p>}
          <Button type="button" variant={step === 'results' ? 'secondary' : 'default'} onClick={save} disabled={pending}>
            {pending ? t('saving') : step === 'results' ? t('save') : t('saveNext')}
          </Button>
          {step === 'results' && <Button type="button" onClick={() => setAsking(true)} disabled={pending}>{t('submit')}</Button>}
        </div>
      )}
      {asking && (
        <ConfirmDialog
          title={t('submit')} description={t('submitConfirm', { name })} confirmLabel={t('submit')} cancelLabel={t('cancel')}
          variant="default" onConfirm={submit} onCancel={() => setAsking(false)}
        />
      )}
    </div>
  );
}
