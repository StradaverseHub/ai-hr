/**
 * 84c6bd0d (Release B, display only) — SEQUENCE 9 FROM 9.2 ON FOLLOWS THE LHDN SLIP'S STEPS 1 TO 5.
 *
 * What this file proves, all without a database (the model is a pure function of the payslip stamp):
 *
 *   (a) the five steps, in the slip's order, each row in its place, with the additional-remuneration block
 *       (Steps 3 and 4) marked;
 *   (b) NOTHING WAS DROPPED — every figure the retired 9.2 … 9.9 cards and the official Step 1 / Step 2
 *       sections showed is still a row result or an Other information value, checked against a list written
 *       out here from the stored figures themselves (never from the model under test);
 *   (c) Calculation Results match the rows above them;
 *   (d) a round-once snapshot (roundingVersion 2) shows MTD (C)'s substitution, mtdBeforeRounding and the
 *       single rounding, while an older snapshot shows the recorded figures only, marked, never recomputed;
 *   (e) the screen and the PDF paint the same model, the PDF keeps every drawn line inside its column and
 *       on the page for a long-name fixture, and every new caption is in all six catalogues;
 *   (f) the model holds no money arithmetic.
 *
 * Every person, company and amount here is fictional.
 */
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { annualTaxFor, pcbMonth } from '../localization/my/payroll';
import { MY_PCB_BANDS } from '../localization/my/statutory-tables';
import {
  explainPcb,
  pcbCalculationResultsSection,
  pcbMtdStep1Section,
  pcbMtdStep2Section,
  type PcbExplanation,
  type PcbReliefBreakdown,
  type PcbWorksheetValue,
} from '../core/pcb-explain';
import { pcbFormulaBlocks, pcbNormalMtdStep1Blocks } from '../app/payroll/pcb-detail/formulas';
import { PCB_LHDN_STEP_KEYS, pcbLhdnSteps, pcbP2BandQuery, type PcbLhdnStep } from '../app/payroll/pcb-detail/lhdn-steps';
import {
  PCB_PDF_PAGE_WIDTH,
  pcbPdfText,
  renderPcbDetailPdf,
  type PcbSlipPdfGridRow,
} from '../app/payroll/pcb-detail/slip-pdf';

const ROOT = path.resolve(__dirname, '..');
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const strip = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/[^\n]*/g, '$1 ');
const code = (rel: string) => strip(read(rel));
const LOCALES = ['en', 'ms', 'ta', 'th', 'vi', 'zh'] as const;
const catalogue = (loc: string) =>
  (JSON.parse(read(`messages/${loc}.json`)) as { payroll: { pcbDetail: Record<string, string> } }).payroll.pcbDetail;

/** Plain test formatters: two decimals with grouping, a percentage, an integer. */
const b2 = (v: number) => v.toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const FMT = { b2, pct: (r: number) => `${(r * 100).toFixed(2)}%`, int: (v: number) => `${v}` };

const CURRENT: PcbReliefBreakdown = {
  individual: 9000, spouse: 0, children: 4000, disabledIndividual: 0, disabledSpouse: 0, lp: 0, total: 13000,
};

type Mtd = Extract<PcbExplanation, { kind: 'mtd' }>;

/**
 * A fictional month with every limb alive: a bonus (so Steps 3 and 4 run), zakat already paid this year (Z),
 * zakat through salary this month (Z₁), lifestyle relief and children. `legacy` strips the two round-once
 * fields off the stored trace — the shape of every payslip calculated before Release A.
 */
function month(opts: { bonus?: boolean; legacy?: boolean } = {}): Mtd {
  const bonus = opts.bonus ?? true;
  const r = pcbMonth({
    monthlyWage: 12600,
    epfMonthly: 1386,
    month: 9,
    profile: { category: 2, children: 2 },
    acc: { netRemuneration: 89000, epfClaimed: 2500, pcbPaid: 9200, zakatPaid: 1400, lpAccumulated: 350 },
    ...(bonus ? { additional: 21000, epfOnAdditional: 2310 } : {}),
    lpCurrent: 75,
    zakatCurrent: 110,
  });
  let meta: Record<string, unknown> = r.snapshot as unknown as Record<string, unknown>;
  if (opts.legacy) {
    const trace = { ...(meta.trace as Record<string, unknown>) };
    delete trace.roundingVersion;
    delete trace.mtdBeforeRounding;
    meta = { ...meta, trace };
  }
  const x = explainPcb(
    { pcb: r.total, pcbBonus: r.additional, epfEmployee: 1386, zakat: 110, lp: 425, pcbMeta: meta },
    CURRENT,
  );
  if (x.kind !== 'mtd') throw new Error('unreachable — a resident month is an MTD month');
  return x;
}

