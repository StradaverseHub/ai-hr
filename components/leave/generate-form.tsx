'use client';

import { useEffect, useMemo, useRef, useState, useTransition, type KeyboardEvent } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';

import { ChipMultiSelect } from '@/components/ui/chip-multi-select';
import { SubStepBar } from '@/components/leave-sub-step-bar';
import { Button, Field, inputCls } from '@/components/ui';
import {
  EmployeeChecklist,
  LiveCountPanel,
  SelectedEmployeesPane,
  type SelectedEmployeeRow,
} from '@/components/leave/generate-employee-panes';
import { GenerateResultsList } from '@/components/leave/generate-results-list';
import { cn } from '@/lib/utils';
import { formatDmy } from '@/lib/date-display';
import { mergeEmploymentSelection, resolveEmploymentSelection } from '@/lib/employment-selection';
import { previewResultRows } from '@/lib/leave-generation-results';
import type { EmployeePickOption } from '@/lib/employment-selection';
import type { CriteriaSection } from '@/core/org-criteria-form';
import type { LeaveGenerationResult } from '@/core/leave-generation';

type Opt = { value: string; label: string };

/**
 * r287 — ONE EMPLOYMENT, AS THE PICKER NEEDS IT. Three plain fields, nothing formatted: the server page
 * hands over data, this client component composes every string it shows.
 *
 * r288 (8521e160) MOVED THE DECLARATION to `lib/employment-selection.ts`, beside the merge rule, because
 * Leave Adjustments and Notice Board now mount the same picker over the same population and a copy per
 * screen is a copy per screen to keep in step with `listEmployees`. Re-exported here under the name r287
 * gave it so this file's importers are undisturbed; the shape is unchanged.
 */
export type { EmployeePickOption };
type Action = (fd: FormData) => void | Promise<void>;
type PreviewAction = (p: {
  year: number;
  leaveTypeIds: string[];
  targetMode: 'criteria' | 'individual';
  criteria: Record<string, string[] | string>;
  employmentIds: string[];
}) => Promise<LeaveGenerationResult>;

/**
 * 93249794 — GENERATE ENTITLEMENT as the reporter's internal flow. FOUR steps since 9e2b2778:
 *
 * ① Leave Selection · ② Employee Selection · ③ Validation & Preview · ④ Process.
 *
 * 9e2b2778 REMOVED THE GENERATION SETTINGS STEP. It never held a control — only three notes saying what this
 * run does NOT decide — so it was a stop in the walk with nothing to choose. Its content is now a short
 * read-only panel beside the year and leave types on step ①, and step ③'s summary repeats it, so every choice
 * the run actually makes is on the first screen. The two options that were asked for and do not exist
 * (generate until a chosen month, recalculate previous year) are still NOT controls, for the reason the
 * panel's own comment gives. Nothing posted changed: test/9e2b2778-generate-payload.dom.test.tsx pins the
 * submitted fields against a hand-written list that was run green on the five-step wizard first.
 *
 * This REPLACES the plain year-and-a-button page 4b0e76ae shipped, in place, exactly as that page's own
 * header said it would ("the wizard replaces it in place"). The Process button still posts to
 * `openLeaveYearAction` — the ONE route from a browser to the grant sweep, guarded as such by
 * test/leave-generate-page.test.ts — so a leave year remains openable at every point in this change.
 *
 * ── WHAT MAKES STEP ③ TRUSTWORTHY ─────────────────────────────────────────────────────────────────────
 * It is not a checklist. `previewAction` runs the REAL engine with `dryRun: true`, so the verdict shown
 * for each employee is produced by the same pass that will produce the grant. The plan's build notes are
 * explicit that anything else drifts, and this component is deliberately incapable of drifting: it renders
 * `result.lines` and knows nothing about how a day is composed.
 *
 * ── EVERY STEP STAYS MOUNTED. LOAD-BEARING, NOT LAZINESS ──────────────────────────────────────────────
 * The whole flow is ONE <form> with ONE submit, so an unmounted step is a step whose values do not post.
 * Steps are hidden with a class, never unmounted — the AdjustmentForm contract, and the same consequence
 * follows: no input carries `required`, because a hidden `required` control makes the browser refuse to
 * submit with an unfocusable-control error nobody can act on. The server action and `runLeaveGeneration`
 * remain the authority.
 *
 * ── THE STEP BAR AND THE CRITERIA PICKER ARE REUSED, NOT REINVENTED ───────────────────────────────────
 * `components/leave-sub-step-bar.tsx` carries an explicit reuse contract in its header. The criteria
 * sections arrive as plain data from `buildOrgCriteriaSections` (core/org-criteria-form.ts) — the SAME
 * builder the Leave Adjustments screen uses — so the two screens cannot come to offer different axes.
 *
 * ── WHY THE COPY IS READ HERE AND THE CRITERIA ARRIVE AS PROPS ────────────────────────────────────────
 * r124 took a tab down in production by passing a server translator CLOSURE into a client component;
 * test/server-client-boundary.test.ts pins that class. So this component calls `useTranslations` itself
 * (one namespace, which also puts every key in front of the i18n guard's check C), while the criteria
 * sections arrive as serialisable data because their labels are paired with catalogue rows only the server
 * can read. `action` / `previewAction` are the exception the framework allows.
 */

/** The four steps, in walk order. These strings are STORAGE KEYS — renaming one strands every browser. */
const STEP_KEYS = ['types', 'employees', 'validate', 'process'] as const;
type StepKey = (typeof STEP_KEYS)[number];

/**
 * Where a persisted step key that must NOT be restored verbatim lands instead.
 *
 * 'validate' and 'process' are both here for a real reason. Neither renders anything of its own — both are
 * DERIVED from the three steps in front of them plus a server preview, and a fresh page load has already
 * discarded that form state. Restoring a browser straight onto either would show a summary of nothing,
 * which is the blank-screen failure the `RETIRED_*_SUB_STEP` remaps exist to prevent.
 *
 * THE SAME TABLE IS THE RETIREMENT MECHANISM. When a step is later removed or renamed its old key goes
 * here pointing at wherever its content went — never just deleted, because an unmapped stored key is
 * invisible: this is PER-BROWSER state no test and no render can see, and the only person who finds out is
 * the user who lands somewhere blank.
 *
 * 'settings' is the first retirement (9e2b2778). The Generation Settings step is gone and its notes live on
 * step ①, so a browser that had it open lands on step ① — where that content went.
 */
const STEP_REMAP: Record<string, StepKey> = { settings: 'types', validate: 'types', process: 'types' };

const STORAGE_KEY = 'leaveGenerateFlow';

/**
 * What the form held at the moment the preview was asked for, so step ③'s summary and step ④'s confirmation
 * describe the SAME form the rehearsal ran over. `criteria` and `employmentIds` are the very values handed to
 * `previewAction` (9e2b2778), not a second reading of the controls.
 */
