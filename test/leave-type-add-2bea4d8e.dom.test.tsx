/** Board 2bea4d8e, change 4 (owner decision D6) — the "+ Add Leave" window, in the six languages, on the real components.
 *  - How leave days are counted is asked with two choices, and neither is chosen beforehand;
 *  - Save without it sends nothing, says so under the choices and puts the focus on them; without a Code or a Name the browser asks
 *    for that first, and the window does not take the focus away from it;
 *  - what the server refuses is said in the same place, with everything typed still there;
 *  - one Save is one request.
 * What the server refuses is test/leave-type-add-2bea4d8e-db.test.ts; what moves on the screen, and the browser's own focus on an empty
 * Code, are measured in a real browser in test/leave-type-setup-2bea4d8e-rendered.test.ts. Fictional data only. */
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const edge = vi.hoisted(() => ({ create: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }), usePathname: () => '/admin/leave-config/types', useSearchParams: () => new URLSearchParams() }));
vi.mock('@/app/admin/actions', () => ({ createLeaveTypeAction: edge.create, archiveLeaveTypeAction: vi.fn(), deleteLeaveTypeAction: vi.fn(), duplicateLeaveTypeAction: vi.fn() }));
vi.mock('../app/admin/leave-config/types/leave-type-check-actions', () => ({ checkLeaveTypeInactiveAction: vi.fn(), checkLeaveTypeDeleteAction: vi.fn() }));

import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import viMessages from '../messages/vi.json';
import zh from '../messages/zh.json';
import { LeaveTypeAddForm } from '../app/admin/leave-config/types/leave-type-add-form';
import { LeaveTypeAddButton } from '../app/admin/leave-config/types/leave-type-list';

const CATALOGUES = { en, ms, ta, th, vi: viMessages, zh } as const;
type Locale = keyof typeof CATALOGUES;
const LOCALES = Object.keys(CATALOGUES) as Locale[];
const words = (locale: Locale) => {
  const { leave, leaveConfigTypes, leaveTypeList } = CATALOGUES[locale].admin;
  return { leave, rules: leaveConfigTypes.step1Rules, required: leaveConfigTypes.step1Layout.required, list: leaveTypeList };
};
const MESSAGE: Record<Locale, string> = {
  en: 'Choose how leave days are counted.',
  ms: 'Pilih cara hari cuti dikira.',
  ta: 'விடுப்பு நாட்கள் எவ்வாறு கணக்கிடப்படும் என்பதைத் தேர்ந்தெடுக்கவும்.',
  th: 'เลือกวิธีนับวันลา',
  vi: 'Hãy chọn cách tính ngày nghỉ.',
  zh: '请选择假期天数的计算方式。',
};

// In braces: vitest calls a function that beforeEach returns when the test is over, and a mock is a function.
beforeEach(() => { edge.create.mockReset().mockResolvedValue({ ok: false, error: 'not set' }); });
afterEach(cleanup);

async function open(locale: Locale = 'en') {
  const errors: string[] = [];
  const user = userEvent.setup();
  render(
    <NextIntlClientProvider locale={locale} messages={CATALOGUES[locale]} onError={(e) => { errors.push(String(e.message ?? e)); }}>
      <LeaveTypeAddButton form={<LeaveTypeAddForm />} />
    </NextIntlClientProvider>,
  );
  await user.click(screen.getByTestId('leave-type-add'));
  const dialog = await screen.findByRole('dialog');
  const choices = within(dialog).getByTestId('leave-type-add-counting');
  const control = <T extends HTMLElement>(selector: string) => dialog.querySelector<T>(selector)!;
  return {
    user, errors, dialog, choices,
    code: control<HTMLInputElement>('input[name="code"]'),
    name: control<HTMLInputElement>('input[name="name"]'),
    status: control<HTMLSelectElement>('select[name="active"]'),
    calendar: control<HTMLInputElement>('input[value="calendar_days"]'),
    working: control<HTMLInputElement>('input[value="working_days"]'),
    save: control<HTMLButtonElement>('button[type="submit"]'),
    said: () => within(dialog).getByRole('alert').textContent,
  };
}
const fill = async (w: Awaited<ReturnType<typeof open>>) => { await w.user.type(w.code, 'stu'); await w.user.type(w.name, 'Fictional Study Leave'); };
const posted = (call = 0) => Object.fromEntries((edge.create.mock.calls[call]![0] as FormData).entries());

