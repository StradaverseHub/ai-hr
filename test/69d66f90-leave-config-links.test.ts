/**
 * Board 69d66f90 Stage 1 — the addresses and the guard, without a database. 10581fd1: Leave Policy and Entitlement Table are views of the
 * leave type's one page, as Application Rules is; their older addresses still open them.
 *
 *   · Every section and place of a leave type is drawn by one tab. 4a310717: tables and carry forward are on Entitlement
 *     Table; 565e61c4: the application rules are on Application Rules, and Review & Activate is gone.
 *   · An old or saved `?openStep=` address opens the tab that draws that section now, with the same leave type; a bad id,
 *     an unknown step, or a step this tab draws is not redirected.
 *   · Permissions are unchanged: the same routes under the one leaveConfig screen, each page behind requireAdmin before any
 *     read (and before the address is sent on), the one save action behind requireAdmin, and a step only picks what is drawn.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { SCREENS } from '../lib/permissions';
import {
  entitlementSelectionHref,
  LEAVE_TABLES_HREF,
  LEAVE_POLICY_HREF,
  LEAVE_POLICY_PLACES,
  LEAVE_TYPE_HREF,
  LEAVE_WORKSPACE_STEPS,
  LEAVE_APPLICATION_PLACES,
  LEAVE_APPLICATION_RULES_HREF,
  leavePayrollMovedHref,
  leaveReviewMovedHref,
  leaveTypeScreenHref,
  leaveTypeSectionHref,
  leaveTypeSetupMovedHref,
  leaveTypeStepMovedHref,
  leaveTypeViewFrom,
  leaveWorkspaceMovedHref,
  leaveWorkspaceSectionId,
  leaveWorkspaceSectionsFor,
  leaveWorkspaceViewOf,
} from '../lib/leave-configuration-tabs';

const ID = '7c1d2e3f-4a5b-4c6d-8e7f-69d66f90aa01';
const read = (p: string) => readFileSync(p, 'utf8');

describe('69d66f90 · sections and places', () => {
  it('Leave Policy names its section and six places (d5444f97: Unpaid Leave and the pay items for a resignation; 80f9d462: the scheduler); Application Rules its section and one; Leave Type its two sections (ea12f4c1: Who is eligible is gone)', () => {
    expect(leaveWorkspaceSectionsFor('type')).toEqual(['identity', 'approvers']);
    expect(leaveWorkspaceSectionsFor('policy')).toEqual(['entitlement', 'cycle', 'earning', 'scheduler', 'balance', 'unpaid', 'resignation']);
    expect(leaveWorkspaceSectionsFor('application')).toEqual(['application', 'applicationLimits']);
    for (const gone of ['tables', 'carry', 'review', 'eligibility', 'payroll', 'general', '', null, undefined]) expect(leaveWorkspaceViewOf(gone), String(gone)).toBeNull();
    for (const place of LEAVE_POLICY_PLACES) expect(leaveWorkspaceViewOf(place), place).toBe('policy');
    for (const place of LEAVE_APPLICATION_PLACES) expect(leaveWorkspaceViewOf(place), place).toBe('application');
    for (const view of ['type', 'policy', 'application'] as const)
      for (const step of LEAVE_WORKSPACE_STEPS[view]) expect(leaveWorkspaceViewOf(step), step).toBe(view);
    expect(leaveWorkspaceSectionId('applicationLimits', ID)).toBe(`section-applicationLimits-${ID}`);
  });

  it('a link to a place opens the tab that draws it', () => {
    expect(leaveTypeSectionHref(ID, 'earning')).toBe(`${POLICY}&openStep=earning`);
    expect(leaveTypeSectionHref(ID, 'applicationLimits')).toBe(`${LEAVE_TYPE_HREF}?view=application&leaveType=${ID}&openStep=applicationLimits`);
    expect(leaveTypeSectionHref(ID, 'resignation'), 'the leaver list on a draft payroll links here').toBe(`${POLICY}&openStep=resignation`);
    expect(leaveTypeSectionHref(ID, 'approvers')).toBe(`${LEAVE_TYPE_HREF}?leaveType=${ID}&openStep=approvers`);
  });

  it('565e61c4 · `?view=` picks a view of the leave types page (10581fd1: each step but the first), and any other value is Basic Information', () => {
    expect(LEAVE_APPLICATION_RULES_HREF).toBe('/admin/leave-config/types?view=application');
    expect(leaveTypeScreenHref(ID, 'application')).toBe(APPLICATION);
    expect(leaveTypeScreenHref(ID, 'policy')).toBe(POLICY);
    expect(leaveTypeScreenHref(ID, 'tables')).toBe(TABLES);
    expect(leaveTypeScreenHref(ID, 'type')).toBe(BASIC);
    for (const view of ['policy', 'application', 'tables'] as const) expect(leaveTypeViewFrom(view)).toBe(view);
    for (const other of ['payroll', 'review', 'type', 'POLICY', 'APPLICATION', '', undefined, null]) expect(leaveTypeViewFrom(other), String(other)).toBe('type');
  });

  it('a table and a benefit scheme open on the Entitlement Table step', () => {
    expect(entitlementSelectionHref(ID, 'fic-table')).toBe(`${TABLES}&table=fic-table#select-fic-table`);
  });
});

const BASIC = `${LEAVE_TYPE_HREF}?leaveType=${ID}`;
const APPLICATION = `${LEAVE_TYPE_HREF}?view=application&leaveType=${ID}`;
const POLICY = `${LEAVE_TYPE_HREF}?view=policy&leaveType=${ID}`;
const TABLES = `${LEAVE_TYPE_HREF}?view=tables&leaveType=${ID}`;
const UNPAID = `${POLICY}&openStep=unpaid`;

describe('69d66f90 · old step addresses open the tab that draws the step now', () => {
  it.each([
    ['type', 'application', `${APPLICATION}&openStep=application`],
    ['policy', 'application', `${APPLICATION}&openStep=application`],
    ['policy', 'applicationLimits', `${APPLICATION}&openStep=applicationLimits`],
    ['type', 'entitlement', `${POLICY}&openStep=entitlement`],
    ['policy', 'review', BASIC],
    ['application', 'review', BASIC],
    // d5444f97 — a saved address of the removed Payroll Impact step opens Unpaid Leave on Leave Policy.
    ['type', 'payroll', UNPAID],
    ['policy', 'payroll', UNPAID],
    ['application', 'payroll', UNPAID],
    ['type', 'tables', TABLES],
    ['policy', 'tables', TABLES],
    ['application', 'tables', TABLES],
    ['application', 'earning', `${POLICY}&openStep=earning`],
    ['type', 'applicationLimits', `${APPLICATION}&openStep=applicationLimits`],
    ['type', 'cycle', `${POLICY}&openStep=cycle`],
    // ea12f4c1 — a saved address of the removed "Who is eligible" section opens Basic Information.
    ['policy', 'eligibility', BASIC],
    ['application', 'eligibility', BASIC],
    ['policy', 'approvers', `${LEAVE_TYPE_HREF}?leaveType=${ID}&openStep=approvers`],
    ['policy', 'identity', `${LEAVE_TYPE_HREF}?leaveType=${ID}&openStep=identity`],
  ] as const)('%s tab, ?openStep=%s', (view, step, href) => {
    expect(leaveWorkspaceMovedHref(view, ID, step)).toBe(href);
  });

  it('nothing moves for a step this tab draws, an unknown step or a bad id', () => {
    expect(leaveWorkspaceMovedHref('type', ID, 'identity')).toBeNull();
    expect(leaveWorkspaceMovedHref('policy', ID, 'earning')).toBeNull();
    expect(leaveWorkspaceMovedHref('application', ID, 'application')).toBeNull();
    expect(leaveWorkspaceMovedHref('application', ID, 'applicationLimits')).toBeNull();
    // Already where the removed page's addresses open: nothing to move, and no redirect to itself.
    expect(leaveWorkspaceMovedHref('type', ID, 'review')).toBeNull();
    expect(leaveWorkspaceMovedHref('type', ID, 'eligibility')).toBeNull();
    // Carry forward's place on the Entitlement Table step has its own owner, which the page asks first (table-carry-card.tsx).
    expect(leaveWorkspaceMovedHref('policy', ID, 'carry')).toBeNull();
    expect(leaveWorkspaceMovedHref('policy', ID, 'unpaid'), 'where the removed step opens').toBeNull();
    expect(leaveWorkspaceMovedHref('policy', ID, 'resignation')).toBeNull();
    expect(leaveWorkspaceMovedHref('type', ID, 'general')).toBeNull();
    expect(leaveWorkspaceMovedHref('type', ID, null)).toBeNull();
    expect(leaveWorkspaceMovedHref('type', null, 'application')).toBeNull();
    expect(leaveWorkspaceMovedHref('type', '../../x', 'application')).toBeNull();
    expect(leaveWorkspaceMovedHref('type', 'javascript:alert(1)', 'application')).toBeNull();
  });
});

describe('10581fd1 · an older address of Leave Policy or Entitlement Table opens that step, with what it asked for', () => {
  it('the leave type, the section, the table, a message', () => {
    expect(leaveTypeStepMovedHref(LEAVE_POLICY_HREF, { leaveType: ID, openStep: 'earning', error: 'A & B' })).toBe(`${POLICY}&openStep=earning&error=A+%26+B`);
    expect(leaveTypeStepMovedHref(LEAVE_TABLES_HREF, { leaveType: ID, editTemplate: 'fic-table' })).toBe(`${TABLES}&editTemplate=fic-table`);
  });
  it('without a leave type, or with a value that is no id, the page of every leave type stays', () => {
    for (const leaveType of [undefined, '', '../../x', 'javascript:alert(1)']) {
      expect(leaveTypeStepMovedHref(LEAVE_POLICY_HREF, { leaveType }), String(leaveType)).toBeNull();
      expect(leaveTypeStepMovedHref(LEAVE_TABLES_HREF, { leaveType }), String(leaveType)).toBeNull();
    }
  });
  it('and the address it gives is this application\'s own page, never moved again', () => {
    const to = new URL(leaveTypeStepMovedHref(LEAVE_TABLES_HREF, { leaveType: ID, view: 'policy' })!, 'http://app.test');
    expect(to.origin + to.pathname).toBe(`http://app.test${LEAVE_TYPE_HREF}`);
    expect(to.searchParams.getAll('view'), 'the step it was the address of').toEqual(['tables']);
  });
});

describe('d5444f97 · a saved address of the removed Payroll Impact step opens Unpaid Leave on Leave Policy', () => {
  it('its own address, with a message kept, once and only for a leave type', () => {
    expect(leavePayrollMovedHref({ view: 'payroll', leaveType: ID })).toBe(UNPAID);
    expect(leavePayrollMovedHref({ view: 'payroll', leaveType: ID, error: 'A & B' })).toBe(`${UNPAID}&error=A+%26+B`);
    for (const [view, leaveType] of [['payroll', null], ['payroll', '../../x'], ['application', ID], ['review', ID], ['', ID], [undefined, ID]] as const) {
      expect(leavePayrollMovedHref({ view, leaveType }), `${view} ${leaveType}`).toBeNull();
    }
    expect(leavePayrollMovedHref({ view: new URL(UNPAID, 'http://app.test').searchParams.get('view') ?? undefined, leaveType: ID }), 'it is not moved again').toBeNull();
  });
});

/** What the page of a leave type reads, in its own words (10581fd1: the leave type, then the step the address names). */
const READS = ['await leaveTypeOfAddress(asked)', 'await leaveTypeTablesDraw(s, type, sp)', 'await leaveTypeSettingsDraw(s, type)'];

