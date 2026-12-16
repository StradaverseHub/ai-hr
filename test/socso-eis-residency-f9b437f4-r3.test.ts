/**
 * Board f9b437f4 revision 3 — SOCSO and EIS on Auto decide Malaysian or Non-Malaysian from the NATIONALITY (pure half).
 *
 * The reporter's ruling: EPF category (`epf_citizenship`) and SOCSO/EIS residency are separate facts, each with one
 * owner. Nationality "Malaysian" (or blank) is calculated exactly as before; any other Nationality gets the
 * foreign-worker rules (EIS RM0.00 both sides; SOCSO by the PERKESO entry age; SKBBK employee only), unless the
 * "Malaysian Permanent Resident" tick is on, which calculates SOCSO and EIS as for a Malaysian. EPF never moves.
 *
 * Every ringgit figure is READ BY HAND from localization/my/statutory-tables.ts and written as a literal (wage RM4,100:
 * SOCSO First Category 70.85 / 20.25, Second 50.60 / 0, SKBBK 30.35; EIS 8.10 / 8.10; EPF Part A 11% / 13% → 451 / 533;
 * non-citizen EPF 2% / 2% → 82 / 82). The kernel/database half is test/socso-eis-residency-f9b437f4-r3-db.test.ts.
 */
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  autoSocsoCategoryMY, eisAutoEligibleMY, eisAutoReasonMY, socsoEisAutoExplainMY, socsoEisPermanentResidentApplicableMY,
  socsoEisResidencyMY, type SocsoEisResidency,
} from '../localization/my/socso-category';
import { statutory } from '../localization/my/payroll';
import { DEFAULT_MY_STATUTORY, MY_EIS_BANDS, MY_SOCSO_CATEGORY1, MY_SOCSO_CATEGORY2 } from '../localization/my/statutory-tables';
import { readStatutoryTrace, STATUTORY_TRACE_AMOUNT_KEYS, type StatutoryTraceRecord } from '../core/statutory-trace-explain';
import { buildStatutoryTraceLines } from '../core/statutory-trace';
import { scheduleTraceRows } from '../app/payroll/statutory-detail/statutory-trace';
import { myPack } from '../localization/my';
import { myClientPack } from '../localization/my/client';

const ROOT = path.resolve(__dirname, '..');
const code = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

describe('socsoEisResidencyMY — who SOCSO and EIS treat as Malaysian', () => {
  it.each([
    // [nationality, tick, residency, basis]
    [null, false, 'malaysian', 'nationality_blank'],
    ['', true, 'malaysian', 'nationality_blank'],
    ['   ', false, 'malaysian', 'nationality_blank'],
    ['Malaysian', false, 'malaysian', 'nationality'],
    ['malaysia', true, 'malaysian', 'nationality'],
    [' MY ', false, 'malaysian', 'nationality'],
    ['MYS', false, 'malaysian', 'nationality'],
    ['Singaporean', false, 'foreign', 'nationality'],
    ['Indonesian', null, 'foreign', 'nationality'],
    ['Other', false, 'foreign', 'nationality'],
    ['Singaporean', true, 'permanent_resident', 'pr_tick'],
  ] as const)('%j (tick %j) → %s by %s', (nationality, permanentResident, residency, basis) => {
    expect(socsoEisResidencyMY({ nationality, permanentResident })).toEqual({ residency, basis });
  });

  it('offers the Permanent Resident tick only for a filled-in, non-Malaysian Nationality', () => {
    expect([null, '', ' ', 'Malaysian', 'MY'].map(socsoEisPermanentResidentApplicableMY)).toEqual([false, false, false, false, false]);
    expect(['Singaporean', 'Indonesian', 'Other'].map(socsoEisPermanentResidentApplicableMY)).toEqual([true, true, true]);
  });
});

