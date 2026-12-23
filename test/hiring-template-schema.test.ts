/**
 * Board 85115f2d — what a Hiring Default Template may hold (lib/hiring-template-schema.ts), without a database.
 *
 * The danger is one person's details reaching the next person, so the tests start from a draft with EVERY field filled in,
 * built from the module's own class lists, and look at what is left.
 */
import { describe, expect, it } from 'vitest';
import { DRAFT_TABS, type EmployeeDraftData } from '../lib/employee-draft-schema';
import {
  HIRING_TEMPLATE_CHOICE_IDS,
  HIRING_TEMPLATE_FIELDS,
  HIRING_TEMPLATE_SECTIONS,
  hiringTemplateClassOf,
  hiringTemplateFieldLabelKey,
  hiringTemplateFieldTab,
  hiringTemplateIssues,
  mergeHiringTemplate,
  sanitizeHiringTemplate,
  stillUnfilled,
  withFreshRowKeys,
  withoutUnusable,
} from '../lib/hiring-template-schema';
import { clientPackFor } from '../localization/registry.client';
import en from '../messages/en.json';

const ONE = '11111111-1111-4111-8111-111111111111';
const TWO = '22222222-2222-4222-8222-222222222222';
const rules = clientPackFor('MY')?.statutory;

/** A draft with every key of every section set to a value that names itself. */
function everything(): Record<string, unknown> {
  const out: Record<string, unknown> = { creationDefaultsVersion: 3 };
  for (const [section, keys] of Object.entries(HIRING_TEMPLATE_FIELDS)) out[section] = Object.fromEntries(Object.keys(keys).map((key) => [key, `${section}.${key}`]));
  (out.employment as Record<string, string>).employmentType = 'contract';
  (out.payroll as Record<string, string>).payMode = 'daily';
  (out.statutory as Record<string, string>).childReliefTable_under18_full = 'statutory.childReliefTable';
  out.family = [{ key: 'f', name: 'family.name', icNumber: 'family.icNumber' }];
  out.emergencyContacts = [{ key: 'c', fullName: 'emergency.fullName', mobilePhone: 'emergency.phone' }];
  out.qualifications = [{ key: 'q', qualification: 'qualification.level', isHighest: true }];
  out.payItems = [{ key: 'p', componentId: ONE, amount: '10' }];
  out.costAllocations = [{ key: 'a', costCenterId: TWO, percentage: '100' }];
  return out;
}

