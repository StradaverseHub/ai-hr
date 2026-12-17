/**
 * b3170ce6 — the choices the eight organisation pickers on Leave Entitlements › "Who is eligible" offer.
 *
 * A leave rule is tenant-wide, so it offers EVERY active catalogue choice for the field, including one limited to
 * particular companies (the employee profile offers that choice to those companies' employees). A limited choice
 * carries the names of its companies as `description`, drawn as a second line, so two choices with the same name
 * can be told apart; a company the administrator cannot see is simply not named. Inactive choices are never
 * offered: they are returned separately, value → name, only so a value a rule already holds can still be shown
 * by name. Display only — values are passed through untouched, and nothing here decides who is eligible.
 */
import { ORG_ASSIGNMENT_CRITERIA } from '@/core/leave-org-criteria';
import { organisationChoiceLabels } from '@/lib/organisation-choice-label';

export type OrgEligibilityCatalogueRow = {
  value: string;
  label: string;
  isActive: boolean;
  scopeCompanyIds?: readonly string[] | null;
};
export type OrgEligibilityOption = { value: string; label: string; description?: string };

export function buildOrgEligibilityOptions(
  catalogue: Readonly<Record<string, readonly OrgEligibilityCatalogueRow[] | undefined>>,
  companies: readonly { id: string; name: string }[],
): { options: Record<string, OrgEligibilityOption[]>; inactiveLabels: Record<string, Record<string, string>> } {
  const companyNameById = new Map(companies.map((c) => [c.id, c.name]));
  const scopeNames = (ids: readonly string[] | null | undefined) =>
    ids == null
      ? undefined
      : ids
          .map((id) => companyNameById.get(id))
          .filter((n): n is string => !!n)
          .join(', ') || undefined;
  const options: Record<string, OrgEligibilityOption[]> = {};
  const inactiveLabels: Record<string, Record<string, string>> = {};
  for (const c of ORG_ASSIGNMENT_CRITERIA) {
    const rows = catalogue[c.category] ?? [];
    options[c.category] = organisationChoiceLabels(rows.filter((o) => o.isActive)).map((o) => {
      const description = scopeNames(o.scopeCompanyIds);
      return description ? { value: o.value, label: o.displayLabel, description } : { value: o.value, label: o.displayLabel };
    });
    inactiveLabels[c.category] = Object.fromEntries(
      organisationChoiceLabels(rows.filter((o) => !o.isActive)).map((o) => [o.value, o.displayLabel]),
    );
  }
  return { options, inactiveLabels };
}
