/**
 * Restructure Leave Condition Secondary Workflow (feedback 08bc6841), plus the two layout follow-ups the
 * reporter filed against the result: 165baee5 (Criteria configurable in place, no "Edit rules" hop) and
 * f6d3be0b (Leave Application Rules fills the panel instead of stranding whitespace). Both are arrangement
 * only — every form below keeps its fields, tri-state marker, validation and save behaviour.
 *
 * The Condition step (storage key 'ess'; step 4 of the c979aa8b workspace flow, step 2 since b8fcae73
 * dropped Eligibility and reordered the walk) becomes a guided
 * THREE-SUB-STEP walk — 1 Criteria · 2 Leave Application Rules · 3 Expiry — switched by the SAME reusable
 * SubStepBar the General restructure introduced (components/leave-sub-step-bar.tsx, the e1a51aea reuse
 * contract: secondary flows must REUSE it, never reinvent a nested bar). The active sub-step persists per
 * type alongside activeStep/generalSubStep in the leaveTypeCards:<id> localStorage shape
 * (backward-compatible: older payloads still hydrate, essSubStep defaults to Criteria).
 *
 * Content contract (arrangement only — every form keeps its exact fields, tri-state marker, validation and
 * save behaviour):
 *  - Criteria: the eligibility rules moved here from the main Eligibility step — gender / marital
 *    ChipMultiSelects, min-service (value + unit), probation — same eligibility=1 marker, same
 *    updateTypeAction, values untouched; 165baee5 later made them render live instead of behind an
 *    "Edit rules" toggle. That left the Eligibility step holding only entitlement policies,
 *    which is why b8fcae73 later removed the step outright and moved the policies timeline into the
 *    Entitlement step's Company Entitlements sub-step (see leave-entitlement-substeps.test.ts).
 *  - Leave Application Rules: the SEVEN existing rule groups re-laid as a responsive card flow
 *    (f6d3be0b: balanced columns-1 md:columns-2 xl:columns-3) in the existing source order — durations, document,
 *    negativeBalance, backdating (EMERGENCY-hidden), minAdvance (EMERGENCY-hidden), duplicatePolicy,
 *    dayTypeInclusion — each group one card with its own edit marker so saves stay per-group. PLUS the
 *    company-wide Half-Day Deduction card relocated from the Application Rules tab. 10e96227 then replaced its
 *    per-company rows with ONE choice of companies + ONE Save through setLeaveHalfDayFullDeductionCompaniesAction;
 *    the stored shape is still one boolean per company, and the retired per-row action is asserted absent. The card
 *    moved to Company rules (a6fe37fc), to Special Setting (r281) and, since a708233b, is a line with a Change button
 *    (half-day-companies.tsx), in Leave Duration Calculation since 54667f1a.
 *
 * 54667f1a REMOVED three of those groups from the screen: durations (the minimum decides them), duplicatePolicy and the
 * override rules; one of the override rules is a tick box in Minimum Advance Notice. That the server refuses their markers
 * and that stored values stay is in test/leave-policy-removed-cards-54667f1a.test.ts.
 *
 * c459bff9 REMOVED the third sub-step (Expiry) outright — for EVERY leave type, including the
 * explanatory-text variants Annual and Emergency saw. The sub-step bar is built unconditionally from
 * ESS_SUB_STEP_KEYS, so shortening that list is what makes the step disappear everywhere; only the
 * number+unit FORM was ever behind the !isAnnual && code !== 'EMERGENCY' gate. Condition is now TWO steps.
 * A tripwire below asserts the panel source carries no expiry form fields, so the step cannot creep back
 * in by accident. NOTE the Criteria test 'adds no new translation keys…' still pins expiryUnitMonths /
 * expiryUnitDays: those two keys SURVIVE because the Criteria sub-step's Min Service unit select
 * deliberately reuses them.
 *
 * Static source guard (the repo convention for this DOM-runner-less component; see
 * leave-type-config-categories.test.ts / leave-type-general-substeps.test.ts). Browser verification covers
 * the interactive switching, each rule group's edit/save in the grid, the half-day round-trip and mobile
 * stacking — that assignment is not optional.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ORG_ASSIGNMENT_CRITERIA } from '../core/leave-org-criteria';

const here = dirname(fileURLToPath(import.meta.url));
/**
 * a6fe37fc ROUND 5 (cutover) — RE-POINTED, NOT DELETED. `components/leave-type-panel.tsx` (3,367 lines)
 * was DELETED with the page that mounted it: the four steps and six sub-steps it carried are the FIVE
 * TABS of `/admin/leave-config/types` (IA §2), which is what this whole item was raised about. The panel
 * became three files, so what this guard scans is their concatenation — the property it pins is about the
 * leave TYPE screen, not about one filename, and pinning it to a file that no longer exists would have
 * taken the guard out rather than moved it.
 */
