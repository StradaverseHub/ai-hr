'use client';

import { CompanyRegistrationWarning } from '../registration-warning';
import {DerivedOrganisationPayroll} from '@/components/derived-organisation-payroll';
import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { checkPayrollCycleReadiness, checkUnattachedForSelection, validatePayrollSelection } from '../actions';
import { OvertimeNotSent } from '@/components/overtime-not-sent';
import { checkOvertimeNotSent } from '../overtime-not-sent-action';
import type { OvertimeNotSentRow } from '@/lib/attendance-pay-results';
import type { PreProcessAdvisory } from '@/core/payroll';
import type { IntendedRunType } from '@/core/payroll-run-group';

/**
 * Payroll Process wizard — Validation step (R37 70764928). Renders the pre-processing checks as an explicit
 * "is everything ready?" checkpoint BEFORE the terminal Process action, mirroring the reporter's requested
 * green / amber / red states (expected_behavior §4). It fetches the advisory for the CURRENT wizard
 * selection via the `validatePayrollSelection` server action, which reuses the exact same core check as the
 * batch-page card — so what you see here is what the run will enforce.
 *
 * Blocker rows (no salary record covering the period / a DAILY OR HOURLY employee with no pay rate —
 * feedback 64fb5e48: the Personnel Basic Salary record is authoritative, a BASIC pay item is never required
 * / an uncalculable custom_period pay structure — ADR-0078, item 4ca06dea / a Form TP3 this run would seed
 * as zero) turn the panel RED and the parent disables Process. Warning rows (missing statutory profile /
 * incomplete bank / stale BASIC pay item) turn it AMBER — Process is still allowed. All-clear is GREEN.
 * Status is reported up via `onStatusChange` so the wizard footer can gate the Process button (and keep it
 * disabled while the check is still loading).
 *
 * r369 (item eb949191) ADDS A THIRD, NEUTRAL STATE. "Zero basic" used to be a blocker for EVERY pay mode,
 * which meant one Director with no monthly basic stopped the whole company's run. It is now the rate leg
 * only; an employee with no monthly basic is a NOTICE ("will be skipped"), rendered in both branches below
 * and counted into neither `blockers` nor `warnings`. See `nothingPayableBanner`.
 *
 * Type-only import from '@/core/payroll' is erased at compile time (no server code pulled into the client
 * bundle), the same pattern the sibling steps use for their row types.
 */
