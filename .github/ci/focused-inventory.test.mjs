/** Controller-only regressions; no app imports, database, compiler or provider calls. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {INVENTORY_TESTS, fileDurations, inventorySelection, summaryMarkdown} from './focused-inventory.mjs';

const gateMisses = ['test/navigation-coverage.test.ts', 'test/capability-catalogue-drift.test.ts', 'test/atelier-theme.test.ts',
  'test/setup-copilot-destinations.test.ts', 'test/rewards-approvals-matrix.dom.test.tsx'];
const always = [...gateMisses, 'test/r394-route-loading.test.ts', 'test/navigation-catalogue.test.ts',
  'test/country-pack-drift.test.ts', 'test/rewards-pack-drift.test.ts'];
const required = [...always, 'test/company-referrers.test.ts'];
const tracked = [...required, 'test/payroll-run.test.ts', 'test/screen.dom.test.tsx', 'test/helpers/pack-drift.test.ts',
  'test/fixture.ts', 'test/screen.browser.test.tsx', 'test/navigation-coverage-extra.test.ts'];

test('Gate 46449361526 misses, route loading, company referrers, nav catalogue and pack drift are always inventoried', () => {
  const {files} = inventorySelection(tracked);
  for (const file of required) assert.ok(files.includes(file), file);
});
test('Only exact names and top-level pack-drift files join; no prefix, helper, fixture or browser file', () => {
  const {files} = inventorySelection(tracked);
  assert.deepEqual(files, required.slice().sort());
});
test('company-referrers joins when schema, migrations or company declarations change, or the diff is unknown', () => {
  for (const changed of [null, ['db/schema.ts'], ['db/migrations/0900_x.sql'], ['core/company-refs.ts'], ['app/x/page.tsx', 'core/company-organisation.ts']]) {
    assert.ok(inventorySelection(tracked, [], changed).files.includes('test/company-referrers.test.ts'), JSON.stringify(changed));
  }
  for (const changed of [[], ['app/admin/x/page.tsx', 'lib/navigation/catalogue.ts'], ['core/companyx/a.ts', 'packs/db/x.ts']]) {
    const selection = inventorySelection(tracked, [], changed);
    assert.deepEqual(selection.files, always.slice().sort(), JSON.stringify(changed));
    assert.deepEqual(selection.conditional.filter(c => c.run), [], JSON.stringify(changed));
    assert.deepEqual(selection.conditional.find(c => c.name === 'company-referrers'), {name: 'company-referrers', run: false, reason: 'diff does not touch its paths'});
  }
});
const messageSweeps = ['test/identity-email-layout.dom.test.tsx', 'test/onboarding-routing-rules.dom.test.tsx', 'test/r388-public-error.test.ts'];
test('Gate 49342112531: the message-key sweeps join when a catalog, its loaders, the names owner or the test fill changes', () => {
  const withSweeps = [...tracked, ...messageSweeps];
  for (const changed of [null, ['messages/en.json'], ['messages/ai-centre/ms.json'], ['i18n/catalogs.ts'], ['lib/organisation-names.ts'], ['test/stubs/filled-catalog-text.ts']]) {
    const {files} = inventorySelection(withSweeps, [], changed);
    for (const file of messageSweeps) assert.ok(files.includes(file), file + ' ' + JSON.stringify(changed));
  }
  for (const changed of [['app/admin/x/page.tsx'], ['lib/organisation-names-other.ts'], ['test/messages.ts']]) {
    const {files} = inventorySelection(withSweeps, [], changed);
    for (const file of messageSweeps) assert.ok(!files.includes(file), file + ' ' + JSON.stringify(changed));
  }
});
const f9b437f4Sweeps = {
  aiCentre: 'test/review/review-ui-ai-centre-i18n-completeness.dom.test.tsx',
  profileDates: 'test/r422-profile-dates.test.ts',
  salaryLoop: 'test/payroll-cycle-loops.test.ts',
};
test('Gate 49451375100: the AI Centre catalogue, r422 profile-date and Salary-loop sweeps join on their own paths', () => {
  const withSweeps = [...tracked, ...Object.values(f9b437f4Sweeps), 'test/review/review-ui-other.dom.test.tsx'];
  const joins = (changed, file) => inventorySelection(withSweeps, [], changed).files.includes(file);
  for (const changed of [null, ['messages/ai-centre/en.json'], ['messages/ms.json'], ['i18n/catalogs.ts']]) assert.ok(joins(changed, f9b437f4Sweeps.aiCentre), JSON.stringify(changed));
  for (const changed of [null, ['components/socso-eis-fields.tsx'], ['components/family-identity-dates.tsx'], ['components/ui/date-field.tsx'],
    ['app/admin/personnel/[employmentId]/page.tsx'], ['lib/date-display.ts'], ['lib/personnel-field-registry.ts']]) assert.ok(joins(changed, f9b437f4Sweeps.profileDates), JSON.stringify(changed));
  for (const changed of [null, ['core/payroll-anomaly-detectors.ts'], ['core/payroll-anomaly.ts'], ['core/loops/salary-payroll.ts']]) assert.ok(joins(changed, f9b437f4Sweeps.salaryLoop), JSON.stringify(changed));
  for (const changed of [['app/admin/x/page.tsx'], ['components/assistant/checkin-scheduling-panel.tsx'], ['core/payroll.ts'], ['core/loops/leave.ts']]) {
    for (const file of Object.values(f9b437f4Sweeps)) assert.ok(!joins(changed, file), file + ' ' + JSON.stringify(changed));
  }
  // A folder file joins only by its exact named stem: no other review file, and helpers stay out.
  const {files} = inventorySelection(withSweeps, [], null);
  assert.ok(!files.includes('test/review/review-ui-other.dom.test.tsx'));
  assert.ok(!files.includes('test/helpers/pack-drift.test.ts'));
});
test('Gate 49795828995: the 3001/5054 replay joins when a migration or its predecessor helpers change', () => {
  const replay = 'test/employment-membership-initplan.test.ts';
  const withReplay = [...tracked, replay];
  const joins = changed => inventorySelection(withReplay, [], changed).files.includes(replay);
  for (const changed of [null, ['db/migrations/9660_access_admin_scope_fast_path.sql'], ['test/helpers/admin-scope-predecessor.ts'], ['test/helpers/reviewed-visibility.ts']]) {
    assert.ok(joins(changed), JSON.stringify(changed));
  }
  for (const changed of [['db/schema.ts'], ['db/migrations/meta/_journal.json'], ['core/payroll.ts'], ['test/helpers/other.ts']]) assert.ok(!joins(changed), JSON.stringify(changed));
});
test('A file already selected runs once, in the selected batch', () => {
  const selection = inventorySelection(tracked, ['test/atelier-theme.test.ts']);
  assert.ok(!selection.files.includes('test/atelier-theme.test.ts'));
  assert.deepEqual(selection.alreadySelected, ['test/atelier-theme.test.ts']);
});
test('A named file the candidate lacks is reported, never invented', () => {
  const selection = inventorySelection(['test/atelier-theme.test.ts']);
  assert.deepEqual(selection.files, ['test/atelier-theme.test.ts']);
  assert.ok(selection.absent.includes('navigation-coverage'));
  assert.ok(!selection.absent.includes('atelier-theme'));
});
test('The named list has no duplicates and every name is a plain test stem', () => {
  assert.equal(new Set(INVENTORY_TESTS).size, INVENTORY_TESTS.length);
  for (const name of INVENTORY_TESTS) assert.match(name, /^[a-z0-9][a-z0-9-]*(\.dom)?$/);
});
test('Durations come from the Vitest report, slowest first, relative to the checkout', () => {
  const result = {testResults: [{name: '/c/test/a.test.ts', startTime: 10, endTime: 30}, {name: '/c/test/b.test.ts', startTime: 0, endTime: 500}]};
  assert.deepEqual(fileDurations(result, '/c'), [{file: 'test/b.test.ts', ms: 500}, {file: 'test/a.test.ts', ms: 20}]);
  assert.deepEqual(fileDurations(null, '/c'), []);
});
test('The summary states the added time, every batch result and that it is focused-only evidence', () => {
  const text = summaryMarkdown({sha: 'a'.repeat(40), exitCode: 1, files: ['x', 'y'], elapsedMs: 61000, alreadySelected: [], absent: ['company-referrers'],
    batches: [{kind: 'NODB', files: ['x'], elapsedMs: 30000, exitCode: 0, assertions: 9, durations: [{file: 'x', ms: 2000}]},
      {kind: 'DB', files: ['y'], elapsedMs: 31000, setupMs: 20000, exitCode: 1, error: 'Inventory test process failed'}]});
  assert.match(text, /FAIL · 2 inventory files · added 61\.0 s/);
  assert.match(text, /NODB: 1 files, 30\.0 s, 9 assertions passed/);
  assert.match(text, /DB: 1 files, 31\.0 s \(database setup 20\.0 s\), FAILED — Inventory test process failed/);
  assert.match(text, /Not in this candidate: company-referrers/);
  assert.match(text, /FOCUSED ONLY/);
});
