/**
 * Board b0cdd1da — THE TEMPLATE FORM HOLDS STILL, measured in a real engine (jsdom computes no layout).
 *
 * Choosing an entitlement, ticking the legal note, checking who matches, typing a salary, choosing companies, shifts and filters, and
 * a refused Save change words inside places that are already there. Every part, field and button is measured before and after each
 * step, in all six languages, on a phone and on a desktop. The last case takes a reserved height away and expects the measurement
 * to say so. The server actions are stand-ins; nothing here reads a database. All names are invented.
 */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { NextIntlClientProvider } from 'next-intl';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

const { router, actions, feedback } = vi.hoisted(() => ({
  router: { replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }, feedback: vi.fn(),
  actions: { saveOvertimeClaimTemplateAction: vi.fn(), checkOvertimeClaimMatchesAction: vi.fn(), listOvertimeClaimFiltersAction: vi.fn(), searchOvertimeClaimEmployeesAction: vi.fn() },
}));
vi.mock('next/navigation', () => ({ useRouter: () => router, usePathname: () => '/admin/attendance/settings/ot-claimable', useSearchParams: () => new URLSearchParams() }));
vi.mock('next/link', async () => { const { createElement } = await import('react'); return { default: ({ prefetch: _prefetch, ...props }: Record<string, unknown>) => createElement('a', props) }; });
vi.mock('../components/ui/toast-trigger', () => ({ useActionFeedbackToast: () => feedback }));
vi.mock('../app/admin/attendance/settings/ot-claimable/actions', () => actions);

import '../app/globals.css';
// The theme file holds the shell's margins and field rules; without it this is not the layout people see.
import '../app/atelier.css';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import vi_ from '../messages/vi.json';
import zh from '../messages/zh.json';
import { TemplateForm } from '../app/admin/attendance/settings/ot-claimable/template-form';
import type { SelectionFilterField } from '../components/employee-selection-drawer';
import type { OvertimeClaimCheck, OvertimeClaimForm } from '../packs/attendance/service';

const CATALOGUES = { en, ms, ta, th, vi: vi_, zh } as const;
type Locale = keyof typeof CATALOGUES;
const SCREENS = { phone: { width: 375, column: 375, side: 16 }, desktop: { width: 1280, column: 1032, side: 32 } } as const;
type Screen = keyof typeof SCREENS;
const CASES = (Object.keys(SCREENS) as Screen[]).flatMap((size) => (Object.keys(CATALOGUES) as Locale[]).map((locale) => [size, locale] as const));

const FILTERS: SelectionFilterField[] = [
  { name: 'departmentIds', label: 'Department', options: [] },
  { name: 'employmentTypes', label: 'Employment Type', options: [{ value: 'full_time', label: 'Full time' }, { value: 'part_time', label: 'Part time' }] },
];
const DEPARTMENTS = Array.from({ length: 12 }, (_, i) => ({ value: `department-${i}`, label: `Fictional department with a long name ${i}` }));
const form = (over: Partial<OvertimeClaimForm> = {}): OvertimeClaimForm => ({
  companies: [{ id: 'c1', name: 'Fictional First Manufacturing Sdn Bhd', currency: 'MYR' }, { id: 'c2', name: 'Fictional Second Logistics Sdn Bhd', currency: 'MYR' }],
  otherCompanies: [], everywhere: true, shifts: [{ id: 's1', name: 'Fictional day shift' }, { id: 's2', name: 'Fictional night shift' }], scheduleGroups: [{ id: 'g1', name: 'Fictional warehouse group' }], labels: {},
  template: { id: 't1', versionId: 'v3', version: 3, code: 'SENIOR', name: 'Fictional senior staff', description: null, active: true, entitlement: 'both', allCompanies: false, companyIds: ['c1'], criteria: {},
    shiftIds: [], scheduleGroupIds: [], salary: null, writable: true, legalNote: { by: 'Fictional Administrator', at: '2026-12-01' } },
  ...over,
});
const count = (value: number, capped = false) => ({ count: value, capped });
const CHECKS: Record<string, OvertimeClaimCheck> = {
  nobody: { matched: count(0), mayBeProtected: count(0), noSalary: count(0), ceilings: [{ amount: '4000.00', currency: 'MYR' }], withoutCredit: { names: [], count: 0 } },
  many: { matched: count(10_000, true), mayBeProtected: count(10_000, true), noSalary: count(1234), ceilings: [{ amount: '4000.00', currency: 'MYR' }],
    withoutCredit: { names: ['Fictional First Manufacturing Sdn Bhd', 'Fictional Second Logistics Sdn Bhd', 'Fictional Third Trading Sdn Bhd'], count: 14 } },
  'no limit known': { matched: count(12), mayBeProtected: count(0), noSalary: count(3), ceilings: [], withoutCredit: { names: ['Fictional First Manufacturing Sdn Bhd'], count: 1 } },
};

