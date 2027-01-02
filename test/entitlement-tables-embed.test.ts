/**
 * ee6b7c69 — EMBED THE ENTITLEMENT TABLES IN THE ENTITLEMENT STEP.
 *
 * THE SITUATION THIS REPLACES. Step 3 of a leave type, Entitlement, contained no entitlement setting: a
 * caption and an "Open Entitlement tables" link to a separate screen. Everything HR came to set — the
 * days, the service ranges, and who receives them — lived over there, across all 24 leave types at once.
 * Production had (7 Aug 2026) zero entitlement templates and zero eligibility rules, so the step was a
 * signpost and the link led to a blank page.
 *
 * WHAT EACH GROUP OF CASES IS FOR:
 *   §1 The two Cards are ONE definition with TWO mount points, not a copy. A copy is the failure mode
 *      that matters here: two create forms writing the same effective-dated lineage would drift the first
 *      time either was touched, and both would still save.
 *   §2 The scoping itself, which is the only part with real behaviour. An eligibility rule carries NO
 *      leave type — it names a template lineage — so "this type's rules" is derived, and a derivation
 *      that quietly resolved to nothing would show an empty Employee Eligibility list over rules that
 *      exist. Tested against `lib/entitlement-tables-scope.ts` directly rather than by rendering: the
 *      block is a server component importing a 'use server' module and cannot be mounted in vitest.
 *   §3 The step no longer offers the link, and the key that labelled it is gone from all six catalogues.
 *      Companion to test/entitlement-header-actions-removal.test.ts. An orphaned key is what the i18n
 *      ratchet exists to prevent; a live key for a control that cannot render is the same debt.
 *   §4 The deep-link anchor. `LeaveTypeWorkspace` seeds its selection from items[0] and only then applies
 *      #type-<id>, so an embedded Edit link without the anchor works on a soft click (the workspace is
 *      not remounted) and lands on the WRONG leave type on a hard reload. That asymmetry is exactly how a
 *      missing anchor ships, so it is pinned on the source.
 *   §5 A save from the embedded form returns to the step it was typed in. Without this the item's central
 *      promise — "without ever leaving the step" — breaks on the first Save, which redirects to the
 *      standalone screen the embed exists to make unnecessary.
 *
 * DB-free source guard for §1/§3/§4/§5 (the repo convention — see entitlement-header-actions-removal and
 * grade-group-entitlement-relocation): composition and copy are asserted statically, behaviour is not.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { LEAVE_CONFIG_MAP } from '../components/leave-config-map';

import { scopeEntitlementTables } from '../lib/entitlement-tables-scope';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = (rel: string) => readFileSync(root + rel, 'utf8');

const BLOCK = '/app/admin/leave/entitlements/templates/entitlement-tables-block.tsx';
const CORE = '/core/entitlement-template.ts';
/**
 * a6fe37fc ROUND 5 (cutover) — RE-POINTED, NOT DELETED. The standalone Entitlement Tables screen is
 * `/admin/leave-config/entitlement-tables` now; the old address is a redirect stub that mounts nothing,
 * so the file that has to keep mounting the shared block is the new page. ee6b7c69's property is
 * unchanged and is the reason this constant exists: ONE block, two mount points — the standalone screen
 * unfiltered, and each leave type's Entitlement step filtered to that type.
 */
const STANDALONE = '/app/admin/leave-config/entitlement-tables/page.tsx';
/** 10581fd1 — one leave type's own step, a part of that leave type's screen: the second mount point again. */
const STEP = '/app/admin/leave-config/entitlement-tables/leave-type-tables-step.tsx';
const ENTITLEMENTS = '/app/admin/leave-config/types/page.tsx';
/**
 * a6fe37fc ROUND 5 (cutover) — RE-POINTED, NOT DELETED. `components/leave-type-panel.tsx` (3,367 lines)
 * was DELETED with the page that mounted it: the four steps and six sub-steps it carried are the FIVE
 * TABS of `/admin/leave-config/types` (IA §2). The panel became three files, so what this guard reads is
 * their concatenation — the property it pins is about the leave TYPE screen, not about one filename, and
 * pinning it to a file that no longer exists would have taken the guard out rather than moved it.
 */
