'use client';

/**
 * GENERATE ENTITLEMENT (93249794; steps since 9e2b2778, a full-page flow since ae9af453, three steps since 470dbc9d): 1 Leave
 * Selection, 2 Employee Selection, 3 Process.
 *
 * ONE FORM, ONE SUBMIT, EVERY STEP MOUNTED. A step is hidden, never removed, so its fields still post, under the names they
 * always had: `year`, `leaveTypeIds`, `targetMode`, the criteria fields of core/org-criteria.ts, `employmentIds` and
 * `employmentIdsRaw` (test/9e2b2778-generate-payload.dom.test.tsx), and `untilMonth` (790f6fbc) only while a leave type in the
 * run uses Monthly Accrual. No field carries `required`: a hidden required control
 * makes the browser refuse to submit with nothing to focus. The form posts to `openLeaveYearAction`, the one route from a
 * browser to the grant sweep, and `runLeaveGeneration` remains the authority.
 *
 * ONLY THE BUTTON ON THE LAST STEP STARTS A RUN. The browser submits a form when Enter is pressed in one of its boxes, and this
 * submit is a real entitlement run: so Enter in a box is stopped, and the button is in the page only while step 3 is.
 *
 * NOTHING IS TRIED OUT BEFOREHAND (470dbc9d). The step that ran the calculation with nothing written is withdrawn at the reporter's
 * request: step 2 shows who is selected, step 3 what was chosen, and the result who failed and why. So whoever cannot be given leave
 * does not hold the run back. The button is off only when nobody is selected, or while a pasted Employee ID is not known.
 *
 * THREE WAYS TO CHOOSE, AND EACH KEEPS WHAT WAS CHOSEN: only the chosen one posts. "All employees in the entitlement tables" is the
 * one the page opens with; it posts no employee, and the server works them out when the run starts.
 *
 * BACK AND NEXT STAY AT THE BOTTOM OF THE WINDOW on every step (598a34e2), and the employee list of step 2 takes the height that is
 * left above them. `data-generate-form` makes <main> a column for that (app/globals.css), down which each block below hands on its
 * height: page, form, card, step, list. The blocks stand apart by `gap`, which a hidden part takes no share of. The form itself has
 * no box (`contents`): a bar that sticks never leaves the element it is in, and with a run on the page above it, or in a low window, the
 * form can begin below the place of the bar. So the bar belongs to the page.
 *
 * GENERATE AGAIN (`again`) opens the steps with the choices of a run and the employees it failed for, as the server read them from
 * the run. They are picked one by one, so HR can take somebody out or add somebody.
 */
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { X } from 'lucide-react';
import { CriteriaFilter } from '@/components/criteria-filter';
import { EmployeePicker, useEmployeePick, type ResolvePasted, type SearchEmployees } from '@/components/employee-picker';
import { GenerateChoices } from '@/components/leave/generate-choices';
import { GenerateSelection, useGenerationSelection, type GenerationQuestion, type SelectEmployees } from '@/components/leave/generate-selection';
import { UntilMonthField } from '@/components/leave/generate-until-month';
import { Button, Card, Field, inputCls } from '@/components/ui';
import { ChipMultiSelect } from '@/components/ui/chip-multi-select';
import { FLOATING_BAR_ATTR } from '@/components/ui/fit-to-view';
import { StepProgress } from '@/components/ui/step-progress';
import type { CriteriaSection } from '@/core/org-criteria-form';
import { hasCriteria, type CriteriaValues } from '@/lib/criteria-values';
import { canGenerateUntilMonth, defaultUntilMonth } from '@/lib/leave-generation-month';
import type { GenerationTargetMode } from '@/lib/leave-generation-status';
import { cn } from '@/lib/utils';
import type { LeaveGenerationAgain } from '@/packs/leave/service';

type Opt = { value: string; label: string };
type Action = (fd: FormData) => void | Promise<void>;

/** The three steps, in walk order. These strings are STORAGE KEYS — renaming one strands every browser. */
const STEP_KEYS = ['types', 'employees', 'process'] as const;
type StepKey = (typeof STEP_KEYS)[number];