describe.each(LOCALES)('%s', (locale) => {
  it('asks how leave days are counted, with two choices and none chosen, and says what is missing', async () => {
    const w = await open(locale), W = words(locale);
    expect(w.choices).toHaveAttribute('role', 'radiogroup');
    expect(within(w.dialog).getByRole('radiogroup', { name: W.rules.durationTitle })).toBe(w.choices);
    expect(w.choices).toHaveAttribute('aria-required', 'true');
    const radios = within(w.choices).getAllByRole<HTMLInputElement>('radio');
    expect(radios.map((radio) => [radio.value, radio.checked, radio.required])).toEqual([['calendar_days', false, true], ['working_days', false, true]]);
    // Each choice has the name it has on Application Rules, and its example is read with it.
    expect(radios.map((radio) => [radio.labels![0]!.textContent, radio.getAttribute('aria-labelledby')!.split(' ').map((id) => document.getElementById(id)!.textContent).join(' ')])).toEqual([
      [`${W.rules.durationCalendar}${W.leave.countingCalendarExample}`, W.rules.durationCalendar],
      [`${W.rules.durationWorking}${W.leave.countingWorkingExample}`, W.rules.durationWorking],
    ]);
    expect(radios.map((radio) => document.getElementById(radio.getAttribute('aria-describedby')!)!.textContent)).toEqual([W.leave.countingCalendarExample, W.leave.countingWorkingExample]);
    expect(w.said()).toBe('');

    await fill(w);
    await w.user.click(w.save);
    expect(w.said()).toBe(MESSAGE[locale]);
    expect(w.calendar).toHaveFocus();
    expect(edge.create).not.toHaveBeenCalled();
    expect(w.dialog.textContent).not.toMatch(/MISSING_MESSAGE|admin\.leave|\[\[|\{/);
    expect(w.errors).toEqual([]);
  });
});

describe('a Save that cannot go', () => {
  it('keeps what was typed, ties the message to the choices, and a choice takes the message away', async () => {
    const w = await open();
    await fill(w);
    await w.user.selectOptions(w.status, 'inactive');
    await w.user.click(w.save);
    expect(w.choices).toHaveAttribute('aria-invalid', 'true');
    expect(document.getElementById(w.choices.getAttribute('aria-describedby')!)).toHaveTextContent(MESSAGE.en);
    expect([w.code.value, w.name.value, w.status.value]).toEqual(['stu', 'Fictional Study Leave', 'inactive']);

    await w.user.keyboard(' ');
    expect(w.calendar).toBeChecked();
    expect(w.said()).toBe('');
    expect(w.choices).not.toHaveAttribute('aria-invalid');
    expect(w.choices).not.toHaveAttribute('aria-describedby');
  });

  it('without a Code the browser asks for that first: the choices say what they miss and do not take the focus', async () => {
    const w = await open();
    await w.user.type(w.name, 'Fictional Study Leave');
    await w.user.click(w.save);
    expect(w.code.validity.valueMissing).toBe(true);
    expect(w.said()).toBe(MESSAGE.en);
    expect(w.calendar).not.toHaveFocus();
    expect(edge.create).not.toHaveBeenCalled();
  });

  it('the room of the message is there before it: a copy no one sees or hears', async () => {
    const w = await open();
    const room = within(w.dialog).getByTestId('leave-type-add-message').firstElementChild!;
    expect(room).toHaveTextContent(MESSAGE.en);
    expect(room).toHaveAttribute('aria-hidden', 'true');
    expect(room).toHaveClass('invisible');
  });
});

describe('a Save that goes', () => {
  it('posts the choice with the rest, once, and the window waits for the new leave type', async () => {
    const w = await open();
    await fill(w);
    await w.user.click(w.working);
    let saved!: (error: unknown) => void;
    edge.create.mockReturnValueOnce(new Promise((_resolve, reject) => { saved = reject; }));
    await w.user.click(w.save);
    expect(w.save).toBeDisabled();
    // Enter in a field while it runs is not a second leave type.
    await w.user.type(w.name, '{Enter}');
    expect(edge.create).toHaveBeenCalledTimes(1);
    expect(posted()).toEqual({ paid: 'on', code: 'stu', name: 'Fictional Study Leave', active: 'active', counting: 'working_days' });
    // Next answers a server action that redirects this way, and is already on its way. The window keeps it, as its siblings do: nothing
    // is thrown on, no reason is shown, and Save is free again.
    await act(async () => { saved(Object.assign(new Error('NEXT_REDIRECT'), { digest: 'NEXT_REDIRECT;push;/admin/leave-config/types/x;303;', handled: true })); });
    await waitFor(() => expect(w.save).not.toBeDisabled());
    expect(w.said()).toBe('');
  });

  it('refused: the reason stands in the window, everything typed is still there, and Save has the focus again', async () => {
    const reason = 'A leave type with code “STU” already exists.';
    const w = await open();
    await fill(w);
    await w.user.click(w.working);
    edge.create.mockResolvedValueOnce({ ok: false, error: reason });
    await w.user.click(w.save);
    await waitFor(() => expect(w.said()).toBe(reason));
    expect(screen.getByRole('dialog')).toBe(w.dialog);
    expect([w.code.value, w.name.value, w.working.checked, w.calendar.checked]).toEqual(['stu', 'Fictional Study Leave', true, false]);
    await waitFor(() => expect(w.save).toHaveFocus());

    // Put right, it is sent again, and the old reason is gone while it runs.
    await w.user.type(w.code, 'dy');
    let answer!: (result: { ok: false; error: string }) => void;
    edge.create.mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));
    await w.user.click(w.save);
    expect(posted(1)).toMatchObject({ code: 'study', counting: 'working_days' });
    expect(w.said()).toBe('');
    await act(async () => { answer({ ok: false, error: 'A second fictional reason.' }); });
    await waitFor(() => expect(w.said()).toBe('A second fictional reason.'));
  });

  it('a save that never answered says so, and can be tried again', async () => {
    const w = await open();
    await fill(w);
    await w.user.click(w.calendar);
    edge.create.mockRejectedValueOnce(new Error('offline'));
    await w.user.click(w.save);
    await waitFor(() => expect(w.said()).toBe(words('en').list.checkFailed));
    await waitFor(() => expect(w.save).not.toBeDisabled());
    await w.user.click(w.save);
    expect(edge.create).toHaveBeenCalledTimes(2);
  });

  it('a database error is said in the reader\'s words, never as the database wrote it', async () => {
    const w = await open('ms');
    await fill(w);
    await w.user.click(w.calendar);
    edge.create.mockResolvedValueOnce({ ok: false, error: 'Fictional sentence. Reference DB-S-7F3A2C.' });
    await w.user.click(w.save);
    await waitFor(() => expect(w.said()).not.toBe(''));
    expect(w.said()).toContain('DB-S-7F3A2C');
    expect(w.said()).not.toContain('Fictional sentence');
  });
});

it('closed and opened again, the window is empty', async () => {
  const w = await open();
  await fill(w);
  await w.user.click(w.working);
  await w.user.keyboard('{Escape}');
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  await w.user.click(screen.getByTestId('leave-type-add'));
  const again = await screen.findByRole('dialog');
  expect([...again.querySelectorAll<HTMLInputElement>('input[type="radio"]')].map((radio) => radio.checked)).toEqual([false, false]);
  expect(again.querySelector<HTMLInputElement>('input[name="code"]')!.value).toBe('');
  expect(edge.create).not.toHaveBeenCalled();
});
