import type { PcbExemptionDetail } from '@/core/pcb-exemptions';
import { pcbExemptionTable } from './exemption-table';
/**
 * Feedback 45df860a — THE ONE PCB / MTD calculation screen, shared by Transaction Detail and the
 * Individual Payslip.
 *
 * WHY IT IS A COMPONENT AND NOT TWO SCREENS. The reporter's own words: "This avoids having two different
 * PCB calculation engines or two different calculation displays." There was already one engine; there
 * were two displays in prospect (a drill-down on the payslip, a new panel on Transaction Detail), and two
 * displays of one calculation drift. Both entry points now LINK here, so there is exactly one.
 *
 * IT DOES NO ARITHMETIC. Not one figure on this screen is computed here: every number is read out of
 * `explainPcb`, which reads it out of the payslip's own `pcbMeta` stamp, which `pcbMonth` wrote at the
 * moment it deducted the tax. The substituted formula below is STRING ASSEMBLY over those stored figures
 * — the "= RM x" it ends on is the stored engine value, not this file's evaluation of the expression it
 * just printed. A screen that evaluated the formula itself could disagree with the payslip, and a screen
 * that disagrees with the payslip about tax is worse than no screen.
 *
 * WHICH PUTS THE WHOLE BURDEN ON THE EXPRESSION BEING THE RIGHT ONE. Since nothing here evaluates, a
 * printed term that does not belong is invisible in every test that checks numbers — it can only be
 * caught by reading the string against the engine. Three rules, each of which this screen got wrong once:
 *
 *   · P₁ AND P₂ ARE TWO CALCULATIONS OF ONE PUBLISHED FORMULA, NOT ONE CALCULATION WITH AN OPTIONAL LIMB.
 *     In a bonus month the engine runs §D.1 on P₁ and §D.2 on P₂, and P₂ re-estimates the projected EPF
 *     leg (K₂ₜ, not K₂) because the bonus has eaten into the same annual relief cap. Appending
 *     "+ (Yₜ − Kₜ)" to the P₁ line produced an expression belonging to neither, overshooting the P
 *     printed beside it by the whole bonus.
 *
 *     r351 REVERSED THE GUARD THAT HID THE LIMB, AND KEPT THE POINT BEHIND IT. The limb used to be
 *     printed only when `trace.Yt > 0`, so on most payslips the P line simply had no (Yₜ − Kₜ) term and
 *     did not look like the agency's formula at all. The specification publishes ONE P formula and its own
 *     worked examples annotate it "Where (Yt – Kt ) = 0" for a month with no additional pay, so the limb
 *     is now always printed — as that zero, in figures. It is still NOT `trace.Yt`: the zero is a fact
 *     about §D.1, which excludes additional remuneration in a bonus month too, and the bonus still
 *     reaches the page only through the second calculation. `test/pcb-detail.test.ts` still forbids
 *     `trace.Yt` in the P₁ expression, now reading it out of `formulas.ts` where the expression lives.
 *
 *   · THE LAST LINE IS §E.3 + §E.5, NOT A SUBTRACTION. Between the two calculated legs and the deducted
 *     figure sit the RM10 rule on each leg and two zero-clamped subtractions (zakat takes the normal leg
 *     first, only its remainder reaches the additional leg). "normal + additional − zakat" is a different
 *     number whenever a leg is under RM10 or the zakat exceeds it.
 *
 *   · THE WORKING IS NOT ALWAYS ABOUT THE DEDUCTED FIGURE, AND THERE ARE TWO WAYS THAT HAPPENS. An
 *     operator override replaces `statutory.pcb` and leaves `pcbMeta` alone; an ADDITIONAL (bonus /
 *     off-cycle) run deducts the month's INCREMENT while `pcbMeta` stays the cumulative month. Either
 *     way every figure below still describes a different number from the one on the payslip. The screen
 *     says which at the top, lands every working on `pcbSystem`, and prints the deduction on its own
 *     labelled line — never as the quiet answer to a formula that did not produce it.
 *
 * 7f251381 — AND THE SAME FIGURES AGAIN, IN LHDN'S ORDER. The block at the top of the screen is the
 * identical set of recorded numbers laid out as LHDN's worksheet lays them out, under LHDN's symbols, so
 * a reader can put the two sheets side by side and find the ROW that disagrees instead of only the total.
 * It is NOT a second calculation and not even a second mapping: `core/pcb-explain.ts` builds the row list
 * (symbol, caption key, value) and this file only paints it, so the mapping that could be wrong is
 * testable without rendering anything. The symbols are language-neutral and come from core untranslated;
 * only the captions are looked up, which is why no Malay caption is hardcoded here.
 *
 * r351 — AND THE SAME FIGURES ONE MORE TIME, IN THE AGENCY'S OWN FIVE STEPS. The page below is ordered
 * and titled by the specification's lettering (Step 1 [A] category, [B] chargeable income for a year,
 * [C] the monthly deduction on net normal remuneration, [D] the net deduction after zakat, [E] the total
 * for the year). It used to carry five differently-named blocks and a thirteen-step trace of this file's
 * own invention, which a reader holding the agency's worked example could not follow down the page. The
 * thirteen captions are retired in the catalogue, not deleted. Three further consequences:
 *
 *   · EVERY EXPRESSION NOW LIVES IN `./formulas.ts`, because the DOWNLOADED PDF carried none of them.
 *   · EACH STEP SHOWS FOUR ROWS — formula, actual values, calculation, result — and the third is ABSENT
 *     wherever the engine stored no intermediate, rather than being computed here.
 *   · THE FORMULA ROW IS THE AGENCY'S, WHICH PRINTS NO FLOORS, WHILE THE SUBSTITUTION KEEPS THE CLAMPS
 *     THE ENGINE APPLIED. The difference is not left to be noticed: §E's zero floors and the RM10 rule
 *     are a visible step of their own between [C] and [D].
 *
 * WHAT AN OLD PAYSLIP GETS. Runs processed before 45df860a carry no `trace`, so `explainPcb` hands back
 * `trace: null` and this screen says "not recorded for this run" in the places the legs would have gone.
 * It does NOT print them as RM 0.00 and it does NOT back-derive them from P: both would be a statement
 * about someone's tax that nobody computed. Historical months are deliberately never recomputed — the
 * figure on the screen must stay the figure that was deducted.
 *
 * 84c6bd0d — AND FROM 9.2 ON, THE LHDN SLIP'S OWN STEPS 1 TO 5, ONE ROW PER FIGURE. The twelve cards r351 and
 * r372 laid out (relief, K₂, P, [C] and its continuations, [D], the summary, [E], the additional remuneration
 * and the lettered steps), together with the official slip's two numbered items, became ONE four-column
 * table — label, formula with its values, result, other information — built by `./lhdn-steps.ts` and painted
 * by the PDF as well. Every figure the cards showed is a row or an Other information entry of it; 9.1 is
 * unchanged. The page is full width so the four columns have room.
 */