describe('EIS on Auto: one rule, with the reason the trace records', () => {
  it('foreign is "non_citizen" (the trace code kept for every trace already written); Malaysians and PRs apply', () => {
    const cases: [SocsoEisResidency, number | null, boolean | null, string | null][] = [
      ['malaysian', 36, true, null], ['permanent_resident', 36, true, null], ['foreign', 36, true, 'non_citizen'],
      ['malaysian', 60, true, 'age_60_plus'], ['foreign', 61, true, 'age_60_plus'], ['malaysian', 36, false, 'not_eligible'],
      ['foreign', 36, false, 'not_eligible'], ['malaysian', null, null, null], ['foreign', null, null, 'non_citizen'],
    ];
    for (const [residency, age, eligible, reason] of cases) {
      expect(eisAutoReasonMY(residency, age, eligible), `${residency} ${age} ${eligible}`).toBe(reason);
      expect(eisAutoEligibleMY(residency, age, eligible), `${residency} ${age} ${eligible}`).toBe(reason === null);
    }
  });

  it('the card reads the same three rules (socsoEisAutoExplainMY)', () => {
    const p = { nationality: 'Singaporean', permanentResident: false, age: 36, dateOfBirth: '1990-06-01', recordedEntryDate: '2019-08-01', groupJoinDate: '2020-01-01' };
    expect(socsoEisAutoExplainMY(p)).toEqual({
      residency: { residency: 'foreign', basis: 'nationality' },
      socso: autoSocsoCategoryMY({ residency: 'foreign', age: 36, dateOfBirth: '1990-06-01', recordedEntryDate: '2019-08-01', groupJoinDate: '2020-01-01' }),
      eisReason: 'non_citizen',
    });
    expect(socsoEisAutoExplainMY({ ...p, permanentResident: true }).eisReason).toBeNull();
  });

  it('the server pack and the client pack expose exactly these functions', () => {
    expect(myPack.payroll.socsoEisResidency).toBe(socsoEisResidencyMY);
    expect(myPack.payroll.eisAutoReason).toBe(eisAutoReasonMY);
    expect(myPack.payroll.autoSocsoCategory).toBe(autoSocsoCategoryMY);
    expect(myClientPack.statutory?.socsoEisAuto).toBe(socsoEisAutoExplainMY);
    expect(myClientPack.statutory?.socsoEisPermanentResidentApplicable).toBe(socsoEisPermanentResidentApplicableMY);
  });
});

/** What the kernel passes the pack for one employee on Auto (core/payroll.ts), from the same pack functions. */
function autoRun(p: { nationality: string | null; permanentResident?: boolean; epfCitizenship: 'citizen' | 'pr' | 'non_citizen';
  age: number; dateOfBirth: string; recordedEntryDate?: string | null; groupJoinDate?: string; wage?: number }) {
  const residency = socsoEisResidencyMY({ nationality: p.nationality, permanentResident: p.permanentResident ?? false });
  const socso = autoSocsoCategoryMY({ residency: residency.residency, age: p.age, dateOfBirth: p.dateOfBirth,
    recordedEntryDate: p.recordedEntryDate ?? null, groupJoinDate: p.groupJoinDate ?? '2020-01-01' });
  const reason = eisAutoReasonMY(residency.residency, p.age, true);
  return statutory(p.wage ?? 4100, undefined, 0, 0, { month: 10 }, {
    socsoCategory: socso.category, eisEligible: reason === null, subjectToSocso: true, subjectToSkbbk: true,
    epfAge: p.age, epfCitizenship: p.epfCitizenship, epfWageMonth: '2026-10',
    trace: { eisNotApplicable: reason ?? 'not_eligible', socsoCategoryBasis: socso.basis ?? undefined, socsoEisResidency: residency },
  }, DEFAULT_MY_STATUTORY);
}
const money = (r: ReturnType<typeof autoRun>) => ({
  epf: [r.epfEmployee, r.epfEmployer], socso: [r.socsoEmployer, r.socsoEmployee], skbbk: r.socsoSkbbk, eis: [r.eisEmployee, r.eisEmployer],
});

