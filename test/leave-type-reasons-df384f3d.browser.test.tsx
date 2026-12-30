/**
 * Board df384f3d — THE REASONS OF A LEAVE TYPE, MEASURED in a real engine (jsdom computes no layout) on a desktop, at 768 and at
 * 375 pixels:
 *
 *  · the setting, in six languages: Required and Optional draw the same, so choosing moves nothing on the page and keeps the focus;
 *    a refused save moves nothing either; ticking, searching and taking a reason away move nothing from the box and its line up;
 *  · the box stands straight under its label with none, one and twelve reasons ticked (revision 3: no empty room above the list);
 *  · the open list is on the screen, inside the page, by mouse and by keyboard; with sixty reasons, long ones among them, there is a
 *    tag for each that is ticked; on a phone every cross and every line is big enough for a finger;
 *  · the application forms, in six languages: changing the leave type leaves everything above the Reason field where it was, and
 *    the field itself is in the same place whether it is Required or Optional;
 *  · the pictures, for whoever compares them with the approved ones.
 * What is said and posted is test/leave-type-reasons-df384f3d.dom.test.tsx. All names are invented.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/leave',
  useSearchParams: () => new URLSearchParams(),
}));

import '../app/globals.css';
import '../app/atelier.css';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import vi_ from '../messages/vi.json';
import zh from '../messages/zh.json';
import { LeaveTypeTabs } from '../app/admin/leave-config/types/leave-type-tabs';
import type { LeaveTypeOption } from '../components/leave-duration-fields';
import { EditLeaveDialog } from '../components/leave/edit-leave-dialog';
import { RequestLeaveDialog } from '../components/leave/request-leave-dialog';
import { ResubmitLeaveDialog, type LeaveResubmissionOpening } from '../components/leave/resubmit-leave-dialog';
import type { LeaveTypeReasonOption } from '../core/leave-type-reasons';
import type { LeaveReasonRule } from '../lib/leave-reason-choice';
import { ORGANISATION_NAME_DEFAULTS, fillOrganisationCatalog } from '../lib/organisation-names';
import { replacementLeaveType } from './helpers/follow-rl-credit-screens';

const RAW = { en, ms, ta, th, vi: vi_, zh } as const;
type Locale = keyof typeof RAW;
const LOCALES = Object.keys(RAW) as Locale[];
const WIDTHS = [1360, 768, 375] as const;
type Width = (typeof WIDTHS)[number];
const EVERYWHERE = LOCALES.flatMap((locale) => WIDTHS.map((width) => [locale, width] as const));
const noop = () => {};

const NAMES = ['Family emergency', 'Funeral', 'Medical appointment', 'Moving house', 'Study or exam', 'Wedding'];
const idOf = (name: string) => `r-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
const reasons = (ticked: readonly string[], names: readonly string[] = NAMES): LeaveTypeReasonOption[] => names.map((name) => ({ id: idOf(name), name, active: true, ticked: ticked.includes(name) }));

afterEach(async () => {
  cleanup();
  document.documentElement.removeAttribute('data-ui-theme');
  document.body.style.margin = '';
  await page.viewport(1280, 720);
});

const frames = () => act(async () => { await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))); });
const half = (n: number) => Math.round(n * 2) / 2;
const nameOf = (el: Element) => `${el.tagName.toLowerCase()} ${el.getAttribute('name') ?? el.getAttribute('data-testid') ?? el.id}`;
/** Where these stand, from the top left corner of `from`, to half a pixel. */
const placesOf = (elements: readonly Element[], from: Element) => elements.map((el, i) => {
  const [r, o] = [el.getBoundingClientRect(), from.getBoundingClientRect()];
  return `${i} ${nameOf(el)}: ${[r.left - o.left, r.top - o.top, r.width, r.height].map(half).join(' ')}`;
});
const runsOver = (root: Element) => [...root.querySelectorAll('*')]
  .filter((el) => !el.closest('.sr-only') && el.getBoundingClientRect().right > root.getBoundingClientRect().right + 0.5).map((el) => `${nameOf(el)} ${el.textContent?.slice(0, 40)}`);
const wrap = (locale: Locale, node: React.ReactNode) => (
  <NextIntlClientProvider locale={locale} timeZone="Asia/Kuala_Lumpur" messages={fillOrganisationCatalog(RAW[locale], ORGANISATION_NAME_DEFAULTS[locale]) as never}>{node}</NextIntlClientProvider>
);
async function atWidth(width: Width, height = 900) {
  await page.viewport(width, height);
  document.documentElement.setAttribute('data-ui-theme', 'atelier');
  document.body.style.margin = '0';
}

