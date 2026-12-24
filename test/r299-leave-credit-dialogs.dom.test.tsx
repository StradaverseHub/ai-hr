/**
 * 3fb1a611 (r299) · THE LEAVE CREDIT DIALOGS, RENDERED — what HR and the employee actually read before they
 * press the button. A curl of the page cannot see these (Radix portals render on open, client-side), so they
 * are opened here, in every locale, and checked for resolved copy and for the warnings the plan promises:
 *   · Add Replacement Credit (a page since 3f49a779) tells HR the day kind, refuses an ordinary working day, says overtime on the date
 *     will not also be paid, pre-fills the expiry from the rule, and asks for the First Schedule agreement;
 *   · Reverse asks for a reason and says overtime becomes payable again;
 *   · the employee's Leave Credit request names the kind of each date worked and states the rule (r360: as a
 *     read-only cell with its provenance again, after r343 made it a chosen value the roster corrected).
 */
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';

import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import vi_ from '../messages/vi.json';
import zh from '../messages/zh.json';

import type { LeaveCreditGrantContextView } from '../components/leave/leave-credit-grant-form';
import { LeaveCreditReverseDialog } from '../components/leave/leave-credit-reverse-dialog';
import { ReplacementLeaveRequestDialog } from '../components/leave/replacement-leave-request-dialog';
import { EMPLOYEES, REST_DATE, at, dateInput, dayFacts, enterDate, mountGrantPage, openEmployees, pickEmployee, submitButton } from './helpers/replacement-credit-grant';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }), usePathname: () => '/admin/leave-config/leave-credit/new', useSearchParams: () => new URLSearchParams() }));

const CATALOGUES = { en, ms, ta, th, vi: vi_, zh } as const;
type Locale = keyof typeof CATALOGUES;
const LOCALES = Object.keys(CATALOGUES) as Locale[];
const unresolved = (text: string) => /MISSING_MESSAGE|admin\.leaveCredit\.|replacementRequest\.|\badd\.[a-z]+[A-Z]?/.test(text);
const lc = (loc: Locale) => (CATALOGUES[loc] as unknown as { admin: { leaveCredit: Record<string, unknown> } }).admin.leaveCredit;
const lcAdd = (loc: Locale) => lc(loc).add as Record<string, string>;

/**
 * 3f49a779 — THE GRANT DIALOG THE NOTE BELOW NAMES IS A PAGE NOW (app/admin/leave-config/leave-credit/new). Every check these
 * cases made of the dialog is made of the page's form instead; the rows, the picker and the wording are the same components.
 *
 * ⚠️ r406 952129bb — THE ADD DIALOG THESE CASES DROVE IS GONE, AND WHAT IT PINNED IS RE-PINNED ON ITS
 * REPLACEMENT. components/leave/leave-credit-add-dialog.tsx (one date, typed days, typed expiry) was
 * replaced by components/leave/leave-credit-grant-dialog.tsx: the employee's Leave Credit table in HR mode
 * plus an Employee picker. The r299/r334 claims, and where each went:
 *   · "shows the day kind" — the row's Day Type cell, from the roster, exactly as on the employee's form;
 *   · ⚠️ "the overtime warning, with the hours" — now PER ROW (`leave-credit-row-overtime`), same key;
 *   · "the First Schedule agreement, required" — the table's consent checkbox, with HR's own label;
 *   · "pre-fills the rule's expiry" — RETIRED with the field: the expiry always follows the company rule now
 *     (the approved plan's GOOD TO KNOW), so there is nothing on the form to pre-fill;
 *   · r334 "PINS the credit amount to the tier" — there is no amount field any more: the credit is DERIVED
 *     from the window on every row, by the same function as the employee's request
 *     (test/r406-hr-leave-credit-rows.test.ts pins the parity against the database);
 *   · "a First-Schedule employee whose company does not allow it is blocked, not asked" — kept, below.
 */
const TIERS = { extendedHalfDayMinutes: 240, extendedFullDayMinutes: 480, extendedBreakMinutes: 0, extendedGraceMinutes: 0 };
const CONTEXT: LeaveCreditGrantContextView = {
  tiers: TIERS,
  ordinaryDayAllowed: true,
  policyEnabled: true,
  firstSchedule: true,
  allowFirstSchedule: true,
  ownRecord: false,
};
const renderGrant = (locale: Locale, context: LeaveCreditGrantContextView, overtimeMinutes = 480) =>
  mountGrantPage({ locale, context, facts: dayFacts('rest_day', '08:00:00', '17:00:00', { overtimeMinutes }) });

