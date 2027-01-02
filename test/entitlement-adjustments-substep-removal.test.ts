/**
 * 38f1fd40 — the Entitlement step's Adjustments sub-step is removed, and nothing of it is left behind.
 *
 * The sub-step held two tools: the One-Off / Festive Leave Grant, which went, and Run Earned Accrual, which this file then held
 * reachable on the screen it moved to. ea0042b0 — Run Earned Accrual is gone too, on an approved plan: Generate Entitlement adds
 * the same days (test/ea0042b0-generate-covers-run-accrual-db.test.ts). So no screen mounts it or prepares a list for it any more.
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

  it('ea0042b0 — no leave screen mounts Run Earned Accrual, points at it, or prepares a company list for it', () => {
    // A list prepared for a dialog that is not mounted is the e4238594 leftover this file exists to catch.
    for (const rel of ['earned-accrual/page.tsx', 'types/page.tsx', 'types/leave-type-settings.tsx', 'types/leave-type-tabs.tsx', 'generate/page.tsx']) {
      const source = stripComments(read(`app/admin/leave-config/${rel}`));
      expect(source.length, rel).toBeGreaterThan(50);
      for (const gone of ['canGroupWide', 'accrualCompanies', 'EarnedAccrualDialog', 'accrualPointer']) {
        expect(source.includes(gone), `${rel} still carries ${gone}`).toBe(false);
      }
    }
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
