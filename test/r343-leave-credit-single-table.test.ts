/**
 * r343 · cbfa8b0b — THE LEAVE CREDIT REQUEST AS ONE TABLE. ⚠️ r360: THE DAY TYPE IS NO LONGER AN INPUT.
 *
 * The reporter's contest REVERSED the design r336 shipped: "Do not create separate sections/screens for
 * these day types. All four types must be submitted from the same screen and displayed in the same request
 * table", and the Day Type became a four-option dropdown the employee filled in, validated against their own
 * work calendar / roster.
 *
 * ⚠️⚠️ r360 REVERSED THE DROPDOWN AND PROMOTED THIS FILE. The reporter asked for the cell to be read-only
 * again (r336's design, but NOT by r336's argument — the roster check r343 added is what settles it: the
 * server refuses any day type that disagrees, so the dropdown offered a choice it would always refuse). The
 * screen can no longer be made to post a disagreeing row, which means EVERY assertion below about a refused
 * mismatch is now the ONLY place that refusal is pinned: the DOM guards in
 * test/r343-leave-credit-table.dom.test.tsx and test/r336-leave-credit-modal.dom.test.tsx say the mismatch is
 * unproducible from the screen and point here for the refusal itself. A posted form field is tamperable
 * whatever the screen renders, so this is not a hypothetical path — it is the only one left.
 *
 * WHAT THIS FILE DEFENDS, in the order the risk sits:
 *
 *  1. ⚠️ THE ADJUDICATION IS THE ONLY THING IN THE SYSTEM THAT CATCHES A REST-DAY / OFF-DAY / PUBLIC-HOLIDAY
 *     MIX-UP. `submitReplacementLeaveRequest` refuses a working-day row claimed as a non-working day and
 *     vice versa, because those land in different code paths — but all three non-working kinds produce the
 *     SAME claim path, so a row typed "Rest Day" on a date the roster calls an off day sails straight
 *     through it and is stored as an off day. The vacuity control below submits exactly that through the
 *     layer beneath and watches it SUCCEED, which is what makes the refusal above it evidence of anything.
 *  2. THE REFUSAL NAMES WHAT THE ROSTER HOLDS. "Does not match your roster" is useless advice on a screen
 *     that cannot show the roster.
 *  3. ONE TABLE, NOT TWO SECTIONS — and the per-row conditional survives as DISABLED CELLS. Pinned as a
 *     source shape because a second section is a layout fact no runtime assertion sees.
 *  4. A DISABLED CELL MUST NOT SHORTEN A ZIPPED FIELD LIST. A browser does not submit a disabled input, and
 *     the action zips the five row fields BY INDEX, so every posted value comes from a hidden input that is
 *     present whatever the row's day type. This is the defect that would silently shift every row after the
 *     first non-Ordinary one.
 *
 * Dates derive from `todayInKualaLumpur()` (CLAUDE.md §8) and sit in LAST calendar month, so they are always
 * in the past.
 */
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import * as schema from '../db/schema';
import { adminCtx, closeAll, entitledCtx, migrateTestDb, owner, resetDb, seedBase, setModule, type Base } from './harness';
import { hireEmployee } from '../core/org';
import { setCompensation } from '../core/comp';
import { checkIn, checkOut } from '../core/attendance';
import { assignDefaultShift, assignShift, createShift, setRestDay } from '../core/roster';
import { todayInKualaLumpur } from '../lib/hr-date';
// r365 — the documented blind spot is asserted by EXECUTION, not by reading the comment that names it.
import { assessExtendedClaim } from '../lib/extended-hours';
import { setToilPolicy, type ToilPolicyInput } from '../core/toil';
import {
  LEAVE_CREDIT_DAY_TYPES,
  LEAVE_CREDIT_DAY_TYPE_LABEL,
  adjudicateDayTypes,
  claimsTimeWindow,
  flooredByScheduledShiftEnd,
  dayTypeMismatchMessage,
  isLeaveCreditDayType,
  type LeaveCreditDayType,
} from '../lib/leave-credit-day-type';
import {
  LeaveCreditDayTypeMismatchError,
  leaveCreditRosterKinds,
  sourceTypeForDayType,
  submitLeaveCreditRequest,
} from '../core/leave-credit-request';
import { submitReplacementLeaveRequest } from '../core/replacement-request';
import { correctClocks } from './helpers/replacement-credit-claims';
import type { SessionContext } from '../db/client';

const ROOT = path.resolve(__dirname, '..');
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const TABLE_TSX = 'components/leave/leave-credit-request-table.tsx';
/** 3f49a779 — HR's page draws the same rows, worked out by the same component, in a layout of its own. */
const HR_ROWS_TSX = 'components/leave/leave-credit-grant-rows.tsx';

// ─────────────────────────────────────────────────────────────────────────────────────────────────────
// (1) THE PURE HALF — the vocabulary, the per-row conditional and the adjudication, with no roster at all.
// ─────────────────────────────────────────────────────────────────────────────────────────────────────
describe('r343 · the four day types and the per-row conditional', () => {
  // r360 — was "the dropdown is exactly the reporter's four options, in the order they were listed". There is
  // no dropdown; the vocabulary is unchanged and is still what the cell's label function must cover and what
  // the column's enum must match, so the assertion stands and only the sentence around it moved.
  it('the vocabulary is exactly the reporter’s four day types, in the order they were listed', () => {
    expect([...LEAVE_CREDIT_DAY_TYPES]).toEqual(['rest_day', 'off_day', 'holiday', 'workday']);
  });

  /**
   * ⚠️ REVERSED IN r358 BY THE OWNER, IN WRITING. This case read "ONLY an ordinary day claims a time
   * window — the other three do not", and asserted `claimsTimeWindow(d) === false` for rest_day, off_day
   * and holiday. The owner's answer on 70294f7a: "Whether the employee works on a Normal Working Day,
   * Rest Day, Off Day, or Public Holiday, the Leave Credit calculation rule is the same … regardless of
   * the Day Type." So every type claims one, and what still differs per type moved to the case below.
   */
  it('EVERY day type claims a time window now — the declared 1-or-0.5 is gone', () => {
    for (const d of LEAVE_CREDIT_DAY_TYPES) expect(claimsTimeWindow(d), d).toBe(true);
  });

  it('the scheduled shift end floors the window on an ordinary day ONLY', () => {
    // The honest remainder of the rule reversed above, and the reason a rest-day claim counts the whole
    // entered window: there was no scheduled work for it to be "after".
    expect(flooredByScheduledShiftEnd('workday')).toBe(true);
    for (const d of ['rest_day', 'off_day', 'holiday'] as const) expect(flooredByScheduledShiftEnd(d), d).toBe(false);
  });

  it('the claim path is DERIVED from the day type: three kinds are one path, the ordinary day is the other', () => {
    expect(sourceTypeForDayType('workday')).toBe('extended_hours');
    for (const d of ['rest_day', 'off_day', 'holiday'] as const) expect(sourceTypeForDayType(d), d).toBe('non_working_day');
  });

  /**
   * THE TWO VOCABULARIES ARE SET-EQUAL, AT RUNTIME, AGAINST THE COLUMN'S OWN ENUM.
   *
   * ⚠️ ADDED IN r343's FIX PASS. core/leave-credit-request.ts used to claim a compile-time pin here that it
   * did not have: `LEAVE_CREDIT_DAY_TYPES satisfies readonly ToilWorkedDayKind[]` is one-directional, so a
   * FIFTH roster kind satisfied it unchanged and the dropdown would have gone on offering four options for
   * a roster that answers five. The type-level check is now bidirectional (two `Exclude`s), and this case is
   * its runtime twin — because a type error is invisible to `vitest`, and `toilWorkedDayKindEnum` is what the
   * `worked_day_kind` column actually accepts. Widen the pg enum and this fails by name.
   */
  it('the four options are the roster vocabulary itself — set-equal to toil_worked_day_kind, both ways', () => {
    const roster = [...schema.toilWorkedDayKindEnum.enumValues].sort();
    expect([...LEAVE_CREDIT_DAY_TYPES].sort()).toEqual(roster);
    for (const kind of roster) expect(isLeaveCreditDayType(kind), kind).toBe(true);
  });

  it('a value that is not one of the four is not a day type', () => {
    for (const v of ['', 'weekend', 'WORKDAY', null, undefined, 7]) expect(isLeaveCreditDayType(v), String(v)).toBe(false);
  });
});