const stepsOf = (x: Mtd) => pcbLhdnSteps(x, FMT);
const rowOf = (steps: PcbLhdnStep[], step: number, id: string) => {
  const r = steps.find((s) => s.step === step)?.rows.find((row) => row.id === id);
  expect(r, `step ${step} row ${id}`).toBeTruthy();
  return r!;
};
/** Every figure the model shows: row results and Other information values. */
const shownValues = (steps: PcbLhdnStep[]): PcbWorksheetValue[] =>
  steps.flatMap((s) => s.rows.flatMap((r) => [...(r.result ? [r.result] : []), ...r.other.flatMap((o) => (o.value ? [o.value] : []))]));
const shownCaptions = (steps: PcbLhdnStep[]) =>
  new Set(steps.flatMap((s) => [s.heading, ...s.intro.map((i) => i.caption), ...s.rows.flatMap((r) => [r.caption, ...r.other.map((o) => o.caption)])]));
const shownExpressions = (steps: PcbLhdnStep[]) =>
  steps.flatMap((s) => s.rows.flatMap((r) => [r.formula?.substituted, r.formula?.calculation].filter((v): v is string => typeof v === 'string')));
const money = (amount: number): PcbWorksheetValue => ({ kind: 'money', amount });

/**
 * The fixture's P₂, worked by hand: 89,000 + (12,600 − 1,386) + 12,600 × 3 + (21,000 − 114) − 17,000 reliefs
 * (9,000 + 4,000 spouse + 2 × 2,000 children) − 425 LP = RM141,475.00. Its LHDN 2026 Table 1 row, written out
 * from the published table, is 100,001 – 400,000: M 100,000, R 25%, B 9,400 (Category 2), so
 * CS = (141,475 − 100,000) × 25% + 9,400 = RM19,768.75.
 */
const P2_BAND = { M: 100000, R: 0.25, B: 9400 };

// ───────────────────────────── (a) the five steps, in the slip's order ─────────────────────────────

