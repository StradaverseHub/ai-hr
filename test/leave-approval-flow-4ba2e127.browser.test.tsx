/**
 * Board 4ba2e127 — Approval Flow on Request and Request on Behalf, MEASURED in a real engine (jsdom computes no layout):
 *  - whatever the approvers are, and while they are worked out again, no date box moves by half a pixel (decision D2);
 *  - the section keeps the height it had while it is asked again, so what stands below it does not jump up and back;
 *  - before the first answer it already has the height of the usual two levels;
 *  - every answer fits the form at 390 and 1280 px in six languages, with names and positions as long as they come;
 *  - the keyboard passes over it, and what a screen reader is given is a heading and an ordered list;
 *  - the approved pictures are printed once, for whoever reviews the run.
 * What is said and asked is test/leave-approval-flow-4ba2e127.dom.test.tsx. Names are examples only.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }), usePathname: () => '/leave', useSearchParams: () => new URLSearchParams() }));

import '../app/globals.css';
import '../app/atelier.css';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import vi_ from '../messages/vi.json';
import zh from '../messages/zh.json';
import type { LeaveTypeOption } from '../components/leave-duration-fields';
import { ApprovalFlow } from '../components/leave/approval-flow';
import { RequestLeaveDialog } from '../components/leave/request-leave-dialog';
import type { LeaveApprovalFlow, LeaveApprovalFlowQuestion } from '../lib/leave-approval-flow';
import { ORGANISATION_NAME_DEFAULTS, fillOrganisationCatalog } from '../lib/organisation-names';
import { EXAMPLES } from './helpers/leave-approval-flow-examples';

const RAW = { en, ms, ta, th, vi: vi_, zh } as const;
type Locale = keyof typeof RAW;
const LOCALES = Object.keys(RAW) as Locale[];
const TYPES: LeaveTypeOption[] = [
  { id: 'annual', label: 'Annual Leave', code: 'ANNUAL', durations: ['full_day', 'half_day_am'], offer: { kind: 'days', days: 8.5 } },
  { id: 'study', label: 'Study Leave', code: 'STD', durations: null, offer: { kind: 'days', days: 3 } },
  { id: 'hospital', label: 'Hospitalisation Leave', code: 'HOSP', durations: null, offer: { kind: 'days', days: 60 } },
  { id: 'emergency', label: 'Emergency Leave', code: 'EMERGENCY', durations: null, offer: { kind: 'other_leave' } },
];
type Answers = Record<string, LeaveApprovalFlow | null>;
type Action = (question: LeaveApprovalFlowQuestion) => Promise<LeaveApprovalFlow | null>;

/** The blue line Request on Behalf shows above the form (app/leave/on-behalf/picker.tsx, a server component), drawn by hand. */
const Banner = () => (
  <div className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-primary/40 bg-accent p-3 text-sm text-accent-foreground">
    <p className="font-medium">Applying for Aina Sofea · CHCE0131 <span className="text-muted-foreground">· Contoh Retail Sdn Bhd</span></p>
    <a href="#change" className="inline-flex min-h-11 items-center text-primary underline">Change employee</a>
  </div>
);

async function openForm(p: { width: number; height?: number; locale?: Locale; action: Action; type?: string; start?: string; end?: string; banner?: boolean; theme?: string }) {
  await page.viewport(p.width, p.height ?? 800);
  document.documentElement.setAttribute('data-ui-theme', p.theme ?? 'atelier');
  const locale = p.locale ?? 'en';
  render(
    <NextIntlClientProvider locale={locale} timeZone="Asia/Kuala_Lumpur" messages={fillOrganisationCatalog(RAW[locale], ORGANISATION_NAME_DEFAULTS[locale]) as never}>
      {p.banner && <Banner />}
      <RequestLeaveDialog types={TYPES} startDefault={p.start ?? '2026-12-28'} endDefault={p.end ?? '2026-12-30'} defaultTypeId={p.type} submitAction={vi.fn() as never} approvalFlowAction={p.action}
        previewAction={async (q) => ({ days: 1 + (Date.parse(q.endDate) - Date.parse(q.startDate)) / 86_400_000, balanceAvailable: 8, balanceAfter: 5, hasHalfScheduleDate: false, isEmergencySplit: q.leaveTypeId === 'emergency' })}
        summaryAction={async () => ({ pending: 0, taken: 0, balance: 8, available: 8 })} />
    </NextIntlClientProvider>,
  );
  screen.getByRole('button').click();
  return screen.findByRole('dialog');
}
const answering = (answers: Answers): Action => async ({ leaveTypeId }) => answers[leaveTypeId] ?? null;
const section = () => screen.getByTestId('approval-flow');
const live = () => section().querySelector('[aria-live]')!;
const settled = async () => {
  await waitFor(() => expect(live().getAttribute('aria-busy')).toBe('false'), { timeout: 3000 });
  await frames();
};
const frames = () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
const half = (n: number) => Math.round(n * 2) / 2;
const place = (el: Element) => { const r = el.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map(half); };
const dateBoxes = () => ['startDate', 'endDate'].map((name) => place(document.querySelector(`input[name="${name}"]`)!));
const choose = async (id: string) => {
  document.querySelector<HTMLButtonElement>('[data-testid="leave-type-field"] [role="combobox"]')!.click();
  await waitFor(() => expect(document.querySelector('[role="listbox"]')).toBeTruthy());
  document.querySelector<HTMLElement>(`[role="listbox"] [data-value="${id}"]`)!.click();
  await frames();
};
const setEnd = (value: string) => act(async () => { fireEvent.change(document.querySelector('input[name="endDate"]')!, { target: { value } }); });
const runsOver = (root: Element) => [...root.querySelectorAll('*')].filter((el) => el.getBoundingClientRect().right > root.getBoundingClientRect().right + 0.5).map((el) => `${el.tagName} ${el.textContent?.slice(0, 40)}`);
/** An action answered by hand, so that the time in between can be looked at. */
const held = () => {
  const asked: ((flow: LeaveApprovalFlow | null) => Promise<void>)[] = [];
  const action: Action = () => new Promise((resolve) => { asked.push(async (flow) => { await act(async () => { resolve(flow); }); await frames(); }); });
  const next = async (n: number) => { await waitFor(() => expect(asked.length).toBeGreaterThanOrEqual(n), { timeout: 3000 }); await frames(); return asked[n - 1]!; };
  return { action, asked, next };
};