async function mount(size: Screen, locale: Locale, over?: Partial<OvertimeClaimForm>) {
  const { width, column, side } = SCREENS[size];
  await page.viewport(width, 900);
  document.documentElement.setAttribute('data-ui-theme', 'atelier');
  document.body.style.margin = '0';
  render(
    <NextIntlClientProvider locale={locale} messages={CATALOGUES[locale] as never} timeZone="Asia/Kuala_Lumpur">
      <main data-testid="main" style={{ boxSizing: 'border-box', width: column, padding: `0 ${side}px` }}><TemplateForm form={form(over)} filterNames={FILTERS} /></main>
    </NextIntlClientProvider>,
  );
  await document.fonts.ready;
  return screen.getByTestId('main');
}
beforeEach(() => {
  actions.checkOvertimeClaimMatchesAction.mockResolvedValue({ ok: true, value: CHECKS.many });
  actions.listOvertimeClaimFiltersAction.mockResolvedValue({ ok: true, value: [{ ...FILTERS[0], options: DEPARTMENTS }, FILTERS[1]] });
  actions.searchOvertimeClaimEmployeesAction.mockResolvedValue({ ok: true, value: { rows: [], more: false, matching: 0, matchingCapped: false, selected: 0 } });
});
afterEach(async () => {
  cleanup();vi.clearAllMocks();
  document.head.querySelectorAll('[data-test-style]').forEach((node) => node.remove());
  document.documentElement.removeAttribute('data-ui-theme');document.body.style.margin = '';
  await page.viewport(1280, 720);
});

const root = () => document.querySelector<HTMLFormElement>('[data-claim-form]')!;
const field = (name: string) => root().querySelector<HTMLElement>(`[data-claim-field="${name}"]`)!;
const entitlement = (value: string) => act(() => field('entitlement').querySelector<HTMLInputElement>(`input[value="${value}"]`)!.click());
const legalTick = () => root().querySelector<HTMLInputElement>('[data-claim-legal] input[type="checkbox"]')!;
const [FROM, TO] = [0, 1];
const amount = (index: number, value: string) => fireEvent.change(field('salary').querySelectorAll('input')[index], { target: { value } });
const press = (button: HTMLElement) => act(async () => { button.click(); });
const checkButton = () => root().querySelector<HTMLButtonElement>('[aria-labelledby$="-check"] button')!;
const save = () => act(async () => { fireEvent.submit(root()); });

type Places = Map<string, readonly number[]>;
/** Every part, every field, button, count and message of the form, in the order they stand. */
function places(): Places {
  const out: Places = new Map();
  const add = (label: string, element: Element) => {
    const box = element.getBoundingClientRect();
    if (box.width > 0 || box.height > 0) out.set(label, [box.left, box.top + window.scrollY, box.width, box.height].map((n) => Math.round(n * 2) / 2));
  };
  root().querySelectorAll('[data-claim-part]').forEach((part, i) => add(`part ${i + 1}`, part));
  root().querySelectorAll('input, select, textarea, button, a').forEach((control, i) => add(`control ${i + 1} (${control.getAttribute('aria-label') ?? control.getAttribute('type') ?? control.tagName})`, control));
  for (const name of ['data-claim-filters', 'data-claim-counts', 'data-claim-without-credit', 'data-claim-legal', 'data-claim-legal-before', 'data-claim-message']) root().querySelectorAll(`[${name}]`).forEach((place) => add(name, place));
  root().querySelectorAll('dd').forEach((value, i) => add(`count ${i + 1}`, value));
  return out;
}
const moved = (before: Places) => {
  const after = places();
  return [...before].flatMap(([label, was]) => { const is = after.get(label);return is && is.every((n, i) => Math.abs(n - was[i]) <= 0.5) ? [] : [`${label}: ${was.join(' ')} -> ${is?.join(' ') ?? 'gone'}`]; });
};

