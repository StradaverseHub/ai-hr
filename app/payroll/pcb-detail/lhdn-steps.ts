/**
 * 84c6bd0d (Release B, display only) — SEQUENCE 9 FROM 9.2 ON, IN THE LHDN SLIP'S OWN STEPS 1 TO 5.
 *
 * WHAT CHANGED AND WHAT DID NOT. Until this round sequence 9 was twelve cards in the order this screen grew
 * (relief, K₂, P, [C], the Table 1 row, the accumulators, the floors, [D], a summary, [E], the additional
 * remuneration figures, the lettered steps) followed by the official slip's two numbered items. The
 * reporter compares our page with the LHDN calculation slip row by row, and the slip runs:
 *
 *     Step 1  MTD on net normal remuneration (every symbol, the annual tax, [C], the net MTD)
 *     Step 2  MTD to be deducted — the year's MTD already accounted for, MTD (B)
 *     Step 3  annual tax including the additional remuneration (Yₜ, Kₜ, P₂, CS)
 *     Step 4  MTD on the additional remuneration, MTD (C) = CS − [MTD (B) + Z]
 *     Step 5  MTD that must be deducted
 *
 * So the same recorded figures are now laid out as those five steps, ONE ROW PER FIGURE, in four columns:
 * label · formula with the values substituted · result · other information. Every datum the twelve cards
 * showed is still here — mapped to its row, or carried in the row's Other information column — and
 * test/84c6bd0d-pcb-lhdn-steps.test.ts proves it value by value against an independently listed set.
 *
 * ⚠️ ONE MODEL, TWO SURFACES. `pcb-detail-view.tsx` paints this list as a table and `shared.ts` paints the
 * SAME list into the downloaded PDF, so the two cannot carry a different row, a different order or a
 * different expression — the device `pcbFormulaBlocks` and `pcbDetailLayout` already use.
 *
 * ⚠️ IT STILL DOES NO MONEY ARITHMETIC. Every amount is a member of `explainPcb`'s result, which reads the
 * payslip's own `pcbMeta` stamp; every expression is string assembly over those stored figures with the
 * caller's injected formatters; every substituted expression comes from `./formulas.ts`
 * (`pcbFormulaBlocks`, `pcbNormalMtdStep1Blocks`, `pcbLhdnSubstitutions`). The only operator on a figure in
 * this file is the `n + 1` month COUNT the screen and the PDF have printed since r351.
 * Where the engine stored no figure the row says so (`notRecorded`, `notSeparatelyRecorded`,
 * `didNotRun`) instead of deriving one, exactly as the cards did.
 *
 * ⚠️ OLDER SNAPSHOTS ARE SHOWN AS RECORDED. From Release A (roundingVersion 2) the engine keeps MTD (C)
 * unrounded and rounds once, at the end; the Step 4 row then substitutes CS, MTD (B) and Z and Step 5 shows
 * `mtdBeforeRounding` and the single round-up. A payslip calculated before that change carries legs that
 * were rounded first and, in a bonus month with zakat, an MTD (C) taken from the earlier reading of Step 4.
 * Substituting today's formula beside that recorded figure would print an expression that does not land
 * on it, so those rows show the recorded figure only and say so. Nothing is recomputed.
 */
import { pcbBasisLabels, type PcbExplanation, type PcbWorksheetValue } from '@/core/pcb-explain';
import {
  pcbFormulaBlocks,
  pcbFormulaByKey,
  pcbLhdnSubstitutions,
  pcbNormalMtdStep1Blocks,
  type PcbFormulaBlock,
  type PcbFormulaFormat,
} from './formulas';

/** The formula column of one row. Every string is either a caption key or an assembled substitution. */
export type PcbLhdnFormula = {
  /** Caption key of the symbolic formula (or of a short statement such as "from Step 2"). */
  formula?: string;
  /** Caption key printed under the formula when one published formula serves two calculations. */
  legend?: string;
  /** The values substituted. UNDEFINED ⇒ no values line at all; NULL ⇒ this run recorded none. */
  substituted?: string | null;
  /** One step further along, still only stored figures. Absent where the engine kept no intermediate. */
  calculation?: string;
};

