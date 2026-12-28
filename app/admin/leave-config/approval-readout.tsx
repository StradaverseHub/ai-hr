import { getTranslations } from 'next-intl/server';

import { withTenant, type SessionContext } from '@/db/client';
import { listDepartments, listJobGrades, listLeaveTypes } from '@/core/read';
import { listBusinessUnits, listPositions } from '@/core/admin';
import { listGradeGroups } from '@/core/benefit-scheme';
import type { ApprovalLevel, LeaveLevelKind } from '@/core/leave-approval-policy';
import { listLegacyApprovalRules } from '@/core/leave-approval-consolidation';
import {
  listOrgScopedApprovalRules,
  type ApprovalTemplate,
  type OrgScopedApprovalRule,
} from '@/core/leave-approval-template';
import { Card, SectionHeader } from '@/components/ui';
import { levelWords } from './approval-chains/labels';
import { levelInWords, type LevelWords } from './approval-chains/level-words';

/**
 * a6fe37fc ROUND 4 — THE READ-ONLY LIST OF APPROVAL RULES NO OTHER LIST SHOWS, on Settings > Approval Workflow.
 *
 * ba72bef2 — a second read-out stood here, for each leave type's tab 5: the steps of every company. The leave type's
 * Approval section now has one field that chooses its workflow, so that read-out and its reads are gone.
 *
 * ═══ WHY THIS FILE EXISTS AT ALL: A COLUMN THAT ROUTES LIVE REQUESTS AND HAS NO SCREEN ═══
 *
 * `706d34e8` (r155) removed the per-rule Workflow Matrix from the Approval screen. That removal was
 * right — the matrix was a SECOND EDITOR over the same `leave_approval_policy` rows the Assignment
 * Template section already maintains, which is the duplication the reporter raised the whole item for.
 * But it was the ONLY surface that could show a rule's business unit / department / position scope, and
 * the only one offering a per-rule custom chain. `convertLegacyApprovalRules` PRESERVES those columns,
 * `resolveApprovalChain` still READS them, they still DECIDE WHO APPROVES — and since that commit no
 * screen in the product displays them (IA §4.1).
 *
 * ⚠️ SO READ THIS BEFORE DELETING ANYTHING BELOW: **a read-only read-out of a column that routes live
 * requests is not the editor `706d34e8` removed.** There is no form, no action, no popup and no way to
 * change a rule anywhere in this file — every control that WRITES a chain stays on Approval chains, and
 * the list is shown there. Making these rows editable again WOULD re-create the duplication; showing
 * them is what makes "why did this request go to that approver?" answerable at all.
 * `test/leave-approval-page-restructure.test.ts` carries that reasoning as an executable case.
 *
 * ═══ ⚠️ IT COMPUTES NO ROUTING OF ITS OWN ═══
 *
 * `decideApproval` is THE ranking (core/leave-approval-policy.ts); this lists rows and ranks none. It enumerates through TWO pack services and builds no
 * query of its own: `listLegacyApprovalRules` (core/leave-approval-consolidation.ts) for the rows that
 * carry no template — the ONE enumeration `scripts/convert-approval-rules.ts` counts, never re-derived
 * here with a second `template_id is null` query that could drift from it — and
 * `listOrgScopedApprovalRules` (core/leave-approval-template.ts) for the rows that narrow by business
 * unit, department or position, which that first enumeration cannot see once they carry a template. The
 * second read is not a duplicate of the first: it answers a different question about a different
 * population, and `loadApprovalRuleScopes` below says why the round needed both.
 *
 * A SERVER COMPONENT, deliberately, like every other node in this module: `getTranslations` and plain
 * markup, nothing crossing a boundary (r123 took a production tab down by handing a closure across one;
 * test/server-client-boundary.test.ts pins the class).
 */

/**
 * The approver kinds (seven until r293 phase 2 added Manager's Manager) and the `leaveApproval` key each
 * one's label lives under. The SAME vocabulary
 * `app/admin/leave-approval/step-list-editor.tsx` renders — but that file is `'use client'`, so a server
 * component may not call its `kindLabel` helper (test/rsc-boundary-guard.test.ts pins exactly that
 * class of import). Declared here as data rather than borrowed as code; the strings are the template
 * screens' own.
 */