import { formatQualifyingChildCount } from '@/localization/child-qualification';
import { getTranslations } from 'next-intl/server';
import { Card } from '@/components/ui';
import { formatMoney } from '@/lib/money';
// ad7bc503 — CYCLE_LABEL and CATEGORY_LABEL moved to core/ so the DOWNLOADED document resolves the same
// two maps this screen does. They were private to this file and the document therefore printed neither
// the payroll cycle nor the marital tax status the reporter's section 1 asks for.
import { CATEGORY_LABEL, CYCLE_LABEL, pcbBasisLabels, pcbDetailLayout,pcbTaxCategoryIdentity } from '@/core/pcb-explain';
import type {
  PcbDetailBodySlot,
  PcbDetailEntry,
  PcbExplanation,
  PcbSlipSection,
  PcbWorksheet,
  PcbWorksheetValue,
} from '@/core/pcb-explain';
// r351 — THE SUBSTITUTED EXPRESSIONS MOVED OUT OF THIS FILE, and not for tidiness: the DOWNLOADED PDF
// carried none of them. One assembly, painted by this screen and by `shared.ts`, is the only way the
// promise that the document shows "the same calculation details displayed on screen" survives an edit.
import { pcbFormulaBlocks, pcbFormulaByKey } from './formulas';
// 84c6bd0d — sequence 9 from 9.2 on, as the LHDN slip's Steps 1 to 5. The same model `shared.ts` paints.
import { pcbLhdnSteps } from './lhdn-steps';

export type PcbDetailContext = {
  employeeCode: string | null;
  employeeName: string;
  company: string;
  /** Already formatted for the reader's locale by the caller ("January 2026"). */
  periodLabel: string;
  /** The raw stored period, `YYYY-MM` — the tax YEAR is read off it. */
  payPeriod: string;
  runType: string;
  runSeq: number;
  /** 84c6bd0d — the configured payroll cycle's name as the run recorded it (`payslipForReview.cycleName`).
   *  Optional: a caller without one gets the run-type word, which is what every screen showed before. */
  cycleName?: string | null;
  currency: string | null;
  /** Statutory ruleset version stamped on the payslip (`payslipProvenance`), or null when it predates it. */
  rulesetVersion: string | null;
  /** 84c6bd0d — P₂'s Table 1 row from `pcbAdditionalBand`: present only when it reproduces the recorded CS. */
  p2Band?: { M: number; R: number; B: number } | null;
  /**
   * ad7bc503 — the reporter's section 1, completed. IC, or the PASSPORT number when the employee has no
   * IC (`payslipForReview` already resolves which and says so), so the screen can LABEL which document it
   * is printing rather than calling a passport an identity card.
   */
  identityNumber: string | null;
  identityIsPassport: boolean;
  /** LHDN's tax reference (TIN), as recorded. Null ⇒ nothing was recorded; never an empty-looking zero. */
  taxNumber: string | null;
  /**
   * The s.48 category as STORED on the employee (1 / 2 / 3), which the screen prints both as the category
   * and — the reporter asks for both — as the marital tax status it means. ONE stored fact, printed twice
   * under the two headings the agency's own slip uses, rather than two facts that could disagree.
   *
   * ⚠️ NOT the same thing as `trace.category`, which is the category the RUN applied. Both are shown: a
   * disagreement between them is exactly the kind of after-the-fact edit this screen exists to surface,
   * and collapsing them into one row is how it would go unnoticed.
   */
  taxCategory: number | null;
};

function Row({ label, value, muted }: { label: string; value: React.ReactNode; muted?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-4 border-b border-border/60 py-1.5 text-sm last:border-0">
      <span className={muted ? 'text-muted-foreground' : ''}>{label}</span>
      <span className={`tabular-nums ${muted ? 'text-muted-foreground' : 'font-medium'}`}>{value}</span>
    </div>
  );
}

/**
 * Muted, secondary text — a module-level component on purpose. The `NotRecorded` helper further down
 * closes over `t` and so has to be created inside the render, which react-hooks/static-components
 * objects to at every use site; the rows ad7bc503 adds pass the resolved string in instead, so they add
 * no new instance of that objection to a file that already carries it.
 */
function Muted({ children }: { children: React.ReactNode }) {
  return <span className="font-normal text-muted-foreground">{children}</span>;
}

function Block({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <Card className="p-6">
      <h2 className="mb-3 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{title}</h2>
      {children}
    </Card>
  );
}

/**
 * 7f251381 — ONE LINE OF LHDN's WORKSHEET: its symbol, its caption, its figure.
 *
 * THE SYMBOL IS NOT TRANSLATED AND NOT STORED IN A CATALOGUE. Y, K₁, Σ(Y−K), M, R, B, Z, X are the same
 * characters on every copy of the form in every language — they are what the two sheets are matched on,
 * so a locale that "translated" one would break the matching this screen exists to enable. They come
 * through from `core/pcb-explain.ts` as data. The CAPTION beside each one is a key, resolved here, which
 * is why nothing in this file hardcodes a caption in any language.
 */