describe('565e61c4 · a saved address of the removed Review & Activate page opens Basic Information', () => {
  it('its own address, with a message kept', () => {
    expect(leaveReviewMovedHref({ view: 'review', leaveType: ID })).toBe(BASIC);
    expect(leaveReviewMovedHref({ view: 'review', leaveType: ID, error: 'A & B' })).toBe(`${BASIC}&error=A+%26+B`);
  });

  it('the last step of the old set-up', () => {
    expect(leaveTypeSetupMovedHref({ setup: ID, step: 'review' })).toBe(BASIC);
    expect(leaveTypeSetupMovedHref({ setup: ID, step: 'review', error: 'Refused' })).toBe(`${BASIC}&error=Refused`);
  });

  it('nothing else is moved: another view, no leave type, or a value that is no id', () => {
    for (const view of [undefined, 'application', 'payroll', 'REVIEW']) expect(leaveReviewMovedHref({ view, leaveType: ID }), String(view)).toBeNull();
    for (const leaveType of [undefined, null, '', '../../x', 'javascript:alert(1)']) expect(leaveReviewMovedHref({ view: 'review', leaveType }), String(leaveType)).toBeNull();
  });

  it('is asked after the guard and before any read, and the address it gives is never moved again', () => {
    const page = read('app/admin/leave-config/types/page.tsx');
    const moved = page.indexOf('leaveReviewMovedHref({');
    expect(moved).toBeGreaterThan(page.indexOf('const s = await requireAdmin();'));
    for (const read of READS) expect(moved, read).toBeLessThan(page.indexOf(read));
    const to = new URL(leaveReviewMovedHref({ view: 'review', leaveType: ID, error: 'x' })!, 'http://app.test').searchParams;
    expect(leaveReviewMovedHref({ view: to.get('view') ?? undefined, leaveType: to.get('leaveType') })).toBeNull();
    expect(leaveWorkspaceMovedHref('type', to.get('leaveType'), to.get('openStep'))).toBeNull();
  });
});

