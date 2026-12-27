import type { ReactNode } from 'react';
import { getFormatter, getTranslations } from 'next-intl/server';
import { Check, Plus } from 'lucide-react';
import Link from '@/components/intent-link';
import { ScrollCurrentTabIntoView } from '@/components/ai-centre/centre-tabs-scroll';
import { Card, PageHeader, pageWideCls } from '@/components/ui';
import { cn } from '@/lib/utils';
import { requireAdmin } from '@/lib/authz';
import { payrollCycleOverview, type PayrollCycleOverview } from '@/core/loops/payroll-cycle-views';
import { COMPLIANCE_TEAM, EMPLOYEE_SERVICE_TEAM, JOINERS_LEAVERS_TEAM, PAYROLL_TEAM } from '@/core/teams/definitions';
import { PAYROLL_LOOP_HREF, currentStage, payrollStages, type StageState } from '@/core/teams/payroll-stages';
import { OperationsTabs } from '../operations-tabs';
import { ATTENTION, DONE } from '../loops/payroll-cycle/loop-states';
import { isGroupAdmin } from '@/lib/authz-model';
import { readTeam } from '@/core/teams/settings';
import { readOwnTeams, type OwnTeam, type OwnTeamsView } from '@/core/teams/own-teams';
import { TEAM_WORDS, ownTeamLoop, type OwnTeamLoop } from '@/core/teams/own-team-rules';
import { StartRunCard } from './start-run-card';
import { TeamSettings } from './team-settings';
import { NewOwnTeam, OwnTeamControls } from './own-teams';
import { SavedAsks } from './saved-asks';
import { ownTeamsCompanyIds, savedAskRunCompany } from './own-teams-scope';
import { NEW_TEAM, OUR_TEAMS, ourTeamAsked, teamHref, type OurTeamSlug } from './team-choice';

/** AI-native rebuild, phase 1 slice P1-4 — AI Centre › Operations › Teams.
 *
 * One team at a time (owner, 27 December 2026): the teams are a list, and the address names the one shown (./team-choice.ts).
 * Its loops stand side by side as short columns of steps, so a team fits on one screen. Only the chosen team is read: the
 * month's overview and the Payroll team's settings for Payroll alone, and Run's check for an own team alone.
 *
 * The Payroll team: its two agents, and its three loops as columns of stages for one month, with the stages only a person
 * may do marked. Where each stage stands is the loops' own record (core/teams/payroll-stages.ts over payrollCycleOverview),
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
const TONE: Readonly<Record<StageState, string | undefined>> = { done: DONE, working: undefined, needs_person: ATTENTION, not_yet: undefined, off: undefined };
/** The marker already shows these two (a tick, an empty ring), so their words are for a screen reader alone. */
const MARKED: ReadonlySet<StageState> = new Set(['done', 'not_yet']);
const LINK = 'inline-flex min-h-9 items-center text-sm font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11';
const LIST_ID = 'teams-list';
type Words = Awaited<ReturnType<typeof getTranslations>>;
type Formatter = Awaited<ReturnType<typeof getFormatter>>;
type Choice = Readonly<{ kind: 'ours'; slug: OurTeamSlug }> | Readonly<{ kind: 'own'; team: OwnTeam }> | Readonly<{ kind: 'new' }>;

/** What the address asks for, from what this person may see: an own team that was archived, or that they are not on, and
 * the New team form for anyone but a group administrator, are the Payroll team. */
function choose(asked: OurTeamSlug | null, team: unknown, own: OwnTeamsView, groupAdmin: boolean): Choice {
  if (asked === null && own.enabled) {
    if (team === NEW_TEAM && groupAdmin) return { kind: 'new' };
    const found = own.teams.find(candidate => candidate.id === team);
    if (found) return { kind: 'own', team: found };
  }
  return { kind: 'ours', slug: asked ?? 'payroll' };
}