describe('84c6bd0d — 9.2 is the LHDN slip’s Steps 1 to 5, one row per figure', () => {
  it('five steps, in order, with Steps 3 and 4 marked as the additional-remuneration block', () => {
    const steps = stepsOf(month());
    expect(steps.map((s) => [s.step, s.heading, s.additional])).toEqual([
      [1, 'lhdnStep1Heading', false],
      [2, 'lhdnStep2Heading', false],
      [3, 'lhdnStep3Heading', true],
      [4, 'lhdnStep4Heading', true],
      [5, 'lhdnStep5Heading', false],
    ]);
  });

  it('every step’s rows are in the slip’s own order', () => {
    const steps = stepsOf(month());
    expect(steps.map((s) => s.rows.map((r) => r.id))).toEqual([
      // Step 1: the remuneration legs, n, the reliefs, P, the Table 1 row, the annual tax, the accumulators,
      // [C], the RM10 rule, this month's zakat and the slip's net MTD.
      [
        'sumYK', 'Y', 'K', 'Y1', 'K1', 'Y2', 'K2', 'n', 'n1',
        'D', 'S', 'Du', 'Su', 'Q', 'C', 'QC', 'sumLP', 'LP1', 'LP', 'reliefs',
        'P', 'M', 'R', 'B', 'taxOnP', 'Z', 'X', 'mtdA', 'A', 'Z1', 'netMtd',
      ],
      ['mtdB'],
      ['Yt', 'Kt', 'K2t', 'P2', 'CS'],
      ['CS4', 'mtdB4', 'Z4', 'mtdC'],
      ['A5', 'E', 'Z1_5', 'beforeRounding', 'total', 'normalLeg', 'additionalLeg'],
    ]);
    // Four columns per row: a caption, a formula (or none), a result (or none), and Other information.
    for (const s of steps) {
      for (const r of s.rows) {
        expect(typeof r.caption, `${r.id} caption`).toBe('string');
        expect(Array.isArray(r.other), `${r.id} other`).toBe(true);
      }
    }
  });

  it('the additional-remuneration block carries Yt, Kt, K2t, P₂, CS, MTD (B), Z and MTD (C), each with its figure', () => {
    const x = month();
    const t = x.trace!;
    const steps = stepsOf(x);
    expect(rowOf(steps, 3, 'Yt').result).toEqual(money(t.Yt));
    expect(rowOf(steps, 3, 'Kt').result).toEqual(money(t.Kt));
    expect(rowOf(steps, 3, 'K2t').result).toEqual(money(t.K2t));
    expect(rowOf(steps, 3, 'P2').result).toEqual(money(x.chargeableIncomeWithAdditional!));
    expect(rowOf(steps, 3, 'CS').result).toEqual(money(t.totalTaxYear!));
    expect(rowOf(steps, 4, 'CS4').result).toEqual(money(t.totalTaxYear!));
    expect(rowOf(steps, 4, 'mtdB4').result).toEqual(money(t.totalMtdYear!));
    expect(rowOf(steps, 4, 'Z4').result).toEqual(money(t.Z));
    expect(rowOf(steps, 4, 'mtdC').result).toEqual(money(t.mtdAdditionalCalc));
    // Each row has its formula (P₂ substituted from formulas.ts; CS symbolic here because no confirmed P₂ row
    // was supplied — see the CS block below for the looked-up case).
    expect(rowOf(steps, 3, 'P2').formula?.formula).toBe('p2Formula');
    expect(rowOf(steps, 3, 'CS').formula?.formula).toBe('lhdnCsFormula');
    expect(rowOf(steps, 3, 'CS').other.map((o) => o.caption)).toContain('lhdnCsBracketNote');
    expect(rowOf(steps, 4, 'mtdC').formula?.formula).toBe('lhdnMtdCFormula');
  });

  it('a month with no additional remuneration says the block did not run, never 0.00', () => {
    const x = month({ bonus: false });
    const steps = stepsOf(x);
    expect(rowOf(steps, 3, 'K2t').result).toEqual({ kind: 'didNotRun' });
    expect(rowOf(steps, 3, 'CS').result).toEqual({ kind: 'didNotRun' });
    expect(rowOf(steps, 2, 'mtdB').result).toEqual({ kind: 'didNotRun' });
    expect(rowOf(steps, 4, 'mtdC').formula?.substituted, 'no substitution for a step that did not run').toBeUndefined();
    expect(rowOf(steps, 4, 'mtdC').other.map((o) => o.caption)).toContain('yearNoAdditional');
    expect(rowOf(steps, 3, 'Yt').other.map((o) => o.caption)).toContain('additionalNone');
  });

  it('a payslip whose run recorded no working shows absences, not zeroes', () => {
    const bare = explainPcb(
      {
        pcb: 402.65,
        epfEmployee: 0,
        zakat: 15,
        pcbMeta: {
          month: 1, n: 11, ytdNet: 0, epfClaimed: 0, pcbPaid: 0, P1: 75956.07,
          reliefs: { individual: 9000, spouse: 0, children: 0, disabledIndividual: 0, disabledSpouse: 0, lp: 0, total: 9000 },
        },
      },
      CURRENT,
    );
    if (bare.kind !== 'mtd') throw new Error('unreachable');
    expect(bare.trace, 'premise: no trace').toBeNull();
    const steps = stepsOf(bare);
    for (const [step, id] of [[1, 'M'], [1, 'taxOnP'], [1, 'mtdA'], [2, 'mtdB'], [3, 'CS'], [4, 'mtdC'], [5, 'E']] as const) {
      expect(rowOf(steps, step, id).result, `${step}/${id}`).toEqual({ kind: 'notRecorded' });
    }
    // …but the deducted figure is on the payslip whether or not the working is.
    expect(rowOf(steps, 5, 'total').result).toEqual(money(402.65));
  });
});

// ──────────── CS names P₂'s Table 1 row only when that row reproduces the recorded CS ────────────

