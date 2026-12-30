/**
 * Board 54667f1a (owner-approved plan, points 2 to 4) — APPLICATION LIMITS AND THE NOTICE CARD, rendered.
 *
 *   · the table says which durations each minimum allows, and the row of the minimum being typed is marked: with a tick and
 *     bold words, not colour alone, as `aria-current`, and in words for whoever cannot see the table. What the table says is
 *     what the services allow (lib/leave-durations.ts);
 *   · a figure that cannot be saved marks no row; a leave type that kept its durations says so, and marks one once another
 *     minimum is typed;
 *   · the names of the two maximums (D5, D6), each field with a name of its own, in the order they are read;
 *   · "Offer Emergency Leave when the notice is too short" is a box in the notice card: drawn only where there is an active
 *     Emergency Leave type, never on Emergency Leave itself, worked with the keyboard, and posted with its own marker;
 *   · the four removed sections and their fields are on neither tab, in six languages with no missing message.
 * That nothing moves is measured in test/leave-policy-holds-still-4a310717.browser.test.tsx. Harness as in
 * test/0a9934e0-step1-rules.dom.test.tsx (shipping catalogues, onError collected). Fictional data only.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';

vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn(), prefetch: vi.fn(), back: vi.fn(), forward: vi.fn() }),
}));

import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import vi_ from '../messages/vi.json';
import zh from '../messages/zh.json';
import { LeaveTypeTabs, type LeaveTypeTabsData } from '../app/admin/leave-config/types/leave-type-tabs';
import type { SaveLeaveTypeTab } from '../app/admin/leave-config/types/tab-save';
import { allowedLeaveDurations, storedDurationsFor } from '../lib/leave-durations';
import { nothingChanges, workflowField } from './helpers/approval-workflow-field';
import { replacementLeaveType } from './helpers/follow-rl-credit-screens';

const CATALOGUES = { en, ms, ta, th, vi: vi_, zh } as const;
type Locale = keyof typeof CATALOGUES;
const LOCALES = Object.keys(CATALOGUES) as Locale[];
const words = (locale: Locale) => CATALOGUES[locale].admin as unknown as typeof en.admin;
const R = en.admin.leaveConfigTypes.step1Rules;
const L = en.admin.leave;
const C = L.conditionStep;
const noop = () => {};

afterEach(cleanup);

function mount(over: Partial<LeaveTypeTabsData> = {}, locale: Locale = 'en', view: 'policy' | 'application' = 'application') {
  const errors: string[] = [];
  const saveTab = vi.fn<SaveLeaveTypeTab>(async (input) => ({ ok: true, saved: input.cards.length }));
  const { container } = render(
    <NextIntlClientProvider locale={locale} timeZone="Asia/Kuala_Lumpur" messages={CATALOGUES[locale]} onError={(e) => { errors.push(e.message); }}>
      <LeaveTypeTabs
        type={replacementLeaveType({ id: '0aaaaaaa-0000-4000-8000-000054667f1a', name: 'Fictional Family Leave', code: 'FAMILY_FIC', role: null, ...over })}
        sweep={{ leaveTypeName: 'Fictional Family Leave', annualSwitch: 'on', otherAnnualLeaveTypeNames: [], earnedMethods: [], refusal: null, needsConfirming: false, notInUse: false }}
        checkNoBalanceAction={async () => ({ ok: true, employees: 0 })}
        approvalWorkflow={workflowField()}
        checkWorkflowAction={nothingChanges}
        view={view}
        updateTypeAction={noop}
        setTypeRulesAction={noop}
        saveTabAction={saveTab}
      />
    </NextIntlClientProvider>,
  );
  return { container, errors, saveTab };
}

const limits = () => screen.getByTestId('step1-application-limits');
const minimumField = (name: string = R.minDaysLabel) => within(limits()).getByRole('spinbutton', { name }) as HTMLInputElement;
const rowOf = (key: string) => limits().querySelector(`[data-minimum-row="${key}"]`) as HTMLTableRowElement;
/** The rows that are marked, each way the mark is made: for a screen reader, by the tick, and by the weight of the words. */
const marked = () => {
  const rows = [...limits().querySelectorAll<HTMLTableRowElement>('[data-minimum-row]')];
  const by = (on: (row: HTMLTableRowElement) => boolean) => rows.filter(on).map((row) => row.dataset.minimumRow);
  const ways = [
    by((row) => row.getAttribute('aria-current') === 'true'),
    by((row) => !row.querySelector('svg')!.classList.contains('invisible')),
    by((row) => row.querySelectorAll('.font-semibold').length === 2),
  ];
  expect(ways[1], 'the tick').toEqual(ways[0]);
  expect(ways[2], 'the weight').toEqual(ways[0]);
  return ways[0];
};
const said = () => screen.getByTestId('minimum-choice').textContent;

