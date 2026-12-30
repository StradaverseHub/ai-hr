/**
 * r301 (board e5018593) — Validation & Preview (step 3) of Generate Entitlement, RENDERED, with an earned Annual Leave half.
 *
 * The node file (test/r301-generate-earned-accrual.test.ts) pins what the engines return. This file pins what
 * the operator READS from it, which no server test can see: the two summary tables ("Entitlement to grant" /
 * "Earned Annual Leave to add"), a reached earned line that needs no explaining, the future-year and failure
 * sentences, the failure's link to Run Earned Accrual, and no raw key path anywhere. The preview is a stub
 * returning a fixed result: the component must render the server's figures and restate nothing.
 *
 * ae9af453: the two tables are under one heading that opens. What needs reading (the accrual failed, was held
 * back, or cannot be added) stays in view above it.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { screen, within } from '@testing-library/react';
import type { LeaveGenerationAccrual, LeaveGenerationLine, LeaveGenerationResult } from '../core/leave-generation';
import {
  L, answerOf, line as anyLine, messages, mountGenerate, openStep, person, personRows, settled, statusFigures, stubServer, type StubServer,
} from './helpers/generate-form';

const line = (over: Partial<LeaveGenerationLine>): LeaveGenerationLine =>
  anyLine({ leaveTypeName: '*Annual Leave', outcome: 'earned_method', days: 0, ...over });

const accrualRan: LeaveGenerationAccrual = {
  annualLeaveLines: 2,
  notAnnualLeaveLines: 0,
  skippedFutureYear: false,
  heldBackNextYearStarted: 0,
  forfeits: 0,
  asOf: '2026-09-17',
  posted: 1,
  upToDate: 1,
  days: 8.5,
  byLeaveType: [{ leaveTypeId: 'lt-annual', leaveTypeName: '*Annual Leave', posted: 1, upToDate: 1, days: 8.5 }],
  error: null,
};

// 9e2b2778 (revision 2): the service's per-employee result for the lines below. Aina granted (Medical Leave plus earned days
// topped up), Chen granted Medical Leave, Dev not granted (his earned line was not reached).
const base: LeaveGenerationResult = answerOf(
  [
    person(1, 'granted', { employmentId: 'e1', name: 'Aina', employeeCode: null, days: 22.5 }),
    person(2, 'granted', { employmentId: 'e2', name: 'Chen', employeeCode: null, days: 14 }),
    person(3, 'not_granted', { employmentId: 'e3', name: 'Dev', employeeCode: null }),
  ],
  {
    lines: [
      line({ employmentId: 'e1', employeeName: 'Aina', leaveTypeId: 'lt-mc', leaveTypeName: 'Medical Leave', outcome: 'granted', days: 14 }),
      line({ employmentId: 'e2', employeeName: 'Chen', leaveTypeId: 'lt-mc', leaveTypeName: 'Medical Leave', outcome: 'granted', days: 14 }),
      line({ employmentId: 'e1', employeeName: 'Aina', earnedAccrual: 'topped_up' }),
      line({ employmentId: 'e2', employeeName: 'Chen', earnedAccrual: 'up_to_date' }),
      line({ employmentId: 'e3', employeeName: 'Dev' }), // NOT reached
    ],
    accrual: accrualRan,
  },
);

let server: StubServer;
beforeEach(() => {
  window.localStorage.clear();
  server = stubServer(base);
});

async function openValidation(answer: LeaveGenerationResult = base) {
  server.answerWith(answer);
  const view = mountGenerate(server);
  await settled();
  await openStep(view.user, 'validate');
  // Under a heading that opens.
  await view.user.click(within(grant()).getByText(L.generateGrantTitle, { selector: 'summary *' }));
  return view;
}
const grant = () => screen.getByTestId('generate-grant');
const table = (name: string) => grant().querySelector<HTMLElement>(`table[aria-label="${name}"]`);
const cells = (of: HTMLElement) => [...of.querySelectorAll('tbody tr')].map((r) => [...r.querySelectorAll('td')].map((td) => td.textContent));

describe('r301 · Validation & Preview shows both parts of the run', () => {
  it('"Entitlement to grant" and "Earned Annual Leave to add" render the server’s figures', async () => {
    const { container } = await openValidation();
    expect(cells(table(L.generateGrantTitle)!)).toEqual([['Medical Leave', '2', '28.00']]);
    expect(cells(table(L.generateAccrualTitle)!)).toEqual([['*Annual Leave', '1', '1', '8.50']]);
    expect(grant().textContent).toContain(L.generateAccrualAsAt.replace('{date}', '2026-09-17'));
    expect(screen.queryByTestId('generate-accrual-notices'), 'nothing needs reading').toBeNull();
    // A raw key (missing translation) renders as its own path. Test each text node, not the joined textContent: adjacent
    // elements join without a space.
    const texts: string[] = [];
    const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) texts.push(n.nodeValue ?? '');
    expect(texts.length).toBeGreaterThan(0);
    expect(texts.filter((s) => /admin\.leave|generate[A-Z][A-Za-z_]+/.test(s))).toEqual([]);
  });

  it('54667f1a: with another leave type among them it is “Earned leave to add”, and no sentence speaks of Annual Leave alone', async () => {
    const other = { leaveTypeId: 'lt-study', leaveTypeName: 'Study Leave', posted: 1, upToDate: 0, days: 6 };
    await openValidation({ ...base, accrual: { ...accrualRan, otherTypes: true, posted: 2, days: 14.5, byLeaveType: [...accrualRan.byLeaveType, other] } });
    expect(L.generateAccrualTitleAny).toBe('Earned leave to add');
    expect(cells(table(L.generateAccrualTitleAny)!)).toEqual([['*Annual Leave', '1', '1', '8.50'], ['Study Leave', '1', '0', '6.00']]);
    expect(grant().textContent).toContain(L.generateAccrualAsAtAny.replace('{date}', '2026-09-17'));
    expect(grant().textContent).not.toContain('Earned Annual Leave');
  });

  // fed8129b — UPDATED ON PURPOSE: every line says why, in name order; a day still missing decides it before one that is up to date.
  it('a line the accrual reached is new or up to date; an unreached one says so', async () => {
    const { user } = await openValidation();
    expect(personRows().map((r) => [r.querySelector('td span')?.textContent, r.dataset.status, r.querySelector('td:nth-of-type(4)')?.textContent])).toEqual([
      ['Aina', 'ready', 'No *Annual Leave entitlement yet for 2026+1 more'],
      ['Chen', 'ready', 'No Medical Leave entitlement yet for 2026+1 more'],
      ['Dev', 'not_eligible', '*Annual Leave is earned over the year, and nothing is due yet'],
    ]);
    await user.click(screen.getByRole('button', { name: 'Show details: Chen' }));
    expect(document.querySelector('tr[data-details="e2"]')!.textContent).toContain('*Annual Leave: Already up to date for 2026');
    expect(statusFigures()).toEqual({ ready: '2', granted: '0', not_eligible: '1', needs_review: '0', total: '3' });
  });

  it('a FUTURE year says the days come as the year goes by, and draws no earned table', async () => {
    await openValidation({
      ...base,
      year: 2027,
      lines: base.lines.map((l) => ({ ...l, earnedAccrual: null })),
      accrual: { ...accrualRan, skippedFutureYear: true, asOf: null, posted: 0, upToDate: 0, days: 0, byLeaveType: [] },
    });
    expect(table(L.generateGrantTitle)).toBeTruthy();
    expect(table(L.generateAccrualTitle)).toBeNull();
    expect(grant().textContent).toContain(L.generateAccrualFuture.replace('{year}', '2027'));
  });

  it('a FAILED accrual preview names the reason, in view, and links to Run Earned Accrual', async () => {
    const { container } = await openValidation({
      ...base,
      lines: base.lines.map((l) => ({ ...l, earnedAccrual: null })),
      accrual: { ...accrualRan, posted: 0, upToDate: 0, days: 0, byLeaveType: [], error: 'simulated outage' },
    });
    const notices = screen.getByTestId('generate-accrual-notices');
    expect(notices.closest('details'), 'never under a closed heading').toBeNull();
    expect(notices.textContent).toContain('simulated outage');
    const link = within(notices).getByRole('link', { name: messages.nav.leaveEarnedAccrual });
    expect(link.getAttribute('href')).toBe('/admin/leave-config/earned-accrual');
    expect(container.textContent).not.toContain('<link>');
  });

  it('stranded earned lines are counted in a sentence, in view', async () => {
    await openValidation({ ...base, accrual: { ...accrualRan, notAnnualLeaveLines: 2 } });
    expect(screen.getByTestId('generate-accrual-notices').textContent).toContain(L.generateAccrualNotAnnualLeave.replace('{count}', '2'));
  });

  it('no earned half at all when the engine logged none', async () => {
    const { container } = await openValidation({ ...base, lines: base.lines.slice(0, 2), accrual: null });
    expect(table(L.generateGrantTitle)).toBeTruthy();
    expect(container.textContent).not.toContain(L.generateAccrualTitle);
  });
});
