/**
 * 296fc027 — Replacement Leave becomes the CONFIGURATION home. (Renamed from
 * test/leave-replacement-placeholder.test.ts, which is why this header starts by explaining what it used
 * to assert.)
 *
 * THIS FILE IS A REWRITE, NOT A DELETION, AND THE DISTINCTION MATTERS. Its previous incarnation pinned
 * app/admin/leave/replacement/page.tsx as a deliberate PLACEHOLDER — no form, no server action, no data
 * access — because 645e67c4's expected_behavior said in terms that no functional components were required
 * at that stage. That was a real decision and the assertions existed to stop it eroding silently. 296fc027
 * is the ticket that reverses it on purpose, so the assertions are reversed on purpose too, in the same
 * commit, rather than being quietly dropped and rediscovered later as an unexplained gap in coverage.
 *
 * TWO of the three original guarantees SURVIVE VERBATIM and are still asserted below:
 *   1. the page stays GUARDED and registered — an empty page was not an excuse to skip the guard, and a
 *      full one certainly is not;
 *   2. its copy still tells the truth about what already exists elsewhere — the page must not read as
 *      though replacement leave were newly invented here, because the engine, the ledger and the two
 *      statutory sweeps are all live and some of them are one screen away.
 * Only guarantee 3 ("it stays a placeholder") is inverted, and it is inverted into its exact opposite: the
 * page must NOW carry the policy form, or the move did not happen.
 *
 * THE OTHER HALF OF THE MOVE IS ASSERTED HERE TOO, and it is the half most likely to be undone by accident:
 * app/admin/toil/page.tsx must KEEP the balance ledger and the two settle-and-expire sweeps, and must keep
 * the WIND-DOWN ARGUMENT that explains why those two are deliberately not entitlement-gated. Somebody
 * tidying up "the page that lost its form" is exactly who would delete that paragraph, and the consequence
 * — a tenant whose module lapses being unable to settle a statutory convert-to-pay obligation it already
 * owes — is invisible until it is a legal problem.
 *
 * Static source assertions rather than a render: this repo's page-level coverage is source scanning (see
 * test/server-client-boundary.test.ts's header for why that is the cheapest thing that can see these
 * classes of defect at all). The BEHAVIOUR of the settings is tested against the database in
 * test/replacement-leave-controls.test.ts.
 */
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { leavePack, LEAVE_SETTINGS_DESTINATIONS } from '../packs/leave';

import { REGISTERED_ROUTES } from '../lib/permissions';
import { REPLACEMENT_CREDIT_SETTING_NAMES } from '../lib/replacement-credit-settings';
import { REQUEST_SELECTION_AXES } from '../lib/replacement-request-selection';

const ROOT = path.resolve(__dirname, '..');
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

/**
 * a6fe37fc ROUND 5 (cutover) — RE-POINTED, NOT DELETED. 296fc027's screen was ABSORBED into Company rules.
 *
 * 3fb1a611 (r299) — RE-POINTED AGAIN, NOT DELETED, and both halves of 296fc027's split moved:
 *   · the EDITOR left Company rules entirely for Leave Config › Leave Credit's Rules tab
 *     (`app/admin/leave-config/leave-credit/rules-tab.tsx`, mounted by that page) — PAGE_REL below;
 *   · the LEDGER summary and the two settlement sweeps left /admin/toil (a redirect stub now) for the same
 *     page's Credits tab — CREDIT_PAGE_REL below, which is also where the guard, the gate and the WIND-DOWN
 *     argument now live.
 * Every property this file guards is about the editor or the sweeps, not the address, so it follows them.
 * What 296fc027 bought by splitting the screens — configuration gated on the module, settlement not — is
 * preserved on ONE screen: the Rules tab and Add require `toil`; the sweeps stay reachable in a wind-down view.
 *
 * cc6006e7 — RE-POINTED, NOT DELETED: the editor is four sections for one company (`rules/configuration.tsx`, mounted by the
 * same page), who may submit is the shared Select Eligible Employees panel, and the saves are `rules/actions.ts`.
 */
