import { getFormatter, getTranslations } from 'next-intl/server';
import Link from '@/components/intent-link';
import { Card, PageHeader, pageWideCls } from '@/components/ui';
import { cn } from '@/lib/utils';
import { requireAdmin } from '@/lib/authz';
import { PAYROLL_TEAM } from '@/core/teams/definitions';
import { EFFICIENCY_RANGES, MIN_ITEMS, readTeamEfficiency, type WorkRow } from '@/core/teams/efficiency';
import { OperationsTabs } from '../../operations-tabs';
import { StandardTime } from './standard-time';

/** AI-native rebuild, phase 1 slice P1-7 — the Payroll team's efficiency.
 *
 * Hidden for now (owner, 27 December 2026): nothing in the menu opens it. It keeps its address and its guard.
 *
 * The Payroll team's people, as a group, beside its agents, on the same kinds of work (core/teams/efficiency.ts). Only a
 * holder of Workforce insights reads it; anyone else who may open Operations is told so and shown nothing. People's time
 * is the standard time a holder sets, times the items, shown as an estimate. Nothing names or ranks a person, and the
 * suggestions are about kinds of work, never about staffing. Its wording waits for the owner's lawyer before any customer
 * is given the permission (ADR 2026-12-14, P1-7). AI Centre, never Noveri. */
const LINK = 'inline-flex min-h-9 items-center rounded-md px-3 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11';

