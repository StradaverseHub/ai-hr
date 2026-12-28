/**
 * Board 4a310717 — THE SHARED SELECT EMPLOYEES DRAWER IS THE SAME FOR ITS OTHER OWNERS (components/employee-selection-drawer.tsx).
 *
 * Entitlement tables have their own panel now. Replacement Credit Configuration (who may ask) and OT Claimable Condition (its
 * filters alone) keep the shared one, and what it draws for them is compared, byte for byte, with what it drew before this item:
 * test/fixtures/employee-selection-drawer-4a310717.json is what these same steps drew on the commit before (719f00bf02). Only the
 * ids React and Radix hand out are renumbered. Names are fictional.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import en from '../messages/en.json';

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn(), back: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => router, usePathname: () => '/', useSearchParams: () => new URLSearchParams() }));

import { EmployeeListDrawer, EmployeeSelectionDrawer, type EmployeeSelectionOwner } from '../components/employee-selection-drawer';

const FIXTURE = join(process.cwd(), 'test/fixtures/employee-selection-drawer-4a310717.json');
const words = en.admin.entitlementSelection;
const FIELDS = [
  { name: 'departmentIds', label: 'Department', options: [{ value: 'd1', label: 'Operations' }, { value: 'd2', label: 'Stores' }] },
  { name: 'gradeIds', label: 'Job Grade', options: [{ value: 'g1', label: 'Fictional Clerk' }] },
  { name: 'employmentTypes', label: 'Employment Type', options: [{ value: 'full_time', label: 'Full-time' }] },
];
const row = (n: number, selected: boolean) => ({
  employmentId: `e${n}`, name: `Fictional Person ${n}`, employeeCode: n === 2 ? null : `FX-${n}`, company: 'Fictional Trading', department: n === 2 ? null : 'Operations',
  jobGrade: n === 3 ? null : 'Fictional Clerk', employmentType: ['full_time', 'part_time', 'contract', 'intern', 'seasonal'][n % 5], selected,
});
type Search = EmployeeSelectionOwner['search'];
const answered: Search = async ({ after }) => ({
  ok: true,
  value: after ? { rows: [row(4, false), row(5, true)], more: false, matching: 5, matchingCapped: false, selected: 3 } : { rows: [row(1, true), row(2, false), row(3, true)], more: true, matching: 5, matchingCapped: false, selected: 3 },
});
const owner = (over: Partial<EmployeeSelectionOwner> = {}) =>
  ({ id: 'fictional', title: 'Who may ask: Fictional Trading', mode: 'criteria', criteria: { departmentIds: ['d1'] }, filterFields: FIELDS, note: null, search: answered, save: async () => ({ ok: true }), ...over }) as EmployeeSelectionOwner;

/** The whole document, with the ids that only say "the nth component" renumbered in the order they appear. */
function drawn(): string {
  const seen = new Map<string, string>();
  return document.body.innerHTML.replace(/(radix-)?(?:«r[0-9a-z]+»|_r_[0-9a-z]+_|:r[0-9a-z]+:)/g, (id) => {
    if (!seen.has(id)) seen.set(id, `id${seen.size}`);
    return seen.get(id)!;
  });
}
const settle = () => act(async () => { await vi.advanceTimersByTimeAsync(300); });
const press = (el: HTMLElement) => act(async () => { fireEvent.click(el); });
const show = (node: React.ReactNode) =>
  render(
    <NextIntlClientProvider locale="en" timeZone="Asia/Kuala_Lumpur" messages={en as never}>
      {node}
    </NextIntlClientProvider>,
  );

afterEach(() => { cleanup(); vi.useRealTimers(); });

const CASES: Record<string, (draw: (step: string) => void) => Promise<void>> = {
  'replacement credit, chosen by filters': async (draw) => {
    show(<EmployeeSelectionDrawer owner={owner({ note: <p className="text-xs">An earlier kind of choice.</p> })} onClose={() => {}} />);
    draw('opening');
    await settle();
    draw('read');
    await press(screen.getByRole('button', { name: 'Department' }));
    draw('a filter open');
    await press(within(document.querySelector('[data-drawer-body]') as HTMLElement).getByRole('checkbox', { name: 'Stores' }));
    await settle();
    draw('a filter changed');
    await press(screen.getByRole('button', { name: words.loadMore }));
    draw('the second page');
    await press(screen.getAllByRole('radio')[1]);
    await settle();
    draw('by name');
    await press(screen.getByRole('checkbox', { name: 'Include Fictional Person 2' }));
    draw('one ticked');
    await settle();
    fireEvent.change(screen.getByPlaceholderText(words.searchPlaceholder), { target: { value: 'Person' } });
    draw('searching');
  },
  'replacement credit, chosen by name, refused': async (draw) => {
    let refuse: (value: { ok: false; error: string; details?: React.ReactNode }) => void = () => {};
    show(<EmployeeSelectionDrawer owner={owner({ mode: 'named', criteria: {}, save: () => new Promise((resolve) => { refuse = resolve; }) })} onClose={() => {}} />);
    await settle();
    draw('read');
    await press(screen.getByRole('button', { name: /Save Selection/ }));
    draw('saving');
    await act(async () => { refuse({ ok: false, error: 'Fictional refusal.', details: <p>Fictional detail.</p> }); });
    draw('refused');
  },
  'replacement credit, nobody and a failed read': async (draw) => {
    let answer: Awaited<ReturnType<Search>> = { ok: true, value: { rows: [], more: false, matching: 10_000, matchingCapped: true, selected: 0 } };
    show(<EmployeeSelectionDrawer owner={owner({ mode: null, criteria: {}, search: async () => answer })} onClose={() => {}} />);
    await settle();
    draw('nobody');
    answer = { ok: false, error: 'Fictional failure.' };
    fireEvent.change(screen.getByPlaceholderText(words.searchPlaceholder), { target: { value: 'x' } });
    await settle();
    draw('failed');
  },
  'OT Claimable, filters only': async (draw) => {
    show(<EmployeeSelectionDrawer owner={owner({ id: 'overtime-claim', title: 'Select Employees', note: <p className="text-xs">Saved with the template.</p>, filtersOnly: { saveLabel: 'Use these filters' } })} onClose={() => {}} />);
    draw('opening');
    await settle();
    draw('read');
  },
  'View list': async (draw) => {
    show(<EmployeeListDrawer title="Employees" rows="organisation" fetchPage={async () => ({ ok: true, value: { rows: [row(1, true), row(2, true)], more: true } })} onClose={() => {}} />);
    await settle();
    draw('organisation');
    cleanup();
    show(<EmployeeListDrawer title="Employees" fetchPage={async () => ({ ok: true, value: { rows: [row(1, true), row(2, true)], more: false } })} onClose={() => {}} />);
    await settle();
    draw('company, which an entitlement table lists');
  },
};

describe('4a310717: the shared drawer draws what it drew before', () => {
  it('for every owner that keeps it, step by step', async () => {
    vi.useFakeTimers();
    const now: Record<string, string> = {};
    for (const [name, run] of Object.entries(CASES)) {
      await run((step) => { now[`${name}: ${step}`] = drawn(); });
      cleanup();
    }
    expect(Object.keys(now).length).toBeGreaterThan(14);
    const before = JSON.parse(readFileSync(FIXTURE, 'utf8')) as Record<string, string>;
    expect(Object.keys(now)).toEqual(Object.keys(before));
    for (const step of Object.keys(before)) expect(now[step], step).toBe(before[step]);
  }, 60_000);
});
