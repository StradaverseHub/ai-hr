/**
 * ea12f4c1 — THE CONDITIONS ALREADY SAVED ON A LEAVE TYPE, FOR READING ONLY.
 *
 * "Who is eligible" is no longer a setting. What was saved there (gender, marital status, minimum service, probation and the
 * organisation choices) still decides who sees and may take the leave type, exactly as before, so HR has to be able to read
 * it: at the top of the Entitlement Table step, with or without a table, and on Basic Information for a No Balance leave type,
 * which has no Entitlement Table step. A leave type without conditions shows nothing.
 *
 * THE WORDS ARE THE SELECTION FILTERS' OWN (`inheritedConditions` over `buildOrgCriteriaSections`), so a condition is named the
 * same way here and where a table selects its employees. A saved choice that was switched off since is still named, and marked.
 *
 * Server components: they only await their words.
 */
import { getTranslations } from 'next-intl/server';
import { buildOrgCriteriaSections } from '@/core/org-criteria-form';
import {
  conditionLabels,
  inheritedConditions,
  type InheritedCondition,
  type LeaveTypeEligibility,
  type ProfileOptionCatalogue,
} from '../../leave/entitlements/templates/leave-type-conditions';

/** The saved conditions in words, in reading order; empty when the leave type has none. */
export async function savedConditions(
  type: { eligibility: unknown; probationEligibility: string | null | undefined },
  profileOptions: ProfileOptionCatalogue,
): Promise<InheritedCondition[]> {
  const eligibility: LeaveTypeEligibility = {
    ...((type.eligibility ?? {}) as LeaveTypeEligibility),
    ...(type.probationEligibility ? { probation: type.probationEligibility as LeaveTypeEligibility['probation'] } : {}),
  };
  if (Object.keys(eligibility).length === 0) return [];
  const [t, tLeave, crit, org, employmentType] = await Promise.all([
    getTranslations('admin.entitlementTemplates'),
    getTranslations('admin.leave'),
    getTranslations('admin.leave.adjustmentsCriteria'),
    getTranslations('admin.profileOptions.category'),
    getTranslations('people.wizard.employmentType'),
  ]);
  // Every choice, so one that was switched off after it was saved keeps its name. Nothing is offered here.
  const named = Object.fromEntries(
    Object.entries(profileOptions).map(([category, rows]) => [
      category,
      (rows ?? []).map((row) => (row.isActive ? row : { ...row, isActive: true, label: tLeave('eligibilityInactiveChoice', { label: row.label }) })),
    ]),
  ) as ProfileOptionCatalogue;
  const sections = buildOrgCriteriaSections(
    { companies: [], departments: [], grades: [], positions: [], costCenters: [], businessUnits: [], profileOptions: named },
    { crit, org, employmentType },
  );
  return inheritedConditions(eligibility, sections, conditionLabels(t, tLeave));
}

/** "Gender: Female · Marital status: Married". */
const conditionsText = (conditions: readonly InheritedCondition[]) =>
  conditions.map((c) => `${c.label}: ${c.values.join(', ')}`).join(' · ');

/** The box above the entitlement tables. `resting`: the type follows Replacement Credit, so the conditions wait. */
export async function SavedConditionsBox({ conditions, resting = false }: { conditions: readonly InheritedCondition[]; resting?: boolean }) {
  if (conditions.length === 0) return null;
  const [t, tFollow] = await Promise.all([getTranslations('admin.entitlementTemplates'), getTranslations('admin.followReplacementCredit')]);
  return (
    <section data-testid="saved-conditions" className="rounded-md border border-blue-200 bg-blue-50 dark:border-blue-500/30 dark:bg-blue-500/10 px-4 py-3 text-sm text-foreground">
      <h3 className="font-semibold">{t('inheritedTitle')}</h3>
      <p className="mt-1">{conditionsText(conditions)}</p>
      <p className="mt-1 text-xs text-muted-foreground">{resting ? tFollow('conditionsNotUsed') : t('inheritedReadOnly')}</p>
    </section>
  );
}

/** One line, for a No Balance leave type's Basic Information. */
export async function SavedConditionsLine({ conditions }: { conditions: readonly InheritedCondition[] }) {
  if (conditions.length === 0) return null;
  const t = await getTranslations('admin.entitlementTemplates');
  return (
    <p data-testid="saved-conditions-line" className="rounded-md border border-blue-200 bg-blue-50 dark:border-blue-500/30 dark:bg-blue-500/10 px-3 py-2 text-xs text-foreground">
      <strong className="font-semibold">{t('inheritedTitle')}:</strong> {conditionsText(conditions)}
    </p>
  );
}