const PANEL_FILES = ['/app/admin/leave-config/types/page.tsx', '/app/admin/leave-config/types/leave-type-tabs.tsx', '/app/admin/leave-config/types/leave-type-sub-forms.tsx'];
const ACTIONS = '/app/admin/leave/entitlements/templates/actions.ts';

/** COMMENTS ARE NOT CODE (the r134 rule). Every removal here explains itself by NAMING what it removed,
 *  and a bare-substring absence check over raw source would report correct code as wrong. */
const stripComments = (src: string) =>
  src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^[^\n]*?\/\/[^\n]*$/gm, '');

const blockSrc = read(BLOCK);
const coreCode = stripComments(read(CORE));
const standaloneCode = stripComments(read(STANDALONE));
const stepCode = stripComments(read(STEP));
const entitlementsCode = stripComments(read(ENTITLEMENTS));
const panelCode = stripComments(PANEL_FILES.map((f) => read(f)).join('\n'));
const actionsSrc = read(ACTIONS);

const LOCALES = ['en', 'ms', 'ta', 'th', 'vi', 'zh'] as const;
const catalogue = (loc: string) => JSON.parse(read(`/messages/${loc}.json`));

/**
 * 4a310717 — ONE MOUNT POINT. ee6b7c69 put the tables on the leave type as well as on their own screen; the reporter has since
 * found the second copy confusing, and Leave Policy no longer draws it. What this file protects stays: one definition of the
 * tables, no copy of its forms on the leave type's page, and every address keeps the leave type in view.
 */
