/** Board 84b2355f — the page of employee records (/admin/personnel) is called "Employee Management", in the menu, on the page and
 * in every text that names it, with one name in each of the six languages. Only words changed. This file keeps three things true:
 *   · the old name does not come back into a text people read (the allowlist below gives a reason for every exception);
 *   · every language names the page the same way everywhere, and every English lookup sentence still finds its translation;
 *   · keys, addresses, permissions and step types are the ones they were before the name changed.
 * What the database and a new or an existing company keep is test/employee-management-name-84b2355f-db.test.ts; what the screens
 * look like is test/employee-management-name-84b2355f.browser.test.tsx. */
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { SCREENS } from '../lib/permissions';
import { navigationPlacement } from '../lib/navigation-workspaces';
import { v9Defaults } from '../lib/lifecycle-v9-defaults';
import { contractStartingConfiguration } from '../lib/contract-starting-configuration';
import { CONTRACT_AUTOMATION_CATALOGUE } from '../lib/automation/catalogues/contracts';
import { PROBATION_AUTOMATION_CATALOGUE } from '../lib/automation/catalogues/probation';
import { activateContractSharedPosting } from '../core/contract-shared-postings';
import type { SqlExecutor } from '../db/sql-executor';

const ROOT = path.resolve(__dirname, '..');
const read = (file: string) => fs.readFileSync(path.join(ROOT, file), 'utf8');
const LOCALES = ['en', 'ms', 'zh', 'ta', 'th', 'vi'] as const;
type Locale = (typeof LOCALES)[number];
/** The one name of the page. Tamil adds its case endings to the last letter, so its test compares the stem. */
const NAME: Record<Locale, string> = { en: 'Employee Management', ms: 'Pengurusan Pekerja', zh: '员工管理', ta: 'பணியாளர் மேலாண்மை', th: 'การจัดการพนักงาน', vi: 'Quản lý Nhân viên' };
const OLD = /personnel\s+management/i;

function flatten(value: unknown, prefix = '', out: Record<string, string> = {}): Record<string, string> {
  if (typeof value === 'string') out[prefix] = value;
  else if (value && typeof value === 'object') for (const [key, child] of Object.entries(value)) flatten(child, prefix ? `${prefix}.${key}` : key, out);
  return out;
}
const words = Object.fromEntries(LOCALES.map((locale) => [locale, flatten(JSON.parse(read(`messages/${locale}.json`)))])) as Record<Locale, Record<string, string>>;
function filesUnder(dir: string, extension: RegExp): string[] {
  const at = path.join(ROOT, dir);
  return fs.readdirSync(at, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && extension.test(entry.name))
    .map((entry) => path.relative(ROOT, path.join(entry.parentPath, entry.name)))
    .filter((file) => !file.includes('node_modules'));
}
/** Every text of a source file that can be shown: strings, templates and JSX text. Comments are not part of the tree. */
function textsOf(file: string, source: string): string[] {
  const out: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node) || ts.isJsxText(node)) out.push(node.text);
    ts.forEachChild(node, visit);
  };
  visit(ts.createSourceFile(file, source, ts.ScriptTarget.Latest, false, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS));
  return out;
}