describe('the figures, read from the tables (wage RM4,100)', () => {
  it('the hand-read literals are the tables’ own rows (a guard on the literals, not the lookup)', () => {
    expect(MY_SOCSO_CATEGORY1.find((b) => b.upTo === 4100)).toEqual({ upTo: 4100, employer: 70.85, employee: 20.25 });
    expect(MY_SOCSO_CATEGORY2.find((b) => b.upTo === 4100)).toEqual({ upTo: 4100, employer: 50.6, employee: 0 });
    expect(MY_EIS_BANDS.find((b) => b.upTo === 4100)).toEqual({ upTo: 4100, employer: 8.1, employee: 8.1 });
  });

  it('Singaporean + EPF citizen: EIS 0 / 0; SOCSO by entry age (29 → First); SKBBK employee only; EPF the citizen rate', () => {
    const sg = autoRun({ nationality: 'Singaporean', epfCitizenship: 'citizen', age: 36, dateOfBirth: '1990-06-01', recordedEntryDate: '2019-08-01' });
    const my = autoRun({ nationality: 'Malaysian', epfCitizenship: 'citizen', age: 36, dateOfBirth: '1990-06-01' });
    expect(money(sg)).toEqual({ epf: [451, 533], socso: [70.85, 20.25], skbbk: 30.35, eis: [0, 0] });
    // The same person as a Malaysian differs ONLY in EIS: EPF is EPF's own fact.
    expect(money(my)).toEqual({ epf: [451, 533], socso: [70.85, 20.25], skbbk: 30.35, eis: [8.1, 8.1] });
    expect(sg.statutoryTrace!.eis).toMatchObject({ notApplicable: 'non_citizen', employee: 0, employer: 0 });
    expect(sg.statutoryTrace!.skbbk).toMatchObject({ employee: 30.35, employer: 0 });
    expect(sg.statutoryTrace!.socsoEisResidency).toEqual({ residency: 'foreign', basis: 'nationality' });
  });

  it('Singaporean + EPF citizen: entered at 55 → Second; 60 or over → Second whatever the entry age', () => {
    const at55 = autoRun({ nationality: 'Singaporean', epfCitizenship: 'citizen', age: 58, dateOfBirth: '1968-06-01', recordedEntryDate: '2023-08-01' });
    expect(money(at55)).toEqual({ epf: [451, 533], socso: [50.6, 0], skbbk: 30.35, eis: [0, 0] });
    const over60 = autoRun({ nationality: 'Singaporean', epfCitizenship: 'citizen', age: 62, dateOfBirth: '1964-05-01', recordedEntryDate: '2004-06-01' });
    expect(money(over60).socso).toEqual([50.6, 0]);
    expect(money(over60).eis).toEqual([0, 0]);
  });

  it('Malaysian + EPF non-citizen: Malaysian SOCSO and EIS (EIS charged); EPF stays the non-citizen 2% / 2%', () => {
    const r = autoRun({ nationality: 'Malaysian', epfCitizenship: 'non_citizen', age: 36, dateOfBirth: '1990-06-01' });
    expect(money(r)).toEqual({ epf: [82, 82], socso: [70.85, 20.25], skbbk: 30.35, eis: [8.1, 8.1] });
    expect(r.statutoryTrace!.socso).not.toHaveProperty('categoryBasis');
  });

  it('the Permanent Resident tick calculates as for a Malaysian; untick and the foreign rules return', () => {
    const ticked = autoRun({ nationality: 'Indonesian', permanentResident: true, epfCitizenship: 'pr', age: 58, dateOfBirth: '1968-06-01', recordedEntryDate: '2023-08-01' });
    const unticked = autoRun({ nationality: 'Indonesian', permanentResident: false, epfCitizenship: 'pr', age: 58, dateOfBirth: '1968-06-01', recordedEntryDate: '2023-08-01' });
    expect(money(ticked).socso).toEqual([70.85, 20.25]);
    expect(money(ticked).eis).toEqual([8.1, 8.1]);
    expect(ticked.statutoryTrace!.socsoEisResidency).toEqual({ residency: 'permanent_resident', basis: 'pr_tick' });
    expect(money(unticked).socso).toEqual([50.6, 0]);
    expect(money(unticked).eis).toEqual([0, 0]);
    expect(money(ticked).epf).toEqual(money(unticked).epf);
  });

  it('a blank Nationality is calculated as Malaysian, whatever EPF says', () => {
    for (const epfCitizenship of ['citizen', 'pr', 'non_citizen'] as const) {
      const r = autoRun({ nationality: null, epfCitizenship, age: 36, dateOfBirth: '1990-06-01' });
      expect(money(r).eis, epfCitizenship).toEqual([8.1, 8.1]);
      expect(money(r).socso, epfCitizenship).toEqual([70.85, 20.25]);
      expect(r.statutoryTrace!.socsoEisResidency).toEqual({ residency: 'malaysian', basis: 'nationality_blank' });
    }
  });

  it('a trace request without residency writes none (a run from before revision 3 stays as it was)', () => {
    const r = statutory(4100, undefined, 0, 0, { month: 10 }, { socsoCategory: 1, eisEligible: true, epfAge: 36, epfCitizenship: 'citizen',
      epfWageMonth: '2026-10', trace: { eisNotApplicable: 'not_eligible' } }, DEFAULT_MY_STATUTORY);
    expect(r.statutoryTrace).not.toHaveProperty('socsoEisResidency');
  });
});