/** One entry of the Other information column: a caption, and the recorded figure it names when it has one. */
export type PcbLhdnOther = { caption: string; value?: PcbWorksheetValue };

export type PcbLhdnRow = {
  /** Stable and language-neutral: tests and the two surfaces address a row by it. */
  id: string;
  /** Caption key (payroll.pcbDetail) of the row's label, symbol included. */
  caption: string;
  formula: PcbLhdnFormula | null;
  /** The figure the row lands on. NULL ⇒ the row has no figure of its own. */
  result: PcbWorksheetValue | null;
  /** 'subtotal' — a step's own result; 'final' — the amount the month deducts. */
  emphasis?: 'subtotal' | 'final';
  other: PcbLhdnOther[];
};

export type PcbLhdnStep = {
  step: 1 | 2 | 3 | 4 | 5;
  heading: string;
  /** Steps 3 and 4: the marked additional-remuneration block. */
  additional: boolean;
  /** True where the rows show recorded figures only, because the snapshot predates the single rounding. */
  recordedOnly: boolean;
  /** Caption keys printed under the step's band before its rows — the slip's own headline formula. */
  intro: { caption: string; formula?: boolean }[];
  rows: PcbLhdnRow[];
};

const NOT_RECORDED: PcbWorksheetValue = { kind: 'notRecorded' };
const NOT_SEPARATE: PcbWorksheetValue = { kind: 'notSeparatelyRecorded' };
const DID_NOT_RUN: PcbWorksheetValue = { kind: 'didNotRun' };
const money = (amount: number): PcbWorksheetValue => ({ kind: 'money', amount });
const text = (value: string): PcbWorksheetValue => ({ kind: 'text', text: value });

const fromBlock = (b: PcbFormulaBlock | undefined): PcbLhdnFormula | null =>
  b == null
    ? null
    : {
        formula: b.formula,
        ...(b.legend ? { legend: b.legend } : {}),
        substituted: b.substituted,
        ...(b.calculation !== undefined ? { calculation: b.calculation } : {}),
      };
const notesOf = (b: PcbFormulaBlock | undefined): PcbLhdnOther[] => (b?.notes ?? []).map((caption) => ({ caption }));

/**
 * 84c6bd0d — WHEN the page asks for P₂'s Table 1 row, and with which RECORDED figures. Pure, so the screen and
 * the PDF ask the identical question. NULL — and no lookup at all — unless the payee is on the resident
 * table (an incentive scheme's CS is already substituted from its recorded rate and rebate), §D.2 ran (CS and
 * P₂ are on the stamp) and the payslip carries the ruleset version to look the row up in.
 */
export function pcbP2BandQuery(
  x: Extract<PcbExplanation, { kind: 'mtd' }>,
  rulesetVersion: string | null,
): { P2: number; CS: number; category: number; rulesetVersion: string } | null {
  const t = x.trace;
  const resident = !x.calculationScheme || x.calculationScheme === 'resident';
  if (!resident || t == null || t.totalTaxYear == null || x.chargeableIncomeWithAdditional == null || !rulesetVersion) return null;
  return { P2: x.chargeableIncomeWithAdditional, CS: t.totalTaxYear, category: t.category, rulesetVersion };
}

/**
 * Sequence 9 from 9.2 onward, as the LHDN slip's Steps 1 to 5.
 *
 * @param x what `explainPcb` read off the payslip — the ONLY source of a figure here.
 * @param f the caller's formatters, the same three `pcbFormulaBlocks` takes.
 */
