/**
 * Board acf8325b — APPLICATION RULES SHOWS A SETTING ONLY WHEN IT IS NEEDED, rendered and worked the way HR does.
 *
 *   · WHAT IS SENT: for every list of steps in helpers/application-rules-posts-acf8325b.ts the page sends what the page before the
 *     change sent, field by field, except what `postedNow` names. What it stores is test/application-rules-save-acf8325b.test.ts.
 *   · WHAT STAYS AS IT WAS: Minimum Advance Notice, Backdated leave and Leave Duration Calculation, their greyed-out settings
 *     included, are the same markup as before, in six languages.
 *   · WHAT IS SHOWN: only the settings of the choice that was made; what was typed is there again when the choice is switched back;
 *     Discard Changes and a save bring what is stored; a hidden figure that cannot be saved does not stop a save.
 *
 * What moves on the screen is test/application-rules-when-needed-acf8325b.browser.test.tsx. Fictional data only.
 */
import { createHash } from 'node:crypto';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/admin/leave-config/types',
  useSearchParams: () => new URLSearchParams(),
}));

import en from '../messages/en.json';
import type { LeaveTypeTabsData } from '../app/admin/leave-config/types/leave-type-tabs';
import type { SaveLeaveTypeTab } from '../app/admin/leave-config/types/tab-save';
import before from './fixtures/application-rules-before-acf8325b.json';
import { CATALOGUES, DRAWN_FOR, LOCALES, UNTOUCHED, barButton, doStep, field, fill, mountRules, pressSave, ruleType, sentFor, untouchedMarkup, type Locale } from './helpers/application-rules-acf8325b';
import { BASES, CASES, KINDS, asRecord, postedNow, type Sent, type Step } from './helpers/application-rules-posts-acf8325b';

afterEach(cleanup);
const L = en.admin.leave, C = L.conditionStep, R = en.admin.leaveConfigTypes.step1Rules;
const BEFORE = before.sent as unknown as Record<string, Sent>;

describe('acf8325b · what the page sends', () => {
  it.each(Object.entries(CASES))('%s', async (name, c) => {
    const { sent, errors } = await sentFor(c);
    expect(errors).toEqual([]);
    expect(BEFORE[name], 'recorded from the page before the change').toBeTruthy();
    expect(asRecord(sent)).toEqual(asRecord(postedNow(BEFORE[name]!, c.base)));
  });
});

/** 559b2b0e gave one setting of Minimum Advance Notice another name. The recording has the name it had; nothing else may differ. */
const NAME_BEFORE_559B2B0E: Record<Locale, string> = {
  en: 'Offer Emergency Leave when the notice is too short',
  ms: 'Tawarkan Cuti Kecemasan apabila notis terlalu singkat',
  ta: 'முன்னறிவிப்பு போதாதபோது அவசர விடுப்பை வழங்கவும்',
  th: 'เสนอการลาฉุกเฉินเมื่อแจ้งล่วงหน้าไม่พอ',
  vi: 'Đề nghị Nghỉ khẩn cấp khi báo trước quá ngắn',
  zh: '提前通知不足时，提供改为紧急假的选项',
};

describe('acf8325b · what is drawn as before', () => {
  it.each(LOCALES)('%s — the notice and the backdating', (locale) => {
    const compared = new Set<string>();
    for (const [name, over] of Object.entries(DRAWN_FOR)) {
      const now = untouchedMarkup(over, locale), then = (before.drawn as Record<string, Record<string, Record<string, string>>>)[locale]![name]!;
      expect(Object.keys(now), name).toEqual(Object.keys(then));
      // Emergency Leave has one of the three, its own notice.
      expect(Object.keys(now).length, name).toBeGreaterThanOrEqual(1);
      for (const [section, drawn] of Object.entries(now)) {
        compared.add(section);
        const markup = drawn.replace(`>${CATALOGUES[locale].admin.leave.offerEmergencyLabel}<`, `>${NAME_BEFORE_559B2B0E[locale]}<`);
        // English is kept whole, so a difference can be read; the other languages by their digest.
        expect(locale === 'en' ? markup : createHash('sha256').update(markup).digest('hex'), `${name}: ${section}`).toBe(then[section]);
      }
      cleanup();
    }
    expect([...compared].sort(), 'each of them was compared').toEqual([...UNTOUCHED].sort());
  });
});