const LEVEL_LABEL_KEY: Record<LeaveLevelKind, string> = {
  // fda51b37 — named as the template's own level cards name them.
  direct_manager: 'directSuperior',
  // r293 phase 2. This map is a FULL Record on purpose: adding a kind to LEVEL_KINDS without labelling it
  // here is a tsc failure, not a rule listed with a raw `manager_manager` in it.
  manager_manager: 'managerManager',
  third_level_manager: 'thirdLevelManager',
  fourth_level_manager: 'fourthLevelManager',
  fifth_level_manager: 'fifthLevelManager',
  department_head: 'departmentHead',
  business_unit_head: 'businessUnitHead',
  hr_admin: 'hr',
  hr_manager: 'hrManager',
  payroll: 'payroll',
  custom_role: 'customRole',
  // r293 phase 3 — the read-out labels the KIND. Which person a fixed level names is a template-editor
  // concern; this list exists to show an administrator that a rule has a chain of its own at all.
  specific_employee: 'selectedEmployees',
};

/** The ordered chain, drawn the way it resolves: level 1 first. Presentational only. `chain` is the same levels in full
 *  (fda51b37): with it, a level of several approvers names them all, its mode and whether they run in order. */
function ChainSteps({ levels, chain, labels, words }: {
  levels: LeaveLevelKind[]; chain: readonly ApprovalLevel[] | null; labels: Record<LeaveLevelKind, string>; words: LevelWords;
}) {
  return (
    <ol className="flex flex-wrap items-center gap-1.5">
      {levels.map((lv, i) => (
        <li key={`${lv}-${i}`} className="flex items-center gap-1.5">
          {i > 0 ? (
            <span aria-hidden className="text-xs text-muted-foreground">
              →
            </span>
          ) : null}
          <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-foreground">
            {i + 1}. {chain?.[i] ? levelInWords(chain[i], words, labels, () => null) : labels[lv]}
          </span>
        </li>
      ))}
    </ol>
  );
}

// ────────────────────────────────────────────────────────────────────────────────────────────────────
// 1. The rules whose scope or chain no other list shows — the IA §4.1 restoration
// ────────────────────────────────────────────────────────────────────────────────────────────────────

/** One listed rule, with every scoping id already resolved to the name an administrator reads. */
export type ApprovalRuleScopeRow = {
  id: string;
  companyName: string;
  ruleName: string | null;
  /** null = the rule applies to EVERY leave type (the wildcard the assign form cannot express). */
  leaveTypeName: string | null;
  businessUnit: string | null;
  department: string | null;
  position: string | null;
  jobGrade: string | null;
  gradeGroup: string | null;
  /** The enum value; its label is `leaveApproval.employmentType_<value>`. */
  employmentType: string | null;
  minDays: number | null;
  maxDays: number | null;
  /** The EFFECTIVE ordered chain: the template's steps when template-driven, else the row's own. */
  levels: LeaveLevelKind[];
  /** fda51b37 — the same levels in full when a template supplies them; null for the row's own kinds-only levels. */
  chain: ApprovalLevel[] | null;
  /** The template this rule draws its chain from, when it has one. null = the chain is the row's own. */
  templateName: string | null;
};

