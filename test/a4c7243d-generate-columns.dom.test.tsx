/**
 * a4c7243d, fed8129b: THE LINES OF VIEW RESULTS, rendered: one line for each employee with one reason, and every leave type with its
 * reason one click away.
 *
 * UPDATED FOR 470dbc9d revision 2, on purpose. The fourteen columns of the engine's figures (a4c7243d stage 3) and the warnings stood
 * in the preview step, which is withdrawn at the reporter's request. A run never kept them, so no screen shows them now; the engine
 * still works them out (test/a4c7243d-generate-columns-db.test.ts).
 */
import { describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import messages from '../messages/en.json';
import { GeneratePeople, OlderRunPeople } from '../components/leave/generate-people';
import type { GenerationPersonRow } from '../lib/leave-generation-people';
import { countPeople } from '../lib/leave-generation-status';

const L = messages.admin.leave as unknown as Record<string, string>;
const WHY = messages.admin.leaveGenerate.why;
const said = (type: string, sentence: string) => sentence.replaceAll('{type}', type).replaceAll('{year}', '2026');
const about = (id: string, name: string) => ({ leaveTypeId: id, leaveTypeName: name });

const rows: GenerationPersonRow[] = [
  {
    employmentId: 'e1', name: 'Aina', employeeCode: 'EMP-1', position: 'Technician', status: 'ready', days: 14,
    why: [
      { ...about('lt-a', 'Annual Leave'), code: 'added', days: 14 },
      { ...about('lt-s', 'Study Leave'), code: 'no_table', detail: { kind: 'no_table', on: '2026-01-01' } },
      { ...about('lt-h', 'Hospital Leave'), code: 'no_tier', detail: { kind: 'no_tier', on: '2026-01-01', tableId: 't', tableName: 'Hospital: Office', years: 0, fromYears: 2 } },
      { ...about('lt-m', 'Maternity Leave'), code: 'not_eligible' },
    ],
  },
  { employmentId: 'e2', name: 'Bala', employeeCode: null, position: null, status: 'not_eligible', days: null, why: [{ ...about('lt-s', 'Study Leave'), code: 'no_entitlement' }] },
];

const mount = (r: GenerationPersonRow[], older = false) =>
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      {older ? (
        <OlderRunPeople rows={r} year={2026} title="Results" />
      ) : (
        <GeneratePeople
          people={countPeople(r.map((x) => x.status))} year={2026} title="Results" filter={null} onFilter={() => {}}
          load={async () => ({ ok: true, value: { rows: r, next: null, total: { count: r.length, capped: false } } })}
        />
      )}
    </NextIntlClientProvider>,
  );
const table = () => screen.getByRole('table', { name: 'Results' });
const line = (id: string) => table().querySelector<HTMLElement>(`tr[data-employee="${id}"]`)!;
const details = (id: string) => table().querySelector<HTMLElement>(`tr[data-details="${id}"]`);

describe('a4c7243d · the results list', () => {
  it('one line for each employee; every leave type with its reason is one click away and goes with another', async () => {
    const user = userEvent.setup();
    mount(rows);
    const show = await screen.findByRole('button', { name: 'Show details: Aina' });
    expect(table().querySelectorAll('tr[data-employee]')).toHaveLength(2);
    expect(line('e1').textContent).toContain('EMP-1 · Technician');
    // One reason fits on the line; the others are counted, and are in the details.
    expect(line('e1').textContent).toContain('14.00 days of Annual Leave added');
    expect(line('e1').textContent).toContain('+3 more');
    expect(details('e1')).toBeNull();

    expect(show.getAttribute('aria-expanded')).toBe('false');
    await user.click(show);
    const hide = screen.getByRole('button', { name: 'Hide details: Aina' });
    expect(hide.getAttribute('aria-expanded')).toBe('true');
    expect(document.getElementById(hide.getAttribute('aria-controls')!)).toBe(details('e1'));
    expect([...details('e1')!.querySelectorAll('li')].map((li) => li.textContent!.trim())).toEqual([
      'Annual Leave: 14.00 days of Annual Leave added',
      `Study Leave: ${said('Study Leave', WHY.no_table)} ${L.generateResultFix}`,
      `Hospital Leave: Has 0 years of service. The table Hospital: Office starts at 2 years. ${L.generateResultFix}`,
      `Maternity Leave: ${said('Maternity Leave', WHY.not_eligible)} ${L.generateResultFix}`,
    ]);
    expect(details('e1')!.querySelector('table'), 'no figures: the run kept none').toBeNull();
    await user.click(hide);
    expect(details('e1')).toBeNull();
  });

  it('an earlier run shows its reasons and has no column for days it did not keep', async () => {
    const user = userEvent.setup();
    mount([rows[1]], true);
    expect(line('e2').textContent).toContain(said('Study Leave', WHY.no_band));
    expect(within(table()).queryByRole('columnheader', { name: messages.admin.leaveGenerate.results.newDays })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Show details: Bala' }));
    expect(details('e2')!.textContent).toContain(`Study Leave: ${said('Study Leave', WHY.no_band)}`);
  });
});