/** Application Rules with its Application Fields open, as wide as the application's frame leaves it. */
async function openCard(locale: Locale, width: Width, options = reasons([]), setting: 'required' | 'optional' = 'optional') {
  await atWidth(width);
  const save = vi.fn(async () => ({ ok: true as const, saved: 1 }));
  render(wrap(locale,
    <main data-testid="main" style={{ boxSizing: 'border-box', width: width === 1360 ? 1112 : width, padding: width === 375 ? '0 16px' : '0 32px' }}>
      <LeaveTypeTabs
        type={replacementLeaveType({ id: '0aaaaaaa-0000-4000-8000-0000df384f3d', name: 'Compassionate Leave', code: 'COMPASSION_FIC', role: null, employeeRemarkRequired: setting === 'required', reasonOptions: options })}
        sweep={{ leaveTypeName: 'Compassionate Leave', annualSwitch: 'on', otherAnnualLeaveTypeNames: [], earnedMethods: [], refusal: null, needsConfirming: false, notInUse: false }}
        checkNoBalanceAction={async () => ({ ok: true, employees: 0 })} view="application" leaveReasonsHref="/admin/leave-config/reasons"
        updateTypeAction={noop} setTypeRulesAction={noop} saveTabAction={save} />
    </main>));
  await document.fonts.ready;
  act(() => screen.getByTestId('step1-application-fields').querySelector('summary')!.click());
  await frames();
  return { main: screen.getByTestId('main'), save };
}
const radio = (setting: string) => document.querySelector<HTMLInputElement>(`input[name="leaveReasonSetting"][value="${setting}"]`)!;
const search = () => screen.getByTestId('leave-reason-setting').querySelector<HTMLInputElement>('[role="combobox"]')!;
const list = () => screen.getByTestId('leave-reason-setting').querySelector<HTMLElement>('[role="listbox"]');
const option = (name: string) => [...list()!.querySelectorAll<HTMLElement>('[role="option"]')].find((el) => el.textContent === name)!;
const press = async (el: Element) => { await userEvent.click(el); await frames(); };
/** Every field, name, link and button of the tab, but not what is chosen (the tags), what is unseen (also the settings of a choice that
 *  is off, acf8325b), or the open list. */
const parts = (main: HTMLElement) => [...main.querySelectorAll('summary,legend,label,p,a,input:not([type="hidden"]),select,textarea,button')]
  .filter((el) => !el.closest('[aria-hidden="true"],[hidden],[data-testid="leave-reason-tags"] li,[data-testid="leave-reason-status"],[data-testid="tab-save-bar"]') && !list()?.parentElement!.contains(el));

