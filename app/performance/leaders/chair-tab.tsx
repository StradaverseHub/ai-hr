'use client';
/** The Executive Chairman's seat: who holds it, what he does for his team, and who he places in his Talent Box. The
 * super admin's alone. Every change is confirmed by name, and the service decides and refuses. */
import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Button, Card, Field, inputCls, tableWrapCls, tbodyCls, thCls, theadCls } from '@/components/ui';
import { ConfirmDialog } from '@/components/ui/confirm-submit';
import { EmployeeSearchField, type EmployeeSearchOption } from '@/components/employee-search-field';
import { CHAIR_FILTERS, CHAIR_TICKS, type ChairBox, type ChairKind } from '@/packs/performance/onehr/chair-model';
import type { ActionResult } from './model';
import { changeChairMemberAction, saveChairAction } from './actions';

type Ask = { title: string; text: string; ok: string; danger?: boolean; run: () => Promise<ActionResult<string>> };
const KINDS: ChairKind[] = ['gc', 'senior'];
const tdCls = 'px-3 py-2 align-top';
const chipCls = 'inline-flex shrink-0 items-center rounded-full border border-border px-2 py-0.5 text-xs';
const named = (name: string, code: string | null | undefined) => (code ? `${name} (${code})` : name);

function Head({ title, count, about }: { title: string; count?: number; about?: string }) {
  return (
    <div className="space-y-1">
      <h2 className="text-sm font-medium">{title}{count !== undefined && <span className="ml-2 tabular-nums text-muted-foreground">{count}</span>}</h2>
      {about && <p className="text-sm text-muted-foreground">{about}</p>}
    </div>
  );
}

function Fact({ label, note, chip }: { label: string; note: string; chip?: string }) {
  return (
    <div className="flex items-center justify-between gap-4 py-2 text-sm">
      <span><span className="block">{label}</span><span className="block text-muted-foreground">{note}</span></span>
      {chip && <span className={chipCls}>{chip}</span>}
    </div>
  );
}