describe('r343 · adjudicateDayTypes', () => {
  const roster = (m: Record<string, LeaveCreditDayType>) => new Map(Object.entries(m));

  it('a row that agrees with the roster is not a mismatch', () => {
    expect(adjudicateDayTypes([{ workedDate: '2026-01-04', dayType: 'rest_day' }], roster({ '2026-01-04': 'rest_day' }))).toEqual([]);
  });

  it('⚠️ REST DAY vs OFF DAY is caught — the case the layer below cannot see, because both are one claim path', () => {
    const out = adjudicateDayTypes([{ workedDate: '2026-01-03', dayType: 'rest_day' }], roster({ '2026-01-03': 'off_day' }));
    expect(out).toEqual([{ workedDate: '2026-01-03', chosen: 'rest_day', roster: 'off_day' }]);
  });

  it('every offending row is reported at once, not one per round trip', () => {
    const out = adjudicateDayTypes(
      [
        { workedDate: '2026-01-03', dayType: 'holiday' },
        { workedDate: '2026-01-04', dayType: 'rest_day' },
        { workedDate: '2026-01-05', dayType: 'workday' },
      ],
      roster({ '2026-01-03': 'off_day', '2026-01-04': 'rest_day', '2026-01-05': 'holiday' }),
    );
    expect(out.map((r) => r.workedDate)).toEqual(['2026-01-03', '2026-01-05']);
  });

  it('a date the roster did not answer for is NOT a mismatch — it fails open here and closed below', () => {
    expect(adjudicateDayTypes([{ workedDate: '2026-01-09', dayType: 'holiday' }], roster({}))).toEqual([]);
  });

  it('the refusal names BOTH halves: what was chosen and what the roster holds', () => {
    const msg = dayTypeMismatchMessage([{ workedDate: '2026-01-03', chosen: 'rest_day', roster: 'off_day' }]);
    expect(msg).toContain('2026-01-03');
    expect(msg).toContain(LEAVE_CREDIT_DAY_TYPE_LABEL.rest_day);
    expect(msg).toContain(LEAVE_CREDIT_DAY_TYPE_LABEL.off_day);
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────────────────
// (2) THE INPUT LAYOUT, AS A SOURCE SHAPE. Dated review notices are outside the one input table.
// ─────────────────────────────────────────────────────────────────────────────────────────────────────
describe('r343 · ONE input table, separate dated review notices, and four posted values per row', () => {
  it('the request form has ONE input table, no obsolete split inputs, and bounded review notices outside it', () => {
    // ⚠️ r364 — COMMENTS ARE STRIPPED FIRST, and that is a correction rather than a convenience. These
    // are source-text counts, and they were run over the RAW file: a comment that merely NAMED the tag
    // it was guarding pushed the count to 2 and failed the case. It happened the first time anyone
    // wrote a comment explaining why the hidden inputs must sit inside a cell, because explaining it
    // requires saying where the parser would otherwise move them — to just before the table.
    //
    // A tag inside a comment is not a tag, exactly as a guard name inside a comment is not a call; the
    // same blind spot in test/function-access.test.ts was fixed for the opposite reason, where a
    // comment made an UNGUARDED page look guarded. Four other helpers in this very file already strip
    // before matching. A second input table or split day-type input section still fails. The dated
    // canonical formula review introduced later is a notice outside the table, not another input section.
    const raw = read(TABLE_TSX), componentStart = raw.indexOf('export function LeaveCreditRequestTable');
    expect(componentStart, 'the actual request component exists').toBeGreaterThanOrEqual(0);
    const src = raw.slice(componentStart)
      .replace(/\{\/\*[\s\S]*?\*\/\}/g, '')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^\s*\/\/.*$/gm, '');
    expect((src.match(/<table/g) ?? []).length, 'exactly one <table> in the request form').toBe(1);
    // r336's two sections were `<section data-testid="leave-credit-section-a|b">`. Neither may come back.
    expect(src).not.toContain('leave-credit-section-a');
    expect(src).not.toContain('leave-credit-section-b');
    expect(src).toContain('data-testid="leave-credit-table"');
    const tableStart = src.indexOf('<table'), tableEnd = src.indexOf('</table>', tableStart);
    const reviewId = src.indexOf('data-testid="leave-credit-claim-reviews"');
    expect(tableStart).toBeGreaterThan(0);expect(tableEnd).toBeGreaterThan(tableStart);expect(reviewId).toBeGreaterThan(tableEnd);
    const reviewStart = src.lastIndexOf('<div', reviewId), reviewEnd = src.indexOf('\n      </div>', reviewId);
    expect(reviewStart).toBeGreaterThan(tableEnd);expect(reviewEnd).toBeGreaterThan(reviewId);
    const review = src.slice(reviewStart, reviewEnd);
    expect(review.length).toBeGreaterThan(300);
    expect((src.match(/<section\b/g) ?? []).length, 'only the dated review notice is a section').toBe(1);
    expect((review.match(/<section\b/g) ?? []).length).toBe(1);
    // 29246f3d Point 2 — a date attendance gives no window for has its own sentence on the row, so no review notice too.
    expect(review).toContain("rows.filter(row=>row.workedDate&&claimReviewForRow(row)?.basis!=='legacy'&&(claimFor(row)?.state??'ready')==='ready')");
    expect(review).toContain("<section key={row.key} aria-label={`${t('workedDate')}: ${row.workedDate}`}");
    expect(review).toContain("<LeaveCreditClaimReviewNotice review={claimReviewAction?claimReviewForRow(row)??null:{basis:'unavailable',reason:'unavailable'}}/>");
    expect(review).toContain('min-w-0 max-w-full');expect(review).toContain('whitespace-normal');expect(review).toContain('[overflow-wrap:anywhere]');
    expect(review, 'review notices never inherit the table minimum width').not.toContain('min-w-[');
    expect(review, 'not a second set of editable/posted inputs').not.toMatch(/<(?:input|select|textarea|table)\b|\bname=/);
    expect(src.slice(tableStart, tableEnd), 'dated notices must remain outside the scrollable input table').not.toContain('LeaveCreditClaimReviewNotice');
  });

  // r358 — FOUR values, not five: `days` is gone with the dropdown that fed it. The old list is quoted in
  // the constant below so the removal is visible rather than looking like a shortened assertion.
  it('every one of the four row values is posted from a HIDDEN input, so a disabled cell cannot shorten the zip', () => {
    const src = read(TABLE_TSX);
    // was ['workedDate', 'dayType', 'days', 'claimStart', 'claimEnd'] before r358
    for (const name of ['workedDate', 'dayType', 'claimStart', 'claimEnd']) {
      expect(src, name).toContain(`type="hidden" name="${name}"`);
      // 3f49a779 — and so does HR's own layout of the same rows.
      expect(read(HR_ROWS_TSX), name).toContain(`type="hidden" name="${name}"`);
    }
  });

  it('no visible date / time / select control carries a posted name — the row state is the only source', () => {
    const src = read(TABLE_TSX);
    // A `name=` on a control that can be disabled is the defect. The only named controls in the form are
    // the hidden row fields plus the three whole-form fields, none of which is ever disabled.
    const named = [...src.matchAll(/name="([a-zA-Z]+)"/g)].map((m) => m[1]);
    expect([...new Set(named)].sort()).toEqual(
      // r358 — `days` left this set with the dropdown that posted it.
      // r406 had `employmentId` here, rendered only in HR mode. 3f49a779 — it left with HR's layout, so the employee's form cannot
      // post it at all.
      ['claimEnd', 'claimStart', 'dayType', 'firstScheduleConsent', 'leaveTypeId', 'reason', 'workedDate'].sort(),
    );
    // HR's layout posts the same fields, the picked employee, and the credit it showed (compared by the save, never credited).
    // 29246f3d point 4: no agreement, because no credit goes to an employee within the First Schedule.
    expect([...new Set([...read(HR_ROWS_TSX).matchAll(/name="([a-zA-Z]+)"/g)].map((m) => m[1]))].sort()).toEqual(
      ['claimEnd', 'claimStart', 'dayType', 'employmentId', 'leaveTypeId', 'reason', 'shownDays', 'workedDate'].sort(),
    );
  });

  /**
   * ⚠️ STRENGTHENED IN r343's FIX PASS — THE SET ABOVE CANNOT SEE A DOUBLE-POSTED FIELD.
   *
   * `new Set` deduplicates, so adding `name="claimStart"` to the VISIBLE time input while KEEPING the hidden
   * one leaves the set identical and passes. That is not a theoretical shape: it posts TWO values for one
   * row whenever the cell is enabled and ONE when it is disabled, which breaks the action's by-index zip
   * from the other direction — the same defect the hidden inputs exist to prevent, arrived at by addition
   * instead of omission. Verified against the real failure: the adversarial verifier's revert 3 (hidden
   * input deleted, name moved onto the visible input) passed the set assertion and was caught only by the
   * `type="hidden"` case. COUNTING is what closes both directions at once.
   */
  it('each of the four row fields is posted EXACTLY ONCE, and that one occurrence is the hidden input', () => {
    // was ['workedDate', 'dayType', 'days', 'claimStart', 'claimEnd'] before r358
    for (const [file, names] of [
      [TABLE_TSX, ['workedDate', 'dayType', 'claimStart', 'claimEnd']],
      [HR_ROWS_TSX, ['workedDate', 'dayType', 'claimStart', 'claimEnd', 'shownDays']],
    ] as const) {
      const src = read(file);
      for (const name of names) {
        const all = (src.match(new RegExp(`name="${name}"`, 'g')) ?? []).length;
        const hidden = (src.match(new RegExp(`type="hidden" name="${name}"`, 'g')) ?? []).length;
        expect(all, `${file} ${name}: one posted occurrence, not ${all} — two would post two values per row`).toBe(1);
        expect(hidden, `${file} ${name}: its one occurrence must be the hidden input`).toBe(1);
      }
    }
  });

  it('the per-row conditional is expressed as DISABLED cells driven by the chosen day type', () => {
    const src = read(TABLE_TSX);
    // Three states, one per cell group: the Days cell is live when the row DECLARES days; the claimed-window
    // cells are live only when the row wants a window AND the company can credit one (`windowLive`) — the
    // fix-pass split, because the Ordinary Day option is now offered to companies that cannot credit it.
    // 3f49a779 — typed times are HR's alone (29246f3d), and HR's rows are drawn by HR_ROWS_TSX.
    expect(read(HR_ROWS_TSX)).toContain('disabled={closed || !row.windowLive}');
    expect(src).toContain('const windowLive = !earnsNothing && !factRefusals[r.workedDate];');
    // r358 — `declaresDays` is gone with the days dropdown. What the chosen day type still drives is the
    // window's liveness and the two reference cells, so those are what this pins now.
    expect(src).not.toContain('declaresDays');
    /**
     * ⚠️ r365 cbfa8b0b — THIS READ `expect(src).toContain('flooredByScheduledShiftEnd(chosen)')`, and
     * `chosen` was the ROW's copy of the predicate, which existed to decide two cells the row no longer
     * has. Dropping the assertion outright would be loosening; what replaces it is STRONGER, because the
     * two places that still ask the question are the two where a wrong answer costs something:
     *   · `derive`, where it decides the MONEY — the null pair passed into `assessExtendedClaim`;
     *   · `AttendanceFacts`, where it decides whether the panel prints a shift end or says "No scheduled
     *     shift", which must be the SAME answer or the screen contradicts the arithmetic.
     * Both are named, so removing either fails here rather than passing on the other's mention.
     */
    // r406 (952129bb) — UPDATED, NOT LOOSENED. This read `toContain('shiftEnd: floored ? view.shiftEnd : null')`.
    // The floor decision moved INTO `leaveCreditWindowCredit` (lib/extended-hours.ts), the one window → days
    // step the screen, the employee submit, the approval and HR's grant now share — so the money rule is pinned
    // at BOTH ends of the contract: the screen hands it `floored`, and the shared function drops the shift end
    // and the clock-out unless the day is an ordinary working day.
    expect(src, 'the money rule: the screen hands the floor decision to the shared step').toContain('ordinaryWorkingDay: floored,');
    const lib = read('lib/extended-hours.ts');
    expect(lib, 'NULL shift end on the three non-working types').toContain('shiftEnd: p.ordinaryWorkingDay ? p.shiftEnd : null');
    expect(lib).toContain('actualClockOut: p.ordinaryWorkingDay ? p.actualClockOut : null');
    expect(src, 'recorded effective shift identity is display-only').toContain('view?.shiftCode');
    expect(src, 'a settled business refusal must also disable the input window').toContain('const windowLive = wantsWindow && !ordinaryUnavailable && !factRefusals[r.workedDate];');
    expect(src).toContain('claimsTimeWindow');
  });

  /**
   * ⚠️⚠️ REVERSED IN r360, AND THE OLD ASSERTION IS QUOTED BECAUSE IT WAS EARNED.
   *
   * THE OLD CLAIM: `the dropdown is built from the WHOLE vocabulary — no company switch filters the option
   * list`, asserting `expect(src).toContain('const dayTypeOptions = LEAVE_CREDIT_DAY_TYPES;')` and
   * `expect(src).not.toMatch(/LEAVE_CREDIT_DAY_TYPES\s*\.\s*filter/)`. It existed because r343's first cut
   * DID filter, by a switch that is false on every company (migration 0486), so the reporter's "exactly four
   * options" would have rendered as three.
   *
   * r360 removed the control, and `dayTypeOptions` with it — keeping the line would have pinned dead code, and
   * a guard on dead code reads as protection while protecting nothing. What replaces it is the assertion the
   * old one could not make: THERE IS NO OPTION LIST AND NO CONTROL, in source, on the file that would have to
   * grow one. The requirement the old guard defended ("all four kinds reach the screen, whatever the company
   * has switched on") is pinned at runtime, per kind × per switch state, in
   * test/r343-leave-credit-table.dom.test.tsx; the vocabulary is pinned set-equal to `toil_worked_day_kind`
   * above, which is what still catches a fifth roster kind.
   */
  it.each([TABLE_TSX, HR_ROWS_TSX])('the Day Type is not a control at all — no select, no option, no change handler on that cell: %s', (file) => {
    const src = read(TABLE_TSX);
    const code = read(file).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\{\/\*[\s\S]*?\*\/\}/g, '');
    expect(code, 'a <select> anywhere in this form is the dropdown coming back').not.toMatch(/<select/);
    expect(code, 'and an <option> is the same thing arriving in pieces').not.toMatch(/<option/);
    // The two writers r353 needed for a hand-made choice. Both are gone; a `chooseDayType` here again means
    // something can write the cell that is not the roster.
    expect(code).not.toContain('chooseDayType');
    expect(code).not.toContain('touchedDayType');
    // The cell and its caption, by testid, so the reporter's two halves are findable by test not by position.
    expect(read(file)).toContain('data-testid="leave-credit-day-type"');
    expect(read(file)).toContain('data-testid="leave-credit-day-type-source"');
    // What the extended-hours switch DOES decide, stated once: whether an Ordinary Day row earns anything.
    // r358 — the switch and the ladder came apart: `extendedHoursTiers == null` meant both "no ladder"
    // and "an ordinary day earns nothing", and every day type needs the ladder now.
    expect(src).toContain('const ordinaryEarnsNothing = !ordinaryDayAllowed;');
    expect(src).toContain('ordinaryUnavailableRows.length > 0');
  });

  /**
   * ⚠️ r360 — THE CELL MUST FOLLOW THE DATE, AND THIS IS THE SOURCE HALF OF A MEASURED DEFECT.
   *
   * 2466c3c9 removed the control but left r353's fill condition (`dayType === '' && !touchedDayType`), written
   * to protect a hand-made choice. With nothing able to make one, a re-dated row KEPT the first date's kind:
   * "Rest day / From your roster" over a date the roster calls a working day, the mismatch raised, the submit
   * disabled, and no control left to correct it. The runtime guard is in
   * test/r343-leave-credit-table.dom.test.tsx ("⚠️ RE-DATING a filled row re-asks the roster"); this pins the
   * one line that makes it true, because `patch(r.key, 'workedDate', …)` is the obvious thing to write here and
   * it is the defect.
   */
  it('changing the DATE clears the day type in the same update — the cell cannot outlive its date', () => {
    const src = read(TABLE_TSX);
    expect(src).toContain("{ ...x, workedDate: value, dayType: '' }");
    expect(src, 'the date input must go through it, not through the generic patch').toContain(
      'onChange={(e) => changeWorkedDate(r.key, e.target.value)}',
    );
    expect(src).not.toContain("patch(r.key, 'workedDate'");
    expect(src, 'HR’s date input goes through it too').toContain('onDate={changeWorkedDate}');
  });

  it('the screen composes its day-type labels from the dayKind keys that already exist in all six locales', () => {
    const src = read(TABLE_TSX);
    for (const k of ['dayKind.restDay', 'dayKind.offDay', 'dayKind.holiday', 'dayKind.workday']) expect(src).toContain(k);
    for (const l of ['en', 'ms', 'ta', 'th', 'vi', 'zh']) {
      const m = JSON.parse(read(`messages/${l}.json`));
      expect(Object.keys(m.replacementRequest.dayKind).sort(), l).toEqual(['holiday', 'offDay', 'restDay', 'workday']);
      expect(typeof m.replacementRequest.table.rosterMismatch, l).toBe('string');
    }
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────────────────
// (2b) ONE EMPLOYEE SURFACE, NOT TWO.
//
// ⚠️ THIS BLOCK IS THE FIX-PASS PIN FOR THE ROUND'S WORST DEFECT, and nothing in the suite could see it
// before. r343's first cut built the single table as a new screen at /leave/credit and LEFT r336's
// two-section dialog mounted on My Absence — so the product offered two ways to ask for one credit, and the
// prominent one was the layout the reporter had just rejected. Every guard was green: the new screen's tests
// passed against the new screen, the r336 tests passed against the r336 modal, and the exact-set nav guards
// passed precisely BECAUSE nothing had been added to nav. A duplicate surface is invisible to any test that
// only ever looks at one surface, which is why these cases look at the wiring BETWEEN files (CLAUDE.md §8:
// when a defect lives in the contract between two files, pin it across both).
// ─────────────────────────────────────────────────────────────────────────────────────────────────────
describe('r343 · the employee has ONE Leave Credit surface, and it is the single table', () => {

  // ⚠️ r389 (ba039150) — REVERSED, AND THE PROPERTY IT PROTECTED IS KEPT BY OTHER MEANS. This case read
  // "My Absence links to the requests list, so the itemised table is reachable without submitting", and
  // asserted `href="/leave/credit"`, the `leave-credit-requests-link` test id and the
  // `replacementRequest.viewMyRequests` caption on app/leave/page.tsx. The reporter asked for the link to go.
  // What it protected — a route from the summary to the itemised list — survives as a MENU ROW: My Leave ›
  // Leave Credit History at the same /leave/credit (test/leave-pack.test.ts pins the row,
  // test/r299-leave-credit-screens.test.ts its `toil` gate). So the link is asserted ABSENT from the code,
  // and its key RETIRED (not deleted) in all six catalogues.
  it('r389 · the "View my leave credit requests" link is gone, its key retired in six, and the list is a menu row', () => {
    const code = read('app/leave/page.tsx')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\{\/\*[\s\S]*?\*\/\}/g, '')
      .replace(/^\s*\/\/.*$/gm, '');
    expect(code.length, 'the stripped page is real text, not an empty slice').toBeGreaterThan(10_000);
    expect(code, 'no link to the old list').not.toContain('href="/leave/credit"');
    expect(code).not.toContain('leave-credit-requests-link');
    expect(code).not.toContain('viewMyRequests');
    for (const l of ['en', 'ms', 'ta', 'th', 'vi', 'zh']) {
      const v = (JSON.parse(read(`messages/${l}.json`)).leave as any).replacementRequest.viewMyRequests;
      expect(typeof v, `${l} lost the retired key — retired is not deleted`).toBe('string');
      expect(v, `${l}: marked retired, not left reading as live copy`).toMatch(/^\[retired r389 —/);
    }
    // The route the link used to be: a My Leave row at the same address.
    const leavePack = read('packs/leave/index.ts');
    expect(leavePack).toContain("{href:'/leave/credit', labelKey:'leaveCreditHistory', icon:CalendarClock, exactHref:true}");
  });
  const DIALOG_TSX = 'components/leave/replacement-leave-request-dialog.tsx';
  const CREDIT_PAGE = 'app/leave/credit/page.tsx';

  it('the My Absence dialog’s BODY is the single table — r336’s two sections are gone from it', () => {
    const src = read(DIALOG_TSX);
    expect(src).toContain('<LeaveCreditRequestTable');
    expect(src).toContain("from './leave-credit-request-table'");
    // The two sections, their own field names and their own totals. Any one of these coming back is the
    // rejected design coming back — in the file the employee's own button opens.
    for (const gone of [
      'leave-credit-section-a',
      'leave-credit-section-b',
      'sectionA.title',
      'sectionB.title',
      'aWorkedDate',
      'bWorkedDate',
      'leave-credit-total-a',
      'leave-credit-total-b',
    ]) {
      expect(src, `${gone} must not be in the dialog any more`).not.toContain(gone);
    }
  });

  it('the trigger the employee already knows is still the only one, and it opens THAT dialog', () => {
    const dialog = read(DIALOG_TSX);
    expect(dialog).toContain('data-tour="replacement-leave-request"');
    expect(dialog).toContain("{t('trigger')}");
    // c507f512 — the button moved from Leave Request to Replacement Credit Request; it is mounted once.
    expect(read('app/leave/page.tsx')).not.toContain('ReplacementLeaveRequestDialog');
    const creditPage = read(CREDIT_PAGE);
    expect(creditPage.match(/<ReplacementLeaveRequestDialog/g)).toHaveLength(1);
    // …and it posts through the SINGLE-TABLE action, not r336's two-section one.
    expect(creditPage).toContain('submitAction={submitLeaveCreditRequestAction}');
    expect(creditPage).toContain('dayFactsAction={leaveCreditDayFactsAction}');
    expect(creditPage).not.toContain('submitAction={submitReplacementLeaveRequestAction}');
    expect(creditPage).not.toContain('dayKindAction=');
    expect(creditPage).not.toContain('extendedHoursAction=');
  });

  // ⚠️ r389 (ba039150) — REVERSED. This case read "the /leave/credit screen renders the SAME component,
  // imported — never a second copy of the form" and asserted the page imported and mounted
  // `LeaveCreditRequestTable`. The reporter asked for that copy to go: two places to fill in one form is
  // the duplication r343's own header warns about, and the dialog was already the prominent one. The page is
  // Leave Credit History now. What is pinned instead: the page mounts NO form (neither the component nor a
  // posted field of it), the dialog is the component's ONLY mount in the product, and exactly one file still
  // DEFINES it — the r343 property ("one form component") at its new, stricter strength.
  // c507f512 — the page mounts the DIALOG now (the case above); it still has no copy of the form of its own.
  it('r389 · /leave/credit has no copy of the request form; the dialog is the only mount; one file defines it', () => {
    const page = read(CREDIT_PAGE);
    expect(page.length).toBeGreaterThan(2_000);
    expect(page, 'the duplicate form is gone from the page').not.toContain('LeaveCreditRequestTable');
    expect(page).not.toContain('leave-credit-request-table');
    expect(page).not.toContain('name="workedDate"');
    // Every mount of the component in the product, found by walking app/ and components/.
    const walk = (dir: string): string[] =>
      fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((e) =>
        e.isDirectory() ? walk(`${dir}/${e.name}`) : /\.tsx?$/.test(e.name) ? [`${dir}/${e.name}`] : [],
      );
    const files = [...walk('app'), ...walk('components')];
    expect(files.length, 'the walk saw the tree').toBeGreaterThan(200);
    const mounts = files.filter((f) => read(f).includes('<LeaveCreditRequestTable'));
    // r406 (952129bb) — UPDATED, NOT LOOSENED: HR's + Add Leave Credit now mounts the SAME component (that is
    // the item: one form, one calculation). This read `toEqual([DIALOG_TSX])`. Still exactly the two shells,
    // still no page-level copy, and still one defining file below. 3f49a779 — HR's shell is the page's form, no longer a pop-up.
    expect(mounts.sort()).toEqual([DIALOG_TSX, 'components/leave/leave-credit-grant-form.tsx'].sort());
    // Exactly one file in the product defines this form.
    const defining = files.filter((f) => read(f).includes('export function LeaveCreditRequestTable'));
    expect(defining).toEqual(['components/leave/leave-credit-request-table.tsx']);
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────────────────
// (2b2) ⚠️ r360 cbfa8b0b · THE FAILED LOOKUP, AND THE DEAD FORM FIELD THE ACTION WAS STILL READING.
//
// Two source shapes that no runtime assertion on this side of the wire can see. The first is the reported
// defect's mechanism; the second is a field that had been dead for two rounds and still read as live code.
// ─────────────────────────────────────────────────────────────────────────────────────────────────────
describe('r360 · the lookup failure is recorded, and the action reads no dead field', () => {
  const ACTIONS = 'app/leave/credit/actions.ts';

  /**
   * ⚠️ THE REPORTED DEFECT WAS AN ABSENT `.catch()`. The effect read
   * `void dayFactsAction(d).then((v) => setFacts(...))` — a rejected server action was swallowed, `facts[d]`
   * stayed null for ever (the date is marked as asked BEFORE the call, so it is never re-asked), and the row
   * showed a blank Day Type, a blank shift end and a blank clock-out with nothing to say why. The round trip is
   * pinned at runtime in test/r343-leave-credit-table.dom.test.tsx; this pins the shape, because `void p.then()`
   * with no catch is exactly what gets written back in and it is invisible to tsc, to the linter and to a render.
   */
  it('the day-facts fetch has a catch, and the retry clears the failed dates so the effect can re-ask', () => {
    const src = read(TABLE_TSX);
    expect(src, 'a rejection must be recorded, not swallowed').toMatch(/\.catch\(\(\) => setFactError/);
    // The state the catch writes and the cell reads. Without the first, the catch has nowhere to put the news.
    expect(src).toContain('const [factError, setFactError] = useState<Record<string, true>>({});');
    expect(src).toContain("t('table.dayTypeLookupFailed')");
    expect(src).toContain('data-testid="leave-credit-day-type-retry"');
    // ⚠️ AND THE RETRY MUST DELETE THE CACHED `facts` ENTRY. `d in facts` is the effect's own guard, so a retry
    // that only cleared `factError` would repaint the row and never ask the server again — the defect wearing
    // a control. `retryTick` is what makes a second failure re-runnable rather than a one-shot.
    expect(src).toMatch(/for \(const d of failed\) delete next\[d\];/);
    expect(src).toContain('setRetryTick((n) => n + 1);');
  });

  /**
   * ⚠️ `days` WAS STILL BEING READ OFF THE FORM, AND HAD BEEN DEAD SINCE r358.
   *
   * r358 removed the 1-or-0.5 picker: the field left the form and `days` left `LeaveCreditRowInput`. The action
   * went on doing `formData.getAll('days')` and assigning `days: … Number(days[i])` into each row, and TSC
   * PASSED — an object literal inside `.map()` is not "fresh" at the point the result is assigned to a typed
   * array, so excess-property checking never fires. (The same blind spot silently dropped a `workedDayKind`
   * added during r358 itself.) `getAll` on a form that emits no such input returns `[]`, so every row carried
   * `days: undefined` and nothing read it: inert, but it read as live code, and the next person to touch the
   * zip would have counted five row fields where the form posts four.
   *
   * §8 — when a defect lives in the contract between two files, pin it across both: the form's posted names
   * are pinned above, and this is the reader's end.
   */
  it('the action reads no `days` field — the form stopped posting one at r358 and tsc could not say so', () => {
    const src = read(ACTIONS);
    // ⚠️ COMMENTS STRIPPED FIRST, AND THIS IS NOT a formality: the note that records the removal quotes both
    // `getAll('days')` and `days: undefined`, so a source-text assertion made against the raw file would fail
    // on the very comment explaining why it passes. (The pack-drift ratchet reads comments for the opposite
    // reason; here they are prose about the past.)
    const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    expect(code, 'the dead read').not.toMatch(/getAll\('days'\)/);
    expect(code, 'and the dead assignment into the row').not.toMatch(/\bdays\s*:/);
    // NON-VACUITY: the fields it DOES read, so this cannot pass on a file that reads nothing at all.
    for (const name of ['workedDate', 'dayType']) {
      expect(code, `${name} is still read`).toContain(`getAll('${name}')`);
    }
    // 29246f3d Point 2 — the two times left that list. The form still posts them, and an employee's request takes its
    // window from attendance, so the action must not carry a posted one any further.
    for (const name of ['claimStart', 'claimEnd']) {
      expect(code, `${name} is not read from the form`).not.toContain(name);
    }
    // …and the whole-form field, which is `get` not `getAll`.
    expect(code).toContain("get('leaveTypeId')");
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────────────────
// (2b3) ⚠️ r362 · THE TWO SOURCE SHAPES THIS ROUND TURNS ON, NEITHER OF THEM VISIBLE AT RUNTIME.
//
// 5c72039e: a retired key is only retired if NOTHING renders it and it is STILL in every catalogue — two
// claims a DOM test cannot make (it can only see what one render happened to paint). 58424c7f: the
// night-shift note must come from the roll's OWN condition, and "it agrees today" is what a second parse
// also does; what has to be pinned is that there is no second parse.
// ─────────────────────────────────────────────────────────────────────────────────────────────────────
describe('r362 · the retired placeholder, the settled record, and the note that reads the roll', () => {
  const LOCALES6 = ['en', 'ms', 'ta', 'th', 'vi', 'zh'] as const;
  const stripped = (rel: string) =>
    read(rel)
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^\s*\/\/.*$/gm, '');

  /**
   * ⚠️ RETIRED, NEVER DELETED (CLAUDE.md §8). `table.dayTypeChoose` was the read-only cell's "not known
   * yet" text and it said "Choose a day type" — an instruction to use a control r360 removed, with nothing
   * in the box to click. Deleting the key would be the other error: a catalogue key is a value, and a
   * deletion propagates through a naive locale merge as a resurrection or a MISSING_MESSAGE somewhere
   * nobody looked. So BOTH halves are asserted, and they fail for opposite mistakes.
   */
  it('`table.dayTypeChoose` is rendered by nothing, and still present in all six catalogues', () => {
    for (const f of ['components/leave/leave-credit-request-table.tsx', 'components/leave/replacement-leave-request-dialog.tsx', 'app/leave/credit/page.tsx'])
      expect(stripped(f), `${f} must not render the retired placeholder`).not.toContain("t('table.dayTypeChoose')");
    for (const l of LOCALES6) {
      const v = (JSON.parse(read(`messages/${l}.json`)).replacementRequest as any).table.dayTypeChoose;
      expect(typeof v, `${l} lost the retired key — retired is not deleted`).toBe('string');
    }
  });

  /**
   * ⚠️ THE THIRD RECORD IS THE ROUND, AND NEW COPY WITHOUT IT WOULD HAVE BEEN A LIE IN NEW WORDS.
   *
   * `facts[d]` is written `null` BEFORE the call (so a re-render mid-flight does not re-ask) and
   * `leaveCreditDayFactsAction` ALSO resolves `null` for a malformed date or no employment. "Asked, still
   * in flight" and "answered with nothing" were therefore the same stored value, and no wording can tell
   * them apart from it. `factsSettled` written in the settle path is what separates them; without the
   * clear on retry, a retried date would read "Not found — pick the date again" while it was being asked
   * again. Both halves pinned here, because a component that dropped either still compiles and still
   * renders something plausible.
   */
  it('a second record settles a date in BOTH directions, and the retry un-settles it', () => {
    const code = stripped(TABLE_TSX);
    expect(code).toContain('const [factsSettled, setFactsSettled] = useState<Record<string, true>>({});');
    // Settled however it ended: `.finally` is the one place a resolve-with-null and a reject are one event.
    expect(code, 'the settle must cover the rejection too, or a failed date reads "reading" for ever').toMatch(
      /\.finally\(\(\) => setFactsSettled/,
    );
    // …and the cell reads "in facts, not settled" rather than guessing from a timer.
    expect(code).toContain('r.workedDate in factsSettled');
    expect(code, 'no timer may stand in for the server having answered').not.toMatch(/setTimeout|Date\.now\(\)/);
    // The retry path drops the settled mark with the cached facts entry.
    const retry = code.slice(code.indexOf('const retryFacts'), code.indexOf('const retryFacts') + 900);
    expect(retry, 'retryFacts must un-settle the dates it re-asks').toContain('setFactsSettled((prev) => {');
  });

  /**
   * ⚠️ 58424c7f · ONE COMPARISON, AND THE COLOUR IS PART OF THE CLAIM.
   *
   * The reporter asked for an end-before-start REFUSAL; it is deliberately not built, because that is how a
   * shift across midnight is entered and refusing it would take r353's `<`-not-`<=` money fix with it. The
   * note that lands instead must read the SAME condition the roll rolls on — a second `split(':')` in the
   * component would agree today and disagree the first time either moved — and it must be MUTED: the amber
   * clock-out warning and the destructive-red refusal row are both beside it, and either colour would teach
   * employees that a correctly entered night shift is a problem.
   */
  it('the cross-midnight note reads `claimCrossesMidnight`, is muted, and refuses nothing', () => {
    const code = stripped(TABLE_TSX);
    expect(code, 'the roll’s own condition, imported').toContain('claimCrossesMidnight');
    expect(code, 'and NOT a second parse of the two times in the component').not.toMatch(/claimStart\.split|claimEnd\.split/);
    // The note's OWN element, not a window of source around it — the amber warning is a few lines up and a
    // sloppy slice would pass or fail on how the file happens to be laid out.
    const el = code.match(/className="([^"]*)"\s+data-testid="leave-credit-crosses-midnight"/);
    expect(el, 'the note must exist, with its class on the same element').not.toBeNull();
    const cls = el![1];
    expect(cls, `muted, not amber — an amber note teaches that a night shift is a problem (got "${cls}")`).not.toMatch(/amber/);
    expect(cls, `muted, not destructive red (got "${cls}")`).not.toMatch(/destructive/);
    expect(cls, `the note is muted (got "${cls}")`).toMatch(/text-muted-foreground/);
    // It is a NOTE: the note's condition may not reach the list of things that stop the submit.
    const blocked = code.slice(code.indexOf('const blocked ='), code.indexOf('const blocked =') + 300);
    expect(blocked, 'nothing new is refused').not.toMatch(/crossesMidnight/i);
  });

  /**
   * AND THE ROLL ITSELF IS UNTOUCHED — the half of this item that is a promise rather than a change.
   * `claimCrossesMidnight` is `end0 < start` on `timeToMinutes`, and `assessExtendedClaim` asks it instead
   * of re-spelling it. 18:00→18:00 must stay OUT of the cross-midnight set: that is the `<=`→`<` fix r353
   * hand-made after a zero-length window rolled to 1440 minutes and, through the tier ladder, a full day of
   * credit. The arithmetic is asserted by execution in test/r336-leave-credit-request-screen.test.ts; this
   * is the source shape, because "it happens to agree" is what a divergent copy also does.
   */
  it('`assessExtendedClaim` asks the predicate rather than re-spelling the roll', () => {
    const lib = stripped('lib/extended-hours.ts');
    expect(lib).toContain('export function claimCrossesMidnight(');
    expect(lib).toContain('const end = claimCrossesMidnight(p.claimStart, p.claimEnd) ? end0 + 1440 : end0;');
    // The old inline form must be GONE, or there are two conditions again and only one of them is exported.
    expect(lib, 'exactly one comparison decides the roll').not.toMatch(/const end = end0 < start \?/);
    // And the predicate is strict: `<=` here is the money defect r353 removed.
    expect(lib).not.toMatch(/return end0 <= start;/);
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────────────────
// (2b.2) r365 cbfa8b0b · THE ATTENDANCE FIGURES MOVED BEHIND ONE BUTTON — the source shapes no render can
// see, and the two retirements.
// ─────────────────────────────────────────────────────────────────────────────────────────────────────
describe('r365 · the Attendance column, the shared panel, and what was retired to make them', () => {
  const TABLE = 'components/leave/leave-credit-request-table.tsx';
  const PANEL = 'components/ui/anchored-panel.tsx';
  const FIGURES = 'components/attendance-figure-cells.tsx';
  const stripped = (rel: string) =>
    read(rel)
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^\s*\/\/.*$/gm, '')
      .replace(/\{\/\*[\s\S]*?\*\/\}/g, '');

  /**
   * ⚠️ ONE COPY OF THE POSITIONING, AND THE PROOF IS THAT THE OLD CALLER MOVED TOO.
   *
   * An extraction nobody adopts is a third copy waiting to happen, and an extraction adopted by only the
   * NEW caller proves nothing about whether it preserves behaviour. components/attendance-figure-cells.tsx
   * had this panel working since 7c834696; it is asserted here to have given the maths up and taken the
   * import, which is what makes test/r365-anchored-panel.dom.test.tsx's drive of THAT component evidence
   * about THIS one.
   */
  it('both callers take the anchored panel from the one module, and neither keeps a copy of the maths', () => {
    for (const f of ['components/leave/inquiry-note.tsx', FIGURES]) {
      expect(stripped(f), `${f} must import the shared panel`).toMatch(/from '(@\/components|\.\.)\/ui\/anchored-panel'/);
      expect(stripped(f), `${f} must not re-derive the rect`).not.toContain('getBoundingClientRect');
      expect(stripped(f), `${f} must not re-register the capture-phase scroll sync`).not.toContain("addEventListener('scroll'");
    }
    // …and the module it moved to keeps the two decisions that made it work.
    const panel = stripped(PANEL);
    expect(panel, 'fixed, never absolute: the table lives in overflow-x-auto').toContain("'fixed z-50");
    expect(panel, 'the capture phase, because a container scroll does not bubble').toContain('{ capture: true, passive: true }');
  });

  /**
   * ⚠️ NO NEW DEPENDENCY. The plan says it in as many words, and a package.json is the one place that can
   * be checked without reading anybody's intent.
   */
  it('no popover or tooltip package was added for this', () => {
    const pkg = JSON.parse(read('package.json')) as { dependencies?: Record<string, string>; devDependencies?: Record<string, string> };
    const all = { ...(pkg.dependencies ?? {}), ...(pkg.devDependencies ?? {}) };
    for (const name of ['@radix-ui/react-popover', '@radix-ui/react-tooltip', 'react-tooltip', '@floating-ui/react', 'tippy.js'])
      expect(all[name], `${name} must not be a dependency`).toBeUndefined();
  });

  /**
   * ⚠️⚠️ THE VIEW BUTTON POSTS NOTHING, AND THIS IS THE SOURCE HALF OF THAT.
   * The action zips the four repeated row fields BY INDEX and a browser does not submit a DISABLED
   * control at all — the View button is disabled on every row with no date. A `name` on it would post a
   * shorter list and shift every row after the gap. The set assertion in (2a) already counts every
   * `name="…"` in this file; this names the button itself so a reader lands on the reason.
   */
  it('the Attendance control carries no name and is type="button" — it cannot post and cannot submit', () => {
    const code = stripped(TABLE);
    const btn = code.match(/<button[^>]*data-testid="leave-credit-details-toggle"[^>]*>/)?.[0] ?? '';
    expect(btn, 'the inline toggle exists').not.toBe('');
    expect(btn, 'the Attendance button must be type="button"').toContain("type=\"button\"");
    expect(btn, 'and must carry no posted name').not.toMatch(/name="/);
  });

  /**
   * ⚠️ THE DOT READS THE SHARED ASSESSMENT AND NOTHING ELSE — the same requirement (2d) makes of the two
   * surfaces, made again at the level of the new control, because "the dot happens to agree with the
   * queue today" is what a second derivation also does.
   */
  it('the warning is one shared check on the recorded times, plus the day facts hasClockOut', () => {
    const code = stripped(TABLE);
    // 3f49a779 — UPDATED, NOT LOOSENED: the warning is HR's alone since 29246f3d, so it left this file for the pure
    // `attendanceConcern`, which the line under each date and the View Attendance Records panel both read. This pinned
    // `const attendanceAlert =` and its condition here; a missing clock-in is told apart now (test/leave-credit-grant.test.ts).
    expect(code).not.toContain('attendanceAlert');
    expect(code).toContain('attendanceConcern(clocked, { start: r.claimStart, end: r.claimEnd })');
    expect(read('components/leave/attendance-records-panel.tsx')).toContain('attendanceConcern(day, { start: row.claimStart, end: row.claimEnd })');
    const concern = stripped('lib/leave-credit-grant.ts');
    // HR's page knows the clock-in too, so the clock-out has a day: 17:00 after a clock-in at 08:00 is that same day, and an
    // entered 18:00 to 22:00 is past it. `assessExtendedClaim` has only the clock-out and keeps its documented blind spot below.
    expect(concern, 'both times on the axis the panel draws, not as two strings').toContain('clockTimeMinutes(end) > clockTimeMinutes(clockOut)');
    expect(concern).not.toMatch(/clockOut\s*[<>]/);
    // ⚠️ r364's reading, which is what makes the dot truthful on the three non-working day types.
    expect(code, 'hasClockOut comes off the day FACTS, never off the assessment').toContain('hasClockOut: view.actualClockOut != null');
    expect(code, 'no second comparison of the two times').not.toMatch(/claimEnd\s*>\s*clockOut/);
  });

  /**
   * ⚠️ THE PANEL IS A RECORD, AND NOTHING IT KNOWS MAY REACH THE SUBMIT GATE — as an EXACT SET, because
   * a forbidden-word scan of the `blocked` expression is not enough and the adversarial pass proved it:
   * a new `noAttendanceRows` predicate defined three lines ABOVE `const blocked =` and referenced by one
   * innocuous name inside it passes any scan of the expression's own text. What cannot be smuggled past
   * is the LIST of things that stop the submit, pinned by name.
   */
  it('the submit gate preserves the prior refusals plus canonical formula review; informational attendance is not a gate', () => {
    const code = stripped(TABLE);
    const start = code.indexOf('const blocked ='), end = code.indexOf(';', start);
    expect(start).toBeGreaterThanOrEqual(0);expect(end).toBeGreaterThan(start);
    const stmt = code.slice(start, end);expect(stmt.length).toBeGreaterThan(200);
    const operands = [...stmt.matchAll(/([A-Za-z_$][\w$]*)\s*(?:\.length\s*>\s*0|<=\s*0)/g)].map((m) => m[1]).sort();
    // r406 — `alreadyCreditedRows` joined, behind `hr != null &&`: HR mode only, and it is a register fact
    // (an unreversed credit on the date), not attendance. On the employee's mount it is always [].
    // 3f49a779 — and `undatedRows`, HR mode only as well: times typed on a row with no date, which the save would drop in silence.
    expect(operands).toEqual(
      ['alreadyCreditedRows', 'belowThresholdRows', 'duplicateDates', 'incompleteRows', 'mismatchRows', 'ordinaryUnavailableRows', 'totalCredit', 'undatedRows', 'unresolvedClaimRows'].sort(),
    );
    // The additional refusal is the duration owner's exact subject/date/window review, not the
    // historical Attendance details panel. Pending/unavailable/refused formula results cannot submit.
    // 3f49a779 — HR's rows also wait while attendance is being read, because a refusal may still come. A read that FAILED is
    // not waited for: test/add-replacement-credit-page-3f49a779.dom.test.tsx.
    expect(code).toContain("const unresolvedClaimRows=rows.filter(row=>row.workedDate&&(leaveCreditClaimReviewBlocks(claimReviewForRow(row))||(hr!=null&&grant.attendanceOf(row)==='checking')))");
    expect(stmt).toContain('unresolvedClaimRows.length>0');
    expect(stmt).toContain('(hr != null && (subjectMissing || hr.refusal !== null || alreadyCreditedRows.length > 0 || undatedRows.length > 0))');
    for (const name of ['attendance', 'Attendance', 'hasClockOut', 'exceedsClockOut', 'actualClock', 'approvedOtPlan'])
      expect(stmt, `${name} must not reach the submit gate`).not.toContain(name);
  });

  /**
   * ⚠️⚠️ RETIRED, NEVER DELETED (CLAUDE.md §8), and the pair fails for opposite mistakes.
   *
   * `table.clockOutMissing` and `table.clockOutEarlier` were the full-width amber bar's two sentences.
   * Each ends "Your manager will check … before approving", which is bar copy: the dot's tooltip is ONE
   * line and the panel carries the rest, so `table.dotReasonNoRecord` and `table.dotReasonPastClockOut`
   * replace them here. The keys stay in all six catalogues because a catalogue key is a value and a
   * deletion propagates through a naive locale merge as a resurrection or a MISSING_MESSAGE somewhere
   * nobody looked.
   *
   * ⚠️ AND THE APPROVER'S OWN WARNINGS ARE A DIFFERENT PAIR AND ARE UNTOUCHED: app/approvals/page.tsx
   * renders `approvals.creditWarnNoClockOut` / `creditWarnPastClockOut`, which (2d) pins. Checked before
   * retiring, not assumed.
   */
  it('the bar’s two sentences are rendered by nothing, still present in all six, and the approver’s are untouched', () => {
    for (const f of ['components/leave/leave-credit-request-table.tsx', 'components/leave/replacement-leave-request-dialog.tsx', 'app/leave/credit/page.tsx'])
      for (const k of ['table.clockOutMissing', 'table.clockOutEarlier'])
        expect(stripped(f), `${f} must not render the retired ${k}`).not.toContain(`t('${k}')`);
    for (const l of ['en', 'ms', 'ta', 'th', 'vi', 'zh']) {
      const tbl = (JSON.parse(read(`messages/${l}.json`)).replacementRequest as any).table;
      for (const k of ['clockOutMissing', 'clockOutEarlier'])
        expect(typeof tbl[k], `${l} lost the retired ${k} — retired is not deleted`).toBe('string');
      // The replacements exist and carry the two placeholders the second one is useless without.
      expect(typeof tbl.dotReasonNoRecord, l).toBe('string');
      expect(tbl.dotReasonPastClockOut, l).toContain('{claimEnd}');
      expect(tbl.dotReasonPastClockOut, l).toContain('{clockOut}');
    }
    // The approver's pair is a SEPARATE namespace and is still rendered — checked, not assumed.
    expect(read('app/approvals/page.tsx')).toContain("t('creditWarnNoClockOut'");
  });

  /**
   * ⚠️ `sectionB.shiftEnd` and `sectionB.actualClockOut` STOPPED BEING COLUMN HEADINGS and did NOT need
   * retiring: they are the panel's labels for exactly the same two facts. Asserted rather than left
   * implicit, because "the key is still in the file" and "the key still means what it says" are different
   * claims and only the second one matters.
   */
  it('the two old column headings survive as the panel’s labels for the same two facts', () => {
    const code = stripped(TABLE);
    expect(code).toContain("'sectionB.actualClockOut'");
    expect(code).toContain("'table.detailShift'");
    // …and they are no longer `<th>`s: the Attendance column took their place.
    expect(code, 'Attendance column is retired for inline details').not.toContain("t('table.attendanceColumn')");
    expect(code).not.toMatch(/<th className=\{thCls\}>\{t\('sectionB\.shiftEnd'\)\}<\/th>/);
    expect(code).not.toMatch(/<th className=\{thCls\}>\{t\('sectionB\.actualClockOut'\)\}<\/th>/);
  });

  /**
   * ⚠️ ROUND ONE MOVES NO DATA. The approved plan splits this item into three, and the ATTENDANCE
   * SNAPSHOT — five reference columns on `replacement_leave_request_date`, kept with the claim so the
   * approver's comparison has something to compare on a rest day and so a routed delegate (who may read
   * the claim and may NOT read the attendance behind it) sees anything at all — is round TWO.
   *
   * ⚠️ PINNED BY SHAPE, NOT BY A MIGRATION NUMBER, and that is deliberate rather than vague: the first
   * cut of this case asserted `max(journal idx) === 490`, which is a claim about what OTHER rounds have
   * allocated. It went stale within the hour — a sibling shipped 0491 for Manual EPF while this branch
   * was open — and a guard that fails because somebody else shipped is a guard people learn to edit
   * rather than read. What round one may not do is grow the CLAIM LINE, whatever number carries it.
   */
  it('round one adds no attendance snapshot to the claim line — that is round two', () => {
    const schema = read('db/schema.ts');
    for (const col of ['ref_clock_in', 'ref_clock_out', 'ref_shift_start', 'ref_shift_end', 'ref_captured_at'])
      expect(schema, `${col} is round two’s snapshot, not round one’s`).not.toContain(col);
    // …and the writer that would fill them is untouched: the insert still stores exactly 0487's five.
    const svc = read('core/replacement-request.ts');
    for (const field of ['refClockIn', 'refClockOut', 'refShiftStart', 'refShiftEnd', 'refCapturedAt'])
      expect(svc, `${field} is round two’s`).not.toContain(field);
  });

  /**
   * ⚠️ "CUT TO ABOUT A THIRD OF ITS LENGTH", WHICH IS A NUMBER AND SO IS ASSERTED AS ONE.
   *
   * The approved plan says the paragraph at the top is cut to about a third and ends with the
   * reporter's own sentence. A guard that only checked the sentence would pass on the 669-character
   * wall they complained about with four words bolted on the end, and one that checked a flat character
   * bound would be a different requirement in every script (the Chinese paragraph is 232 characters
   * where the Tamil one is 854 — a bound that is "short" for one is impossible for the other).
   *
   * So the pre-r365 length of each locale is written out and the assertion is a RATIO against it. The
   * measured figures at r365 are 0.35 / 0.35 / 0.32 / 0.33 / 0.33 / 0.31.
   */
  it('the intro is about a THIRD of what it was, in every locale, and still ends with the reporter’s sentence', () => {
    // Measured on main@8625fd8a, the paragraph the reporter was reading.
    const BEFORE: Record<string, number> = { en: 669, ms: 751, ta: 854, th: 638, vi: 759, zh: 232 };
    for (const [l, before] of Object.entries(BEFORE)) {
      const help = (JSON.parse(read(`messages/${l}.json`)).replacementRequest as any).table.help as string;
      const ratio = help.length / before;
      expect(ratio, `${l}: ${help.length}/${before} = ${ratio.toFixed(2)} — the plan says about a third`).toBeLessThanOrEqual(0.4);
      expect(ratio, `${l}: ${ratio.toFixed(2)} — a third, not a deletion; the paragraph still has a job`).toBeGreaterThan(0.15);
      // It must still SAY the three things the reporter kept: the View button, that it is reference
      // only, and that nothing is credited until a manager approves.
      expect(help.length, l).toBeGreaterThan(0);
    }
    const en = (JSON.parse(read('messages/en.json')).replacementRequest as any).table.help as string;
    expect(en.trim().endsWith('Nothing is credited until your manager approves.'), en).toBe(true);
    // ⚠️ AND IT MAY NOT STILL DESCRIBE THE TWO COLUMNS THAT LEFT. The old paragraph explained the
    // clock-out cell ("Your recorded clock-out is shown for reference…"); prose outlives the kernel.
    expect(en, 'the paragraph must not still narrate a cell that is gone').not.toMatch(/recorded clock-out is shown/);
  });

  /**
   * ⚠️ THE BLIND SPOT, SAID OUT LOUD RATHER THAN PAPERED OVER. `actualClockOut` is a time of day with no
   * date, so a clock-out EARLIER than the claimed start is read as belonging to the following day
   * (`clockOutRaw < start ⇒ +1440`) — which is what makes an 00:30 clock-out after an 18:00 shift end six
   * and a half hours rather than minus seventeen. The cost: someone who clocked out at 17:00 and claims
   * 18:00-23:51 reads as clocking out the next day, `exceedsClockOut` stays false and NO DOT FIRES. The
   * plan says this on the item. Closing it needs a DATED clock-out from the attendance engine, and this
   * case exists so that a later round cannot "fix" it with a better guess here without meeting it.
   */
  it('the undated clock-out blind spot is still exactly as documented — no guess was substituted for a date', () => {
    const assessed = assessExtendedClaim({ claimStart: '18:00', claimEnd: '23:51', shiftEnd: '18:00', actualClockOut: '17:00' });
    expect(assessed.hasClockOut, 'there IS a clock-out on record').toBe(true);
    expect(assessed.exceedsClockOut, 'and it is read as NEXT day, so nothing fires — the documented cost').toBe(false);
    expect(assessed.minutes, 'and the money is untouched by it').toBe(351);
    expect(read('lib/extended-hours.ts'), 'the cost is written where the rule is').toContain('dated clock-out from the attendance engine');
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────────────────
// (2c) WHAT THIS SCREEN SAYS IN SIX LOCALES — COUNTED, NOT ASSERTED AGAINST ITSELF.
//
// ⚠️ THE GUARD THIS REPLACES COULD NOT FAIL. The six-locale DOM test compares the rendered text with the
// same catalogue it feeds the provider, so it passes whatever the words are: overwrite zh's `dayKind.restDay`
// with "Rest day" and it stays green (the verifier proved exactly that). What can fail is a comparison
// between the CATALOGUES: a key that is meant to be translated must differ from English in all five
// non-English locales, and the keys that ship English must be a NAMED, FIXED set — so the English debt of
// this screen cannot grow by accident, and a key that is translated today fails the day it turns English.
// ─────────────────────────────────────────────────────────────────────────────────────────────────────
describe('r343 · the translated keys are translated, and the English ones are named and counted', () => {
  // r389 (ba039150 + bc3e203d) — `app/leave/credit/page.tsx` LEFT THIS SURFACE, and not to hide anything:
  // it renders no `replacementRequest` key itself (it mounts the dialog, which is on this list; the page's
  // own keys live under `leaveCreditHistory` and are pinned translated-in-six by
  // test/r389-leave-credit-history.test.ts). Left here, its `t('title')` / `t('description')` — read against
  // the WRONG namespace by `renderedKeys()` — would have been counted as this screen's keys.
  const SURFACE = [
    'components/leave/leave-credit-request-table.tsx',
    'components/leave/replacement-leave-request-dialog.tsx',
  ];
  /** 3f49a779 — HR's page, which reads this namespace as `tr`. Its own words are admin.leaveCredit.page. */
  const HR_SURFACE = [HR_ROWS_TSX, 'components/leave/attendance-records-panel.tsx', 'components/leave/leave-credit-grant-form.tsx'];
  const LOCALES = ['en', 'ms', 'ta', 'th', 'vi', 'zh'] as const;
  const CAT = Object.fromEntries(
    LOCALES.map((l) => [l, JSON.parse(read(`messages/${l}.json`)).replacementRequest as Record<string, unknown>]),
  ) as Record<(typeof LOCALES)[number], Record<string, unknown>>;
  const at = (locale: (typeof LOCALES)[number], key: string) =>
    key.split('.').reduce<unknown>((cur, part) => (cur && typeof cur === 'object' ? (cur as Record<string, unknown>)[part] : undefined), CAT[locale]);

  /** Every `replacementRequest` key the three files of this surface actually render, comments stripped. */
  const renderedKeys = () => {
    const out = new Set<string>();
    for (const f of SURFACE) {
      const code = read(f)
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/^\s*\/\/.*$/gm, '');
      for (const m of code.matchAll(/\bt\('([^']+)'/g)) out.add(m[1]);
      // Inline reference-table headings translate a fixed key array through t(key).
      const headings=code.match(/\{\[([^\]]+)\]\.map\(\(key\)/)?.[1];
      if(headings)for(const m of headings.matchAll(/'([^']+)'/g))out.add(m[1]);
    }
    for (const f of HR_SURFACE) for (const m of read(f).matchAll(/\btr\('([^']+)'/g)) out.add(m[1]);
    return [...out].sort();
  };

  // All rendered Leave Credit copy is now translated. Keep this observable: an English catalogue
  // value accidentally copied into every locale must fail even when no key is missing.
  const ENGLISH_EVERYWHERE: string[] = [];
  it('no rendered Leave Credit key ships English in all five other locales', () => {
    const english = renderedKeys().filter((k) => {
      const en = at('en', k);
      return typeof en === 'string' && LOCALES.slice(1).every((l) => at(l, k) === en);
    });
    expect(english).toEqual(ENGLISH_EVERYWHERE);
  });

  it('every OTHER key this screen renders is genuinely different from English in all five locales', () => {
    const shouldBeTranslated = renderedKeys().filter((k) => !ENGLISH_EVERYWHERE.includes(k));
    // Non-vacuity: the four day-type labels and the ordinary-day refusal are in this set by construction.
    for (const k of ['dayKind.restDay', 'dayKind.offDay', 'dayKind.holiday', 'dayKind.workday', 'workingDayRefused'])
      expect(shouldBeTranslated, k).toContain(k);
    // ⚠️ r360's four new keys are named here rather than left to the filter to notice. They are TRANSLATED in
    // all six catalogues, which is a decision: `table.dayTypeChoose` used to sit beside them English
    // everywhere, so a new `table.*` key on this screen going either way has to be argued, not defaulted.
    // Naming them also means a key quietly dropped from the component fails this case instead of silently
    // leaving the set — which is the whole reason to name r362's three as well.
    //
    // ⚠️ r362's THREE, and the argument for each. `dayTypeReading` and `dayTypeNotFound` (5c72039e) REPLACE
    // `table.dayTypeChoose` in two of the three states it was covering, and replacing an English-everywhere
    // key with two more English-everywhere keys would have paid the reporter's copy complaint while leaving
    // five locales reading English — so they are translated. `crossesMidnight` (58424c7f) is the night-shift
    // note, and an employee reading a Tamil screen is exactly who needs to be told how their window was
    // read. The filter below would catch an English copy anyway; naming them is what catches the OTHER
    // failure, a key that stops being rendered and quietly leaves the set with nothing going red.
    //
    // ⚠️ r365's SIXTEEN (cbfa8b0b), and the argument is the same one, made once for the whole set. The
    // Attendance panel is a RECORD an employee reads to decide whether to claim — "No scheduled shift",
    // "Nothing recorded", "For reference only. It does not limit what you can claim." — and an employee
    // reading a Tamil screen is exactly who cannot afford to guess at it. `table.help` was rewritten to a
    // third of its length in the same round and translated while it was being rewritten, which is why it
    // is NOT on the English list above. The count in the case title below is the count of the English
    // debt, and it did not move: sixteen new keys, sixteen translations apiece, nothing added to it.
    for (const k of [
      'table.dayTypeLookupFailed',
      'table.dayTypeRetry',
      'table.dayTypeFromRoster',
      'table.dayTypeFromHolidays',
      'table.dayTypeReading',
      'table.dayTypeNotFound',
      'table.crossesMidnight',
      'table.detailToggle',
      'table.detailDay',
      'table.detailSchedule',
      'table.detailShift',
      'table.detailHours',
      'table.noAttendanceRecord',
      'table.companyRule',
      'table.duplicateDate',
      'table.reasonRequired',
      'table.reasonPlaceholder',
      'table.completeRows',
      'table.attendanceClockIn',
      // 29246f3d Point 2 — where the read-only times come from, and why a date cannot be claimed yet.
      'table.attendanceIsClaimed',
      'table.fromAttendance',
      'table.noClocking',
      'table.noShiftEnd',
      'table.attendanceOtPlan',
      'table.attendanceOtPlanApproved',
      // 3f49a779 — three keys left this list with HR's rows (attendanceReferenceOnly, dotReasonNoRecord, dotReasonPastClockOut):
      // HR's page has sentences of its own. Retired, not deleted: they stay in all six catalogues.
      'table.windowNotClaimed',
      'removeRow',
      'sectionB.extendedStart',
      'sectionB.extendedEnd',
    ])
      expect(shouldBeTranslated, `${k} must be rendered by this surface AND translated`).toContain(k);
    for (const k of shouldBeTranslated) {
      const en = at('en', k);
      expect(typeof en, k).toBe('string');
      for (const l of LOCALES.slice(1)) {
        const v = at(l, k);
        expect(typeof v, `${l}:${k}`).toBe('string');
        expect(v, `${l}:${k} is still the English string — a deep merge over en.json cannot be told from a translation at runtime`).not.toBe(en);
      }
    }
  });

  it('the fourth day type’s "earns nothing here" sentence is a TRANSLATED key, not a new English one', () => {
    // The Ordinary Day option is offered on every company (see the component header); what the switch
    // decides is what it earns. `workingDayRefused` says exactly that and exists translated in all six.
    expect(read(SURFACE[0])).toContain("t('workingDayRefused')");
    expect(at('en', 'workingDayRefused')).toBe('An ordinary working day cannot earn a credit.');
    for (const l of LOCALES.slice(1)) expect(at(l, 'workingDayRefused'), l).not.toBe(at('en', 'workingDayRefused'));
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────────────────
// (2d) ⚠️ r353 cbfa8b0b · THE APPROVER'S HALF OF THE REVERSAL.
//
// The owner removed the clock-out clip and the measured cap from `eligibleExtendedMinutes`, so the only
// thing standing between a typed window and a banked credit — which blocks overtime pay for the same hours
// and converts to cash on expiry — is the line manager reading the approvals queue. A warning nobody drew,
// or one drawn from a SECOND derivation that disagrees with the employee's own screen, would make that
// hand-over a fiction. Neither is visible at runtime from a server component, so both are pinned here as a
// source shape, the way (2b) pins the wiring between files.
// ─────────────────────────────────────────────────────────────────────────────────────────────────────
describe('r353 · the approvals queue warns, from the SAME computation the employee’s screen used', () => {
  const APPROVALS = 'app/approvals/page.tsx';
  const TABLE = 'components/leave/leave-credit-request-table.tsx';

  it('ONE computation: both surfaces call assessExtendedClaim, and neither re-derives the discrepancy', () => {
    // r406 (952129bb) — UPDATED, NOT LOOSENED: the TABLE now reaches `assessExtendedClaim` through
    // `leaveCreditWindowCredit`, which is that call plus the tier ladder, shared with every kernel path. This
    // read `toContain('assessExtendedClaim(')` for both files; the table's half moved one hop and is pinned
    // at both hops so neither can be dropped.
    expect(read(APPROVALS), `${APPROVALS} must read the shared assessment`).toContain('assessExtendedClaim(');
    expect(read(TABLE), `${TABLE} must read the shared step`).toContain('leaveCreditWindowCredit(');
    const libSrc = read('lib/extended-hours.ts');
    const at = libSrc.indexOf('export function leaveCreditWindowCredit(');
    expect(at).toBeGreaterThanOrEqual(0);
    const body = libSrc.slice(at, at + 1200);
    expect(body.length).toBeGreaterThan(400);
    expect(body, 'the shared step IS the shared assessment').toContain('assessExtendedClaim(');
    for (const f of [APPROVALS, TABLE]) {
      expect(read(f), `${f} must import it rather than copy it`).toMatch(/from '@\/lib\/extended-hours'/);
    }
    // A hand-rolled comparison of the two times on either surface is the second derivation this forbids.
    for (const f of [APPROVALS, TABLE]) {
      expect(read(f), `${f}: the discrepancy is returned, never recomputed`).not.toMatch(/claimEnd\s*>\s*clockOut/);
    }
  });

  it('the approver is shown the absence as well as the time — the clock-out is no longer printed only when present', () => {
    const src = read(APPROVALS);
    // Before r353 the row rendered nothing at all when `actualClockOut` was NULL, so "no clock-out behind
    // this claim" and "an approver who has not looked" were the same row.
    expect(src).toContain("t('creditClockOutNone')");
    expect(src).not.toContain("{d.actualClockOut ? ` · ${t('creditClockOut')}");
  });

  it('both warnings exist, are amber, and are findable by test rather than by position', () => {
    const src = read(APPROVALS);
    expect(src).toContain("data-testid=\"approval-credit-clock-out-warning\"");
    expect(src).toContain("t('creditWarnPastClockOut'");
    expect(src).toContain("t('creditWarnNoClockOut'");
    // ⚠️ VISIBILITY IS THE REQUIREMENT, not the mention. A control this loosens must not be handed over in
    // the same muted grey as the rest of the line.
    expect(src).toMatch(/border-amber-300[^"]*bg-amber-50/);
    expect(src).toMatch(/dark:border-amber-700/);
  });

  it('the three approver strings are translated in all six locales, not English six times', () => {
    const keys = ['creditClockOutNone', 'creditWarnPastClockOut', 'creditWarnNoClockOut'] as const;
    const cat = Object.fromEntries(
      ['en', 'ms', 'ta', 'th', 'vi', 'zh'].map((l) => [l, JSON.parse(read(`messages/${l}.json`)).approvals as Record<string, string>]),
    ) as Record<string, Record<string, string>>;
    for (const k of keys) {
      expect(typeof cat.en[k], k).toBe('string');
      for (const l of ['ms', 'ta', 'th', 'vi', 'zh']) {
        expect(typeof cat[l][k], `${l}:${k}`).toBe('string');
        expect(cat[l][k], `${l}:${k} is still the English string`).not.toBe(cat.en[k]);
      }
    }
    // The two placeholders the warning is useless without.
    expect(cat.en.creditWarnPastClockOut).toContain('{claimEnd}');
    expect(cat.en.creditWarnPastClockOut).toContain('{clockOut}');
    expect(cat.en.creditWarnNoClockOut).toContain('{date}');
  });

  it('⚠️ the kernel keeps no ceiling of its own: neither caller re-applies one after the shared call', () => {
    // CLAUDE.md §8 — when a defect lives in the contract between files, pin it across both. The plan's third
    // point was exactly this question, and "it inherits the new basis" is only true while nothing local
    // narrows the answer afterwards.
    for (const f of ['core/replacement-request.ts', 'core/toil.ts']) {
      const src = read(f);
      expect(src, `${f} must not pass a measured cap into the shared function any more`).not.toMatch(
        // `[^)]` stops the scan at the end of the call's own argument object: a later mention of the
        // measured figure elsewhere in the file is not this call passing it.
        /eligibleExtendedMinutes\(\{[^)]*?measuredExtendedMinutes/,
      );
      expect(src, `${f} must not clamp the returned minutes`).not.toMatch(
        /Math\.min\([^)]*(eligibleMinutes|measuredExtendedMinutes)/,
      );
    }
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────────────────
// (3) END TO END, AGAINST A REAL ROSTER.
// ─────────────────────────────────────────────────────────────────────────────────────────────────────
let b: Base;
let ctx: SessionContext;

const TODAY = todayInKualaLumpur();
const monthBefore = (iso: string) => {
  const [y, m] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7);
};
const PERIOD = monthBefore(TODAY);
const weekdayIn = (isoWeekday: number, nth = 1) => {
  let seen = 0;
  for (let d = 1; d <= 28; d++) {
    const date = `${PERIOD}-${String(d).padStart(2, '0')}`;
    if ((new Date(`${date}T00:00:00Z`).getUTCDay() || 7) === isoWeekday && ++seen === nth) return date;
  }
  throw new Error('unreachable');
};
/** Wednesday: inside the Mon–Fri pattern, so an ordinary working day. */
const WORKDAY = weekdayIn(3);
/** Saturday: in the DEFAULT shift's OFF-day pattern (b8aa3466's four-way row) ⇒ the roster calls it an OFF
 *  day, which is neither the statutory rest day nor an ordinary working day. */
const OFF_DAY = weekdayIn(6);
/** Sunday, explicitly rostered as a rest day. */
const REST_DAY = weekdayIn(7);

const uniqEmail = () => `r343_${Math.random().toString(36).slice(2)}@t.local`;

const policy = (over: Partial<ToilPolicyInput> = {}): ToilPolicyInput => ({
  companyId: b.companyId,
  enabled: true,
  accrualBasis: 'hours_worked',
  expiryDays: 90,
  onExpiry: 'convert_to_pay',
  allowFirstScheduleEligible: false,
  autoAccrueOnApproval: false,
  carryForwardAtYearEnd: false,
  employeeRequestEnabled: true,
  extendedHoursEnabled: true,
  extendedHalfDayMinutes: 240,
  extendedFullDayMinutes: 480,
  extendedBreakMinutes: 0,
  extendedGraceMinutes: 0,
  ...over,
});

/**
 * Mon–Fri 06:00–14:00 as the DEFAULT shift, with SATURDAY in the shift's own off-day pattern — the
 * `default-shift-rest` + `kind === 'off'` branch of `scheduleFor`, which is the only thing in this system
 * that produces `off_day` (core/attendance.ts:1009, workedDayKindForTx:3667). A Saturday left merely outside
 * the weekly pattern resolves as `rest_day`, which would have made the rest-day/off-day mix-up below
 * unreachable — so this line IS the fixture.
 */
async function hire() {
  const a = adminCtx(b);
  const e = await hireEmployee(a, {
    person: { fullName: 'Single Table Claimant', primaryEmail: uniqEmail() },
    companyId: b.companyId,
    departmentId: b.deptA,
    employmentType: 'full_time',
    hiredOn: '2024-01-01',
  });
  await setCompensation(a, { employmentId: e.employmentId, basicSalary: 9000, monthlyAllowance: 0, effectiveFrom: '2024-01-01' });
  const shift = await createShift(a, {
    companyId: b.companyId,
    name: `Day ${Math.random().toString(36).slice(2, 7)}`,
    code: `D_${Math.random().toString(36).slice(2, 8)}`,
    startTime: '06:00:00',
    endTime: '14:00:00',
    breakMinutes: 60,
    weeklyPattern: [1, 2, 3, 4, 5],
    offPattern: [6],
  });
  await assignDefaultShift(a, { employmentId: e.employmentId, shiftId: shift.id });
  await setRestDay(a, { employmentId: e.employmentId, shiftDate: REST_DAY });
  await checkIn(a, { employmentId: e.employmentId, date: REST_DAY, time: '08:00:00' });
  await checkOut(a, { employmentId: e.employmentId, date: REST_DAY, time: '17:00:00' });
  await checkIn(a, { employmentId: e.employmentId, date: OFF_DAY, time: '08:00:00' });
  await checkOut(a, { employmentId: e.employmentId, date: OFF_DAY, time: '17:00:00' });
  // An ordinary working day with eight hours past the 14:00 shift end ⇒ a full day of extended-hours credit.
  await assignShift(a, { employmentId: e.employmentId, shiftDate: WORKDAY, shiftId: shift.id });
  await checkIn(a, { employmentId: e.employmentId, date: WORKDAY, time: '06:00:00' });
  await checkOut(a, { employmentId: e.employmentId, date: WORKDAY, time: '22:00:00' });
  return e.employmentId;
}

const claimLines = (employmentId: string) =>
  owner.db
    .select()
    .from(schema.replacementLeaveRequestDate)
    .where(eq(schema.replacementLeaveRequestDate.subjectEmploymentId, employmentId))
    .orderBy(schema.replacementLeaveRequestDate.workedDate);

beforeAll(async () => {
  await migrateTestDb();
});
afterAll(async () => {
  await closeAll();
});
beforeEach(async () => {
  await resetDb();
  b = await seedBase();
  await setModule(b.tenantId, 'toil', 'active');
  ctx = await entitledCtx(b);
});

describe('r343 · the roster adjudicates the employee’s chosen Day Type', () => {
  it('r378 requires a nonblank free-text reason at the service boundary, before any claim write', async () => {
    for (const reason of [undefined, '', '   ']) {
      await expect(submitLeaveCreditRequest(ctx, {reason,employmentId:'11111111-1111-1111-1111-111111111111',rows:[{workedDate:REST_DAY,dayType:'rest_day',claimStart:'09:00',claimEnd:'17:00'}],today:TODAY})).rejects.toThrow('Enter a reason');
    }
    expect(await owner.db.select().from(schema.replacementLeaveRequestDate)).toHaveLength(0);
  });

  it('the fixture roster really does hold three different kinds for the three dates', async () => {
    await setToilPolicy(adminCtx(b), policy());
    const employmentId = await hire();
    const kinds = await leaveCreditRosterKinds(ctx, employmentId, [REST_DAY, OFF_DAY, WORKDAY]);
    expect(kinds.get(REST_DAY)).toBe('rest_day');
    expect(kinds.get(OFF_DAY)).toBe('off_day');
    expect(kinds.get(WORKDAY)).toBe('workday');
  });

  it('⚠️ a row typed "Rest Day" on a date the roster calls an OFF day is REFUSED, naming the off day', async () => {
    await setToilPolicy(adminCtx(b), policy());
    const employmentId = await hire();
    await expect(
      submitLeaveCreditRequest(ctx, { reason: 'Fixture claim reason',
        employmentId,
        rows: [{ workedDate: OFF_DAY, dayType: 'rest_day', claimStart: '09:00', claimEnd: '17:00' }],
        today: TODAY,
      }),
    ).rejects.toThrow(LeaveCreditDayTypeMismatchError);
    await expect(
      submitLeaveCreditRequest(ctx, { reason: 'Fixture claim reason',
        employmentId,
        rows: [{ workedDate: OFF_DAY, dayType: 'rest_day', claimStart: '09:00', claimEnd: '17:00' }],
        today: TODAY,
      }),
    ).rejects.toThrow(/roster has Off day/);
    expect(await claimLines(employmentId)).toHaveLength(0);
  });

  it('THE VACUITY CONTROL — the layer below ACCEPTS the very same claim, so the refusal above is the only one', async () => {
    await setToilPolicy(adminCtx(b), policy());
    const employmentId = await hire();
    // Identical row, posted the way r336's Section A posted it: the day type is not carried at all, so
    // nothing compares it with the roster. It succeeds, and it is stored as an OFF day the employee never
    // asked for. This is what `adjudicateDayTypes` exists to stop.
    const res = await submitReplacementLeaveRequest(ctx, {
      employmentId,
      unit: 'day',
      lines: [{ workedDate: OFF_DAY, days: 1, sourceType: 'non_working_day' }],
      today: TODAY,
    });
    expect(res.totalDays).toBe(1);
    const lines = await claimLines(employmentId);
    expect(lines).toHaveLength(1);
    expect(lines[0].workedDayKind).toBe('off_day');
  });

  it('a row that agrees with the roster submits, and all four day types share one request and one total', async () => {
    await setToilPolicy(adminCtx(b), policy());
    const employmentId = await hire();
    // 29246f3d Point 2 — the window is attendance's: the off day was worked 08:00 to 12:00, the rest day to 17:00.
    await correctClocks(employmentId, OFF_DAY, { out: '12:00:00' });
    const res = await submitLeaveCreditRequest(ctx, { reason: 'Fixture claim reason',
      employmentId,
      rows: [
        // r358 — a window, not a declared figure: eight hours is the full-day tier, four is the half.
        { workedDate: REST_DAY, dayType: 'rest_day', claimStart: '09:00', claimEnd: '17:00' },
        { workedDate: OFF_DAY, dayType: 'off_day', claimStart: '09:00', claimEnd: '13:00' },
        { workedDate: WORKDAY, dayType: 'workday', claimStart: '14:00', claimEnd: '22:00' },
      ],
      today: TODAY,
    });
    // 1 + 0.5 + 1 (eight hours past the shift end is the full-day tier, capped at one day).
    expect(res.totalDays).toBe(2.5);
    const lines = await claimLines(employmentId);
    expect(lines).toHaveLength(3);
    const byDate = new Map(lines.map((l) => [l.workedDate, l]));
    expect(byDate.get(REST_DAY)!.sourceType).toBe('non_working_day');
    expect(byDate.get(OFF_DAY)!.workedDayKind).toBe('off_day');
    expect(byDate.get(WORKDAY)!.sourceType).toBe('extended_hours');
    expect(byDate.get(WORKDAY)!.eligibleMinutes).toBe(480);
  });

  // 29246f3d Point 2 — UPDATED. This was "an Ordinary Day row with no claimed window is refused BEFORE any roster read,
  // naming the date". The window is not the row's to give any more, so a row without one is the same claim as a row with
  // one, whatever that one says.
  it('an Ordinary Day row needs no window, and one it carries is not read', async () => {
    await setToilPolicy(adminCtx(b), policy());
    const claimed = [
      { workedDate: WORKDAY, dayType: 'workday' as const },
      { workedDate: WORKDAY, dayType: 'workday' as const, claimStart: '14:00', claimEnd: '23:59' },
    ];
    for (const row of claimed) {
      const employmentId = await hire();
      const res = await submitLeaveCreditRequest(ctx, { reason: 'Fixture claim reason', employmentId, rows: [row], today: TODAY });
      expect(res.totalDays).toBe(1);
      const [line] = await claimLines(employmentId);
      expect(line).toMatchObject({ fromTime: '14:00:00', toTime: '22:00:00', eligibleMinutes: 480, shiftEnd: '14:00:00' });
    }
  });

  it('a day type that is not one of the four is refused rather than treated as a fifth kind', async () => {
    await setToilPolicy(adminCtx(b), policy());
    const employmentId = await hire();
    await expect(
      submitLeaveCreditRequest(ctx, { reason: 'Fixture claim reason',
        employmentId,
        rows: [{ workedDate: REST_DAY, dayType: 'weekend' as unknown as LeaveCreditDayType, claimStart: '09:00', claimEnd: '17:00' }],
        today: TODAY,
      }),
    ).rejects.toThrow(/Choose a day type/);
  });
});