describe('the explanation reads the residency and its basis', () => {
  const stamp = (r: ReturnType<typeof autoRun>) => {
    const t = r.statutoryTrace!;
    const items = buildStatutoryTraceLines({ basic: 4100, lines: [], bonus2012Codes: new Set(), ownOvertimeCharged: true, unpaid: 0,
      totals: { epfNormal: t.epf.normalWage, epfBonus: t.epf.bonusWage, socsoEis: t.socso.wage } });
    const thisRun = Object.fromEntries(STATUTORY_TRACE_AMOUNT_KEYS.map((k) => [k, r[k]]));
    return { trace: { ...t, items, run: { kind: 'single', own: { epfAdditional: 0, socsoWageExtra: 0 }, thisRun } },
      amounts: Object.fromEntries(STATUTORY_TRACE_AMOUNT_KEYS.map((k) => [k, r[k]])) };
  };
  const read = (blob: ReturnType<typeof stamp>) => readStatutoryTrace(blob.trace, blob.amounts as never);
  const t = (key: string, values?: Record<string, string>) => (values ? `${key}(${Object.values(values).join('|')})` : key);

  it('accepts a recorded residency, refuses an unknown one, and shows both on SOCSO, SKBBK and EIS', () => {
    const sg = stamp(autoRun({ nationality: 'Singaporean', epfCitizenship: 'citizen', age: 36, dateOfBirth: '1990-06-01', recordedEntryDate: '2019-08-01' }));
    const ok = read(sg);
    expect(ok.status).toBe('recorded');
    expect(ok.trace!.socsoEisResidency).toEqual({ residency: 'foreign', basis: 'nationality' });
    expect(read({ ...sg, trace: { ...sg.trace, socsoEisResidency: { residency: 'alien', basis: 'nationality' } } as never }).status).toBe('invalid');
    for (const key of ['socso', 'skbbk', 'eis'] as const) {
      const rows = scheduleTraceRows(ok.trace!, key, t, (n) => n.toFixed(2));
      expect(rows.slice(1, 3), key).toEqual([
        { label: 'traceClassification', value: 'traceSchemeClassification(traceResidencyForeign|traceSchemeAge18To59)' },
        { label: 'traceResidencyBasis', value: 'traceResidencyBasisNationality' },
      ]);
    }
    expect(scheduleTraceRows(ok.trace!, 'eis', t, (n) => n.toFixed(2))).toContainEqual({ label: 'traceNotApplicable', value: 'traceEisNonCitizen' });
    const pr = read(stamp(autoRun({ nationality: 'Indonesian', permanentResident: true, epfCitizenship: 'pr', age: 36, dateOfBirth: '1990-06-01' }))).trace!;
    expect(scheduleTraceRows(pr, 'eis', t, (n) => n.toFixed(2)).slice(1, 3)).toEqual([
      { label: 'traceClassification', value: 'traceSchemeClassification(tracePr|traceSchemeAge18To59)' },
      { label: 'traceResidencyBasis', value: 'traceResidencyBasisPrTick' },
    ]);
  });

  it('a trace from before revision 3 keeps the EPF citizenship it was calculated from, and has no basis row', () => {
    const old = stamp(autoRun({ nationality: 'Singaporean', epfCitizenship: 'citizen', age: 36, dateOfBirth: '1990-06-01' }));
    const { socsoEisResidency: _gone, ...trace } = old.trace;
    const r = read({ ...old, trace: trace as typeof old.trace });
    expect(r.status).toBe('recorded');
    const rows = scheduleTraceRows(r.trace as StatutoryTraceRecord, 'socso', t, (n) => n.toFixed(2));
    expect(rows[1]).toEqual({ label: 'traceClassification', value: 'traceSchemeClassification(traceCitizen|traceSchemeAge18To59)' });
    expect(rows.some((row) => row.label === 'traceResidencyBasis')).toBe(false);
  });
});

