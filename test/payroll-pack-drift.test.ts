/**
 * Payroll pack drift guard (ADR-0080 D9/D11 criterion 4, retrofit ladder rung 7 — THE FINAL RETROFIT,
 * the money path).
 *
 * Rule: files outside the payroll pack surface never import the pack's implementation modules
 * (`core/payroll`, `core/payroll-*`, `core/pay-components`, `core/pay-rule`, `core/pay-rule-ai`,
 * `core/cp38`, `core/ea-override`, `core/tax-relief`, `core/loans`, `core/loans-compute`,
 * `core/statutory-authority`) directly — they import the facade, `packs/payroll/service`. The
 * always-allowed importers are the pack surface itself: the `packs/payroll/` wiring + facade, the
 * twenty implementation files (they import each other), and the pack's own routes (the payroll
 * workbench + admin config screens + the reprocess job runner + the /me payslip/tax-relief ESS
 * screens). test/ is never scanned — payroll tests exercise the implementation directly by design.
 *
 * `core/comp.ts` is NOT a boundary here: compensation is jurisdiction-neutral employment SPINE
 * (read by 10+ modules, set on hire/promote/movement — ADR-0080's rung-4/rung-6 spine test), so
 * importing it is not a payroll-boundary crossing. See packs/payroll/index.ts.
 *
 * Ratchet semantics on the seeded allowlist (test/pack-drift-allowlist.json "payroll", audited
 * 2026-07-24): the list may only SHRINK. Every entry is kernel-contract debt (D9) — a legitimate
 * cross-module consumer (the cross-pack edges: the performance comp-enactment bonus seam, the
 * attendance allowance-transfer seam, the claims batch-window vocabulary read; pay date-math/release
 * spine vocabulary; reporting / ESS / admin spine readers; personnel-admin profile surfaces; client
 * widgets that cannot use the server facade; provisioning/seed/scripts) that gets a narrow kernel
 * contract, a client-safe pack entry, or a spine-vocabulary move at a later rung; the who/why table
 * lives in packs/payroll/index.ts. A new importer outside the list fails; an entry whose file stopped
 * importing fails until it is removed.
 *
 * The pack has TWENTY boundary modules, not one directory (physical file moves are optional per D11),
 * so the rung-1 helper runs once per module and the results are unioned against the single shared
 * allowlist (same shape as test/leave-pack-drift.test.ts).
 */
