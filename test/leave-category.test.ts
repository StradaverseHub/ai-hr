/**
 * Board 030d6d8d (r4) — leave type categories: the placement rule, written once, and the places that must agree
 * with it. No database (test/leave-category-db.test.ts and test/leave-category-upgrade.test.ts run the SQL).
 *
 *  §1 lib/leave-category.ts places the plan's default list, the staging names the plan names, and an unknown name
 *     exactly as the owner's plan says: role first, then the keyword groups in order, else Operational. Only ASCII
 *     letters are folded, as the migration folds them.
 *  §2 migration 10030 carries the SAME role map, keyword groups (in the same order), fallback, fold and category
 *     list as the lib: one rule, two spellings, pinned to each other here. Every role the database allows has a
 *     category, so no typed type is left to its name.
 *  §3 the migration is allocated as recorded (journal, allocation record, upgrade registries).
 *  §4 set at creation only: createLeaveType requires and checks the category, the Add form posts it, and the
 *     update path never reads or writes it.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  LEAVE_CATEGORIES,
  LEAVE_CATEGORY_BY_ROLE,
  LEAVE_CATEGORY_FALLBACK,
  LEAVE_CATEGORY_KEYWORDS,
  LEAVE_CATEGORY_LABEL_KEYS,
  isLeaveCategory,
  leaveCategoryFor,
  type LeaveCategory,
} from '../lib/leave-category';

const ROOT = resolve(__dirname, '..');
const read = (rel: string) => readFileSync(resolve(ROOT, rel), 'utf8');
const TAG = '10030_leave_type_category';
const SQL = read(`db/migrations/${TAG}.sql`);
const LOCALES = ['en', 'ms', 'zh', 'ta', 'th', 'vi'] as const;

/** A named slice of a source file: from `start` to the next top-level `export`, never empty. */
function sliceFrom(src: string, start: string): string {
  const at = src.indexOf(start);
  expect(at, start).toBeGreaterThan(-1);
  const end = src.indexOf('\nexport ', at + start.length);
  const out = src.slice(at, end === -1 ? undefined : end);
  expect(out.length, `${start} slice`).toBeGreaterThan(200);
  return out;
}

