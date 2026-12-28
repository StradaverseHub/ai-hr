/**
 * Board f15cbbcc — the rules behind Organisation Assignment, each a pure function: the groups and their order, when a field
 * is hidden (D1), which date is shown (D3), and what the Business Group says. The screens that draw them are in
 * test/organisation-assignment-f15cbbcc.dom.test.tsx and test/company-correction-f15cbbcc.test.ts.
 */
import { describe, expect, it } from 'vitest';
import { businessGroupState } from '../lib/business-group-state';
import { DRAFT_ORG_LABEL_FIELDS } from '../lib/employee-draft-schema';
import {
  ORGANISATION_ASSIGNMENT_FIELD_IDS, ORGANISATION_ASSIGNMENT_GROUPS, ORGANISATION_LABEL_CATEGORY,
  assignmentInForce, assignmentSince, isOrganisationLabel, organisationFieldShown, type AssignmentVersion,
} from '../lib/organisation-assignment-layout';
import { personnelFormLabel } from '../lib/personnel-form-contract';
import en from '../messages/en.json';

describe('the three groups', () => {
  const captions = (key: string) => key.split('.').reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], en) as string | undefined;

  it('are the reporter\'s groups, in the reporter\'s order, by the words HR reads', () => {
    expect(ORGANISATION_ASSIGNMENT_GROUPS.map((group) => [group.key, group.fields.map((field) => personnelFormLabel(ORGANISATION_ASSIGNMENT_FIELD_IDS[field], (key, fallback) => captions(key) ?? fallback))])).toEqual([
      ['organisation', ['[[legalEntity.one]]', '[[businessGroup.one]]', 'Division', 'Department', 'Branch', 'Region']],
      ['job', ['Position', 'Job Grade', 'Employment Type', 'Category']],
      ['other', ['Section', 'Team', 'Line', 'Base']],
    ]);
  });

  it('hold every field once, and the eight list fields are the eight a draft stores', () => {
    const fields = ORGANISATION_ASSIGNMENT_GROUPS.flatMap((group) => group.fields);
    expect([...fields].sort()).toEqual(Object.keys(ORGANISATION_ASSIGNMENT_FIELD_IDS).sort());
    expect(new Set(fields).size).toBe(14);
    expect(fields.filter(isOrganisationLabel).sort()).toEqual([...DRAFT_ORG_LABEL_FIELDS].sort());
    expect(Object.keys(ORGANISATION_LABEL_CATEGORY).sort()).toEqual([...DRAFT_ORG_LABEL_FIELDS].sort());
  });
});

describe('a list field is hidden only when there is nothing to show and nothing to choose', () => {
  it.each([
    ['no list and no value', null as string | null, [] as string[] | null, false],
    ['no list and only spaces', '  ', [], false],
    ['no list, but a value', 'Harbour', [], true],
    ['a list and no value', null, ['North'], true],
    ['a list that no longer has the value', 'Harbour', ['North'], true],
    ['the list was not read, no value', null, null, true],
  ])('%s', (_case, value, list, shown) => {
    expect(organisationFieldShown('orgDivision', value, list)).toBe(shown);
  });

  it('the six main fields always show', () => {
    for (const field of ['company', 'businessUnit', 'department', 'position', 'grade', 'employmentType'] as const) expect(organisationFieldShown(field, null, []), field).toBe(true);
  });
});

