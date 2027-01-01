'use client';

/**
 * ADD ADJUSTMENT (18103ba4, r288, r289; a page of its own since 864b2f2d): 1 Leave type, 2 Employee Selection, 3 Adjustment
 * Details, 4 Review & Process.
 *
 * ONE FORM, ONE SUBMIT, EVERY STEP MOUNTED. A step is hidden, never removed, so its fields still post, under the names they
 * always had: `leaveTypeIds`, `targetMode`, the criteria fields of core/org-criteria.ts, `employmentIds` and
 * `employmentIdsRaw`, `adjustmentType`, `days` (never signed: the action puts the sign back), `effectiveOn`, `reason`.
 * No field carries `required`: a hidden required control makes the browser refuse to submit with nothing to focus. The
 * checks below say what is missing beside the field, and `applyLeaveAdjustmentBatch` remains the authority.
 *
 * WHAT IS SHOWN IS WHAT WOULD POST. The count, View Employees and the review all ask the server about the values this
 * component holds, through the resolver the save uses, as at the EFFECTIVE DATE of step 3.
 *
 * NOTHING IS LOST. A refusal is shown above the buttons with everything kept; leaving asks first. The page always opens on
 * step 1: the step remembered in the browser until 864b2f2d reopened a later step with an empty form.
 */
