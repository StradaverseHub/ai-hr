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
    // opens a table. Both must be resolved, or a later edit fixes one link and leaves the other dead.
    expect(src).toContain('if (editTemplate) return byLineage.get(editTemplate)');
    expect(src).toContain('r.lineageId === editRule');
    // …and it is the page that reads them from the URL, not a client guess.
    // 9fc1a7ab — read once as `sp`, because the page decides its workspace tab (Leave Type / Leave Policy) first.
    expect(src).toContain('const { error, editTemplate, editRule } = sp;');
    // ⚠️ SCOPED TO THE TYPE THE LINK NAMES. The first cut passed the tab to EVERY panel, so arriving by
    // one link forced tab 3 on every other leave type and made each ignore its own stored tab for that
    // page load. The r270 verify pass found it. The comparison against the resolved target is the fix,
    // so it is what gets pinned — `openTab={'entitlement'}` unconditionally would pass a looser check.
    // 9fc1a7ab — the entitlement step is a Leave Policy step now, so the comparison is made there (the Leave Type tab
    // redirects both edit parameters away before this point).
    expect(src).toContain("view === 'policy' && id === editTargetLeaveTypeId");
    expect(src).toContain('openTab={openStepFor(lt.id)}');
    // A parameter naming something deleted must resolve to null, so a stale bookmark moves nobody's tab.
    expect(src).toMatch(/\?\? null/);
  });

  it('the component seeds its tab from the prop rather than always starting at tab 1', () => {
    // 9fc1a7ab — the first step of THIS workspace tab (tab 1 on Leave Type; the entitlement step on Leave Policy).
    expect(read(TABS)).toContain('useState<TabKey>(openTab && steps.includes(openTab) ? openTab : firstStep)');
  });

  it('and the stored-state effect STANDS DOWN when the URL asked — checked by ORDER, not by presence', () => {
    const src = read(TABS);
    const guard = src.indexOf('if (openTab && steps.includes(openTab)) return;');
    const storage = src.indexOf('window.localStorage.getItem(`leaveTypeCards:${id}`)');
    expect(guard, 'the early return must exist').toBeGreaterThan(-1);
    expect(storage, 'the hydration read must exist').toBeGreaterThan(-1);
    // The whole defect is an ordering one. A guard placed AFTER the read still overwrites the tab, and
    // an assertion that only checked both strings were present would pass on the broken arrangement.
    expect(guard, 'the guard must run BEFORE the stored tab is read').toBeLessThan(storage);
  });

  it('the prop is in the effect dependency list, so it is not captured stale', () => {
    expect(read(TABS)).toMatch(/\}, \[id, openTab\]\);/);
  });

  it('arriving by link does NOT rewrite the remembered tab — an errand is not a preference', () => {
    const src = read(TABS);
    // `selectTab` is the only writer, and it must stay keyed on a human click. If a future edit persists
    // `openTab`, one "Open scheme" link would silently move an administrator's tab for every later visit.
    const persist = src.slice(src.indexOf('const selectTab'));
    expect(persist).toContain('activeTab: key');
    expect(persist).not.toContain('openTab');
  });
});