describe('the setting holds still', () => {
  it.each(EVERYWHERE)('%s at %i pixels', async (locale, width) => {
    const { main, save } = await openCard(locale, width);
    const line = screen.getByTestId('leave-reason-status'), all = [...parts(main), line];
    const start = placesOf(all, main);
    const still = (when: string) => expect(placesOf(all, main), when).toEqual(start);
    // The two settings draw the same: with nothing ticked, not even what stands below moves.
    for (const setting of ['required', 'optional', 'required', 'optional', 'required']) {
      // By keyboard: not every browser gives a radio the focus when it is clicked.
      act(() => radio(setting).focus());
      await userEvent.keyboard(' ');
      await frames();
      expect(radio(setting).checked).toBe(true);
      still(setting);
      expect(document.activeElement).toBe(radio(setting));
      expect(runsOver(main), setting).toEqual([]);
    }
    await press([...screen.getByTestId('tab-save-bar').querySelectorAll('button')].at(-1)!);
    await waitFor(() => expect(search().getAttribute('aria-invalid')).toBe('true'));
    expect(save).not.toHaveBeenCalled();
    still('refused, with none ticked');
    await press(search());
    still('the list is open');

    // The tags grow downwards: from the box and its line up, nothing moves whatever is ticked, searched or taken away.
    const above = all.filter((el) => el === line || el.compareDocumentPosition(line) & Node.DOCUMENT_POSITION_FOLLOWING);
    expect(above, 'non-vacuous').toEqual(expect.arrayContaining([search(), radio('required'), radio('optional'), line]));
    const before = placesOf(above, main);
    const stays = (when: string) => expect(placesOf(above, main), when).toEqual(before);
    for (const name of ['Wedding', 'Funeral', 'Medical appointment']) {
      await press(option(name));
      stays(`${name} ticked`);
      expect(document.activeElement, 'the focus stays in the search box').toBe(search());
    }
    await userEvent.keyboard('fam');
    await frames();
    stays('searching');
    await userEvent.keyboard('{Enter}{Escape}');
    await frames();
    expect(list()).toBeNull();
    stays('ticked by keyboard, and closed');
    await press(document.querySelector(`[data-remove-reason="${idOf('Funeral')}"]`)!);
    stays('one taken away');
    expect(document.querySelectorAll('[data-remove-reason]')).toHaveLength(3);
    // With the same ticks, the other setting moves nothing on the page.
    const ticked = placesOf([...all, screen.getByTestId('leave-reason-tags')], main);
    for (const setting of ['optional', 'required']) {
      await press(radio(setting));
      expect(placesOf([...all, screen.getByTestId('leave-reason-tags')], main), `${setting}, with three ticked`).toEqual(ticked);
    }
    expect(runsOver(main)).toEqual([]);
  }, 60_000);

  it.each(EVERYWHERE)('the box stands straight under its label with none, one and twelve ticked, %s at %i pixels', async (locale, width) => {
    const twelve = Array.from({ length: 12 }, (_, i) => `Fictional reason number ${i + 1}`);
    const gaps: number[] = [];
    for (const setting of ['required', 'optional'] as const) for (const ticked of [0, 1, 12]) {
      const { main } = await openCard(locale, width, reasons(twelve.slice(0, ticked), twelve), setting);
      const [label, box, line] = [document.querySelector(`label[for="${CSS.escape(search().id)}"]`)!, search(), screen.getByTestId('leave-reason-status')].map((el) => el.getBoundingClientRect());
      gaps.push(half(box!.top - label!.bottom));
      const tags = screen.queryByTestId('leave-reason-tags');
      expect(tags?.querySelectorAll('li').length ?? 0).toBe(ticked);
      if (tags) {
        expect(tags.getBoundingClientRect().top, 'under the line, which is under the box').toBeGreaterThanOrEqual(line!.bottom);
        expect(tags.scrollHeight, 'every tag is on the page').toBeLessThanOrEqual(tags.clientHeight + 1);
      }
      expect(line!.top).toBeGreaterThanOrEqual(box!.bottom);
      expect(runsOver(main), `${setting}, ${ticked}`).toEqual([]);
      cleanup();
    }
    expect(gaps, 'the same small distance, whatever is ticked').toEqual(gaps.map(() => gaps[0]));
    expect(gaps[0]).toBeGreaterThanOrEqual(0);
    expect(gaps[0]).toBeLessThanOrEqual(8);
  }, 60_000);
});

describe('the list of reasons', () => {
  const LONG = 'Fictional reason with a name as long as a name can be, to accompany a member of the family abroad, ok';
  const MANY = [...Array.from({ length: 59 }, (_, i) => `Fictional reason ${String(i + 1).padStart(2, '0')}`), LONG];

  it.each(WIDTHS)('at %i pixels, with sixty reasons: on the screen, inside the page, and a tag for each that is ticked', async (width) => {
    const { main } = await openCard('en', width, reasons([], MANY), 'required');
    await press(search());
    const box = list()!.parentElement!.getBoundingClientRect();
    expect(box.top).toBeGreaterThanOrEqual(0);
    expect(box.bottom).toBeLessThanOrEqual(window.innerHeight);
    expect(list()!.parentElement!.scrollHeight, 'it scrolls').toBeGreaterThan(list()!.parentElement!.clientHeight);
    expect(runsOver(main)).toEqual([]);
    // By keyboard to the last one, which is brought into view.
    await userEvent.keyboard('{ArrowUp}');
    await frames();
    const [end, frame] = [option(LONG).getBoundingClientRect(), list()!.parentElement!.getBoundingClientRect()];
    expect(end.bottom).toBeLessThanOrEqual(frame.bottom + 1);
    expect(end.top).toBeGreaterThanOrEqual(frame.top - 1);
    await userEvent.keyboard('{Enter}{Escape}');
    await frames();
    cleanup();

    const { main: full } = await openCard('en', width, reasons(MANY, MANY), 'required');
    const ticked = screen.getByTestId('leave-reason-tags');
    expect(ticked.querySelectorAll('li')).toHaveLength(60);
    expect(ticked.scrollHeight, 'none of them is scrolled out of sight').toBeLessThanOrEqual(ticked.clientHeight + 1);
    expect(runsOver(full)).toEqual([]);
  });

  it('on a phone a cross and a line of the list are big enough for a finger', async () => {
    await openCard('en', 375, reasons(['Funeral']), 'required');
    await press(search());
    for (const el of [document.querySelector('[data-remove-reason]')!, option('Wedding'), search()]) expect(el.getBoundingClientRect().height, nameOf(el)).toBeGreaterThanOrEqual(43.5);
    expect(document.querySelector('[data-remove-reason]')!.getBoundingClientRect().width).toBeGreaterThanOrEqual(43.5);
  });

  it.each(WIDTHS)('at %i pixels it opens upwards where there is no room below', async (width) => {
    const { main } = await openCard('en', width, reasons([], MANY), 'required');
    await atWidth(width, 420);
    search().scrollIntoView({ block: 'end' });
    window.scrollBy(0, 60);
    await frames();
    await press(search());
    const box = list()!.parentElement!.getBoundingClientRect();
    expect(box.top).toBeGreaterThanOrEqual(0);
    expect(box.bottom).toBeLessThanOrEqual(window.innerHeight);
    expect(runsOver(main)).toEqual([]);
  });
});

