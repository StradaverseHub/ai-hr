/**
 * feedback 686dc512 (r288) — THE SERVER HALF of the leave type editor's earned-sweep facts.
 * r299 (3de1453a) made the writer refuse an earned method on anything that is not Annual Leave; 54667f1a (owner decision D1)
 * opened it again to every leave type whose days are earned over a year. UPDATED, NOT DELETED: each section pins the decision
 * that stands now in the place the old one sat.
 *
 * The RENDERED half is test/r288-earned-sweep-warning.dom.test.tsx. This file holds what jsdom cannot reach —
 *
 *   §1  the engine's earned-method family, and the pin that the dom file's COPY of it still matches;
 *   §2  that the screen DERIVES the facts from the tenant's own rows and the engine's own predicate;
 *   §3  ACCEPT A CHOICE, AND NEVER REWRITE OR START A STORED ONE — a real round trip through the real writer;
 *   §4  the catalogue keys (r288's two warning keys and r299's held note retired).
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import * as schema from '../db/schema';
import { adminCtx, closeAll, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';
import { createLeaveType, setLeaveTypeRules } from '../core/admin';
import { EARNED_METHODS, STANDING_LEAVE_CODES, isEarnedAccrualType, isEarnedMethod } from '../core/leave';

const here = __dirname;
const read = (rel: string) => readFileSync(resolve(here, '..', rel), 'utf8');

// 10581fd1 — what the page hands its three steps of settings is prepared in this file of its own.
const PAGE = 'app/admin/leave-config/types/leave-type-settings.tsx';
const TABS = 'app/admin/leave-config/types/leave-type-tabs.tsx';
const FORMS = 'app/admin/leave-config/types/leave-type-sub-forms.tsx';
const DOM_TEST = 'test/r288-earned-sweep-warning.dom.test.tsx';

let b: Base;
beforeAll(async () => {
  await migrateTestDb();
});
beforeEach(async () => {
  await resetDb();
  b = await seedBase();
});
afterAll(closeAll);

describe('§1 the engine facts the editor is decided on', () => {
  it('which type is the Annual Leave (the predicate), and the constant is left alone', () => {
    expect(isEarnedAccrualType({ role: null, code: 'ANNUAL' })).toBe(true);
    expect(isEarnedAccrualType({ role: 'annual', code: 'AL' })).toBe(true);
    expect(isEarnedAccrualType({ role: null, code: 'SICK' })).toBe(false);
    expect([...STANDING_LEAVE_CODES]).toEqual(['ANNUAL', 'SICK', 'HOSPITALIZATION']);
  });

  // 2e1666ba Part 2: Yearly Accrual ('earned_yearly') is the fourth member. Rev 4: Yearly Accrual credited on the
  // last day of the leave year ('earned_yearly_end') is the fifth.
  it('the earned family is five methods, and the legacy ones are still in it', () => {
    expect([...EARNED_METHODS]).toEqual(['earned_monthly', 'earned_quarterly', 'earned_daily', 'earned_yearly', 'earned_yearly_end']);
    expect(isEarnedMethod('earned_yearly')).toBe(true);
    expect(isEarnedMethod('earned_yearly_end')).toBe(true);
    // The dropdown no longer offers quarterly; a row that still stores it renders on the read-only branch,
    // on another type it is held until HR replaces it. The dom file pins both.
    expect(isEarnedMethod('earned_quarterly')).toBe(true);
    expect(isEarnedMethod('grant_on_hire_prorated')).toBe(false);
  });

  it('the dom file’s copy of the earned family still matches the engine', () => {
    // core/leave.ts opens the database connection at module load, so the `dom` project cannot import its
    // values. The copy is unavoidable; leaving it unpinned is not.
    const m = read(DOM_TEST).match(/const ENGINE_EARNED_METHODS_COPY = \[([^\]]*)\]/);
    expect(m, `ENGINE_EARNED_METHODS_COPY not found in ${DOM_TEST} — did its shape change?`).not.toBeNull();
    const copy = m![1]
      .split(',')
      .map((s) => s.trim().replace(/^'|'$/g, ''))
      .filter(Boolean);
    expect(copy).toEqual([...EARNED_METHODS]);
  });
});

describe('§2 the screen derives the facts — it does not restate them', () => {
  const page = read(PAGE);

  it('reads the engine’s predicate and family instead of spelling either out again', () => {
    expect(page).toMatch(/import \{ (?=[^}]*\bEARNED_METHODS\b)(?=[^}]*\bannualLeaveSwitchState\b)(?=[^}]*\bisEarnedAccrualType\b)[^}]*\} from '@\/core\/leave';/);
    expect(page).toContain('const earnedMethods = [...EARNED_METHODS];');
    // 54667f1a — which types may earn, which ask HR to confirm, and whether a stored method is in use: one owner.
    expect(page).toContain("import { earningNeedsConfirming, earningNotInUse, earningRefusedFor } from '@/lib/leave-earning';");
    for (const fact of ['refusal: earningRefusedFor(lt),', 'needsConfirming: earningNeedsConfirming(lt),', 'notInUse: earningNotInUse(lt),']) expect(page).toContain(fact);
    // No second spelling of the rule anywhere on the screen: no code literal, no role literal.
    for (const rel of [PAGE, TABS, FORMS]) {
      for (const code of STANDING_LEAVE_CODES) {
        expect(read(rel), `${rel} re-spells the code ${code}`).not.toContain(`'${code}'`);
      }
      expect(read(rel), `${rel} re-spells the role`).not.toContain(`'annual'`);
    }
  });

  it('the Annual Leave NAMES come from the tenant’s own rows, active only, in name order', () => {
    expect(page).toContain('const activeAnnualLeave = types');
    expect(page).toContain('.filter((x) => !x.archivedAt && isEarnedAccrualType(x))');
    expect(page).toContain('.sort((a, b) => a.name.localeCompare(b.name));');
    // …and each panel is told the OTHER ones, never its own.
    expect(page).toContain('otherAnnualLeaveTypeNames: activeAnnualLeave.filter((a) => a.id !== lt.id).map((a) => a.name),');
  });

  it('NO tenant leave-type name is written anywhere on the three touched files', () => {
    for (const rel of [PAGE, TABS, FORMS]) {
      const code = read(rel)
        .split('\n')
        .filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l))
        .join('\n');
      for (const name of ['Annual Leave', 'Medical Leave', 'Hospitalization Leave', 'Sick Leave']) {
        expect(code, `${rel} hardcodes ${name}`).not.toContain(name);
      }
    }
  });

  it('the facts cross the server/client boundary as plain data', () => {
    expect(page).toContain('annualSwitch: annualLeaveSwitchState(lt),');
    expect(page).toContain('leaveTypeName: lt.name,');
    expect(read(TABS)).toContain('sweep: EarnedSweepFacts;');
    expect(read(TABS)).toContain('sweep={sweep}');
    expect(read(FORMS)).toContain('sweep: EarnedSweepFacts;');
    expect(read(FORMS)).toContain("annualSwitch: 'on' | 'off' | 'by_code' | 'other_role';");
  });

  it('the methods that earn are LISTED but disabled where the server refuses them, and the switch posts its own marker', () => {
    const form = read(FORMS).slice(
      read(FORMS).indexOf('function EarningMethodForm'),
      read(FORMS).indexOf('function CarryPolicyForm'),
    );
    expect(form).toContain("{ value: 'monthly', label: t('subStep.earningByMonth'), description: t('subStep.earningByMonthHelp'), disabled: refusal !== null }");
    expect(form).toContain("{ value: 'daily', label: t('subStep.earningDaily'), description: t('subStep.earningDailyHelp'), disabled: refusal !== null }");
    // Yearly Accrual credited on the 1st day of the year is leave given up front, so it is never disabled; its LAST-day
    // credit earns, and is.
    expect(form, '54667f1a revision 2: leave given up front has one name').not.toContain("value: 'full'");
    expect(form).toContain('const refusal = annualOn ? null : sweep.refusal;');
    expect(form).toContain("{ value: 'yearly', label: t('subStep.earningYearly'), description: t('subStep.earningYearlyHelp') }");
    expect(form).toContain("{ value: 'end', label: t('subStep.yearEnd'), description: t('subStep.yearEndHelp'), disabled: refusal !== null }");
    expect(form).toContain('<input type="hidden" name="annualLeaveRendered" value="1" />');
    expect(form).toContain("<input type=\"hidden\" name=\"isAnnualLeave\" value={annualOn ? '1' : '0'} />");
    // The marker is posted only while the switch is editable — a locked switch touches no role.
    const markerAt = form.indexOf('name="annualLeaveRendered"');
    expect(form.lastIndexOf('{switchEditable && (', markerAt)).toBeGreaterThan(-1);
  });
});

describe('§3 ACCEPT A CHOICE, NEVER REWRITE OR START A STORED ONE — the writer', () => {
  const rulesOf = async (id: string) => {
    const [row] = await owner.db
      .select({
        code: schema.leaveType.code,
        role: schema.leaveType.role,
        accrualMethod: schema.leaveType.accrualMethod,
        accrualDay: schema.leaveType.accrualDay,
        earningChangedAt: schema.leaveType.earningChangedAt,
      })
      .from(schema.leaveType)
      .where(eq(schema.leaveType.id, id))
      .limit(1);
    return row!;
  };

  it('54667f1a — an earned method chosen for a type that is not Annual Leave is stored, and is in use', async () => {
    const created = await createLeaveType(adminCtx(b), { category: 'statutory', code: 'AL', name: '*Annual Leave' });
    await setLeaveTypeRules(adminCtx(b), { id: created.id, accrualMethod: 'earned_monthly', accrualDay: 5 });
    expect(await rulesOf(created.id)).toMatchObject({ code: 'AL', role: null, accrualMethod: 'earned_monthly', accrualDay: 5, earningChangedAt: expect.any(Date) });
  });

  it('…and the SAME call on Annual Leave stores it', async () => {
    // The positive arm, on the seeded ANNUAL (unclassified, Annual Leave by its code)…
    await setLeaveTypeRules(adminCtx(b), { id: b.annualLeaveTypeId, accrualMethod: 'earned_monthly', accrualDay: 5 });
    expect(await rulesOf(b.annualLeaveTypeId)).toMatchObject({ accrualMethod: 'earned_monthly', accrualDay: 5 });
    // …and on a custom code switched on in the same save, once the seeded one is archived.
    await owner.db.update(schema.leaveType).set({ archivedAt: new Date() }).where(eq(schema.leaveType.id, b.annualLeaveTypeId));
    const al = await createLeaveType(adminCtx(b), { category: 'statutory', code: 'AL', name: '*Annual Leave' });
    await setLeaveTypeRules(adminCtx(b), { id: al.id, isAnnualLeave: true, accrualMethod: 'earned_monthly', accrualDay: 5 });
    expect(await rulesOf(al.id)).toMatchObject({ role: 'annual', accrualMethod: 'earned_monthly', accrualDay: 5 });
  });

  it('a method stored BEFORE the rule is kept byte-for-byte when the form re-posts it', async () => {
    const created = await createLeaveType(adminCtx(b), { category: 'operational', code: 'MC', name: 'MC' });
    await owner.db.update(schema.leaveType).set({ accrualMethod: 'earned_quarterly' }).where(eq(schema.leaveType.id, created.id));
    await setLeaveTypeRules(adminCtx(b), { id: created.id, accrualMethod: 'earned_quarterly', roundingMethod: null });
    expect(await rulesOf(created.id)).toMatchObject({ accrualMethod: 'earned_quarterly', earningChangedAt: null });
  });
});

describe('§4 the catalogue keys', () => {
  const LOCALES = ['en', 'ms', 'ta', 'th', 'vi', 'zh'] as const;
  const subStepOf = (loc: string) =>
    JSON.parse(read(`messages/${loc}.json`)).admin.leave.subStep as Record<string, string>;
  const NEW_KEYS = [
    'annualLeaveSwitchLabel',
    'annualLeaveSwitchOnHelp',
    'annualLeaveSwitchOffHelp',
    'annualLeaveSwitchOtherHelp',
    'annualLeaveSwitchByCodeHelp',
    'annualLeaveSwitchOtherRoleHelp',
    // 54667f1a — the card's own words. Why a type may not earn stands behind the "i" of the heading.
    'earningNotInUse',
    'earningWarning',
    'earningWarningConfirm',
    'earningNotConfirmed',
    'earningSettingRefused',
    'earningStrandedNote',
    'earningYearlyEndName',
    'earningYearlyStartName',
  ];

  const RETIRED = ['earningNotSwept', 'earningNotSweptNoneActive', 'earningEntitlementBasedNote', 'annualLeaveSwitchHeldHelp', 'earningFull', 'earningFullHelp', 'earningNone'];

  it('exist, are non-empty, and carry the right placeholders in all six locales', () => {
    for (const loc of LOCALES) {
      const sub = subStepOf(loc);
      for (const k of NEW_KEYS) expect(sub[k], `${loc}: ${k}`).toBeTruthy();
      expect(sub.annualLeaveSwitchOtherHelp, `${loc}: lost {names}`).toContain('{names}');
      expect(sub.earningStrandedNote, `${loc}: lost {type}`).toContain('{type}');
      // The option is named through its own label, so the note and the dropdown cannot disagree.
      expect(sub.earningStrandedNote, `${loc}: lost {method}`).toContain('{method}');
      expect(sub.earningNotInUse, `${loc}: lost {method}`).toContain('{method}');
      for (const p of ['{type}', '{reason}']) expect(sub.earningSettingRefused, `${loc}: lost ${p}`).toContain(p);
      expect(Object.keys((sub as unknown as { earningRefused: Record<string, string> }).earningRefused).sort(), loc).toEqual(['balance_source', 'event', 'no_balance', 'replacement_credit']);
    }
  });

  it('the retired keys are gone in every locale, and nothing reads them', () => {
    for (const loc of LOCALES) {
      const sub = subStepOf(loc);
      for (const k of RETIRED) expect(sub[k], `${loc}.${k} survived`).toBeUndefined();
    }
    for (const rel of [PAGE, TABS, FORMS]) for (const k of RETIRED) expect(read(rel)).not.toContain(k);
  });

  it('are translated — not six copies of the English string', () => {
    const en = subStepOf('en');
    for (const loc of LOCALES.filter((l) => l !== 'en')) {
      const sub = subStepOf(loc);
      for (const k of NEW_KEYS) expect(sub[k], `${loc}.${k} is untranslated English`).not.toBe(en[k]);
    }
  });
});