/**
 * Where a remembered step that must not be opened as it is lands instead. Step 3 only shows what the steps before it hold, and a
 * fresh page holds nothing yet. A step that is removed or renamed later goes here too, never just away: this is state in each
 * person's browser, which no test sees. 'settings' was removed by 9e2b2778 and 'validate' by 470dbc9d.
 */
const STEP_REMAP: Record<string, StepKey> = { settings: 'types', validate: 'types', process: 'types' };
const STORAGE_KEY = 'leaveGenerateFlow';

/** One identity each, so what another method holds never asks for the employees again. */
const NO_CRITERIA: CriteriaValues = {};
const NOBODY: string[] = [];

const keepEnter = (e: KeyboardEvent<HTMLFormElement>) => {
  if (e.key === 'Enter' && (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement)) e.preventDefault();
};

export function GenerateForm({
  action,
  selectEmployees,
  searchEmployees,
  readPasted,
  years,
  defaultYear,
  today,
  leaveTypes,
  criteriaSections,
  again = null,
}: {
  action: Action;
  selectEmployees: SelectEmployees;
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
  /** The run whose failed employees are generated again. */
  again?: LeaveGenerationAgain | null;
}) {
  const t = useTranslations('admin.leave');
  const tGenerate = useTranslations('admin.leaveGenerate');
  const tCriteria = useTranslations('components.criteriaFilter');
  const tSelected = useTranslations('admin.leaveGenerate.selected');
  const tSteps = useTranslations('components.stepProgress');
  // A server action gets a new identity each time the page is drawn again, which the end of a run does. The first one is kept, so
  // that never empties the employee list.
  const [ask] = useState(() => ({ select: selectEmployees, search: searchEmployees, pasted: readPasted }));

  // ── What HR entered ─────────────────────────────────────────────────────────────────────────────────────────────────
  const [year, setYear] = useState(String(defaultYear));
  const [leaveTypeIds, setLeaveTypeIds] = useState<string[]>([]);
  /** The month HR chose. Null = none chosen: the current month, or December of a past year, which gives what a run without a
   *  month gives. */
  const [chosenMonth, setChosenMonth] = useState<number | null>(null);
  const [mode, setMode] = useState<GenerationTargetMode>('tables');
  const [criteria, setCriteria] = useState<CriteriaValues>(NO_CRITERIA);
  const pick = useEmployeePick(ask.pasted);

  const [step, setStep] = useState<StepKey>('types');
  /** Steps HR has been through on this visit. Never remembered: a fresh page has been through none. */
  const [been, setBeen] = useState<ReadonlySet<StepKey>>(() => new Set());
  const introRef = useRef<HTMLHeadingElement>(null);

  // The choices of a run, taken once for each time the address names it.
  const [taken, setTaken] = useState<string | null>(null);
  const named = again?.runId ?? null;
  if (named !== taken) {
    setTaken(named);
    if (again) {
      const offered = again.leaveTypeIds.filter((id) => leaveTypes.some((o) => o.value === id));
      setYear(String(again.year));
      setLeaveTypeIds(offered);
      setChosenMonth(again.untilMonth !== null && canGenerateUntilMonth(again.year, again.untilMonth, today) ? again.untilMonth : null);
      setMode('individual');
      pick.replace(again.employees);
      // None of its leave types is in use any more. No leave type means every one, so HR chooses them.
      const lost = again.leaveTypeIds.length > 0 && offered.length === 0;
      setStep(lost ? 'types' : 'employees');
      setBeen(new Set(lost ? [] : ['types']));
    }
  }

  // Read in an effect: the server has no localStorage, so an initialiser would draw another step there.
  const [openedAgain] = useState(again !== null);
  useEffect(() => {
    if (openedAgain) return;
    try {
      const parsed = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? 'null') as { step?: unknown } | null;
      const stored = typeof parsed?.step === 'string' ? parsed.step : '';
      const known = Object.hasOwn(STEP_REMAP, stored) ? STEP_REMAP[stored] : STEP_KEYS.find((key) => key === stored);
      if (known) setStep(known);
    } catch {
      /* storage unavailable or malformed: step 1 */
    }
  }, [openedAgain]);

  // ── Who is selected: asked again on every change that can change it ─────────────────────────────────────────────────
  /** No leave type chosen is every leave type. */
  const monthlyTypes = leaveTypes.filter((o) => o.usesMonthlyAccrual && (leaveTypeIds.length === 0 || leaveTypeIds.includes(o.value)));
  const month = chosenMonth ?? defaultUntilMonth(Number(year), today);
  const untilMonth = monthlyTypes.length > 0 && month !== null ? month : undefined;
  const chooseYear = (next: string) => {
    setYear(next);
    if (chosenMonth !== null && !canGenerateUntilMonth(Number(next), chosenMonth, today)) setChosenMonth(null);
  };
  const usedCriteria = mode === 'criteria' ? criteria : NO_CRITERIA;
  // The server refuses a whole run that names somebody who is not an employee, so the list is asked for the ones who are.
  const { ids, unmatched } = pick;
  const usedIds = useMemo(() => (mode !== 'individual' ? NOBODY : unmatched.length ? ids.filter((id) => !unmatched.includes(id)) : ids), [mode, ids, unmatched]);
  const question = useMemo<GenerationQuestion>(
    () => ({ year: Number(year), leaveTypeIds, targetMode: mode, criteria: usedCriteria, employmentIds: usedIds }),
    [year, leaveTypeIds, mode, usedCriteria, usedIds],
  );
  const nobodyPicked = mode === 'individual' && usedIds.length === 0;
  /** A pasted list still being read, or that could not be read, posts people this page does not know. */
  const pasteUnread = mode === 'individual' && (pick.pending || pick.error !== null);
  const notRecognised = mode === 'individual' ? unmatched.length : 0;
  const read = useGenerationSelection(ask.select, question, step !== 'types' && !nobodyPicked && !pasteUnread);
  // Who is selected is not known while the pasted list is read either.
  const selection = { ...read, busy: read.busy || (mode === 'individual' && pick.pending) };
  const nobodySelected = selection.known?.selected === 0;
  const canGenerate = !nobodyPicked && !pasteUnread && notRecognised === 0 && !nobodySelected;

  // ── Moving between the steps ────────────────────────────────────────────────────────────────────────────────────────
  const at = STEP_KEYS.indexOf(step);
  const show = (key: StepKey) => {
    if (key !== step) {
      setBeen((prev) => new Set([...prev, step]));
      setStep(key);
      try {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ step: key }));
      } catch {
        /* storage blocked: the step is not remembered after a reload */
      }
    }
    // The new step may be shorter than the last: its heading, with the bar above it, comes out from under the pinned title.
    setTimeout(() => {
      introRef.current?.focus({ preventScroll: true });
      introRef.current?.scrollIntoView?.({ block: 'nearest' });
    }, 0);
  };
  /** The last step is finished only by the run itself. */
  const isFinished = (key: StepKey) => key !== 'process' && been.has(key) && (key !== 'employees' || !nobodyPicked);

  const typeName = (id: string) => leaveTypes.find((o) => o.value === id)?.label ?? id;

  // The two dates the engine checks the filters on: 1 January, and today or, for another year, 31 December.
  const asAt = { year, latest: Number(year) === defaultYear ? 'today' : 'yearEnd' };
  const introByMethod: Record<GenerationTargetMode, string> = {
    tables: tGenerate('who.introTables', asAt),
    criteria: t('generateAsAtNote', asAt),
    individual: tGenerate('who.introPick'),
  };
  /** `spare` is what the same place says after a choice in this step: it has room for each, so the choice moves nothing. */
  const heads: Record<StepKey, { title: string; intro: string; spare?: string[] }> = {
    types: { title: tGenerate('types.title'), intro: t('generateHelp') },
    employees: { title: tGenerate('who.title'), intro: introByMethod[mode], spare: Object.values(introByMethod) },
    process: { title: tGenerate('confirm.title'), intro: tGenerate('confirm.intro') },
  };

  /** The treatment panel is words, not controls: this run decides none of it, and a disabled box would say it could. */
  const treatment = [
    { key: 'joiners', label: t('generateTreatmentJoiners'), note: t('generateTreatmentJoinersNote') },
    { key: 'leavers', label: t('generateTreatmentLeavers'), note: t('generateTreatmentLeaversNote') },
    { key: 'notYet', label: t('generateTreatmentNotYet'), note: t('generateTreatmentNotYetNote') },
  ];
  const method = (value: GenerationTargetMode, label: string) => (
    <label className="flex items-center gap-2 text-sm">
      <input type="radio" name="targetModeRadio" checked={mode === value} onChange={() => setMode(value)} className="size-4 border-border" />
      {label}
    </label>
  );

  /** What stands beside the button of this step: why it is off. No filter is a real choice and has its own warning. */
  const said =
    step === 'types' ? null
      : step === 'process' && notRecognised > 0 ? tGenerate('who.notRecognised', { count: notRecognised })
        : nobodyPicked ? t('generateEmployeeNonePicked')
          : step === 'employees' || canGenerate ? null
            : pasteUnread ? tGenerate('who.pasteUnread')
              : tSelected(mode === 'tables' ? 'nobodyTables' : 'nobodyFilters');

  /** The step whose list reaches down to the bar. People picked one by one make a list as long as they are. */
  const fills = step === 'employees' && mode !== 'individual';

  return (
    <form aria-busy={selection.busy} data-generate-form action={action} className="contents" onKeyDown={keepEnter} data-testid="generate-form">
      {/* Classic stands its page 16 px above the window's edge: here, and under the title, it takes them from the empty room between parts. */}
      <div aria-busy={selection.busy} data-action-region className="lg:-mb-1.5 lg:monolith:mb-0 lg:atelier:mb-0">
        <StepProgress
          ariaLabel={t('generateFlowAria')}
          current={step}
          finished={STEP_KEYS.filter(isFinished)}
          allowUpcoming
          onSelect={(key) => show(key as StepKey)}
          // No summary of what was chosen: the choices are named once, in step 3 (fed8129b).
          steps={[
            { key: 'types', label: t('generateStepTypes') },
            { key: 'employees', label: t('generateStepWho') },
            { key: 'process', label: t('generateStepProcess') },
          ]}
        />
      </div>

      {/* With the employee list in it, the card goes down to the bar, whose line is then the card's last. */}
      <Card className={cn('flex shrink-0 flex-col gap-5 p-4 sm:px-5 monolith:px-0', fills && '-mb-3 grow rounded-b-none! border-b-0 pb-3')}>
        <div className="min-w-0">
          <h2 ref={introRef} tabIndex={-1} className="scroll-mt-52 text-base font-semibold outline-none [@media(max-height:599px)]:scroll-mt-24">
            {tSteps('position', { step: at + 1, total: STEP_KEYS.length, label: heads[step].title })}
          </h2>
          <div className="mt-1 grid text-sm text-muted-foreground">
            <p className="col-start-1 row-start-1">{heads[step].intro}</p>
            {heads[step].spare?.map((text) => <p key={text} aria-hidden className="invisible col-start-1 row-start-1">{text}</p>)}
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

        {/* 2 Employee Selection: how, then who, one under the other at the full width whichever way they are chosen. */}
        <section hidden={step !== 'employees'} data-generate-step="employees" className={cn('-mt-3 flex min-w-0 flex-col', mode === 'tables' ? 'gap-2' : 'gap-5', fills && 'grow')}>
          <input type="hidden" name="targetMode" value={mode} />
          <div className="flex min-w-0 flex-col gap-4">
            <CriteriaFilter
              // No room under the three ways for filters that are not shown.
              className={mode === 'criteria' ? undefined : 'space-y-0'}
              sections={criteriaSections}
              values={criteria}
              onChange={setCriteria}
              active={mode === 'criteria'}
              everyoneWarning={t('generateEveryoneWarning')}
              clearLabel={t('generateClearAllFilters')}
              leading={
                <div role="radiogroup" aria-label={t('adjustmentsSelectionMethod')} className="flex min-h-9 flex-wrap items-center gap-x-6 gap-y-2">
                  {method('tables', tGenerate('who.byTables'))}
                  {method('criteria', tGenerate('who.byFilters'))}
                  {method('individual', tGenerate('who.byPicks'))}
                </div>
              }
            />
            <EmployeePicker pick={pick} search={ask.search} active={mode === 'individual'} />
          </div>
          <GenerateSelection selection={selection} mode={mode} chosen={usedIds.length} filtered={hasCriteria(criteriaSections, criteria)} />
        </section>

        {/* 3 Process: what will be posted, in words. */}
        <section hidden={step !== 'process'} data-generate-step="process" className="space-y-4">
          <GenerateChoices
            question={question}
            untilMonth={untilMonth}
            leaveTypes={leaveTypes}
            sections={criteriaSections}
            selection={selection}
            picked={[...pick.picked.values(), ...pick.pastedEmployees.filter((e) => !pick.picked.has(e.id))].map((e) => e.name)}
            notRecognised={notRecognised}
            onChange={() => show('employees')}
          />
          <Info>{tGenerate('confirm.note')}</Info>
        </section>
      </Card>

      {/* Back on the left and Next on the right of every step, in one place: the bottom of the window. Why the button is off stands
          beside it, and below 1024 px on lines of its own above both, so no word is cut. The bar grows upwards, and the buttons stay
          where they are: a long name takes a second line inside its button and never sends it to another row. An open list ends above
          the bar. */}
      <div
        {...{ [FLOATING_BAR_ATTR]: '' }}
        className="sticky bottom-0 z-20 mt-auto flex shrink-0 flex-col gap-2 border-t border-border bg-card px-4 pt-[var(--edge)] pb-[max(var(--edge),env(safe-area-inset-bottom))] text-card-foreground shadow-[0_-4px_12px_rgb(0_0_0/0.06)] [--edge:0.625rem] lg:flex-row lg:items-end lg:justify-between lg:gap-4 lg:[--edge:0.875rem] lg:monolith:[--edge:0.625rem] monolith:border-ink monolith:px-0 monolith:shadow-none"
        data-testid="generate-footer"
      >
        {said ? (
          <span data-testid="generate-beside" className="text-xs text-muted-foreground sm:text-sm lg:order-1 lg:ml-auto lg:min-w-0 lg:self-center lg:text-right">{said}</span>
        ) : null}
        <div className="flex items-end justify-between gap-4 lg:contents">
          {at > 0 ? (
            <Button type="button" variant="outline" className="shrink-0" onClick={() => show(STEP_KEYS[at - 1])}>
              {t('adjustmentsBack')}
            </Button>
          ) : (
            <span />
          )}
          {step === 'process' ? (
            // It takes the place of Next, so the second click of a double click on Next must not start the run.
            <Button
              key="generate"
              type="submit"
              className="max-lg:h-auto! max-lg:min-h-9 max-lg:whitespace-normal max-lg:[overflow-wrap:anywhere] lg:order-2 lg:shrink-0 monolith:min-h-11"
              disabled={!canGenerate}
              onClick={(e) => e.detail > 1 && e.preventDefault()}
            >
              {t('generateButton')}
            </Button>
          ) : (
            <Button key="next" type="button" className="shrink-0 lg:order-2" onClick={() => show(STEP_KEYS[at + 1])} disabled={step === 'employees' && nobodyPicked}>
              {t('adjustmentsNext')}
            </Button>
          )}
        </div>
      </div>
    </form>
  );
}

/** Good to know. */
function Info({ children }: { children: ReactNode }) {
  return <p className="border-l-4 border-blue-500 bg-blue-50 px-3 py-2 text-sm text-blue-900 dark:bg-blue-500/10 dark:text-blue-200">{children}</p>;
}