async function save(user: ReturnType<typeof userEvent.setup>, saveTab: ReturnType<typeof mount>['saveTab']) {
  const button = within(screen.getByTestId('tab-save-bar')).getByRole('button', { name: L.save }) as HTMLButtonElement;
  await waitFor(() => expect(button.disabled).toBe(false));
  await user.click(button);
  await waitFor(() => expect(saveTab).toHaveBeenCalledTimes(1));
  return saveTab.mock.calls[0][0].cards.map((card) => ('entries' in card ? Object.fromEntries(card.entries) : {}));
}

describe('54667f1a · what employees can choose for each minimum', () => {
  it('has a row for each kind of minimum, and says what the services allow', () => {
    mount();
    const table = within(limits()).getByRole('table', { name: R.choiceCaption });
    expect(within(table).getAllByRole('columnheader').map((th_) => th_.textContent)).toEqual([R.choiceMinimum, R.choiceDurations]);
    expect(within(table).getAllByRole('rowheader').map((th_) => th_.textContent)).toEqual([R.choiceRow.full, R.choiceRow.half, R.choiceRow.hours]);
    for (const [key, min] of [['full', '1.00'], ['half', '0.50'], ['hours', null]] as const) {
      const allowed = allowedLeaveDurations({ minDaysPerApplication: min, durations: storedDurationsFor(min) });
      expect(rowOf(key).dataset.allows, key).toBe(['full_day', ...(allowed ?? [])].join(' '));
      expect(within(rowOf(key)).getByRole('cell').textContent, key).toBe(R.choice[key]);
    }
  });

  it('marks the row of the minimum while it is typed, and says it; what cannot be saved marks none', async () => {
    const user = userEvent.setup();
    mount({ minDaysPerApplication: 1 });
    expect([minimumField().value, marked(), said()]).toEqual(['1.00', ['full'], `Employees can choose: ${R.choice.full}`]);
    expect(screen.getByTestId('minimum-choice').getAttribute('role')).toBe('status');
    expect(minimumField().getAttribute('aria-describedby')!.split(' ')).toContain(screen.getByTestId('minimum-choice').id);
    for (const [typed, row] of [['0.5', 'half'], ['2', 'full'], ['1.5', 'full'], ['0.3', null], ['0.75', null], ['0', null]] as const) {
      await user.clear(minimumField());
      expect(marked(), 'blank').toEqual(['hours']);
      await user.type(minimumField(), typed);
      expect(marked(), typed).toEqual(row ? [row] : []);
      expect(said(), typed).toBe(row ? `Employees can choose: ${R.choice[row]}` : '');
    }
  });

  it('a leave type that kept its durations says which, and marks a row once another minimum is typed', async () => {
    const user = userEvent.setup();
    mount({ minDaysPerApplication: 1, keptDurations: ['half_day_am'] });
    const note = `This leave type keeps what employees could already choose: ${L.duration_full_day}, ${L.duration_half_day_am}. Save another minimum to use the table below.`;
    expect(screen.getByTestId('kept-durations').textContent).toBe(note);
    expect([marked(), said()]).toEqual([[], '']);
    await user.clear(minimumField());
    await user.type(minimumField(), '0.5');
    expect(marked()).toEqual(['half']);
    expect(screen.getByTestId('kept-durations').textContent, 'the note stays until it is saved: nothing jumps').toBe(note);
    await user.clear(minimumField());
    await user.type(minimumField(), '1');
    expect(marked(), 'the stored minimum again').toEqual([]);
    cleanup();
    // Kept, with no minimum at all: a blank field is what is stored.
    mount({ minDaysPerApplication: null, keptDurations: ['hourly'] });
    expect(marked()).toEqual([]);
    cleanup();
    mount({ minDaysPerApplication: 1 });
    expect(screen.queryByTestId('kept-durations')).toBeNull();
  });

  it('the three limits are named, in the order they are read, and one form posts them with what the page said', async () => {
    const user = userEvent.setup();
    const { saveTab } = mount({ minDaysPerApplication: 1 });
    expect([L.conditionStep.maxConsecutiveLabel, L.conditionStep.applicationLimitYearLabel]).toEqual(['Maximum consecutive leave', 'Maximum days per leave year']);
    // acf8325b — a maximum is Unlimited or Limited, and Limited shows its figure and what it counts.
    const names = [R.minDaysLabel, C.maxConsecutiveLabel, C.applicationLimitYearLabel];
    const named = [...limits().querySelectorAll('h4, label')].map((el) => el.textContent!);
    expect(names.map((name) => named.indexOf(name)), 'each once, in this order').toEqual(names.map((name) => named.lastIndexOf(name)).sort((a, b) => a - b));
    expect(within(limits()).getAllByRole('spinbutton'), 'only the minimum asks for a figure').toEqual([minimumField()]);
    const consecutive = within(within(limits()).getByRole('radiogroup', { name: C.maxConsecutiveLabel }));
    expect(consecutive.getAllByRole('radio').map((radio) => [radio.closest('label')!.textContent, (radio as HTMLInputElement).checked])).toEqual([[C.limitUnlimited, true], [C.limitLimited, false]]);
    await user.clear(minimumField());
    await user.type(minimumField(), '0.5');
    await user.click(consecutive.getByRole('radio', { name: C.limitLimited }));
    await user.type(within(limits()).getByRole('spinbutton', { name: C.maxConsecutiveMaxLabel }), '5');
    const [posted, ...more] = await save(user, saveTab);
    expect(more).toEqual([]);
    // user-event sets a number field to the bare number; a browser posts what the field shows, 0.50 and 5.00.
    expect(posted).toMatchObject({ minDays: '1', minDaysDurations: '1', minDaysPerApplication: '0.5', maxConsecutive: '1', maxConsecutiveDays: '5', maxConsecutiveUnit: 'calendar_days', applicationLimits: '1', maxDaysPerLeaveYear: '' });
    for (const gone of ['duration', 'durations', 'maxConsecutiveMode', 'duplicatePolicy']) expect(posted, gone).not.toHaveProperty(gone);
  });
});