import { useCallback, useEffect, useMemo, useRef, useState, useTransition, type FormEvent, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { CriteriaFilter } from '@/components/criteria-filter';
import { useDatabaseErrorText } from '@/components/database-error-text';
import { EmployeePicker, useEmployeePick, type ResolvePasted, type SearchEmployees } from '@/components/employee-picker';
import { AdjustmentBalances, AdjustmentFact, useDayAmount } from '@/components/leave/adjustment-balances';
import { PagedSearchBox, PagedSearchPager, usePagedSearch, type SearchAnswer } from '@/components/paged-search';
import { Button, Field, inputCls, tableWrapCls, tbodyCls, thCls, theadCls } from '@/components/ui';
import { ChipMultiSelect } from '@/components/ui/chip-multi-select';
import { ConfirmDialog } from '@/components/ui/confirm-submit';
import { DateField } from '@/components/ui/date-field';
import { Drawer } from '@/components/ui/drawer';
import { Segmented } from '@/components/ui/segmented';
import { StepProgress } from '@/components/ui/step-progress';
import { useActionFeedbackToast } from '@/components/ui/toast-trigger';
import { useUnsavedBackGuard, useUnsavedChangesGuard } from '@/components/ui/unsaved-changes';
import type { CriteriaSection } from '@/core/org-criteria-form';
import { isActionRedirect } from '@/lib/action-feedback-result';
import { inAppHref, splitActionFeedback, type ActionNavigation } from '@/lib/action-navigation';
import { isCalendarDate } from '@/lib/calendar-date';
import { hasCriteria, type CriteriaValues } from '@/lib/criteria-values';
import { formatDmy } from '@/lib/date-display';
import { normalizeDayText } from '@/lib/day-format';
import { ADJUSTMENTS_HREF } from '@/lib/leave-adjustment-list';
import { cn } from '@/lib/utils';
import type {
  AdjustmentEmployee,
  AdjustmentEmployeePage,
  AdjustmentReviewCursor,
  AdjustmentReviewLine,
  AdjustmentReviewPage,
  EmployeePick,
  SelectionCursor,
} from '@/packs/leave/service';

type Opt = { value: string; label: string };
/** Who the page is asking about: the same values the form would post. */
type Audience = { effectiveOn: string; targetMode: 'criteria' | 'individual'; criteria: CriteriaValues; employmentIds: string[] };
/** The dry run of the save. Counts, never names: see previewLeaveAdjustmentBatch. */
export type AdjustmentPreview = {
  employees: number;
  targeted: number;
  willWrite: number;
  issues: { kind: string; count: number; leaveTypeName?: string }[];
};
export type AdjustmentFormActions = {
  apply: (formData: FormData) => Promise<ActionNavigation | { refused: string }>;
  preview: (input: Audience & { leaveTypeIds: string[] }) => Promise<AdjustmentPreview>;
  audience: (input: Audience & { search: string; after: SelectionCursor | null }) => Promise<SearchAnswer<AdjustmentEmployeePage>>;
  review: (
    input: Audience & { leaveTypeIds: string[]; days: number; search: string; after: AdjustmentReviewCursor | null },
  ) => Promise<SearchAnswer<AdjustmentReviewPage>>;
  searchEmployees: SearchEmployees;
  readPasted: ResolvePasted;
};

const STEPS = ['types', 'employees', 'details', 'review'] as const;
type StepKey = (typeof STEPS)[number];
type ProblemField = 'leaveTypes' | 'who' | 'amount' | 'date' | 'reason';

/** The service's own limits (core/leave-adjustment.ts), so a message appears before the save would refuse. */
const MAX_DAYS = 366;
const MAX_REASON = 200;
/** Rows on a page of the review and of View Employees. */
const PAGE = 20;
const COUNT_WAIT_MS = 250;

export function AdjustmentForm({
  actions,
  today,
  leaveTypes,
  leaveTypeNote,
  criteriaSections,
  chosen,
}: {
  actions: AdjustmentFormActions;
  today: string;
  leaveTypes: readonly Opt[];
  /** Said under the leave types, when one is adjusted on another screen. */
  leaveTypeNote?: ReactNode;
  criteriaSections: readonly CriteriaSection[];
  /** 470dbc9d — what the link that opened the page has chosen already, as the server found it. HR can change all of it. */
  chosen?: { leaveTypeIds: string[]; employees: EmployeePick[] };
}) {
  const t = useTranslations('admin.leave');
  const tForm = useTranslations('admin.leaveAdjustments.form');
  const tAll = useTranslations('admin.leaveAdjustments');
  const tCriteria = useTranslations('components.criteriaFilter');
  const amountText = useDayAmount();
  const errorText = useDatabaseErrorText();
  const showFeedback = useActionFeedbackToast();
  const router = useRouter();

  // ── What HR entered ─────────────────────────────────────────────────────────────────────────────────────────────────
  const [leaveTypeIds, setLeaveTypeIds] = useState<string[]>(chosen?.leaveTypeIds ?? []);
  const [mode, setMode] = useState<'criteria' | 'individual'>(chosen?.employees.length ? 'individual' : 'criteria');
  const [criteria, setCriteria] = useState<CriteriaValues>({});
  const pick = useEmployeePick(actions.readPasted, chosen?.employees);
  const [direction, setDirection] = useState<'add' | 'deduct'>('add');
  const [days, setDays] = useState('');
  const [effectiveOn, setEffectiveOn] = useState(today);
  const [reason, setReason] = useState('');

  const [step, setStep] = useState<StepKey>('types');
  /** Steps gone past with Next. One keeps its tick only while nothing in it is missing. */
  const [passed, setPassed] = useState<readonly StepKey[]>([]);
  /** Steps whose messages are on screen: the ones HR tried to leave with something missing. */
  const [checked, setChecked] = useState<readonly StepKey[]>([]);
  const [viewing, setViewing] = useState(false);
  const [asking, setAsking] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  /** Where to go once the form no longer needs guarding: the list, after an adjustment or a confirmed Cancel. */
  const [leavingTo, setLeavingTo] = useState<string | null>(null);
  const [applying, startApply] = useTransition();
  const inFlight = useRef(false);
  const formRef = useRef<HTMLFormElement>(null);
  const introRef = useRef<HTMLParagraphElement>(null);
  const refusedRef = useRef<HTMLParagraphElement>(null);

  // ── What is missing ─────────────────────────────────────────────────────────────────────────────────────────────────
  const amount = Number(days);
  const problems: Partial<Record<ProblemField, string>> = {};
  if (leaveTypeIds.length === 0) problems.leaveTypes = tForm('problem.leaveTypes');
  if (mode === 'individual') {
    if (pick.pending) problems.who = tForm('problem.pasteReading');
    else if (pick.error !== null) problems.who = tForm('problem.pasteFailed');
    // It would reach the save as typed and be refused there, so it is corrected here.
    else if (pick.unmatched.length > 0) problems.who = tForm('problem.pasteUnmatched');
    else if (pick.ids.length === 0) problems.who = tForm('problem.nobody');
  }
  if (days.trim() === '' || !Number.isFinite(amount) || amount <= 0) problems.amount = tForm('problem.amount');
  else if (amount > MAX_DAYS) problems.amount = tForm('problem.amountMax', { max: MAX_DAYS });
  else if (!Number.isInteger(amount * 2)) problems.amount = tForm('problem.amountHalf');
  if (!isCalendarDate(effectiveOn)) problems.date = tForm('problem.date');
  const written = reason.trim();
  if (!written) problems.reason = tForm('problem.reason');
  else if (written.length > MAX_REASON) problems.reason = tForm('problem.reasonLong', { max: MAX_REASON });
  else if (written.startsWith('sys:')) problems.reason = tForm('problem.reasonReserved');

  const FIELDS: Record<StepKey, readonly ProblemField[]> = { types: ['leaveTypes'], employees: ['who'], details: ['amount', 'date', 'reason'], review: [] };
  const missing = (key: StepKey) => FIELDS[key].find((field) => problems[field]);
  const shownProblem = (key: StepKey, field: ProblemField) => (checked.includes(key) ? problems[field] : undefined);

  // ── Who it covers: the count, asked for on every change ─────────────────────────────────────────────────────────────
  // A pasted reference nobody has stops Next (above). Until it is corrected, the count is of everybody else.
  const notRecognised = pick.unmatched.join('\n');
  const people = useMemo(() => {
    const unknown = new Set(notRecognised.split('\n'));
    return pick.ids.filter((id) => !unknown.has(id));
  }, [pick.ids, notRecognised]);
  const audience = useMemo<Audience>(
    () => ({
      effectiveOn,
      targetMode: mode,
      criteria: mode === 'criteria' ? criteria : {},
      employmentIds: mode === 'individual' ? people : [],
    }),
    [effectiveOn, mode, criteria, people],
  );
  const { preview: askPreview, audience: askAudience, review: askReview } = actions;
  const question = useMemo(() => ({ ...audience, leaveTypeIds }), [audience, leaveTypeIds]);
  /** The last answer, with the question it answers: an answer to an earlier question is never shown as the count. */
  const [answered, setAnswered] = useState<{ to: typeof question; value: AdjustmentPreview | null } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const askable = isCalendarDate(effectiveOn);
  /** Who HR left step 2 with, and how many they were: null until that same question is answered. Step 3 compares its date
   *  with it, whether or not the count was back when Next was pressed. */
  const [confirmed, setConfirmed] = useState<{ to: typeof question; employees: number | null; failed: boolean } | null>(null);
  useEffect(() => {
    if (!askable) return;
    let stale = false;
    const timer = setTimeout(async () => {
      let value: AdjustmentPreview | null;
      try {
        value = await askPreview(question);
      } catch {
        value = null;
      }
      if (stale) return;
      setAnswered({ to: question, value });
      if (value === null) return;
      const { employees } = value;
      setConfirmed((c) => (c?.to === question ? { ...c, employees } : c));
    }, COUNT_WAIT_MS);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [askable, askPreview, question, attempt]);
  const preview = answered?.to === question ? answered.value : null;
  const countFailed = answered?.to === question && answered.value === null;
  const countAgain = () => {
    setAnswered(null);
    setConfirmed((c) => c && { ...c, failed: false });
    setAttempt((n) => n + 1);
  };
  // The date was changed before the count was back: that question is asked once more, on its own date.
  const before = confirmed?.to ?? null;
  const askBefore = before !== null && before.targetMode === 'criteria' && confirmed?.employees === null && before !== question;
  useEffect(() => {
    if (!askBefore || !before) return;
    let stale = false;
    const answer = (found: { employees: number } | { failed: true }) => {
      if (!stale) setConfirmed((c) => (c?.to === before ? { ...c, ...found } : c));
    };
    askPreview(before).then(({ employees }) => answer({ employees }), () => answer({ failed: true }));
    return () => {
      stale = true;
    };
  }, [askBefore, askPreview, before, attempt]);
  const dateChanged = askable && mode === 'criteria' && before !== null && before.effectiveOn !== effectiveOn;

  const signed = direction === 'deduct' ? -amount : amount;
  const complete = STEPS.every((key) => !missing(key));
  const canApply = complete && (preview?.targeted ?? 0) > 0;
  const loadAudience = useCallback(
    (input: { search: string; after: SelectionCursor | null }) => askAudience({ ...audience, ...input }),
    [askAudience, audience],
  );
  const loadReview = useCallback(
    (input: { search: string; after: AdjustmentReviewCursor | null }) => askReview({ ...question, days: signed, ...input }),
    [askReview, question, signed],
  );
  const review = usePagedSearch<AdjustmentReviewLine, AdjustmentReviewCursor, AdjustmentReviewPage>(loadReview, step === 'review' && canApply);

  // ── Moving between the steps ────────────────────────────────────────────────────────────────────────────────────────
  const focusOn = (find: () => HTMLElement | null | undefined) => setTimeout(() => find()?.focus(), 0);
  const show = (key: StepKey) => {
    setStep(key);
    setRefused(null);
    // The new step may be shorter than the last: its first line, with the bar above it, comes out from under the pinned title.
    setTimeout(() => {
      introRef.current?.focus({ preventScroll: true });
      introRef.current?.scrollIntoView?.({ block: 'nearest' });
    }, 0);
  };
  /** Forwards only past steps with nothing missing: the first that has something is opened and says so. */
  const goTo = (target: StepKey): boolean => {
    const to = STEPS.indexOf(target);
    for (const key of STEPS.slice(0, to)) {
      const field = missing(key);
      if (!field) continue;
      setStep(key);
      setChecked((c) => (c.includes(key) ? c : [...c, key]));
      focusOn(() => formRef.current?.querySelector<HTMLElement>(`[data-problem-field="${field}"] :is(button, input:not([type="hidden"]), textarea)`));
      return false;
    }
    setPassed((p) => [...new Set([...p, ...STEPS.slice(0, to)])]);
    // Past step 2, from it or from step 1: who it covers is what it holds now.
    if (at <= 1 && to > 1) setConfirmed(askable ? { to: question, employees: preview?.employees ?? null, failed: false } : null);
    if (target !== step) show(target);
    return true;
  };
  const at = STEPS.indexOf(step);

  // ── Leaving ─────────────────────────────────────────────────────────────────────────────────────────────────────────
  const entered =
    leaveTypeIds.length > 0 || hasCriteria(criteriaSections, criteria) || pick.ids.length > 0 || pick.pasted.trim() !== '' ||
    direction !== 'add' || days !== '' || effectiveOn !== today || reason !== '';
  const unsaved = entered && leavingTo === null;
  const leaveQuestion = `${tForm('cancelTitle')} ${tForm('cancelBody')}`;
  useUnsavedChangesGuard(unsaved, leaveQuestion);
  const extraEntry = useUnsavedBackGuard(unsaved, leaveQuestion);
  useEffect(() => {
    if (!leavingTo) return;
    // Take the place of the extra Back entry, so Back from the list does not reopen this form twice.
    if (extraEntry.current) router.replace(leavingTo);
    else router.push(leavingTo);
  }, [leavingTo, router, extraEntry]);
  useEffect(() => {
    try {
      window.localStorage.removeItem('leaveAdjustmentFlow');
    } catch {
      /* storage unavailable: nothing was remembered */
    }
  }, []);

  // jsdom has no scrollIntoView.
  useEffect(() => {
    if (refused !== null) refusedRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [refused]);

  const submit = (e: FormEvent<HTMLFormElement>) => {
    // Never the form's own `action`: React empties the fields after one, and a refusal must keep them.
    e.preventDefault();
    if (step !== 'review') {
      goTo(STEPS[at + 1]);
      return;
    }
    if (inFlight.current || leavingTo || !goTo('review') || !canApply) return;
    inFlight.current = true;
    setRefused(null);
    const posted = new FormData(e.currentTarget);
    startApply(async () => {
      try {
        const result = await actions.apply(posted);
        if ('refused' in result) {
          setRefused(result.refused);
          return;
        }
        const { href, feedback } = splitActionFeedback(inAppHref(result.navigate) ?? ADJUSTMENTS_HREF);
        showFeedback(feedback);
        setLeavingTo(href);
      } catch (error) {
        if (isActionRedirect(error)) throw error;
        // The answer was lost, not necessarily the adjustment: never invite a second one.
        setRefused(tForm('uncertain'));
      } finally {
        inFlight.current = false;
      }
    });
  };

  const typeNames = leaveTypes.filter((x) => leaveTypeIds.includes(x.value)).map((x) => x.label).join(', ');
  const intro: Record<StepKey, string> = { types: tForm('introTypes'), employees: tForm('introWho'), details: tForm('introDetails'), review: tForm('introReview') };
  const everyone = mode === 'criteria' && !hasCriteria(criteriaSections, criteria);
  const strong = (chunks: ReactNode) => <strong className="font-semibold">{chunks}</strong>;

  return (
    <form ref={formRef} onSubmit={submit} noValidate aria-busy={applying} className="space-y-6" data-testid="adjustment-form">
      <StepProgress
        ariaLabel={t('adjustmentsFlowAria')}
        current={step}
        finished={passed.filter((key) => !missing(key))}
        onSelect={(key) => goTo(key as StepKey)}
        steps={[
          { key: 'types', label: t('adjustmentsStepTypes'), summary: typeNames },
          { key: 'employees', label: t('adjustmentsStepWho'), summary: preview ? tAll('employeeCount', { count: preview.employees }) : null },
          { key: 'details', label: t('adjustmentsStepWhat'), summary: problems.amount || problems.date ? null : `${amountText(signed)}, ${formatDmy(effectiveOn)}` },
          { key: 'review', label: t('adjustmentsStepReview') },
        ]}
      />
      <p ref={introRef} tabIndex={-1} className="scroll-mt-52 text-sm outline-none">{intro[step]}</p>

      {/* 1 Leave type */}
      <section hidden={step !== 'types'} data-adjustment-step="types">
        <div className="max-w-xl" data-problem-field="leaveTypes">
          <ChipMultiSelect
            name="leaveTypeIds"
            label={t('adjustmentsStepTypes')}
            options={[...leaveTypes]}
            value={leaveTypeIds}
            onSelectionChange={setLeaveTypeIds}
            addPlaceholder={tForm('chooseLeaveTypes')}
            // The names show on the control and below it, in one place of a fixed height: ticking a type moves nothing.
            triggerSummaryFor={(n) => (n === 1 ? typeNames : t('multiSelectSelectedCount', { count: n }))}
            summaryThreshold={0}
            removeLabelFor={(name) => t('chipRemoveAria', { name })}
            searchPlaceholder={t('adjustmentsSearchPlaceholder')}
            noResultsLabel={tCriteria('noResults')}
            selectAllLabel={t('adjustmentsSelectAll')}
            clearAllLabel={t('adjustmentsDeselectAll')}
          />
          <p className="mt-1.5 h-10 overflow-y-auto text-sm text-muted-foreground" data-testid="adjustment-leave-types">
            {leaveTypeIds.length > 1 ? typeNames : null}
          </p>
          <Problem text={shownProblem('types', 'leaveTypes')} />
        </div>
        {leaveTypeNote}
      </section>

      {/* 2 Employee Selection */}
      <section hidden={step !== 'employees'} data-adjustment-step="employees" className="space-y-4">
        <input type="hidden" name="targetMode" value={mode} />
        <CriteriaFilter
          sections={criteriaSections}
          values={criteria}
          onChange={setCriteria}
          active={mode === 'criteria'}
          everyoneWarning={t('adjustmentsEveryoneWarning')}
          leading={
            <Segmented
              label={tForm('method')}
              value={mode}
              onChange={setMode}
              options={[
                { value: 'criteria', label: t('adjustmentsByCriteria') },
                { value: 'individual', label: t('adjustmentsByIndividual') },
              ]}
            />
          }
        />
        <div data-problem-field="who">
          <EmployeePicker pick={pick} search={actions.searchEmployees} active={mode === 'individual'} />
          {mode === 'individual' ? <Problem text={shownProblem('employees', 'who')} /> : null}
        </div>
        <Notice testId="adjustment-matched">
          {/* Room for its longest sentence, so the buttons below stay put while it is being worked out. */}
          <p role="status" className="min-h-20 min-w-0 basis-full sm:min-h-10 sm:flex-1 sm:basis-0">
            {!askable
              ? tForm('matchNeedsDate')
              : countFailed
                ? <CountFailed onRetry={countAgain} />
                : preview === null || (mode === 'individual' && pick.pending)
                  ? t('adjustmentsMatchedPending')
                  : mode === 'criteria'
                    ? tForm.rich('matched', { count: preview.employees, date: formatDmy(effectiveOn), strong })
                    : tForm.rich('picked', { count: people.length, strong })}
          </p>
          <Button type="button" variant="outline" size="sm" disabled={!askable} onClick={() => setViewing(true)}>
            {tForm('viewEmployees')}
          </Button>
        </Notice>
      </section>

      {/* 3 Adjustment Details */}
      <section hidden={step !== 'details'} data-adjustment-step="details" className="max-w-xl space-y-4">
        <fieldset className="space-y-1.5">
          <legend className="text-xs font-medium text-muted-foreground">{t('adjustmentsAdjustmentType')}</legend>
          <div className="flex h-9 flex-wrap items-center gap-6">
            {(['add', 'deduct'] as const).map((value) => (
              <label key={value} className="flex items-center gap-2 text-sm">
                <input
                  type="radio"
                  name="adjustmentType"
                  value={value}
                  checked={direction === value}
                  onChange={() => setDirection(value)}
                  className="size-4 border-border"
                />
                {value === 'add' ? t('adjustmentsTypeAdd') : t('adjustmentsTypeDeduct')}
              </label>
            ))}
          </div>
        </fieldset>
        <div data-problem-field="amount">
          <Field label={t('adjustmentsDays')} required requiredAriaLabel={tForm('required')}>
            <input
              name="days"
              type="number"
              inputMode="decimal"
              step="0.5"
              min="0"
              value={days}
              onChange={(e) => setDays(e.target.value)}
              onBlur={() => setDays((v) => normalizeDayText(v))}
              aria-invalid={Boolean(shownProblem('details', 'amount'))}
              className={inputCls}
            />
          </Field>
          <Problem text={shownProblem('details', 'amount')} help={tForm('daysHelp')} />
        </div>
        <div data-problem-field="date">
          <Field label={t('adjustmentsEffectiveOn')} required requiredAriaLabel={tForm('required')}>
            <DateField
              name="effectiveOn"
              value={effectiveOn}
              onChange={(e) => setEffectiveOn(e.target.value)}
              label={t('adjustmentsEffectiveOn')}
              aria-invalid={Boolean(shownProblem('details', 'date'))}
              className={inputCls}
            />
          </Field>
          <Problem text={shownProblem('details', 'date')} help={tForm('dateHelp')} />
          {/* Its place is kept, so changing the date moves nothing below. */}
          <p role="status" className="mt-1 min-h-20 text-sm sm:min-h-15" data-testid="adjustment-date-matters">
            {!dateChanged || !confirmed ? null : countFailed || confirmed.failed ? (
              <CountFailed onRetry={countAgain} />
            ) : preview && confirmed.employees !== null ? (
              tForm('dateChangesMatch', { count: preview.employees, before: confirmed.employees, date: formatDmy(confirmed.to.effectiveOn) })
            ) : null}
          </p>
        </div>
        <div data-problem-field="reason">
          <Field label={t('adjustmentsReason')} required requiredAriaLabel={tForm('required')}>
            <input
              name="reason"
              type="text"
              maxLength={MAX_REASON}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              aria-invalid={Boolean(shownProblem('details', 'reason'))}
              className={inputCls}
            />
          </Field>
          <Problem text={shownProblem('details', 'reason')} help={t('adjustmentsReasonHelp')} />
        </div>
      </section>

      {/* 4 Review & Process: it holds no field of its own, only what the steps before it hold. */}
      {step === 'review' ? (
        <section data-adjustment-step="review" className="space-y-6">
          <dl className="grid gap-x-6 gap-y-4 rounded-lg border border-border bg-card p-4 sm:grid-cols-2 lg:grid-cols-3" data-testid="adjustment-summary">
            <AdjustmentFact label={tAll('details.leaveType')}>{typeNames}</AdjustmentFact>
            <AdjustmentFact label={tAll('details.type')}>{direction === 'add' ? t('adjustmentsTypeAdd') : t('adjustmentsTypeDeduct')}</AdjustmentFact>
            <AdjustmentFact label={tAll('details.amount')}>{problems.amount ? '—' : amountText(signed)}</AdjustmentFact>
            <AdjustmentFact label={tAll('details.effectiveOn')}>{formatDmy(effectiveOn)}</AdjustmentFact>
            <AdjustmentFact label={tAll('details.reason')}>{written}</AdjustmentFact>
            <AdjustmentFact label={tAll('balances.title')}>
              {preview === null ? '—' : tForm(mode === 'criteria' ? 'employeesByCriteria' : 'employeesPicked', { count: preview.employees })}
            </AdjustmentFact>
          </dl>
          <Notice testId="adjustment-issues">
            <div role="status" className="min-w-0 flex-1 space-y-1">
              {countFailed ? (
                <CountFailed onRetry={countAgain} />
              ) : preview === null ? (
                t('adjustmentsMatchedPending')
              ) : preview.targeted === 0 ? (
                t('adjustmentsReviewNothing')
              ) : (
                <Issues preview={preview} everyone={everyone ? t('adjustmentsEveryoneWarning') : null} />
              )}
            </div>
          </Notice>
          <AdjustmentBalances
            list={review}
            lines={review.rows.map((r) => ({ ...r, adjustment: r.frozen ? null : signed }))}
            severalTypes={leaveTypeIds.length > 1}
            expected={Math.min(PAGE, preview?.targeted ?? PAGE)}
          />
        </section>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-3" data-testid="adjustment-actions">
        <button
          type="button"
          onClick={() => (unsaved ? setAsking(true) : setLeavingTo(ADJUSTMENTS_HREF))}
          disabled={applying}
          className="h-9 px-1 text-sm font-medium text-primary underline underline-offset-4 hover:no-underline disabled:opacity-50"
        >
          {tForm('cancel')}
        </button>
        <div className="flex items-center gap-2">
          {at > 0 ? (
            <Button type="button" variant="outline" disabled={applying} onClick={() => show(STEPS[at - 1])}>
              {t('adjustmentsBack')}
            </Button>
          ) : null}
          {/* Next and Apply adjustment stand in the same place, and must be two buttons. One that turned from Next into
              Apply adjustment while it was being pressed would send the form with that press, before anything was reviewed:
              hence the keys. The second press of a double click on Next lands on Apply adjustment too, and does nothing. */}
          {step === 'review' ? (
            <Button
              key="apply"
              type="submit"
              aria-busy={applying}
              disabled={!canApply || leavingTo !== null}
              onClick={(e) => {
                if (e.detail > 1) e.preventDefault();
              }}
            >
              {t('adjustmentsSubmit')}
            </Button>
          ) : (
            <Button key="next" type="button" onClick={() => void goTo(STEPS[at + 1])}>
              {t('adjustmentsNext')}
            </Button>
          )}
        </div>
      </div>

      {/* Below the buttons, so a refusal moves none of them; brought into view when the window ends above it. */}
      {refused !== null ? (
        <p ref={refusedRef} role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive" data-testid="adjustment-refused">
          {errorText(refused)}
        </p>
      ) : null}

      <Drawer
        open={viewing}
        onOpenChange={setViewing}
        width="wide"
        title={tForm('viewTitle')}
        description={tForm('viewAsAt', { date: formatDmy(effectiveOn) })}
      >
        <Covered load={loadAudience} active={viewing} />
      </Drawer>
      {asking ? (
        <ConfirmDialog
          title={tForm('cancelTitle')}
          description={tForm('cancelBody')}
          confirmLabel={tForm('cancelLeave')}
          cancelLabel={tForm('cancelStay')}
          onConfirm={() => {
            setAsking(false);
            setLeavingTo(ADJUSTMENTS_HREF);
          }}
          onCancel={() => setAsking(false)}
        />
      ) : null}
    </form>
  );
}

/** What is missing, or the help it takes the place of, in one place of a fixed height. */
function Problem({ text, help }: { text: string | undefined; help?: string }) {
  return (
    <p role={text ? 'alert' : undefined} className={cn('mt-1.5 min-h-10 text-xs', text ? 'text-destructive' : 'text-muted-foreground')}>
      {text ?? help}
    </p>
  );
}

/** The bar with the count, and the one with what to check. */
function Notice({ children, testId }: { children: ReactNode; testId: string }) {
  return (
    <div className="flex min-h-16 flex-wrap items-center gap-3 border-l-4 border-foreground bg-muted px-4 py-3 text-sm" data-testid={testId}>
      {children}
    </div>
  );
}

function CountFailed({ onRetry }: { onRetry: () => void }) {
  const t = useTranslations('admin.leave');
  const tPage = useTranslations('components.pagedSearch');
  return (
    <span className="text-destructive">
      {t('adjustmentsMatchedUnknown')}{' '}
      <button type="button" onClick={onRetry} className="font-medium underline underline-offset-4">
        {tPage('retry')}
      </button>
    </span>
  );
}

/** What the dry run of the save found, in words. */
function Issues({ preview, everyone }: { preview: AdjustmentPreview; everyone: string | null }) {
  const t = useTranslations('admin.leave');
  // A switch over literal keys, so the translation check can see every one of them.
  const words = (issue: AdjustmentPreview['issues'][number]): string => {
    const leaveType = issue.leaveTypeName ?? '';
    switch (issue.kind) {
      case 'not_found':
        return t('adjustmentsIssueNotFound', { count: issue.count });
      case 'inactive':
        return t('adjustmentsIssueInactive', { count: issue.count });
      case 'not_eligible':
        return t('adjustmentsIssueNotEligible', { count: issue.count, leaveType });
      case 'frozen':
        return t('adjustmentsIssueFrozen', { count: issue.count, leaveType });
      default:
        return '';
    }
  };
  const found = [everyone, ...preview.issues.map(words)].filter((x): x is string => Boolean(x));
  if (found.length === 0) return <p>{t('adjustmentsIssuesNone')}</p>;
  return (
    <>
      <p className="font-semibold">{t('adjustmentsIssuesTitle')}</p>
      {found.map((text) => (
        <p key={text}>{text}</p>
      ))}
    </>
  );
}

/** View Employees: everyone the adjustment covers now, a page at a time. */
function Covered({ load, active }: { load: (input: { search: string; after: SelectionCursor | null }) => Promise<SearchAnswer<AdjustmentEmployeePage>>; active: boolean }) {
  const tAll = useTranslations('admin.leaveAdjustments');
  const list = usePagedSearch<AdjustmentEmployee, SelectionCursor, AdjustmentEmployeePage>(load, active);
  const query = list.search.trim();
  return (
    <div className="space-y-3" data-testid="adjustment-covered">
      <PagedSearchBox list={list} label={tAll('balances.search')} placeholder={tAll('balances.search')} className="w-full sm:w-72" />
      <div className={tableWrapCls}>
        <table className="w-full text-sm" aria-busy={list.busy}>
          <thead className={theadCls}>
            <tr>
              <th scope="col" className={thCls}>{tAll('balances.employee')}</th>
              <th scope="col" className={thCls}>{tAll('form.company')}</th>
              <th scope="col" className={thCls}>{tAll('form.department')}</th>
            </tr>
          </thead>
          <tbody className={tbodyCls}>
            {list.rows.map((row) => (
              <tr key={row.id}>
                <td className="px-3 py-2">
                  <span className="block">{row.name}</span>
                  <span className="block text-xs text-muted-foreground">{row.employeeCode}</span>
                </td>
                <td className="px-3 py-2">{row.company}</td>
                <td className="px-3 py-2">{row.department ?? '—'}</td>
              </tr>
            ))}
            {list.page && list.rows.length === 0 ? (
              <tr>
                <td colSpan={3} className="px-3 py-4 text-muted-foreground">{query ? tAll('balances.noMatch', { query }) : tAll('balances.none')}</td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
      <PagedSearchPager list={list} />
    </div>
  );
}