/** The six choices that show settings: how each is switched, what belongs to it, and a value HR types in it. */
const CHOICES = {
  minimum: {
    on: ['minimum', '2'], off: ['minimum', null], fields: ['customMessageMinDays'], stored: ['Take one day or more (fictional).'],
    type: ['minimumMessage', 'Typed and not saved (fictional).'], typed: ['Typed and not saved (fictional).'],
  },
  consecutive: {
    on: ['consecutive', { max: '6' }], off: ['consecutive', null], fields: ['maxConsecutiveDays', 'maxConsecutiveUnit'], stored: ['14.00', 'working_days'],
    type: ['consecutive', { max: '9', counts: 'calendar_days' }], typed: ['9', 'calendar_days'],
  },
  year: {
    on: ['year', { max: '6' }], off: ['year', null], fields: ['maxDaysPerLeaveYear', 'maxDaysPeriod'], stored: ['20.00', 'calendar_year'],
    type: ['year', { max: '30', counts: 'employment' }], typed: ['30', 'employment'],
  },
  attachment: {
    on: ['attachment', 'required'], off: ['attachment', 'optional'], fields: ['mandatoryAfterDays', 'maxFileSizeMb', 'allowedMimeType', 'hrRemarkRequired'], stored: ['2', '5', true, true],
    type: ['document', { after: '7', size: '9', types: ['image/png'], hrRemark: false }], typed: ['7', '9', false, false],
  },
  apply: {
    on: ['apply', true], off: ['apply', null], fields: ['customMessageApplyNotice'], stored: ['Hand over your work first (fictional).'],
    type: ['apply', 'Typed and not saved (fictional).'], typed: ['Typed and not saved (fictional).'],
  },
  cancel: {
    on: ['cancel', {}], off: ['cancel', null], fields: ['cancelNoticeDays', 'cancelApproval', 'cancelNotify'], stored: ['3', 'auto', true],
    type: ['cancel', { notice: '8', approval: 'reapproval', notify: false }], typed: ['8', 'reapproval', false],
  },
} satisfies Record<string, { on: Step; off: Step; fields: string[]; stored: (string | boolean)[]; type: Step; typed: (string | boolean)[] }>;
type Choice = keyof typeof CHOICES;
const CHOICE_KEYS = Object.keys(CHOICES) as Choice[];
const settingsOf = (root: ParentNode, choice: Choice) => field(root, CHOICES[choice].fields[0]!).closest<HTMLFieldSetElement>('fieldset[data-dependent-settings]')!;
const shownIn = (root: ParentNode) => CHOICE_KEYS.filter((choice) => {
  const settings = settingsOf(root, choice);
  // Hidden from the screen, the keyboard and the post, all at once or not at all.
  expect([settings.disabled, settings.dataset.dependentSettings], choice).toEqual([settings.hidden, settings.hidden ? 'hidden' : 'shown']);
  return !settings.hidden;
});
const valuesOf = (root: ParentNode, choice: Choice) => CHOICES[choice].fields.map((name) => {
  const el = field<HTMLInputElement>(root, name);
  return el.type === 'checkbox' ? el.checked : el.value;
});
const allPosted = (root: ParentNode) => [...root.querySelectorAll('form')].flatMap((form) => [...new FormData(form).keys()]);
/** Switches a choice on again without typing: for the minimum, a figure is the switch. */
const switchOn = (user: ReturnType<typeof userEvent.setup>, root: HTMLElement, choice: Choice) => {
  if (choice === 'consecutive' || choice === 'year') return user.click(root.querySelector(`[data-testid="limit-${choice}"] input[type="radio"][value="limited"]`)!);
  return doStep(user, root, CHOICES[choice].on);
};
async function discard(user: ReturnType<typeof userEvent.setup>) {
  await waitFor(() => expect(barButton(L.discardChanges).disabled).toBe(false));
  await user.click(barButton(L.discardChanges));
  await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: L.discardChanges }));
}
/** Time for the cards to compare what they hold: they do it one tick after an edit. */
const compared = () => new Promise((done) => setTimeout(done, 20));
const nothingToSave = async () => { await compared(); expect(barButton(L.save).disabled, 'nothing to save').toBe(true); };