/**
 * Every ACTIVE rule in the given companies whose ROUTING DETAIL is shown by no other list.
 *
 * ⚠️ THE POPULATION IS TWO KINDS OF ROW, AND THE SECOND ONE IS WHY THIS FUNCTION WAS WRONG BEFORE.
 *
 *   a. **No template.** Its chain lives on the row, and the assignment list — which lists rows BY their
 *      template — cannot show a row that has none. `listLegacyApprovalRules` is that enumeration, and it
 *      is the one `scripts/convert-approval-rules.ts` counts.
 *   b. **An org scope**: business unit, department or position, WHETHER OR NOT IT CARRIES A TEMPLATE.
 *      `listTemplateAssignments` does not select those three columns and the assignment table does not
 *      render them, so a templated row's org scope is invisible there.
 *
 * The first version of this file filtered to (a) alone, and that made the restoration RENDER NOTHING ON
 * THE DATA IT WAS BUILT FOR. `convertLegacyApprovalRules` COPIES the three org columns onto every row it
 * expands and stamps a template_id on it (core/leave-approval-consolidation.ts), and r94 ran that
 * conversion on production — after which no active rule matched `template_id is null or leave_type_id is
 * null` at all. So on the customer's tenant every org-scoped rule is a case (b) row, the (a) list is
 * empty, and the columns that decide who approves stayed exactly as invisible as before the round.
 * `listOrgScopedApprovalRules` (core/leave-approval-template.ts) is the read that finds them.
 *
 * ⚠️ A CASE (b) ROW IS ALSO A LINE IN THE ASSIGNMENT LIST, AND THAT IS NOT THE DUPLICATION `706d34e8`
 * REMOVED. That duplication was a second EDITOR over the same rows. This shows a DIFFERENT FACT about the
 * row — the org scope and the chain the assignment list omits — with no way to change it. Only rows whose
 * detail is genuinely unshown are listed: a templated rule with no org scope (including a templated
 * wildcard-leave-type rule, which the assignment list groups under `firstLeaveTypeId === null`) is not
 * here, because that list already describes it in full.
 *
 * ⚠️ SCOPED TO THE CALLER'S COMPANIES BY THE CALLER'S OWN LIST, ON BOTH READS. `leave_approval_policy` is
 * readable tenant-wide (the requester resolves their own chain inside their own transaction — see the
 * table's RLS note), so neither read is scoped by RLS and the company filter is what keeps a
 * company-scoped admin seeing only their own companies (IA §6.4). It is the same filter the assignment
 * list applies.
 *
 * ⚠️ THE SIX CATALOGUE READS ONLY HAPPEN WHEN THERE IS SOMETHING TO LABEL — a tenant with no such rule
 * gets two queries, not eight, on every render (the e4238594 / 706d34e8 precedent applied before the
 * fact). `templates` is the list the page has ALREADY read for the template manager; re-reading it here
 * would be a third round-trip for rows already in memory.
 */
