import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { LEAVE_ADMIN_DESTINATIONS, LEAVE_SETTINGS_CARD_MODULE, LEAVE_SETTINGS_DESTINATIONS, LEAVE_SETTINGS_HREF, leavePack } from '../packs/leave';
import { SCREENS, canReach } from '../lib/permissions';
import { isNavRowActive } from '../components/nav-flyout';
import { LEAVE_CONFIG_MAP } from '../components/leave-config-map';
import { navigationPlacement } from '../lib/navigation-workspaces';
const root = path.resolve(__dirname, '..');
const sidebar = leavePack.navNodes!.find(node => node.group === 'admin')!;
// 50d9b809 — Shared Leave Groups joined the cards directly after Entitlements (it was a pop-up on that screen).
const expectedSettings = [
  '/admin/leave-config/types', '/admin/leave-config/shared-groups', '/admin/leave-config/balance-health', '/admin/leave-config/generate',
  // ea0042b0 — Run Earned Accrual stood after Generate Entitlement and is gone (its address only redirects).
  '/admin/leave-config/approval-chains',
  // a708233b — Company Rules and Special Setting stood here and are gone (their addresses only redirect).
  // f03e1456 — Leave Reasons, after Approval Workflow.
  '/admin/leave-config/reasons',
  // 75bdb706 — Replacement Credit Configuration, after Leave Reasons and before the import cards (it was the Rules tab
  // of Leave > HR > Replacement Credit; same address).
  '/admin/leave-config/leave-credit/rules',
  // 73772a36 (revision 3) — Leave Management left the Settings cards; it is a Leave > HR row (expectedOperations).
  // 67ecc50f — Leave Data Import left the HR group and is the LAST card, so every existing card keeps its place.
  // 91a2a986 — renamed Import Leave History; 623cd002 — Import Carry Forward follows it as the last card.
  '/admin/leave-config/data-import',
  '/admin/leave-config/bf-import',
];
// 40efe4ea — Application Status, directly after Leave Management: a rail row under /leave like the two on-behalf rows.
const applicationStatusRow = '/leave/application-status';
const onBehalfRows = ['/leave/on-behalf/request', '/leave/on-behalf/approve'];
const expectedOperations = [
  '/admin/leave-config/adjustments',
  '/admin/leave-config/leave-credit',
  // 73772a36 (revision 3) — Leave Management. 0c66303a — Employee Leave Inquiry, which stood before it, is gone.
  '/admin/leave-config/leave-management',
];
describe('Leave Settings retains every destination with exactly one menu owner', () => {
  it('moves exactly the approved destinations into Settings (the two import cards last), retaining operations in order', () => {
    expect(LEAVE_SETTINGS_DESTINATIONS.map(row => row.href)).toEqual(expectedSettings);
    // 60c7dca0 — the two Leave › HR on-behalf rows sit between the operations and Settings. They are not Leave Config
    // destinations (HR operations under /leave), so they stay out of LEAVE_ADMIN_DESTINATIONS below.
    expect(sidebar.children.map(row => row.href)).toEqual([...expectedOperations, applicationStatusRow, ...onBehalfRows, LEAVE_SETTINGS_HREF]);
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
  it('40efe4ea — Application Status is a Leave > HR entry directly after Leave Management, apart from the employee\'s own Approval Status', () => {
    const keys = sidebar.children.map(row => row.labelKey);
    expect(keys.indexOf('leaveApplicationStatus')).toBe(keys.indexOf('leaveManagement') + 1);
    // A rail row, never a Settings card or a Leave Configuration map entry.
    expect(LEAVE_ADMIN_DESTINATIONS.children.map(row => row.href)).not.toContain(applicationStatusRow);
    const lit = (pathname: string) => sidebar.children.filter(row => isNavRowActive(pathname, '', row)).map(row => row.href);
    expect(lit(applicationStatusRow)).toEqual([applicationStatusRow]);
    expect(lit('/leave/approval-status')).toEqual([]);
    for (const address of [applicationStatusRow, `${applicationStatusRow}?status=approved&request=00000000-0000-0000-0000-000000000001`])
      expect(navigationPlacement(address), address).toEqual({ area: 'ops', module: 'leave', section: 'hr' });
    expect(navigationPlacement('/leave/approval-status')).toEqual({ area: 'ops', module: 'leave', section: 'mine' });
    const screen = SCREENS.find(s => s.routes.includes(applicationStatusRow))!;
    expect(screen).toMatchObject({ screenKey: 'leaveApplicationStatus', guard: 'scopedAdmin', href: applicationStatusRow });
    expect(canReach('hr_admin', screen)).toBe(true); expect(canReach('super_admin', screen)).toBe(true);
    for (const role of ['employee', 'manager', 'payroll_partner'] as const) expect(canReach(role, screen), role).toBe(false);
    for (const locale of ['en','ms','ta','th','vi','zh']) {
      const { nav, admin } = JSON.parse(fs.readFileSync(path.join(root, `messages/${locale}.json`), 'utf8'));
      expect(nav.leaveApplicationStatus, locale).toBeTruthy(); expect(nav.leaveApplicationStatus, locale).not.toBe(nav.leaveApprovalStatus);
      expect(admin.users.screen.leaveApplicationStatus, locale).toBeTruthy();
    }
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
  it('75bdb706 — Replacement Credit Configuration is a Settings card: same address and access, back link, Settings lit, nothing about it left under HR', () => {
    const CONFIG = '/admin/leave-config/leave-credit/rules', CREDITS = '/admin/leave-config/leave-credit';
    const row = LEAVE_SETTINGS_DESTINATIONS.find(r => r.href === CONFIG)!;
    expect(row.labelKey).toBe('replacementCreditConfig');
    // The two screens share an address prefix, so the HR row must not light for the configuration, nor Settings for credits.
    const lit = (pathname: string) => sidebar.children.filter(child => isNavRowActive(pathname, '', child)).map(child => child.href);
    expect(lit(CONFIG)).toEqual([LEAVE_SETTINGS_HREF]);
    expect(lit(CREDITS)).toEqual([CREDITS]);
    expect(navigationPlacement(CONFIG)).toEqual({ area: 'ops', module: 'leave', section: 'config' });
    const screen = SCREENS.find(s => s.routes.includes(CONFIG))!;
    expect(screen.screenKey).toBe('leaveConfig'); expect(screen.guard).toBe('requireAdmin');
    expect(canReach('hr_admin', screen)).toBe(true);
    for (const role of ['employee', 'manager', 'payroll_partner'] as const) expect(canReach(role, screen)).toBe(false);
    // One card of the hub belongs to a sellable add-on; every key named there is a real card.
    expect(LEAVE_SETTINGS_CARD_MODULE).toEqual({ replacementCreditConfig: 'toil' });
    const page = fs.readFileSync(path.join(root, 'app/admin/leave-config/leave-credit/rules/page.tsx'), 'utf8');
    expect(page).toContain('<LeaveConfigMap current="leaveCreditRules" />');
    expect(page).toContain('await requireAdmin()'); expect(page).toContain("await requireModule('toil')");
    const credits = fs.readFileSync(path.join(root, 'app/admin/leave-config/leave-credit/page.tsx'), 'utf8');
    expect(credits).not.toContain('ReplacementCreditConfiguration'); expect(credits).not.toContain('saveReplacementCreditSettingsAction');
    for (const locale of ['en','ms','ta','th','vi','zh']) {
      const messages = JSON.parse(fs.readFileSync(path.join(root, `messages/${locale}.json`), 'utf8'));
      expect(messages.nav.replacementCreditConfig, locale).toBeTruthy();
      expect(messages.admin.leaveConfigReplacementCredit.pageDescription, locale).toBeTruthy();
    }
  });
  // 67ecc50f — the import card became the last Settings card. 91a2a986 + 623cd002 — UPDATED, NOT LOOSENED: it is
  // now two cards, Import Leave History then Import Carry Forward, each with the same address, access and back link.
  it('91a2a986 / 623cd002 — Import Leave History then Import Carry Forward end the Settings cards: same addresses, same access, back link, Settings lit', () => {
    const [history, carry] = LEAVE_SETTINGS_DESTINATIONS.slice(-2);
    expect(history.href).toBe('/admin/leave-config/data-import');
    expect(history.labelKey).toBe('leaveDataImport');
    expect(carry.href).toBe('/admin/leave-config/bf-import');
    expect(carry.labelKey).toBe('leaveBfImport');
    // Import Leave History keeps the retired history-import address; carry forward is its own card, not a sub-screen.
    expect(history.ownedSubpaths).toEqual(['/admin/leave-config/history-import']);
    expect(carry.ownedSubpaths ?? []).toEqual([]);
    for (const key of ['leaveDataImport', 'leaveBfImport']) expect(sidebar.children.map(child => child.labelKey)).not.toContain(key);
    const lit = (pathname: string) => sidebar.children.filter(child => isNavRowActive(pathname, '', child)).map(child => child.href);
    for (const href of ['/admin/leave-config/data-import', '/admin/leave-config/history-import', '/admin/leave-config/bf-import',
      '/admin/leave-config/data-import?type=bf']) {
      const [pathname] = href.split('?');
      expect(lit(pathname), href).toEqual([LEAVE_SETTINGS_HREF]);
      // Placed under Leave › Configuration with the Settings row, not under the HR group.
      expect(navigationPlacement(href), href).toEqual({ area: 'ops', module: 'leave', section: 'config' });
    }
    // Same access: the existing leaveConfig screen and requireAdmin guard; HR admins reach the cards, others do not.
    for (const row of [history, carry]) {
      const screen = SCREENS.find(s => s.routes.includes(row.href))!;
      expect(screen.screenKey, row.href).toBe('leaveConfig'); expect(screen.guard, row.href).toBe('requireAdmin');
      expect(canReach('hr_admin', screen)).toBe(true);
      for (const role of ['employee', 'manager', 'payroll_partner'] as const) expect(canReach(role, screen)).toBe(false);
    }
    // Each page renders the map for its own group, which draws "Back to Leave Settings" for a Settings destination.
    for (const [file, id] of [['data-import', 'leaveDataImport'], ['bf-import', 'leaveBfImport']] as const) {
      const page = fs.readFileSync(path.join(root, `app/admin/leave-config/${file}/page.tsx`), 'utf8');
      expect(page).toContain(`<LeaveConfigMap current="${id}" />`);
      expect(page).toContain(`leaveConfigPageHeader('${id}')`);
      expect(page).toContain('await requireAdmin()');
      expect(LEAVE_SETTINGS_DESTINATIONS.some(destination => destination.labelKey === LEAVE_CONFIG_MAP.find(g => g.id === id)!.navKey)).toBe(true);
    }
    // The card title is the page heading (one `nav` string); the descriptions are the existing history and
    // carry-forward sentences, in every locale.
    const map = fs.readFileSync(path.join(root, 'components/leave-config-map.tsx'), 'utf8');
    expect(map).toContain("leaveDataImport: ['admin.leaveConfigHistoryImport', 'pageDescription']");
    expect(map).toContain("leaveBfImport: ['admin.leaveConfigBfImport', 'pageDescription']");
    for (const locale of ['en','ms','ta','th','vi','zh']) {
      const messages = JSON.parse(fs.readFileSync(path.join(root, `messages/${locale}.json`), 'utf8'));
      expect(messages.nav.leaveDataImport, locale).toBeTruthy();
      expect(messages.nav.leaveBfImport, locale).toBeTruthy();
      expect(messages.nav.leaveDataImport, locale).not.toBe(messages.nav.leaveBfImport);
      expect(messages.admin.leaveConfigHistoryImport.pageDescription, locale).toBeTruthy();
      expect(messages.admin.leaveConfigBfImport.pageDescription, locale).toBeTruthy();
    }
    const en = JSON.parse(fs.readFileSync(path.join(root, 'messages/en.json'), 'utf8'));
    expect(en.nav.leaveDataImport).toBe('Import Leave History');
    expect(en.nav.leaveBfImport).toBe('Import Carry Forward');
  });
  it('73772a36 revision 3 — Leave Management is a Leave > HR entry: same address, same access, no back link', () => {
    const href = '/admin/leave-config/leave-management';
    // Not a Settings card any more, and the Settings row does not own (or light on) its address.
    expect(LEAVE_SETTINGS_DESTINATIONS.map(row => row.labelKey)).not.toContain('leaveManagement');
    const settingsRow = sidebar.children.find(row => row.href === LEAVE_SETTINGS_HREF)!;
    expect(settingsRow.ownedSubpaths).not.toContain(href);
    // Its own rail row, DIRECTLY after Leave Credit and before the Settings row.
    const keys = sidebar.children.map(row => row.labelKey);
    expect(keys.indexOf('leaveManagement')).toBe(keys.indexOf('leaveCredit') + 1);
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