afterEach(async () => {
  cleanup();
  document.documentElement.removeAttribute('data-ui-theme');
  await page.viewport(1280, 720);
});

describe.each([1280, 390])('%i px wide', (width) => {
  it('no list of approvers moves a date box, and the section stands below them', async () => {
    const dialog = await openForm({ width, action: answering({ annual: EXAMPLES.usual, study: EXAMPLES.long, hospital: null, emergency: EXAMPLES.split }) });
    await settled();
    const before = dateBoxes();
    expect(before[0]![2], 'the boxes are really drawn').toBeGreaterThan(80);
    expect(section().getBoundingClientRect().top).toBeGreaterThan(document.querySelector('input[name="endDate"]')!.getBoundingClientRect().bottom);
    expect(section().getBoundingClientRect().top).toBeGreaterThan(screen.getByTestId('leave-total').getBoundingClientRect().bottom);
    for (const id of ['study', 'hospital', 'emergency', 'annual']) {
      await choose(id);
      expect(dateBoxes(), `${id}, at once`).toEqual(before);
      await settled();
      expect(dateBoxes(), `${id}, with its approvers`).toEqual(before);
    }
    expect(dialog.scrollTop, 'the form was not scrolled to hide a movement').toBe(0);
  });

  it('while it is asked again it keeps its height, and what stands below it stays where it is', async () => {
    const { action, next } = held();
    await openForm({ width, action });
    // Before the first answer it already has the height of the usual two levels.
    const reserved = section().getBoundingClientRect().height;
    await (await next(1))(EXAMPLES.usual);
    expect(Math.abs(section().getBoundingClientRect().height - reserved), 'the first answer').toBeLessThanOrEqual(2);
    // What follows the section moves only with the lines that explain the leave type, never with the section.
    const gap = () => half(section().nextElementSibling!.getBoundingClientRect().top - section().getBoundingClientRect().bottom);
    const height = () => half(section().getBoundingClientRect().height), usual = height(), space = gap();
    await setEnd('2026-12-31');
    expect([height(), gap()], 'the days are being counted').toEqual([usual, space]);
    const second = await next(2);
    expect([live().getAttribute('aria-busy'), height(), gap()]).toEqual(['true', usual, space]);
    expect(section().querySelectorAll('li'), 'the last answer for this employee and leave type stays').toHaveLength(2);
    await second(EXAMPLES.usual);
    expect([height(), gap()]).toEqual([usual, space]);
    // Another leave type: the approvers of the first are gone from the first frame, the height is not.
    await choose('study');
    expect([section().querySelectorAll('li').length, height()]).toEqual([0, usual]);
    await (await next(3))(EXAMPLES.hrDecides);
    expect(section().querySelectorAll('li')).toHaveLength(1);
    expect(height(), 'then it is as tall as its answer').toBeLessThan(usual);
  });

  it.each(LOCALES)('%s: the longest names and every kind of answer fit the form', async (locale) => {
    const dialog = await openForm({ width, locale, action: answering({ annual: EXAMPLES.long, study: EXAMPLES.anyOne, hospital: null, emergency: EXAMPLES.split }) });
    for (const id of ['annual', 'study', 'hospital', 'emergency']) {
      if (id !== 'annual') await choose(id);
      await settled();
      expect(runsOver(section()), id).toEqual([]);
      expect(dialog.scrollWidth, id).toBeLessThanOrEqual(dialog.clientWidth);
      for (const line of section().querySelectorAll<HTMLElement>('p, h3, h4')) expect(line.scrollWidth, line.textContent!).toBeLessThanOrEqual(line.clientWidth + 1);
      const circles = [...section().querySelectorAll('li > span')].map((el) => el.getBoundingClientRect());
      expect(circles.every((r) => Math.abs(r.width - r.height) < 0.5), 'a long name does not press the number flat').toBe(true);
    }
  });
});

