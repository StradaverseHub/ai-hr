/**
 * ce5ded11 (r362) · APPLY OT PLAN, CALENDAR-FIRST — what the two Plan OT screens must and must not carry.
 *
 * A source-static guard, in the house style of test/attendance-screens-layout.test.ts, because most of
 * what this round promised is a property of the SCREEN and of the CONTRACT BETWEEN TWO FILES, neither of
 * which a database test can see. tsc, next build and the whole suite were green on the JavaScript-off
 * defect this round fixes for as long as it existed.
 *
 * WHAT IS PINNED, and why each one:
 *
 *  A. The calendar is mounted on Self Overtime's Calendar view. Since 9f7e15ef the application form has a date
 *     field instead of a second calendar, and both of its addresses draw one panel.
 *  B. THE REFUSALS. The approved plan lists what this round deliberately does not build, each for an
 *     evidenced reason: Draft / Resubmit, a second overtime period, the 2100- / 0300+ notation (ordinary overnight HH:mm is now supported), a
 *     configurable ceiling, a configurable long-plan threshold, Day Type and Actual Hours columns on the
 *     list, bulk OT planning, a second OT REST writer. Private clock/photo routes are separate. Each of those is a refusal we owe the reporter, and a refusal that
 *     nothing holds in place is an oversight waiting to be "fixed" by the next round.
 *  C. THE FOUR STATUSES AND NO FIFTH. The calendar's dots are keyed by the stored enum, so a Draft dot
 *     cannot appear without a migration and a decision.
 *  D. EVERY COLOUR CARRIES TEXT. Four shades plus a dashed outline is five states nobody can be expected
 *     to tell apart by colour; each has a label key and each cell renders the word.
 *  E. THE TWO PANELS THAT WENT. The blue "kind of day" panel moved INTO the day card and the green
 *     "both of these warn you" explainer was removed as a correction (it held no warnings). Their keys
 *     are RETIRED, not deleted, in all six catalogues.
 *  F. THE CONTRACT BETWEEN THE FORM AND THE ACTION. Integer minutes ride in a hidden field the island fills in;
 *     when it arrives blank the action derives them from the strict window, including overnight. Neither half is any use alone, so
 *     both are pinned here and the service's side of it in test/ot-plan-calendar.test.ts §5.
 *  G. THE DYNAMIC KEYS. Three of this screen's label maps are resolved as `t(MAP[value])`, which
 *     test/i18n-coverage.test.ts Check C cannot see. Every one of them is resolved here, in all six
 *     catalogues, against the value sets that can actually reach them.
 */
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { attendanceCorrectionStatusEnum } from '../db/schema';
import { formatMinutesToHM, plannedOvertimeMinutes } from '../lib/overtime-duration';
import { shiftEndStart } from '../lib/overtime-application';

const root = (p: string) => path.resolve(__dirname, '..', p);
const read = (p: string) => fs.readFileSync(root(p), 'utf8');

// 9f7e15ef — the application form is one panel, drawn by Self Overtime (?apply=1) and by the old Apply address.
const APPLY = read('app/attendance/plan-ot/apply/apply-panel.tsx');
const APPLY_PAGE = read('app/attendance/plan-ot/apply/page.tsx');
const APPLY_FORM = read('app/attendance/plan-ot/apply/apply-form.tsx');
const FIELDS = read('app/attendance/plan-ot/apply/plan-ot-fields.tsx');
// 9f7e15ef stage 2: what is chosen for each date, and the table that shows it.
const DATES = read('app/attendance/plan-ot/apply/apply-dates.tsx');
const TABLE = read('app/attendance/plan-ot/apply/dates-table.tsx');
const LIST = read('app/attendance/plan-ot/page.tsx');
const MONTH_CARD = read('app/attendance/plan-ot/month-card.tsx');
const CAL = read('components/ot-plan-calendar.tsx');
const ACTIONS = read('app/me/actions.ts');

const LOCALES = ['en', 'ms', 'ta', 'th', 'vi', 'zh'] as const;
const MESSAGES: Record<string, { me: Record<string, string> }> = Object.fromEntries(
  LOCALES.map((l) => [l, JSON.parse(read(`messages/${l}.json`)) as { me: Record<string, string> }]),
);

/** Source with comments removed. A guard that reads a comment proves what somebody wrote, not what ships. */
const code = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

/** Every locale carries the key, and none of them carries an empty string for it. */
function keyEverywhere(key: string) {
  for (const l of LOCALES) {
    const v = MESSAGES[l].me[key];
    expect(typeof v === 'string' && v.trim() !== '', `me.${key} missing or blank in ${l}.json`).toBe(true);
  }
}

