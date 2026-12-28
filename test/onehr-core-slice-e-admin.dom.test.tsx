/**
 * Performance Core slice E: the admin KPI list, the super admin's correction form and Help in the left panel, rendered
 * from slice C's `adminKpiListPage` on the synthetic store. OneHR: `admin_person_kpi` (app.py:141998 at cc994df2), the
 * admin list's Search in (`_search_in.html`, test_search_in), the admin double-confirm (test_admin_standard), Help's
 * fixed answers (`_help_items`, app.py:27396). No Total KPI score and no past talent on screen.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import messages from '../messages/en.json';

const nav = vi.hoisted(() => ({ path: '/performance/core/kpi-list', router: { replace: vi.fn() } }));
// next/form needs the app router; its own markup is a plain GET form.
vi.mock('next/form', () => ({ default: ({ children, ...rest }: { children: ReactNode }) => <form {...rest}>{children}</form> }));
vi.mock('next/navigation', () => ({ usePathname: () => nav.path, useRouter: () => nav.router }));
const act = vi.hoisted(() => ({ sent: [] as Record<string, string>[], answer: null as { ok: true; message: string } | { error: string } | null }));
vi.mock('../app/performance/core/kpi-list/actions', () => ({ correctKpiRecordAction: vi.fn(async (_prev: unknown, form: FormData) => { act.sent.push(Object.fromEntries([...form].map(([k, v]) => [k, String(v)]))); return act.answer; }) }));

import { KPI_LIST_SCROLL_CLASS, KpiListScreen } from '../app/performance/core/kpi-list/kpi-list-screen';
import { CoreFrame, CoreHelpList, coreHelpScreenOf } from '../app/performance/core/core-help-panel';
import * as svc from '../packs/performance/onehr/core-read-service';
import { CORE_PAGE_HELP } from '../packs/performance/onehr/core-help';
import { KPI_TOTAL, TALENT, fixtureStore } from './onehr-core-slice-d-fixture';

const O: svc.CoreReadOptions = { year: 2027, historyLabel: '2026 Year-End' };
const HREF = '/performance/core/kpi-list/download';
const wrap = (ui: ReactNode) => render(
  <NextIntlClientProvider locale="en" messages={messages} timeZone="Asia/Kuala_Lumpur">{ui}</NextIntlClientProvider>,
);
const WORDS = messages.performanceCore;
/** One page as the server reads it; `search` stands in for the SQL search (proved in onehr-core-read-budget.test.ts). */
async function listed(search = '') {
  const store = fixtureStore();
  const all = (await store.peopleInReach('E0', 'tenant', 'admin')).filter((p) => p.employmentId !== 'E0' && p.name.includes(search));
  const adminPeoplePage = async () => ({ people: all, hasResults: true, total: { count: all.length, capped: false }, hasPrev: false, hasNext: false, anchorFound: true });
  const q: svc.AdminListQuery = { search, page: { limit: 25, size: 25, last: false, exactCount: false } };
  return svc.adminKpiListPage({ ...store, adminPeoplePage }, { employmentId: 'E0', roles: ['super_admin'] }, O, q);
}
const people = async () => (await listed()).people;
function Screen({ people, canCorrect, search = '', size = 25, showResults = true, pager = null }: Partial<Parameters<typeof KpiListScreen>[0]> & Pick<Parameters<typeof KpiListScreen>[0], 'people' | 'canCorrect'>) {
  return <KpiListScreen people={people} canCorrect={canCorrect} search={search} size={size} showResults={showResults} downloadHref={HREF} pager={pager} />;
}

beforeAll(() => {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: false, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn(),
    addListener: vi.fn(), removeListener: vi.fn(), onchange: null, dispatchEvent: vi.fn(),
  }));
});
afterEach(cleanup);

