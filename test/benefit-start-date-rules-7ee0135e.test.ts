/**
 * 7ee0135e r2 — "Edit start date" on the Benefit Effective card, without a database: the date rules the pop-up and the
 * service share, which event may be corrected from the card, the words in six languages, and the wiring that keeps one
 * owner (the shared correction helper, no typed entries on the card, no page invalidation).
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { alsoChangedBy, withPeriodOpenings } from '../core/benefit-effective';
import { benefitStartDateIssue, previousPeriodEnd } from '../lib/benefit-start-date';

const read = (path: string) => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const between = (source: string, from: string, to: string) => {
  const start = source.indexOf(from), end = source.indexOf(to, start + from.length);
  expect(start, from).toBeGreaterThanOrEqual(0);
  expect(end, to).toBeGreaterThan(start);
  return source.slice(start, end);
};

describe('7ee0135e r2 · the date rules', () => {
  const bounds = { currentStart: '2025-12-31', previousStart: '2025-01-01', today: '2026-06-30' };
  it.each([
    ['2026-01-01', null], ['2025-01-02', null], ['2026-06-30', null],
    ['2025-01-01', 'notAfterPrevious'], ['2024-12-31', 'notAfterPrevious'],
    ['2026-07-01', 'afterToday'], ['2025-12-31', 'sameDate'],
    ['', 'invalidDate'], ['2026-02-30', 'invalidDate'], ['01-Jan-2026', 'invalidDate'],
  ] as const)('%s → %s', (date, issue) => expect(benefitStartDateIssue(date, bounds)).toBe(issue));
  it('the earlier row ends the day before, across year and leap-year ends', () => {
    expect(previousPeriodEnd('2026-01-01')).toBe('2025-12-31');
    expect(previousPeriodEnd('2028-03-01')).toBe('2028-02-29');
  });
});

describe('7ee0135e r2 · which event started a period, and whether the card may correct it', () => {
  const span = (startDate: string, gradeId: string | null, gradeKnown = true) => ({ startDate, endDate: null, gradeId, gradeKnown });
  const row = (id: string, effectiveDate: string, after: string | null, over: Record<string, unknown> = {}) => ({
    id, effectiveDate, status: 'applied', behaviourKind: 'promotion',
    events: [{ eventType: 'employment.grade.changed', payload: { before: 'jg1', after } }],
    inPlaceCorrection: { editable: true, laterEvent: false }, ...over,
  });
  const locks = (periods: ReturnType<typeof span>[], rows: ReturnType<typeof row>[], current = periods.length - 1) =>
    withPeriodOpenings(periods, rows, current).map((p) => [p.movementId, p.startDateLock]);
  const two = [span('2025-01-01', 'jg1'), span('2025-12-31', 'jg2')];

  it('the current period opened by the latest event may be corrected; the first one never', () => {
    expect(locks(two, [row('m1', '2025-12-31', 'jg2')])).toEqual([[null, 'firstPeriod'], ['m1', null]]);
    expect(locks([span('2025-01-01', 'jg1')], [])).toEqual([[null, 'firstPeriod']]);
  });
  it('an older period, or a current one with a later event, points at Employment History', () => {
    const three = [...two, span('2026-02-01', 'jg1')];
    expect(locks(three, [row('m1', '2025-12-31', 'jg2', { inPlaceCorrection: { editable: false, laterEvent: true } }), row('m2', '2026-02-01', 'jg1')]))
      .toEqual([[null, 'firstPeriod'], ['m1', 'laterEvent'], ['m2', null]]);
    expect(locks(two, [row('m1', '2025-12-31', 'jg2', { inPlaceCorrection: { editable: false, laterEvent: true } })])[1]).toEqual(['m1', 'laterEvent']);
  });
  it('names no event it cannot be sure of, and offers no edit for one that cannot be corrected in place', () => {
    expect(locks(two, [])[1]).toEqual([null, 'otherSource']);
    expect(locks(two, [row('m1', '2025-12-31', 'jg2', { status: 'reversed' })])[1]).toEqual([null, 'otherSource']);
    expect(locks(two, [row('m1', '2025-12-31', 'jg3')])[1]).toEqual([null, 'otherSource']);
    expect(locks(two, [row('m1', '2025-12-31', 'jg2', { events: [{ eventType: 'compensation.set', payload: {} }] })])[1]).toEqual([null, 'otherSource']);
    expect(locks(two, [row('m1', '2025-12-31', 'jg2', { inPlaceCorrection: { editable: false, laterEvent: false } })])[1]).toEqual(['m1', 'otherSource']);
    expect(locks([two[0], span('2025-12-31', null, false)], [row('m1', '2025-12-31', null)])[1]).toEqual([null, 'otherSource']);
  });
  it('a Confirmation that also moved the grade stays with Employment History: its date is the Confirmation Date', () => {
    expect(locks(two, [row('m1', '2025-12-31', 'jg2', { behaviourKind: 'confirmation' })])[1]).toEqual(['m1', 'otherSource']);
  });
  it('the last of two events on one date that both reach the grade is the one that started the period', () => {
    expect(locks(two, [row('m1', '2025-12-31', 'jg2'), row('m2', '2025-12-31', 'jg2')])[1]).toEqual(['m2', null]);
  });
  it('says what else the event changed by kind: salary, other details, both or nothing; what it cannot name is another detail', () => {
    const kinds = (...types: string[]) => alsoChangedBy(['employment.grade.changed', ...types].map((eventType) => ({ eventType })));
    expect(kinds()).toEqual([]);
    expect(kinds('employment.movement.scheduled', 'employment.movement.applied')).toEqual([]);
    expect(kinds('compensation.set')).toEqual(['salary']);
    for (const type of ['employment.assignment.changed', 'employment.company.transferred', 'employment.info.updated', 'reporting-line.set',
      'employment.payment-method.changed', 'an.event.type.added.later']) {
      expect(kinds(type), type).toEqual(['otherDetails']);
      expect(kinds(type, 'compensation.set'), type).toEqual(['salary', 'otherDetails']);
    }
  });
  it('says it for the row the card can correct, and for no other', () => {
    const events = [{ eventType: 'employment.grade.changed', payload: { before: 'jg1', after: 'jg2' } }, { eventType: 'compensation.set', payload: {} }];
    const also = (over: Record<string, unknown>) => withPeriodOpenings(two, [row('m1', '2025-12-31', 'jg2', { events, ...over })], 1).map((p) => p.alsoChanges);
    expect(also({})).toEqual([[], ['salary']]);
    expect(also({ inPlaceCorrection: { editable: false, laterEvent: true } })).toEqual([[], []]);
    expect(also({ behaviourKind: 'confirmation' })).toEqual([[], []]);
  });
});

describe('7ee0135e r2 · one owner', () => {
  const actions = read('app/admin/personnel/[employmentId]/actions.ts');
  const page = read('app/admin/personnel/[employmentId]/page.tsx');
  const card = between(page, 'const benefitEffectiveCard', '// Basic Salary card');

  it('both corrections go through the one helper that owns the entitlement recompute', () => {
    const helper = between(actions, 'async function saveMovementCorrection(', '\n}');
    expect(helper).toContain('employmentGradeId(s, employmentId)');
    expect(helper).toContain("recomputeEntitlement(s, employmentId, 'movement_recorded'");
    expect(actions).not.toContain('export async function saveMovementCorrection');
    for (const name of ['editMovementEventAction', 'correctBenefitStartDateAction']) {
      const action = between(actions, `export async function ${name}(`, '\n}');
      expect(action, name).toContain('await saveMovementCorrection(s, employmentId,');
      expect(action, name).not.toContain('recomputeEntitlement(');
      expect(action, name).toContain('await requireAdmin()');
    }
  });
  it('the new action reads five fields, keeps the page frame and uses the existing refusal words', () => {
    const action = between(actions, 'export async function correctBenefitStartDateAction(', '\n}');
    expect([...action.matchAll(/formData\.get\('(\w+)'\)/g)].map((m) => m[1]).sort())
      .toEqual(['acknowledgeClosedPayroll', 'effectiveDate', 'employmentId', 'movementId', 'reason']);
    expect(action).not.toMatch(/revalidatePath|redirect\(|refresh\(/);
    expect(action).toContain('withEditRefusalLink(e, await compensationErrorMessage(e))');
    expect(action).toContain('unstable_rethrow(e)');
  });
  it('the service writes nothing itself and corrects through Employment History', () => {
    const service = read('core/benefit-start-date.ts');
    expect(service).toContain('editMovementEventTx(tx, ctx,');
    expect(service).not.toMatch(/\.insert\(|\.update\(|\.delete\(|\.execute\(/);
    // Its locks are the correction's own, in the same order, so the two can never wait on each other.
    const edit = between(read('core/movement.ts'), 'export async function editMovementEventTx(', 'const resolved = ');
    const order = (source: string) => ['assertWorkforceEmploymentTx(', 'lockLeaveDependencyConfigurationTx(', 'lockPayrollInputsTx(', 'lockEmploymentStatutoryOwnerTx(']
      .map((name) => [name, source.indexOf('await ' + name)] as const);
    for (const source of [service, edit]) {
      const at = order(source).map(([, index]) => index);
      expect(Math.min(...at)).toBeGreaterThanOrEqual(0);
      expect(at).toEqual([...at].sort((a, b) => a - b));
    }
  });
  it('every Job Grade cell is the locked one, and the button needs an unlocked row and the right to correct', () => {
    expect(card.match(/<LockedJobGrade /g)).toHaveLength(1);
    expect(card).toContain('tbe(`startLocked.${period.startDateLock}`)');
    expect(card).toContain(') : canCorrectMovement && period.movementId ? (');
    expect(card).toContain('save={correctBenefitStartDateAction}');
    expect(card).toContain("tbe('footer')");
    const locked = between(read('app/admin/personnel/[employmentId]/benefit-start-date.tsx'), 'export function LockedJobGrade', '\n}');
    expect(locked).not.toMatch(/<input|<select|<textarea|<form|name=|contentEditable/);
  });
});

describe('7ee0135e r2 · the words, in every language', () => {
  const block = (locale: string) => JSON.parse(read(`messages/${locale}.json`)).people.detail.benefitEffective as Record<string, unknown>;
  const flat = (value: Record<string, unknown>, prefix = ''): Record<string, string> => Object.fromEntries(Object.entries(value).flatMap(([key, item]) =>
    typeof item === 'string' ? [[prefix + key, item]] : Object.entries(flat(item as Record<string, unknown>, `${prefix}${key}.`))));
  const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
  const en = flat(block('en'));

  it.each(['ms', 'zh', 'ta', 'th', 'vi'])('%s has every key, translated, with the same values in it', (locale) => {
    const other = flat(block(locale));
    expect(Object.keys(other).sort()).toEqual(Object.keys(en).sort());
    for (const [key, text] of Object.entries(en)) {
      expect(placeholders(other[key]), `${locale}.${key}`).toEqual(placeholders(text));
      if (key !== 'tableLine') expect(other[key], `${locale}.${key} is still English`).not.toBe(text);
    }
  });
  it('what else the event changed: only the salary is held back by closed payroll months', () => {
    expect([en['alsoChanged.salary'], en['alsoChanged.otherDetails'], en['alsoChanged.both']]).toEqual([
      'This movement also changed the salary. The salary change moves to the new date too, but the salary stays as it is for every month up to and including the last closed payroll month.',
      'This movement also changed other details, such as the department or superior. Those changes move to the new date too.',
      'This movement also changed the salary and other details, such as the department or superior. Those changes move to the new date too, but the salary stays as it is for every month up to and including the last closed payroll month.',
    ]);
    // In every language the two sentences about salary end with the same closed-payroll clause, and the other one has none.
    for (const locale of ['en', 'ms', 'zh', 'ta', 'th', 'vi']) {
      const words = flat(block(locale));
      let shared = 0;
      const [salary, other, both] = ['salary', 'otherDetails', 'both'].map((kind) => words[`alsoChanged.${kind}`]);
      while (shared < salary.length && salary.at(-1 - shared) === both.at(-1 - shared)) shared += 1;
      const clause = salary.slice(-shared);
      expect(clause.length, locale).toBeGreaterThan(15);
      expect(other.endsWith(clause), locale).toBe(false);
    }
  });
  it('the mock-up\'s sentences', () => {
    expect(en.editStart).toBe('Edit start date');
    expect(en.editTitle).toBe('Edit start date · {grade}');
    expect(en.gradeLockedNote).toBe('Changes through Profile › Movement');
    expect(en.preview).toBe('After saving: {grade} starts {start}, and the {previous} row ends {end}.');
    expect(en['startLocked.firstPeriod']).toBe('Group Join Date. Change it through Group Join Date Correction in Employment History.');
    expect(en['startLocked.laterEvent']).toBe('A later Employment History movement exists. Correct it in Employment History.');
    expect(en.footer).toBe('End Date is blank until a new Job Grade starts; the earlier row then ends the day before. Nothing on this card changes a Job Grade.');
  });
});