const LEAVE_TYPE_SCREEN = [
  'app/admin/leave-config/types/page.tsx',
  'app/admin/leave-config/types/leave-type-tabs.tsx',
  'app/admin/leave-config/types/leave-type-sub-forms.tsx',
  'app/admin/leave-config/types/application-limits.tsx',
  'app/admin/leave-config/types/application-fields.tsx',
];
const panelSrc = LEAVE_TYPE_SCREEN.map((f) => readFileSync(resolve(here, '..', f), 'utf8')).join('\n');
const pageSrc = readFileSync(resolve(here, '../app/admin/leave-config/types/page.tsx'), 'utf8');
// 1e4eb8af retired the Application Rules tab entirely; the route is a redirect stub now, so the
// "half-day card is gone from there" guard below holds a fortiori — kept as the tripwire against the card
// ever being re-added to that route.
const appRulesSrc = readFileSync(resolve(here, '../app/admin/leave/application-rules/page.tsx'), 'utf8');
const actionsSrc = readFileSync(resolve(here, '../app/admin/actions.ts'), 'utf8');
// a708233b — the half-day companies, a client component inside the tabs (a server component may not pass closures across
// the boundary, b55fdf33). The post it builds is asserted against this file.
const halfDaySrc = readFileSync(resolve(here, '../app/admin/leave-config/types/half-day-companies.tsx'), 'utf8');

const LOCALES = ['en', 'ms', 'zh', 'ta', 'th', 'vi'] as const;

/**
 * ⚠️ a6fe37fc ROUND 5 — WHERE THE CONDITION STEP'S TWO SUB-STEPS WENT, and why this file did not shrink.
 *
 * The migration order's Round 2 table names this guard by name and says where each half of its case goes:
 * **Criteria became Tab 2** (`eligibility` — who may take this leave type at all; ea12f4c1 removed it), and the application
 * rule cards SPLIT — the balance card to Tab 3 (it is not an application rule, it is what an application
 * is measured against), the company half-day slot to Company rules (it is a COMPANY decision that was
 * being drawn once per leave type; a708233b — the tab carries it again, below), and the rest to **Tab 4**
 * (`application` — how it is applied for).
 *
 * So `essSegment()` becomes the two tabs that inherited the step, and `subStepSlice` becomes a tab
 * lookup. Every assertion below is unchanged in substance: the same fields, the same tri-state markers,
 * the same EMERGENCY gates, the same layout promises, the same expiry TRIPWIRE.
 */
const TABS = ['identity', 'entitlement', 'application', 'approvers'] as const;
const tabsSrc = readFileSync(resolve(here, '../app/admin/leave-config/types/leave-type-tabs.tsx'), 'utf8');
/** Slice ONE tab's rendered block: from its own gate to the next tab's (3ac01b97: a tab is drawn while active or
 * once left, hidden unless active — `drawn(key)` is the gate now). */
function tabSegment(key: (typeof TABS)[number]): string {
  const start = tabsSrc.indexOf(`{drawn('${key}') && (`);
  expect(start, `tab '${key}' has no gated block`).toBeGreaterThan(-1);
  // 69d66f90 — the section that follows in the source, whichever it is (the Leave Type sections come first now).
  const next = Math.min(
    ...['identity', 'approvers', 'entitlement', 'application', 'payroll']
      .map((k) => tabsSrc.indexOf(`{drawn('${k}') && (`))
      .filter((i) => i > start),
    tabsSrc.length,
  );
  return tabsSrc.slice(start, next);
}

/** The tab that inherited the Condition step (ea12f4c1 removed the other one) — the successor of the old `essSegment()`. */
function essSegment(): string {
  return tabSegment('application');
}

/** The tab that inherited the Entitlement step. */
function entitlementSegment(): string {
  return tabSegment('entitlement');
}

/** Leave Application Rules → tab 4. The successor of the old sub-step slice. */
function subStepSlice(seg: string, _key: 'rules'): string {
  return seg;
}

