/**
 * Board 559b2b0e — "Will be submitted as" MEASURED in a real engine (jsdom computes no layout), at laptop and phone width, in
 * the three looks and six languages. The form holds still: whether an application stays Annual Leave, becomes Emergency Leave
 * or cannot be sent, and while that is being worked out,
 *  - no part of the form moves by more than half a pixel: not the area, the two figures, the approvers, the reason, the document, the
 *    remark or either button. Only what is said in them changes;
 *  - the button that says "Submit as Emergency Leave" pushes nothing, and keeps its size while the application is sent;
 *  - nothing is cut off or runs over the edge.
 * What is said is test/leave-short-notice-559b2b0e.dom.test.tsx. The pictures are printed once, for whoever reviews the run.
 * Names are examples only.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }), usePathname: () => '/leave', useSearchParams: () => new URLSearchParams() }));

import '../app/globals.css';
import '../app/action-feedback.css';
import '../app/atelier.css';
import '../app/atelier-action-feedback.css';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import vi_ from '../messages/vi.json';
import zh from '../messages/zh.json';
import type { LeavePreview, LeaveTypeOption } from '../components/leave-duration-fields';
import { RequestLeaveDialog } from '../components/leave/request-leave-dialog';
import { ResubmitLeaveDialog } from '../components/leave/resubmit-leave-dialog';
import type { ShortNoticeSubmission } from '../lib/leave-short-notice';
import { ORGANISATION_NAME_DEFAULTS, fillOrganisationCatalog } from '../lib/organisation-names';
import { EXAMPLES } from './helpers/leave-approval-flow-examples';

const RAW = { en, ms, ta, th, vi: vi_, zh } as const;
type Locale = keyof typeof RAW;
const LOCALES = Object.keys(RAW) as Locale[];
const THEMES = ['atelier', 'classic', 'monolith'] as const;
const WIDTHS = [1280, 390] as const;
const LATE = '2027-01-05', ENOUGH = '2027-01-11', LATER = '2027-01-12';

const EL: ShortNoticeSubmission = { id: 'emergency', label: 'Emergency Leave', splits: false, takesFrom: { id: 'annual', label: 'Annual Leave' }, reasonRule: { setting: 'required', reasonIds: ['r-emergency'] } };
/** Leave type names as long as a company writes them. */
const LONG: ShortNoticeSubmission = { ...EL, label: 'Emergency and Compassionate Leave (Head Office and Branches)', takesFrom: { id: 'annual', label: 'Annual Leave for Permanent and Contract Staff' } };
type Target = ShortNoticeSubmission | null;
/** With the days beside each type, as the page of the employee gives them: the list is then the one that page draws. */
const typesWith = (to: Target): LeaveTypeOption[] => [
  { id: 'annual', label: to === LONG ? LONG.takesFrom!.label : 'Annual Leave', code: 'ANNUAL', durations: ['full_day', 'half_day_am'], reasonRule: { setting: 'optional', reasonIds: [] }, offer: { kind: 'days', days: 8 }, shortNotice: { days: 14, workingDays: true, to } },
  { id: 'medical', label: 'Medical Leave', code: 'SICK', durations: null, reasonRule: { setting: 'optional', reasonIds: [] }, offer: { kind: 'days', days: 14 } },
];
const answer = (to: Target) => (q: { leaveTypeId: string; startDate: string }): LeavePreview => {
  const converted = q.leaveTypeId === 'annual' && q.startDate < ENOUGH;
  return { days: 2, balanceAvailable: 8, balanceAfter: 6, hasHalfScheduleDate: false, isEmergencySplit: converted && !!to?.splits, ...(converted ? { overrides: [{
    trigger: 'advance_notice_not_met', action: 'convert_to_emergency', consentToken: 'advance_notice_not_met:convert_to_emergency', needsConsent: false, fromTypeName: 'Annual Leave', toTypeName: to?.label ?? null,
    daysInAdvance: 2, minAdvanceDays: 14, minAdvanceDayType: 'working_days' }] } : {}) };
};

