import { ActionButton } from '@/components/ui/action-button';
import { notFound } from 'next/navigation';
import { getFormatter, getTranslations } from 'next-intl/server';
import { requireAdmin } from '@/lib/authz';
import { LoopViewRefused, loopDetail, type LoopCaseView } from '@/core/loops/views';
import type { LoopId } from '@/core/loops/types';
import { Card, ErrorBanner, PageHeader, SectionHeader, btnGhost, pageWideCls } from '@/components/ui';
import { Fold } from '@/components/ai-centre/fold';
import { cn } from '@/lib/utils';
import { OperationsTabs } from '../../operations-tabs';
import { setLoopSwitchAction } from '../actions';
import { teamHref, teamOfCheck } from '../../teams/team-choice';
import { ATTENTION } from '../payroll-cycle/loop-states';
import { loopAutonomyDetail } from '@/core/loops/autonomy-views';
import { AUTONOMY_NOTICES, LoopActionsCard, LoopAutonomyFigures, LoopGuardsAndOwner, LoopAutonomyFeedback, LoopCompanySettings, LoopSamplesCard } from '@/components/ai-centre/loop-autonomy';

/** AI v2 W8 — one loop's page (approved Phase 2 mock-up Main.dc.html "Loop detail", simplified to the Prepare level),
 * opened from the team it belongs to: what done means, its figures for the last 30 days and its recent cards; then, folded
 * away until wanted (owner, 27 December 2026), each company's pause and level, its recent runs, and how it works: its four
 * steps, the limits it never crosses and who answers for it. A loop that is on and has never run says so. Read under the
 * viewer's row-level security (core/loops/views.ts loopDetail); guarded by requireAdmin like every Operations page. */
const ERRORS = ['invalid', 'refused', 'module', 'failed'] as const;
const STEPS = ['detect', 'diagnose', 'prepare', 'verify'] as const;
const percent = (value: number) => `${Math.round(value * 100)}%`;
const str = (facts: LoopCaseView['facts'], key: string) => (typeof facts[key] === 'string' ? (facts[key] as string) : null);
const count = (facts: LoopCaseView['facts'], key: string) => (Array.isArray(facts[key]) ? (facts[key] as readonly string[]).length : 0);

