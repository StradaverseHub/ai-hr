import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { LEAVE_ADMIN_DESTINATIONS, LEAVE_SETTINGS_DESTINATIONS, LEAVE_SETTINGS_HREF, leavePack } from '../packs/leave';
import { SCREENS, canReach } from '../lib/permissions';
import { isNavRowActive } from '../components/nav-flyout';
import { LEAVE_CONFIG_MAP } from '../components/leave-config-map';
import { navigationPlacement } from '../lib/navigation-workspaces';
const root = path.resolve(__dirname, '..');
const sidebar = leavePack.navNodes!.find(node => node.group === 'admin')!;
// 50d9b809 — Shared Leave Groups joined the cards directly after Entitlements (it was a pop-up on that screen).
const expectedSettings = [
  '/admin/leave-config/types', '/admin/leave-config/shared-groups', '/admin/leave-config/balance-health', '/admin/leave-config/generate',
  '/admin/leave-config/earned-accrual', '/admin/leave-config/approval-chains',
  '/admin/leave-config/company-rules', '/admin/leave-config/special-setting',
  // f03e1456 — Leave Reasons, after Special Setting.
  '/admin/leave-config/reasons',
  // 73772a36 (revision 3) — Leave Management left the Settings cards; it is a Leave > HR row (expectedOperations).
  // 67ecc50f — Leave Data Import left the HR group and is the LAST card, so every existing card keeps its place.
  '/admin/leave-config/data-import',
];
const onBehalfRows = ['/leave/on-behalf/request', '/leave/on-behalf/approve'];
const expectedOperations = [
  '/admin/leave-config/adjustments',
  '/admin/leave-config/leave-credit', '/leave/employee-balances',
  // 73772a36 (revision 3) — Leave Management, directly after Employee Leave Inquiry.
  '/admin/leave-config/leave-management',
];
describe('Leave Settings retains every destination with exactly one menu owner', () => {
  it('moves exactly the eight approved destinations into Settings (plus 67ecc50f Leave Data Import last), retaining operations in order', () => {
    expect(LEAVE_SETTINGS_DESTINATIONS.map(row => row.href)).toEqual(expectedSettings);
    // 60c7dca0 — the two Leave › HR on-behalf rows sit between the operations and Settings. They are not Leave Config
    // destinations (HR operations under /leave), so they stay out of LEAVE_ADMIN_DESTINATIONS below.
    expect(sidebar.children.map(row => row.href)).toEqual([...expectedOperations, ...onBehalfRows, LEAVE_SETTINGS_HREF]);
    expect([...LEAVE_SETTINGS_DESTINATIONS.map(row => row.href), ...expectedOperations].sort())
      .toEqual(LEAVE_ADMIN_DESTINATIONS.children.map(row => row.href).sort());
    for (const row of LEAVE_SETTINGS_DESTINATIONS) {
      expect(LEAVE_ADMIN_DESTINATIONS.children).toContain(row);
      expect(LEAVE_CONFIG_MAP.find(group => group.navKey === row.labelKey)?.items[0].href).toBe(row.href);
    }
  });
  it('keeps the original route and permission owner for every card, and admin-only access to the hub', () => {
    const hub = SCREENS.find(screen => screen.routes.includes(LEAVE_SETTINGS_HREF))!;
    expect(hub.href).toBe(LEAVE_SETTINGS_HREF);
    expect(hub.screenKey).toBe('leaveConfig'); expect(hub.guard).toBe('requireAdmin');
    expect(canReach('hr_admin', hub)).toBe(true); expect(canReach('super_admin', hub)).toBe(true);
    for (const role of ['employee', 'manager', 'payroll_partner'] as const) expect(canReach(role, hub)).toBe(false);
    for (const row of LEAVE_SETTINGS_DESTINATIONS) {
      expect(fs.existsSync(path.join(root, `app${row.href}/page.tsx`))).toBe(true);
      const screen = SCREENS.find(screen => screen.routes.includes(row.href))!;
      // 73772a36 — Leave Management is its own Function Access row, guarded like Employee Leave Inquiry.
      expect(screen.screenKey).toBe(row.labelKey === 'leaveApprovalWorkflow' ? 'leaveApproval' : row.labelKey === 'leaveManagement' ? 'leaveManagement' : 'leaveConfig');
    }
  });
  it('highlights Settings on every moved screen/subscreen and keeps operations distinct', () => {
    const lit = (pathname: string) => sidebar.children.filter(row => isNavRowActive(pathname, '', row)).map(row => row.href);
    for (const row of LEAVE_SETTINGS_DESTINATIONS) {
      for (const href of [row.href, ...(row.ownedSubpaths ?? [])]) expect(lit(href)).toEqual([LEAVE_SETTINGS_HREF]);
    }
    for (const href of expectedOperations) expect(lit(href)).toEqual([href]);
  });
  it('has translated navigation, actions and return links in every supported language', () => {
    for (const locale of ['en','ms','ta','th','vi','zh']) {
      const messages = JSON.parse(fs.readFileSync(path.join(root, `messages/${locale}.json`), 'utf8'));
      expect(messages.nav.leaveSettings).toBeTruthy();
      expect(Object.keys(messages.leaveSettingsHub).sort()).toEqual(['back','open','subtitle','title']);
      for (const value of Object.values(messages.leaveSettingsHub)) expect(value).toBeTruthy();
    }
    const map = fs.readFileSync(path.join(root, 'components/leave-config-map.tsx'), 'utf8');
    expect(map).toContain('href={LEAVE_SETTINGS_HREF}');
    expect(map).toContain("settings('back')");
  });
  it('67ecc50f — Leave Data Import is the last Settings card: same address, same access, back link, Settings lit on its sub-screens', () => {
    const row = LEAVE_SETTINGS_DESTINATIONS.at(-1)!;
    expect(row.href).toBe('/admin/leave-config/data-import');
    expect(row.labelKey).toBe('leaveDataImport');
    // The import screen and both sub-screens light Settings and nothing else; the HR group has no import row.
    expect(row.ownedSubpaths).toEqual(['/admin/leave-config/history-import', '/admin/leave-config/bf-import']);
    expect(sidebar.children.map(child => child.labelKey)).not.toContain('leaveDataImport');
    const lit = (pathname: string) => sidebar.children.filter(child => isNavRowActive(pathname, '', child)).map(child => child.href);
    for (const href of ['/admin/leave-config/data-import', '/admin/leave-config/history-import', '/admin/leave-config/bf-import',
      '/admin/leave-config/data-import?type=bf']) {
      const [pathname] = href.split('?');
      expect(lit(pathname), href).toEqual([LEAVE_SETTINGS_HREF]);
      // Placed under Leave › Configuration with the Settings row, not under the HR group.
      expect(navigationPlacement(href), href).toEqual({ area: 'ops', module: 'leave', section: 'config' });
    }
    // Same access: the existing leaveConfig screen and requireAdmin guard; HR admins reach the card, others do not.
    const screen = SCREENS.find(s => s.routes.includes(row.href))!;
    expect(screen.screenKey).toBe('leaveConfig'); expect(screen.guard).toBe('requireAdmin');
    expect(canReach('hr_admin', screen)).toBe(true);
    for (const role of ['employee', 'manager', 'payroll_partner'] as const) expect(canReach(role, screen)).toBe(false);
    // The import page renders the map for its group, which draws "Back to Leave Settings" for a Settings destination.
    const page = fs.readFileSync(path.join(root, 'app/admin/leave-config/data-import/page.tsx'), 'utf8');
    expect(page).toContain('<LeaveConfigMap current="leaveDataImport" />');
    expect(LEAVE_SETTINGS_DESTINATIONS.some(destination => destination.labelKey === LEAVE_CONFIG_MAP.find(g => g.id === 'leaveDataImport')!.navKey)).toBe(true);
    // The card title/description come from the screen's existing header keys, in every locale.
    for (const locale of ['en','ms','ta','th','vi','zh']) {
      const messages = JSON.parse(fs.readFileSync(path.join(root, `messages/${locale}.json`), 'utf8'));
      expect(messages.nav.leaveDataImport, locale).toBeTruthy();
      expect(messages.admin.leaveDataImport.pageDescription, locale).toBeTruthy();
    }
  });
  it('73772a36 revision 3 — Leave Management is a Leave > HR entry after Employee Leave Inquiry: same address, same access, no back link', () => {
    const href = '/admin/leave-config/leave-management';
    // Not a Settings card any more, and the Settings row does not own (or light on) its address.
    expect(LEAVE_SETTINGS_DESTINATIONS.map(row => row.labelKey)).not.toContain('leaveManagement');
    const settingsRow = sidebar.children.find(row => row.href === LEAVE_SETTINGS_HREF)!;
    expect(settingsRow.ownedSubpaths).not.toContain(href);
    // Its own rail row, DIRECTLY after Employee Leave Inquiry and before the Settings row.
    const keys = sidebar.children.map(row => row.labelKey);
    expect(keys.indexOf('leaveManagement')).toBe(keys.indexOf('employeeLeaveInquiry') + 1);
    expect(keys.at(-1)).toBe('leaveSettings');
    // On the screen (and with its query string), the HR row lights and nothing else; it is placed under Leave › HR.
    const lit = (pathname: string) => sidebar.children.filter(row => isNavRowActive(pathname, '', row)).map(row => row.labelKey);
    expect(lit(href)).toEqual(['leaveManagement']);
    for (const address of [href, `${href}?emp=00000000-0000-0000-0000-000000000001&tab=taken`]) {
      expect(navigationPlacement(address), address).toEqual({ area: 'ops', module: 'leave', section: 'hr' });
    }
    // Same access: its own Function Access row, scopedAdmin; HR admins reach it, others are refused.
    const screen = SCREENS.find(s => s.routes.includes(href))!;
    expect(screen.screenKey).toBe('leaveManagement'); expect(screen.guard).toBe('scopedAdmin'); expect(screen.href).toBe(href);
    expect(canReach('hr_admin', screen)).toBe(true);
    for (const role of ['employee', 'manager'] as const) expect(canReach(role, screen)).toBe(false);
    // Same page at the same address; its map group is not a Settings destination, so no Back to Leave Settings link.
    const page = fs.readFileSync(path.join(root, 'app/admin/leave-config/leave-management/page.tsx'), 'utf8');
    expect(page).toContain('<LeaveConfigMap current="leaveManagement" />');
    const group = LEAVE_CONFIG_MAP.find(g => g.id === 'leaveManagement')!;
    expect(group.items).toEqual([{ id: 'leaveManagement', href }]);
    expect(LEAVE_SETTINGS_DESTINATIONS.some(destination => destination.labelKey === group.navKey)).toBe(false);
    for (const locale of ['en','ms','ta','th','vi','zh']) {
      const messages = JSON.parse(fs.readFileSync(path.join(root, `messages/${locale}.json`), 'utf8'));
      expect(messages.nav.leaveManagement, locale).toBeTruthy();
    }
  });
});
