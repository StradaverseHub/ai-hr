/**
 * Performance Core slice D: the three pages, rendered from slice C's service on a synthetic store.
 * What a render can say and a service test cannot: the lines reach the screen, no Total KPI score is ever printed
 * (OneHR rule "the page never computes the Total KPI score"; `_s27_card` app.py:71360 shows lines, not a score),
 * a withheld band leaves no band on screen (`released_final_band`), past talent never shows (`test_past_talent`),
 * the wording is "Group People", and the action sits on the right of the header.
 */
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import messages from '../messages/en.json';
import { CoreRefusal, LeaderScreen, MyKpisScreen, MyTeamScreen } from '../app/performance/core/core-views';
import * as svc from '../packs/performance/onehr/core-read-service';
import type { CoreRole } from '../packs/performance/onehr/core-permissions';
import { KPI_TOTAL, TALENT, fixtureStore } from './onehr-core-slice-d-fixture';

const O: svc.CoreReadOptions = { year: 2027, historyLabel: '2026 Year-End' };
const v = (roles: CoreRole[]): svc.CoreViewer => ({ employmentId: 'E0', roles });

const wrap = (ui: ReactNode) => render(<NextIntlClientProvider locale="en" messages={messages} timeZone="Asia/Kuala_Lumpur">{ui}</NextIntlClientProvider>);

afterEach(cleanup);

