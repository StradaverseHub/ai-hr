import type { Access } from './access';
import type { HomeStepKey } from './home-cards';
import type { HomeRow, PerformanceHomeView } from './performance-home-model';
import type { PerformanceWorkspaceItem } from './service';
import type { PerformanceTabId } from './tab-model';
import type { AskAct, AskLead, YearendAskContext } from './yearend-ask-model';

// What Ask OneHR may know on the Year-End dashboard. It reads the dashboard the person already sees and copies out
// where things are, dates and counts. The bands, tallies and titles on that page are left behind here.

/** Which user role part each of the person's own steps and tabs belongs to. One not listed has no part to switch off. */
const STEP_PART: Partial<Record<HomeStepKey, Parameters<Access['module']>[0]>> = {
  kpi: 'pm', kpiSetting: 'pm', competency: 'competency', careerPlan: 'idp',
};
const TAB_PART: Partial<Record<PerformanceTabId, Parameters<Access['module']>[0]>> = {
  'pm.my': 'pm', 'pm.setting': 'pm', 'competency.my': 'competency', 'plan.my': 'idp', 'plan.profile': 'idp', 'feedback.assessments': 'tm_rate', 'feedback.feedback': 'tm_rated',
};

/** The same rule for a card on their work list. A card for their part in someone else's review is not theirs to lose. */
export function workItemAllowed(item: Pick<PerformanceWorkspaceItem, 'kind' | 'view' | 'module' | 'stage'>, module: Access['module']): boolean {
  if (item.view !== 'mine') return true;
  if (item.kind === 'feedback') return module('tm_rate');
  if (item.stage === 'competency') return module('competency');
  if (item.module === 'pm') return module('pm');
  if (item.module === 'idp') return module('idp');
  return item.module !== 'tm' || module('tm_rated');
}

/** Only whether anything has been released to them, never how much. */
const ledOpen = (led: NonNullable<PerformanceHomeView['led']>) => 'performance' in led && [led.performance, led.potential, led.talent].some((tally) => tally.released > 0);

/** Pure, so it can be run on an invented dashboard. `module` is the access rule's own answer. */
export function yearendAskContext(view: PerformanceHomeView, module: Access['module'], helpReport: boolean,
  more: Pick<YearendAskContext, 'notice' | 'gradeh' | 'talent'> = { notice: null, gradeh: { own: null, team: null }, talent: null }): YearendAskContext {
  const allowed = (part: Parameters<Access['module']>[0] | undefined) => !part || module(part);
  const stepAllowed = (key: HomeStepKey) => key === 'feedback360' ? module('tm_rated') || module('tm_rate') : allowed(STEP_PART[key]);

  const doors: YearendAskContext['doors'] = Object.fromEntries(
    view.tools.flatMap((g) => g.tabs).filter((t) => allowed(TAB_PART[t.id])).map((t) => [t.id, t.href]),
  );
  // A leader's part is theirs when the dashboard's own work list holds it and its tab is open to them.
  const cal = view.facts.items.filter((i) => i.kind === 'calibration');
  const calDoor = doors['calibration.performance'] ?? doors['calibration.potential'];
  const leads: Partial<Record<AskLead, string>> = {
    ...(calDoor && cal.some((i) => i.view === 'dept') ? { department: calDoor } : {}),
    ...(calDoor && cal.some((i) => i.view !== 'dept' && i.stage !== 'talent_box') ? { calibration: calDoor } : {}),
    ...(doors['calibration.talentBox'] ? { talentBox: doors['calibration.talentBox'] } : {}),
  };

  const next = view.next;
  const own = next?.primary?.kind === 'own' ? next.primary.next : null;
  const rows: HomeRow[] = [...(next?.primary?.kind === 'row' ? [next.primary.row] : []), ...(next?.rows ?? [])];
  const teamRow = rows.find((r): r is Extract<HomeRow, { kind: 'team' }> => r.kind === 'team');
  const acts: AskAct[] = [];
  if (own && stepAllowed(own.kind)) {
    acts.push(own.kind === 'feedback360' ? { kind: own.kind, count: own.colleagues, left: own.colleagues, dueOn: own.dueOn, href: own.href }
      : { kind: own.kind, count: own.total, left: Math.max(0, own.total - own.done), dueOn: own.dueOn, href: own.href });
  }
  for (const r of rows) {
    if (r.kind === 'team' && r.total > 0) acts.push({ kind: 'team', count: r.total, left: r.total, dueOn: null, href: r.href });
    else if (r.kind === 'feedback' && r.count > 0 && module('tm_rate')) acts.push({ kind: 'feedback360', count: r.count, left: r.count, dueOn: null, href: r.href });
    else if (r.kind === 'lead') {
      // The row's own title can be a unit's or a person's name, so only the kind of part goes on.
      const lead: AskLead = r.tab === 'calibration.talentBox' ? 'talentBox' : leads.department && !leads.calibration ? 'department' : 'calibration';
      acts.push({ kind: 'lead', count: 1, left: 1, dueOn: null, href: r.href, lead });
    }
  }

  const rail = view.rail;
  const planAllowed = module('idp');
  return {
    mode: view.mode,
    cycle: rail ? { name: rail.cycleName, closesOn: rail.closesOn } : null,
    parts: (rail?.steps ?? []).filter((s) => s.state !== 'notRequired' && stepAllowed(s.key)).map((s) => {
      const w = rail?.parts?.[s.key];
      return {
        key: s.key, state: s.state, count: s.count ?? null, window: w?.state ?? null,
        opensOn: w?.opensOn ?? null, closesOn: w?.closesOn ?? null, openUntil: w?.openUntil ?? null,
      };
    }),
    acts, doors, leads,
    team: teamRow ? { waiting: teamRow.total, href: teamRow.href } : null,
    standHref: view.slot?.kind === 'stand' ? view.slot.detailsHref : null,
    resultsHref: view.results?.recordHref ?? null,
    recordHref: view.history.fullHref,
    planHref: planAllowed ? view.plan?.href ?? doors['plan.my'] ?? null : null,
    reportHref: view.facts.ownFeedbackReport === 'released' && module('tm_rated') ? view.results?.reportHref ?? doors['feedback.feedback'] ?? null : null,
    led: view.led ? { open: ledOpen(view.led), href: `/performance/led?${new URLSearchParams({ cycle: view.led.cycleId })}` } : null,
    notIn: view.slot?.kind === 'notIn',
    helpReport,
    ...more,
  };
}