import { fileURLToPath } from 'node:url';
import {mkdtempSync,mkdirSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import { describe, expect, it } from 'vitest';
import { runImportRatchet } from './helpers/import-ratchet';
import allowlists from './pack-drift-allowlist.json';

const ADR = 'docs/adr/0080-country-packs-as-installable-modules.md';
const root = fileURLToPath(new URL('..', import.meta.url));

/** The pack's implementation modules (extensionless, as import specifiers resolve them). */
const BOUNDARIES = [
  'core/payroll',
  'core/payroll-employment-eligibility',
  // 2ef69d1e — Back Pay (Arrears). A payroll implementation file like its neighbours: it is declared by
  // the pack (satelliteTables back_pay_run / back_pay_line), routed under app/payroll/, and re-exported
  // by the facade. Listed BOTH here and in ALWAYS_ALLOWED so the guard treats it exactly as it treats
  // core/payroll-individual-txn.ts — outsiders may not import it, insiders may.
  'core/back-pay',
  // r424 (50ed39e1) — the closed-run read the clocking import refuses days on. Payroll implementation, kept
  // out of core/payroll.ts (pinned byte-identical by r415); listed here AND in ALWAYS_ALLOWED like back-pay.
  'core/payroll-closed-runs',
  // Board 6c833a14 — Payroll Exclusion's owner: payroll implementation, consumed through the facade.
  'core/payroll-exclusion',
  // Board 34beedcd — Payroll Exclusion's set-based Add (many employees at once), beside its owner.
  'core/payroll-exclusion-bulk',
  // Board 6e7d2d2f — Payroll Transaction Submission and its transfer job: payroll implementation, consumed through the facade.
  'core/payroll-txn-submission',
  'core/payroll-txn-submission-config',
  'core/payroll-txn-submission-transfer',
  'core/payroll-leave',
  'core/payroll-attendance-allowance',
  // The approved formula-OT pricing/transfer implementation is exported by the Payroll facade.
  // BOTH declarations matter: authorize its sibling imports AND guard outsiders from importing it.
  'core/payroll-overtime-pattern',
  'core/payroll-cycle',
  'core/payroll-config',
  'core/payroll-policy',
  'core/payroll-policy-config',
  'core/payroll-individual-txn',
  // Pack-local entry pricing is private too; outside callers still use the service facade.
  'packs/payroll/individual-calculation',
  // Board e51a0471 — the monthly overtime limit: the split and the pay item owner, consumed through the facade.
  'packs/payroll/overtime-limit',
  'packs/payroll/overtime-excess-pay-items',
  'core/payroll-run-group',
  'core/payroll-view',
  'core/payroll-readiness',
  'core/payroll-history-import',
  // Immutable import/correction owner: guard its external callers as well as its sibling imports.
  'core/payroll-history-revisions',
  // Canonical history maintenance/tax owners; not outside-consumer debt exceptions.
  'core/payroll-history-maintenance-plan',
  'core/payroll-history-maintenance-read',
  'core/payroll-history-maintenance-state',
  'core/payroll-history-maintenance',
  'core/payroll-history-native-baseline',
  'core/payroll-import-tax-source',
  'core/payroll-tax-basis-read',
  'core/payroll-tax-basis',
  'core/payroll-tax-basis-group',
  'core/payroll-draft-tax-readiness',
  // 016276b7 — the processing chunk's income-tax holds and their durable read; payroll implementation.
  'core/payroll-tax-holds',
  // 4ce2c481 — the group tax opening (other group companies' earlier months as a previous-employer opening).
  'core/payroll-group-tax-opening',
  'core/payroll-permissions-admin',
  'core/pay-components',
  'core/pay-formula',
  'core/pay-formula-personnel',
  'core/pay-formula-runtime',
  // Board db45b286 — the two ORP totals outside a payroll run, read by the pack's own entry, import and preview owners.
  'core/payroll-orp-totals',
  'core/payroll-formula-inputs',
  'core/pay-rule',
  'core/pay-rule-ai',
  'core/cp38',
  'core/ea-override',
  'core/tax-relief',
  'core/loans',
  'core/loans-compute',
  'core/statutory-authority',
];

/** The pack surface (see packs/payroll/index.ts header): wiring/facade, implementation, routes. */
const ALWAYS_ALLOWED = [
  'packs/payroll/', // the pack itself: wiring (index.ts) + service facade
  'core/payroll-employment-eligibility.ts',
  'core/payroll.ts', // implementation files import each other freely
  'core/payroll-attendance-allowance.ts',
  'core/payroll-overtime-pattern.ts',
  'core/back-pay.ts', // 2ef69d1e — Back Pay (Arrears); see the BOUNDARIES note above
  'core/payroll-closed-runs.ts', // r424 — see the BOUNDARIES note above
  'core/payroll-exclusion.ts', // Board 6c833a14 — see the BOUNDARIES note above
  'core/payroll-exclusion-bulk.ts', // Board 34beedcd — see the BOUNDARIES note above
  'core/payroll-txn-submission.ts', // Board 6e7d2d2f — see the BOUNDARIES note above
  'core/payroll-txn-submission-config.ts', // Board 6e7d2d2f — its access configurations; see the BOUNDARIES note above
  'core/payroll-txn-submission-transfer.ts', // Board 6e7d2d2f — see the BOUNDARIES note above
  'core/payroll-leave.ts',
  'core/payroll-cycle.ts',
  'core/payroll-config.ts',
  'core/payroll-policy.ts',
  'core/payroll-policy-config.ts',
  'core/payroll-individual-txn.ts',
  'core/payroll-run-group.ts',
  'core/payroll-view.ts',
  'core/payroll-readiness.ts',
  'core/payroll-history-import.ts',
  'core/payroll-history-revisions.ts',
  'core/payroll-history-maintenance-plan.ts',
  'core/payroll-history-maintenance-read.ts',
  'core/payroll-history-maintenance-state.ts',
  'core/payroll-history-maintenance.ts',
  'core/payroll-history-native-baseline.ts',
  'core/payroll-import-tax-source.ts',
  'core/payroll-tax-basis-read.ts',
  'core/payroll-tax-basis.ts',
  // The payroll pack's own handlers on the shared bulk-job kernel (owner bulk-job decisions, 10 Nov 2026): processing
  // (078caace2), history upload/revert (dd6326b7e) and selective reprocess (2304b7d65). Pack implementation, so they
  // import their siblings like core/payroll-run-group.ts does; the kernel registry and outsiders do not gain access.
  'core/payroll-processing-job.ts',
  'core/payroll-history-job.ts',
  'core/payroll-reprocess-job.ts',
  'core/payroll-tax-basis-group.ts',
  'core/payroll-draft-tax-readiness.ts',
  // a1a80747 — the Payroll Process list's stored outstanding answer and its refresh job (pack implementation).
  'core/payroll-run-outstanding.ts',
  'core/payroll-tax-holds.ts',
  'core/payroll-group-tax-opening.ts',
  'core/payroll-permissions-admin.ts',
  'core/pay-components.ts',
  'core/pay-formula.ts',
  'core/pay-formula-personnel.ts',
  'core/pay-formula-runtime.ts',
  'core/payroll-orp-totals.ts', // Board db45b286 — see the BOUNDARIES note above
  'core/payroll-formula-inputs.ts',
  'core/pay-rule.ts',
  // 948d1662 — which Pay Items an Overtime Settings range may post to (pack implementation over pay-rule; outsiders use the service).
  'core/overtime-pattern-pay-item.ts',
  'core/pay-rule-ai.ts',
  'core/cp38.ts',
  'core/ea-override.ts',
  'core/tax-relief.ts',
  'core/loans.ts',
  'core/loans-compute.ts',
  'core/statutory-authority.ts',
  'app/payroll/', // the payroll workbench: batch, process, transactions, reports, config, history-import, guide
  'app/admin/pay-components/', // pay-component catalog admin
  'app/admin/payroll-config/', // per-company payroll config admin
  'app/admin/payroll-cycle/', // pay-cycle calendar admin
  'app/admin/payroll-policy/', // payroll policy admin
  'app/admin/payroll-permissions/', // payroll permission grants admin
  'app/admin/loans/', // staff-loans admin
  'app/api/payroll/', // reprocess job runner route
  'app/me/payslip/', // employee payslip view + PDF (ESS payroll screen, like app/me/leave)
  'app/me/tax-relief/', // employee TP1 tax-relief declaration (ESS payroll screen)
];
const isPackImporter=(rel:string)=>ALWAYS_ALLOWED.some(a=>a.endsWith('/')?rel.startsWith(a):rel===a);

describe('ADR-0080 D9: payroll pack import ratchet (rung 7 — the money path)', () => {
  const allowlist = allowlists['payroll'];
  const perBoundary = BOUNDARIES.map((boundary) =>
    runImportRatchet({
      root,
      scan: ['app', 'components', 'core', 'db', 'i18n', 'lib', 'localization', 'middleware.ts', 'packs', 'scripts'],
      boundary,
      // The shared registry wires this exact worker entry point. It has no access to the tax calculation owner.
      // Board 6e7d2d2f: the same registry wires the Transaction Submission transfer job's handler.
      allowedImporters: rel => isPackImporter(rel) ||
        (['core/payroll-tax-basis-group','core/payroll-draft-tax-readiness','core/payroll-txn-submission-transfer'].includes(boundary) && rel === 'core/bulk-job-handlers.ts'),
      allowlist,
    }),
  );
  // Union across the twenty boundary modules; violations/stale are derived against the union so an
  // allowlist entry importing ANY boundary module is live, and stale only when it imports none.
  const importers = [...new Set(perBoundary.flatMap((r) => r.importers))].sort();
  const importerSet = new Set(importers);
  const allowed = new Set(allowlist);
  const violations = importers.filter((f) => !allowed.has(f));
  const stale = allowlist.filter((f) => !importerSet.has(f));

  it('guards the formula-OT implementation against outsiders while preserving its internal Payroll boundary',()=>{
    const fixture=mkdtempSync(join(tmpdir(),'aihr-payroll-boundary-'));
    try{
      for(const dir of ['app','core','packs/payroll'])mkdirSync(join(fixture,dir),{recursive:true});
      writeFileSync(join(fixture,'core/payroll-overtime-pattern.ts'),"import {policy} from './payroll-policy'; export const formula=policy;\n");
      writeFileSync(join(fixture,'core/pay-formula-personnel.ts'),"import {policy} from './payroll-policy'; export const personnel=policy;\n");
      writeFileSync(join(fixture,'core/payroll-policy.ts'),'export const policy=1;\n');
      writeFileSync(join(fixture,'packs/payroll/individual-calculation.ts'),"import {policy} from '../../core/payroll-policy'; export const entry=policy;\n");
      writeFileSync(join(fixture,'packs/payroll/service.ts'),"export * from '../../core/payroll-overtime-pattern';\n");
      const outside=join(fixture,'app/outside.ts');writeFileSync(outside,"import {formula} from '@/core/payroll-overtime-pattern';\n");
      const scan=()=>[...new Set(BOUNDARIES.flatMap(boundary=>runImportRatchet({root:fixture,scan:['app','core','packs'],boundary,allowedImporters:isPackImporter,allowlist:[]}).violations))].sort();
      expect(scan()).toEqual(['app/outside.ts']);
      writeFileSync(outside,"import {personnel} from '@/core/pay-formula-personnel';\n");
      expect(scan()).toEqual(['app/outside.ts']);
      writeFileSync(outside,"import {entry} from '@/packs/payroll/individual-calculation';\n");
      expect(scan()).toEqual(['app/outside.ts']);
      for(const helper of ["payroll-history-maintenance-plan", "payroll-history-maintenance-read", "payroll-history-maintenance-state", "payroll-history-maintenance", "payroll-history-native-baseline", "payroll-import-tax-source", "payroll-tax-basis-read", "payroll-tax-basis", "payroll-tax-basis-group"]){
        writeFileSync(join(fixture,'core',helper+'.ts'),'export const owned=1;\n');
        writeFileSync(outside,`import {owned} from '@/core/${helper}';\n`);
        expect(scan(),helper).toEqual(['app/outside.ts']);
      }
      // The outsider must consume the facade; it is never added to debt or the pack implementation set.
      writeFileSync(outside,"import {formula} from '@/packs/payroll/service';\n");expect(scan()).toEqual([]);
    }finally{rmSync(fixture,{recursive:true,force:true});}
  });

  it('no NEW file imports the payroll pack implementation directly (the debt may not grow)', () => {
    expect(
      violations,
      `These files import the payroll pack's implementation directly but are not in the audited ` +
        `kernel-contract-debt allowlist (test/pack-drift-allowlist.json "payroll"). Payroll services ` +
        `are consumed through the pack facade: import from packs/payroll/service instead — see ${ADR} ` +
        `(D9/D11) and packs/payroll/index.ts. Cross-module WRITES into payroll ride the ` +
        `PayrollInputContributor kernel contract (packs/contracts.ts), not the facade. The allowlist ` +
        `only ever shrinks; do not add entries.\n` +
        violations.join('\n'),
    ).toEqual([]);
  });

  it('allowlist entries that no longer import the pack are removed (the ratchet only shrinks)', () => {
    expect(
      stale,
      `These test/pack-drift-allowlist.json "payroll" entries no longer import any payroll ` +
        `implementation module — congratulations, the debt shrank. Lock the win in by REMOVING them ` +
        `(${ADR}, D9):\n` +
        stale.join('\n'),
    ).toEqual([]);
  });
});