// A render here runs everything as one module graph, so it cannot see the server / client split: `buttonVariants()` called
// from a server component passes every render test and then takes the whole page down in Next.
it('the server-side screens call no helper of a client module', () => {
  const source = readFileSync('app/performance/core/core-views.tsx', 'utf8');
  expect(source).not.toMatch(/^['"]use client/m);
  expect(source).not.toMatch(/import[^;]*\bbuttonVariants\b/);
});

/** Nothing on screen reads as a total or as past talent; the kpiTotal value is not printed anywhere. */
function assertNoTotalNoTalent(c: HTMLElement) {
  const text = c.textContent ?? '';
  expect(text).not.toMatch(/total/i);
  expect(text).not.toContain(String(KPI_TOTAL));
  expect(text).not.toContain(TALENT);
  expect(text).not.toMatch(/talent/i);
}

/** The action is in the header's right-hand slot: the last child of the title row, after the title block. */
function assertActionOnRight(c: HTMLElement) {
  const header = c.querySelector('[data-page-header]');
  expect(header).not.toBeNull();
  const a = header!.querySelector('[data-core-action="download"]');
  expect(a).not.toBeNull();
  expect(a!.textContent).toBe('Download');
  const slot = a!.parentElement!;
  const row = slot.parentElement!;
  expect(row.lastElementChild).toBe(slot);
  expect(row.firstElementChild!.querySelector('h1')).not.toBeNull();
  expect(row.className).toContain('justify-between');
}

describe('My KPIs', () => {
  it('shows the own lines as stored, with no total and no band while withheld', async () => {
    const view = await svc.myKpis(fixtureStore(), v(['employee']), O);
    const { container } = wrap(<MyKpisScreen view={view} downloadHref="/performance/core/my-kpis/download" />);
    expect(container.querySelectorAll('[data-core-kpi-line]')).toHaveLength(2);
    expect(container.textContent).toContain('Own KPI one');
    expect(container.textContent).toContain('Own KPI two');
    expect(container.querySelector('[data-core-band]')).toBeNull();
    expect(container.textContent).not.toContain('ME');
    assertNoTotalNoTalent(container);
    assertActionOnRight(container);
  });

  it('shows the own 2026 band only once released to the person, and still no total', async () => {
    const view = await svc.myKpis(fixtureStore({ releasedToPerson: true }), v(['employee']), O);
    expect(view.history.some((h) => h.kpiTotal === KPI_TOTAL)).toBe(true); // the service carries it; the page must drop it
    const { container } = wrap(<MyKpisScreen view={view} downloadHref="/x" />);
    expect(container.querySelector('[data-core-band="pm"]')?.textContent).toContain('ME');
    assertNoTotalNoTalent(container);
  });

  it('says "Group People" when there is no record, never HR', async () => {
    const view: svc.MyKpisView = { record: null, history: [] };
    const { container } = wrap(<MyKpisScreen view={view} downloadHref="/x" />);
    expect(container.textContent).toContain('Group People');
    expect(container.textContent).not.toMatch(/\bHR\b|HRBP/);
    expect(messages.performanceCore.noRecord).toContain('Group People');
  });
});

describe('My team', () => {
  it('lists the reports with their records and no band columns until released to leaders', async () => {
    const people = await svc.myTeam(fixtureStore(), v(['employee', 'line_manager']), O);
    const { container } = wrap(<MyTeamScreen people={people} downloadHref="/performance/core/team/download" />);
    expect(container.querySelectorAll('[data-core-person]')).toHaveLength(3);
    expect(container.textContent).toContain('Team KPI one');
    const heads = [...container.querySelectorAll('[data-core-people] > thead th')].map((t) => t.textContent);
    expect(heads).not.toContain('Performance');
    expect(container.textContent).not.toContain('ME');
    assertNoTotalNoTalent(container);
    assertActionOnRight(container);
  });

  it('shows the bands once released to leaders, never a total or talent', async () => {
    const people = await svc.myTeam(fixtureStore({ releasedToLeaders: true }), v(['employee', 'line_manager']), O);
    const { container } = wrap(<MyTeamScreen people={people} downloadHref="/x" />);
    const heads = [...container.querySelectorAll('[data-core-people] > thead th')].map((t) => t.textContent);
    expect(heads).toEqual(expect.arrayContaining(['Performance', 'Potential']));
    expect(container.textContent).toContain('ME');
    assertNoTotalNoTalent(container);
  });

  it('renders the service refusal for a non-manager', async () => {
    await expect(svc.myTeam(fixtureStore(), v(['employee']), O)).rejects.toThrow('My team is for line managers.');
    const { container } = wrap(<CoreRefusal screen="team" message="My team is for line managers." />);
    expect(container.querySelector('[data-core-refusal]')?.textContent).toBe('My team is for line managers.');
  });
});

describe('Leader', () => {
  it('a HOD sees unit counts and the records, no total, no talent', async () => {
    const reaches = await svc.leaderView(fixtureStore(), v(['employee', 'hod']), O);
    const { container } = wrap(<LeaderScreen reaches={reaches} />);
    expect(container.querySelector('[data-core-reach="department"]')).not.toBeNull();
    expect(container.querySelectorAll('[data-core-unit]').length).toBeGreaterThan(0);
    expect(container.textContent).toContain('Team KPI one');
    assertNoTotalNoTalent(container);
  });

  it('a calibrator sees counts and only the bands the service returns, never a KPI record', async () => {
    const reaches = await svc.leaderView(fixtureStore(), v(['employee', 'calibrator']), O);
    const { container } = wrap(<LeaderScreen reaches={reaches} />);
    expect(container.querySelector('[data-core-reach="calibration_group"]')).not.toBeNull();
    expect(container.querySelector('[data-core-kpi-lines]')).toBeNull();
    for (const p of reaches[0].people) {
      const row = container.querySelector(`[data-core-person="${p.employmentId}"]`);
      for (const h of p.history) expect(row?.textContent).toContain(h.band);
    }
    assertNoTotalNoTalent(container);
  });

  it('a leader reach with no record and no band shows counts only, no people table', () => {
    const reaches: svc.LeaderReach[] = [{ reach: 'calibration_group', units: [{ businessGroup: 'BG1', company: 'Co1', department: 'D', people: 2, withRecord: 1, withPlan: 0 }],
      people: [{ employmentId: 'E1', employeeNo: 'ZZ-T1', name: 'Person 1', businessGroup: 'BG1', company: 'Co1', department: 'D', record: null, hasRecord: true, hasPlan: false, history: [] }] }];
    const { container } = wrap(<LeaderScreen reaches={reaches} />);
    expect(container.querySelectorAll('[data-core-unit]')).toHaveLength(1);
    expect(container.querySelector('[data-core-people]')).toBeNull();
  });
});