describe('acf8325b · what is shown', () => {
  it('nothing in use: none of the settings; everything in use: all of them, as they are stored', () => {
    const off = mountRules(ruleType(BASES.off));
    expect(shownIn(off.container)).toEqual([]);
    const posted = allPosted(off.container);
    expect(posted.length, 'non-vacuous').toBeGreaterThan(20);
    for (const name of CHOICE_KEYS.flatMap((choice) => CHOICES[choice].fields)) {
      // The two maximums are posted blank, once, by the field that stands in for the hidden one.
      expect(posted.filter((sent) => sent === name), name).toHaveLength(name === 'maxConsecutiveDays' || name === 'maxDaysPerLeaveYear' ? 1 : 0);
    }
    cleanup();
    const on = mountRules(ruleType(BASES.on));
    expect(shownIn(on.container)).toEqual(CHOICE_KEYS);
    for (const choice of CHOICE_KEYS) expect(valuesOf(on.container, choice), choice).toEqual(CHOICES[choice].stored);
    expect(on.container.querySelectorAll('[name="maxConsecutiveDays"], [name="maxDaysPerLeaveYear"]'), 'each maximum is posted once').toHaveLength(2);
  });

  it.each(CHOICE_KEYS)('%s: switching it on shows its settings and no other; off takes them away', async (choice) => {
    const user = userEvent.setup();
    const { container } = mountRules(ruleType(BASES.off));
    await switchOn(user, container, choice);
    expect(shownIn(container)).toEqual([choice]);
    await doStep(user, container, CHOICES[choice].off);
    expect(shownIn(container)).toEqual([]);
    cleanup();
    const on = mountRules(ruleType(BASES.on));
    await doStep(user, on.container, CHOICES[choice].off);
    expect(shownIn(on.container)).toEqual(CHOICE_KEYS.filter((other) => other !== choice));
  });

  it.each(CHOICE_KEYS)('%s: off and on again before saving, what was typed is there; with nothing typed there is nothing to save', async (choice) => {
    const user = userEvent.setup();
    const { container } = mountRules(ruleType(BASES.on));
    const settings = settingsOf(container, choice);
    if (choice !== 'minimum') {
      await doStep(user, container, CHOICES[choice].off);
      await waitFor(() => expect(barButton(L.save).disabled).toBe(false));
      await switchOn(user, container, choice);
      expect(valuesOf(container, choice)).toEqual(CHOICES[choice].stored);
      await nothingToSave();
    }
    await doStep(user, container, CHOICES[choice].type);
    expect(valuesOf(container, choice)).toEqual(CHOICES[choice].typed);
    await doStep(user, container, CHOICES[choice].off);
    await switchOn(user, container, choice);
    expect(valuesOf(container, choice)).toEqual(CHOICES[choice].typed);
    expect(settingsOf(container, choice), 'the same fields, not new ones').toBe(settings);
  });

  it.each(CHOICE_KEYS)('%s: Discard Changes brings back what is stored, switched off or on', async (choice) => {
    const user = userEvent.setup();
    const { container } = mountRules(ruleType(BASES.on));
    await doStep(user, container, CHOICES[choice].type);
    await doStep(user, container, CHOICES[choice].off);
    await discard(user);
    expect(shownIn(container)).toEqual(CHOICE_KEYS);
    expect(valuesOf(container, choice)).toEqual(CHOICES[choice].stored);
    await nothingToSave();
    cleanup();
    const off = mountRules(ruleType(BASES.off));
    await switchOn(user, off.container, choice);
    const opened = valuesOf(off.container, choice);
    await doStep(user, off.container, CHOICES[choice].type);
    expect(valuesOf(off.container, choice)).not.toEqual(opened);
    await discard(user);
    expect(shownIn(off.container)).toEqual([]);
    await nothingToSave();
    // And opened again, there is nothing of what was typed.
    await switchOn(user, off.container, choice);
    expect(valuesOf(off.container, choice)).toEqual(opened);
  });

  it('saved and opened again: what is stored, not what was typed before the choice was switched off', async () => {
    const user = userEvent.setup();
    const { container, save, redraw } = mountRules(ruleType(BASES.on));
    for (const choice of CHOICE_KEYS) {
      await doStep(user, container, CHOICES[choice].type);
      await doStep(user, container, CHOICES[choice].off);
    }
    await pressSave(user, save);
    // What the server stores from that (test/application-rules-save-acf8325b.test.ts).
    redraw(ruleType({
      ...BASES.on, minDaysPerApplication: null, customMessages: { minDaysPerApplication: BASES.on.customMessages.minDaysPerApplication },
      maxConsecutiveDays: null, maxConsecutiveUnit: null, maxDaysPerLeaveYear: null, maxDaysPeriod: null, requiresDocument: false, employeeCancelApproved: false,
    }));
    expect(shownIn(container)).toEqual([]);
    await nothingToSave();
    for (const choice of CHOICE_KEYS) await switchOn(user, container, choice);
    expect(shownIn(container)).toEqual(CHOICE_KEYS);
    expect(valuesOf(container, 'minimum'), 'kept while it was hidden').toEqual(CHOICES.minimum.stored);
    expect(valuesOf(container, 'attachment')).toEqual(CHOICES.attachment.stored);
    expect(valuesOf(container, 'cancel')).toEqual(CHOICES.cancel.stored);
    expect([valuesOf(container, 'consecutive'), valuesOf(container, 'year'), valuesOf(container, 'apply')], 'cleared by the save').toEqual([['', 'calendar_days'], ['', 'leave_year'], ['']]);
  });

  it('a setting that is shown keeps what HR is typing when another card is saved', async () => {
    const user = userEvent.setup();
    const { container, redraw } = mountRules(ruleType(BASES.on));
    await doStep(user, container, CHOICES.cancel.type);
    redraw(ruleType({ ...BASES.on, cancelNoticeDays: 4 }));
    expect(valuesOf(container, 'cancel')).toEqual(CHOICES.cancel.typed);
  });
});

