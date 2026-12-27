import type { getFormatter } from 'next-intl/server';
import Link from '@/components/intent-link';
import { Card, btnGhost } from '@/components/ui';
import { Fold } from '@/components/ai-centre/fold';
import { cn } from '@/lib/utils';
import type { LoopsOverview } from '@/core/loops/views';
import type { PayrollCycleCompany, PayrollCycleOverview, SalaryRunView } from '@/core/loops/payroll-cycle-views';
import { PRE_SALARY_CHECKS, PRE_SALARY_CHECK_HREF } from '@/core/loops/pre-salary-checks';
import { PAYROLL_TEAM } from '@/core/teams/definitions';
import { PAYROLL_LOOP_CHECK, PAYROLL_STAGE_HREF, currentStage, payrollStages } from '@/core/teams/payroll-stages';
import type { readTeam } from '@/core/teams/settings';
import { ATTENTION, DONE } from '../loops/payroll-cycle/loop-states';
import { StartRunCard } from './start-run-card';
import { TeamSettings } from './team-settings';
import { LoopCheck, LoopChecks, checkOf, type TeamCheck } from './loop-check';
import { AUDIT_LOOP, TEAM_CHECKS } from './team-choice';
import { Agents, LINK, LoopHeading, Loops, Steps, TeamHeading, type Words } from './team-parts';

/** The Payroll team (AI-native rebuild P1-4), and with it the former Payroll cycle page (owner, 27 December 2026).
 *
 * One month, for every company the viewer administers or one of them: the three payroll loops as columns of steps, each with
 * its switch and last run and, where a step waits for a person, a link to where they do it; what is still missing before
 * the cut-off, each with its owner's page; then each company's own state and the last three months, folded away until they
 * are wanted. Every figure is the loops' own record (core/loops/payroll-cycle-views.ts payrollCycleOverview, read under the
 * viewer's row-level security); nothing here reads or computes pay. `t`: aiCentre.teams; `tl`: aiCentre.loops; `tc`:
 * aiCentre.payrollCycle; `ta`: payrollAudit. */
type Formatter = Awaited<ReturnType<typeof getFormatter>>;
type Text = Readonly<{ t: Words; tl: Words; tc: Words; ta: Words; f: Formatter }>;
const LOOP_KEYS: ReadonlySet<string> = new Set(Object.values(PAYROLL_LOOP_CHECK));
const CELL = 'px-4 py-3';
/** The company list opens by itself while it is short enough to read at a glance. */
const OPEN_LIST = 5;

const auditOf = (view: PayrollCycleOverview, companyId: string) => view.audit?.companies.find(item => item.companyId === companyId) ?? null;
const missing = (company: PayrollCycleCompany) => company.preSalary.checks.filter(check => check.status === 'open' || check.status === 'waiting');
/** Whether a person should look at this company now. */
const needsLook = (view: PayrollCycleOverview, company: PayrollCycleCompany) => company.preSalary.state === 'missed' || (company.preSalary.state === 'open' && missing(company).length > 0)
  || company.salary.state === 'attention' || company.salary.state === 'ready_to_start' || (auditOf(view, company.companyId)?.findings.open ?? 0) > 0;

/** The Audit loop's line, from its own summary: null when the viewer may not read it for these companies. */
function auditCheck(view: PayrollCycleOverview, stopped: boolean): TeamCheck | null {
  if (!view.audit) return null;
  const captured = view.audit.companies.flatMap(item => (item.captures.lastAt ? [item.captures.lastAt.getTime()] : []));
  return Object.freeze({ id: AUDIT_LOOP, on: view.audit.loop.on, stopped, lastAt: captured.length ? new Date(Math.max(...captured)) : null, lastStatus: null,
    open: view.audit.totals.openFindings, waiting: 0, paused: view.audit.companies.filter(item => item.paused).length });
}

