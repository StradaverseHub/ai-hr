'use client';

/**
 * GENERATE ENTITLEMENT (93249794; four steps since 9e2b2778, a full-page flow since ae9af453): 1 Leave Selection, 2 Employee
 * Selection, 3 Validation & Preview, 4 Process.
 *
 * ONE FORM, ONE SUBMIT, EVERY STEP MOUNTED. A step is hidden, never removed, so its fields still post, under the names they
 * always had: `year`, `leaveTypeIds`, `targetMode`, the criteria fields of core/org-criteria.ts, `employmentIds` and
 * `employmentIdsRaw` (test/9e2b2778-generate-payload.dom.test.tsx), and `untilMonth` (790f6fbc) only while a leave type in the
 * run uses Monthly Accrual. No field carries `required`: a hidden required control
 * makes the browser refuse to submit with nothing to focus. The form posts to `openLeaveYearAction`, the one route from a
 * browser to the grant sweep, and `runLeaveGeneration` remains the authority.
 *
 * ONLY THE BUTTON ON THE LAST STEP STARTS A RUN. The browser submits a form when Enter is pressed in one of its boxes, and this
 * submit is a real entitlement run: so Enter in a box is stopped, and the button is in the page only while step 4 is.
 *
 * WHAT IS SHOWN IS WHAT WOULD POST. `previewAction` runs the real engine with nothing written, over the values this component
 * holds. Its answer is kept WITH the question it answers: an answer to an earlier question is dropped, and the run can be
 * started only from an answer to what the form holds now. The four figures, the results and the summary are that one answer.
 *
 * THE FILTERS ARE KEPT while people are picked one by one, and the other way round: only the chosen method posts.
 */
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { X } from 'lucide-react';
import { CriteriaFilter } from '@/components/criteria-filter';
import { EmployeePicker, useEmployeePick, type ResolvePasted, type SearchEmployees } from '@/components/employee-picker';
import { EmployeeCount, MatchedEmployees, RehearsalFailed, type RehearsalState } from '@/components/leave/generate-employee-panes';
import { UntilMonthField } from '@/components/leave/generate-until-month';
import { Fact, Facts, GenerateChoices, GenerateValidation, type GenerationQuestion, type GenerationRun } from '@/components/leave/generate-validation';
import { Button, Card, Field, inputCls } from '@/components/ui';
import { ChipMultiSelect } from '@/components/ui/chip-multi-select';
import { StepProgress } from '@/components/ui/step-progress';
import type { LeaveGenerationResult } from '@/core/leave-generation';
import type { CriteriaSection } from '@/core/org-criteria-form';
import type { CriteriaValues } from '@/lib/criteria-values';
import { canGenerateUntilMonth, defaultUntilMonth, generationMonthName } from '@/lib/leave-generation-month';
import { generationFigures, type GenerationResultFilter } from '@/lib/leave-generation-results';
import { cn } from '@/lib/utils';

type Opt = { value: string; label: string };
type Action = (fd: FormData) => void | Promise<void>;
type PreviewAction = (p: GenerationQuestion) => Promise<LeaveGenerationResult>;

/** The four steps, in walk order. These strings are STORAGE KEYS — renaming one strands every browser. */
const STEP_KEYS = ['types', 'employees', 'validate', 'process'] as const;
type StepKey = (typeof STEP_KEYS)[number];

/**
 * Where a remembered step that must not be opened as it is lands instead. Steps 3 and 4 only show what the steps before them
 * hold, and a fresh page holds nothing yet. A step that is removed or renamed later goes here too, never just away: this is
 * state in each person's browser, which no test sees. 'settings' was removed by 9e2b2778.
 */
const STEP_REMAP: Record<string, StepKey> = { settings: 'types', validate: 'types', process: 'types' };
const STORAGE_KEY = 'leaveGenerateFlow';

const REHEARSAL_WAIT_MS = 250;
/** One identity each, so what the other method holds never asks for another rehearsal. */
const NO_CRITERIA: CriteriaValues = {};
const NOBODY: string[] = [];

const keepEnter = (e: KeyboardEvent<HTMLFormElement>) => {
  if (e.key === 'Enter' && (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement)) e.preventDefault();
};