/** Another administrator saves the leave type while HR has the page open. The page is drawn again with what is stored then: its choices,
 *  which it keeps itself, have to follow, or the next save of the card would send "no limit" for a limit that is stored by now. */
describe('acf8325b · what is stored changes while the page is open', () => {
  /** Everything in use, with other values than BASES.on. */
  const OTHERS = {
    ...BASES.on, minDaysPerApplication: 2, customMessages: { minDaysPerApplication: 'Another message (fictional).', applyNotice: 'Another text (fictional).' },
    maxConsecutiveDays: 5, maxConsecutiveUnit: 'calendar_days', maxDaysPerLeaveYear: 6, maxDaysPeriod: 'employment',
    mandatoryAfterDays: 4, maxDocBytes: 8 * 1024 * 1024, allowedMimeTypes: ['image/png'], hrRemarkRequired: false, cancelNoticeDays: 6, cancelAutoApprove: false, cancelNotify: false,
  } satisfies Partial<LeaveTypeTabsData>;
  const OF_OTHERS: Record<Choice, (string | boolean)[]> = {
    minimum: ['Another message (fictional).'], consecutive: ['5.00', 'calendar_days'], year: ['6.00', 'employment'],
    attachment: ['4', '8', false, false], apply: ['Another text (fictional).'], cancel: ['6', 'reapproval', false],
  };

  it('a choice HR has not changed follows it: its settings are there, nothing counts as a change, and changing the minimum sends the stored limits', async () => {
    const user = userEvent.setup();
    const { container, save, redraw } = mountRules(ruleType(BASES.off));
    redraw(ruleType(OTHERS));
    expect(shownIn(container)).toEqual(CHOICE_KEYS);
    for (const choice of CHOICE_KEYS) expect(valuesOf(container, choice), choice).toEqual(OF_OTHERS[choice]);
    expect(field(container, 'minDaysPerApplication').value).toBe('2.00');
    await nothingToSave();
    await doStep(user, container, ['minimum', '3']);
    const sent = await pressSave(user, save);
    expect(sent).toHaveLength(1);
    expect(Object.fromEntries(sent[0]!.entries)).toMatchObject({
      minDaysPerApplication: '3', customMessageMinDays: 'Another message (fictional).',
      maxConsecutiveDays: '5.00', maxConsecutiveUnit: 'calendar_days', maxDaysPerLeaveYear: '6.00', maxDaysPeriod: 'employment',
    });
  });

  it('the attachment became Required: the card of its document rules is in use, and sends the stored rules with what HR changes', async () => {
    const user = userEvent.setup();
    const { container, save, redraw } = mountRules(ruleType(BASES.off));
    // Looked at, and left as it was: that is no change either.
    await user.click(field(container, 'requiresDocumentValue', 'optional'));
    redraw(ruleType(OTHERS));
    expect(field(container, 'requiresDocumentValue', 'required').checked).toBe(true);
    await nothingToSave();
    await doStep(user, container, ['document', { after: '7' }]);
    const sent = await pressSave(user, save);
    expect(sent).toHaveLength(1);
    const entries = sent[0]!.entries.filter(([name]) => name !== 'id' && name !== 'name');
    expect(entries).toEqual([['document', '1'], ['mandatoryAfterDays', '7'], ['maxFileSizeMb', '8'], ['allowedMimeType', 'image/png']]);
  });

  it('another minimum, and then everything switched off: the page follows, and nothing counts as a change', async () => {
    const { container, redraw } = mountRules(ruleType(BASES.on));
    redraw(ruleType(OTHERS));
    expect(shownIn(container)).toEqual(CHOICE_KEYS);
    expect(field(container, 'minDaysPerApplication').value).toBe('2.00');
    await nothingToSave();
    redraw(ruleType(BASES.off));
    expect(shownIn(container)).toEqual([]);
    expect(field(container, 'minDaysPerApplication').value).toBe('');
    await nothingToSave();
  });

  it.each(CHOICE_KEYS)('%s: switched off by HR and not saved, it stays off; switched on again, its settings are the stored ones', async (choice) => {
    const user = userEvent.setup();
    const { container, redraw } = mountRules(ruleType(BASES.on));
    await doStep(user, container, CHOICES[choice].off);
    redraw(ruleType(OTHERS));
    expect(shownIn(container)).toEqual(CHOICE_KEYS.filter((other) => other !== choice));
    await waitFor(() => expect(barButton(L.save).disabled).toBe(false));
    await switchOn(user, container, choice);
    expect(valuesOf(container, choice)).toEqual(OF_OTHERS[choice]);
  });

  it.each(CHOICE_KEYS)('%s: switched on by HR, filled in and not saved, it stays as HR left it', async (choice) => {
    const user = userEvent.setup();
    const { container, redraw } = mountRules(ruleType(BASES.off));
    await switchOn(user, container, choice);
    await doStep(user, container, CHOICES[choice].type);
    // First something else on the page is saved, then this setting too.
    redraw(ruleType({ ...BASES.off, backdatingLimitDays: 3 }));
    expect(shownIn(container)).toEqual([choice]);
    expect(valuesOf(container, choice)).toEqual(CHOICES[choice].typed);
    redraw(ruleType(OTHERS));
    expect(shownIn(container)).toEqual(CHOICE_KEYS);
    expect(valuesOf(container, choice)[0]).toBe(CHOICES[choice].typed[0]);
    if (choice === 'minimum') expect(field(container, 'minDaysPerApplication').value).toBe('2');
    await waitFor(() => expect(barButton(L.save).disabled).toBe(false));
  });

  it.each([['consecutive', 'maxConsecutiveDays'], ['year', 'maxDaysPerLeaveYear']] as const)('%s: Unlimited chosen by HR is what the card sends, whatever maximum was stored meanwhile', async (choice, name) => {
    const user = userEvent.setup();
    const { container, save, redraw } = mountRules(ruleType(BASES.on));
    await doStep(user, container, CHOICES[choice].off);
    redraw(ruleType(OTHERS));
    const [sent] = await pressSave(user, save);
    expect(sent!.entries.filter(([posted]) => posted === name)).toEqual([[name, '']]);
  });
});