async function openForm(p: { width: number; theme: string; locale?: Locale; to?: Target; height?: number; submit?: () => Promise<unknown>; preview?: (q: { leaveTypeId: string; startDate: string }) => Promise<LeavePreview | null> }) {
  await page.viewport(p.width, p.height ?? 800);
  document.documentElement.setAttribute('data-ui-theme', p.theme);
  const locale = p.locale ?? 'en', to = p.to === undefined ? EL : p.to;
  render(
    <NextIntlClientProvider locale={locale} timeZone="Asia/Kuala_Lumpur" messages={fillOrganisationCatalog(RAW[locale], ORGANISATION_NAME_DEFAULTS[locale]) as never}>
      <RequestLeaveDialog types={typesWith(to)} startDefault={LATE} endDefault={LATER} ownEmploymentId="own" submitAction={(p.submit ?? vi.fn()) as never} approvalFlowAction={async () => EXAMPLES.usual}
        reasons={[{ id: 'r-emergency', name: 'Family emergency' }, { id: 'r-holiday', name: 'Holiday' }]}
        previewAction={p.preview ?? (async (q) => answer(to)(q))} summaryAction={async (q) => ({ pending: 1.5, taken: 0, balance: 20, available: q.leaveTypeId === 'annual' ? 8 : 12 })} />
    </NextIntlClientProvider>,
  );
  screen.getByRole('button').click();
  return screen.findByRole('dialog');
}
const frames = () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
type Place = [left: number, top: number, width: number, height: number];
const place = (el: Element): Place => { const r = el.getBoundingClientRect(); return [r.left, r.top, r.width, r.height]; };
/** The parts that moved or changed size by more than half a pixel, with where they were and where they are. */
const moved = (before: Record<string, Place>, now: Record<string, Place>) => {
  expect(Object.keys(now)).toEqual(Object.keys(before));
  return Object.keys(before).filter((part) => before[part]!.some((n, i) => Math.abs(n - now[part]![i]!) > 0.5)).map((part) => `${part}: ${before[part]!.map((n) => n.toFixed(2))} -> ${now[part]!.map((n) => n.toFixed(2))}`);
};
const typeBox = () => document.querySelector<HTMLElement>('[data-testid="leave-type-field"] [role="combobox"]')!;
const area = () => screen.getByTestId('submitted-as');
const figures = () => screen.getByTestId('submitted-as-figures');
const flow = () => screen.getByTestId('approval-flow');
const buttons = () => { const all = [...screen.getByRole('dialog').querySelectorAll('button')]; return { submit: all.find((b) => b.type === 'submit')!, close: all.filter((b) => b.type === 'button').at(-1)! }; };
/** Everything on the form, by name. Close and Submit apart, because Submit is the one whose words change. */
const layout = () => ({
  type: place(typeBox()), start: place(document.querySelector('input[name="startDate"]')!), end: place(document.querySelector('input[name="endDate"]')!),
  area: place(area()), figures: place(figures()), flow: place(flow()),
  reason: place(document.querySelector('[name="leaveReasonId"]') ?? screen.getByTestId('leave-reason-place').querySelector('input')!),
  document: place(document.querySelector('input[name="document"]')!), remark: place(document.querySelector('textarea[name="employeeRemark"]')!),
  close: place(buttons().close), submit: place(buttons().submit),
});
const settled = async (state: string) => {
  await waitFor(() => {
    expect(area().dataset.state).toBe(state);
    for (const el of [area(), figures(), flow().querySelector('[aria-live]')!]) expect(el.getAttribute('aria-busy')).toBe('false');
    expect(flow().querySelectorAll('li').length, 'what cannot be sent has no approvers').toBe(state === 'unavailable' ? 0 : 2);
  }, { timeout: 5000 });
  await frames();
};
const setStart = (value: string) => act(async () => { fireEvent.change(document.querySelector('input[name="startDate"]')!, { target: { value } }); });
const runsOver = (root: Element) => [...root.querySelectorAll('*')].filter((el) => el.getBoundingClientRect().right > root.getBoundingClientRect().right + 0.5).map((el) => `${el.tagName} ${el.textContent?.slice(0, 40)}`);
/** What makes the form wider than its place: the innermost parts without which it would fit. */
const tooWide = (dialog: HTMLElement) => {
  const by = () => dialog.scrollWidth - dialog.clientWidth;
  if (by() <= 0) return [];
  const without = (el: HTMLElement) => { const was = el.style.display; el.style.display = 'none'; const fitted = by() <= 0; el.style.display = was; return fitted; };
  const blamed = [...dialog.querySelectorAll<HTMLElement>('*')].filter(without);
  return [`${by()} px too wide`, ...blamed.filter((el) => !blamed.some((other) => other !== el && el.contains(other))).map((el) => el.outerHTML.slice(0, 200))];
};
/** Nothing on the form is wider than its place, and no line of the area is taller than the area. */
const fits = (dialog: HTMLElement) => {
  for (const part of [area(), figures(), flow(), buttons().submit]) expect(runsOver(part)).toEqual([]);
  expect(tooWide(dialog)).toEqual([]);
  const message = area().querySelector('[data-part="message"]')!.getBoundingClientRect();
  expect(message.bottom).toBeLessThanOrEqual(area().getBoundingClientRect().bottom + 0.5);
  for (const button of Object.values(buttons())) {
    const r = button.getBoundingClientRect(), d = dialog.getBoundingClientRect();
    expect(r.left).toBeGreaterThanOrEqual(d.left);
    expect(r.right).toBeLessThanOrEqual(d.right);
    expect(button.scrollHeight, button.textContent!).toBeLessThanOrEqual(button.clientHeight + 1);
  }
};