describe('Admin KPI list', () => {
  it('lists the page it is given, with the pager above the table and the table scrolling inside itself', async () => {
    const list = await people();
    expect(list.length).toBeGreaterThan(1);
    const { container } = wrap(<Screen people={list} canCorrect={false} pager={<nav data-x-pager />} />);
    expect(container.querySelectorAll('[data-core-people] [data-core-person]')).toHaveLength(list.length);
    const scroll = container.querySelector('[data-core-scroll]')!;
    expect(scroll.previousElementSibling).toBe(container.querySelector('[data-x-pager]'));
    for (const c of KPI_LIST_SCROLL_CLASS.split(' ')) expect(scroll.className).toContain(c);
    // The people table's wrapper does not scroll too, or its heading would scroll away with it (measured in a browser).
    expect(scroll.querySelector(':scope > .ui-table-wrap > table[data-core-people] > thead')).not.toBeNull();
    expect(scroll.className).toContain('[&>.ui-table-wrap]:overflow-visible');
    expect(scroll.className).not.toContain('[&_thead]');
  });

  it('Search in is a GET form to the list: it sends the text and a chosen page size, never a page position', async () => {
    const { container } = wrap(<Screen people={(await listed('Person 1')).people} canCorrect={false} search="Person 1" size={50} />);
    const form = container.querySelector('form[role="search"]') as HTMLFormElement;
    expect(form.getAttribute('action')).toBe('/performance/core/kpi-list');
    const box = form.querySelector('[data-core-search-in]') as HTMLInputElement;
    expect([box.name, box.value]).toEqual(['q', 'Person 1']); // the box says what the list shows
    const u = userEvent.setup();
    await u.clear(box);
    await u.type(box, 'ZZ-T3');
    expect(Object.fromEntries(new FormData(form))).toEqual({ q: 'ZZ-T3', size: '50' });
    expect(within(form).getByRole('button', { name: WORDS.list.search })).toHaveAttribute('type', 'submit');
    expect(container.querySelector('[data-core-search-clear]')!.getAttribute('href')).toBe('/performance/core/kpi-list?size=50');
    expect(container.querySelectorAll('[data-core-person]')).toHaveLength(1);
  });

  it('says no one matches only for a search, and offers Clear only while one is in use', async () => {
    const none = await listed('Nobody of this name');
    expect(none.people).toEqual([]);
    const a = wrap(<Screen people={none.people} canCorrect={false} search="Nobody of this name" />);
    expect(a.container.querySelector('[data-core-scroll]')!.textContent).toBe(WORDS.list.noMatch);
    expect(a.container.querySelector('[data-core-search-clear]')).not.toBeNull();
    cleanup();
    const b = wrap(<Screen people={[]} canCorrect={false} />);
    expect(b.container.querySelector('[data-core-scroll]')!.textContent).toBe(WORDS.noPeople);
    expect(b.container.querySelector('[data-core-search-clear]')).toBeNull();
  });

  it('keeps the band columns when nobody on the page has a result, and has none when the list has none', async () => {
    const bare = (await people()).map((p) => ({ ...p, history: [] }));
    const heads = (c: HTMLElement) => [...c.querySelectorAll('[data-core-people] > thead th')].map((t) => t.textContent);
    const a = wrap(<Screen people={bare} canCorrect={false} />);
    expect(heads(a.container)).toEqual(expect.arrayContaining(['Performance', 'Potential']));
    cleanup();
    expect(heads(wrap(<Screen people={bare} canCorrect={false} showResults={false} />).container)).not.toContain('Performance');
  });

  it('puts Download on the right of the header, with the list download link', async () => {
    const { container } = wrap(<Screen people={await people()} canCorrect={false} />);
    const a = container.querySelector('[data-page-header] [data-core-action="download"]')!;
    expect(a.getAttribute('href')).toBe(HREF);
    expect(a.textContent).toBe('Download');
    const slot = a.parentElement!;
    expect(slot.parentElement!.lastElementChild).toBe(slot);
  });

  it('shows no total, no talent and no Reopen', async () => {
    const { container } = wrap(<Screen people={await people()} canCorrect={true} />);
    const text = container.textContent ?? '';
    expect(text).not.toMatch(/total|talent|reopen/i);
    expect(text).not.toContain(String(KPI_TOTAL));
    expect(text).not.toContain(TALENT);
  });

  it('shows the correction form only when the viewer can correct (BG and BU admins are view only)', async () => {
    const list = await people();
    const off = wrap(<Screen people={list} canCorrect={false} />);
    expect(off.container.querySelector('[data-core-correction]')).toBeNull();
    cleanup();
    const on = wrap(<Screen people={list} canCorrect={true} />);
    expect(on.container.querySelector('[data-core-correction]')).not.toBeNull();
  });
});