export default async function TeamsPage({ searchParams }: { searchParams: Promise<{ period?: string; team?: string }> }) {
  const s = await requireAdmin();
  const query = await searchParams;
  const asked = ourTeamAsked(query.team);
  const readPayroll = () => Promise.all([payrollCycleOverview(s, { period: query.period }), readTeam(s, PAYROLL_TEAM.id)]);
  const [t, f, own, early, runCompany] = await Promise.all([getTranslations('aiCentre.teams'), getFormatter(), ownTeamsCompanyIds(s).then(companyIds => readOwnTeams(s, companyIds)),
    asked === 'payroll' ? readPayroll() : null, asked === null ? savedAskRunCompany(s) : null]);
  const groupAdmin = isGroupAdmin(s);
  const choice = choose(asked, query.team, own, groupAdmin);
  const payroll = choice.kind === 'ours' && choice.slug === 'payroll' ? early ?? await readPayroll() : null;
  return (
    <div className={pageWideCls}>
      <OperationsTabs session={s} active="teams" />
      <PageHeader title={t('title')} description={t('description')} />
      <div className="grid gap-4 lg:grid-cols-[13.5rem_minmax(0,1fr)] lg:gap-6">
        <TeamList choice={choice} own={own.enabled ? own.teams : []} canAdd={own.enabled && groupAdmin} period={query.period} t={t} />
        <div className="min-w-0">
          {payroll && <PayrollTeam view={payroll[0]} team={payroll[1]} editable={groupAdmin} t={t} f={f} />}
          {choice.kind === 'ours' && choice.slug === 'employee-service' && <PlannedTeam team={EMPLOYEE_SERVICE_TEAM} slug="employee-service" words="employeeService" t={t} />}
          {choice.kind === 'ours' && choice.slug === 'compliance' && <PlannedTeam team={COMPLIANCE_TEAM} slug="compliance" words="compliance" t={t} />}
          {choice.kind === 'ours' && choice.slug === 'joiners-leavers' && <PlannedTeam team={JOINERS_LEAVERS_TEAM} slug="joiners-leavers" words="joinersLeavers" t={t} />}
          {choice.kind === 'own' && <OwnTeamSection key={choice.team.id} team={choice.team} editable={groupAdmin} runnable={runCompany !== null} t={t} />}
          {choice.kind === 'new' && <NewOwnTeam />}
        </div>
      </div>
    </div>
  );
}

/** Every team this person may see, as links: a column beside the team, and on a phone one row that scrolls sideways. */
function TeamList({ choice, own, canAdd, period, t }: { choice: Choice; own: readonly OwnTeam[]; canAdd: boolean; period: unknown; t: Words }) {
  const item = (key: string, current: boolean, name: string, status: string | null) => (
    <li key={key} className="flex lg:block">
      <Link href={teamHref(key, period)} aria-current={current ? 'page' : undefined} data-team-link={key}
        className={cn('flex min-h-11 min-w-0 items-center gap-2 rounded-lg px-3 py-1.5 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
          current ? 'bg-accent font-semibold text-accent-foreground' : 'text-muted-foreground hover:bg-accent/60 hover:text-foreground')}>
        {key === NEW_TEAM && <Plus aria-hidden className="size-4 shrink-0" />}
        <span className="min-w-0">
          <span className="block max-w-56 truncate lg:max-w-none lg:whitespace-normal lg:break-words">{name}</span>
          {status && <span className="hidden text-xs font-normal text-muted-foreground lg:block">{status}</span>}
        </span>
      </Link>
    </li>
  );
  return (
    <nav id={LIST_ID} aria-label={t('choose')} className="-mx-1 overflow-x-auto lg:mx-0 lg:overflow-x-visible">
      <ScrollCurrentTabIntoView navId={LIST_ID} />
      <ul className="flex min-w-max list-none gap-1 p-1 lg:sticky lg:top-4 lg:min-w-0 lg:flex-col lg:p-0">
        {OUR_TEAMS.map(({ slug, words }) => item(slug, choice.kind === 'ours' && choice.slug === slug, t(`${words}.name`), slug === 'payroll' ? null : t('notRunning')))}
        {own.map(team => item(team.id, choice.kind === 'own' && choice.team.id === team.id, team.name, t('own.yours')))}
        {canAdd && item(NEW_TEAM, choice.kind === 'new', t('own.new'), null)}
      </ul>
    </nav>
  );
}

function TeamHeading({ id, name, job, children }: { id: string; name: string; job: string; children?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
      <div className="min-w-0">
        <h2 id={id} className="break-words text-lg font-semibold">{name}</h2>
        <p className="text-sm text-muted-foreground">{job}</p>
      </div>
      {children}
    </div>
  );
}

