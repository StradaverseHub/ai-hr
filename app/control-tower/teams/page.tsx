import { getFormatter, getTranslations } from 'next-intl/server';
import Link from '@/components/intent-link';
import { Card, PageHeader, pageWideCls } from '@/components/ui';
import { cn } from '@/lib/utils';
import { requireAdmin } from '@/lib/authz';
import { payrollCycleOverview } from '@/core/loops/payroll-cycle-views';
import { COMPLIANCE_TEAM, EMPLOYEE_SERVICE_TEAM, JOINERS_LEAVERS_TEAM, PAYROLL_TEAM } from '@/core/teams/definitions';
import { PAYROLL_LOOP_HREF, currentStage, payrollStages, type StageState } from '@/core/teams/payroll-stages';
import { OperationsTabs } from '../operations-tabs';
import { ATTENTION, DONE, pill } from '../loops/payroll-cycle/loop-states';
import { isGroupAdmin } from '@/lib/authz-model';
import { readTeam } from '@/core/teams/settings';
import { readOwnTeams, type OwnTeam } from '@/core/teams/own-teams';
import { TEAM_WORDS, ownTeamLoop, type OwnTeamLoop } from '@/core/teams/own-team-rules';
import { StartRunCard } from './start-run-card';
import { TeamSettings } from './team-settings';
import { NewOwnTeam, OwnTeamControls } from './own-teams';
import { SavedAsks } from './saved-asks';
import { ownTeamsCompanyIds, savedAskRunCompany } from './own-teams-scope';

/** AI-native rebuild, phase 1 slice P1-4 — AI Centre › Operations › Teams.
 *
 * The Payroll team: its two agents, and its three loops as rows of stages for one month, with the stages only a person may
 * do marked. Where each stage stands is the loops' own record (core/teams/payroll-stages.ts over payrollCycleOverview),
 * read under the viewer's row-level security; nothing here reads or computes pay. Guarded by
 * requireAdmin, as every Operations page is. AI Centre, never Noveri.
 *
 * P1-5: while a company's month is ready to start, the Pre-salary loop also offers to open its draft run.
 * P1-6: the team's autonomy choice decides whether it does (core/teams/settings.ts): Suggest names the ready companies and
 * links Payroll Process, Off offers nothing.
 * P1-7: a link to the team's efficiency page, which says itself who may read it.
 * P2-3: the Employee service team, first part: its agents and its loops' stages, with no state, because its loops do not
 * run yet. It reads nothing, so the page's reads are unchanged.
 * P2-4: the Compliance team, first part, drawn the same way (PlannedTeam, below).
 * P3-3: the Joiners and leavers team, first part, drawn the same way.
 * P4-3: a customer's own teams (core/teams/own-teams.ts), built by a group administrator from these loops only, while the
 * server setting lists the caller's current company. Each is drawn like the teams above, with its loops' stages as
 * descriptions and no state; a group administrator also gets Edit, Archive and New team. Off, the page reads nothing more;
 * on, one read-only transaction (the company context is the frame's cached read).
 * P4-4: each own team's saved asks (./saved-asks.tsx), read with the teams. A group administrator adds, edits and removes
 * them; Run, for anyone the team is shown to, is offered while both settings list the floating chat's company and
 * ask_page_turn_v1 is approved (savedAskRunCompany: no read beyond the frame's cached company context). */
const TONE: Readonly<Record<StageState, string | undefined>> = { done: DONE, working: undefined, needs_person: ATTENTION, not_yet: 'text-muted-foreground', off: 'text-muted-foreground' };
const LINK = 'inline-flex min-h-9 items-center text-sm font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11';

