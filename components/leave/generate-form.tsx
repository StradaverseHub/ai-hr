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
 * started only from an answer to what the form holds now. The counts, the employees and the summary are that one answer. It holds
 * one page of employees; `previewPageAction` brings the others (fed8129b).
 *
 * NOBODY STOPS THE RUN FOR EVERYBODY ELSE (fed8129b). Whoever needs review, is not eligible or has the leave already is left out by
 * the run and shown here. The button is off only when nobody chosen can be processed at all, and says so beside it.
 *
 * THE FILTERS ARE KEPT while people are picked one by one, and the other way round: only the chosen method posts.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useFormatter, useTranslations } from 'next-intl';
import { X } from 'lucide-react';
import { CriteriaFilter } from '@/components/criteria-filter';
import { EmployeePicker, useEmployeePick, type ResolvePasted, type SearchEmployees } from '@/components/employee-picker';
import { EmployeeCount, MatchedEmployees, RehearsalFailed, type RehearsalState } from '@/components/leave/generate-employee-panes';
import { useStatusWords, type LoadPeople, type PeoplePage } from '@/components/leave/generate-people';
import { UntilMonthField } from '@/components/leave/generate-until-month';
import { ChoicesInShort, Fact, Facts, GenerateChoices, GenerateValidation, type GenerationQuestion, type GenerationRun } from '@/components/leave/generate-validation';
import type { SearchAnswer } from '@/components/paged-search';
import { Button, Card, Field, inputCls } from '@/components/ui';
import { ChipMultiSelect } from '@/components/ui/chip-multi-select';
import { StepProgress } from '@/components/ui/step-progress';
import type { CriteriaSection } from '@/core/org-criteria-form';
import type { CriteriaValues } from '@/lib/criteria-values';
import { canGenerateUntilMonth, defaultUntilMonth } from '@/lib/leave-generation-month';
import type { GenerationPersonStatus } from '@/lib/leave-generation-status';
import { cn } from '@/lib/utils';
import type { LeaveGenerationPreview } from '@/packs/leave/service';