export function pcbLhdnSteps(
  x: Extract<PcbExplanation, { kind: 'mtd' }>,
  f: PcbFormulaFormat,
  /** P₂'s Table 1 row from `pcbAdditionalBand` (core/payroll-view.ts) — present ONLY when the engine's own band
   *  function, in the run's ruleset, reproduces the recorded CS to the sen. NULL/absent ⇒ CS as recorded. */
  opts: { p2Band?: { M: number; R: number; B: number } | null } = {},
): PcbLhdnStep[] {
  const t = x.trace;
  const fb = pcbFormulaByKey(pcbFormulaBlocks(x, f));
  // The four expressions this table adds, assembled in ./formulas.ts with every other substitution.
  const sub = pcbLhdnSubstitutions(x, f, opts.p2Band);
  // The official slip's own Step 1 net: max(0, A − Z₁) landing on the NORMAL leg, never on the combined PCB.
  const normalNet = pcbNormalMtdStep1Blocks(x, f).find((b) => b.heading === 'slipStep1NetMtd');
  const resident = !x.calculationScheme || x.calculationScheme === 'resident';
  const rebate = x.calculationScheme !== 'c_suite';
  /** §D.2 ran: the engine stamps CS and MTD (B) only in a month that paid additional remuneration. */
  const additionalRan = t != null && t.totalTaxYear != null && t.totalMtdYear != null;
  /** Release A's round-once working. Absent on every payslip calculated before it. */
  const roundOnce = t != null && t.roundingVersion === 2;
  const recordedOnly = t != null && !roundOnce;
  const L = pcbBasisLabels(x.basis);
  const wholeMonth = x.basis != null && x.basis.prior != null;
  const fromTrace = (pick: (tr: NonNullable<typeof t>) => number): PcbWorksheetValue => (t ? money(pick(t)) : NOT_RECORDED);
  const stepRan = (pick: (tr: NonNullable<typeof t>) => number | null): PcbWorksheetValue => {
    if (t == null) return NOT_RECORDED;
    const v = pick(t);
    return v == null ? DID_NOT_RUN : money(v);
  };

  // ── Step 1 — MTD on net normal remuneration, additional remuneration excluded ──────────────────────
  const step1: PcbLhdnRow[] = [
    { id: 'sumYK', caption: 'compAccNet', formula: null, result: money(x.ytdNetRemuneration), other: [] },
    // LHDN's gross Y. Stamped since 4011903e; an older payslip kept only Σ(Y − K), and the row says so.
    { id: 'Y', caption: 'lhdnY', formula: null, result: x.ytdGross != null ? money(x.ytdGross) : NOT_SEPARATE, other: [] },
    { id: 'K', caption: 'compEpfClaimed', formula: null, result: money(x.epfClaimedYtd), other: [] },
    { id: 'Y1', caption: 'compY1', formula: null, result: fromTrace((tr) => tr.Y1), other: [] },
    { id: 'K1', caption: 'compK1', formula: null, result: t ? money(t.K1) : money(x.epfThisMonth), other: [] },
    { id: 'Y2', caption: 'compY2', formula: null, result: fromTrace((tr) => tr.Y2), other: [] },
    { id: 'K2', caption: 'compK2', formula: null, result: fromTrace((tr) => tr.K2), other: [] },
    {
      id: 'n',
      caption: 'compN',
      formula: null,
      // A COUNT, as the official Step 1 section has always carried it (`worksheetN`).
      result: { kind: 'count', count: x.remainingMonths },
      other: [{ caption: 'monthOfYear', value: text(`${x.month} / 12`) }],
    },
    {
      id: 'n1',
      caption: 'monthsDivisor',
      formula: { formula: 'lhdnN1Formula', substituted: sub.n1 ?? undefined },
      // A month COUNT, not money — the same `n + 1` this screen and the PDF have printed since r351.
      result: text(`${x.remainingMonths + 1}`),
      other: [{ caption: 'monthsNote' }],
    },
    { id: 'D', caption: 'reliefIndividual', formula: null, result: money(x.reliefs.individual), other: [] },
    { id: 'S', caption: 'reliefSpouse', formula: null, result: money(x.reliefs.spouse), other: [] },
    { id: 'Du', caption: 'reliefDisabledIndividual', formula: null, result: money(x.reliefs.disabledIndividual), other: [] },
    { id: 'Su', caption: 'reliefDisabledSpouse', formula: null, result: money(x.reliefs.disabledSpouse), other: [] },
    {
      id: 'Q',
      caption: 'lhdnQ',
      formula: null,
      result: t?.childDeductionPerChild != null ? money(t.childDeductionPerChild) : NOT_RECORDED,
      other: [],
    },
    {
      id: 'C',
      caption: 'reliefChildCount',
      formula: null,
      // The FIELD, not the trace (r369): a payslip predating r359 never recorded C.
      result: t?.childCount != null ? { kind: 'count', count: t.childCount } : NOT_RECORDED,
      other: [],
    },
    { id: 'QC', caption: 'reliefChildren', formula: null, result: money(x.reliefs.children), other: [] },
    { id: 'sumLP', caption: 'reliefLpAccumulated', formula: null, result: fromTrace((tr) => tr.lpAccumulated), other: [] },
    { id: 'LP1', caption: 'reliefLpCurrent', formula: null, result: fromTrace((tr) => tr.lpCurrent), other: [] },
    { id: 'LP', caption: 'reliefLpCombined', formula: null, result: money(x.reliefs.lp), other: [] },
    {
      id: 'reliefs',
      caption: 'reliefTotal',
      formula: null,
      result: money(x.reliefs.total),
      emphasis: 'subtotal',
      // WHICH relief position this is. A silent fallback would explain a closed month with a position that
      // did not exist when it ran.
      other: [{ caption: x.reliefSource === 'snapshot' ? 'reliefFromSnapshot' : 'reliefFromCurrent' }],
    },
    {
      id: 'P',
      caption: 'lhdnP',
      formula: fromBlock(fb.p1),
      result: money(x.chargeableIncome),
      emphasis: 'subtotal',
      other: [...notesOf(fb.p1), { caption: 'slipStep1PMeaning' }, { caption: 'stepB' }],
    },
  ];
  if (resident) {
    step1.push(
      { id: 'M', caption: 'bracketM', formula: null, result: fromTrace((tr) => tr.M), other: [{ caption: 'bracketNote' }] },
      { id: 'R', caption: 'bracketR', formula: null, result: t ? { kind: 'rate', rate: t.R } : NOT_RECORDED, other: [] },
      { id: 'B', caption: 'bracketB', formula: null, result: fromTrace((tr) => tr.B), other: [] },
    );
  } else {
    step1.push({ id: 'R', caption: 'bracketR', formula: null, result: t ? { kind: 'rate', rate: t.R } : NOT_RECORDED, other: [{ caption: 'schemeWorkingNote' }] });
    if (rebate) step1.push({ id: 'T', caption: 'schemeRebate', formula: null, result: t?.T == null ? NOT_RECORDED : money(t.T), other: [] });
  }
  step1.push(
    {
      id: 'taxOnP',
      caption: 'bracketTaxOnP',
      // The inner bracket of [C] on its own row, landing on the stored `taxOnP1`. The engine floors it at
      // zero (B carries the rebate as a negative amount), and so does the substitution, as in [C] itself.
      formula: {
        formula: resident ? 'lhdnTaxOnPFormula' : rebate ? 'lhdnTaxOnPSchemeRebateFormula' : 'lhdnTaxOnPSchemeFormula',
        substituted: sub.taxOnP,
      },
      result: fromTrace((tr) => tr.taxOnP1),
      emphasis: 'subtotal',
      other: [],
    },
    { id: 'Z', caption: 'priorZakat', formula: null, result: fromTrace((tr) => tr.Z), other: [] },
    { id: 'X', caption: 'priorPcb', formula: null, result: money(x.pcbPaidYtd), other: [] },
    {
      id: 'mtdA',
      caption: 'slipStep1CurrentMtd',
      formula: fromBlock(fb.mtd),
      result: fromTrace((tr) => tr.mtdNormalCalc),
      emphasis: 'subtotal',
      other: [...notesOf(fb.mtd), { caption: 'stepC' }],
    },
    {
      id: 'A',
      caption: 'netA',
      formula: { formula: 'lhdnRm10Formula' },
      result: fromTrace((tr) => tr.mtdNormalFloored),
      other: [{ caption: 'floorNote' }],
    },
    {
      id: 'Z1',
      caption: 'slipStep1CurrentRebate',
      formula: null,
      result: t ? money(t.zakatCurrent) : money(x.zakat),
      // The payslip's own zakat line beside the figure the working used: normally the same number.
      other: [{ caption: 'currentZakat', value: money(x.zakat) }],
    },
    {
      id: 'netMtd',
      caption: 'slipStep1NetMtd',
      formula: normalNet ? { formula: normalNet.formula, substituted: normalNet.substituted } : null,
      result: normalNet?.result == null ? NOT_RECORDED : money(normalNet.result),
      emphasis: 'subtotal',
      other: [...notesOf(normalNet), { caption: 'slipStep1Note' }],
    },
  );

  // ── Step 2 — MTD to be deducted: the year's MTD already accounted for, MTD (B) = Step 1 [E] ────────
  const mtdB = stepRan((tr) => tr.totalMtdYear);
  const step2: PcbLhdnRow[] = [
    {
      id: 'mtdB',
      caption: 'lhdnMtdB',
      formula: fromBlock(fb.year),
      result: mtdB,
      emphasis: 'subtotal',
      other: [...notesOf(fb.year), { caption: 'stepE' }],
    },
  ];

  // ── Step 3 — annual tax including the additional remuneration (CS on P₂) ──────────────────────────
  const cs = stepRan((tr) => tr.totalTaxYear);
  const p2Result: PcbWorksheetValue =
    x.chargeableIncomeWithAdditional != null ? money(x.chargeableIncomeWithAdditional) : t ? DID_NOT_RUN : NOT_RECORDED;
  const step3: PcbLhdnRow[] = [
    {
      id: 'Yt',
      caption: 'additionalAmount',
      formula: null,
      result: fromTrace((tr) => tr.Yt),
      other: t && !additionalRan ? [{ caption: 'additionalNone' }] : [],
    },
    { id: 'Kt', caption: 'additionalEpf', formula: null, result: fromTrace((tr) => tr.Kt), other: [] },
    {
      id: 'K2t',
      caption: 'compK2t',
      formula: null,
      result: t == null ? NOT_RECORDED : t.Yt > 0 ? money(t.K2t) : DID_NOT_RUN,
      other: [],
    },
    {
      id: 'P2',
      caption: 'additionalChargeable',
      formula: fromBlock(fb.p2) ?? { formula: 'p2Formula' },
      result: p2Result,
      emphasis: 'subtotal',
      other: notesOf(fb.p2),
    },
    {
      id: 'CS',
      caption: 'lhdnCs',
      // THE TABLE 1 ROW FOR P₂ IS NOT RECORDED: the engine stores M, R and B for P only, and CS as a result.
      // 84c6bd0d (coordinator, plan item "each with its formula and values") — when `pcbAdditionalBand` found
      // P₂'s row with the engine's own band function in the run's ruleset AND that row reproduces the recorded
      // CS to the sen, its M, R and B are substituted and named in Other information. Otherwise the symbolic
      // formula stays and the note says CS is shown as recorded. Either way the RESULT is the stored CS.
      formula: fromBlock(fb.schemeAnnual) ?? (sub.cs ? { formula: 'lhdnCsFormula', substituted: sub.cs } : { formula: 'lhdnCsFormula' }),
      result: cs,
      emphasis: 'subtotal',
      other: fb.schemeAnnual
        ? notesOf(fb.schemeAnnual)
        : sub.cs && opts.p2Band
          ? [
              { caption: 'bracketM', value: money(opts.p2Band.M) },
              { caption: 'bracketR', value: { kind: 'rate', rate: opts.p2Band.R } },
              { caption: 'bracketB', value: money(opts.p2Band.B) },
              { caption: 'lhdnCsBracketLookedUpNote' },
            ]
          : additionalRan
            ? [{ caption: 'lhdnCsBracketNote' }]
            : [],
    },
  ];

  // ── Step 4 — MTD on the additional remuneration: MTD (C) = CS − [MTD (B) + Z] ─────────────────────
  const mtdCFormula: PcbLhdnFormula =
    t == null
      ? { formula: 'lhdnMtdCFormula', substituted: null }
      : !additionalRan
        ? { formula: 'lhdnMtdCFormula' }
        : roundOnce
          ? { formula: 'lhdnMtdCFormula', substituted: sub.mtdC }
          : { formula: 'lhdnRecordedOnly' };
  const step4: PcbLhdnRow[] = [
    { id: 'CS4', caption: 'lhdnCs', formula: { formula: 'lhdnFromStep3' }, result: cs, other: [] },
    { id: 'mtdB4', caption: 'lhdnMtdB', formula: { formula: 'lhdnFromStep2' }, result: mtdB, other: [] },
    { id: 'Z4', caption: 'priorZakat', formula: { formula: 'lhdnFromStep1' }, result: fromTrace((tr) => tr.Z), other: [] },
    {
      id: 'mtdC',
      caption: 'lhdnMtdC',
      formula: mtdCFormula,
      result: fromTrace((tr) => tr.mtdAdditionalCalc),
      emphasis: 'subtotal',
      other:
        t == null
          ? []
          : !additionalRan
            ? [{ caption: 'yearNoAdditional' }]
            : roundOnce
              ? [{ caption: 'lhdnMtdCOnceNote' }]
              : [{ caption: 'lhdnMtdCRecordedNote' }],
    },
  ];

  // ── Step 5 — MTD that must be deducted ──────────────────────────────────────────────────────────
  const finalCaption = x.basis ? L.finalSystem : 'finalPcb';
  const step5: PcbLhdnRow[] = [
    { id: 'A5', caption: 'netA', formula: { formula: 'lhdnFromStep1' }, result: fromTrace((tr) => tr.mtdNormalFloored), other: [] },
    { id: 'E', caption: 'netE', formula: { formula: 'lhdnRm10FormulaC' }, result: fromTrace((tr) => tr.mtdAdditionalFloored), other: [] },
    {
      id: 'Z1_5',
      caption: 'netZ1',
      formula: null,
      result: t ? money(t.zakatCurrent) : money(x.zakat),
      other: t ? [{ caption: 'netLeftover', value: money(t.zakatLeftover) }] : [],
    },
  ];
  if (roundOnce && t) {
    // Release A: the two net legs are added unrounded and the total is rounded up to 5 sen ONCE.
    step5.push(
      {
        id: 'beforeRounding',
        caption: 'lhdnBeforeRounding',
        formula: fromBlock(fb.net),
        result: t.mtdBeforeRounding == null ? NOT_RECORDED : money(t.mtdBeforeRounding),
        emphasis: 'subtotal',
        other: notesOf(fb.net),
      },
      {
        id: 'total',
        caption: finalCaption,
        formula: {
          formula: 'lhdnRoundUpFormula',
          substituted: t.mtdBeforeRounding == null ? null : f.b2(t.mtdBeforeRounding),
        },
        result: money(x.pcbSystem),
        emphasis: 'final',
        other: [{ caption: 'netMtdNote' }, { caption: 'stepD' }, ...(x.basis ? [] : [{ caption: 'slipStep2Note' }])],
      },
    );
  } else {
    // Before Release A each leg was rounded first, so [D]'s expression lands on the deducted figure itself.
    step5.push({
      id: 'total',
      caption: finalCaption,
      formula: fromBlock(fb.net),
      result: money(x.pcbSystem),
      emphasis: 'final',
      other: [
        ...notesOf(fb.net),
        ...(recordedOnly ? [{ caption: 'lhdnRecordedLegsNote' }] : []),
        { caption: 'netMtdNote' },
        { caption: 'stepD' },
        ...(x.basis ? [] : [{ caption: 'slipStep2Note' }]),
      ],
    });
  }
  // The two legs of what the month deducted — the figures Calculation Results prints beneath this table.
  step5.push(
    { id: 'normalLeg', caption: 'lhdnOfWhichNormal', formula: null, result: money(x.pcbNormal), other: [] },
    {
      id: 'additionalLeg',
      caption: wholeMonth ? 'additionalMtdMonth' : 'additionalMtdDeducted',
      formula: null,
      result: money(x.pcbAdditional),
      other: [],
    },
  );
  // The deduction gets its OWN labelled row whenever the working does not explain it — a hand-set PCB, or
  // an additional run that deducted only the month's increase. Never the quiet answer to the steps above.
  if (x.basis) {
    step5.push({
      id: 'deducted',
      caption: L.finalDeducted,
      formula: null,
      result: money(x.pcb),
      emphasis: 'final',
      other: [{ caption: L.note }],
    });
  }

  return [
    {
      step: 1,
      heading: 'lhdnStep1Heading',
      additional: false,
      recordedOnly: false,
      // [A] is section 9.1 (unchanged); the step letter is named here so the slip's Step 1 reads [A] → [E].
      intro: [{ caption: 'stepA' }, { caption: 'slipStep1CombinedHeading' }, { caption: 'slipStep1CombinedFormula', formula: true }],
      rows: step1,
    },
    { step: 2, heading: 'lhdnStep2Heading', additional: false, recordedOnly: false, intro: [], rows: step2 },
    { step: 3, heading: 'lhdnStep3Heading', additional: true, recordedOnly: false, intro: [], rows: step3 },
    { step: 4, heading: 'lhdnStep4Heading', additional: true, recordedOnly: recordedOnly && additionalRan, intro: [], rows: step4 },
    { step: 5, heading: 'lhdnStep5Heading', additional: false, recordedOnly, intro: [], rows: step5 },
  ];
}

