/**
 * "WHO DOES THIS APPLY TO", AS A FORM — ONE builder, for every screen that asks the question.
 *
 * ── WHY THIS MODULE EXISTS ────────────────────────────────────────────────────────────────────────────
 * `core/org-criteria.ts` is the one RESOLVER. This is the one PICKER that feeds it. They are two halves of
 * the same contract and both halves have to be shared, because the failure mode of forking the picker is
 * silent in a way that forking the resolver is not: a control whose `name` is not a member of
 * `ORG_CRITERIA_FIELDS` renders perfectly, posts perfectly, and narrows NOBODY. Nothing throws. The screen
 * simply selects more people than the operator asked for.
 *
 * 18103ba4 built this section list inside `app/admin/leave/adjustments/page.tsx`. 93249794 (Generate
 * Entitlement) needs the identical question answered on a second screen, and its own build notes are blunt
 * about the alternative: "Two criteria engines is the duplicate-maintenance complaint reproduced." Copying
 * 70 lines of section definitions would have reproduced it one layer up from the resolver — same defect,
 * different file. So the BODY moved here, unchanged, and both pages call it.
 *
 * The consequence that makes it worth doing: an axis added to `core/org-criteria.ts` is added to BOTH
 * screens by adding it once, HERE. "Finance + Executive" cannot come to mean different people on the
 * Adjustments screen and the Generate screen, because there is only one list.
 *
 * ── WHAT IS DELIBERATELY NOT HERE ─────────────────────────────────────────────────────────────────────
 * JOB TITLE, EMPLOYEE GROUP and EMPLOYEE CLASS — the three 18103ba4's reporter asked for and the schema
 * holds no column, catalogue or import field for. See `core/org-criteria.ts`'s header. `absentNote` says so
 * on screen rather than leaving an operator hunting for a promised field.
 *
 * ── WHY THE LABELS ARRIVE AS FUNCTIONS ────────────────────────────────────────────────────────────────
 * This module is imported by SERVER components only and returns PLAIN DATA. The three translators are
 * passed in rather than resolved here so the caller keeps ownership of its namespaces (the i18n guard's
 * check C reads one namespace per file), and so nothing in this module needs `next-intl/server`. The
 * returned sections are serialisable, which is what lets a server page hand them to a client form without
 * crossing the r123 boundary — a translator CLOSURE must never make that trip, and none does.
 */
import { organisationChoiceLabels } from '../lib/organisation-choice-label';
import { CONFIRMATION_STATUSES } from './org-criteria';
import { EMPLOYMENT_STATUSES } from './employment-status';
import { ORG_ASSIGNMENT_CRITERIA } from './leave-org-criteria';
import type { ProfileOptionCategory, ProfileOptionRow } from './profile-options';

export type CriteriaOption = { value: string; label: string };

/**
 * One criteria control. `kind` decides what it posts and how the live count reads it back:
 *  - 'multi'  → a ChipMultiSelect, posting 0..n values under `name` (read with getAll)
 *  - 'date'   → an <input type=date>, posting 0..1 values (read with get)
 *  - 'number' → an <input type=number>, likewise
 *
 * ⚠️ `name` IS A CONTRACT, NOT A LABEL. Every one must be a member of `ORG_CRITERIA_FIELDS` /
 * `ORG_CRITERIA_RANGE_FIELDS` in core/org-criteria.ts. `test/leave-adjustment-step-flow.test.ts` pins the
 * two lists against each other, against exactly the silent failure described in this file's header.
 */
export type CriteriaField = { name: string; label: string; kind: 'multi' | 'date' | 'number'; options?: CriteriaOption[] };
export type CriteriaSection = { key: string; title: string; fields: CriteriaField[]; note?: string };

/** The catalogue rows only a server component can read. Every list is already scoped by RLS. */
export type OrgCriteriaCatalogues = {
  companies: { id: string; name: string }[];
  departments: { id: string; name: string; label?: string | null; code?: string }[];
  grades: { id: string; name: string; code?: string }[];
  positions: { id: string; title: string; label?: string | null; code?: string }[];
  costCenters: { id: string; code: string; name: string; label?: string | null }[];
  businessUnits: { id: string; code: string; name: string; label?: string | null }[];
  /** 16282297 — the work locations (Attendance › Locations, `location`), for the `workLocationIds` axis. Active rows.
   *  The Location field is offered ONLY when this is given: the entitlement, adjustment and generation screens pass it;
   *  Profile request routing does not (its decision fingerprint does not record the location, so it is not offered). */
  locations?: { id: string; code: string; name: string }[];
  profileOptions: Partial<Record<ProfileOptionCategory, ProfileOptionRow[]>>;
};

