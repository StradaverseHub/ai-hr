import { getFormatter, getTranslations } from 'next-intl/server';
import { Plus } from 'lucide-react';
import Link from '@/components/intent-link';
import { ScrollCurrentTabIntoView } from '@/components/ai-centre/centre-tabs-scroll';
import { Card, ErrorBanner, PageHeader, pageWideCls } from '@/components/ui';
import { cn } from '@/lib/utils';
import { requireAdmin } from '@/lib/authz';
import { isGroupAdmin } from '@/lib/authz-model';
import { isModuleEnabled } from '@/core/entitlements';
import { loopsOverview, type LoopsOverview } from '@/core/loops/views';
import { payrollCycleOverview } from '@/core/loops/payroll-cycle-views';
import { COMPLIANCE_TEAM, EMPLOYEE_SERVICE_TEAM, JOINERS_LEAVERS_TEAM, PAYROLL_TEAM } from '@/core/teams/definitions';
import { readTeam } from '@/core/teams/settings';
import { readOwnTeams, type OwnTeam, type OwnTeamsView } from '@/core/teams/own-teams';
import { TEAM_WORDS, ownTeamLoop, type OwnTeamLoop } from '@/core/teams/own-team-rules';
import { OperationsTabs } from '../operations-tabs';
import { PayrollTeam } from './payroll-team';
import { LoopChecks, checkOf } from './loop-check';
import { Agents, LoopHeading, Loops, Steps, TeamHeading, type Words } from './team-parts';
import { NewOwnTeam, OwnTeamControls } from './own-teams';
import { SavedAsks } from './saved-asks';
import { ownTeamsCompanyIds, savedAskRunCompany } from './own-teams-scope';
import { NEW_TEAM, TEAM_CHECKS, ourTeamAsked, ourTeamsFor, teamHref, type OurTeamSlug } from './team-choice';

/** AI-native rebuild, phase 1 slice P1-4 — AI Centre › Operations › Teams, the landing page of Operations.
 *
 * One team at a time (owner, 27 December 2026): the teams are a list, and the address names the one shown (./team-choice.ts).
 * Its loops stand side by side as short columns of steps, so a team fits on one screen. Only the chosen team is read: the
 * month's overview and the Payroll team's settings for Payroll alone, and Run's check for an own team alone.
 *
 * Loops and Payroll cycle are part of this page (owner, 27 December 2026). Every loop shows in the team it belongs to with
 * its switch and its last run (./loop-check.tsx), from one read of all of them (core/loops/views.ts loopsOverview, under the
 * viewer's row-level security), which also says beside each team's name whether anything of its is on. The payroll month,
 * by company, is the Payroll team's (./payroll-team.tsx), which is shown while the tenant holds payroll. Guarded by
 * requireAdmin, as every Operations page is. AI Centre, never Noveri.
 *
 * P1-5: while a company's month is ready to start, the Pre-salary loop also offers to open its draft run.
 * P1-6: the team's autonomy choice decides whether it does (core/teams/settings.ts): Suggest names the ready companies and
 * links Payroll Process, Off offers nothing.
 * P1-7: a link to the team's efficiency page, which says itself who may read it.
 * P2-3, P2-4, P3-3: the Employee service, Compliance, and Joiners and leavers teams: the loops that run today, then the
 * steps planned for the team, which do not run yet and so show no state.
 * P4-3: a customer's own teams (core/teams/own-teams.ts), built by a group administrator from these loops only, while the
 * server setting lists the caller's current company. Each is drawn like the teams above, with its loops' stages as
 * descriptions and no state; a group administrator also gets Edit, Archive and New team. Off, the page reads nothing more;
 * on, one read-only transaction (the company context is the frame's cached read).
 * P4-4: each own team's saved asks (./saved-asks.tsx), read with the teams. A group administrator adds, edits and removes
 * them; Run, for anyone the team is shown to, is offered while both settings list the floating chat's company and
 * ask_page_turn_v1 is approved (savedAskRunCompany: no read beyond the frame's cached company context). */
