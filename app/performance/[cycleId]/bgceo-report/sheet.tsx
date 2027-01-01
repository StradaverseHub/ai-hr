import type { ReactNode } from 'react';
import { getTranslations } from 'next-intl/server';
import { BGR_POT, BGR_PM, BGR_SHORT } from '@/packs/performance/onehr/bgceo-report-model';
import type { readBgceoReport } from '@/packs/performance/service';

type Group = NonNullable<NonNullable<Awaited<ReturnType<typeof readBgceoReport>>>['group']>;

const myt = (at: Date) => new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kuala_Lumpur' }).format(at);

function Part({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return <section className="break-inside-avoid space-y-1">
    <h2 className="border-b border-border pb-0.5 font-semibold">{title}{note && <span className="font-normal text-muted-foreground"> · {note}</span>}</h2>
    {children}
  </section>;
}

function Table({ head, rows }: { head: string[]; rows: ReactNode[][] }) {
  return <div className="overflow-x-auto"><table className="w-full text-left">
    <thead><tr>{head.map((h) => <th key={h} className="whitespace-nowrap pr-3 font-medium text-muted-foreground">{h}</th>)}</tr></thead>
    <tbody>{rows.map((cells, i) => <tr key={i} className="border-t border-border align-top">{cells.map((c, j) => <td key={j} className="py-0.5 pr-3">{c}</td>)}</tr>)}</tbody>
  </table></div>;
}

function Bar({ label, counts, keys, of }: { label: string; counts: number[]; keys: readonly string[]; of: number }) {
  return <div>
    <p className="font-medium">{label}</p>
    <div className="flex h-2 overflow-hidden rounded bg-muted print:[print-color-adjust:exact]">{counts.map((n, i) =>
      <div key={keys[i]} className="bg-primary" style={{ width: `${of ? (100 * n) / of : 0}%`, opacity: 0.3 + (0.7 * (i + 1)) / counts.length }} />)}</div>
    <p className="flex flex-wrap gap-x-3">{counts.map((n, i) => <span key={keys[i]}>{keys[i]} {n} ({of ? Math.floor((100 * n) / of + 0.5) : 0}%)</span>)}</p>
  </div>;
}

export async function BgceoSheet({ cycle, group }: { cycle: string; group: Group }) {
  const t = await getTranslations('performanceAdmin.bgceoReport');
  const r = group.report, notes = group.notes;
  const who = (tier: string) => (tier === 'bu' ? t('buCeos') : tier === 'bg' ? t('you') : t('groupChief'));
  const arrows = (n: { up: number; down: number }) => `${n.up} ↑ · ${n.down} ↓`;
  const tiles: [ReactNode, string][] = [
    [r.people, group.minGrade === null ? t('people') : t('peopleGrade', { grade: group.minGrade })],
    [r.calibrated, t('bothFinal')],
    [group.topLocked ?? t('open'), group.topLocked
      ? t(group.top === 'bg' ? 'youLocked' : 'chiefLocked')
      : group.topCloses ? t('notLockedCloses', { day: group.topCloses }) : t('notLocked')],
    [r.drasticTotal, t('drasticMoves')],
    [r.drasticSilent, t('drasticSilentTile')],
  ];
  return <div className="mx-auto max-w-[794px] space-y-3 rounded-lg border border-border bg-card p-6 text-[0.71875rem] leading-snug print:max-w-none print:border-0 print:p-0">
    <div className="flex flex-wrap items-start justify-between gap-2">
      <div>
        <h1 className="text-base font-semibold">{t('heading', { group: group.name, cycle })}</h1>
        <p className="text-muted-foreground">
          {group.minGrade !== null && `${t('gradeAbove', { grade: group.minGrade })} · `}
          {group.asAt && `${t('asAt', { when: myt(group.asAt) })} · `}
          {group.released ? t('released', { n: group.released }) : t('notReleased')}
        </p>
      </div>
      <span className="rounded border border-destructive px-2 py-0.5 font-semibold text-destructive">{t(group.top === 'bg' ? 'confidentialBg' : 'confidentialChief')}</span>
    </div>
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-5 print:grid-cols-5">{tiles.map(([value, label]) =>
      <div key={label} className="rounded border border-border p-2"><p className="text-lg font-semibold">{value}</p><p className="text-muted-foreground">{label}</p></div>)}</div>

    <div className="grid gap-3 md:grid-cols-2 print:grid-cols-2">
      <Part title={t('submissions')} note={t('submissionsNote')}>
        <Table head={[t('step'), t('closed'), t('onTime'), t('late'), t('of')]}
          rows={group.submissions.map((s) => [t(`steps.${s.key}`), s.closed ?? '—', s.on, s.late, s.of])} />
        {notes.noLines > 0 && <p>{t('noLines', { n: notes.noLines })}</p>}
        {notes.onlyFilled > 0 && <p>{t('onlyFilled', { n: notes.onlyFilled })}</p>}
        {notes.noApprover > 0 && <p>{t('noApprover', { n: notes.noApprover })}</p>}
        {notes.buOpen > 0 && <p>{t('buOpen', { n: notes.buOpen, carried: group.topLocked && group.top === 'bg' ? 'yes' : 'no' })}</p>}
      </Part>
      <div className="space-y-3">
        <Part title={t('selfFinal')} note={t('selfFinalNote')}>
          <Table head={[t('step'), t('people')]} rows={r.moved.map((n, i) => [
            [t('selfToLm'), t('lmToHod'), t('hodToBu'), t(group.top === 'bg' ? 'buToYou' : 'buToChief')][i], n])} />
        </Part>
        <Part title={t('final')} note={t('finalNote')}>
          <Bar label={t('performance')} counts={r.pm} keys={BGR_PM} of={r.pm.reduce((a, b) => a + b, 0)} />
          <Bar label={t('potential')} counts={r.pot} keys={BGR_POT} of={r.pot.reduce((a, b) => a + b, 0)} />
          <Bar label={t('status')} counts={r.status} keys={BGR_SHORT} of={r.status.reduce((a, b) => a + b, 0)} />
          <p title={t('guideTitle')} className="text-muted-foreground">{t('guide')} {BGR_SHORT.map((name, i) => `${name} ${Math.round(r.guide[i]! * 10) / 10}%`).join(' · ')}</p>
        </Part>
      </div>
    </div>

    <div className="grid gap-3 md:grid-cols-2 print:grid-cols-2">
      <Part title={t('calibration')} note={t('calibrationNote')}>
        <Table head={[t('who'), t('performance'), t('potential')]} rows={r.calibrators.map((c) => [who(c.tier), arrows(c.pm), arrows(c.pot)])} />
      </Part>
      <Part title={t('highlights')} note={t('highlightsNote')}>
        {r.highlights.length ? <ul className="list-disc pl-4">{r.highlights.map((h) => <li key={h.key}>{t(`highlight.${h.key}`, h.values)}</li>)}</ul> : <p>{t('nothing')}</p>}
      </Part>
    </div>

    <Part title={t('units')} note={t('unitsNote')}>
      {r.units.length ? <Table head={[t('unit'), t('changed'), t('shift'), t('patCurve'), t('moves'), t('draft')]} rows={r.units.map((u) => [
        u.unit, t('changedOf', { n: u.chg, of: u.of, share: u.share }), `${t(`shifts.${u.shift}`)} · ${u.down} ↓ ${u.up} ↑`,
        `${u.pat === null ? t('patNotGiven') : `${u.pat}%`} · ${t(`curves.${u.curve}`)}`, t('movesWhy', { moves: u.moves, why: u.why }),
        t(`line.${u.line.key}`, u.line.values),
      ])} /> : <p>{t('noUnits')}</p>}
      {r.unitsMore > 0 && <p>{t('unitsMore', { n: r.unitsMore })}</p>}
    </Part>

    <Part title={t('drasticTitle', { n: r.drasticTotal })} note={t('drasticNote')}>
      {r.drasticTotal ? <>
        <p className="text-muted-foreground">{r.drasticUnits.slice(0, 4).map((u) => `${u.unit} ${u.n}`).join(' · ')}
          {r.drasticUnits.length > 4 && ` · ${t('otherUnits', { n: r.drasticUnits.slice(4).reduce((a, u) => a + u.n, 0) })}`}</p>
        <ul className="grid gap-x-4 sm:grid-cols-3 print:grid-cols-3">{r.drastic.map((d) => <li key={d.reviewId} className="break-inside-avoid">
          {d.name} · {d.unit} · <span className={d.up ? '' : 'text-destructive'}>{t(`move.${d.kind}`, { from: d.from, to: d.to })}</span>{!d.reason && ' *'}
        </li>)}</ul>
        {r.drasticSilent > 0 && <p className="text-muted-foreground">* {t('noReason')}</p>}
        {r.drasticMore > 0 && <p>{t('drasticMore', { n: r.drasticMore })}</p>}
      </> : <p>{t('noDrastic')}</p>}
    </Part>

    <p className="border-t border-border pt-1 text-muted-foreground">{t('footer')}</p>
  </div>;
}