/** The three translators the sections need, as plain functions. See the header for why they are injected. */
export type OrgCriteriaLabels = {
  /** `admin.leave.adjustmentsCriteria` — the axis names and the section titles. */
  crit: (key: string) => string;
  /** `admin.profileOptions.category` — the eight Organisation Assignment axes, already shipped in six locales. */
  org: (key: string) => string;
  /** `people.wizard.employmentType` — the same vocabulary the hiring wizard writes them with. */
  employmentType: (key: string) => string;
};

/**
 * The reporter's four groups, in their order. Every `name` is a field the shared resolver understands.
 *
 * Moved here VERBATIM from app/admin/leave/adjustments/page.tsx (18103ba4) — the field list, the labels and
 * the comments came across unchanged, and `test/leave-adjustment-step-flow.test.ts` asserts the same thing
 * about the same names.
 *
 * 18103ba4 (r155) then REGROUPED one axis: employmentCategory sits under Employment Information rather than
 * Employee Information (it is a fact about the employment, like grade / position / cost centre beside it),
 * and gender leads what remains of the person-level group. Nothing was added or removed, and no `name`
 * changed — so the posted fields, the criteria object and `resolveOrgCriteriaTargets` are untouched and no
 * saved or in-flight selection targets a different set of people.
 *
 * ⚠️ THIS FILE FEEDS TWO SCREENS. Because there is one list, that regrouping lands on Leave Adjustments AND
 * on Generate Entitlement together — which is the property this module exists to guarantee, but it does mean
 * a change here is never local to the screen that prompted it.
 */