describe('"Current assignment from"', () => {
  const version = (validFrom: string, validTo: string | null, over: Partial<AssignmentVersion> = {}): AssignmentVersion =>
    ({ validFrom, validTo, companyId: 'north', businessUnitId: 'bg', departmentId: 'finance', positionId: 'clerk', employmentType: 'full_time', ...over });
  /** The record's own order: newest first. */
  const since = (...versions: AssignmentVersion[]) => assignmentSince(versions, 'north');

  it('is the start of the only version, also when it starts in the future', () => {
    expect(since(version('2026-07-01', null))).toEqual({ from: '2026-07-01', open: true });
    expect(since(version('2999-01-01', null))).toEqual({ from: '2999-01-01', open: true });
  });

  it('does not move for a version that changed only something else, such as the location or the cost centre', () => {
    expect(since(version('2026-09-01', null), version('2026-08-01', '2026-09-01'), version('2026-07-01', '2026-08-01'))).toEqual({ from: '2026-07-01', open: true });
  });

  it.each([
    ['company', { companyId: 'south' }], ['Business Group', { businessUnitId: null }], ['department', { departmentId: 'sales' }],
    ['position', { positionId: null }], ['employment type', { employmentType: 'contract' }],
  ] as const)('starts again when the %s changed', (_what, before) => {
    expect(since(version('2026-09-01', null), version('2026-07-01', '2026-09-01', before))).toEqual({ from: '2026-09-01', open: true });
    // Back to the same place later is a new start, not the first one.
    expect(since(version('2026-10-01', null), version('2026-09-01', '2026-10-01', before), version('2026-07-01', '2026-09-01'))).toEqual({ from: '2026-10-01', open: true });
  });

  it('an ended employment gives the last assignment, whatever order the versions come in', () => {
    const versions = [version('2026-01-01', '2026-03-01', { departmentId: 'sales' }), version('2026-03-01', '2026-06-30')];
    expect(assignmentSince(versions, 'north')).toEqual({ from: '2026-03-01', open: false });
    expect(assignmentSince([...versions].reverse(), 'north')).toEqual({ from: '2026-03-01', open: false });
  });

  it('a gap is a new start: left and joined again', () => {
    expect(since(version('2026-09-01', null), version('2026-01-01', '2026-06-30'))).toEqual({ from: '2026-09-01', open: true });
  });

  it('passes over the version a company correction closed on the day it began', () => {
    const wrong = version('2026-07-01', '2026-07-01', { companyId: 'wrong' });
    expect(since(version('2026-07-01', null), wrong)).toEqual({ from: '2026-07-01', open: true });
    expect(since(wrong, version('2026-07-01', null))).toEqual({ from: '2026-07-01', open: true });
    // Then only the location changed: still from the first day.
    expect(since(version('2026-08-01', null), version('2026-07-01', '2026-08-01'), wrong)).toEqual({ from: '2026-07-01', open: true });
    // Left since: the last assignment is the one that covered days.
    expect(assignmentInForce([wrong, version('2026-07-01', '2026-08-01')])).toMatchObject({ companyId: 'north' });
  });

  it('a version from before companies were recorded is in the employment\'s own company', () => {
    expect(since(version('2026-09-01', null), version('2024-01-01', '2026-09-01', { companyId: null }))).toEqual({ from: '2024-01-01', open: true });
    expect(assignmentSince([version('2026-09-01', null, { companyId: 'south' }), version('2024-01-01', '2026-09-01', { companyId: null })], 'south')).toEqual({ from: '2024-01-01', open: true });
  });

  it('says nothing when there is no version', () => {
    expect(assignmentSince([], 'north')).toBeNull();
    expect(assignmentInForce([])).toBeUndefined();
  });
});

describe('what the Business Group says', () => {
  it.each([
    [{ data: undefined }, { kind: 'waiting' }],
    [{ data: null }, { kind: 'waiting' }],
    [{ failed: true, data: undefined }, { kind: 'unavailable' }],
    [{ data: { status: 'legacy', managed: false } }, { kind: 'choose' }],
    [{ data: { status: 'legacy' } }, { kind: 'choose' }],
    [{ data: { status: 'legacy', managed: true } }, { kind: 'kept' }],
    [{ data: { status: 'ready', managed: true, businessUnitId: 'bg', businessUnitName: 'Fictional Harbour' } }, { kind: 'set', value: 'Fictional Harbour' }],
    // A group this person may not name still shows that there is one.
    [{ data: { status: 'ready', managed: true, businessUnitId: 'bg', businessUnitName: null } }, { kind: 'set', value: 'bg' }],
    [{ data: { status: 'ready', managed: true, businessUnitId: null, businessUnitName: null } }, { kind: 'open', reason: 'missingBusinessUnit' }],
    [{ data: { status: 'pending', managed: true, businessUnitId: null, businessUnitName: null } }, { kind: 'open', reason: 'pending' }],
  ])('%j', (read, expected) => {
    expect(businessGroupState(read)).toEqual(expected);
  });
});