describe('§1 ee6b7c69 · one definition of the tables, on the Entitlement Table step', () => {
  it('the step mounts the shared block, the leave type page does not, and neither re-declares the forms', () => {
    expect(standaloneCode, 'the page of every leave type must render the shared block').toContain('<EntitlementTablesBlock');
    expect(stepCode, 'the Entitlement Table step must render the shared block').toContain('<EntitlementTablesBlock');
    expect(entitlementsCode, 'the leave type page must not draw the tables a second time').not.toContain('<EntitlementTablesBlock');
    for (const [name, code] of [
      ['the standalone screen', standaloneCode],
      ['the Entitlement Table step', stepCode],
      ['the leave type page', panelCode],
    ] as const) {
      // The two client forms are the parts that could plausibly be copied — they are the editors.
      expect(code, `${name} must not carry its own bands editor`).not.toContain('<EntitlementBandsEditor');
      expect(code, `${name} must not carry its own rule form`).not.toContain('<EligibilityRuleForm');
    }
    // 45febbb2 — the block draws the drawer a table is edited in, and the drawer has the one editor of it.
    expect(stripComments(blockSrc).match(/<TableDrawer\b/g)).toHaveLength(1);
    expect(blockSrc).not.toContain('<EntitlementBandsEditor');
    expect(stripComments(read('/app/admin/leave-config/entitlement-tables/table-drawer.tsx')).match(/<EntitlementBandsEditor\b/g)).toHaveLength(1);
    expect(blockSrc).toContain('<EligibilityRuleForm');
  });

  it('the Entitlement Table step mounts it with NO HARDCODED leave type', () => {
    /**
     * 3a4efe9f (r369) — UPDATED, NOT LOOSENED, AND THE OLD CLAIM IS QUOTED BECAUSE IT IS NO LONGER THE
     * WHOLE TRUTH.
     *
     * What this case used to say, verbatim: "The standalone screen is the 'every leave type side by side'
     * view the plan promised would survive, so it must not acquire a leaveTypeId; the step is the item, so
     * it must pass one." — and its title was "the standalone screen mounts it UNFILTERED".
     *
     * The Entitlement tables tab now carries an OPERATOR-CHOSEN Leave type filter (`?leaveType=<id>`), so
     * "unfiltered" is true of its DEFAULT render and no longer of every render. The decision this case
     * exists to pin is untouched and is restated below in two halves: the standalone mount passes no
     * hardcoded leave type, and with no query parameter it shows every leave type. What the filter added is
     * a reader's choice, which is the precondition for the create-time reach warning — see
     * test/r369-entitlement-type-filter.test.ts for why that sequencing was not optional.
     */
    const standaloneMount = standaloneCode.slice(standaloneCode.indexOf('<EntitlementTablesBlock'));
    const standaloneProps = standaloneMount.slice(0, standaloneMount.indexOf('/>'));
    expect(standaloneProps, 'no HARDCODED leave type on the standalone mount').not.toContain('leaveTypeId');
    // …and the filter it does carry is read from the URL, so the default render is still every type. A prop
    // spelling a literal id here would be the hardcoded filter wearing a different name.
    expect(standaloneProps, 'the filter is a URL parameter, not a constant').toContain('typeFilter={sp.leaveType}');
  });

  it('the reads happen ONCE on the step, and not at all on the leave type page', () => {
    // 4a310717 — the leave type page draws no table, so it reads none (test/a32e894e-leave-type-screens-read-budget.test.ts
    // counts what it does read).
    // 10581fd1 — it asks for the step instead, and only when the address names it.
    expect(entitlementsCode).not.toContain('loadEntitlementTablesData');
    expect(entitlementsCode).toContain("const tables = view === 'tables' ? await leaveTypeTablesDraw(s, type, sp) : null;");
    for (const code of [standaloneCode, stepCode]) expect(code.match(/loadEntitlementTablesData\(/g)).toHaveLength(1);
  });
});

describe('§2 ee6b7c69 · the panel shows its own type’s tables, and its own type’s rules', () => {
  const templates = [
    { lineageId: 'lin-annual-a', leaveTypeId: 'annual', name: 'Annual standard' },
    { lineageId: 'lin-annual-a', leaveTypeId: 'annual', name: 'Annual standard v2' },
    { lineageId: 'lin-annual-b', leaveTypeId: 'annual', name: 'Annual executive' },
    { lineageId: 'lin-sick-a', leaveTypeId: 'sick', name: 'Sick standard' },
  ];
  const rules = [
    { templateLineageId: 'lin-annual-a', name: 'Everyone · annual' },
    { templateLineageId: 'lin-annual-b', name: 'Executives · annual' },
    { templateLineageId: 'lin-sick-a', name: 'Everyone · sick' },
    { templateLineageId: 'lin-orphan', name: 'Points at nothing' },
  ];
  const all = { templates, rules };

  it('templates are filtered on the leave type, EVERY version of them', () => {
    const scoped = scopeEntitlementTables(all, 'annual');
    expect(scoped.templates.map((x) => x.name)).toEqual([
      'Annual standard',
      'Annual standard v2',
      'Annual executive',
    ]);
    // The superseded version is deliberately kept: a closed year was reported against it and the three
    // past-date readers still resolve it. Dropping it here would be a different screen, not a filter.
    expect(scoped.templates).toHaveLength(3);
  });

  it('rules are filtered through the template they point at, because a rule has NO leave type', () => {
    const scoped = scopeEntitlementTables(all, 'annual');
    expect(scoped.rules.map((x) => x.name)).toEqual(['Everyone · annual', 'Executives · annual']);
    // Sick's rule is not annual's, and a rule pointing at a lineage that does not exist belongs to no
    // type — it must not leak into the first panel that happens to render.
    expect(scoped.rules.map((x) => x.name)).not.toContain('Everyone · sick');
    expect(scoped.rules.map((x) => x.name)).not.toContain('Points at nothing');
  });

  it('a type with no tables of its own gets an EMPTY list, not everybody else’s', () => {
    // The state production is actually in today: 24 leave types, zero templates. The failure this guards
    // is the opposite of a missing filter — a filter that silently falls back to "show everything".
    const scoped = scopeEntitlementTables(all, 'unpaid');
    expect(scoped.templates).toEqual([]);
    expect(scoped.rules).toEqual([]);
  });

  it('no leaveTypeId ⇒ everything, untouched — the standalone screen', () => {
    const scoped = scopeEntitlementTables(all, undefined);
    expect(scoped.templates).toHaveLength(4);
    expect(scoped.rules).toHaveLength(4);
  });
});

describe('§3 ee6b7c69 · the Open Entitlement tables link is gone from the step', () => {
  it('the leave type page carries neither the tables nor the old link to them: the step bar is the way there', () => {
    expect(entitlementsCode).not.toContain('entitlementTablesSection');
    expect(panelCode).not.toContain('entitlementTablesSection');
    // The old slot name and the link it wrapped.
    expect(entitlementsCode).not.toContain('entitlementTablesLink');
    expect(panelCode).not.toContain('entitlementTablesLink');
    expect(entitlementsCode).not.toContain("entitlementStep.tablesOpen");
  });

  it('the standalone screen is STILL reachable from the page — the plan promised it survives', () => {
    // Stated positively so a follow-up cleanup that removes the last route to it fails here. It is the
    // only place all 24 leave types' tables can be read side by side.
    // a6fe37fc Round 5 — the standalone screen is `/admin/leave-config/entitlement-tables` now.
    // 10b59703 (r266) — the way in is no longer a header link: the screen is the SECOND TAB of the
    // Entitlements row, and this page renders that row (`<LeaveConfigMap current="leaveTypes" />`).
    // Updated rather than loosened: what is asserted is still that the way in SURVIVES, one click away,
    // resolved through the one list — not a literal that would let the link and the menu disagree.
    const entitlements = LEAVE_CONFIG_MAP.find((g) => g.id === 'entitlements')!;
    expect(entitlements.items.map((i) => i.id)).toContain('entitlementTables');
    expect(entitlements.items.find((i) => i.id === 'entitlementTables')!.href).toBe('/admin/leave-config/entitlement-tables');
    // a32e894e revision 4, 10581fd1 — the steps stand below the leave type's one header; this page mounts both.
    expect(entitlementsCode).toContain('<LeaveTypeScreenHeader');
    expect(entitlementsCode).toContain('steps={await leaveTypeStepsOf(type, view)}');
    expect(entitlementsCode).not.toContain("leaveConfigScreenHref('entitlementTables')");
  });

  it('`tablesOpen` is retired from ALL SIX catalogues, and `tablesHint` still exists', () => {
    for (const loc of LOCALES) {
      const step = catalogue(loc).admin.leave.entitlementStep;
      expect(step.tablesOpen, `${loc}: the orphaned link label must go`).toBeUndefined();
      expect(typeof step.tablesHint, `${loc}: the caption is repointed, not removed`).toBe('string');
      // …and repointed: the caption sits ABOVE the tables now, so it must not still send anyone to a screen.
      expect(step.tablesHint).not.toContain('Entitlement Tables screen');
    }
  });

  it('the new per-type heading exists in all six locales and carries its {type} placeholder', () => {
    for (const loc of LOCALES) {
      const v = catalogue(loc).admin.entitlementTemplates.templatesTitleForType;
      expect(typeof v, `${loc}: templatesTitleForType missing`).toBe('string');
      // An ICU contract: the block calls it WITH a value, so a copy that lost the placeholder would render
      // a heading naming no type at all, silently and behind a 200.
      expect(v, `${loc}: must interpolate the leave type`).toContain('{type}');
    }
  });

  it('typesHelp no longer directs the reader to a separate Entitlement tables screen', () => {
    // The last sentence of the help text under the leave type list. It survived release three unchanged
    // and would have contradicted the screen the moment the tables moved into the step.
    expect(catalogue('en').admin.leave.typesHelp).toContain('<strong>Entitlement</strong> step');
    expect(catalogue('en').admin.leave.typesHelp).not.toContain('on <strong>Entitlement tables</strong>');
  });
});

describe('§4 ee6b7c69 · links in the block keep the leave type in view', () => {
  it('every Edit / Cancel href goes through the one helper, which names the leave type in the address', () => {
    // a32e894e revision 4 — the leave type is named in the QUERY on every Leave Configuration tab (it was a
    // `#type-<id>` fragment on the leave type screen only). These links replace the whole query, so one that did not
    // name it would leave the leave type's screen for the page of every leave type.
    // 3a4efe9f pinned this to `embedded`, because the fragment named a panel only the leave type screen had. The query is
    // read by every tab, so it follows "one leave type is in view" (`scoped`) again; with none in view there is none to keep.
    // 10581fd1 — the step is in the query as well, so the link is the step's own address, from the one helper that writes those.
    expect(blockSrc).toContain(
      "const href = (query: string) => (scoped ? leaveTypeScreenHref(viewTypeId!, 'tables', Object.fromEntries(new URLSearchParams(query))) : query);",
    );
    const hrefs = blockSrc.match(/href=\{[^}]*\}/g) ?? [];
    const paramHrefs = hrefs.filter((h) => h.includes('editTemplate=') || h.includes('editRule=') || h === "href={href('?')}");
    expect(paramHrefs.length, 'Edit and Cancel of a scheme').toBe(2);
    for (const h of paramHrefs) expect(h, `${h} must go through href()`).toContain('href(');
    // 45febbb2 — a table is edited on its leave type's own step: the address is made from the row's leave type, never typed here.
    expect(hrefs.filter((h) => h.includes('editEntitlementTableHref'))).toEqual(['href={editEntitlementTableHref(x.leaveTypeId, x.lineageId)}']);
    expect(blockSrc).toContain('<OpenTable leaveTypeId={x.leaveTypeId} table={x.lineageId}');
  });

  it('and the search params survive on BOTH hosts — edit state is a URL, not client state', () => {
    for (const [name, code] of [
      ['the standalone screen', standaloneCode],
      ['the Entitlements page', entitlementsCode],
    ] as const) {
      expect(code, `${name} must read editTemplate`).toContain('editTemplate');
      expect(code, `${name} must read editRule`).toContain('editRule');
    }
  });
});