export default async function TeamsPage({ searchParams }: { searchParams: Promise<{ period?: string }> }) {
  const s = await requireAdmin();
  const query = await searchParams;
  const [t, f, view, team, own, runCompany] = await Promise.all([getTranslations('aiCentre.teams'), getFormatter(), payrollCycleOverview(s, { period: query.period }), readTeam(s, PAYROLL_TEAM.id),
    ownTeamsCompanyIds(s).then(companyIds => readOwnTeams(s, companyIds)), savedAskRunCompany(s)]);
  const groupAdmin = isGroupAdmin(s);
  const stages = payrollStages(view);
  const ready = view.companies.filter(company => company.salary.state === 'ready_to_start').map(company => ({ id: company.companyId, name: company.companyName }));
  const month = f.dateTime(new Date(`${view.period}-01T00:00:00Z`), { month: 'long', year: 'numeric', timeZone: 'UTC' });
  return (
    <div className={pageWideCls}>
      <OperationsTabs session={s} active="teams" />
      <PageHeader title={t('title')} description={t('description')} />
      <section aria-labelledby="team-payroll" data-team="payroll" className="space-y-4">
        <div>
          <h2 id="team-payroll" className="text-lg font-semibold">{t('payroll.name')}</h2>
          <p className="text-sm text-muted-foreground">{t('payroll.job', { month })}</p>
          <Link href="/control-tower/teams/efficiency" className={LINK}>{t('efficiency.open')}</Link>
        </div>
        <ul aria-label={t('agents')} data-team-agents className="grid list-none gap-3 p-0 sm:grid-cols-2">
          {PAYROLL_TEAM.agents.map(agent => (
            <li key={agent.key} data-team-agent={agent.key}><Card className="h-full p-4">
              <h3 className="text-sm font-semibold">{t(`agent.${agent.key}.name`)}</h3>
              <p className="mt-1 text-sm text-muted-foreground">{t(`agent.${agent.key}.role`)}</p>
            </Card></li>
          ))}
        </ul>
        <TeamSettings team={PAYROLL_TEAM.id} dial={team.dial} members={team.members} editable={groupAdmin} />
        {view.companies.length === 0 ? <Card className="p-4 text-sm text-muted-foreground">{t('noCompanies')}</Card> : PAYROLL_TEAM.loops.map(loop => {
          const at = currentStage(stages, loop.stages.map(stage => stage.key));
          return (
            <Card key={loop.key} data-team-loop={loop.key} className="p-4">
              <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                <h3 className="text-base font-semibold">{t(`loop.${loop.key}`)}</h3>
                <span className="text-sm text-muted-foreground">{t('runBy', { agent: t(`agent.${loop.agent}.name`) })}</span>
              </div>
              <ol className="mt-3 flex list-none flex-col gap-2 p-0 lg:flex-row">
                {loop.stages.map(stage => {
                  const { state, open } = stages[stage.key];
                  return (
                    <li key={stage.key} data-team-stage={stage.key} data-stage-state={state} aria-current={stage.key === at ? 'step' : undefined}
                      className={cn('flex min-w-0 flex-1 flex-col items-start gap-2 rounded-lg border p-3', stage.key === at ? 'border-primary' : 'border-border')}>
                      <p className="text-sm font-medium">{t(`stage.${stage.key}`)}</p>
                      <p className="text-xs text-muted-foreground">{t(`by.${stage.by}`)}</p>
                      <span className={cn(pill, 'mt-auto', TONE[state])}>{open ? t('stateCount', { state: t(`state.${state}`), count: open }) : t(`state.${state}`)}</span>
                    </li>
                  );
                })}
              </ol>
              {loop.key === 'preSalary' && ready.length > 0 && team.dial === 'ask_first' && <StartRunCard companies={ready} period={view.period} />}
              {loop.key === 'preSalary' && ready.length > 0 && team.dial === 'suggest' && (
                <p data-testid="start-run-suggested" className="mt-3 rounded-lg border border-border p-3 text-sm">
                  {t('settings.suggested', { count: ready.length, companies: f.list(ready.slice(0, 5).map(company => company.name)) })} <Link href="/payroll" className="font-medium text-primary hover:underline">{t('startRun.openPayroll')}</Link>
                </p>
              )}
              <Link href={`${PAYROLL_LOOP_HREF[loop.key]}?period=${view.period}`} aria-label={t('openLoop', { loop: t(`loop.${loop.key}`) })} className={cn(LINK, 'mt-2')}>{t('open')}</Link>
            </Card>
          );
        })}
      </section>
      <PlannedTeam team={EMPLOYEE_SERVICE_TEAM} slug="employee-service" words="employeeService" t={t} />
      <PlannedTeam team={COMPLIANCE_TEAM} slug="compliance" words="compliance" t={t} />
      <PlannedTeam team={JOINERS_LEAVERS_TEAM} slug="joiners-leavers" words="joinersLeavers" t={t} />
      {own.enabled && own.teams.map(ownTeam => <OwnTeamSection key={ownTeam.id} team={ownTeam} editable={groupAdmin} runnable={runCompany !== null} t={t} />)}
      {own.enabled && groupAdmin && <NewOwnTeam />}
    </div>
  );
}

