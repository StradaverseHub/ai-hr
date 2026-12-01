/** Board f25224d0 (Reward Desk v42): the menu, Quick actions and bell wording each role sees.
 *
 * The seven v42 users are expressed as the page facts packs/rewards/access-policy.ts reads in one statement (the pages
 * the default Role permissions open for that seat, plus the seats it holds). The menu that the real shell resolver
 * builds from them must equal v42's lists, in v42's order (Reward-Desk-offline-v42.html navGroups and ROLES.apps, with
 * the agreed reading in the plan: Configuration lines without a page yet appear in their own stage). Every line and
 * Quick actions entry must be a page the viewer may open. No database: the reader's SQL is covered by the DB tests. */
import { describe, expect, it } from 'vitest';
import { rewardMenuFromFacts, rewardPageDestinations, type RewardPageFacts } from '../packs/rewards/access-policy-model';
import { rewardsPack } from '../packs/rewards';
import { rewardDue } from '../packs/rewards/due-model';
import { resolveShellNavigation } from '../lib/navigation/shell-resolver';
import { navigationPlacement, navigationRouteOwner } from '../lib/navigation-workspaces';
import en from '../messages/en.json';

const none: RewardPageFacts = {
  review: false, analytics: false, approvals: false, rules: false, promotions: false, historyUpload: false, manage: false, plans: false,
  pat: false, salary: false, bonus: false, access: false, bootstrap: false, rolePermissions: false, setup: false, limits: false, readiness: false,
  organisation: false, dataCentre: false, approvalMatrix: false, activity: false,
  seatGr: false, seatCtro: false, seatEc: false, seatPbp: false, seatPayroll: false, seatReviewer: false, hrAdmin: false,
};
/** Default Role permissions (access-policy-model rewardDefaultLevel) for each seat, as page facts. */
const seatPages = { review: true, analytics: true, approvals: true, rules: true };
/** Stages 2-5: Activity opens for Group Rewards, CTRO, EC, PBP and Payroll seats (packs/rewards/activity-access.ts). */
const activity = { activity: true };
const ROLES: Record<string, RewardPageFacts> = {
  companyCeo: { ...none, ...seatPages, seatReviewer: true },
  buCeo: { ...none, ...seatPages, seatReviewer: true },
  groupRewards: { ...none, ...seatPages, promotions: true, historyUpload: true, manage: true, plans: true, pat: true, salary: true, bonus: true,
    access: true, setup: true, limits: true, readiness: true, organisation: true, dataCentre: true, approvalMatrix: true, ...activity, seatGr: true },
  // CTRO edits salary structures, bonus matrices and PAT (board 60f1fdcd) and views plans and limits: pages it keeps,
  // menu lines v42 does not give it.
  ctro: { ...none, ...seatPages, plans: true, pat: true, salary: true, bonus: true, setup: true, limits: true, organisation: true, ...activity, seatCtro: true },
  ec: { ...none, ...seatPages, plans: true, setup: true, limits: true, organisation: true, ...activity, seatEc: true },
  pbp: { ...none, ...seatPages, dataCentre: true, ...activity, seatPbp: true },
  payroll: { ...none, ...seatPages, ...activity, seatPayroll: true },
};
const label = (labelKey: string) => (en.nav as Record<string, string>)[labelKey];
function menu(facts: RewardPageFacts) {
  const rows = resolveShellNavigation({ isAdmin: false, enabledModules: null, rewardDestinations: rewardMenuFromFacts(facts) });
  const reward = rows.destinations.filter(row => rewardsPack.navLinks!.includes(row as never));
  const section = (want: 'mine' | 'config') => reward.filter(row => {
    const placement = navigationPlacement(row.href);
    return placement && 'section' in placement && placement.section === want;
  }).map(row => label(row.labelKey));
  return { managing: section('mine'), configuration: section('config'), commands: rows.commandEntries.map(entry => label(entry.labelKey)) };
}