function WorksheetRow({
  symbol,
  label,
  value,
  previous,
}: {
  symbol: string;
  label: string;
  value: React.ReactNode;
  previous?: boolean;
}) {
  return (
    <div
      className={`flex items-baseline justify-between gap-4 border-b border-border/60 py-1.5 text-sm last:border-0 ${
        previous ? 'bg-amber-500/5' : ''
      }`}
    >
      <span className="flex min-w-0 items-baseline gap-2">
        <span
          aria-hidden={symbol ? undefined : true}
          className="inline-block w-16 shrink-0 font-mono text-xs font-semibold text-primary"
        >
          {symbol}
        </span>
        <span className="min-w-0">{label}</span>
      </span>
      <span className="shrink-0 tabular-nums font-medium">{value}</span>
    </div>
  );
}

/**
 * ad7bc503 — ONE LINE OF THE REPORTER'S CALCULATION SLIP: its line marker, its caption, one or two
 * figures, and the annual limit the agency's own schedule prints beside it.
 *
 * IT IS A SECOND LAYOUT AND NOT A SECOND SOURCE. `WorksheetRow` above draws LHDN's symbol block, which
 * has one figure per symbol; the reporter's sections 2, 4, 7 and 8 are SCHEDULES, with a Current column
 * and an Accumulated column and a limit — the shape of the paper form, which is why they need their own
 * row rather than a third optional prop on that one. Both are painted from a list built in core/, both
 * resolve their captions through the catalogue, and neither reads a figure of its own.
 */
function SlipRow({
  line,
  label,
  limit,
  first,
  second,
  third,
  sub,
  dual,
  triple,
}: {
  line: string;
  label: string;
  limit?: React.ReactNode;
  first: React.ReactNode;
  second?: React.ReactNode;
  third?: React.ReactNode;
  sub?: boolean;
  dual?: boolean;
  triple?: boolean;
}) {
  return (
    <div className="flex items-baseline gap-3 border-b border-border/60 py-1.5 text-sm last:border-0">
      <span
        aria-hidden={line ? undefined : true}
        className={`inline-block w-10 shrink-0 font-mono text-xs font-semibold ${sub ? 'text-muted-foreground' : 'text-primary'}`}
      >
        {line}
      </span>
      <span className={`min-w-0 flex-1 ${sub ? 'ps-3 text-muted-foreground' : ''}`}>{label}</span>
      {limit !== undefined && (
        <span className="w-24 shrink-0 text-end text-xs tabular-nums text-muted-foreground">{limit}</span>
      )}
      <span className="w-32 shrink-0 text-end tabular-nums font-medium">{first}</span>
      {dual && <span className="w-32 shrink-0 text-end tabular-nums font-medium">{second}</span>}
      {/* The children grid's weighting column: a property of the CATEGORY, so it is muted like the limit
          column rather than presented as one of this employee's own figures. */}
      {triple && (
        <span className="w-32 shrink-0 text-end tabular-nums text-muted-foreground">{third}</span>
      )}
    </div>
  );
}

/**
 * Formula and its substitution, side by side — requirement 14: never the symbols alone.
 *
 * r351 — FOUR ROWS, NOT THREE: formula → actual values → CALCULATION → result, which is the sequence the
 * reporter asked for. `calculation` is one step further along than `substituted` and it is OPTIONAL,
 * because it may contain nothing that is not itself a figure the engine wrote down. Where no intermediate
 * was stored the row is absent rather than computed here; `formulas.ts` decides that, per step, and says
 * why on the line where it decides it.
 *
 * `legend` is the sentence the agency prints BENEATH a formula when one published formula serves two
 * calculations — "Where (Yt – Kt) = 0" is its own wording. It sits directly under the symbols, because a
 * reader who meets the substitution first has already been told which leg they are reading.
 */
function Formula({
  formulaLabel,
  formula,
  legend,
  substitutedLabel,
  substituted,
  calculationLabel,
  calculation,
  resultLabel,
  result,
}: {
  formulaLabel: string;
  formula: string;
  legend?: string;
  substitutedLabel: string;
  substituted: React.ReactNode;
  calculationLabel?: string;
  calculation?: React.ReactNode;
  resultLabel: string;
  result: React.ReactNode;
}) {
  return (
    <div className="space-y-2 rounded-lg border border-border bg-muted/30 p-3">
      <div>
        <p className="text-xs uppercase tracking-wide text-muted-foreground">{formulaLabel}</p>
        <p className="break-words font-mono text-sm">{formula}</p>
        {legend && <p className="pt-1 text-xs text-muted-foreground">{legend}</p>}
      </div>
      <div>
        <p className="text-xs uppercase tracking-wide text-muted-foreground">{substitutedLabel}</p>
        <p className="break-words font-mono text-sm tabular-nums">{substituted}</p>
      </div>
      {calculation !== undefined && calculationLabel !== undefined && (
        <div>
          <p className="text-xs uppercase tracking-wide text-muted-foreground">{calculationLabel}</p>
          <p className="break-words font-mono text-sm tabular-nums">{calculation}</p>
        </div>
      )}
      <div className="flex items-baseline justify-between gap-4 border-t border-border pt-2">
        <span className="text-xs uppercase tracking-wide text-muted-foreground">{resultLabel}</span>
        <span className="font-mono text-sm font-semibold tabular-nums">{result}</span>
      </div>
    </div>
  );
}

