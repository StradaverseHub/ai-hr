/**
 * Focused inventory guard — development evidence only; never a release receipt, never deployment.
 *
 * Every focused run executes this fixed set of repository-sweeping inventory tests after the selected files.
 * They fail whenever a page, route, navigation entry, label, capability or pack changes without its catalogue
 * entry, and no developer picks them by hand: on 30 November 2026 the combined Rewards gate 46449361526 lost
 * an hour to five of them (navigation-coverage, capability-catalogue-drift, atelier-theme,
 * setup-copilot-destinations, rewards-approvals-matrix) that no focused run had selected.
 *
 * Kept apart from focused.json on purpose. The three recovery verifiers (focused, DB-unit, repair) bind a
 * focused run to exactly one homogeneous batch, one artifact and a fixed job list, so this guard writes its own
 * report outside the uploaded evidence directory and adds neither a job nor an artifact.
 */
import {execFileSync, spawnSync} from 'node:child_process';
import {appendFileSync, mkdirSync, readFileSync, realpathSync, writeFileSync} from 'node:fs';
import {isAbsolute, join, relative, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {assertCandidate, assertFocusedPostgresProfile, parseSelection, partitionSelection, runnerOnly, testEnvironment, verifyFocusedResult} from './focused-checks.mjs';
import {hostHealth} from './host-health.mjs';

const postgres = fileURLToPath(new URL('./postgres.sh', import.meta.url));

/**
 * Named inventory tests (file stems under test/). Each sweeps the repository's pages, routes, navigation,
 * messages, capabilities or packs, so an unrelated-looking change breaks it. Edit with evidence: add a file
 * when a full gate fails on a sweep no focused run selected; never remove one to make a run pass.
 */
export const INVENTORY_TESTS = Object.freeze([
  // Pages and routes
  'navigation-coverage', 'setup-copilot-destinations', 'r394-route-loading', 'rsc-boundary-guard',
  'server-client-boundary', 'atelier-theme', 'topbar-overlap-guard', 'client-pagination-coverage',
  // Navigation catalogue and sidebar
  'navigation-catalogue', 'navigation-application-catalogue', 'navigation-entry', 'navigation-workspaces',
  'navigation-shell-resolver', 'sidebar-workspace-inventory', 'sidebar-sections-fit',
  // Capabilities and functions
  'capability-catalogue-drift', 'agent-capability-inventory', 'ai-centre-function-inventory', 'function-access',
  // Labels and message catalogues
  'i18n-coverage', 'i18n-catalogs', 'guide-catalog', 'rewards-approvals-matrix.dom',
  // Packs and modules
  'pack-registry', 'module-pack-registration', 'module-catalog-drift', 'semantic-model-drift', 'today-in-myt-drift',
]);
/**
 * Expensive sweeps that join only when the candidate's diff can break them. company-referrers takes about three
 * minutes on a standard runner (run 46470088948) and fails only when a table starts or stops referencing a
 * company, so it runs when schema, migrations or the company declarations change, or when the diff is unknown.
 */
const MESSAGE_PATHS = [/^messages\//, /^i18n\//, /^lib\/organisation-names\.ts$/, /^test\/stubs\/filled-catalog/];
export const CONDITIONAL_INVENTORY = Object.freeze([
  {name: 'company-referrers', when: [/^db\//, /^core\/company[^/]*\.ts$/]},
  // Message-key sweeps (board 0364a272, gate 49342112531): these read catalog text or keys beside the screens that show
  // them, and no focused run had selected them. They join when a catalog, the catalog loaders, the organisation-name
  // owner or the tests' catalog fill changes. The navigation checks that read the same keys are browser tests (gate only).
  ...['identity-email-layout.dom', 'onboarding-routing-rules.dom', 'r388-public-error'].map(name => ({name, when: MESSAGE_PATHS})),
  // Gate 49451375100 (board f9b437f4): three sweeps no focused run had selected.
  // The AI Centre catalogue check formats every message with one shared value list, so a new placeholder fails it.
  {name: 'review/review-ui-ai-centre-i18n-completeness.dom', when: MESSAGE_PATHS},
  // r422 renders the whole employee profile and refuses any native date input drawn outside DateField.
  {name: 'r422-profile-dates', when: [/^app\/admin\/personnel\/\[employmentId\]\//, /^components\/[^/]*(fields?|dates?)\.tsx$/,
    /^components\/ui\/date-field\.tsx$/, /^lib\/date-display\.ts$/, /^lib\/personnel-(field-registry|form-contract)\.ts$/]},
  // The Salary payroll loop reports the size of the payroll check registry.
  {name: 'payroll-cycle-loops', when: [/^core\/payroll-anomaly[^/]*\.ts$/, /^core\/loops\/(salary-payroll|payroll-cycle-views)\.ts$/]},
  // Gate 49795828995 (access sweep 1.2, 9660): this test replays the actual bytes of 3001 and 5054, and 5054 refuses unless
  // app.can_admin_payroll_for still has the body it reviewed. A migration that changes an access function's body in place
  // breaks it, and no focused run had selected it. It joins when a migration (any can change those bodies) or the replay's
  // reviewed-predecessor helpers change.
  {name: 'employment-membership-initplan', when: [/^db\/migrations\/[^/]+\.sql$/, /^test\/helpers\/(admin-scope-predecessor|reviewed-visibility)\.ts$/]},
]);
/** Every pack's drift guard joins without an edit, as in scripts/gate-affected-plan.ts. */
export const INVENTORY_PATTERNS = Object.freeze([/^test\/[A-Za-z0-9_.-]*pack-drift\.test\.ts$/]);

const testFile = file => /^test\/[A-Za-z0-9_./-]+(?:\.test\.ts|\.dom\.test\.tsx)$/.test(file);
const stem = file => file.slice('test/'.length).replace(/\.test\.tsx?$/, '');

/**
 * The candidate's own tracked files decide membership; a named file the candidate lacks is reported, not invented.
 * `changed` is the candidate's changed paths, or null when unknown — then every conditional sweep runs.
 */
export function inventorySelection(tracked, selected = [], changed = null) {
  // A file in a folder under test/ joins only by its exact named stem (e.g. review/…); pack-drift patterns stay top-level.
  const files = [...new Set(tracked)].filter(testFile);
  const conditional = CONDITIONAL_INVENTORY.map(({name, when}) => ({name,
    run: changed === null || changed.some(path => when.some(re => re.test(path)))}));
  const wanted = name => INVENTORY_TESTS.includes(name) || conditional.some(c => c.name === name && c.run);
  const chosen = files.filter(file => wanted(stem(file)) || INVENTORY_PATTERNS.some(re => re.test(file)));
  const present = new Set(files.map(stem));
  const already = new Set(selected);
  return {
    files: chosen.filter(file => !already.has(file)).sort(),
    alreadySelected: chosen.filter(file => already.has(file)).sort(),
    absent: [...INVENTORY_TESTS, ...CONDITIONAL_INVENTORY.map(c => c.name)].filter(name => !present.has(name)).sort(),
    conditional: conditional.map(c => ({...c, reason: changed === null ? 'diff unknown' : c.run ? 'diff touches its paths' : 'diff does not touch its paths'})),
  };
}

/** Paths the candidate changed since its merge-base with each integration branch; null if neither is known. */
export function changedPaths(cwd) {
  let known = false; const paths = new Set();
  for (const ref of ['refs/remotes/origin/alpha', 'refs/remotes/origin/main']) {
    try {
      const base = execFileSync('git', ['merge-base', 'HEAD', ref], {cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore']}).trim();
      execFileSync('git', ['diff', '--name-only', '-z', base, 'HEAD'], {cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024})
        .split('\0').filter(Boolean).forEach(path => paths.add(path));
      known = true;
    } catch {}
  }
  return known ? [...paths].sort() : null;
}

/** Per-file wall time from the Vitest JSON report, slowest first, for the timing summary. */
export function fileDurations(result, cwd) {
  return (result?.testResults ?? []).map(suite => ({
    file: isAbsolute(suite.name ?? '') ? relative(cwd, suite.name) : suite.name,
    ms: Math.max(0, Math.round((suite.endTime ?? 0) - (suite.startTime ?? 0))),
  })).sort((a, b) => b.ms - a.ms || a.file.localeCompare(b.file));
}

export function summaryMarkdown(report) {
  const seconds = ms => (ms / 1000).toFixed(1) + ' s';
  const lines = ['## Focused inventory guard', `Candidate: ${report.sha}`,
    `Result: ${report.exitCode === 0 ? 'PASS' : 'FAIL'} · ${report.files.length} inventory files · added ${seconds(report.elapsedMs ?? 0)}`, ''];
  for (const batch of report.batches) {
    lines.push(`- ${batch.kind}: ${batch.files.length} files, ${seconds(batch.elapsedMs ?? 0)}${batch.setupMs ? ` (database setup ${seconds(batch.setupMs)})` : ''}, ${batch.exitCode === 0 ? `${batch.assertions} assertions passed` : 'FAILED' + (batch.error ? ` — ${batch.error}` : '')}`);
  }
  if (report.alreadySelected.length) lines.push(`- Already run as selected files: ${report.alreadySelected.join(', ')}`);
  for (const c of report.conditional ?? []) lines.push(`- ${c.name}: ${c.run ? 'ran' : 'skipped'} (${c.reason})`);
  if (report.absent.length) lines.push(`- Not in this candidate: ${report.absent.join(', ')}`);
  if (report.error) lines.push(`- Error: ${report.error}`);
  const slow = report.batches.flatMap(batch => batch.durations ?? []).sort((a, b) => b.ms - a.ms).slice(0, 10);
  if (slow.length) lines.push('', 'Slowest files:', ...slow.map(d => `- ${d.file} ${seconds(d.ms)}`));
  lines.push('', 'FOCUSED ONLY — no release receipt, full coverage or deployment approval.', '');
  return lines.join('\n');
}

export function runInventory(destination) {
  runnerOnly();
  const cwd = process.cwd(), sha = process.env.AIHR_CI_HEAD, started = Date.now();
  assertCandidate(cwd, sha);
  const dir = resolve(destination), runnerTemp = realpathSync(process.env.RUNNER_TEMP);
  if (!relative(runnerTemp, dir) || relative(runnerTemp, dir).startsWith('../') || isAbsolute(relative(runnerTemp, dir)))
    throw Error('Inventory evidence must use an owned directory under RUNNER_TEMP');
  mkdirSync(dir, {recursive: true});
  const tracked = execFileSync('git', ['ls-files', '-z', '--', 'test'], {cwd, encoding: 'utf8'}).split('\0').filter(Boolean);
  const changed = changedPaths(cwd);
  const selection = inventorySelection(tracked, parseSelection(process.env.AIHR_FOCUSED_TESTS), changed);
  const report = {kind: 'FOCUSED_INVENTORY_ONLY', releaseEligible: false, schemaVersion: 1, sha,
    controller: process.env.AIHR_CI_CONTROL_HEAD, runId: process.env.GITHUB_RUN_ID, attempt: process.env.GITHUB_RUN_ATTEMPT,
    startedAt: new Date(started).toISOString(), changedFiles: changed?.length ?? null, ...selection, batches: [], exitCode: 1};
  for (const name of selection.absent) console.log(`::warning title=Inventory test missing::test/${name} is not tracked in this candidate`);
  const pgEnv = {...process.env, AIHR_CI_UNIT: 'db-2'};
  let touchedDatabase = false;
  try {
    if (!selection.files.length) throw Error('No inventory test is tracked in this candidate');
    if (!hostHealth().ok) throw Error('Runner disk headroom below shared resource guard');
    const output = execFileSync(process.execPath, ['--import', 'tsx', 'scripts/gate-db-classify.ts', 'explain'], {
      cwd, input: selection.files.join('\n') + '\n', encoding: 'utf8', maxBuffer: 1024 * 1024,
    });
    report.groups = partitionSelection(selection.files, output);
    for (const kind of ['NODB', 'DB']) {
      const files = report.groups[kind];
      if (!files.length) continue;
      const batch = {kind, files, exitCode: 1, startedAt: new Date().toISOString()}, batchStarted = Date.now();
      report.batches.push(batch);
      try {
        // A fresh container per run; four workers use the standard runner's four cores.
        const env = {...testEnvironment(kind), VITEST_MAX_WORKERS: '4', VITEST_MAX_WORKERS_NODB: '4'};
        delete env.AIHR_TEST_PROFILE_DIR;
        if (kind === 'DB') {
          // The candidate's focused migration writes its role-prerequisite receipt to <RUNNER_TEMP>/aihr-focused.
          // Root that receipt in this guard's own directory so the uploaded focused evidence gains no member.
          const receipts = join(dir, 'aihr-focused');
          mkdirSync(receipts, {recursive: true});
          Object.assign(env, {RUNNER_TEMP: dir, AIHR_FOCUSED_EVIDENCE_DIR: receipts});
          assertFocusedPostgresProfile(process.env);
          touchedDatabase = true;
          if (spawnSync('bash', [postgres, 'reset'], {stdio: 'inherit', env: pgEnv}).status !== 0) throw Error('Owned PostgreSQL setup failed');
          if (spawnSync('pnpm', ['db:migrate'], {stdio: 'inherit', env}).status !== 0) throw Error('Candidate migration failed');
          batch.setupMs = Date.now() - batchStarted;
        }
        const resultPath = join(dir, `inventory-${kind.toLowerCase()}.vitest.json`);
        const args = ['exec', 'vitest', 'run'];
        if (kind === 'NODB') args.push('--config', 'vitest.nodb.config.ts');
        args.push(...files, '--reporter=default', '--reporter=json', '--outputFile.json=' + resultPath);
        const child = spawnSync('pnpm', args, {stdio: 'inherit', env});
        batch.processExitCode = child.status; batch.signal = child.signal;
        let result = null;
        try { result = JSON.parse(readFileSync(resultPath, 'utf8')); batch.durations = fileDurations(result, cwd); } catch {}
        if (child.error || child.status !== 0) throw Error('Inventory test process failed');
        batch.assertions = verifyFocusedResult(result, files, cwd);
        batch.exitCode = 0;
      } catch (error) { batch.error = error instanceof Error ? error.message : 'Inventory batch failed'; }
      finally { batch.elapsedMs = Date.now() - batchStarted; batch.endedAt = new Date().toISOString(); }
    }
    assertCandidate(cwd, sha);
    report.exitCode = report.batches.length && report.batches.every(batch => batch.exitCode === 0) ? 0 : 1;
  } catch (error) { report.error = error instanceof Error ? error.message : 'Inventory guard failed'; report.exitCode = 1; }
  finally {
    if (touchedDatabase && spawnSync('bash', [postgres, 'stop'], {stdio: 'inherit', env: pgEnv}).status !== 0) report.exitCode = 1;
    report.elapsedMs = Date.now() - started;
    report.endedAt = new Date().toISOString();
    writeFileSync(join(dir, 'inventory.json'), JSON.stringify(report, null, 2) + '\n', {flag: 'wx'});
    const summary = summaryMarkdown(report);
    console.log('\n' + summary);
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary);
  }
  return report.exitCode;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv[2] === 'run' && process.argv.length === 4) process.exitCode = runInventory(process.argv[3]);
  else throw Error('Usage: focused-inventory.mjs run <owned-inventory-directory>');
}