export function StepValidation({
  companyIds,
  payPeriod,
  employmentIds,
  intendedRunType,
  payrollCycleId,
  onStatusChange,
}: {
  companyIds: string[];
  payPeriod: string;
  employmentIds?: string[];
  // Organization Module (361e3b15) — the run's intended cycle type, driving the missing-cycle pre-flight.
  // Omitted (e.g. resume mode, where the batch's cycle is already fixed) ⇒ the pre-flight is skipped.
  intendedRunType?: IntendedRunType;
  payrollCycleId?:string;
  onStatusChange: (s: { loading: boolean; hasBlockers: boolean }) => void;
}) {
  const t = useTranslations('payroll.process');
  const [advisory, setAdvisory] = useState<PreProcessAdvisory | null>(null);
  const [loading, setLoading] = useState(true);
  // Organization Module (361e3b15) — companies with no active cycle of the intended run type (pre-flight).
  const [missingCycle, setMissingCycle] = useState<{ companyId: string; companyName: string }[]>([]);
  // d0d2c9d1 — employees this NARROWED run will leave out who are holding transactions for the month.
  // Informational only, exactly like missingCycle above: it is never fed into onStatusChange, because a
  // narrowed run can be precisely what the operator intends. It must be SEEN, not prevented.
  const [unattached, setUnattached] = useState<{ employmentId: string; name: string; count: number; amount: string }[]>([]);

  // 77cc26d7 — approved overtime of the month that is in no payroll. A warning only, counted into neither `blockers` nor
  // `warnings`. It is awaited with the advisory, so it is there when the result appears and never pushes it down later.
  const [notSent, setNotSent] = useState<OvertimeNotSentRow[] | null>([]);

  // A stable, order-independent key for the selection so the effect refires when the admin goes back and
  // changes companies / period / who is included — never on a bare array-reference change.
  const key = `${[...companyIds].sort().join(',')}|${payPeriod}|${[...(employmentIds ?? [])].sort().join(',')}|${intendedRunType ?? ''}|${payrollCycleId??''}`;

  useEffect(() => {
    let live = true;
    // Organization Module (361e3b15) — fire the missing-cycle pre-flight alongside the advisory (skipped when
    // no intended run type is supplied, e.g. resume mode). Purely informational: it names un-runnable
    // companies BEFORE submit; it does not itself block Process (the run reports them per-company too).
    if (intendedRunType) {
      checkPayrollCycleReadiness({ companyIds, intendedRunType })
        .then((rows) => {
          if (live) setMissingCycle(rows);
        })
        .catch(() => {
          if (live) setMissingCycle([]);
        });
    } else {
      setMissingCycle([]);
    }
    // d0d2c9d1 — fired in the SAME effect, off the same `key` (which already includes the sorted
    // employmentIds AND the intended run type), so it re-runs whenever the operator changes who is in the
    // run or which cycle it runs under. c11e81aa — the run type goes with it: a full unscoped REGULAR run
    // no longer collects everything, because a transaction may be marked for another Pay Cycle, and this
    // check would otherwise stay silent on exactly that money.
    checkUnattachedForSelection({ companyIds, payPeriod, employmentIds, intendedRunType })
      .then((rows) => {
        if (live) setUnattached(rows);
      })
      .catch(() => {
        if (live) setUnattached([]);
      });
    setLoading(true);
    onStatusChange({ loading: true, hasBlockers: false });
    // Only the regular payroll of the month takes overtime; a resumed run does not say its cycle, so it is told as well.
    const overtime: Promise<OvertimeNotSentRow[] | null> = !intendedRunType || intendedRunType === 'regular'
      ? checkOvertimeNotSent({ companyIds, payPeriod, employmentIds }).catch(() => null) : Promise.resolve([]);
    Promise.all([validatePayrollSelection({companyIds,payPeriod,employmentIds,payrollCycleId}), overtime])
      .then(([a, unsent]) => {
        if (!live) return;
        setAdvisory(a);
        setNotSent(unsent);
        // Item 1bb09a73 adds tp3YearMismatch, so the Process button is disabled for exactly the runs
        // generatePayslips will refuse. It must agree with the `blockers` count further down this file;
        // one file counting blockers two ways is how a card and a button disagree.
        //
        // Item 4ca06dea CLOSES THE LAST GAP: `unpayablePayMode` (ADR-0078) is the FOURTH term of the
        // server's exact set (core/payroll.ts, `const blocked =`), and until this item it was counted by
        // neither of this file's two counts, so a custom_period employee left Process ENABLED and the run
        // threw PreProcessBlockedError after the press. The four terms here, the four terms in `blockers`
        // below and the four terms the server adds up are now ONE set, in the same order, pinned by
        // test/4ca06dea-process-blocker-parity.test.ts. Adding a FIFTH term to only one of the three is
        // what that test exists to fail on.
        const hasBlockers =
          a.missingCompensation.length +
            (a.zeroBasic?.length ?? 0) +
            (a.unpayablePayMode?.length ?? 0) +
            (a.tp3YearMismatch?.length ?? 0)+(a.organisationGrouping?.length??0) >
          0;
        onStatusChange({ loading: false, hasBlockers });
      })
      .catch(() => {
        if (!live) return;
        // A failed check must NOT silently unblock the run — treat it as loading-not-cleared so Process
        // stays disabled and the operator retries (going back and forward re-runs the check).
        setAdvisory(null);
        onStatusChange({ loading: false, hasBlockers: true });
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` is the stable dependency for the selection
  }, [key]);

  if (loading) {
    return <p className="py-6 text-sm text-muted-foreground">{t('validationRunning')}</p>;
  }

  if (!advisory) {
    return (
      <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-400">
        {t('validationFailed')}
      </div>
    );
  }

  // Item 1bb09a73 — a Form TP3 for this pay year that the run would seed as ZERO is a BLOCKER here too.
  // `validationBlockerHint` is generic ("Payroll cannot proceed until these are corrected"), so unlike
  // the batch card this count folds in without any sentence becoming untrue; the group row below names
  // what is wrong.
  // Item 4ca06dea — the fourth term, matching `hasBlockers` above term for term (see its note).
  const blockers =
    advisory.missingCompensation.length +
    (advisory.zeroBasic?.length ?? 0) +
    (advisory.unpayablePayMode?.length ?? 0) +
    (advisory.tp3YearMismatch?.length ?? 0)+(advisory.organisationGrouping?.length??0);
  // 297ae65a — a non-MYR/mixed-currency salary is an AMBER warning (Process stays allowed).
  // r79 — an explicit "Subject to HRDF = Yes" at an unregistered company is AMBER for the same reason:
  // the run is honest work that must not be blocked, but the contradiction has to be seen before Process.
  const warnings =
    advisory.missingStatutory.length +
    advisory.missingBank.length +
    (advisory.staleBasicComponent?.length ?? 0) +
    (advisory.currencyMismatch?.length ?? 0) +
    (advisory.hrdfSubjectUnregistered?.length ?? 0);

  // Organization Module (361e3b15) — a per-company AMBER note naming any selected company with no active cycle
  // of the intended run type. Rendered above the salary/statutory advisory so a payroll-ready company that is
  // nonetheless missing its cycle is never silently skipped.
  const missingCycleBanner =
    missingCycle.length > 0 ? (
      <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-400">
        <p className="font-medium">⚠ {t('validationMissingCycleTitle', { n: missingCycle.length })}</p>
        <ul className="mt-1 space-y-0.5 text-xs">
          {missingCycle.map((m) => (
            <li key={m.companyId}>{t('payrollCycleMissingForCompany', { company: m.companyName })}</li>
          ))}
        </ul>
      </div>
    ) : null;

  // d0d2c9d1 — the money this narrowed run is about to walk past. Rendered in BOTH branches below (a
  // run can be otherwise all-clear and still be leaving RM7,500 of somebody's bonus behind), and never
  // counted into `warnings`, which drives the blocker/warning arithmetic and the Process gate.
  // r369 (item eb949191) — WHO THIS RUN WILL LEAVE OUT, NAMED BEFORE THE OPERATOR PRESSES PROCESS.
  //
  // Rendered in BOTH branches below and counted into NEITHER `blockers` nor `warnings`, exactly like
  // `missingCycleBanner` and `unattachedBanner` above it and for the same reason: a run can be entirely
  // ready and still be about to leave somebody out on purpose. Folding it into either count would disable
  // Process (blockers gate the button) or paint a deliberate arrangement amber; both tell the operator to
  // "fix" a salary record that is correct. It is also what keeps `hasBlockers` and `blockers` the same four
  // terms the server adds up — see their own notes and test/4ca06dea-process-blocker-parity.test.ts.
  //
  // UNNARROWED HERE, DELIBERATELY, AND THE COPY SAYS SO. The batch screen narrows the same list against its
  // "what will this run pay" card; this step runs BEFORE any batch exists, so four of the nine money doors
  // have no rows to read yet and no honest narrowing is possible. The sentence is therefore the
  // forward-looking one ("nothing is payable to them for this period"), and the authoritative decision
  // remains the run's own.
  const nothingPayable = advisory.nothingPayable ?? [];
  // r369 — WHAT THE THREE BADGES MEAN, wherever any of them is on screen.
  //
  // Structural, not decoration: this round introduced a THIRD badge state, and three badge styles with no
  // legend make the operator infer which of them demands action — which is how a deliberate skip gets
  // "fixed" by somebody typing a salary that is not true. The batch card carries the SAME legend over its
  // own three labels; a legend on one of the two screens and not the other would be worse than none,
  // because it teaches the reader that the absence means something.
  //
  // GATED ON ANY BADGE BEING RENDERED, which on this screen is NOT the same as "blockers or warnings":
  // `nothingPayableBanner` below carries a notice chip per row and renders in BOTH branches, including the
  // all-clear one. So the legend rides the same condition, and it is counted into neither `blockers` nor
  // `warnings` — those two stay the server's exact four terms (see their own notes).
  const badgeLegend =
    blockers + warnings + nothingPayable.length > 0 ? (
      <p className="text-xs text-muted-foreground">{t('validationBadgeLegend')}</p>
    ) : null;
  const nothingPayableBanner =
    nothingPayable.length > 0 ? (
      <div className="rounded-lg border border-border bg-muted/40 px-4 py-3 text-sm text-muted-foreground">
        <p className="font-medium text-foreground">{t('validationNothingPayableTitle', { n: nothingPayable.length })}</p>
        <p className="mt-0.5 text-xs">{t('validationNothingPayableHint')}</p>
        <ul className="mt-2 space-y-1">
          {nothingPayable.map((r) => (
            <li key={r.employmentId} className="flex items-center gap-2 text-xs">
              <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                {t('validationNoticeBadge')}
              </span>
              {r.employeeCode && (
                <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">
                  {r.employeeCode}
                </span>
              )}
              <span className="font-medium text-foreground">{r.name}</span>
              <span>· {t('validationCheck.nothingPayable')}</span>
            </li>
          ))}
        </ul>
      </div>
    ) : null;

  const unattachedBanner =
    unattached.length > 0 ? (
      <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-400">
        <p className="font-medium">⚠ {t('unattachedScopeTitle', { n: unattached.length })}</p>
        <p className="mt-0.5 text-xs">{t('unattachedScopeWarning')}</p>
        <ul className="mt-1 space-y-0.5 text-xs">
          {unattached.map((u) => (
            <li key={u.employmentId}>
              {t('unattachedScopeEmployee', { name: u.name, n: u.count, amount: u.amount })}
            </li>
          ))}
        </ul>
      </div>
    ) : null;

  if (blockers + warnings === 0) {
    return (
      <div className="space-y-4">
        <CompanyRegistrationWarning companyIds={companyIds} payPeriod={payPeriod} employmentIds={employmentIds} payrollCycleId={payrollCycleId}/>
        {missingCycleBanner}
        {unattachedBanner}
        <OvertimeNotSent rows={notSent} />
        {badgeLegend}
        {nothingPayableBanner}
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-4 dark:border-emerald-500/30 dark:bg-emerald-500/10">
          <p className="flex items-center gap-2 text-sm font-medium text-emerald-700 dark:text-emerald-400">
            <span aria-hidden>✓</span> {t('validationAllClear')}
          </p>
          <p className="mt-1 text-xs text-emerald-700/80 dark:text-emerald-400/80">{t('validationAllClearHint')}</p>
        </div>
      </div>
    );
  }

  const groups: [keyof PreProcessAdvisory, typeof advisory.missingCompensation, boolean][] = [
    ['missingCompensation', advisory.missingCompensation, true],
    ['zeroBasic', advisory.zeroBasic ?? [], true],
    // Item 4ca06dea — counted above AND named here. A count with no row disables Process without saying
    // why, which is the same silence the item was raised about, moved one press earlier.
    ['unpayablePayMode', advisory.unpayablePayMode ?? [], true],
    ['tp3YearMismatch', advisory.tp3YearMismatch ?? [], true],
    ['missingStatutory', advisory.missingStatutory, false],
    ['missingBank', advisory.missingBank, false],
    ['staleBasicComponent', advisory.staleBasicComponent ?? [], false],
    ['currencyMismatch', advisory.currencyMismatch ?? [], false],
    ['hrdfSubjectUnregistered', advisory.hrdfSubjectUnregistered ?? [], false],
  ];

  return (
    <div className="space-y-4">
        <CompanyRegistrationWarning companyIds={companyIds} payPeriod={payPeriod} employmentIds={employmentIds} payrollCycleId={payrollCycleId}/>
      {missingCycleBanner}
      {unattachedBanner}
      <OvertimeNotSent rows={notSent} />
      {badgeLegend}
      {nothingPayableBanner}
      {blockers > 0 ? (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-400">
          <p className="font-medium">✗ {t('validationBlockerTitle', { n: blockers })}</p>
          <p className="mt-0.5 text-xs">{t('validationBlockerHint')}</p>
        </div>
      ) : (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-400">
          <p className="font-medium">⚠ {t('validationWarningTitle', { n: warnings })}</p>
          <p className="mt-0.5 text-xs">{t('validationWarningHint')}</p>
        </div>
      )}

      <DerivedOrganisationPayroll rows={advisory.organisationGrouping??[]}/>
      {groups.map(([groupKey, rows, isBlocker]) =>
        rows.length === 0 ? null : (
          <div key={groupKey}>
            <div className="mb-1.5 flex items-center gap-2">
              <span
                className={`rounded px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide ${
                  isBlocker
                    ? 'bg-red-50 text-red-700 dark:bg-red-500/10 dark:text-red-400'
                    : 'bg-amber-50 text-amber-700 dark:bg-amber-500/10 dark:text-amber-400'
                }`}
              >
                {isBlocker ? t('validationBlockerBadge') : t('validationWarningBadge')}
              </span>
              <span className="text-xs font-semibold text-foreground">
                {t(`validationCheck.${groupKey}`)} · {rows.length}
              </span>
            </div>
            <ul className="divide-y divide-border rounded-lg border border-border">
              {rows.map((r) => (
                <li key={r.employmentId} className="flex items-center gap-2 px-3 py-2 text-sm">
                  {r.employeeCode && (
                    <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">
                      {r.employeeCode}
                    </span>
                  )}
                  <span className="font-medium">{r.name}</span>
                </li>
              ))}
            </ul>
          </div>
        ),
      )}
    </div>
  );
}