describe('a template keeps only what its class allows', () => {
  it('every key of the draft is classed, and one person\'s keys never survive, for either kind of template', () => {
    for (const scope of ['company', 'all'] as const) {
      const kept = sanitizeHiringTemplate(everything(), scope);
      const text = JSON.stringify(kept);
      let checked = 0;
      for (const [section, keys] of Object.entries(HIRING_TEMPLATE_FIELDS)) for (const [key, cls] of Object.entries(keys)) {
        checked += 1;
        const there = (kept as Record<string, Record<string, unknown>>)[section]?.[key] !== undefined;
        expect(there, `${scope}: ${section}.${key} is ${cls}`).toBe(cls === 'fill' || (cls === 'company_only' && scope === 'company'));
      }
      expect(checked).toBeGreaterThan(90);
      expect(text).not.toMatch(/family|childReliefTable|creationDefaultsVersion/);
      expect(kept.payItems !== undefined, `${scope}: pay items`).toBe(scope === 'company');
      expect(kept.costAllocations !== undefined, `${scope}: cost centres`).toBe(scope === 'company');
      expect(kept.emergencyContacts).toHaveLength(1);
      expect(kept.qualifications).toEqual([{ qualification: 'qualification.level', isHighest: true }]);
    }
  });

  it('the values the plan names as one person\'s are classed that way by name', () => {
    for (const path of ['profile.fullName', 'profile.primaryEmail', 'profile.personalEmail', 'profile.phone', 'profile.homePhone', 'profile.dateOfBirth', 'profile.icNumber',
      'profile.passportNumber', 'profile.passportExpiryDate', 'statutory.bankAccountNo', 'statutory.customHolderName', 'statutory.customHolderId', 'statutory.epfNumber',
      'statutory.socsoNumber', 'statutory.taxNumber', 'statutory.numChildren', 'statutory.childReliefTable_under18_full', 'family'])
      expect(hiringTemplateClassOf(path), path).toBe('per_person');
    for (const path of ['employment.departmentId', 'employment.positionId', 'employment.gradeId', 'employment.reportingManagerEmploymentId', 'payroll.payrollPolicyId', 'payItems', 'costAllocations'])
      expect(hiringTemplateClassOf(path), path).toBe('company_only');
    expect(hiringTemplateClassOf('employment.companyId')).toBe('system');
    expect(hiringTemplateClassOf('profile.employeeCode')).toBe('system');
    expect(hiringTemplateClassOf('profile.notAField')).toBeNull();
    expect(hiringTemplateClassOf('constructor')).toBeNull();
    expect(HIRING_TEMPLATE_SECTIONS.family).toBe('per_person');
  });

  it('a forged payload brings in nothing else: unknown keys, wrong types, inherited keys, blank values', () => {
    expect(sanitizeHiringTemplate({
      profile: { gender: { $ne: 1 }, race: 7, religion: '   ', nationality: ' Malaysian ', isAdmin: 'yes', toString: 'x' },
      statutory: ['bankName'], employment: 'x', other: { a: 1 }, qualifications: [null, 'x', { key: 'k', isHighest: true }, { institute: ' Fictional ', isHighest: 'yes', secret: 's' }],
      payItems: { 0: { componentId: ONE } },
    }, 'company')).toEqual({ profile: { nationality: 'Malaysian' }, qualifications: [{ institute: 'Fictional' }] });
    for (const input of [null, undefined, 'x', 3, []]) expect(sanitizeHiringTemplate(input, 'company')).toEqual({});
    const inherited = Object.create({ gender: 'female' }) as Record<string, unknown>;
    expect(sanitizeHiringTemplate({ profile: inherited }, 'company')).toEqual({});
  });

  it('a period is kept as a number with its unit or not at all, and a hidden value is not kept', () => {
    expect(sanitizeHiringTemplate({ employment: { probationValue: '6', extendedProbationUnit: 'week' } }, 'company')).toEqual({ employment: { probationValue: '6', probationUnit: 'month' } });
    expect(sanitizeHiringTemplate({ employment: { probationUnit: 'day' } }, 'company')).toEqual({});
    expect(sanitizeHiringTemplate({ payroll: { payMode: 'monthly', rateAmount: '90' } }, 'company')).toEqual({ payroll: { payMode: 'monthly' } });
    expect(sanitizeHiringTemplate({ employment: { employmentType: 'full_time', provisionalEndOn: '2027-12-31' } }, 'company')).toEqual({ employment: { employmentType: 'full_time' } });
    expect(sanitizeHiringTemplate({ employment: { employmentType: 'contract', provisionalEndOn: '2027-12-31' } }, 'company').employment?.provisionalEndOn).toBe('2027-12-31');
  });

  it('cleaning twice changes nothing', () => {
    const once = sanitizeHiringTemplate(everything(), 'company');
    expect(sanitizeHiringTemplate(once, 'company')).toEqual(once);
  });
});