type ReviewSummary = {
  year: string;
  leaveTypeIds: string[];
  targetMode: 'criteria' | 'individual';
  criteria: Record<string, string[] | string>;
  employmentIds: string[];
};

/** Step ③ names up to this many chosen employees, then says how many more; the count above covers the rest. */
const REVIEW_NAME_LIMIT = 10;

/**
 * ae9af453: ENTER IN A FIELD NEVER STARTS A RUN. The browser submits a form when Enter is pressed in one of its boxes, and
 * this form's submit is a real entitlement run. Only the button on the last step submits; Enter on a button still presses it,
 * and in the paste box it still starts a new line.
 */
const keepEnter = (e: KeyboardEvent<HTMLFormElement>) => {
  if (e.key === 'Enter' && (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement)) e.preventDefault();
};

export function GenerateForm({
  action,
  previewAction,
  years,
  defaultYear,
  leaveTypes,
  criteriaSections,
  employees,
}: {
  action: Action;
  previewAction: PreviewAction;
  years: number[];
  defaultYear: number;
  leaveTypes: Opt[];
  criteriaSections: CriteriaSection[];
  /**
   * r287 — every employment the signed-in administrator's companies hold, read once by the server page.
   * REQUIRED, not optional: an optional list defaulting to `[]` would render a picker that silently
   * offers nobody on any page that forgot to pass it, which is the failure this round exists to remove.
   */
  employees: EmployeePickOption[];
}) {
  const t = useTranslations('admin.leave');
  const [step, setStep] = useState<StepKey>('types');
  const [mode, setMode] = useState<'criteria' | 'individual'>('criteria');
  const [anyCriteria, setAnyCriteria] = useState(false);
  const [preview, setPreview] = useState<LeaveGenerationResult | null>(null);
  const [summary, setSummary] = useState<ReviewSummary | null>(null);
  const [previewPending, startPreview] = useTransition();
  /**
   * r287 — DID THE LAST PREVIEW FAIL? This flag is the reporter's screenshot.
   *
   * `refreshPreview` swallows a rejected preview and sets `preview` back to null, and null was rendered as
   * "Working it out…" — the PENDING sentence. So a preview that threw was indistinguishable from one still
   * in flight, and the screen sat on "Working it out…" forever with no result and no reason.
   *
   * It threw for a reason worth writing down: `employmentIdsRaw` is fed to `resolveOrgCriteriaTargets` as
   * `IN (…)` against `employment.id`, a **uuid** column. Typing a NAME there does not "match nothing" —
   * Postgres rejects the statement outright (`invalid input syntax for type uuid: "Irwin"`), the action
   * rejects, and this catch runs. The picker below is why an operator no longer has to type into it, and
   * this flag is why the screen says so when something still does.
   */
  const [previewFailed, setPreviewFailed] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /**
   * 30c294cc — WHICH PREVIEW REQUEST IS THE NEWEST. Each `refreshPreview` takes the next number; an answer is
   * applied only if its number is still the latest. Without it a slow answer that arrives after a newer one
   * put the OLDER numbers beside the newer filters. The guard only drops stale answers — it never cancels or
   * adds a request.
   */
  const previewSeqRef = useRef(0);
  /**
   * 30c294cc — the criteria the form holds NOW (read in the same FormData pass `refreshPreview` makes), for the
   * "N in use" on each section heading. Separate from `summary` on purpose: a heading describes the controls
   * under it, the summary describes the answered request.
   */
  const [liveCriteria, setLiveCriteria] = useState<Record<string, string[] | string>>({});
  /** 30c294cc — bumped by Clear all filters so every criteria control remounts empty (never `form.reset()`). */
  const [criteriaKey, setCriteriaKey] = useState(0);

  // ── ② PICK INDIVIDUALLY: two ways in, one list out ──────────────────────────────────────────────────
  // The popover's chosen ids, and the paste box's text. Both are held HERE rather than read off the form
  // for display, because the Next button and the chip strip must update on the keystroke, not 250ms later
  // when the debounced preview happens to run. What is POSTED is still the form's own fields, and
  // `refreshPreview` still reads those — see its header.
  const [picked, setPicked] = useState<Set<string>>(() => new Set());
  const [pastedRaw, setPastedRaw] = useState('');

  // Hydrate the persisted step in an effect (client-only ⇒ no SSR hydration mismatch), the same trade-off
  // LeaveTypePanel and AdjustmentForm both make. eslint's react-hooks/set-state-in-effect flags the setStep
  // and this is the one shape where that is unavoidable and correct: localStorage does not exist on the
  // server, so a lazy useState initialiser would return a different value on each side. Do not "fix" this
  // into an initialiser.
  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as { step?: unknown } | null;
      const stored = parsed && typeof parsed.step === 'string' ? parsed.step : null;
      if (!stored) return;
      if (stored in STEP_REMAP) setStep(STEP_REMAP[stored]);
      else if ((STEP_KEYS as readonly string[]).includes(stored)) setStep(stored as StepKey);
    } catch {
      /* storage unavailable / malformed ⇒ default step 1 */
    }
  }, []);

  const selectStep = (key: StepKey) => {
    setStep(key);
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ step: key }));
    } catch {
      /* storage write blocked ⇒ the flow still works, it just does not survive a reload */
    }
  };

  /**
   * Ask the server what this form currently resolves to — a DRY RUN of the real generation.
   *
   * Reads the LIVE form rather than mirrored state, so the answer is computed from exactly the values that
   * would post, including the year sitting on a step that is not on screen. Every criterion is resolved as
   * at 1 January of that year, so the year is not optional context — it changes who matches.
   */
  const refreshPreview = () => {
    const form = formRef.current;
    if (!form) return;
    const fd = new FormData(form);
    const criteria: Record<string, string[] | string> = {};
    for (const section of criteriaSections) {
      for (const f of section.fields) {
        if (f.kind === 'multi') {
          const vals = fd.getAll(f.name).map(String).filter(Boolean);
          if (vals.length) criteria[f.name] = vals;
        } else {
          const v = String(fd.get(f.name) ?? '').trim();
          if (v) criteria[f.name] = v;
        }
      }
    }
    const leaveTypeIds = fd.getAll('leaveTypeIds').map(String).filter(Boolean);
    const year = String(fd.get('year') ?? '');
    const payload = {
      year: Number(year),
      leaveTypeIds,
      targetMode: mode,
      criteria: mode === 'criteria' ? criteria : {},
      // r287 — THE SAME MERGE THE WRITE PATH USES (lib/employment-selection.ts), over the SAME two fields,
      // read off the LIVE form so the preview describes exactly what a submit would post. If these two
      // ever parse differently the screen confirms one population and the sweep grants to another, and
      // both halves' tests still pass — which is why the rule is one shared function, not two.
      //
      // r289 — …and over the SAME population. `employees` is the third argument because an Employee ID
      // only becomes an employment id against a list of employments; `openLeaveYearAction` reads the
      // identical list server-side before merging, so a pasted `EMP-0008` means the same person here as
      // it does on submit.
      employmentIds:
        mode === 'individual'
          ? mergeEmploymentSelection(
              fd.getAll('employmentIds').map(String),
              String(fd.get('employmentIdsRaw') ?? ''),
              employees,
            )
          : [],
    };
    // Snapshotted HERE, in the same pass that asks for the preview, rather than read off the form again
    // while steps ③ and ④ render: reading a ref during render is a React rule violation that can silently
    // miss an update, and the summary, the confirmation and the counts must all describe the SAME form.
    // 9e2b2778: the selection itself is taken from `payload`, so the summary names exactly who was asked about.
    const nextSummary: ReviewSummary = {
      year,
      leaveTypeIds,
      targetMode: payload.targetMode,
      criteria: payload.criteria,
      employmentIds: payload.employmentIds,
    };
    setLiveCriteria(criteria);
    // 30c294cc — THE SEQUENCE GUARD. The summary is no longer set before the call: it is applied together with
    // the answer, and only if this is still the newest request, so the summary and the numbers on screen
    // always come from the SAME request (a late older answer is dropped whole).
    const seq = ++previewSeqRef.current;
    startPreview(async () => {
      try {
        const answer = await previewAction(payload);
        if (seq !== previewSeqRef.current) return;
        setSummary(nextSummary);
        setPreview(answer);
        setPreviewFailed(false);
      } catch {
        if (seq !== previewSeqRef.current) return;
        // A failed preview must not block the flow or invent a number. It must also not go on claiming to
        // be working: `previewFailed` is what lets the screen print a terminal sentence instead of the
        // pending one. The write path validates independently.
        setSummary(nextSummary);
        setPreview(null);
        setPreviewFailed(true);
      }
    });
  };

  /** Debounced, because this fires on every chip toggle and every keystroke in the employee box. */
  const schedulePreview = () => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(refreshPreview, 250);
  };
  useEffect(
    () => () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    },
    [],
  );
  // Re-ask on mount and whenever the targeting mode flips: the two modes resolve different sets.
  useEffect(refreshPreview, [mode]); // eslint-disable-line react-hooks/exhaustive-deps

  const stepIndex = STEP_KEYS.indexOf(step);
  const goto = (i: number) => selectStep(STEP_KEYS[Math.min(Math.max(i, 0), STEP_KEYS.length - 1)]);
  const shown = (key: StepKey) => (step === key ? undefined : 'hidden');
  const chipRemove = (label: string) => t('chipRemoveAria', { name: label });

  // ── r287 · THE EMPLOYEE PICKER'S DERIVED DATA ───────────────────────────────────────────────────────
  // The row behind an id, so the panes can show name and Employee ID as two things rather than one
  // pre-joined string. The search rule itself lives with the checklist (components/leave/generate-employee-panes.tsx).
  const employeeById = useMemo(() => new Map(employees.map((e) => [e.id, e])), [employees]);
  // THE ONE LIST OUT. Identical rule to the one the posted form goes through — see lib/employment-selection.ts.
  //
  // r289 — AND WHAT IT COULD NOT READ. `unmatched` is what lets the box stop failing silently: paste twelve
  // references, get two wrong, and the screen names the two. It is a MESSAGE, not a gate — both tokens are
  // still inside `ids`, still posted, and still answer to `resolveOrgCriteriaTargets`. Dropping them here
  // would turn a twelve-person run into a ten-person run that looked like it worked.
  const selection = useMemo(
    () => resolveEmploymentSelection([...picked], pastedRaw, employees),
    [picked, pastedRaw, employees],
  );
  const individualIds = selection.ids;
  /**
   * THE ONE WRITER for the picked set (the ChipMultiSelect `apply` idiom). The left checklist, the right
   * pane's remove buttons and Clear all are views of ONE selection, so removing a row on the right and
   * unticking it on the left are the same operation and can never disagree about who the run will cover.
   *
   * ⚠️ `schedulePreview` is not optional here. The checklist's tick boxes keep their change from the enclosing
   * `<form onChange>` (they are not fields), so without this the matched count would go on describing the
   * previous selection.
   */
  const applyPicked = (next: Set<string>) => {
    setPicked(next);
    schedulePreview();
  };
  const unpick = (id: string) => {
    const next = new Set(picked);
    next.delete(id);
    applyPicked(next);
  };
  /** Clear all, on the right: nobody picked and the paste box emptied — the two ways in, both cleared. */
  const clearAllChosen = () => {
    setPastedRaw('');
    applyPicked(new Set());
  };
  /**
   * 9e2b2778 (revision 2) — THE RIGHT PANE'S ROWS. Pick individually: everyone the merged selection names that
   * this page can name, picked first then pasted (the merge's own order); a pasted row is removed from the
   * paste box, so it has no × of its own. By criteria: the employees the server's dry run says the criteria
   * match, never a client-side guess at them.
   */
  const selectedRows = useMemo<SelectedEmployeeRow[]>(() => {
    if (mode === 'criteria') {
      return (preview?.employees ?? []).map((e) => ({ id: e.employmentId, name: e.name, employeeCode: e.employeeCode, removable: false }));
    }
    const out: SelectedEmployeeRow[] = [];
    for (const id of individualIds) {
      const e = employeeById.get(id);
      if (e) out.push({ id, name: e.name, employeeCode: e.employeeCode, removable: picked.has(id) });
    }
    return out;
  }, [mode, preview, individualIds, employeeById, picked]);
  const selectedPaneState: 'ready' | 'pending' | 'failed' =
    mode === 'individual' ? 'ready' : previewPending || (!preview && !previewFailed) ? 'pending' : previewFailed ? 'failed' : 'ready';

  /**
   * Is there anything to process? `employeesReached` is what the ENGINE actually visited — selected AND
   * active across the year boundary — not what the criteria matched. Those differ whenever somebody
   * selects a group that was all hired during the year, and offering Process for a run that will do
   * nothing is how an operator concludes the feature is broken.
   */
  const reviewEmployees = (preview?.employees ?? []).filter((e) => e.notIncluded?.reason === 'information_correction_review');
  /**
   * An employee with an information-only correction dated after 1 January makes the run refuse the WHOLE
   * selection (the engine's review guard, `assertInformationLeavePeriodTx`). The preview names them instead of
   * failing; Process stays off until they are left out, because pressing it would only be refused.
   */
  const reviewNotice =
    preview && reviewEmployees.length > 0
      ? t('generateNeedsReviewNotice', {
          count: reviewEmployees.length,
          year: preview.year,
          names: reviewEmployees
            .slice(0, 5)
            .map((e) => (e.employeeCode ? `${e.name} (${e.employeeCode})` : e.name))
            .join(', '),
          more: Math.max(reviewEmployees.length - 5, 0),
        })
      : null;
  const canProcess = (preview?.employeesReached ?? 0) > 0 && reviewEmployees.length === 0;
  /**
   * r287 — Next is OFF while Pick individually has nobody in it. The plan's words: "keep Next switched off
   * until at least one is chosen."
   *
   * ONLY on step ②, and ONLY in individual mode. In CRITERIA mode an empty set is a legitimate choice
   * meaning "everyone" (`generateEveryoneWarning` says so on screen), so blocking it there would break the
   * behaviour the bare Generate button this screen replaces has always had.
   */
  const nextBlocked = step === 'employees' && mode === 'individual' && individualIds.length === 0;
  // 9e2b2778 (revision 2) — RESULTS BY EMPLOYEE, from the service's own per-employee result and its lines.
  // Which lines are explained is `generationLinePasses`, the predicate the service counted Passed with — so
  // an earned Annual Leave line the accrual REACHED (r301) is not an issue here either.
  const resultRows = useMemo(() => (preview ? previewResultRows(preview) : []), [preview]);
  /**
   * r301 — "Entitlement to grant", one row per leave type: the `granted` lines the engine returned, counted
   * and summed. A tally of the server's own lines for display, not a composition — each line's `days` is
   * the figure the run will post, and a pair is an employee within one type.
   */
  const grantRows = useMemo(() => {
    const byType = new Map<string, { leaveTypeId: string; leaveTypeName: string; employees: number; days: number }>();
    for (const l of preview?.lines ?? []) {
      if (l.outcome !== 'granted') continue;
      const row = byType.get(l.leaveTypeId) ?? { leaveTypeId: l.leaveTypeId, leaveTypeName: l.leaveTypeName, employees: 0, days: 0 };
      row.employees += 1;
      row.days = Math.round((row.days + l.days) * 100) / 100;
      byType.set(l.leaveTypeId, row);
    }
    return [...byType.values()].sort((a, b) => a.leaveTypeName.localeCompare(b.leaveTypeName));
  }, [preview]);
  const accrual = preview?.accrual ?? null;

  // ── 9e2b2778 · STEP ③'s SUMMARY, composed from the snapshot the rehearsal ran over ─────────────────────
  // Names, never ids: the summary is for reading. Every lookup falls back to the raw value rather than
  // dropping it, so a value this screen cannot name is still visibly part of the run.
  const leaveTypeLabel = useMemo(() => new Map(leaveTypes.map((o) => [o.value, o.label])), [leaveTypes]);
  const reviewTypes = summary?.leaveTypeIds.map((id) => leaveTypeLabel.get(id) ?? id) ?? [];
  /** One line per criterion the form actually sent, in the order the picker lists them. */
  const reviewCriteria = useMemo(() => {
    const out: { name: string; label: string; values: string }[] = [];
    if (!summary) return out;
    for (const section of criteriaSections) {
      for (const f of section.fields) {
        const value = summary.criteria[f.name];
        if (value == null) continue;
        const shown = Array.isArray(value)
          ? value.map((v) => f.options?.find((o) => o.value === v)?.label ?? v)
          : [f.kind === 'date' ? formatDmy(value) : value];
        if (shown.length > 0) out.push({ name: f.name, label: f.label, values: shown.join(', ') });
      }
    }
    return out;
  }, [summary, criteriaSections]);

  // ── 30c294cc · THE LIVE COUNT'S FIGURES, from the one answered dry run ──────────────────────────────────
  // Only an answer to a request made in THIS mode is shown: right after the mode flips, the last answer
  // describes the other mode's selection, and the panel says it is working instead.
  const answered = preview && summary && summary.targetMode === mode ? preview : null;
  const liveFigures = useMemo(
    () =>
      answered
        ? {
            // Step ③'s Selected tile, the same list.
            matched: answered.employees.length,
            // The service's own per-employee verdict: at least one line granted. Not a recount of lines.
            newEntitlement: answered.employees.filter((e) => e.status === 'granted').length,
          }
        : null,
    [answered],
  );
  /** "N in use" on a section heading: fields of that section the form holds a value for now. */
  const sectionInUse = (section: CriteriaSection) => section.fields.filter((f) => liveCriteria[f.name] != null).length;
  /**
   * 30c294cc — CLEAR ALL FILTERS: the criteria only. Remounting the criteria block empties every chip list,
   * date and number in one go; the year and leave types on step ① are outside it and keep their values.
   * NOT `form.reset()`, which would reset step ① too. One preview follows, as for any other change.
   */
  const clearAllFilters = () => {
    setCriteriaKey((k) => k + 1);
    setAnyCriteria(false);
    schedulePreview();
  };
  /**
   * Who Pick individually sent: the people this screen can name, and the pasted references it could not
   * read (they are still sent and still resolve to nobody — the same rule step ② states under the paste box).
   */
  const reviewPeople = useMemo(() => {
    const named: string[] = [];
    const unread: string[] = [];
    for (const id of summary?.employmentIds ?? []) {
      const row = employeeById.get(id);
      if (row) named.push(row.employeeCode ? `${row.name} · ${row.employeeCode}` : row.name);
      else unread.push(id);
    }
    return { named, unread };
  }, [summary, employeeById]);

  /**
   * 9e2b2778 — HOW THIS RUN TREATS JOINERS AND LEAVERS, said once and read-only. These replace the Generation
   * Settings step, which held the same three statements and no control.
   *
   * THE LEAVER LINE IS DELIBERATELY CONDITIONAL. The only leaver cap in the engine is the Anniversary to
   * Calendar first year of Annual Leave (`a2cFirstYearEntitledToDate`'s `serviceEnd`, core/leave.ts): a
   * months-remaining Annual Leave grant, a full-year type and an earned method are not cut at the last day of
   * service. "Limited to the time served in their first year" would therefore be untrue for most leave types,
   * so the copy says "where the leave type's rules prorate on leaving" instead.
   *
   * NO SWITCH, NO DISABLED CHECKBOX. A disabled control implies "switch this on later and it works"; the two
   * options that do not exist would change how entitlement is calculated (generate until a month) or rewrite a
   * closed year (recalculate previous year), and both proration rules are automatic, not a choice this run
   * makes. Literal keys, so the i18n guard's static check sees every one.
   */
  const treatment = [
    { key: 'joiners', label: t('generateTreatmentJoiners'), note: t('generateTreatmentJoinersNote') },
    { key: 'leavers', label: t('generateTreatmentLeavers'), note: t('generateTreatmentLeaversNote') },
    { key: 'notYet', label: t('generateTreatmentNotYet'), note: t('generateTreatmentNotYetNote') },
  ];

  return (
    <form ref={formRef} aria-busy={previewPending} data-action-region action={action} className="space-y-5" onChange={schedulePreview} onKeyDown={keepEnter}>
      <SubStepBar
        ariaLabel={t('generateFlowAria')}
        active={step}
        onSelect={(k) => selectStep(k as StepKey)}
        steps={[
          { key: 'types', label: t('generateStepTypes') },
          { key: 'employees', label: t('generateStepWho') },
          { key: 'validate', label: t('generateStepValidate') },
          { key: 'process', label: t('generateStepProcess') },
        ]}
      />

      {/* ── ① Leave Selection ─────────────────────────────────────────────────────────────────────── */}
      {/* 9e2b2778 — two groups: what this run generates (the only choices step ① makes), and beside it how the
          run treats joiners and leavers, read-only. The year and the leave types keep their exact controls
          and field names; only the frame around them is new. */}
      <section className={cn('space-y-3', shown('types'))}>
        <div className="grid gap-4 lg:grid-cols-2">
          <div
            role="group"
            aria-labelledby="generate-what-title"
            className="min-w-0 space-y-3 rounded-lg border border-border px-3 py-3"
          >
            <span id="generate-what-title" className="block text-xs font-semibold text-foreground">
              {t('generateWhatTitle')}
            </span>
            <Field label={t('yearLabel')}>
              <select name="year" defaultValue={String(defaultYear)} className={`${inputCls} w-28`}>
                {years.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
            </Field>
            <ChipMultiSelect
              name="leaveTypeIds"
              // NOT `generateStepTypes` — that is the STEP's name ("Leave Selection"), and using it here put
              // two controls with the same accessible name on one screen. Found by rendering it. This is the
              // FIELD's name, reused from the Adjustments flow where it already ships in all six locales.
              label={t('adjustmentsStepTypes')}
              options={leaveTypes}
              addPlaceholder={t('eligibilityChipAddPlaceholder')}
              removeLabelFor={chipRemove}
              searchPlaceholder={t('adjustmentsSearchPlaceholder')}
              selectAllLabel={t('adjustmentsSelectAll')}
              clearAllLabel={t('adjustmentsDeselectAll')}
              // A chip is a <button>, so toggling one fires NO form change event — without this the preview
              // would keep describing the previous set of leave types.
              onSelectionChange={schedulePreview}
            />
            {/* Picking none is a real and useful choice, not an unfinished form — it is what the button this
                page replaces always did. Said out loud so nobody reads an empty picker as an error. */}
            <p className="rounded-lg bg-muted px-3 py-2 text-[11px] text-muted-foreground">{t('generateAllTypesNote')}</p>
          </div>
          <div
            role="group"
            aria-labelledby="generate-treatment-title"
            className="min-w-0 space-y-2 rounded-lg border border-border bg-card/40 px-3 py-3"
          >
            <span id="generate-treatment-title" className="block text-xs font-semibold text-foreground">
              {t('generateTreatmentTitle')}
            </span>
            <dl className="space-y-2.5">
              {treatment.map((row) => (
                <div key={row.key}>
                  <dt className="text-xs font-medium text-foreground">{row.label}</dt>
                  <dd className="pt-0.5 text-[11px] text-muted-foreground">{row.note}</dd>
                </div>
              ))}
            </dl>
          </div>
        </div>
      </section>

      {/* ── ② Employee Selection ──────────────────────────────────────────────────────────────────── */}
      <section className={cn('space-y-3', shown('employees'))}>
        <span className="block text-xs font-medium text-muted-foreground">{t('adjustmentsSelectionMethod')}</span>
        <input type="hidden" name="targetMode" value={mode} />
        <div className="flex flex-wrap gap-4">
          <label className="flex items-center gap-2 text-xs text-foreground">
            <input
              type="radio"
              name="targetModeRadio"
              checked={mode === 'criteria'}
              onChange={() => setMode('criteria')}
              className="size-3.5 border-border"
            />
            {t('adjustmentsByCriteria')}
          </label>
          <label className="flex items-center gap-2 text-xs text-foreground">
            <input
              type="radio"
              name="targetModeRadio"
              checked={mode === 'individual'}
              onChange={() => setMode('individual')}
              className="size-3.5 border-border"
            />
            {t('adjustmentsByIndividual')}
          </label>
        </div>

        {/* 9e2b2778 (revision 2) — TWO PANES. Left: how to choose (By criteria or Pick individually). Right: who
            is chosen, always on screen. On a narrow screen the right pane moves below the left. */}
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_380px]">
          <div role="group" aria-labelledby="generate-choose-title" className="min-w-0 space-y-2">
            <span id="generate-choose-title" className="block text-xs font-semibold text-foreground">
              {t('generateChooseTitle')}
            </span>
            {mode === 'criteria' ? (
              <div className="space-y-2" onChange={() => setAnyCriteria(true)}>
                {/* Said once, at the top, because it governs EVERY control below it: the criteria are resolved
                    as at 1 January of the chosen year, not as at today. An operator who does not know that
                    cannot reproduce their own matched count. */}
                <p className="rounded-lg bg-muted px-3 py-2 text-[11px] text-muted-foreground">
                  {t('generateAsAtNote')}
                </p>
                {/* 30c294cc — clears the filters below and nothing else (see `clearAllFilters`). */}
                <div className="flex justify-end">
                  <button type="button" onClick={clearAllFilters} className="text-[11px] font-medium text-primary hover:underline">
                    {t('generateClearAllFilters')}
                  </button>
                </div>
                {/* Keyed so Clear all filters remounts every control empty. */}
                <div key={criteriaKey} className="space-y-2">
                  {criteriaSections.map((section, i) => (
                    <details
                      key={section.key}
                      open={i === 0}
                      className="rounded-lg border border-border bg-card/40 px-3 py-2"
                    >
                      {/* 30c294cc — "N in use" on the heading, so a closed section cannot hide an active filter. */}
                      <summary className="cursor-pointer select-none text-xs font-semibold text-foreground">
                        <span>{section.title}</span>
                        <span data-testid={`generate-section-in-use-${section.key}`} className="ml-2 font-normal text-muted-foreground">
                          {t('generateSectionInUse', { count: sectionInUse(section) })}
                        </span>
                      </summary>
                      {/* 30c294cc — three columns at lg. DOM order is unchanged, so the posted field order is too. */}
                      <div className="grid gap-3 pt-3 sm:grid-cols-2 lg:grid-cols-3">
                        {section.fields.map((f) =>
                          f.kind === 'multi' ? (
                            <ChipMultiSelect
                              key={f.name}
                              name={f.name}
                              label={f.label}
                              options={f.options ?? []}
                              addPlaceholder={t('eligibilityChipAddPlaceholder')}
                              removeLabelFor={chipRemove}
                              searchPlaceholder={t('adjustmentsSearchPlaceholder')}
                              selectAllLabel={t('adjustmentsSelectAll')}
                              clearAllLabel={t('adjustmentsDeselectAll')}
                              // A ChipMultiSelect row is a <button>, so picking a department fires no `change` on
                              // the form and the form-level listener never hears it. Both hooks are needed.
                              onSelectionChange={() => {
                                setAnyCriteria(true);
                                schedulePreview();
                              }}
                            />
                          ) : (
                            <Field key={f.name} label={f.label}>
                              <input
                                name={f.name}
                                type={f.kind === 'date' ? 'date' : 'number'}
                                min={f.kind === 'number' ? 0 : undefined}
                                step={f.kind === 'number' ? 1 : undefined}
                                className={cn(inputCls, 'w-full')}
                              />
                            </Field>
                          ),
                        )}
                        {section.note && <p className="col-span-full text-[11px] text-muted-foreground">{section.note}</p>}
                      </div>
                    </details>
                  ))}
                </div>
                {/* THE ACCIDENT THIS EXISTS TO PREVENT: an empty criteria set legitimately means "everyone",
                    and the resolver deliberately does not second-guess an explicit request. */}
                {!anyCriteria && (
                  <p className="rounded-lg bg-muted px-3 py-2 text-xs text-muted-foreground">
                    {t('generateEveryoneWarning')}
                  </p>
                )}
              </div>
            ) : (
              /**
               * r287 (ff1c935f) → 9e2b2778 (revision 2) — PICK INDIVIDUALLY: TWO WAYS IN, ONE LIST OUT.
               *
               * The picker is a searchable tick-box list now (the popover and its chip row are gone: the chosen
               * people are listed on the right instead). Its form contract is the popover's — one hidden
               * `employmentIds` input per picked id — and the paste box beside it is unchanged. The two fields
               * are merged by ONE shared rule (`lib/employment-selection.ts`) that the live preview above and
               * `openLeaveYearAction` both call, so the population this screen confirms cannot differ from the
               * one the sweep grants to.
               *
               * NO SERVER-SIDE SEARCH, DELIBERATELY: the list is already read by the page, and filtering it in the
               * browser is faster than a round trip. If that ever stops being true, extend `core/org-criteria.ts`
               * rather than minting an employee-search endpoint.
               */
              <div className="space-y-3">
                <EmployeeChecklist employees={employees} picked={picked} onChange={applyPicked} />
                <Field label={t('generatePasteAlternative')}>
                  {/* Controlled, so the count and the Next button move on the keystroke rather than 250ms
                      later when the debounced preview happens to run. The field name and what the server does
                      with it are UNCHANGED — this round changed the control, not the contract. */}
                  <textarea
                    name="employmentIdsRaw"
                    rows={4}
                    value={pastedRaw}
                    onChange={(e) => setPastedRaw(e.target.value)}
                    className={cn(inputCls, 'w-full font-mono text-xs')}
                  />
                  <p className="pt-1 text-[11px] text-muted-foreground">{t('generatePasteAlternativeHelp')}</p>
                  {/* r289 — WHAT WE COULD NOT READ, NAMED. Rendered only when there is something to say, so a
                      clean paste stays quiet. It is a sentence, never a block: the run still covers everything
                      it can resolve, and these tokens go downstream as typed to resolve to nobody. */}
                  {selection.unmatched.length > 0 && (
                    <p className="pt-1 text-[11px] font-medium text-destructive">
                      {t('generatePasteUnmatched', { list: selection.unmatched.join(', ') })}
                    </p>
                  )}
                </Field>
              </div>
            )}
          </div>
          {/* 30c294cc — the right-hand column stays on screen while the filters scroll (lg and up). The Live
              count sits above the employee list it summarises. */}
          <div className="min-w-0 space-y-3 lg:sticky lg:top-4 lg:self-start">
            <LiveCountPanel
              mode={mode}
              figures={liveFigures}
              picked={individualIds.length}
              updating={previewPending}
              failed={previewFailed}
              allLeaveTypes={answered != null && summary != null && summary.leaveTypeIds.length === 0}
              criteria={mode === 'criteria' && answered ? reviewCriteria : null}
            />
            <SelectedEmployeesPane
              rows={selectedRows}
              state={selectedPaneState}
              unmatched={mode === 'individual' ? selection.unmatched : []}
              readOnlyNote={mode === 'criteria' ? t('generateSelectedByCriteria') : undefined}
              onRemove={mode === 'individual' ? unpick : undefined}
              onClearAll={mode === 'individual' ? clearAllChosen : undefined}
            />
          </div>
        </div>
        <p className="text-xs font-medium text-foreground">
          {/* 9e2b2778 (revision 2) — every chosen employee the run lists, which is also step ③'s Selected tile:
              a picked employee the year leaves out is still chosen, and is listed there as Not included. */}
          {preview
            ? t('generateMatched', { count: preview.employees.length })
            : previewFailed
              ? t('generateMatchedUnknown')
              : t('adjustmentsMatchedPending')}
        </p>
      </section>

      {/* ── ③ Validation & Preview ────────────────────────────────────────────────────────────────── */}
      <section className={cn('space-y-3', shown('validate'))}>
        <p className="text-[11px] text-muted-foreground">{t('generateValidationHelp')}</p>
        {/* 9e2b2778 — EVERY CHOICE THE RUN MAKES, ONE LIST, ABOVE THE REHEARSAL. Read from the snapshot the
            preview was asked with, so it can never describe a different form from the figures below it.
            30c294cc: the snapshot is applied together with its answer (the sequence guard), so it appears once
            the first answer — or failure — arrives, and always pairs with the figures shown. */}
        {summary && (
          <div role="group" aria-labelledby="generate-review-title" className="space-y-1.5">
            <span id="generate-review-title" className="block text-xs font-semibold text-foreground">
              {t('generateReviewTitle')}
            </span>
            <dl className="divide-y divide-border rounded-lg border border-border bg-card/40 px-3 text-xs">
              <div className="flex justify-between gap-4 py-1.5">
                <dt className="shrink-0 text-muted-foreground">{t('yearLabel')}</dt>
                <dd className="min-w-0 text-right font-medium text-foreground">{summary.year}</dd>
              </div>
              <div className="flex justify-between gap-4 py-1.5">
                <dt className="shrink-0 text-muted-foreground">{t('generateStepTypes')}</dt>
                <dd className="min-w-0 text-right font-medium text-foreground">
                  {reviewTypes.length === 0 ? t('generateReviewAllTypes') : reviewTypes.join(', ')}
                </dd>
              </div>
              <div className="flex justify-between gap-4 py-1.5">
                <dt className="shrink-0 text-muted-foreground">{t('generateTreatmentJoiners')}</dt>
                <dd className="min-w-0 text-right font-medium text-foreground">{t('generateReviewJoiners')}</dd>
              </div>
              <div className="flex justify-between gap-4 py-1.5">
                <dt className="shrink-0 text-muted-foreground">{t('generateTreatmentLeavers')}</dt>
                <dd className="min-w-0 text-right font-medium text-foreground">{t('generateReviewLeavers')}</dd>
              </div>
              <div className="flex justify-between gap-4 py-1.5">
                <dt className="shrink-0 text-muted-foreground">{t('adjustmentsSelectionMethod')}</dt>
                <dd className="min-w-0 text-right font-medium text-foreground">
                  {summary.targetMode === 'criteria' ? t('adjustmentsByCriteria') : t('adjustmentsByIndividual')}
                </dd>
              </div>
              {summary.targetMode === 'criteria' ? (
                <div className="flex justify-between gap-4 py-1.5">
                  <dt className="shrink-0 text-muted-foreground">{t('generateReviewCriteria')}</dt>
                  <dd className="min-w-0 text-right font-medium text-foreground">
                    {reviewCriteria.length === 0 ? (
                      t('generateReviewCriteriaNone')
                    ) : (
                      <ul className="space-y-0.5">
                        {reviewCriteria.map((c) => (
                          <li key={c.name}>{t('generateReviewCriterion', { label: c.label, values: c.values })}</li>
                        ))}
                      </ul>
                    )}
                  </dd>
                </div>
              ) : (
                <div className="flex justify-between gap-4 py-1.5">
                  <dt className="shrink-0 text-muted-foreground">{t('generateReviewEmployeesChosen')}</dt>
                  <dd className="min-w-0 text-right font-medium text-foreground">
                    {reviewPeople.named.length === 0 && reviewPeople.unread.length === 0 ? (
                      t('generateReviewEmployeesNone')
                    ) : (
                      <>
                        {reviewPeople.named.length > 0 && (
                          <span className="block">
                            {reviewPeople.named.slice(0, REVIEW_NAME_LIMIT).join(', ')}
                            {reviewPeople.named.length > REVIEW_NAME_LIMIT &&
                              ` ${t('generateReviewMore', { count: reviewPeople.named.length - REVIEW_NAME_LIMIT })}`}
                          </span>
                        )}
                        {reviewPeople.unread.length > 0 && (
                          <span className="block pt-0.5 font-normal text-destructive">
                            {t('generatePasteUnmatched', { list: reviewPeople.unread.join(', ') })}
                          </span>
                        )}
                      </>
                    )}
                  </dd>
                </div>
              )}
              {preview && (
                <div className="flex justify-between gap-4 py-1.5">
                  {/* REACHED, the figure step ④ confirms — the tiles below already show the selected count. */}
                  <dt className="shrink-0 text-muted-foreground">{t('generateReviewEmployees')}</dt>
                  <dd className="min-w-0 text-right font-medium text-foreground">{preview.employeesReached}</dd>
                </div>
              )}
            </dl>
          </div>
        )}
        {preview ? (
          <>
            {/* The rehearsal's own counts. `data-testid` because step ③ now holds two <dl>s and the tests read
                these figures, not the summary's. */}
            {/* 9e2b2778 (revision 2) — FOUR TILES THAT ADD UP: Selected = Passed + Not granted + Not included. All
                four are the service's own figures (`employees` is the list it counted them over). */}
            <dl data-testid="generate-validation-tiles" className="grid grid-cols-2 gap-3 md:grid-cols-4">
              {(
                [
                  ['generateValidationSelected', preview.employees.length],
                  ['generateValidationPassed', preview.employeesPassed],
                  ['generateValidationNotGranted', preview.employeesFailed],
                  ['generateValidationNotIncluded', preview.employeesNotIncluded],
                ] as const
              ).map(([key, value]) => (
                <div key={key} className="rounded-lg border border-border bg-card/40 px-3 py-2">
                  <dt className="text-[11px] text-muted-foreground">{t(key)}</dt>
                  <dd className="text-lg font-semibold text-foreground">{value}</dd>
                </div>
              ))}
            </dl>
            {/* r301 (e5018593) — BOTH PARTS OF THE RUN, SIDE BY SIDE, before anything is written: what the
                year-open will grant, and the earned Annual Leave the same run will add. Both come from the one
                dry run (`previewAction`), so neither can say something the commit will not do. The earned
                half renders only when the engine logged an earned line at all. */}
            <div className="grid gap-3 md:grid-cols-2">
              <div className="min-w-0 space-y-1.5">
                <span id="generate-grant-title" className="block text-xs font-semibold text-foreground">
                  {t('generateGrantTitle')}
                </span>
                {grantRows.length === 0 ? (
                  <p className="rounded-lg bg-muted px-3 py-2 text-xs text-muted-foreground">{t('generateGrantNone')}</p>
                ) : (
                  <div className="overflow-x-auto rounded-lg border border-border">
                    <table aria-labelledby="generate-grant-title" className="w-full text-left text-xs">
                      <thead className="bg-muted/60 text-muted-foreground">
                        <tr>
                          <th className="px-3 py-2 font-medium">{t('generateIssuesType')}</th>
                          <th className="px-3 py-2 text-right font-medium">{t('generateGrantColEmployees')}</th>
                          <th className="px-3 py-2 text-right font-medium">{t('generateGrantColDays')}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border">
                        {grantRows.map((r) => (
                          <tr key={r.leaveTypeId}>
                            <td className="px-3 py-2 text-foreground">{r.leaveTypeName}</td>
                            <td className="px-3 py-2 text-right tabular-nums text-muted-foreground">{r.employees}</td>
                            <td className="px-3 py-2 text-right tabular-nums text-muted-foreground">{r.days}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
              {accrual && (
                <div className="min-w-0 space-y-1.5">
                  <span id="generate-accrual-title" className="block text-xs font-semibold text-foreground">
                    {t('generateAccrualTitle')}
                  </span>
                  {accrual.annualLeaveLines > 0 &&
                    (accrual.skippedFutureYear ? (
                      <p className="rounded-lg bg-muted px-3 py-2 text-xs text-muted-foreground">
                        {t('generateAccrualFuture', { year: preview.year })}
                      </p>
                    ) : accrual.error !== null ? (
                      // The dry run of the accrual failed. Said before Generate is pressed, with the way to the
                      // tool that tops the days up once the entitlement is in.
                      <p className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                        {t.rich('generateAccrualFailed', {
                          reason: accrual.error,
                          link: (chunks) => (
                            <Link href="/admin/leave-config/earned-accrual" className="font-medium underline underline-offset-2">
                              {chunks}
                            </Link>
                          ),
                        })}
                      </p>
                    ) : accrual.byLeaveType.length === 0 ? (
                      <p className="rounded-lg bg-muted px-3 py-2 text-xs text-muted-foreground">
                        {t('generateAccrualNothing', { date: accrual.asOf ?? '' })}
                      </p>
                    ) : (
                      <>
                        <div className="overflow-x-auto rounded-lg border border-border">
                          <table aria-labelledby="generate-accrual-title" className="w-full text-left text-xs">
                            <thead className="bg-muted/60 text-muted-foreground">
                              <tr>
                                <th className="px-3 py-2 font-medium">{t('generateIssuesType')}</th>
                                <th className="px-3 py-2 text-right font-medium">{t('generateAccrualColToppedUp')}</th>
                                <th className="px-3 py-2 text-right font-medium">{t('generateAccrualColUpToDate')}</th>
                                <th className="px-3 py-2 text-right font-medium">{t('generateGrantColDays')}</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-border">
                              {accrual.byLeaveType.map((r) => (
                                <tr key={r.leaveTypeId}>
                                  <td className="px-3 py-2 text-foreground">{r.leaveTypeName}</td>
                                  <td className="px-3 py-2 text-right tabular-nums text-muted-foreground">{r.posted}</td>
                                  <td className="px-3 py-2 text-right tabular-nums text-muted-foreground">{r.upToDate}</td>
                                  <td className="px-3 py-2 text-right tabular-nums text-muted-foreground">{r.days}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                        <p className="text-[11px] text-muted-foreground">
                          {t('generateAccrualAsAt', { date: accrual.asOf ?? '' })}
                        </p>
                      </>
                    ))}
                  {accrual.heldBackNextYearStarted > 0 && (
                    <p className="text-xs text-amber-700 dark:text-amber-400">
                      {t('generateAccrualHeldBack', { count: accrual.heldBackNextYearStarted, year: preview.year, nextYear: preview.year + 1 })}
                    </p>
                  )}
                  {accrual.notAnnualLeaveLines > 0 && (
                    <p className="rounded-lg bg-muted px-3 py-2 text-[11px] text-muted-foreground">
                      {t('generateAccrualNotAnnualLeave', { count: accrual.notAnnualLeaveLines })}
                    </p>
                  )}
                </div>
              )}
            </div>
            {/* 9e2b2778 (revision 2) — RESULTS BY EMPLOYEE, replacing the per-(employee, leave type) issues table:
                one row per chosen employee, not granted and not included first, each with the reason per leave
                type and where to fix it. An employee who passes on one type and not on another counts once, as
                Passed, with the other type's reason under them. */}
            <div className="space-y-1.5">
              <span id="generate-results-title" className="block text-xs font-semibold text-foreground">
                {t('generateResultsTitle')}
              </span>
              {preview.employeesFailed + preview.employeesNotIncluded === 0 && (
                <p className="rounded-lg bg-muted px-3 py-2 text-xs text-muted-foreground">{t('generateIssuesNone')}</p>
              )}
              {reviewNotice && (
                <p data-testid="generate-needs-review" role="status" className="rounded-lg bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
                  {reviewNotice}
                </p>
              )}
              <GenerateResultsList rows={resultRows} year={preview.year} ariaLabel={t('generateResultsTitle')} />
            </div>
            {/* 6e9a126e — WHICH RULE DECIDED THIS EMPLOYEE. Empty for every tenant today: the entitlement
                template layer shipped in release one and no granting engine reads it until release two, so
                the section simply does not render rather than showing an empty promise. */}
            {preview.decidedBy.length > 0 && (
              <div className="space-y-1 rounded-lg border border-border bg-card/40 px-3 py-2">
                <span className="block text-xs font-semibold text-foreground">{t('generateDecidedByTitle')}</span>
                <p className="text-[11px] text-muted-foreground">{t('generateDecidedByNote')}</p>
                <ul className="space-y-0.5 pt-1">
                  {preview.decidedBy.map((d) => (
                    <li key={d.employmentId} className="text-[11px] text-muted-foreground">
                      {/* r193: a NULL rule is not a missing rule — it is a leave type with exactly one
                          entitlement table and no rule in force, which needs none. Naming a rule that does
                          not exist (or rendering the word "null") is what made this feel like the product
                          wanted a second setup. It gets its own sentence instead. */}
                      {d.ruleName == null
                        ? t('generateDecidedBySoleLine', { template: d.templateName })
                        : t('generateDecidedByLine', {
                            rule: d.ruleName,
                            template: d.templateName,
                            also: d.alsoMatched,
                          })}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </>
        ) : (
          // r287 — the same three-state rule as step ②: a preview that FAILED says so rather than
          // going on claiming to be working.
          <p className="text-xs text-muted-foreground">
            {previewFailed ? t('generateMatchedUnknown') : t('adjustmentsMatchedPending')}
          </p>
        )}
      </section>

      {/* ── ④ Process ─────────────────────────────────────────────────────────────────────────────── */}
      <section className={cn('space-y-3', shown('process'))}>
        {canProcess && summary ? (
          <>
            <dl className="space-y-1 rounded-lg border border-border bg-card/40 px-3 py-3 text-xs">
              <div className="flex justify-between gap-4">
                <dt className="text-muted-foreground">{t('yearLabel')}</dt>
                <dd className="font-medium text-foreground">{summary.year}</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-muted-foreground">{t('generateStepTypes')}</dt>
                <dd className="font-medium text-foreground">
                  {summary.leaveTypeIds.length === 0
                    ? t('generateReviewAllTypes')
                    : t('generateReviewTypeCount', { count: summary.leaveTypeIds.length })}
                </dd>
              </div>
              <div className="flex justify-between gap-4">
                {/* REACHED, not SELECTED, and it gets its own label because the two are different
                    numbers: the selection is what the criteria matched, the reach is who the sweep will
                    actually visit once its own year-boundary eligibility is applied. Labelling both
                    "Employees selected" put one word over two figures. */}
                <dt className="text-muted-foreground">{t('generateReviewEmployees')}</dt>
                <dd className="font-medium text-foreground">{preview?.employeesReached ?? 0}</dd>
              </div>
            </dl>
            {/* 9e2b2778 (revision 2) — said again beside the button: who this run will NOT grant. */}
            {preview && preview.employeesFailed + preview.employeesNotIncluded > 0 && (
              <p data-testid="generate-process-not-granted" className="rounded-lg bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
                {t('generateProcessNotGranted', { count: preview.employeesFailed + preview.employeesNotIncluded })}
              </p>
            )}
            <p className="text-[11px] text-muted-foreground">{t('generateProcessNote')}</p>
            {/* ae9af453: in the page only while this step is on screen. Hidden with the step, it was still the form's
                submit button, so Enter in a box of steps 1 or 2 pressed it. */}
            {step === 'process' && (
              <Button type="submit" size="sm">
                {t('generateButton')}
              </Button>
            )}
          </>
        ) : reviewNotice ? (
          <p data-testid="generate-process-needs-review" role="status" className="rounded-lg bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
            {reviewNotice}
          </p>
        ) : (
          <p className="rounded-lg bg-muted px-3 py-2 text-xs text-muted-foreground">
            {t('generateNothingToProcess')}
          </p>
        )}
      </section>

      {/* Back / Next — one row, so the walk has an obvious direction from every step. Process lives INSIDE
          step ④ beside its confirmation, never out here: a submit button visible from step ① is a way to
          generate a year's entitlement without ever reading the validation. */}
      <div className="flex items-center gap-2">
        {stepIndex > 0 && (
          <Button type="button" variant="outline" size="sm" onClick={() => goto(stepIndex - 1)}>
            {t('adjustmentsBack')}
          </Button>
        )}
        {stepIndex < STEP_KEYS.length - 1 && (
          <Button type="button" size="sm" onClick={() => goto(stepIndex + 1)} disabled={nextBlocked}>
            {t('adjustmentsNext')}
          </Button>
        )}
        {/* r287 — WHY Next IS OFF, beside the button that is off. A disabled control with no sentence is
            the same silence the pending string was. Scoped to Pick individually on purpose: an EMPTY
            criteria set legitimately means "everyone" and has its own warning above. */}
        {nextBlocked && <span className="text-[11px] text-muted-foreground">{t('generateEmployeeNonePicked')}</span>}
      </div>
    </form>
  );
}
