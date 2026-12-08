/**
 * Performance Core slice E: the admin KPI list, the super admin's correction form and Help in the left panel, rendered
 * from slice C's `adminKpiList` on the synthetic store. OneHR: `admin_person_kpi` (app.py:141998 at cc994df2), the
 * admin list's Search in (`_search_in.html`, test_search_in), the admin double-confirm (test_admin_standard), Help's
 * fixed answers (`_help_items`, app.py:27396). No Total KPI score and no past talent on screen.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import messages from '../messages/en.json';

const nav = vi.hoisted(() => ({ path: '/performance/core/kpi-list' }));
vi.mock('next/navigation', () => ({ usePathname: () => nav.path }));
vi.mock('../app/performance/core/kpi-list/actions', () => ({ correctKpiRecordAction: vi.fn(async () => null) }));

import { KPI_LIST_SCROLL_CLASS, KpiListScreen } from '../app/performance/core/kpi-list/kpi-list-screen';
import { CORRECTION_LABELS } from '../app/performance/core/kpi-list/correction-form';
import { CoreFrame, CoreHelpList, coreHelpScreenOf } from '../app/performance/core/core-help-panel';
import * as svc from '../packs/performance/onehr/core-read-service';
import { coreHelpList } from '../packs/performance/onehr/core-help';
import { KPI_TOTAL, TALENT, fixtureStore } from './onehr-core-slice-d-fixture';

const O: svc.CoreReadOptions = { year: 2027, historyLabel: '2026 Year-End' };
const HREF = '/performance/core/kpi-list/download';
const wrap = (ui: ReactNode) => render(
  <NextIntlClientProvider locale="en" messages={messages} timeZone="Asia/Kuala_Lumpur">{ui}</NextIntlClientProvider>,
);
const people = () => svc.adminKpiList(fixtureStore(), { employmentId: 'E0', roles: ['super_admin'] }, O);

beforeAll(() => {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: false, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn(),
    addListener: vi.fn(), removeListener: vi.fn(), onchange: null, dispatchEvent: vi.fn(),
  }));
});
afterEach(cleanup);

describe('Admin KPI list', () => {
  it('lists the people, Search in narrows them, the table scrolls inside itself', async () => {
    const list = await people();
    expect(list.length).toBeGreaterThan(1);
    const { container } = wrap(<KpiListScreen people={list} canCorrect={false} downloadHref={HREF} />);
    const rows = () => container.querySelectorAll('[data-core-people] [data-core-person]').length;
    const all = rows();
    expect(all).toBe(list.length);
    const scroll = container.querySelector('[data-core-scroll]')!;
    for (const c of KPI_LIST_SCROLL_CLASS.split(' ')) expect(scroll.className).toContain(c);
    expect(scroll.querySelector('[data-core-people]')).not.toBeNull();
    const u = userEvent.setup();
    await u.type(container.querySelector('[data-core-search-in]')!, 'Person 1');
    expect(rows()).toBe(1);
    expect(container.querySelector('[data-core-people]')!.textContent).toContain('Person 1');
    await u.clear(container.querySelector('[data-core-search-in]')!);
    expect(rows()).toBe(all); // falsified: the filter is the input's, not a fixed slice
  });

  it('puts Download on the right of the header, with the list download link', async () => {
    const { container } = wrap(<KpiListScreen people={await people()} canCorrect={false} downloadHref={HREF} />);
    const a = container.querySelector('[data-page-header] [data-core-action="download"]')!;
    expect(a.getAttribute('href')).toBe(HREF);
    expect(a.textContent).toBe('Download');
    const slot = a.parentElement!;
    expect(slot.parentElement!.lastElementChild).toBe(slot);
  });

  it('shows no total, no talent and no Reopen', async () => {
    const { container } = wrap(<KpiListScreen people={await people()} canCorrect={true} downloadHref={HREF} />);
    const text = container.textContent ?? '';
    expect(text).not.toMatch(/total|talent|reopen/i);
    expect(text).not.toContain(String(KPI_TOTAL));
    expect(text).not.toContain(TALENT);
  });

  it('shows the correction form only when the viewer can correct (BG and BU admins are view only)', async () => {
    const list = await people();
    const off = wrap(<KpiListScreen people={list} canCorrect={false} downloadHref={HREF} />);
    expect(off.container.querySelector('[data-core-correction]')).toBeNull();
    cleanup();
    const on = wrap(<KpiListScreen people={list} canCorrect={true} downloadHref={HREF} />);
    expect(on.container.querySelector('[data-core-correction]')).not.toBeNull();
  });
});

describe('Correction form', () => {
  it('picks the person from a list (no typed ID), and only people with a record', async () => {
    const { container } = wrap(<KpiListScreen people={await people()} canCorrect={true} downloadHref={HREF} />);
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
    const { container } = wrap(<KpiListScreen people={await people()} canCorrect={true} downloadHref={HREF} />);
    const u = userEvent.setup();
    await u.selectOptions(container.querySelector('select[name="field"]') as HTMLSelectElement, 'method');
    const trigger = screen.getByRole('button', { name: CORRECTION_LABELS.verb });
    await u.click(trigger);
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog.textContent).toContain('Person 1');
    expect(dialog.textContent).toMatch(/Own KPI one|KPI/);
    const confirm = within(dialog).getByRole('button', { name: CORRECTION_LABELS.verb });
    expect(confirm.className).toMatch(/destructive/);
    expect(confirm).toBeDisabled();
    await u.type(within(dialog).getByRole('textbox'), 'Method was filed wrong');
    expect(confirm).toBeEnabled();
  });

  it('a name change asks no reason: Confirm is ready at once', async () => {
    wrap(<KpiListScreen people={await people()} canCorrect={true} downloadHref={HREF} />);
    const u = userEvent.setup();
    await u.click(screen.getByRole('button', { name: CORRECTION_LABELS.verb }));
    const dialog = await screen.findByRole('alertdialog');
    expect(within(dialog).queryByRole('textbox')).toBeNull();
    expect(within(dialog).getByRole('button', { name: CORRECTION_LABELS.verb })).toBeEnabled();
  });
});

describe('Help in the left panel', () => {
  it('renders the fixed answers for each Core screen', () => {
    for (const s of ['my-kpis', 'team', 'kpi-list'] as const) {
      const { container } = wrap(<CoreHelpList screen={s} />);
      const list = coreHelpList(s);
      const items = container.querySelectorAll('[data-core-help-item]');
      expect(items).toHaveLength(list.items.length);
      expect(items[0]!.querySelector('summary')!.textContent).toBe(list.items[0]!.q);
      expect(container.textContent).toContain(list.hint);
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