describe('the template form', () => {
  it.each(CASES)('%s, %s: an entitlement, the legal note, Check matches, a salary and a refusal move nothing', async (size, locale) => {
    const main = await mount(size, locale), start = places(), steps: Record<string, string[]> = {};
    const step = (name: string) => { steps[name] = moved(start); };
    expect([...start.keys()].filter((label) => label.startsWith('part'))).toHaveLength(6);
    for (const choice of ['none', 'leave', 'pay', 'none']) { entitlement(choice);step(`entitlement ${choice}`); }
    act(() => legalTick().click());step('legal note ticked');
    for (const [name, check] of Object.entries(CHECKS)) for (const choice of ['none', 'leave', 'both']) {
      entitlement(choice);
      actions.checkOvertimeClaimMatchesAction.mockResolvedValueOnce({ ok: true, value: check });
      await press(checkButton());
      expect(root().querySelector('[data-claim-counts]')!.getAttribute('data-claim-counts')).toBe('counted');
      step(`check: ${name}, ${choice}`);
    }
    amount(FROM, '12,345,678.90');
    expect(root().querySelector('[data-claim-counts]')!.getAttribute('data-claim-counts'), 'a count is gone with the conditions it was made for').toBe('none');
    amount(TO, '9');step('a salary range');
    for (const wrong of ['invalid.salary', 'stale', 'permission', 'limit', 'codeTaken'] as const) {
      const text = wrong.split('.').reduce<unknown>((node, key) => (node as Record<string, unknown>)[key], CATALOGUES[locale].overtimeClaim.errors) as string;
      actions.saveOvertimeClaimTemplateAction.mockResolvedValueOnce({ ok: false, error: text, ...(wrong === 'invalid.salary' ? { field: 'salary' } : {}) });
      await save();
      expect(screen.getByRole('alert').textContent).toBe(text);
      step(`refused: ${wrong}`);
    }
    fireEvent.change(field('name').querySelector('input')!, { target: { value: 'Fictional other name' } });
    expect(screen.queryByRole('alert')).toBeNull();step('typed on after a refusal');
    expect(steps).toEqual(Object.fromEntries(Object.keys(steps).map((name) => [name, []])));
    expect(main.scrollWidth, 'nothing is wider than the screen').toBeLessThanOrEqual(main.clientWidth);
    expect(router.push).not.toHaveBeenCalled();
  });

  it.each(CASES)('%s, %s: many companies, shifts and filters stay inside their places', async (size, locale) => {
    await mount(size, locale);
    const none = places();
    cleanup();
    await mount(size, locale, {
      labels: { departmentIds: DEPARTMENTS },
      template: { ...form().template!, companyIds: ['c1', 'c2'], shiftIds: ['s1', 's2'], scheduleGroupIds: ['g1'], criteria: { departmentIds: DEPARTMENTS.map((d) => d.value), employmentTypes: ['full_time', 'part_time'] } },
    });
    expect(root().querySelector('[data-claim-filters]')!.textContent).toContain('Fictional department with a long name 11');
    expect(moved(none)).toEqual([]);
  });

  it('the panel gives its filters back to the form, which keeps its places; Save sends what is shown', async () => {
    await mount('desktop', 'en');
    const before = places(), panelButton = field('filters').querySelector('button')!;
    await press(panelButton);
    const save_ = await screen.findByRole('button', { name: en.overtimeClaim.form.useFilters });
    expect(actions.listOvertimeClaimFiltersAction).toHaveBeenCalledWith({ allCompanies: false, companyIds: ['c1'] });
    expect(save_.closest('[role="dialog"]')!.querySelectorAll('input[type="radio"]'), 'the filters are the only way to choose here').toHaveLength(0);
    await press(save_);
    await vi.waitFor(() => expect(screen.queryByRole('button', { name: en.overtimeClaim.form.useFilters })).toBeNull());
    expect(moved(before)).toEqual([]);
    entitlement('none');act(() => legalTick().click());amount(FROM, '5000');
    actions.saveOvertimeClaimTemplateAction.mockResolvedValueOnce({ ok: true, value: { version: 4, newVersion: true } });
    await save();
    expect(actions.saveOvertimeClaimTemplateAction).toHaveBeenLastCalledWith({ template: { id: 't1', versionId: 'v3', active: true },
      input: expect.objectContaining({ code: 'SENIOR', companyIds: ['c1'], entitlement: 'none', legalNoteChecked: true, salaryFrom: '5000', salaryTo: '', salaryCurrency: 'MYR' }) });
    await vi.waitFor(() => expect(router.push).toHaveBeenCalledWith('/admin/attendance/settings/ot-claimable'));
    expect(feedback).toHaveBeenCalledTimes(1);
  });

  it('a template of other companies opens to read: nothing can be changed or saved, and its salary range is not shown', async () => {
    await mount('desktop', 'en', { everywhere: false, template: { ...form().template!, writable: false, salary: 'hidden' } });
    expect(root().querySelector('[data-claim-readonly]')).toBeTruthy();
    expect([...root().querySelectorAll<HTMLInputElement>('input, select, textarea')].every((control) => control.matches(':disabled'))).toBe(true);
    expect(root().textContent).toContain(en.overtimeClaim.list.salarySet);
    expect(screen.queryByRole('button', { name: en.overtimeClaim.form.save })).toBeNull();
    await save();expect(actions.saveOvertimeClaimTemplateAction).not.toHaveBeenCalled();
  });

  it('the measurement itself says so when a place follows its words', async () => {
    const style = document.createElement('style');style.dataset.testStyle = '';style.textContent = '[data-claim-legal] p.invisible { display: none !important; }';document.head.append(style);
    await mount('phone', 'en');
    const before = places();
    entitlement('none');
    expect(moved(before).join('\n')).toMatch(/^data-claim-legal: /m);
  });
});