export function buildOrgCriteriaSections(c: OrgCriteriaCatalogues, t: OrgCriteriaLabels): CriteriaSection[] {
  const active = (category: ProfileOptionCategory): CriteriaOption[] =>
    organisationChoiceLabels((c.profileOptions[category] ?? []).filter((o) => o.isActive)).map((o) => ({ value: o.value, label: o.displayLabel }));
  // The eight org axes come from the same profile-option catalogue the leave-type Condition step reads, so
  // every screen offers the same vocabulary rather than lists that drift. The eligibility engine matches on
  // the stored VALUE, so that is what the criteria post — showing the label while posting the value is the
  // whole point.
  const org = (key: string): CriteriaField => {
    const spec = ORG_ASSIGNMENT_CRITERIA.find((x) => x.key === key)!;
    return { name: spec.key, kind: 'multi', label: t.org(spec.labelKey), options: active(spec.category) };
  };

  return [
    {
      key: 'company',
      title: t.crit('sectionCompany'),
      fields: [
        { name: 'companyIds', label: t.crit('company'), kind: 'multi', options: c.companies.map((x) => ({ value: x.id, label: x.name })) },
        { name: 'businessUnitIds', label: t.crit('businessUnit'), kind: 'multi', options: organisationChoiceLabels(c.businessUnits).map((b) => ({ value: b.id, label: b.displayLabel })) },
        org('orgDivision'),
        { name: 'departmentIds', label: t.crit('department'), kind: 'multi', options: organisationChoiceLabels(c.departments).map((d) => ({ value: d.id, label: d.displayLabel })) },
        org('orgSection'),
        org('orgTeam'),
        org('orgBranch'),
        // ADR-0086 (0fe1ca2e, r331) — the Work Site picker was HERE and is retired with the work-site
        // register. Nothing on production narrowed by it (0 of 10 entitlement rules, 0 of 1 notice, 0 of 20
        // generation runs; see core/org-criteria.ts ORG_DATED_ASSIGNMENT_CRITERIA for the full measurement).
        // The axis it posted is gone from ORG_DATED_ASSIGNMENT_CRITERIA, so offering it here would put a
        // control on a screen that narrows nobody — and test/r212-leave-type-inherited-conditions.test.ts
        // pins the offered set against ELIGIBILITY_AXIS_LABEL_KEY, which lost its entry in the same change.
        // Region / Line / Base were narrowing options BEFORE 18103ba4 and are not on that reporter's list.
        // Dropping them to match a mock exactly would be a silent removal of working behaviour, so they
        // stay, in the group they belong to.
        org('orgRegion'),
        // 16282297 — LOCATION IS OFFERED AGAIN, under the NEW key `workLocationIds` (see ORG_DATED_ASSIGNMENT_CRITERIA in
        // core/org-criteria.ts for why the retired `locationIds` key stays inert). Options are the tenant's own active
        // work locations, never a fixed list; the label key `location` already exists in all six catalogues.
        ...(c.locations
          ? [{ name: 'workLocationIds', label: t.crit('location'), kind: 'multi' as const, options: c.locations.map((l) => ({ value: l.id, label: `${l.name} (${l.code})` })) }]
          : []),
        org('orgLine'),
        org('orgBase'),
      ],
    },
    {
      key: 'employment',
      title: t.crit('sectionEmployment'),
      fields: [
        { name: 'employmentTypes', label: t.crit('employmentType'), kind: 'multi', options: ['full_time', 'part_time', 'contract', 'intern'].map((v) => ({ value: v, label: t.employmentType(v) })) },
        // DERIVED, as at the effective date — core/employment-status.ts, via its SQL twin. Not a stored
        // column, which is why it can be resolved for a backdated action at all.
        { name: 'employmentStatuses', label: t.crit('employeeStatus'), kind: 'multi', options: EMPLOYMENT_STATUSES.map((v) => ({ value: v, label: t.crit(`status_${v}`) })) },
        { name: 'gradeIds', label: t.crit('jobGrade'), kind: 'multi', options: organisationChoiceLabels(c.grades.map(g => ({ ...g, label: g.name }))).map((g) => ({ value: g.id, label: g.displayLabel })) },
        { name: 'positionIds', label: t.crit('position'), kind: 'multi', options: organisationChoiceLabels(c.positions).map((p) => ({ value: p.id, label: p.displayLabel })) },
        { name: 'costCenterIds', label: t.crit('costCentre'), kind: 'multi', options: organisationChoiceLabels(c.costCenters).map((x) => ({ value: x.id, label: x.displayLabel })) },
        // 18103ba4 (r155) — EMPLOYMENT CATEGORY MOVED HERE FROM "Employee Information", and was NOT deleted.
        //
        // The reporter's words were "remove all fields contained within it", but employmentCategory is a
        // LIVE narrowing axis (`employment.employment_category`, resolved by core/org-criteria.ts and read
        // by the leave-eligibility engine — see test/leave-org-criteria.ts's BACKWARD-COMPAT case). Dropping
        // the control would silently widen every adjustment and every entitlement generation that relies on
        // it, and it would do so without an error: an axis that is not offered narrows nobody. It is a fact
        // about the EMPLOYMENT, not about the person, so it belongs in this group and it stays offered.
        //
        // This is a REGROUPING ONLY: the `name` is unchanged, so the posted field, the criteria object and
        // `resolveOrgCriteriaTargets` are untouched — no adjustment or generation targets a different set of
        // people because of this commit.
        org('employmentCategory'),
      ],
    },
    {
      key: 'employee',
      title: t.crit('sectionEmployee'),
      fields: [
        // 18103ba4 (r155) — gender leads this group now that employmentCategory has moved up into
        // Employment Information. What remains under "Employee Information" is exactly the person-level
        // demographics, which is what the heading claims.
        //
        // PDPA s.40 sensitive demographics, read from `person`. Asked for by name — see the header of
        // core/org-criteria.ts for why that mattered before they were implemented.
        { name: 'genders', label: t.crit('gender'), kind: 'multi', options: [
          { value: 'male', label: t.crit('genderMale') },
          { value: 'female', label: t.crit('genderFemale') },
          { value: 'undisclosed', label: t.crit('genderUndisclosed') },
        ] },
        { name: 'nationalities', label: t.crit('nationality'), kind: 'multi', options: active('nationality') },
        { name: 'religions', label: t.crit('religion'), kind: 'multi', options: active('religion') },
        { name: 'races', label: t.crit('race'), kind: 'multi', options: active('race') },
      ],
      note: t.crit('absentNote'),
    },
    {
      key: 'service',
      title: t.crit('sectionService'),
      fields: [
        { name: 'hiredFrom', label: t.crit('hiredFrom'), kind: 'date' },
        { name: 'hiredTo', label: t.crit('hiredTo'), kind: 'date' },
        // DERIVED from the hire date AS AT the effective date, never stored — see yearsOfServiceSql.
        { name: 'minYearsOfService', label: t.crit('minYears'), kind: 'number' },
        { name: 'maxYearsOfService', label: t.crit('maxYears'), kind: 'number' },
        // ONE axis for both "Confirmation Status" AND "Probation Status": they are the same predicate, and
        // two controls for one rule is how they start disagreeing.
        { name: 'confirmationStatuses', label: t.crit('confirmationStatus'), kind: 'multi', options: CONFIRMATION_STATUSES.map((v) => ({ value: v, label: v === 'confirmed' ? t.crit('confirmed') : t.crit('onProbation') })) },
      ],
    },
  ];
}