describe('filling in a draft', () => {
  const typed: EmployeeDraftData = { profile: { fullName: 'Fictional New Hire', primaryEmail: 'hire@fixture.invalid', employeeCode: '', employeeIdMode: 'auto' }, employment: { companyId: ONE } };
  it('what HR typed wins, a blank never empties the template, and an unset field stays absent', () => {
    const merged = mergeHiringTemplate({ profile: { gender: 'female' }, employment: { employmentType: 'full_time' }, payItems: [{ key: 'x', componentId: TWO }] } as EmployeeDraftData, typed);
    expect(merged.profile).toEqual({ gender: 'female', fullName: 'Fictional New Hire', primaryEmail: 'hire@fixture.invalid', employeeIdMode: 'auto' });
    expect(merged.employment).toEqual({ employmentType: 'full_time', companyId: ONE });
    expect(merged.payItems).toHaveLength(1);
    expect(Object.hasOwn(merged, 'statutory')).toBe(false);
    expect(Object.hasOwn(merged.employment!, 'probationValue')).toBe(false);
    const over = mergeHiringTemplate({ profile: { gender: 'female' } }, { profile: { gender: 'male' } });
    expect(over.profile?.gender).toBe('male');
  });

  it('two drafts never share the identity of a row', () => {
    let n = 0;
    const template = sanitizeHiringTemplate({ payItems: [{ key: 'old', componentId: ONE }], costAllocations: [{ costCenterId: TWO }] }, 'company');
    const keys = [withFreshRowKeys(template, () => `k${n += 1}`), withFreshRowKeys(template, () => `k${n += 1}`)].flatMap((d) => [...d.payItems!, ...d.costAllocations!].map((r) => r.key));
    expect(keys).toEqual(['k1', 'k2', 'k3', 'k4']);
  });

  it('a choice that is gone is emptied and named; the rest of its row stays; HR filling it in closes it', () => {
    const template = sanitizeHiringTemplate({ employment: { departmentId: ONE, employmentType: 'full_time' }, payItems: [{ componentId: ONE, amount: '50' }, { componentId: TWO, amount: '60' }] }, 'company');
    const { data, unfilled } = withoutUnusable(template, (_id, value) => value === ONE);
    expect(unfilled).toEqual(['employment.departmentId', 'payItems.componentId']);
    expect(data.employment).toEqual({ employmentType: 'full_time' });
    expect(data.payItems).toEqual([{ amount: '50' }, { componentId: TWO, amount: '60' }]);
    expect(template.employment?.departmentId, 'the template itself is not changed').toBe(ONE);
    expect(stillUnfilled(data, unfilled)).toEqual(unfilled);
    expect(stillUnfilled({ ...data, employment: { departmentId: TWO } }, unfilled)).toEqual(['payItems.componentId']);
    expect(stillUnfilled({ ...data, payItems: [data.payItems![1]] }, unfilled)).toEqual(['employment.departmentId']);
  });
});

describe('a template is wrong only where something typed on it is wrong', () => {
  const none = Object.fromEntries(DRAFT_TABS.map((tab) => [tab, []]));
  it('an empty template, and one with a single choice per tab, has nothing wrong', () => {
    expect(hiringTemplateIssues({}, rules)).toEqual(none);
    expect(hiringTemplateIssues({ profile: { nationality: 'Malaysian', gender: 'female' }, statutory: { bankName: 'Fictional Bank' }, payroll: { paymentMethod: 'bank_transfer' }, qualifications: [{ key: 'q', institute: 'Fictional' }] } as EmployeeDraftData, rules)).toEqual(none);
  });
  it('a negative salary, an impossible date and an over-full cost split are named by field', () => {
    expect(hiringTemplateIssues({ payroll: { basicSalary: '-1' } }, rules).payroll.length).toBeGreaterThan(0);
    expect(hiringTemplateIssues({ employment: { hiredOn: '2026-02-31' } }, rules).job.length).toBeGreaterThan(0);
    expect(hiringTemplateIssues({ costAllocations: [{ key: 'a', costCenterId: ONE, percentage: '80' }, { key: 'b', costCenterId: TWO, percentage: '40' }] }, rules).job.length).toBeGreaterThan(0);
  });
});

it('every choice that can go missing has a name on the form and a tab', () => {
  expect(HIRING_TEMPLATE_CHOICE_IDS.length).toBeGreaterThan(20);
  for (const id of HIRING_TEMPLATE_CHOICE_IDS) {
    const key = hiringTemplateFieldLabelKey(id);
    expect(key, id).toBeTruthy();
    const text = key!.split('.').reduce<unknown>((at, part) => (at as Record<string, unknown> | undefined)?.[part], en);
    expect(typeof text, `${id} -> ${key}`).toBe('string');
    expect(DRAFT_TABS).toContain(hiringTemplateFieldTab(id));
  }
});