describe('84c6bd0d — CS shows (P₂ − M) × R + B with values only for a confirmed Table 1 row', () => {
  it('premise: the fixture lands on the hand-worked P₂ and CS, and the engine’s own band function agrees', () => {
    const x = month();
    expect(x.chargeableIncomeWithAdditional).toBe(141475);
    expect(x.trace!.totalTaxYear).toBe(19768.75);
    expect(annualTaxFor(141475, 2, MY_PCB_BANDS)).toEqual({ tax: 19768.75, ...P2_BAND });
  });

  it('with the confirmed row: the substituted formula and M, R and B, beside the RECORDED CS', () => {
    const cs = rowOf(pcbLhdnSteps(month(), FMT, { p2Band: P2_BAND }), 3, 'CS');
    expect(cs.formula).toEqual({
      formula: 'lhdnCsFormula',
      substituted: 'max( 0, ( 141,475.00 − 100,000.00 ) × 25.00% + 9,400.00 )',
    });
    expect(cs.result, 'the figure is still the stored CS').toEqual(money(19768.75));
    expect(cs.other).toEqual([
      { caption: 'bracketM', value: money(100000) },
      { caption: 'bracketR', value: { kind: 'rate', rate: 0.25 } },
      { caption: 'bracketB', value: money(9400) },
      { caption: 'lhdnCsBracketLookedUpNote' },
    ]);
  });

  it('without one (the lookup was refused or did not reproduce CS): symbolic formula, recorded CS and the note', () => {
    for (const p2Band of [undefined, null]) {
      const cs = rowOf(pcbLhdnSteps(month(), FMT, { p2Band }), 3, 'CS');
      expect(cs.formula).toEqual({ formula: 'lhdnCsFormula' });
      expect(cs.result).toEqual(money(19768.75));
      expect(cs.other).toEqual([{ caption: 'lhdnCsBracketNote' }]);
    }
  });

  it('a row handed in for a month whose §D.2 did not run is ignored', () => {
    const cs = rowOf(pcbLhdnSteps(month({ bonus: false }), FMT, { p2Band: P2_BAND }), 3, 'CS');
    expect(cs.formula).toEqual({ formula: 'lhdnCsFormula' });
    expect(cs.result).toEqual({ kind: 'didNotRun' });
    expect(cs.other).toEqual([]);
  });

  it('the page asks for the row only for a resident month that ran §D.2 and carries its ruleset version', () => {
    const x = month();
    expect(pcbP2BandQuery(x, '2026.11')).toEqual({ P2: 141475, CS: 19768.75, category: 2, rulesetVersion: '2026.11' });
    expect(pcbP2BandQuery(x, null), 'no stamped version, no lookup').toBeNull();
    expect(pcbP2BandQuery(month({ bonus: false }), '2026.11'), 'no §D.2, no lookup').toBeNull();
    expect(pcbP2BandQuery({ ...x, calculationScheme: 'rep' }, '2026.11'), 'an incentive scheme substitutes its own').toBeNull();
  });

  it('both surfaces ask the same question of the same service', () => {
    for (const rel of ['app/payroll/pcb-detail/page.tsx', 'app/payroll/pcb-detail/shared.ts']) {
      const src = code(rel);
      expect(src, rel).toContain('pcbP2BandQuery(');
      expect(src, rel).toContain('pcbAdditionalBand(');
    }
    expect(code('app/payroll/pcb-detail/pcb-detail-view.tsx')).toContain('p2Band: ctx.p2Band');
  });
});

// ───────────────────── (b) nothing the retired cards showed was dropped ─────────────────────

