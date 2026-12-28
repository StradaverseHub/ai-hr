/**
 * a6fe37fc — THE LEAVE CONFIGURATION MAP, AND THE ONE PROPERTY THAT MAKES IT SAFE TO DECLARE TWICE.
 *
 * `components/leave-config-map.tsx` declares the area's screens in its own list rather than deriving them
 * from `lib/permissions.ts`. That is deliberate — the registry is an ACCESS-CONTROL list whose order and
 * membership answer "what may this role open", so deriving a customer-facing menu from it would let a
 * permissions edit silently reorder the menu or publish a route nobody meant to advertise.
 *
 * ⚠️ THE COST OF TWO LISTS IS THAT THEY CAN DISAGREE, AND THIS FILE IS THE PRICE PAID FOR IT. A menu entry
 * pointing at a route the guard does not cover is a link an admin clicks and is refused; a route on the
 * screen key that never reaches the menu is a screen nobody can find, which is the whole defect a6fe37fc
 * exists to fix. So: every href on the map must be a declared route on `leaveConfig` or `leaveApproval`.
 * The lists stay separate; their AGREEMENT is enforced here.
 *
 * The retired redirect stubs are asserted absent for the same reason in reverse — listing a redirect as a
 * destination is how a menu starts describing screens that do not exist.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { LEAVE_BALANCE_IMPORT_HREF, LEAVE_CONFIG_MAP, LEAVE_CONFIG_RECORDS_HREF, type LeaveConfigScreenId } from '../components/leave-config-map';
import { ADD_REPLACEMENT_CREDIT_HREF } from '../lib/leave-credit-grant';
import { SCREENS } from '../lib/permissions';
import { editSharedGroupHref, newSharedGroupHref } from '../app/admin/leave-config/shared-groups/navigation';
import { leavePack, LEAVE_ADMIN_DESTINATIONS } from '../packs/leave';

const declaredRoutes = new Set(
  // 73772a36 — `leaveManagement` (Leave > HR > Leave Management) is the third screen key a map entry may sit
  // on: its own Function Access row, guarded like Employee Leave Inquiry because it reads the same employees.
  SCREENS.filter((s) => s.screenKey === 'leaveConfig' || s.screenKey === 'leaveApproval' || s.screenKey === 'leaveManagement').flatMap(
    (s) => [...s.routes, s.href],
  ),
);

const mapItems = LEAVE_CONFIG_MAP.flatMap((g) => g.items);

describe('a6fe37fc — the leave configuration map', () => {
  it('points only at routes the permission registry actually declares', () => {
    // a32e894e Stage 1 — Payroll Impact is a VIEW of the Leave Type page (`?view=payroll`), so its route is that page's.
    const undeclared = mapItems.filter((i) => !declaredRoutes.has(i.href.split('?')[0])).map((i) => i.href);
    // A menu entry outside the screen key's routes is a link that renders and then refuses.
    expect(undeclared).toEqual([]);
  });

  it('leaves the retired redirect stubs off the map', () => {
    // df00b85f, 1e4eb8af and f1b994e3 retired the first three; a6fe37fc Round 5 added ten more, one per
    // commit. They keep bookmarks working and are NOT screens — listing a redirect as a destination is
    // how a menu starts describing screens that do not exist. None of the fourteen is ever deleted.
    const stubs = [
      '/admin/leave',
      '/admin/leave/application-rules',
      '/admin/leave/audit',
      '/admin/leave/entitlements',
      '/admin/leave/entitlements/templates',
      '/admin/leave/entitlements/archive',
      '/admin/leave/entitlements/ledger-archive',
      '/admin/leave/adjustments',
      '/admin/leave/generate',
      '/admin/leave/import',
      '/admin/leave/payroll',
      '/admin/leave/replacement',
      '/admin/leave/approval',
    ];
    const listed = mapItems.filter((i) => stubs.includes(i.href)).map((i) => i.href);
    expect(listed).toEqual([]);
  });

  it('lists every screen exactly once, so no entry can be reached from two groups', () => {
    const ids = mapItems.map((i) => i.id);
    expect(ids.length).toBe(new Set(ids).size);
    const hrefs = mapItems.map((i) => i.href);
    expect(hrefs.length).toBe(new Set(hrefs).size);
  });

  it('covers every leaveConfig route that is a real screen', () => {
    // The reverse direction, and the one that catches a screen going missing from the menu later. Only
    // `/admin/leave/entitlements` appears as both an href and a route, hence the set.
    //
    // ⚠️ THE ONE EXEMPTION, AND IT IS TEMPORARY BY CONSTRUCTION. a6fe37fc rebuilds this area as a new
    // module under `/admin/leave-config/`, one screen per round, each built ALONGSIDE the old one so
    // that "something works at every point" (docs/design/a6fe37fc-migration-order.md). A new screen is
    // registered in `lib/permissions.ts` the moment its guarded page lands — test/function-access.test.ts
    // requires exactly that — but it must NOT appear on this map yet: the map is the customer's menu,
    // and the menu moves at the Round 5 cutover, one commit per screen, together with the redirect stub
    // that empties the old page. Listing a half-migrated screen beside the one it will replace would put
    // two entries with the same name in front of the administrator.
    // The exemption is written as a PREFIX, not a list of routes, because Rounds 3 and 4 add six more of
    // them; it disappears when Round 5 moves the hrefs, at which point every `/admin/leave-config/` route
    // IS on the map and this filter matches nothing. Each new screen's own shape test pins that it is
    // deliberately absent (test/leave-config-types-tabs.test.ts for the first of them), so the absence is
    // asserted somewhere rather than merely tolerated here.
    // ⚠️ THE EXEMPTION RETIRED AT THE ROUND 5 CUTOVER, EXACTLY AS IT SAID IT WOULD: "it disappears when
    // Round 5 moves the hrefs, at which point every `/admin/leave-config/` route IS on the map and this
    // filter matches nothing." The filter matched nothing — and then the old module emptied too, so the
    // non-exempt half went to zero and the non-vacuity assertion below it went red. That is the exemption
    // asking to be removed rather than a defect, so it is removed and the case becomes the STRONGER thing
    // it was always a placeholder for: every leaveConfig route is on the menu, full stop.
    const leaveConfig = SCREENS.find((s) => s.screenKey === 'leaveConfig')!;
    const onMap = new Set(mapItems.map((i) => i.href));
    const missing = leaveConfig.routes.filter((r) => !onMap.has(r));
    // 7f69bd71 — ONE route is deliberately off the menu and it is named here, not tolerated: the Reset
    // records sub-screen. It holds the two read-only records that used to be everyday tabs, and it is
    // reached from a link at the foot of Leave Adjustments instead — a menu entry for it would put the
    // records back where the reporter said they did not belong. "A screen nobody can find" is still the
    // property: the link is asserted below, so the sub-screen is reachable from a menu screen.
    // r279 (3fbf7a02) — NO SECOND EXCEPTION WAS NEEDED, and that is the point of how it was built. Leave
    // Balance Health is a new Leave Config screen, so it took a map group of its own (one item — the tab
    // row renders nothing for it) rather than becoming the one route the menu never reaches. This case is
    // therefore untouched by that round: the Reset records sub-screen is still the single exception.
    expect(
      missing,
      'a route on the leaveConfig screen key that the menu never reaches is a screen nobody can find — ' +
        'the defect a6fe37fc exists to fix. The sub-screens named here are the only exceptions.',
    ).toEqual([
      '/admin/leave-config/settings',
      // 864b2f2d — Add Adjustment, View History and Leave Balance Import: buttons at the top of Leave Adjustments, which is
      // on the menu. The import was that row's second tab.
      '/admin/leave-config/adjustments/new',
      '/admin/leave-config/adjustments/history',
      // 3f49a779 — Add Replacement Credit: the button at the top of the credits list, which is on the menu.
      ADD_REPLACEMENT_CREDIT_HREF,
      LEAVE_BALANCE_IMPORT_HREF,
      '/admin/leave-config/history-import',
      LEAVE_CONFIG_RECORDS_HREF,
      // 0fad018e — Create and Edit Shared Leave Group: pages of their own, opened from the group list, which is on the menu.
      newSharedGroupHref,
      editSharedGroupHref('[id]'),
    ]);
    expect(onMap.has('/admin/leave-config/shared-groups')).toBe(true);
    expect(readFileSync(new URL('../app/admin/leave-config/shared-groups/page.tsx', import.meta.url), 'utf8')).toContain('<Link href={newSharedGroupHref}');
    expect(readFileSync(new URL('../components/leave-shared-group-config.tsx', import.meta.url), 'utf8')).toContain('<Link href={editSharedGroupHref(group.id)}');
    // 623cd002 — bf-import left this list: Import Carry Forward is a map group (and a Settings card) again.
    expect(LEAVE_CONFIG_RECORDS_HREF).toBe('/admin/leave-config/records');
    // 864b2f2d — the landing page and its history are one screen (list-screen.tsx), which carries the four ways on.
    const adjustmentsScreen = readFileSync(new URL('../app/admin/leave-config/adjustments/list-screen.tsx', import.meta.url), 'utf8');
    for (const link of ['LEAVE_CONFIG_RECORDS_HREF', 'LEAVE_BALANCE_IMPORT_HREF', 'ADJUSTMENTS_HISTORY_HREF', 'ADJUSTMENTS_NEW_HREF']) {
      expect(adjustmentsScreen, link).toContain(`<Link href={${link}}`);
    }
    expect(readFileSync(new URL('../app/admin/leave-config/leave-credit/page.tsx', import.meta.url), 'utf8')).toContain('<Link href={ADD_REPLACEMENT_CREDIT_HREF}');
    // Non-vacuity, asserted on the module that is actually live: the whole new module is registered.
    expect(leaveConfig.routes.length).toBeGreaterThan(5);
    expect(leaveConfig.routes.every((r) => r.startsWith('/admin/leave-config/'))).toBe(true);
    // …and the ten old addresses are ALL off the registry, because every one of them is a stub now.
    for (const stub of [
      '/admin/leave/entitlements',
      '/admin/leave/entitlements/templates',
      '/admin/leave/entitlements/archive',
      '/admin/leave/entitlements/ledger-archive',
      '/admin/leave/adjustments',
      '/admin/leave/generate',
      '/admin/leave/import',
      '/admin/leave/payroll',
      '/admin/leave/replacement',
    ]) {
      expect(leaveConfig.routes, `${stub} is a redirect stub and must not be registered`).not.toContain(stub);
    }
  });

  it('10b59703 — groups the screens by the five submenu rows, each group leading with its row\'s own href', () => {
    // `groups the screens by what the administrator is doing` (configure / run / history) STOOD HERE and
    // is DELIBERATELY REPLACED: the reporter's instruction was that the left submenu IS the navigation,
    // so a group is now a submenu ROW. This is AGREEMENT, not derivation — the map's own header says why
    // the list is declared rather than derived — and it is pinned in both directions: every group is a
    // row of LEAVE_ADMIN_NAV (same order), and every row is a group. The first item of a group is the
    // row's href, so the row and the tab it lands on are the same screen.
    // 5ca446db (r269) — UPDATED, NOT LOOSENED. The fly-out has SIX children now and this map still has
    // five groups, so "every group is a row / every row is a group" becomes "the five groups ARE the five
    // CONFIGURATION rows, in order", with the sixth named explicitly below. The sixth row (Employee Leave
    // Inquiry) opens `/leave/employee-balances`, a Leave Inquiry screen with no page under
    // `app/admin/leave-config/**` and its own `leaveEmployeeBalances` permission column — giving it a group
    // here would make `leaveConfigPageHeader` claim a page it does not own and break this file's own "every
    // screen here IS a declared route on its screen key" case.
    // r279 (3fbf7a02) — THE RULE IS UNCHANGED AND SO IS THIS FILTER: every fly-out row whose destination
    // lives under the module IS a group here, one for one, in order. Leave Balance Health joined as a row
    // AND as a group in the same commit, so the two lists moved together and the only child still outside
    // them is the one whose destination is not a Leave Config page at all.
    const children = LEAVE_ADMIN_DESTINATIONS.children;
    const rows = children.filter((c) => c.href.startsWith('/admin/leave-config/'));
    expect(LEAVE_CONFIG_MAP.map((g) => g.navKey)).toEqual(rows.map((r) => r.labelKey));
    expect(LEAVE_CONFIG_MAP.map((g) => g.items[0].href)).toEqual(rows.map((r) => r.href));
    // The one child that is deliberately NOT a group, named so the exclusion above cannot grow silently.
    const mapless = children.filter((c) => !rows.includes(c));
    expect(mapless.map((c) => ({ href: c.href, labelKey: c.labelKey }))).toEqual([
      { href: '/leave/employee-balances', labelKey: 'employeeLeaveInquiry' },
    ]);
    expect(LEAVE_CONFIG_MAP.flatMap((g) => g.items.map((i) => i.href))).not.toContain('/leave/employee-balances');
    // r279 (3fbf7a02) — UPDATED, NOT LOOSENED: `balanceHealth` is SECOND, because its row is second.
    // r281 (09386e29) — UPDATED, NOT LOOSENED: `earnedAccrual` sits immediately after `generate`. Run
    // earned accrual was a card filed INSIDE Generate Entitlement, which is the one operation it must not
    // be confused with (that one creates a leave year's entitlement; this tops up what was already
    // earned). The position is the answer, so it is pinned as a position in this exact list rather than
    // as membership.
    expect(LEAVE_CONFIG_MAP.map((g) => g.id)).toEqual([
      'entitlements',
      // 50d9b809 — UPDATED, NOT LOOSENED: `sharedGroups` sits immediately after `entitlements`, because its
      // ROW does. A group of ONE (no tab row), not a third tab of Entitlements: a group spans several leave
      // types, which neither Entitlements tab does — and it was a pop-up ON that screen until this item.
      'sharedGroups',
      'balanceHealth',
      'adjustments',
      // 3f15ffdb (r362) / r378 — `leaveDataImport` stood here, directly after `adjustments`; 67ecc50f moved it LAST.
      // db55d08a (r369) — UPDATED, NOT LOOSENED: `leaveBfImport` sits immediately after
      // `leaveHistoryImport`, because its ROW does. It is a group of ONE rather than a tab of either
      // importer beside it, and that is the item rather than a detail: a tab of the row above would inherit
      // "load past leave records" and this tool creates NO leave record, while a tab of `adjustments` would
      // inherit "change an employee's balance by hand" and this writes the dated figure a leave year OPENS
      // with. The position is the reporter's own go-live order — entitlements, then B/F, then leave taken.
      // 3fb1a611 (r299) — UPDATED, NOT LOOSENED: `leaveCredit` sits immediately after `adjustments`, because
      // its row does — it is the adjustment screen FOR Replacement Leave (Leave Adjustments refuses that type
      // now and points here). One screen since 75bdb706 (asserted below).
      'leaveCredit',
      'generate',
      'earnedAccrual',
      'approval',
      'companyRules',
      // r281 (a73d1e14) — `specialSetting` is LAST, because its ROW is last. It sits after the Employee
      // Leave Inquiry row in the fly-out, which is not a group here (its destination is not a Leave
      // Config page), so the two orders still agree — the agreement below is over the rows whose
      // destinations live under the module, and this is the last of those.
      'specialSetting',
      // f03e1456 — Leave Reasons, after Special Setting as its row (a Leave > Settings card) is.
      'leaveReasons',
      // 75bdb706 — Replacement Credit Configuration, because its row (a Leave > Settings card) follows Leave Reasons.
      'replacementCreditConfig',
      // 73772a36 — Leave Management, because its row (a Leave > HR row since revision 3) follows Leave Reasons.
      'leaveManagement',
      // 67ecc50f — UPDATED, NOT LOOSENED: `leaveDataImport` is LAST, because its row is now the last Leave >
      // Settings card. Still a group of ONE (asserted below), so no tab row is drawn for it.
      'leaveDataImport',
      // 623cd002 — UPDATED, NOT LOOSENED: `leaveBfImport` (Import Carry Forward) is a group of ONE again, LAST,
      // directly after Import Leave History, because its Settings card is.
      'leaveBfImport',
    ]);
    const byGroup = Object.fromEntries(LEAVE_CONFIG_MAP.map((g) => [g.id, g.items.map((i) => i.id)]));
    // The two rows with tabs, exactly as the approved pictures draw them; the other three own one screen.
    // 7f69bd71 — TWO tabs each: `entitlementArchive` and `ledgerArchive` left the rows for the Reset
    // records sub-screen (its own test: test/reset-records-screen.test.ts). Put either back and this fails.
    // 9fc1a7ab — Leave Configuration: four tabs, in the approved order (Leave Type · Leave Policy · Entitlement Table ·
    // Employee Assignment).
    // a32e894e Stage 1 — and a fifth, Payroll Impact.
    // ef42c78b — UPDATED, NOT LOOSENED: four again. Employee Assignment is part of Entitlement Table.
    // 565e61c4 — five: Application Rules, a view of the Leave Type page, stands after Leave Policy.
    expect(byGroup.entitlements).toEqual<LeaveConfigScreenId[]>(['leaveTypes', 'leavePolicy', 'leaveApplicationRules', 'entitlementTables', 'leavePayrollImpact']);
    // r279 — one screen, so no tab row is drawn for it (`LeaveConfigMap` returns null below two items).
    expect(byGroup.balanceHealth).toEqual<LeaveConfigScreenId[]>(['balanceHealth']);
    // 50d9b809 — one screen, so no tab row is drawn for it; the page carries only the Back to Leave Settings link.
    expect(byGroup.sharedGroups).toEqual<LeaveConfigScreenId[]>(['sharedGroups']);
    // 864b2f2d — one screen, so no tab row is drawn for it: the balance import is a button at its top.
    expect(byGroup.adjustments).toEqual<LeaveConfigScreenId[]>(['adjustments']);
    // 3f15ffdb (r362) — one screen, so no tab row is drawn for it (the Balance Health / earned-accrual
    // / Special Setting shape). A SECOND TAB of `adjustments` would have been the wrong shape.
    expect(byGroup.leaveDataImport).toEqual<LeaveConfigScreenId[]>(['leaveDataImport']);
    // db55d08a (r369) — one screen, so no tab row is drawn for it. A SECOND TAB of `leaveHistoryImport`
    // would have been the wrong shape, for the reason given at that entry above.
    // 623cd002 — Import Carry Forward is its own group of one again (r378 had removed it).
    expect(byGroup.leaveBfImport).toEqual<LeaveConfigScreenId[]>(['leaveBfImport']);
    expect(byGroup.leaveHistoryImport).toBeUndefined();
    const stub = readFileSync(new URL('../app/admin/leave-config/history-import/page.tsx', import.meta.url), 'utf8');
    expect(stub).toContain('requireAdmin()');
    expect(stub).toContain('/admin/leave-config/data-import?type=history');
    // …and the combined screen's old carry-forward address now lands on Import Carry Forward.
    expect(readFileSync(new URL('../app/admin/leave-config/data-import/page.tsx', import.meta.url), 'utf8')).toContain(
      "redirect('/admin/leave-config/bf-import')");
    // 3fb1a611 (r299) — two tabs stood here: Credits (the movements, Add, Reverse, sweeps) and Rules (the policy that
    // left Company rules). 75bdb706 — Rules is a Leave > Settings card, a group of its own, so neither draws a tab row.
    expect(byGroup.leaveCredit).toEqual<LeaveConfigScreenId[]>(['leaveCredit']);
    expect(byGroup.replacementCreditConfig).toEqual<LeaveConfigScreenId[]>(['leaveCreditRules']);
    expect(byGroup.generate).toEqual<LeaveConfigScreenId[]>(['generateEntitlement']);
    // r281 — one screen, so no tab row is drawn for it. A SECOND TAB of `generate` would have been the
    // wrong shape and is the whole point of the item: it would put the two operations back on one screen.
    expect(byGroup.earnedAccrual).toEqual<LeaveConfigScreenId[]>(['earnedAccrual']);
    expect(byGroup.approval).toEqual<LeaveConfigScreenId[]>(['approvalChain']);
    expect(byGroup.companyRules).toEqual<LeaveConfigScreenId[]>(['companyRules']);
    // r281 — one screen, so no tab row is drawn. The reporter's sketch nests Half Day Deduction under
    // Special Setting; the rail is two levels, so the row IS Special Setting and the setting is its page.
    // A SECOND special setting later becomes a second item here and the strip appears by itself.
    expect(byGroup.specialSetting).toEqual<LeaveConfigScreenId[]>(['specialSetting']);
    // 73772a36 — one screen (the workspace draws its own four tabs inside the page, not a map tab row).
    expect(byGroup.leaveManagement).toEqual<LeaveConfigScreenId[]>(['leaveManagement']);
    // f03e1456 — one screen, so no tab row is drawn.
    expect(byGroup.leaveReasons).toEqual<LeaveConfigScreenId[]>(['leaveReasons']);
  });
});
