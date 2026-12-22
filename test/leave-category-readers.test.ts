/**
 * Board 030d6d8d (r4) — the leave type category is PRESENTATION ONLY: it groups the Leave types rail and nothing
 * else (docs/adr/2026-12-17-leave-type-category.md, decision 4). The owner's plan: "The category only organises this
 * screen. It does not affect entitlements, accrual, carry forward and eligibility, approvals, employee leave
 * applications, payroll and reports, what employees see."
 *
 * A source scan, because the defect it guards against compiles: a reader that starts branching on the category
 * passes tsc, the build and every existing test. What is pinned:
 *  §A exactly these files may import lib/leave-category (the rule's writers and the rail); a new importer fails here
 *     and has to be argued for, and a file that stops importing is removed from the list.
 *  §B the column is read in one place, `listLeaveTypeCategories`, and that reader is used by the rail's page only.
 *  §C the leave engine, approvals, payroll, reports, employee and mobile surfaces, the AI layer and the country packs
 *     never name it, in code or in SQL text.
 *  §D `listLeaveTypes` (employee screens, mobile, imports, the AI context) does not project it.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '..');
const read = (rel: string) => readFileSync(join(ROOT, rel), 'utf8');

const SCANNED_DIRS = ['app', 'components', 'core', 'lib', 'localization', 'packs', 'mobile', 'db', 'scripts', 'i18n', 'types'];
const SKIP = new Set(['node_modules', '.next', '.expo', 'migrations', 'dist', 'build']);

function walk(dir: string, out: string[]) {
  let entries: string[];
  try {
    entries = readdirSync(join(ROOT, dir));
  } catch {
    return;
  }
  for (const name of entries) {
    if (SKIP.has(name)) continue;
    const rel = join(dir, name);
    const st = statSync(join(ROOT, rel));
    if (st.isDirectory()) walk(rel, out);
    else if (/\.(ts|tsx|mts|cts)$/.test(name) && !/\.d\.ts$/.test(name)) out.push(rel);
  }
}
const FILES: string[] = [];
for (const d of SCANNED_DIRS) walk(d, FILES);
FILES.push(...['middleware.ts', 'instrumentation.ts'].filter((f) => {
  try {
    return statSync(join(ROOT, f)).isFile();
  } catch {
    return false;
  }
}));
const SOURCES = new Map(FILES.map((f) => [f.split('\\').join('/'), read(f)]));

/** Comments may name the category freely (this feature's own notes do); only code counts. */
const code = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/[^\n]*/g, '$1');