describe('acf8325b · a hidden setting cannot stop a save', () => {
  it.each([
    ['consecutive', '0.3', 'maxConsecutiveDays'], ['year', '0.75', 'maxDaysPerLeaveYear'],
  ] as const)('%s: a figure that cannot be saved is refused while it is shown, and forgotten by the save while it is not', async (choice, figure, name) => {
    const user = userEvent.setup();
    const { container, save } = mountRules(ruleType(BASES.off));
    await doStep(user, container, [choice, { max: figure }]);
    await waitFor(() => expect(barButton(L.save).disabled).toBe(false));
    await user.click(barButton(L.save));
    const card = field(container, name).closest('form')!;
    await waitFor(() => expect(within(card).getAllByRole('alert').map((el) => el.textContent)).toContain(en.admin.leaveConfigTypes.saveBar.cardInvalid));
    expect(save).not.toHaveBeenCalled();
    await doStep(user, container, [choice, null]);
    await doStep(user, container, ['minimum', '0.5']);
    const [sent] = await pressSave(user, save);
    expect(Object.fromEntries(sent!.entries)).toMatchObject({ minDaysPerApplication: '0.5', [name]: '' });
  });

  it('document rules typed and then Optional: they are no change, are not sent, and an impossible one refuses nothing', async () => {
    const user = userEvent.setup();
    const { container, save } = mountRules(ruleType({ ...BASES.on, requiresDocument: false }));
    await nothingToSave();
    await doStep(user, container, ['attachment', 'required']);
    await doStep(user, container, ['document', { after: '7', size: '99', types: [] }]);
    await waitFor(() => expect(screen.getByTestId('tab-save-bar').textContent).toContain('Not saved yet: Application Rules'));
    await doStep(user, container, ['attachment', 'optional']);
    await nothingToSave();
    await doStep(user, container, ['backdating', '9']);
    expect((await pressSave(user, save)).map((card) => Object.fromEntries(card.entries))).toEqual([expect.objectContaining({ backdating: '1', backdatingLimitDays: '9' })]);
    // Required again: what was typed is there, counts as a change, and the size is refused as it always was.
    await doStep(user, container, ['attachment', 'required']);
    expect(valuesOf(container, 'attachment').slice(0, 2)).toEqual(['7', '99']);
    await waitFor(() => expect(screen.getByTestId('tab-save-bar').textContent).toContain('Not saved yet: Application Rules'));
    await user.click(barButton(L.save));
    await waitFor(() => expect(within(settingsOf(container, 'attachment')).getByRole('alert').textContent).toBe(en.admin.leaveConfigTypes.saveBar.cardInvalid));
    expect(save).toHaveBeenCalledTimes(1);
    await doStep(user, container, ['document', { size: '9' }]);
    const sent = await pressSave(user, save);
    expect(sent.map((card) => card.entries.map(([name]) => name))).toEqual([
      ['id', 'name', 'applicationFields', 'requiresDocumentValue'], ['id', 'name', 'document', 'mandatoryAfterDays', 'maxFileSizeMb', 'hrRemarkRequired'],
    ]);
  });
});