describe('84c6bd0d — every datum the old 9.2 … 9.9 cards and the official Step 1 / Step 2 showed is still here', () => {
  it('every stored figure, listed here from the stamp itself, is a row result or an Other information value', () => {
    for (const x of [month(), month({ legacy: true })]) {
      const t = x.trace!;
      const shown = shownValues(stepsOf(x));
      /** Written out by hand from what the old cards printed — the member read, not the row it now sits on. */
      const expected: [string, PcbWorksheetValue][] = [
        // 9.2 relief
        ['reliefs.individual', money(x.reliefs.individual)],
        ['reliefs.spouse', money(x.reliefs.spouse)],
        ['reliefs.children (QC)', money(x.reliefs.children)],
        ['reliefs.disabledIndividual', money(x.reliefs.disabledIndividual)],
        ['reliefs.disabledSpouse', money(x.reliefs.disabledSpouse)],
        ['reliefs.lp', money(x.reliefs.lp)],
        ['reliefs.total', money(x.reliefs.total)],
        ['trace.lpAccumulated', money(t.lpAccumulated)],
        ['trace.lpCurrent', money(t.lpCurrent)],
        ['trace.childDeductionPerChild (Q)', money(t.childDeductionPerChild!)],
        ['trace.childCount (C)', { kind: 'count', count: t.childCount! }],
        // 9.3 remuneration legs
        ['ytdNetRemuneration', money(x.ytdNetRemuneration)],
        ['epfClaimedYtd', money(x.epfClaimedYtd)],
        ['trace.Y1', money(t.Y1)],
        ['trace.K1', money(t.K1)],
        ['trace.Y2', money(t.Y2)],
        ['trace.K2', money(t.K2)],
        ['trace.Yt', money(t.Yt)],
        ['trace.Kt', money(t.Kt)],
        ['trace.K2t', money(t.K2t)],
        ['remainingMonths (n)', { kind: 'count', count: x.remainingMonths }],
        ['month of year', { kind: 'text', text: `${x.month} / 12` }],
        ['n + 1', { kind: 'text', text: `${x.remainingMonths + 1}` }],
        // 9.4 P and P₂
        ['chargeableIncome (P)', money(x.chargeableIncome)],
        ['chargeableIncomeWithAdditional (P₂)', money(x.chargeableIncomeWithAdditional!)],
        // 9.5 [C], the bracket, the accumulators, the floors
        ['trace.M', money(t.M)],
        ['trace.R', { kind: 'rate', rate: t.R }],
        ['trace.B', money(t.B)],
        ['trace.taxOnP1', money(t.taxOnP1)],
        ['trace.Z', money(t.Z)],
        ['pcbPaidYtd (X)', money(x.pcbPaidYtd)],
        ['trace.mtdNormalCalc', money(t.mtdNormalCalc)],
        ['trace.mtdNormalFloored (A)', money(t.mtdNormalFloored)],
        ['trace.mtdAdditionalFloored (E)', money(t.mtdAdditionalFloored)],
        // 9.6 [D] and the summary
        ['trace.zakatCurrent (Z₁)', money(t.zakatCurrent)],
        ['payslip zakat line', money(x.zakat)],
        ['trace.zakatLeftover', money(t.zakatLeftover)],
        ['trace.mtdAdditionalCalc', money(t.mtdAdditionalCalc)],
        ['pcbSystem', money(x.pcbSystem)],
        ['pcbNormal', money(x.pcbNormal)],
        ['pcbAdditional', money(x.pcbAdditional)],
        ['pcb (deducted)', money(x.pcb)],
        // 9.7 / 9.8 the year
        ['trace.totalMtdYear (MTD (B))', money(t.totalMtdYear!)],
        ['trace.totalTaxYear (CS)', money(t.totalTaxYear!)],
      ];
      if (x.ytdGross != null) expected.push(['ytdGross (Y)', money(x.ytdGross)]);
      for (const [what, v] of expected) {
        expect(shown, `${what} is no longer shown (${t.roundingVersion === 2 ? 'v2' : 'legacy'})`).toContainEqual(v);
      }
      if (t.roundingVersion === 2) {
        expect(shown, 'the unrounded total of a round-once snapshot').toContainEqual(money(t.mtdBeforeRounding!));
      }
    }
  });

  it('every row of the official Step 1 and Step 2 sections lands on a figure the table shows', () => {
    for (const x of [month(), month({ bonus: false }), month({ legacy: true })]) {
      const shown = shownValues(stepsOf(x));
      for (const sec of [pcbMtdStep1Section(x), pcbMtdStep2Section(x)]) {
        for (const r of sec.rows) {
          expect(shown, `${sec.heading} · ${r.caption}`).toContainEqual(r.first);
        }
      }
    }
  });

  it('every substituted expression the cards printed is still printed, on its row', () => {
    for (const x of [month(), month({ bonus: false })]) {
      const exprs = shownExpressions(stepsOf(x));
      const blocks = [...pcbFormulaBlocks(x, FMT), ...pcbNormalMtdStep1Blocks(x, FMT)];
      for (const b of blocks) {
        for (const s of [b.substituted, b.calculation]) {
          if (typeof s === 'string') expect(exprs, `${b.key} ${s}`).toContain(s);
        }
      }
    }
  });

  it('the notes and sources the cards carried are in the Other information column', () => {
    const caps = shownCaptions(stepsOf(month()));
    for (const k of [
      'reliefFromSnapshot', 'bracketNote', 'monthsNote', 'floorNote', 'netMtdNote', 'currentZakat', 'netLeftover',
      'stepA', 'stepB', 'stepC', 'stepD', 'stepE', 'slipStep1Note', 'slipStep1PMeaning', 'slipStep1NormalRules',
      'slipStep1CombinedHeading', 'slipStep1CombinedFormula', 'slipStep1CurrentMtd', 'slipStep1CurrentRebate', 'slipStep1NetMtd',
      'additionalMtdDeducted', 'lhdnMtdCOnceNote',
    ]) {
      expect(caps, k).toContain(k);
    }
  });
});