// ─────────────────────────────────────────────────────────────────────────────────────────────────────
describe('A · one calendar on Self Overtime, and one application form at both addresses', () => {
  it('the form picks its date in a date field, not on a calendar, and stays bound to the one action', () => {
    // 9f7e15ef: the month calendar for choosing a date is gone; the Calendar view of the list keeps it.
    for (const src of [APPLY, APPLY_PAGE, APPLY_FORM, FIELDS]) expect(src).not.toContain('<OtPlanCalendar');
    expect(APPLY).toContain('dateField={<ApplyDateField />}');
    expect(APPLY).toContain('action={myRequestOvertime}');
    // The day's facts stay on the form, and the month's figures are one line above it.
    expect(APPLY).toContain("t('otCalActuallyClocked')");
    expect(APPLY).toContain('<OvertimeMonthCard figures={figures} today={today} line />');
    expect(MONTH_CARD).toContain("t('otCalThisMonth')");
  });

  it('Self Overtime and the old Apply address draw the same panel, and a calendar date opens it for that date', () => {
    expect(LIST).toContain("if (sp.apply === '1') {");
    expect(LIST).toContain('<OvertimeApplyPanel');
    expect(APPLY_PAGE).toContain('<OvertimeApplyPanel');
    expect(LIST).toContain('dayHrefBase={LIST_PATH}');
    expect(LIST).toContain('dayHrefSuffix={`&apply=1&view=calendar&month=${month}`}');
    // The old address keeps its parameters: a chat card's window, a chosen employee, a refusal.
    expect(APPLY_PAGE).toContain('asked={{ date: sp.date, dateTo: sp.dateTo, start: sp.start, end: sp.end }}');
    expect(APPLY_PAGE).toContain("attendanceOnBehalfSubject(s, 'request', sp.onBehalfOf)");
    expect(APPLY_PAGE).toContain('<ErrorBanner message={sp.error} />');
  });

  it('the This month card is on top of the main page, before the list', () => {
    const card = LIST.indexOf('<OvertimeMonthCard figures={figures} today={today} />');
    expect(card).toBeGreaterThan(-1);
    expect(card).toBeLessThan(LIST.indexOf("t('otRecViewRecords')"));
  });

  it('the Self Overtime list offers the SAME component behind a Records / Applications / Calendar switch', () => {
    expect(LIST).toContain('<OtPlanCalendar');
    expect(LIST).toContain("from '@/components/ot-plan-calendar'");
    // d1ac7134: the table view became Overtime Records (default) and Applications (the former table).
    expect(LIST).toContain("t('otRecViewRecords')");
    expect(LIST).toContain("t('otRecViewApplications')");
    expect(LIST).toContain("t('otViewCalendar')");
    // A second grid written for the list is the failure this component exists to prevent.
    expect(code(LIST).includes('grid-cols-7'), 'the list must not grow a month grid of its own').toBe(false);
    expect(code(APPLY).includes('grid-cols-7'), 'nor must the apply screen').toBe(false);
  });

  it('the calendar resolves its month maths through lib/roster-month, not its own copy', () => {
    // The whole reason the shared module exists: the OT calendar and the duty roster must not disagree
    // about which dates a month contains or which weekday one falls on.
    expect(CAL).toContain("from '@/lib/roster-month'");
    expect(CAL).toContain('monthDates(month)');
    expect(CAL).toContain('isoWeekdayOf(first)');
  });

  it('the dates are real links, so the grid works with scripting off and with the keyboard', () => {
    expect(CAL).toContain('<Link');
    expect(CAL).toContain('data-otcal-date={iso}');
    expect(CAL).toContain("aria-current={isSelected ? 'date' : undefined}");
    // Arrow keys are an ADDITION to tab order, never a replacement for it.
    expect(CAL).toContain('onKeyDown');
    for (const k of ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']) expect(CAL).toContain(k);
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────────────────
describe('B · the refusals the approved plan owes the reporter', () => {
  const SURFACE = [code(APPLY), code(APPLY_PAGE), code(APPLY_FORM), code(FIELDS), code(LIST), code(CAL)].join('\n').toLowerCase();

  it('no Draft and no Resubmit — the stored status vocabulary has four values and this round adds none', () => {
    for (const word of ['draft', 'resubmit']) {
      expect(SURFACE.includes(word), `"${word}" is not a status this system has`).toBe(false);
    }
  });

  it('no second overtime period — one pending request per (employment, date) is a database index', () => {
    for (const marker of ['ot 1', 'ot 2', 'ot1', 'ot2', 'add another ot', 'second ot period']) {
      expect(SURFACE.includes(marker), `"${marker}" would promise a second plan the index forbids`).toBe(false);
    }
  });

  it('no special cross-midnight notation — strict HH:mm supports approved overnight plans', () => {
    expect(SURFACE.includes('2100-')).toBe(false);
    expect(SURFACE.includes('0300+')).toBe(false);
    expect(FIELDS).toContain('plannedOvertimeMinutes(start, end)');
    expect(plannedOvertimeMinutes('22:00', '01:30')).toBe(210);
    expect(plannedOvertimeMinutes('21:00', '18:00')).toBe(1260);
    expect(plannedOvertimeMinutes('21:00', '21:00')).toBeNull();
    expect(plannedOvertimeMinutes('2100-', '0300+')).toBeNull();
  });

  it('no second OT request route; private clock routes stay separate', () => {
    // 9f7e15ef stage 2 is the "later phase" this case used to keep out (several dates in one application). They go through
    // the one action and the one form; test/overtime-application-*-9f7e15ef cover them.
    expect((code(APPLY) + code(APPLY_FORM) + code(FIELDS) + code(DATES) + code(TABLE)).match(/action=\{my\w+\}/g)).toEqual(['action={myRequestOvertime}']);
    expect(code(FIELDS)).not.toContain('/api/attendance');
    expect(fs.readdirSync(root('app/api/attendance')).sort()).toEqual(['clock', 'photo', 'today']);
    const photoRoute = read('app/api/attendance/photo/[id]/route.ts');
    expect(photoRoute).toContain('clockApiSession');
    expect(photoRoute).toContain('clockCapturePhoto');
    expect(photoRoute).toContain('no-store');
    expect(photoRoute).not.toContain('requestAttendanceCorrection');
  });

  it('the 104-hour ceiling and the long-plan threshold stay where they are', () => {
    // The ceiling is read from the service's own figure, never restated as a literal on the screen…
    expect(APPLY).toContain('cap.capMinutes');
    expect(FIELDS).toContain('capMinutes');
    expect(/\b104\b/.test(code(APPLY) + code(FIELDS) + code(LIST)), 'no hardcoded 104 on the screen').toBe(false);
    // …and there is no setting for either of them here.
    expect(SURFACE.includes('capsetting')).toBe(false);
    expect(SURFACE.includes('longplan')).toBe(false);
  });

  it('the Self Overtime list gains Approved hours and NOT Day Type or Actual Hours', () => {
    expect(LIST).toContain("t('otApprovedHoursColumn')");
    expect(LIST).toContain('p.approvedOtMinutes != null');
    // Day type is one scheduling resolution per row and actual hours one attendance lookup per row, on a
    // list of up to a hundred plans across arbitrary months.
    const listCode = code(LIST);
    expect(listCode.includes('otCalWorkingDay'), 'no per-row day type on the list').toBe(false);
    expect(listCode.includes('attendanceForEmploymentRange'), 'no per-row attendance lookup on the list').toBe(false);
    // The calendar's two extra reads are paid for only when the calendar is the view on screen.
    expect(LIST).toContain('isCalendar ? otPlanCalendarMonth(s, me.employmentId, month) : Promise.resolve([])');
  });

  it('keeps month-end and long-plan warnings nonblocking when an approval route is available', () => {
    // The approved routing change is the only guard on Submit. Warnings must not become a second guard.
    // 9f7e15ef stage 2: an application for several dates with none ticked has nothing to send.
    expect(code(APPLY)).toContain('<ApplySubmitButton available={route.available} />');
    expect(code(APPLY)).not.toMatch(/\bdisabled\b/);
    expect(code(DATES).match(/\bdisabled\b(?:=\{[^}]*\})?/g)).toEqual(['disabled={!available || ticked.length === 0}']);
    expect(code(FIELDS)).not.toMatch(/\bdisabled\b/);
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────────────────
describe('C · exactly the four statuses the database has', () => {
  it('the calendar’s dot vocabulary IS the stored enum', () => {
    const t = CAL.match(/export type OtCalendarPlanStatus =([^;]*);/);
    expect(t, 'OtCalendarPlanStatus must stay a plain literal union this guard can read').not.toBeNull();
    const offered = [...t![1].matchAll(/'([a-z_]+)'/g)].map((m) => m[1]);
    expect(offered).toEqual([...attendanceCorrectionStatusEnum.enumValues]);
    // Both maps are keyed by the union, so a status added without a colour or without a word is a type
    // error rather than a silently grey, silently unlabelled dot.
    expect(CAL).toContain('const PLAN_DOT: Record<OtCalendarPlanStatus, string>');
    expect(CAL).toContain('const PLAN_LABEL_KEY: Record<OtCalendarPlanStatus, string>');
  });

  it('`cancelled` still reads "Withdrawn" on an overtime row, on the grid as well as in the table', () => {
    expect(MESSAGES.en.me.otCalPlanWithdrawn).toBe('Withdrawn');
    expect(MESSAGES.en.me.otStatusWithdrawn).toBe('Withdrawn');
    expect(LIST).toContain('statusLabel(p.status, t, true)');
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────────────────
describe('D · every colour also carries text', () => {
  it('each day shade has a word, and each cell renders it', () => {
    const t = CAL.match(/export type OtCalendarKind =([^;]*);/);
    expect(t).not.toBeNull();
    const kinds = [...t![1].matchAll(/'([a-z_]+)'/g)].map((m) => m[1]);
    expect(kinds).toEqual(['workday', 'rest_day', 'off_day', 'holiday']);
    expect(CAL).toContain('const KIND_CLS: Record<OtCalendarKind, string>');
    expect(CAL).toContain('const KIND_LABEL_KEY: Record<OtCalendarKind, string>');
    // The word is in the cell itself, not only in the legend: a legend is a second place to look.
    expect(CAL).toContain('<span className="sr-only">{kindLabel}</span>');
    expect(CAL).toContain('aria-label={[iso, kindLabel');
    // …and the outline state is named too, because "no roster entry" is the one state with no fill.
    expect(CAL).toContain("t('otCalNoRosterEntry')");
  });

  it('the ‹ › month steppers are named for a screen reader', () => {
    expect(CAL).toContain("aria-label={t('otCalPreviousMonth')}");
    expect(CAL).toContain("aria-label={t('otCalNextMonth')}");
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────────────────
describe('E · the two right-hand panels, and what happened to their keys', () => {
  it('the blue "kind of day" panel and the green explainer are off the screen', () => {
    for (const key of ['otDayTypeHeading', 'otDayTypeOrdinary', 'otDayTypeRestDay', 'otDayTypeHoliday', 'otWarnNotBlockHeading', 'otWarnNotBlockBody']) {
      expect(code(APPLY).includes(key), `${key} must no longer be rendered on Apply OT Plan`).toBe(false);
    }
    // The sentence they carried is now the day card's chip plus its From line — ONE place answering
    // "what kind of day is this", which is what the reporter asked for.
    expect(APPLY).toContain('KIND_LABEL[day.kind]');
    expect(APPLY).toContain("t('otCalFrom')");
  });

  it('their keys are RETIRED, not deleted — every catalogue still carries them', () => {
    for (const key of ['otDayTypeHeading', 'otDayTypeOrdinary', 'otDayTypeRestDay', 'otDayTypeHoliday', 'otWarnNotBlockHeading', 'otWarnNotBlockBody', 'otNothingSavedUntilSubmit', 'otDateOpensTomorrow']) {
      keyEverywhere(key);
    }
  });

  it('the standing "you already have an approved plan" sentence is still never rendered unguarded', () => {
    // It used to tell a brand-new employee they had something to withdraw. What replaced it is a query
    // result: the day card lists the plans that actually exist for the selected date.
    expect(code(APPLY).includes('otAlreadyApprovedForDate')).toBe(false);
    keyEverywhere('otAlreadyApprovedForDate');
    expect(APPLY).toContain('plansOnDate.length > 0');
    expect(APPLY).toContain('myOvertimePlans(s, employmentId, { from: date, to: date })');
  });

  it('ec30b2e9 (r364) — the refusal the ErrorBanner prints comes from the CATALOGUE, in two dated flavours', () => {
    // THE CLAIM THIS REPLACES, which stood in a comment on APPLY and was half wrong:
    //   "The key me.otAlreadyApprovedForDate is kept for that path".
    // It was not kept for that path — it names no date, and the action needs one. There are now TWO
    // refusals, they read differently because the way out of each differs, and both are resolved in
    // app/me/actions.ts where the typed error is caught. me.otAlreadyApprovedForDate is RETIRED, not
    // deleted (asserted above), and this screen must still never render it.
    for (const key of ['otPlanApprovedNotCounted', 'otAlreadyCountedForDate']) {
      keyEverywhere(key);
      for (const l of LOCALES) {
        expect(MESSAGES[l].me[key], `me.${key} must interpolate the date in ${l}.json`).toContain('{date}');
      }
    }
    // Statically resolvable keys — a computed t(`me.${x}`) is invisible to test/i18n-coverage.test.ts.
    expect(code(ACTIONS)).toContain("t('otPlanApprovedNotCounted', { date: e.date })");
    expect(code(ACTIONS)).toContain("t('otAlreadyCountedForDate', { date: e.date })");
    // And the localizer runs BEFORE the one refusal redirect rather than adding a second one — the
    // redirect count and the date-carrying rule are pinned by §F below.
    expect(code(ACTIONS)).toContain('const msg = await localizeOvertimeRequestError(e, onBehalfOf !== null);');
  });

  it('the footer no longer promises the superior is told "the moment" it arrives', () => {
    // Notifications materialise when dispatchNotifications runs, which is triggered on an ADMIN page
    // load — so "the moment it arrives" is optimistic. The replacement sentence says "when it arrives".
    // 9f7e15ef: it no longer says "You stay on this calendar afterwards" either, because you do not.
    expect(APPLY).toContain("t('otApplySubmitHelp')");
    expect(MESSAGES.en.me.otApplySubmitHelp.includes('the moment')).toBe(false);
    expect(MESSAGES.en.me.otApplySubmitHelp).toContain('when it arrives');
    expect(APPLY).toContain("behalfEmploymentId ? '' : ` ${t('otApplyThenList')}`");
    expect(code(APPLY)).not.toContain('otStaysOnCalendarHelp');
    keyEverywhere('otStaysOnCalendarHelp');
  });
  it('does not name a reporting-line superior as the configured workflow approver', () => {
    expect(APPLY).toContain("ownAttendanceSubmissionRoute(s, employmentId, 'self_overtime')");
    // 237c31e6: "Goes to" is the approval progress panel — every level and approver from the configured route, or the
    // native submission refusal — rendered by the shared component rather than the first approver's name.
    expect(APPLY).toContain('AttendanceSubmissionRouteProgress({ route })');
    expect(APPLY).not.toContain('route.firstApprovers');
    expect(read('components/attendance-route-progress.tsx')).toContain('submissionRefusals.');
    expect(LIST).toContain('p.assignedApproverNames');
    expect(MESSAGES.en.me.overtimeRequestHelp).not.toContain('goes to your superior');
    for (const messages of Object.values(MESSAGES)) {
      expect(messages.me.otWorkflowGoesTo.trim().length).toBeGreaterThan(0);
      expect(messages.me.otWorkflowGoesToHelp.trim().length).toBeGreaterThan(0);
    }
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────────────────
describe('F · the contract between the form and the server action', () => {
  it('the form still posts exactly the field names the action reads', () => {
    for (const name of ['plannedStart', 'plannedEnd', 'otMinutes']) {
      expect(FIELDS.includes(`name="${name}"`), `the island must keep posting ${name}`).toBe(true);
    }
    expect(FIELDS).not.toContain('name="otHours"');
    expect(FIELDS).not.toContain('name="otReasonCategory"');
    expect(APPLY).toContain('name="reason"');
    // 9f7e15ef: the date is typed again, once, in the row of the times. It is the only field posting `date`.
    expect(code(APPLY_FORM).replace(/\s+/g, ' ')).toContain('type="date" name={name} required');
    expect((code(APPLY) + code(APPLY_FORM) + code(FIELDS) + code(TABLE)).match(/name="date"/g)).toHaveLength(1);
    // Stage 2: the last date and the ticked dates are fields of their own.
    expect(APPLY_FORM).toContain('name="dateTo"');
    expect(TABLE).toContain('name="dates"');
  });

  it('Remarks and Attachment are offered, and the action posts both', () => {
    expect(APPLY).toContain('name="remark"');
    expect(APPLY).toContain('name="attachment"');
    // The retained live form sends FormData to the same server action, including its file,
    // without a navigation or reset on routing refusal. Native fallback must never put input in a URL.
    const form = APPLY.match(/<OvertimeApplyForm\b[^>]*action=\{myRequestOvertime\}[^>]*>/)?.[0];
    expect(form).toBeDefined();
    expect(code(APPLY_FORM).replace(/\s+/g, ' ')).toContain('<AttendanceSubmissionForm action={action}');
    const wrapper=read('components/attendance-submission-form.tsx');
    expect(wrapper).toContain('new FormData(event.currentTarget)');
    expect(wrapper).toContain('<form action={action as');
    expect(wrapper).toContain('await action(data)');
    const fn = ACTIONS.slice(ACTIONS.indexOf('export async function myRequestOvertime'));
    const body = fn.slice(0, fn.indexOf('\n}\n') + 3);
    expect(body).toContain("formData.get('remark')");
    expect(body).toContain("formData.get('attachment')");
    expect(body).toContain('remark: remark || null');
    expect(body).toContain('addAttendanceCorrectionAttachment');
    // ORPHAN PREVENTION: the file is refused BEFORE the request row commits, so a rejected upload never
    // leaves a pending request behind. The order of these two lines is the whole rule.
    expect(body.indexOf('assertAttendanceAttachmentAcceptable')).toBeGreaterThan(-1);
    expect(
      body.indexOf('assertAttendanceAttachmentAcceptable') < body.indexOf('await requestAttendanceCorrection'),
      'the file must be validated before the request row is created',
    ).toBe(true);
  });

  it('blank hidden minutes are derived server-side; supplied minutes must agree with the window', () => {
    const fn = ACTIONS.slice(ACTIONS.indexOf('export async function myRequestOvertime'));
    const body = fn.slice(0, fn.indexOf('\n}\n') + 3);
    expect(body).toContain('plannedOvertimeMinutes(plannedStart, plannedEnd)');
    expect(body).toContain('if (derivedMinutes == null) throw');
    expect(body).toContain('requestedOtMinutes = derivedMinutes;');
    expect(body).toContain('!Number.isSafeInteger(value)');
    expect(body).toContain('value !== derivedMinutes');
    expect(FIELDS).toContain('value={derivedMinutes ?? \'\'}');
    expect(body).toContain('derivedMinutes == null && otHoursRaw');
    expect(body).toContain('hours > 24');
    expect(body).not.toContain('otReasonCategory');
    expect(code(APPLY)).not.toContain('initialOtMinutes');
    expect(code(FIELDS)).not.toContain('initialOtMinutes');
  });

  it('the common refusal redirect carries the date, and success goes back to Self Overtime', () => {
    const fn = ACTIONS.slice(ACTIONS.indexOf('export async function myRequestOvertime'));
    const body = fn.slice(0, fn.indexOf('\n}\n') + 3);
    // The refusal names the apply screen AND the date the employee picked. The non-negative-hours one used to
    // drop it and reset the form to tomorrow.
    const redirects = [...body.matchAll(/redirect\(\s*\n?\s*`([^`]*)`/g)].map((m) => m[1]);
    expect(redirects, 'validation and service failures share one refusal').toHaveLength(1);
    expect(redirects[0]).toContain('${PLAN_OT_PAGE}/apply');
    expect(redirects[0]).toContain('date=${encodeURIComponent(date)}');
    // 9f7e15ef: success has one address, whether the browser or the form on screen follows it. The return query
    // is rebuilt by its owner, never copied from the post (test/plan-ot-apply-action.test.ts §3 reads the result).
    expect(body.match(/redirect\(next\)/g)).toHaveLength(1);
    expect(body).toContain('return { navigate: next, refreshShellApprovals: true };');
    expect(body).toContain("selfOvertimeReturnQuery(String(formData.get('returnQuery') ?? ''), date, todayInKualaLumpur())");
    // Saves keep the app frame (ADR 0181 decision 4): nothing here redraws it.
    expect(body).not.toContain('revalidatePath');
  });

  it('on a phone Submit is pinned to the bottom of the screen, and is an ordinary footer row from lg up', () => {
    // The approved picture draws it pinned, with the hours and the date beside it. `sticky bottom-0`
    // only works because nothing between this row and `main` clips overflow — components/ui/card.tsx
    // carries no overflow-hidden, and the scroll container is main itself (app/layout.tsx).
    //
    // ⚠️ c7c69a18 (r369) MOVED THE BREAKPOINT FROM `md` TO `lg`, and this case is UPDATED rather than
    // loosened. Until then it asserted, and the case was titled, "an ordinary footer row from md up":
    //     expect(APPLY).toContain('md:static');
    //     // Single column below md, two from md up — the calendar on top, the day panel and the form under it.
    //     expect(APPLY).toContain('grid gap-4 md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]');
    // ce5ded11's reading was not wrong, it was superseded by the reporter's own measurement: at 768px the
    // month grid and the form sat side by side at about 300px and 450px, so the calendar was squeezed. The
    // columns now stack until 1024px. The footer moves WITH them deliberately — a footer that un-pinned at
    // `md` while the form was still one stacked column would disagree with the layout across that band.
    expect(APPLY).toContain('sticky bottom-0');
    expect(APPLY).toContain('lg:static');
    // Staging, 23 December 2026: with the sentence inside it the pinned bar was 157 px tall at 375 px and lay over End
    // Time. Only the buttons are pinned; the sentence is read at the end of the form, and the wrapper takes no box on a
    // phone, or the bar would stick inside the wrapper instead of the form.
    const bar = APPLY.slice(APPLY.indexOf('sticky bottom-0'));
    expect(APPLY.indexOf("t('otApplySubmitHelp')")).toBeLessThan(APPLY.indexOf('sticky bottom-0'));
    expect(bar).toContain('data-apply-cancel');
    expect(bar).toContain('<ApplySubmitButton');
    expect(DATES).toContain("t('otSubmitPlan')");
    expect(APPLY).toContain('<div className="contents lg:flex ');
    expect(read('components/ui/card.tsx').includes('overflow-hidden'), 'a clipping Card would strand the sticky bar').toBe(
      false,
    );
    // 9f7e15ef: one column of rows; reason and remark, then attachment and approval, stand side by side from lg up.
    expect(APPLY).toContain('<div className="grid items-start gap-3 lg:grid-cols-2">');
    // And the old breakpoint is gone from the page, not merely joined by the new one: `md:static` beside
    // `lg:static` would leave the footer un-pinning a breakpoint early, which is the defect this pins.
    expect(code(APPLY).includes('md:'), 'no `md:` variant survives on this screen').toBe(false);
  });

  it('the overtime start is prefilled from the scheduled finish on a working day, and nowhere else', () => {
    // A rest day, a public holiday and an off day have no scheduled finishing time; guessing one would
    // put a figure in front of the approver that nobody chose.
    // 9f7e15ef stage 2: the rule is each date's own (lib/overtime-application.ts), and only an untouched box follows it.
    expect(shiftEndStart({ kind: 'workday', shiftEnd: '18:00' })).toBe('18:00');
    for (const kind of ['rest_day', 'holiday', 'off_day', null] as const) expect(shiftEndStart({ kind, shiftEnd: '18:00' })).toBe('');
    expect(DATES).toContain('start: typedStart ?? prefill');
    expect(FIELDS).toContain("'otStartFromShiftEnd'");
  });

  it('9f7e15ef — the form holds still: fixed columns, one place for messages, the same day rows for every date', () => {
    const fields = code(FIELDS);
    expect(fields).toContain('xl:grid-cols-[10rem_10rem_9rem_9rem_minmax(0,1fr)_minmax(0,1fr)]');
    // The message place is outside every condition and has a height of its own, so no message moves the fields. What it does
    // on screen is measured in test/overtime-application-form-9f7e15ef.browser.test.tsx.
    const note = fields.match(/^      <div role="status" data-time-note className="([^"]+)">$/m)?.[1].split(' ') ?? [];
    expect(note).toContain('overflow-y-auto');
    // One fixed height for every width: no minimum, no "as high as its words".
    expect(note.filter((name) => /^(\w+:)?h-\d+$/.test(name)).length).toBeGreaterThanOrEqual(1);
    expect(note.filter((name) => /^(\w+:)?(min-h-|max-h-|h-(auto|fit|min|max))/.test(name))).toEqual([]);
    expect(note.some((name) => /^h-\d+$/.test(name)), 'a height without a width condition').toBe(true);
    // Seven facts about the day, none of them conditional, and a line for "already filed" that is always there. The seventh is
    // what is also true of the date (274894d1): it is there for every date, so that it moves nothing.
    const panel = code(APPLY);
    const facts = panel.slice(panel.indexOf('<dl '), panel.indexOf('</dl>'));
    expect(facts.match(/<Fact\b/g)).toHaveLength(7);
    expect(facts).not.toMatch(/&&\s*\(?\s*<Fact|\?\s*\(?\s*<Fact/);
    expect(panel).toContain("t('otApplyNothingFiled')");
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────────────────
describe('G · the dynamically-resolved keys, which Check C of i18n-coverage cannot see', () => {
  it('every day-kind, plan-status and "From" key resolves in all six catalogues', () => {
    const kinds = ['otCalWorkingDay', 'otCalRestDay', 'otCalPublicHoliday', 'otCalOffDay'];
    const statuses = ['otCalPlanPending', 'otCalPlanApproved', 'otCalPlanRejected', 'otCalPlanWithdrawn'];
    // One per RUNG of the scheduling ladder, plus the two the default-shift rung splits into and the
    // holiday sentence — six, because "your usual shift's rest day" and "…off day" are paid differently.
    const from = [
      'otCalFromRoster',
      'otCalFromRosterRest',
      'otCalFromUsualShift',
      'otCalFromUsualRest',
      'otCalFromUsualOff',
      'otCalFromHoliday',
      'otCalFromPolicy',
    ];
    for (const k of [...kinds, ...statuses, ...from]) keyEverywhere(k);
    // …and every one of them is actually named in the source that resolves it, so a key set that drifts
    // from the code fails here rather than rendering a raw key on somebody's screen.
    for (const k of kinds) expect(CAL + APPLY, `${k} is never referenced`).toContain(k);
    for (const k of statuses) expect(CAL, `${k} is never referenced`).toContain(k);
    for (const k of from) expect(APPLY, `${k} is never referenced`).toContain(k);
  });

  it('none of the new captions is the English string copied across', () => {
    const newKeys = Object.keys(MESSAGES.en.me).filter((k) => /^otCal|^otView|^otStaysOnCalendar|^otStartFromShiftEnd|^otApprovedHoursColumn/.test(k));
    expect(newKeys.length, 'this round added a real set of captions').toBeGreaterThan(40);
    const copies: string[] = [];
    for (const l of LOCALES.filter((x) => x !== 'en')) {
      for (const k of newKeys) {
        if (k !== 'otCalHoursValue' && MESSAGES[l].me[k] === MESSAGES.en.me[k]) copies.push(`${l}.${k}`);
      }
    }
    expect(copies, `untranslated: ${copies.join(', ')}`).toEqual([]);
    // A symbolic placeholder has no words to translate; the duration carries its units already.
    for (const l of LOCALES) expect(MESSAGES[l].me.otCalHoursValue).toBe('{hours}');
    expect(formatMinutesToHM(150)).toBe('2h30m');
    expect(formatMinutesToHM(45)).toBe('45m');
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────────────────
/**
 * H · c7c69a18 (r369) — THE FIELD NAMES. The reporter reads this screen in the words on it, and two of
 * the three names here were developer phrasing that reached production: "Planned start" / "Planned end"
 * for boxes that hold a start and an end time, and "Overtime hours" over a figure the same screen also
 * calls a duration. Pinned because a label is exactly the kind of change a later round reverts without
 * noticing it was asked for.
 */
describe('H · c7c69a18 — the field names this screen asks for', () => {
  it('the two time boxes read Start Time and End Time in all six catalogues, on the SAME keys', () => {
    // A VALUE rename, not a key rename: the keys carry no screen wording, so nothing else moves with them.
    // They read "Planned start" and "Planned end" from 1e9145d4 until c7c69a18.
    expect(FIELDS).toContain("t('plannedStartLabel')");
    expect(FIELDS).toContain("t('plannedEndLabel')");
    expect(MESSAGES.en.me.plannedStartLabel).toBe('Start Time');
    expect(MESSAGES.en.me.plannedEndLabel).toBe('End Time');
    for (const k of ['plannedStartLabel', 'plannedEndLabel']) keyEverywhere(k);
    const copies = LOCALES.filter((l) => l !== 'en').flatMap((l) =>
      (['plannedStartLabel', 'plannedEndLabel'] as const)
        .filter((k) => MESSAGES[l].me[k] === MESSAGES.en.me[k])
        .map((k) => `${l}.${k}`),
    );
    expect(copies, `untranslated: ${copies.join(', ')}`).toEqual([]);
  });

  it('the approved running total is "Overtime Hours", on a key of this screen’s own, and the old key is retired in place', () => {
    expect(FIELDS).toContain("t('otDurationLabel')");
    expect(code(FIELDS).includes("t('otHoursLabel')"), 'this screen is off the shared key now').toBe(false);
    expect(MESSAGES.en.me.otDurationLabel).toBe('Overtime Hours');
    expect(MESSAGES.en.me.otComputedHoursHelp).toBe('Worked out from Start Time and End Time.');
    keyEverywhere('otComputedHoursHelp');
    keyEverywhere('otDurationLabel');
    // RETIRED, NEVER DELETED. me.otHoursLabel is unreferenced after this round and stays in all six
    // catalogues at its own wording, so anything that resolves it later does not silently acquire this
    // screen's. (The approved plan's build note said app/approvals/page.tsx shares this key; it does not —
    // that file opens getTranslations('approvals') and reads approvals.otHoursLabel, whose value is "OT".)
    keyEverywhere('otHoursLabel');
    expect(MESSAGES.en.me.otHoursLabel, 'the retired key keeps its own wording').toBe('Overtime hours');
  });
});