describe('§1 030d6d8d · the placement rule', () => {
  it("places the plan's default list under the four categories", () => {
    const PLAN: Record<LeaveCategory, string[]> = {
      statutory: ['Annual Leave', 'Sick Leave', 'Hospitalisation Leave', 'Maternity Leave', 'Paternity Leave'],
      operational: ['Replacement Leave', 'Unpaid Leave', 'Emergency Leave'],
      special_event: ['Compassionate Leave', 'Marriage Leave', 'Examination Leave', 'Graduation Leave', 'Natural Disaster Leave'],
      extended: ['Study Leave', 'Caregiver Leave', 'Special Leave'],
    };
    for (const [category, names] of Object.entries(PLAN)) {
      for (const name of names) expect(leaveCategoryFor({ role: null, name }), name).toBe(category);
    }
  });

  it('places the staging variations the plan names, and a medical name, by keyword', () => {
    expect(leaveCategoryFor({ name: 'Annual Leave (C)' })).toBe('statutory');
    expect(leaveCategoryFor({ name: 'Medical Leave' })).toBe('statutory');
    expect(leaveCategoryFor({ name: 'Replacement Leave (in lieu)' })).toBe('operational');
    expect(leaveCategoryFor({ name: 'HOSPITALIZATION LEAVE' })).toBe('statutory');
    expect(leaveCategoryFor({ name: 'Exam leave' })).toBe('special_event');
  });

  it('asks the role first: a typed leave type is placed by what it is, whatever it is called', () => {
    for (const [role, category] of Object.entries(LEAVE_CATEGORY_BY_ROLE)) {
      expect(leaveCategoryFor({ role, name: 'Birthday Leave' }), role).toBe(category);
    }
    expect(leaveCategoryFor({ role: 'marriage', name: 'Annual Leave' })).toBe('special_event');
    expect(leaveCategoryFor({ role: 'replacement', name: 'Sick Leave' })).toBe('operational');
    expect(leaveCategoryFor({ role: 'sick', name: 'Cuti Sakit' })).toBe('statutory');
  });

  it('tries the keyword groups in order, so the first group with a match wins', () => {
    expect(leaveCategoryFor({ name: 'Unpaid Sick Leave' })).toBe('statutory');
    expect(leaveCategoryFor({ name: 'Emergency Exam Leave' })).toBe('operational');
    expect(leaveCategoryFor({ name: 'Special Marriage Leave' })).toBe('special_event');
    expect(leaveCategoryFor({ name: 'Special Study Leave' })).toBe('extended');
  });

  it('places a name it does not recognise under Operational', () => {
    expect(LEAVE_CATEGORY_FALLBACK).toBe('operational');
    for (const name of ['Birthday Leave', 'Cuti Khas', 'Hari Raya', '', '特别假'])
      expect(leaveCategoryFor({ role: null, name }), name).toBe('operational');
    expect(leaveCategoryFor({ name: null })).toBe('operational');
    expect(leaveCategoryFor({ role: undefined, name: undefined })).toBe('operational');
  });

  it('a role that is not a leave role (an Object key included) falls through to the name', () => {
    for (const role of ['toString', '__proto__', 'constructor', 'hasOwnProperty', 'ANNUAL', 'unpaid'])
      expect(leaveCategoryFor({ role, name: 'Birthday Leave' }), role).toBe('operational');
    expect(leaveCategoryFor({ role: 'toString', name: 'Study Leave' })).toBe('extended');
  });

  it('folds only A-Z, exactly as the migration does: no locale-aware letter turns into a keyword', () => {
    expect(leaveCategoryFor({ name: 'SICK LEAVE' })).toBe('statutory');
    expect(leaveCategoryFor({ name: 'AnNuAl' })).toBe('statutory');
    // The Kelvin sign lower-cases to "k" in JavaScript and in a locale-aware lower(); translate() leaves it alone.
    expect('SICK'.toLowerCase()).toBe('sick');
    expect(leaveCategoryFor({ name: 'SICK Leave' })).toBe('operational');
    // The Turkish dotted capital I is not an ASCII I.
    expect(leaveCategoryFor({ name: 'SİCK Leave' })).toBe('operational');
  });

  it('accepts only the four stored values as a category', () => {
    for (const c of LEAVE_CATEGORIES) expect(isLeaveCategory(c)).toBe(true);
    for (const forged of ['Statutory', 'special-event', 'special', 'archived', '', ' statutory', null, undefined, 1, ['statutory'], { toString: () => 'statutory' }])
      expect(isLeaveCategory(forged), JSON.stringify(forged) ?? String(forged)).toBe(false);
  });

  it('names each category in all six locales, four different names in each', () => {
    expect(Object.keys(LEAVE_CATEGORY_LABEL_KEYS)).toEqual([...LEAVE_CATEGORIES]);
    for (const loc of LOCALES) {
      const leave = JSON.parse(read(`messages/${loc}.json`)).admin.leave as Record<string, unknown>;
      const names = LEAVE_CATEGORIES.map((c) => leave[LEAVE_CATEGORY_LABEL_KEYS[c]]);
      for (const n of names) expect(typeof n === 'string' && n.trim().length > 0, `${loc} ${String(n)}`).toBe(true);
      expect(new Set(names).size, loc).toBe(4);
    }
    const en = JSON.parse(read('messages/en.json')).admin.leave as Record<string, string>;
    expect(LEAVE_CATEGORIES.map((c) => en[LEAVE_CATEGORY_LABEL_KEYS[c]])).toEqual([
      'Statutory',
      'Operational',
      'Special / Event-Based',
      'Extended',
    ]);
  });
});