describe('08bc6841 · the Condition step has no bar of its own', () => {
  it('Leave Application Rules is a TAB now, gating its own block — no nested bar was reinvented', () => {
    // 08bc6841's reuse contract was "secondary flows REUSE the SubStepBar, never reinvent a nested bar".
    // a6fe37fc removed the nesting entirely: Criteria and Leave Application Rules are two of five tabs on
    // ONE bar, which is the strongest possible form of "no second bar". The component itself survives and
    // is still mounted by Generate entitlement and Adjustments — see leave-type-general-substeps.test.ts.
    expect(tabsSrc).toContain(
      "export const TAB_KEYS = ['identity', 'entitlement', 'application', 'approvers'] as const",
    );
    expect(tabsSrc.includes("{drawn('application') && ("), 'the application tab is gated').toBe(true);
    // 69d66f90 Stage 1 — no step buttons on any tab: Leave Application Rules is one page, and nothing on it is hidden.
    expect(tabsSrc).not.toContain('hiddenStep');
    expect(tabsSrc).not.toContain('<SubStepBar');
    expect(tabsSrc).not.toContain('ESS_SUB_STEP_KEYS');
  });

  it("the retired 'ess' step key is no longer read: no step is remembered in the browser (69d66f90)", () => {
    expect(tabsSrc).not.toContain('RETIRED_ESS_SUB_STEP_TO_TAB');
    expect(tabsSrc).not.toContain('essSubStep');
  });
});

/**
 * ea12f4c1 (owner-approved plan) — CRITERIA IS GONE FROM THE SCREEN. "Who is eligible" (gender, marital status, minimum
 * service, probation and the organisation choices) left Basic Information for every leave type and nothing replaces it:
 * who receives a leave type is set on its Entitlement Table. What was saved stays in force and is read, not edited.
 *
 * This supersedes 165baee5's "configurable fields shown directly", 08bc6841's Criteria sub-step and the eight organisation
 * pickers. How the saved conditions are drawn is rendered in test/leave-entitlement-type-ea12f4c1.dom.test.tsx; that they are
 * kept byte for byte and refuse the same people is in test/leave-entitlement-type-ea12f4c1-db.test.ts.
 */
describe('ea12f4c1 · Criteria — no form on the leave type screen sets who is eligible', () => {
  it('the section, its marker, its fields and its words are gone from the whole screen', () => {
    for (const gone of [
      'name="eligibility"', 'name="gender"', 'name="maritalStatus"', 'name="minServiceMonths"', 'name="minServiceUnit"', 'name="probation"',
      'name={c.key}', 'ORG_ASSIGNMENT_CRITERIA', 'orgAssignmentOptions', 'orgInactiveLabels', 'withStored(',
      "drawn('eligibility')", "t('eligibilityGenderLabel')", "t('eligibilityMaritalLabel')", "t('eligibilityMinServiceLabel')", "t('eligibilityProbationLabel')",
    ])
      expect(panelSrc.includes(gone), `${gone} removed`).toBe(false);
  });

  it('the Entitlement Table step reads the saved conditions, and Basic Information reads them for a No Balance leave type', () => {
    const tablesPage = readFileSync(resolve(here, '../app/admin/leave-config/entitlement-tables/page.tsx'), 'utf8');
    expect(tablesPage).toContain('<SavedConditionsBox');
    expect(pageSrc).toContain('await SavedConditionsLine({ conditions })');
    // Read only: the component that names them draws no field and no button.
    const readOnly = readFileSync(resolve(here, '../app/admin/leave-config/types/eligibility-conditions.tsx'), 'utf8');
    for (const control of ['<input', '<select', '<button', '<form', '<textarea']) expect(readOnly, control).not.toContain(control);
  });

  it('the words only the removed section used are retired in every language', () => {
    for (const locale of LOCALES) {
      const leave = JSON.parse(readFileSync(resolve(here, `../messages/${locale}.json`), 'utf8')).admin.leave;
      for (const key of [
        'eligibilityGenderLabel', 'eligibilityMaritalLabel', 'eligibilityMinServiceLabel', 'eligibilityMinServiceUnitLabel', 'eligibilityProbationLabel',
        'eligibilityProbationNone', 'eligibilityProbationConfirmedOnly', 'eligibilityProbationProbationOnly', 'eligibilityMultiHint', 'eligibilityHelp', 'eligibilitySummaryOr',
      ])
        expect(leave[key], `${locale}.admin.leave.${key} retired`).toBeUndefined();
    }
  });

  it('the descriptor still carries exactly the eight organisation fields: the checks and the read-only words use it', () => {
    expect(ORG_ASSIGNMENT_CRITERIA.map((c) => c.key)).toEqual([
      'orgDivision', 'orgBranch', 'orgRegion', 'orgLine', 'orgSection', 'orgTeam', 'orgBase', 'employmentCategory',
    ]);
    for (const locale of LOCALES) {
      const cat = JSON.parse(readFileSync(resolve(here, `../messages/${locale}.json`), 'utf8'))?.admin?.profileOptions?.category ?? {};
      for (const c of ORG_ASSIGNMENT_CRITERIA) expect((cat[c.labelKey] ?? '').length, `${locale} ${c.labelKey} non-empty`).toBeGreaterThan(0);
    }
  });
});