describe('§5 ee6b7c69 · a save from the embedded form returns to the step it was typed in', () => {
  it('the embedded mount posts the leave type it is standing in, and only the embedded one', () => {
    expect(blockSrc).toContain("name=\"embeddedLeaveTypeId\"");
    /**
     * Guarded so the standalone screen must NOT post it, or every save there would redirect into a leave
     * type panel the operator never opened.
     *
     * 3a4efe9f (r369) — THE GUARD IS NOW ON `embedded`, and the old claim is quoted rather than dropped.
     * What this line used to require, verbatim:
     *
     *     /const returnField = scoped \? <input type="hidden" name="embeddedLeaveTypeId"/
     *
     * with the comment "Guarded by `scoped`". `scoped` has widened to mean "one leave type is in view",
     * which the Entitlement tables tab now can be via its Leave type filter — and a save typed THERE
     * belongs back on the Entitlement tables tab, not bounced into a leave type panel. So this case's
     * property is untouched and the name it reads has changed to the one that still carries it.
     */
    expect(blockSrc).toMatch(/const returnField = embedded \? <input type="hidden" name="embeddedLeaveTypeId"/);
  });

  it('all seven writes honour it, so none of them can bounce HR onto the standalone screen', () => {
    // Named individually rather than counted: a new action added without the return would be exactly the
    // regression this catches, and a count silently absorbs it. r210 added the two deletes, which are
    // pressed from a ROW on either mount and so need the same return as the other saves. 1472380d: a new table
    // is created without leaving the page at all (./create-actions.ts), so it has no return to get wrong.
    expect(actionsSrc).not.toContain('createEntitlementTemplate(');
    for (const action of [
      'updateEntitlementTemplateAction',
      'retireEntitlementTemplateAction',
      'deleteEntitlementTemplateAction',
      'createEligibilityRuleAction',
      'updateEligibilityRuleAction',
      'retireEligibilityRuleAction',
      'deleteEligibilityRuleAction',
    ]) {
      const start = actionsSrc.indexOf(`export async function ${action}(`);
      expect(start, `${action} must exist`).toBeGreaterThan(-1);
      const body = actionsSrc.slice(start, actionsSrc.indexOf('\n}', start));
      expect(body, `${action} must return through saved()`).toContain('saved(formData,');
      expect(body, `${action} must report failure through refused()`).toContain('refused(formData, e)');
    }
  });

  it('the return is the leave type\'s own screen, not the bare route', () => {
    // Same contract as okEntitlements: the leave type is named beside ?toast= / ?error=, and an empty or malformed id
    // degrades to the bare path.
    const redirects = read('/app/admin/_redirects.ts');
    expect(redirects).toContain('export function failEntitlements');
    const fail = redirects.slice(redirects.indexOf('export function failEntitlements'));
    expect(fail.slice(0, fail.indexOf('\n}'))).toContain("leaveTypeIdFrom(leaveTypeId) ? leaveTypeScreenHref(leaveTypeId, 'type', { error })");
    expect(actionsSrc).toContain('okEntitlements(msg, embedded)');
    expect(actionsSrc).toContain('failEntitlements(e, embedded)');
  });
});