const PAGE_REL = 'app/admin/leave-config/leave-credit/rules/configuration.tsx';
const ACTIONS_REL = 'app/admin/leave-config/leave-credit/rules/actions.ts';
const SELECTION_REL = 'app/admin/leave-config/leave-credit/rules/request-selection.tsx';
const RULES_PAGE_REL = 'app/admin/leave-config/leave-credit/rules/page.tsx';
const CREDIT_PAGE_REL = 'app/admin/leave-config/leave-credit/page.tsx';
const COMPANY_RULES_REL = 'app/admin/leave-config/company-rules/page.tsx';
const TOIL_REL = 'app/admin/toil/page.tsx';
const LOCALES = ['en', 'ms', 'ta', 'th', 'vi', 'zh'] as const;

type Dict = Record<string, unknown>;
const load = (loc: string): Dict => JSON.parse(read(`messages/${loc}.json`));
const getPath = (obj: Dict, dotted: string): unknown =>
  dotted.split('.').reduce<unknown>((o, k) => (o && typeof o === 'object' ? (o as Dict)[k] : undefined), obj);

describe('296fc027 · Replacement Leave configuration page', () => {
  // ── The two guarantees carried over from the placeholder test ──────────────────────────────────────
  it('is still guarded by requireAdmin and still registered in the permission map', () => {
    // 3fb1a611 — the form is a component; the Rules tab's PAGE mounts it and carries the guard and the route.
    expect(read(RULES_PAGE_REL)).toContain('requireAdmin()');
    // cc6006e7 — every action of the page asks for itself: one is a POST away from being called directly.
    const actions = read(ACTIONS_REL);
    expect(actions.match(/^export async function /gm)).toHaveLength(7);
    expect(actions.match(/const s = await requireAdmin\(\);/g)).toHaveLength(7);
    expect(read(RULES_PAGE_REL)).toContain('<ReplacementCreditConfiguration');
    expect(REGISTERED_ROUTES.has('/admin/leave-config/leave-credit/rules')).toBe(true);
    expect(REGISTERED_ROUTES.has('/admin/leave-config/leave-credit')).toBe(true);
    // The old address is a stub with no guard, which is why it left the registry with its page.
    expect(REGISTERED_ROUTES.has('/admin/leave/replacement')).toBe(false);
    const stub = read('app/admin/leave/replacement/page.tsx');
    expect(stub).toContain('redirect(');
    expect(stub).toContain('/admin/leave-config/leave-credit/rules');
  });

  it('3fb1a611 / 75bdb706 — the two halves 296fc027 split are two screens (HR list, Settings card), and the split in GATING survives', () => {
    // 296fc027 split CONFIGURATION from the ledger + settlement sweeps and gated them differently on purpose.
    // 3fb1a611 put both under Leave Credit as two tabs; 75bdb706 made the rules a Leave > Settings card. The difference
    // survives both: the configuration draws its form only when the module is on; the credits list (sweeps) also opens
    // in a wind-down view.
    expect(REGISTERED_ROUTES.has('/admin/leave-config/leave-credit')).toBe(true);
    expect(REGISTERED_ROUTES.has('/admin/leave-config/leave-credit/rules')).toBe(true);
    expect(REGISTERED_ROUTES.has('/admin/toil'), '/admin/toil is a redirect stub now').toBe(false);
    expect(read(RULES_PAGE_REL)).toContain("if (!isModuleEnabledOrFalse(s, 'toil'))");
    expect(read(CREDIT_PAGE_REL)).toContain('const windDown = !moduleOn && summary.activeAccruals > 0;');
  });

  it('retains Company rules in the approved Settings destination set and leaves one menu owner', () => {
    const node = leavePack.navNodes!.find(n => n.group === 'admin')!;
    expect(node.children.map(c => c.href)).toEqual([
      // 67ecc50f — Leave Data Import left the HR group for the last Settings card.
      '/admin/leave-config/adjustments',
      '/admin/leave-config/leave-credit', '/leave/employee-balances',
      // 73772a36 (revision 3) — Leave Management is a Leave > HR row directly after Employee Leave Inquiry.
      '/admin/leave-config/leave-management',
      // 60c7dca0 — Leave › HR: Request on Behalf and Approve on Behalf, after Leave Management and before Settings.
      '/leave/on-behalf/request', '/leave/on-behalf/approve',
      '/admin/leave-config/settings',
    ]);
    // 50d9b809 — Shared Leave Groups is a Settings card directly after Entitlements.
    expect(LEAVE_SETTINGS_DESTINATIONS.map(c => c.href)).toEqual([
      '/admin/leave-config/types', '/admin/leave-config/shared-groups', '/admin/leave-config/balance-health',
      '/admin/leave-config/generate', '/admin/leave-config/earned-accrual',
      '/admin/leave-config/approval-chains', '/admin/leave-config/company-rules',
      '/admin/leave-config/special-setting',
      // f03e1456 — Leave Reasons, after Special Setting.
      '/admin/leave-config/reasons',
      // 75bdb706 — Replacement Credit Configuration, after Leave Reasons.
      '/admin/leave-config/leave-credit/rules',
      // 73772a36 (revision 3) — Leave Management left the Settings cards for Leave > HR.
      // 67ecc50f — Leave Data Import, the last Settings card (91a2a986: Import Leave History).
      '/admin/leave-config/data-import',
      // 623cd002 — Import Carry Forward, now the last Settings card.
      '/admin/leave-config/bf-import',
    ]);
    // The approved consolidation changes menu placement, keeping the existing guarded route.
    expect(REGISTERED_ROUTES.has('/admin/leave-config/company-rules')).toBe(true);
    expect(node.children.filter(c => c.ownedSubpaths?.includes('/admin/leave-config/company-rules')).map(c => c.href))
      .toEqual(['/admin/leave-config/settings']);
  });

  it('the page no longer marks itself as an active tab — there is no strip to be active in', () => {
    expect(read(PAGE_REL)).not.toContain('LeaveTabs');
    expect(read(RULES_PAGE_REL)).not.toContain('LeaveTabs');
  });

  // ── The guarantee that INVERTS: it is no longer a placeholder ──────────────────────────────────────
  it('is NO LONGER a placeholder — it carries the settings and saves them', () => {
    expect(read(PAGE_REL)).toContain('saveReplacementCreditSettingsAction(');
    expect(read(RULES_PAGE_REL)).toContain('listToilPolicies');
  });

  it('3fb1a611 — Company rules carries NONE of it any more (moved, not re-gated)', () => {
    // The setting the reporter asked to remove from Company rules (8a494721) stays removed from Company rules.
    // Checked against CODE with comments stripped: the page's header explains where the section went, by name.
    const src = read(COMPANY_RULES_REL).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    expect(src).not.toContain('ReplacementCreditConfiguration');
    expect(src).not.toContain('ReplacementCreditSettingsAction');
    expect(src).not.toContain('listToilPolicies');
    expect(src).not.toContain('accrualLive');
  });

  it('carries every one of the four new settings the request names', () => {
    const src = read(PAGE_REL);
    // The employee-request switch.
    expect(src).toContain("checkbox('employeeRequestEnabled'");
    // The expiry period as a number PLUS a unit. Every setting is sent on every save from one list (lib/
    // replacement-credit-settings.ts), so the count that is not on screen is sent as stored; what the page really sends is
    // driven in test/replacement-credit-configuration-cc6006e7.dom.test.tsx.
    expect(src).toContain("select('expiryUnit'");
    expect(REPLACEMENT_CREDIT_SETTING_NAMES).toEqual(expect.arrayContaining(['expiryUnit', 'expiryDays', 'expiryMonths']));
    // 3fb1a611 — Replacement Leave From is not on the page (see the next case for why that is safe).
    expect(src).not.toContain("'replacementLeaveFrom'");
    // Who may submit: the shared panel.
    expect(src).toContain('<RequestSelectionButtons');
    expect(read(SELECTION_REL)).toContain('<EmployeeSelectionDrawer');
  });

  // 3fb1a611 (r299) — `SAYS ON SCREEN that Replacement Leave From is recorded only` STOOD HERE. The screen said
  // so because the setting changed nothing; the approved plan (gap 6) drops the control instead of captioning
  // it. UPDATED, NOT DELETED: the property that mattered — an administrator is never misled by this setting,
  // and a stored value is never silently changed — is asserted in its new form.
  it('3fb1a611 — Replacement Leave From is off the screen, and a save no longer resets what is stored', () => {
    // Absent from the page's list of settings ⇒ never sent ⇒ not written by setToilPolicy's upsert.
    expect(REPLACEMENT_CREDIT_SETTING_NAMES).not.toContain('replacementLeaveFrom');
    expect(read('core/toil.ts')).toContain("replacementLeaveFrom: p.replacementLeaveFrom ?? before?.replacementLeaveFrom ?? 'overtime',");
  });

  // 1cf5b37c INVERTED THIS TEST, and the inversion was the item. It used to assert that every control
  // was disabled and no Save rendered without the add-on — which is exactly what made the reporter read
  // a finished screen as an unfinished placeholder. So the screen became always editable for an admin,
  // with an amber notice above it saying the module was not on.
  //
  // ⚠️ r281 (8a494721) — INVERTED AGAIN, DELIBERATELY, AND THE GUARD IS UPDATED RATHER THAN DELETED
  // BECAUSE IT PINS A DECISION BEING REVERSED. 1cf5b37c's distinction is real — editing configuration
  // cannot bank a day — and its conclusion is what changed. The reporter took the invitation the notice
  // printed and spent several days in August filling in five scopes and six named employees against a
  // module this tenant does not have; nothing was banked and nothing could have been. A notice above a
  // live form is not a gate, it is a caption on a trap. So the section is not built at all for a tenant
  // without the module, the same way the Claims screens are not.
  //
  // THREE HALVES, ASSERTED SEPARATELY, because each can be undone on its own:
  it('r281 — the whole replacement section is gated on the entitlement, not just a banner above it', () => {
    // 3fb1a611 — RE-POINTED. The PAGE reads the entitlement and returns its notice before it reads or draws anything
    // else (cc6006e7). The service refuses too (setToilPolicy is gated again).
    const page = read(RULES_PAGE_REL);
    const gate = page.indexOf("if (!isModuleEnabledOrFalse(s, 'toil'))");
    expect(gate, 'the entitlement must still be read').toBeGreaterThan(-1);
    expect(page.indexOf('<ReplacementCreditConfiguration'), 'the settings are drawn only with the module').toBeGreaterThan(gate);
    expect(read('core/toil.ts')).toContain("assertModuleEnabled(ctx, 'toil');");
    // Nothing is DISABLED, which is 1cf5b37c's surviving half: for the tenant that HAS the module the
    // screen is fully editable, exactly as that round made it. Gated is not disabled.
    const src = read(PAGE_REL);
    expect(src, 'no control may be disabled by the entitlement').not.toContain('disabled={!');
    expect(src, 'Save renders unconditionally within the section').toContain('<button type="submit" className={btnPrimary}');
  });

  it('r281 — the "set it up here anyway" notice is gone, and its key with it', () => {
    // The banner only ever rendered when the module was ABSENT, which is precisely when there is now
    // nothing on the page to caption; and its wording ("you can set it up here now — the settings take
    // effect as soon as the add-on is switched on") was the invitation itself. There is no reachable
    // middle state to keep it for: `isModuleEnabled` answers from the tenant's entitlement snapshot, and
    // a lapsed module is absent from it rather than present-and-expired.
    const src = read(PAGE_REL);
    expect(src).not.toContain("tr('moduleOff')");
    expect(read(COMPANY_RULES_REL)).not.toContain("tr('moduleOff')");
    for (const loc of LOCALES) {
      expect(
        getPath(load(loc), 'admin.replacementLeave.moduleOff'),
        `${loc}: the banner key must be pruned with its only reader`,
      ).toBeUndefined();
      // ⚠️ A DIFFERENT KEY WITH THE SAME LEAF NAME STAYS: /admin/toil's own notice, on the screen that
      // keeps the ledger and both settlement sweeps ungated. Deleting by leaf name would have taken it.
      expect(typeof getPath(load(loc), 'admin.toilPolicy.moduleOff'), `${loc}: /admin/toil's notice`).toBe('string');
    }
  });

  it('r281 — the ENGINE is untouched: this is a tenant answer, not a deletion', () => {
    // The plan promises the feature is not removed from the product, only from this tenant's screens,
    // and that it is reversible on the day the add-on is bought. That promise is about files, so it is
    // asserted over files. This deployment serves more than one tenant on shared code.
    for (const kept of [
      'core/toil.ts',
      'core/replacement-request.ts',
      'core/replacement-eligibility.ts',
      'docs/adr/0033-leave-in-lieu-toil.md',
    ]) {
      expect(fs.existsSync(path.join(ROOT, kept)), `${kept} must survive — the engine is not deleted`).toBe(true);
    }
    // …and the configuration surface is GATED, not deleted: every control is still in this file, ready
    // for the tenant that has the module.
    const src = read(PAGE_REL);
    expect(src).toContain('<RequestSelectionButtons');
    expect(src).toContain('saveReplacementCreditSettingsAction(');
  });

  it('no longer cross-links to the legacy Time Off In Lieu page', () => {
    const src = read(PAGE_REL) + read(CREDIT_PAGE_REL);
    // The reporter asked for this submenu to be self-contained. The link the OTHER way still exists and
    // is asserted below — removing it would strand an admin on the legacy page.
    expect(src).not.toContain('href="/admin/toil"');
  });

  // ── The half of the move that is easiest to undo by accident ───────────────────────────────────────
  // 3fb1a611 — THE LEDGER AND THE SWEEPS MOVED to Leave Credit's Credits tab; /admin/toil redirects there.
  it('the Leave Credit page KEEPS the ledger and both settlement sweeps (moved from Time Off In Lieu)', () => {
    const src = read(CREDIT_PAGE_REL);
    expect(src).toContain('replacementLeaveSummary');
    expect(src).toContain('runToilExpiryAction');
    expect(src).toContain('closeReplacementLeaveYearAction');
    expect(read(TOIL_REL)).toContain("redirect(`/admin/leave-config/leave-credit");
  });

  it('neither the Leave Credit page body nor the /admin/toil stub carries the policy editor itself', () => {
    for (const rel of [TOIL_REL, CREDIT_PAGE_REL]) {
      const src = read(rel);
      expect(src).not.toContain('ReplacementCreditSettingsAction');
      expect(src).not.toContain("'accrualBasis'");
      expect(src).not.toContain("'allowFirstScheduleEligible'");
    }
  });

  it('the WIND-DOWN ARGUMENT survives intact, on the page that now holds the sweeps', () => {
    // The two sweeps are deliberately NOT entitlement-gated: a lapsed module must not strand a settlement
    // the employer already owes, and for a First-Schedule-eligible employee that debt is statutory. The
    // page is their only caller (there is no cron), so if this reasoning is deleted the next editor has
    // no way to know that re-gating the UI silently re-gates the obligation.
    const src = read(CREDIT_PAGE_REL);
    expect(src).toMatch(/wind-down|wind down/i);
    expect(src).toMatch(/statutory/i);
    expect(src).toMatch(/not entitlement-gated/i);
    // windDown is the mechanism (3fb1a611; it was showSettlement on /admin/toil): an outstanding liability
    // keeps the Credits tab — movements, summary, sweeps — reachable even with the module off.
    expect(src).toContain('const windDown = !moduleOn && summary.activeAccruals > 0;');
    expect(src).toContain('const showCredits = moduleOn || windDown;');
  });

  // 1cf5b37c MADE THIS ONE-DIRECTIONAL, deliberately. The reporter asked for the Leave Config submenu
  // to be self-contained and told us to leave the legacy module alone, so the link from the new screen
  // to /admin/toil is gone. The link the other way MUST survive: an admin who lands on the legacy page
  // still has to be told where configuration went, which is the half that stops a move reading as a
  // deletion. Asserting the removal here as well as in the 1cf5b37c block above is deliberate — this is
  // the test that would otherwise be "fixed" by putting the link back.
  it('the legacy page still sends the administrator HERE, and this page no longer links back', () => {
    // The link moved WITH the screen (a6fe37fc Round 5). 3fb1a611 — the legacy page does more than link now:
    // it IS a redirect to the screen that holds both its ledger and the configuration.
    expect(read(TOIL_REL)).toContain("redirect(`/admin/leave-config/leave-credit");
    expect(read(PAGE_REL)).not.toContain('href="/admin/toil"');
    expect(read(CREDIT_PAGE_REL)).not.toContain('href="/admin/toil"');
  });

  // ── 20e759a0 · the company filter's two easiest mistakes ───────────────────────────────────────────
  // The filter's BEHAVIOUR is tested for real in test/replacement-leave-controls.test.ts (the resolver
  // and the save round-trip). These two are source assertions because what they guard is a swap a tidy-up
  // would make on sight, and neither swap changes a type, breaks a build, or fails any behavioural test.
  it('narrows this page WITHOUT touching the global company-scope cookie', () => {
    // 2af612d5 — which companies the page offers is worked out beside the link that opens it, so the two cannot disagree.
    const src = read(PAGE_REL) + read(RULES_PAGE_REL) + read('lib/replacement-credit-config-access.ts');
    // The selection is a URL parameter. `getScopeIds` is still read — it stays the OUTER bound — but the
    // page must never WRITE `company_scope`, which would silently re-scope Roster, Payroll and the rest.
    // 29246f3d stage 2: the configuration page takes one company or several from the address.
    expect(src).toContain('resolveCompaniesFilter');
    expect(src, 'the global scope is still the outer bound').toContain('getScopeIds');
    // Matched against CODE with comments stripped, for the same reason the `.raw` test below does it: the
    // page explains this trap in a comment that NAMES the cookie, and a naive negative match would force
    // the next author to delete the warning to make the test pass — precisely backwards.
    const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    expect(code, 'writing the global scope cookie from this page re-scopes every other screen').not.toContain(
      'company_scope',
    );
  });

  // cc6006e7 — the case that stood here kept OTHER companies on offer in "who may submit". The approved plan (point 5) takes
  // Company out of that choice: the settings are one company's, and naming another one only shut everybody out. A value of
  // that kind saved earlier stays in force until HR saves a new choice, with a note (REPLACEMENT_REQUEST legacy cases in
  // test/replacement-credit-eligibility-cc6006e7.test.ts).
  it('who may submit offers no Company filter, and the panel is given only this company', () => {
    expect(REQUEST_SELECTION_AXES).not.toContain('companyIds');
    expect(REQUEST_SELECTION_AXES).toEqual([
      'businessUnitIds', 'departmentIds', 'orgDivision', 'orgSection', 'gradeIds', 'positionIds',
      'employmentTypes', 'employmentCategory', 'employmentStatuses', 'orgRegion', 'workLocationIds',
    ]);
    expect(read(RULES_PAGE_REL)).toContain('const companyIds = [companyId];');
  });

  // ── The boundary that took a page down three rounds ago ────────────────────────────────────────────
  it('the configuration receives only SERIALISABLE props from the server page', () => {
    // test/server-client-boundary.test.ts is the general guard; this is the specific one: the failure mode (a `t` closure)
    // throws at RENDER where neither tsc nor next build can see it.
    const page = read(RULES_PAGE_REL);
    const jsx = page.slice(page.indexOf('<ReplacementCreditConfiguration'));
    const el = jsx.slice(0, jsx.indexOf('\n  );'));
    expect(el.length).toBeGreaterThan(200);
    // 29246f3d stage 2 — what the two pages are both given, spread into each.
    const frame = page.slice(page.indexOf('const frame = {'), page.indexOf('const policy = policyOf.get(company.id)!;'));
    expect(frame).toContain('<ReplacementCreditSeveralCompanies');
    expect(frame).not.toMatch(/(?:=\{|: )\s*(?:\(\w*\) =>|function)/);
    expect(frame).not.toMatch(/(?:=\{|: )t[A-Z]?[a-zA-Z]*[},]/);
    expect(el).not.toMatch(/=\{\s*\(/); // no arrow-function prop
    expect(el).not.toMatch(/=\{\s*function/);
    expect(el).not.toMatch(/=\{t[A-Z]?[a-zA-Z]*\}/);
    // And no browser file pulls a service into the client bundle: types only (drizzle in a client bundle, ADR-0080 drift).
    for (const rel of [PAGE_REL, SELECTION_REL, ...['setting-fields.tsx', 'several-companies.tsx'].map((f) => `app/admin/leave-config/leave-credit/rules/${f}`), 'components/employee-selection-drawer.tsx']) {
      expect(read(rel), rel).not.toMatch(/^import \{[^}]*\} from '@\/(core|packs)\//m);
    }
  });

  // ── Copy ───────────────────────────────────────────────────────────────────────────────────────────
  it('every locale has the configuration screen strings', () => {
    const keys = [
      // 645e67c4 — moved out of admin.leaveTabs with the strip's retirement.
      'nav.leaveReplacement',
      // 3fb1a611 — the screen that holds the editor and the sweeps now.
      'nav.leaveCredit',
      'admin.leaveConfigMap.item.leaveCreditRules',
      'admin.leaveCredit.rulesIntro',
      'admin.leaveCredit.windDown',
      'admin.replacementLeave.enabledLabel',
      'admin.replacementLeave.employeeRequestLabel',
      'admin.replacementLeave.eligibilityTitle',
      'admin.replacementLeave.expiryTitle',
      'admin.replacementLeave.expiryUnitDays',
      'admin.replacementLeave.expiryUnitMonths',
      'admin.replacementLeave.expiryHint',
      'admin.replacementLeave.leaveFrom',
      'admin.replacementCreditConfig.requestsTitle',
      'admin.replacementCreditConfig.requestsSwitch',
      'admin.replacementCreditConfig.requestsSwitchHint',
      'admin.replacementCreditConfig.selectButton',
      'admin.replacementCreditConfig.stopBody',
      // 1cf5b37c — ledgerMovedNote / ledgerMovedLink are GONE. They keyed the cross-link from this
      // screen to the legacy /admin/toil page, and the reporter asked for this submenu to be
      // self-contained. The link on /admin/toil pointing HERE stays (admin.toilPolicy.configMoved*
      // below), because an admin who lands on the legacy page still needs to be told where
      // configuration went — the removal was one-directional on purpose.
      'admin.toilPolicy.configMovedTitle',
      'admin.toilPolicy.configMovedHint',
      'admin.toilPolicy.configMovedLink',
    ];
    const missing: string[] = [];
    for (const loc of LOCALES) {
      const d = load(loc);
      for (const k of keys) {
        const v = getPath(d, k);
        if (typeof v !== 'string' || v.trim() === '') missing.push(`${loc}:${k}`);
      }
    }
    expect(missing, `blank or absent: ${missing.join(', ')}`).toEqual([]);
  });

  it('the employee-request switch copy states the OFF behaviour, which is the enforced one', () => {
    // "When this is off, employees do not see the button AND cannot submit" is a promise about the
    // SERVER, not the UI. If the copy weakens to "the button is hidden", the guarantee has drifted.
    const hint = String(getPath(load('en'), 'admin.replacementCreditConfig.requestsSwitchHint'));
    expect(hint).toMatch(/cannot send a request/i);
  });
});