type Words = Awaited<ReturnType<typeof getTranslations>>;
type PlannedTeamDefinition = typeof EMPLOYEE_SERVICE_TEAM | typeof COMPLIANCE_TEAM | typeof JOINERS_LEAVERS_TEAM;
/** A team whose loops do not run yet (P2-3, P2-4, P3-3): its agents and stages, with no state and no settings. It reads nothing. */
function PlannedTeam({ team, slug, words, t }: { team: PlannedTeamDefinition; slug: string; words: 'employeeService' | 'compliance' | 'joinersLeavers'; t: Words }) {
  return (
    <section aria-labelledby={`team-${slug}`} data-team={team.id} className="space-y-4">
      <div>
        <h2 id={`team-${slug}`} className="text-lg font-semibold">{t(`${words}.name`)}</h2>
        <p className="text-sm text-muted-foreground">{t(`${words}.job`)}</p>
      </div>
      <ul aria-label={t('agentsOf', { team: t(`${words}.name`) })} data-team-agents className="grid list-none gap-3 p-0 sm:grid-cols-2">
        {team.agents.map(agent => (
          <li key={agent.key} data-team-agent={agent.key}><Card className="h-full p-4">
            <h3 className="text-sm font-semibold">{t(`agent.${agent.key}.name`)}</h3>
            <p className="mt-1 text-sm text-muted-foreground">{t(`agent.${agent.key}.role`)}</p>
          </Card></li>
        ))}
      </ul>
      <p data-testid={`${slug}-not-running`} className="rounded-lg border border-border p-3 text-sm">{t(`${words}.notRunning`)}</p>
      {team.loops.map(loop => (
        <Card key={loop.key} data-team-loop={loop.key} className="p-4">
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <h3 className="text-base font-semibold">{t(`loop.${loop.key}`)}</h3>
            <span className="text-sm text-muted-foreground">{t('runBy', { agent: t(`agent.${loop.agent}.name`) })}</span>
          </div>
          <ol className="mt-3 flex list-none flex-col gap-2 p-0 lg:flex-row">
            {loop.stages.map(stage => (
              <li key={stage.key} data-team-stage={stage.key} className="flex min-w-0 flex-1 flex-col items-start gap-2 rounded-lg border border-border p-3">
                <p className="text-sm font-medium">{t(`stage.${stage.key}`)}</p>
                <p className="text-xs text-muted-foreground">{t(`by.${stage.by}`)}</p>
              </li>
            ))}
          </ol>
        </Card>
      ))}
    </section>
  );
}

/** A customer's own team (P4-3): its job, autonomy choice and people, then each of its loops with that loop's stages as
 * descriptions, as a team whose loops do not run yet is drawn. It reads nothing more. */
function OwnTeamSection({ team, editable, runnable, t }: { team: OwnTeam; editable: boolean; runnable: boolean; t: Words }) {
  const loops = team.loops.map(ownTeamLoop).filter((loop): loop is OwnTeamLoop => loop !== undefined);
  const nameOf = (member: OwnTeam['members'][number]) => member.name ?? t('settings.hiddenPerson');
  return (
    <section aria-labelledby={`team-own-${team.id}`} data-team="own" data-own-team={team.id} className="space-y-4">
      <div>
        <h2 id={`team-own-${team.id}`} className="text-lg font-semibold">{team.name}</h2>
        <p className="text-sm text-muted-foreground">{team.job}</p>
      </div>
      <p data-testid="own-team-note" className="rounded-lg border border-border p-3 text-sm">{t('own.note')}</p>
      <Card data-own-team-settings={team.id} className="space-y-5 p-4">
        <div className="space-y-1">
          <h3 className="text-sm font-semibold">{t('settings.dial.title')}</h3>
          <p className="text-sm font-medium">{t(`settings.dial.${team.dial}.name`)}</p>
        </div>
        <div className="space-y-2">
          <h3 className="text-sm font-semibold">{t('settings.members.title')}</h3>
          {team.members.length === 0 ? <p className="text-sm">{t('settings.members.none')}</p> : (
            <ul aria-label={t('own.membersOf', { name: team.name })} className="list-none divide-y divide-border p-0">
              {team.members.map(member => (
                <li key={`${member.appUserId}:${member.duty}`} data-team-member className="py-2 text-sm">
                  <span className="font-medium">{nameOf(member)}</span> <span className="text-muted-foreground">{t(`settings.duty.${member.duty}`)}</span>
                  {!member.active && <span className="ml-2 text-destructive">{t('settings.members.noLogin')}</span>}
                </li>
              ))}
            </ul>
          )}
        </div>
        {editable && <OwnTeamControls team={{ id: team.id, name: team.name, job: team.job, loops: team.loops, dial: team.dial,
          members: team.members.map(member => ({ appUserId: member.appUserId, duty: member.duty, name: member.name })) }} />}
      </Card>
      <SavedAsks team={{ id: team.id, name: team.name }} asks={team.asks.map(ask => ({ id: ask.id, instruction: ask.instruction, tools: [...ask.tools] }))}
        editable={editable} runnable={runnable} />
      {loops.map(loop => (
        <Card key={loop.key} data-own-team-loop={loop.key} className="p-4">
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <h3 className="text-base font-semibold">{t(`loop.${loop.loop}`)}</h3>
            <span className="text-sm text-muted-foreground">{t('own.loopFrom', { team: t(`${TEAM_WORDS[loop.team]}.name`) })}</span>
          </div>
          <ol className="mt-3 flex list-none flex-col gap-2 p-0 lg:flex-row">
            {loop.stages.map(stage => (
              <li key={stage.key} data-team-stage={stage.key} className="flex min-w-0 flex-1 flex-col items-start gap-2 rounded-lg border border-border p-3">
                <p className="text-sm font-medium">{t(`stage.${stage.key}`)}</p>
                <p className="text-xs text-muted-foreground">{t(`by.${stage.by}`)}</p>
              </li>
            ))}
          </ol>
        </Card>
      ))}
    </section>
  );
}
