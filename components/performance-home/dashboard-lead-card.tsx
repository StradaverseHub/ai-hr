/** The leader's card: each sign-off step with its count and button, then the team by part with who waits for them. */
import { Card } from '@/components/ui/card';
import type { PartDays } from '@/packs/performance/onehr/calibration-list-model';
import type { LeadRow, TeamCalls, TeamPart, TeamPerson } from '@/packs/performance/onehr/dashboard-leader-model';
import { getFormatter, getTranslations } from 'next-intl/server';
import type { SubmittedHodLine } from '@/packs/performance/onehr/submitted-model';
import Link from 'next/link';
import { SubmittedRowLine } from './submitted-lines';

const TITLE = 'text-[0.98rem] font-semibold text-foreground';
const SIDE = 'text-[0.78rem] text-muted-foreground';
const LINK = 'shrink-0 text-sm font-medium text-primary hover:text-primary/80';
const SHOWN = 3;

export async function LeadCard({ rows, parts, teamHref, calls = null, hod = null }: {
  rows: LeadRow[]; parts: TeamPart[]; teamHref: string; calls?: TeamCalls | null; hod?: SubmittedHodLine | null;
}) {
  const t = await getTranslations('performanceDashboard.lead');
  const stages = await getTranslations('onehr.workspace.stages');
  const next = await getTranslations('performanceDashboard.next');
  const format = await getFormatter();
  // A part's own date: when it opens, when it closed, or when it closes.
  const dated = (days: PartDays | undefined, shut: boolean) => {
    const [word, on] = shut && days?.upcoming ? ['opens', days.opensOn] as const : shut ? ['closed', days?.closesOn] as const : ['closes', days?.closesOn] as const;
    return on ? next(`dates.${word}`, { date: format.dateTime(new Date(`${on}T00:00:00Z`), { day: 'numeric', month: 'short', timeZone: 'UTC' }) }) : null;
  };
  const stage = (s: string) => (stages.has(s) ? stages(s) : s);
  const submitted = hod ? await SubmittedRowLine({ line: hod }) : null;
  const team = calls ? t('teamWaiting', { count: calls.count }) : t('team');
  const lead = rows.length > 0 || !!submitted;
  const person = (p: TeamPerson) => (
    <li key={p.id} className="flex items-center justify-between gap-3.5">
      <span className="min-w-0 truncate text-sm" title={p.name}>{p.name}</span>
      <Link href={p.href} className={LINK} aria-label={t('reviewAria', { name: p.name })}>{t('review')}</Link>
    </li>
  );
  return (
    <Card data-home-card="lead" className="flex min-w-0 flex-col gap-3 rounded-xl border border-border p-4 monolith:border-hairline">
      <h2 className={TITLE}>{lead ? t('title') : team}</h2>
      {rows.length > 0 && (
        <ul className="space-y-2">
          {rows.map((row) => (
            <li key={row.key} data-lead-row={row.key} className="flex flex-wrap items-center justify-between gap-x-3.5 gap-y-1">
              <span className="min-w-0">
                <span className="block text-sm font-medium">{stage(row.stage)}</span>
                <span className={SIDE}>
                  {row.state === 'shut' ? dated(row.days, true) ?? t('state.shut')
                    : row.state !== 'turn' ? t(`state.${row.state}`)
                    : row.stage === 'talent_box' ? t('toLock', { count: row.count })
                    : row.view === 'dept' ? t('toDo', { count: row.count }) : t('toCalibrate', { count: row.count })}
                  {row.state === 'turn' && dated(row.days, false) && ` · ${dated(row.days, false)}`}
                </span>
              </span>
              {row.state === 'turn' && (
                <Link href={row.href} className={LINK}>
                  {row.stage === 'talent_box' ? t('goTalentBox') : row.view === 'dept' ? t('goDept') : t('goCalibration')}
                </Link>
              )}
            </li>
          ))}
        </ul>
      )}
      {submitted}
      {parts.length > 0 && lead && <h3 className="text-sm font-semibold">{team}</h3>}
      {calls && (
        <div data-team-calls className="flex flex-wrap items-center justify-between gap-x-3.5 gap-y-2">
          <p className="flex flex-wrap gap-2">
            {calls.chips.map((c) => (
              <Link key={c.key} href={c.href} data-team-chip={c.key} className="inline-flex min-h-8 items-center gap-1 rounded-md border border-border px-2.5 text-sm hover:text-primary pointer-coarse:min-h-11">
                {stage(c.stage)} <b className="font-semibold">{c.count}</b>
              </Link>
            ))}
          </p>
          {calls.only
            ? <Link href={calls.only.href} className={LINK} aria-label={t('reviewPart', { name: calls.only.name, part: stage(calls.only.stage) })}>{t('review')}</Link>
            : <Link href={teamHref} className={LINK}>{t('openTeam')}</Link>}
        </div>
      )}
      {parts.map((part) => (
        <div key={part.key} data-team-part={part.key} className="space-y-1">
          <div className="flex items-baseline justify-between gap-3.5">
            <span className="text-sm font-medium">{stage(part.stage)}</span>
            <span className={SIDE}>{t('progress', { done: part.done, total: part.total })}</span>
          </div>
          {dated(part.days, part.shut) && (
            <p data-part-date className={SIDE}>
              {dated(part.days, part.shut)}
              {part.shut && !part.days?.upcoming && part.wait.length > 0 && ` · ${t('notDone', { count: part.wait.length })}`}
            </p>
          )}
          {part.turn.length > 0 && <ul className="space-y-1">{part.turn.slice(0, SHOWN).map(person)}</ul>}
          {part.turn.length > SHOWN && (
            <details className="fold">
              <summary className={SIDE}>{t('more', { count: part.turn.length - SHOWN })}</summary>
              <ul className="space-y-1">{part.turn.slice(SHOWN).map(person)}</ul>
            </details>
          )}
          {part.wait.length > 0 && !(part.shut && !part.days?.upcoming) && (
            <details className="fold">
              <summary className={SIDE}>{t('waiting', { count: part.wait.length })}</summary>
              <ul className={SIDE}>{part.wait.map((p) => <li key={p.id}><Link href={p.href}>{p.name}</Link></li>)}</ul>
            </details>
          )}
        </div>
      ))}
      {parts.length > 0 && (!calls || calls.only) && <Link href={teamHref} className={`${LINK} self-end`}>{t('openTeam')}</Link>}
    </Card>
  );
}