describe('08bc6841 · Leave Application Rules — every rule group, one after the other', () => {
  // In the order the screen draws them (4a310717: the order an application meets them). Their position in this list IS the
  // placement assertion: the loop below walks the markers in source order and fails if any card moves.
  const RULE_MARKERS = [
    'name="negativeBalance"',
    'name="minAdvance"',
    'name="counting"',
    'name="halfShift"',
    'name="dayTypeInclusion"',
    'name="backdating"',
  ] as const;
  /** acf8325b — the last folds draw their forms from a file of their own, the document rules under the attachment. */
  const FIELD_MARKERS = ['name="applicationFields"', 'name="document"', 'name="applyNotice"', 'name="cancelApproved"'] as const;
  /** 54667f1a — the three limits are one form in a file of its own, drawn first on the tab. */
  const LIMIT_MARKERS = ['name="minDays"', 'name="maxConsecutive"', 'name="applicationLimits"'] as const;

  /**
   * 4a310717 — THE CARD GRID IS GONE: every rule is a folded section with a line saying what is saved, in the order an
   * application meets them. 565e61c4 — on their own tab two of them stand beside each other on a wide screen. 54667f1a — the limits,
   * the notice and the duration are open, as in the approved picture, and the other rules stay folded: three since
   * acf8325b, which put Supporting Document under the attachment it belongs to. What the old
   * grid's rules protected still holds: one home per rule, one marker per rule, nothing beside anything on a phone, and no
   * box inside a box.
   */
  it('the application rules are three open cards and three folded ones, one column on a phone, in the approved order', () => {
    const rules = subStepSlice(essSegment(), 'rules');
    expect([...rules.matchAll(/testId="(step1-[a-z-]+)"/g)].map((m) => m[1])).toEqual([
      'step1-application-limits',
      // Emergency Leave has a note in the place of the notice card.
      'step1-emergency-timing',
      'step1-minimum-notice',
      'step1-duration-calculation',
      'step1-backdated-leave',
      'step1-application-fields',
      'step1-cancellation',
    ]);
    expect([...rules.matchAll(/<Step1Fold\s+testId="(step1-[a-z-]+)"/g)].map((m) => m[1])).toEqual([
      'step1-backdated-leave',
      'step1-application-fields',
      'step1-cancellation',
    ]);
    // The multi-column flow it replaces is gone, with the opt-outs its cards needed.
    expect(rules).not.toContain('columns-1');
    expect(rules).not.toContain('break-inside-avoid');
    // Two boxes stand beside each other on a wide screen only: every grid here names its breakpoint, and without one it is a
    // single column.
    const grids = [...rules.matchAll(/className="grid ([^"]+)"/g)].map((m) => m[1]);
    expect(grids.length).toBeGreaterThan(0);
    for (const g of grids) {
      expect(g, g).toMatch(/(?:sm|lg):grid-cols-2/);
      expect(g, g).not.toMatch(/(?:^| )grid-cols-(?!1(?: |$))/);
    }
  });

  it('each rule is a single surface — no padded box nested inside a padded box', () => {
    const rules = subStepSlice(essSegment(), 'rules');
    // The box carries the border and the padding…
    const box = readFileSync(resolve(here, '../app/admin/leave-config/types/policy-box.tsx'), 'utf8');
    expect(box).toContain('rounded-lg border border-border p-4');
    // …and the form inside it carries only spacing, so the fields keep the box's full width.
    const boxed = [...rules.matchAll(/<PolicyBox [^\n]*>\s*<TabCardForm kind="type" action=\{updateTypeAction\} className="([^"]+)">/g)].map((m) => m[1]);
    expect(boxed.length, 'the boxes that hold a form').toBeGreaterThanOrEqual(1);
    // acf8325b — the forms of Application Fields and Cancel Approved Leave are in a file of their own, inside the folded sections.
    const fields = readFileSync(resolve(here, '../app/admin/leave-config/types/application-fields.tsx'), 'utf8');
    const folded = [...fields.matchAll(/<TabCardForm kind="type" action=\{action\}[^>]* className="([^"]+)">/g)].map((m) => m[1]);
    expect(folded, 'the attachment, its document rules, and the cancellation').toHaveLength(3);
    for (const cls of [...boxed, ...folded]) expect(cls).not.toMatch(/\bborder\b|\bp-\d/);
    // No fixed-width number box stranding the rest of its row.
    expect(rules.includes('${inputCls} w-24')).toBe(false);
  });

  it('every rule has one home in this section, in source order, and the BALANCE card is with the balance', () => {
    // a6fe37fc round 5 — the negative balance card is NOT an application rule: it is what an application is measured
    // against, so it stands with the settings that decide the balance.
    const rules = subStepSlice(essSegment(), 'rules');
    expect(entitlementSegment(), 'the balance card must be with the earning and balance settings').toContain(
      '<NegativeBalanceCard',
    );
    expect(rules.includes('<NegativeBalanceCard'), 'and NOT also among the application rules — one home per card').toBe(false);
    let cursor = -1;
    for (const marker of RULE_MARKERS.filter((m) => m !== 'name="negativeBalance"')) {
      const needle = `<input type="hidden" ${marker} value="1" />`;
      const at = rules.indexOf(needle);
      expect(at, `${marker} in this section, in source order`).toBeGreaterThan(cursor);
      expect(rules.indexOf(needle, at + 1), `${marker} once`).toBe(-1);
      cursor = at;
    }
    expect(tabSegment('identity')).not.toContain('name="backdating"');
    // 54667f1a — the limits: one form, drawn once on this tab, before every other rule.
    const limits = readFileSync(resolve(here, '../app/admin/leave-config/types/application-limits.tsx'), 'utf8');
    expect(rules.match(/<ApplicationLimitsForm$/gm)).toHaveLength(1);
    expect(rules.indexOf('<ApplicationLimitsForm')).toBeLessThan(rules.indexOf('name="minAdvance"'));
    expect(limits.match(/<TabCardForm$/gm)).toHaveLength(1);
    // acf8325b — Application Fields and then Cancel Approved Leave, each drawn once, after every other rule.
    const fields = readFileSync(resolve(here, '../app/admin/leave-config/types/application-fields.tsx'), 'utf8');
    const drawnAt = ['<ApplicationFields', '<CancelApprovedLeaveForm'].map((component) => {
      expect(rules.split(component), component).toHaveLength(2);
      return rules.indexOf(component);
    });
    expect(drawnAt[0]).toBeGreaterThan(cursor);
    expect(drawnAt[1]).toBeGreaterThan(drawnAt[0]);
    const inFile = FIELD_MARKERS.map((marker) => {
      expect(fields.split(`<input type="hidden" ${marker} value="1" />`), marker).toHaveLength(2);
      return fields.indexOf(`<input type="hidden" ${marker} value="1" />`);
    });
    expect(inFile, 'in the order they are read').toEqual([...inFile].sort((a, b) => a - b));
    for (const marker of LIMIT_MARKERS) expect(limits.split(`<input type="hidden" ${marker} value="1" />`), marker).toHaveLength(2);
  });

  it('54667f1a — no form of the leave type screen posts a removed rule', () => {
    for (const gone of ['durations', 'duplicatePolicy', 'overrideRules', 'balanceSource']) {
      expect(panelSrc, gone).not.toContain(`name="${gone}"`);
    }
  });

  it('every rule group still carries its own tri-state marker somewhere in the panel', () => {
    // The markers are what stop a save of one card silently clearing another, so they are asserted on the
    // whole file — extracting a card into a component must not be able to drop one.
    for (const marker of [...RULE_MARKERS, ...LIMIT_MARKERS, ...FIELD_MARKERS]) {
      expect(panelSrc, `${marker} tri-state marker`).toContain(`<input type="hidden" ${marker} value="1" />`);
    }
  });

  it('the EMERGENCY gates on backdating + advance-notice survive the re-layout (the EL config-trap)', () => {
    // 0a9934e0 stage 1 — the two gated groups moved to Application Timing, gates and all (69d66f90: on Leave Policy).
    const rules = tabSegment('application');
    // Both gated groups still render only for non-EMERGENCY types: the notice card is the other half of the note that stands
    // in its place for Emergency Leave (54667f1a), and backdating is drawn for the others only.
    const instead = rules.indexOf("{code === 'EMERGENCY' ? (");
    const otherwise = rules.indexOf(') : (', instead);
    const gate = rules.indexOf("{code !== 'EMERGENCY' && (");
    expect(instead).toBeGreaterThan(-1);
    expect(rules.slice(instead, otherwise)).toContain('step1-emergency-timing');
    expect(rules.slice(instead, otherwise)).not.toMatch(/name="(?:minAdvance|backdating)"/);
    expect(rules.match(/\{code !== 'EMERGENCY' && \(/g)).toHaveLength(1);
    expect(rules.indexOf('name="minAdvance"')).toBeGreaterThan(otherwise);
    expect(rules.indexOf('name="minAdvance"')).toBeLessThan(gate);
    expect(rules.indexOf('name="backdating"')).toBeGreaterThan(gate);
  });

  it('Half-day deduction is back on this tab, as ONE company line in the Leave Duration Calculation card', () => {
    // 08bc6841 put the card on the leave type, a6fe37fc moved it to Company rules (it is a COMPANY decision, and it was being
    // drawn once per leave type), r281 to Special Setting, a708233b back to the leave type. 54667f1a — UPDATED: it is in Leave Duration Calculation, under the
    // leave type's own "Allow Full-Day Deduction for Half-Day Shifts" it is read together with. What every move kept is
    // asserted: SINGLE HOME, same write. It is one component, outside the card's form, and its words say "every leave type".
    const rules = subStepSlice(essSegment(), 'rules');
    expect(panelSrc.includes('halfDaySection')).toBe(false);
    expect(tabsSrc.match(/<HalfDayCompanies /g)).toHaveLength(1);
    const card = rules.slice(rules.indexOf('testId="step1-duration-calculation"'));
    const line = card.indexOf('<HalfDayCompanies ');
    const box = card.indexOf('name="halfShiftFullDeduction"');
    expect(box).toBeGreaterThan(-1);
    expect(card.indexOf('</TabCardForm>', box), 'after the form of the box, so it saves by itself').toBeLessThan(line);
    expect(card.slice(0, line).split('<TabCardForm ').length, 'inside no form').toBe(card.slice(0, line).split('</TabCardForm>').length);
    expect(line, 'inside the card').toBeLessThan(card.indexOf('</PolicyBox>'));
  });
});

describe('08bc6841 · Half-Day Deduction relocation — single home, same write', () => {
  it('the old Application Rules address renders no half-day card (title, rows, action all gone)', () => {
    expect(appRulesSrc.includes('setLeaveHalfDayFullDeductionAction')).toBe(false);
    expect(appRulesSrc).not.toMatch(/SectionHeader title=\{t\('halfDayDeductionTitle'\)\}/);
    expect(appRulesSrc.includes('leaveHalfDayFullDeduction')).toBe(false);
  });

  // 10e96227 REPLACED THE PER-COMPANY ROWS WITH ONE CHOICE OF COMPANIES. What this describe still guards: one post carries the
  // whole decision, and the user is told it covers every leave type of the company.
  it('a708233b — the dialog posts the whole company set, starts from what is stored, and says what none ticked means', () => {
    // RE-POINTED at the component that draws the choice now (it was the Special Setting page and a chip picker). The posts
    // themselves are driven in test/half-day-companies-a708233b.dom.test.tsx.
    expect(halfDaySrc).toContain("form.append('companyIds', c.id)");
    // First render must reproduce today's configuration exactly, or an unrelated save silently rewrites it.
    expect(halfDaySrc).toContain('useState<ReadonlySet<string>>(() => new Set(companies.filter((c) => c.on).map((c) => c.id)))');
    // The list is scoped to companies the caller can actually WRITE, so the screen and the set-write agree. Offering the
    // page's tenant-wide list here would let a company-scoped admin untick a company whose row the write can never reach.
    expect(pageSrc).toContain("view === 'application' ? listCompanies(s, { adminOnly: true }) : []");
    expect(halfDaySrc).toContain("t('halfDayDeductionTitle')");
    expect(halfDaySrc).toContain("t('halfDayDeductionDialogHelp')");
    expect(halfDaySrc).toContain("t('halfDayDeductionFrozenNote')");
    // An empty selection is a real decision, so the screen must say what it means.
    expect(halfDaySrc).toContain("t('halfDayDeductionEmptyNote')");
  });

  it('the per-company action is RETIRED — nothing posts one company any more', () => {
    // The r100 precedent: a server action retires with the screen that was its only caller. Kept as an
    // assertion rather than a deletion so re-adding a second write path is a visible decision.
    expect(actionsSrc).not.toMatch(/export async function setLeaveHalfDayFullDeductionAction\b/);
    expect(pageSrc.includes('setLeaveHalfDayFullDeductionAction')).toBe(false);
  });

  it('the set action reads companyIds and answers with a value, so the dialog keeps a refused choice', () => {
    const fnStart = actionsSrc.indexOf('export async function setLeaveHalfDayFullDeductionCompaniesAction');
    expect(fnStart).toBeGreaterThan(-1);
    const fn = actionsSrc.slice(fnStart, actionsSrc.indexOf('\n}', fnStart));
    expect(fn).toMatch(/setLeaveHalfDayFullDeductionCompanies\(s, \{/);
    expect(fn).toMatch(/formData\.getAll\('companyIds'\)\.map\(String\)\.filter\(Boolean\)/);
    // a708233b — it redirected to the page that held the card (Entitlements, Company rules, Special Setting in turn). The
    // choice is a dialog over the leave type now: a refusal is shown in it, and nothing sends the administrator elsewhere.
    expect(fn).not.toMatch(/\bfail\(|\bok\(|redirect\(|revalidatePath\(/);
    expect(fn).toContain('return { ok: false, error: await leaveTypeRefusalText(e) };');
    // No empty-post guard: [] means "applies nowhere", which must stay reachable.
    expect(fn).not.toMatch(/length === 0/);
  });
});

describe('c459bff9 · the Expiry sub-step is GONE — for every leave type, form and pointers alike', () => {
  it('the Condition card has no expiry gate, no expiry form fields and no expiry marker', () => {
    const seg = essSegment();
    // The gate itself. Shortening ESS_SUB_STEP_KEYS alone would hide the bar entry but leave a dead block.
    expect(seg).not.toContain("{essSubStep === 'expiry' && (");
    // The form. This is the tripwire: these two names are what the server action keyed the write off.
    expect(panelSrc).not.toContain('name="expiryValue"');
    expect(panelSrc).not.toContain('name="expiryUnit"');
    expect(panelSrc).not.toContain('name="expiry" value="1"');
  });

  it('the explanatory-text variants Annual and Emergency saw are gone too, not just the form', () => {
    // The reporter's complaint was that EVERY leave type showed the step. The form was behind
    // !isAnnual && code !== 'EMERGENCY'; the POINTERS were not, so removing only the form would have
    // left Annual and Emergency still looking at a third step.
    expect(panelSrc).not.toContain("t('conditionStep.expiryAnnualPointer')");
    expect(panelSrc).not.toContain("t('conditionStep.expiryEmergencyNote')");
    expect(panelSrc).not.toContain("t('expirySectionTitle')");
    expect(panelSrc).not.toContain("t('expirySectionHelp')");
    expect(panelSrc).not.toContain("t('expiryValueLabel')");
    expect(panelSrc).not.toContain("t('expiryValuePlaceholder')");
    expect(panelSrc).not.toContain("t('expiryUnitLabel')");
  });

  it('the storage columns are gone from the panel props as well as the markup', () => {
    // A prop left threaded through would keep core/read.ts projecting a column that no longer exists.
    expect(panelSrc).not.toMatch(/\bexpiryValue\b/);
    expect(panelSrc).not.toMatch(/\bexpiryUnit\b(?!Months|Days)/);
  });
});

describe('08bc6841 · i18n — all six locales', () => {
  it('carries the condition sub-step keys in each locale (en pins the reported wording)', () => {
    const en = JSON.parse(readFileSync(resolve(here, '../messages/en.json'), 'utf8'));
    expect(en.admin.leave.conditionStep.criteria).toBe('Criteria');
    expect(en.admin.leave.conditionStep.rules).toBe('Leave Application Rules');
    for (const loc of LOCALES) {
      const msgs = JSON.parse(readFileSync(resolve(here, `../messages/${loc}.json`), 'utf8'));
      const leave = msgs?.admin?.leave ?? {};
      expect(typeof leave.conditionStepsLabel, `${loc} conditionStepsLabel`).toBe('string');
      const sub = leave.conditionStep ?? {};
      for (const key of ['criteria', 'rules']) {
        expect(typeof sub[key], `${loc}.admin.leave.conditionStep.${key}`).toBe('string');
        expect((sub[key] as string).length, `${loc}.admin.leave.conditionStep.${key} non-empty`).toBeGreaterThan(0);
      }
      // The relocated card reuses the existing half-day strings — they must stay present. 10e96227 dropped
      // `halfDayDeductionToggleLabel` (and the On/Off state captions) with the per-row tickbox that was
      // their only caller, and added the multi-select's own copy.
      for (const key of [
        'halfDayDeductionTitle',
        'halfDayDeductionFrozenNote',
        'halfDayDeductionSelectAll',
        'halfDayDeductionClearAll',
        'halfDayDeductionEmptyNote',
        // a708233b — the line and its dialog.
        'halfDayDeductionNone',
        'halfDayDeductionChange',
        'halfDayDeductionDialogHelp',
        'halfDayDeductionSearch',
        'halfDayDeductionTicked',
        'halfShiftCompanies',
      ]) {
        expect(typeof leave[key], `${loc}.admin.leave.${key}`).toBe('string');
      }
      // Retired with the per-row form, and (a708233b) with the card and its chip picker — leaving them would be dead copy
      // translators keep maintaining.
      for (const key of [
        'halfDayDeductionOn', 'halfDayDeductionOff', 'halfDayDeductionToggleLabel', 'halfDayDeductionHelp', 'halfDayDeductionCompaniesLabel',
        'halfDayDeductionCompaniesPlaceholder', 'halfDayDeductionAllSelected', 'halfDayDeductionCountSelected',
      ]) {
        expect(leave[key], `${loc}.admin.leave.${key} should be retired`).toBeUndefined();
      }
      expect(sub.halfDayCompanyWideBadge, `${loc}.admin.leave.conditionStep.halfDayCompanyWideBadge should be retired`).toBeUndefined();
    }
  });

  /**
   * c459bff9 orphan guard. THE LIST IS EXPLICIT ON PURPOSE — never a substring match on "expiry".
   * `expiryUnitMonths` and `expiryUnitDays` contain the word and MUST SURVIVE: the Criteria sub-step's
   * Min Service unit select deliberately reuses them, and deleting them fails i18n-coverage check C.
   * The positive half of this pair is asserted first so the two can never drift apart.
   */
  it('retires exactly the expiry copy the deleted sub-step owned, and keeps the two shared unit keys', () => {
    const RETIRED_LEAVE = [
      'expirySectionTitle',
      'expirySectionHelp',
      'expiryValueLabel',
      'expiryValuePlaceholder',
      'expiryUnitLabel',
    ];
    const RETIRED_CONDITION_STEP = ['expiry', 'expiryAnnualPointer', 'expiryEmergencyNote'];
    const KEPT_LEAVE = ['expiryUnitMonths', 'expiryUnitDays'];
    for (const loc of LOCALES) {
      const msgs = JSON.parse(readFileSync(resolve(here, `../messages/${loc}.json`), 'utf8'));
      const leave = msgs?.admin?.leave ?? {};
      for (const key of KEPT_LEAVE) {
        expect(typeof leave[key], `${loc}.admin.leave.${key} MUST survive (Min Service unit select)`).toBe('string');
      }
      for (const key of RETIRED_LEAVE) {
        expect(leave[key], `${loc}.admin.leave.${key} should be retired`).toBeUndefined();
      }
      for (const key of RETIRED_CONDITION_STEP) {
        expect(
          (leave.conditionStep ?? {})[key],
          `${loc}.admin.leave.conditionStep.${key} should be retired`,
        ).toBeUndefined();
      }
      // The Scheduled Actions row for the deleted sweep goes with the sweep.
      expect(
        msgs?.scheduledActions?.jobs?.['leave-expire-aged'],
        `${loc}.scheduledActions.jobs.leave-expire-aged should be retired`,
      ).toBeUndefined();
    }
  });
});