export function GenerateForm({
  action,
  previewAction,
  searchEmployees,
  readPasted,
  years,
  defaultYear,
  today,
  leaveTypes,
  criteriaSections,
}: {
  action: Action;
  previewAction: PreviewAction;
  searchEmployees: SearchEmployees;
  readPasted: ResolvePasted;
  years: number[];
  /** The current year. */
  defaultYear: number;
  /** A Malaysian calendar day. */
  today: string;
  /** `usesMonthlyAccrual` is the server's answer (core/leave-generation.ts): the month applies to these leave types only. */
  leaveTypes: (Opt & { usesMonthlyAccrual?: boolean })[];
  criteriaSections: CriteriaSection[];
}) {
  const t = useTranslations('admin.leave');
  const tGenerate = useTranslations('admin.leaveGenerate');
  const tCriteria = useTranslations('components.criteriaFilter');
  const locale = useLocale();
  // A server action gets a new identity each time the page is drawn again, which turning a page of Recent Generation Records
  // does. The first one is kept, so that never asks for another rehearsal or empties the employee list.
  const [ask] = useState(() => ({ preview: previewAction, search: searchEmployees, pasted: readPasted }));

  // ── What HR entered ─────────────────────────────────────────────────────────────────────────────────────────────────
  const [year, setYear] = useState(String(defaultYear));
  const [leaveTypeIds, setLeaveTypeIds] = useState<string[]>([]);
  /** The month HR chose. Null = none chosen: the current month, or December of a past year, which gives what a run without a
   *  month gives. */
  const [chosenMonth, setChosenMonth] = useState<number | null>(null);
  const [mode, setMode] = useState<'criteria' | 'individual'>('criteria');
  const [criteria, setCriteria] = useState<CriteriaValues>(NO_CRITERIA);
  const pick = useEmployeePick(ask.pasted);

  const [step, setStep] = useState<StepKey>('types');
  /** Steps HR has been through on this visit. Never remembered: a fresh page has been through none. */
  const [been, setBeen] = useState<ReadonlySet<StepKey>>(() => new Set());
  /** The question whose answer HR last saw in step 3. */
  const [checked, setChecked] = useState<GenerationQuestion | null>(null);
  const [filter, setFilter] = useState<GenerationResultFilter>('all');
  /** A new number opens the results fresh: no search, first page. */
  const [opening, setOpening] = useState(0);
  const introRef = useRef<HTMLHeadingElement>(null);
  const resultsRef = useRef<HTMLHeadingElement | null>(null);

  // Read in an effect: the server has no localStorage, so an initialiser would draw another step there.
  useEffect(() => {
    try {
      const parsed = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? 'null') as { step?: unknown } | null;
      const stored = typeof parsed?.step === 'string' ? parsed.step : '';
      const known = Object.hasOwn(STEP_REMAP, stored) ? STEP_REMAP[stored] : STEP_KEYS.find((key) => key === stored);
      if (known) setStep(known);
    } catch {
      /* storage unavailable or malformed: step 1 */
    }
  }, []);

  // ── The rehearsal: asked again on every change ──────────────────────────────────────────────────────────────────────
  const usedCriteria = mode === 'criteria' ? criteria : NO_CRITERIA;
  const usedIds = mode === 'individual' ? pick.ids : NOBODY;
  /** No leave type chosen is every leave type. */
  const monthlyTypes = leaveTypes.filter((o) => o.usesMonthlyAccrual && (leaveTypeIds.length === 0 || leaveTypeIds.includes(o.value)));
  const month = chosenMonth ?? defaultUntilMonth(Number(year), today);
  const untilMonth = monthlyTypes.length > 0 && month !== null ? month : undefined;
  const question = useMemo<GenerationQuestion>(
    () => ({ year: Number(year), leaveTypeIds, targetMode: mode, criteria: usedCriteria, employmentIds: usedIds, ...(untilMonth === undefined ? {} : { untilMonth }) }),
    [year, leaveTypeIds, mode, usedCriteria, usedIds, untilMonth],
  );
  const chooseYear = (next: string) => {
    setYear(next);
    if (chosenMonth !== null && !canGenerateUntilMonth(Number(next), chosenMonth, today)) setChosenMonth(null);
  };
  const [answered, setAnswered] = useState<{ to: GenerationQuestion; run: GenerationRun | null } | null>(null);
  const [attempt, setAttempt] = useState(0);
  /** A pasted list still being read, or that could not be read, posts people this screen has not rehearsed. */
  const pasteFailed = mode === 'individual' && pick.error !== null;
  const pasteUnread = pasteFailed || (mode === 'individual' && pick.pending);
  useEffect(() => {
    if (pasteUnread) return;
    let stale = false;
    const timer = setTimeout(async () => {
      let run: GenerationRun | null;
      try {
        const result = await ask.preview(question);
        run = { asked: question, result, figures: generationFigures(result.employees) };
      } catch {
        run = null;
      }
      if (!stale) setAnswered({ to: question, run });
    }, REHEARSAL_WAIT_MS);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [ask, question, pasteUnread, attempt]);
  const again = () => {
    if (pasteFailed) return pick.retry();
    setAnswered(null);
    setAttempt((n) => n + 1);
  };

  const current = !pasteUnread && answered?.to === question;
  /** The answer to what the form holds now. */
  const run = current ? answered.run : null;
  const state: RehearsalState = run ? 'ready' : current || pasteFailed ? 'failed' : 'pending';
  /** Step 2 keeps the last answer on screen, dimmed, while the next is worked out: only one for the same method. */
  const last = answered?.run?.asked.targetMode === mode ? answered.run : null;

  /**
   * An employee with an information-only correction dated after 1 January makes the run refuse the WHOLE selection (the engine's
   * review guard, `assertInformationLeavePeriodTx`). The rehearsal names them instead of failing, and the run stays off until
   * they are left out, because starting it would only be refused.
   */
  const needReview = run?.result.employees.filter((e) => e.notIncluded?.reason === 'information_correction_review') ?? [];
  const reviewText =
    run && needReview.length > 0
      ? t('generateNeedsReviewNotice', {
          count: needReview.length,
          year: run.result.year,
          names: needReview
            .slice(0, 5)
            .map((e) => (e.employeeCode ? `${e.name} (${e.employeeCode})` : e.name))
            .join(', '),
          more: Math.max(needReview.length - 5, 0),
        })
      : null;
  /** `employeesReached` is who the engine visited, not who was matched: a run that reaches nobody would do nothing. */
  const canGenerate = run !== null && run.result.employeesReached > 0 && !reviewText;
  const nobodyPicked = mode === 'individual' && pick.ids.length === 0;

  // ── Moving between the steps ────────────────────────────────────────────────────────────────────────────────────────
  const at = STEP_KEYS.indexOf(step);
  const show = (key: StepKey, focus: () => HTMLElement | null = () => introRef.current) => {
    if (key !== step) {
      setBeen((prev) => new Set([...prev, step]));
      if (step === 'validate' && run) setChecked(question);
      setStep(key);
      try {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ step: key }));
      } catch {
        /* storage blocked: the step is not remembered after a reload */
      }
    }
    // The new step may be shorter than the last: its heading, with the bar above it, comes out from under the pinned title.
    setTimeout(() => {
      const heading = focus();
      heading?.focus({ preventScroll: true });
      heading?.scrollIntoView?.({ block: 'nearest' });
    }, 0);
  };
  const showNotGranted = () => {
    setFilter('to_review');
    setOpening((n) => n + 1);
    show('validate', () => resultsRef.current);
  };
  /** The last step is finished only by the run itself, which opens a fresh page. */
  const isFinished = (key: StepKey) =>
    key !== 'process' && been.has(key) && (key === 'employees' ? !nobodyPicked : key === 'validate' ? checked === question : true);

  const typeName = (id: string) => leaveTypes.find((o) => o.value === id)?.label ?? id;

  // The two dates the engine checks the filters on: 1 January, and today or, for another year, 31 December.
  const introByMethod = {
    criteria: t('generateAsAtNote', { year, latest: Number(year) === defaultYear ? 'today' : 'yearEnd' }),
    individual: tGenerate('who.introPick'),
  };
  /** `spare` is what the same place says after a choice in this step: it has room for both, so the choice moves nothing. */
  const heads: Record<StepKey, { title: string; intro: string; spare?: string }> = {
    types: { title: tGenerate('types.title'), intro: t('generateHelp') },
    employees: {
      title: tGenerate('who.title'),
      intro: introByMethod[mode],
      spare: introByMethod[mode === 'criteria' ? 'individual' : 'criteria'],
    },
    validate: { title: tGenerate('check.title'), intro: t('generateValidationHelp') },
    process: { title: tGenerate('confirm.title'), intro: tGenerate('confirm.intro') },
  };

  const failed = <RehearsalFailed notRecognised={mode === 'individual' ? pick.unmatched.length : 0} onRetry={again} />;
  /** Steps 3 and 4 while there is no answer to what the form holds now. */
  const waiting = (
    <p role="status" className="min-h-10 text-sm text-muted-foreground">
      {state === 'failed' ? failed : t('adjustmentsMatchedPending')}
    </p>
  );
  const reviewNotice = (testId: string) =>
    reviewText ? <Warning testId={testId}><p role="status">{reviewText}</p></Warning> : null;

  /** The treatment panel is words, not controls: this run decides none of it, and a disabled box would say it could. */
  const treatment = [
    { key: 'joiners', label: t('generateTreatmentJoiners'), note: t('generateTreatmentJoinersNote') },
    { key: 'leavers', label: t('generateTreatmentLeavers'), note: t('generateTreatmentLeaversNote') },
    { key: 'notYet', label: t('generateTreatmentNotYet'), note: t('generateTreatmentNotYetNote') },
  ];
  const method = (value: typeof mode, label: string) => (
    <label className="flex items-center gap-2 text-sm">
      <input type="radio" name="targetModeRadio" checked={mode === value} onChange={() => setMode(value)} className="size-4 border-border" />
      {label}
    </label>
  );

  return (
    <form aria-busy={state === 'pending'} data-action-region action={action} className="space-y-6" onKeyDown={keepEnter} data-testid="generate-form">
      <StepProgress
        ariaLabel={t('generateFlowAria')}
        current={step}
        finished={STEP_KEYS.filter(isFinished)}
        allowUpcoming
        onSelect={(key) => show(key as StepKey)}
        steps={[
          { key: 'types', label: t('generateStepTypes'), summary: [year, untilMonth === undefined ? null : tGenerate('month.until', { month: generationMonthName(untilMonth, locale) }), leaveTypeIds.length ? leaveTypeIds.map(typeName).join(', ') : t('generateReviewAllTypes')].filter(Boolean).join(', ') },
          { key: 'employees', label: t('generateStepWho'), summary: run ? t('generateMatched', { count: run.figures.matched }) : null },
          { key: 'validate', label: t('generateStepValidate'), summary: run ? tGenerate('toReview', { count: run.figures.toReview }) : null },
          { key: 'process', label: t('generateStepProcess') },
        ]}
      />

      <Card className="space-y-5 p-4 sm:p-5 monolith:px-0">
        <div>
          <h2 ref={introRef} tabIndex={-1} className="scroll-mt-52 text-base font-semibold outline-none">{heads[step].title}</h2>
          <div className="mt-1 grid text-sm text-muted-foreground">
            <p className="col-start-1 row-start-1">{heads[step].intro}</p>
            {heads[step].spare ? <p aria-hidden className="invisible col-start-1 row-start-1">{heads[step].spare}</p> : null}
          </div>
        </div>

        {/* 1 Leave Selection */}
        <section hidden={step !== 'types'} data-generate-step="types">
          <div className="grid gap-6 lg:grid-cols-[minmax(0,20rem)_minmax(0,1fr)]">
            <div className="min-w-0 space-y-4">
              <Field label={tGenerate('year')} className="w-32">
                <select name="year" value={year} onChange={(e) => chooseYear(e.target.value)} className={inputCls}>
                  {years.map((y) => <option key={y} value={y}>{y}</option>)}
                </select>
              </Field>
              {/* Only where it could be used: it keeps its place while the chosen leave types do not use it. */}
              {leaveTypes.some((o) => o.usesMonthlyAccrual) ? (
                <UntilMonthField year={Number(year)} today={today} month={month} typeNames={monthlyTypes.map((o) => o.label)} onChange={setChosenMonth} />
              ) : null}
            </div>
            <div className="min-w-0 max-w-2xl space-y-4">
              <div>
                <ChipMultiSelect
                  name="leaveTypeIds"
                  label={tGenerate('types.label')}
                  options={leaveTypes}
                  value={leaveTypeIds}
                  onSelectionChange={setLeaveTypeIds}
                  addPlaceholder={tGenerate('types.add')}
                  // What is chosen shows on the control and in the tags below, which have one height: choosing moves nothing.
                  triggerSummaryFor={(n) => (n === 1 ? typeName(leaveTypeIds[0]) : t('multiSelectSelectedCount', { count: n }))}
                  summaryThreshold={0}
                  removeLabelFor={(name) => t('chipRemoveAria', { name })}
                  searchPlaceholder={t('adjustmentsSearchPlaceholder')}
                  noResultsLabel={tCriteria('noResults')}
                  selectAllLabel={t('adjustmentsSelectAll')}
                  clearAllLabel={t('adjustmentsDeselectAll')}
                />
                <div className="mt-2 flex h-6 items-center justify-between gap-3 text-sm">
                  <span role="status" className="text-muted-foreground">{tGenerate('types.chosen', { count: leaveTypeIds.length })}</span>
                  <button
                    type="button"
                    disabled={leaveTypeIds.length === 0}
                    onClick={() => setLeaveTypeIds([])}
                    className="font-medium text-primary underline underline-offset-4 hover:no-underline disabled:invisible"
                  >
                    {t('generateClearPicked')}
                  </button>
                </div>
                {/* Two rows and half of a third, so more than two are seen to scroll. */}
                <ul aria-label={tGenerate('types.tags')} className="mt-2 flex h-24 flex-wrap content-start gap-2 overflow-y-auto">
                  {leaveTypeIds.map((id) => (
                    <li key={id} className="inline-flex h-8 max-w-full items-center gap-1 rounded-full border border-border bg-card pl-3 pr-1 text-sm">
                      <span className="truncate">{typeName(id)}</span>
                      <button
                        type="button"
                        aria-label={t('chipRemoveAria', { name: typeName(id) })}
                        onClick={() => setLeaveTypeIds(leaveTypeIds.filter((x) => x !== id))}
                        className="grid size-6 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground"
                      >
                        <X aria-hidden className="size-3.5" />
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
              <Info>{t('generateAllTypesNote')}</Info>
            </div>
            <div role="group" aria-labelledby="generate-treatment-title" className="min-w-0 rounded-lg border border-border p-4 lg:col-span-2">
              <h3 id="generate-treatment-title" className="text-sm font-semibold">{t('generateTreatmentTitle')}</h3>
              <dl className="mt-3 grid gap-x-6 gap-y-3 text-sm lg:grid-cols-3">
                {treatment.map((row) => (
                  <div key={row.key}>
                    <dt className="font-medium">{row.label}</dt>
                    <dd className="mt-0.5 text-muted-foreground">{row.note}</dd>
                  </div>
                ))}
              </dl>
            </div>
          </div>
        </section>

        {/* 2 Employee Selection */}
        <section hidden={step !== 'employees'} data-generate-step="employees">
          <input type="hidden" name="targetMode" value={mode} />
          <div className={cn('grid gap-6', mode === 'criteria' && 'xl:grid-cols-[minmax(0,1fr)_23rem]')}>
            <div className="min-w-0 space-y-4">
              <CriteriaFilter
                sections={criteriaSections}
                values={criteria}
                onChange={setCriteria}
                active={mode === 'criteria'}
                everyoneWarning={t('generateEveryoneWarning')}
                clearLabel={t('generateClearAllFilters')}
                leading={
                  <div role="radiogroup" aria-label={t('adjustmentsSelectionMethod')} className="flex h-9 flex-wrap items-center gap-6">
                    {method('criteria', t('adjustmentsByCriteria'))}
                    {method('individual', t('adjustmentsByIndividual'))}
                  </div>
                }
              />
              <EmployeePicker pick={pick} search={ask.search} active={mode === 'individual'} />
            </div>
            <div className="min-w-0 space-y-4 xl:self-start">
              <EmployeeCount
                mode={mode}
                year={Number(year)}
                figures={last?.figures ?? null}
                state={state}
                failed={failed}
                className={cn(mode === 'individual' && 'max-w-md')}
              />
              {mode === 'criteria' ? <MatchedEmployees employees={last?.result.employees ?? null} state={state} onRetry={again} /> : null}
            </div>
          </div>
        </section>

        {/* 3 Validation & Preview: it holds no field of its own. */}
        <section hidden={step !== 'validate'} data-generate-step="validate">
          {run ? (
            <GenerateValidation
              key={opening}
              run={run}
              leaveTypes={leaveTypes}
              sections={criteriaSections}
              reviewNotice={reviewNotice('generate-needs-review')}
              filter={filter}
              onFilter={setFilter}
              onTitle={(el) => {
                resultsRef.current = el;
              }}
            />
          ) : (
            waiting
          )}
        </section>

        {/* 4 Process: what will be posted, in words. */}
        <section hidden={step !== 'process'} data-generate-step="process" className="space-y-4">
          {!run ? (
            waiting
          ) : !canGenerate ? (
            reviewNotice('generate-process-needs-review') ?? <Info>{t('generateNothingToProcess')}</Info>
          ) : (
            <>
              <div className="grid items-start gap-4 lg:grid-cols-2">
                <div className="min-w-0 rounded-lg border border-border p-4" data-testid="generate-confirm-what">
                  <h3 className="mb-1 text-sm font-semibold">{t('generateWhatTitle')}</h3>
                  <GenerateChoices run={run} leaveTypes={leaveTypes} sections={criteriaSections} />
                </div>
                <div className="min-w-0 rounded-lg border border-border p-4" data-testid="generate-confirm-who">
                  <h3 className="mb-1 text-sm font-semibold">{tGenerate('confirm.who')}</h3>
                  <Facts>
                    <Fact label={t('generateValidationSelected')}>{run.figures.matched}</Fact>
                    <Fact label={t('generateLiveNew')}>{run.figures.granted}</Fact>
                    <Fact label={tGenerate('confirm.already')}>{run.figures.alreadyGranted}</Fact>
                    <Fact label={t('generateValidationNotGranted')}>{run.figures.notGranted}</Fact>
                    <Fact label={t('generateValidationNotIncluded')}>{run.figures.notIncluded}</Fact>
                    {/* Who the engine visits, which is not who was selected. */}
                    <Fact label={t('generateReviewEmployees')}>{run.result.employeesReached}</Fact>
                  </Facts>
                </div>
              </div>
              {run.figures.toReview > 0 ? (
                <Warning testId="generate-process-not-granted">
                  <p>
                    {t('generateProcessNotGranted', { count: run.figures.toReview })}{' '}
                    <button type="button" onClick={showNotGranted} className="font-medium underline underline-offset-4 hover:no-underline">
                      {tGenerate('confirm.showThem')}
                    </button>
                  </p>
                </Warning>
              ) : null}
              <Info>{t('generateProcessNote')}</Info>
            </>
          )}
        </section>
      </Card>

      {/* Back on the left and Next on the right of every step, in one place of one height. On a phone the reason beside Next takes
          several rows, so their room is kept and the buttons do not give way to it. */}
      <Card className="flex min-h-24 items-center justify-between gap-4 p-4 sm:min-h-16 monolith:px-0" data-testid="generate-footer">
        {at > 0 ? (
          <Button type="button" variant="outline" className="shrink-0" onClick={() => show(STEP_KEYS[at - 1])}>
            {t('adjustmentsBack')}
          </Button>
        ) : (
          <span />
        )}
        <div className="flex min-w-0 items-center gap-3">
          {/* Why Next is off, beside it. No filter is a real choice and has its own warning. */}
          {step === 'employees' && nobodyPicked ? <span className="text-right text-xs text-muted-foreground sm:text-sm">{t('generateEmployeeNonePicked')}</span> : null}
          {step === 'process' ? (
            // It takes the place of Next, so the second click of a double click on Next must not start the run.
            <Button key="generate" type="submit" disabled={!canGenerate} onClick={(e) => e.detail > 1 && e.preventDefault()}>
              {t('generateButton')}
            </Button>
          ) : (
            <Button key="next" type="button" className="shrink-0" onClick={() => show(STEP_KEYS[at + 1])} disabled={step === 'employees' && nobodyPicked}>
              {t('adjustmentsNext')}
            </Button>
          )}
        </div>
      </Card>
    </form>
  );
}

/** Good to know. */
function Info({ children }: { children: ReactNode }) {
  return <p className="border-l-4 border-blue-500 bg-blue-50 px-3 py-2 text-sm text-blue-900 dark:bg-blue-500/10 dark:text-blue-200">{children}</p>;
}

/** Needs reading before going on. */
function Warning({ testId, children }: { testId: string; children: ReactNode }) {
  return (
    <div data-testid={testId} className="border-l-4 border-amber-500 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-500/10 dark:text-amber-200">
      {children}
    </div>
  );
}
