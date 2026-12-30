/**
 * Board a32e894e revision 4 — ONE LEAVE TYPE'S SCREEN: the header that stands on all five steps (565e61c4), and the guard that asks
 * before unsaved changes would be lost. Real components, shipping catalogues; the server actions are stand-ins.
 *
 *  §A the header is the same on all five steps: the way back, the name as the heading and the code, and since 10581fd1 none of
 *     the controls, which are on the list; the numbered steps carry this leave type and say their state in words; Previous Step
 *     and Next Step stand on all five, greyed out where they lead nowhere;
 *  §B the unsaved-changes question (5bd47b9c stage 1's, moved from the workspace): links, the browser's Back button, the
 *     Duplicate prompt, closing the tab; Stay keeps the edits, Leave goes on;
 *  §C every one of the pages draws that header, and only the leave types page draws the list.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider, createTranslator } from 'next-intl';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import viMessages from '../messages/vi.json';
import zh from '../messages/zh.json';

const CATALOGUES = { en, ms, ta, th, vi: viMessages, zh } as const;
type Locale = keyof typeof CATALOGUES;
const LOCALES = Object.keys(CATALOGUES) as Locale[];
const edge = vi.hoisted(() => ({
  locale: 'en',
  router: { push: vi.fn(), replace: vi.fn(), refresh: vi.fn() },
  archive: vi.fn(),
  remove: vi.fn(),
  duplicate: vi.fn(),
  inactiveCheck: vi.fn(),
  deleteCheck: vi.fn(),
  replacement: null as null | { follows: boolean; tables: unknown[] },
}));
vi.mock('next/navigation', () => ({ useRouter: () => edge.router, usePathname: () => '/admin/leave-config/types', useSearchParams: () => new URLSearchParams() }));
vi.mock('next-intl/server', () => ({
  getTranslations: async (namespace: string) => createTranslator({ locale: edge.locale, messages: CATALOGUES[edge.locale as Locale] as unknown as typeof en, namespace: namespace as never }),
}));
vi.mock('@/app/admin/actions', () => ({ archiveLeaveTypeAction: edge.archive, deleteLeaveTypeAction: edge.remove, duplicateLeaveTypeAction: edge.duplicate }));
vi.mock('../app/admin/leave-config/types/leave-type-check-actions', () => ({ checkLeaveTypeInactiveAction: edge.inactiveCheck, checkLeaveTypeDeleteAction: edge.deleteCheck }));
/** "Follow RL Credit" of Replacement Leave, a database read; null for every other leave type. */
vi.mock('../app/admin/leave-config/types/leave-type-identity', () => ({ replacementSetupOf: async () => edge.replacement }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { LeaveTypeScreenHeader } from '../app/admin/leave-config/types/leave-type-screen-header';
import { LeaveTypeStepBar, LeaveTypeStepLinks } from '../app/admin/leave-config/types/leave-type-steps';
import { LeaveTypeDuplicateButton } from '../app/admin/leave-config/types/leave-type-controls';
import { LeaveTypeUnsavedGuard, UNSAVED_GUARD_MARK } from '../components/leave-type-unsaved-guard';
import { useReportLeaveTypeUnsaved } from '../components/leave-type-unsaved';

/** Off `process.cwd()`: the jsdom project rewrites `import.meta.url` to an http URL. */
const read = (rel: string) => readFileSync(resolve(process.cwd(), rel), 'utf8');
const LEAVE = en.admin.leave;
const LIST = en.admin.leaveTypeList;
const TABS = en.admin.leaveConfigMap;
const ID = '00000000-0000-4000-8000-000000000003';
const HREF = `/admin/leave-config/types?leaveType=${ID}`;
const TYPE = { id: ID, name: 'Medical Leave', code: 'MEDICAL', icon: null, color: null, archivedAt: null, balanceSourceName: null, earningNotInUse: false, noBalance: false, completedSteps: { basic: true, policy: true, application: true, tables: false, payroll: true } } as unknown as Parameters<typeof LeaveTypeScreenHeader>[0]['type'];
const CURRENT = [
  ['leaveTypes', 'leaveTypes'],
  ['leavePolicy', 'leavePolicy'],
  ['leaveApplicationRules', 'leaveApplicationRules'],
  ['entitlementTables', 'entitlementTables'],
  ['leavePayrollImpact', 'leavePayrollImpact'],
] as const;

const wrap = (node: React.ReactNode, loc: Locale = 'en', onError: (e: unknown) => void = () => {}) =>
  render(<NextIntlClientProvider locale={loc} messages={CATALOGUES[loc]} onError={onError}>{node}</NextIntlClientProvider>);
/** An async server component is called for its result, as the server does. */
const header = () => LeaveTypeScreenHeader({ type: TYPE });
const stepBar = (current: (typeof CURRENT)[number][0], type = TYPE) => LeaveTypeStepBar({ type, current });
/** The two buttons of one step: their words, where they lead (null: greyed out) and the step they name. */
const stepButtons = async (current: (typeof CURRENT)[number][0], type = TYPE) => {
  const drawn = wrap(await LeaveTypeStepLinks({ type, current }));
  const buttons = within(screen.getByRole('navigation', { name: TABS.stepLinksLabel })).getAllByRole('link')
    .map((a) => [a.textContent, a.getAttribute('href'), a.getAttribute('title')]);
  for (const a of screen.getAllByRole('link')) {
    if (a.hasAttribute('href')) expect(a).not.toHaveAttribute('aria-disabled');
    else expect(a).toHaveAttribute('aria-disabled', 'true');
  }
  drawn.unmount();
  return buttons;
};

beforeEach(() => {
  edge.locale = 'en';
  edge.replacement = null;
  for (const f of [edge.router.push, edge.router.replace, edge.archive, edge.remove, edge.duplicate, edge.inactiveCheck, edge.deleteCheck]) f.mockReset();
  edge.deleteCheck.mockResolvedValue({ allowed: true });
  edge.remove.mockResolvedValue({ ok: true, navigate: '/admin/leave-config/types' });
  window.history.replaceState(null, '', HREF);
});
afterEach(() => cleanup());

describe('§A one header on all five steps', () => {
  it('reads the same on every step; only the marked step differs', async () => {
    const drawn: string[] = [];
    for (const [current, label] of CURRENT) {
      const { unmount } = wrap(<>{await header()}{await stepBar(current)}</>);
      const top = screen.getByTestId('leave-type-header');
      expect(within(top).getByRole('heading', { level: 1 })).toHaveTextContent(/^Medical Leave$/);
      expect(top).toHaveTextContent('MEDICAL');
      const back = within(top).getByTestId('leave-type-back');
      expect(back).toHaveAttribute('href', '/admin/leave-config/types');
      expect(back).toHaveTextContent('Leave Configuration');
      expect(within(top).getByRole('navigation', { name: 'Leave Configuration' })).toHaveTextContent('Leave Configuration›Medical Leave');
      // 10581fd1 — Status, Duplicate and Delete are on the leave type's row in the list alone.
      expect(within(top).queryByRole('switch')).toBeNull();
      expect(within(top).queryAllByRole('button')).toEqual([]);
      drawn.push(top.innerHTML);

      const nav = screen.getByRole('navigation', { name: TABS.stepsLabel });
      const items = within(nav).getAllByRole('listitem');
      expect(items.map((li) => li.getAttribute('data-step'))).toEqual(CURRENT.map(([id]) => id));
      // The state is a word: Entitlement Table has no table yet, so it is Upcoming, or Not completed once passed.
      const at = CURRENT.findIndex(([id]) => id === current);
      expect(items.map((li) => li.firstElementChild!.querySelector('.sr-only')!.textContent)).toEqual(
        CURRENT.map(([id], i) => `${TABS.item[id]}: ${i === at ? 'Current' : id !== 'entitlementTables' ? 'Completed' : i < at ? 'Not completed' : 'Upcoming'}`),
      );
      expect(nav.querySelector('[aria-current="step"]')).toHaveTextContent(TABS.item[label]);
      const links = within(nav).getAllByRole('link');
      expect(links).toHaveLength(4);
      for (const link of links) expect(new URL(link.getAttribute('href')!, 'http://app.test').searchParams.get('leaveType')).toBe(ID);
      unmount();
    }
    expect(new Set(drawn).size).toBe(1);
  });

  it('10581fd1 · Previous Step and Next Step stand on all five steps, and the one that leads nowhere is greyed out', async () => {
    const policy = `/admin/leave-config/policy?leaveType=${ID}`;
    const application = `/admin/leave-config/types?view=application&leaveType=${ID}`;
    const tables = `/admin/leave-config/entitlement-tables?leaveType=${ID}`;
    const payroll = `/admin/leave-config/types?view=payroll&leaveType=${ID}`;
    const [previous, next] = ['← Previous Step', 'Next Step →'];
    expect(await stepButtons('leaveTypes')).toEqual([[previous, null, null], [next, policy, 'Leave Policy']]);
    expect(await stepButtons('leavePolicy')).toEqual([[previous, HREF, 'Basic Information'], [next, application, 'Application Rules']]);
    expect(await stepButtons('leaveApplicationRules')).toEqual([[previous, policy, 'Leave Policy'], [next, tables, 'Entitlement Table']]);
    expect(await stepButtons('entitlementTables')).toEqual([[previous, application, 'Application Rules'], [next, payroll, 'Payroll Impact']]);
    expect(await stepButtons('leavePayrollImpact')).toEqual([[previous, tables, 'Entitlement Table'], [next, null, null]]);
  });

  it('10581fd1 · the greyed out one is not in the tab order, and the other opens with the keyboard', async () => {
    const user = userEvent.setup();
    wrap(await LeaveTypeStepLinks({ type: TYPE, current: 'leaveTypes' }));
    await user.tab();
    expect(screen.getByRole('link', { name: 'Next Step →' })).toHaveFocus();
    for (const shift of [false, true]) {
      await user.tab({ shift });
      expect(screen.getByRole('link', { name: '← Previous Step' })).not.toHaveFocus();
    }
  });

  it('565e61c4 · each step says what it holds, and a rule that blocks on Application Rules leaves Leave Policy Completed', async () => {
    const type = { ...TYPE, completedSteps: { basic: true, policy: true, application: false, tables: true, payroll: true } } as unknown as typeof TYPE;
    wrap(await stepBar('entitlementTables', type));
    const nav = screen.getByRole('navigation', { name: TABS.stepsLabel });
    const items = within(nav).getAllByRole('listitem');
    expect(items.map((li) => li.firstElementChild!.querySelector('.sr-only')!.textContent)).toEqual([
      'Basic Information: Completed', 'Leave Policy: Completed', 'Application Rules: Not completed', 'Entitlement Table: Current', 'Payroll Impact: Completed',
    ]);
    for (const [i, words] of [
      'Define the leave type and basic settings.', 'Configure entitlement and policy rules.', 'Define leave application requirements and restrictions.',
      'Configure employee eligibility and leave entitlements.', 'Configure how this leave type affects payroll.',
    ].entries()) expect(items[i], words).toHaveTextContent(words);
    // With less room only the open step's is shown, on a line of its own.
    expect(screen.getByTestId('step-progress-description')).toHaveTextContent(/^Configure employee eligibility and leave entitlements\.$/);
  });

  it.each(LOCALES)('565e61c4 · %s: nothing above the form leads to the removed Review & Activate page', async (loc) => {
    edge.locale = loc;
    for (const [current] of CURRENT) {
      const { unmount } = wrap(<>{await header()}{await LeaveTypeStepLinks({ type: TYPE, current })}{await stepBar(current)}</>, loc);
      const links = screen.getAllByRole('link').flatMap((a) => a.getAttribute('href') ?? []);
      expect(links.length).toBeGreaterThan(4);
      expect(links.filter((href) => /review/.test(href))).toEqual([]);
      unmount();
    }
  });

  it('Replacement Leave keeps the Entitlement Table step while it follows RL Credit, and has none with nothing to show there', async () => {
    const steps = async (replacement: typeof edge.replacement) => {
      edge.replacement = replacement;
      const drawn = wrap(await stepBar('leaveTypes'));
      const ids = within(screen.getByRole('navigation', { name: TABS.stepsLabel })).getAllByRole('listitem').map((li) => li.getAttribute('data-step'));
      drawn.unmount();
      return ids;
    };
    expect(await steps({ follows: true, tables: [] })).toEqual(CURRENT.map(([id]) => id));
    expect(await steps({ follows: false, tables: [{}] })).toEqual(CURRENT.map(([id]) => id));
    expect(await steps({ follows: false, tables: [] })).toEqual(['leaveTypes', 'leavePolicy', 'leaveApplicationRules', 'leavePayrollImpact']);
    // Four tabs, numbered 1 to 4 (one is where the reader is, two are done: a tick stands for the number).
    edge.replacement = { follows: false, tables: [] };
    wrap(await stepBar('leaveTypes', { ...TYPE, completedSteps: { basic: false, policy: false, application: false, tables: false, payroll: false } } as unknown as typeof TYPE));
    const numbers = within(screen.getByRole('navigation', { name: TABS.stepsLabel })).getAllByRole('listitem').map((li) => li.querySelector('.tabular-nums')!.textContent);
    expect(numbers).toEqual(['1', '2', '3', '4']);
    // Previous Step and Next Step pass over the step it has not.
    expect((await stepButtons('leaveApplicationRules'))[1]).toEqual(['Next Step →', `/admin/leave-config/types?view=payroll&leaveType=${ID}`, 'Payroll Impact']);
    expect((await stepButtons('leavePayrollImpact'))[0]).toEqual(['← Previous Step', `/admin/leave-config/types?view=application&leaveType=${ID}`, 'Application Rules']);
  });

  it('ea12f4c1 · a No Balance leave type has three steps, numbered 1 to 3, and Previous Step and Next Step follow them', async () => {
    const none = { ...TYPE, noBalance: true, completedSteps: { basic: false, policy: false, application: false, tables: false, payroll: false } } as unknown as typeof TYPE;
    const shown = ['leaveTypes', 'leaveApplicationRules', 'leavePayrollImpact'] as const;
    for (const current of shown) {
      const drawn = wrap(await stepBar(current, none));
      const items = within(screen.getByRole('navigation', { name: TABS.stepsLabel })).getAllByRole('listitem');
      expect(items.map((li) => li.getAttribute('data-step'))).toEqual([...shown]);
      expect(items.map((li) => li.querySelector('.tabular-nums')?.textContent ?? '')).toEqual(['1', '2', '3']);
      expect(items[shown.indexOf(current)]!.querySelector('[aria-current="step"]')).not.toBeNull();
      drawn.unmount();
    }
    const application = `/admin/leave-config/types?view=application&leaveType=${ID}`;
    const payroll = `/admin/leave-config/types?view=payroll&leaveType=${ID}`;
    expect((await stepButtons('leaveTypes', none)).map(([, href]) => href)).toEqual([null, application]);
    expect((await stepButtons('leaveApplicationRules', none)).map(([, href]) => href)).toEqual([HREF, payroll]);
    expect((await stepButtons('leavePayrollImpact', none)).map(([, href]) => href)).toEqual([application, null]);
  });

  it.each(LOCALES)('%s draws it without a missing message', async (loc) => {
    edge.locale = loc;
    const errors: unknown[] = [];
    wrap(<>{await header()}{await LeaveTypeStepLinks({ type: TYPE, current: 'leaveTypes' })}{await stepBar('leaveTypes')}</>, loc, (e) => errors.push(e));
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Medical Leave');
    expect(errors).toEqual([]);
  });
});

describe('§B unsaved changes', () => {
  /** A stand-in for the open tab: one field whose edit is reported as one unsaved card, as LeaveTypeTabs reports. */
  function Panel() {
    const [value, setValue] = useState('');
    useReportLeaveTypeUnsaved(ID, value === '' ? 0 : 1);
    return (
      <>
        <input aria-label="field" value={value} onChange={(e) => setValue(e.target.value)} />
        <section id={`section-application-${ID}`} />
        <a href="/admin/leave-config/policy?leaveType=x&openStep=application" data-leave-section="application" onClick={(e) => e.preventDefault()}>Fix</a>
        <a href="/admin/leave-config/types" onClick={(e) => e.preventDefault()}>Back to the list</a>
      </>
    );
  }
  const control = { id: ID, name: 'Medical Leave', code: 'MEDICAL', archived: false, balanceSourceName: null, earnedNotCopied: false };
  const mount = () => wrap(<LeaveTypeUnsavedGuard><LeaveTypeDuplicateButton type={{ ...control }} /><Panel /></LeaveTypeUnsavedGuard>);
  const field = () => screen.getByLabelText('field') as HTMLInputElement;
  const question = () => screen.findByRole('alertdialog', { name: LEAVE.workspaceLeaveUnsavedTitle });
  const warnsOnClose = () => {
    const event = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  };

  it('asks nothing while nothing is unsaved', async () => {
    const user = userEvent.setup();
    mount();
    await user.click(screen.getByRole('link', { name: 'Back to the list' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(warnsOnClose()).toBe(false);
    expect(window.history.state?.[UNSAVED_GUARD_MARK]).toBeUndefined();
  });

  it('a link asks first; Stay keeps the edit; the browser warns on close', async () => {
    const user = userEvent.setup();
    mount();
    await user.type(field(), 'kept');
    expect(warnsOnClose()).toBe(true);
    await user.click(screen.getByRole('link', { name: 'Back to the list' }));
    const dialog = within(await question());
    expect(dialog.getByText(LEAVE.workspaceLeaveUnsavedDescription)).toBeVisible();
    await user.click(dialog.getByRole('button', { name: LEAVE.workspaceLeaveUnsavedStay }));
    expect(field().value).toBe('kept');
    // Put back to what is stored: nothing is unsaved, so nothing asks.
    await user.clear(field());
    await user.click(screen.getByRole('link', { name: 'Back to the list' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(warnsOnClose()).toBe(false);
  });

  it('a link to a place on this page, and one opened in another tab, ask nothing', async () => {
    const user = userEvent.setup();
    mount();
    await user.type(field(), 'x');
    await user.click(screen.getByRole('link', { name: 'Fix' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    fireEvent.click(screen.getByRole('link', { name: 'Back to the list' }), { metaKey: true });
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  /** None stands on the screen since 10581fd1; the guard still keeps the promise for a control that leaves it. */
  it('Duplicate asks first; after "Leave without saving" its prompt opens and the edit is still guarded', async () => {
    const user = userEvent.setup();
    mount();
    await user.type(field(), 'x');
    await user.click(screen.getByRole('button', { name: 'Duplicate Medical Leave' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    await user.click(within(await question()).getByRole('button', { name: LEAVE.workspaceLeaveUnsavedLeave }));
    const prompt = await screen.findByRole('dialog', { name: 'Duplicate Medical Leave' });
    await user.click(within(prompt).getByRole('button', { name: 'Cancel' }));
    expect(field().value).toBe('x');
    expect(warnsOnClose(), 'still guarded').toBe(true);
  });

  it('the browser\'s Back button stays on the screen and asks', async () => {
    const user = userEvent.setup();
    window.history.pushState({ entry: 'list' }, '', '/admin/leave-config/types');
    window.history.pushState({ entry: 'screen' }, '', HREF);
    const depth = window.history.length;
    mount();
    await user.type(field(), 'x');
    expect(window.history.length, 'one spare entry').toBe(depth + 1);
    expect(window.history.state).toEqual({ entry: 'screen', [UNSAVED_GUARD_MARK]: true });
    await act(async () => { window.history.back(); await new Promise((done) => { setTimeout(done, 50); }); });
    const dialog = within(await question());
    expect(window.location.search).toBe(`?leaveType=${ID}`);
    await user.click(dialog.getByRole('button', { name: LEAVE.workspaceLeaveUnsavedStay }));
    expect(field().value).toBe('x');
    // Asked again the second time; Leave goes back past the spare entry to the list.
    await act(async () => { window.history.back(); await new Promise((done) => { setTimeout(done, 50); }); });
    await user.click(within(await question()).getByRole('button', { name: LEAVE.workspaceLeaveUnsavedLeave }));
    await waitFor(() => expect(window.location.search).toBe(''));
    expect(window.history.state).toEqual({ entry: 'list' });
  });
});

describe('§C the pages', () => {
  it('all page files draw the shared header, and only the leave types page draws the list', () => {
    const pages = ['types', 'policy', 'entitlement-tables'].map((p) => [p, read(`app/admin/leave-config/${p}/page.tsx`)] as const);
    for (const [name, source] of pages) {
      expect(source.length, name).toBeGreaterThan(500);
      // Leave Policy is the leave types page drawn with its mark, so its header is that page's.
      if (name === 'policy') expect(source).toContain('return LeaveTypesPage({');
      else for (const part of ['<LeaveTypeScreenHeader type={', 'await LeaveTypeStepLinks(at)', 'await LeaveTypeStepBar(at)', 'className={WORKSPACE_CLS}']) expect(source, `${name}: ${part}`).toContain(part);
      expect(source.includes('<LeaveTypeListScreen'), name).toBe(name === 'types');
      expect(source, name).toContain('generateMetadata');
    }
  });
  it('the prompts, the switch and the buttons have one owner', () => {
    const list = read('app/admin/leave-config/types/leave-type-list.tsx');
    expect(list).toContain("from './leave-type-controls'");
    expect(list).not.toMatch(/ConfirmDialog|DeleteConfirm|archiveLeaveTypeAction|deleteLeaveTypeAction/);
    // 10581fd1 — and one place: no part of a leave type's own screen draws them.
    for (const file of ['page.tsx', 'leave-type-tabs.tsx', 'leave-type-screen-header.tsx', '../entitlement-tables/page.tsx']) {
      expect(read(`app/admin/leave-config/types/${file}`), file).not.toMatch(/leave-type-controls|LeaveType(Status|Delete|Duplicate)/);
    }
  });
  it('no part of the leave type\'s own screen names or edits a category', () => {
    for (const file of ['page.tsx', 'leave-type-tabs.tsx', 'leave-type-sub-forms.tsx', 'leave-type-screen-header.tsx', 'leave-type-list-screen.tsx']) {
      expect(read(`app/admin/leave-config/types/${file}`), file).not.toMatch(/name="category"|LEAVE_CATEGOR|leaveCategory|lib\/leave-category/);
    }
  });
});