// ─────────────────────── (c) Calculation Results match the rows above them ───────────────────────

describe('84c6bd0d — Calculation Results repeat figures the table already shows, on the matching rows', () => {
  it('net MTD, additional MTD, the deducted amount, the projected monthly MTD and the annual tax', () => {
    for (const x of [month(), month({ legacy: true }), month({ bonus: false })]) {
      const steps = stepsOf(x);
      const res = pcbCalculationResultsSection(x);
      const at = (caption: string) => res.rows.find((r) => r.caption === caption)?.first;
      expect(at('slipResultNetMtd')).toEqual(rowOf(steps, 1, 'netMtd').result);
      expect(at('slipResultNetMtd')).toEqual(rowOf(steps, 5, 'normalLeg').result);
      expect(at('slipResultAdditional')).toEqual(rowOf(steps, 5, 'additionalLeg').result);
      expect(at('slipResultFinal')).toEqual(rowOf(steps, 5, 'total').result);
      expect(at('slipResultProjected')).toEqual(rowOf(steps, 1, 'mtdA').result);
      expect(at('slipResultAnnualTax')).toEqual(rowOf(steps, 1, 'taxOnP').result);
      // …and every money figure the band prints is somewhere in the table.
      const shown = shownValues(steps);
      for (const r of res.rows) if (r.first.kind === 'money') expect(shown, r.caption).toContainEqual(r.first);
    }
  });
});

// ───────────────── (d) round once (v2) versus an older snapshot shown as recorded ─────────────────

describe('84c6bd0d — Release A snapshots show the single rounding; older ones only what they recorded', () => {
  it('roundingVersion 2: MTD (C) = CS − [MTD (B) + Z] with the stored values, then mtdBeforeRounding rounded once', () => {
    const x = month();
    const t = x.trace!;
    expect(t.roundingVersion, 'premise: a Release A snapshot').toBe(2);
    expect(t.mtdBeforeRounding, 'premise: the unrounded total was stored').not.toBeNull();
    const steps = stepsOf(x);
    expect(steps.map((s) => s.recordedOnly)).toEqual([false, false, false, false, false]);
    // Written out independently: the slip's own bracket, with this run's stored CS, MTD (B) and Z.
    expect(rowOf(steps, 4, 'mtdC').formula?.substituted).toBe(
      `${b2(t.totalTaxYear!)} − ( ${b2(t.totalMtdYear!)} + ${b2(t.Z)} )`,
    );
    expect(rowOf(steps, 4, 'mtdC').other.map((o) => o.caption)).toContain('lhdnMtdCOnceNote');
    expect(rowOf(steps, 5, 'beforeRounding').result).toEqual(money(t.mtdBeforeRounding!));
    const total = rowOf(steps, 5, 'total');
    expect(total.formula).toEqual({ formula: 'lhdnRoundUpFormula', substituted: b2(t.mtdBeforeRounding!) });
    expect(total.result).toEqual(money(x.pcbSystem));
    expect(total.emphasis).toBe('final');
  });

  it('an older snapshot: MTD (C) and the total show the recorded figures only, marked as recorded', () => {
    const x = month({ legacy: true });
    const t = x.trace!;
    expect(t.roundingVersion, 'premise: the round-once marker is absent').toBeUndefined();
    const steps = stepsOf(x);
    expect(steps.find((s) => s.step === 4)?.recordedOnly).toBe(true);
    expect(steps.find((s) => s.step === 5)?.recordedOnly).toBe(true);
    const c = rowOf(steps, 4, 'mtdC');
    expect(c.formula, 'no expression beside a figure it would not land on').toEqual({ formula: 'lhdnRecordedOnly' });
    expect(c.result, 'the recorded figure, untouched').toEqual(money(t.mtdAdditionalCalc));
    expect(c.other.map((o) => o.caption)).toContain('lhdnMtdCRecordedNote');
    expect(steps.find((s) => s.step === 5)?.rows.map((r) => r.id), 'no before-rounding row is invented').not.toContain('beforeRounding');
    expect(rowOf(steps, 5, 'total').other.map((o) => o.caption)).toContain('lhdnRecordedLegsNote');
    expect(rowOf(steps, 5, 'total').result).toEqual(money(x.pcbSystem));
  });
});