describe('54667f1a · Offer Emergency Leave when the notice is too short', () => {
  const box = () => screen.queryByRole('checkbox', { name: L.offerEmergencyLabel }) as HTMLInputElement | null;

  it('is a box in the notice card, as it is stored, worked with the keyboard and posted with its marker', async () => {
    for (const [stored, posted] of [[false, { offerEmergencyShown: '1', offerEmergencyLeave: 'on' }], [true, { offerEmergencyShown: '1' }]] as const) {
      const user = userEvent.setup();
      const { saveTab } = mount({ offersEmergencyLeave: stored, minAdvanceDays: 3, minAdvanceDayType: 'calendar_days' });
      const card = screen.getByTestId('step1-minimum-notice');
      expect(card.contains(box())).toBe(true);
      expect(box()!.checked).toBe(stored);
      // From the figure through the kind of day to the box, and Space ticks it.
      (card.querySelector('input[name="minAdvanceDays"]') as HTMLInputElement).focus();
      await user.tab();
      await user.tab();
      expect(document.activeElement).toBe(box());
      await user.keyboard(' ');
      expect(box()!.checked).toBe(!stored);
      const [entries, ...more] = await save(user, saveTab);
      expect(more).toEqual([]);
      expect(entries).toMatchObject({ minAdvance: '1', minAdvanceDays: '3', ...posted });
      if (stored) expect(entries, 'an unticked box posts no value').not.toHaveProperty('offerEmergencyLeave');
      cleanup();
    }
  });

  it('is not drawn without an active Emergency Leave type, and the card posts no marker for it', async () => {
    const user = userEvent.setup();
    const { saveTab, container } = mount({ offersEmergencyLeave: null, minAdvanceDays: 3 });
    expect(box()).toBeNull();
    const days = container.querySelector('input[name="minAdvanceDays"]') as HTMLInputElement;
    await user.clear(days);
    await user.type(days, '5');
    const [entries] = await save(user, saveTab);
    expect(entries).toMatchObject({ minAdvance: '1', minAdvanceDays: '5' });
    for (const field of ['offerEmergencyShown', 'offerEmergencyLeave']) expect(entries).not.toHaveProperty(field);
  });

  it('is never on Emergency Leave itself, by its role or by its seeded code, whatever the page is given', () => {
    for (const over of [{ role: 'emergency', code: 'EL_FIC' }, { role: null, code: 'EMERGENCY' }]) {
      const { container } = mount({ ...over, offersEmergencyLeave: true });
      expect(box(), JSON.stringify(over)).toBeNull();
      expect(container.querySelector('[name="offerEmergencyShown"]')).toBeNull();
      expect(screen.getByTestId('minimum-emergency').textContent).toBe(R.minDaysEmergency);
      cleanup();
    }
  });
});

