/**
 * cc6006e7 · "WHO MAY ASK FOR A REPLACEMENT CREDIT": what the panel offers, and what a stored choice looks like on screen.
 *
 * Pure and import-free, so the configuration page's browser code and the service (core/replacement-credit-settings.ts)
 * share one list: a filter the panel offers is a filter the service accepts, and nothing else is.
 */

/**
 * The panel's filters, in the order they are drawn (plan point 5). Every key is a core/org-criteria.ts axis.
 *
 * NOT HERE, on purpose: Company, because a choice belongs to one company and the panel lists only that company; and
 * gender, nationality, religion and race, which the approved plan leaves out. A criteria object that names any other axis
 * is refused rather than trimmed: dropping a restriction would let more people ask than HR chose.
 */
export const REQUEST_SELECTION_AXES = [
  'businessUnitIds',
  'departmentIds',
  'orgDivision',
  'orgSection',
  'gradeIds',
  'positionIds',
  'employmentTypes',
  'employmentCategory',
  'employmentStatuses',
  'orgRegion',
  'workLocationIds',
] as const;
export type RequestSelectionAxis = (typeof REQUEST_SELECTION_AXES)[number];
export type RequestSelectionCriteria = Partial<Record<RequestSelectionAxis, string[]>>;

/** Axes whose values are record ids. The rest hold label codes or fixed vocabularies. */
export const REQUEST_SELECTION_ID_AXES: readonly RequestSelectionAxis[] = [
  'businessUnitIds',
  'departmentIds',
  'gradeIds',
  'positionIds',
  'workLocationIds',
];

/** The older stored shape (`toil_policy.request_eligibility`), structurally: this file imports nothing. */
export type LegacyRequestChoice = {
  companyIds?: string[] | null;
  employmentTypes?: string[] | null;
  departmentIds?: string[] | null;
  divisions?: string[] | null;
  positionIds?: string[] | null;
  gradeIds?: string[] | null;
  employmentCategories?: string[] | null;
  employmentIds?: string[] | null;
};

const LEGACY_AXIS: readonly [keyof LegacyRequestChoice, RequestSelectionAxis][] = [
  ['departmentIds', 'departmentIds'],
  ['divisions', 'orgDivision'],
  ['gradeIds', 'gradeIds'],
  ['positionIds', 'positionIds'],
  ['employmentTypes', 'employmentTypes'],
  ['employmentCategories', 'employmentCategory'],
];

const valuesOf = (v: string[] | null | undefined): string[] => (v ?? []).filter((x) => x != null && String(x).trim() !== '');

/**
 * THE OLDER CHOICE, AS THE PANEL OPENS ON IT. Nothing is converted or saved by this: the stored value keeps deciding until
 * HR saves. `filtersAndNamed` is a value that says "these filters, and also these people", which the two radio options
 * cannot both hold, so the panel opens on the filters with a note. `otherCompanyOnly` is a value whose company list leaves
 * out the very company it belongs to: its filters match nobody, and saving a new choice is what changes that.
 */
export function legacyRequestChoiceView(value: LegacyRequestChoice | null | undefined, companyId: string) {
  const criteria: RequestSelectionCriteria = {};
  for (const [from, to] of LEGACY_AXIS) {
    const list = valuesOf(value?.[from]);
    if (list.length) criteria[to] = list;
  }
  const companies = valuesOf(value?.companyIds);
  const named = valuesOf(value?.employmentIds);
  const hasFilters = Object.keys(criteria).length > 0 || companies.length > 0;
  return {
    mode: named.length > 0 && !hasFilters ? ('named' as const) : ('criteria' as const),
    criteria,
    namedCount: named.length,
    filtersAndNamed: named.length > 0 && hasFilters,
    otherCompanyOnly: companies.length > 0 && !companies.includes(companyId),
  };
}
