'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';

import type { CriteriaSection } from '@/core/org-criteria-form';
import type { EntitlementWinReason } from '@/packs/leave/service';
import { formatDmy } from '@/lib/date-display';
import { criteriaLines } from '@/lib/entitlement-criteria-summary';
import { eligibilityExplainSentence, type EligibilityNotice, type EligibilityRuleNotice } from '@/lib/entitlement-status';
import { criteriaAxisLabeller, criteriaValueLabeller } from './leave-type-conditions';

/**
 * r212 (8ebf77ae) — "NO ELIGIBILITY RULE REACHES YOU", ANSWERED FOR A NAMED EMPLOYEE: every rule of the leave type, whether
 * it is in force, and the first thing about this employee that does not match.
 *
 * ⚠️ NOTHING HERE MATCHES ANYBODY. Every judgement comes from `explainEntitlementEligibility` (core/entitlement-template.ts),
 * which is the resolver's own question asked again; the verdict is the SHARED one (`eligibilityNoticeFrom`). This file
 * resolves LABELS and renders sentences.
 *
 * ef42c78b — IT IS A PART OF THE EMPLOYEE PANEL NOW (Entitlement Table step, Employee Coverage), read when it is opened
 * (`explainEntitlementCoverageAction`). It was a search form of its own on the Employee Assignment page; the panel already
 * names the employee, the leave type and the day, so only the answer is left.
 */

/** The five rule states as one sentence each — the same five `EligibilityRuleNotice['state']` carries, so
 *  the admin explanation and the employee's own panel describe one configuration in one vocabulary. */
const STATE_KEY: Record<EligibilityRuleNotice['state'], string> = {
  matched: 'explainStateMatched',
  in_force: 'explainStateInForce',
  expired: 'explainStateExpired',
  not_yet: 'explainStateNotYet',
  table_stopped: 'explainStateTableStopped',
};

/**
 * r270 (65e4073a build 3) — WHY THE WINNER BEAT THE RUNNER-UP, AS ONE SENTENCE EACH.
 *
 * Two schemes that each narrow by one axis TIE on `orgCriteriaSpecificity` and are then separated by
 * `validFrom`, and if that ties too by `createdAt` — silently, with nothing on screen. The engine now
 * reports which term decided (`winReasonFor`, core/entitlement-template.ts) and this maps it to words.
 *
 * `sole_candidate` maps to NULL on purpose: only one scheme reached this employee, so there is no
 * comparison to narrate and a line claiming one would be furniture at best. The `later_created` case
 * shares `explainWhyChosenLater` with `later_start` and selects a different wording inside it — the start
 * dates are identical there, so "it starts later" would be false about the configuration on screen.
 *
 * ⚠️ `arbitrary` GETS ITS OWN STRING AND MUST NEVER SHARE ONE. When all three terms tie, nothing ranked
 * anything: `beatsEligibility` returns false in BOTH directions and the winner is whichever row the query
 * returned first. r270's first cut fell through to `later_created` here and printed "the one set up most
 * recently wins" over two schemes created in the same instant — a confident sentence about a ranking that
 * never happened, on the one screen this item exists to make honest. The verify pass found it over 400
 * generated pairs; 44 of them were this case. The honest line says the choice is not deliberate and tells
 * the administrator how to make it so.
 */
const WHY_CHOSEN_KEY: Record<EntitlementWinReason, string | null> = {
  sole_candidate: null,
  more_specific: 'explainWhyChosenSpecific',
  later_start: 'explainWhyChosenLater',
  later_created: 'explainWhyChosenLater',
  arbitrary: 'explainWhyChosenArbitrary',
};