describe('§6 3214cb11 / 813fd22a · the table and the select cannot drift out of order', () => {
  /**
   * The two items are ONE fix, and this section is why they can stay one. The reporter saw the same
   * scrambled order twice — once in "Entitlement tables for Annual Leave (16)", once in the "Choose an
   * entitlement table" select under New eligibility rule. Both are rendered from ONE page-level read,
   * so ordering was fixed at that read; these cases pin the "one read" part, because the moment either
   * surface acquires a sort of its own the two screens start disagreeing and nobody notices until a
   * screenshot arrives. Source-shape assertions across both files — the defect would live in the
   * CONTRACT between them, where a unit test of either half passes throughout (the r190 rule).
   */
  it('the ORDER is decided once, at the read, not in the block', () => {
    expect(coreCode, 'listEntitlementTemplates must apply the shared comparator').toContain(
      '.sort(compareEntitlementTables)',
    );
    expect(coreCode).toContain("from '../lib/entitlement-table-order'");
  });

  it('the select is fed from the SAME list the table renders — no second read, no second sort', () => {
    const code = stripComments(blockSrc);
    // One scope call; the table maps `templates`, the options map `running`, and `running` is a FILTER
    // of `templates` — filter preserves order, so both surfaces inherit the read's order unchanged.
    expect(code.match(/scopeEntitlementTables\(/g)).toHaveLength(1);
    expect(code).toContain('const running = templates.filter((x) => x.validTo == null)');
    expect(code).toContain('const templateOptions = running.map(');
    expect(code).toContain('templates={templateOptions}');
    // Exactly ONE read for the page, and it is in the loader — not in the component that renders the
    // two surfaces, which must compose from the bundle it was handed.
    expect(code.match(/listEntitlementTemplates\(/g)).toHaveLength(1);
    const component = code.slice(code.indexOf('export async function EntitlementTablesBlock('));
    expect(component, 'the component must not re-read the templates').not.toContain(
      'listEntitlementTemplates(',
    );
    // …and must not re-sort either surface.
    for (const forbidden of ['templates.sort(', 'running.sort(', 'templateOptions.sort(']) {
      expect(code, `the block must not re-sort: ${forbidden}`).not.toContain(forbidden);
    }
  });

  it('the scoper preserves the order it is handed — it is a filter, not a re-sort', () => {
    // If this ever became a sort, the two surfaces would still agree with each other but BOTH would
    // disagree with the read, silently reinstating A-to-Z on every screen.
    const templates = [
      { lineageId: 'l1', leaveTypeId: 'annual', name: 'PERMANENT - GRADE H' },
      { lineageId: 'l2', leaveTypeId: 'annual', name: 'CONTRACT - GRADE H' },
      { lineageId: 'l3', leaveTypeId: 'annual', name: 'PART TIMER' },
    ];
    const scoped = scopeEntitlementTables({ templates, rules: [] }, 'annual');
    expect(scoped.templates.map((x) => x.name)).toEqual([
      'PERMANENT - GRADE H',
      'CONTRACT - GRADE H',
      'PART TIMER',
    ]);
  });
});