describe('acf8325b · Limited asks for its maximum', () => {
  it.each([['consecutive', C.maxConsecutiveLabel, C.maxConsecutiveMaxLabel], ['year', C.applicationLimitYearLabel, C.applicationLimitMaxLabel]] as const)(
    '%s: left empty it is not saved, and the message stands at the field', async (choice, title, label) => {
      const user = userEvent.setup();
      const { container, save } = mountRules(ruleType(BASES.off));
      const setting = within(screen.getByTestId(`limit-${choice}`));
      const group = setting.getByRole('radiogroup', { name: title });
      expect(within(group).getAllByRole('radio').map((el) => (el as HTMLInputElement).checked)).toEqual([true, false]);
      expect(setting.queryByRole('spinbutton')).toBeNull();
      await user.click(within(group).getByRole('radio', { name: C.limitLimited }));
      const maximum = setting.getByRole('spinbutton', { name: label }) as HTMLInputElement;
      const settings = settingsOf(container, choice);
      expect(within(group).getByRole('radio', { name: C.limitLimited }).getAttribute('aria-controls')).toBe(settings.id);
      expect([maximum.getAttribute('aria-required'), maximum.placeholder, maximum.getAttribute('aria-invalid')]).toEqual(['true', '', null]);
      expect(setting.queryByRole('alert')).toBeNull();

      await waitFor(() => expect(barButton(L.save).disabled).toBe(false));
      await user.click(barButton(L.save));
      const problem = await setting.findByRole('alert');
      expect(problem.textContent).toBe('Enter a maximum, or choose Unlimited.');
      expect([maximum.getAttribute('aria-invalid'), maximum.getAttribute('aria-describedby')]).toEqual(['true', problem.id]);
      await waitFor(() => expect(document.activeElement).toBe(maximum));
      expect(save).not.toHaveBeenCalled();

      await user.type(maximum, '7');
      expect(setting.queryByRole('alert'), 'typing answers it').toBeNull();
      const [sent] = await pressSave(user, save);
      expect(Object.fromEntries(sent!.entries)).toMatchObject({ [CHOICES[choice].fields[0]]: '7', [CHOICES[choice].fields[1]]: choice === 'year' ? 'leave_year' : 'calendar_days' });
    });

  it('both left empty: both say so, and the first is where it is put right; Unlimited answers it too', async () => {
    const user = userEvent.setup();
    const { container, save } = mountRules(ruleType(BASES.on));
    for (const choice of ['consecutive', 'year'] as const) await fill(user, field(container, CHOICES[choice].fields[0]), null);
    await waitFor(() => expect(barButton(L.save).disabled).toBe(false));
    await user.click(barButton(L.save));
    await waitFor(() => expect(within(screen.getByTestId('step1-application-limits')).getAllByRole('alert')).toHaveLength(2));
    await waitFor(() => expect(document.activeElement).toBe(field(container, 'maxConsecutiveDays')));
    expect(save).not.toHaveBeenCalled();
    for (const choice of ['consecutive', 'year'] as const) await doStep(user, container, CHOICES[choice].off);
    expect(within(screen.getByTestId('step1-application-limits')).queryByRole('alert')).toBeNull();
    const [sent] = await pressSave(user, save);
    expect(Object.fromEntries(sent!.entries)).toMatchObject({ maxConsecutiveDays: '', maxDaysPerLeaveYear: '' });
  });

  it('the server still compares the minimum with the maximum, and says so on the card', async () => {
    const user = userEvent.setup();
    const saveTab: SaveLeaveTypeTab = async () => ({ ok: false, errors: [{ index: 0, error: 'Fictional refusal of the two figures.' }] });
    const { container, save } = mountRules(ruleType(BASES.off), { saveTab });
    await doStep(user, container, ['minimum', '5']);
    await doStep(user, container, ['consecutive', { max: '2' }]);
    await pressSave(user, save);
    expect(await within(field(container, 'maxConsecutiveDays').closest('form')!).findByText('Fictional refusal of the two figures.')).toBeTruthy();
    expect(valuesOf(container, 'consecutive')).toEqual(['2', 'calendar_days']);
  });
});