describe('54667f1a · in every language', () => {
  it.each(LOCALES)('%s — both tabs are complete, and the removed sections are on neither', (locale) => {
    const w = words(locale);
    const application = mount({ minDaysPerApplication: 0.5, keptDurations: null, offersEmergencyLeave: true }, locale);
    expect(minimumField(w.leaveConfigTypes.step1Rules.minDaysLabel).value).toBe('0.50');
    expect(rowOf('half').textContent).toContain(w.leaveConfigTypes.step1Rules.choice.half);
    expect(said()).toBe(w.leaveConfigTypes.step1Rules.choiceNow.replace('{list}', w.leaveConfigTypes.step1Rules.choice.half));
    expect(screen.getByRole('checkbox', { name: w.leave.offerEmergencyLabel })).toBeTruthy();
    for (const testId of ['step1-allowed-durations', 'step1-duplicate-applications', 'policy-balance-source']) expect(screen.queryByTestId(testId), testId).toBeNull();
    const REMOVED = '[name="durations"],[name="duration"],[name="overrideRules"],[name="duplicatePolicy"],[name="duplicateApplicationPolicy"],[name="balanceSource"],[name="balanceSourceTypeId"]';
    expect(application.container.querySelector(REMOVED)).toBeNull();
    expect(application.errors).toEqual([]);
    cleanup();
    const policy = mount({}, locale, 'policy');
    expect(screen.getByTestId('policy-unpaid-leave')).toBeTruthy();
    expect(screen.queryByTestId('policy-balance-source')).toBeNull();
    expect(policy.container.querySelector(REMOVED)).toBeNull();
    expect(policy.errors).toEqual([]);
    if (locale === 'en') return;
    // Translated, not copied.
    const own = [w.leave.offerEmergencyLabel, w.leaveConfigTypes.step1Rules.choice.hours, w.leaveConfigTypes.step1Rules.choiceNow, w.leaveConfigTypes.step1Rules.keptDurations, w.leaveConfigTypes.saveBar.pageChanged];
    const english = [L.offerEmergencyLabel, R.choice.hours, R.choiceNow, R.keptDurations, en.admin.leaveConfigTypes.saveBar.pageChanged];
    own.forEach((text, i) => expect(text, english[i]).not.toBe(english[i]));
  });
});