describe('Reward Desk v42 menu by role', () => {
  const managingAll = ['Home', 'Approvals', 'Off-Cycle', 'Analytics', 'Activity'];
  it.each([
    ['companyCeo', ['Home', 'Off-Cycle', 'Analytics'], []],
    ['buCeo', ['Home', 'Off-Cycle', 'Analytics'], []],
    ['groupRewards', managingAll, ['Cycle readiness', 'Organisation & route', 'Data Centre', 'Rules', 'Matrices', 'Budgets & limits',
      'Eligibility & dates', 'Exemptions', 'Approval Matrix', 'Access']],
    // CTRO, EC and the PBP team open Organisation & route or Data Centre for reading, but v42 gives them Rules only.
    ['ctro', managingAll, ['Rules']],
    ['ec', managingAll, ['Rules']],
    ['pbp', managingAll, ['Rules']],
    ['payroll', ['Home', 'Approvals', 'Activity'], []],
  ])('%s sees v42 lines in v42 order', (role, managing, configuration) => {
    const view = menu(ROLES[role]);
    expect(view.managing).toEqual(managing);
    expect(view.configuration).toEqual(configuration);
  });

  it('never offers a line or Quick actions entry for a page the viewer cannot open', () => {
    for (const facts of Object.values(ROLES)) {
      const can = new Set(rewardPageDestinations(facts));
      for (const href of rewardMenuFromFacts(facts)) expect(can.has(href), href).toBe(true);
    }
    // A seat whose Role permissions remove a page loses the line too.
    expect(rewardMenuFromFacts({ ...ROLES.companyCeo, analytics: false })).not.toContain('/rewards/analytics');
    expect(rewardMenuFromFacts({ ...ROLES.groupRewards, limits: false })).not.toContain('/admin/rewards/limit-controls');
    expect(rewardMenuFromFacts(null)).toEqual([]);
  });

  it('offers Budget in Quick actions (APPS) to Group Rewards, CTRO, EC and the PBP team only, and keeps the pages v42 has no line for reachable', () => {
    expect(menu(ROLES.groupRewards).commands.slice(0, 1)).toEqual(['Budget']);
    for (const role of ['ctro', 'ec', 'pbp']) expect(menu(ROLES[role]).commands).toContain('Budget');
    for (const role of ['companyCeo', 'buCeo', 'payroll']) expect(menu(ROLES[role]).commands).not.toContain('Budget');
    expect(menu(ROLES.groupRewards).commands).toEqual(expect.arrayContaining(['All reviews', 'Promotion nominations', 'Reward history upload', 'PAT Inputs', 'Review Set-up', 'Bonus budget']));
    expect(menu(ROLES.companyCeo).commands).not.toContain('Bonus budget');
    const budget = rewardsPack.commandEntries!.find(entry => entry.href === '/rewards/budget')!;
    expect(budget).toMatchObject({ section: 'apps' });
    expect(label(budget.subtitleKey)).toBe('Pools, bonus budget and multiplier by company');
    expect(rewardsPack.commandEntries!.filter(entry => entry.section === 'rules').every(entry => entry.queryOnly)).toBe(true);
  });

  it('places Activity under Managing rewards and keeps old pages lit under the line that absorbs them', () => {
    expect(navigationPlacement('/admin/rewards/change-log')).toMatchObject({ module: 'rewards', section: 'mine' });
    const lines = rewardsPack.navLinks!;
    expect(navigationRouteOwner('/rewards/reviews', '', lines)?.destination.href).toBe('/rewards');
    expect(navigationRouteOwner('/admin/rewards/review-setup/abc', '', lines)?.destination.href).toBe('/admin/rewards/cycle-readiness');
    expect(navigationRouteOwner('/admin/rewards/pat-inputs', '', lines)?.destination.href).toBe('/admin/rewards/organisation');
    expect(navigationRouteOwner('/admin/rewards/change-log', '', lines)?.destination.href).toBe('/rewards/activity');
    expect(navigationRouteOwner('/rewards/history-upload', '', lines)?.destination.href).toBe('/admin/rewards/data-centre');
    expect(navigationRouteOwner('/admin/rewards/setup-access', '', lines)?.destination.href).toBe('/admin/rewards/access');
    expect(en.nav.rewards).toBe('Reward Desk');
    expect(en.nav.sectionManagingRewards).toBe('Managing rewards');
  });

  it('names the first two reviewers Company CEO and BU CEO, keeping the stored codes', () => {
    expect(en.rewards.roles.bu).toBe('Company CEO');
    expect(en.rewards.roles.bg.startsWith('BU CEO')).toBe(true);
    expect(en.rewards.board.seat).toMatchObject({ bu: 'Company CEO', bg: 'BU CEO' });
    expect(en.rewards.submit).toBe('Submit to BU CEO');
  });
});

describe('Reward Desk v42 due chip and bell wording', () => {
  it('counts calendar days from the HR date owner day, red when overdue and amber today or tomorrow', () => {
    expect(rewardDue('2026-12-11', '2026-12-10')).toEqual({ due: '2026-12-11', days: 1, tone: 'soon' });
    expect(rewardDue('2026-12-10', '2026-12-10')?.tone).toBe('soon');
    expect(rewardDue('2026-12-17', '2026-12-10')).toEqual({ due: '2026-12-17', days: 7, tone: 'later' });
    expect(rewardDue('2026-12-08', '2026-12-10')).toEqual({ due: '2026-12-08', days: -2, tone: 'overdue' });
    expect(rewardDue('2027-01-11', '2026-12-10')?.days).toBe(32);
    expect(rewardDue(null, '2026-12-10')).toBeNull();
    expect(rewardDue('not-a-date', '2026-12-10')).toBeNull();
  });
  it('uses the v42 bell lines', () => {
    expect(en.notifications.task.rewardReviewWaiting).toBe('{company} is waiting on you');
    expect(en.notifications.rewardDue.chip).toBe('Due {day} · {relative}');
  });
});
