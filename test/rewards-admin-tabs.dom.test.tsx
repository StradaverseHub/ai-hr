import { describe, expect, it } from 'vitest';
import { navigationRouteOwner } from '../lib/navigation-workspaces';
import { rewardsPack } from '../packs/rewards';

describe('Rewards sidebar navigation', () => {
  const destinations = rewardsPack.navLinks ?? [];

  it('shows the Reward Desk v42 lines; All reviews and Promotion nominations are views of Approvals, not Quick actions entries', () => {
    expect(destinations.map(row => row.href)).toEqual(['/rewards', '/rewards/approvals', '/rewards/offcycle', '/rewards/analytics', '/rewards/activity',
      '/admin/rewards/cycle-readiness', '/admin/rewards/organisation', '/admin/rewards/data-centre', '/rewards/rules', '/admin/rewards/matrices',
      '/admin/rewards/budgets-limits', '/admin/rewards/eligibility', '/admin/rewards/exemptions', '/admin/rewards/approval-matrix', '/admin/rewards/access']);
    expect(rewardsPack.commandEntries?.map(entry => entry.href)).toEqual(expect.arrayContaining(['/rewards/budget', '/rewards/history-upload']));
    for (const href of ['/rewards/reviews', '/rewards/promotions', '/admin/rewards/pat-inputs', '/admin/rewards/review-setup'])
      expect(rewardsPack.commandEntries?.some(entry => entry.href === href), href).toBe(false);
    expect(navigationRouteOwner('/rewards/reviews', '', destinations)?.destination.href).toBe('/rewards/approvals');
    expect(destinations.some(row => row.href === '/admin/rewards')).toBe(false);
  });

  it('assigns approved plans to Review Plans in the sidebar', () => {
    const route = navigationRouteOwner('/admin/rewards/plans', 'version=approved', destinations);
    expect(route?.destination.href).toBe('/admin/rewards/organisation');
    expect(navigationRouteOwner('/admin/rewards/fictional-review', '', destinations)?.destination.href).toBe('/rewards');
    expect(navigationRouteOwner('/admin/rewards/setup-access', '', destinations)?.destination.href).toBe('/admin/rewards/access');
    expect(navigationRouteOwner('/rewards/fictional-review/setup', '', destinations)?.destination.href).toBe('/rewards');
  });
});