describe('§A 030d6d8d · who may use the category rule', () => {
  // a32e894e Stage 1 — the rail is one A–Z list: its page and components no longer import the rule.
  it('exactly the rule, its writers and the (now unused) reader import lib/leave-category', () => {
    expect(SOURCES.size, 'the scan has stopped finding source').toBeGreaterThan(1000);
    const importers = [...SOURCES]
      .filter(([, src]) => /from\s+['"](?:@\/|(?:\.\.?\/)+)lib\/leave-category['"]/.test(src))
      .map(([f]) => f)
      .sort();
    expect(importers).toEqual(
      [
        // The column's type.
        'db/schema.ts',
        // The one writer of a chosen category (createLeaveType) and its form action (a type import).
        'core/admin.ts',
        'app/admin/actions.ts',
        // The product's own catalogue writers, which name the rule's answer.
        'core/toil.ts',
        'localization/my/provision.ts',
        // The column's one reader (kept, uncalled, so the grouping could return: a32e894e). The rail's page and
        // components (030d6d8d) no longer import the rule.
        'core/read.ts',
      ].sort(),
    );
  });

  it('the two catalogue writers use it for their insert and nowhere else', () => {
    for (const file of ['core/toil.ts', 'localization/my/provision.ts']) {
      const src = code(SOURCES.get(file)!);
      const uses = [...src.matchAll(/leaveCategoryFor\(/g)].length;
      expect(uses, file).toBe(1);
      const at = src.indexOf('leaveCategoryFor(');
      const insert = src.lastIndexOf('.insert(leaveType)', at);
      expect(insert, `${file}: inside the leave type insert`).toBeGreaterThan(-1);
      expect(src.slice(insert, at)).not.toMatch(/\.returning\(/);
    }
  });
});

describe('§B 030d6d8d · one reader of the column, for the rail only', () => {
  it('leaveType.category is selected by listLeaveTypeCategories alone', () => {
    const readers = [...SOURCES].filter(([, src]) => /\bleaveType\.category\b/.test(code(src))).map(([f]) => f);
    expect(readers).toEqual(['core/read.ts']);
    const readSrc = SOURCES.get('core/read.ts')!;
    const fn = readSrc.slice(readSrc.indexOf('export function listLeaveTypeCategories('));
    const body = fn.slice(0, fn.indexOf('\n}\n'));
    expect(body).toContain('tx.select({ id: leaveType.id, category: leaveType.category }).from(leaveType)');
    expect([...code(readSrc).matchAll(/\bleaveType\.category\b/g)]).toHaveLength(1);
  });

  // a32e894e Stage 1 — the Leave types page stopped calling it (no category groups), and nothing else does.
  it('listLeaveTypeCategories is called by nothing (a32e894e removed the rail groups)', () => {
    const callers = [...SOURCES]
      .filter(([f, src]) => f !== 'core/read.ts' && /\blistLeaveTypeCategories\b/.test(code(src)))
      .map(([f]) => f);
    expect(callers).toEqual([]);
  });
});

describe('§C 030d6d8d · no leave, approval, payroll, report, employee, mobile, AI or pack reader names it', () => {
  /** The surfaces the plan says the category must not affect. */
  const FORBIDDEN = (f: string) =>
    /^core\/(leave|toil|entitlement|eligib|approval|payroll|pay-|payslip|report|ess|assistant|ai|benefit|statutory|ea-|cp38)/.test(f) ||
    /^app\/(leave|me|approvals|payroll|reports|assistant|api)\//.test(f) ||
    /^app\/admin\/(leave|leave-approval|reports|payroll)\//.test(f) ||
    /^app\/admin\/leave-config\/(?!types\/)/.test(f) ||
    /^(mobile|packs)\//.test(f) ||
    (/^localization\//.test(f) && f !== 'localization/my/provision.ts') ||
    /^components\/leave(?!-type-workspace\.tsx$|-type-add-dialog\.tsx$)/.test(f);
  /** The feature's own names, and the SQL spellings of the column. */
  const NAMES = /\bLeaveCategory\b|\bleaveCategory\w*|\bLEAVE_CATEGOR\w*|lib\/leave-category|\bspecial_event\b|\bleave_type_category\w*|\bleave_type\.category\b|\blt\.category\b|\blistLeaveTypeCategories\b/;

  it('the scanned set covers the surfaces it names', () => {
    const covered = [...SOURCES.keys()].filter(FORBIDDEN);
    expect(covered.length).toBeGreaterThan(300);
    for (const must of ['core/leave.ts', 'core/toil.ts', 'core/entitlement-template.ts', 'app/leave/actions.ts'])
      expect(covered, must).toContain(must);
    expect(covered.some((f) => f.startsWith('core/payroll'))).toBe(true);
    expect(covered.some((f) => f.startsWith('app/leave/'))).toBe(true);
    expect(covered.some((f) => f.startsWith('mobile/'))).toBe(true);
  });

  it('none of them names the category in code or SQL text', () => {
    const offenders: string[] = [];
    for (const [file, src] of SOURCES) {
      if (!FORBIDDEN(file)) continue;
      const body = file === 'core/toil.ts' ? code(src).replace(/category: leaveCategoryFor\(\{[^}]*\}\)/, '') : code(src);
      const withoutImport = file === 'core/toil.ts' ? body.replace(/import \{ leaveCategoryFor \} from '\.\.\/lib\/leave-category';/, '') : body;
      const m = NAMES.exec(withoutImport);
      if (m) offenders.push(`${file}: ${m[0]}`);
    }
    expect(offenders).toEqual([]);
  });
});

describe('§D 030d6d8d · the shared leave type read does not carry it', () => {
  it('listLeaveTypes projects no category', () => {
    const readSrc = SOURCES.get('core/read.ts')!;
    const start = readSrc.indexOf('export function listLeaveTypes(');
    expect(start).toBeGreaterThan(-1);
    const fn = readSrc.slice(start, readSrc.indexOf('\nexport ', start + 10));
    expect(fn.length).toBeGreaterThan(1000);
    expect(fn).toContain('.select({');
    expect(code(fn)).not.toMatch(/categor/i);
  });

  it('the one whole-row read of leave_type in product code uses the row for its name only', () => {
    // `select().from(leaveType)` returns every column, the category included. The one such read in product code
    // (17 December 2026) is the Employee master report's reference map, which reads a leave type's name and nothing
    // else. A new whole-row read fails here so that its use of the row is looked at.
    const wholeRow = [...SOURCES]
      .filter(([f]) => !f.startsWith('scripts/'))
      .filter(([, src]) => /\.select\(\)\s*\.from\(\s*(?:\w+\.)?leaveType\s*\)/.test(code(src)))
      .map(([f]) => f)
      .sort();
    expect(wholeRow).toEqual(['core/employee-master-projection.ts']);
    const projection = code(SOURCES.get('core/employee-master-projection.ts')!);
    const order = projection.slice(projection.indexOf('const referenceRows=await Promise.all(['), projection.indexOf('const refs=referenceRows'));
    const leaveIndex = order.split('tx.select().from(').findIndex((part) => part.startsWith('schema.leaveType')) - 1;
    expect(leaveIndex).toBe(11);
    const uses = [...projection.matchAll(/\bref(?:Cell)?\(\s*11\s*,([^)]*)\)/g)].map((m) => m[1].trim());
    expect(uses.length).toBeGreaterThan(0);
    // Two arguments only: the field defaults to 'name'.
    for (const args of uses) expect(args.split(',')).toHaveLength(1);
    expect(projection).not.toMatch(/refs\[\s*11\s*\]/);
  });
});
