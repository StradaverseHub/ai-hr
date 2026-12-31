/** r378: consolidated Import row and guarded bookmark aliases supersede the historical importer layout below. */
/**
 * 3fb1a611 (r299) · LEAVE CREDIT — THE SCREENS, THE MENU AND THE GATE.
 *
 * Source-shape and registry assertions (the house idiom for page structure; the engine is tested against the
 * database in the other r299 files), plus one resolver check of the menu gate against a real entitlement
 * snapshot. What is pinned, each a promise in the approved plan:
 *   · Leave Config › Leave Credit exists as a row after Leave Adjustments, hidden unless the tenant has the `toil`
 *     module; its rules are the Leave > Settings card (75bdb706), both screens guarded and registered;
 *   · without the module the pages show a notice — except the Credits tab's wind-down view, which keeps the
 *     settlement sweeps reachable while credits are outstanding;
 *   · Company rules no longer renders the replacement-leave policy (moved, not re-gated);
 *   · /admin/toil redirects to Leave Credit, forwarding its query;
 *   · Leave Adjustments leaves Replacement Leave out and points to Leave Credit;
 *   · My Leave: the request is a Leave Credit request that names the day kind, and the Apply form shows
 *     Expiring soon.
 */
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { closeAll, entitledCtx, migrateTestDb, resetDb, seedBase, setModule, type Base } from './harness';
import { REGISTERED_ROUTES, SCREENS } from '../lib/permissions';
import { MODULE_CODES_WITH_NAV, visibleModuleCodes } from '../lib/nav-entitlements';
import { navigationRouteOwner } from '../lib/navigation-workspaces';
import { leavePack, LEAVE_SETTINGS_DESTINATIONS } from '../packs/leave';
import { attendancePack } from '../packs/attendance';
import { LEAVE_CONFIG_MAP } from '../components/leave-config-map';
import en from '../messages/en.json';

const ROOT = path.resolve(__dirname, '..');
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const code = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^[^\n]*?\/\/[^\n]*$/gm, '');

const CREDITS = 'app/admin/leave-config/leave-credit/page.tsx';
const ADD = 'app/admin/leave-config/leave-credit/new/page.tsx';
const RULES = 'app/admin/leave-config/leave-credit/rules/page.tsx';
const CONFIGURATION = 'app/admin/leave-config/leave-credit/rules/configuration.tsx';

