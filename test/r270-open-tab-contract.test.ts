import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

/**
 * r270 (995387c6) — THE URL MAY ASK FOR A TAB, AND STORED STATE MAY NOT OVERRULE IT.
 *
 * 4a310717 — the tables left the leave type: they are on the Entitlement Table step only, so both addresses are REDIRECTS to
 * the place that does the work there (the table's own row; for a scheme, the employee selection of the table it gives). What
 * this file protects is unchanged: a link never lands on a screen that does nothing with it. The history below is the
 * defect it was written for.
 *
 * WHY THIS EXISTS. This round took the Benefit schemes editor off
 * `/admin/leave-config/entitlement-tables`, so the only mount that reads `?editRule=` / `?editTemplate=`
 * is now the one embedded in a leave type's third tab. Two callers send people there: the explain
 * panel's "Open scheme" link, and every table/rule save that returns without an `embeddedLeaveTypeId`.
 *
 * The defect this pins is one a 200 and a green suite both miss, and the round's own verify pass found
 * it: `LeaveTypeTabs` seeds `activeTab` to 'identity' and then an effect overwrites it from
 * `leaveTypeCards:<id>` in localStorage. So the link opened the right leave type with the editor
 * MOUNTED BUT NOT ON SCREEN, on whatever tab that reader last used — tab 1 for anyone who has never
 * switched. A control that silently does nothing is precisely what item 995387c6 was raised to remove;
 * introducing one while satisfying it would be the worst possible outcome.
 *
 * THE DEFECT LIVES IN THE CONTRACT BETWEEN TWO FILES, so it is pinned across both (CLAUDE.md §8):
 * the page must SEND the tab, and the component must LET IT WIN. Either half alone is green and broken.
 */

const TABS = 'app/admin/leave-config/types/leave-type-tabs.tsx';
const PAGE = 'app/admin/leave-config/types/page.tsx';

const read = (p: string) => readFileSync(p, 'utf8');

describe('r270 · the tab a link asks for beats the tab a browser remembers', () => {
  it('the page sends BOTH edit parameters to the Entitlement Table step, before it reads anything else', () => {
    const src = read(PAGE);
    // Both parameters mean "the embedded tables block wants you": editRule opens a scheme, editTemplate
    // opens a table. Both must be read, or a later edit fixes one link and leaves the other dead.
    // …and it is the page that reads them from the URL, not a client guess.
    const template = src.slice(src.indexOf('if (sp.editTemplate) {'), src.indexOf('if (sp.editRule) {'));
    expect(template).toContain('redirect(');
    expect(template).toContain('leaveConfigTabHref(ENTITLEMENT_TEMPLATES, sp.leaveType, { table: sp.editTemplate })}#table-${row}');
    // A link that names only a scheme opens the leave type and the table that scheme gives; one naming a scheme that no
    // longer exists opens the step itself.
    const rule = src.slice(src.indexOf('if (sp.editRule) {'), src.indexOf('const placeType ='));
    expect(rule).toContain('await entitlementTableForRuleLineage(s, sp.editRule)');
    expect(rule).toContain('redirect(table ? entitlementSelectionHref(table.leaveTypeId, table.lineageId) : leaveConfigTabHref(ENTITLEMENT_TEMPLATES, sp.leaveType));');
    // On every view, not on one of them; after the guard and before the page's own reads.
    expect(template + rule).not.toContain('view ===');
    expect(src.indexOf('const s = await requireAdmin();')).toBeLessThan(src.indexOf('if (sp.editTemplate) {'));
    expect(src.indexOf('if (sp.editRule) {')).toBeLessThan(src.indexOf('await leaveTypeOfAddress(asked)'));
  });

  // 69d66f90 Stage 1 — each tab is one page and no step is remembered in the browser, so there is nothing left for the
  // link to beat: the component scrolls to the place the link asked for.
  it('the component reveals the place the link asked for, and the tables are no place of this page', () => {
    expect(read(PAGE)).toContain('openTab={openStep}');
    const src = read(TABS);
    expect(src).toContain('if (openTab) revealSection(openTab);');
    expect(src).toMatch(/\}, \[openTab, revealSection\]\);/);
    expect(src).not.toContain("sectionId('tables')");
  });

  it('nothing is remembered in the browser, so arriving by link cannot rewrite a preference', () => {
    const src = read(TABS);
    expect(src).not.toContain('localStorage');
    expect(src).not.toContain('const selectTab');
  });
});