describe('acf8325b · an Optional attachment says what is allowed', () => {
  const said = () => screen.queryByTestId('attachment-optional')?.textContent ?? null;
  it('in one line, from what is stored: the size, and the file types or any', async () => {
    const user = userEvent.setup();
    const { container } = mountRules(ruleType(BASES.off));
    expect(said()).toBe('Employees may still add a file: up to 10 MB, any accepted type.');
    expect(within(field(container, 'requiresDocumentValue').closest('form')!).getByRole('radiogroup').getAttribute('aria-describedby')).toBe(screen.getByTestId('attachment-optional').id);
    await doStep(user, container, ['attachment', 'required']);
    expect(said()).toBeNull();
    await doStep(user, container, ['document', { size: '3', types: ['image/png'] }]);
    await doStep(user, container, ['attachment', 'optional']);
    expect(said(), 'not what was typed').toBe('Employees may still add a file: up to 10 MB, any accepted type.');
    cleanup();
    mountRules(ruleType({ ...BASES.on, requiresDocument: false }));
    expect(said()).toBe('Employees may still add a file: up to 5 MB, of these types: PDF, JPG.');
    cleanup();
    mountRules(ruleType({ maxDocBytes: 2.5 * 1024 * 1024, allowedMimeTypes: ['image/png'] }));
    expect(said()).toBe('Employees may still add a file: up to 2.5 MB, of these types: PNG.');
  });

  it('the fold says it as well: Optional, Required, or after how many days', () => {
    const summary = (over: Parameters<typeof ruleType>[0]) => {
      mountRules(ruleType(over));
      const words = screen.getByTestId('step1-application-fields-summary').textContent;
      cleanup();
      return words;
    };
    expect(summary(BASES.off)).toContain(R.optional);
    expect(summary({ requiresDocument: true })).toContain(R.required);
    expect(summary(BASES.on)).toMatch(/2/);
  });
});