describe('Leave Config › Leave Credit — the row, the tabs, the registry', () => {
  const node = leavePack.navNodes!.find((n) => n.group === 'admin')!;

  it('is a row in the adjustment family, after Leave Adjustments, and draws no tabs (75bdb706: its rules are a Settings card)', () => {
    const labels = node.children.map((c) => c.labelKey);
    // 3f15ffdb (r362) — UPDATED, NOT LOOSENED, and the old claim is quoted so the change is legible:
    // this read `expect(labels[labels.indexOf('leaveAdjustments') + 1]).toBe('leaveCredit')`.
    //
    // r299's PROPERTY was "Leave Credit is the adjustment screen FOR Replacement Leave, so it sits with
    // the adjustment rows rather than off on its own" — and that is untouched and asserted below. What
    // moved is the row IMMEDIATELY behind Leave Adjustments: r362's Leave History Data Import went
    // there, because the reporter's own approved mockup draws it there, between the row that owns the
    // BALANCE importer (as its hidden second tab) and Leave Credit. Adjacency to Leave Adjustments was
    // never Leave Credit's property; membership of that family, in that order, was.
    //
    // Spelled as ORDER rather than as an index, so the next row inserted in this family does not have to
    // rewrite the claim — but a Leave Credit moved out of the family, or above Leave Adjustments, fails.
    const start = labels.indexOf('leaveAdjustments');
    // 010fdbec moves Generate into Settings; the inquiry now bounds the adjustment family.
    const end = labels.indexOf('employeeLeaveInquiry');
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    const family = labels.slice(start, end);
    // db55d08a (r369) — UPDATED, NOT LOOSENED, and the old claim is quoted so the change is legible: this
    // read `expect(family).toEqual(['leaveAdjustments', 'leaveHistoryImport', 'leaveCredit'])`. Leave B/F
    // Data Import joined the family between the record importer and Leave Credit. r299's PROPERTY —
    // "Leave Credit is the adjustment screen FOR Replacement Leave, so it sits with the adjustment rows
    // rather than off on its own" — is untouched: it is still a member of that family, still in that order,
    // and still below Leave Adjustments. Adjacency was never its property; membership in order was.
    // r378 consolidates the import family into one row, retaining Leave Credit's order and gate.
    // 67ecc50f — UPDATED, NOT LOOSENED: Leave Data Import left the family for the last Leave > Settings card;
    // Leave Credit is still directly after Leave Adjustments, in the same family, in the same order.
    expect(family).toEqual(['leaveAdjustments', 'leaveCredit']);
    // batch11 — 73772a36's Leave Management row directly after Employee Leave Inquiry, 40efe4ea's Application Status, then 60c7dca0's two
    // Leave › HR on-behalf rows, before Settings.
    expect(labels).toEqual(['leaveAdjustments', 'leaveCredit', 'employeeLeaveInquiry', 'leaveManagement', 'leaveApplicationStatus', 'leaveRequestOnBehalf', 'leaveApproveOnBehalf', 'leaveSettings']);
    expect(LEAVE_SETTINGS_DESTINATIONS.find(row=>row.labelKey==='leaveGenerate')?.href).toBe('/admin/leave-config/generate');
    // fed8129b revision 2 — its History Log is under its own address, so the same entry stays lit there and no menu item is added.
    expect(LEAVE_SETTINGS_DESTINATIONS.filter(row=>row.href.startsWith('/admin/leave-config/generate')).map(row=>row.labelKey)).toEqual(['leaveGenerate']);
    for (const path of ['/admin/leave-config/generate', '/admin/leave-config/generate/history']) {
      expect(navigationRouteOwner(path, '', LEAVE_SETTINGS_DESTINATIONS)?.destination.labelKey, path).toBe('leaveGenerate');
      expect(navigationRouteOwner(path, '', node.children)?.destination.labelKey, path).toBe('leaveSettings');
    }
    const row = node.children.find((c) => c.labelKey === 'leaveCredit')!;
    expect(row.href).toBe('/admin/leave-config/leave-credit');
    // 75bdb706 — `ownedSubpaths` was ['/admin/leave-config/leave-credit/rules']. The configuration kept that address, so
    // the row lights on its own path and, since 3f49a779, on the page that adds a credit; never on the configuration.
    expect(row.ownedSubpaths).toEqual(['/admin/leave-config/leave-credit/new']);
    expect(row.exactHref).toBe(true);
    const owner = (path: string) => navigationRouteOwner(path, '', node.children)?.destination.labelKey;
    expect(owner('/admin/leave-config/leave-credit')).toBe('leaveCredit');
    expect(owner('/admin/leave-config/leave-credit/new')).toBe('leaveCredit');
    expect(owner('/admin/leave-config/leave-credit/rules')).toBe('leaveSettings');
    expect(en.nav.leaveCredit).toBe('Replacement Credit');
    const group = LEAVE_CONFIG_MAP.find((g) => g.id === 'leaveCredit')!;
    expect(group.items.map((i) => i.href)).toEqual(['/admin/leave-config/leave-credit']);
    expect(LEAVE_CONFIG_MAP.find((g) => g.id === 'replacementCreditConfig')!.items.map((i) => i.href)).toEqual(['/admin/leave-config/leave-credit/rules']);
  });

  it('both screens are guarded pages on the leaveConfig column; the retired toilPolicy column is gone', () => {
    for (const rel of [CREDITS, RULES]) expect(read(rel)).toContain('await requireAdmin()');
    const leaveConfig = SCREENS.find((s) => s.screenKey === 'leaveConfig')!;
    expect(leaveConfig.routes).toContain('/admin/leave-config/leave-credit');
    expect(leaveConfig.routes).toContain('/admin/leave-config/leave-credit/rules');
    expect(SCREENS.find((s) => s.screenKey === 'toilPolicy')).toBeUndefined();
    expect(REGISTERED_ROUTES.has('/admin/toil')).toBe(false);
  });
});