const rule = (setting: LeaveReasonRule['setting'], ...ticked: string[]): LeaveReasonRule => ({ setting, reasonIds: ticked.map(idOf) });
const TYPES: LeaveTypeOption[] = [
  { id: 'annual', label: 'Annual Leave', code: 'ANNUAL', durations: null, offer: { kind: 'days', days: 8.5 }, reasonRule: rule('optional') },
  { id: 'compassionate', label: 'Compassionate Leave', code: 'CPL', durations: null, offer: { kind: 'days', days: 3 }, reasonRule: rule('required', 'Family emergency', 'Funeral') },
  { id: 'training', label: 'Training Leave', code: 'TRN', durations: null, offer: { kind: 'days', days: 5 }, reasonRule: rule('required', 'Study or exam') },
  { id: 'sick', label: 'Sick Leave', code: 'SICK', durations: null, offer: { kind: 'days', days: 14 }, reasonRule: rule('optional', 'Medical appointment') },
];
const ACTIVE = NAMES.map((name) => ({ id: idOf(name), name }));
const PREVIEW = { days: 2, balanceAvailable: 8, balanceAfter: 6, hasHalfScheduleDate: false, isEmergencySplit: false };
const SUMMARY = { pending: 0, taken: 0, balance: 8, available: 8 };
const OPENING: LeaveResubmissionOpening = {
  originalId: '3f9a1c2b-1111-4111-8111-111111111111', reference: '3F9A1C2B', employmentId: 'own', types: TYPES, replacementCredits: null, was: { start: 'Was 28-Dec-2026', end: 'Was 29-Dec-2026' },
  reasons: ACTIVE, reason: 'Funeral', remark: '', document: null, notes: { type: null, splitTypes: null, duration: null, dates: null, reason: null, document: null },
  values: { typeId: 'annual', durationType: 'full_day', startDate: '2026-12-28', endDate: '2026-12-29', halfDayEdge: null, fromTime: '', toTime: '', eventDate: '', confinementDate: '', survivingChildren: '',
    preview: PREVIEW, summary: SUMMARY, emergencySplits: false },
};
const FORMS = {
  'Apply for Leave': () => (
    <RequestLeaveDialog types={TYPES} startDefault="2026-12-28" endDefault="2026-12-29" ownEmploymentId="own" submitAction={vi.fn() as never} previewAction={async () => PREVIEW} summaryAction={async () => SUMMARY} reasons={ACTIVE} />
  ),
  'Edit an application': () => (
    <EditLeaveDialog leaveRequestId="request" types={TYPES.map(({ id, label, code, durations, offer, reasonRule }) => ({ id, label, code, durations, offer, reasonRule }))} reasons={ACTIVE} submitAction={noop}
      current={{ leaveTypeId: 'annual', durationType: 'full_day', startDate: '2026-12-28', endDate: '2026-12-29', reason: 'Funeral', employeeRemark: null }} />
  ),
  'Edit & Resubmit': () => (
    <ResubmitLeaveDialog originalId={OPENING.originalId} reference={OPENING.reference} returnContext="" ended={{ status: 'rejected', on: '16-Dec-2026', reason: 'Year-end stock count.' }}
      formAction={async () => ({ opening: OPENING })} submitAction={vi.fn() as never} previewAction={async () => PREVIEW} summaryAction={async () => SUMMARY} />
  ),
} as const;
type Form = keyof typeof FORMS;
async function openForm(form: Form, locale: Locale, width: Width) {
  await atWidth(width);
  render(wrap(locale, FORMS[form]()));
  act(() => screen.getByRole('button').click());
  const dialog = await screen.findByRole('dialog');
  await document.fonts.ready;
  await settled(dialog);
  return dialog;
}
/** The figures have been answered for the leave type that is chosen (the edit form has none). */
const settled = async (dialog: HTMLElement) => {
  await waitFor(() => { const total = dialog.querySelector('[data-testid="leave-total"]'); if (total) expect([total.getAttribute('aria-busy'), /2/.test(total.textContent!)]).toEqual(['false', true]); });
  await frames();
};
const typeBox = () => document.querySelector<HTMLElement>('[data-testid="leave-type-field"] [role="combobox"]')!;
const chooseType = async (dialog: HTMLElement, id: string) => {
  await act(async () => typeBox().click());
  await waitFor(() => expect(document.querySelector(`[role="listbox"] [data-value="${id}"]`)).toBeTruthy());
  await act(async () => document.querySelector<HTMLElement>(`[role="listbox"] [data-value="${id}"]`)!.click());
  await settled(dialog);
};
const reasonBox = () => document.querySelector<HTMLSelectElement>('[data-testid="leave-reason-select"]');