describe('§2 030d6d8d · migration 10030 spells the same rule', () => {
  const ruleStart = SQL.indexOf('CREATE FUNCTION app.leave_type_category_rule(');
  const rule = SQL.slice(ruleStart, SQL.indexOf('$$;', ruleStart));

  it('has the role map of the lib', () => {
    expect(rule.length).toBeGreaterThan(500);
    const fromSql: Record<string, string> = {};
    for (const m of rule.matchAll(/WHEN p_role IN \(([^)]*)\) THEN '(\w+)'/g)) {
      for (const role of m[1].split(',').map((r) => r.trim().replace(/^'|'$/g, ''))) fromSql[role] = m[2];
    }
    expect(fromSql).toEqual({ ...LEAVE_CATEGORY_BY_ROLE });
  });

  it('has the keyword groups of the lib, in the same order', () => {
    const fromSql = [
      ...rule.matchAll(
        /WHEN EXISTS\(SELECT 1 FROM unnest\(ARRAY\[([^\]]*)\]\) AS w\(word\) WHERE strpos\(f\.n,w\.word\)>0\) THEN '(\w+)'/g,
      ),
    ].map((m) => [m[2], m[1].split(',').map((w) => w.trim().replace(/^'|'$/g, ''))]);
    expect(fromSql).toEqual(LEAVE_CATEGORY_KEYWORDS.map(([c, words]) => [c, [...words]]));
  });

  it('falls back to the same category, folds only A-Z, and reads no table', () => {
    expect(rule).toContain(`coalesce(r.category,k.category,'${LEAVE_CATEGORY_FALLBACK}')`);
    expect(rule).toContain("translate(coalesce(p_name,''),'ABCDEFGHIJKLMNOPQRSTUVWXYZ','abcdefghijklmnopqrstuvwxyz')");
    expect(rule).not.toMatch(/\blower\(/i);
    expect(rule).not.toMatch(/\bFROM\s+(public|app)\./i);
    expect(rule).toMatch(/LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path=pg_catalog,pg_temp/);
  });

  it('checks, counts and orders the same four categories', () => {
    const list = LEAVE_CATEGORIES.map((c) => `'${c}'`).join(',');
    expect(SQL).toContain(`CHECK (category IN (${list}))`);
    expect(SQL).toContain(`unnest(ARRAY[${list}]) WITH ORDINALITY`);
    expect(SQL).toContain('ALTER TABLE public.leave_type ALTER COLUMN category SET NOT NULL;');
  });

  it('every role the database allows, and the schema types, has a category', () => {
    const allowed = /CHECK \(role IS NULL OR role IN\s*\(([^)]*)\)\)/.exec(read('db/migrations/0485_marriage_leave.sql'))?.[1] ?? '';
    const dbRoles = allowed.split(',').map((r) => r.trim().replace(/^'|'$/g, '')).sort();
    expect(dbRoles.length).toBe(8);
    expect(Object.keys(LEAVE_CATEGORY_BY_ROLE).sort()).toEqual(dbRoles);
    const schema = read('db/schema.ts');
    const union = /export type LeaveTypeRoleValue =([^;]*);/.exec(schema)?.[1] ?? '';
    expect([...union.matchAll(/'(\w+)'/g)].map((m) => m[1]).sort()).toEqual(dbRoles);
    // No later migration widened the role set: 0485 is the last to (re)define the check.
    const journal = JSON.parse(read('db/migrations/meta/_journal.json')) as { entries: { tag: string }[] };
    const later = journal.entries
      .slice(journal.entries.findIndex((e) => e.tag === '0485_marriage_leave') + 1)
      .filter((e) => read(`db/migrations/${e.tag}.sql`).includes('leave_type_role_check'))
      .map((e) => e.tag);
    expect(later).toEqual([TAG]);
  });

  it('keeps the rule version still on a category-only change, and fills an insert that names none', () => {
    expect(SQL).toContain(
      "WHEN ((to_jsonb(OLD)-ARRAY['ai_sensitive','category','updated_at','changed_at','changed_by_user_id'])\n  IS DISTINCT FROM (to_jsonb(NEW)-ARRAY['ai_sensitive','category','updated_at','changed_at','changed_by_user_id']))",
    );
    expect(SQL).toContain('CREATE TRIGGER leave_type_category_fill BEFORE INSERT ON public.leave_type FOR EACH ROW');
    expect(SQL).toContain('IF NEW.category IS NULL THEN');
    expect(SQL).toContain('GRANT EXECUTE ON FUNCTION app.leave_type_category_rule(text,text) TO ai_hr_app;');
    expect(SQL).not.toMatch(/SECURITY DEFINER/i);
  });

  it('the schema declares the column the migration adds, required, typed by the lib', () => {
    const schema = read('db/schema.ts');
    expect(schema).toContain("import type { LeaveCategory } from '../lib/leave-category';");
    expect(schema).toContain("category: text('category').$type<LeaveCategory>().notNull()");
  });
});

