/** The frame's own cards: the agent, Your next step, Where you stand (or not in this cycle) and History. */
import type { CheckinRow } from '@/packs/performance/onehr/idp27-dashboard-rows';
import type { HomePartDates } from '@/packs/performance/onehr/home-cards';
import type { ReactNode } from 'react';
import Link from 'next/link';
import { getFormatter, getTranslations } from 'next-intl/server';
import { Check, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { PerformanceGuide } from '@/app/performance/workspace/performance-guide';
import type { HomeRow, PerformanceHomeView } from '@/packs/performance/onehr/performance-home-model';
import { cn } from '@/lib/utils';
import { ownStepNote } from '@/packs/performance/onehr/performance-home-lead';

export const CARD = 'flex min-w-0 flex-col gap-3 rounded-xl border border-border p-4 monolith:border-hairline';
const TITLE = 'text-[0.98rem] font-semibold text-foreground';
const SIDE = 'text-[0.78rem] text-muted-foreground';
const LINK = 'text-sm font-medium text-primary hover:text-primary/80';
const SHOWN = 3;

async function dayFormat() {
  const format = await getFormatter();
  return (iso: string) => format.dateTime(new Date(`${iso.slice(0, 10)}T00:00:00Z`), { day: 'numeric', month: 'short', timeZone: 'UTC' });
}

/** The agent on the left, with its one opening message. */
export async function DashboardAgent({ view }: { view: PerformanceHomeView }) {
  const t = await getTranslations('performanceDashboard.agent');
  const day = await dayFormat();
  const hi = view.firstName ? t('hi', { name: view.firstName.replace(/\.+$/, '') }) : t('hiPlain');
  const note = ownStepNote(view, t as unknown as Parameters<typeof ownStepNote>[1], day)
    ?? (view.next?.primary || !(view.rail ?? view.past) ? null : t('nothing', { cycle: (view.rail ?? view.past)!.cycleName }));
  return (
    <aside data-dashboard-agent className={cn(CARD, 'self-start lg:self-stretch')}>
      <div className="flex items-center gap-2.5">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-destructive text-destructive-foreground"><Sparkles aria-hidden="true" className="size-4" /></span>
        <div className="min-w-0">
          <h2 className={TITLE}>{t('title')}</h2>
          <p className={SIDE}>{t('sub')}</p>
        </div>
      </div>
      <p data-agent-lead className="rounded-xl bg-muted px-3 py-2 text-sm">{note ? `${hi} ${note}` : hi}</p>
      <p className={cn(SIDE, 'mt-auto')}>{t('foot')}</p>
      <div className="flex justify-end"><PerformanceGuide /></div>
    </aside>
  );
}

type Line = { key: string; title: string; line: string | null; due: string | null; dueText?: string | null; href: string; button: string };

/** `first`: ready-made rows that come before the cycle's own. */
export async function NextCard({ view, first = [] }: { view: PerformanceHomeView; first?: readonly CheckinRow[] }) {
  const t = await getTranslations('performanceDashboard.next');
  const tHome = await getTranslations('performanceHome');
  const day = await dayFormat();
  const rail = view.rail;
  const next = view.next;
  const rowLine = (row: HomeRow): Line =>
    row.kind === 'team' ? { key: 'team', title: tHome('team.title'), line: tHome('team.waiting', { count: row.total }), due: null, href: row.href, button: tHome('team.open') }
      : row.kind === 'lead' ? { key: row.key, title: row.title, line: null, due: null, href: row.href, button: t('openRow') }
        : { key: 'feedback', title: t('titles.feedback360', { count: row.count }), line: t('lines.feedback360'), due: null, href: row.href, button: t('openRow') };
  const lines: Line[] = first.map((row) => ({ ...row, due: null }));
  const primary = next?.primary ?? null;
  if (primary?.kind === 'own') {
    const n = primary.next;
    const title = n.kind === 'feedback360' ? t('titles.feedback360', { count: n.colleagues })
      : n.kind === 'kpi' ? t(n.done < n.total ? 'titles.kpiResults' : n.remarkDue ? 'titles.kpiRemark' : 'titles.kpiSubmit') : t(`titles.${n.kind}`);
    const line = n.kind === 'feedback360' ? t('lines.feedback360')
      : n.kind === 'kpi' ? (n.done < n.total ? t('lines.kpiResults', { count: n.total - n.done }) : t(n.remarkDue ? 'lines.kpiRemark' : 'lines.kpiSubmit'))
        : n.kind === 'competency' ? t('lines.competency', { done: n.done, total: n.total })
          : n.kind === 'careerPlan' ? t('lines.careerPlan') : tHome('next.kpiSettingLine', { done: n.done, total: n.total });
    lines.push({ key: n.kind, title, line, due: n.dueOn, href: n.href, button: t(rail?.done ? 'continue' : 'start') });
  } else if (primary) lines.push(rowLine(primary.row));
  for (const row of next?.rows ?? []) if (row.kind === 'lead' || (row.kind === 'team' ? row.total : row.count) > 0) lines.push(rowLine(row));
  const complete = !lines.length && !!rail && rail.total > 0 && rail.done === rail.total;
  // Production's test: not a participant and no Career Plan of their own, so only the feedback they give is done.
  const only360 = complete && !rail.own;
  const notRequired = !lines.length && !!rail?.steps.length && rail.steps.every((s) => s.state === 'notRequired');
  const head = !rail ? null : !rail.steps.length ? t('noSteps') : rail.closesOn ? t('railTitle', { cycle: rail.cycleName, date: day(rail.closesOn) }) : rail.cycleName;
  const nextDate = next?.nextDate;
  // Nothing to act on: name the own part that has closed or not opened, never a button for it.
  const shut = lines.length ? undefined : rail?.steps.find((s) => rail.parts?.[s.key]?.canAct === false && s.state === 'locked');
  const shutDates = shut ? rail?.parts?.[shut.key] : undefined;

  const partDate = (p: HomePartDates | undefined) => {
    if (p && p.openUntil !== undefined) return p.openUntil ? <span data-part-date="until" className="block text-muted-foreground">{t('dates.until', { date: day(p.openUntil) })}</span> : null;
    const [word, on] = p?.state === 'before' ? ['opens', p.opensOn] as const : p?.state === 'closed' ? ['closed', p.closesOn] as const : ['closes', p?.closesOn] as const;
    return on ? <span data-part-date={word} className="block text-muted-foreground">{t(`dates.${word}`, { date: day(on) })}</span> : null;
  };

  const draw = (l: Line, first: boolean) => (
    <li key={l.key} data-next={l.key} className="flex flex-wrap items-center gap-3 py-2.5">
      <Sparkles aria-hidden="true" className="size-4 shrink-0 text-destructive" />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium">{l.title}</p>
        {l.line && <p className={SIDE}>{l.line}</p>}
      </div>
      {l.dueText && <span className={SIDE}>{l.dueText}</span>}
      {l.due && <span className={SIDE}>{t('due', { date: day(l.due) })}</span>}
      <Button asChild size="sm" variant={first ? 'default' : 'outline'} className="ml-auto"><Link href={l.href}>{l.button}</Link></Button>
    </li>
  );

  return (
    <Card data-home-card="next" className={CARD}>
      {head && <p className={SIDE}>{head}</p>}
      {!!rail?.steps.length && (
        <ol data-home-card="rail" aria-label={tHome('stripLabel')} className="flex flex-wrap gap-x-4 gap-y-2">
          {rail.steps.map((step, i) => (
            <li key={step.key} data-state={step.state} className="flex items-center gap-2">
              <span className={cn('flex size-6 items-center justify-center rounded-full border border-border text-xs tabular-nums', step.state === 'yourTurn' && 'border-primary bg-primary text-primary-foreground')}>
                {step.state === 'done' || step.state === 'released' ? <Check aria-hidden="true" className="size-3.5" /> : i + 1}
              </span>
              <span className="text-xs">
                <span className="block font-medium">{tHome(`steps.${step.key}`)}</span>
                <span className="block text-muted-foreground">{step.state === 'waiting' ? tHome('states.waiting', { count: step.count ?? 0 })
                  : step.state === 'locked' && rail.parts?.[step.key]?.state === 'closed' ? t('closedWord')
                  : step.state === 'locked' && rail.parts?.[step.key]?.state === 'before' ? t('notYetWord') : tHome(`states.${step.state}`)}</span>
                {partDate(rail.parts?.[step.key])}
              </span>
            </li>
          ))}
        </ol>
      )}
      <h2 className="sr-only">{lines[0] ? t('srTitle', { title: lines[0].title }) : t('here')}</h2>
      {lines.length ? (
        <>
          <ul className="divide-y divide-border monolith:divide-hairline">{lines.slice(0, SHOWN).map((l, i) => draw(l, i === 0))}</ul>
          {lines.length > SHOWN && (
            <details className="group">
              <summary className={cn(LINK, 'cursor-pointer list-none')}>
                <span className="group-open:hidden">{t('more', { count: lines.length - SHOWN })}</span>
                <span className="hidden group-open:inline">{t('less')}</span>
              </summary>
              <ul className="divide-y divide-border monolith:divide-hairline">{lines.slice(SHOWN).map((l) => draw(l, false))}</ul>
            </details>
          )}
        </>
      ) : shut && shutDates ? (
        <div className="space-y-2">
          <p className="text-sm font-semibold">{t(shutDates.state === 'closed' ? 'closedTitle' : 'notOpenTitle', { part: tHome(`steps.${shut.key}`) })}</p>
          {partDate(shutDates)}
        </div>
      ) : complete ? (
        <div className="space-y-2">
          <p className="flex items-center gap-2 text-sm font-semibold"><Check aria-hidden="true" className="size-4" />{t(only360 ? 'only360Title' : 'completeTitle')}</p>
          <p className="text-sm text-muted-foreground">{t(only360 ? 'only360Line' : 'completeLine')}</p>
        </div>
      ) : notRequired ? (
        <div className="space-y-2">
          <p className="text-sm font-semibold">{t('notRequiredTitle')}</p>
          <p className="text-sm text-muted-foreground">{t('notRequiredLine')}</p>
        </div>
      ) : (
        <div className="space-y-2">
          <p className="text-sm font-semibold">{t('nothingTitle')}</p>
          <p className="text-sm text-muted-foreground">{t('nothingLine', { cycle: rail?.cycleName ?? '' })}</p>
          {nextDate && <p className={SIDE}>{tHome(nextDate.kind === 'opens' ? 'next.opens' : 'next.closesOn', { date: day(nextDate.on) })}</p>}
        </div>
      )}
      {view.checkIns && <Link href={view.checkIns} data-door="checkIns" className={cn(LINK, 'mt-auto self-end')}>{t('checkIns')}</Link>}
    </Card>
  );
}

/** The past years: a card of its own, or the foot of Where you stand in the a3 layout. */
export async function HistoryRows({ view }: { view: PerformanceHomeView }) {
  const t = await getTranslations('performanceDashboard.history');
  const { rows, fullHref } = view.history;
  return (
    <>
      <div className="flex items-center justify-between gap-3">
        <h2 className={TITLE}>{t('title')}</h2>
        {fullHref && <Link href={fullHref} className={LINK}>{t('full')}</Link>}
      </div>
      {!!rows.length && (
        <ul className="max-h-44 divide-y divide-border overflow-y-auto monolith:divide-hairline">
          {rows.map((r) => (
            <li key={r.id} data-history={r.id} className="flex flex-wrap items-baseline justify-between gap-3 py-2 text-sm">
              <span className="font-medium">{r.name}</span>
              <span className={r.performance ? 'font-semibold' : 'text-muted-foreground'}>{r.performance ?? t('notReleased')}</span>
            </li>
          ))}
        </ul>
      )}
      <p className={SIDE}>{t(rows.length ? 'foot' : 'empty')}</p>
    </>
  );
}

export async function HistoryCard({ view }: { view: PerformanceHomeView }) {
  return <Card data-home-card="history" className={CARD}>{await HistoryRows({ view })}</Card>;
}

export async function StandCard({ view, children }: { view: PerformanceHomeView; children?: ReactNode }) {
  const slot = view.slot;
  if (slot?.kind !== 'stand') return null;
  const t = await getTranslations('performanceHome.standing');
  const tArea = await getTranslations('performanceArea.homeHelp.stand');
  const s = slot.standing;
  const perf = s.performance;
  const rows: { key: string; label: string; value: string; note?: string }[] = [];
  if (perf) rows.push('band' in perf
    ? { key: 'performance', label: t('performance'), value: perf.band, note: perf.state === 'lineManagerApproved' ? tArea('lineManagerApproved') : undefined }
    : { key: 'performance', label: t('performance'), value: t(perf.state) });
  if (s.competency) rows.push({ key: 'competency', label: t('competency'), value: t(s.competency) });
  rows.push({ key: 'feedback360', label: t('feedback360'), value: t(s.feedback360 === 'released' ? 'reportReleased' : 'notReleased') });
  rows.push({ key: 'careerTarget', label: t('careerTarget'), value: s.careerTarget.state === 'set' ? s.careerTarget.title : t('notSet') });
  return (
    <Card data-home-card="stand" className={CARD}>
      <div className="flex items-center justify-between gap-3">
        <h2 className={TITLE}>{t('title')}</h2>
        <Link href={slot.detailsHref} className={LINK}>{t('details')} →</Link>
      </div>
      <dl className="divide-y divide-border monolith:divide-hairline">
        {rows.map((r) => (
          <div key={r.key} data-standing={r.key} className="flex items-baseline justify-between gap-3 py-2 text-sm">
            <dt className="text-muted-foreground">{r.label}</dt>
            <dd className="text-right font-medium">{r.value}{r.note && <span className={cn(SIDE, 'block')}>{r.note}</span>}</dd>
          </div>
        ))}
      </dl>
      {children}
    </Card>
  );
}

export async function NotInCard({ view }: { view: PerformanceHomeView }) {
  const slot = view.slot;
  if (slot?.kind !== 'notIn') return null;
  const t = await getTranslations('performanceArea');
  return (
    <Card data-home-card="notIn" className={CARD}>
      <h2 className={TITLE}>{t('home.notIn.title')}</h2>
      <p className="text-sm">
        {t('homeHelp.notIn.why', { cycle: slot.cycleName, reason: t(`homeHelp.notIn.reasons.${slot.reason}`) })}{' '}
        {slot.leads ? t('homeHelp.notIn.leads') : t('homeHelp.notIn.nothingOwn')}
      </p>
      <p className={SIDE}>{t('homeHelp.notIn.foot')}</p>
    </Card>
  );
}