describe('The menu row is gated on the toil module', () => {
  let b: Base;
  beforeAll(async () => {
    await migrateTestDb();
  });
  afterAll(async () => {
    await closeAll();
  });
  beforeEach(async () => {
    await resetDb();
    b = await seedBase();
  });

  it('the sidebar maps the Leave Credit row to `toil`, and the resolver offers toil only when the tenant has it', async () => {
    expect(MODULE_CODES_WITH_NAV).toContain('toil');
    // The sidebar picks the row out of the leave pack by label key (no href is hardcoded there).
    // The guarded family is Leave Config › Leave Credit and the employee's own Replacement Credit Request; c507f512 took
    // Replacement Credit Details out with its row.
    const sidebar = code(read('lib/navigation/shell-inventory.ts'));
    expect(sidebar).toContain(
      "n.children.filter((c) => c.labelKey === 'leaveCredit' || c.labelKey === 'leaveCreditHistory').map((c) => [c.href, 'toil'] as const)",
    );
    // Every guarded label names a real row of the leave pack, so none is dead text.
    const childKeys = (leavePack.navNodes ?? []).flatMap((n) => n.children.map((c) => c.labelKey));
    expect(childKeys).toContain('leaveCredit');
    expect(childKeys).toContain('leaveCreditHistory');
    expect(childKeys).not.toContain('leaveCreditDetails');

    const off = await entitledCtx(b);
    expect(visibleModuleCodes(off), 'no toil row → the Leave Credit row is hidden').not.toContain('toil');
    await setModule(b.tenantId, 'toil', 'active');
    const on = await entitledCtx(b);
    expect(visibleModuleCodes(on), 'with toil the row is offered').toContain('toil');
  });

  it('/admin/toil has no menu row any more (its attendance row left with the page)', () => {
    const hrefs = [
      ...(attendancePack.navNodes ?? []).flatMap((n) => n.children.map((c) => c.href)),
      ...(attendancePack.navLinks ?? []).map((l) => l.href),
    ];
    expect(hrefs).not.toContain('/admin/toil');
  });
});