export async function PcbDetailView({
  ctx,
  explanation,
  worksheet,
  slip,
  closing,
  exemptions = {source: 'unavailable', rows: []},
}: {
  ctx: PcbDetailContext;
  explanation: PcbExplanation;
  /** 7f251381 — the same figures in LHDN's worksheet order, assembled in core/. NULL only when the caller
   *  could not build one; the sheet is then simply absent rather than drawn empty. r372 places it as an
   *  unnumbered APPENDIX at the foot: every figure on it appears again in the numbered run below. */
  worksheet: PcbWorksheet | null;
  /** ad7bc503 — the reporter's sequences 2 to 8, assembled in core/ from reads the page did. An EMPTY
   *  list only when the explanation carries no working to itemise.
   *  ⚠️ WHERE EACH ONE GOES IS `pcbDetailLayout`'s ANSWER, not this array's order: it is placed by its
   *  heading, so a reordering in `pcbSlipSections` cannot renumber a tax document. */
  slip: readonly PcbSlipSection[];
  /** r361 — the official's closing trio: its two numbered steps (page 6) and its CALCULATION RESULTS
   *  band (page 7), assembled in core/ and placed by `pcbDetailLayout` — the two steps as the last steps
   *  of sequence 9, the results band as sequence 10.
   *  EMPTY for a flat-rate payee and for a run with no recorded working — neither has a monthly MTD
   *  calculation whose steps could be numbered, and three bands of "not recorded" would claim one does. */
  closing: readonly PcbSlipSection[];
  exemptions?: PcbExemptionDetail;
}) {
  const t = await getTranslations('payroll.pcbDetail');
  /**
   * ad7bc503 — THE SEVENTEEN RELIEF LINES ARE ALREADY WRITTEN, IN ALL SIX LOCALES, UNDER `taxRelief`.
   * The TP1 screen and the printed TP1 both resolve the agency's own wording from there, and a second
   * transcription of it under `payroll.pcbDetail` would be a second thing to keep in step with the form —
   * exactly what `localization/my/statutory-tables.ts` refuses for the catalogue itself. So a slip row
   * names its namespace and this picks the resolver; nothing here invents a caption.
   */
  const tr = await getTranslations('taxRelief');
  const cur = ctx.currency;
  const rm = (v: unknown) => formatMoney(v, cur);
  /** Bare 2-decimal number for use INSIDE a formula, where a currency prefix on every term is noise.
   *  The unit is stated once, on the line above each expression. */
  const b2 = (v: number) => v.toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const pct = (r: number) => `${(r * 100).toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`;
  /** r351 — the assembled expressions. `formulas.ts` chooses which stored figure goes where; these three
   *  formatters are the only thing this screen contributes to them, which is why they are injected. */
  const fb = pcbFormulaByKey(pcbFormulaBlocks(explanation, { b2, pct, int: (v: number) => `${v}` }));
  /** 84c6bd0d — Steps 1 to 5, built once with the same formatters; NULL for a payee with no MTD working. */
  const lhdn = explanation.kind === 'mtd' ? pcbLhdnSteps(explanation, { b2, pct, int: (v: number) => `${v}` }, { p2Band: ctx.p2Band }) : null;
  const NotRecorded = () => <span className="font-normal text-muted-foreground">{t('notRecordedShort')}</span>;
  /**
   * 7f251381 — ONE WORKSHEET CELL. This switch chooses a FORMATTER; it never chooses or computes a value.
   * Every `money` amount was read out of the payslip's stamp by `pcbWorksheet` in core/, so nothing on the
   * sheet is this file's arithmetic.
   *
   * THE THREE ABSENCES ARE THREE DIFFERENT SENTENCES and must not collapse into one dash:
   *   · notRecorded           — the run predates 45df860a and this leg was never written down.
   *   · notSeparatelyRecorded — the figure is real and was used, but only ever persisted netted into
   *                             another line (LHDN's gross Y lives inside Σ(Y − K)).
   *   · didNotRun             — §D.2 never executed, because the month paid no additional remuneration.
   * Printing "0.00" for any of the three would be a claim about someone's tax that nobody made.
   */
  const wsValue = (v: PcbWorksheetValue): React.ReactNode => {
    switch (v.kind) {
      case 'money':
        return rm(v.amount);
      case 'rate':
        return pct(v.rate);
      case 'count':
        return formatQualifyingChildCount(v.count);
      case 'text':
        return v.text;
      case 'caption':
        return <span className="font-normal text-muted-foreground">{t(v.caption)}</span>;
      case 'notSeparatelyRecorded':
        return <span className="font-normal text-muted-foreground">{t('worksheetNotSeparate')}</span>;
      case 'didNotRun':
        return <span className="font-normal text-muted-foreground">{t('worksheetDidNotRun')}</span>;
      case 'notRecorded':
        return <NotRecorded />;
    }
  };

  /**
   * r361 / r372 — ONE PAINTER FOR EVERY SLIP-SHAPED SECTION, AND THE ORDER IS NO LONGER THIS FILE'S.
   *
   * Every section the agency's own slip shapes as a ruled schedule — the children grid, the accumulated
   * block, the two deduction schedules, the rebate lines, the agency's two numbered steps and its
   * CALCULATION RESULTS band — is a `PcbSlipSection` built by `core/pcb-explain.ts` and painted HERE, once.
   * A second copy of this JSX is how one list quietly acquires a column, an absence wording or a caption
   * resolver the other does not have, on a document about somebody's tax.
   *
   * ⚠️ IT PAINTS AND DECIDES NOTHING. Every value goes through `wsValue`, which is a formatter chooser
   * with no arithmetic in it; every caption is resolved through the catalogue the ROW names; the line
   * marker is passed through untranslated. `test/ad7bc503-pcb-slip.test.ts` reads this function's own
   * source and refuses `explanation.`, `trace.`, `'0.00'` and `Number(` anywhere inside it.
   *
   * ⚠️ AND WHICH SECTIONS THERE ARE, AND IN WHAT ORDER, IS `pcbDetailLayout`'s ANSWER AND NOT THIS
   * FUNCTION'S. Until r372 the screen held the order as hand-placed JSX and the downloaded document held
   * it as imperative pushes — two lists, which had already drifted by five whole sections.
   */
  const slipBody = (sec: PcbSlipSection) => (
    <>
      <div className="flex items-baseline gap-3 border-b border-border pb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        <span className="inline-block w-10 shrink-0" aria-hidden="true" />
        <span className="min-w-0 flex-1" />
        {sec.limitColumn && <span className="w-24 shrink-0 text-end">{t(sec.limitColumn)}</span>}
        <span className="w-32 shrink-0 text-end">{t(sec.firstColumn)}</span>
        {sec.secondColumn && <span className="w-32 shrink-0 text-end">{t(sec.secondColumn)}</span>}
        {sec.thirdColumn && <span className="w-32 shrink-0 text-end">{t(sec.thirdColumn)}</span>}
      </div>
      {sec.rows.map((r) => (
        <SlipRow
          key={`${r.line}-${r.caption}`}
          line={r.line}
          label={r.ns === 'taxRelief' ? tr(r.caption) : t(r.caption)}
          limit={
            sec.limitColumn === undefined
              ? undefined
              : r.limit === undefined || r.limit === null
                ? t('slipNoLimit')
                : rm(r.limit)
          }
          first={wsValue(r.first)}
          second={r.second ? wsValue(r.second) : t('slipNoColumn')}
          third={r.third ? wsValue(r.third) : t('slipNoColumn')}
          sub={r.sub}
          dual={sec.secondColumn !== undefined}
          triple={sec.thirdColumn !== undefined}
        />
      ))}
      {sec.note && <p className="pt-2 text-xs text-muted-foreground">{t(sec.note)}</p>}
    </>
  );

  const cycleKey = CYCLE_LABEL[ctx.runType];
  /** 84c6bd0d — the CONFIGURED payroll cycle's name (payroll_batch.payroll_cycle_id → payroll_cycle.name, read
   *  by `payslipForReview`), and the run-type word only for a run that named no cycle (pre-0441, or a caller
   *  that did not pass one). The reporter's case: "Regular", never an internal code. */
  const cycleLabel = ctx.cycleName?.trim() || (cycleKey ? t(cycleKey) : ctx.runType);
  const taxYear = /^\d{4}/.exec(ctx.payPeriod)?.[0] ?? ctx.payPeriod;

  const trace = explanation.kind === 'mtd' ? explanation.trace : null;
  /** The three shapes, narrowed once, so a body below never re-asks which one it is drawing. */
  const mtd = explanation.kind === 'mtd' ? explanation : null;
  const categoryIdentity=pcbTaxCategoryIdentity(explanation);
  const flat = explanation.kind === 'flat' ? explanation : null;
  const custom = explanation.kind === 'custom' ? explanation : null;
  /** WHY the working and the deduction are different numbers, and the figure the working explains. With
   *  no basis `sys` IS `explanation.pcb` and every line below reads exactly as it always did. */
  const basis = explanation.basis;
  const sys = explanation.pcbSystem;
  // ad7bc503 — THE CAPTION SET NOW LIVES IN core/. It is read by the banner below AND by the downloaded
  // document (`pcbBasisSection`), which used to omit the banner altogether; one decision, two surfaces,
  // no second copy of an eight-branch ternary. Nothing about what this screen renders changed.
  const L = pcbBasisLabels(basis);

  const notes = (keys: readonly string[]) =>
    keys.map((k) => (
      <p key={k} className="pt-2 text-xs text-muted-foreground">
        {t(k)}
      </p>
    ));

  /**
   * ══ r372 — ONE BODY PER SLOT, AND THE SLOT UNION IS CLOSED ══
   *
   * The switch is EXHAUSTIVE over `PcbDetailBodySlot` and so is `shared.ts`'s, which is what turns "a
   * section reached the screen and not the paper" from a review note into a compile error. A slot added to
   * `pcbDetailLayout` that either surface has not drawn does not build.
   *
   * ⚠️ NOT ONE FIGURE IS COMPUTED HERE. Every number is read off `explanation` / `trace`, which read the
   * payslip's own `pcbMeta` stamp, and every expression comes from `./formulas.ts`. The bodies are the same
   * ones this screen has drawn since r351/r361; what changed in r372 is that their ORDER and their NUMBERS
   * are read from the shared list instead of being the order they happen to be written in.
   */
  const bodyFor = (slot: PcbDetailBodySlot): React.ReactNode => {
    switch (slot) {
      // ── Who and when. Requirement 1: the working must be tied to an employee, a company, a payroll
      //    month and a cycle, or it is a worksheet about nobody. ──
      case 'identification':
        return (
          <>
            <Row
              label={t('fieldEmployee')}
              value={ctx.employeeCode ? `${ctx.employeeCode} · ${ctx.employeeName}` : ctx.employeeName}
            />
            {/* ad7bc503 — the reporter's section 1 in full. The identity document is LABELLED for what it
                is: `payslipForReview` resolves IC first and falls back to the passport a non-Malaysian
                employee carries, and printing a passport number under "Identification No. (NRIC)" would be
                a false statement about a named person on a tax document. */}
            <Row
              label={ctx.identityIsPassport ? t('fieldPassport') : t('fieldIdentityNo')}
              value={ctx.identityNumber ?? <Muted>{t('notRecordedShort')}</Muted>}
            />
            <Row label={t('fieldTaxNumber')} value={ctx.taxNumber ?? <Muted>{t('notRecordedShort')}</Muted>} />
            <Row label={t('fieldCompany')} value={ctx.company} />
            <Row label={t('fieldPeriod')} value={ctx.periodLabel} />
            {/* ONE STORED FACT, PRINTED UNDER THE TWO HEADINGS THE AGENCY'S SLIP USES. `tax_category` IS
                the marital tax status — 1 single, 2 married with a spouse not working, 3 married with a
                spouse working — so the two rows cannot disagree, which two stored fields could. */}
            <Row
              label={t('fieldTaxCategory')}
              value={!categoryIdentity.applicable?t('taxCategoryNone'):categoryIdentity.category==null?<Muted>{t('notRecordedShort')}</Muted>:String(categoryIdentity.category)}
            />
            <Row
              label={t('fieldMaritalStatus')}
              value={
                categoryIdentity.labelKey?t(categoryIdentity.labelKey):<Muted>{t('notRecordedShort')}</Muted>
              }
            />
            <Row
              label={t('fieldCycle')}
              value={`${cycleLabel}${ctx.runSeq > 1 ? ` #${ctx.runSeq}` : ''}`}
            />
          </>
        );

      // ── WHICH FIGURE THIS SCREEN IS ABOUT, SAID FIRST. Above every working and outside every `kind`
      //    branch, because the sentence a reader needs before reading a single figure is that the working
      //    below lands on a number their payslip may not contain — because it was replaced by hand, or
      //    because this run deducted only the month's increase. Rendering the working without this makes
      //    the screen a competent-looking derivation of an amount nobody deducted. ──
      case 'basisBanner':
        return basis == null ? null : (
          <>
            <p className="mb-3 text-sm">{t(L.banner)}</p>
            <Row label={t(L.bannerSystem)} value={rm(basis.system)} />
            {basis.prior != null && <Row label={t('deltaPrior')} value={rm(basis.prior)} />}
            {/* The engine's own increment is worth a line only when it is NOT what was deducted — i.e.
                when an increment run was then also set by hand, and there are three figures to keep
                apart. */}
            {basis.kind === 'additionalRunManual' && basis.engineRun != null && (
              <Row label={t('deltaEngineRun')} value={rm(basis.engineRun)} />
            )}
            <Row label={t(L.bannerApplied)} value={rm(basis.applied)} />
            {basis.kind !== 'additionalRun' && (
              <Row label={t('overrideReason')} value={basis.reason || t('notRecordedShort')} />
            )}
          </>
        );

      // ── THE HONEST BANNER. It sits ABOVE the working, not under it, because a reader who scrolls past a
      //    table of dashes without seeing this will read the dashes as zeroes. r372 gives it a heading and
      //    puts it on the DOWNLOADED document too, which never carried it. ──
      case 'traceBanner':
        return <p className="text-sm">{t('traceNotRecorded')}</p>;

      // ── The working was never recorded at all (imported history, or a run predating the stamp). ──
      case 'unavailableCard':
        return (
          <>
            <Row label={t('netMtd')} value={rm(explanation.pcb)} />
            <p className="pt-2 text-sm text-muted-foreground">{t(explanation.kind==='not_subject'?'taxCategoryNoneExplanation':'unavailable')}</p>
          </>
        );

      // ── Flat rate: no reliefs, no accumulators, no bracket. An empty relief table would read as a gap;
      //    the flat percentage IS the whole calculation. ──
      case 'flatCard':
        return flat == null ? null : (
          <>
            <Row label={flat.nonResident ? t('flatNonResident') : t('flatIncentive')} value={pct(flat.rate)} />
            <Row label={t('flatRemuneration')} value={flat.trace ? rm(flat.trace.remuneration) : <NotRecorded />} />
            <Row label={t('flatAdditional')} value={flat.trace ? rm(flat.trace.additional) : <NotRecorded />} />
            <Row label={basis ? t(L.netSystem) : t('netMtd')} value={rm(sys)} />
            {basis && <Row label={t(L.netDeducted)} value={rm(explanation.pcb)} />}
            {/* r351 — the SAME assembly the document paints. `result` is still the figure the
                multiplication ACTUALLY produced (the whole month's `pcbSystem`), never the deduction: the
                stored remuneration above is the cumulative month on an additional run, and a hand-set PCB
                is not what any multiplication produced. There is no `calculation` row here on purpose —
                the only intermediate is (remuneration and additional summed) and the engine never stored
                that sum. */}
            {fb.flat && (
              <div className="mt-3">
                <Formula
                  formulaLabel={t('formulaLabel')}
                  formula={t(fb.flat.formula)}
                  substitutedLabel={t('substitutedLabel')}
                  substituted={fb.flat.substituted ?? <NotRecorded />}
                  resultLabel={t(fb.flat.resultLabel)}
                  result={rm(sys)}
                />
              </div>
            )}
            {/* The flat leg is truncated, rounded up to 5 sen and RM10-floored exactly as the MTD leg is,
                so the product above lands within 5 sen of the figure rather than on it. Said, not hidden. */}
            {notes(fb.flat?.notes ?? [])}
            {!flat.trace && <p className="pt-2 text-xs text-muted-foreground">{t('traceNotRecorded')}</p>}
          </>
        );

      // ── ADR 0183 — custom PCB set by HR: the number HR entered IS the method; a rate is applied to the
      //    remuneration the Non-Resident way, a fixed amount is deducted as entered. ──
      case 'customCard':
        return custom == null ? null : (
          <>
            {custom.method === 'rate'
              ? <Row label={t('customRate')} value={custom.rate != null ? pct(custom.rate) : <NotRecorded />} />
              : <Row label={t('customAmount')} value={custom.amount != null ? rm(custom.amount) : <NotRecorded />} />}
            {custom.method === 'rate' && <Row label={t('flatRemuneration')} value={custom.trace ? rm(custom.trace.remuneration) : <NotRecorded />} />}
            {custom.method === 'rate' && <Row label={t('flatAdditional')} value={custom.trace ? rm(custom.trace.additional) : <NotRecorded />} />}
            <Row label={basis ? t(L.netSystem) : t('netMtd')} value={rm(sys)} />
            {basis && <Row label={t(L.netDeducted)} value={rm(explanation.pcb)} />}
            {fb.custom && (
              <div className="mt-3">
                <Formula
                  formulaLabel={t('formulaLabel')}
                  formula={t(fb.custom.formula)}
                  substitutedLabel={t('substitutedLabel')}
                  substituted={fb.custom.substituted ?? <NotRecorded />}
                  resultLabel={t(fb.custom.resultLabel)}
                  result={rm(sys)}
                />
              </div>
            )}
            {notes(fb.custom?.notes ?? [])}
            {custom.method === 'rate' && !custom.trace && <p className="pt-2 text-xs text-muted-foreground">{t('traceNotRecorded')}</p>}
          </>
        );

      // ── Sequence 9's own heading. The reporter asked for ONE section called MTD CALCULATION with the
      //    working numbered beneath it; the band header is that section, and 9.1 (the category) and 9.2 (the
      //    LHDN slip's Steps 1 to 5, 84c6bd0d) are beneath it. ──
      case 'mtdBand':
        return null;

      // ── 9.1 / Step 1 [A] — the category. FIRST, because every later step depends on it: the B column of
      //    Table 1 is chosen by it and so is whether a spouse deduction exists at all. `trace.category` is
      //    the category the RUN applied, which is not necessarily the one stored on the employee today —
      //    the identification block above prints that one, and a disagreement between the two is exactly
      //    what this screen exists to surface. ──
      case 'mtdCategory':
        return (
          <>
            {mtd?.calculationScheme && <Row label={t('schemeLabel')} value={t(`scheme_${mtd.calculationScheme}`)} />}
            <Row
              label={t('bracketCategory')}
              value={trace && CATEGORY_LABEL[trace.category] ? t(CATEGORY_LABEL[trace.category]) : <NotRecorded />}
            />
            {/* `trace.childCount` is `number | null`; React renders null as NOTHING, so testing the
                trace instead of the field drew a silently empty cell on a tax explanation. Same defect
                as the PDF's, opposite symptom. See shared.ts's note at the equivalent row. */}
            <Row label={t('reliefChildCount')} value={trace?.childCount != null ? formatQualifyingChildCount(trace.childCount) : <NotRecorded />} />
          </>
        );

      // ── 84c6bd0d — 9.2: THE LHDN SLIP'S STEPS 1 TO 5, ONE ROW PER FIGURE, IN FOUR COLUMNS ──
      //    Label · formula with the values substituted · result · other information, from ONE model built in
      //    `./lhdn-steps.ts` that the downloaded PDF paints too. The twelve cards this replaced are re-seated
      //    in it row by row; nothing here chooses, computes or rounds a figure — `wsValue` picks a formatter
      //    and every string is a caption key or an assembled substitution. Steps 3 and 4 are the marked
      //    additional-remuneration block. ──
      case 'mtdLhdnSteps':
        return lhdn == null ? null : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[56rem] border-collapse text-sm">
                <thead>
                  <tr className="border-b border-border text-start text-xs font-semibold text-muted-foreground">
                    <th scope="col" className="w-[24%] py-2 pe-3 text-start">{t('lhdnColStep')}</th>
                    <th scope="col" className="py-2 pe-3 text-start">{t('lhdnColFormula')}</th>
                    <th scope="col" className="w-40 py-2 pe-3 text-end">{t('lhdnColResult')}</th>
                    <th scope="col" className="w-[24%] py-2 text-start">{t('lhdnColOther')}</th>
                  </tr>
                </thead>
                {lhdn.map((step) => (
                  <tbody key={step.step} data-lhdn-step={step.step}>
                    <tr className={step.additional ? 'border-s-4 border-primary bg-primary/10' : 'bg-muted/50'}>
                      <td colSpan={4} className="px-2 py-2 text-xs font-bold uppercase tracking-wide text-primary">
                        {t(step.heading)}
                        {step.additional && (
                          <span className="ms-2 rounded-full border border-primary/40 px-2 py-0.5 text-[10px] font-semibold normal-case tracking-normal">
                            {t('lhdnAdditionalBadge')}
                          </span>
                        )}
                        {step.recordedOnly && (
                          <span className="ms-2 rounded-full border border-border px-2 py-0.5 text-[10px] font-semibold normal-case tracking-normal text-muted-foreground">
                            {t('lhdnRecordedBadge')}
                          </span>
                        )}
                      </td>
                    </tr>
                    {step.intro.length > 0 && (
                      <tr className="border-b border-border/60">
                        <td colSpan={4} className="px-2 py-2">
                          {step.intro.map((i) => (
                            <p key={i.caption} className={i.formula ? 'break-words font-mono text-xs' : 'font-semibold'}>{t(i.caption)}</p>
                          ))}
                        </td>
                      </tr>
                    )}
                    {step.rows.map((r) => (
                      <tr
                        key={r.id}
                        data-lhdn-row={r.id}
                        className={`border-b border-border/60 align-top ${r.emphasis === 'final' ? 'bg-muted font-semibold' : r.emphasis === 'subtotal' ? 'font-medium' : ''}`}
                      >
                        <td className="py-1.5 pe-3">{t(r.caption)}</td>
                        <td className="py-1.5 pe-3">
                          {r.formula && (
                            <div className="space-y-0.5">
                              {r.formula.formula && <p className="break-words font-mono text-xs">{t(r.formula.formula)}</p>}
                              {r.formula.legend && <p className="text-xs text-muted-foreground">{t(r.formula.legend)}</p>}
                              {r.formula.substituted !== undefined && (
                                <p className="break-words font-mono text-xs tabular-nums">
                                  {r.formula.substituted === null ? <NotRecorded /> : `= ${r.formula.substituted}`}
                                </p>
                              )}
                              {r.formula.calculation !== undefined && (
                                <p className="break-words font-mono text-xs tabular-nums">{`= ${r.formula.calculation}`}</p>
                              )}
                            </div>
                          )}
                        </td>
                        <td className="py-1.5 pe-3 text-end tabular-nums">{r.result ? wsValue(r.result) : null}</td>
                        <td className="py-1.5 text-xs text-muted-foreground">
                          {r.other.map((o) => (
                            <p key={o.caption}>
                              {t(o.caption)}
                              {o.value ? <span className="tabular-nums text-foreground">{`: `}{wsValue(o.value)}</span> : null}
                            </p>
                          ))}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                ))}
              </table>
            </div>
            <p className="pt-2 text-xs text-muted-foreground">{t('currencyNote', { currency: cur ?? '—' })}</p>
          </>
        );

      // ── APPENDIX — 7f251381: THE SAME FIGURES, IN LHDN'S WORKSHEET ORDER, UNDER LHDN'S SYMBOLS ──
      //    Its job is to be laid beside the reporter's copy of LHDN's sheet and read down. It used to be
      //    the SECOND thing on the page, ahead of the reporter's own sequence 2, and every figure on it
      //    appears again below — which is why r372 moves it out of the numbered run to the foot rather
      //    than deleting it. The rows come from `pcbWorksheet` in core/; this loop paints them. The
      //    previous-employment rows are marked because they are the four the reporter's case turns on and
      //    the four LHDN's own sheet gives no line of their own. ──
      case 'lhdnWorksheet':
        return worksheet == null ? null : (
          <>
            <p className="mb-4 text-sm text-muted-foreground">{t(worksheet.note)}</p>
            {worksheet.sections.map((sec) => (
              <div key={sec.heading} className="mt-5 first:mt-0">
                <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  {t(sec.heading)}
                </h3>
                {sec.rows.map((r) => (
                  <WorksheetRow
                    key={r.caption}
                    symbol={r.symbol}
                    label={t(r.caption)}
                    value={wsValue(r.value)}
                    previous={r.previousEmployment}
                  />
                ))}
                {sec.note && <p className="pt-2 text-xs text-muted-foreground">{t(sec.note)}</p>}
              </div>
            ))}
          </>
        );

      // ── FOOTER — where these figures came from (requirement 15). Out of the numbered run: it is not a
      //    step of the agency's calculation, it is provenance for the whole page. ──
      case 'exemptions': {
        const table = pcbExemptionTable(exemptions, key => t(key), cur);
        return <>
          {table.rows.length ? <div className="overflow-x-auto"><table className="w-full text-sm">
            <thead><tr>{table.columns.map((column, index) => <th key={column} className={index ? 'px-3 py-2 text-right font-medium' : 'py-2 text-left font-medium'}>{column}</th>)}</tr></thead>
            <tbody>{table.rows.map(row => <tr key={row.label} className="border-t border-border"><td className="py-2 pr-3">{row.label}</td>{row.cells.map((cell, index) => <td key={index} className="px-3 py-2 text-right tabular-nums font-medium">{cell}</td>)}</tr>)}</tbody>
          </table></div> : <p className="text-sm text-muted-foreground">{table.empty}</p>}
          <p className="pt-3 text-xs text-muted-foreground">{table.note}</p>
        </>;
      }
      case 'source':
        return (
          <>
            <Row label={t('sourceTaxYear')} value={taxYear} />
            <Row
              label={t('sourceTaxMethod')}
              value={explanation.kind==='not_subject'?t('taxCategoryNone'):explanation.kind === 'custom' ? t(explanation.method === 'rate' ? 'scheme_custom_rate' : 'scheme_custom_fixed') : explanation.kind === 'flat' ? t('methodFlat') : mtd?.calculationScheme ? t(`scheme_${mtd.calculationScheme}`) : t('methodMtd')}
            />
            <Row label={t('sourceTaxTable')} value={ctx.rulesetVersion ?? <NotRecorded />} />
            <Row label={t('sourcePeriod')} value={ctx.periodLabel} />
            <Row label={t('sourceCycle')} value={cycleLabel} />
            <p className="pt-2 text-xs text-muted-foreground">{t('sourceNote')}</p>
          </>
        );

      // ⚠️ THE EXHAUSTIVENESS IS THE GUARD, AND IT HAS TO BE `never` TO BE ONE. `React.ReactNode` admits
      // `undefined`, so a `switch` that simply fell through would COMPILE and silently draw nothing — the
      // exact failure this list exists to make impossible. A slot added to `pcbDetailLayout` and not drawn
      // here fails `tsc`, and the same line stands in shared.ts for the downloaded document.
      default: {
        const unhandled: never = slot;
        return unhandled;
      }
    }
  };

  /**
   * r372 — THE ORDERED LIST, READ AND NOT WRITTEN HERE.
   *
   * `pcbDetailLayout` is called with exactly the arguments `app/payroll/pcb-detail/shared.ts` passes it, so
   * the screen and the downloaded document iterate ONE list: a section added, moved or renumbered moves on
   * both, and a slot neither has drawn does not compile. This is the whole architecture of item
   * db1e7b9d — criteria 19, 20 and 21 were false because the order was written out twice.
   */
  const layout = pcbDetailLayout({ explanation, worksheet, slip, closing });

  /** The reporter's number, or the band's own marker for the two sections deliberately outside the run. */
  const entryTitle = (e: PcbDetailEntry): string => {
    const heading = t(e.heading);
    if (e.label != null) return `${e.label} · ${heading}`;
    if (e.band === 'appendix') return `${t('appendixLabel')} · ${heading}`;
    return heading;
  };

  return (
    <div className="space-y-6">
      {layout.map((e) => {
        const key = `${e.kind}-${e.heading}-${e.label ?? ''}`;
        if (e.kind === 'section') {
          return (
            <Block key={key} title={entryTitle(e)}>
              {slipBody(e.section)}
            </Block>
          );
        }
        // Sequence 9's own heading carries no rows: it is the container the reporter asked for, and 9.1 to
        // 9.9 are the cards beneath it.
        if (e.slot === 'mtdBand') {
          return (
            <h2 key={key} className="pt-2 text-sm font-semibold uppercase tracking-wide">
              {entryTitle(e)}
            </h2>
          );
        }
        if (e.band === 'banner') {
          return (
            <Card key={key} className="border-amber-500/40 bg-amber-500/10 p-4">
              <h2 className="mb-2 text-sm font-semibold">{entryTitle(e)}</h2>
              {bodyFor(e.slot)}
            </Card>
          );
        }
        return (
          <Block key={key} title={entryTitle(e)}>
            {bodyFor(e.slot)}
          </Block>
        );
      })}
    </div>
  );
}