const LIST_ID = 'teams-list';
const ERRORS = ['invalid', 'refused', 'module', 'failed'] as const;
type Choice = Readonly<{ kind: 'ours'; slug: OurTeamSlug }> | Readonly<{ kind: 'own'; team: OwnTeam }> | Readonly<{ kind: 'new' }>;

/** What the address asks for, from what this person may see: an own team that was archived, or that they are not on, and
 * the New team form for anyone but a group administrator, are the first team. */
function choose(asked: OurTeamSlug | null, first: OurTeamSlug, team: unknown, own: OwnTeamsView, groupAdmin: boolean): Choice {
  if (asked === null && own.enabled) {
    if (team === NEW_TEAM && groupAdmin) return { kind: 'new' };
    const found = own.teams.find(candidate => candidate.id === team);
    if (found) return { kind: 'own', team: found };
  }
  return { kind: 'ours', slug: asked ?? first };
}

type Query = Readonly<{ period?: string; company?: string; team?: string; error?: string; saved?: string }>;
export default async function TeamsPage({ searchParams }: { searchParams: Promise<Query> }) {
  const s = await requireAdmin();
  const query = await searchParams;
  const payrollOn = isModuleEnabled(s, 'payroll'), first = ourTeamsFor(payrollOn)[0].slug, asked = ourTeamAsked(query.team, payrollOn);
  const readPayroll = () => Promise.all([payrollCycleOverview(s, { period: query.period, companyId: query.company }), readTeam(s, PAYROLL_TEAM.id)]);
  const [t, tl, tc, ta, f, loops, own, early, runCompany] = await Promise.all([getTranslations('aiCentre.teams'), getTranslations('aiCentre.loops'), getTranslations('aiCentre.payrollCycle'),
    getTranslations('payrollAudit'), getFormatter(), loopsOverview(s), ownTeamsCompanyIds(s).then(companyIds => readOwnTeams(s, companyIds)),
    asked === 'payroll' ? readPayroll() : null, asked === null ? savedAskRunCompany(s) : null]);
  const groupAdmin = isGroupAdmin(s);
  const choice = choose(asked, first, query.team, own, groupAdmin);
  const payroll = choice.kind === 'ours' && choice.slug === 'payroll' ? early ?? await readPayroll() : null;
  const error = ERRORS.find(code => code === query.error);
  const planned = { loops, t, tl, f };
  return (
    <div className={pageWideCls} data-tour="intelligence-control-tower">
      <OperationsTabs session={s} active="teams" />
      <PageHeader title={t('title')} description={t('description')} />
      {error && <ErrorBanner message={tl(`errors.${error}`)} />}
      {query.saved === 'switch' && <p role="status" className="rounded-lg border border-border bg-muted/50 p-3 text-sm">{tl('saved')}</p>}
      <div className="grid gap-4 lg:grid-cols-[13.5rem_minmax(0,1fr)] lg:gap-6">
        <TeamList choice={choice} payrollOn={payrollOn} loops={loops} own={own.enabled ? own.teams : []} canAdd={own.enabled && groupAdmin} period={query.period} t={t} />
        <div className="min-w-0">
          {payroll && <PayrollTeam view={payroll[0]} team={payroll[1]} loops={loops} editable={groupAdmin} t={t} tl={tl} tc={tc} ta={ta} f={f} />}
          {choice.kind === 'ours' && choice.slug === 'employee-service' && <PlannedTeam team={EMPLOYEE_SERVICE_TEAM} slug="employee-service" words="employeeService" {...planned} />}
          {choice.kind === 'ours' && choice.slug === 'compliance' && <PlannedTeam team={COMPLIANCE_TEAM} slug="compliance" words="compliance" {...planned} />}
          {choice.kind === 'ours' && choice.slug === 'joiners-leavers' && <PlannedTeam team={JOINERS_LEAVERS_TEAM} slug="joiners-leavers" words="joinersLeavers" {...planned} />}
          {choice.kind === 'own' && <OwnTeamSection key={choice.team.id} team={choice.team} editable={groupAdmin} runnable={runCompany !== null} t={t} />}
          {choice.kind === 'new' && <NewOwnTeam />}
        </div>
      </div>
    </div>
  );
}