function Agents({ agents, label, t }: { agents: readonly Readonly<{ key: string }>[]; label: string; t: Words }) {
  return (
    <Card className="p-4">
      <h3 className="text-sm font-semibold">{t('agents')}</h3>
      <ul aria-label={label} data-team-agents className="mt-2 list-none space-y-2 p-0">
        {agents.map(agent => (
          <li key={agent.key} data-team-agent={agent.key}>
            <h4 className="text-sm font-medium">{t(`agent.${agent.key}.name`)}</h4>
            <p className="text-sm text-muted-foreground">{t(`agent.${agent.key}.role`)}</p>
          </li>
        ))}
      </ul>
    </Card>
  );
}

/** A team's loops side by side: as many columns as it has loops, up to three. */
const Loops = ({ count, children }: { count: number; children: ReactNode }) =>
  <div className={cn('grid items-start gap-3', count === 1 ? 'max-w-md' : 'md:grid-cols-2', count > 2 && 'xl:grid-cols-3')}>{children}</div>;

function LoopHeading({ name, from }: { name: string; from: string }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-3">
      <h3 className="text-base font-semibold">{name}</h3>
      <span className="text-xs text-muted-foreground">{from}</span>
    </div>
  );
}

/** A loop's stages in order, one under the other, joined by a line. A person's step and the payroll engine's say so; an AI
 * agent's says nothing, because every other step is one. `standing` is where each stage is, for a loop that runs. */