describe('Correction form', () => {
  it('offers the people on the page; when none of them has a record it says to search first', async () => {
    const { container } = wrap(<Screen people={(await people()).filter((p) => !p.hasRecord)} canCorrect={true} />);
    expect(container.querySelector('[data-core-correction] form')).toBeNull();
    expect(container.querySelector('[data-core-correction]')!.textContent).toContain(WORDS.correction.nobodyHere);
  });

  it('starts again for another page, so a typed value never waits for someone else', async () => {
    const list = await people();
    const page = (rows: typeof list) => <NextIntlClientProvider locale="en" messages={messages} timeZone="Asia/Kuala_Lumpur"><Screen people={rows} canCorrect={true} /></NextIntlClientProvider>;
    const { container, rerender } = render(page(list));
    const u = userEvent.setup();
    const value = () => container.querySelector('input[name="after"]') as HTMLInputElement;
    await u.type(value(), 'Typed for one person');
    rerender(page([...list])); // the same people again, as after a save: the typing stays
    expect(value().value).toBe('Typed for one person');
    rerender(page(list.filter((p) => p.employmentId === 'E3')));
    expect(value().value).toBe('');
    expect((container.querySelector('select[name="employmentId"]') as HTMLSelectElement).value).toBe('E3');
  });

  it('picks the person from a list (no typed ID), and only people with a record', async () => {
    const { container } = wrap(<Screen people={await people()} canCorrect={true} />);
    const form = container.querySelector('[data-core-correction] form')!;
    const person = form.querySelector('select[name="employmentId"]') as HTMLSelectElement;
    expect(person).not.toBeNull();
    expect(form.querySelector('input[name="employmentId"]')).toBeNull();
    const ids = [...person.options].map((o) => o.value);
    expect(ids).toContain('E1');
    expect(ids).not.toContain('E2'); // E2 has no record
    expect((form.querySelector('select[name="target"]') as HTMLSelectElement).options.length).toBeGreaterThan(0);
  });

  it('confirms in the app dialog: names who and what, "Correct" in red; a method change disables Confirm until a reason', async () => {
    const { container } = wrap(<Screen people={await people()} canCorrect={true} />);
    const u = userEvent.setup();
    await u.selectOptions(container.querySelector('select[name="field"]') as HTMLSelectElement, 'method');
    const trigger = screen.getByRole('button', { name: WORDS.correction.verb });
    await u.click(trigger);
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog.textContent).toContain('Person 1');
    expect(dialog.textContent).toMatch(/Own KPI one|KPI/);
    const confirm = within(dialog).getByRole('button', { name: WORDS.correction.verb });
    expect(confirm.className).toMatch(/destructive/);
    expect(confirm).toBeDisabled();
    await u.type(within(dialog).getByRole('textbox'), 'Method was filed wrong');
    expect(confirm).toBeEnabled();
  });

  it('keeps the picks after a save, so the next one sends what its dialog names', async () => {
    const { container } = wrap(<Screen people={await people()} canCorrect={true} />);
    const u = userEvent.setup();
    const pick = (name: string) => container.querySelector(`select[name="${name}"]`) as HTMLSelectElement;
    const value = () => container.querySelector('input[name="after"]') as HTMLInputElement;
    const save = async () => {
      await u.click(within(container).getByRole('button', { name: WORDS.correction.verb }));
      const dialog = await screen.findByRole('alertdialog');
      const words = dialog.textContent ?? '';
      await u.click(within(dialog).getByRole('button', { name: WORDS.correction.verb }));
      return words;
    };
    act.sent.length = 0;
    await u.selectOptions(pick('employmentId'), 'E3');
    await u.selectOptions(pick('field'), 'weight');
    await u.type(value(), 'abc');
    act.answer = { error: 'Enter a number.' };
    await save();
    await screen.findByText('Enter a number.');
    expect([pick('employmentId').value, pick('field').value, value().value]).toEqual(['E3', 'weight', 'abc']); // a refusal keeps the typing
    await u.clear(value());
    await u.type(value(), '45');
    act.answer = { ok: true, message: 'Corrected.' };
    const words = await save();
    await screen.findByText('Corrected.');
    expect(words).toContain('Person 3');
    expect(words).toContain(WORDS.correction.fields.weight);
    expect(words).toContain('New value: 45.');
    expect(act.sent.map((f) => [f.employmentId, f.field, f.after])).toEqual([['E3', 'weight', 'abc'], ['E3', 'weight', '45']]);
    await waitFor(() => expect(value().value).toBe(''));
    expect([pick('employmentId').value, pick('field').value]).toEqual(['E3', 'weight']);
  });

  it('the dialog says a blank field will be cleared, or that it cannot be left empty', async () => {
    const { container } = wrap(<Screen people={await people()} canCorrect={true} />);
    const u = userEvent.setup();
    const words = async (field: string) => {
      await u.selectOptions(container.querySelector('select[name="field"]') as HTMLSelectElement, field);
      await u.click(within(container).getByRole('button', { name: WORDS.correction.verb }));
      const text = (await screen.findByRole('alertdialog')).textContent ?? '';
      await u.keyboard('{Escape}');
      return text;
    };
    expect(await words('description')).toContain('Description will be cleared.');
    const blank = await words('weight');
    expect(blank).toContain('this field cannot be left empty.');
    expect(blank).not.toContain('saved');
  });

  it('a name change asks no reason: Confirm is ready at once', async () => {
    wrap(<Screen people={await people()} canCorrect={true} />);
    const u = userEvent.setup();
    await u.click(screen.getByRole('button', { name: WORDS.correction.verb }));
    const dialog = await screen.findByRole('alertdialog');
    expect(within(dialog).queryByRole('textbox')).toBeNull();
    expect(within(dialog).getByRole('button', { name: WORDS.correction.verb })).toBeEnabled();
  });
});