/** Beside a team's name: whether any of its loops is on. A team with no loop that runs today says so. */
function standing(slug: OurTeamSlug, loops: LoopsOverview, t: Words): string {
  const checks = TEAM_CHECKS[slug].flatMap(id => checkOf(loops, id) ?? []);
  return !checks.length ? t('notRunning') : checks.some(check => check.stopped) ? t('status.stopped') : checks.some(check => check.on) ? t('status.on') : t('status.off');
}

/** Every team this person may see, as links: a column beside the team, and on a phone one row that scrolls sideways. */
function TeamList({ choice, payrollOn, loops, own, canAdd, period, t }: { choice: Choice; payrollOn: boolean; loops: LoopsOverview; own: readonly OwnTeam[]; canAdd: boolean; period: unknown; t: Words }) {
  const item = (key: string, current: boolean, name: string, status: string | null) => (
    <li key={key} className="flex lg:block">
      <Link href={teamHref(key, period)} aria-current={current ? 'page' : undefined} data-team-link={key}
        className={cn('flex min-h-11 min-w-0 items-center gap-2 rounded-lg px-3 py-1.5 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
          current ? 'bg-accent font-semibold text-accent-foreground' : 'text-muted-foreground hover:bg-accent/60 hover:text-foreground')}>
        {key === NEW_TEAM && <Plus aria-hidden className="size-4 shrink-0" />}
        <span className="min-w-0">
          <span className="block max-w-56 truncate lg:max-w-none lg:whitespace-normal lg:break-words">{name}</span>
          {status && <span data-team-status className="hidden text-xs font-normal text-muted-foreground lg:block">{status}</span>}
        </span>
      </Link>
    </li>
  );
  return (
    <nav id={LIST_ID} aria-label={t('choose')} className="-mx-1 overflow-x-auto lg:mx-0 lg:overflow-x-visible">
      <ScrollCurrentTabIntoView navId={LIST_ID} />
      <ul className="flex min-w-max list-none gap-1 p-1 lg:sticky lg:top-4 lg:min-w-0 lg:flex-col lg:p-0">
        {ourTeamsFor(payrollOn).map(({ slug, words }) => item(slug, choice.kind === 'ours' && choice.slug === slug, t(`${words}.name`), standing(slug, loops, t)))}
        {own.map(team => item(team.id, choice.kind === 'own' && choice.team.id === team.id, team.name, t('own.yours')))}
        {canAdd && item(NEW_TEAM, choice.kind === 'new', t('own.new'), null)}
      </ul>
    </nav>
  );
}

type PlannedTeamDefinition = typeof EMPLOYEE_SERVICE_TEAM | typeof COMPLIANCE_TEAM | typeof JOINERS_LEAVERS_TEAM;
/** A team whose own steps do not run yet (P2-3, P2-4, P3-3): the loops of its that do, then its planned steps with no state. */
function PlannedTeam({ team, slug, words, loops, t, tl, f }: { team: PlannedTeamDefinition; slug: Exclude<OurTeamSlug, 'payroll'>; words: 'employeeService' | 'compliance' | 'joinersLeavers';
  loops: LoopsOverview; t: Words; tl: Words; f: Awaited<ReturnType<typeof getFormatter>> }) {
  return (
    <section aria-labelledby={`team-${slug}`} data-team={team.id} className="space-y-4">
      <TeamHeading id={`team-${slug}`} name={t(`${words}.name`)} job={t(`${words}.job`)} />
      <LoopChecks checks={TEAM_CHECKS[slug].flatMap(id => checkOf(loops, id) ?? [])} canSwitch={loops.canSwitch} t={t} tl={tl} f={f} />
      <p data-testid={`${slug}-not-running`} className="text-sm text-muted-foreground">{t('planned')}</p>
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