function Steps({ stages, at, standing, t }: { stages: readonly Readonly<{ key: string; by: string }>[]; at?: string; standing?: Readonly<Record<string, Readonly<{ state: StageState; open: number }>>>; t: Words }) {
  return (
    <ol className="mt-3 list-none p-0">
      {stages.map(stage => {
        const now = standing?.[stage.key], current = at !== undefined && stage.key === at;
        return (
          <li key={stage.key} data-team-stage={stage.key} data-stage-state={now?.state} aria-current={current ? 'step' : undefined}
            className="relative flex gap-2.5 pb-3 last:pb-0 before:absolute before:bottom-0.5 before:left-[0.5625rem] before:top-6 before:w-px before:bg-border last:before:hidden">
            <span aria-hidden className={cn('mt-0.5 grid size-[1.125rem] shrink-0 place-items-center rounded-full border', now?.state === 'done' ? cn('border-transparent', DONE) : current ? 'border-2 border-primary' : 'border-input')}>
              {now?.state === 'done' && <Check className="size-4" />}
            </span>
            <div className="min-w-0">
              <p className={cn('text-sm', current ? 'font-semibold' : 'font-medium')}>{t(`stage.${stage.key}`)}</p>
              <div className="flex flex-wrap gap-x-2 text-xs text-muted-foreground">
                {stage.by !== 'agent' && <span>{t(`by.${stage.by}`)}</span>}
                {now && <span className={MARKED.has(now.state) ? 'sr-only' : cn('font-medium', TONE[now.state])}>{now.open ? t('stateCount', { state: t(`state.${now.state}`), count: now.open }) : t(`state.${now.state}`)}</span>}
              </div>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

function PayrollTeam({ view, team, editable, t, f }: { view: PayrollCycleOverview; team: Awaited<ReturnType<typeof readTeam>>; editable: boolean; t: Words; f: Formatter }) {
  const stages = payrollStages(view);
  const ready = view.companies.filter(company => company.salary.state === 'ready_to_start').map(company => ({ id: company.companyId, name: company.companyName }));
  const month = f.dateTime(new Date(`${view.period}-01T00:00:00Z`), { month: 'long', year: 'numeric', timeZone: 'UTC' });
  return (
    <section aria-labelledby="team-payroll" data-team="payroll" className="space-y-4">
      <TeamHeading id="team-payroll" name={t('payroll.name')} job={t('payroll.job', { month })}>
        <Link href="/control-tower/teams/efficiency" className={LINK}>{t('efficiency.open')}</Link>
      </TeamHeading>
      {ready.length > 0 && team.dial === 'ask_first' && <StartRunCard companies={ready} period={view.period} />}
      {ready.length > 0 && team.dial === 'suggest' && (
        <p data-testid="start-run-suggested" className="rounded-lg border border-border p-3 text-sm">
          {t('settings.suggested', { count: ready.length, companies: f.list(ready.slice(0, 5).map(company => company.name)) })} <Link href="/payroll" className="font-medium text-primary hover:underline">{t('startRun.openPayroll')}</Link>
        </p>
      )}
      {view.companies.length === 0 ? <Card className="p-4 text-sm text-muted-foreground">{t('noCompanies')}</Card> : (
        <Loops count={PAYROLL_TEAM.loops.length}>
          {PAYROLL_TEAM.loops.map(loop => (
            <Card key={loop.key} data-team-loop={loop.key} className="p-4">
              <LoopHeading name={t(`loop.${loop.key}`)} from={t('runBy', { agent: t(`agent.${loop.agent}.name`) })} />
              <Steps stages={loop.stages} at={currentStage(stages, loop.stages.map(stage => stage.key)) ?? undefined} standing={stages} t={t} />
              <Link href={`${PAYROLL_LOOP_HREF[loop.key]}?period=${view.period}`} aria-label={t('openLoop', { loop: t(`loop.${loop.key}`) })} className={cn(LINK, 'mt-2')}>{t('open')}</Link>
            </Card>
          ))}
        </Loops>
      )}
      <div className="grid items-start gap-3 md:grid-cols-2">
        <TeamSettings team={PAYROLL_TEAM.id} dial={team.dial} members={team.members} editable={editable} />
        <Agents agents={PAYROLL_TEAM.agents} label={t('agents')} t={t} />
      </div>
    </section>
  );
}

type PlannedTeamDefinition = typeof EMPLOYEE_SERVICE_TEAM | typeof COMPLIANCE_TEAM | typeof JOINERS_LEAVERS_TEAM;
/** A team whose loops do not run yet (P2-3, P2-4, P3-3): its agents and stages, with no state and no settings. It reads nothing. */
function PlannedTeam({ team, slug, words, t }: { team: PlannedTeamDefinition; slug: string; words: 'employeeService' | 'compliance' | 'joinersLeavers'; t: Words }) {
  return (
    <section aria-labelledby={`team-${slug}`} data-team={team.id} className="space-y-4">
      <TeamHeading id={`team-${slug}`} name={t(`${words}.name`)} job={t(`${words}.job`)} />
      <p data-testid={`${slug}-not-running`} className="rounded-lg border border-border p-3 text-sm">{t(`${words}.notRunning`)}</p>
      <Loops count={team.loops.length}>
        {team.loops.map(loop => (
          <Card key={loop.key} data-team-loop={loop.key} className="p-4">
            <LoopHeading name={t(`loop.${loop.key}`)} from={t('runBy', { agent: t(`agent.${loop.agent}.name`) })} />
            <Steps stages={loop.stages} t={t} />
          </Card>
        ))}
      </Loops>
      <Agents agents={team.agents} label={t('agentsOf', { team: t(`${words}.name`) })} t={t} />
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
      <TeamHeading id={`team-own-${team.id}`} name={team.name} job={team.job} />
      <p data-testid="own-team-note" className="rounded-lg border border-border p-3 text-sm">{t('own.note')}</p>
      <SavedAsks team={{ id: team.id, name: team.name }} asks={team.asks.map(ask => ({ id: ask.id, instruction: ask.instruction, tools: [...ask.tools] }))}
        editable={editable} runnable={runnable} />
      <Loops count={loops.length}>
        {loops.map(loop => (
          <Card key={loop.key} data-own-team-loop={loop.key} className="p-4">
            <LoopHeading name={t(`loop.${loop.loop}`)} from={t('own.loopFrom', { team: t(`${TEAM_WORDS[loop.team]}.name`) })} />
            <Steps stages={loop.stages} t={t} />
          </Card>
        ))}
      </Loops>
      <Card data-own-team-settings={team.id} className="space-y-4 p-4">
        <div>
          <h3 className="text-sm font-semibold">{t('settings.dial.title')}</h3>
          <p className="text-sm">{t(`settings.dial.${team.dial}.name`)}</p>
        </div>
        <div>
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
    </section>
  );
}