export default async function LoopPage({ params, searchParams }: { params: Promise<{ loop: string }>; searchParams: Promise<{ error?: string; saved?: string; autonomy?: string }> }) {
  const s = await requireAdmin();
  const [{ loop }, query, t, tt, f] = await Promise.all([params, searchParams, getTranslations('aiCentre.loops'), getTranslations('aiCentre.teams'), getFormatter()]);
  let detail: Awaited<ReturnType<typeof loopDetail>>;
  try { detail = await loopDetail(s, loop); } catch (e) { if (e instanceof LoopViewRefused && e.reason === 'not_found') notFound(); throw e; }
  const { row } = detail, id: LoopId = row.id, name = t(`names.${id}`), team = teamOfCheck(id);
  const neverRan = row.on && !row.stopped && !row.lastRun;
  // AI v2 Phase 2 P2-1: the level per company, the automatic actions and their limits (core/loops/autonomy-views.ts).
  const autonomy = await loopAutonomyDetail(s, id);
  const notice = AUTONOMY_NOTICES.find(code => code === query.autonomy) ?? null;
  const error = ERRORS.find(code => code === query.error);
  const when = (date: Date) => f.dateTime(date, { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kuala_Lumpur' });
  const day = (iso: string | null) => (iso && /^\d{4}-\d{2}-\d{2}$/.test(iso) ? f.dateTime(new Date(`${iso}T00:00:00Z`), { dateStyle: 'medium', timeZone: 'UTC' }) : '—');
  /** What the card was about, from the case's own facts. */
  const what = (item: LoopCaseView) => {
    const facts = item.facts;
    if (id === 'loop_probation_ending') return t('what.probation', { date: day(str(facts, 'endDate')) });
    if (id === 'loop_payroll_inputs') return t('what.payroll', { count: count(facts, 'missing'), date: day(str(facts, 'cutOff')) });
    if (id === 'loop_missing_employee_data') return t('what.record', { count: count(facts, 'gaps') });
    // An HR case (core/loops/missed-clock-outs.ts): a day the employee's card could not correct, so no time is proposed.
    if (id === 'loop_missed_clock_outs' && facts.needs === 'manual_correction') return t('what.clockOutManual', { date: day(str(facts, 'date')) });
    if (id === 'loop_missed_clock_outs') return t('what.clockOut', { time: str(facts, 'proposedCheckOut') ?? '—', date: day(str(facts, 'date')) });
    // AI v2 P2-2a: the Salary payroll loop's three kinds of card. A swing flag shows no figure here: its ratio is on the
    // Salary payroll page, for payroll administrators.
    if (id === 'loop_salary_payroll') return str(facts, 'runType') ? t('what.salaryRun', { status: str(facts, 'status') ?? 'draft' })
      : typeof facts.swingBp === 'number' ? t('what.swing') : t('what.salaryStart', { date: day(str(facts, 'cutOff')) });
    return t('what.passport', { date: day(str(facts, 'expiresOn')) });
  };
  const status = (item: LoopCaseView) => item.state === 'open' ? t('caseState.open') : item.state === 'waiting' ? t('caseState.waiting')
    : item.closeReason === 'done' ? t(`caseState.${item.resolution ?? 'completed'}`) : t(`caseState.${item.closeReason ?? 'superseded'}`);
  const tile = (label: string, value: string) => (
    <div className="min-w-0 rounded-xl border border-border bg-card p-4">
      <p className="text-xl font-semibold tabular-nums">{value}</p>
      <p className="mt-1 text-xs text-muted-foreground">{label}</p>
    </div>
  );
  return (
    <div className={pageWideCls}>
      <OperationsTabs session={s} active="teams" />
      <PageHeader back={{ href: teamHref(team.slug), label: tt(`${team.words}.name`) }} title={name} description={t('doneMeansLine', { done: t(`doneMeans.${id}`) })}
        actions={<div className="flex flex-wrap items-center gap-3">
          <span data-loop-switch={row.on ? 'on' : 'off'} data-loop-never-ran={neverRan || undefined} className={cn('text-sm', neverRan && ATTENTION)}>
            {row.stopped ? t('stopped') : neverRan ? tt('check.never') : row.on ? t('on') : t('off')}</span>
          {detail.canSwitch && <form action={setLoopSwitchAction}>
            <input type="hidden" name="loop" value={id} /><input type="hidden" name="from" value="detail" /><input type="hidden" name="enabled" value={String(!row.on)} />
            <ActionButton type="submit" className={cn(btnGhost, 'pointer-coarse:min-h-11')} aria-label={`${t(row.on ? 'turnOff' : 'turnOn')} · ${name}`}>{t(row.on ? 'turnOff' : 'turnOn')}</ActionButton>
          </form>}
        </div>} />
      {notice && await LoopAutonomyFeedback({ notice })}
      {error && <ErrorBanner message={t(`errors.${error}`)} />}
      {(query.saved === 'switch' || query.saved === 'pause') && <p role="status" className="rounded-lg border border-border bg-muted/50 p-3 text-sm">{t('saved')}</p>}

      <div data-loop-figures className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {tile(t('figures.prepared', { days: detail.windowDays }), String(row.prepared))}
        {tile(t('figures.confirmed'), String(row.confirmed))}
        {tile(t('figures.changed'), !row.proposesValue ? t('notApplicable') : row.correctionRate === null ? t('noneYet') : percent(row.correctionRate))}
        {tile(t('figures.open'), t('openWaiting', { open: row.openNow, waiting: row.waitingNow }))}
      </div>
      {await LoopAutonomyFigures({ autonomy })}

      {await LoopActionsCard({ autonomy, loop: id })}
      {await LoopSamplesCard({ autonomy, loop: id })}

      <Card className="overflow-hidden">
        <SectionHeader title={t('cases.title')} />
        {detail.cases.length === 0 ? <p className="px-4 pb-4 text-sm text-muted-foreground">{t('cases.none')}</p> : (
          <div className="overflow-x-auto">
            <table data-loop-cases className="w-full min-w-[720px] text-left text-sm">
              <caption className="sr-only">{t('cases.title')}</caption>
              <thead className="border-y border-border bg-muted/40"><tr>{(['when', 'person', 'what', 'status'] as const).map(key => <th key={key} scope="col" className="px-4 py-3 font-medium">{t(`cases.columns.${key}`)}</th>)}</tr></thead>
              <tbody className="divide-y divide-border">
                {detail.cases.map(item => (
                  <tr key={item.id} data-loop-case={item.state}>
                    <td className="px-4 py-3 tabular-nums">{when(item.closedAt ?? item.openedAt)}</td>
                    <td className="px-4 py-3">{item.personName ?? item.companyName ?? '—'}{item.personName && item.companyName && <span className="block text-xs text-muted-foreground">{item.companyName}</span>}</td>
                    <td className="px-4 py-3">{what(item)}{item.reopenCount > 0 && <span className="block text-xs text-muted-foreground">{t('cases.reopened', { count: item.reopenCount })}</span>}</td>
                    <td className="px-4 py-3">{status(item)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {await LoopCompanySettings({ autonomy, loop: id, companies: detail.companies, status: row.stopped ? 'stopped' : row.on ? 'pause.running' : 'off' })}

      <Fold data-loop-runs heading={t('runs.title')} note={row.lastRun ? when(row.lastRun.at) : t('never')}>
        {detail.runs.length === 0 ? <p className="p-4 text-sm text-muted-foreground">{t('runs.none')}</p> : (
          <ul className="divide-y divide-border">
            {detail.runs.map((run, index) => (
              <li key={index} className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1 px-4 py-3 text-sm">
                <span className="tabular-nums">{when(run.at)}{run.companyName && <span className="ml-2 text-muted-foreground">{run.companyName}</span>}</span>
                <span className="text-muted-foreground">{run.status === 'ran'
                  ? t('runs.summary', { opened: run.opened + run.reopened, closed: run.closed, open: run.openNow, waiting: run.waitingNow }) + (run.capped ? ` ${t('runs.capped')}` : '')
                  : t(`runStatus.${run.status}`)}</span>
              </li>
            ))}
          </ul>
        )}
      </Fold>

      <Fold data-loop-how heading={t('how')}>
        <div className="space-y-3 p-4">
          <ol data-loop-steps className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {STEPS.map((step, index) => (
              <li key={step} className="min-w-0 rounded-xl border border-border bg-card p-4">
                <p className="text-xs font-medium text-muted-foreground">{t('stepLabel', { n: index + 1, step: t(`steps.${step}`) })}</p>
                <p className="mt-1 text-sm">{t(`stepText.${id}.${step}`)}</p>
              </li>
            ))}
          </ol>
          {await LoopGuardsAndOwner({ autonomy, loop: id, name, on: row.on, sponsorName: row.sponsor ? row.sponsor.name ?? t('sponsorUnnamed') : null,
            sponsorLost: row.lastRun?.status === 'sponsor_lost' })}
        </div>
      </Fold>
    </div>
  );
}