export function PayrollTeam({ view, team, loops, editable, ...text }: Text & Readonly<{ view: PayrollCycleOverview; team: Awaited<ReturnType<typeof readTeam>>; loops: LoopsOverview; editable: boolean }>) {
  const { t, tl, tc, f } = text;
  const stages = payrollStages(view);
  const ready = view.companies.filter(company => company.salary.state === 'ready_to_start').map(company => ({ id: company.companyId, name: company.companyName }));
  const month = (period: string) => f.dateTime(new Date(`${period}-01T00:00:00Z`), { month: 'long', year: 'numeric', timeZone: 'UTC' });
  const shown = { canSwitch: loops.canSwitch, t, tl, f };
  const stopped = loops.rows.some(row => row.stopped);
  const others = TEAM_CHECKS.payroll.filter(id => !LOOP_KEYS.has(id)).flatMap(id => checkOf(loops, id) ?? []);
  return (
    <section aria-labelledby="team-payroll" data-team="payroll" className="space-y-4">
      <TeamHeading id="team-payroll" name={t('payroll.name')} job={t('payroll.job', { month: month(view.period) })}>
        <Link href="/control-tower/teams/efficiency" className={LINK}>{t('efficiency.open')}</Link>
      </TeamHeading>
      <MonthFilter view={view} {...text} />
      {ready.length > 0 && team.dial === 'ask_first' && <StartRunCard companies={ready} period={view.period} />}
      {ready.length > 0 && team.dial === 'suggest' && (
        <p data-testid="start-run-suggested" className="rounded-lg border border-border p-3 text-sm">
          {t('settings.suggested', { count: ready.length, companies: f.list(ready.slice(0, 5).map(company => company.name)) })} <Link href="/payroll" className="font-medium text-primary hover:underline">{t('startRun.openPayroll')}</Link>
        </p>
      )}
      {view.companies.length === 0 ? <Card className="p-4 text-sm text-muted-foreground">{t('noCompanies')}</Card> : <>
        <Loops count={PAYROLL_TEAM.loops.length}>
          {PAYROLL_TEAM.loops.map(loop => {
            const id = PAYROLL_LOOP_CHECK[loop.key], check = id === AUDIT_LOOP ? auditCheck(view, stopped) : checkOf(loops, id);
            const name = t(`loop.${loop.key}`), href = `/control-tower/loops/${id}${id === AUDIT_LOOP ? `?period=${view.period}` : ''}`;
            return (
              <Card key={loop.key} data-team-loop={loop.key} className="p-4">
                <LoopHeading name={name} from={t('runBy', { agent: t(`agent.${loop.agent}.name`) })} />
                <Steps stages={loop.stages} at={currentStage(stages, loop.stages.map(stage => stage.key)) ?? undefined} standing={stages} hrefs={PAYROLL_STAGE_HREF} t={t} />
                {loop.key === 'preSalary' && <Missing view={view} {...text} />}
                {check ? <LoopCheck check={check} name={name} href={href} className="mt-3 border-t border-border pt-2" {...shown} />
                  : <Link href={href} aria-label={t('openLoop', { loop: name })} className={cn(LINK, 'mt-2')}>{t('open')}</Link>}
              </Card>
            );
          })}
        </Loops>
        <Companies view={view} {...text} />
        <History view={view} month={month} {...text} />
      </>}
      <div className="grid items-start gap-3 md:grid-cols-2">
        <div className="space-y-3">
          <TeamSettings team={PAYROLL_TEAM.id} dial={team.dial} members={team.members} editable={editable} />
          <Card className="px-4 py-2"><Link href="/control-tower/loops/payroll-cycle/settings" className={LINK}>{tc('settings.title')}</Link></Card>
        </div>
        <div className="space-y-3">
          <LoopChecks checks={others} {...shown} />
          <Agents agents={PAYROLL_TEAM.agents} label={t('agents')} t={t} />
        </div>
      </div>
    </section>
  );
}

/** The month and the company in view, and that month's dates. */
function MonthFilter({ view, tc, ta, f }: Text & Readonly<{ view: PayrollCycleOverview }>) {
  const day = (iso: string) => f.dateTime(new Date(`${iso}T00:00:00Z`), { day: 'numeric', month: 'short', timeZone: 'UTC' });
  const one = view.companies.length === 1 ? view.companies[0] : null;
  const field = 'h-9 rounded-md border border-input bg-card px-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11';
  return (
    <form method="get" action="/control-tower/teams" data-payroll-filter className="flex flex-wrap items-center gap-2 text-sm">
      <input type="hidden" name="team" value="payroll" />
      <input type="month" name="period" defaultValue={view.period} aria-label={ta('filter.period')} className={field} />
      {view.allowed.length > 1 && (
        <select name="company" defaultValue={view.filter ?? ''} aria-label={tc('company')} className={cn(field, 'min-w-0 max-w-full')}>
          <option value="">{tc('allCompanies', { count: view.allowed.length })}</option>
          {view.allowed.map(item => <option key={item.companyId} value={item.companyId}>{item.companyName}</option>)}
        </select>
      )}
      <button type="submit" className={cn(btnGhost, 'pointer-coarse:min-h-11')}>{tc('show')}</button>
      {view.companies.length > 0 && <span className="text-muted-foreground">{one
        ? tc('headerOne', { cutOff: day(one.preSalary.cutOff), payDay: day(one.payDay ?? one.preSalary.cutOff), due: day(view.statutoryDue) })
        : tc('headerGroup', { due: day(view.statutoryDue) })}</span>}
    </form>
  );
}

