/**
 * Board 66b9acc6, stage 1 — the Holiday Group Add / Edit page's tick list is grouped BY YEAR. Proved by rendering the
 * real server form (components/holiday-group-form.tsx) with the real en.json labels, and the real client island
 * (components/holiday-group-year-picker.tsx) inside it.
 *
 *  - Each year is its own folding section, oldest first, saying "x of y selected".
 *  - A year's Select all / Deselect all touch only that year; the other years' ticks are still posted.
 *  - A folded year still posts its ticks (the posted fields live outside the folding sections).
 *  - A newly loaded year arrives unticked and changes nothing in the earlier years.
 *  - A holiday for several states is ONE line with its states, ticking posts every row of the set; a set ticked only
 *    in part (the old flat list allowed it) keeps exactly its ticked rows until someone clicks it.
 *  - Each line says National / its states (stage 3: the same label as the Holidays page).
 *  - Stage 2: Kind, Parent Group and Member States are gone (nothing posts them); a year with nothing ticked says
 *    "Not set up yet" and what its employees follow meanwhile (D1), and a ticked year short of 11 public holiday
 *    dates carries the s.60D warning.
 *
 * The post itself (holidayIds → setGroupHolidays) is unchanged and proved against Postgres in
 * test/holiday-group-tick-list.test.ts. jsdom computes no layout: the full-width page is a rendered-screen check.
 */
import { describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import messages from '../messages/en.json';

type Catalog = Record<string, unknown>;
const lookup = (ns: string, key: string): string => {
  const v = `${ns}.${key}`.split('.').reduce<unknown>((o, k) => (o as Catalog | undefined)?.[k], messages);
  if (typeof v !== 'string') throw new Error(`missing message ${ns}.${key}`);
  return v;
};
vi.mock('next-intl/server', () => ({
  getTranslations: async (ns: string) => (key: string, values?: Record<string, string>) =>
    Object.entries(values ?? {}).reduce((s, [k, v]) => s.replace(`{${k}}`, v), lookup(ns, key)),
}));
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock('@/components/ui/action-button', () => ({
  ActionButton: ({ children, className }: { children: ReactNode; className?: string }) => (
    <button type="submit" className={className}>
      {children}
    </button>
  ),
}));

import { HolidayGroupForm, type PickableHoliday } from '../components/holiday-group-form';

const g = messages.admin.holidayGroups;
const h = messages.admin.holidays;
const of = (selected: number, total: number) =>
  g.yearSelectedOf.replace('{selected}', String(selected)).replace('{total}', String(total));

const row = (id: string, holidayDate: string, name: string, state: string | null = null, holidaySetId: string | null = null): PickableHoliday => ({
  id,
  holidayDate,
  name,
  holidayType: 'public',
  state,
  holidaySetId,
});

/** listHolidays order: date, name, state (National first). */
const HOLIDAYS: PickableHoliday[] = [
  row('a26-1', '2026-01-01', 'Fictional New Year'),
  row('a26-2', '2026-02-01', 'Fictional Territory Day', 'Kuala Lumpur', 'set-26'),
  row('a26-3', '2026-02-01', 'Fictional Territory Day', 'Labuan', 'set-26'),
  row('a26-4', '2026-02-01', 'Fictional Territory Day', 'Putrajaya', 'set-26'),
  row('a26-5', '2026-05-01', 'Fictional Labour Day'),
  row('a27-1', '2027-01-01', 'Fictional New Year'),
  row('a27-2', '2027-05-01', 'Fictional Labour Day'),
  row('a27-3', '2027-07-22', 'Fictional Sarawak Day', 'Sarawak'),
];

const RULE = { archetype: 'extended', states: ['Sabah'], parentName: null as string | null };
async function mount(selectedIds: string[], holidays = HOLIDAYS, automaticRule = RULE) {
  const el = await HolidayGroupForm({
    action: vi.fn(),
    value: { id: 'g-1', name: 'Fictional KL Office', code: null, description: null, active: true },
    holidays,
    selectedIds,
    automaticRule,
  });
  const view = render(el);
  return view.container.querySelector('form')!;
}
const posted = (form: HTMLFormElement) => new FormData(form).getAll('holidayIds').map(String);
const year = (y: string) => screen.getByTestId(`holiday-group-year-${y}`);

describe('66b9acc6 stage 1 — Holiday Group tick list by year', () => {
  it('renders one section per year, oldest first, each with "x of y selected"; a multi-state set is one line', async () => {
    await mount(['a26-1', 'a27-2']);
    const sections = screen.getAllByTestId(/^holiday-group-year-\d{4}$/);
    expect(sections.map((s) => s.getAttribute('aria-label'))).toEqual(['2026', '2027']);
    // 2026: New Year, the three-territory set (ONE line), Labour Day = 3 lines.
    expect(within(year('2026')).getByTestId('holiday-group-year-count')).toHaveTextContent(of(1, 3));
    expect(within(year('2027')).getByTestId('holiday-group-year-count')).toHaveTextContent(of(1, 3));
    expect(within(year('2026')).getAllByText('Fictional Territory Day')).toHaveLength(1);
    // Each line says National, or its states — the Holidays page's own label.
    const scopes = within(year('2026')).getAllByTestId('holiday-group-line-scope').map((c) => c.textContent);
    expect(scopes).toEqual([h.national, 'Kuala Lumpur, Labuan, Putrajaya', h.national]);
    expect(within(year('2027')).getAllByTestId('holiday-group-line-scope').map((c) => c.textContent)).toEqual([
      h.national,
      h.national,
      'Sarawak',
    ]);
  });

  it("a year's Select all ticks only that year; the other year's ticks are still posted", async () => {
    const user = userEvent.setup();
    const form = await mount(['a27-2']);
    await user.click(screen.getByRole('button', { name: g.yearSelectAllAria.replace('{year}', '2026') }));
    expect(within(year('2026')).getByTestId('holiday-group-year-count')).toHaveTextContent(of(3, 3));
    expect(within(year('2027')).getByTestId('holiday-group-year-count')).toHaveTextContent(of(1, 3));
    expect(posted(form).sort()).toEqual(['a26-1', 'a26-2', 'a26-3', 'a26-4', 'a26-5', 'a27-2']);
    await user.click(screen.getByRole('button', { name: g.yearDeselectAllAria.replace('{year}', '2026') }));
    expect(posted(form)).toEqual(['a27-2']);
    expect(within(year('2026')).getByTestId('holiday-group-year-count')).toHaveTextContent(of(0, 3));
  });

  it('a folded year still posts its ticks, and unfolds again', async () => {
    const user = userEvent.setup();
    const form = await mount(['a26-1', 'a27-1']);
    const toggle = within(year('2026')).getByRole('button', { name: '2026' });
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(document.getElementById('holiday-group-year-2026')).not.toBeVisible();
    expect(posted(form).sort()).toEqual(['a26-1', 'a27-1']);
    await user.click(toggle);
    expect(document.getElementById('holiday-group-year-2026')).toBeVisible();
  });

  it('ticking a multi-state set posts every row of it; a partly ticked set keeps exactly its ticked rows', async () => {
    const user = userEvent.setup();
    const form = await mount(['a26-3']);
    const box = within(year('2026')).getByRole('checkbox', { name: 'Fictional Territory Day' }) as HTMLInputElement;
    expect(box.indeterminate).toBe(true);
    expect(posted(form)).toEqual(['a26-3']);
    await user.click(box);
    expect(posted(form)).toEqual(['a26-2', 'a26-3', 'a26-4']);
    await user.click(box);
    expect(posted(form)).toEqual([]);
  });

  it('a newly loaded year arrives unticked and leaves the earlier years as they were', async () => {
    const withNewYear = [...HOLIDAYS, row('a28-1', '2028-01-01', 'Fictional New Year'), row('a28-2', '2028-05-01', 'Fictional Labour Day')];
    const form = await mount(['a26-1', 'a27-1'], withNewYear);
    expect(screen.getAllByTestId(/^holiday-group-year-\d{4}$/).map((s) => s.getAttribute('aria-label'))).toEqual(['2026', '2027', '2028']);
    expect(within(year('2028')).getByTestId('holiday-group-year-count')).toHaveTextContent(of(0, 2));
    expect(posted(form).sort()).toEqual(['a26-1', 'a27-1']);
    // Only the years that hold a tick open by default.
    expect(within(year('2028')).getByRole('button', { name: '2028' })).toHaveAttribute('aria-expanded', 'false');
  });

  it('a new group (nothing ticked) opens the newest year only', async () => {
    await mount([]);
    expect(within(year('2026')).getByRole('button', { name: '2026' })).toHaveAttribute('aria-expanded', 'false');
    expect(within(year('2027')).getByRole('button', { name: '2027' })).toHaveAttribute('aria-expanded', 'true');
  });

});

describe('66b9acc6 stage 2 — a year is what is ticked in it', () => {
  const notSetUpWith = (rule: string) => g.notSetUp.replace('{rule}', rule);

  it('no Kind, Parent Group or Member States control is on the page, and nothing posts them', async () => {
    const form = await mount(['a26-1']);
    expect(screen.queryByTestId('holiday-group-automatic-box')).toBeNull();
    for (const name of ['archetype', 'parentGroupId', 'states']) expect(form.querySelector(`[name="${name}"]`), name).toBeNull();
    const fd = new FormData(form);
    expect([...new Set([...fd.keys()])].sort()).toEqual(['active', 'code', 'description', 'holidayIds', 'id', 'name']);
  });

  it('an unticked year says Not set up yet and names the stored rule; ticking one box removes it', async () => {
    const user = userEvent.setup();
    await mount(['a26-1']);
    const expected = notSetUpWith(g.notSetUpRuleStates.replace('{states}', 'Sabah'));
    expect(within(year('2027')).getByTestId('holiday-group-year-not-set-up')).toHaveTextContent(expected);
    expect(within(year('2026')).queryByTestId('holiday-group-year-not-set-up')).toBeNull();
    await user.click(within(year('2027')).getByRole('button', { name: g.yearSelectAllAria.replace('{year}', '2027') }));
    expect(within(year('2027')).queryByTestId('holiday-group-year-not-set-up')).toBeNull();
  });

  it('a new group (no stored rule) follows National only; a linked group names its parent; Custom names its extras', async () => {
    await mount([], HOLIDAYS, { archetype: 'standard', states: [], parentName: null });
    expect(within(year('2026')).getByTestId('holiday-group-year-not-set-up')).toHaveTextContent(notSetUpWith(g.notSetUpRuleNational));
    cleanup();
    await mount([], HOLIDAYS, { archetype: 'standard', states: [], parentName: 'Fictional Parent' });
    expect(within(year('2026')).getByTestId('holiday-group-year-not-set-up')).toHaveTextContent(
      g.notSetUpParent.replace('{parent}', 'Fictional Parent').replace('{rule}', g.notSetUpRuleNational),
    );
    cleanup();
    await mount([], HOLIDAYS, { archetype: 'custom', states: [], parentName: null });
    expect(within(year('2026')).getByTestId('holiday-group-year-not-set-up')).toHaveTextContent(notSetUpWith(g.notSetUpRuleCustom));
  });

  it('a ticked year with fewer than 11 public holiday dates carries the s.60D warning; 11 dates clear it', async () => {
    await mount(['a26-1', 'a26-5']);
    expect(within(year('2026')).getByTestId('holiday-group-year-few-public')).toHaveTextContent(
      g.yearFewPublic.replace('{count}', '2').replace('{year}', '2026'),
    );
    cleanup();
    const eleven = Array.from({ length: 11 }, (_, i) => row(`p${i}`, `2029-${String(i + 1).padStart(2, '0')}-01`, `Fictional Day ${i}`));
    await mount(eleven.map((r) => r.id), eleven);
    expect(within(year('2029')).queryByTestId('holiday-group-year-few-public')).toBeNull();
    expect(within(year('2029')).queryByTestId('holiday-group-year-not-set-up')).toBeNull();
  });
});