describe('one rule for the kernel, the multi-cycle worksheet and the card (source)', () => {
  it('core/payroll.ts: SOCSO and EIS on Auto read the residency, never EPF citizenship', () => {
    const src = code('core/payroll.ts');
    const from = src.indexOf('const socsoEisResidency = pack.payroll.socsoEisResidency(');
    const block = src.slice(from, src.indexOf('resident: resolvedTaxScheme.scheme', from));
    expect(from).toBeGreaterThan(-1);
    expect(block.length).toBeGreaterThan(400);
    expect(block).toContain('pack.payroll.socsoEisResidency({ nationality: e.nationality, permanentResident: e.socsoEisPermanentResident })');
    expect(block).toContain('const eisAutoReason = pack.payroll.eisAutoReason(socsoEisResidency.residency, age, e.eisEligible);');
    expect(block).toContain(': eisAutoReason === null,');
    expect(block).toContain("eisAutoReason ?? ('not_eligible' as const)");
    expect(block).not.toContain('epfCitizenship');
  });

  it('the payroll employee read stays ONE set-based statement: the Nationality and the tick are columns of it', () => {
    const src = code('core/payroll.ts');
    const from = src.indexOf('let emps = await tx');
    const stmt = src.slice(from, src.indexOf('.where(', from));
    expect(from).toBeGreaterThan(-1);
    expect(stmt).toContain('socsoEisPermanentResident: employeeStatutoryMy.socsoEisPermanentResident,');
    expect(stmt).toContain('nationality: person.nationality,');
    expect(stmt).toContain('.innerJoin(person, eq(person.id, employment.personId))');
    expect(stmt).toContain('.leftJoin(employeeStatutoryMy, eq(employeeStatutoryMy.personId, employment.personId))');
    // No second read of a person's Nationality anywhere in the run.
    expect(src.match(/nationality: person\.nationality/g)).toHaveLength(1);
  });

  it('localization/my/multicycle-worksheet.ts derives the same terms from the same functions', () => {
    const src = code('localization/my/multicycle-worksheet.ts');
    const from = src.indexOf('function statutoryOptsOf(');
    const fn = src.slice(from, src.indexOf('epfElection:', from));
    expect(fn).toContain('socsoEisResidencyMY({ nationality: e.nationality, permanentResident: e.socsoEisPermanentResident })');
    expect(fn).toContain('autoSocsoCategoryMY({ residency, age: age ?? null, dateOfBirth: e.dateOfBirth,');
    expect(fn).toContain("eisCatSel === 'none' ? false : eisAutoReasonMY(residency, age, e.eisEligible) === null");
    // EPF keeps its own fact; it is passed to EPF only.
    expect(fn.match(/citizenship/g)?.length).toBe(2);
    expect(src).toContain('nationality: person.nationality,');
    expect(src).toContain('socsoEisPermanentResident: employeeStatutoryMy.socsoEisPermanentResident,');
  });

  it('the card asks the client pack, not a copy of the rule', () => {
    const src = code('components/socso-eis-fields.tsx');
    expect(src).toContain('pack.statutory.socsoEisAuto({');
    expect(src).toContain('pack?.statutory?.socsoEisPermanentResidentApplicable?.(props.nationality)');
    expect(src).not.toMatch(/isMalaysianNationality|'malaysian'\s*\|\||non_citizen/);
  });
});