/** What is still open, waiting or to review before the cut-off, over the companies in view. Nothing left: nothing shown. */
function Missing({ view, t, tc }: Text & Readonly<{ view: PayrollCycleOverview }>) {
  const left = PRE_SALARY_CHECKS.flatMap(key => {
    const checks = view.companies.flatMap(company => company.preSalary.checks.filter(check => check.key === key));
    const sum = (field: 'open' | 'waiting' | 'warnings') => checks.reduce((total, check) => total + check[field], 0);
    const open = sum('open'), waiting = sum('waiting'), warnings = sum('warnings');
    const words = [open ? tc('pre.value.open', { count: open }) : null, waiting ? tc('pre.value.waiting', { count: waiting }) : null,
      !open && !waiting && warnings ? tc('pre.value.review', { count: warnings }) : null].filter(Boolean).join(' · ');
    return words ? [{ key, words, attention: open + waiting > 0 }] : [];
  });
  if (!left.length) return null;
  return (
    <div className="mt-3 border-t border-border pt-2">
      <h4 className="text-xs font-semibold">{t('missing')}</h4>
      <ul data-loop-missing className="mt-1 list-none space-y-1 p-0 text-sm">
        {left.map(item => (
          <li key={item.key} data-missing={item.key} className="flex items-baseline justify-between gap-3">
            <Link href={PRE_SALARY_CHECK_HREF[item.key]} className="text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center">{tc(`checks.${item.key}`)}</Link>
            <span className={cn('text-right text-xs', item.attention ? ATTENTION : 'text-muted-foreground')}>{item.words}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Each company's month: the ones a person should look at first. */
function Companies({ view, ...text }: Text & Readonly<{ view: PayrollCycleOverview }>) {
  const { t, tc, ta } = text;
  const look = view.companies.filter(company => needsLook(view, company)), rest = view.companies.filter(company => !look.includes(company));
  return (
    <Fold data-payroll-companies-list open={view.companies.length <= OPEN_LIST} heading={tc('byCompany.title')}
      note={<span className={cn(look.length > 0 && ATTENTION)}>{t('companies.attention', { count: look.length, total: view.companies.length })}</span>}>
      <div className="max-h-[32rem] overflow-auto">
        <table data-payroll-companies className="w-full min-w-[720px] text-left text-sm">
          <caption className="sr-only">{tc('byCompany.title')}</caption>
          <thead className="sticky top-0 border-b border-border bg-muted"><tr>
            {(['company', 'preSalary', 'salary', 'audit'] as const).map(key => <th key={key} scope="col" className={cn(CELL, 'font-medium')}>{key === 'company' ? tc('byCompany.columns.company') : t(`loop.${key}`)}</th>)}
          </tr></thead>
          <tbody className="divide-y divide-border">
            {[...look, ...rest].map(company => {
              const audit = auditOf(view, company.companyId);
              return (
                <tr key={company.companyId} data-payroll-company={company.companyId} className="align-top">
                  <th scope="row" className={cn(CELL, 'font-medium')}>{company.companyName}</th>
                  <td className={CELL}><CompanyInputs company={company} {...text} /></td>
                  <td className={CELL}><CompanyRuns company={company} {...text} /></td>
                  <td className={CELL}>{audit ? <>
                    <p className={cn(audit.done && DONE)}>{audit.paused ? tc('salary.state.paused') : ta(audit.done ? 'state.done' : 'state.open')}</p>
                    {audit.findings.open > 0 && <p className={cn('text-xs', ATTENTION)}>{ta('column.values.findings', { count: audit.findings.open })}</p>}
                  </> : <span className="text-muted-foreground">—</span>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Fold>
  );
}

function CompanyInputs({ company, tc }: Text & Readonly<{ company: PayrollCycleCompany }>) {
  const { state, daysToCutOff } = company.preSalary, left = missing(company);
  return <>
    <p className={cn(state === 'done' && DONE, (state === 'missed' || (state === 'open' && left.length > 0)) && ATTENTION)}>
      {state === 'open' ? (daysToCutOff >= 0 ? tc('pre.state.open', { count: daysToCutOff }) : tc('pre.state.openPast')) : tc(`pre.state.${state}`)}</p>
    {left.length > 0 && <p className="text-xs text-muted-foreground">{left.map(check => tc(`checks.${check.key}`)).join(', ')}</p>}
  </>;
}

function CompanyRuns({ company, tc }: Text & Readonly<{ company: PayrollCycleCompany }>) {
  const { state, runs } = company.salary;
  /** What a run still needs, as the loop last recorded it. */
  const notes = (run: SalaryRunView) => [run.stale ? tc('salaryPage.stale') : null, run.flagged ? tc('salary.value.flagged', { count: run.flagged }) : null,
    run.exceptions ? tc('salary.value.exceptions', { count: run.exceptions }) : null,
    run.rulesNewer.length ? tc('salaryPage.newerRules', { bodies: run.rulesNewer.map(body => tc(`bodies.${body}`)).join(', ') }) : null,
    run.bank === 'total_mismatch' || run.bank === 'count_mismatch' || run.bank === 'blocked' || run.bank === 'not_available' ? tc(`bank.${run.bank}`) : null].filter(Boolean);
  return <>
    <p className={cn(state === 'done' && DONE, (state === 'attention' || state === 'ready_to_start') && ATTENTION)}>{tc(`salary.state.${state}`)}</p>
    {runs.map(run => {
      const type = tc(`runType.${run.runType === 'bonus' || run.runType === 'off_cycle' ? run.runType : 'regular'}`), left = run.status === 'draft' ? [] : notes(run);
      return (
        <div key={run.batchId} data-company-run={run.batchId} className="text-xs">
          <Link href={`/payroll/${run.batchId}`} className="text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center">{tc('salary.runLine', { type, status: tc(`runStatus.${run.status}`) })}</Link>
          {run.status === 'closed' && run.closedBy && <span className="text-muted-foreground"> · {tc('salaryPage.closedBy', { name: run.closedBy })}</span>}
          {left.length > 0 && <p className={ATTENTION}>{left.join(' · ')}</p>}
        </div>
      );
    })}
  </>;
}

/** The last three months, to compare. */
function History({ view, month, t, tc, f }: Text & Readonly<{ view: PayrollCycleOverview; month: (period: string) => string }>) {
  const day = (iso: string) => f.dateTime(new Date(`${iso}T00:00:00Z`), { day: 'numeric', month: 'short', timeZone: 'UTC' });
  const quiet = (words: string) => <span className="text-muted-foreground">{words}</span>;
  return (
    <Fold data-payroll-history-list heading={t('pastMonths')}>
      <div className="overflow-x-auto">
        <table data-payroll-history className="w-full min-w-[640px] text-left text-sm">
          <caption className="sr-only">{t('pastMonths')}</caption>
          <thead className="border-b border-border bg-muted/40"><tr>
            {(['month', 'inputsReady', 'issuesCaught', 'closed', 'corrections'] as const).map(key => <th key={key} scope="col" className={cn(CELL, 'font-medium')}>{tc(`history.columns.${key}`)}</th>)}
          </tr></thead>
          <tbody className="divide-y divide-border">
            {view.history.map(row => (
              <tr key={row.period} data-payroll-month={row.period}>
                <th scope="row" className={cn(CELL, 'font-medium')}>{month(row.period)}</th>
                <td className={CELL}>{row.inputsReady === null ? quiet(tc('history.notMeasured')) : row.inputsReady === 'missed' ? tc('history.missed') : row.inputsReady === 0 ? tc('history.onCutOff')
                  : row.inputsReady > 0 ? tc('history.before', { count: row.inputsReady }) : tc('history.after', { count: -row.inputsReady })}</td>
                <td className={cn(CELL, 'tabular-nums')}>{row.issuesCaught ?? quiet(tc('history.notMeasured'))}</td>
                <td className={cn(CELL, 'tabular-nums')}>{row.closedOn ? day(row.closedOn) : quiet(tc(row.runs ? 'history.notClosed' : 'history.noRun'))}</td>
                <td className={cn(CELL, 'tabular-nums')}>{row.correctionsAfter}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Fold>
  );
}