describe('the old name is not in a text people read', () => {
  /** file → how many texts still hold the old name, and why. Add a line only for a text that must keep it. */
  const KEPT: Record<string, { count: number; reason: string }> = {
    'core/contract-shared-postings.ts': { count: 1, reason: 'The sentence the database returns (applied migration 6322). It is compared here and replaced before anybody reads it.' },
  };
  const DIRS = ['app', 'components', 'core', 'lib', 'packs', 'i18n'];

  it('app, components, core, lib and packs', () => {
    const files = DIRS.flatMap((dir) => filesUnder(dir, /\.(ts|tsx|json)$/));
    expect(files.length).toBeGreaterThan(1500);
    const found: Record<string, number> = {};
    for (const file of files) {
      const source = read(file);
      if (!OLD.test(source)) continue;
      const count = file.endsWith('.json') ? 1 : textsOf(file, source).filter((text) => OLD.test(text)).length;
      if (count) found[file] = count;
    }
    expect(found).toEqual(Object.fromEntries(Object.entries(KEPT).map(([file, { count }]) => [file, count])));
    for (const [file, { reason }] of Object.entries(KEPT)) expect(reason.length, file).toBeGreaterThan(30);
  });

  it('reads JSX text, attributes, plain strings and templates, and leaves comments alone', () => {
    const sample = "// Personnel Management\nconst a = 'In Personnel Management'; const b = `${a} Personnel Management`;\nexport const C = () => <p title=\"Personnel Management\">{/* Personnel Management */}Edit in Personnel\n  Management</p>;";
    expect(textsOf('sample.tsx', sample).filter((text) => OLD.test(text))).toHaveLength(4);
  });

  it('every message catalogue and every guide', () => {
    const files = [...filesUnder('messages', /\.json$/), ...filesUnder('content', /\.(md|json)$/)];
    expect(files.length).toBeGreaterThan(30);
    expect(files.filter((file) => OLD.test(read(file)))).toEqual([]);
  });

  it('its abbreviation "PM" is gone from the texts about this page', () => {
    // "PM" is also an hour of the day and the Performance module's own word, so only the texts about employee records are read.
    const PM = /(?<![A-Za-z\d]|\d )PM(?![A-Za-z\d])/;
    expect(PM.test('Push 1 change to PM') && PM.test('PM 中无记录') && !PM.test('5:30 PM')).toBe(true);
    for (const locale of LOCALES) {
      const texts = Object.entries(words[locale]).filter(([key]) => key.startsWith('personnelCompletion.'));
      expect(texts.length).toBeGreaterThan(20);
      expect(texts.filter(([, text]) => PM.test(text)).map(([key]) => key), locale).toEqual([]);
    }
    const files = ['app/lifecycle', 'components/lifecycle-v9'].flatMap((dir) => filesUnder(dir, /\.tsx?$/));
    expect(files.length).toBeGreaterThan(50);
    expect(files.filter((file) => textsOf(file, read(file)).some((text) => PM.test(text)))).toEqual([]);
  });
  it('the other names that contain "Personnel" stay, as decided', () => {
    const en = Object.values(words.en).join('\n');
    expect(en).toContain('Personnel postings');
    expect(en).toContain('Personnel Profile');
  });
});