export async function loadApprovalRuleScopes(
  s: SessionContext,
  companies: { id: string; name: string }[],
  templates: ApprovalTemplate[],
  /** Rendered in a scope cell whose id resolves to no catalogue row at all — see `nameOf` below. */
  unknownLabel: string,
): Promise<ApprovalRuleScopeRow[]> {
  const companyName = new Map(companies.map((c) => [c.id, c.name]));
  const [legacy, orgScoped] = await Promise.all([
    withTenant(s, (tx) => listLegacyApprovalRules(tx)),
    listOrgScopedApprovalRules(s),
  ]);

  // Union BY RULE ID: a template-less rule that also narrows by department is one line, not two.
  const listed = new Map<string, OrgScopedApprovalRule>();
  for (const r of legacy) if (r.templateId === null && companyName.has(r.companyId)) listed.set(r.id, r);
  for (const r of orgScoped) if (companyName.has(r.companyId)) listed.set(r.id, r);
  const rules = [...listed.values()];
  if (rules.length === 0) return [];

  // Archived labels are INCLUDED: a rule may still point at one, it still routes, and hiding it is
  // exactly the invisibility this read-out exists to end. `unknownLabel` is therefore reached only by an
  // id with no row at all — a hard-deleted org unit — where printing the raw UUID would read as data
  // corruption on the one screen whose job is to explain why a request went where it went.
  const [leaveTypes, businessUnits, departments, positions, grades, gradeGroups] = await Promise.all([
    listLeaveTypes(s, { includeArchived: true }),
    listBusinessUnits(s, { includeArchived: true }),
    listDepartments(s, { includeArchived: true }),
    listPositions(s, { includeArchived: true }),
    listJobGrades(s, { includeArchived: true }),
    listGradeGroups(s),
  ]);
  const nameOf = <T extends { id: string }>(rows: T[], pick: (r: T) => string) => {
    const byId = new Map(rows.map((r) => [r.id, pick(r)]));
    return (id: string | null) => (id === null ? null : (byId.get(id) ?? unknownLabel));
  };
  const leaveTypeName = nameOf(leaveTypes, (x) => x.name);
  const businessUnitName = nameOf(businessUnits, (x) => x.name);
  const departmentName = nameOf(departments, (x) => x.name);
  const positionName = nameOf(positions, (x) => x.title);
  const gradeName = nameOf(grades, (x) => `${x.code} — ${x.name}`);
  const gradeGroupName = nameOf(gradeGroups, (x) => x.name);

  // THE EFFECTIVE CHAIN, stated exactly as `decideApproval` states it (core/leave-approval-policy.ts's
  // `effectiveLevels`): a template-driven row's chain is its template's — and only while that template is
  // ACTIVE, because `loadApprovalRuleSet` reads active templates only, so a row pointing at a deactivated
  // one resolves to nothing and falls through to the org-wide default. Rendering the deactivated
  // template's steps here would tell an administrator a chain applies that does not.
  // r293 phase 3 — projected to KINDS. This read-out exists to show that a rule has a chain of its own
  // and what shape it is; which PERSON a fixed level names is the template editor's business, and a rule
  // row's own `levels` never carries one (only a template can).
  const activeTemplateLevels = new Map(
    templates.filter((x) => x.active).map((x) => [x.id, x.levels]),
  );
  const templateNameById = new Map(templates.map((x) => [x.id, x.name]));

  return rules
    .map((r) => ({
      id: r.id,
      companyName: companyName.get(r.companyId) ?? r.companyId,
      ruleName: r.ruleName,
      leaveTypeName: leaveTypeName(r.leaveTypeId),
      businessUnit: businessUnitName(r.businessUnitId),
      department: departmentName(r.departmentId),
      position: positionName(r.positionId),
      jobGrade: gradeName(r.gradeId),
      gradeGroup: gradeGroupName(r.gradeGroupId),
      employmentType: r.employmentType,
      minDays: r.minDays,
      maxDays: r.maxDays,
      levels: r.templateId === null ? r.levels : (activeTemplateLevels.get(r.templateId) ?? []).map((l) => l.kind),
      chain: r.templateId === null ? null : (activeTemplateLevels.get(r.templateId) ?? []),
      templateName: r.templateId === null ? null : (templateNameById.get(r.templateId) ?? null),
    }))
    // Two reads merged into one table need ONE order, and it must not depend on which read produced a
    // row: company, then leave type, then rule name, then id as the final tie-break.
    .sort(
      (a, b) =>
        a.companyName.localeCompare(b.companyName) ||
        (a.leaveTypeName ?? '').localeCompare(b.leaveTypeName ?? '') ||
        (a.ruleName ?? '').localeCompare(b.ruleName ?? '') ||
        a.id.localeCompare(b.id),
    );
}

/**
 * The read-only list. NO form, NO action, NO edit affordance — see this file's header for why that is
 * the whole point rather than an omission.
 */