describe('acf8325b · the leave types that are drawn differently', () => {
  it('Emergency Leave: no message under the minimum and no cancellation', async () => {
    const user = userEvent.setup();
    const { container } = mountRules(ruleType({ ...BASES.on, ...KINDS.emergency }));
    expect(container.querySelector('[name="customMessageMinDays"], [name="employeeCancelApproved"]')).toBeNull();
    expect(screen.getByTestId('minimum-emergency').textContent).toBe(R.minDaysEmergency);
    await doStep(user, container, ['minimum', null]);
    expect(screen.getByTestId('minimum-emergency')).toBeTruthy();
    // 54667f1a — five: the half-day tick shows only while working days count.
    expect(container.querySelectorAll('[data-dependent-settings="shown"]')).toHaveLength(5);
  });

  it('Replacement Leave: automatic approval is not offered, and why is said on the page', () => {
    const { container } = mountRules(ruleType({ ...BASES.on, ...KINDS.replacement }));
    expect([...field<HTMLSelectElement>(container, 'cancelApproval').options].map((option) => option.value)).toEqual(['reapproval']);
    expect(within(settingsOf(container, 'cancel')).getByText(L.cancelApprovedReplacementNote)).toBeTruthy();
  });
});

describe('acf8325b · six languages', () => {
  it.each(LOCALES)('%s: every choice open and closed, with every word there', async (locale: Locale) => {
    const user = userEvent.setup();
    const words = CATALOGUES[locale].admin as unknown as typeof en.admin;
    const { container, errors } = mountRules(ruleType({ ...BASES.on, requiresDocument: false }), { locale });
    for (const choice of CHOICE_KEYS) { await doStep(user, container, CHOICES[choice].off); }
    for (const choice of CHOICE_KEYS) { await switchOn(user, container, choice); }
    expect(shownIn(container)).toEqual(CHOICE_KEYS);
    const limits = within(screen.getByTestId('step1-application-limits'));
    for (const [title, label] of [[words.leave.conditionStep.maxConsecutiveLabel, words.leave.conditionStep.maxConsecutiveMaxLabel], [words.leave.conditionStep.applicationLimitYearLabel, words.leave.conditionStep.applicationLimitMaxLabel]] as const) {
      expect(within(limits.getByRole('radiogroup', { name: title })).getAllByRole('radio').map((el) => el.closest('label')!.textContent)).toEqual([words.leave.conditionStep.limitUnlimited, words.leave.conditionStep.limitLimited]);
      expect(limits.getAllByText(label).length).toBeGreaterThan(0);
    }
    expect(limits.getAllByText(words.leave.conditionStep.limitMissing.replace('{unlimited}', words.leave.conditionStep.limitUnlimited))).toHaveLength(2);
    expect(screen.getByRole('textbox', { name: words.leave.applyNoticeMessageLabel })).toBe(field(container, 'customMessageApplyNotice'));
    expect(errors).toEqual([]);
    if (locale === 'en') return;
    const own = [words.leave.conditionStep.limitUnlimited, words.leave.conditionStep.limitLimited, words.leave.conditionStep.limitMissing, words.leave.applyNoticeMessageLabel, words.leaveConfigTypes.step1Rules.attachmentOptional, words.leaveConfigTypes.step1Rules.fieldsHelp];
    const english = [C.limitUnlimited, C.limitLimited, C.limitMissing, L.applyNoticeMessageLabel, R.attachmentOptional, R.fieldsHelp];
    own.forEach((text, i) => expect(text, english[i]).not.toBe(english[i]));
  });
});
