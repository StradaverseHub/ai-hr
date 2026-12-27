/**
 * d1ac7134 (Part 1) — the Self Overtime screens: Overtime Records as the default view, the Applications view kept, the
 * simpler Apply screen, the six catalogues and the help guide. Static checks of what ships; the read itself is pinned
 * against a real database in test/own-overtime-records.test.ts.
 */
import {describe, expect, it} from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const read = (p: string) => fs.readFileSync(path.resolve(__dirname, '..', p), 'utf8');
const code = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
const flat = (src: string) => code(src).replace(/\s+/g, ' ');
const LIST = flat(read('app/attendance/plan-ot/page.tsx'));
const VIEW = flat(read('app/attendance/plan-ot/overtime-records-view.tsx'));
// 9f7e15ef — one application panel, drawn by Self Overtime (?apply=1) and by /attendance/plan-ot/apply.
const APPLY = flat(read('app/attendance/plan-ot/apply/apply-panel.tsx'));
const APPLY_PAGE = flat(read('app/attendance/plan-ot/apply/page.tsx'));
const READ = flat(read('packs/attendance/own-overtime-records.ts'));
const LOCALES = ['en', 'ms', 'ta', 'th', 'vi', 'zh'] as const;
const ME = Object.fromEntries(LOCALES.map((l) => [l, (JSON.parse(read(`messages/${l}.json`)) as {me: Record<string, string>}).me]));

describe('Overtime Records is the default view; Applications and Calendar stay', () => {
  it('renders the records view unless Applications or Calendar is chosen', () => {
    expect(LIST).toContain("const isApplications = sp.view === 'applications';");
    expect(LIST).toContain('const isRecords = !isCalendar && !isApplications;');
    expect(LIST).toContain('{isRecords && ( <OvertimeRecordsView');
    expect(LIST).toContain("t('otRecViewApplications')");
  });
  it('keeps every application readable: the application list still reads myOvertimePlans, only on its own view', () => {
    expect(LIST).toContain('isApplications ? myOvertimePlans(s, me.employmentId, {');
    expect(LIST).toContain('isApplications ? myOvertimePlanCounts(s, me.employmentId, filter) : Promise.resolve([])');
  });
  it('pages by key and takes its counts from the read, never by OFFSET or by counting the page', () => {
    expect(VIEW).toContain('parseKeysetPageQuery(searchParams)');
    expect(VIEW).toContain('keysetPageState(pq, read, rows.map((r) => r.id))');
    expect(/\brows\.(filter|reduce)\(/.test(VIEW), 'chips come from counts, not the page').toBe(false);
    expect(/\.offset\s*\(|\boffset\s+\$\{/i.test(READ)).toBe(false);
    expect(READ).toContain('group by rec.status');
  });
  it('shows no money: the read selects no amount and the view prints hours and minutes only', () => {
    expect(READ).not.toMatch(/formulaOvertimeCash|amount_minor_units|amountMinorUnits|salary/i);
    expect(VIEW).not.toMatch(/formulaOvertimeCash|amountMinorUnits|currency/i);
    expect(VIEW).toContain("t('otRecNotFinal')");
  });
  it('offers Apply only where a new application can pass the guards, and Withdraw by the service rule', () => {
    expect(READ).toContain("const reopen = reqStatus === 'rejected' || reqStatus === 'cancelled';");
    expect(READ).toContain("canWithdraw: reqStatus === 'pending' || (reqStatus === 'approved' && !r.applied && r.day >= today)");
    expect(VIEW).toContain("r.apply === 'available'");
    expect(VIEW).toContain("t('otRecTooLate')");
    expect(VIEW).toContain('<form action={myWithdrawOvertimePlan}>');
  });
  it('is own-employment only and calculates nothing', () => {
    expect(READ).toContain('await assertOwnEmploymentTx(tx, ctx, employmentId);');
    expect(READ).not.toMatch(/attendancePolicySystemEligibleMinutes|calculateOvertime|refreshOvertime/);
  });
});

describe('the simpler Apply screen', () => {
  it('has a date field where Change date and its calendar were (9f7e15ef)', () => {
    expect(APPLY).toContain('dateField={<ApplyDateField />}');
    expect(APPLY).not.toContain('<details');
    expect(APPLY).not.toContain('otApplyChangeDate');
  });
  it('opens from a record for its date, on the same page and over the same list', () => {
    expect(VIEW).toContain('<Link href={pageHref(basePath, { ...params, apply: 1, date: r.date })}');
  });
  it('ends with Cancel and Submit, and submits through the unchanged action', () => {
    expect(APPLY).toContain("t('otApplyCancel')");
    // Cancel goes back to where the form was opened: the same view and filters, or Self Overtime from the old address.
    expect(APPLY).toContain('<Link href={cancelHref} data-apply-cancel>');
    expect(LIST).toContain('cancelHref={placeHref}');
    expect(APPLY_PAGE).toContain('cancelHref={SELF_OVERTIME_PATH}');
    expect(APPLY).toContain('<OvertimeApplyForm action={myRequestOvertime}');
    // 9f7e15ef stage 2: the button says how many dates it sends; with one date it says what it said before.
    expect(APPLY).toContain('<ApplySubmitButton available={route.available} />');
    expect(flat(read('app/attendance/plan-ot/apply/apply-dates.tsx'))).toContain("oneDate ? t('otSubmitPlan')");
  });
});

describe('six catalogues and the help guide', () => {
  const keys = Object.keys(ME.en).filter((k) => k.startsWith('otRec') || k.startsWith('otApply'));
  it('every new caption exists, non-empty, in all six locales, with the same placeholders', () => {
    expect(keys.length).toBeGreaterThanOrEqual(30);
    const holes = (v: string) => [...v.matchAll(/\{(\w+)/g)].map((m) => m[1]).sort().join(',');
    for (const l of LOCALES) for (const k of keys) {
      expect(ME[l][k], `${l}.me.${k}`).toBeTruthy();
      expect(holes(ME[l][k]), `${l}.me.${k} placeholders`).toBe(holes(ME.en[k]));
    }
  });
  it('every key the two screens use exists in English', () => {
    for (const src of [VIEW, LIST, APPLY]) for (const m of src.matchAll(/\bt\('(ot(?:Rec|Apply)\w+)'/g)) expect(ME.en[m[1]], m[1]).toBeTruthy();
  });
  it('the employee attendance guide describes Overtime Records and the simpler application', () => {
    const guide = read('content/guides/employee-attendance.md');
    expect(guide).toContain('Overtime Records');
    expect(guide).toContain('Counted automatically');
    expect(guide).not.toContain('Change date');
    expect(guide).toContain('The This month card at the top');
    expect(guide).toContain('choose Show them to include them');
    expect(guide).toContain('Set the date, start time and end time');
    expect(guide).not.toMatch(/RM\s?\d/);
  });
});