export default async function TeamEfficiencyPage({ searchParams }: { searchParams: Promise<{ range?: string }> }) {
  const s = await requireAdmin();
  const query = await searchParams;
  const [t, f, view] = await Promise.all([getTranslations('aiCentre.teams.efficiency'), getFormatter(), readTeamEfficiency(s, PAYROLL_TEAM.id, query.range)]);
  const header = (
    <>
      <OperationsTabs session={s} active="teams" />
      <Link href="/control-tower/teams" className="inline-flex min-h-9 items-center text-sm font-medium text-primary hover:underline pointer-coarse:min-h-11">{t('back')}</Link>
      <PageHeader title={t('title')} description={t('description')} />
    </>
  );
  if (!view.allowed) return <div className={pageWideCls}>{header}<Card data-efficiency-restricted className="p-4 text-sm">{t('restricted')}</Card></div>;
  const minutes = (value: number | null) => value === null ? t('notSet') : t('minutes', { minutes: f.number(Math.round(value)) });
  const day = (value: string) => f.dateTime(new Date(`${value}T00:00:00Z`), { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  const last = new Date(Date.parse(`${view.to}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
  const kindName = (row: WorkRow) => t(`kind.${row.kind}.name`);
  const corrected = (row: WorkRow) => (row.agentUndone ?? 0) + (row.agentChanged ?? 0);
  const agentCell = (row: WorkRow) => {
    if (row.shape === 'person_only') return t('alwaysPerson');
    if (row.agentItems === null) return t('notRecorded');
    const parts = [t('items', { count: row.agentItems })];
    if (row.agentSeconds !== null && row.agentItems > 0) parts.push(t('measured', { time: minutes(row.agentSeconds / 60) }));
    if (row.agentUndone !== null || row.agentChanged !== null) parts.push(t('agentCorrected', { count: corrected(row) }));
    return parts.join(' · ');
  };
  const personCell = (row: WorkRow) => {
    if (row.personItems === null) return row.shape === 'agent' ? t('noPersonStep') : t('notRecorded');
    const parts = [t('items', { count: row.personItems })];
    if (row.personKept !== null) parts.push(t('kept', { count: row.personKept }));
    if (row.personChanged !== null) parts.push(t('changed', { count: row.personChanged }));
    if (row.personMinutes !== null) parts.push(t('estimated', { time: minutes(row.personMinutes) }));
    return parts.join(' · ');
  };
  return (
    <div className={pageWideCls}>
      {header}
      <nav aria-label={t('range.label')} className="flex flex-wrap gap-2">
        {EFFICIENCY_RANGES.map(range => (
          <Link key={range} href={`/control-tower/teams/efficiency?range=${range}`} aria-current={range === view.range ? 'page' : undefined}
            className={cn(LINK, range === view.range ? 'bg-primary text-primary-foreground' : 'border border-border text-foreground hover:bg-muted')}>{t(`range.${range}`)}</Link>
        ))}
      </nav>
      <p className="text-sm text-muted-foreground">{t('period', { from: day(view.from), to: day(last) })}</p>
      <section aria-labelledby="efficiency-totals" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <h2 id="efficiency-totals" className="sr-only">{t('totals.title')}</h2>
        <Card className="p-4"><p className="text-sm text-muted-foreground">{t('totals.agentItems')}</p><p data-total="agent-items" className="text-2xl font-semibold">{f.number(view.totals.agentItems)}</p></Card>
        <Card className="p-4"><p className="text-sm text-muted-foreground">{t('totals.personItems')}</p><p data-total="person-items" className="text-2xl font-semibold">{f.number(view.totals.personItems)}</p></Card>
        <Card className="p-4"><p className="text-sm text-muted-foreground">{t('totals.agentTime')}</p><p data-total="agent-time" className="text-2xl font-semibold">{minutes(view.totals.agentSeconds / 60)}</p></Card>
        <Card className="p-4"><p className="text-sm text-muted-foreground">{t('totals.personTime')}</p><p data-total="person-time" className="text-2xl font-semibold">{minutes(view.totals.personMinutes)}</p></Card>
      </section>
      <p className="text-sm text-muted-foreground">{t('estimateNote')}</p>
      <section aria-labelledby="efficiency-kinds" className="space-y-2">
        <h2 id="efficiency-kinds" className="text-lg font-semibold">{t('byKind')}</h2>
        <ul className="list-none space-y-2 p-0">
          {view.rows.map(row => (
            <li key={row.kind} data-work-kind={row.kind}><Card className="grid gap-3 p-4 md:grid-cols-[minmax(0,14rem)_1fr_1fr_auto]">
              <div><h3 className="text-sm font-semibold">{kindName(row)}</h3><p className="text-xs text-muted-foreground">{t(`shape.${row.shape}`)}</p></div>
              <div><p className="text-xs font-medium text-muted-foreground">{t('agents')}</p><p data-cell="agents" className="text-sm">{agentCell(row)}</p></div>
              <div><p className="text-xs font-medium text-muted-foreground">{t('people')}</p><p data-cell="people" className="text-sm">{personCell(row)}</p></div>
              <div><p className="text-xs font-medium text-muted-foreground">{t('standard.title')}</p>
                {row.shape === 'agent' ? <p className="text-sm text-muted-foreground">{t('noPersonStep')}</p>
                  : <StandardTime team={PAYROLL_TEAM.id} kind={row.kind} minutes={row.standardMinutes} label={kindName(row)} />}</div>
            </Card></li>
          ))}
        </ul>
        <p className="text-xs text-muted-foreground">{t('countNote')}</p>
      </section>
      <section aria-labelledby="efficiency-suggestions" className="space-y-2">
        <h2 id="efficiency-suggestions" className="text-lg font-semibold">{t('suggestions.title')}</h2>
        <p className="text-sm text-muted-foreground">{t('suggestions.help')}</p>
        {view.suggestions.length === 0 ? <Card className="p-4 text-sm">{t('suggestions.none', { min: MIN_ITEMS })}</Card> : (
          <ul className="list-none space-y-2 p-0">
            {view.suggestions.map(item => (
              <li key={`${item.kind}:${item.rule}`} data-suggestion={item.rule}><Card className="p-4 text-sm">
                {t(`suggestions.${item.rule}`, { kind: t(`kind.${item.kind}.name`), count: item.items, corrected: item.corrected ?? 0 })}
              </Card></li>
            ))}
          </ul>
        )}
      </section>
      <Card className="space-y-1 p-4 text-sm text-muted-foreground">
        <p>{t('rules.group')}</p>
        <p>{t('rules.decide')}</p>
        <p>{t('rules.access')}</p>
      </Card>
    </div>
  );
}