describe('the application forms hold still when the leave type changes', () => {
  it.each((Object.keys(FORMS) as Form[]).flatMap((form) => EVERYWHERE.map((where) => [form, ...where] as const)))('%s, %s at %i pixels', async (form, locale, width) => {
    const dialog = await openForm(form, locale, width);
    const above = [...dialog.querySelectorAll('input:not([type="hidden"]),select,[role="combobox"]')].filter((el) => el.compareDocumentPosition(reasonBox()!) & Node.DOCUMENT_POSITION_FOLLOWING);
    expect(above).toEqual(expect.arrayContaining(['startDate', 'endDate'].map((name) => dialog.querySelector(`input[name="${name}"]`)).concat(typeBox())));
    const [before, reason] = [placesOf(above, dialog), placesOf([reasonBox()!], dialog)];
    for (const id of ['compassionate', 'training', 'sick', 'compassionate', 'annual']) {
      await chooseType(dialog, id);
      expect(placesOf(above, dialog), `${id}: what stands above the reason`).toEqual(before);
      expect(placesOf([reasonBox()!], dialog), `${id}: the reason itself`).toEqual(reason);
      expect(runsOver(dialog), id).toEqual([]);
    }
  }, 60_000);
});

/** The screens as the real engine draws them, printed once for whoever compares them with the approved pictures. */
describe('the pictures', () => {
  const shot = async (name: string, element: HTMLElement) => {
    const image = await page.screenshot({ element, path: `../.vitest-attachments/df384f3d-${name}.png`, animations: 'disabled', scale: 'css', base64: true });
    console.info('LEAVE_TYPE_REASONS_PREVIEW ' + JSON.stringify({ name: `df384f3d-${name}`, png: image.base64 }));
  };
  const PLACES = (['en', 'ta'] as const).flatMap((locale) => WIDTHS.map((width) => [locale, width] as const));

  it.each(PLACES)('the setting, %s at %i pixels', async (locale, width) => {
    const { main } = await openCard(locale, width, reasons(['Family emergency', 'Funeral']), 'required');
    const fold = screen.getByTestId('step1-application-fields');
    // The whole tab at once, so no part of a picture is off the screen.
    await atWidth(width, Math.ceil(main.getBoundingClientRect().height) + 200);
    await shot(`setting-required-${width}-${locale}`, fold);
    await press(search());
    await shot(`setting-list-${width}-${locale}`, main);
    await userEvent.keyboard('{Escape}');
    for (const button of [idOf('Family emergency'), idOf('Funeral')]) await press(document.querySelector(`[data-remove-reason="${button}"]`)!);
    await press([...screen.getByTestId('tab-save-bar').querySelectorAll('button')].at(-1)!);
    await waitFor(() => expect(search().getAttribute('aria-invalid')).toBe('true'));
    await shot(`setting-refused-${width}-${locale}`, fold);
    await press(radio('optional'));
    await shot(`setting-optional-all-${width}-${locale}`, fold);
    await press(search());
    await press(option('Wedding'));
    await userEvent.keyboard('{Escape}');
    await frames();
    await shot(`setting-optional-chosen-${width}-${locale}`, fold);
  }, 60_000);

  it.each(PLACES)('Apply for Leave, %s at %i pixels', async (locale, width) => {
    const dialog = await openForm('Apply for Leave', locale, width);
    for (const [name, id] of [['optional', 'annual'], ['required', 'compassionate'], ['optional-chosen', 'sick']] as const) {
      if (id !== 'annual') await chooseType(dialog, id);
      await shot(`form-${name}-${width}-${locale}`, dialog);
    }
  }, 60_000);
});