describe('one name in every language', () => {
  it.each(LOCALES)('%s: the menu, the page title, the back links and the Roles screen', (locale) => {
    const text = words[locale], name = NAME[locale];
    for (const key of ['nav.personnelAdmin', 'people.list.adminTitle', 'people.detail.backToPersonnelAdmin', 'people.import.backLabel']) expect(text[key], key).toBe(name);
    for (const key of ['people.wizard.backLabel', 'people.duplicates.backToPersonnel', 'people.childRelief.backToPersonnel', 'accessRoles.matrix.rows.employeeRecords']) expect(text[key], key).toContain(name);
  });

  it.each(LOCALES.filter((locale) => locale !== 'en'))('%s: every text that names the page in English names it here too', (locale) => {
    const keys = Object.keys(words.en).filter((key) => words.en[key].includes(NAME.en));
    expect(keys.length).toBeGreaterThanOrEqual(63);
    expect(keys.filter((key) => !words[locale][key].includes(NAME[locale]))).toEqual([]);
    // A text that is still English in this language carries this language's name, not the English one.
    expect(Object.keys(words[locale]).filter((key) => words[locale][key].includes(NAME.en))).toEqual([]);
  });

  /** The names the other languages used for this page before. The same words also name two other things; those stay. */
  const BEFORE: Record<Exclude<Locale, 'en'>, RegExp> = { ms: /Pengurusan (Kakitangan|Personel|Personnel)\b/, zh: /(人事|人员)管理(?!员)/, ta: /பணியாளர் நிர்வா/, th: /(จัดการ|บริหาร)บุคลากร/, vi: /quản lý nhân sự/i };
  const OTHER_MEANING: Record<string, string> = {
    'admin.users.scope.onboardingModuleAccess': 'Chinese: the right to administer HR, not a page.',
    'admin.users.scope.attendanceRequestOnBehalf': 'Chinese: the companies someone administers as HR, not a page.',
    'admin.users.scope.attendanceApproveOnBehalf': 'Chinese: the companies someone administers as HR, not a page.',
    'letters.settings.manager': 'Vietnamese: the job title HR Manager.',
  };
  it.each(Object.keys(BEFORE) as (keyof typeof BEFORE)[])('%s: a former name is left only where it means something else', (locale) => {
    const left = Object.keys(words[locale]).filter((key) => BEFORE[locale].test(words[locale][key]));
    // "People Management" is the English name of the organisation set-up in those texts. It was never this page's name.
    expect(left.filter((key) => !(key in OTHER_MEANING) && !/People Management/.test(words.en[key]))).toEqual([]);
  });

  it('English reads well around the longer name', () => {
    const shown = Object.values(words.en).filter((text) => text.includes(NAME.en));
    expect(shown.filter((text) => /\ba Employee\b/i.test(text))).toEqual([]);
    expect(shown.filter((text) => /employee[’']s Employee Management/i.test(text))).toEqual([]);
    expect(words.en['contractShared.c6884ece84aae']).toBe('Choose an Employee Management reason');
    expect(words.en['probationConfig.settings.whoHelp']).toContain('when an employee’s status in Employee Management becomes Probation');
  });
});

describe('every lookup sentence finds its translation', () => {
  /** The `"sentence": "id"` table of a copy module, read from its source: the table is private to the module. */
  function table(file: string): Map<string, string> {
    const out = new Map<string, string>();
    const visit = (node: ts.Node) => {
      if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === 'keys' && node.initializer && ts.isObjectLiteralExpression(node.initializer))
        for (const row of node.initializer.properties) if (ts.isPropertyAssignment(row) && ts.isStringLiteralLike(row.name) && ts.isStringLiteralLike(row.initializer)) out.set(row.name.text, row.initializer.text);
      ts.forEachChild(node, visit);
    };
    visit(ts.createSourceFile(file, read(file), ts.ScriptTarget.Latest, false));
    return out;
  }
  const MODULES = [
    { file: 'lib/onboarding-copy.ts', namespace: 'onboardingV31.copy', least: 600 },
    { file: 'lib/contract-shared-copy.ts', namespace: 'contractShared', least: 500 },
  ] as const;

  it.each(MODULES)('$file: every sentence has a text in six languages', ({ file, namespace, least }) => {
    const rows = table(file);
    expect(rows.size).toBeGreaterThanOrEqual(least);
    for (const locale of LOCALES) expect([...rows].filter(([, id]) => !words[locale][`${namespace}.${id}`]?.trim()).map(([sentence]) => sentence), locale).toEqual([]);
  });

  it('the ids of the renamed sentences are the ones they had', () => {
    const named = (file: string) => Object.fromEntries([...table(file)].filter(([sentence]) => sentence.includes(NAME.en)).map(([sentence, id]) => [id, sentence]));
    const onboarding = named('lib/onboarding-copy.ts'), contracts = named('lib/contract-shared-copy.ts');
    expect(Object.keys(onboarding).sort()).toEqual(['c1ef31cefb53a', 'c36bd513dc20c', 'c626d8f4c9ffb', 'c75902b9bc190', 'caseNoPersonnelChanges', 'cbf600646c36d', 'ce0170ffe8375', 'managerMaile2bd594a17']);
    expect(Object.keys(contracts).sort()).toEqual(['c2d9d204c8c34', 'c43242202b49b', 'c614f0a9d2cb7', 'c6884ece84aae', 'c699d844a30ae', 'c85b435be8744', 'cd379ec242d7f', 'ce6f07521c609']);
    // The sentence in the code is the English text of the catalogue, word for word.
    for (const [id, sentence] of Object.entries(onboarding)) expect(words.en[`onboardingV31.copy.${id}`]).toBe(sentence);
    for (const [id, sentence] of Object.entries(contracts)) expect(words.en[`contractShared.${id}`]).toBe(sentence);
  });

  it('every sentence a screen looks up and that names the page is in the table', () => {
    /** No translation before this change either: the sentence was never in the table, so it shows in English in every language. */
    const NEVER_IN_THE_TABLE = ['People Ops records termination manually in Employee Management. Contract Management does not end employment automatically.'];
    const known = new Set(MODULES.flatMap(({ file }) => [...table(file).keys()]));
    const asked: string[] = [];
    for (const file of filesUnder('app/lifecycle', /\.tsx$/)) {
      const source = read(file);
      if (!source.includes(NAME.en) || !/use(Onboarding|ContractShared)Copy/.test(source)) continue;
      const visit = (node: ts.Node) => {
        if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && /copy$/i.test(node.expression.text) && node.arguments[0]) {
          const collect = (part: ts.Node) => { if (ts.isStringLiteralLike(part) && part.text.includes(NAME.en)) asked.push(part.text.trim()); ts.forEachChild(part, collect); };
          collect(node.arguments[0]);
        }
        ts.forEachChild(node, visit);
      };
      visit(ts.createSourceFile(file, source, ts.ScriptTarget.Latest, false, ts.ScriptKind.TSX));
    }
    expect(asked.length).toBeGreaterThanOrEqual(15);
    expect([...new Set(asked.filter((sentence) => !known.has(sentence)))]).toEqual(NEVER_IN_THE_TABLE);
  });
});

describe('only words changed', () => {
  it('the screen keeps its key, its addresses and its guard', () => {
    const rows = SCREENS.filter((row) => row.href === '/admin/personnel');
    expect(rows).toEqual([
      { screenKey: 'workforceRecords', href: '/admin/personnel', labelKey: 'accessConfiguration.capabilities.workforceView', guard: 'requireWorkforceAccess', routes: ['/admin/personnel', '/admin/personnel/[employmentId]', '/admin/personnel/exports'], hasScopeNote: true },
      expect.objectContaining({ screenKey: 'personnelAdmin', labelKey: 'nav.personnelAdmin', guard: 'requireAdmin', routes: ['/admin/personnel/import', '/admin/personnel/new'] }),
    ]);
    expect(read('lib/navigation/shell-inventory.ts').split('\n').filter((line) => line.includes("href: '/admin/personnel'")).map((line) => line.trim())).toEqual(["{ href: '/admin/personnel', labelKey: 'personnelAdmin', icon: Users, adminOnly: true },"]);
    expect(navigationPlacement('/admin/personnel')).toEqual({ area: 'ops', module: 'people', section: 'hr' });
  });

  it('the workflow step keeps its type and shows the new name', () => {
    for (const catalogue of [CONTRACT_AUTOMATION_CATALOGUE, PROBATION_AUTOMATION_CATALOGUE])
      expect(catalogue.stepTypes.find((step) => step.id === 'createPosting')?.label).toBe('Create Employee Management posting');
  });

  it('the ready-made texts of a new company use the new name', () => {
    const forms = v9Defaults().templates.find((template) => template.id === 't1')!;
    const intro = forms.versions.map((version) => version.blocks.map((block) => ('text' in block ? block.text : '')).find((text) => text.includes('Details we already hold in')));
    expect(intro).toHaveLength(3);
    for (const text of intro) expect(text).toContain('Details we already hold in Employee Management are filled in for you.');
    const contracts = contractStartingConfiguration({ companyId: 'company', fallbackGroupId: 'ops', postingApproverGroupId: 'posters', bpRoutingId: 'bp', ceoRoutingId: 'ceo' });
    const notices = contracts.workflows.flatMap((workflow) => workflow.steps).filter((step) => step.id === 'pay-notice').map((step) => step.params.body);
    expect(notices).toHaveLength(2);
    for (const body of notices) expect(body).toContain('The agreed pay change needs a manual update in Employee Management › Payroll.');
  });

  it('the reason the database gives for an ending is shown with the new name, and any other answer as it came', async () => {
    const answer = async (result: Record<string, unknown>) => activateContractSharedPosting({ execute: async () => [{ result }] } as unknown as SqlExecutor, { caseId: 'case', runId: 'run', stepId: 'step' });
    expect(await answer({ skipped: true, reason: 'Ending is handed to Offboarding; People Ops records termination manually in Personnel Management.' }))
      .toEqual({ skipped: true, reason: 'Ending is handed to Offboarding; People Ops records termination manually in Employee Management.' });
    expect(await answer({ skipped: true, reason: 'The posting kind does not match the accepted decision.' })).toEqual({ skipped: true, reason: 'The posting kind does not match the accepted decision.' });
    expect(await answer({ id: 'posting', number: 7, existing: false })).toEqual({ id: 'posting', number: 7, existing: false });
  });
});