async function pickAndDate() {
  await pickEmployee();
  await enterDate(REST_DATE);
}

/** Read actual dialog controls, not merely a translated helper paragraph. */
function assertSharedControlCopy(locale: Locale, form: HTMLElement, hr: boolean) {
  const copy = CATALOGUES[locale].replacementRequest;
  expect(within(form).getByRole('columnheader', {name:copy.workedDate})).toBeVisible();
  expect(screen.getByTestId('leave-credit-leave-type')).toHaveTextContent(`${copy.leaveType}: Replacement Leave`);
  expect(screen.getByTestId('leave-credit-add-row')).toHaveTextContent(copy.addRow);
  if(hr)expect(form.querySelector('textarea[name="reason"]')).toHaveAccessibleName(lcAdd(locale).reason);
  else expect(form.querySelector('textarea[name="reason"]')?.closest('label')).toHaveTextContent(copy.reason);
  expect(screen.getByTestId('leave-credit-total')).toHaveTextContent(hr?/\b0\.00\b/:copy.totalDays.replace('{days}','0.00'));
  // The dialog also has its own ×; the page has the one Cancel, and a link back to the list above it.
  expect(within(form).getAllByRole('button',{name:hr?lcAdd(locale).cancel:copy.cancel})).toHaveLength(hr?1:2);
  if(locale!=='en')for(const key of ['workedDate','leaveType','addRow','reason','totalDays','cancel','removeRow','firstScheduleConsent'] as const)
    expect(copy[key],`${locale}: ${key} must not be English`).not.toBe(CATALOGUES.en.replacementRequest[key]);
}