afterEach(async () => {
  cleanup();
  document.documentElement.removeAttribute('data-ui-theme');
  await page.viewport(1280, 720);
});

describe.each(THEMES)('%s', (theme) => {
  describe.each(WIDTHS)('%i px wide', (width) => {
    it('nothing moves from the first answer on: with too little notice, with enough, and while it is worked out', async () => {
      const dialog = await openForm({ width, theme });
      await settled('converted');
      const before = layout();
      expect(before.area[2], 'the area is really drawn').toBeGreaterThan(200);
      expect(before.area[1], 'and stands below the dates').toBeGreaterThan(before.end[1] + before.end[3]);
      for (const [start, state] of [[ENOUGH, 'chosen'], [LATE, 'converted']] as const) {
        await setStart(start);
        expect(moved(before, layout()), `${start}, at once`).toEqual([]);
        await settled(state);
        expect(moved(before, layout()), `${start}, answered`).toEqual([]);
        fits(dialog);
      }
      expect(dialog.scrollTop, 'the form was not scrolled to hide a movement').toBe(0);
    });

    it('the button keeps its size and its neighbour while the application is sent', async () => {
      let done!: (value: unknown) => void;
      await openForm({ width, theme, submit: () => new Promise((resolve) => { done = resolve; }) });
      await settled('converted');
      const before = layout();
      expect(buttons().submit.innerText).toContain('Submit as Emergency Leave');
      await act(async () => { fireEvent.submit(document.querySelector('form')!); });
      await waitFor(() => expect(buttons().submit.disabled).toBe(true));
      await frames();
      const sending = layout(), said = buttons().submit.innerText;
      // Answered before anything is judged: React holds back every other change while a submission is open.
      await act(async () => { done({ error: 'stop here' }); });
      expect(said).toContain('Submitting…');
      expect(moved(before, sending)).toEqual([]);
    });
  });
});

describe.each(WIDTHS)('%i px wide, whatever it says', (width) => {
  it.each(LOCALES)('%s: every sentence fits and moves nothing', async (locale) => {
    for (const to of [EL, LONG, null]) {
      const dialog = await openForm({ width, theme: 'atelier', locale, to });
      const short = to ? 'converted' : 'unavailable';
      await settled(short);
      fits(dialog);
      // What cannot be sent has no approvers: their room is the one they took, so it is measured from where they were shown.
      if (!to) { await setStart(ENOUGH); await settled('chosen'); }
      const before = layout();
      await setStart(to ? ENOUGH : LATE);
      await settled(to ? 'chosen' : short);
      expect(moved(before, layout()), to?.label ?? 'no active Emergency Leave').toEqual([]);
      fits(dialog);
      cleanup();
    }
  }, 30_000);

  it('Emergency Leave without a Reason field leaves the field’s place where it was', async () => {
    await openForm({ width, theme: 'atelier', to: { ...EL, reasonRule: { setting: 'hidden', reasonIds: [] } } });
    await settled('converted');
    const before = layout();
    await setStart(ENOUGH);
    await settled('chosen');
    expect(moved(before, layout())).toEqual([]);
  });

  it('before the first answer, and with none at all, the area already has its height', async () => {
    let answered!: (value: LeavePreview | null) => void;
    await openForm({ width, theme: 'atelier', preview: () => new Promise((resolve) => { answered = resolve; }) });
    await waitFor(() => expect(answered).toBeTruthy());
    const before = { area: place(area()) };
    expect(area().dataset.state).toBe('unknown');
    await act(async () => { answered(null); });
    await frames();
    expect([area().dataset.state, moved(before, { area: place(area()) })]).toEqual(['unknown', []]);
    await setStart(ENOUGH);
    await act(async () => { await new Promise((next) => setTimeout(next, 400)); answered(answer(EL)({ leaveTypeId: 'annual', startDate: ENOUGH })); });
    await settled('chosen');
    expect(moved(before, { area: place(area()) })).toEqual([]);
  });
});