type Opt = { value: string; label: string };
type Action = (fd: FormData) => void | Promise<void>;
type PreviewAction = (p: GenerationQuestion) => Promise<LeaveGenerationPreview>;
export type PreviewPageAction = (p: {
  asked: GenerationQuestion;
  statuses: string;
  selection: string;
  status: GenerationPersonStatus | null;
  names?: boolean;
  search: string;
  after: string | null;
}) => Promise<SearchAnswer<PeoplePage | { changed: true }>>;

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
  previewPageAction,
  searchEmployees,
  readPasted,
  years,
  defaultYear,
  today,
  leaveTypes,
  criteriaSections,
  lastRun = null,
}: {
  action: Action;
  previewAction: PreviewAction;
  previewPageAction: PreviewPageAction;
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
  /** The run this page has just reported. What HR chose stays, and is checked again: the run changed who still needs leave. */
  lastRun?: string | null;
}) {
  const t = useTranslations('admin.leave');
  const tGenerate = useTranslations('admin.leaveGenerate');
  const tCriteria = useTranslations('components.criteriaFilter');
  const tPeople = useTranslations('admin.leaveGenerate.people');
  const tSteps = useTranslations('components.stepProgress');
  const format = useFormatter();
  const statusWord = useStatusWords(false);
  // A server action gets a new identity each time the page is drawn again, which turning a page of Recent Generation Records
  // does. The first one is kept, so that never asks for another rehearsal or empties the employee list.
  const [ask] = useState(() => ({ preview: previewAction, page: previewPageAction, search: searchEmployees, pasted: readPasted }));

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
  /** The one status step 3 lists; null for everybody. */
  const [filter, setFilter] = useState<GenerationPersonStatus | null>(null);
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
  const [reported, setReported] = useState(lastRun);
  if (reported !== lastRun) {
    setReported(lastRun);
    setAnswered(null);
  }
  const answers = useRef(0);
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
        run = { asked: question, result, n: (answers.current += 1) };
      } catch {
        run = null;
      }
      if (!stale) setAnswered({ to: question, run });
    }, REHEARSAL_WAIT_MS);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [ask, question, pasteUnread, attempt, reported]);
  const checkAgain = useCallback(() => {
    setAnswered(null);
    setAttempt((n) => n + 1);
  }, []);
  const again = () => (pasteFailed ? pick.retry() : checkAgain());

  const current = !pasteUnread && answered?.to === question;
  /** The answer to what the form holds now. */
  const run = current ? answered.run : null;
  const state: RehearsalState = run ? 'ready' : current || pasteFailed ? 'failed' : 'pending';
  /** Step 2 keeps the last answer on screen, dimmed, while the next is worked out: only one for the same method. */
  const last = answered?.run?.asked.targetMode === mode ? answered.run : null;

  /** Another page of an answer. One that no longer holds is made again, whole, so a page never disagrees with the counts above it. */
  const pagesOf = (of: GenerationRun | null, names: boolean): LoadPeople => async (at) => {
    if (!of) return { ok: false, error: '' };
    const { statuses, selection } = of.result;
    const answer = await ask.page({ asked: of.asked, statuses, selection, ...at, ...(names ? { names } : {}) });
    if (!answer.ok) return answer;
    if (!('changed' in answer.value)) return { ok: true, value: answer.value };
    checkAgain();
    return { ok: false, error: tPeople('changed') };
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- one identity for each answer: another one opens the list on its first page.
  const loadResults = useMemo(() => pagesOf(run, false), [run]);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- as above.
  const loadMatched = useMemo(() => pagesOf(last, true), [last]);

  /** Off only when the run could do nothing for anybody chosen: a run that finds everything granted is a run, and is recorded. */
  const people = run?.result.people ?? null;
  const canGenerate = people !== null && people.ready + people.granted > 0;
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
  const showStatus = (status: GenerationPersonStatus) => {
    setFilter(status);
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
    validate: { title: t('generateStepValidate'), intro: t('generateValidationHelp') },
    process: { title: tGenerate('confirm.title'), intro: tGenerate('confirm.intro') },
  };

  const failed = <RehearsalFailed notRecognised={mode === 'individual' ? pick.unmatched.length : 0} onRetry={again} />;
  /** Steps 3 and 4 while there is no answer to what the form holds now. */
  const waiting = (
    <p role="status" className="min-h-10 text-sm text-muted-foreground">
      {state === 'failed' ? failed : t('adjustmentsMatchedPending')}
    </p>
  );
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

  /** What stands beside the button of this step. */
  const said =
    step === 'employees'
      ? nobodyPicked ? t('generateEmployeeNonePicked') : null
      : people === null
        ? null
        : step === 'validate'
          ? tPeople('willReceive', { count: people.ready })
          : step === 'process' && !canGenerate
            ? people.total === 0 ? t('generateNothingToProcess') : tPeople('nobody')
            : null;

  return (
    <form aria-busy={state === 'pending'} data-action-region action={action} className="space-y-6" onKeyDown={keepEnter} data-testid="generate-form">
      <StepProgress
        ariaLabel={t('generateFlowAria')}
        current={step}
        finished={STEP_KEYS.filter(isFinished)}
        allowUpcoming
        onSelect={(key) => show(key as StepKey)}
        // No summary of what was chosen: the choices are named once, in step 3 and in step 4 (fed8129b).
        steps={[
          { key: 'types', label: t('generateStepTypes') },
          { key: 'employees', label: t('generateStepWho') },
          { key: 'validate', label: t('generateStepValidate') },
          { key: 'process', label: t('generateStepProcess') },
        ]}
      />

      <Card className="space-y-5 p-4 sm:p-5 monolith:px-0">
        <div className="flex flex-col gap-x-6 gap-y-2 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0">
            <h2 ref={introRef} tabIndex={-1} className="scroll-mt-52 text-base font-semibold outline-none">
              {tSteps('position', { step: at + 1, total: STEP_KEYS.length, label: heads[step].title })}
            </h2>
            <div className="mt-1 grid text-sm text-muted-foreground">
              <p className="col-start-1 row-start-1">{heads[step].intro}</p>
              {heads[step].spare ? <p aria-hidden className="invisible col-start-1 row-start-1">{heads[step].spare}</p> : null}
            </div>
          </div>
          {step === 'validate' && run ? <ChoicesInShort run={run} leaveTypes={leaveTypes} sections={criteriaSections} /> : null}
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
                people={last?.result.people ?? null}
                state={state}
                failed={failed}
                className={cn(mode === 'individual' && 'max-w-md')}
              />
              {mode === 'criteria' ? (
                <MatchedEmployees total={last?.result.people.total ?? null} first={last?.result.first ?? null} load={loadMatched} state={state} onRetry={again} />
              ) : null}
            </div>
          </div>
        </section>

        {/* 3 Validation & Preview: it holds no field of its own. */}
        <section hidden={step !== 'validate'} data-generate-step="validate">
          {run ? (
            <GenerateValidation
              run={run}
              leaveTypes={leaveTypes}
              sections={criteriaSections}
              filter={filter}
              onFilter={setFilter}
              load={loadResults}
              active={step === 'validate'}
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
          {!run || !people ? (
            waiting
          ) : (
            <div className="grid items-start gap-4 lg:grid-cols-2">
              <div className="min-w-0 rounded-lg border border-border p-4" data-testid="generate-confirm-what">
                <h3 className="mb-1 text-sm font-semibold">{t('generateWhatTitle')}</h3>
                <GenerateChoices run={run} leaveTypes={leaveTypes} sections={criteriaSections} />
              </div>
              <div className="min-w-0 rounded-lg border border-border p-4" data-testid="generate-confirm-who">
                <h3 className="text-sm font-semibold">{tGenerate('confirm.who')}</h3>
                <p className="mt-2 text-lg font-semibold text-emerald-800 dark:text-emerald-300" data-testid="generate-will-receive">{tPeople('willReceive', { count: people.ready })}</p>
                <Facts>
                  <Fact label={statusWord('granted')}>{format.number(people.granted)}</Fact>
                  <Fact label={statusWord('not_eligible')}>{format.number(people.notEligible)}</Fact>
                  <Fact label={statusWord('needs_review')}>
                    {format.number(people.needsReview)}
                    {people.needsReview > 0 ? (
                      <>
                        {' '}
                        <button type="button" onClick={() => showStatus('needs_review')} className="font-medium text-primary underline underline-offset-4 hover:no-underline">
                          {tGenerate('confirm.showThem')}
                        </button>
                      </>
                    ) : null}
                  </Fact>
                  <Fact label={tPeople('total')}>{format.number(people.total)}</Fact>
                </Facts>
              </div>
              <div className="lg:col-span-2">
                <Info>{canGenerate && people.ready === 0 ? tPeople('nothingNew') : tPeople('notice')}</Info>
              </div>
            </div>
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
          {/* Beside the button: what it leads to, or why it is off. No filter is a real choice and has its own warning. */}
          {said ? <span data-testid="generate-beside" className={cn('text-right text-xs sm:text-sm', step === 'validate' ? 'font-medium' : 'text-muted-foreground')}>{said}</span> : null}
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
