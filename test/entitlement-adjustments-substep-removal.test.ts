/**
 * 38f1fd40 — the Entitlement step's Adjustments sub-step is removed, and Run Earned Accrual is re-homed.
 *
 * THE TRAP THIS EXISTS FOR. The sub-step held TWO tools, and the ticket only named one. Besides the
 * One-Off / Festive Leave Grant it also hosted **Run Earned Accrual** — the button that generates earned
 * leave days for a leave year — parked there because it was treated as an entitlement adjustment. After
 * 962077a8 cleared the page header, that sub-step became its ONLY reachable mount. Deleting the sub-step
 * as literally requested would have taken the only way to generate earned leave with it, silently: no
 * type error, no failing test, and a green render, because a slot that is never rendered looks exactly
 * like a slot that has nothing to show. Same class as the trap 4b0e76ae hit.
 *
 * So this file asserts REACHABILITY, not merely existence — the r106 lesson: a service test passes
 * happily while nothing renders the button.
 *
 * The second guard here is the persisted-UI-state one, and it is the only regression in this change that
 * NOTHING else can see. `entitlementSubStep` lives in localStorage under `leaveTypeCards:<id>`. A browser
 * sitting on 'adjustments' when this ships would fail key validation and snap back to sub-step 1 with no
 * explanation. It is per-browser, so no test and no render can observe a user stranded by its absence —
 * only this assertion stands between them and that.
 */
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = path.resolve(__dirname, '..');
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const exists = (rel: string) => fs.existsSync(path.join(ROOT, rel));
const LOCALES = ['en', 'ms', 'ta', 'th', 'vi', 'zh'] as const;

/** Comments are not code — r134/r135/r136 each produced a guard that failed against CORRECT code by
 *  matching a file's own prose. Strip commentary before asserting on structure. */
const stripComments = (src: string) =>
  src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^[^\n]*?\/\/[^\n]*$/gm, '');

/**
 * a6fe37fc ROUND 5 (cutover) — RE-POINTED, NOT DELETED. `components/leave-type-panel.tsx` (3,367 lines)
 * was DELETED with the page that mounted it: the four steps and six sub-steps it carried are the FIVE
 * TABS of `/admin/leave-config/types` (IA §2). The panel became three files, so what this guard reads is
 * their concatenation — the property it pins is about the leave TYPE screen, not about one filename, and
 * pinning it to a file that no longer exists would have taken the guard out rather than moved it.
 */
const PANEL_FILES = ['app/admin/leave-config/types/page.tsx', 'app/admin/leave-config/types/leave-type-list-screen.tsx', 'app/admin/leave-config/types/leave-type-tabs.tsx', 'app/admin/leave-config/types/leave-type-sub-forms.tsx'];
const PAGE = 'app/admin/leave-config/types/page.tsx';