describe('Add Replacement Credit — the employee’s form, plus an Employee picker', () => {
  it('before an employee is picked the rows are closed and the button says why', () => {
    renderGrant('en', CONTEXT);
    const page = screen.getByTestId('leave-credit-grant-form');
    expect(screen.getByTestId('leave-credit-employee-picker')).toBeTruthy();
    expect(dateInput().disabled).toBe(true);
    expect((screen.getByTestId('leave-credit-add-row') as HTMLButtonElement).disabled).toBe(true);
    expect(submitButton().disabled).toBe(true);
    expect(page.textContent).toContain(en.admin.leaveCredit.add.pickEmployeeFirst);
    expect(submitButton()).toHaveAccessibleDescription(en.admin.leaveCredit.add.pickEmployeeFirst);
    // HR's labels, not the employee's: "Add credit", never "Send to manager".
    expect(submitButton().textContent).toBe(en.admin.leaveCredit.add.submit);
    expect(page.textContent).not.toContain(en.replacementRequest.submit);
    expect(screen.getByTestId('leave-credit-helper').textContent).toBe(en.admin.leaveCredit.add.help);
    // `add.descriptionRows` is the page's own description, above this form.
    expect(fs.readFileSync(path.resolve(__dirname, '../app/admin/leave-config/leave-credit/new/page.tsx'), 'utf8')).toContain("t('add.descriptionRows')");
  });

  for (const locale of LOCALES) {
    it(`[${locale}] after the pick: the day kind from the roster, the per-row overtime warning, HR's consent label`, async () => {
      const { context, day, dayFacts: facts, container } = renderGrant(locale, CONTEXT);
      await pickAndDate();
      expect(context).toHaveBeenCalledWith('emp-1');
      await waitFor(() => expect(facts).toHaveBeenCalledWith(REST_DATE, 'emp-1'));
      expect(day).toHaveBeenCalledWith(REST_DATE, 'emp-1');
      const page = screen.getByTestId('leave-credit-grant-form');
      assertSharedControlCopy(locale,page,true);
      const copy = CATALOGUES[locale] as unknown as { replacementRequest: { dayKind: Record<string, string> } };
      await waitFor(() => expect(at('leave-credit-day-type-label').textContent).toBe(copy.replacementRequest.dayKind.restDay));
      // ⚠️ MONEY: the overtime warning, with the hours, on the row.
      expect((await screen.findByTestId('leave-credit-row-overtime')).textContent).toBe(lcAdd(locale).overtime.replace('{hours}', '8'));
      expect(page.textContent).toContain(lcAdd(locale).firstScheduleConsentLabel);
      expect((page.querySelector('input[name="firstScheduleConsent"]') as HTMLInputElement).required).toBe(true);
      // The picked employee is POSTED, once.
      const posted = page.querySelectorAll('input[name="employmentId"]');
      expect(posted).toHaveLength(1);
      expect((posted[0] as HTMLInputElement).value).toBe('emp-1');
      // The removed fields are really gone.
      for (const gone of ['days', 'expiresOn', 'remarks']) expect(page.querySelector(`[name="${gone}"]`), gone).toBeNull();
      expect(unresolved(container.textContent ?? ''), `${locale}: ${(container.textContent ?? '').slice(0, 200)}`).toBe(false);
    });
  }

  it('no overtime on the date ⇒ no overtime sentence (the warning is not boilerplate)', async () => {
    renderGrant('en', CONTEXT, 0);
    await pickAndDate();
    await waitFor(() => expect(screen.getByTestId('leave-credit-attendance')).toHaveAttribute('data-state', 'known'));
    expect(screen.getAllByTestId('leave-credit-day-type-source')).toHaveLength(1);
    expect(screen.queryByTestId('leave-credit-row-overtime')).toBeNull();
  });

  it('a First-Schedule employee whose company does not allow it is blocked, not asked', async () => {
    renderGrant('en', { ...CONTEXT, allowFirstSchedule: false });
    await pickAndDate();
    await waitFor(() => expect(screen.getByTestId('leave-credit-grant-refusal').textContent).toBe(en.admin.leaveCredit.add.firstScheduleBlocked));
    expect(document.querySelector('input[name="firstScheduleConsent"]')).toBeNull();
    expect(submitButton().disabled).toBe(true);
  });

  it('cc6006e7: an employee with no salary on record is blocked, and HR is told what to add', async () => {
    renderGrant('en', { ...CONTEXT, firstSchedule: false, salaryMissing: true });
    await pickAndDate();
    await waitFor(() => expect(screen.getByTestId('leave-credit-grant-refusal').textContent).toBe('No current salary on record. Add it, then try again.'));
    expect(submitButton().disabled).toBe(true);
  });

  it('HR’s own record is refused on the form, before the save refuses it', async () => {
    renderGrant('en', { ...CONTEXT, firstSchedule: false, ownRecord: true });
    await pickAndDate();
    await waitFor(() => expect(screen.getByTestId('leave-credit-grant-refusal').textContent).toBe(en.admin.leaveCredit.add.ownRecord));
    expect(submitButton().disabled).toBe(true);
  });
});

describe('Reverse', () => {
  for (const locale of LOCALES) {
    it(`[${locale}] asks for a reason and says the overtime becomes payable again`, () => {
      render(
        <NextIntlClientProvider locale={locale} messages={CATALOGUES[locale]}>
          <LeaveCreditReverseDialog accrualId="acc-1" action={vi.fn()} />
        </NextIntlClientProvider>,
      );
      fireEvent.click(screen.getByTestId('leave-credit-reverse'));
      const dialog = screen.getByRole('dialog');
      const text = dialog.textContent ?? '';
      expect(unresolved(text), `${locale}: ${text}`).toBe(false);
      expect(text).toContain((lc(locale).reverse as Record<string, string>).body);
      expect((dialog.querySelector('input[name="reason"]') as HTMLInputElement).required).toBe(true);
      expect((dialog.querySelector('input[name="accrualId"]') as HTMLInputElement).value).toBe('acc-1');
    });
  }
});