describe('§3 030d6d8d · the migration is allocated as recorded', () => {
  const sha = createHash('sha256').update(readFileSync(resolve(ROOT, `db/migrations/${TAG}.sql`))).digest('hex');

  // BOARD 3 leave chain (17 Dec 2026): 10030 lands right after 2e1666ba's 10020 (index 13420, the index this branch had
  // left free for it), and only later migrations (BOARD 3's 10040 first) may follow it, strictly higher on both axes.
  it('sits at its reserved index and timestamp, right after 10020 at 13420, with only later entries after it', () => {
    const journal = JSON.parse(read('db/migrations/meta/_journal.json')) as {
      entries: { idx: number; version: string; when: number; tag: string; breakpoints: boolean }[];
    };
    const at = journal.entries.findIndex((e) => e.tag === TAG);
    expect(journal.entries.filter((e) => e.tag === TAG)).toHaveLength(1);
    expect(journal.entries[at]).toEqual({ idx: 13430, version: '7', when: 1795495010030, tag: TAG, breakpoints: true });
    expect(journal.entries[at - 1]).toEqual({ idx: 13420, version: '7', when: 1795495010020, tag: '10020_leave_type_cycle_from_company', breakpoints: true });
    for (const later of journal.entries.slice(at + 1)) {
      expect(later.idx, later.tag).toBeGreaterThan(13430);
      expect(later.when, later.tag).toBeGreaterThan(1795495010030);
    }
  });

  it('the allocation record and the upgrade registry carry the applied bytes', () => {
    const allocation = read('docs/MIGRATION-ALLOCATION.md');
    expect(allocation).toContain(TAG);
    expect(allocation).toContain(sha);
    expect(read('test/helpers/approved-upgrade.ts')).toContain(`'${TAG}':'${sha}'`);
  });
});

describe('§4 030d6d8d · the category is set at creation, and only there', () => {
  const admin = read('core/admin.ts');
  const actions = read('app/admin/actions.ts');

  // a32e894e Stage 1 — the category is OPTIONAL at creation: omitted, the insert names none and the trigger
  // leave_type_category_fill gives the rule's answer; passed, it is still checked before anything is written.
  it('createLeaveType takes an optional category, checks a passed one before it writes, and omits an absent one', () => {
    const create = sliceFrom(admin, 'export async function createLeaveType(');
    expect(create).toMatch(/p: \{ code: string; name: string; counting: 'calendar_days' \| 'working_days'; category\?: LeaveCategory;/);
    const check = create.indexOf('if (category !== undefined && !isLeaveCategory(category))');
    expect(check).toBeGreaterThan(-1);
    expect(create.indexOf('.insert(leaveType)')).toBeGreaterThan(check);
    expect(create.slice(create.indexOf('.insert(leaveType)'))).toContain('...(category === undefined ? {} : { category }),');
  });

  it('a32e894e: the one Add form posts no category, and the action passes none when the field is absent', () => {
    const action = sliceFrom(actions, 'export async function createLeaveTypeAction(');
    expect(action).toContain(
      "category: formData.has('category') ? (String(formData.get('category') ?? '') as LeaveCategory) : undefined,",
    );
    const page = read('app/admin/leave-config/types/leave-type-add-form.tsx');
    expect(page).toContain('await createLeaveTypeAction(posted)');
    const form = page.slice(page.indexOf('<form '), page.indexOf('</form>'));
    expect(form.length).toBeGreaterThan(300);
    expect(form).not.toContain('AddLeaveTypeCategoryField');
    expect(form).not.toContain('name="category"');
    const dialog = read('components/leave-type-add-dialog.tsx');
    expect(dialog).not.toContain('name="category"');
  });

  it('the update path never reads or writes it', () => {
    for (const [src, start] of [
      [admin, 'export async function updateLeaveType('],
      [actions, 'export async function updateLeaveTypeAction('],
    ] as const) {
      expect(sliceFrom(src, start), start).not.toMatch(/categor/i);
    }
  });
});