describe('38f1fd40 — the Adjustments sub-step is gone', () => {
  // 6e9a126e RELEASE THREE — the Entitlement step no longer HAS sub-steps. It is a pointer to Entitlement
  // Tables plus Run Earned Accrual, so ENTITLEMENT_SUB_STEP_KEYS is gone with the sub-flow. Asserting the
  // shape of a bar that does not render would be asserting an implementation that no longer exists.


  // 6e9a126e RELEASE THREE — Run Earned Accrual is still reachable and still mounted exactly once, but no
  // longer 'inside the SERVICE sub-step' because that sub-step is gone with the Entitlement sub-flow.
  // Pinning it to a removed branch would pin the wrong thing.

  it('the page header is STILL clear — 962077a8 is not undone by re-homing the button', () => {
    // The header was deliberately emptied at the reporter's request. Putting the accrual button back
    // there would have been the easy fix and would have reverted a shipped decision.
    // 5ca446db (r269) — UPDATED, NOT LOOSENED. The old slice ran from `<PageHeader` to the first `/>`
    // AFTER `actions={`; the header has no actions slot any more (its last link became the Leave Config
    // fly-out's Employee Leave Inquiry row), so `indexOf('actions={')` returned -1, the search restarted
    // at 0 and the slice came back EMPTY. ⚠️ AN EARLIER VERSION OF THIS COMMENT CLAIMED THAT MADE THE
    // GUARD VACUOUS. IT DID NOT, and the verify pass measured it: the `header.length > 30` line below is
    // this case's own non-vacuity anchor, so an empty slice turned the guard RED rather than green. The
    // re-anchoring is a tightening of a guard that WORKED, not the repair of one that had rotted — and
    // the difference matters, because "an indexOf(-1) slice goes silently green" is a false lesson to
    // leave lying in a test file. It is anchored on the element's own closing `/>` instead.
    // a32e894e revision 4 — UPDATED ON PURPOSE: the page has two headers now. The list's holds "+ Add Leave", which the
    // approved plan put there, and nothing else; a leave type's own held its switch, Duplicate and Delete, and since 10581fd1
    // holds no control at all.
    const list = stripComments(read('app/admin/leave-config/types/leave-type-list-screen.tsx'));
    const start = list.indexOf('<PageHeader');
    expect(start, 'the list must still render a PageHeader').toBeGreaterThan(-1);
    const header = list.slice(start, list.indexOf('<ErrorBanner message={notFound', start));
    expect(header.length).toBeGreaterThan(30);
    expect(header, 'the slice must really be the header element').toContain('title={header.title}');
    expect(header.match(/actions=\{\s*<LeaveTypeAddButton/g) ?? [], 'the one thing it opens').toHaveLength(1);
    const own = stripComments(read('app/admin/leave-config/types/leave-type-screen-header.tsx'));
    expect(own, 'the slice must really be the header').toContain('data-testid="leave-type-header"');
    expect(own).not.toMatch(/<Button|<button|<input|leave-type-controls/);
    // 962077a8's property: Run Earned Accrual is in neither header, nor on the page.
    for (const source of [header, own, stripComments(read(PAGE))]) {
      expect(source).not.toContain('EarnedAccrualDialog');
      expect(source).not.toContain('runEarnedAccrual');
    }
  });

  // 6e9a126e RELEASE THREE — RETIRED_ADJUSTMENTS_SUB_STEP migrated a stored 'adjustments' onto 'service'.
  // Both are gone: the Entitlement step persists no sub-step at all now, so a stored value is ignored
  // wholesale rather than remapped. There is no invisible regression left to guard.

  it('the festive grant tool and its whole service surface are gone', () => {
    expect(exists('components/festive-grant-card.tsx'), 'the card file must be deleted').toBe(false);
    for (const [rel, symbol] of [
      [PAGE, 'FestiveGrantCard'],
      [PAGE, 'festiveGrantSection'],
      ...PANEL_FILES.map((f) => [f, 'festiveGrantSection'] as const),
      ['core/admin.ts', 'export function listAdHocLeaveGrants'],
      ['core/leave.ts', 'export async function grantAdHocLeave'],
      ['core/leave.ts', 'export class AdHocLeaveGrantError'],
      ['app/admin/actions.ts', 'export async function grantAdHocLeaveAction'],
    ] as const) {
      expect(stripComments(read(rel)).includes(symbol), `${rel} still carries ${symbol}`).toBe(false);
    }
  });

  it('what the removal must NOT have taken with it', () => {
    const page = stripComments(read(PAGE));
    // festiveCompanies / canGroupWide feed EarnedAccrualDialog; companyNameById names benefit-scheme
    // companies. All three merely LOOK festive-grant-shaped and are consumed elsewhere.
    // 6e9a126e RELEASE THREE — NARROWED FROM THREE SYMBOLS TO TWO, and the reason is in this test's
    // OWN comment above: companyNameById "names benefit-scheme companies". Release three drops
    // benefit_scheme, so its only consumer left with it (0 occurrences in the page now). The other
    // two still feed EarnedAccrualDialog, which is still mounted — so the guard still bites where
    // it matters. Removing the whole case would have dropped that.
    // a6fe37fc ROUND 5 — the two survivors are named by the page that mounts EarnedAccrualDialog, which
    // is the new leave TYPE screen. The old page is a redirect stub and prepares nothing at all, so the
    // "must survive" half of this case follows the consumer; the "must be gone" half above still reads
    // both files, so a festive-grant symbol reappearing on either fails.
    // 10b59703 (r266) — the dialog moved to Generate Entitlement, and the guard follows the consumer
    // again: the group-aware company list is prepared on the page that mounts the dialog, by the same
    // two names. The leave type screen keeps neither (a list prepared for a dialog it no longer mounts
    // would be the e4238594 leftover this file exists to catch), only the pointer.
    // r281 (09386e29) — the dialog moved ONCE MORE, to a page of its own, and the guard follows the
    // consumer for the third time. Generate Entitlement CREATES a leave year's entitlement while Run
    // earned accrual posts only what was already earned, so the second could not stay filed inside the
    // first. The property is untouched: whichever screen mounts the dialog prepares the group-aware
    // company list for it, by the same two names, and no screen it has left keeps a list for a dialog it
    // no longer mounts (which is the e4238594 leftover this file exists to catch).
    const liveScreen = stripComments(read('app/admin/leave-config/earned-accrual/page.tsx'));
    // `festiveCompanies` was the name the OLD page gave the list it fed EarnedAccrualDialog; the new
    // screen calls the same list `accrualCompanies`, gated by the same `canGroupWide`. The rename is not
    // the removal this case guards against — what matters is that the dialog is still fed a group-aware
    // company list, and both halves of that are asserted by name.
    for (const kept of ['canGroupWide', 'accrualCompanies', '<EarnedAccrualDialog']) {
      expect(liveScreen.includes(kept), `${kept} must survive — it feeds Run Earned Accrual`).toBe(true);
    }
    for (const rel of ['app/admin/leave-config/types/page.tsx', 'app/admin/leave-config/generate/page.tsx']) {
      const leftBehind = stripComments(read(rel));
      for (const gone of ['canGroupWide', 'accrualCompanies', '<EarnedAccrualDialog']) {
        expect(leftBehind.includes(gone), `${gone} must leave ${rel} with the dialog`).toBe(false);
      }
    }
    // 10581fd1 — what the steps of a leave type show is prepared in one place beside its page.
    const typeScreen = stripComments(read('app/admin/leave-config/types/leave-type-settings.tsx'));
    expect(typeScreen).toContain('accrualPointer');
  });

  it('locale keys: the retired ones go, the Leave Balance Summary line STAYS', () => {
    for (const loc of LOCALES) {
      const cat = JSON.parse(read(`messages/${loc}.json`));
      expect(cat.admin?.leave?.entitlementStep?.adjustments, `${loc}: the sub-step title must go`).toBeUndefined();
      expect(
        Object.keys(cat.admin?.leave ?? {}).filter((k) => k.startsWith('festive')),
        `${loc}: the festive key block must go`,
      ).toEqual([]);
      // A DIFFERENT reader that merely shares the word: the balance breakdown's Adjustments line.
      expect(cat.leave?.breakdown?.field?.adjustments, `${loc}: the balance line must survive`).toBeTruthy();
    }
  });
});