describe('Help in the left panel', () => {
  it('renders the questions of each Core screen with their answers', () => {
    for (const s of ['my-kpis', 'team', 'kpi-list'] as const) {
      const { container } = wrap(<CoreHelpList screen={s} />);
      const items = [...container.querySelectorAll('[data-core-help-item]')];
      expect(items.map((i) => i.getAttribute('data-core-help-item'))).toEqual(CORE_PAGE_HELP[s]);
      const first = WORDS.help.items[CORE_PAGE_HELP[s][0] as keyof typeof WORDS.help.items];
      expect(items[0]!.querySelector('summary')!.textContent).toBe(first.q);
      expect(container.textContent).toContain(WORDS.help.hint);
      cleanup();
    }
  });

  it('frames a Core screen with Help on the left, and a leader screen with none', () => {
    nav.path = '/performance/core/kpi-list';
    const a = wrap(<CoreFrame><p data-x>screen</p></CoreFrame>);
    const frame = a.container.querySelector('[data-core-frame]')!;
    expect(frame.firstElementChild!.querySelector('[data-core-help="kpi-list"]')).not.toBeNull();
    expect(frame.lastElementChild!.querySelector('[data-x]')).not.toBeNull();
    cleanup();
    nav.path = '/performance/core/leader';
    const b = wrap(<CoreFrame><p data-x>screen</p></CoreFrame>);
    expect(b.container.querySelector('[data-core-frame]')).toBeNull();
    expect(b.container.querySelector('[data-core-help]')).toBeNull();
    expect(b.container.querySelector('[data-x]')).not.toBeNull();
    expect(coreHelpScreenOf('/performance/core/team/')).toBe('team');
    expect(coreHelpScreenOf(null)).toBeNull();
  });
});