describe('565e61c4 · no screen, message or guide names the removed page', () => {
  /** What it was called. Tamil's words are also a heading of Attendance Allowance, which stays. */
  const NAMES = {
    en: 'Review & Activate', ms: 'Semak & Aktifkan', zh: '审核与启用', ta: 'மதிப்பாய்வு செய்து செயல்படுத்து', th: 'ตรวจทานและเปิดใช้', vi: 'Xem lại & Kích hoạt',
  } as const;
  const strings = (value: unknown, path = ''): [string, string][] =>
    typeof value === 'string' ? [[path, value]] : value && typeof value === 'object' ? Object.entries(value).flatMap(([k, v]) => strings(v, path ? `${path}.${k}` : k)) : [];

  it.each(Object.entries(NAMES))('%s messages', (locale, name) => {
    const all = strings(JSON.parse(read(`messages/${locale}.json`)));
    expect(all.length, 'non-vacuous').toBeGreaterThan(1000);
    expect(all.filter(([path, text]) => text.includes(name) && path !== 'allowanceV3.reviewActivate').map(([path]) => path)).toEqual([]);
  });

  it('the guides, in every language they are kept in', () => {
    const root = new URL('../content/guides/', import.meta.url);
    const files = readdirSync(root, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.md'));
    expect(files).toContain('admin-leave-attendance.md');
    expect(files.filter((f) => Object.values(NAMES).some((name) => readFileSync(new URL(f, root), 'utf8').includes(name)))).toEqual([]);
  });

  it('and nothing in the leave type screens links to it', () => {
    const root = new URL('../app/admin/leave-config/', import.meta.url);
    const files = readdirSync(root, { recursive: true, encoding: 'utf8' }).filter((f) => /\.tsx?$/.test(f));
    expect(files.length).toBeGreaterThan(20);
    expect(files.filter((f) => /view=review|leaveTypeScreenHref\([^)]*'review'|reviewActivate/.test(readFileSync(new URL(f, root), 'utf8')))).toEqual([]);
  });
});

describe('69d66f90 · permissions unchanged', () => {
  it('the same routes sit under the one leaveConfig screen', () => {
    const owners = SCREENS.filter((s) => [LEAVE_TYPE_HREF, LEAVE_POLICY_HREF, LEAVE_TABLES_HREF].some((r) => s.routes.includes(r)));
    expect(owners.map((s) => s.screenKey)).toEqual(['leaveConfig']);
    expect(owners[0].routes).toEqual(expect.arrayContaining([LEAVE_TYPE_HREF, LEAVE_POLICY_HREF, LEAVE_TABLES_HREF]));
  });

  it('the workspace page checks requireAdmin before the redirect and before any read', () => {
    const page = read('app/admin/leave-config/types/page.tsx');
    const guard = page.indexOf('const s = await requireAdmin();');
    expect(guard).toBeGreaterThan(-1);
    expect(guard).toBeLessThan(page.indexOf('leaveWorkspaceMovedHref(view, placeType, sp.openStep)'));
    for (const read of READS) expect(guard, read).toBeLessThan(page.indexOf(read));
    // 10581fd1 — an older address of a step is sent on only after the same check, and before anything is read.
    for (const [file, first] of [['policy', 'return LeaveTypesPage('], ['entitlement-tables', 'loadEntitlementTablesData(s']] as const) {
      const old = read(`app/admin/leave-config/${file}/page.tsx`);
      const checked = old.indexOf('await requireAdmin();'), sent = old.indexOf('<ForwardAddress to={moved} />');
      expect(checked, file).toBeGreaterThan(-1);
      expect(sent, file).toBeGreaterThan(checked);
      expect(old.indexOf(first), file).toBeGreaterThan(sent);
    }
  });

  it('the one save action checks requireAdmin first, and the tab name never widens what it may write', () => {
    const actions = read('app/admin/actions.ts');
    const start = actions.indexOf('export async function saveLeaveTypeTabAction(');
    expect(start).toBeGreaterThan(-1);
    const body = actions.slice(start, actions.indexOf('\n}\n', start));
    // 10581fd1 — an ended session is answered to the page, which keeps what HR typed; nothing is saved before the check.
    expect(body.indexOf('s = await requireAdmin();')).toBeGreaterThan(-1);
    expect(body.indexOf('s = await requireAdmin();')).toBeLessThan(body.indexOf('saveLeaveTypeTab(s'));
    // What the batch holds decides whether the overlap check runs, and a tab name (10581fd1: sent only by a page opened before)
    // only adds to it; every card still goes through its own writer under `s`.
    const core = read('core/leave-type-tab-save.ts');
    expect(core).toContain("p.tab === 'entitlement' || commands.some((c) => c.kind === 'rules' || (c.kind === 'defaultTable' && p.tab === 'policy'))");
    expect(core).not.toContain("p.tab === 'application'");
  });

  it('the client workspace adds no new server action and no new route', () => {
    const tabs = read('app/admin/leave-config/types/leave-type-tabs.tsx');
    expect(tabs).not.toMatch(/['"]use server['"]/);
    expect(tabs).not.toMatch(/from ['"]@\/app\/admin\/actions['"]/);
  });
});