export function EligibilityRulesTable({
  notice,
  employee,
  typeName,
  asOf,
  criteria,
  sections,
  winningLineageId,
  winReason,
  runnerUpName,
}: {
  /** The notice with the four employee-side facts — the shape `eligibilityExplainSentence` reads. */
  notice: EligibilityNotice;
  employee: string;
  typeName: string;
  asOf: string;
  /** What the winning rule selects by, in force on that day; null when none decided or it names its employees. */
  criteria: Record<string, unknown> | null;
  sections: readonly CriteriaSection[];
  /** The lineage that actually won, so the why-chosen line lands on ONE row. Keyed on the lineage id and never on the name:
   *  several rules can be `matched`, and nothing makes two rule names differ. */
  winningLineageId: string | null;
  winReason: EntitlementWinReason | null;
  /** The runner-up this win is stated against. */
  runnerUpName: string;
}) {
  const t = useTranslations('admin.entitlementTemplates');
  // The SAME labels the rule editor's own pickers carry, for BOTH halves of "does not match X: yours is Y" — derived, never
  // a second list (see leave-type-conditions.ts).
  const axisLabel = criteriaAxisLabeller(sections);
  const valueLabel = criteriaValueLabeller(sections);
  const whyChosenKey = winReason ? WHY_CHOSEN_KEY[winReason] : null;
  /** "(Job Grade: G16 · G17)": the winning rule's criteria through the ONE summariser the table list uses. It never prints a
   *  raw id: an archived catalogue row has no name, so it is counted. */
  const criteriaClause = criteria
    ? criteriaLines(criteria, sections)
        .filter((l) => l.text)
        .map((l) => `${l.label}: ${l.text}${l.hidden > 0 ? ` ${t('coversMore', { count: l.hidden })}` : ''}`)
        .join('; ')
    : null;
  /** Null for every verdict where nothing resolved — see `eligibilityExplainSentence`'s header. */
  const sentence = eligibilityExplainSentence(notice, { employee, criteriaClause });

  return (
    <div className="space-y-2">
      <p className="text-xs text-muted-foreground">
        {t('explainFor', { employee, type: typeName, date: formatDmy(asOf) })}
      </p>
      {/* THE ANSWER FIRST. A reader who came here because a balance reads 0.00 needs the verdict
          before the working — and the verdict is the SHARED one (`eligibilityNoticeFrom`), not this
          screen's own reading of the same fields. Both screens once re-derived it here and duly
          disagreed about the same employee; see that function's header. */}
      <p className="text-sm">
        {notice.verdict === 'sole_table'
          ? t('explainWinnerSole', { table: notice.winningTableName ?? '' })
          : /* 76ffdcf2 — the fourth verdict: no scheme reached this employee and the leave type's
               DEFAULT table answered. Named on its own rather than folded into `resolved`, whose
               sentence interpolates a rule name that does not exist here. */
            notice.verdict === 'default_table'
            ? t('explainWinnerDefault', { table: notice.winningTableName ?? '' })
            : notice.verdict === 'resolved'
              ? t('explainWinner', {
                  table: notice.winningTableName ?? '',
                  rule: notice.winningRuleName ?? '',
                })
              : notice.verdict === 'not_active'
                ? t('explainNotActive', { date: formatDmy(asOf) })
                : t('explainNoWinner')}
      </p>
      {/* r270 (65e4073a build 2) — THE WHOLE SENTENCE, UNDER THE ONE-LINE VERDICT.
          "Ahmad is Grade 17 with 7 years of service. The scheme GP1215 (Job Grade: Grade 16 · …)
          covers them, and its table GP1215 gives 20 days for 5 or more years of service."
          Every figure in it was already computed by the engine — nothing new is stored, nothing is
          recalculated and no model is involved (CLAUDE.md §1: the LLM never computes money, and
          entitlement days are encashable). Absent when nothing resolved: the verdict above is then
          the whole answer, and a sentence about days that do not exist would be worse than silence. */}
      {sentence ? <p className="text-sm">{t(sentence.key, sentence.values)}</p> : null}
      {/* …and the employment window as a CAVEAT rather than a competing verdict, for the one case
          where both are true: a sole table resolves for somebody outside their employment window,
          because that shortcut deliberately consults no window (r193 fault 3). */}
      {notice.activeAtDate || notice.verdict === 'not_active' ? null : (
        <p className="text-xs text-muted-foreground">{t('explainNotActive', { date: formatDmy(asOf) })}</p>
      )}

      {notice.verdict === 'no_rules' || notice.rules.length === 0 ? (
        <p className="text-xs text-muted-foreground">{t('explainNoRules')}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-muted/40 uppercase text-muted-foreground">
              <tr>
                <th className="px-2 py-1.5">{t('explainColRule')}</th>
                <th className="px-2 py-1.5">{t('explainColStatus')}</th>
                <th className="px-2 py-1.5">{t('explainColWhy')}</th>
                <th className="px-2 py-1.5" />
              </tr>
            </thead>
            <tbody>
              {notice.rules.map((r) => (
                /* KEYED ON THE LINEAGE, never on the name: nothing makes two rule names differ, and
                   two rows sharing a React key render as one. */
                <tr key={r.id} className="border-t align-top">
                  <td className="px-2 py-1.5">
                    <span className="font-medium">{r.name}</span>
                    {r.tableName ? (
                      <span className="block text-muted-foreground">{t('explainTable', { name: r.tableName })}</span>
                    ) : null}
                  </td>
                  <td className="px-2 py-1.5">
                    {t(STATE_KEY[r.state], { date: formatDmy(r.validTo ?? r.validFrom) })}
                  </td>
                  <td className="px-2 py-1.5">
                    {/* ⚠️ "NOT TESTED" IS DECIDED BY `tested`, NOT BY THE STATE. A rule can be
                        perfectly in force and still never have been compared against this employee —
                        when the employment did not exist on the date, nothing below the employment
                        window is consulted. Reading the state instead left "In force" beside an empty
                        cell for every rule on that screen, which invites a hunt for a criterion that
                        was never looked at. */}
                    {r.state === 'matched' ? (
                      <>
                        {t('explainWhyMatched')}
                        {/* r270 (65e4073a build 3) — AND, ON THE ROW THAT ACTUALLY WON, WHY IT WON.
                            Several rules can read "Matches" (the engine tests them all); exactly one
                            of them decided, and until now the ranking that picked it was invisible.
                            Rendered only where there was a comparison to report — `WHY_CHOSEN_KEY`
                            maps the single-candidate case to null. */}
                        {r.id === winningLineageId && whyChosenKey ? (
                          <span className="block text-muted-foreground">
                            {t(whyChosenKey, {
                              other: runnerUpName,
                              date: formatDmy(r.validFrom),
                              basis: winReason === 'later_start' ? 'start' : 'created',
                            })}
                          </span>
                        ) : null}
                      </>
                    ) : !r.tested ? (
                      t('explainWhyNotTested')
                    ) : r.notNamed ? (
                      // 16282297 — a named table lists its employees; not being on the list is the reason.
                      t('explainWhyNotNamed')
                    ) : r.takenOut ? (
                      // 1472380d — HR chose another table for this employee.
                      t('explainWhyTakenOut')
                    ) : r.failingAxis ? (
                      (() => {
                        // Labelled through the SAME vocabulary the inherited-conditions block on this
                        // screen uses — an axis the vocabulary cannot name is named not at all.
                        const axis = axisLabel(r.failingAxis);
                        if (!axis) return r.failsOnCombination ? t('explainWhyCombination') : '';
                        return r.failingAxisValue
                          ? t('explainWhyAxis', {
                              axis,
                              value: valueLabel(r.failingAxis, r.failingAxisValue),
                            })
                          : t('explainWhyAxisNoValue', { axis });
                      })()
                    ) : r.failsOnCombination ? (
                      t('explainWhyCombination')
                    ) : (
                      ''
                    )}
                  </td>
                  <td className="px-2 py-1.5">
                    {r.href ? (
                      <Link href={r.href} className="underline">
                        {t('explainRuleLink')}
                      </Link>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* AGENTS 28's spirit: say what the data cannot support. `UNDATED_ELIGIBILITY_AXES` are read at
          TODAY'S value however far back `asOf` reaches — a schema fact, not a choice made here. */}
      {notice.usesUndatedAxis ? (
        <p className="text-xs text-muted-foreground">{t('ruleUndatedAxesNote')}</p>
      ) : null}
    </div>
  );
}