// ───────────────────── (e) one model on both surfaces, a PDF that fits, six catalogues ─────────────────────

describe('84c6bd0d — the screen and the PDF paint the same model, and the PDF clips nothing', () => {
  it('both surfaces build the table from `pcbLhdnSteps`, in their one 9.2 case', () => {
    const view = code('app/payroll/pcb-detail/pcb-detail-view.tsx');
    const shared = code('app/payroll/pcb-detail/shared.ts');
    for (const [name, src] of [['screen', view], ['pdf', shared]] as const) {
      const body = src.slice(src.indexOf("case 'mtdLhdnSteps':"), src.indexOf("case 'lhdnWorksheet':"));
      expect(body.length, `${name}: the 9.2 body`).toBeGreaterThan(200);
      expect(src, `${name} builds the model`).toContain('pcbLhdnSteps(');
      // The four columns, by their captions, on both surfaces.
      for (const k of ['lhdnColStep', 'lhdnColFormula', 'lhdnColResult', 'lhdnColOther', 'lhdnAdditionalBadge', 'lhdnRecordedBadge']) {
        expect(body, `${name} draws ${k}`).toContain(`t('${k}')`);
      }
    }
  });

  it('a long-name fixture: every drawn line stays inside its own column and on the page', async () => {
    const en = catalogue('en');
    const ms = catalogue('ms');
    for (const cat of [en, ms]) {
      // With P₂'s row, so the longest CS line (substitution plus M, R and B) is drawn too.
      const steps = pcbLhdnSteps(month(), FMT, { p2Band: P2_BAND });
      const rows: PcbSlipPdfGridRow[] = [];
      for (const s of steps) {
        rows.push({ band: `${cat[s.heading]} · ${cat.lhdnAdditionalBadge} · ${cat.lhdnRecordedBadge}`, additional: s.additional });
        for (const r of s.rows) {
          const formula: string[] = [];
          if (r.formula?.formula) formula.push(cat[r.formula.formula] ?? r.formula.formula);
          if (typeof r.formula?.substituted === 'string') formula.push(`= ${r.formula.substituted}`);
          if (typeof r.formula?.calculation === 'string') formula.push(`= ${r.formula.calculation}`);
          rows.push({
            cells: [
              [cat[r.caption] ?? r.caption],
              formula,
              [r.result?.kind === 'money' ? b2(r.result.amount) : 'Not recorded'],
              r.other.map((o) => cat[o.caption] ?? o.caption),
            ],
            strong: r.emphasis === 'final',
          });
        }
      }
      const ops: { text: string; x: number; width: number; minX: number; maxX: number; page: number }[] = [];
      const longName = 'Nurfarahanis Qistina binti Wan Muhammad Iskandar Zulkarnain Al-Haddad';
      const longCompany = 'Syarikat Contoh Perkhidmatan Pengurusan Sumber Manusia Bersepadu Sdn. Bhd.';
      const bytes = await renderPcbDetailPdf(
        {
          title: 'PCB / MTD calculation detail',
          subtitle: `${longName} · ${longCompany} · September 2026 · FICTIONALEMPLOYEECODEWITHNOSPACESATALL0001`,
          sections: [
            {
              heading: `9.2 ${cat.lhdnStepsHeading}`,
              columns: [],
              rows: [],
              grid: { headings: [cat.lhdnColStep, cat.lhdnColFormula, cat.lhdnColResult, cat.lhdnColOther], rows },
              note: cat.currencyNote.replace('{currency}', 'MYR'),
            },
            {
              heading: 'Identification',
              columns: ['A heading long enough to need two lines', 'Another long column heading'],
              labelColumn: 'Description',
              rows: [{ line: 'Σ(Y−K)', label: `Employee name: ${longName}`, cells: [longCompany, 'NOTRECORDEDWITHOUTANYSPACE'] }],
            },
          ],
          provenance: [`Our rendering for ${longName}, not the agency’s form.`],
        },
        (op) => ops.push(op),
      );
      expect(Buffer.from(bytes).subarray(0, 5).toString()).toBe('%PDF-');
      expect(ops.length, 'the probe saw the drawing').toBeGreaterThan(200);
      for (const op of ops) {
        expect(op.minX, `${op.text}: box starts on the page`).toBeGreaterThanOrEqual(0);
        expect(op.maxX, `${op.text}: box ends on the page`).toBeLessThanOrEqual(PCB_PDF_PAGE_WIDTH);
        expect(op.x, `"${op.text}" starts left of its column`).toBeGreaterThanOrEqual(op.minX - 0.01);
        expect(op.x + op.width, `"${op.text}" runs past its column (page ${op.page})`).toBeLessThanOrEqual(op.maxX + 0.01);
      }
      // Nothing was dropped to make it fit: the long name and every row caption reached the paper.
      const drawn = ops.map((o) => o.text).join(' ');
      for (const word of longName.split(' ')) expect(drawn).toContain(word);
      for (const s of steps) for (const r of s.rows) {
        const cap = pcbPdfText(cat[r.caption] ?? r.caption).split(/\s+/)[0];
        expect(drawn, `${r.id}`).toContain(cap);
      }
    }
  });

  it('every caption the model can emit is in all six catalogues, translated, with no ICU argument', () => {
    const en = catalogue('en');
    const emitted = new Set<string>();
    for (const x of [month(), month({ bonus: false }), month({ legacy: true })]) {
      for (const k of shownCaptions(stepsOf(x))) emitted.add(k);
      for (const s of stepsOf(x)) for (const r of s.rows) {
        if (r.formula?.formula) emitted.add(r.formula.formula);
        if (r.formula?.legend) emitted.add(r.formula.legend);
      }
    }
    for (const k of PCB_LHDN_STEP_KEYS) emitted.add(k);
    expect(emitted.size).toBeGreaterThan(60);
    for (const loc of LOCALES) {
      const blk = catalogue(loc);
      for (const k of emitted) {
        expect(blk[k], `payroll.pcbDetail.${k} in ${loc}`).toBeTruthy();
        expect(blk[k], `payroll.pcbDetail.${k} in ${loc} takes no ICU argument`).not.toMatch(/[{}]/);
      }
      if (loc === 'en') continue;
      for (const k of PCB_LHDN_STEP_KEYS) expect(blk[k], `${loc}.${k} is still the English string`).not.toBe(en[k]);
    }
    // The PDF issues English and Malay: none of the new captions folds to a question mark there.
    for (const loc of ['en', 'ms']) {
      const blk = catalogue(loc);
      for (const k of PCB_LHDN_STEP_KEYS) expect(pcbPdfText(blk[k]), `${loc}.${k}`).not.toContain('?');
    }
  });

  it('the correction-history strings are in all six catalogues with the same keys', () => {
    const keysOf = (loc: string) =>
      Object.keys((JSON.parse(read(`messages/${loc}.json`)) as { payrollTaxBasis: { pcbHistory: Record<string, string> } }).payrollTaxBasis.pcbHistory).sort();
    const en = keysOf('en');
    expect(en).toEqual([
      'button', 'colActor', 'colNew', 'colPrevious', 'colReason', 'colWhen', 'exempt', 'heading', 'intro', 'noAccess', 'none',
      'notRecorded', 'periodUnknown', 'reason', 'reasonReplaces', 'reasonReprocess', 'reasonReprocessRecalculated', 'taxable',
      'truncated', 'version',
    ]);
    for (const loc of LOCALES) expect(keysOf(loc), loc).toEqual(en);
  });
});

// ───────────────────────────── (f) the model holds no money arithmetic ─────────────────────────────

describe('84c6bd0d — the LHDN Steps model reads figures and never computes one', () => {
  it('no operator on a figure, except the n + 1 month count the screen has always printed', () => {
    const src = code('app/payroll/pcb-detail/lhdn-steps.ts');
    for (const op of ['Math.', 'toFixed', 'reduce(', 'parseFloat', 'Number(', 'max( 0,']) {
      expect(src, `lhdn-steps.ts must not use ${op}`).not.toContain(op);
    }
    // Every interpolation reads a value; the single allowed sum is the integer month count.
    const interpolations = [...src.matchAll(/\$\{([^{}]*)\}/g)].map((m) => m[1]);
    const arithmetic = interpolations.filter((e) => /[+*/]|\s-\s/.test(e));
    expect(arithmetic).toEqual(['x.remainingMonths + 1']);
    // And no figure is produced by arithmetic outside an interpolation either: every `money(` takes a
    // member or a trace pick, never an expression.
    for (const m of src.matchAll(/money\(([^()]*)\)/g)) {
      expect(m[1], `money(${m[1]}) computes`).not.toMatch(/[+*/]|\s-\s/);
    }
  });
});
