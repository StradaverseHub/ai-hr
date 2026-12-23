import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

/**
 * r270 (995387c6) — THE URL MAY ASK FOR A TAB, AND STORED STATE MAY NOT OVERRULE IT.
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
  it('the page derives the tab from BOTH edit parameters and passes it down', () => {
    const src = read(PAGE);
    // Both parameters mean "the embedded tables block wants you": editRule opens a scheme, editTemplate
    // opens a table. Both must be read, or a later edit fixes one link and leaves the other dead.
    // …and it is the page that reads them from the URL, not a client guess.
    // 9fc1a7ab — read once as `sp`, because the page decides its workspace tab (Leave Type / Leave Policy) first.
    expect(src).toContain('const { error, editTemplate, editRule } = sp;');
    // a32e894e revision 4 — THE SCREEN HOLDS ONE LEAVE TYPE, the one the address names, so there is no other panel for the
    // link to reach. A link that names only a scheme (an older one) is sent to the leave type that scheme belongs to, and
    // one naming a scheme that no longer exists names no leave type, so the page is the list.
    expect(src).toContain("view === 'policy' && (editRule || editTemplate)");
    expect(src).toContain('openTab={openStep}');
    expect(src).toContain('await leaveTypeIdForRuleLineage(s, sp.editRule)');
    expect(src).toContain("if (ruleTypeId) redirect(leaveTypeScreenHref(ruleTypeId, 'policy', { editRule: sp.editRule }));");
  });

  // 69d66f90 Stage 1 — each tab is one page and no step is remembered in the browser, so there is nothing left for the
  // link to beat: the component scrolls to the place the link asked for (the tables, where the editor opens).
  it('the page asks for the tables place, and the component reveals what the link asked for', () => {
    expect(read(PAGE)).toMatch(/\(editRule \|\| editTemplate\)\s*\? 'tables'/);
    const src = read(TABS);
    expect(src).toContain('if (openTab) revealSection(openTab);');
    expect(src).toMatch(/\}, \[openTab, revealSection\]\);/);
    expect(src).toContain('id={sectionId(\'tables\')}');
  });

  it('nothing is remembered in the browser, so arriving by link cannot rewrite a preference', () => {
    const src = read(TABS);
    expect(src).not.toContain('localStorage');
    expect(src).not.toContain('const selectTab');
  });
});