describe('The pages gate on the module — with the wind-down exception on Credits', () => {
  it('Credits: notice without the module unless credits are outstanding; Add only with the module', () => {
    const src = read(CREDITS);
    // The list itself, and that its Action column is on the screen: test/earned-credit-table-fits.browser.test.tsx.
    expect(src).toMatch(/<EarnedCreditTable\s+rows=\{register!\.rows\}/);
    expect(src).toContain("const moduleOn = isModuleEnabledOrFalse(s, 'toil');");
    expect(src).toContain('const windDown = !moduleOn && summary.activeAccruals > 0;');
    expect(src).toContain('const showCredits = moduleOn || windDown;');
    expect(src).toMatch(/\{!showCredits \? \(\s*<Card className="p-4" data-testid="leave-credit-module-off">/);
    // + Add Leave Credit is offered only with the module (the service refuses without it regardless).
    // r406 (952129bb) — UPDATED, NOT LOOSENED: the Add dialog is now the employee's Leave Credit form plus an
    // Employee picker. This read `<LeaveCreditAddDialog`; the
    // property — offered only with the module — is the same.
    // 3f49a779 — UPDATED, NOT LOOSENED: that pop-up is a page now, so the button is a link to it, still only with the module.
    // 939767d3 — UPDATED, NOT LOOSENED: Audit History stands beside it, for as long as there are credits to look at.
    expect(src).toMatch(/actions=\{\s*showCredits \? \(\s*<>\s*<AuditHistoryButton [^>]*\/>\s*\{moduleOn && \(\s*<Link href=\{ADD_REPLACEMENT_CREDIT_HREF\}/);
    expect(src.match(/ADD_REPLACEMENT_CREDIT_HREF\}/g), 'one way in').toHaveLength(1);
    expect(src).not.toContain('LeaveCreditAddDialog');
    // The sweeps are on this tab, NOT behind the module.
    expect(src).toContain('<form action={runToilExpiryAction}>');
    // 29246f3d: only while a credit that ends at the year close is left (test/replacement-credit-no-carry-forward-29246f3d.test.ts).
    expect(src).toContain('<form action={closeReplacementLeaveYearAction} data-testid="replacement-leave-year-close">');
  });

  it('Add Replacement Credit: without the module, the same notice before anything is read, and no form', () => {
    const src = read(ADD);
    const gate = src.indexOf("if (!isModuleEnabledOrFalse(s, 'toil'))");
    expect(src.indexOf('await requireAdmin()')).toBeGreaterThan(-1);
    expect(gate).toBeGreaterThan(src.indexOf('await requireAdmin()'));
    expect(src.indexOf('data-testid="leave-credit-module-off"')).toBeGreaterThan(gate);
    for (const later of ['listCompanies(s)', 'listEmployees(s, visibleIds)', '<LeaveCreditGrantForm']) expect(src.indexOf(later), later).toBeGreaterThan(src.indexOf('data-testid="leave-credit-module-off"'));
    expect(REGISTERED_ROUTES.has('/admin/leave-config/leave-credit/new')).toBe(true);
  });

  it('Rules: the policy form only with the module', () => {
    const src = read(RULES);
    // cc6006e7 — UPDATED, NOT LOOSENED: without the module the page returns its notice before anything is read or drawn.
    const gate = src.indexOf("if (!isModuleEnabledOrFalse(s, 'toil'))");
    expect(gate).toBeGreaterThan(-1);
    expect(src.indexOf('data-testid="leave-credit-module-off"')).toBeGreaterThan(gate);
    expect(src.indexOf('listToilPolicies(')).toBeGreaterThan(src.indexOf('data-testid="leave-credit-module-off"'));
    expect(src).toContain('<ReplacementCreditConfiguration');
    expect(read(CONFIGURATION)).toContain('saveReplacementCreditSettingsAction(');
  });
});

// a708233b — "Company rules no longer renders the toil policy form" STOOD HERE. The page is gone: its address only redirects
// (test/company-rules-removed-a708233b.test.ts).

describe('/admin/toil redirects to Leave Credit', () => {
  it('is an unguarded stub that forwards its query string', () => {
    const src = read('app/admin/toil/page.tsx');
    expect(src).toContain("redirect(`/admin/leave-config/leave-credit${qs ? `?${qs}` : ''}`)");
    expect(src).toMatch(/for \(const \[k, v\] of Object\.entries\(sp\)\)/);
    expect(/requireAdmin|scopedAdmin|scopedSession/.test(code(src))).toBe(false);
    // The two sweep actions return to Leave Credit, not to the stub.
    expect(read('app/admin/actions.ts')).toContain("const TOIL_POLICY = '/admin/leave-config/leave-credit';");
  });
});

describe('Leave Adjustments points Replacement Leave at Leave Credit', () => {
  it('the picker leaves the replacement type out, and a note links to Leave Credit', () => {
    // 864b2f2d — the picker is on Add Adjustment, a page of its own; the note is drawn beside it by the form.
    const src = read('app/admin/leave-config/adjustments/new/page.tsx');
    // 3fb1a611 fix pass (D3) — UPDATED, NOT LOOSENED: both halves now apply only while the tenant has Leave
    // Credit (the page's quiet read of `toil`); without it the picker and the page are main's. Rendered on
    // both arms in test/r299-leave-credit-deploy-day.test.ts.
    expect(src).toContain("const leaveCreditLive = isModuleEnabledOrFalse(s, 'toil');");
    expect(src).toContain('const leftToLeaveCredit = (x: (typeof types)[number]) => leaveCreditLive && isReplacementLeaveType(x);');
    expect(src).toContain('const hasReplacementType = types.some(leftToLeaveCredit);');
    expect(src).toContain('const offered = types.filter((x) => !leftToLeaveCredit(x)).map(');
    expect(src).toContain('leaveTypes={offered}');
    expect(src).toContain("href={leaveConfigScreenHref('leaveCredit')}");
    expect(en.admin.leave.adjustmentsReplacementNote).toMatch(/not adjusted here/);
  });
});

describe('My Leave — the Leave Credit request and the Apply form', () => {
  it('the request is presented as a Leave Credit request, names each date’s kind, and states the rule', () => {
    // r389 (ba039150) — UPDATED, NOT LOOSENED. This read `toBe('+ Leave Credit request')`, and the "+" in the
    // VALUE was the defect: the trigger also draws a <Plus> icon, so the button read "+ + Leave Credit
    // request". The icon stays; the value lost its "+" in all six locales (pinned there by
    // test/r389-leave-credit-history.test.ts). The NAME this case is about — "Leave Credit request" — is
    // unchanged.
    // 2af612d5 (decision D2) — the button is on Replacement Credit Request and reads "Apply Credit", and so does the form it opens.
    expect(en.replacementRequest.trigger).toBe('Apply Credit');
    expect(en.replacementRequest.title).toBe('Apply Credit');
    const dialog = read('components/leave/replacement-leave-request-dialog.tsx');
    const table = read('components/leave/leave-credit-request-table.tsx');
    /*
     * cbfa8b0b (r336) — BOTH SENTENCES MOVED, AND THE RULE THEY STATE GOT WIDER.
     *
     * r299 pinned `eligibleDaysNote` ("Only a rest day, off day or public holiday can earn a credit") and
     * a bare `workingDayRefused` ("An ordinary working day cannot earn a credit"). The approved plan for
     * cbfa8b0b put both kinds of claim in one request, so BOTH became false by omission: extended hours
     * past the shift end on an ordinary WORKING day now earn a credit.
     *
     * ⚠️ UPDATED AGAIN BY r343's FIX PASS, AND THE SECOND MOVE IS THE REPORTER'S REVERSAL. The contest on
     * cbfa8b0b replaced the two sections with ONE table whose Day Type is an input, so
     * `sectionA.workingDayRefused` ("This date is a working day. Use Extended ordinary-day work instead.")
     * lost the section it pointed at and lost its renderer with it. What the screen says now, on the row:
     *
     *   · `table.rosterMismatch` — the roster's own answer for that date, whenever the chosen Day Type
     *     disagrees with it. This is the r299 claim ("names the kind of each date worked") at its new home,
     *     and it covers three kinds the old sentence could not: rest day, off day and public holiday were
     *     one claim path, so no section boundary could tell them apart.
     *   · `workingDayRefused` — the ORIGINAL r299 sentence, back in service with a renderer, on an Ordinary
     *     Day row in a company that has not switched extended hours on. That is exactly the case it was
     *     written for, and it is translated in all six locales.
     *
     * The dialog states the wider rule in `description` (it is the shell now; the table is its body), so
     * that half is asserted where it still lives.
     */
    expect(dialog).toContain("t('description')");
    expect(dialog).toContain('<LeaveCreditRequestTable');
    expect(table).toContain("t('table.rosterMismatch'");
    expect(table).toContain("t('workingDayRefused')");
    expect(en.replacementRequest.workingDayRefused).toMatch(/cannot earn a credit/);
    expect(en.replacementRequest.table.rosterMismatch).toMatch(/\{roster\}/);
    // The roster read that feeds the adjudication, wired from the credit screen to the dialog it opens.
    expect(read('app/leave/credit/page.tsx')).toContain('dayFactsAction={leaveCreditDayFactsAction}');
  });

  it('the Apply summary renders Expiring soon when (and only when) the figure is a number', () => {
    const fields = read('components/leave-duration-fields.tsx');
    expect(fields).toContain("{summary.expiringSoon != null && (");
    expect(fields).toContain("t('breakdown.field.expiringSoon')");
    expect(en.leave.breakdown.field.expiringSoon).toBe('Expiring soon');
  });
});