describe.each(WIDTHS)('Edit & Resubmit, %i px wide', (width) => {
  it.each(LOCALES)('%s: neither other dates nor another leave type moves a field or a button', async (locale) => {
    await page.viewport(width, 800);
    document.documentElement.setAttribute('data-ui-theme', 'atelier');
    const summary = { pending: 1, taken: 6, balance: 8, available: 8 };
    render(
      <NextIntlClientProvider locale={locale} timeZone="Asia/Kuala_Lumpur" messages={fillOrganisationCatalog(RAW[locale], ORGANISATION_NAME_DEFAULTS[locale]) as never}>
        <ResubmitLeaveDialog originalId="old" reference="3F9A1C2B" returnContext="hStatus=rejected" ended={{ status: 'rejected', on: '16-Dec-2026', reason: null }}
          formAction={async () => ({ opening: { originalId: 'old', reference: '3F9A1C2B', employmentId: 'own', types: typesWith(EL), replacementCredits: null, reasons: [{ id: 'r-emergency', name: 'Family emergency' }, { id: 'r-holiday', name: 'Holiday' }],
            was: { start: 'Was 05-Jan-2027', end: 'Was 12-Jan-2027' }, reason: null, remark: '', document: null, notes: { type: null, splitTypes: null, duration: null, dates: null, reason: null, document: null },
            values: { typeId: 'annual', durationType: 'full_day', startDate: LATE, endDate: LATER, halfDayEdge: null, fromTime: '', toTime: '', eventDate: '', confinementDate: '', survivingChildren: '', preview: answer(EL)({ leaveTypeId: 'annual', startDate: LATE }), summary } } })}
          submitAction={vi.fn() as never} previewAction={async (q) => answer(EL)(q)} summaryAction={async () => summary} />
      </NextIntlClientProvider>,
    );
    screen.getByTestId('resubmit-leave').click();
    const form = await screen.findByTestId('resubmit-form');
    const at = (selector: string) => place(form.querySelector(selector)!);
    const layoutOf = () => {
      const submit = form.querySelector('button[type="submit"]')!;
      return { type: place(typeBox()), start: at('[name="startDate"]'), end: at('[name="endDate"]'), area: place(area()), figures: place(screen.getByTestId('resubmit-figures')),
        reason: at('[name="leaveReasonId"]'), remark: at('[name="employeeRemark"]'), submit: place(submit), cancel: place(submit.previousElementSibling!) };
    };
    const state = (value: string) => waitFor(() => { expect(area().dataset.state).toBe(value); expect(area().getAttribute('aria-busy')).toBe('false'); }, { timeout: 5000 });
    await state('converted');
    await frames();
    const before = layoutOf();
    expect(before.area[3], 'the area is really drawn').toBeGreaterThan(60);
    await setStart(ENOUGH);
    await state('chosen');
    await frames();
    expect(moved(before, layoutOf()), 'enough notice').toEqual([]);
    await act(async () => typeBox().click());
    await waitFor(() => expect(document.querySelector('[role="listbox"] [data-value="medical"]')).toBeTruthy());
    await act(async () => document.querySelector<HTMLElement>('[role="listbox"] [data-value="medical"]')!.click());
    expect(form.querySelector<HTMLInputElement>('[name="leaveTypeId"]')!.value).toBe('medical');
    await state('chosen');
    await frames();
    expect(moved(before, layoutOf()), 'a leave type without the setting').toEqual([]);
    expect(form.scrollWidth).toBeLessThanOrEqual(form.clientWidth);
    for (const part of [area(), form.querySelector('button[type="submit"]')!]) expect(runsOver(part)).toEqual([]);
  });
});

/** The approved sketch, as the real engine draws it: printed once, for whoever reviews the run. */
describe('the pictures', () => {
  const print = async (name: string) => {
    const image = await page.screenshot({ path: `../.vitest-attachments/559b2b0e-${name}.png`, animations: 'disabled', scale: 'css', base64: true });
    console.info('LEAVE_SHORT_NOTICE_PICTURE ' + JSON.stringify({ name: `559b2b0e-${name}`, png: image.base64 }));
  };
  it.each(WIDTHS)('at %i px', async (width) => {
    for (const [name, to, start, state] of [['converted', EL, LATE, 'converted'], ['enough', EL, ENOUGH, 'chosen'], ['unavailable', null, LATE, 'unavailable'], ['divided', { ...EL, splits: true }, LATE, 'converted']] as const) {
      await openForm({ width, height: 1300, theme: 'atelier', to });
      if (start !== LATE) await setStart(start);
      await settled(state);
      await print(`${name}-${width}`);
      cleanup();
    }
  }, 30_000);
});