describe('without a mouse, and without a screen', () => {
  it('Tab goes from the dates to the next field: there is nothing to operate here', async () => {
    await openForm({ width: 1280, action: answering({ annual: EXAMPLES.anyOne }) });
    await settled();
    document.querySelector<HTMLInputElement>('input[name="endDate"]')!.focus();
    const passed: Element[] = [];
    for (let i = 0; i < 8; i++) { await userEvent.keyboard('{Tab}'); passed.push(document.activeElement!); }
    expect(passed.some((el) => section().contains(el))).toBe(false);
    expect(passed.some((el) => el.compareDocumentPosition(section()) & Node.DOCUMENT_POSITION_PRECEDING), 'and beyond it').toBe(true);
  });

  it('is a region with a heading and one ordered list, announced politely', async () => {
    await openForm({ width: 1280, action: answering({ annual: EXAMPLES.usual }) });
    await settled();
    const region = screen.getByRole('region', { name: 'Approval Flow' });
    expect(within(region).getByRole('heading', { name: 'Approval Flow' })).toBeTruthy();
    expect(within(within(region).getByRole('list')).getAllByRole('listitem').map((item) => (item as HTMLElement).innerText.replace(/\s*\n+\s*/g, ' | ')))
      .toEqual(['1 | Level 1 | Farid Osman · CHCE0103 | Operations Manager', '2 | Level 2 | HR administrators']);
    expect(live().getAttribute('aria-live')).toBe('polite');
  });
});

/** The approved pictures, as the real engine draws them: printed once, for whoever reviews the run. */
describe('the pictures', () => {
  const print = async (name: string, element?: HTMLElement) => {
    const image = await page.screenshot({ ...(element ? { element } : {}), path: `../.vitest-attachments/4ba2e127-${name}.png`, animations: 'disabled', scale: 'css', base64: true });
    console.info('LEAVE_APPROVAL_FLOW_PICTURE ' + JSON.stringify({ name: `4ba2e127-${name}`, png: image.base64 }));
  };
  // Whole: a window tall enough for all of the form, which the engine draws smaller. In use: a window as people have it, at
  // its real size, scrolled so that the leave type is at the top, or on a phone the dates, to have the section on it.
  it.each([[1280, 'en'], [375, 'en'], [375, 'ta'], [1280, 'ta']] as const)('both forms, at %i px in %s', async (width, locale) => {
    for (const [form, answer, banner] of [['request', EXAMPLES.usual, false], ['on-behalf', EXAMPLES.onBehalf, true]] as const) {
      const dialog = await openForm({ width, height: 1300, locale, banner, action: answering({ annual: answer }) });
      await settled();
      await print(`${form}-${width}-${locale}`);
      await page.viewport(width, 700);
      (document.activeElement as HTMLElement | null)?.blur();
      const scroller = [dialog, ...dialog.querySelectorAll<HTMLElement>('*')].find((el) => el.scrollHeight > el.clientHeight + 40 && /auto|scroll/.test(getComputedStyle(el).overflowY));
      scroller?.scrollBy(0, document.querySelector(width < 768 ? 'input[name="startDate"]' : '[data-testid="leave-type-field"]')!.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 12);
      await frames();
      await print(`${form}-in-use-${width}-${locale}`);
      cleanup();
    }
  }, 30_000);
  it('no leave type chosen yet', async () => {
    await page.viewport(420, 200);
    document.documentElement.setAttribute('data-ui-theme', 'atelier');
    render(<NextIntlClientProvider locale="en" messages={en as never}><ApprovalFlow action={async () => null} question={null} waiting={false} /></NextIntlClientProvider>);
    await print('no-type', section());
  });
  it.each([1280, 375])('the other cases at %i px', async (width) => {
    for (const [name, answer] of [['hr-decides', EXAMPLES.hrDecides], ['skipped', EXAMPLES.skipped], ['any-one', EXAMPLES.anyOne], ['everyone', EXAMPLES.everyone], ['not-available', EXAMPLES.unavailable],
      ['split-before-dates', EXAMPLES.datesNeeded], ['split', EXAMPLES.split], ['failed', null]] as const) {
      const emergency = name.startsWith('split');
      await openForm({ width, height: 700, type: emergency ? 'emergency' : 'annual', action: answering({ annual: answer, emergency: answer }) });
      await settled();
      await print(`${name}-${width}`, section());
      cleanup();
    }
  }, 30_000);
});