/** Every caption key the model can emit, for the six-catalogue sweep. Static, so the i18n scan can see it. */
export const PCB_LHDN_STEP_KEYS = [
  'lhdnStepsHeading',
  'lhdnStep1Heading',
  'lhdnStep2Heading',
  'lhdnStep3Heading',
  'lhdnStep4Heading',
  'lhdnStep5Heading',
  'lhdnColStep',
  'lhdnColFormula',
  'lhdnColResult',
  'lhdnColOther',
  'lhdnAdditionalBadge',
  'lhdnRecordedBadge',
  'lhdnY',
  'lhdnQ',
  'lhdnP',
  'lhdnN1Formula',
  'lhdnTaxOnPFormula',
  'lhdnTaxOnPSchemeFormula',
  'lhdnTaxOnPSchemeRebateFormula',
  'lhdnRm10Formula',
  'lhdnRm10FormulaC',
  'lhdnMtdB',
  'lhdnCs',
  'lhdnCsFormula',
  'lhdnCsBracketNote',
  'lhdnCsBracketLookedUpNote',
  'lhdnMtdC',
  'lhdnMtdCFormula',
  'lhdnMtdCOnceNote',
  'lhdnMtdCRecordedNote',
  'lhdnRecordedOnly',
  'lhdnFromStep1',
  'lhdnFromStep2',
  'lhdnFromStep3',
  'lhdnBeforeRounding',
  'lhdnRoundUpFormula',
  'lhdnRecordedLegsNote',
  'lhdnOfWhichNormal',
] as const;
