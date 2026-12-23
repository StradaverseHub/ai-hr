/** 864b2f2d / ae9af453: what a criteria form holds (lib/criteria-values.ts) means exactly what the resolver reads from it
 *  (`orgCriteriaFromFields`), so the tags, the counts and the "every employee" warning cannot disagree with who is covered. */
import { describe, expect, it } from 'vitest';
import { isUnrestrictedOrgCriteria, orgCriteriaFromFields } from '../core/org-criteria';
import type { CriteriaSection } from '../core/org-criteria-form';
import {
  CRITERIA_TAGS_PER_FIELD,
  criteriaInUse,
  criteriaTags,
  findCriteriaFields,
  hasCriteria,
  withCriterion,
  withoutTag,
  type CriteriaValues,
} from '../lib/criteria-values';

const options = (n: number) => Array.from({ length: n }, (_, i) => ({ value: `v${i}`, label: `Choice ${i}` }));
const sections: CriteriaSection[] = [
  { key: 'org', title: 'Organisation', fields: [
    { name: 'companyIds', label: 'Company', kind: 'multi', options: options(3) },
    { name: 'departmentIds', label: 'Department', kind: 'multi', options: options(9) },
  ] },
  { key: 'service', title: 'Service', fields: [
    { name: 'hiredFrom', label: 'Hired on or after', kind: 'date' },
    { name: 'minYearsOfService', label: 'Years of service', kind: 'number' },
  ] },
];

/** As a posted form reaches the resolver: every value of a list, or the one value of a box. */
const resolved = (values: CriteriaValues) =>
  orgCriteriaFromFields(
    (name) => [values[name] ?? []].flat(),
    (name) => [values[name] ?? []].flat()[0] ?? null,
  );

describe('criteria values', () => {
  it.each<[string, CriteriaValues, number]>([
    ['nothing', {}, 0],
    ['an emptied list', { companyIds: [] }, 0],
    ['a list of blanks', { companyIds: [''] }, 0],
    ['one company', { companyIds: ['v0'] }, 1],
    ['two fields', { companyIds: ['v0', 'v1'], departmentIds: ['v2'] }, 2],
    ['a half-typed date', { hiredFrom: '2026-0' }, 0],
    ['a whole date', { hiredFrom: '2026-01-31' }, 1],
    ['no years', { minYearsOfService: '' }, 0],
    ['zero years', { minYearsOfService: '0' }, 1],
    ['negative years', { minYearsOfService: '-1' }, 0],
    ['not a number', { minYearsOfService: 'two' }, 0],
  ])('%s: used by the form exactly when the resolver uses it', (_name, values, count) => {
    expect(sections.reduce((n, s) => n + criteriaInUse(s, values), 0)).toBe(count);
    expect(hasCriteria(sections, values)).toBe(count > 0);
    expect(isUnrestrictedOrgCriteria(resolved(values))).toBe(count === 0);
  });

  it('a tag removes its own value and nothing else', () => {
    const values: CriteriaValues = { companyIds: ['v0', 'v2'], hiredFrom: '2026-01-31' };
    const tags = criteriaTags(sections, values);
    expect(tags.map((t) => ('text' in t ? t.text : t.count))).toEqual(['Choice 0', 'Choice 2', '2026-01-31']);
    expect(withoutTag(values, tags[0])).toEqual({ companyIds: ['v2'], hiredFrom: '2026-01-31' });
    expect(withoutTag(withoutTag(values, tags[0]), tags[1])).toEqual({ hiredFrom: '2026-01-31' });
    expect(withoutTag(values, tags[2])).toEqual({ companyIds: ['v0', 'v2'] });
    expect(values, 'the values handed in are not changed').toEqual({ companyIds: ['v0', 'v2'], hiredFrom: '2026-01-31' });
  });

  it('a field with many values is one tag that removes them all', () => {
    const chosen = options(CRITERIA_TAGS_PER_FIELD + 1).map((o) => o.value);
    const tags = criteriaTags(sections, { departmentIds: chosen });
    expect(tags).toHaveLength(1);
    expect(tags[0].count).toBe(CRITERIA_TAGS_PER_FIELD + 1);
    expect(withoutTag({ departmentIds: chosen }, tags[0])).toEqual({});
  });

  it('emptying a field leaves no trace of it', () => {
    expect(withCriterion({ companyIds: ['v0'] }, 'companyIds', [])).toEqual({});
    expect(withCriterion({ hiredFrom: '2026-01-31' }, 'hiredFrom', '')).toEqual({});
  });

  it('finds fields by any part of their name', () => {
    expect([...findCriteriaFields(sections, ' part ')]).toEqual(['departmentIds']);
    expect(findCriteriaFields(sections, '').size).toBe(4);
    expect(findCriteriaFields(sections, 'zzz').size).toBe(0);
  });
});