describe('The employee’s Leave Credit request', () => {
  /*
   * ⚠️⚠️ UPDATED TWICE — AND r360 PUTS THE CLAIM BACK ALMOST EXACTLY WHERE r299 WROTE IT.
   *
   * r299 pinned that the request NAMES THE KIND OF EACH DATE WORKED, flags a working day and states the
   *      rule — the day kind a READ-ONLY CHIP resolved from the roster (`leave-credit-day-kind`), with a
   *      refusal pointing at the other section.
   * r343 the reporter contested the input side: the employee CHOSE the day type from four options and the
   *      roster ADJUDICATED the choice, so this case asserted the kind through the CORRECTION
   *      (`leave-credit-roster-mismatch`) to a deliberately wrong choice — strictly more than the chip did,
   *      because it also caught rest day vs off day vs public holiday, three kinds the chip and the sections
   *      could not tell apart (all three were one claim path).
   * r360 the reporter asks for read-only again. So the kind is a read-only cell once more
   *      (`leave-credit-day-type`) — with a caption saying whether it came from the roster or from the public
   *      holiday calendar, which the r299 chip never said — and the wrong choice this case used to make can no
   *      longer be made. It is NOT the same design by a round trip: the adjudication r343 added stayed, and it
   *      is what settles the question (`submitLeaveCreditRequest` refuses any posted day type that disagrees
   *      with the roster, so the dropdown offered a choice the server would always refuse).
   *
   * CLAUDE.md §8 — a guard pinning a decision you are reversing is updated, not deleted. Both halves of
   * r299's claim are asserted below, in all six locales: the rule sentence (`description`) and the roster's own
   * answer named on the row, for TWO dates the roster answers differently. The refusal of a disagreeing row is
   * still pinned, against the tampered post that no screen can prevent, in
   * test/r343-leave-credit-single-table.test.ts.
   */
  for (const locale of LOCALES) {
    it(`[${locale}] states the rule, and names what the ROSTER holds for each date worked`, async () => {
      // r365 cbfa8b0b — `shiftStart`, `actualClockIn` and `approvedOtPlan` joined LeaveCreditDayFacts for
      // the Attendance panel behind the row's View button. None of the three is an input to any figure.
      const dayFactsAction = vi.fn(async (d: string) => ({
        kind: (d === '2026-08-03' ? 'workday' : 'off_day') as 'workday' | 'off_day',
        shiftStart: d === '2026-08-03' ? '09:00:00' : null,
        shiftEnd: d === '2026-08-03' ? '18:00:00' : null,
        actualClockIn: '08:00:00',
        actualClockOut: '19:00:00',
        measuredExtendedMinutes: 0,
        approvedOtPlan: null,
      }));
      render(
        <NextIntlClientProvider locale={locale} messages={CATALOGUES[locale]}>
          {/* 2a237f5f — ONE resolved type, not a list: the leave-type box is fixed. */}
          <ReplacementLeaveRequestDialog
            replacementType={{ id: 'rl', name: 'Replacement Leave' }}
            submitAction={vi.fn()}
            today="2026-09-17"
            claimReviewAction={async()=>({basis:'legacy'})}
        dayFactsAction={dayFactsAction}
            // r358 — `extendedHoursTiers={null}` used to mean BOTH "no tier ladder" and "an ordinary
            // day earns nothing here". Those are two facts now: the ladder applies to every day type,
            // and the switch governs the ordinary one alone.
            tiers={{ extendedHalfDayMinutes: 240, extendedFullDayMinutes: 480, extendedBreakMinutes: 0, extendedGraceMinutes: 0 }}
            ordinaryDayAllowed={false}
          />
        </NextIntlClientProvider>,
      );
      const rr = (CATALOGUES[locale] as unknown as { replacementRequest: Record<string, unknown> }).replacementRequest;
      fireEvent.click(screen.getByText(rr.trigger as string));
      const dialog = screen.getByRole('dialog');
      expect(dialog.textContent).toContain(rr.title as string);
      assertSharedControlCopy(locale,dialog,false);
      /*
       * The RULE. r299 pinned `eligibleDaysNote` ("Only a rest day, off day or public holiday can earn a
       * credit"); cbfa8b0b made that false by omission (extended hours on an ordinary working day earn a
       * credit too) and moved the sentence to `description`, which says both halves and keeps r299's
       * "nothing is credited until your manager approves" clause verbatim. Still the dialog's own sentence
       * after r343 — the shell renders it above the table.
       */
      expect(dialog.textContent).toContain(rr.description as string);

      const dayKindCopy = rr.dayKind as Record<string, string>;
      const sectionACopy = rr.sectionA as Record<string, string>;
      const date = screen.getAllByLabelText(rr.workedDate as string)[0] as HTMLInputElement;
      const tableCopy = rr.table as Record<string, string>;
      /** The cell's label span. Read EXACTLY: `Ngày nghỉ` is a prefix of `Ngày nghỉ hằng tuần` in vi. */
      const dayTypeLabel = () =>
        (screen.getAllByTestId('leave-credit-day-type')[0].querySelector('span')?.textContent ?? '').trim();

      // ⚠️ r360 — the day type used to be driven here:
      //     const dayType = screen.getAllByLabelText(sectionACopy.dayType)[0] as HTMLSelectElement;
      //     fireEvent.change(dayType, { target: { value: 'rest_day' } });
      // There is no such control. The COLUMN keeps its heading, and that is all the label addresses now.
      expect(dialog.textContent, 'the Day Type column is still named').toContain(sectionACopy.dayType);
      expect(screen.queryAllByLabelText(sectionACopy.dayType), 'and addresses no control').toHaveLength(0);

      // (a) A date the roster calls an OFF day — the kind the r299 chip could not tell from a rest day.
      await act(async () => {
        fireEvent.change(date, { target: { value: '2026-08-08' } });
      });
      await waitFor(() => expect(dayTypeLabel()).toBe(dayKindCopy.offDay));
      expect(dayTypeLabel(), 'an off day is not a rest day, and r299 could not say so').not.toBe(dayKindCopy.restDay);
      expect(screen.getAllByTestId('leave-credit-day-type-source')[0].textContent).toBe(tableCopy.dayTypeFromRoster);
      expect(screen.queryByTestId('leave-credit-roster-mismatch'), 'nothing for the roster to correct').toBeNull();

      // (b) …and re-dating the row to an ORDINARY WORKING day names that instead. This is where r299's "flags
      // a working day" lives now: the date is not refused — extended hours can earn a credit on it — and with
      // no description for the employee to give, what the row does is REPORT the kind for the date it holds.
      await act(async () => {
        fireEvent.change(date, { target: { value: '2026-08-03' } });
      });
      await waitFor(() => expect(dayTypeLabel()).toBe(dayKindCopy.workday));
      expect(screen.queryByTestId('leave-credit-roster-mismatch'), 'the re-date re-asked; it did not keep (a)').toBeNull();
      // Still not submittable — but for the honest reason: `ordinaryDayAllowed={false}` on this fixture, so an
      // ordinary working day earns nothing here. Not because the row is in an unfixable disagreement.
      expect((screen.getByTestId('leave-credit-submit') as HTMLButtonElement).disabled).toBe(true);
      expect(screen.getByTestId('leave-credit-ordinary-earns-nothing'), 'and the row says why').toBeTruthy();
      expect(unresolved(dialog.textContent ?? '')).toBe(false);
      // r406 — THE SAME TABLE, NOT IN HR MODE: no picker, nothing posted as `employmentId` (the action reads
      // the session's own), the employee's own submit label and the facts action asked with the date alone.
      expect(screen.queryByTestId('leave-credit-employee-picker')).toBeNull();
      expect(dialog.querySelector('input[name="employmentId"]')).toBeNull();
      expect(screen.getByTestId('leave-credit-submit').textContent).toBe(rr.submit as string);
      expect(screen.queryByTestId('leave-credit-row-overtime')).toBeNull();
      for (const call of dayFactsAction.mock.calls) expect(call).toHaveLength(1);
    });
  }
});

describe('9d152a92 — Escape in the open Employee search closes the list, not the page', () => {
  it('closes the list, and what is typed stays', async () => {
    const { save } = renderGrant('en', CONTEXT);
    await pickAndDate();
    const trigger = await openEmployees();
    fireEvent.keyDown(screen.getByRole('combobox', { expanded: true }), { key: 'Escape' });
    expect(screen.queryByRole('listbox'), 'the Employee list closes').toBeNull();
    fireEvent.keyDown(trigger, { key: 'Escape' });
    expect(screen.queryByRole('alertdialog'), 'and with it closed, Escape leaves nothing').toBeNull();
    expect(dateInput().value).toBe(REST_DATE);
    expect(screen.getByTestId('leave-credit-company')).toHaveTextContent(EMPLOYEES[0].company);
    expect(save).not.toHaveBeenCalled();
  });
});