export async function ApprovalRuleScopes({ rows, assignmentsShown }: {
  rows: ApprovalRuleScopeRow[];
  /** d8f83691 — whether the page shows Assignment Template above this list, so the note names a place that exists. */
  assignmentsShown: boolean;
}) {
  const t = await getTranslations('leaveApproval');
  const tr = await getTranslations('admin.leaveConfigApprovalChains');
  const labels = Object.fromEntries(
    (Object.keys(LEVEL_LABEL_KEY) as LeaveLevelKind[]).map((k) => [k, t(LEVEL_LABEL_KEY[k])]),
  ) as Record<LeaveLevelKind, string>;
  const words = await levelWords();

  /** Every non-wildcard dimension of one rule, as `label: value` chips. Empty = matches everyone. */
  const scopeOf = (r: ApprovalRuleScopeRow): string[] => {
    const out: string[] = [];
    if (r.businessUnit) out.push(`${t('businessUnit')}: ${r.businessUnit}`);
    if (r.department) out.push(`${t('department')}: ${r.department}`);
    if (r.position) out.push(`${t('position')}: ${r.position}`);
    if (r.jobGrade) out.push(`${t('jobGrade')}: ${r.jobGrade}`);
    if (r.gradeGroup) out.push(`${t('gradeGroup')}: ${r.gradeGroup}`);
    if (r.employmentType) out.push(`${t('employmentType')}: ${t(`employmentType_${r.employmentType}`)}`);
    if (r.minDays !== null) out.push(`${t('minDays')}: ${r.minDays}`);
    if (r.maxDays !== null) out.push(`${t('maxDays')}: ${r.maxDays}`);
    return out;
  };

  return (
    /* `data-readout` is a RENDER PROBE, and it is here on purpose. "A 200 is not a render check": a
       MISSING_MESSAGE or an RSC boundary fault returns 200 with the page's own DOM missing, and grepping
       the HTML for a translated label is a FALSE POSITIVE because Next.js embeds the whole i18n catalogue
       in the payload (HANDOFF → Rendering and verification). A data attribute that exists in exactly one
       component is the cheapest thing that can only come from this component actually rendering. */
    <Card data-readout="approval-rule-scopes">
      <SectionHeader title={tr('scopesTitle')} count={rows.length} />
      <div className="space-y-3 px-4 py-3">
        <p className="text-xs text-muted-foreground">{tr('scopesHint')}</p>
        <p className="text-xs text-muted-foreground">{assignmentsShown ? tr('scopesReadOnly') : tr('scopesReadOnlyConvert')}</p>
        {rows.length === 0 ? (
          /* ⚠️ IT CLAIMS ONLY WHAT THE TWO READS CAN SUPPORT — that no rule narrows by business unit,
             department or position and none carries its own steps. The string this replaced said
             "everything that routes a request is shown above", which on a converted tenant was the ONLY
             sentence the restoration ever rendered and told an administrator nothing was hidden at the
             exact moment the most-hidden thing was hidden. An absent box asserts nothing; a sentence
             asserting completeness that is false is worse than the gap it fills. */
          <p className="rounded-lg border border-dashed border-border px-3 py-6 text-center text-sm text-muted-foreground">
            {tr('scopesEmpty')}
          </p>
        ) : (
          /* Wide content scrolls inside its own box — the page body never scrolls sideways. */
          <div className="overflow-x-auto">
            <table className="w-full min-w-[46rem] text-left text-sm">
              <thead>
                <tr className="border-b border-border text-xs uppercase tracking-wide text-muted-foreground">
                  <th className="px-2 py-2 font-medium">{t('company')}</th>
                  <th className="px-2 py-2 font-medium">{t('ruleName')}</th>
                  <th className="px-2 py-2 font-medium">{t('leaveType')}</th>
                  <th className="px-2 py-2 font-medium">{tr('colScope')}</th>
                  <th className="px-2 py-2 font-medium">{t('chain')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {rows.map((r) => {
                  const scope = scopeOf(r);
                  return (
                    <tr key={r.id} className="align-top">
                      <td className="px-2 py-2">{r.companyName}</td>
                      <td className="px-2 py-2 text-muted-foreground">{r.ruleName ?? '—'}</td>
                      {/* A null leave type is the company-wide wildcard, not a missing value — naming it
                          "Any" is what the old matrix did and what `ruleMatches` actually means. */}
                      <td className="px-2 py-2">{r.leaveTypeName ?? t('anyScope')}</td>
                      <td className="px-2 py-2">
                        {scope.length === 0 ? (
                          <span className="text-muted-foreground">{tr('scopeAllEmployees')}</span>
                        ) : (
                          <ul className="flex flex-wrap gap-1">
                            {scope.map((chip) => (
                              <li
                                key={chip}
                                className="rounded-full bg-muted px-2 py-0.5 text-xs text-foreground"
                              >
                                {chip}
                              </li>
                            ))}
                          </ul>
                        )}
                      </td>
                      <td className="space-y-1 px-2 py-2">
                        {r.levels.length === 0 ? (
                          /* `decideApproval` falls through to the org-wide default (then the built-in
                             chain) when the winning rule's effective chain resolves empty — said out
                             loud, because a blank cell reads as "nobody approves this". */
                          <span className="text-xs text-muted-foreground">{tr('chainEmptyFallback')}</span>
                        ) : (
                          <ChainSteps levels={r.levels} chain={r.chain} labels={labels} words={words} />
                        )}
                        {/* WHERE THE CHAIN COMES FROM — the one fact that separates the two kinds of row
                            in this table. */}
                        <span className="block text-xs text-muted-foreground">
                          {r.templateName === null ? tr('sourceRule') : tr('sourceTemplate', { name: r.templateName })}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </Card>
  );
}