export function ChairTab({ box, options }: { box: ChairBox; options: EmployeeSearchOption[] }) {
  const t = useTranslations('onehr.leaders.chair');
  const router = useRouter();
  const [open, setOpen] = useState<'seat' | 'add' | null>(null);
  const [picked, setPicked] = useState('');
  const [kind, setKind] = useState<ChairKind>('senior');
  // The ticks being edited belong to the page they were read on; after a save they are read again.
  const [edit, setEdit] = useState<{ was: string; ticks: ChairBox['ticks']; filters: ChairBox['filters'] } | null>(null);
  const [ask, setAsk] = useState<Ask | null>(null);
  const [notice, setNotice] = useState<{ text: string; bad: boolean } | null>(null);
  const [busy, start] = useTransition();
  const { ticks, filters } = edit?.was === box.was ? edit : box;
  const { saved, holds, was } = box;
  const holder = saved ? named(saved.name, saved.code) : '';
  const person = options.find((o) => o.value === picked);
  const who = person ? named(person.name, person.employeeCode) : '';

  const show = (form: 'seat' | 'add' | null) => { setOpen(form); setPicked(''); setKind('senior'); };
  const apply = (a: Ask) => start(async () => {
    const r = await a.run();
    setAsk(null);
    setNotice('error' in r ? { text: r.error, bad: true } : { text: r.data, bad: false });
    if (!('error' in r)) { show(null); setEdit(null); }
    router.refresh();
  });
  const picker = (label: string) => (
    <Field label={label}>
      <EmployeeSearchField employees={options} onValueChange={setPicked}
        labels={{ placeholder: t('searchPlaceholder'), ariaLabel: label, resultsLabel: t('searchResults'), noMatches: t('searchNone'), clear: t('searchClear') }} />
    </Field>
  );

  return (
    <div className="space-y-4">
      {notice && <p role={notice.bad ? 'alert' : 'status'} className={`text-sm ${notice.bad ? 'text-destructive' : 'text-muted-foreground'}`}>{notice.text}</p>}

      <Card className="space-y-3 p-4">
        <Head title={t('seat')} />
        <div className="flex flex-wrap items-center justify-between gap-4 text-sm">
          {holds && saved
            ? <span><span className="block">{saved.name}</span><span className="block text-muted-foreground">{[saved.code, saved.title].filter(Boolean).join(' · ')}</span></span>
            : <span className="flex items-center gap-3">{t('nobody')}<span className={`${chipCls} text-destructive`}>{t('vacant')}</span></span>}
          {open !== 'seat' && (
            <span className="flex flex-wrap gap-2">
              {saved && <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => setAsk({
                title: t('emptyTitle'), text: t('emptyConfirm', { who: holder }), ok: t('remove'), danger: true, run: () => saveChairAction({ was, chair: null }),
              })}>{t('remove')}</Button>}
              <Button type="button" size="sm" variant="outline" aria-label={t('changeHolder')} title={t('changeHolder')} onClick={() => show('seat')}>{t('change')}</Button>
            </span>
          )}
        </div>
        {saved && !holds && <p className="text-sm text-destructive">{t('savedLeft', { who: holder })}</p>}
        {open === 'seat' && (
          <div className="space-y-3">
            {picker(t('whoHolds'))}
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => show(null)}>{t('cancel')}</Button>
              <Button type="button" disabled={busy || !person} onClick={() => setAsk({
                title: t('holderTitle'), text: holds && saved ? t('holderReplace', { who, holder }) : t('holderFill', { who }), ok: t('save'),
                run: () => saveChairAction({ was, chair: picked }),
              })}>{t('save')}</Button>
            </div>
          </div>
        )}
      </Card>

      <Card className="space-y-3 p-4">
        <Head title={t('team')} about={t('teamAbout')} />
        <div className="divide-y divide-border">
          <Fact label={t('rate360')} note={t('asLineManager')} chip={t('fixed')} />
          {CHAIR_TICKS.map((k) => (
            <label key={k} className="flex min-h-11 items-start gap-3 py-2 text-sm">
              <input type="checkbox" className="mt-1" checked={ticks[k]} disabled={busy} onChange={(e) => setEdit({ was, filters, ticks: { ...ticks, [k]: e.target.checked } })} />
              <span><span className="block">{t(`ticks.${k}`)}</span><span className="block text-muted-foreground">{ticks[k] ? t('tickOn') : t(`tickOff.${k}`)}</span></span>
            </label>
          ))}
        </div>
      </Card>

      <Card className="space-y-3 p-4">
        <div className="flex items-start justify-between gap-4">
          <Head title={t('box')} count={box.direct.length + box.added.length} about={t('boxAbout')} />
          {holds && !box.locked && open !== 'add' && <Button type="button" size="sm" variant="outline" onClick={() => show('add')}>{t('add')}</Button>}
        </div>
        {!holds ? <p className="text-sm text-muted-foreground">{t('pickFirst')}</p> : (
          <>
            {box.locked && <p className="text-sm text-destructive">{t('lockedNote', { cycle: box.cycle ?? '' })}</p>}
            {open === 'add' && !box.locked && (
              <div className="space-y-3">
                <h3 className="text-sm font-medium">{t('addWho')}</h3>
                {picker(t('leader'))}
                <Field label={t('boxAs')} className="sm:w-72">
                  <select value={kind} onChange={(e) => setKind(e.target.value as ChairKind)} className={inputCls}>
                    {KINDS.map((k) => <option key={k} value={k}>{t(`kinds.${k}`)}</option>)}
                  </select>
                </Field>
                <div className="flex justify-end gap-2">
                  <Button type="button" variant="outline" onClick={() => show(null)}>{t('cancel')}</Button>
                  <Button type="button" disabled={busy || !person} onClick={() => setAsk({
                    title: t('addTitle'), text: t('addConfirm', { who, kind: t(`kinds.${kind}`) }), ok: t('add'),
                    run: () => changeChairMemberAction({ was, action: 'add', leader: picked, kind }),
                  })}>{t('add')}</Button>
                </div>
              </div>
            )}
            {box.direct.length + box.added.length === 0 ? <p className="text-sm text-muted-foreground">{t('boxEmpty')}</p> : (
              <div className={tableWrapCls}>
                <table className="w-full text-sm">
                  <thead className={theadCls}><tr>
                    <th className={thCls}>{t('leader')}</th><th className={thCls}>{t('why')}</th><th className={thCls}><span className="sr-only">{t('actions')}</span></th>
                  </tr></thead>
                  <tbody className={tbodyCls}>
                    {box.direct.map((p) => (
                      <tr key={p.employmentId}>
                        <td className={tdCls}><span className="block">{p.name}</span><span className="block text-muted-foreground">{p.code}</span></td>
                        <td className={tdCls}>{[p.bgCeo && t('bgCeo'), p.groupChief && t('kinds.gc')].filter(Boolean).join(', ')}</td>
                        <td className={tdCls} />
                      </tr>
                    ))}
                    {box.added.map((m) => {
                      const to: ChairKind = m.kind === 'gc' ? 'senior' : 'gc';
                      const leader = named(m.name, m.code);
                      return (
                        <tr key={m.employmentId}>
                          <td className={tdCls}><span className="block">{m.name}</span><span className="block text-muted-foreground">{[m.code, m.title].filter(Boolean).join(' · ')}</span></td>
                          <td className={tdCls}><span className="flex flex-wrap items-center gap-2">{t('addedAs', { kind: t(`kinds.${m.kind}`) })}
                            {(m.state === 'left' || box.cycle) && <span className={`${chipCls} ${m.state === 'left' ? 'text-destructive' : ''}`}>{t(`states.${m.state}`)}</span>}</span></td>
                          <td className={tdCls}>{!box.locked && (
                            <span className="flex flex-wrap justify-end gap-2">
                              <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => setAsk({
                                title: t('kindTitle'), text: t('kindConfirm', { who: leader, kind: t(`kinds.${to}`) }), ok: t('change'),
                                run: () => changeChairMemberAction({ was, action: 'kind', leader: m.employmentId, kind: to }),
                              })}>{t('toKind', { kind: t(`kinds.${to}`) })}</Button>
                              <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => setAsk({
                                title: t('takeOutTitle'), text: t('takeOutConfirm', { who: leader }), ok: t('remove'), danger: true,
                                run: () => changeChairMemberAction({ was, action: 'remove', leader: m.employmentId }),
                              })}>{t('remove')}</Button>
                            </span>
                          )}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
            <p className="text-sm text-muted-foreground">{t('boxFoot')}</p>
          </>
        )}
      </Card>

      <Card className="space-y-3 p-4">
        <Head title={t('filters')} about={t('filtersAbout')} />
        <div className="divide-y divide-border">
          {CHAIR_FILTERS.map((k) => (
            <label key={k} className="flex min-h-11 items-start gap-3 py-2 text-sm">
              <input type="checkbox" className="mt-1" checked={filters.includes(k)} disabled={busy}
                onChange={(e) => setEdit({ was, ticks, filters: CHAIR_FILTERS.filter((f) => (f === k ? e.target.checked : filters.includes(f))) })} />
              <span>{t(`filterNames.${k}`)}</span>
            </label>
          ))}
        </div>
      </Card>

      <Card className="space-y-3 p-4">
        <Head title={t('cycle')} />
        <div className="divide-y divide-border">
          <Fact label={t('sees')} note={t('seesWhen')} chip={t('fixed')} />
          <Fact label={t('lock')} note={t('lockNote')} chip={box.locked ? t('locked') : t('lockOpen')} />
        </div>
      </Card>

      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" disabled={busy} onClick={() => setEdit(null)}>{t('cancel')}</Button>
        <Button type="button" disabled={busy} onClick={() => setAsk({
          title: t('ticksTitle'), text: t('ticksConfirm'), ok: t('save'),
          run: () => saveChairAction({ was, team: CHAIR_TICKS.filter((k) => ticks[k]), filters }),
        })}>{t('save')}</Button>
      </div>

      {ask && <ConfirmDialog title={ask.title} description={ask.text} confirmLabel={ask.ok} variant={ask.danger ? 'destructive' : 'default'}
        onConfirm={() => { if (!busy) apply(ask); }} onCancel={() => setAsk(null)} />}
    </div>
  );
}
